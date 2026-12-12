import { writeSqliteValue } from '../utils/sqliteValue.js';
import { SqliteDocumentStore } from '../utils/sqliteDocumentStore.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CollaborationError } from './collaborationProtocol.js';
import type { IntegrationEvent, IntegrationPrincipal } from './integrationStore.js';

export interface IntegrationJournalDocument {
  version: 1; principals: IntegrationPrincipal[]; events: IntegrationEvent[];
  sequences: Record<string, number>; prunedThrough: Record<string, number>;
  sources: Record<string, string>; consumers: Record<string, number>;
  consumerLifecycle?: Record<string, { registered_at?: number; last_ack_at?: number; retired_at?: number; retirement_key?: string }>;
}
interface Segment { name: string; bytes: number; sha256: string; count: number }
interface Manifest extends Omit<IntegrationJournalDocument, 'version' | 'events'> { version: 2; segments: Segment[] }
const segmentName = /^[a-f0-9-]{36}\.jsonl$/;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** File fsync precedes rename; directory fsync precedes reporting a commit. */
export function atomicIntegrationWrite(file: string, write: (descriptor: number) => void): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    write(descriptor); fs.fsyncSync(descriptor); fs.closeSync(descriptor); descriptor = undefined;
    fs.renameSync(temporary, file);
    const directory = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}
export function atomicJson(file: string, value: unknown): void {
  writeSqliteValue(file, value);
}
function readLegacyJournal(file: string): IntegrationJournalDocument | undefined {
  const directory = `${file}.segments`;
    let raw: Buffer;
    try { raw = fs.readFileSync(file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    const document = JSON.parse(raw.toString('utf8'));
    if (!document || !Array.isArray(document.principals) || !document.sources || !document.consumers || !document.sequences || !document.prunedThrough) throw new Error('Invalid integration journal');
    for (const [group, sequence] of Object.entries(document.sequences)) {
      const floor = document.prunedThrough[group] ?? 0;
      if (!Number.isSafeInteger(sequence) || (sequence as number) < 0 || !Number.isSafeInteger(floor) || floor < 0 || floor > (sequence as number)) throw new Error('Invalid integration sequence metadata');
    }
    for (const value of Object.values(document.consumers)) if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('Invalid integration consumer watermark');
    if (document.version === 1 && Array.isArray(document.events)) {
      return document;
    }
    if (document.version !== 2 || !Array.isArray(document.segments)) throw new Error('Invalid integration journal version');
    const names = new Set<string>(), events: IntegrationEvent[] = [], previous = new Map<string, number>();
    for (const segment of document.segments as Segment[]) {
      if (!segmentName.test(segment.name) || names.has(segment.name) || !Number.isSafeInteger(segment.bytes) || segment.bytes < 1
        || !Number.isSafeInteger(segment.count) || segment.count < 1 || !/^[a-f0-9]{64}$/.test(segment.sha256)) throw new Error('Invalid integration segment descriptor');
      names.add(segment.name);
      const bytes = fs.readFileSync(path.join(directory, segment.name));
      if (bytes.length !== segment.bytes || digest(bytes) !== segment.sha256 || bytes.at(-1) !== 10) throw new Error('Integration segment integrity check failed');
      const entries = bytes.toString('utf8').slice(0, -1).split('\n').map(line => JSON.parse(line) as IntegrationEvent);
      if (entries.length !== segment.count) throw new Error('Integration segment count mismatch');
      for (const event of entries) {
        if (!event || typeof event.group_id !== 'string' || typeof event.event_id !== 'string' || !Number.isSafeInteger(event.sequence)
          || event.sequence <= (previous.get(event.group_id) ?? 0) || event.sequence > (document.sequences[event.group_id] ?? 0)) throw new Error('Invalid integration segment event');
        previous.set(event.group_id, event.sequence);
        events.push(event);
      }
    }
    const { segments: _, version: _version, ...metadata } = document as Manifest;
    return { ...metadata, version: 1, events };
  }

/** SQLite is the only writable journal. Legacy manifests and immutable
 * segments remain recovery input and are never appended or garbage-collected. */
export class IntegrationJournal {
  readonly directory: string;
  private database: SqliteDocumentStore;
  private metadataSize = 0;
  constructor(readonly file: string, _segmentBytes: number) {
    this.directory = `${file}.segments`;
    this.database = new SqliteDocumentStore(file,'integration-events','VEYMUX_INTEGRATION_SQLITE_BYTES',Number.MAX_SAFE_INTEGER,
      () => new Error('Integration journal capacity exceeded'), {
        immutableRecords:true,
        decodeLegacy: () => readLegacyJournal(file) as unknown as Record<string,unknown>,
      });
  }
  read(): IntegrationJournalDocument | undefined {
    const doc = this.database.read<IntegrationJournalDocument>();
    if (doc) this.metadataSize = Buffer.byteLength(JSON.stringify({ ...doc, events:[] }));
    return doc ?? undefined;
  }
  migrate(_document: IntegrationJournalDocument, _encode: (event: IntegrationEvent) => Buffer): void {}
  commit(document: IntegrationJournalDocument, _encode: (event: IntegrationEvent) => Buffer): void {
    try { this.database.write(document as unknown as Record<string,unknown>, true); }
    catch (error) {
      if (error instanceof Error && /commit unconfirmed/.test(error.message)) throw new CollaborationError('EVENT_COMMIT_UNCONFIRMED','Reopen integration storage to reconcile an uncertain commit',503);
      if (error instanceof Error && /another writer/.test(error.message)) throw new CollaborationError('EVENT_JOURNAL_CHANGED','Integration storage changed; reopen before writing',503);
      throw error;
    }
    this.metadataSize = Buffer.byteLength(JSON.stringify({ ...document, events:[] }));
  }
  close(): void { this.database.close(); }
  get metadataBytes(): number { return this.metadataSize; }
  get segmentCount(): number { return 0; }
}
