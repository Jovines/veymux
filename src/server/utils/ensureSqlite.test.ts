// @vitest-environment node
import { createRequire } from 'node:module';
import { afterEach, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { ensureSqlite } = require('../../../scripts/ensure-sqlite.cjs') as { ensureSqlite(root?: string, tools?: Record<string, unknown>): unknown };
afterEach(() => vi.restoreAllMocks());
function constructor() { return class { prepare() { return {get:()=>({ok:1})}; } close() {} }; }
it('probes a working native runtime once without downloading or rebuilding', () => {
  const load=vi.fn(()=>constructor()), run=vi.fn();
  const first=ensureSqlite('/tmp/sqlite-probe-working',{load,run});
  expect(ensureSqlite('/tmp/sqlite-probe-working',{load,run})).toBe(first); expect(load).toHaveBeenCalledOnce(); expect(run).not.toHaveBeenCalled();
});
it('repairs skipped install scripts before opening user databases, using a prebuilt when available', () => {
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  const Database=constructor(), load=vi.fn().mockImplementationOnce(()=>{throw new Error('missing binding')}).mockReturnValue(Database), run=vi.fn(()=>({status:0}));
  expect(ensureSqlite('/tmp/sqlite-probe-prebuild',{load,run,prebuildPath:'/prebuild/bin.js'})).toBe(Database);
  expect(run).toHaveBeenCalledOnce(); expect(run.mock.calls[0]).toMatchObject([process.execPath,['/prebuild/bin.js'],{cwd:'/tmp/sqlite-probe-prebuild',env:{npm_config_global:'false'}}]);
});
it('falls back to source repair and fails closed if neither repair succeeds', () => {
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  const load=vi.fn(()=>{throw new Error('missing binding')}), run=vi.fn(()=>({status:1,stderr:'repair failed'}));
  expect(()=>ensureSqlite('/tmp/sqlite-probe-failure',{load,run,prebuildPath:'/prebuild/bin.js',nativeEnvironment:()=>({})})).toThrow('SQLite runtime repair failed');
  expect(run).toHaveBeenCalledTimes(2); expect(load).toHaveBeenCalledOnce();
});
