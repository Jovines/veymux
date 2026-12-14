import { reusableInvitationGrant, stageDesktopInvitation, takeDesktopInvitation } from '../services/desktopInvitation';
import { LoadingSpinner as LoaderCircle } from '../components/ui/Loading';
import { Terminal } from 'lucide-react';
import { listServiceConnections, saveServiceConnection, normalizeServiceAddress, parseSavedService, sameService, type ServiceConnection } from '../services/serviceDirectory';
import { addDesktopService, desktopConnectionIntent, openDesktopService } from '../services/desktopServiceConnection';
import { readDeviceProfile } from './readDeviceProfile';
import { currentConnectionPath, currentEntryClient } from './browserIntegration';
import type { DeviceProfile } from '../../server/federation/deviceProfile';
import { defaultDeviceName } from './deviceName';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { FederationAccessProps, FederationGrant, FederationInviteInput } from '../../components/FederationAccess';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import type { PendingInvitation } from '../../server/federation/invitations';
import { connectDevice, connectionRoutes, connectionAddresses, createEntryInvitation, authenticateKnownConnection, preferDirectConnection, connectServiceAddress, connectOpenService, currentSecureClient, getActiveClient, getIdentity, invalidateSecureTransport, savedConnection, SECURE_STATE_EVENT, type ConnectionIntent } from './browserIntegration';
import { createInviteLink, createOnboardingInviteLink, parseInviteLink } from './inviteLink';
const SessionAccessView = lazy(() => import('./SessionAccessView').then(m => ({ default: m.SessionAccessView })));
import type { SecureClient } from './secureClient';
import { LoginScreen } from '../components/auth/LoginScreen';
import { OPEN_SERVICE_ACCESS_EVENT, type SessionShareRequest } from './accessEvents';
import { DeviceAuthorizationRequired, readDeviceAuthorization } from './deviceAuthorization';
import { IS_WORKSPACE_DOCUMENT, saveSelectedTarget } from './clientScope';
import { ServiceSwitcher, OPEN_SAVED_SERVICE_EVENT } from '../components/ServiceSwitcher';
import { activateServiceWorkspace, getWorkspaceHost, isWorkspaceActive, reportWorkspace, workspaceKey, WORKSPACE_VISIBILITY_EVENT, WORKSPACE_ACTIVATE_EVENT } from '../services/workspaceHost';
import { useSidebarStore } from '../stores/useSidebarStore';
import { StartupScreen } from '../components/StartupScreen';
import { setConnectionRecovery } from './connectionRecovery';
import { useI18n } from '../i18n';
import { ConnectionAccessError, connectionAccessError } from './accessFailure';
import { AccessRecoveryScreen } from './AccessRecoveryScreen';
import { pauseConnectionAccess, resumeConnectionAccess, retryConnectionAccess, canRetryConnectionAccess } from './browserIntegration';


// Keep the invitation in memory and remove its secret from browser history immediately.
const initialInvitation = (() => {
  if (!location.hash.startsWith('#veymux-invite=')) return undefined;
  try { return parseInviteLink(location.href, { httpTransport: location.protocol === 'http:' && !window.veymuxDesktop?.openServiceConnection }); }
  catch { return undefined; }
  finally { history.replaceState(null, '', location.pathname + location.search); }
})();
const OPEN_SESSION_KEY = 'veymux-secure-open-session';
const initialDesktopInvitation = takeDesktopInvitation(savedConnection()?.targetPeerId ?? 'unpaired');
let localPairing: Promise<unknown> | undefined;
function pendingSession(): string | undefined {
  try { const value = JSON.parse(sessionStorage.getItem(OPEN_SESSION_KEY) ?? 'null'); return value?.serviceId === savedConnection()?.targetPeerId ? value.sessionId : undefined; } catch { return undefined; }
}

// React.lazy caches a rejected import, so each mount gets a fresh lazy component:
// closing and reopening (or the boundary retry) can then attempt the chunk again.
function FederationAccessPanel(props: FederationAccessProps) {
  const [Panel] = useState(() => lazy(() => import('../../components/FederationAccess')));
  return <Suspense fallback={null}><Panel {...props} /></Suspense>;
}

function ServiceAccessPanelFallback({ onClose, onRetry }: { onClose: () => void; onRetry: () => void }) {
  // Portal out of ServiceWorkspaceHost's isolated stacking context, matching FederationAccess.
  return createPortal(
    <div className="fixed inset-0 z-modal-backdrop flex items-center justify-center bg-[var(--app-backdrop)] p-4 backdrop-blur-sm" data-sidebar-gesture-ignore
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="服务管理" className="z-modal-panel w-full max-w-sm rounded-2xl border border-border bg-surface p-5 text-center text-foreground shadow-xl">
        <h2 className="text-base font-medium">服务管理暂时无法显示</h2>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">可重试打开，或先关闭此窗口继续使用当前会话。</p>
        <div className="mt-4 flex justify-center gap-2">
          <button type="button" className="min-h-11 rounded-full bg-surface-2 px-5 text-sm font-medium text-foreground ring-1 ring-border/15 transition hover:bg-surface-elevated" onClick={onClose}>关闭</button>
          <button type="button" className="min-h-11 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90" onClick={onRetry}>重试</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function SecureAccessGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const nativeConnectionRef = useRef<ReturnType<NonNullable<NonNullable<Window['veymuxDesktop']>['getServiceConnection']>>>();
  const pageGeneration = useRef(0);
  const restoringNativeWindow = useRef(false);
  useEffect(() => { const expire=()=>{pageGeneration.current++;};window.addEventListener('pagehide',expire);return()=>{expire();window.removeEventListener('pagehide',expire);}; }, []);
  const [nativeTarget, setNativeTarget] = useState<Pick<ServiceConnection, 'url' | 'serviceOrigin' | 'label' | 'targetPeerId'>>();
  const [incomingInvitation, setIncomingInvitation] = useState(initialInvitation);
  const [desktopInvitation, setDesktopInvitation] = useState<ConnectionIntent>();
  const desktopCandidate = useRef(initialInvitation ? undefined : initialDesktopInvitation);
  const [ready, setReady] = useState(false);
  const [authorizedClient, setAuthorizedClient] = useState<SecureClient>();
  const [open, setOpen] = useState(!!initialInvitation);
  const [accessPanelKey, setAccessPanelKey] = useState(0);
  const invitationPending = useRef(!!initialInvitation), connectInFlight = useRef(0);
  invitationPending.current = !!incomingInvitation && open;
  const [checking, setChecking] = useState(!initialInvitation);
  const [error, setError] = useState(false);
  const [accessFailure, setAccessFailure] = useState<ConnectionAccessError>();
  const resumeVerification = useRef<() => void>();
  const [connectionMessage, setConnectionMessage] = useState('正在连接服务…');
  const [grants, setGrants] = useState<FederationGrant[]>([]);
  const [invitations, setInvitations] = useState<PendingInvitation[]>([]);
  const [sessions, setSessions] = useState<{ sessionId: string; name: string; sourceSessionId?: string }[]>([]);
  const [shareRequest, setShareRequest] = useState<SessionShareRequest>();
  const [sharedLayout, setSharedLayout] = useState<'split' | undefined>(initialInvitation?.viewLayout);
  const [fullService, setFullService] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [deviceIdentity, setDeviceIdentity] = useState('');
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [serviceName, setServiceName] = useState(savedConnection()?.serviceName ?? location.hostname);
  const selectedDisplay = savedConnection();
  const displayOrigin = selectedDisplay?.serviceOrigin || selectedDisplay?.url || nativeTarget?.serviceOrigin || nativeTarget?.url || location.origin;
  const nativeMatchesSelection = !selectedDisplay || (selectedDisplay.targetPeerId === nativeTarget?.targetPeerId && (selectedDisplay.serviceOrigin || selectedDisplay.url) === (nativeTarget?.serviceOrigin || nativeTarget?.url));
  const displayName = selectedDisplay?.serviceName || (nativeMatchesSelection ? nativeTarget?.label : undefined) || serviceName;
  const [remoteSession, setRemoteSession] = useState<string | undefined>(pendingSession);
  const [showConnectionDetails, setShowConnectionDetails] = useState(false);
  const restoreNativeWindow = (native: ServiceConnection | null | undefined): boolean => {
    if (restoringNativeWindow.current) return true;
    const selected = savedConnection(), owner = parseSavedService(native);
    if (!window.veymuxDesktop || !owner?.targetPeerId || !selected || selected.targetPeerId === owner.targetPeerId) return false;
    // A previous page switched targets inside this native window. Repair its
    // selection, then reload so stores and BOOT_SERVICE_ID use the owner's scope.
    // This restores routing only; the next document still verifies authorization.
    restoringNativeWindow.current = true;
    pageGeneration.current++;
    setReady(false); setChecking(true); setError(false); setOpen(false);
    setConnectionMessage('正在恢复此窗口的服务…');
    invalidateSecureTransport();
    saveSelectedTarget({ ...owner, targetPeerId: owner.targetPeerId, serviceName: owner.label });
    // Do not use Preview's coalesced reload accelerator: during startup it can
    // deliberately skip navigation, leaving this old storage scope mounted.
    location.reload();
    return true;
  };
  useEffect(() => {
    const desktop = window.veymuxDesktop;
    if (!desktop?.getServiceConnection) return;
    let stopped = false;
    const check = async () => {
      const selection = JSON.stringify(savedConnection()), generation = pageGeneration.current;
      nativeConnectionRef.current ??= desktop.getServiceConnection!();
      const native = await nativeConnectionRef.current;
      // Do not apply a late lookup to a newer user selection or document.
      if (stopped || generation !== pageGeneration.current || selection !== JSON.stringify(savedConnection())) return;
      restoreNativeWindow(native);
    };
    const recover = () => { void check().catch(() => { /* Verification owns lookup errors. */ }); };
    recover();
    window.addEventListener('focus', recover);
    window.addEventListener('pageshow', recover);
    window.addEventListener(SECURE_STATE_EVENT, recover);
    return () => { stopped = true; window.removeEventListener('focus', recover); window.removeEventListener('pageshow', recover); window.removeEventListener(SECURE_STATE_EVENT, recover); };
  }, []);
  useEffect(() => {
    if (!checking || error) return;
    const timer = window.setTimeout(() => setShowConnectionDetails(true), 8000);
    return () => window.clearTimeout(timer);
  }, [checking, error]);
  useEffect(() => {
    // Login and shared-session views are usable destinations too. The full app
    // reports separately once its initial terminal restoration is complete.
    if ((!ready && !checking) || (ready && (!fullService || !!remoteSession))) {
      reportWorkspace({ rendered: true });
    }
  }, [ready, checking, fullService, remoteSession]);
  useEffect(() => { void getIdentity().then(identity => setDeviceIdentity(identity.peerId)).catch(() => setError(true)); }, []);
  useEffect(() => {
    let stopped = false, revision = 0;
    const handler = (event: Event) => {
      const { origin, sessionId } = (event as CustomEvent<{ origin: string; sessionId: string }>).detail;
      const request = ++revision;
      void (async () => {
        const connections = (await listServiceConnections()).filter((item): item is ServiceConnection & { targetPeerId: string } => !!item.targetPeerId);
        let service = connections.find(item => connectionAddresses(item).some(address => new URL(address).origin === new URL(origin).origin));
        if (!service) {
          // Collaboration IDs use the node's registered origin, which can
          // differ from this device's saved LAN/domain/relay address. Resolve
          // that origin through the current encrypted service's peer directory;
          // only a matching saved identity can select a workspace.
          const response = await (await getActiveClient()).fetch('/api/terminal/operations/collaboration-directory', { signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error('暂时无法读取协作服务目录，请重试。');
          const directory = await response.json() as { services?: { origin: string; serviceId?: string }[] };
          const peer = directory.services?.find(item => item.origin === origin && item.serviceId);
          service = connections.find(item => item.targetPeerId === peer?.serviceId);
        }
        if (stopped || request !== revision) return;
        if (!service) { setOpen(true); return; }
        // A desktop service window cannot borrow another window's public or
        // encrypted routes. Select the existing window by its saved peer pin.
        const desktop=window.veymuxDesktop;
        if(desktop?.collaborationFocus){
          const id=`remote:${encodeURIComponent(origin)}:${encodeURIComponent(sessionId)}`;
          if(await desktop.collaborationFocus(id,service.targetPeerId))return;
          if(desktop.openServiceConnection){
            const opened=await desktop.openServiceConnection(service);
            if(stopped||request!==revision)return;
            if(opened?.ok&&await desktop.collaborationFocus(id,service.targetPeerId))return;
            throw new Error('目标服务窗口尚未就绪，请重试切换会话。');
          }
        }
        if (getWorkspaceHost()?.focusSession(service.targetPeerId, sessionId)) return;
        const connection = { ...service, serviceName: service.label };
        sessionStorage.setItem(OPEN_SESSION_KEY, JSON.stringify({ serviceId: connection.targetPeerId, sessionId }));
        const connected = await connectDevice(connection);
        if (!stopped && request === revision) { setAuthorizedClient(connected); setRemoteSession(sessionId); setReady(true); }
      })().catch(failure => {
        if (stopped || request !== revision) return;
        setAccessError(failure instanceof Error ? failure.message : '暂时无法打开远程会话'); setOpen(true);
      });
    };
    window.addEventListener('veymux:open-remote-session', handler);
    return () => { stopped = true; window.removeEventListener('veymux:open-remote-session', handler); };
  }, []);
  const readPermissions = async (timeoutMs = 5000) => {
    const generation=pageGeneration.current,selection=savedConnection();
    const selectionIdentity = (value: ConnectionIntent | null) => value ? JSON.stringify([value.targetPeerId, value.serviceOrigin || value.url]) : '';
    const selectionStamp = selectionIdentity(selection);
    const previousClient = currentSecureClient();
    const client = await getActiveClient().catch(failure => {
      if (generation !== pageGeneration.current || selectionStamp !== selectionIdentity(savedConnection()) || previousClient !== currentSecureClient()) throw new Error('SERVICE_SELECTION_CHANGED');
      throw failure;
    });
    const current = () => generation === pageGeneration.current && selectionStamp === selectionIdentity(savedConnection()) && client === currentSecureClient();
    let permissions: Awaited<ReturnType<typeof readDeviceAuthorization>>;
    try { permissions = await readDeviceAuthorization(client, { timeoutMs }); }
    catch (failure) { if (!current()) throw new Error('SERVICE_SELECTION_CHANGED'); throw failure; }
    if (!current()) throw new Error('SERVICE_SELECTION_CHANGED');
    const candidate = desktopCandidate.current;
    if (candidate && candidate.targetPeerId === client.targetPeerId) {
      desktopCandidate.current = undefined;
      setDesktopInvitation(reusableInvitationGrant(candidate, permissions.grants) ? candidate : undefined);
    } else {
      setDesktopInvitation(previous => previous && previous.targetPeerId === client.targetPeerId && reusableInvitationGrant(previous, permissions.grants) ? previous : undefined);
    }
    const acknowledge=window.veymuxDesktop?.acknowledgeServiceInvitation,stamp=nativeConnectionRef.current;
    if(acknowledge&&stamp){
      const native=await stamp;
      const current=()=>generation===pageGeneration.current&&stamp===nativeConnectionRef.current&&client===currentSecureClient()&&!client.closed&&selection===savedConnection()&&selection?.targetPeerId===client.targetPeerId&&native?.targetPeerId===client.targetPeerId;
      if(native?.invitation&&current()){
        try{
          const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(native.invitation));
          const fingerprint=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
          if(current()&&await acknowledge({targetPeerId:client.targetPeerId,fingerprint},current)&&current()){
            nativeConnectionRef.current=Promise.resolve({...native,invitation:undefined});setIncomingInvitation(undefined);
          }
        }catch{/* Optional metadata receipt failure never changes authorization. */}
      }
    }
    const path = currentConnectionPath();
    const entryId = currentEntryClient()?.targetPeerId;
    void Promise.all([readDeviceProfile(), listServiceConnections()]).then(([profile, directory]) => {
      const entry = directory.find(service => service.targetPeerId === entryId);
      const route = path === 'relay' ? `经 ${entry?.label || entryId?.slice(-12) || '入口服务'} 中转` : '直连';
      return client.request({ type: 'device-name', name: defaultDeviceName(), onlyIfMissing: true, profile: { ...profile, route } });
    }).catch(() => {});
    // Permissions may be unchanged after reconnect, while the encrypted client
    // has been replaced. Make that identity reactive for the shared workspace.
    setAuthorizedClient(client);
    setFullService(permissions.fullService);
    setCanManage(permissions.canManage);
    setReady(true); setChecking(false); setError(false);
    setConnectionRecovery('ready');
    const selected = savedConnection();
    reportWorkspace({ phase: 'ready', ...(selected ? { service: { ...selected, id: selected.targetPeerId, label: selected.serviceName || location.host } } : {}) });
    if (isWorkspaceActive()) void preferDirectConnection();
    return permissions;
  };
  useEffect(() => {
    let stopped = false, pending = false, failures = 0;
    let accessPaused: ConnectionAccessError | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const verify = async () => {
      if (stopped || restoringNativeWindow.current || pending || invitationPending.current || connectInFlight.current) return;
      const selected = savedConnection();
      if (accessPaused && !canRetryConnectionAccess(selected, accessPaused)) return;
      if (failures && (document.hidden || !isWorkspaceActive())) return;
      if (!navigator.onLine) {
        setConnectionRecovery('offline');
        setChecking(true); setError(true); setConnectionMessage('网络已断开，恢复后会自动连接'); reportWorkspace({ phase: 'offline' }); return;
      }
      pending = true; clearTimeout(retry);
      const started = performance.now();
      const previous = currentSecureClient();
      try {
        if (IS_WORKSPACE_DOCUMENT && !savedConnection()) throw new Error('工作区的服务记录已移除，请重新添加服务。');
        const selectionKey = () => { const c = savedConnection(); return c ? JSON.stringify([c.targetPeerId, c.url, c.serviceOrigin]) : undefined; };
        const selectionBefore = selectionKey();
        nativeConnectionRef.current ??= window.veymuxDesktop?.getServiceConnection?.();
        const native = await nativeConnectionRef.current;
        if (stopped || restoringNativeWindow.current) return;
        // Native metadata only affects display. A newer selected target wins;
        // late results never authorize a device or replace a peer pin.
        if (native && selectionBefore === selectionKey() && (!savedConnection() || savedConnection()?.targetPeerId === native.targetPeerId)) {
          try {
            const url = normalizeServiceAddress(native.serviceOrigin || native.url);
            setNativeTarget({ url, serviceOrigin: url, label: native.label, targetPeerId: native.targetPeerId });
          } catch { /* Invalid display metadata retains the existing target. */ }
        }
        if (native?.invitation) { setIncomingInvitation(parseInviteLink(native.invitation)); setOpen(true); setChecking(false); return; }
        if (!savedConnection()) {
          if (incomingInvitation) { setChecking(false); return; }
          localPairing ??= (async () => {
            if (native?.targetPeerId) { await connectDevice({ ...native, targetPeerId: native.targetPeerId, serviceName: native.label }); return; }
            await connectOpenService();
          })();
          await localPairing;
          if (!savedConnection()) { if (!stopped) { setReady(false); setChecking(false); setError(false); } return; }
        }
        if (accessPaused) await retryConnectionAccess();
        if (stopped) return;
        await readPermissions(previous?.canSwitchTransport ? 2500 : 5000);
        if (accessPaused) { accessPaused = undefined; setAccessFailure(undefined); }
        failures = 0;
        performance.measure('veymux:connection-ready', { start: started, end: performance.now() });
      } catch (failure) {
        if (stopped || invitationPending.current || connectInFlight.current || failure instanceof Error && failure.message === 'SERVICE_SELECTION_CHANGED') return;
        const access = connectionAccessError(failure, { targetServiceId: savedConnection()?.targetPeerId });
        if (access?.context.targetServiceId && access.context.targetServiceId !== savedConnection()?.targetPeerId) return;
        if (access) {
          accessPaused = access; clearTimeout(retry); pauseConnectionAccess(access);
          setAccessFailure(access); setChecking(false); setOpen(false); setError(false);
          reportWorkspace({ phase: 'login', rendered: true });
          if (canRetryConnectionAccess(savedConnection(), access)) {
            retry = setTimeout(() => void verify(), 300);
          }
        } else {
          // Keep an already mounted terminal intact across sleep, Wi-Fi changes,
          // or a server restart. A socket is not the device's authorization.
          // A failed permission read can leave a half-open socket looking live.
          // Retire only that transport, never a newer replacement.
          if (previous && currentSecureClient() === previous) invalidateSecureTransport();
          setError(true); setChecking(true); localPairing = undefined;
          setConnectionMessage('连接暂未恢复，正在重试…');
          setConnectionRecovery(navigator.onLine ? 'reconnecting' : 'offline');
          reportWorkspace({ phase: 'reconnecting' });
          failures++;
          retry = setTimeout(() => void verify(), Math.min(5000, 300 * 2 ** Math.min(failures - 1, 5)));
          console.debug('[connection] retry', { elapsedMs: Math.round(performance.now() - started), attempt: failures, reason: failure instanceof Error ? failure.message : 'unknown' });
        }
      } finally { pending = false; }
    };
    resumeVerification.current = () => { accessPaused = undefined; failures = 0; };
    // Visibility and network events request a bounded health check. They do not
    // tear down a healthy channel or interrupt an upload simply for being old.
    const visible = () => { if (document.visibilityState === 'visible' && isWorkspaceActive()) void verify(); };
    const visibilityChanged = visible;
    const online = () => { failures = 0; visible(); };
    const activate = () => { useSidebarStore.getState().openLeft(); visible(); };
    window.addEventListener(WORKSPACE_VISIBILITY_EVENT, visible);
    window.addEventListener(WORKSPACE_ACTIVATE_EVENT, activate);
    // Only an explicit switch opens the sidebar via WORKSPACE_ACTIVATE_EVENT.
    // A restored workspace should open its terminal like the entry document.
    getWorkspaceHost()?.attach(workspaceKey(), window);
    void verify();
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('focus', visible);
    window.addEventListener('online', online);
    window.addEventListener('offline', visible);
    window.addEventListener('pageshow', visible);
    const network = (navigator as Navigator & { connection?: EventTarget }).connection;
    network?.addEventListener('change', online);
    window.addEventListener('auth:unauthorized', visible);
    window.addEventListener(SECURE_STATE_EVENT, visible);
    const timer = setInterval(visible, 30_000);
    return () => {
      stopped = true; clearTimeout(retry); clearInterval(timer);
      resumeVerification.current = undefined;
      window.removeEventListener(WORKSPACE_VISIBILITY_EVENT, visible);
      window.removeEventListener(WORKSPACE_ACTIVATE_EVENT, activate);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('focus', visible);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', visible);
      window.removeEventListener('pageshow', visible);
      network?.removeEventListener('change', online);
      window.removeEventListener('auth:unauthorized', visible);
      window.removeEventListener(SECURE_STATE_EVENT, visible);
    };
  }, []);
  const refresh = async (shareSessionIds: string[] = []) => {
    const client = currentSecureClient(); if (!client) return;
    setLoadingAccess(true); setAccessError('');
    try {
      let result = await client.request({ type: 'session-list' });
      if (canManage && shareSessionIds.length) {
        const listed = result.items as { sessionId: string; sourceSessionId?: string }[];
        const missing = [...new Set(shareSessionIds)].filter(id => !listed.some(session => session.sessionId === id || session.sourceSessionId === id));
        for (const id of missing) {
          // Attach the existing inventory entry without a guessed client grid.
          // The normal persistence/control chain ingests the resulting update.
          const response = await client.fetch('/api/terminal/session-inventory/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferredFrontendSessionId: id, requireExisting: true }) });
          if (!response.ok) throw new Error('SHARE_SESSION_UNAVAILABLE');
        }
        if (missing.length) result = await client.request({ type: 'session-list' });
      }
      setSessions(result.items as {sessionId: string; name: string; sourceSessionId?: string}[]);
    } catch (failure) { setAccessError(failure instanceof Error && failure.message === 'SHARE_SESSION_UNAVAILABLE' ? '此会话暂时无法分享，请确认终端仍在运行后重试。' : '暂时无法读取终端列表，请重试。'); }
    try {
      if (canManage) {
        const result = await client.request({ type: 'grants-list' });
        setInvitations((result.invitations ?? []) as PendingInvitation[]);
        const labels = (result.subjectLabels ?? {}) as Record<string, string>;
        const access = await client.request({ type: 'route-access' });
        const directory = await listServiceConnections();
        const routeGrants: FederationGrant[] = (Array.isArray(access.grants) ? access.grants as import('./browserIntegration').EntryRouteGrant[] : []).map(grant => ({ id: `route:${grant.id}`, subjectId: grant.subjectId, scope: { kind: 'service' }, actions: ['route.use'], routeTargetServiceId: grant.targetServiceId, routeTargetName: directory.find(service => service.targetPeerId === grant.targetServiceId)?.label || '指定服务', ...(grant.active ? {} : { revokedAt: grant.revokedAt ?? 0 }) }));
        setGrants([...(result.grants as FederationGrant[]), ...routeGrants].map(grant => ({ ...grant, label: labels[grant.subjectId], deviceProfile: (result.deviceProfiles as Record<string, DeviceProfile> | undefined)?.[grant.subjectId] })));
      } else {
        setInvitations([]);
        const result = await client.request({ type: 'permissions' });
        setGrants((result.grants ?? []) as FederationGrant[]);
      }
    } catch { setAccessError('暂时无法读取设备权限，请重试。'); }
    finally { setLoadingAccess(false); }
  };
  useEffect(() => {
    const show = (event: Event) => { const request = (event as CustomEvent<SessionShareRequest>).detail; setShareRequest(request); setOpen(true); if (ready) void refresh(request?.inviteSessionIds || (request?.inviteSessionId ? [request.inviteSessionId] : [])); };
    window.addEventListener(OPEN_SERVICE_ACCESS_EVENT, show);
    return () => window.removeEventListener(OPEN_SERVICE_ACCESS_EVENT, show);
  }, [ready, canManage]);
  const [inviteAddresses, setInviteAddresses] = useState<{ url: string; label: string }[]>([]);
  const inviteSetup = useRef<{ serviceId: string; url: string; fingerprint: string; origins: string[] }>();
  const inviteSetupLoading = useRef<Promise<void>>();
  useEffect(() => {
    if (!open || !canManage) return;
    let canceled = false;
    inviteSetup.current = undefined;
    setInviteAddresses([]);
    inviteSetupLoading.current = (async () => {
      const client = await getActiveClient();
      const response = await client.fetch('/api/terminal/settings');
      const settings = await response.json();
      if (canceled) return;
      const local = (settings.localAccess ?? {}) as { url?: unknown; status?: unknown; interfaces?: unknown; onboardingUrl?: unknown; caFingerprint?: unknown };
      const items: { url: string; label: string }[] = [];
      const localOrigins: string[] = [];
      const push = (url: string, label: string) => {
        try {
          const origin = new URL(url);
          if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) return;
          const key = origin.origin;
          localOrigins.push(key);
          if (key === location.origin || items.some(item => item.url === key)) return;
          items.push({ url: key, label });
        } catch { /* Ignore unusable address entries. */ }
      };
      if (local.status === 'active' && typeof local.url === 'string') push(local.url, '服务域名');
      if (Array.isArray(local.interfaces)) for (const entry of local.interfaces) {
        const item = entry as { url?: unknown; label?: unknown; name?: unknown };
        if (typeof item.url !== 'string') continue;
        push(item.url, (typeof item.label === 'string' && item.label) || (typeof item.name === 'string' && item.name) || 'IP 地址');
      }
      setInviteAddresses(items);
      inviteSetup.current = typeof local.onboardingUrl === 'string' && typeof local.caFingerprint === 'string' && local.status !== 'loopback-only'
        ? { serviceId: client.targetPeerId, url: local.onboardingUrl, fingerprint: local.caFingerprint, origins: localOrigins } : undefined;
    })().catch(() => { /* The address list only feeds invite options; keep defaults on failure. */ });
    return () => { canceled = true; };
  }, [open, canManage, displayOrigin]);
  const openOtherDesktopService = async (intent: ConnectionIntent): Promise<boolean> => {
    const desktop = window.veymuxDesktop;
    if (!desktop?.openServiceConnection || !intent.targetPeerId) return false;
    const generation = pageGeneration.current;
    nativeConnectionRef.current ??= desktop.getServiceConnection?.();
    const native = await nativeConnectionRef.current;
    if (generation !== pageGeneration.current) throw new Error('SERVICE_SELECTION_CHANGED');
    if (restoreNativeWindow(native)) return true;
    const request = desktopConnectionIntent(intent);
    // The shell owns this window's identity, even if an older page has already
    // selected another target. Password/invite acceptance for this window stays local.
    const selected = savedConnection();
    const owner = native || (selected ? { ...selected, id: selected.targetPeerId, label: selected.serviceName || '' } : undefined);
    if (!owner || sameService(owner, request.connection)) return false;
    await openDesktopService(desktop, request.connection, request.invitation);
    setOpen(false);
    return true;
  };
  useEffect(() => window.veymuxDesktop?.onIncomingInvitation?.(invitation => {
    try {
      const intent = parseInviteLink(invitation);
      // A permission read started before this handoff must not dismiss or
      // acknowledge a new invitation using the window's existing grant.
      pageGeneration.current++;
      invitationPending.current = true;
      nativeConnectionRef.current = window.veymuxDesktop?.getServiceConnection?.();
      setIncomingInvitation(intent); setDesktopInvitation(undefined); setOpen(true); setError(false);
    } catch { setAccessError('邀请链接无效，请重新复制。'); setOpen(true); }
  }), []);
  const connect = async (intent: ConnectionIntent) => {
    connectInFlight.current++;
    const clearHandoff = stageDesktopInvitation(intent);
    try {
    if (await openOtherDesktopService(intent)) return;
    if (!intent.pairingCode && !intent.routeCode && savedConnection()?.targetPeerId !== intent.targetPeerId && getWorkspaceHost()) {
      const service = { ...intent, id: intent.targetPeerId, label: intent.serviceName || new URL(intent.serviceOrigin || intent.url).host };
      await saveServiceConnection(service);
      if (activateServiceWorkspace(service)) { setOpen(false); return; }
    }
    await connectDevice(intent);
    setSharedLayout(intent.viewLayout);
    try { sessionStorage.setItem(`veymux:shared-layout:${intent.targetPeerId}`, intent.viewLayout || 'single'); } catch { /* Optional layout preference. */ }
    if (intent.viewMode) try { sessionStorage.setItem(`veymux:shared-view:${intent.targetPeerId}`, intent.viewMode); } catch { /* optional display preference */ }
    setRemoteSession(undefined); sessionStorage.removeItem(OPEN_SESSION_KEY);
    setServiceName(intent.serviceName ?? new URL(intent.url).hostname);
    const permissions = await readPermissions();
    setDesktopInvitation(reusableInvitationGrant(intent, permissions.grants) ? intent : undefined);
    setAccessFailure(undefined); resumeVerification.current?.();
    if (nativeConnectionRef.current) nativeConnectionRef.current = nativeConnectionRef.current.then(value => value ? { ...value, invitation: undefined } : null);
    setIncomingInvitation(undefined);setOpen(false); setError(false);
    } finally { clearHandoff(); connectInFlight.current--; }
  };
  const connectWithPassword = async (intent: ConnectionIntent, password: string) => {
    if (await openOtherDesktopService(intent)) return;
    await authenticateKnownConnection(intent, password);
    if (accessFailure) await recoverAccess(); else await readPermissions();
    setOpen(false);
  };
  const openService = async (service: ServiceConnection) => {
    const desktop = window.veymuxDesktop;
    if (desktop?.openServiceConnection) {
      nativeConnectionRef.current ??= desktop.getServiceConnection?.();
      const native = await nativeConnectionRef.current;
      if (native && sameService(native, service) && restoreNativeWindow(native)) return;
      await openDesktopService(desktop, service);
      setOpen(false); return;
    }
    if (activateServiceWorkspace(service)) { setOpen(false); return; }
    if (service.targetPeerId) try { await connect({ ...service, targetPeerId: service.targetPeerId, serviceName: service.label }); return; }
    catch (error) { if (!(error instanceof DeviceAuthorizationRequired)) throw error; }
    return connectServiceAddress(service.serviceOrigin || service.url);
  };
  useEffect(() => {
    const openSaved = (event: Event) => {
      void openService((event as CustomEvent<ServiceConnection>).detail).catch(failure => {
        setOpen(true); setAccessError(failure instanceof Error ? failure.message : '暂时无法打开服务');
      });
    };
    window.addEventListener(OPEN_SAVED_SERVICE_EVENT, openSaved);
    return () => window.removeEventListener(OPEN_SAVED_SERVICE_EVENT, openSaved);
  });
  const addService = async (input: string, password?: string) => {
    if (window.veymuxDesktop?.openServiceConnection) {
      await addDesktopService(window.veymuxDesktop, input);
      setOpen(false); return;
    }
    if (input.includes('#veymux-invite=')) {
      if (new URL(input).protocol === 'http:' && new URL(input).origin !== location.origin) {
        location.assign(input); return;
      }
      const connection = parseInviteLink(input, { httpTransport: location.protocol === 'http:' });
      if (password !== undefined && connection.routeOnly) { await authenticateKnownConnection(connection, password); await readPermissions(); setOpen(false); return; }
      try { await connect(connection); } catch (error) { if (connection.routeOnly && error instanceof DeviceAuthorizationRequired) return { passwordRequired: true }; throw error; }
      return;
    }
    return connectServiceAddress(normalizeServiceAddress(input), password);
  };
  const invite = async (input: FederationInviteInput) => {
    const client = await getActiveClient();
    await inviteSetupLoading.current;
    const { includeBackup = true, showAccessGuide, entryAddress, viewMode, viewLayout, ...grantInput } = input;
    const selected = savedConnection();
    const backups = selected ? connectionRoutes(selected) : [];
    let backup: { url: string; targetPeerId: string; routeCode: string; onboarding?: { url: string; fingerprint: string } } | undefined;
    if (includeBackup && backups.length) {
      for (const route of backups) try {
        const invitation = await createEntryInvitation({ ...selected!, targetPeerId: client.targetPeerId }, route, { ...(input.reusable ? { reusable: true } : {}), ...(input.linkExpiresAt === undefined ? {} : { linkExpiresAt: input.linkExpiresAt }) });
        backup = { ...route, routeCode: invitation.routeCode, onboarding: invitation.onboarding }; break;
      } catch { /* Only an entry administrator can delegate that entry. */ }
      if (!backup) throw new Error('无法分享备用连接：需要入口管理员授权。也可以关闭此选项，生成直接连接邀请。');
    }
    let targetUrl = selected?.serviceOrigin || selected?.url || location.origin;
    const setup = inviteSetup.current;
    if (!entryAddress && new URL(targetUrl).protocol === 'http:' && setup?.serviceId === client.targetPeerId) {
      const hostname = new URL(targetUrl).hostname;
      const secureOrigins = setup.origins.filter(origin => new URL(origin).protocol === 'https:');
      targetUrl = secureOrigins.find(origin => new URL(origin).hostname === hostname) || secureOrigins[0] || targetUrl;
    }
    if (entryAddress) {
      try { targetUrl = new URL(entryAddress).origin; } catch { throw new Error('邀请接入地址无效。'); }
    }
    if (viewMode && grantInput.scope.kind === 'sessions') {
      for (const sessionId of grantInput.scope.sessionIds) {
        const response = await client.fetch(`/api/terminal/${encodeURIComponent(sessionId)}/view-mode`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: viewMode }) });
        if (!response.ok) throw new Error('无法保存邀请的默认显示方式，请重试');
      }
    }
    const result = await client.request({ type: 'invite-create', ...grantInput });
    if (typeof result.code !== 'string' || typeof result.expiresAt !== 'number' && result.expiresAt !== null) throw new Error('暂时无法生成邀请。');
    window.dispatchEvent(new Event('veymux:sharing-changed'));
    await refresh();
    let url = createInviteLink({ showAccessGuide, viewMode, viewLayout, v: 1, serviceId: client.targetPeerId, code: result.code, entryUrl: backup?.url || targetUrl, serviceUrl: targetUrl, name: serviceName, entryServiceId: backup?.targetPeerId, routeCode: backup?.routeCode });
    const hostname = new URL(targetUrl).hostname;
    const localHostname = hostname.endsWith('.local') || /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname) || hostname.startsWith('[fd') || hostname.startsWith('[fc');
    if (showAccessGuide !== false && !backup && localHostname && setup?.serviceId === client.targetPeerId && setup.origins.includes(new URL(targetUrl).origin)) {
      try { url = createOnboardingInviteLink(url, setup.url); }
      catch { throw new Error('证书引导地址暂不可用，请重新打开分享后重试。'); }
    }
    if (showAccessGuide !== false && backup?.onboarding) url = createOnboardingInviteLink(url, backup.onboarding.url);
    const certificate = backup?.onboarding?.fingerprint || setup?.fingerprint;
    return { id: typeof result.invitationId === 'string' ? result.invitationId : undefined, url, ...(url.startsWith('http:') && certificate ? { certificateFingerprint: certificate } : {}), expiresAt: result.expiresAt };
  };
  const recoverAccess = async (expectedTarget = savedConnection()?.targetPeerId) => {
    if (expectedTarget !== savedConnection()?.targetPeerId) throw new Error('SERVICE_SELECTION_CHANGED');
    resumeConnectionAccess();
    try {
      await readPermissions();
      resumeVerification.current?.(); setAccessFailure(undefined);
    } catch (failure) {
      const access = connectionAccessError(failure, { targetServiceId: savedConnection()?.targetPeerId });
      if (access) { pauseConnectionAccess(access); setAccessFailure(access); }
      throw failure;
    }
  };
  const closeAccessPanel = () => {
    if (incomingInvitation) {
      void window.veymuxDesktop?.dismissServiceInvitation?.().catch(() => {});
      if (nativeConnectionRef.current) nativeConnectionRef.current = nativeConnectionRef.current.then(value => value ? { ...value, invitation: undefined } : value);
      setIncomingInvitation(undefined);
    }
    setOpen(false); setShareRequest(undefined);
  };
  return <>
    <div className="h-full min-h-0" style={accessFailure ? { visibility: 'hidden' } : undefined}
      ref={element => element?.toggleAttribute('inert', !!accessFailure)} aria-hidden={accessFailure ? true : undefined}>
    {ready ? fullService && !remoteSession ? children : <Suspense fallback={null}><SessionAccessView client={authorizedClient!} desktopInvitation={desktopInvitation} initialSessionId={remoteSession} initialViewLayout={sharedLayout || savedConnection()?.viewLayout} initialViewMode={savedConnection()?.viewMode} /></Suspense> : accessFailure ? null : checking && !error && !open ? <StartupScreen
      status={showConnectionDetails ? '连接时间较长，仍在等待服务…' : connectionMessage}
      detail={showConnectionDetails ? displayName : undefined}
      actionLabel={showConnectionDetails ? '管理服务' : undefined}
      onAction={() => setOpen(true)}
    /> : checking ? <div className="flex h-full min-h-0 flex-col items-center justify-center bg-[var(--chrome-bg)] px-6 text-foreground">
      <div className="flex w-full max-w-xs flex-col items-center text-center">
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2 text-muted-foreground" aria-hidden="true">
          <Terminal size={24} strokeWidth={1.5} />
        </div>
        <h1 className="max-w-full truncate text-base font-medium tracking-tight" title={displayName}>{displayName}</h1>
        <div role="status" className="mt-2 flex max-w-full items-center justify-center gap-2 text-xs leading-5 text-muted-foreground">
          {!error && <LoaderCircle size={13} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          <span>{connectionMessage}</span>
        </div>
        {error && <p className="mt-2 text-xs leading-5 text-muted-foreground">{t(savedConnection() ? 'login.savedConnectionRetained' : 'login.continueAfterReconnect')}</p>}
        <button type="button" className="mt-6 min-h-11 rounded-lg px-4 text-xs text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={() => setOpen(true)}>管理服务</button>
      </div>
    </div> : <><div className="fixed left-0 right-0 top-[var(--safe-top-inset)] z-chrome sm:right-auto sm:w-72"><ServiceSwitcher /></div><LoginScreen serviceOrigin={displayOrigin} onManageServices={() => setOpen(true)} focusEnabled={!open} onLoginSuccess={() => { void readPermissions().catch(() => setError(true)); }} /></>}
    </div>
    {accessFailure && <AccessRecoveryScreen key={JSON.stringify([accessFailure.code, accessFailure.context])} failure={accessFailure} target={savedConnection()} settingsOpen={open} onRecovered={() => recoverAccess(accessFailure.context.targetServiceId)} onSettings={() => setOpen(true)} />}
    {open && <ErrorBoundary key={accessPanelKey} fallback={<ServiceAccessPanelFallback onClose={closeAccessPanel} onRetry={() => setAccessPanelKey(value => value + 1)} />}><FederationAccessPanel initialShareSessionId={shareRequest?.inviteSessionId} initialShareSessionIds={shareRequest?.inviteSessionIds} initialViewLayout={shareRequest?.viewLayout} initialViewMode={shareRequest?.viewMode} onConnect={connect} onClose={closeAccessPanel} onAddService={addService} onOpenService={openService} onConnectWithPassword={connectWithPassword} paired={ready || !!savedConnection()} initialInvite={incomingInvitation} initialServicePage={accessFailure && savedConnection() ? { kind: accessFailure.code === 'RELAY_AUTHORIZATION_REQUIRED' ? 'routes' : 'edit', service: { ...savedConnection()!, id: savedConnection()!.targetPeerId, label: displayName } } : undefined} currentServiceName={displayName} currentServiceId={currentSecureClient()?.targetPeerId || savedConnection()?.targetPeerId} currentServiceOrigin={displayOrigin} currentIdentity={deviceIdentity} grants={grants} sessions={sessions} loading={loadingAccess} loadError={accessError} onRetry={() => void refresh()}
      onRename={async (subjectId, name) => { await (await getActiveClient()).request({ type: 'device-name', subjectId, name }); await refresh(); }}
      hasBackup={!!savedConnection() && connectionRoutes(savedConnection()!).length > 0} inviteAddresses={inviteAddresses} onCreateInvite={canManage ? invite : undefined}
      invitations={canManage ? invitations : []} onRevokeInvitation={canManage ? async invitationId => { try { const result = await (await getActiveClient()).request({ type: 'invite-revoke', invitationId }); if (result.revoked !== true) throw new Error('INVITATION_NOT_PENDING'); } finally { await refresh(); } } : undefined}
      onRevoke={canManage ? async grantId => { await (await getActiveClient()).request(grantId.startsWith('route:') ? { type: 'route-revoke', grantId: grantId.slice(6) } : { type: 'revoke', grantId }); await refresh(); } : undefined} /></ErrorBoundary>}
  </>;
}
