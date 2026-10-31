// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node-pty';
import { expect, it, vi } from 'vitest';
import { TerminalClientAttachment } from './terminalClientAttachment.js';

it.skipIf(process.platform === 'win32')('keeps stale mouse reports out of real PTY stdin after a TUI exits and on reconnect', async () => {
  const root = await mkdtemp(join(tmpdir(), 'veymux-mouse-input-'));
  const input = join(root, 'input'), script = join(root, 'program.cjs');
  let output = '';
  const client = new TerminalClientAttachment(async () => spawn(process.execPath, [script], {
    name: 'xterm-256color', cols: 80, rows: 24,
  }), data => { output += data; }, () => {});
  try {
    await writeFile(input, '');
    await writeFile(script, `const fs=require('node:fs');process.stdin.setRawMode(true);process.stdin.resume();process.stdin.on('data',data=>{if(data.toString()==='exit-tui'){process.stdout.write('\\x1b[?1003lSHELL');return;}fs.appendFileSync(${JSON.stringify(input)},data)});process.stdout.write('\\x1b[?1003hREADY');`);
    await client.open(80, 24);
    await vi.waitFor(() => expect(output).toContain('READY'));
    const report = '\x1b[<35;37;21M';
    client.write(report);
    await vi.waitFor(async () => expect(await readFile(input, 'utf8')).toBe(report));
    client.write('exit-tui');
    await vi.waitFor(() => expect(output).toContain('SHELL'));
    client.write(report); client.write('sentinel');
    await vi.waitFor(async () => expect(await readFile(input, 'utf8')).toContain('sentinel'));
    expect(await readFile(input, 'utf8')).toBe(report + 'sentinel');
    client.close(); output = '';
    await client.open(80, 24);
    // No output has yet enabled tracking on the new display.
    client.write(report); client.write('reconnected');
    await vi.waitFor(async () => expect(await readFile(input, 'utf8')).toContain('reconnected'));
    expect(await readFile(input, 'utf8')).toBe(report + 'sentinelreconnected');
  } finally {
    client.close();
    await rm(root, { recursive: true, force: true });
  }
}, 10_000);
