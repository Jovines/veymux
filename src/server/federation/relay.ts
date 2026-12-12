import { RELAY_PROVIDER_CONNECT_TIMEOUT_MS, RELAY_ROUTE_OPEN_TIMEOUT_MS, RELAY_MAX_FRAME_BYTES, RELAY_MAX_BUFFERED_BYTES } from './streamLimits.js';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { WebSocket, RawData } from 'ws';

/** This layer routes opaque application ciphertext; it never authorizes terminal operations. */
export type RelayFrame =
  | { type: 'register'; serviceIds: string[]; ttlMs: number; protectedServiceIds?: string[]; binaryFrames?: boolean }
  | { type: 'open'; streamId: string; serviceId: string; binaryFrames?: boolean }
  | { type: 'opened'; streamId: string; binaryFrames?: boolean }
  | { type: 'data'; streamId: string; payload: string; encoding?: 'base64' }
  | { type: 'close'; streamId: string; reason?: string; code?: 'RELAY_AUTHORIZATION_REQUIRED' | 'RELAY_SELF_TARGET' | 'TARGET_PASSWORD_REQUIRED' | 'TARGET_SECURITY_UPGRADE_REQUIRED' };
export interface RelayLimits {
  maxFrameBytes?: number; maxBufferedBytes?: number; maxStreams?: number;
  heartbeatMs?: number; maxRouteTtlMs?: number; connectTimeoutMs?: number; routeTimeoutMs?: number;
}
const defaults = { maxFrameBytes: RELAY_MAX_FRAME_BYTES, maxBufferedBytes: RELAY_MAX_BUFFERED_BYTES,
  maxStreams: 128, heartbeatMs: 30_000, maxRouteTtlMs: 90_000, connectTimeoutMs: RELAY_PROVIDER_CONNECT_TIMEOUT_MS, routeTimeoutMs: RELAY_ROUTE_OPEN_TIMEOUT_MS };
type Limits = typeof defaults;
const BINARY_DATA_TAG = 0x01;
const identifier = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(v);
function isValidBase64(s: string): boolean {
  const len = s.length;
  if ((len & 3) !== 0) return false;
  if (len === 0) return true;
  let end = len;
  if (s.charCodeAt(end - 1) === 61) {
    end--;
    if (s.charCodeAt(end - 1) === 61) end--;
  }
  for (let i = 0; i < end; i++) {
    const c = s.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47)) return false;
  }
  return true;
}
function rawToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw as ArrayBuffer);
}
function parseBinaryDataFrame(raw: RawData, limits: Limits): { streamId: string; payload: Buffer } {
  const buf = rawToBuffer(raw);
  if (buf.byteLength > limits.maxFrameBytes || buf.byteLength < 2 || buf[0] !== BINARY_DATA_TAG) {
    throw new Error('Invalid binary relay frame');
  }
  const idLen = buf[1];
  if (idLen < 1 || idLen > 160 || 2 + idLen > buf.byteLength) throw new Error('Invalid binary relay frame');
  const streamId = buf.toString('utf8', 2, 2 + idLen);
  if (!identifier(streamId)) throw new Error('Invalid binary relay frame');
  return { streamId, payload: buf.subarray(2 + idLen) };
}
function encodeBinaryDataFrame(streamId: string, payload: Uint8Array): Buffer {
  const idLen = Buffer.byteLength(streamId);
  const frame = Buffer.allocUnsafe(2 + idLen + payload.byteLength);
  frame[0] = BINARY_DATA_TAG;
  frame[1] = idLen;
  frame.write(streamId, 2, idLen, 'utf8');
  frame.set(payload, 2 + idLen);
  return frame;
}
function parse(raw: RawData, limits: Limits): RelayFrame {
  const buf = rawToBuffer(raw);
  if (buf.byteLength > limits.maxFrameBytes) throw new Error('Frame exceeds budget');
  const f = JSON.parse(buf.toString()) as RelayFrame;
  if (f.type === 'register') {
    if (!Array.isArray(f.serviceIds) || f.serviceIds.length > 64 || !f.serviceIds.every(identifier)
      || !Number.isFinite(f.ttlMs) || f.ttlMs <= 0
      || (f.protectedServiceIds !== undefined && (!Array.isArray(f.protectedServiceIds) || f.protectedServiceIds.length > 64 || !f.protectedServiceIds.every(id => identifier(id) && f.serviceIds.includes(id))))) throw new Error('Invalid registration');
  } else if (!identifier(f.streamId) || !['open', 'opened', 'data', 'close'].includes(f.type)
    || (f.type === 'open' && !identifier(f.serviceId))
    || (f.type === 'data' && (typeof f.payload !== 'string' || (f.encoding !== undefined && f.encoding !== 'base64')))) throw new Error('Invalid frame');
  return f;
}
function send(ws: WebSocket, frame: RelayFrame, limits: Limits): boolean {
  const data = JSON.stringify(frame);
  if (ws.readyState !== 1) return false;
  const byteLen = Buffer.byteLength(data);
  if (byteLen > limits.maxFrameBytes || ws.bufferedAmount + byteLen > limits.maxBufferedBytes) {
    ws.close(1013, 'Relay budget exceeded'); return false;
  }
  ws.send(data); return true;
}
function sendBinary(ws: WebSocket, streamId: string, payload: Uint8Array, limits: Limits): boolean {
  if (ws.readyState !== 1) return false;
  const frame = encodeBinaryDataFrame(streamId, payload);
  if (frame.byteLength > limits.maxFrameBytes || ws.bufferedAmount + frame.byteLength > limits.maxBufferedBytes) {
    ws.close(1013, 'Relay budget exceeded'); return false;
  }
  ws.send(frame); return true;
}
function watch(ws: WebSocket, limits: Limits, cleanup: () => void): void {
  let alive = true;
  const timer = setInterval(() => {
    if (!alive || ws.readyState !== 1) { ws.terminate(); return; }
    alive = false; ws.ping();
  }, limits.heartbeatMs);
  timer.unref?.();
  ws.on('pong', () => { alive = true; });
  ws.once('close', () => { clearInterval(timer); cleanup(); });
  ws.on('error', () => { ws.terminate(); });
}
/** In-process wire used only for explicitly configured direct routes. */
class MemoryWire extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  peer!: MemoryWire;
  send(data: string | Uint8Array) {
    if (this.readyState !== 1 || this.peer.readyState !== 1) return;
    const isBinary = typeof data !== 'string';
    const bytes = typeof data === 'string'
      ? Buffer.from(data)
      : Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    this.bufferedAmount += bytes.length;
    queueMicrotask(() => {
      this.bufferedAmount -= bytes.length;
      if (this.readyState === 1 && this.peer.readyState === 1) this.peer.emit('message', bytes, isBinary);
    });
  }
  ping() { queueMicrotask(() => { if (this.readyState === 1 && this.peer.readyState === 1) this.emit('pong'); }); }
  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3; this.emit('close', code, Buffer.from(reason));
    this.peer.close(code, reason);
  }
  terminate() { this.close(1006); }
}
function memoryPair(): [WebSocket, WebSocket] {
  const left = new MemoryWire(); const right = new MemoryWire(); left.peer = right; right.peer = left;
  return [left as unknown as WebSocket, right as unknown as WebSocket];
}
interface Peer<P> { ws: WebSocket; principal: P; streams: Map<string, Stream<P>>; binaryFrames: boolean }
interface Stream<P> {
  owner: Peer<P>; ownerId: string; ownerBinary: boolean; provider: Peer<P>; providerId: string; serviceId: string;
  opened: boolean; expires: number; attempted: Set<Peer<P>>; deadline?: ReturnType<typeof setTimeout>;
}
export interface RelayRouterOptions<P> extends RelayLimits {
  requirePasswordProtectedTargets?: boolean;
  isLocalTarget?: (serviceId: string) => boolean;
  /** Authenticate every incoming connection, before accepting registrations or opens. */
  authenticate: (context: unknown) => Promise<P | null> | P | null;
  /** Explicit permission to advertise a target, distinct from permission to use it. */
  allowRegister: (principal: P, serviceId: string) => boolean;
  allowRoute: (principal: P, serviceId: string) => boolean;
}
export class RelayRouter<P = string> {
  private limits: Limits;
  private peers = new Set<Peer<P>>();
  private routes = new Map<string, Map<Peer<P>, { expires: number; retryAfter: number; error?: 'TARGET_PASSWORD_REQUIRED' | 'TARGET_SECURITY_UPGRADE_REQUIRED' }>>();
  private sweep: ReturnType<typeof setInterval>;
  private directPeers = new WeakMap<Peer<P>, string>();
  private stopped = false;
  constructor(private options: RelayRouterOptions<P>) {
    this.limits = { ...defaults, ...options };
    this.sweep = setInterval(() => {
      for (const [id, routes] of this.routes) for (const [peer, route] of routes) {
        if (route.expires <= Date.now() || peer.ws.readyState !== 1 || !this.canRegister(peer, id)) this.withdraw(id, peer);
      }
      for (const peer of this.peers) for (const stream of [...peer.streams.values()]) {
        if (stream.owner === peer && !this.canRoute(peer, stream.serviceId)) this.closeStream(stream, 'Authorization revoked');
      }
    }, Math.min(this.limits.heartbeatMs, 1000));
    this.sweep.unref?.();
  }
  private canRegister(peer: Peer<P>, serviceId: string): boolean {
    return this.directPeers.has(peer) ? this.directPeers.get(peer) === serviceId : this.options.allowRegister(peer.principal, serviceId);
  }
  private canRoute(peer: Peer<P>, serviceId: string): boolean {
    return !this.directPeers.has(peer) && this.options.allowRoute(peer.principal, serviceId);
  }
  private providers(serviceId: string): Peer<P>[] {
    return [...(this.routes.get(serviceId) || [])]
      .filter(([peer, route]) => !route.error && route.expires > Date.now() && peer.ws.readyState === 1 && this.canRegister(peer, serviceId))
      // Recent target failures lower priority but never make the only route disappear.
      .sort((a, b) => Math.max(0, a[1].retryAfter - Date.now()) - Math.max(0, b[1].retryAfter - Date.now()))
      .map(([peer]) => peer);
  }
  hasRoute(serviceId: string): boolean {
    return this.providerCount(serviceId) > 0;
  }
  providerCount(serviceId: string): number { return this.stopped ? 0 : this.providers(serviceId).length; }
  activeRouteIds(): string[] {
    return [...this.routes.keys()].filter(serviceId => this.hasRoute(serviceId));
  }
  registeredRouteIds(): string[] {
    return [...this.routes.keys()].filter(id => [...this.routes.get(id)!].some(([peer, route]) => route.expires > Date.now() && peer.ws.readyState === 1 && this.canRegister(peer, id)));
  }
  routeError(serviceId: string): 'TARGET_PASSWORD_REQUIRED' | 'TARGET_SECURITY_UPGRADE_REQUIRED' | undefined {
    if (this.hasRoute(serviceId)) return;
    const routes = [...(this.routes.get(serviceId) || [])].filter(([peer, route]) => route.expires > Date.now() && peer.ws.readyState === 1 && this.canRegister(peer, serviceId));
    return routes.some(([, route]) => route.error === 'TARGET_PASSWORD_REQUIRED') ? 'TARGET_PASSWORD_REQUIRED' : routes.find(([, route]) => route.error)?.[1].error;
  }
  /** Trusted local configuration only. Clients never supply a target URL or factory. */
  registerDirect(serviceId: string, connect: (signal: AbortSignal) => Promise<WebSocket>): () => void {
    if (this.stopped || !identifier(serviceId) || typeof connect !== 'function') throw new Error('Invalid direct target');
    const [routerWire, clientWire] = memoryPair();
    // The private WeakMap marks this peer; its placeholder principal is never
    // passed to externally supplied authentication/authorization callbacks.
    const peer: Peer<P> = { ws: routerWire, principal: undefined as P, streams: new Map(), binaryFrames: true };
    this.directPeers.set(peer, serviceId); this.peers.add(peer);
    watch(routerWire, this.limits, () => this.remove(peer));
    routerWire.on('message', (raw, isBinary) => {
      try {
        if (isBinary) this.receiveBinary(peer, raw);
        else this.receive(peer, parse(raw, this.limits));
      } catch { routerWire.close(1008, 'Invalid direct route'); }
    });
    this.receive(peer, { type: 'register', serviceIds: [serviceId], ttlMs: this.limits.maxRouteTtlMs, binaryFrames: true });
    const client = new RelayClient(clientWire, { ...this.limits, targets: new Map([[serviceId, connect]]) });
    return () => { client.close(); this.remove(peer); routerWire.close(); };
  }
  /** Caller awaits attach before completing its application-level ready handshake. */
  async attach(ws: WebSocket, context: unknown): Promise<boolean> {
    if (this.stopped) { ws.close(1001, 'Router stopped'); return false; }
    // Reject early application frames rather than buffering untrusted traffic while authenticating.
    let early = false;
    const rejectEarly = () => { early = true; ws.close(1008, 'Authentication pending'); };
    ws.on('message', rejectEarly);
    let principal: P | null;
    try { principal = await this.options.authenticate(context); } catch { principal = null; }
    ws.off('message', rejectEarly);
    if (this.stopped || principal === null || early || ws.readyState !== 1) { ws.close(1008, 'Relay authentication required'); return false; }
    const peer: Peer<P> = { ws, principal, streams: new Map(), binaryFrames: false };
    this.peers.add(peer);
    watch(ws, this.limits, () => this.remove(peer));
    ws.on('message', (raw, isBinary) => {
      try {
        if (isBinary) this.receiveBinary(peer, raw);
        else this.receive(peer, parse(raw, this.limits));
      } catch { ws.close(1008, 'Invalid relay request'); }
    });
    return true;
  }
  private withdraw(serviceId: string, peer: Peer<P>) {
    const routes = this.routes.get(serviceId);
    routes?.delete(peer);
    if (!routes?.size) this.routes.delete(serviceId);
    for (const stream of [...peer.streams.values()]) if (stream.serviceId === serviceId && stream.provider === peer) this.providerFailed(stream, 'Route unavailable');
  }
  private remove(peer: Peer<P>) {
    this.peers.delete(peer);
    // Consumers cannot fail over after disconnecting; remove them first.
    for (const stream of [...peer.streams.values()]) if (stream.owner === peer) this.closeStream(stream, 'Relay disconnected');
    for (const [id, routes] of this.routes) if (routes.has(peer)) this.withdraw(id, peer);
    for (const stream of [...peer.streams.values()]) this.providerFailed(stream, 'Relay disconnected');
  }
  private closeStream(s: Stream<P>, reason: string) {
    if (s.owner.streams.get(s.ownerId) !== s) return;
    clearTimeout(s.deadline);
    s.owner.streams.delete(s.ownerId);
    if (s.provider.streams.get(s.providerId) === s) {
      s.provider.streams.delete(s.providerId);
      send(s.provider.ws, { type: 'close', streamId: s.providerId, reason }, this.limits);
    }
    send(s.owner.ws, { type: 'close', streamId: s.ownerId, reason,
      ...(!this.canRoute(s.owner, s.serviceId) ? { code: 'RELAY_AUTHORIZATION_REQUIRED' as const }
        : reason === 'TARGET_PASSWORD_REQUIRED' || reason === 'TARGET_SECURITY_UPGRADE_REQUIRED' ? { code: reason } : {}) }, this.limits);
  }
  private providerFailed(s: Stream<P>, reason: string) {
    if (s.owner.streams.get(s.ownerId) !== s) return;
    clearTimeout(s.deadline);
    s.provider.streams.delete(s.providerId);
    send(s.provider.ws, { type: 'close', streamId: s.providerId, reason }, this.limits);
    const route = this.routes.get(s.serviceId)?.get(s.provider);
    if (route) route.retryAfter = Date.now() + 5000;
    // Never replay ciphertext (or terminal input) onto a replacement transport.
    if (s.opened || !this.openProvider(s)) this.closeStream(s, reason);
  }
  private openProvider(s: Stream<P>): boolean {
    if (this.stopped || Date.now() >= s.expires || s.owner.ws.readyState !== 1 || !this.canRoute(s.owner, s.serviceId)) return false;
    for (const provider of this.providers(s.serviceId)) {
      if (provider === s.owner || s.attempted.has(provider) || provider.streams.size >= this.limits.maxStreams) continue;
      s.attempted.add(provider); s.provider = provider; s.providerId = randomUUID();
      provider.streams.set(s.providerId, s);
      if (!send(provider.ws, { type: 'open', streamId: s.providerId, serviceId: s.serviceId, ...(provider.binaryFrames ? { binaryFrames: true } : {}) }, this.limits)) {
        provider.streams.delete(s.providerId); continue;
      }
      const deadline = Math.min(Date.now() + this.limits.connectTimeoutMs, s.expires);
      const expire = () => {
        // Timers can fire just before their absolute deadline. Do not fail a
        // provider early and start a backup beyond the original route budget.
        const remaining = deadline - Date.now();
        if (remaining > 0) { s.deadline = setTimeout(expire, remaining); s.deadline.unref?.(); return; }
        this.providerFailed(s, 'Target timeout');
      };
      s.deadline = setTimeout(expire, Math.max(0, deadline - Date.now()));
      s.deadline.unref?.();
      return true;
    }
    return false;
  }
  private receiveBinary(peer: Peer<P>, raw: RawData) {
    const { streamId, payload } = parseBinaryDataFrame(raw, this.limits);
    const s = peer.streams.get(streamId);
    if (!s) return;
    if (!this.canRoute(s.owner, s.serviceId)) { this.closeStream(s, 'Authorization revoked'); return; }
    const registration = this.routes.get(s.serviceId)?.get(s.provider);
    if (!registration || registration.expires <= Date.now() || !this.canRegister(s.provider, s.serviceId)) {
      this.withdraw(s.serviceId, s.provider); return;
    }
    if (!s.opened) throw new Error('Channel not ready');
    const toProvider = peer === s.owner;
    const target = toProvider ? s.provider : s.owner;
    const targetId = toProvider ? s.providerId : s.ownerId;
    const targetBinary = toProvider ? s.provider.binaryFrames : s.ownerBinary;
    const ok = targetBinary
      ? sendBinary(target.ws, targetId, payload, this.limits)
      : send(target.ws, { type: 'data', streamId: targetId, encoding: 'base64', payload: payload.toString('base64') }, this.limits);
    if (!ok) this.closeStream(s, 'Relay congestion');
  }
  private receive(peer: Peer<P>, f: RelayFrame) {
    if (f.type === 'register') {
      if (!f.serviceIds.every(id => this.canRegister(peer, id))) throw new Error('Registration denied');
      peer.binaryFrames = f.binaryFrames === true;
      for (const [id, routes] of this.routes) if (routes.has(peer) && !f.serviceIds.includes(id)) this.withdraw(id, peer);
      for (const id of f.serviceIds) {
        let routes = this.routes.get(id);
        if (!routes) { routes = new Map(); this.routes.set(id, routes); }
        const error = this.options.requirePasswordProtectedTargets && !this.directPeers.has(peer)
          ? f.protectedServiceIds === undefined ? 'TARGET_SECURITY_UPGRADE_REQUIRED' as const
            : !f.protectedServiceIds.includes(id) ? 'TARGET_PASSWORD_REQUIRED' as const : undefined : undefined;
        routes.set(peer, { expires: Date.now() + Math.min(f.ttlMs, this.limits.maxRouteTtlMs), retryAfter: routes.get(peer)?.retryAfter ?? 0, error });
        if (error) for (const stream of [...peer.streams.values()]) if (stream.provider === peer && stream.serviceId === id) this.closeStream(stream, error);
      }
      return;
    }
    if (f.type === 'open') {
      if (this.options.isLocalTarget?.(f.serviceId)) {
        send(peer.ws, { type: 'close', streamId: f.streamId, reason: 'Cannot relay to the entry itself', code: 'RELAY_SELF_TARGET' }, this.limits); return;
      }
      if (peer.streams.has(f.streamId)) throw new Error('Duplicate stream');
      if (!this.canRoute(peer, f.serviceId) || !this.hasRoute(f.serviceId)) {
        send(peer.ws, { type: 'close', streamId: f.streamId, reason: 'Route unavailable or denied',
          ...(!this.canRoute(peer, f.serviceId) ? { code: 'RELAY_AUTHORIZATION_REQUIRED' as const } : this.routeError(f.serviceId) ? { code: this.routeError(f.serviceId) } : {}) }, this.limits); return;
      }
      if (peer.streams.size >= this.limits.maxStreams) throw new Error('Stream budget exceeded');
      const s: Stream<P> = { owner: peer, ownerId: f.streamId, ownerBinary: f.binaryFrames === true, provider: peer, providerId: '', serviceId: f.serviceId, opened: false, expires: Date.now() + this.limits.routeTimeoutMs, attempted: new Set() };
      peer.streams.set(s.ownerId, s);
      if (!this.openProvider(s)) this.closeStream(s, 'Route unavailable or congested');
      return;
    }
    const s = peer.streams.get(f.streamId);
    if (!s) return;
    if (!this.canRoute(s.owner, s.serviceId)) { this.closeStream(s, 'Authorization revoked'); return; }
    const registration = this.routes.get(s.serviceId)?.get(s.provider);
    if (!registration || registration.expires <= Date.now() || !this.canRegister(s.provider, s.serviceId)) {
      this.withdraw(s.serviceId, s.provider); return;
    }
    if (f.type === 'close') {
      if (peer === s.provider) this.providerFailed(s, f.code === 'TARGET_PASSWORD_REQUIRED' ? 'TARGET_PASSWORD_REQUIRED' : 'Channel closed');
      else this.closeStream(s, 'Channel closed');
      return;
    }
    if (f.type === 'opened' && peer !== s.provider) throw new Error('Invalid channel direction');
    if (f.type === 'opened') {
      if (s.opened) throw new Error('Channel already opened');
      clearTimeout(s.deadline); s.opened = true;
      if (!send(s.owner.ws, { type: 'opened', streamId: s.ownerId, ...(s.ownerBinary ? { binaryFrames: true } : {}) }, this.limits)) {
        this.closeStream(s, 'Relay congestion');
      }
      return;
    } else if (!s.opened) throw new Error('Channel not ready');
    const toProvider = peer === s.owner;
    const target = toProvider ? s.provider : s.owner;
    const targetId = toProvider ? s.providerId : s.ownerId;
    const targetBinary = toProvider ? s.provider.binaryFrames : s.ownerBinary;
    if (f.type === 'data' && f.encoding === 'base64' && targetBinary) {
      if (!isValidBase64(f.payload)) throw new Error('Invalid ciphertext encoding');
      if (!sendBinary(target.ws, targetId, Buffer.from(f.payload, 'base64'), this.limits)) this.closeStream(s, 'Relay congestion');
      return;
    }
    if (!send(target.ws, { ...f, streamId: targetId }, this.limits)) this.closeStream(s, 'Relay congestion');
  }
  close() { this.stopped = true; clearInterval(this.sweep); for (const p of [...this.peers]) { this.remove(p); p.ws.close(1001, 'Router stopped'); } }
}

export interface RelayClientOptions extends RelayLimits {
  isPasswordProtected?: (serviceId: string) => boolean;
  /** Fixed service-ID registry. Each factory connects only to its configured secure endpoint. */
  targets: ReadonlyMap<string, (signal: AbortSignal) => Promise<WebSocket>>;
  routeTtlMs?: number;
}
/** Shared Mac/CLI middle hop. Target factories resolve only after their sockets are open. */
export class RelayClient {
  private limits: Limits;
  private streams = new Map<string, WebSocket | null>();
  private binaryStreams = new Set<string>();
  private renewal: ReturnType<typeof setInterval>;
  private pending = new Map<string, ReturnType<typeof setTimeout>>();
  private connecting = new Map<string, AbortController>();
  private stopped = false;
  constructor(private upstream: WebSocket, private options: RelayClientOptions) {
    this.limits = { ...defaults, ...options };
    const ttl = Math.min(options.routeTtlMs ?? 60_000, this.limits.maxRouteTtlMs);
    const register = () => send(upstream, { type: 'register', serviceIds: [...options.targets.keys()], ttlMs: ttl, binaryFrames: true,
      ...(options.isPasswordProtected ? { protectedServiceIds: [...options.targets.keys()].filter(id => options.isPasswordProtected!(id)) } : {}) }, this.limits);
    register(); this.renewal = setInterval(register, Math.max(1, Math.floor(ttl / 2))); this.renewal.unref?.();
    watch(upstream, this.limits, () => this.close());
    upstream.on('message', (raw, isBinary) => { void this.receive(raw, isBinary).catch(() => upstream.close(1008, 'Invalid relay frame')); });
  }
  private drop(id: string, reason: string) {
    clearTimeout(this.pending.get(id)); this.pending.delete(id);
    this.connecting.get(id)?.abort(); this.connecting.delete(id);
    this.binaryStreams.delete(id);
    const target = this.streams.get(id); this.streams.delete(id); target?.close();
    send(this.upstream, { type: 'close', streamId: id, reason, ...(reason === 'TARGET_PASSWORD_REQUIRED' ? { code: 'TARGET_PASSWORD_REQUIRED' as const } : {}) }, this.limits);
  }
  private async receive(raw: RawData, isBinary = false) {
    if (isBinary) {
      const { streamId, payload } = parseBinaryDataFrame(raw, this.limits);
      const target = this.streams.get(streamId);
      if (!target || target.readyState !== 1) { this.drop(streamId, 'Target not ready'); return; }
      if (target.bufferedAmount + payload.byteLength > this.limits.maxBufferedBytes) { this.drop(streamId, 'Target congestion'); return; }
      target.send(payload);
      return;
    }
    const f = parse(raw, this.limits);
    if (f.type === 'register') throw new Error('Unexpected registration');
    if (f.type === 'open') {
      const connect = this.options.targets.get(f.serviceId);
      if (this.options.isPasswordProtected && !this.options.isPasswordProtected(f.serviceId)) { this.drop(f.streamId, 'TARGET_PASSWORD_REQUIRED'); return; }
      if (this.streams.has(f.streamId)) throw new Error('Duplicate stream');
      if (!connect || this.streams.size >= this.limits.maxStreams) { this.drop(f.streamId, 'Target unavailable'); return; }
      const useBinary = f.binaryFrames === true;
      if (useBinary) this.binaryStreams.add(f.streamId);
      this.streams.set(f.streamId, null);
      const timer = setTimeout(() => { this.drop(f.streamId, 'Target timeout'); }, this.limits.connectTimeoutMs); timer.unref?.();
      this.pending.set(f.streamId, timer);
      const controller = new AbortController(); this.connecting.set(f.streamId, controller);
      let target: WebSocket;
      try { target = await connect(controller.signal); } catch (error) {
        if (this.pending.get(f.streamId) === timer) this.drop(f.streamId, error instanceof Error && error.message === 'TARGET_PASSWORD_REQUIRED' ? 'TARGET_PASSWORD_REQUIRED' : 'Target unavailable');
        return;
      }
      // A canceled attempt may complete after the same ID has been reused.
      if (this.pending.get(f.streamId) !== timer || this.stopped) { target.close(); return; }
      clearTimeout(timer); this.pending.delete(f.streamId);
      this.connecting.delete(f.streamId);
      if (target.readyState !== 1) { target.close(); this.drop(f.streamId, 'Target not ready'); return; }
      this.streams.set(f.streamId, target);
      watch(target, this.limits, () => { if (this.streams.get(f.streamId) === target) this.drop(f.streamId, 'Target disconnected'); });
      target.on('message', (data, targetIsBinary) => {
        const bytes = rawToBuffer(data);
        if (bytes.byteLength > this.limits.maxFrameBytes) { this.drop(f.streamId, 'Unsupported target frame'); return; }
        if (targetIsBinary && useBinary) {
          if (!sendBinary(this.upstream, f.streamId, bytes, this.limits)) this.drop(f.streamId, 'Relay congestion');
          return;
        }
        const payload = targetIsBinary ? bytes.toString('base64') : bytes.toString();
        if (!send(this.upstream, { type: 'data', streamId: f.streamId, payload, ...(targetIsBinary ? { encoding: 'base64' as const } : {}) }, this.limits)) this.drop(f.streamId, 'Relay congestion');
      });
      send(this.upstream, { type: 'opened', streamId: f.streamId }, this.limits); return;
    }
    if (f.type === 'close') { this.drop(f.streamId, 'Channel closed'); return; }
    if (f.type !== 'data') throw new Error('Unexpected frame');
    const target = this.streams.get(f.streamId);
    if (!target || target.readyState !== 1) { this.drop(f.streamId, 'Target not ready'); return; }
    if (target.bufferedAmount + Buffer.byteLength(f.payload) > this.limits.maxBufferedBytes) { this.drop(f.streamId, 'Target congestion'); return; }
    if (f.encoding === 'base64') {
      if (!isValidBase64(f.payload)) throw new Error('Invalid ciphertext encoding');
      target.send(Buffer.from(f.payload, 'base64'));
    } else target.send(f.payload);
  }
  close() {
    if (this.stopped) return; this.stopped = true; clearInterval(this.renewal);
    for (const id of [...this.streams.keys()]) this.drop(id, 'Relay stopped');
    this.upstream.close(1001, 'Relay stopped');
  }
}
