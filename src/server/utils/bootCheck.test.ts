// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const fixture = vi.hoisted(() => ({ root: '', ensure: vi.fn(), probe: vi.fn(), rebuild: vi.fn(), clear: vi.fn(), tmux: vi.fn() }));
vi.mock('node:os', async original => {
  const actual = await original<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => fixture.root } };
});
vi.mock('node:module', () => ({ createRequire: () => Object.assign((name: string) => name.endsWith('install-utils.cjs')
  ? { probeNodePty: fixture.probe, checkTmux: fixture.tmux, clearPtyModuleCache: fixture.clear }
  : { rebuildNodePty: fixture.rebuild }, { resolve: () => path.join(fixture.root, 'node-pty/package.json') }) }));
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks();
  fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux boot '));
  fixture.tmux.mockReturnValue({ ok: true, installed: false, version: 'tmux 3.6' });
});
afterEach(() => { fs.rmSync(fixture.root, { recursive: true, force: true }); });

it('rechecks dependencies despite a successful marker from another Node installation', async () => {
  const marker = path.join(fixture.root, '.veymux/.boot-check-ok');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ nodePty: { ok: true }, tmux: { ok: true }, runtime: { abi: 'old' } }));
  fixture.tmux.mockReturnValue({ ok: false, installed: false, error: 'removed tmux' });
  const { runBootChecks } = await import('./bootCheck.js');
  expect(runBootChecks().tmux.ok).toBe(false);
  expect(fixture.probe).not.toHaveBeenCalled();
  expect(fs.existsSync(marker)).toBe(false);
});
it('never probes or rebuilds a Node PTY addon for control-mode terminals', async () => {
  fixture.ensure.mockImplementation(() => { throw new Error('native addon must not load'); });
  const { runBootChecks, formatBootCheckReport } = await import('./bootCheck.js');
  const checks = runBootChecks();
  expect(checks.tmux.ok).toBe(true);
  expect(formatBootCheckReport(checks, false).join('')).not.toContain('node-pty');
  expect(fixture.ensure).not.toHaveBeenCalled(); expect(fixture.probe).not.toHaveBeenCalled();
  expect(fixture.rebuild).not.toHaveBeenCalled();
});
it('reports missing tmux without offering a shell fallback', async () => {
  fixture.tmux.mockReturnValue({ ok: false, installed: false, error: 'missing tmux' });
  const { runBootChecks, formatBootCheckReport } = await import('./bootCheck.js');
  const report = formatBootCheckReport(runBootChecks(), false).join('');
  expect(report).toContain('install or repair tmux'); expect(report).not.toContain('shell mode');
});
