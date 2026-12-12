// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSqliteValue, writeSqliteValue, removeSqliteValue, readStateSnapshot, SqliteValue } from './sqliteValue.js';
let directory: string;
let file: string;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(),'sqlite-value-')); file = path.join(directory,'state.json'); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory,{ recursive:true,force:true }); });
it('migrates every structured field once and stores primitives in typed columns', () => {
  const original = { longer: ['中文\0文本',false,null,3.5,{},[]], a: { '/~': 'value' }, empty: '' };
  const raw = JSON.stringify(original); fs.writeFileSync(file,raw);
  expect(readSqliteValue(file)).toEqual(original);
  expect(Object.keys(readSqliteValue<object>(file)!)).toEqual(['longer','a','empty']);
  writeSqliteValue(file,{ ...original, empty:'changed' });
  expect(readSqliteValue(file)).toEqual({ ...original, empty:'changed' });
  expect(fs.readFileSync(file,'utf8')).toBe(raw);
  expect(fs.readFileSync(`${file}.pre-sqlite`,'utf8')).toBe(raw);
  const db = new DatabaseSync(`${file}.sqlite`);
  try { expect(db.prepare("SELECT kind,number FROM state_nodes WHERE path='/longer/3'").get()).toEqual({ kind:'number',number:3.5 }); }
  finally { db.close(); }
});
it('retains deletion as a tombstone instead of replaying old JSON', () => {
  fs.writeFileSync(file,'{"old":true}'); expect(readSqliteValue(file)).toEqual({old:true});
  removeSqliteValue(file); expect(readSqliteValue(file)).toBeNull();
  fs.rmSync(`${file}.sqlite`); expect(() => readSqliteValue(file)).toThrow('missing');
});
it('blocks changed legacy state and malformed input instead of overwriting data', () => {
  fs.writeFileSync(file,'invalid'); expect(() => writeSqliteValue(file,{})).toThrow();
  fs.writeFileSync(file,'{"a":1}'); expect(readSqliteValue(file)).toEqual({a:1});
  fs.writeFileSync(file,'{"a":2}'); expect(() => writeSqliteValue(file,{})).toThrow('Legacy JSON changed');
});
it('rolls back a failed transaction and survives a process killed before commit', () => {
  writeSqliteValue(file,{ value:'committed' });
  const child = spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',`
    const {DatabaseSync}=await import('node:sqlite');
    const {SqliteValue}=await import(${JSON.stringify(new URL('./sqliteValue.ts',import.meta.url).href)});
    const store=new SqliteValue(${JSON.stringify(file)}), exec=DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec=function(sql){if(sql==='COMMIT')process.kill(process.pid,'SIGKILL');return exec.call(this,sql)};
    store.write({value:'uncommitted'});
  `],{ encoding:'utf8',timeout:10000 });
  expect(child.signal,child.stderr).toBe('SIGKILL');
  expect(readSqliteValue(file)).toEqual({value:'committed'});
  const store=new SqliteValue(file), exec=DatabaseSync.prototype.exec;
  const fault=vi.spyOn(DatabaseSync.prototype,'exec').mockImplementation(function(this:DatabaseSync,sql:string){if(sql==='COMMIT')throw new Error('disk failure');exec.call(this,sql);});
  try { expect(()=>store.write({value:'failed'})).toThrow('disk failure'); } finally { fault.mockRestore();store.close(); }
  expect(readSqliteValue(file)).toEqual({value:'committed'});
});
it('preserves special keys and array order without prototype mutation', () => {
  const input=JSON.parse('{"__proto__":{"polluted":true},"array":[null,0,false,"",{"key":"value"}]}');
  writeSqliteValue(file,input); const read=readSqliteValue(file);
  expect(read).toEqual(input); expect(({} as {polluted?:boolean}).polluted).toBeUndefined();
});

it('keeps ordinary reads and unchanged writes from rewriting the database', () => {
  writeSqliteValue(file,{longer:'stable',a:1});
  const before=fs.statSync(file+'.sqlite',{bigint:true}).mtimeNs;
  const bytes=fs.readFileSync(file+'.sqlite');
  expect(readSqliteValue(file)).toEqual({longer:'stable',a:1});
  writeSqliteValue(file,{longer:'stable',a:1});
  expect(fs.readFileSync(file+'.sqlite')).toEqual(bytes);
  expect(fs.statSync(file+'.sqlite',{bigint:true}).mtimeNs).toBe(before);
});

it('reads other services without migrating their legacy state or changing SQLite state', () => {
  fs.writeFileSync(file,'{"principal":"existing"}');
  expect(readStateSnapshot(file)).toEqual({principal:'existing'});
  expect(fs.existsSync(file+'.sqlite')).toBe(false);
  writeSqliteValue(file,{principal:'updated'});
  const before=fs.statSync(file+'.sqlite',{bigint:true}).mtimeNs;
  expect(readStateSnapshot(file)).toEqual({principal:'updated'});
  expect(fs.statSync(file+'.sqlite',{bigint:true}).mtimeNs).toBe(before);
});

it('recovers initialization when killed after the first schema statement', () => {
  fs.writeFileSync(file,'{"value":"original"}');
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',`
    const {DatabaseSync}=await import('node:sqlite');
    const {SqliteValue}=await import(${JSON.stringify(new URL('./sqliteValue.ts',import.meta.url).href)});
    const exec=DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec=function(sql){
      if(sql.includes('CREATE TABLE IF NOT EXISTS state_meta')){
        exec.call(this,sql.slice(0,sql.indexOf('STRICT;')+7));
        process.kill(process.pid,'SIGKILL');
      }
      return exec.call(this,sql);
    };
    new SqliteValue(${JSON.stringify(file)});
  `],{encoding:'utf8',timeout:10000});
  expect(child.signal,child.stderr).toBe('SIGKILL');
  expect(readSqliteValue(file)).toEqual({value:'original'});
});
