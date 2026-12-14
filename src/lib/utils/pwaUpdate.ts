import { useSyncExternalStore } from 'react';

const SW_UPDATE_CHECK_INTERVAL_MS = 5 * 60_000;
let waitingRegistration: ServiceWorkerRegistration | undefined;
let updateAvailable = false;
let accepted = false;
let initialized = false;
const listeners = new Set<() => void>();

/** Flush every retained workspace, not just the iframe initiating the update. */
export function flushApplicationDrafts(view: Window = window): void {
  const event = view.document.createEvent('Event');
  event.initEvent('veymux:before-update', false, false);
  view.dispatchEvent(event);
  for (const frame of view.document.querySelectorAll('iframe[data-workspace-key]')) {
    const child = (frame as HTMLIFrameElement).contentWindow;
    if (child) flushApplicationDrafts(child);
  }
}

/** Same-origin top window, or the current frame when embedded cross-origin. */
function applicationWindow(): Window {
  try {
    return window.top && window.top.location.origin === location.origin ? window.top : window;
  } catch {
    // Reading location on a cross-origin parent throws.
    return window;
  }
}

/** A service restart does not activate a waiting PWA worker. Fetch the new
 * manifest, await installation, activate it, then reload the whole application. */
export async function reloadApplicationAfterServiceUpdate(): Promise<void> {
  const view = applicationWindow();
  flushApplicationDrafts(view);
  const workers = view.navigator.serviceWorker;
  const registration = await workers?.getRegistration('/');
  if (registration) {
    await registration.update();
    const installing = registration.installing;
    if (installing && installing.state !== 'installed' && installing.state !== 'activated') {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); installing.removeEventListener('statechange', changed); };
        const changed = () => {
          if (installing.state === 'installed' || installing.state === 'activated') { cleanup(); resolve(); }
          else if (installing.state === 'redundant') { cleanup(); reject(new Error('Interface update installation failed')); }
        };
        const timer = setTimeout(() => { cleanup(); reject(new Error('Interface update installation timed out')); }, 60_000);
        installing.addEventListener('statechange', changed); changed();
      });
    }
    const waiting = registration.waiting;
    if (waiting) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); workers.removeEventListener('controllerchange', changed); };
        const changed = () => { cleanup(); resolve(); };
        const timer = setTimeout(() => { cleanup(); reject(new Error('Interface update activation timed out')); }, 30_000);
        workers.addEventListener('controllerchange', changed);
        waiting.postMessage({ type: 'SKIP_WAITING' });
      });
    }
  }
  // Changes made while installation was finishing must also survive the reload.
  flushApplicationDrafts(view);
  view.location.reload();
}
function notifyUpdate(): void {
  updateAvailable = true;
  listeners.forEach((listener) => listener());
}
export function usePwaUpdateAvailable(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, () => updateAvailable, () => false);
}

/** Reload after a fatal UI or asset-preload failure, activating any waiting
 * service worker first so a stale PWA shell does not reload the same error. */
export async function reloadForErrorRecovery(
  options: { timeoutMs?: number; reload?: () => void } = {},
): Promise<void> {
  const view = applicationWindow();
  const reload = options.reload ?? (() => view.location.reload());
  const timeoutMs = options.timeoutMs ?? 1500;
  try { flushApplicationDrafts(view); } catch { /* Never let draft hooks block crash recovery. */ }
  let reloaded = false;
  const finish = () => {
    if (reloaded) return;
    reloaded = true;
    // Drafts may change while a waiting worker activates; flush again before reload.
    try { flushApplicationDrafts(view); } catch { /* Never let draft hooks block crash recovery. */ }
    try { reload(); } catch { /* Embedded hosts can block navigation; nothing else to recover. */ }
  };
  let workers: ServiceWorkerContainer | undefined;
  try { workers = view.navigator?.serviceWorker; } catch { /* Service workers are unavailable in this context. */ }
  if (!workers) {
    finish();
    return;
  }
  const deadline = Date.now() + timeoutMs;
  const remaining = () => Math.max(0, deadline - Date.now());
  const timedOut = () => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), remaining()));
  try {
    const registration = waitingRegistration ?? await Promise.race([workers.getRegistration('/'), timedOut()]);
    if (!registration) {
      finish();
      return;
    }
    let waiting = registration.waiting;
    if (!waiting && view.navigator.onLine !== false && remaining() > 0) {
      await Promise.race([
        registration.update().catch(() => undefined),
        timedOut(),
      ]);
      waiting = registration.waiting;
      const installing = registration.installing;
      if (!waiting && installing && installing.state !== 'installed' && installing.state !== 'activated' && remaining() > 0) {
        await new Promise<void>((resolve) => {
          const cleanup = () => {
            clearTimeout(timer);
            installing.removeEventListener('statechange', onState);
            resolve();
          };
          const onState = () => {
            if (installing.state === 'installed' || installing.state === 'activated' || installing.state === 'redundant') {
              cleanup();
            }
          };
          const timer = setTimeout(cleanup, remaining());
          installing.addEventListener('statechange', onState);
          onState();
        });
        waiting = registration.waiting;
      }
    }
    if (waiting) {
      await new Promise<void>((resolve) => {
        const cleanup = () => {
          clearTimeout(timer);
          workers.removeEventListener('controllerchange', onControl);
          resolve();
        };
        const onControl = () => cleanup();
        const timer = setTimeout(cleanup, Math.max(500, remaining()));
        workers.addEventListener('controllerchange', onControl);
        try { waiting!.postMessage({ type: 'SKIP_WAITING' }); }
        catch { cleanup(); }
      });
    }
  } catch {
    // Fall back to a direct reload when SW APIs are unavailable or fail.
  }
  finish();
}

export function applyPwaUpdate(): void {
  // Synchronous draft flush hooks run before activation or a manual reload.
  window.dispatchEvent(new Event('veymux:before-update'));
  accepted = true;
  if (waitingRegistration?.waiting) {
    waitingRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else window.location.reload();
}

export function createControllerChangeHandler(
  controlledAtStartup: boolean,
  onUpdate: () => void,
): () => void {
  let hasSeenController = controlledAtStartup;
  return () => {
    if (!hasSeenController) { hasSeenController = true; return; }
    onUpdate();
  };
}

export function setupPwaUpdateReload(): void {
  if (initialized || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  initialized = true;
  navigator.serviceWorker.addEventListener('controllerchange', createControllerChangeHandler(
    Boolean(navigator.serviceWorker.controller),
    () => { if (accepted) window.location.reload(); else notifyUpdate(); },
  ));

  const register = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        waitingRegistration = registration;
        const inspect = () => { if (registration.waiting) notifyUpdate(); };
        const watch = () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) inspect();
          });
        };
        registration.addEventListener('updatefound', watch);
        watch();
        inspect();
        let lastCheck = 0;
        const check = () => {
          if (document.visibilityState !== 'visible' || Date.now() - lastCheck < SW_UPDATE_CHECK_INTERVAL_MS) return;
          lastCheck = Date.now();
          void registration.update().then(inspect).catch(() => undefined);
        };
        check();
        window.setInterval(check, SW_UPDATE_CHECK_INTERVAL_MS);
        document.addEventListener('visibilitychange', check);
      }).catch(() => undefined);
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
