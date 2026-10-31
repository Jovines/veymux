// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const fixture = vi.hoisted(() => ({ root: '', required: vi.fn(), tmux: vi.fn() }));
vi.mock('node:os', async original => {
  const actual = await original<typeof import('node:os')>();
  return { ...actual, default: { ...actual, homedir: () => fixture.root } };
});
vi.mock('node:module', () => ({ createRequire: () => (name: string) => {
  fixture.required(name);
  if (!name.endsWith('install-utils.cjs')) throw new Error('Unexpected install dependency');
  return { checkTmux: fixture.tmux };
} }));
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
  expect(fs.existsSync(marker)).toBe(false);
});
it('never probes or rebuilds a Node PTY addon for control-mode terminals', async () => {
  const { runBootChecks, formatBootCheckReport } = await import('./bootCheck.js');
  const checks = runBootChecks();
  expect(checks.tmux.ok).toBe(true);
  expect(formatBootCheckReport(checks, false).join('')).not.toContain('node-pty');
  expect(fixture.required.mock.calls.every(([name]) => name.endsWith('install-utils.cjs'))).toBe(true);
});
it('reports missing tmux without offering a shell fallback', async () => {
  fixture.tmux.mockReturnValue({ ok: false, installed: false, error: 'missing tmux' });
  const { runBootChecks, formatBootCheckReport } = await import('./bootCheck.js');
  const report = formatBootCheckReport(runBootChecks(), false).join('');
  expect(report).toContain('install or repair tmux'); expect(report).not.toContain('shell mode');
});
