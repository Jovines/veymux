import { readSqliteValue, writeSqliteValue, getSqliteValueToken } from '../utils/sqliteValue.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DirectTargetConfig } from './directRoutes.js';
import { relayServiceMetadata, type RelayServiceMetadata } from './serviceMetadata.js';
export type RoutePrincipal =
  | { kind: 'relay'; id: string; tokenHash: string }
  | { kind: 'self-relay'; serviceId: string }
  | { kind: 'client'; subjectId: string; serviceId: string };
interface RelayRecord { id: string; token: string; targets: string[] }
const validId = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(x);
const digest = (s: string) => createHash('sha256').update(s).digest();
/** Target directory is re-read on every permission check; invalid config denies all. */
export class RouteAccess {
  private tickets = new Map<string, { subjectId: string; serviceId: string; expiresAt: number }>();
  private selfRelayTickets = new Map<string, { serviceId: string; expiresAt: number; metadata: RelayServiceMetadata }>();
  private serviceMetadata = new Map<string, RelayServiceMetadata>();
  selfRelayMetadata(serviceId: string): RelayServiceMetadata { return { ...this.serviceMetadata.get(serviceId) }; }
  constructor(private filePath: string, private now: () => number = Date.now, private canRouteSubject: (subjectId: string, serviceId: string) => boolean = () => false,
    private additionalTargets: () => DirectTargetConfig[] = () => [], private additionalTargetIds: () => string[] = () => []) {}
  private cachedRegistryToken: string | null = null;
  private cachedRegistry: { relays: RelayRecord[]; directTargets: DirectTargetConfig[] } = { relays: [], directTargets: [] };
  private registry(): { relays: RelayRecord[]; directTargets: DirectTargetConfig[] } {
    const token = getSqliteValueToken(this.filePath);
    if (token === this.cachedRegistryToken) return this.cachedRegistry;
    const empty = { relays: [], directTargets: [] };
    try {
      const data = readSqliteValue<{ relays?:RelayRecord[]; directTargets?:DirectTargetConfig[] }>(this.filePath);
      const nextToken = getSqliteValueToken(this.filePath);
      if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(k => !['relays', 'directTargets'].includes(k))
        || (data.relays !== undefined && !Array.isArray(data.relays)) || (data.directTargets !== undefined && !Array.isArray(data.directTargets))) {
        this.cachedRegistry = empty; this.cachedRegistryToken = nextToken; return empty;
      }
      const relays = data.relays ?? [], directTargets = data.directTargets ?? [];
      if (relays.length > 64 || directTargets.length > 64) { this.cachedRegistry = empty; this.cachedRegistryToken = nextToken; return empty; }
      const ids = new Set<string>();
      for (const r of relays) {
        if (!r || Object.keys(r).some(k => !['id', 'token', 'targets'].includes(k)) || !validId(r.id) || ids.has(r.id) || typeof r.token !== 'string' || r.token.length < 32 || /[\r\n]/.test(r.token) || !Array.isArray(r.targets) || r.targets.length > 64 || !r.targets.every(validId)) {
          this.cachedRegistry = empty; this.cachedRegistryToken = nextToken; return empty;
        }
        ids.add(r.id);
      }
      const targetIds = new Set<string>();
      for (const target of directTargets) {
        if (!target || typeof target !== 'object' || Array.isArray(target) || Object.keys(target).some(key => !['serviceId', 'url', 'caPath', 'label'].includes(key))
          || (target.label !== undefined && (typeof target.label !== 'string' || target.label.length > 120)) || !validId(target.serviceId) || targetIds.has(target.serviceId) || typeof target.url !== 'string' || (target.caPath !== undefined && typeof target.caPath !== 'string')) {
          this.cachedRegistry = empty; this.cachedRegistryToken = nextToken; return empty;
        }
        const url = new URL(target.url);
        if (!['https:', 'wss:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['/', '/api/federation/secure'].includes(url.pathname)) {
          this.cachedRegistry = empty; this.cachedRegistryToken = nextToken; return empty;
        }
        targetIds.add(target.serviceId);
      }
      this.cachedRegistry = { relays, directTargets };
      this.cachedRegistryToken = nextToken;
      return this.cachedRegistry;
    } catch { return empty; }
  }
  private relays(): RelayRecord[] { return this.registry().relays; }
  issueRouteTicket(subjectId: string, serviceId: string): { routeToken: string; expiresAt: number } {
    if (!validId(subjectId) || !validId(serviceId) || !this.canRouteSubject(subjectId, serviceId) || !this.hasConfiguredTarget(serviceId)) throw new Error('ROUTE_UNAVAILABLE');
    for (const [key, value] of this.tickets) if (value.expiresAt <= this.now()) this.tickets.delete(key);
    if (this.tickets.size >= 1024) throw new Error('ROUTE_TICKET_LIMIT');
    const routeToken = randomBytes(32).toString('base64url'); const expiresAt = this.now() + 30_000;
    this.tickets.set(digest(routeToken).toString('hex'), { subjectId, serviceId, expiresAt });
    return { routeToken, expiresAt };
  }
  /** A Noise-authenticated service can advertise only its own identity. The
   * short-lived token merely transfers that identity onto the relay socket; it
   * grants neither route use nor target-service access. */
  issueSelfRelayTicket(serviceId: string, metadata?: unknown): { selfRelayToken: string; expiresAt: number } {
    if (!validId(serviceId)) throw new Error('INVALID_SELF_RELAY_IDENTITY');
    for (const [key, value] of this.selfRelayTickets) if (value.expiresAt <= this.now()) this.selfRelayTickets.delete(key);
    if (this.selfRelayTickets.size >= 1024) throw new Error('SELF_RELAY_TICKET_LIMIT');
    const selfRelayToken = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + 30_000;
    this.selfRelayTickets.set(digest(selfRelayToken).toString('hex'), { serviceId, expiresAt, metadata: relayServiceMetadata(metadata) });
    return { selfRelayToken, expiresAt };
  }
  /** Single-use, fail-closed transfer from the authenticated Noise channel to
   * the opaque relay transport. */
  authenticateSelfRelay(selfRelayToken?: string | null): RoutePrincipal | null {
    if (!selfRelayToken || selfRelayToken.length > 512) return null;
    const key = digest(selfRelayToken).toString('hex');
    const ticket = this.selfRelayTickets.get(key); this.selfRelayTickets.delete(key);
    if (!ticket || ticket.expiresAt <= this.now()) return null;
    // Publish only after the single-use ticket is consumed. It is bound to the
    // authenticated service ID, cannot authorize routes, and is never persisted.
    this.serviceMetadata.delete(ticket.serviceId);
    if (this.serviceMetadata.size >= 256) this.serviceMetadata.delete(this.serviceMetadata.keys().next().value!);
    this.serviceMetadata.set(ticket.serviceId, ticket.metadata);
    return { kind: 'self-relay', serviceId: ticket.serviceId };
  }
  /** Called once before upgrading. A route ticket is consumed even if expired. */
  authenticate(authorization?: string, routeToken?: string | null): RoutePrincipal | null {
    if (authorization && routeToken) return null;
    if (authorization) {
      if (!authorization.startsWith('Bearer ') || authorization.length > 4096) return null;
      const tokenHash = digest(authorization.slice(7));
      const relay = this.relays().find(r => timingSafeEqual(digest(r.token), tokenHash));
      return relay ? { kind: 'relay', id: relay.id, tokenHash: tokenHash.toString('hex') } : null;
    }
    if (!routeToken || routeToken.length > 512) return null;
    const key = digest(routeToken).toString('hex'); const ticket = this.tickets.get(key); this.tickets.delete(key);
    if (!ticket || ticket.expiresAt <= this.now() || !this.canRouteSubject(ticket.subjectId, ticket.serviceId) || !this.hasConfiguredTarget(ticket.serviceId)) return null;
    return { kind: 'client', subjectId: ticket.subjectId, serviceId: ticket.serviceId };
  }
  allowRegister(principal: RoutePrincipal, serviceId: string): boolean {
    if (principal.kind === 'self-relay') return principal.serviceId === serviceId;
    return principal.kind === 'relay' && this.relays().some(r => r.id === principal.id && digest(r.token).toString('hex') === principal.tokenHash && r.targets.includes(serviceId));
  }
  allowRoute(principal: RoutePrincipal, serviceId: string): boolean {
    return principal.kind === 'client' && principal.serviceId === serviceId && this.canRouteSubject(principal.subjectId, serviceId) && this.hasConfiguredTarget(serviceId);
  }
  hasConfiguredTarget(serviceId: string): boolean {
    if (!validId(serviceId)) return false;
    const registry = this.registry();
    return registry.relays.some(relay => relay.targets.includes(serviceId)) || registry.directTargets.some(target => target.serviceId === serviceId)
      || this.additionalTargets().some(target => target.serviceId === serviceId) || this.additionalTargetIds().includes(serviceId);
  }
  addDirectTarget(target: DirectTargetConfig): void {
    const url = new URL(target.url);
    if (!validId(target.serviceId) || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_DIRECT_TARGET');
    let data: { relays?: RelayRecord[]; directTargets?: DirectTargetConfig[] };
    try { data = readSqliteValue(this.filePath) ?? {}; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; data = {}; }
    const registry = this.registry();
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !['relays', 'directTargets'].includes(key))
      || (data.relays !== undefined && (!Array.isArray(data.relays) || data.relays.length !== registry.relays.length))
      || (data.directTargets !== undefined && (!Array.isArray(data.directTargets) || data.directTargets.length !== registry.directTargets.length))) throw new Error('INVALID_ROUTE_REGISTRY');
    if (this.hasConfiguredTarget(target.serviceId)) return;
    if (registry.directTargets.length >= 64) throw new Error('ROUTE_TARGET_LIMIT');
    data.directTargets = [...registry.directTargets, { serviceId: target.serviceId, url: url.origin }];
    writeSqliteValue(this.filePath, data);
  }
  configuredDirectTargets(): DirectTargetConfig[] {
    const explicit = this.registry().directTargets;
    const overridden = new Set(explicit.map(target => target.serviceId));
    const targets = new Map(this.additionalTargets().filter(target => !overridden.has(target.serviceId)).map(target => [JSON.stringify([target.serviceId, target.url]), target]));
    for (const target of explicit) targets.set(JSON.stringify([target.serviceId, target.url]), target);
    return [...targets.values()];
  }
  configuredTargets(): Array<{ serviceId: string; url?: string; label?: string }> {
    const registry = this.registry();
    const targets = new Map<string, { serviceId: string; url?: string; label?: string }>();
    for (const relay of registry.relays) for (const serviceId of relay.targets) targets.set(serviceId, { serviceId });
    for (const target of this.configuredDirectTargets()) {
      const url = new URL(target.url); url.protocol = 'https:';
      targets.set(target.serviceId, { serviceId: target.serviceId, url: url.origin, ...(target.label ? { label: target.label } : {}) });
    }
    for (const serviceId of this.additionalTargetIds()) if (validId(serviceId) && !targets.has(serviceId)) targets.set(serviceId, { serviceId });
    return [...targets.values()];
  }
}
