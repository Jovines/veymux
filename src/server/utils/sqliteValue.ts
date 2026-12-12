import { SqliteDocumentStore, readSqliteDocument } from './sqliteDocumentStore.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

type NodeRow = { path: string; parent: string | null; name: string; ordinal: number; kind: string; text: string | null; number: number | null };
type StatementSync = ReturnType<DatabaseSync['prepare']>;
const applicationId = 0x56595354;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function cloneStateValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => cloneStateValue(item)) as unknown as T;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    Object.defineProperty(copy, key, {
      value: cloneStateValue((value as Record<string, unknown>)[key]),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return copy as T;
}

/** Application-owned structured state. Values occupy typed SQL columns;
 * JSON is read only as immutable input when upgrading an existing file. */
export class SqliteValue {
  readonly file: string;
  private db: DatabaseSync;
  private stmtDataVersion: StatementSync;
  private stmtSelectNodes: StatementSync;
  private stmtDeleteNode: StatementSync;
  private stmtUpsertNode: StatementSync;
  private stmtUpsertMeta: StatementSync;
  private stmtGetInitialized: StatementSync;
  private cachedDataVersion = -1;
  private localWriteSeq = 0;
  private cachedNodes: Map<string, NodeRow> | null = null;
  private cachedValue: unknown = undefined;
  private cachedValueReady = false;
  constructor(readonly legacyFile: string, parseLegacy: (bytes: Buffer) => unknown = bytes => JSON.parse(bytes.toString('utf8'))) {
    this.file = `${legacyFile}.sqlite`;
    const marker = `${this.file}.migrated`;
    if (!fs.existsSync(this.file) && fs.existsSync(marker)) throw new Error('Migrated SQLite state is missing; refusing to restore stale JSON');
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA busy_timeout=5000');
    fs.chmodSync(this.file, 0o600);
    try {
      const id = Number(this.db.prepare('PRAGMA application_id').get()!.application_id);
      const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
      if (id !== 0 && id !== applicationId || version > 1) throw new Error('Unsupported SQLite state format');
      if (id === 0 && this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().length) throw new Error('Unrelated SQLite state file');
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
      if (id === 0) this.db.exec(`BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS state_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS state_nodes(path TEXT PRIMARY KEY, parent TEXT, name TEXT NOT NULL,
          ordinal INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('object','array','string','number','boolean','null')),
          text TEXT, number REAL) STRICT;
        CREATE INDEX IF NOT EXISTS state_children ON state_nodes(parent,ordinal);
        PRAGMA application_id=${applicationId}; PRAGMA user_version=1; COMMIT;`);
      this.stmtDataVersion = this.db.prepare('PRAGMA data_version');
      this.stmtSelectNodes = this.db.prepare('SELECT path,parent,CAST(name AS BLOB) AS name,ordinal,kind,CAST(text AS BLOB) AS text,number FROM state_nodes');
      this.stmtDeleteNode = this.db.prepare('DELETE FROM state_nodes WHERE path=?');
      this.stmtUpsertNode = this.db.prepare(`INSERT INTO state_nodes VALUES(?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET
        parent=excluded.parent,name=excluded.name,ordinal=excluded.ordinal,kind=excluded.kind,text=excluded.text,number=excluded.number
        WHERE parent IS NOT excluded.parent OR name IS NOT excluded.name OR ordinal IS NOT excluded.ordinal
          OR kind IS NOT excluded.kind OR text IS NOT excluded.text OR number IS NOT excluded.number`);
      this.stmtUpsertMeta = this.db.prepare('INSERT INTO state_meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value');
      this.stmtGetInitialized = this.db.prepare("SELECT value FROM state_meta WHERE key='initialized'");
      const migrated = this.stmtGetInitialized.get();
      let legacy: Buffer | undefined;
      try { legacy = fs.readFileSync(legacyFile); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (migrated) {
        const fingerprint = this.db.prepare("SELECT value FROM state_meta WHERE key='legacy_sha256'").get()?.value;
        if (legacy && fingerprint !== digest(legacy)) throw new Error('Legacy JSON changed after SQLite migration; refusing competing state');
      } else {
        const value = legacy ? parseLegacy(legacy) : undefined;
        if (legacy) this.backup(legacy);
        this.write(value, legacy ? digest(legacy) : undefined, true);
      }
      if (!fs.existsSync(marker)) {
        const fd = fs.openSync(marker, 'wx', 0o600);
        try { fs.writeFileSync(fd, 'sqlite-state-v1\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        const directory = fs.openSync(path.dirname(marker), 'r');
        try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
      }
    } catch (error) { this.db.close(); throw error; }
  }
  private backup(bytes: Buffer): void {
    const backup = `${this.legacyFile}.pre-sqlite`;
    const temporary = `${backup}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { fs.linkSync(temporary, backup); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!fs.readFileSync(backup).equals(bytes)) throw new Error('SQLite migration backup differs from legacy state');
      }
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  private currentDataVersion(): number {
    return Number((this.stmtDataVersion.get() as { data_version?: number } | undefined)?.data_version ?? -1);
  }
  private readNodes(): NodeRow[] { return readNodesFromStmt(this.stmtSelectNodes); }
  private loadCache(): void {
    const dv = this.currentDataVersion();
    if (this.cachedNodes && this.cachedDataVersion === dv) {
      if (!this.cachedValueReady) {
        this.cachedValue = decodeNodes([...this.cachedNodes.values()]);
        this.cachedValueReady = true;
      }
      return;
    }
    const rows = this.readNodes();
    const map = new Map<string, NodeRow>();
    for (const row of rows) map.set(row.path, row);
    this.cachedNodes = map;
    this.cachedValue = decodeNodes(rows);
    this.cachedValueReady = true;
    this.cachedDataVersion = dv;
  }
  read<T>(): T | null {
    this.loadCache();
    return cloneStateValue(this.cachedValue as T | null);
  }
  /** Internal read returning the cached value reference (caller must treat as read-only). */
  readVersioned(): { value: unknown; version: number } {
    this.loadCache();
    return { value: this.cachedValue, version: this.cachedDataVersion };
  }
  getCacheRevision(): string {
    return `${this.currentDataVersion()}:${this.localWriteSeq}`;
  }

  write(value: unknown, legacyHash?: string, initialize = false): void {
    const rows = new Map<string, NodeRow>(), ancestors = new Set<object>();
    const visit = (input: unknown, key: string, parent: string | null, name: string, ordinal: number): void => {
      if (input instanceof Date) input = input.toJSON();
      if (input === undefined || typeof input === 'function' || typeof input === 'symbol') return;
      if (typeof input === 'bigint') throw new Error('BigInt is not supported in application state');
      const kind = input === null || typeof input === 'number' && !Number.isFinite(input) ? 'null'
        : Array.isArray(input) ? 'array' : typeof input;
      rows.set(key, { path: key, parent, name, ordinal, kind, text: typeof input === 'string' ? input : null,
        number: kind === 'number' ? input as number : kind === 'boolean' ? Number(input) : null });
      if (kind !== 'object' && kind !== 'array') return;
      if (ancestors.has(input as object)) throw new Error('Circular application state');
      ancestors.add(input as object);
      if (Array.isArray(input)) {
        for (let order = 0; order < input.length; order++) {
          const v = input[order];
          const child = String(order);
          visit(v === undefined || typeof v === 'function' || typeof v === 'symbol' ? null : v, `${key}/${child}`, key, child, order);
        }
      } else {
        const obj = input as Record<string, unknown>;
        const keys = Object.keys(obj);
        for (let order = 0; order < keys.length; order++) {
          const child = keys[order]!;
          const escaped = child.includes('~') || child.includes('/') || child.includes('\0')
            ? child.replaceAll('~', '~0').replaceAll('/', '~1').replaceAll('\0', '~2')
            : child;
          visit(obj[child], `${key}/${escaped}`, key, child, order);
        }
      }
      ancestors.delete(input as object);
    };
    visit(value, '', null, '', 0);

    // Fast path: if not initializing and no external changes, check in-memory diff before opening a write transaction.
    if (!initialize && !legacyHash && this.cachedNodes && this.cachedDataVersion === this.currentDataVersion()) {
      let changed = this.cachedNodes.size !== rows.size;
      if (!changed) {
        for (const [key, row] of rows) {
          const old = this.cachedNodes.get(key);
          if (!old || old.parent !== row.parent || old.name !== row.name || old.ordinal !== row.ordinal || old.kind !== row.kind || old.text !== row.text || old.number !== row.number) {
            changed = true;
            break;
          }
        }
      }
      if (!changed) return;
    }

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (initialize && this.stmtGetInitialized.get()) { this.db.exec('ROLLBACK'); return; }
      const dv = this.currentDataVersion();
      let previous: Map<string, NodeRow>;
      if (this.cachedNodes && this.cachedDataVersion === dv) {
        previous = this.cachedNodes;
      } else {
        previous = new Map<string, NodeRow>();
        for (const row of this.readNodes()) previous.set(row.path, row);
      }
      let mutated = false;
      for (const key of previous.keys()) {
        if (!rows.has(key)) {
          this.stmtDeleteNode.run(key);
          mutated = true;
        }
      }
      for (const row of rows.values()) {
        const old = previous.get(row.path);
        if (old && old.parent === row.parent && old.name === row.name && old.ordinal === row.ordinal && old.kind === row.kind && old.text === row.text && old.number === row.number) continue;
        this.stmtUpsertNode.run(row.path, row.parent, row.name, row.ordinal, row.kind, row.text, row.number);
        mutated = true;
      }
      if (initialize || legacyHash || mutated) {
        this.stmtUpsertMeta.run('initialized', '1');
        if (legacyHash) this.stmtUpsertMeta.run('legacy_sha256', legacyHash);
      }
      this.db.exec('COMMIT');
      this.localWriteSeq++;
      this.cachedNodes = rows;
      this.cachedValue = undefined;
      this.cachedValueReady = false;
      this.cachedDataVersion = this.currentDataVersion();
    } catch (error) {
      this.cachedNodes = null;
      this.cachedValueReady = false;
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  close(): void { this.db.close(); }
}

interface PooledSqliteEntry {
  store: SqliteValue;
  sqliteIno: number;
  legacyMtimeMs: number | null;
  legacySize: number | null;
}

const MAX_POOLED_SQLITE_VALUES = 64;
const sqliteValuePool = new Map<string, PooledSqliteEntry>();
const recordDbCache = new Map<string, { ino: number; isRecord: boolean }>();

function statOrNull(filePath: string): fs.Stats | null {
  try { return fs.statSync(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function evictPooled(resolved: string): void {
  const existing = sqliteValuePool.get(resolved);
  if (!existing) return;
  sqliteValuePool.delete(resolved);
  try { existing.store.close(); } catch { /* ignore */ }
}

function getPooledSqliteValue(file: string, parseLegacy?: (bytes: Buffer) => unknown): SqliteValue {
  const resolved = path.resolve(file);
  const sqliteFile = `${resolved}.sqlite`;
  const existing = sqliteValuePool.get(resolved);
  if (existing) {
    const sqliteStat = statOrNull(sqliteFile);
    const legacyStat = statOrNull(resolved);
    const legacyMtimeMs = legacyStat ? legacyStat.mtimeMs : null;
    const legacySize = legacyStat ? legacyStat.size : null;
    if (
      sqliteStat &&
      sqliteStat.ino === existing.sqliteIno &&
      legacyMtimeMs === existing.legacyMtimeMs &&
      legacySize === existing.legacySize
    ) {
      // Touch LRU position
      sqliteValuePool.delete(resolved);
      sqliteValuePool.set(resolved, existing);
      return existing.store;
    }
    evictPooled(resolved);
  }
  const store = new SqliteValue(resolved, parseLegacy);
  const sqliteStat = statOrNull(sqliteFile);
  const legacyStat = statOrNull(resolved);
  if (sqliteStat) {
    if (sqliteValuePool.size >= MAX_POOLED_SQLITE_VALUES) {
      const oldestKey = sqliteValuePool.keys().next().value;
      if (oldestKey !== undefined) evictPooled(oldestKey);
    }
    sqliteValuePool.set(resolved, {
      store,
      sqliteIno: sqliteStat.ino,
      legacyMtimeMs: legacyStat ? legacyStat.mtimeMs : null,
      legacySize: legacyStat ? legacyStat.size : null,
    });
  }
  return store;
}

function recordDatabase(file: string): boolean {
  const sqliteFile = `${path.resolve(file)}.sqlite`;
  const stat = statOrNull(sqliteFile);
  if (!stat) {
    recordDbCache.delete(sqliteFile);
    return false;
  }
  const cached = recordDbCache.get(sqliteFile);
  if (cached && cached.ino === stat.ino) return cached.isRecord;
  const db = new DatabaseSync(sqliteFile, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const id = db.prepare('PRAGMA application_id').get()!.application_id;
    const version = Number(db.prepare('PRAGMA user_version').get()!.user_version);
    const records = id === 0x56594d58 || id === 0 && version === 2 && db.prepare("SELECT name FROM sqlite_master WHERE name IN ('records','storage_meta')").all().length === 2;
    if (records && version > 2) throw new Error('Unsupported SQLite document format');
    recordDbCache.set(sqliteFile, { ino: stat.ino, isRecord: records });
    return records;
  } finally { db.close(); }
}

export function getSqliteValueToken(file: string): string {
  const resolved = path.resolve(file);
  const sqliteFile = `${resolved}.sqlite`;
  const existing = sqliteValuePool.get(resolved);
  if (existing) {
    const sqliteStat = statOrNull(sqliteFile);
    const legacyStat = statOrNull(resolved);
    if (
      sqliteStat &&
      sqliteStat.ino === existing.sqliteIno &&
      (legacyStat ? legacyStat.mtimeMs : null) === existing.legacyMtimeMs &&
      (legacyStat ? legacyStat.size : null) === existing.legacySize
    ) {
      return `pool:${sqliteStat.ino}:${existing.store.getCacheRevision()}`;
    }
    evictPooled(resolved);
  }
  const sqliteStat = statOrNull(sqliteFile);
  const legacyStat = statOrNull(resolved);
  const migratedStat = statOrNull(`${sqliteFile}.migrated`);
  if (!sqliteStat && !legacyStat && !migratedStat) return 'absent';
  return `cold:${sqliteStat ? `${sqliteStat.ino}:${sqliteStat.mtimeMs}:${sqliteStat.size}` : '-'}:${legacyStat ? `${legacyStat.ino}:${legacyStat.mtimeMs}:${legacyStat.size}` : '-'}:${migratedStat ? migratedStat.mtimeMs : '-'}`;
}

export function readSqliteValue<T>(file: string, parseLegacy?: (bytes: Buffer) => unknown): T | null {
  const resolved = path.resolve(file);
  if (sqliteValuePool.has(resolved)) {
    return getPooledSqliteValue(resolved, parseLegacy).read<T>();
  }
  let exists = false;
  for (const candidate of [resolved, `${resolved}.sqlite`, `${resolved}.sqlite.migrated`]) {
    if (statOrNull(candidate)) { exists = true; break; }
  }
  if (!exists) return null;
  if (recordDatabase(resolved)) return readSqliteDocument<T>(`${resolved}.sqlite`);
  return getPooledSqliteValue(resolved, parseLegacy).read<T>();
}
export function writeSqliteValue(file: string, value: unknown): void {
  const resolved = path.resolve(file);
  if (!sqliteValuePool.has(resolved) && recordDatabase(resolved)) {
    const store = new SqliteDocumentStore(resolved, 'state', 'VEYMUX_STATE_STORAGE_BYTES', Number.MAX_SAFE_INTEGER, () => new Error('State capacity exceeded'));
    try { store.write(value as object, true); } finally { store.close(); }
    return;
  }
  getPooledSqliteValue(resolved).write(value);
}
export function removeSqliteValue(file: string): void {
  const resolved = path.resolve(file);
  if (!sqliteValuePool.has(resolved) && !fs.existsSync(`${resolved}.sqlite`) && !fs.existsSync(resolved)) return;
  writeSqliteValue(resolved, undefined);
}

function readNodesFromStmt(stmt: StatementSync): NodeRow[] {
  return stmt.all().map(row => ({
    ...row,
    name: Buffer.from(row.name as Uint8Array).toString('utf8'),
    text: row.text === null ? null : Buffer.from(row.text as Uint8Array).toString('utf8'),
  })) as unknown as NodeRow[];
}
function readNodes(db: DatabaseSync): NodeRow[] {
  return readNodesFromStmt(db.prepare('SELECT path,parent,CAST(name AS BLOB) AS name,ordinal,kind,CAST(text AS BLOB) AS text,number FROM state_nodes'));
}
function decodeNodes<T>(rows: NodeRow[]): T | null {
    const children = new Map<string, NodeRow[]>();
    for (const row of rows) {
      if (row.parent === null) continue;
      const siblings = children.get(row.parent) ?? [];
      siblings.push(row); children.set(row.parent, siblings);
    }
    const build = (row: NodeRow): unknown => {
      if (row.kind !== 'object' && row.kind !== 'array') return row.kind === 'string' ? row.text
        : row.kind === 'number' ? row.number : row.kind === 'boolean' ? row.number === 1 : null;
      const value = row.kind === 'array' ? [] : {};
      for (const child of (children.get(row.path) ?? []).sort((a,b) => a.ordinal-b.ordinal)) {
        Object.defineProperty(value, child.name, { value: build(child), enumerable: true, configurable: true, writable: true });
      }
      return value;
    };
    const root = rows.find(row => row.path === '');
    return (root ? build(root) : null) as T | null;
}
/** Cross-service ownership checks must never migrate another writer's files. */
export function readStateSnapshot<T>(file: string): T | null {
  if (!fs.existsSync(`${file}.sqlite`)) {
    if ([`${file}.sqlite.migrated`,`${file}.sqlite-migration`,`${file}.sqlite-migration.json`].some(marker => fs.existsSync(marker))) throw new Error('Migrated state is missing');
    try { return JSON.parse(fs.readFileSync(file,'utf8')) as T; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  if (recordDatabase(file)) return readSqliteDocument<T>(`${file}.sqlite`);
  const db=new DatabaseSync(`${file}.sqlite`,{readOnly:true});
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN');
    if (db.prepare('PRAGMA application_id').get()!.application_id !== applicationId || Number(db.prepare('PRAGMA user_version').get()!.user_version) !== 1) throw new Error('Unsupported SQLite state format');
    return decodeNodes<T>(readNodes(db));
  } finally { db.close(); }
}
