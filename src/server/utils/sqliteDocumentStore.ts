import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { IncrementalJson } from './incrementalJson.js';
import type { JsonStorageOptions } from './jsonStorageBudget.js';

type Statement = { run(...args: unknown[]): unknown; all(...args: unknown[]): Row[]; get(...args: unknown[]): Record<string, unknown> | undefined };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void; readonly isTransaction: boolean };
interface Row { section: string; key: string; ordinal: number; json: string }
type Shape = Record<string, 'array' | 'object' | 'scalar'>;
const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');

/** Local transactional records, not a whole-document JSON blob. The original
 * JSON is immutable migration input; it is never a second writable authority. */
export class SqliteDocumentStore {
  readonly file: string;
  readonly backup: string;
  readonly migrationFile: string;
  private db: Database;
  private rows = new Map<string, Row>();
  private encoder = new IncrementalJson();
  private bytes = 0;
  private uncertain = false;
  private maxBytes: number;
  private warnPercent: number;
  private initialized = false;
  private immutableRecords: boolean;
  private immutableMessagePayloads: boolean;
  private immutableSections: Set<string>;
  private shape: Shape = {};
  private sectionOrders = new Map<string, { count: number; max: number }>();
  private commitToken?: string;
  private put: Statement;
  private remove: Statement;
  private stmtGetMeta: Statement;
  private stmtSetMeta: Statement;
  private stmtUpdateMeta: Statement;
  private stmtSelectAll: Statement;
  constructor(readonly legacyFile: string, private label: string, setting: string, fallback: number,
    private full: () => Error, options: JsonStorageOptions & { immutableRecords?: boolean; immutableMessagePayloads?: boolean; immutableSections?: string[]; decodeLegacy?: (raw: Buffer) => Record<string,unknown> } = {}, validate?: (value: unknown) => void) {
    this.immutableSections = new Set(options.immutableSections ?? []);
    this.immutableMessagePayloads = options.immutableMessagePayloads === true;
    this.immutableRecords = options.immutableRecords === true;
    this.file = `${legacyFile}.sqlite`; this.backup = `${legacyFile}.pre-sqlite`;
    this.migrationFile = `${legacyFile}.sqlite-migration`;
    const migration = this.readMigration();
    if (migration && !fs.existsSync(this.file)) throw new Error(`SQLite database is missing after a completed migration: ${this.file}. Refusing to replay a stale JSON backup.`);
    this.maxBytes = options.maxBytes ?? Number(process.env[setting] ?? fallback);
    this.warnPercent = options.warnPercent ?? Number(process.env.VEYMUX_STORAGE_WARN_PERCENT ?? 80);
    if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1 || !Number.isSafeInteger(this.warnPercent) || this.warnPercent < 1 || this.warnPercent > 100) throw new Error(`Invalid storage configuration: ${setting} / VEYMUX_STORAGE_WARN_PERCENT`);
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(this.file) as unknown as Database;
    this.db.exec('PRAGMA busy_timeout=5000');
    fs.chmodSync(this.file, 0o600);
    try {
      const applicationId = Number(this.db.prepare('PRAGMA application_id').get()?.application_id ?? 0);
      const userVersion = Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      if (applicationId !== 0 && applicationId !== 0x56594d58 || userVersion > 2) throw new Error('Unsupported SQLite application or schema version');
      const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as unknown as Array<{name:string}>;
      if (applicationId === 0 && tables.some(table => !['storage_meta','records'].includes(table.name))) throw new Error('Refusing to overwrite an unrelated SQLite database');
      // Node ships the SQLite engine; WAL + FULL commits changed pages directly.
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
      if (applicationId === 0 || userVersion < 2) this.db.exec(`CREATE TABLE IF NOT EXISTS storage_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS records(section TEXT NOT NULL, key TEXT NOT NULL, ordinal INTEGER NOT NULL,
          json TEXT NOT NULL CHECK(json_valid(json)), status TEXT, recipient TEXT, group_id TEXT, sequence INTEGER,
          PRIMARY KEY(section,key)) STRICT;
        CREATE INDEX IF NOT EXISTS records_order ON records(section,ordinal);
        CREATE INDEX IF NOT EXISTS messages_pending ON records(section,status,recipient,sequence);
        CREATE INDEX IF NOT EXISTS records_group ON records(section,group_id,sequence);
        PRAGMA application_id=1448693080;
        PRAGMA user_version=2;`);
      this.stmtGetMeta = this.db.prepare('SELECT value FROM storage_meta WHERE key=?');
      this.stmtSetMeta = this.db.prepare('INSERT INTO storage_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      this.stmtUpdateMeta = this.db.prepare('UPDATE storage_meta SET value=? WHERE key=?');
      this.stmtSelectAll = this.db.prepare('SELECT section,key,ordinal,json FROM records');
      const schema = this.meta('schema');
      if (schema !== undefined && schema !== '1') throw new Error(`Unsupported SQLite storage schema: ${schema}`);
      this.put = this.db.prepare(`INSERT INTO records(section,key,ordinal,json,status,recipient,group_id,sequence) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(section,key) DO UPDATE SET ordinal=excluded.ordinal,json=excluded.json,status=excluded.status,
        recipient=excluded.recipient,group_id=excluded.group_id,sequence=excluded.sequence`);
      this.remove = this.db.prepare('DELETE FROM records WHERE section=? AND key=?');
      this.reload();
      this.initialized = this.meta('shape') !== undefined;
      if (!this.initialized && this.rows.size) throw new Error('SQLite records exist without committed document metadata');
      const legacy = this.readLegacy();
      if (migration && legacy && !this.meta('legacy_sha256')) throw new Error('Legacy JSON appeared after SQLite initialization; refusing competing histories');
      if (this.initialized) {
        const fingerprint = this.meta('legacy_sha256');
        if (legacy && (!fingerprint || digest(legacy) !== fingerprint)) throw new Error(`Legacy JSON changed after SQLite migration: ${legacyFile}. Refusing to merge competing histories.`);
      } else if (legacy) {
        const document: unknown = options.decodeLegacy ? options.decodeLegacy(legacy) : JSON.parse(legacy.toString('utf8')); validate?.(document);
        this.backupLegacy(legacy);
        this.write(document as Record<string, unknown>, true, digest(legacy));
      }
      const fingerprint = this.meta('legacy_sha256') ?? null;
      if (migration && migration.legacy_sha256 !== fingerprint) throw new Error('SQLite migration metadata does not match the database');
      if (!fs.existsSync(this.migrationFile)) this.writeMigration(fingerprint);
      const directory = fs.openSync(path.dirname(this.file), 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    } catch (error) { this.db.close(); throw error; }
  }
  private readMigration(): { legacy_sha256: string | null } | undefined {
    try {
      if (fs.existsSync(this.migrationFile)) {
        const receipt = fs.readFileSync(this.migrationFile,'utf8').match(/^sqlite-document-v1\n(-|[a-f0-9]{64})\n$/);
        if (!receipt) throw new Error('Invalid SQLite migration marker');
        return { legacy_sha256:receipt[1] === '-' ? null : receipt[1] };
      }
      const value = JSON.parse(fs.readFileSync(`${this.migrationFile}.json`, 'utf8')) as { version?:number; database?:string; legacy_sha256?:unknown };
      if (value.version !== 1 || value.database !== path.basename(this.file) || value.legacy_sha256 !== null
        && (typeof value.legacy_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.legacy_sha256))) throw new Error('Invalid SQLite migration marker');
      return { legacy_sha256: value.legacy_sha256 as string | null };
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  private writeMigration(fingerprint: string | null): void {
    const temporary = `${this.migrationFile}.${process.pid}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, `sqlite-document-v1\n${fingerprint ?? '-'}\n`); fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.migrationFile);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  private readLegacy(): Buffer | undefined {
    try { return fs.readFileSync(this.legacyFile); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  private backupLegacy(raw: Buffer): void {
    const temporary = `${this.backup}.${process.pid}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      try { fs.writeFileSync(fd, raw); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.linkSync(temporary, this.backup); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !fs.readFileSync(this.backup).equals(raw)) throw error;
      }
      const directory = fs.openSync(path.dirname(this.file), 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  private meta(key: string): string | undefined { return this.stmtGetMeta.get(key)?.value as string | undefined; }
  private reload(): void {
    this.rows.clear();
    for (const row of this.stmtSelectAll.all()) this.rows.set(`${row.section.length}:${row.section}${row.key}`, row);
    this.bytes = Number(this.meta('bytes') ?? 0);
    this.commitToken = this.meta('commit_token');
    this.shape = JSON.parse(this.meta('shape') ?? '{}') as Shape;
    this.indexRows();
  }
  private indexRows(): void {
    this.sectionOrders.clear();
    for (const row of this.rows.values()) {
      const entry = this.sectionOrders.get(row.section) ?? { count: 0, max: -1 };
      entry.count++; entry.max = Math.max(entry.max,row.ordinal); this.sectionOrders.set(row.section,entry);
    }
  }
  read<T>(): T | undefined {
    if (this.meta('commit_token') !== this.commitToken) this.reload();
    const encoded = this.meta('shape');
    if (!encoded) return undefined;
    return this.decode<T>(JSON.parse(encoded) as Shape, [...this.rows.values()]);
  }
  private decode<T>(shape: Shape, rows: Row[]): T {
    return decodeDocument<T>(shape, rows);
  }
  encodedSize(value: unknown, immutableChildren = false): number { return this.encoder.encode(value, this.immutableRecords, immutableChildren).bytes; }
  /** Explicit idempotent receipt recovery: confirm the same generation with
   * a new FULL transaction, without replaying any business operation. */
  reconfirm(): void {
    if (!this.uncertain) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.meta('commit_token') !== this.commitToken) throw new Error(`${this.label}: persisted state changed; reopen before confirming`);
      this.db.prepare('INSERT OR REPLACE INTO storage_meta VALUES(?,?)').run('confirmation_token',randomUUID());
      this.db.exec('COMMIT'); this.uncertain = false;
    } catch (error) { if (this.db.isTransaction) this.db.exec('ROLLBACK'); throw error; }
  }
  status() { return { store: this.label, backend: 'sqlite' as const, bytes: this.bytes, max_bytes: this.maxBytes, warning_percent: this.warnPercent,
    state: this.bytes >= this.maxBytes ? 'full' : this.bytes >= this.maxBytes * this.warnPercent / 100 ? 'warning' : 'ok',
    control_writes_use_admission_budget: false, commit_unconfirmed: this.uncertain }; }
  write(document: object, control = false, legacyHash?: string): void {
    if (this.uncertain) throw new Error(`${this.label}: storage commit unconfirmed; reopen before writing`);
    const next = new Map<string, Row>(), entriesByKey = new Map<string, unknown>(), shape: Shape = Object.create(null) as Shape;
    let bytes = 2, fieldCount = 0;
    for (const [section, value] of Object.entries(document)) {
      if (value === undefined) continue;
      bytes += (fieldCount++ ? 1 : 0) + Buffer.byteLength(JSON.stringify(section)) + 1;
      const array = Array.isArray(value), object = !!value && typeof value === 'object' && !array;
      shape[section] = array ? 'array' : object ? 'object' : 'scalar';
      const entries = array ? Array.from(value, (entry, index) => [String(index), entry] as const) : object ? Object.entries(value as Record<string, unknown>).filter(([,entry]) => entry !== undefined) : [['', value] as const];
      if (array || object) bytes += 2 + Math.max(0,entries.length-1);
      const keys = new Set<string>();
      entries.forEach(([entryKey, entry], ordinal) => {
        const id = array && entry && typeof entry === 'object' && typeof (entry as {id?:unknown}).id === 'string' ? (entry as {id:string}).id : entryKey;
        if (keys.has(id)) throw new Error(`Duplicate SQLite record identity in ${section}`); keys.add(id);
        const token = this.encoder.encode(entry, this.immutableRecords || this.immutableSections.has(section), this.immutableMessagePayloads && section === 'messages');
        bytes += token.bytes + (object ? Buffer.byteLength(JSON.stringify(entryKey)) + 1 : 0);
        const row = { section, key: id, ordinal, json: token.json };
        const cacheKey = `${section.length}:${section}${id}`;
        next.set(cacheKey, row);
        entriesByKey.set(cacheKey, entry);
      });
    }
    if (!control && bytes > this.maxBytes && bytes > this.bytes) throw this.full();
    const setMeta = this.stmtSetMeta;
    let committing = false;
    const token = randomUUID();
    try {
      this.db.exec('BEGIN IMMEDIATE');
      if (this.meta('commit_token') !== this.commitToken) { this.uncertain = true; throw new Error(`${this.label}: another writer changed the database; reopen before writing`); }
      for (const [key, row] of next) {
        const old = this.rows.get(key);
        if (old?.json === row.json && old.ordinal === row.ordinal) continue;
        const rawEntry = entriesByKey.get(key);
        const record = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? rawEntry as Record<string, unknown> : {};
        this.put.run(row.section,row.key,row.ordinal,row.json,
          typeof record.status === 'string' ? record.status : null,
          typeof record.toSessionId === 'string' ? record.toSessionId : null,
          typeof record.groupId === 'string' ? record.groupId : null,
          Number.isSafeInteger(record.sequence) ? record.sequence : null);
      }
      for (const [key,row] of this.rows) if (!next.has(key)) this.remove.run(row.section,row.key);
      setMeta.run('schema','1'); setMeta.run('shape',JSON.stringify(shape)); setMeta.run('bytes',String(bytes));
      if (legacyHash) {
        const imported = this.decode(shape, this.stmtSelectAll.all());
        if (JSON.stringify(imported) !== JSON.stringify(document)) throw new Error('SQLite migration verification failed');
        setMeta.run('legacy_sha256',legacyHash);
      }
      setMeta.run('commit_token', token);
      committing = true;
      this.db.exec('COMMIT');
    } catch (error) {
      if (committing && !this.db.isTransaction) this.uncertain = true;
      try { if (this.db.isTransaction) this.db.exec('ROLLBACK'); this.reload(); }
      catch { this.uncertain = true; }
      throw error;
    }
    this.rows = next; this.bytes = bytes; this.initialized = true; this.commitToken = token; this.shape = shape; this.indexRows();
  }
  /** Bounded control updates to existing map sections. Delivery checkpoints
   * must not scan every historical message just to record one paste stage. */
  patchObject(section: string, entries: Record<string, unknown>, force = false): boolean {
    if (this.uncertain) throw new Error(`${this.label}: storage commit unconfirmed; reopen before writing`);
    if (this.shape[section] !== 'object') return false;
    const order = { ...(this.sectionOrders.get(section) ?? { count: 0, max: -1 }) };
    const updates: Array<[string,Row]> = [];
    let bytes = this.bytes;
    for (const [key,value] of Object.entries(entries)) {
      if (value === undefined) throw new Error('Control patches cannot delete records');
      const cacheKey = `${section.length}:${section}${key}`, old = this.rows.get(cacheKey);
      const encoded = this.encoder.encode(value, this.immutableRecords || this.immutableSections.has(section));
      if (old?.json === encoded.json) continue;
      bytes += encoded.bytes - (old ? Buffer.byteLength(old.json) : 0);
      if (!old) { bytes += Buffer.byteLength(JSON.stringify(key)) + 1 + (order.count++ ? 1 : 0); order.max++; }
      updates.push([cacheKey,{ section,key,ordinal:old?.ordinal ?? order.max,json:encoded.json }]);
    }
    if (!updates.length && !force) return true;
    const token = randomUUID(); let committing = false;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      if (this.meta('commit_token') !== this.commitToken) { this.uncertain = true; throw new Error(`${this.label}: another writer changed the database; reopen before writing`); }
      for (const [,row] of updates) this.put.run(row.section,row.key,row.ordinal,row.json,null,null,null,null);
      this.stmtUpdateMeta.run(String(bytes),'bytes'); this.stmtUpdateMeta.run(token,'commit_token');
      committing = true; this.db.exec('COMMIT');
    } catch (error) {
      if (committing && !this.db.isTransaction) this.uncertain = true;
      try { if (this.db.isTransaction) this.db.exec('ROLLBACK'); this.reload(); } catch { this.uncertain = true; }
      throw error;
    }
    for (const [key,row] of updates) this.rows.set(key,row);
    this.sectionOrders.set(section,order); this.bytes = bytes; this.commitToken = token;
    return true;
  }
  close(): void { this.db.close(); }
}

function decodeDocument<T>(shape: Shape, rows: Row[]): T {
    const bySection = new Map<string, Row[]>();
    for (const row of rows) {
      let bucket = bySection.get(row.section);
      if (!bucket) { bucket = []; bySection.set(row.section, bucket); }
      bucket.push(row);
    }
    const fields: Array<[string, unknown]> = [];
    for (const [section, type] of Object.entries(shape)) {
      const entries = (bySection.get(section) ?? []).sort((a,b) => a.ordinal - b.ordinal);
      if (type === 'array') fields.push([section, entries.map(row => JSON.parse(row.json))]);
      else if (type === 'object') fields.push([section, Object.fromEntries(entries.map(row => [row.key, JSON.parse(row.json)]))]);
      else if (entries.length) fields.push([section, JSON.parse(entries[0].json)]);
    }
    return Object.fromEntries(fields) as T;
}
/** Consistent read-only projection for internal directory/CLI readers. */
export function readSqliteDocument<T>(file: string): T | null {
  const db = new DatabaseSync(file, { readOnly:true });
  try {
    db.exec('BEGIN');
    const shape = db.prepare("SELECT value FROM storage_meta WHERE key='shape'").get()?.value;
    if (typeof shape !== 'string') return null;
    const rows = db.prepare('SELECT section,key,ordinal,json FROM records').all() as unknown as Row[];
    return decodeDocument<T>(JSON.parse(shape) as Shape, rows);
  } finally { db.close(); }
}
