import { freezeJsonPayload } from '../utils/incrementalJson.js';
import { SqliteDocumentStore } from '../utils/sqliteDocumentStore.js';
import { mergeStatements, parseMessage } from '@openuidev/lang-core';
import { plainCollaborationSnapshot } from './collaborationText.js';
import { validateLaunchProfiles, type CollaborationLaunchProfile, type CollaborationLaunchSettings } from './collaborationLaunchProfiles.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { directLocalId, directRemoteAddress } from './collaborationDirectProtocol.js';
import { hasUnconfirmedTerminalWrite } from './collaborationProtocol.js';
import { JsonStorageBudget, type JsonStorageOptions } from '../utils/jsonStorageBudget.js';
import { chatPresentation, chatReplyFormatError, validChatUIValues, type ChatUIState } from '../shared/chatPresentation.js';
import { COLLAB_NAME_FORBIDDEN, COLLAB_LIMITS, CollaborationError, STATUS_RANK, canonicalShortId, drawCollaborationId, newCollaborationId, resolveIdPrefix, validateExtras, type IdResolution, type MessageExtras, type MessageFragment, type TransportDiagnostic } from './collaborationProtocol.js';

export interface CollaborationRules { text: string; version: string; updatedAt: number; updatedBy: string }
export interface CollaborationRoleVersion { version: string; updatedAt: number }
export interface CollaborationContext {
  instructions?: CollaborationRules;
  roles?: Record<string, string>;
  roleVersions?: Record<string, CollaborationRoleVersion>;
}
function newerRevision(a: { updatedAt: number; version: string }, b?: { updatedAt: number; version: string }): boolean {
  return !b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.version > b.version);
}
function validRevision(value: CollaborationRoleVersion): boolean {
  return !!value && Number.isSafeInteger(value.updatedAt) && value.updatedAt >= 0 && typeof value.version === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value.version);
}
export interface CollaborationGroup extends CollaborationContext, CollaborationLaunchSettings {
  /** Internal conversation transport; excluded from collaboration membership and discovery. */
  sessionChatSessionId?: string;
  id: string;
  name: string;
  sessionIds: string[];
  /** Per-member role description (定位), keyed by sessionId. Shared within the
   * group so any member knows who does what; the recipient's own role rides
   * every delivery shell header. Federated via the group document itself. */
  roles?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
  /** Hidden from default discovery while retaining the group and its history. */
  archivedAt?: number;
  federated?: boolean;
  deleted?: boolean;
  remoteSessions?: CollaborationRemoteSession[];
  /** Local provisioning requests, kept separate from user-facing member roles. */
  memberCreationKeys?: Record<string, string>;
}

/** Characters that would corrupt a role line injected into the delivery shell
 * (`你的定位:...`) or smuggle terminal output. Unlike names, roles are plain
 * prose — 「」 and · are harmless there — so only control sequences are barred. */
export const COLLAB_ROLE_FORBIDDEN = /[\x00-\x1f\x7f]/;
export const COLLAB_ROLE_MAX_CHARS = 200;

/** Data/render-safe role: control characters collapse to spaces, whitespace
 * folds, and the display length is capped with an ellipsis. Applied on write
 * and again defensively at render time (federated peers may carry junk). */
export function sanitizeCollaborationRole(role: string, max = COLLAB_ROLE_MAX_CHARS): string {
  const cleaned = role.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

/** Drop roles whose member has left the group; survivors keep theirs. */
function pruneRoles(group: CollaborationGroup, sessionIds: string[]): CollaborationGroup {
  if (group.memberCreationKeys) group = { ...group, memberCreationKeys: Object.fromEntries(Object.entries(group.memberCreationKeys).filter(([id]) => sessionIds.includes(id))) };
  if (!group.roles) return group;
  const roles = Object.fromEntries(Object.entries(group.roles).filter(([id]) => sessionIds.includes(id)));
  return Object.keys(roles).length ? { ...group, roles } : { ...group, roles: undefined };
}

export interface CollaborationRemoteSession {
  sessionId: string;
  serviceOrigin: string;
  serviceLabel: string;
  serviceConnected?: boolean;
  serviceCheckedAt?: number;
  name: string;
  cwd: string;
  status: string;
  capability: string;
  currentTask: string;
  updatedAt: number;
  backendSessionId: null;
  agentNativeSessionId: null;
  agent: { slug: string; displayName: string } | null;
}

export type CollaborationMessageKind = 'message' | 'ask' | 'reply' | 'task' | 'handoff' | 'done';
export type CollaborationMessageStatus = 'pending' | 'delivered' | 'read' | 'failed' | 'expired' | 'stored';

export interface CollaborationMessage extends MessageExtras {
  /** Local point-to-point communication; grants no collaboration membership. */
  direct?: true;
  /** Owning service's projected sender label for contacts without a shared roster. */
  directSourceName?: string;
  uiState?: ChatUIState;
  /** Server-authenticated source; never inferred from caller metadata. */
  integrationOrigin?: import('./collaborationTaskTypes.js').TaskOrigin;
  /** A nonterminal reply destination; never registered as an Agent or queued for PTY delivery. */
  toPrincipalId?: string;
  storedAt?: number;
  instructions?: CollaborationRules;
  sequence?: number;
  shellConfirmed?: boolean;
  failureReason?: string | null;
  /** Storage grace for a newly settled transport outcome; never a read receipt. */
  retainUntil?: number;
  /** Post-write capture of the recipient terminal, taken right after delivery; lets the sender see the message landed. */
  snapshot?: string | null;
  readSource?: 'explicit' | 'legacy_or_unspecified';
  deliverySource?: 'pty_written' | 'consumer_read' | 'legacy_or_unspecified';
  id: string;
  groupId: string;
  fromSessionId: string | null;
  toSessionId: string;
  /** Sibling recipients when a send fanned out to several members — everyone
   * else who received the same dispatch, excluding this edge's own
   * toSessionId. Present only on multi-recipient sends so a recipient can tell
   * a group broadcast from a one-to-one assignment without inferring from the
   * shared threadId. */
  fanOutIds?: string[] | null;
  kind: CollaborationMessageKind;
  content: string;
  threadId: string;
  replyTo: string | null;
  status: CollaborationMessageStatus;
  createdAt: number;
  deliveredAt: number | null;
  readAt: number | null;
}

/** Public collaboration facts never expose legacy read guesses. */
export function terminalMessage(message: CollaborationMessage, raw = false) {
  const { readAt: _readAt, readSource: _readSource, retainUntil: _retainUntil, ...body } = message;
  const legacyConsumption = message.deliverySource === 'consumer_read';
  return { ...body, status: legacyConsumption ? 'pending' as const : message.status === 'read' ? 'delivered' as const : message.status,
    deliveredAt: legacyConsumption ? null : message.deliveredAt,
    deliverySource: legacyConsumption ? undefined : message.deliverySource,
    snapshot: !message.direct && message.snapshot ? (raw ? message.snapshot : plainCollaborationSnapshot(message.snapshot)) : null };
}

interface CollaborationDocument {
  version: 2;
  /** Atomic with the group; administrator keys are hashed, never published. */
  localGroupRequests?: Record<string, { hash: string; group: CollaborationGroup }>;
  localGroupRequestsComplete?: boolean;
  localGroupRenames?: Record<string, { hash: string; applied: LocalGroupMetadata }>;
  localGroupRenamesComplete?: boolean;
  localGroupArchives?: Record<string, { hash: string; applied: LocalGroupMetadata }>;
  localGroupArchivesComplete?: boolean;
  groups: CollaborationGroup[];
  messages: CollaborationMessage[];
  sequence?: number;
  idempotency?: Record<string, { hash: string; ids: string[]; expiresAt: number }>;
  consumers?: Record<string, number>;
  /** Shared UI attention only; never part of Agent inboxes or read receipts. */
  sessionChatViewed?: Record<string, string[]>;
  /** Replies predating attention tracking; excluded from reminders, never asserted viewed. */
  sessionChatAttentionBaseline?: string[];
  transport?: Record<string, TransportDiagnostic>;
  prunedThrough?: Record<string, number>;
  prunedSenders?: Record<string, true>;
  terminalHistoryComplete?: boolean;
  fragments?: Record<string, { groupId: string; total: number; sha256: string; chunks: Record<string, string>; createdAt: number }>;
}

const MAX_MESSAGES = 2_000;
const MESSAGE_KINDS = new Set<CollaborationMessageKind>(['message', 'ask', 'reply', 'task', 'handoff', 'done']);

export interface LocalGroupMetadata { id: string; name: string; updatedAt: number; archivedAt?: number }
function localGroupName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || COLLAB_NAME_FORBIDDEN.test(value)) {
    throw new CollaborationError('INVALID_GROUP', 'name must be non-empty text up to 256 characters without forbidden group-name characters', 400);
  }
  return value.trim();
}
function localGroupRequestKey(key: unknown): string {
  if (typeof key !== 'string' || !key.trim() || key.length > 256) throw new CollaborationError('INVALID_IDEMPOTENCY_KEY', 'An explicit 1..256 character idempotency key is required', 400);
  return crypto.createHash('sha256').update(key).digest('hex');
}

export class CollaborationStore {
  // Poll timestamps/counters are live observations, not new delivery facts.
  // Bound their full-journal checkpoints across all recipients, including peers.
  private lastTransportCheckpointAt = Date.now();
  onMessageQueued?: () => void;
  private changeListeners = new Set<() => void>();
  private runtimeGuards = new Set<(id: string) => void>();
  registerRuntimeGuard(guard: (id: string) => void): () => void { this.runtimeGuards.add(guard); return () => { this.runtimeGuards.delete(guard); }; }
  subscribe(listener: () => void): () => void { this.changeListeners.add(listener); return () => { this.changeListeners.delete(listener); }; }
  snapshotMessages(): CollaborationMessage[] { return structuredClone(this.document.messages); }
  /** Pruning markers preserve both sides of message history without bodies. */
  hasTerminalMessageHistory(id: string): boolean | null {
    if ((this.document.prunedThrough?.[id] ?? 0) > 0 || this.document.prunedSenders?.[id]
      || this.document.messages.some(message => message.toSessionId === id || message.fromSessionId === id)) return true;
    return this.historyAvailable ? false : null;
  }
  private peerActivity = new Map<string, { last_terminal_output_at: number | null; activity_observed_at: number | null; last_peer_sync_at: number; activity_source: string }>();
  recordPeerActivity(sessionId: string, outputAt: unknown, observedAt: unknown): void {
    if (this.peerActivity.size >= 2000 && !this.peerActivity.has(sessionId)) this.peerActivity.delete(this.peerActivity.keys().next().value!);
    this.peerActivity.set(sessionId, { last_terminal_output_at: typeof outputAt === 'number' && Number.isFinite(outputAt) && outputAt > 0 ? outputAt : null,
      activity_observed_at: typeof observedAt === 'number' && Number.isFinite(observedAt) ? observedAt : null,
      last_peer_sync_at: Date.now(), activity_source: 'remote_terminal_output' });
  }
  private document: CollaborationDocument = { version: 2, groups: [], messages: [], terminalHistoryComplete: true, localGroupRequestsComplete: true, sessionChatAttentionBaseline: [] };
  private persistedDocument = JSON.stringify(this.document);
  private historyAvailable = true;
  private groupCreationAvailable = true;
  private groupRenamesAvailable = true;
  private groupArchivesAvailable = true;
  private storage: JsonStorageBudget;
  private database?: SqliteDocumentStore;
  private dirtyTransportIds = new Set<string>();
  private lastSqliteMaintenanceAt = Date.now();
  private committedMessageIds = new Set<string>();
  private committedPendingIds = new Set<string>();
  private historyBytes: number;
  private messageIndex?: {
    source: CollaborationMessage[];
    count: number;
    byId: Map<string, CollaborationMessage>;
    byRecipient: Map<string, CollaborationMessage[]>;
    pendingByRecipient: Map<string, CollaborationMessage[]>;
    byGroup: Map<string, CollaborationMessage[]>;
    pending: CollaborationMessage[];
  };

  private indexedMessages() {
    const source = this.document.messages;
    if (this.messageIndex?.source === source && this.messageIndex.count === source.length) return this.messageIndex;
    const byId = new Map<string, CollaborationMessage>();
    const byRecipient = new Map<string, CollaborationMessage[]>();
    const pendingByRecipient = new Map<string, CollaborationMessage[]>();
    const byGroup = new Map<string, CollaborationMessage[]>();
    const pending: CollaborationMessage[] = [];
    for (const message of source) {
      byId.set(message.id, message);
      for (const [map, key] of [[byRecipient, message.toSessionId], [byGroup, message.groupId]] as const) {
        const entries = map.get(key);
        if (entries) entries.push(message); else map.set(key, [message]);
      }
      if (message.status === 'pending') {
        pending.push(message);
        const entries = pendingByRecipient.get(message.toSessionId);
        if (entries) entries.push(message); else pendingByRecipient.set(message.toSessionId, [message]);
      }
    }
    return this.messageIndex = { source, count: source.length, byId, byRecipient, pendingByRecipient, byGroup, pending };
  }

  /** Read only one group's history; polling must not materialize every group's diagnostics. */
  groupMessages(groupId: string): CollaborationMessage[] {
    this.expire();
    return [...(this.indexedMessages().byGroup.get(groupId) ?? [])];
  }


  /** `drawId` is the random source behind newCollaborationId. It is a
   *  constructor seam so tests can force a collision and prove the guard
   *  below actually skips it; production always uses the CSPRNG default. */
  constructor(private readonly filePath: string, private readonly drawId: () => string = drawCollaborationId,
    options: JsonStorageOptions & { historyBytes?: number } = {}) {
    this.storage = new JsonStorageBudget(filePath, 'collaboration-messages', 'VEYMUX_MESSAGE_STORAGE_MAX_BYTES', 512 * 1024 * 1024,
      () => new CollaborationError('MESSAGE_STORAGE_FULL', '消息新增内容达到容量预算；待投递消息、投递确认和消费水位保留，请消费已有消息或调整 VEYMUX_MESSAGE_STORAGE_MAX_BYTES', 503), options);
    if (options.backend === 'sqlite') this.database = new SqliteDocumentStore(filePath, 'collaboration-messages', 'VEYMUX_MESSAGE_STORAGE_MAX_BYTES', 512 * 1024 * 1024,
      () => new CollaborationError('MESSAGE_STORAGE_FULL', '消息新增内容达到容量预算；已有投递确认仍可保存', 503), { ...options, immutableMessagePayloads: true, immutableSections: ['transport','idempotency','localGroupRequests','localGroupRenames','localGroupArchives','sessionChatViewed'] },
      value => { const doc = value as Partial<CollaborationDocument>; if (!doc || doc.version !== undefined && ![1, 2].includes(doc.version) || !Array.isArray(doc.groups) || doc.messages !== undefined && !Array.isArray(doc.messages)) throw new Error('Invalid legacy collaboration document'); });
    this.historyBytes = options.historyBytes ?? Number(process.env.VEYMUX_MESSAGE_HISTORY_BYTES ?? 64 * 1024 * 1024);
    if (!Number.isSafeInteger(this.historyBytes) || this.historyBytes < 1) throw new CollaborationError('INVALID_STORAGE_CONFIG', 'VEYMUX_MESSAGE_HISTORY_BYTES must be a positive safe integer');
    let initializeChatAttention = false;
    try {
      const parsed = this.database ? this.database.read<Partial<CollaborationDocument>>() ?? this.document : JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CollaborationDocument>;
      const validMarkers = (value: unknown, validate: (entry: unknown) => boolean) => value === undefined
        || (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(validate));
      this.historyAvailable = parsed.version === 2 && Array.isArray(parsed.messages)
        && parsed.messages.every(message => message && typeof message.id === 'string' && typeof message.toSessionId === 'string'
          && (message.fromSessionId === null || typeof message.fromSessionId === 'string') && MESSAGE_KINDS.has(message.kind))
        && (parsed.terminalHistoryComplete === undefined || parsed.terminalHistoryComplete === true)
        && validMarkers(parsed.prunedThrough, entry => Number.isSafeInteger(entry) && (entry as number) >= 0)
        && validMarkers(parsed.prunedSenders, entry => entry === true)
        && (!Object.keys(parsed.prunedThrough ?? {}).length || parsed.prunedSenders !== undefined);
      if (Array.isArray(parsed.groups)) {
        this.document.groups = parsed.groups.filter((group) => group && typeof group.id === 'string' && Array.isArray(group.sessionIds));
      }
      if (Array.isArray(parsed.messages)) {
        this.document.messages = parsed.messages.filter((message) =>
          message && typeof message.id === 'string' && typeof message.toSessionId === 'string' && MESSAGE_KINDS.has(message.kind),
        );
        for (const message of this.document.messages) {
          message.sequence ??= (this.document.sequence ?? 0) + 1;
          this.document.sequence = Math.max(this.document.sequence ?? 0, message.sequence);
        }
      }
      const requests = parsed.localGroupRequests;
      this.groupCreationAvailable = [1, 2].includes(parsed.version ?? 0) && Array.isArray(parsed.groups)
        && (parsed.localGroupRequestsComplete === undefined || parsed.localGroupRequestsComplete === true) && (requests === undefined || requests !== null && typeof requests === 'object' && !Array.isArray(requests)
          && Object.entries(requests).every(([key, value]) => /^[a-f0-9]{64}$/.test(key) && value && /^[a-f0-9]{64}$/.test(value.hash)
            && value.group && typeof value.group.id === 'string' && typeof value.group.name === 'string'
            && Array.isArray(value.group.sessionIds) && value.group.sessionIds.length === 0 && value.group.federated === false
            && Number.isSafeInteger(value.group.createdAt) && Number.isSafeInteger(value.group.updatedAt)));
      this.document.localGroupRequests = this.groupCreationAvailable ? requests ?? {} : {};
      const renames = parsed.localGroupRenames;
      this.groupRenamesAvailable = [1, 2].includes(parsed.version ?? 0) && Array.isArray(parsed.groups)
        && (parsed.localGroupRenamesComplete === undefined || parsed.localGroupRenamesComplete === true)
        && (renames === undefined || renames !== null && typeof renames === 'object' && !Array.isArray(renames)
          && Object.entries(renames).every(([key, value]) => /^[a-f0-9]{64}$/.test(key) && value && typeof value.hash === 'string' && /^[a-f0-9]{64}$/.test(value.hash)
            && value.applied && typeof value.applied.id === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(value.applied.id)
            && typeof value.applied.name === 'string' && !!value.applied.name.trim() && value.applied.name.length <= 256
            && !COLLAB_NAME_FORBIDDEN.test(value.applied.name) && Number.isSafeInteger(value.applied.updatedAt) && value.applied.updatedAt >= 0));
      this.document.localGroupRenames = this.groupRenamesAvailable ? renames ?? {} : {};
      const archives = parsed.localGroupArchives;
      this.groupArchivesAvailable = [1, 2].includes(parsed.version ?? 0) && Array.isArray(parsed.groups)
        && (parsed.localGroupArchivesComplete === undefined || parsed.localGroupArchivesComplete === true)
        && (archives === undefined || archives !== null && typeof archives === 'object' && !Array.isArray(archives)
          && Object.entries(archives).every(([key, value]) => /^[a-f0-9]{64}$/.test(key) && value && typeof value.hash === 'string' && /^[a-f0-9]{64}$/.test(value.hash)
            && value.applied && typeof value.applied.id === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(value.applied.id)
            && typeof value.applied.name === 'string' && !!value.applied.name.trim() && value.applied.name.length <= 256
            && !COLLAB_NAME_FORBIDDEN.test(value.applied.name) && Number.isSafeInteger(value.applied.updatedAt) && value.applied.updatedAt >= 0
            && (value.applied.archivedAt === undefined || Number.isSafeInteger(value.applied.archivedAt) && value.applied.archivedAt >= 0)));
      this.document.localGroupArchives = this.groupArchivesAvailable ? archives ?? {} : {};
      this.document.sequence = Math.max(parsed.sequence ?? 0, this.document.sequence ?? 0);

      this.document.idempotency = parsed.idempotency ?? {};
      this.document.consumers = parsed.consumers ?? {};
      this.document.sessionChatViewed = Object.fromEntries(Object.entries(parsed.sessionChatViewed ?? {}).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every(id => typeof id === 'string')));
      initializeChatAttention = this.historyAvailable && parsed.sessionChatAttentionBaseline === undefined;
      this.document.sessionChatAttentionBaseline = Array.isArray(parsed.sessionChatAttentionBaseline)
        ? parsed.sessionChatAttentionBaseline.filter((id): id is string => typeof id === 'string') : [];
      this.document.transport = parsed.transport ?? {};
      this.document.fragments = parsed.fragments ?? {};
      this.document.prunedThrough = parsed.prunedThrough ?? {};
      this.document.prunedSenders = parsed.prunedSenders ?? {};
    } catch (error) { this.historyAvailable = (error as NodeJS.ErrnoException).code === 'ENOENT'; this.groupCreationAvailable = this.historyAvailable; this.groupRenamesAvailable = this.historyAvailable; this.groupArchivesAvailable = this.historyAvailable; }
    this.document.terminalHistoryComplete = this.historyAvailable;
    this.document.localGroupRequestsComplete = this.groupCreationAvailable;
    this.document.localGroupRenamesComplete = this.groupRenamesAvailable;
    this.document.localGroupArchivesComplete = this.groupArchivesAvailable;
    // Recognize legacy chat transports by both their exact binding and an
    // authenticated chat request, never by a user-chosen name alone.
    const chatBindings = new Map(this.document.messages.filter(message => message.integrationOrigin?.source === 'session-chat')
      .map(message => [message.groupId, message.toSessionId]));
    for (const group of this.document.groups) {
      const sessionId = chatBindings.get(group.id);
      if (!group.federated && !group.sessionChatSessionId && sessionId && group.name === `Session 对话 ${sessionId}`
        && group.sessionIds.length === 1 && group.sessionIds[0] === sessionId) group.sessionChatSessionId = sessionId;
    }
    if (initializeChatAttention) {
      const chatIds = new Set(this.document.groups.filter(group => !group.deleted && !group.federated && group.sessionChatSessionId).map(group => group.id));
      // Older clients never recorded exposure. Adopt existing replies as history
      // once, including stores already written by the first unread implementation.
      // Unfinished replies still need attention when their stream completes.
      this.document.sessionChatAttentionBaseline = this.document.messages.filter(message => chatIds.has(message.groupId)
        && message.toPrincipalId && !chatPresentation(message.content, message.metadata).ui?.streaming).map(message => message.id);
    }
    if (!this.database) this.persistedDocument = JSON.stringify(this.document);
    this.committedMessageIds = new Set(this.document.messages.map(message => message.id));
    this.committedPendingIds = new Set(this.document.messages.filter(message => message.status === 'pending').map(message => message.id));
    // Persist before serving any indices so an idle restart cannot move the
    // baseline forward and swallow replies received since the first migration.
    if (initializeChatAttention) this.persist(true);
  }
  storageStatus() { return { ...(this.database?.status() ?? this.storage.status()), history_target_bytes: this.historyBytes }; }

  list(): CollaborationGroup[] {
    return this.document.groups.filter((group) => !group.deleted && !group.sessionChatSessionId).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getSessionChat(sessionId: string): CollaborationGroup | null {
    return this.document.groups.find(group => !group.deleted && !group.federated && group.sessionChatSessionId === sessionId) ?? null;
  }

  ensureSessionChat(sessionId: string): CollaborationGroup {
    const existing = this.getSessionChat(sessionId);
    if (existing) return existing;
    const now = Date.now();
    const group: CollaborationGroup = { id: newCollaborationId(this.takenIds(), this.drawId), name: `Session 对话 ${sessionId}`,
      sessionChatSessionId: sessionId, sessionIds: [sessionId], createdAt: now, updatedAt: now };
    this.document.groups.push(group); this.persist();
    return group;
  }

  getGroup(id: string): CollaborationGroup | null {
    return this.document.groups.find((group) => group.id === id) ?? null;
  }

  /** Typed lookups accept the short id a terminal shows as well as the full
   *  one: exact match first, then a unique prefix. Ambiguity is reported,
   *  never guessed at, and resolution happens before any send so the
   *  idempotency payload hash still sees the full id. */
  resolveGroupId(id: string): IdResolution {
    return resolveIdPrefix(this.document.groups.map((group) => group.id), id);
  }

  /** Everything a freshly minted id must not collide with. It holds two forms
   *  of each stored id: the id itself, and the truncated form it displays as.
   *  The second form is what keeps a new id from landing on the visible form
   *  of an older UUID — resolveIdPrefix prefers an exact match, so that
   *  collision would silently answer lookups with the wrong message. Ids
   *  arrive from federation as given and cannot be rewritten, so this only
   *  guarantees uniqueness within what this store has seen. */
  private takenIds(): Set<string> {
    const taken = new Set<string>();
    const add = (id: string | null | undefined) => {
      if (!id) return;
      taken.add(id);
      taken.add(canonicalShortId(id));
    };
    for (const group of this.document.groups) add(group.id);
    for (const message of this.document.messages) { add(message.id); add(message.threadId); }
    return taken;
  }

  save(input: { id?: string; name: string; sessionIds: string[]; launchProfiles?: CollaborationLaunchProfile[]; defaultLaunchProfileId?: string | null }): CollaborationGroup {
    const now = Date.now();
    const existing = input.id ? this.document.groups.find((group) => group.id === input.id) : null;
    if (existing?.sessionChatSessionId) throw new CollaborationError('SESSION_CHAT_NOT_A_GROUP', 'Session conversations are independent of collaboration groups', 409);
    if (input.id && (!existing || existing.deleted)) throw new CollaborationError('GROUP_NOT_FOUND', '协作组已删除，请刷新列表', 404);
    const launchProfiles = input.launchProfiles === undefined ? existing?.launchProfiles : validateLaunchProfiles(input.launchProfiles, input.defaultLaunchProfileId ?? null);
    const defaultLaunchProfileId = input.defaultLaunchProfileId !== undefined ? input.defaultLaunchProfileId : input.launchProfiles !== undefined ? null : existing?.defaultLaunchProfileId;
    if (launchProfiles || defaultLaunchProfileId) validateLaunchProfiles(launchProfiles ?? [], defaultLaunchProfileId);
    const sessionIds = Array.from(new Set(input.sessionIds.map((id) => id.trim()).filter(Boolean)));
    const group = pruneRoles({
      ...existing,
      launchProfiles, defaultLaunchProfileId,
      ...(existing?.remoteSessions ? { remoteSessions: existing.remoteSessions.filter((session) => sessionIds.includes(session.sessionId)) } : {}),
      id: existing?.id ?? newCollaborationId(this.takenIds(), this.drawId),
      name: input.name.trim(),
      sessionIds,
      createdAt: existing?.createdAt ?? now,
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
    }, sessionIds);
    this.document.groups = existing
      ? this.document.groups.map((candidate) => candidate.id === group.id ? group : candidate)
      : [...this.document.groups, group];
    this.persist();
    return group;
  }

  /** The administrator request and empty local group share one durable commit.
   * No terminal identity, arbitrary membership, or federation is involved. */
  createEmptyLocalGroup(value: unknown, key: unknown): CollaborationGroup {
    const name = localGroupName(value), requestKey = localGroupRequestKey(key);
    if (!this.groupCreationAvailable) throw new CollaborationError('GROUP_CREATION_STATE_UNCONFIRMED', 'Creation journal is unavailable; reconcile the persisted state before creating another group', 409);
    const hash = crypto.createHash('sha256').update(JSON.stringify(['empty-local-group', name])).digest('hex');
    const previous = this.document.localGroupRequests?.[requestKey];
    if (previous) {
      if (previous.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'This administrator key was used for different group parameters', 409);
      const current = this.getGroup(previous.group.id);
      if (!current || current.deleted || current.federated) throw new CollaborationError('GROUP_CREATE_TARGET_UNAVAILABLE', 'Original local group was deleted or changed; this key cannot create a replacement', 409);
      // A previous directory-fsync failure may have committed the key without
      // confirming durability. Reconfirm the current group+key before ACK.
      this.persistLocalGroup();
      return structuredClone(previous.group);
    }
    if (Object.keys(this.document.localGroupRequests ?? {}).length >= 2000) throw new CollaborationError('GROUP_CREATE_LIMIT', 'Administrator group creation journal has reached its 2000-record limit', 409);
    const now = Date.now(), group: CollaborationGroup = { id: newCollaborationId(this.takenIds(), this.drawId), name,
      sessionIds: [], federated: false, createdAt: now, updatedAt: now };
    this.document = { ...this.document, groups: [...this.document.groups, group], localGroupRequests: {
      ...this.document.localGroupRequests, [requestKey]: { hash, group: structuredClone(group) } } };
    // persist restores the last committed document on failure. A post-rename
    // fsync failure retains the committed request so retries cannot duplicate.
    this.persistLocalGroup();
    return structuredClone(group);
  }

  close(): void { this.database?.close(); }

  private persistLocalGroup(): void {
    if (this.database) { this.persist(true); return; }
    const proposed = this.document;
    try {
      if (!this.storage.status().commit_unconfirmed) { this.persist(true); return; }
      const serialized = JSON.stringify(proposed);
      this.storage.reconfirm(serialized);
      this.persistedDocument = serialized;
      this.committedMessageIds = new Set(proposed.messages.map(message => message.id));
      this.committedPendingIds = new Set(proposed.messages.filter(message => message.status === 'pending').map(message => message.id));
      for (const listener of this.changeListeners) { try { listener(); } catch { /* A durable receipt can be replayed again. */ } }
    } catch (error) {
      // Keep a post-rename request visible for idempotent retry, but never
      // report success or admit another write before its durability is confirmed.
      this.document = JSON.parse(this.persistedDocument) as CollaborationDocument;
      try {
        const serialized = JSON.stringify(proposed);
        if (fs.readFileSync(this.filePath, 'utf8') === serialized) {
          this.document = proposed; this.persistedDocument = serialized;
        }
      } catch { /* Retain the normal rollback when the replacement is not proven. */ }
      throw error;
    }
  }

  /** Exact local lookup; no prefix/name resolution or private group configuration. */
  getLocalGroupMetadata(id: unknown): LocalGroupMetadata {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(id)) throw new CollaborationError('INVALID_GROUP_ID', 'An exact group ID is required', 400);
    const group = this.getGroup(id);
    if (!group || group.deleted || group.sessionChatSessionId) throw new CollaborationError('GROUP_NOT_FOUND', 'Local group does not exist', 404);
    if (group.federated) throw new CollaborationError('GROUP_NOT_LOCAL', 'Administrator metadata operations require a local group', 409);
    if (!Number.isSafeInteger(group.updatedAt) || group.updatedAt < 0) throw new CollaborationError('GROUP_STATE_UNCONFIRMED', 'Group revision is unavailable', 409);
    return { id: group.id, name: group.name, updatedAt: group.updatedAt, ...(group.archivedAt !== undefined ? { archivedAt: group.archivedAt } : {}) };
  }

  listLocalGroupMetadata(includeArchived = false): LocalGroupMetadata[] {
    return this.list().filter(group => !group.federated && (includeArchived || group.archivedAt === undefined))
      .map(group => ({ id: group.id, name: group.name, updatedAt: group.updatedAt,
        ...(group.archivedAt !== undefined ? { archivedAt: group.archivedAt } : {}) }));
  }

  /** Archive is a reversible discovery flag; it never changes membership or message routing. */
  setLocalGroupArchived(id: unknown, archived: boolean, expectedUpdatedAt: unknown, key: unknown): { group: LocalGroupMetadata; applied: LocalGroupMetadata; replayed: boolean } {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(id)) throw new CollaborationError('INVALID_GROUP_ID', 'An exact group ID is required', 400);
    if (typeof archived !== 'boolean') throw new CollaborationError('INVALID_GROUP_ARCHIVE_REQUEST', 'Archive state must be explicit', 400);
    if (!Number.isSafeInteger(expectedUpdatedAt) || (expectedUpdatedAt as number) < 0) throw new CollaborationError('INVALID_GROUP_VERSION', 'expected_updated_at must be a non-negative safe integer', 400);
    const requestKey = localGroupRequestKey(key);
    if (!this.groupArchivesAvailable) throw new CollaborationError('GROUP_ARCHIVE_STATE_UNCONFIRMED', 'Archive journal is unavailable; reconcile persisted state before changing group visibility', 409);
    const hash = crypto.createHash('sha256').update(JSON.stringify(['archive-local-group', id, archived, expectedUpdatedAt])).digest('hex');
    const previous = this.document.localGroupArchives?.[requestKey];
    if (previous) {
      if (previous.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'This administrator archive key was used with different parameters', 409);
      const target = this.getGroup(id);
      if (!target || target.deleted || target.federated) throw new CollaborationError('GROUP_ARCHIVE_TARGET_UNAVAILABLE', 'Original local archive target is unavailable; no replacement is created', 409);
      const group = this.getLocalGroupMetadata(id);
      this.persistLocalGroup();
      return { group, applied: { ...previous.applied }, replayed: true };
    }
    const current = this.getLocalGroupMetadata(id);
    if (current.updatedAt !== expectedUpdatedAt) throw new CollaborationError('GROUP_CHANGED', 'Group changed; read its current revision before deciding again', 409, { currentUpdatedAt: current.updatedAt });
    if (Object.keys(this.document.localGroupArchives ?? {}).length >= 2000) throw new CollaborationError('GROUP_ARCHIVE_LIMIT', 'Administrator archive journal has reached its 2000-record limit', 409);
    const target = this.getGroup(id)!;
    const currentlyArchived = target.archivedAt !== undefined;
    const changed = currentlyArchived !== archived;
    const updatedAt = changed ? Math.max(Date.now(), current.updatedAt + 1) : current.updatedAt;
    if (!Number.isSafeInteger(updatedAt)) throw new CollaborationError('GROUP_STATE_UNCONFIRMED', 'Group revision cannot advance safely', 409);
    const archivedAt = archived ? currentlyArchived ? target.archivedAt! : Date.now() : undefined;
    const applied: LocalGroupMetadata = { id, name: target.name, updatedAt, ...(archivedAt !== undefined ? { archivedAt } : {}) };
    this.document = { ...this.document, groups: this.document.groups.map(group => group.id === id
      ? { ...group, updatedAt, ...(archivedAt !== undefined ? { archivedAt } : { archivedAt: undefined }) } : group),
    localGroupArchives: { ...this.document.localGroupArchives, [requestKey]: { hash, applied } } };
    this.persistLocalGroup();
    return { group: { ...applied }, applied: { ...applied }, replayed: false };
  }

  /** Display metadata and its original receipt share a durable commit. */
  renameLocalGroup(id: unknown, value: unknown, expectedUpdatedAt: unknown, key: unknown): { group: LocalGroupMetadata; applied: LocalGroupMetadata; replayed: boolean } {
    const name = localGroupName(value), requestKey = localGroupRequestKey(key);
    if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(id)) throw new CollaborationError('INVALID_GROUP_ID', 'An exact group ID is required', 400);
    if (!Number.isSafeInteger(expectedUpdatedAt) || (expectedUpdatedAt as number) < 0) throw new CollaborationError('INVALID_GROUP_VERSION', 'expected_updated_at must be a non-negative safe integer', 400);
    if (!this.groupRenamesAvailable) throw new CollaborationError('GROUP_RENAME_STATE_UNCONFIRMED', 'Rename journal is unavailable; reconcile persisted state before renaming', 409);
    const hash = crypto.createHash('sha256').update(JSON.stringify(['rename-local-group', id, name, expectedUpdatedAt])).digest('hex');
    const previous = this.document.localGroupRenames?.[requestKey];
    if (previous) {
      if (previous.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'This administrator rename key was used with different parameters', 409);
      if (previous.applied.id !== id || previous.applied.name !== name || previous.applied.updatedAt < (expectedUpdatedAt as number)) {
        throw new CollaborationError('GROUP_RENAME_STATE_UNCONFIRMED', 'Stored rename receipt does not match its request', 409);
      }
      const target = this.getGroup(id);
      if (!target || target.deleted || target.federated) throw new CollaborationError('GROUP_RENAME_TARGET_UNAVAILABLE', 'Original local rename target is unavailable; no replacement is created', 409);
      const group = this.getLocalGroupMetadata(id);
      this.persistLocalGroup();
      return { group, applied: { ...previous.applied }, replayed: true };
    }
    const current = this.getLocalGroupMetadata(id);
    if (current.updatedAt !== expectedUpdatedAt) throw new CollaborationError('GROUP_CHANGED', 'Group changed; read its current revision before deciding again', 409, { currentUpdatedAt: current.updatedAt });
    if (Object.keys(this.document.localGroupRenames ?? {}).length >= 2000) throw new CollaborationError('GROUP_RENAME_LIMIT', 'Administrator rename journal has reached its 2000-record limit', 409);
    const updatedAt = name === current.name ? current.updatedAt : Math.max(Date.now(), current.updatedAt + 1);
    if (!Number.isSafeInteger(updatedAt)) throw new CollaborationError('GROUP_STATE_UNCONFIRMED', 'Group revision cannot advance safely', 409);
    const target = this.getGroup(id)!;
    const applied: LocalGroupMetadata = { id, name, updatedAt, ...(target.archivedAt !== undefined ? { archivedAt: target.archivedAt } : {}) };
    this.document = { ...this.document, groups: this.document.groups.map(group => group.id === id ? { ...group, name, updatedAt } : group),
      localGroupRenames: { ...this.document.localGroupRenames, [requestKey]: { hash, applied } } };
    this.persistLocalGroup();
    return { group: { ...applied }, applied: { ...applied }, replayed: false };
  }

  setMemberLaunchProfile(groupId: string, sessionId: string, profile: CollaborationLaunchProfile): void {
    const group = this.getGroup(groupId);
    if (!group || group.deleted || !group.sessionIds.includes(sessionId)) throw new CollaborationError('NOT_A_MEMBER', '会话不在协作组内', 409);
    const [snapshot] = validateLaunchProfiles([profile], profile.id);
    this.document.groups = this.document.groups.map(g => g.id === groupId ? { ...g,
      memberLaunchProfiles: { ...g.memberLaunchProfiles, [sessionId]: snapshot }, updatedAt: Math.max(Date.now(), g.updatedAt + 1) } : g);
    this.persist();
  }

  /** Set or clear a member's role (定位). The target may be any group member —
   * oneself, a peer, or a federated remote session; peers can set each other's
   * roles. Roles ride the group document into federation and are dropped
   * together with the member on removal. */
  setRole(input: { groupId: string; sessionId: string; role: string | null; creationKey?: string }): CollaborationGroup {
    const group = this.getGroup(input.groupId);
    if (!group || group.deleted || group.sessionChatSessionId) throw new CollaborationError('GROUP_NOT_FOUND', '协作组已删除，请刷新列表', 404);
    if (!group.sessionIds.includes(input.sessionId)) throw new CollaborationError('NOT_A_MEMBER', '该会话不在协作组中，无法设置定位', 400);
    const role = input.role === null ? null : sanitizeCollaborationRole(input.role);
    const roles = { ...(group.roles ?? {}) };
    if (role) roles[input.sessionId] = role;
    else delete roles[input.sessionId];
    const updated = { ...group, roles: Object.keys(roles).length ? roles : undefined,
      ...(input.creationKey ? { memberCreationKeys: { ...group.memberCreationKeys, [input.sessionId]: input.creationKey } } : {}),
      roleVersions: { ...group.roleVersions, [input.sessionId]: { version: crypto.randomUUID(), updatedAt: Math.max(Date.now(), (group.roleVersions?.[input.sessionId]?.updatedAt ?? 0) + 1) } },
      updatedAt: Math.max(Date.now(), group.updatedAt + 1) };
    this.document.groups = this.document.groups.map((candidate) => candidate.id === group.id ? updated : candidate);
    this.persist();
    queueMicrotask(() => this.onMessageQueued?.());
    return updated;
  }

  remove(id: string): boolean {
    const existing = this.getGroup(id);
    if (!existing || existing.deleted || existing.sessionChatSessionId) return false;
    if (existing?.federated) {
      this.mergeFederatedGroup({ ...existing, deleted: true, updatedAt: Math.max(Date.now(), existing.updatedAt + 1) });
      return true;
    }
    // Keep the identity reserved even for local groups. Late edits must not
    // create a replacement after an explicit delete or a service restart.
    this.document.groups = this.document.groups.map((group) => group.id === id
      ? { ...group, deleted: true, updatedAt: Math.max(Date.now(), group.updatedAt + 1) } : group);
    this.document.messages = this.document.messages.filter((message) => message.groupId !== id);
    this.persist();
    return true;
  }

  /** A drag between two groups commits both memberships (or neither). */
  moveMember(input: { sourceGroupId: string; targetGroupId: string; sessionId: string;
    expectedSourceUpdatedAt: number; expectedTargetUpdatedAt: number }): void {
    const source = this.getGroup(input.sourceGroupId);
    const target = this.getGroup(input.targetGroupId);
    if (!source || source.deleted || source.sessionChatSessionId || !target || target.deleted || target.sessionChatSessionId) throw new CollaborationError('GROUP_NOT_FOUND', '协作组已删除，请刷新列表', 404);
    if (source.id === target.id || !source.sessionIds.includes(input.sessionId)
      || source.updatedAt !== input.expectedSourceUpdatedAt || target.updatedAt !== input.expectedTargetUpdatedAt) {
      throw new CollaborationError('GROUP_CHANGED', `协作组已变化（当前 updatedAt：源组=${source.updatedAt}，目标组=${target.updatedAt}），请刷新后重新移动成员`, 409,
        { currentSourceUpdatedAt: source.updatedAt, currentTargetUpdatedAt: target.updatedAt });
    }
    const sourceIds = source.sessionIds.filter((id) => id !== input.sessionId);
    if (source.federated && sourceIds.length < 2) throw new CollaborationError('INVALID_GROUP', '跨服务组仍需两个成员；移出操作未保存', 409);
    const now = Date.now();
    this.document = { ...this.document,
      groups: this.document.groups.flatMap((group) => {
        if (group.id === source.id) {
          return [pruneRoles({ ...group, sessionIds: sourceIds,
            ...(group.remoteSessions ? { remoteSessions: group.remoteSessions.filter((session) => sourceIds.includes(session.sessionId)) } : {}),
            updatedAt: Math.max(now, group.updatedAt + 1) }, sourceIds)];
        }
        return group.id === target.id ? [{ ...group, sessionIds: [...new Set([...group.sessionIds, input.sessionId])],
          ...(source.memberLaunchProfiles?.[input.sessionId] ? { memberLaunchProfiles: { ...group.memberLaunchProfiles, [input.sessionId]: source.memberLaunchProfiles[input.sessionId] } } : {}),
          updatedAt: Math.max(now, group.updatedAt + 1) }] : [group];
      }),
      messages: this.document.messages,
    };
    this.persist();
  }

  setRules(groupId: string, text: string, updatedBy: string, expectedVersion?: string): CollaborationRules {
    const group = this.getGroup(groupId);
    if (!group || group.deleted || group.sessionChatSessionId || !group.sessionIds.includes(updatedBy)) throw new CollaborationError('NOT_A_MEMBER', '只能修改当前协作组的约定', 403);
    if (expectedVersion !== undefined && expectedVersion !== (group.instructions?.version ?? '')) throw new CollaborationError('RULES_CHANGED', '群规已更新，请重新读取后再修改', 409);
    if (typeof text === 'string') text = text.replace(/\r\n?/g, '\n');
    if (typeof text !== 'string' || Buffer.byteLength(text) > 8192 || /[\x00-\x08\x0b-\x1f\x7f]/.test(text)) throw new CollaborationError('INVALID_RULES', '群规最多 8192 UTF-8 字节，不允许终端控制字符');
    const versions = new Set(this.document.groups.flatMap((item) => item.instructions ? [item.instructions.version] : []));
    for (const message of this.document.messages) if (message.instructions) versions.add(message.instructions.version);
    const instructions = { text, updatedBy, version: newCollaborationId(versions), updatedAt: Math.max(Date.now(), (group.instructions?.updatedAt ?? 0) + 1) };
    group.instructions = instructions; group.updatedAt = Math.max(Date.now(), group.updatedAt + 1);
    // Only the editing node creates notifications. Context replication must not
    // fan them out again; normal message delivery provides persistence and retries.
    const recipients = group.sessionIds.filter(id => id !== updatedBy);
    if (recipients.length) {
      this.send({ groupId, fromSessionId: updatedBy, toSessionIds: recipients, kind: 'message',
        content: `群规已${text.trim() ? '更新' : '清空'}（${instructions.version}），无需回复。\n查看群规:veymux collab rules get ${group.id} --text`,
      }); // Persists the revision and its notifications together.
    } else {
      this.persist();
      queueMicrotask(() => this.onMessageQueued?.());
    }
    return instructions;
  }
  context(groupId: string): CollaborationContext {
    const group = this.getGroup(groupId);
    return group ? { instructions: group.instructions, roles: group.roles, roleVersions: group.roleVersions } : {};
  }
  mergeContext(groupId: string, context: CollaborationContext): void {
    const group = this.getGroup(groupId); if (!group || group.deleted || !context || typeof context !== 'object') return;
    if (this.applyContext(group, context)) this.persist();
  }
  private applyContext(group: CollaborationGroup, context: CollaborationContext): boolean {
    if (group.deleted) return false;
    let changed = false;
    const rules = context.instructions;
    if (rules && validRevision(rules) && typeof rules.text === 'string' && Buffer.byteLength(rules.text) <= 8192
      && !/[\x00-\x08\x0b-\x1f\x7f]/.test(rules.text) && typeof rules.updatedBy === 'string'
      && group.sessionIds.includes(rules.updatedBy) && newerRevision(rules, group.instructions)) {
      group.instructions = { ...rules }; changed = true;
    }
    for (const [id, revision] of Object.entries(context.roleVersions ?? {})) {
      if (!group.sessionIds.includes(id) || !validRevision(revision) || !newerRevision(revision, group.roleVersions?.[id])) continue;
      const role = context.roles?.[id];
      if (role !== undefined && typeof role !== 'string') continue;
      (group.roleVersions ??= {})[id] = revision;
      if (role) (group.roles ??= {})[id] = sanitizeCollaborationRole(role);
      else if (group.roles) delete group.roles[id];
      changed = true;
    }
    return changed;
  }

  removeSession(sessionId: string): { updatedGroups: number; dissolvedGroups: number } {
    const count = this.list().filter(group => group.sessionIds.includes(sessionId)).length;
    if (count) this.archiveSession(sessionId);
    return { updatedGroups: count, dissolvedGroups: 0 };
  }

  /** Archiving a terminal removes its active membership, never its discussions. */
  archiveSession(sessionId: string): void {
    this.document.groups = this.document.groups.map(group => !group.federated && !group.sessionChatSessionId && group.sessionIds.includes(sessionId)
      ? pruneRoles({ ...group, sessionIds: group.sessionIds.filter(id => id !== sessionId), updatedAt: Math.max(Date.now(), group.updatedAt + 1) }, group.sessionIds.filter(id => id !== sessionId)) : group);
    this.persist();
  }

  clear(): void {
    if (this.document.groups.length === 0 && this.document.messages.length === 0) return;
    this.document = { version: 2, localGroupRequests: this.document.localGroupRequests, localGroupRequestsComplete: this.groupCreationAvailable,
      localGroupRenames: this.document.localGroupRenames, localGroupRenamesComplete: this.groupRenamesAvailable, groups: this.document.groups
      .map((group) => group.deleted ? group : ({ ...group, deleted: true, updatedAt: Math.max(Date.now(), group.updatedAt + 1) })), messages: [], sessionChatAttentionBaseline: [] };
    this.persist();
  }

  groupsForSession(sessionId: string): CollaborationGroup[] {
    return this.list().filter((group) => group.sessionIds.includes(sessionId));
  }

  send(input: MessageExtras & {
    integrationOrigin?: import('./collaborationTaskTypes.js').TaskOrigin;
    groupId: string;
    fromSessionId: string | null;
    toSessionIds: string[];
    kind: CollaborationMessageKind;
    content: string;
    threadId?: string | null;
    replyTo?: string | null;
  }): CollaborationMessage[] {
    const group = this.getGroup(input.groupId);
    if (!group || group.deleted) throw new Error('协作组不存在');
    return this.enqueue(input, group);
  }

  /** Caller authorizes the endpoints. No group document is created,
   * so contacting someone cannot expose their roster, rules or terminal. */
  sendDirect(input: MessageExtras & {
    fromSessionId: string; toSessionIds: string[]; kind: CollaborationMessageKind; content: string;
    threadId?: string | null; replyTo?: string | null;
  }): CollaborationMessage[] {
    const sessionIds = [...new Set([input.fromSessionId, ...input.toSessionIds])].sort();
    if (!directLocalId(input.fromSessionId) || sessionIds.some(id => !directLocalId(id) && !directRemoteAddress(id))) {
      throw new CollaborationError('DIRECT_SESSION_UNSUPPORTED', 'Direct contacts require managed Session identities');
    }
    const id = `direct-${crypto.createHash('sha256').update(JSON.stringify(sessionIds)).digest('hex')}`;
    return this.enqueue({ ...input, groupId: id }, { id, name: '', sessionIds, createdAt: 0, updatedAt: 0 }, true);
  }

  pendingRemoteDirect(): CollaborationMessage[] {
    this.expire();
    return this.indexedMessages().pending.filter(message => message.direct && message.status === 'pending'
      && directLocalId(message.fromSessionId) && directRemoteAddress(message.toSessionId));
  }

  revokeDirectPeer(origin: string): void {
    let changed = false;
    for (const message of this.document.messages) {
      if (!message.direct || message.status !== 'pending' || this.diagnostic(message.id)?.last_error === 'DELIVERY_IN_PROGRESS') continue;
      if (directRemoteAddress(message.fromSessionId ?? '')?.origin !== origin && directRemoteAddress(message.toSessionId)?.origin !== origin) continue;
      message.status = 'failed'; message.failureReason = 'SESSION_SCOPE_DENIED'; changed = true;
    }
    if (changed) this.persist();
  }

  /** Endpoints have already been mapped and authorized by the authenticated
   * service. Only message content crosses this boundary, never terminal facts. */
  receiveDirect(input: CollaborationMessage): CollaborationMessage {
    if (!input || input.direct !== true || !directRemoteAddress(input.fromSessionId ?? '') || !directLocalId(input.toSessionId)
      || !/^[a-zA-Z0-9_-]{4,128}$/.test(input.id) || !/^direct-[a-f0-9]{64}$/.test(input.groupId)
      || typeof input.threadId !== 'string' || !input.threadId || input.threadId.length > 128 || /[\x00-\x1f\x7f]/.test(input.threadId)
      || !Number.isSafeInteger(input.createdAt) || input.createdAt < 0
      || input.replyTo != null && !/^[a-zA-Z0-9_-]{4,128}$/.test(input.replyTo)
      || !MESSAGE_KINDS.has(input.kind) || typeof input.content !== 'string' || !input.content.trim()
      || Buffer.byteLength(input.content) > COLLAB_LIMITS.message_bytes || Buffer.byteLength(JSON.stringify(input)) > COLLAB_LIMITS.wire_bytes
      || input.integrationOrigin || input.toPrincipalId || input.instructions
      || input.directSourceName != null && (typeof input.directSourceName !== 'string' || input.directSourceName.length > 512)
      || input.fanOutIds != null && (!Array.isArray(input.fanOutIds) || input.fanOutIds.length > 500
        || input.fanOutIds.some(id => !directLocalId(id) && !directRemoteAddress(id)))) {
      throw new CollaborationError('INVALID_DIRECT_MESSAGE', 'Invalid direct message');
    }
    const extras = validateExtras(input);
    for (const guard of this.runtimeGuards) guard(input.toSessionId);
    const existing = this.getMessage(input.id);
    if (existing) {
      const identity = (message: CollaborationMessage) => [message.direct, message.groupId, message.fromSessionId, message.toSessionId,
        message.content, message.kind, message.threadId, message.replyTo ?? null, message.createdAt, message.fanOutIds ?? null,
        validateExtras(message), message.idempotencyKey ?? null];
      if (stableJson(identity(existing)) !== stableJson(identity(input))) throw new CollaborationError('MESSAGE_ID_CONFLICT', 'Direct message identity or payload changed', 409);
      if (input.shellConfirmed === true && !existing.shellConfirmed) { existing.shellConfirmed = true; this.persist(); }
      return existing;
    }
    const message: CollaborationMessage = { ...extras, direct: true, id: input.id, groupId: input.groupId,
      ...(input.directSourceName ? { directSourceName: input.directSourceName } : {}),
      fromSessionId: input.fromSessionId, toSessionId: input.toSessionId, kind: input.kind, content: input.content,
      threadId: input.threadId, replyTo: input.replyTo ?? null, createdAt: input.createdAt,
      ...(input.fanOutIds ? { fanOutIds: [...input.fanOutIds] } : {}),
      shellConfirmed: input.shellConfirmed === true, sequence: this.nextSequence(), status: 'pending', deliveredAt: null, readAt: null, snapshot: null };
    this.document.messages.push(message); this.persist(true);
    return message;
  }

  mergeDirectReceipt(id: string, receipt: { status: CollaborationMessageStatus; deliveredAt?: number | null; deliverySource?: CollaborationMessage['deliverySource']; failureReason?: string | null }): void {
    const message = this.getMessage(id);
    if (!message?.direct || !['pending', 'delivered', 'read', 'failed', 'expired'].includes(receipt.status)
      || receipt.deliveredAt != null && !Number.isFinite(receipt.deliveredAt)
      || receipt.failureReason != null && typeof receipt.failureReason !== 'string') throw new CollaborationError('INVALID_DIRECT_RECEIPT', 'Invalid direct receipt');
    const status = receipt.status === 'read' ? 'delivered' : receipt.status;
    if (message.status !== 'pending') return;
    message.status = status; message.deliveredAt = status === 'delivered' ? receipt.deliveredAt ?? null : null;
    message.deliverySource = status === 'delivered' ? 'pty_written' : undefined;
    message.failureReason = receipt.failureReason?.slice(0, 300) ?? null;
    message.snapshot = null; this.persist();
  }

  private enqueue(input: MessageExtras & {
    integrationOrigin?: import('./collaborationTaskTypes.js').TaskOrigin;
    groupId: string; fromSessionId: string | null; toSessionIds: string[]; kind: CollaborationMessageKind; content: string;
    threadId?: string | null; replyTo?: string | null;
  }, group: CollaborationGroup, direct = false): CollaborationMessage[] {
    if (!MESSAGE_KINDS.has(input.kind)) throw new Error('消息类型无效');
    const extras = validateExtras(input);
    const content = input.content;
    if (typeof content !== 'string') throw new CollaborationError('INVALID_MESSAGE', 'Message content must be text');
    if (Buffer.byteLength(content) > COLLAB_LIMITS.message_bytes) throw new CollaborationError('MESSAGE_TOO_LARGE', `Message exceeds ${COLLAB_LIMITS.message_bytes} UTF-8 bytes`, 413);
    if (!content.trim()) throw new Error('消息不能为空');
    for (const id of input.toSessionIds) for (const guard of this.runtimeGuards) guard(id);
    const recipients = Array.from(new Set(input.toSessionIds)).filter((id) =>
      group.sessionIds.includes(id) && id !== input.fromSessionId,
    );
    if (recipients.length === 0) throw new Error('没有有效的接收会话');
    const now = Date.now();
    const key = input.idempotencyKey ? JSON.stringify([input.groupId, input.integrationOrigin ? `principal:${input.integrationOrigin.integrationId}` : input.fromSessionId, input.idempotencyKey]) : null;
    const payload: unknown[] = [recipients.slice().sort(), input.kind, content, input.threadId ?? null, input.replyTo ?? null, extras.responseKind, extras.metadata, extras.task, extras.expiresAt];
    if (input.integrationOrigin) {
      if (input.fromSessionId !== null || group.federated || !/^[a-zA-Z0-9._-]{1,80}$/.test(input.integrationOrigin.integrationId)) throw new CollaborationError('INVALID_INTEGRATION_MESSAGE', 'Integration messages require an authenticated local nonterminal source');
      payload.push(input.integrationOrigin);
    }
    const hash = crypto.createHash('sha256').update(stableJson(payload)).digest('hex');
    const previous = key ? this.document.idempotency?.[key] : null;
    if (previous && previous.expiresAt > now) {
      if (previous.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'This key was already used with a different payload', 409);
      const originals = previous.ids.map((id) => this.getMessage(id));
      if (originals.some((message) => !message)) throw new CollaborationError('IDEMPOTENCY_RECORD_GONE', 'Original message removed; this key cannot be reused yet', 409);
      return originals as CollaborationMessage[];
    }
    const taken = this.takenIds();
    const threadId = input.threadId?.trim() || newCollaborationId(taken, this.drawId);
    const messages = recipients.map((toSessionId): CollaborationMessage => ({
      ...(direct ? { direct: true as const } : {}),
      ...(input.integrationOrigin ? { integrationOrigin: structuredClone(input.integrationOrigin) } : {}),
      idempotencyKey: input.idempotencyKey, responseKind: extras.responseKind, metadata: extras.metadata, task: extras.task, expiresAt: extras.expiresAt,
      sequence: this.nextSequence(),
      id: newCollaborationId(taken, this.drawId), groupId: group.id, fromSessionId: input.fromSessionId,
      toSessionId, kind: input.kind, content, threadId,
      fanOutIds: recipients.length > 1 ? recipients.filter((id) => id !== toSessionId) : undefined,
      replyTo: input.replyTo?.trim() || null, status: 'pending', createdAt: now,
      deliveredAt: null, readAt: null, instructions: group.instructions ? { ...group.instructions } : undefined,
    }));
    if (messages.some((message) => Buffer.byteLength(JSON.stringify(message)) > COLLAB_LIMITS.wire_bytes)) throw new CollaborationError('MESSAGE_WIRE_TOO_LARGE', `Encoded message exceeds ${COLLAB_LIMITS.wire_bytes} JSON bytes`, 413);
    this.document.messages.push(...messages);
    if (key) (this.document.idempotency ??= {})[key] = { hash, ids: messages.map((message) => message.id), expiresAt: now + COLLAB_LIMITS.idempotency_retention_ms };
    this.persist(!!input.integrationOrigin);
    queueMicrotask(() => this.onMessageQueued?.());
    return messages;
  }

  /** An original recipient can persist a reply to a nonterminal integration.
   * This is a stored fact, not a fake terminal write or a new task. */
  storeIntegrationReply(originalId: string, sessionId: string, content: string, input: MessageExtras): CollaborationMessage {
    const original = this.getMessage(originalId), group = original && this.getGroup(original.groupId);
    if (!original?.integrationOrigin || original.fromSessionId !== null || original.toSessionId !== sessionId
      || !group || group.deleted || group.federated || !group.sessionIds.includes(sessionId)) throw new CollaborationError('NOT_MESSAGE_RECIPIENT', 'Only the original local recipient can reply to this integration message', 403);
    const extras = validateExtras(input);
    const initialUI = chatPresentation(content, extras.metadata).ui;
    if (initialUI?.version === 2) {
      extras.metadata = { ...extras.metadata, openui: { ...(extras.metadata?.openui as object), revision: 0 } };
      extras.responseKind = initialUI.streaming ? 'progress' : extras.responseKind ?? 'result';
    }
    if (extras.task || extras.metadata?.veymuxTask) throw new CollaborationError('INVALID_INTEGRATION_REPLY', 'Ordinary integration replies cannot carry task envelopes');
    if (!extras.idempotencyKey) throw new CollaborationError('INVALID_IDEMPOTENCY_KEY', 'Integration replies require an idempotency key');
    if (typeof content !== 'string' || !content.trim()) throw new CollaborationError('INVALID_MESSAGE', 'Reply content must not be empty');
    if (Buffer.byteLength(content) > COLLAB_LIMITS.message_bytes) throw new CollaborationError('MESSAGE_TOO_LARGE', 'Reply exceeds 1 MiB', 413);
    if (extras.expiresAt !== undefined && extras.expiresAt !== null) throw new CollaborationError('STORED_REPLY_CANNOT_EXPIRE', 'A persisted reply is not a pending delivery and cannot expire');
    const principalId = original.integrationOrigin.integrationId;
    const key = JSON.stringify([original.groupId, `integration-reply:${principalId}:${sessionId}`, extras.idempotencyKey]);
    const hash = crypto.createHash('sha256').update(stableJson([original.id, content, extras.responseKind, extras.metadata, extras.task])).digest('hex');
    const previous = this.document.idempotency?.[key];
    if (previous && previous.expiresAt > Date.now()) {
      if (previous.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'Reply key was already used with different content', 409);
      const reply = this.getMessage(previous.ids[0]);
      if (!reply) throw new CollaborationError('IDEMPOTENCY_RECORD_GONE', 'Original reply is no longer retained', 409);
      return reply;
    }
    if (original.integrationOrigin.source === 'session-chat') {
      const formatError = chatReplyFormatError(content, extras.metadata);
      if (formatError) throw new CollaborationError('INVALID_CHAT_REPLY_FORMAT', formatError);
    }
    const now = Date.now();
    const reply: CollaborationMessage = { ...extras, id: newCollaborationId(this.takenIds(), this.drawId), sequence: this.nextSequence(),
      groupId: original.groupId, fromSessionId: sessionId, toSessionId: `principal:${principalId}`, toPrincipalId: principalId,
      kind: 'reply', content, threadId: original.threadId, replyTo: original.id, status: 'stored', createdAt: now, storedAt: now, deliveredAt: null, readAt: null };
    if (Buffer.byteLength(JSON.stringify(reply)) > COLLAB_LIMITS.wire_bytes) throw new CollaborationError('MESSAGE_WIRE_TOO_LARGE', 'Encoded reply exceeds the wire limit', 413);
    this.document.messages.push(reply);
    (this.document.idempotency ??= {})[key] = { hash, ids: [reply.id], expiresAt: now + COLLAB_LIMITS.idempotency_retention_ms };
    this.persist(true); return reply;
  }

  /** Update only an explicitly streaming ordinary-chat reply. Stable identity
   * lets clients merge partial snapshots without duplicating conversation rows. */
  updateIntegrationUIReply(originalId: string, replyId: string, sessionId: string, content: string, input: MessageExtras, revision: unknown): CollaborationMessage {
    const original = this.getMessage(originalId), reply = this.getMessage(replyId), group = original && this.getGroup(original.groupId);
    if (!original || original.integrationOrigin?.source !== 'session-chat' || original.toSessionId !== sessionId
      || !group || group.deleted || group.federated || !group.sessionIds.includes(sessionId)
      || !reply || reply.replyTo !== originalId || reply.groupId !== original.groupId || reply.fromSessionId !== sessionId
      || reply.toPrincipalId !== original.integrationOrigin.integrationId) throw new CollaborationError('NOT_MESSAGE_RECIPIENT', 'Only the original recipient can update this chat reply', 403);
    const extras = validateExtras(input), previous = chatPresentation(reply.content, reply.metadata).ui;
    const next = typeof content === 'string' ? chatPresentation(content, extras.metadata).ui : null;
    if (!extras.idempotencyKey || extras.task || extras.metadata?.veymuxTask || extras.expiresAt != null || !Number.isSafeInteger(revision) || Number(revision) < 0
      || !next || next.version !== 2 || Buffer.byteLength(content) > COLLAB_LIMITS.message_bytes) throw new CollaborationError('INVALID_UI_UPDATE', 'A UI update requires version 2 content, revision and an idempotency key');
    const key = JSON.stringify([original.groupId, `chat-ui-update:${sessionId}:${replyId}`, extras.idempotencyKey]);
    const hash = crypto.createHash('sha256').update(stableJson([originalId, replyId, revision, content, extras.metadata])).digest('hex');
    const prior = this.document.idempotency?.[key];
    if (prior && prior.expiresAt > Date.now()) {
      if (prior.hash !== hash) throw new CollaborationError('IDEMPOTENCY_CONFLICT', 'UI update key was already used with different content', 409);
      return reply;
    }
    if (!previous || previous.version !== 2 || !previous.streaming) throw new CollaborationError('UI_STREAM_CLOSED', 'Only an unfinished UI reply may be updated', 409);
    if (revision !== (previous.revision ?? 0)) throw new CollaborationError('UI_REVISION_CHANGED', 'The UI reply has already changed', 409);
    if ((extras.metadata?.openui as { patch?: boolean })?.patch) {
      const body = JSON.parse(content);
      body.ui = mergeStatements(parseMessage(previous.code).content, parseMessage(next.code).content);
      content = JSON.stringify(body);
      if (!chatPresentation(content, extras.metadata).ui) throw new CollaborationError('INVALID_UI_UPDATE', 'Merged UI exceeds the content limit');
    }
    reply.content = content;
    reply.metadata = { ...reply.metadata, ...extras.metadata, openui: { ...(extras.metadata?.openui as object), version: 2, patch: false, revision: Number(revision) + 1 } };
    reply.responseKind = next.streaming ? 'progress' : 'result';
    (this.document.idempotency ??= {})[key] = { hash, ids: [reply.id], expiresAt: Date.now() + COLLAB_LIMITS.idempotency_retention_ms };
    this.persist(true, true); return reply;
  }

  /** References only: callers can select a bounded page before projecting bodies. */
  listGroupMessages(groupId: string): CollaborationMessage[] {
    this.expire();
    return this.document.messages.filter(message => message.groupId === groupId);
  }

  listMessages(groupId: string, limit = 200): CollaborationMessage[] {
    return this.document.messages.filter((message) => message.groupId === groupId).slice(-Math.max(1, Math.min(limit, 500)));
  }
  sessionChatViewedIds(conversationId: string): string[] {
    return [...(this.document.sessionChatViewed?.[conversationId] ?? [])];
  }

  sessionChatBaselineIds(): string[] {
    return [...(this.document.sessionChatAttentionBaseline ?? [])];
  }

  sessionChatSessionIds(): string[] {
    return this.document.groups.filter(group => !group.deleted && group.sessionChatSessionId).map(group => group.sessionChatSessionId!);
  }

  markSessionChatViewed(sessionId: string, conversationId: string, ids: string[]): void {
    const group = this.getSessionChat(sessionId);
    if (!group || group.id !== conversationId) throw new CollaborationError('CHAT_CHANGED', '对话已变更，请刷新后重试', 409);
    const originals = new Map(this.document.messages.map(message => [message.id, message]));
    const eligible = new Set(this.document.messages.filter(message => {
      const original = message.replyTo ? originals.get(message.replyTo) : undefined;
      return message.groupId === group.id && message.fromSessionId === sessionId && !!message.toPrincipalId
        && original?.groupId === group.id && original.toSessionId === sessionId
        && original.integrationOrigin?.source === 'session-chat' && original.integrationOrigin.integrationId === message.toPrincipalId
        && !chatPresentation(message.content, message.metadata).ui?.streaming;
    }).map(message => message.id));
    const previous = this.sessionChatViewedIds(conversationId), viewed = new Set(previous);
    for (const id of ids) if (eligible.has(id)) viewed.add(id);
    if (viewed.size === previous.length) return;
    (this.document.sessionChatViewed ??= {})[conversationId] = [...viewed];
    this.persist(true);
  }

  saveChatUIState(messageId: string, sessionId: string, values: unknown, revision: unknown): ChatUIState {
    const message = this.getMessage(messageId), original = message?.replyTo ? this.getMessage(message.replyTo) : null;
    if (!message || message.fromSessionId !== sessionId || !message.toPrincipalId || original?.integrationOrigin?.source !== 'session-chat'
      || original.toSessionId !== sessionId || original.groupId !== message.groupId || original.integrationOrigin.integrationId !== message.toPrincipalId || !chatPresentation(message.content, message.metadata).ui) throw new CollaborationError('UI_MESSAGE_UNAVAILABLE', '此消息无法保存交互状态', 404);
    if (!Number.isSafeInteger(revision) || Number(revision) < 0 || !validChatUIValues(values)) throw new CollaborationError('INVALID_UI_STATE', '填写内容无效或过长');
    const current = message.uiState || { revision: 0, values: {} };
    if (stableJson(current.values) === stableJson(values)) return structuredClone(current);
    if (revision !== current.revision) throw new CollaborationError('UI_STATE_CHANGED', '填写内容已在其他客户端更新', 409, { state: current });
    message.uiState = { revision: current.revision + 1, values: structuredClone(values) };
    this.persist(true); return structuredClone(message.uiState);
  }

  getMessage(id: string): CollaborationMessage | null {
    this.expire();
    return this.indexedMessages().byId.get(id) ?? null;
  }

  resolveMessageId(id: string): IdResolution {
    this.expire();
    return resolveIdPrefix(this.document.messages.map((message) => message.id), id);
  }

  /** Thread ids are shown shortened alongside message ids, so the `--thread`
   *  filter has to take one back the same way. */
  resolveThreadId(id: string): IdResolution {
    this.expire();
    return resolveIdPrefix([...new Set(this.document.messages.map((message) => message.threadId).filter((threadId): threadId is string => Boolean(threadId)))], id);
  }

  inbox(sessionId: string, options: { pendingOnly?: boolean; limit?: number } = {}): CollaborationMessage[] {
    this.expire();
    const index = this.indexedMessages();
    const matches = options.pendingOnly
      ? (index.pendingByRecipient.get(sessionId) ?? []).filter(message => message.status === 'pending')
      : index.byRecipient.get(sessionId) ?? [];
    const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
    return options.pendingOnly ? matches.slice(0, limit) : matches.slice(-limit);
  }

  pendingCount(sessionId: string): number {
    this.expire();
    return (this.indexedMessages().pendingByRecipient.get(sessionId) ?? []).filter(message => message.status === 'pending').length;
  }

  pendingRecipients(): string[] {
    this.expire();
    return [...new Set(this.indexedMessages().pending.filter(message => message.status === 'pending').map(message => message.toSessionId))];
  }
  hasUnconfirmedDelivery(sessionId: string): boolean {
    return this.document.messages.some(message => message.toSessionId === sessionId && message.status === 'pending'
      && hasUnconfirmedTerminalWrite(this.document.transport?.[message.id]));
  }

  /** Explicit recipient decision only. Never infer this from a screen/reply.
   * The attempt fence makes a repeated click harmless and a stale one fail. */
  resolveUnconfirmedDelivery(id: string, recipient: string, action: unknown, attempt: unknown): void {
    const message = this.getMessage(id), diagnostic = this.diagnostic(id);
    if (!message || message.toSessionId !== recipient) throw new CollaborationError('NOT_MESSAGE_RECIPIENT', 'Only the recipient can resolve a terminal write', 403);
    const safeRetry = action === 'retry' && !!diagnostic?.last_error && diagnostic.last_error !== 'DELIVERY_IN_PROGRESS'
      && (diagnostic.write_stage === 'not_started' || diagnostic.attempt_count === 0 && !diagnostic.write_stage);
    if (!['retry', 'cancel'].includes(String(action)) || !Number.isSafeInteger(attempt) || Number(attempt) < (safeRetry ? 0 : 1)) throw new CollaborationError('INVALID_DELIVERY_RESOLUTION', 'A resolution requires retry/cancel and the observed attempt');
    const previousResolution = diagnostic?.write_resolution;
    if (previousResolution && previousResolution.action === action && previousResolution.attempt === attempt && diagnostic?.attempt_count === attempt) return;
    if (message.status !== 'pending' || diagnostic?.attempt_count !== attempt || diagnostic?.last_error === 'DELIVERY_IN_PROGRESS'
      || !hasUnconfirmedTerminalWrite(diagnostic) && !safeRetry) throw new CollaborationError('DELIVERY_ATTEMPT_CHANGED', 'Refresh the current delivery before resolving it', 409);
    const resolution = { action: action as 'retry' | 'cancel', attempt: Number(attempt), at: Date.now() };
    if (action === 'cancel') { message.status = 'failed'; message.failureReason = 'DELIVERY_CANCELLED_BY_OWNER'; }
    this.document.transport![id] = { ...diagnostic!, write_resolution: resolution,
      ...(action === 'retry' ? { write_stage: 'not_started' as const } : {}), next_retry_at: null, last_error: action === 'cancel' ? 'DELIVERY_CANCELLED_BY_OWNER' : null, checked_at: resolution.at };
    this.persist(true);
  }

  confirmShell(messageId: string): void {
    const message = this.getMessage(messageId);
    if (!message || message.status !== 'pending') throw new CollaborationError('MESSAGE_NOT_PENDING', 'Only pending messages can be confirmed');
    message.shellConfirmed = true;
    const diagnostic = this.diagnostic(messageId);
    if (diagnostic) this.recordTransport(messageId, { ...diagnostic, next_retry_at: null });
    this.persist(true);
  }

  markDelivered(messageIds: string[]): CollaborationMessage[] {
    return this.updateStatus(messageIds, 'delivered');
  }

  /**
   * @param source 'explicit' — a consumer acknowledged the message (CLI/UI).
   *   Idempotent; never implies an application-level ACK.
   */
  markRead(messageIds: string[], source: 'explicit' | 'legacy_or_unspecified' = 'explicit'): CollaborationMessage[] {
    return this.updateStatus(messageIds, 'read', source);
  }

  private updateStatus(messageIds: string[], status: 'delivered' | 'read', readSource: 'explicit' | 'legacy_or_unspecified' = 'explicit'): CollaborationMessage[] {
    const ids = new Set(messageIds);
    this.expire();
    const now = Date.now();
    const changed: CollaborationMessage[] = [];
    this.document.messages = this.document.messages.map((message) => {
      if (!ids.has(message.id) || message.status === 'stored' || message.status === 'expired' || message.status === 'failed' || message.status === 'read') return message;
      const updated: CollaborationMessage = status === 'read'
        ? { ...message, status, deliveredAt: message.deliveredAt ?? now, readAt: now, readSource, deliverySource: message.deliverySource ?? (message.deliveredAt === null ? 'consumer_read' : 'legacy_or_unspecified') }
        : message.status === 'pending' ? { ...message, status, deliveredAt: now, deliverySource: 'pty_written' } : message;
      changed.push(updated);
      return updated;
    });
    if (changed.length > 0) this.persist(true);
    return changed;
  }

  federationGroups(): CollaborationGroup[] { return this.document.groups.filter(group => group.federated); }

  federationSnapshot(): { groups: CollaborationGroup[]; messages: CollaborationMessage[]; transportDiagnostics: Record<string, TransportDiagnostic> } {
    this.expire();
    const groups = this.federationGroups();
    const ids = new Set(groups.filter((group) => !group.deleted).map((group) => group.id));
    const messages = this.document.messages.filter((message) => ids.has(message.groupId));
    return { groups, messages, transportDiagnostics: Object.fromEntries(messages.flatMap((message) => this.document.transport?.[message.id] ? [[message.id, this.document.transport[message.id]]] : [])) };
  }

  /** Drop only this replica after its last local member leaves; never broadcast
   * a global deletion of the group that still exists on other services. */
  dropFederatedReplica(id: string, updatedAt: number): void {
    const group = this.getGroup(id);
    if (!group?.federated || group.deleted || group.updatedAt > updatedAt) return;
    this.document.groups = this.document.groups.filter(item => item.id !== id);
    this.document.messages = this.document.messages.filter(item => item.groupId !== id);
    this.persist();
  }

  mergeFederatedGroup(group: CollaborationGroup): void {
    validateFederatedGroup(group);
    const existing = this.getGroup(group.id);
    // Deletion is final for an ID, regardless of peer clock skew or edits made
    // while offline. A new collaboration always receives a new ID.
    if (existing && (!existing.federated || (existing.deleted && (!group.deleted || existing.updatedAt >= group.updatedAt))
      || (!group.deleted && existing.updatedAt > group.updatedAt))) return;
    // Directory refreshes repeat the same group every few seconds. Compare
    // content as well as the timestamp: equal timestamps can carry real edits.
    if (existing && stableJson(existing) === stableJson(group)) return;
    const incoming = structuredClone(group.deleted && existing && !existing.deleted
      ? { ...group, updatedAt: Math.max(group.updatedAt, existing.updatedAt + 1) } : group);
    if (existing) this.applyContext(incoming, this.context(group.id));
    if (existing && stableJson(existing) === stableJson(incoming)) return;
    // Remote directory snapshots contain output/observation timestamps that
    // change on every poll. Keep them current for readers without rewriting
    // the complete message journal or notifying durable-change subscribers.
    const metadataChanged = !existing
      || stableJson({ ...existing, remoteSessions: undefined }) !== stableJson({ ...incoming, remoteSessions: undefined });
    this.document.groups = [...this.document.groups.filter((item) => item.id !== group.id), incoming];
    if (group.deleted) this.document.messages = this.document.messages.filter((item) => item.groupId !== group.id);
    if (metadataChanged) this.persist();
  }

  /** Promote the source group and its complete history in one atomic file replacement. */
  promoteGroup(id: string, group: CollaborationGroup, expectedUpdatedAt: number): CollaborationGroup {
    validateFederatedGroup(group);
    const existing = this.getGroup(id);
    if (!existing || existing.deleted || existing.sessionChatSessionId) throw new CollaborationError('GROUP_NOT_FOUND', '协作组已删除，请刷新列表', 404);
    if (existing.federated || existing.updatedAt !== expectedUpdatedAt || this.getGroup(group.id)) {
      throw new CollaborationError('GROUP_CHANGED', `协作组已被修改（当前 updatedAt=${existing.updatedAt}），请刷新后再保存`, 409,
        { currentUpdatedAt: existing.updatedAt });
    }
    const promoted = { ...group, createdAt: existing.createdAt, updatedAt: Math.max(Date.now(), existing.updatedAt + 1, group.updatedAt) };
    const idempotency = { ...this.document.idempotency };
    for (const [key, value] of Object.entries(idempotency)) {
      let parts: unknown;
      try { parts = JSON.parse(key); } catch { continue; }
      if (Array.isArray(parts) && parts[0] === id) {
        delete idempotency[key];
        idempotency[JSON.stringify([promoted.id, ...parts.slice(1)])] = value;
      }
    }
    this.document = { ...this.document, idempotency,
      groups: this.document.groups.map((item) => item.id === id ? promoted : item),
      messages: this.document.messages.map((message) => message.groupId === id ? { ...message, groupId: promoted.id } : message),
    };
    this.persist();
    return promoted;
  }

  mergeFederatedMessages(messages: CollaborationMessage[]): void {
    let changed = false;
    const rank = STATUS_RANK;
    for (const message of messages) {
      if (!message || typeof message !== 'object') continue;
      const group = this.getGroup(message.groupId);
      if (!group?.federated || group.deleted || message.status === 'stored' || message.integrationOrigin || message.toPrincipalId || !group.sessionIds.includes(message.toSessionId)
        || (message.fromSessionId !== null && !group.sessionIds.includes(message.fromSessionId))
        || typeof message.id !== 'string' || typeof message.threadId !== 'string' || !Number.isFinite(message.createdAt)
        || typeof message.content !== 'string'
        || Buffer.byteLength(message.content) > COLLAB_LIMITS.message_bytes || !MESSAGE_KINDS.has(message.kind)
        || !Object.hasOwn(rank, message.status) || Buffer.byteLength(JSON.stringify(message)) > COLLAB_LIMITS.wire_bytes) continue;
      try { validateExtras(message); } catch { continue; }
      const index = this.document.messages.findIndex((item) => item.id === message.id);
      if (index < 0) { this.document.messages.push({ ...message, sequence: this.nextSequence() }); changed = true; }
      else {
        const existing = this.document.messages[index];
        if (message.shellConfirmed === true && !existing.shellConfirmed
          && message.fromSessionId === existing.fromSessionId && message.toSessionId === existing.toSessionId
          && message.groupId === existing.groupId && message.content === existing.content) {
          existing.shellConfirmed = true;
          changed = true;
        }
      }
      if (index >= 0 && rank[message.status] >= rank[this.document.messages[index].status]
        && typeof message.snapshot === 'string' && message.snapshot && this.document.messages[index].snapshot !== message.snapshot) {
        this.document.messages[index].snapshot = message.snapshot.slice(0, 16000); changed = true;
      }
      if (index >= 0 && rank[message.status] > rank[this.document.messages[index].status]) {
        const existing = this.document.messages[index];
        // A receipt may advance status, but never rewrite an existing message.
        this.document.messages[index] = { ...existing, status: message.status,
          deliveredAt: message.deliveredAt, readAt: message.readAt, failureReason: message.failureReason, readSource: message.readSource, deliverySource: message.deliverySource };
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  private nextSequence(): number { return this.document.sequence = (this.document.sequence ?? 0) + 1; }

  private expire(): void {
    let changed = false;
    for (const message of this.indexedMessages().pending) if (message.status === 'pending' && message.expiresAt && message.expiresAt <= Date.now()
      && !((this.document.transport?.[message.id]?.attempt_count ?? 0) > 0
        && this.document.transport?.[message.id]?.write_stage !== 'not_started'
        && (this.document.transport?.[message.id]?.last_error === 'DELIVERY_IN_PROGRESS'
          || this.document.transport?.[message.id]?.last_error === 'DELIVERY_OUTCOME_UNCONFIRMED'
          || !!this.document.transport?.[message.id]?.write_stage && this.document.transport[message.id].write_stage !== 'not_started'))) {
      message.status = 'expired'; message.failureReason = 'MESSAGE_EXPIRED'; changed = true;
    }
    if (changed) this.persist();
  }

  fail(id: string, reason: string): void {
    const message = this.getMessage(id);
    if (message?.status === 'pending') { message.status = 'failed'; message.failureReason = reason; this.persist(); }
  }

  setSnapshot(id: string, snapshot: string): void {
    const message = this.getMessage(id);
    if (!message || message.direct || message.snapshot === snapshot) return;
    message.snapshot = snapshot;
    this.persist();
  }

  diagnostic(id: string): TransportDiagnostic | null { return this.document.transport?.[id] ?? null; }
  recordTransport(id: string, diagnostic: TransportDiagnostic, durable = false): void {
    if (!this.getMessage(id) || (this.document.transport?.[id]?.checked_at ?? 0) > diagnostic.checked_at) return;
    const previous = this.document.transport?.[id];
    if (!durable && stableJson(previous) === stableJson(diagnostic)) return;
    (this.document.transport ??= {})[id] = this.database ? structuredClone(diagnostic) : diagnostic;
    if (this.database) this.dirtyTransportIds.add(id);
    if (durable || this.transportFactsChanged(previous, diagnostic) || this.transportCheckpointDue()) this.persistTransport(durable);
  }

  private persistTransport(durable = false): void {
    const elapsed = Date.now() - this.lastSqliteMaintenanceAt;
    if (!this.database || elapsed < 0 || elapsed >= 60_000) { this.persist(durable); return; }
    const entries = Object.fromEntries([...this.dirtyTransportIds].flatMap(id => {
      const diagnostic = this.document.transport?.[id];
      if (!diagnostic) return [];
      freezeJsonPayload(diagnostic); return [[id,diagnostic]];
    }));
    try {
      if (!this.database.patchObject('transport',entries)) { this.persist(durable); return; }
      this.dirtyTransportIds.clear(); this.lastTransportCheckpointAt = Date.now();
      for (const listener of this.changeListeners) { try { listener(); } catch { /* Durable sources can retry. */ } }
    } catch (error) {
      this.document = this.database.read<CollaborationDocument>() ?? JSON.parse(this.persistedDocument) as CollaborationDocument;
      this.messageIndex = undefined; this.dirtyTransportIds.clear(); throw error;
    }
  }

  private transportCheckpointDue(): boolean {
    const elapsed = Date.now() - this.lastTransportCheckpointAt;
    return elapsed >= 60_000 || elapsed < 0;
  }

  private transportFactsChanged(previous: TransportDiagnostic | undefined, next: TransportDiagnostic): boolean {
    // Clearing a retry or recording the first attempt changes recovery behavior.
    // All write stages/resolutions, receipt evidence and errors stay immediate.
    const facts = (value: TransportDiagnostic | undefined) => {
      if (!value) return null;
      const { checked_at: _, attempt_count, next_retry_at, ...rest } = value;
      return { ...rest, attempted: attempt_count > 0, retryScheduled: next_retry_at != null };
    };
    return stableJson(facts(previous)) !== stableJson(facts(next));
  }
  /** A route blocks the whole recipient queue, not just its first message. */
  recordRecipientTransport(sessionId: string, patch: Partial<Omit<TransportDiagnostic, 'attempt_count' | 'write_stage'>> & { checked_at: number }): void {
    let changed = false;
    let factsChanged = false;
    for (const message of this.document.messages) {
      if (message.toSessionId !== sessionId || message.status !== 'pending') continue;
      const previous = this.document.transport?.[message.id];
      if ((previous?.checked_at ?? 0) > patch.checked_at) continue;
      const next: TransportDiagnostic = { relay_online: null, peer_reachable: null, next_retry_at: null, last_error: null,
        ...previous, ...patch, attempt_count: previous?.attempt_count ?? 0 };
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      factsChanged ||= this.transportFactsChanged(previous, next);
      (this.document.transport ??= {})[message.id] = this.database ? structuredClone(next) : next;
      if (this.database) this.dirtyTransportIds.add(message.id);
      changed = true;
    }
    if (changed && (factsChanged || this.transportCheckpointDue())) this.persistTransport();
  }

  receipt(id: string, raw = false) {
    const message = this.getMessage(id);
    if (!message) throw new CollaborationError('MESSAGE_NOT_FOUND', 'Message not found or no longer retained', 404);
    return this.messageReceipt(message, this.document.messages.filter(reply => reply.replyTo === id), raw);
  }

  /** Reconcile message events in one pass without rescanning the complete
   * history for every receipt or formatting snapshots which events omit. */
  snapshotMessagesWithReceipts(groups: ReadonlySet<string>) {
    const replies = new Map<string, CollaborationMessage[]>();
    for (const message of this.document.messages) if (message.replyTo) {
      const list = replies.get(message.replyTo) ?? [];
      list.push(message); replies.set(message.replyTo, list);
    }
    return structuredClone(this.document.messages.filter(message => groups.has(message.groupId)).map(message => {
      const { snapshot: _, ...receipt } = this.messageReceipt(message, replies.get(message.id) ?? [], false, false);
      return { message, receipt };
    }));
  }

  private messageReceipt(message: CollaborationMessage, candidates: CollaborationMessage[], raw: boolean, includeSnapshot = true) {
    const id = message.id;
    const replies = candidates.filter(reply =>
      (message.toPrincipalId ? reply.integrationOrigin?.integrationId === message.toPrincipalId : reply.fromSessionId === message.toSessionId)
      && (message.integrationOrigin ? reply.toPrincipalId === message.integrationOrigin.integrationId : reply.toSessionId === message.fromSessionId));
    const diagnostic = this.diagnostic(id);
    const facts = terminalMessage(includeSnapshot ? message : { ...message, snapshot: null }, raw);
    return { message_id: id, thread_id: message.threadId, status: facts.status, ...(chatPresentation(message.content, message.metadata).ui?.version === 2 ? { ui_revision: chatPresentation(message.content, message.metadata).ui?.revision ?? 0 } : {}), queued_at: message.status === 'stored' ? null : message.createdAt, stored_at: message.storedAt ?? null,
      from_principal_id: message.integrationOrigin?.integrationId ?? null, to_principal_id: message.toPrincipalId ?? null,
      delivered_at: facts.deliveredAt, expires_at: message.expiresAt ?? null,
      failure_reason: message.failureReason ?? null, delivery_semantics: message.status === 'stored' ? 'durable_storage' : facts.deliverySource ?? (facts.deliveredAt === null ? 'not_delivered' : 'legacy_or_unspecified'),
      snapshot: includeSnapshot && !message.direct && message.snapshot ? (raw ? message.snapshot : plainCollaborationSnapshot(message.snapshot)) : null,
      delivery: { status: facts.status,
        stage: message.status === 'stored' ? 'stored' : facts.deliveredAt !== null ? 'terminal_written' : diagnostic?.last_error === 'DELIVERY_OUTCOME_UNCONFIRMED' ? 'outcome_unconfirmed' : diagnostic?.route_state === 'identity-mismatch' || diagnostic?.last_error === 'TMUX_PANE_CHANGED' ? 'blocked' : diagnostic?.remote_received_at ? 'remote_received' : 'queued',
        ...(diagnostic?.write_stage ? { write_stage: diagnostic.write_stage } : {}),
        ...(!diagnostic?.route_diagnostics && diagnostic?.last_error === 'TMUX_PANE_CHANGED' ? { requires_confirmation: true } : {}),
        ...(diagnostic?.route_diagnostics ? { route: diagnostic.route_diagnostics, route_state: diagnostic.route_state,
          requires_confirmation: diagnostic.route_diagnostics.recovery === 'confirmation-required' } : {}),
        remote_received_at: diagnostic?.remote_received_at ?? null, delivered_at: facts.deliveredAt, error: message.failureReason ?? diagnostic?.last_error ?? null },
      reply: { status: replies.length ? 'received' : 'pending', ack_at: replies.find(reply => reply.responseKind === 'ack')?.createdAt ?? null, reply_ids: replies.map(reply => reply.id) },
      idempotency_key: message.idempotencyKey ?? null,
      ack_at: replies.find((reply) => reply.responseKind === 'ack')?.createdAt ?? null,
      reply_ids: replies.map((reply) => reply.id), result_ids: replies.filter((reply) => reply.responseKind === 'result').map((reply) => reply.id),
      response_kind: message.responseKind ?? null, task: message.task ?? null,
      size_bytes: Buffer.byteLength(message.content),
      relay_online: diagnostic && Date.now() - diagnostic.checked_at < 15_000 ? diagnostic.relay_online : null,
      peer_reachable: diagnostic && Date.now() - diagnostic.checked_at < 15_000 ? diagnostic.peer_reachable : null,
      attempt_count: diagnostic?.attempt_count ?? 0, next_retry_at: diagnostic?.next_retry_at ?? null,
      last_error: diagnostic?.last_error ?? null, transport_checked_at: diagnostic?.checked_at ?? null,
      fragments_sent: diagnostic?.fragments_sent ?? 0, fragments_total: diagnostic?.fragments_total ?? 0 };
  }

  sessionFacts(sessionId: string, online: boolean, _legacyTurnState?: string) {
    const reports = this.document.messages.filter((message) => message.fromSessionId === sessionId);
    const tasks = new Map<string, { task_id: string; status: string; reported_at: number; message_id: string }>();
    for (const message of reports) if (message.task) tasks.set(message.task.task_id, { task_id: message.task.task_id, status: message.task.status, reported_at: message.createdAt, message_id: message.id });
    return { session_state: online ? 'online' : 'offline', tasks: [...tasks.values()],
      last_message_at: reports.length ? Math.max(...reports.map((message) => message.createdAt)) : null,
      last_terminal_output_at: this.peerActivity.get(sessionId)?.last_terminal_output_at ?? null,
      activity_observed_at: this.peerActivity.get(sessionId)?.activity_observed_at ?? null,
      last_peer_sync_at: this.peerActivity.get(sessionId)?.last_peer_sync_at ?? null,
      activity_source: this.peerActivity.get(sessionId)?.activity_source ?? 'unavailable',
      output_idle_seconds: this.peerActivity.get(sessionId)?.last_terminal_output_at && this.peerActivity.get(sessionId)?.activity_observed_at
        ? Math.max(0, Math.floor((this.peerActivity.get(sessionId)!.activity_observed_at! - this.peerActivity.get(sessionId)!.last_terminal_output_at!) / 1000)) : null,
      task_source: 'explicit_message' };
  }

  /** Timeline of one task as reported by a session, oldest first. The lineage
   *  starts at the recipient's first reply carrying that task_id — a bare
   *  dispatch carries no envelope. Messages without a task simply never
   *  match. */
  byTask(sessionId: string, taskId: string): CollaborationMessage[] {
    this.expire();
    return this.document.messages.filter((message) => message.fromSessionId === sessionId && message.task?.task_id === taskId);
  }

  page(sessionId: string, options: { unread?: boolean; since?: number; afterId?: string; cursor?: string; consumer?: string; limit?: number; from?: string; group?: string; thread?: string; kind?: string; responseKind?: string; order?: string } = {}) {
    this.expire();
    if (options.responseKind && !['ack', 'progress', 'result'].includes(options.responseKind)) throw new CollaborationError('INVALID_RESPONSE_KIND', 'response_kind must be ack, progress or result');
    if (options.kind && !MESSAGE_KINDS.has(options.kind as CollaborationMessageKind)) throw new CollaborationError('INVALID_KIND', 'Unknown message kind');
    const limit = options.limit ?? COLLAB_LIMITS.default_page_size;
    if (!Number.isInteger(limit) || limit < 1 || limit > COLLAB_LIMITS.max_page_size) throw new CollaborationError('INVALID_LIMIT', 'limit must be 1–200');
    if (options.consumer !== undefined && (!options.consumer || options.consumer.length > 128)) throw new CollaborationError('INVALID_CONSUMER', 'consumer must contain 1–128 characters');
    if (options.cursor && options.afterId) throw new CollaborationError('INVALID_CURSOR', 'Choose cursor or after-id');
    const scope = JSON.stringify([sessionId, options.group ?? null, options.thread ?? null, options.from ?? null, options.kind ?? null, options.responseKind ?? null, options.unread ?? false, options.since ?? null]);
    const consumerKey = JSON.stringify([scope, options.consumer]);
    let after = options.consumer ? this.document.consumers?.[consumerKey] ?? 0 : 0;
    if (options.cursor) {
      try { const decoded = JSON.parse(Buffer.from(options.cursor, 'base64url').toString());
        if (decoded.scope !== scope || !Number.isSafeInteger(decoded.sequence) || decoded.sequence < 0) throw new Error();
        after = decoded.sequence;
      } catch { throw new CollaborationError('INVALID_CURSOR', 'Cursor is invalid or belongs to different filters'); }
    }
    if (options.afterId) {
      const anchor = this.getMessage(options.afterId);
      if (!anchor || anchor.toSessionId !== sessionId) throw new CollaborationError('CURSOR_GONE', 'after-id is unknown or no longer retained; resync explicitly', 410);
      after = anchor.sequence ?? 0;
    }
    const incremental = Boolean(options.cursor || options.afterId || options.consumer || options.since !== undefined);
    const candidates = this.document.messages.filter((message) => message.toSessionId === sessionId && (message.sequence ?? 0) > after
      && (!options.unread || message.status !== 'read') && (options.since === undefined || message.createdAt > options.since)
      && (!options.from || message.fromSessionId === options.from) && (!options.group || message.groupId === options.group)
      && (!options.thread || message.threadId === options.thread) && (!options.kind || message.kind === options.kind)
      && (!options.responseKind || message.responseKind === options.responseKind))
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    const messages = incremental || options.order === 'oldest' ? candidates.slice(0, limit) : candidates.slice().sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0)).slice(0, limit);
    const sequence = messages.length ? Math.max(...messages.map((message) => message.sequence ?? 0)) : after;
    const next_cursor = Buffer.from(JSON.stringify({ scope, sequence })).toString('base64url');
    return { messages, next_cursor, retention_gap: incremental && after < (this.document.prunedThrough?.[sessionId] ?? 0), has_more: incremental ? candidates.length > messages.length : false, consumer: options.consumer ?? null };
  }

  commitCursor(sessionId: string, cursor: string, consumer: string): void {
    if (!consumer || consumer.length > 128) throw new CollaborationError('INVALID_CONSUMER', 'consumer must contain 1–128 characters');
    let key: string, sequence: number;
    try {
      const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      if (JSON.parse(decoded.scope)[0] !== sessionId || !Number.isSafeInteger(decoded.sequence) || decoded.sequence < 0 || decoded.sequence > (this.document.sequence ?? 0)) throw new Error();
      key = JSON.stringify([decoded.scope, consumer]); sequence = decoded.sequence;
    } catch { throw new CollaborationError('INVALID_CURSOR', 'Invalid consumption cursor'); }
    const previous = this.document.consumers?.[key];
    if (previous !== undefined && sequence <= previous) return;
    (this.document.consumers ??= {})[key] = sequence;
    this.persist(true);
  }

  acceptFragment(fragment: MessageFragment): { message_id: string; received: number; total: number; complete: boolean } {
    const group = this.getGroup(fragment.group_id);
    if (!group?.federated || group.deleted || typeof fragment.message_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(fragment.message_id) || ['__proto__', 'constructor', 'prototype'].includes(fragment.message_id) || !Number.isInteger(fragment.total) || fragment.total < 1 || fragment.total > 64
      || !Number.isInteger(fragment.index) || fragment.index < 0 || fragment.index >= fragment.total || !/^[a-f0-9]{64}$/.test(fragment.sha256)
      || typeof fragment.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(fragment.data) || Buffer.from(fragment.data, 'base64').length > COLLAB_LIMITS.fragment_bytes) throw new CollaborationError('INVALID_FRAGMENT', 'Invalid message fragment');
    const existing = this.getMessage(fragment.message_id);
    if (existing) {
      if (existing.groupId !== fragment.group_id) throw new CollaborationError('FRAGMENT_CONFLICT', 'Message belongs to another group', 409);
      // Reassemble updates too: a pending message can acquire sender shell confirmation.
    }
    const fragments = this.document.fragments ??= {};
    for (const [id, state] of Object.entries(fragments)) if (state.createdAt + COLLAB_LIMITS.fragment_ttl_ms < Date.now()) delete fragments[id];
    if (!fragments[fragment.message_id] && Object.keys(fragments).length >= 32) throw new CollaborationError('FRAGMENT_CAPACITY', 'Too many incomplete messages', 429);
    const state = fragments[fragment.message_id] ??= { groupId: fragment.group_id, total: fragment.total, sha256: fragment.sha256, chunks: {}, createdAt: Date.now() };
    if (state.groupId !== fragment.group_id || state.total !== fragment.total || state.sha256 !== fragment.sha256 || (state.chunks[fragment.index] && state.chunks[fragment.index] !== fragment.data)) throw new CollaborationError('FRAGMENT_CONFLICT', 'Conflicting fragment', 409);
    state.chunks[fragment.index] = fragment.data;
    const received = Object.keys(state.chunks).length;
    if (received === state.total) {
      const bytes = Buffer.concat(Array.from({ length: state.total }, (_, index) => Buffer.from(state.chunks[index], 'base64')));
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== state.sha256) throw new CollaborationError('FRAGMENT_CHECKSUM', 'Message checksum mismatch');
      const message = JSON.parse(bytes.toString()) as CollaborationMessage;
      if (message.id !== fragment.message_id || message.groupId !== fragment.group_id) throw new CollaborationError('FRAGMENT_IDENTITY', 'Message identity mismatch');
      this.mergeFederatedMessages([message]);
      if (!this.getMessage(message.id)) throw new CollaborationError('INVALID_MESSAGE', 'Reassembled message rejected');
      delete fragments[fragment.message_id];
    }
    this.persist();
    return { message_id: fragment.message_id, received, total: state.total, complete: received === state.total };
  }

  private persist(durable = false, contentGrowth = false): void {
    this.messageIndex = undefined;
    const now = Date.now();
    try {
    for (const [key, record] of Object.entries(this.document.idempotency ?? {})) if (record.expiresAt <= now) delete this.document.idempotency![key];
    const protectedIds = new Set(Object.values(this.document.idempotency ?? {}).flatMap((record) => record.ids));
    for (const message of this.document.messages) {
      if (message.status !== 'pending' && this.committedPendingIds.has(message.id)) message.retainUntil = now + 5 * 60_000;
      if ((message.retainUntil ?? 0) > now) protectedIds.add(message.id);
    }
    const history = this.document.messages.filter((message) => message.status !== 'pending' && !protectedIds.has(message.id)).slice(-MAX_MESSAGES);
    const retained = new Set(history.map((message) => message.id));
    if (this.database) {
      for (const message of this.document.messages) for (const value of Object.values(message)) freezeJsonPayload(value);
      for (const map of [this.document.transport,this.document.idempotency,this.document.localGroupRequests,this.document.localGroupRenames,this.document.localGroupArchives,this.document.sessionChatViewed]) {
        for (const value of Object.values(map ?? {})) freezeJsonPayload(value);
      }
    }
    const sizes = new Map(this.document.messages.map(message => [message.id, (this.database?.encodedSize(message, true) ?? Buffer.byteLength(JSON.stringify(message))) + 1]));
    let messageBytes = this.document.messages.reduce((sum, message) => sum + (message.status === 'pending' || protectedIds.has(message.id) || retained.has(message.id) ? sizes.get(message.id)! : 0), 0);
    // Existing count retention also needs a byte target. Pending messages and
    // unexpired deduplication receipts are never sacrificed to meet it.
    for (const message of history) if (messageBytes > this.historyBytes) {
      retained.delete(message.id); messageBytes -= sizes.get(message.id)!;
    }
    this.document.messages = this.document.messages.filter((message) => {
      if (message.status === 'pending' || protectedIds.has(message.id) || retained.has(message.id)) return true;
      (this.document.prunedThrough ??= {})[message.toSessionId] = Math.max(this.document.prunedThrough?.[message.toSessionId] ?? 0, message.sequence ?? 0);
      if (message.fromSessionId) (this.document.prunedSenders ??= {})[message.fromSessionId] = true;
      delete this.document.transport?.[message.id];
      return false;
    });
    const messageIds = new Set(this.document.messages.map(message => message.id));
    this.document.sessionChatAttentionBaseline = this.document.sessionChatAttentionBaseline?.filter(id => messageIds.has(id));
    const chatIds = new Set(this.document.groups.filter(group => !group.deleted && group.sessionChatSessionId).map(group => group.id));
    for (const [id, ids] of Object.entries(this.document.sessionChatViewed ?? {})) {
      if (!chatIds.has(id)) delete this.document.sessionChatViewed![id];
      else this.document.sessionChatViewed![id] = ids.filter(messageId => messageIds.has(messageId));
    }
    if (this.database) {
      const newMessage = this.document.messages.some(message => !this.committedMessageIds.has(message.id));
      this.database.write(this.document, !newMessage && !contentGrowth);
      this.dirtyTransportIds.clear(); this.lastSqliteMaintenanceAt = Date.now();
      this.lastTransportCheckpointAt = Date.now();
      this.committedMessageIds = new Set(this.document.messages.map(message => message.id));
      this.committedPendingIds = new Set(this.document.messages.filter(message => message.status === 'pending').map(message => message.id));
      for (const listener of this.changeListeners) { try { listener(); } catch { /* Durable sources can retry reconciliation. */ } }
      return;
    }
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const serialized = JSON.stringify(this.document);
      const newMessage = this.document.messages.some(message => !this.committedMessageIds.has(message.id));
      this.storage.admit(serialized, !newMessage && !contentGrowth);
      // Enqueue success must survive a crash before a delivery worker runs.
      durable ||= newMessage || contentGrowth;
      const descriptor = fs.openSync(temporaryPath, 'w', 0o600);
      try { fs.writeFileSync(descriptor, serialized); if (durable) fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
      fs.renameSync(temporaryPath, this.filePath);
      if (durable) {
        const directory = fs.openSync(path.dirname(this.filePath), 'r');
        try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
      }
      this.persistedDocument = serialized; this.storage.committed(serialized);
      this.lastTransportCheckpointAt = Date.now();
      this.committedMessageIds = new Set(this.document.messages.map(message => message.id));
      this.committedPendingIds = new Set(this.document.messages.filter(message => message.status === 'pending').map(message => message.id));
      for (const listener of this.changeListeners) { try { listener(); } catch { /* Journal retries from durable source records. */ } }
    } catch (error) {
      if (this.database) this.document = this.database.read<CollaborationDocument>() ?? JSON.parse(this.persistedDocument) as CollaborationDocument;
      else { this.storage.failed(); this.document = JSON.parse(this.persistedDocument) as CollaborationDocument; }
      this.messageIndex = undefined; this.dirtyTransportIds.clear(); throw error;
    }
  }
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b))) : entry);
}

function validateFederatedGroup(group: CollaborationGroup): void {
    if (group.launchProfiles !== undefined || group.defaultLaunchProfileId !== undefined) validateLaunchProfiles(group.launchProfiles ?? [], group.defaultLaunchProfileId);
    if (group.memberLaunchProfiles) for (const profile of Object.values(group.memberLaunchProfiles)) validateLaunchProfiles([profile], profile.id);
    if (!group.federated || group.sessionChatSessionId !== undefined || typeof group.id !== 'string' || !group.id.startsWith('cross-') || typeof group.name !== 'string' || !group.name.trim()
      || !Number.isFinite(group.updatedAt) || !Number.isFinite(group.createdAt)
      || !Array.isArray(group.sessionIds) || group.sessionIds.some((id) => typeof id !== 'string')
      || !Array.isArray(group.remoteSessions) || group.remoteSessions.some((session) => !session
        || typeof session.sessionId !== 'string' || !session.sessionId.startsWith('remote:')
        || typeof session.serviceOrigin !== 'string' || typeof session.serviceLabel !== 'string'
        || typeof session.name !== 'string' || !group.sessionIds.includes(session.sessionId))
      || (!group.deleted && new Set(group.sessionIds).size < 2)) throw new Error('跨服务工作组无效');
}
