import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

export interface TmuxCheckResult { ok: boolean; installed: boolean; version?: string; error?: string }
export interface BootChecks { tmux: TmuxCheckResult }

const require = createRequire(import.meta.url);
const tools = require('../../../scripts/install-utils.cjs') as { checkTmux(): TmuxCheckResult };
const MARKER_FILE = path.join(os.homedir(), '.veymux', '.boot-check-ok');

let cachedResult: BootChecks | null = null;
export function runBootChecks(): BootChecks {
  if (cachedResult) return cachedResult;
  // The on-disk marker is diagnostic only. Node upgrades, a removed tmux, or
  // another installation must never be accepted solely because it says "ok".
  const tmux = tools.checkTmux();
  cachedResult = { tmux };
  if (tmux.ok) {
    try {
      fs.mkdirSync(path.dirname(MARKER_FILE), { recursive: true, mode: 0o700 });
      fs.writeFileSync(MARKER_FILE, JSON.stringify({ checkedAt: new Date().toISOString(), transport: 'tmux-control', tmux,
        runtime: { node: process.version, abi: process.versions.modules, platform: process.platform, arch: process.arch } }), { mode: 0o600 });
    } catch { /* A read-only home does not prevent running the terminal. */ }
  } else {
    try { fs.rmSync(MARKER_FILE, { force: true }); } catch { /* Diagnostic only. */ }
  }
  return cachedResult;
}
export function getBootChecks(): BootChecks { return cachedResult ?? runBootChecks(); }

/**
 * 格式化启动检查报告，用于 CLI 启动时显示给用户。
 */
export function formatBootCheckReport(checks: BootChecks, enableColor: boolean): string[] {
  const lines: string[] = [];
  const g = (s: string) => enableColor ? `\x1b[32m${s}\x1b[0m` : s;
  const y = (s: string) => enableColor ? `\x1b[33m${s}\x1b[0m` : s;
  const dim = (s: string) => enableColor ? `\x1b[2m${s}\x1b[0m` : s;

  // tmux
  if (checks.tmux.ok) {
    const detail = checks.tmux.installed
      ? ' (just installed)'
      : checks.tmux.version
        ? ` ${dim(checks.tmux.version)}`
        : '';
    lines.push(`  ${g('✓')} tmux${detail}`);
  } else {
    lines.push(`  ${y('!')} tmux — ${checks.tmux.error || 'not found'} (install or repair tmux to create sessions)`);
  }

  return lines;
}
