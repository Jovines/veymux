// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SqliteDocumentStore } from './sqliteDocumentStore.js';
let directory: string;
const opened: SqliteDocumentStore[] = [];
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-sqlite-')); });
afterEach(() => { vi.restoreAllMocks(); for (const db of opened.splice(0)) db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
function open(file = path.join(directory, 'old.json'), maxBytes = 1024 * 1024) {
  const db = new SqliteDocumentStore(file, 'test', 'SQLITE_TEST_BYTES', maxBytes, () => new Error('full'));
  opened.push(db); return db;
}
it('imports every field atomically, preserves order and the exact original backup, and never reimports stale JSON', () => {
  const file = path.join(directory, 'old.json');
  const original = { version: 2, messages: [{ id: 'b', content: '中文', sequence: 2 }, { id: 'a', content: 'first', sequence: 1 }],
    groups: [], consumers: { '__proto__': 3, 'worker:key': 2 }, metadata: { future: [1, null, true] }, empty: {}, zero: 0, optional: null };
  const raw = JSON.stringify(original, null, 2); fs.writeFileSync(file, raw);
  const first = open(file);
  expect(first.read()).toEqual(original); expect(fs.readFileSync(first.backup, 'utf8')).toBe(raw);
  const updated = { ...original, messages: [...original.messages, { id: 'c', content: 'new', sequence: 3 }] };
  first.write(updated);
  expect(open(file).read()).toEqual(updated); expect(fs.readFileSync(file, 'utf8')).toBe(raw);
  expect(first.status().bytes).toBe(Buffer.byteLength(JSON.stringify(updated)));
});
it('retries an interrupted backup/import without changing legacy data', () => {
  const file = path.join(directory, 'old.json'), raw = '{"version":1,"messages":[]}'; fs.writeFileSync(file, raw);
  const sync = vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => { throw new Error('interrupted'); });
  expect(() => open(file)).toThrow('interrupted'); sync.mockRestore();
  const db = open(file); expect(db.read()).toEqual(JSON.parse(raw)); expect(fs.readFileSync(db.backup, 'utf8')).toBe(raw);
});
it('writes only changed records, including in-place nested changes and array ordering', () => {
  const db = open();
  const document = { messages: [{ id: 'a', content: 'old', metadata: { revision: 1 } }, { id: 'b', content: 'same' }], consumers: { a: 1 } };
  db.write(document);
  const put = vi.spyOn((db as unknown as { put: { run(...args: unknown[]): unknown } }).put, 'run');
  document.messages[0].metadata!.revision = 2; document.consumers.a = 2; db.write(document);
  expect(put).toHaveBeenCalledTimes(2); expect(db.read()).toEqual(document);
  document.messages.reverse(); put.mockClear(); db.write(document);
  expect(db.read()).toEqual(document); expect(put).toHaveBeenCalledTimes(2);
});
it('enforces admission but allows control outcomes and shrinkage above quota', () => {
  const db = open(undefined, 15); db.write({ rows: [] });
  expect(() => db.write({ rows: ['too much data'] })).toThrow('full'); expect(db.read()).toEqual({ rows: [] });
  db.write({ rows: ['too much data'] }, true); db.write({ rows: ['less'] }); expect(db.read()).toEqual({ rows: ['less'] });
});
it('rolls back failed transactions before exposing new state', () => {
  const db = open(), original = { rows: [{ id: 'a', status: 'pending' }] }; db.write(original);
  const sql = (db as unknown as { db: { exec(sql: string): void } }).db, exec = sql.exec.bind(sql);
  const fault = vi.spyOn(sql, 'exec').mockImplementation(statement => { if (statement === 'COMMIT') throw new Error('disk full'); exec(statement); });
  expect(() => db.write({ rows: [{ id: 'a', status: 'delivered' }] })).toThrow('disk full'); fault.mockRestore();
  expect(db.read()).toEqual(original); expect(db.status().commit_unconfirmed).toBe(false);
});
it('blocks stale writers and changed legacy histories rather than overwriting either', () => {
  const file = path.join(directory, 'old.json'); fs.writeFileSync(file, '{"rows":[]}');
  const a = open(file), b = open(file); a.write({ rows: ['new'] });
  expect(() => b.write({ rows: ['stale'] })).toThrow('another writer'); expect(b.status().commit_unconfirmed).toBe(true);
  fs.writeFileSync(file, '{"rows":["legacy writer"]}'); expect(() => open(file)).toThrow('Legacy JSON changed');
});
it('never treats a missing migrated database as permission to replay an outdated backup', () => {
  const file = path.join(directory, 'old.json'); fs.writeFileSync(file, '{"rows":["original"]}');
  const store = open(file); store.write({ rows: ['new'] }); store.close(); opened.pop();
  fs.rmSync(store.file); expect(() => open(file)).toThrow('Refusing to replay a stale JSON backup');
  expect(fs.readFileSync(store.backup, 'utf8')).toBe('{"rows":["original"]}');
});
it('finishes migration automatically when a crash follows the import commit but precedes marker persistence', () => {
  const file = path.join(directory, 'old.json'); fs.writeFileSync(file, '{"rows":["original"]}');
  const rename = fs.renameSync;
  const fault = vi.spyOn(fs, 'renameSync').mockImplementation((from,to) => {
    if (String(to).endsWith('.sqlite-migration')) throw new Error('crash before marker');
    rename(from,to);
  });
  expect(() => open(file)).toThrow('crash before marker'); fault.mockRestore();
  const store = open(file); expect(store.read()).toEqual({ rows: ['original'] }); expect(fs.existsSync(store.migrationFile)).toBe(true);
});
it('blocks writes after an ambiguous COMMIT outcome while retaining the committed history for restart', () => {
  const file = path.join(directory, 'old.json'), store = open(file); store.write({ rows: ['original'] });
  const sql = (store as unknown as { db: { exec(sql:string):void } }).db, exec = sql.exec.bind(sql);
  const fault = vi.spyOn(sql, 'exec').mockImplementation(statement => { exec(statement); if (statement === 'COMMIT') throw new Error('confirmation lost'); });
  expect(() => store.write({ rows: ['committed'] })).toThrow('confirmation lost'); fault.mockRestore();
  expect(store.status().commit_unconfirmed).toBe(true);
  expect(() => store.write({ rows: ['overwrite'] })).toThrow('commit unconfirmed');
  expect(open(file).read()).toEqual({ rows: ['committed'] });
});
it('patches delivery records without scanning or rewriting unrelated history and retains exact logical byte accounting', () => {
  const store = open(), doc = { messages: [{ id:'historical',content:'x'.repeat(100000) }], transport: {} as Record<string,unknown> };
  store.write(doc);
  const put = vi.spyOn((store as unknown as {put:{run(...args:unknown[]):unknown}}).put,'run');
  doc.transport.a = {write_stage:'paste_written'};
  expect(store.patchObject('transport',{a:doc.transport.a})).toBe(true);
  expect(put).toHaveBeenCalledOnce(); expect(put.mock.calls[0][0]).toBe('transport');
  expect(store.read()).toEqual(doc); expect(store.status().bytes).toBe(Buffer.byteLength(JSON.stringify(doc)));
  doc.transport.b = {write_stage:'not_started'}; doc.transport.a = {write_stage:'submit_written'};
  expect(store.patchObject('transport',doc.transport)).toBe(true);
  expect(store.read()).toEqual(doc); expect(store.status().bytes).toBe(Buffer.byteLength(JSON.stringify(doc)));
  expect(store.patchObject('messages',{a:{}})).toBe(false);
});

it.each(['before-commit', 'before-marker'])('recovers a real process crash %s and imports legacy data exactly once', phase => {
  const file = path.join(directory,'crash.json'), data = {version:2,messages:[{id:'historical',status:'pending',sequence:42}],consumers:{inbox:41}};
  fs.writeFileSync(file,JSON.stringify(data));
  const moduleUrl = new URL('./sqliteDocumentStore.ts',import.meta.url).href;
  const script = `import fs from 'node:fs';
    import {SqliteDocumentStore} from ${JSON.stringify(moduleUrl)};
    const {DatabaseSync: Database}=await import('node:sqlite');
    const phase=${JSON.stringify(phase)};
    const exec=Database.prototype.exec;
    Database.prototype.exec=function(sql){if(phase==='before-commit'&&sql==='COMMIT')process.kill(process.pid,'SIGKILL');return exec.call(this,sql)};
    const rename=fs.renameSync;
    fs.renameSync=(from,to)=>{if(phase==='before-marker'&&String(to).endsWith('.sqlite-migration'))process.kill(process.pid,'SIGKILL');return rename(from,to)};
    new SqliteDocumentStore(${JSON.stringify(file)},'test','TEST_LIMIT',1000000,()=>new Error('full'));`;
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',script],{cwd:process.cwd(),encoding:'utf8',timeout:10000});
  expect(child.signal,child.stderr).toBe('SIGKILL');
  const recovered=open(file); expect(recovered.read()).toEqual(data);
  expect(open(file).read()).toEqual(data); expect(fs.readFileSync(file,'utf8')).toBe(JSON.stringify(data));
});
it('rejects newer storage schemas rather than modifying or replacing them', () => {
  const file=path.join(directory,'future.json'), store=open(file); store.write({rows:['keep']});
  (store as unknown as {db:{exec(sql:string):void}}).db.exec('PRAGMA user_version=3');
  expect(()=>open(file)).toThrow('Unsupported SQLite application or schema version');
  expect(store.read()).toEqual({rows:['keep']});
});
it('commits changed pages to WAL without rewriting the main database on every update', () => {
  const store = open(); store.write({ rows: [{ id: 'a', content: 'x'.repeat(100000) }], transport: {} });
  const sql = (store as unknown as { db: { exec(sql: string): void; isTransaction: boolean } }).db;
  sql.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const main = fs.readFileSync(store.file);
  expect(store.patchObject('transport', { delivered: true })).toBe(true);
  expect(sql.isTransaction).toBe(false);
  expect(fs.readFileSync(store.file)).toEqual(main);
  expect(fs.statSync(`${store.file}-wal`).size).toBeGreaterThan(0);
  expect(open().read()).toEqual({ rows: [{ id: 'a', content: 'x'.repeat(100000) }], transport: { delivered: true } });
});
