import type { CollaborationStore, CollaborationMessage } from './collaborationStore.js';
import type { CollaborationRouteState, CollaborationRouteIdentity } from './collaborationRouting.js';
import { hasUnconfirmedTerminalWrite, type TransportDiagnostic } from './collaborationProtocol.js';
import type { PromptWriteProgress } from './terminalInput.js';

export interface CollaborationRoute {
  state: CollaborationRouteState;
  isShell?: boolean;
  agentSlug?: string | null;
  reason?: string;
  diagnostics?: CollaborationRouteIdentity;
  write?: (messages: CollaborationMessage[], progress?: PromptWriteProgress) => Promise<void>;
  tracksWriteProgress?: boolean;
  /** Plain task handoff using the same pinned recipient and input queue. */
  writeText?: (text: string) => Promise<void>;
  /** Best-effort capture of the recipient terminal after a successful write. */
  capture?: () => Promise<string>;
}

export class CollaborationDeliveryWorker {
  private running = new Map<string, Promise<void>>();
  private states = new Map<string, { state: CollaborationRouteState; reason: string | null; checkedAt: number }>();
  private failures = new Map<string, number>();
  private submitted = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking: Promise<void> | null = null;
  private unsubscribe?: () => void;
  private lastTickAt: number | null = null;

  constructor(private readonly options: {
    store: CollaborationStore;
    isLocal: (id: string) => boolean;
    resolve: (id: string) => Promise<CollaborationRoute>;
    onError: (error: unknown) => void;
    authorizeMessage?: (message: CollaborationMessage) => boolean | undefined;
    /** Optional delay before the best-effort post-write terminal snapshot.
     *  Snapshot content never determines delivery or triggers input. */
    snapshotDelayMs?: number;
  }) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 2_000);
    this.timer.unref?.();
    this.unsubscribe = this.options.store.subscribe(() => { queueMicrotask(() => { if (this.timer) void this.tick(); }); });
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.(); this.unsubscribe = undefined;
  }

  diagnostics(id: string) {
    return { started: this.timer !== null, tick_in_progress: this.ticking !== null, recipient_in_progress: this.running.has(id),
      last_tick_at: this.lastTickAt, route: this.state(id), pending_count: this.options.store.pendingCount(id) };
  }

  state(id: string) {
    const state = this.states.get(id);
    return state && Date.now() - state.checkedAt < 15_000 ? state
      : { state: 'unchecked' as const, reason: 'ROUTE_NOT_CHECKED', checkedAt: state?.checkedAt ?? null };
  }

  wake(id: string): void {
    void this.run(id).catch(this.options.onError);
  }

  tick(): Promise<void> {
    if (this.ticking) return this.ticking;
    this.ticking = this.tickOnce().finally(() => { this.ticking = null; });
    return this.ticking;
  }

  private async tickOnce(): Promise<void> {
    this.lastTickAt = Date.now();
    try {
      const ids = this.options.store.pendingRecipients().filter(this.options.isLocal);
      if (ids.length === 0 && this.states.size === 0 && this.failures.size === 0 && this.submitted.size === 0) return;
      const pending = new Set(ids);
      for (const [id, state] of this.states) {
        if (!pending.has(id) && !this.running.has(id) && this.lastTickAt - state.checkedAt >= 15_000) this.states.delete(id);
      }
      for (const id of this.failures.keys()) if (!pending.has(id) && !this.running.has(id)) this.failures.delete(id);
      for (const id of this.submitted) if (this.options.store.getMessage(id)?.status !== 'pending') this.submitted.delete(id);
      // Bound process probes/attachments while keeping a broken peer from
      // serially blocking the entire queue.
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
        while (cursor < ids.length) await this.run(ids[cursor++]!).catch(this.options.onError);
      }));
    } catch (error) { this.options.onError(error); }
  }

  run(id: string): Promise<void> {
    const running = this.running.get(id);
    if (running) return running;
    if (!this.options.isLocal(id)) return Promise.resolve();
    const operation = Promise.resolve().then(() => this.deliver(id)).finally(() => {
      if (this.running.get(id) === operation) this.running.delete(id);
    });
    this.running.set(id, operation);
    return operation;
  }

  reconfigure(id: string, configure: () => Promise<void>): Promise<void> {
    const previous = this.running.get(id) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(async () => {
      await configure();
      this.failures.delete(id);
      this.states.delete(id);
      this.options.store.recordRecipientTransport(id, { next_retry_at: null, last_error: null,
        route_state: undefined, route_diagnostics: undefined, checked_at: Date.now() });
    }).finally(() => {
      if (this.running.get(id) === operation) this.running.delete(id);
    });
    this.running.set(id, operation);
    return operation;
  }

  private async deliver(id: string): Promise<void> {
    const { store } = this.options;
    const first = store.inbox(id, { pendingOnly: true, limit: 1 })[0];
    // Route resolution can attach a persistent terminal backend. Membership
    // alone must never restore historical runtimes, including after restart.
    if (!first) return;
    const prior = store.diagnostic(first.id);
    if (this.submitted.has(first.id) || prior?.write_stage === 'submit_written') {
      this.complete(id, first);
      return;
    }
    if (hasUnconfirmedTerminalWrite(prior)) {
      // A retry may repeat network packets with the same id, but cannot undo
      // or safely replay an uncertain terminal paste/Enter after a restart.
      const inputCheckFailed = prior?.write_stage === 'probe_attempted'
        || /TERMINAL_INPUT_ECHO_UNCONFIRMED|TERMINAL_INPUT_UNAVAILABLE/.test(prior?.last_error ?? '');
      const reason = prior?.last_error?.includes('TERMINAL_INPUT_UNAVAILABLE') ? 'TERMINAL_INPUT_UNAVAILABLE'
        : inputCheckFailed ? 'TERMINAL_INPUT_ECHO_UNCONFIRMED' : 'DELIVERY_OUTCOME_UNCONFIRMED';
      // A previous (possibly non-chat) message can block this entire queue.
      // Tell later messages why they are waiting without inheriting its write
      // stage/attempt count or claiming that their bodies reached the terminal.
      store.recordRecipientTransport(id, { last_error: reason, next_retry_at: null, checked_at: Date.now() });
      this.states.set(id, { state: 'unavailable', reason, checkedAt: Date.now() });
      return;
    }
    if ((prior?.next_retry_at ?? 0) > Date.now()) {
      if (prior?.route_state === 'identity-mismatch') {
        const { attempt_count: _, write_stage: _writeStage, ...blocked } = prior;
        store.recordRecipientTransport(id, blocked);
      }
      return;
    }
    this.states.set(id, { state: 'recovering', reason: null, checkedAt: Date.now() });
    let route: CollaborationRoute;
    try { route = await this.options.resolve(id); }
    catch (error) { route = { state: 'unavailable', reason: `ROUTE_RECOVERY_FAILED: ${error instanceof Error ? error.message : String(error)}` }; }
    this.states.set(id, { state: route.isShell ? 'shell' : route.state, reason: route.reason ?? null, checkedAt: Date.now() });
    // Re-read after asynchronous recovery: a consumer may have read the
    // message, or its TTL may have elapsed while tmux was being inspected.
    const pending = store.inbox(id, { pendingOnly: true, limit: 1 });
    if (!pending.length) return;
    // Removal is an observed inventory fact, so this recipient cannot recover
    // through a network retry. Preserve the message as a failed delivery.
    if (route.state === 'offline' && (route.reason === 'SESSION_REMOVED' || route.reason === 'SESSION_REMOVED_DURING_RECOVERY')) {
      const message = pending[0]!;
      store.recordTransport(message.id, { ...store.diagnostic(message.id), relay_online: null, peer_reachable: false,
        attempt_count: store.diagnostic(message.id)?.attempt_count ?? 0, next_retry_at: null,
        last_error: route.reason, checked_at: Date.now(), route_state: route.state, route_diagnostics: route.diagnostics });
      store.fail(message.id, route.reason);
      this.failures.delete(id);
      return;
    }
    if (route.state !== 'ready' || !route.write) {
      this.retry(id, pending, route.reason ?? route.state, false, route);
      return;
    }
    const message = pending[0]!;
    if (message.metadata?.chatOnly === true && (this.options.authorizeMessage?.(message) === false || route.isShell || !route.agentSlug)) {
      store.fail(message.id, 'SHARED_CHAT_ACCESS_OR_AGENT_UNAVAILABLE');
      return;
    }
    if (route.isShell && message.shellConfirmed !== true) {
      if (route.capture && !message.direct) {
        try { store.setSnapshot(message.id, await route.capture()); } catch { /* best effort */ }
      }
      this.retry(id, pending, `SHELL_CONFIRMATION_REQUIRED: 目标当前处于 shell，消息可能作为命令执行。确定发送请运行 veymux collab message confirm-shell ${message.id}`, true);
      return;
    }
    const attempts = store.diagnostic(message.id)?.attempt_count ?? 0;
    if (!this.submitted.has(message.id)) {
      store.recordTransport(message.id, {
        relay_online: null, peer_reachable: true,
        attempt_count: attempts + 1,
        next_retry_at: Date.now() + 2_000, last_error: 'DELIVERY_IN_PROGRESS', checked_at: Date.now(),
        write_stage: 'unknown',
      }, !route.tracksWriteProgress);
      let writeStage: TransportDiagnostic['write_stage'] = 'unknown';
      const progress: PromptWriteProgress = stage => {
        if (stage === 'paste_attempted' && store.getMessage(message.id)?.status !== 'pending') throw new Error('MESSAGE_NOT_PENDING_BEFORE_PASTE');
        const next = stage === 'queue_wait' || stage === 'probe_completed' ? 'not_started'
          : ['probe_attempted', 'paste_attempted', 'paste_written', 'submit_attempted', 'submit_written'].includes(stage) ? stage as TransportDiagnostic['write_stage'] : undefined;
        if (!next || next === writeStage) return;
        store.recordTransport(message.id, { ...store.diagnostic(message.id)!, write_stage: next, checked_at: Date.now() }, stage === 'probe_completed' || next === 'probe_attempted' || next === 'paste_attempted' || next === 'submit_written');
        writeStage = next;
      };
      try { await route.write(pending, progress); }
      catch (error) {
        this.retry(id, pending, `TERMINAL_WRITE_FAILED: ${error instanceof Error ? error.message : String(error)}`, true);
        return;
      }
      this.submitted.add(message.id);
      if (store.diagnostic(message.id)?.write_stage !== 'submit_written') store.recordTransport(message.id, { ...store.diagnostic(message.id)!, write_stage: 'submit_written', checked_at: Date.now() }, true);
      // Capture the recipient terminal before marking delivered, so a sender
      // waiting on delivered always finds the snapshot present. The capture is
      // strictly best-effort: a failure must never block delivery completion.
      // Delayed briefly so the pane shows the rendered paste rather than the
      // input box mid-write.
      if (route.capture && !message.direct) {
        const snapshotDelay = this.options.snapshotDelayMs ?? 200;
        if (snapshotDelay > 0) await new Promise((resolve) => setTimeout(resolve, snapshotDelay));
        try {
          const snapshot = await route.capture();
          if (snapshot) store.setSnapshot(message.id, snapshot);
        } catch { /* best-effort */ }
      }
    }
    // If persistence fails after writing, the in-process guard avoids a
    // second write on retry. After a crash, durable write stages decide
    // whether to settle the receipt, retry, or pause an uncertain outcome.
    this.complete(id, message);
  }

  /** Delivery records terminal writes only; Agent replies are separate. */
  private complete(id: string, message: CollaborationMessage): void {
    const { store } = this.options;
    store.markDelivered([message.id]);
    this.submitted.delete(message.id);
    store.recordTransport(message.id, {
      relay_online: null, peer_reachable: true, attempt_count: store.diagnostic(message.id)?.attempt_count ?? 1,
      next_retry_at: null, last_error: null, checked_at: Date.now(),
      write_stage: 'submit_written',
    });
    this.failures.delete(id);
  }

  private retry(id: string, messages: CollaborationMessage[], reason: string, reachable: boolean, route?: CollaborationRoute): void {
    const failures = (this.failures.get(id) ?? 0) + 1;
    this.failures.set(id, failures);
    const next = Date.now() + Math.min(30_000, 2_000 * 2 ** Math.min(failures - 1, 4));
    if (route) {
      this.options.store.recordRecipientTransport(id, { relay_online: null, peer_reachable: reachable, next_retry_at: next,
        last_error: reason, checked_at: Date.now(), route_state: route.state, route_diagnostics: route.diagnostics });
      return;
    }
    for (const message of messages) this.options.store.recordTransport(message.id, {
      ...this.options.store.diagnostic(message.id),
      relay_online: null, peer_reachable: reachable,
      attempt_count: this.options.store.diagnostic(message.id)?.attempt_count ?? 0,
      next_retry_at: next, last_error: reason, checked_at: Date.now(),
    });
  }
}
