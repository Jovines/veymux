// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TmuxControlClient, decodeTmuxBytes } from './tmuxControlClient.js';
import { TmuxControlTerminal, TmuxControlKeys } from './tmuxControlTerminal.js';
import xterm from '@xterm/headless';

let directory: string, socket: string;
const terminals: TmuxControlTerminal[] = [], clients: TmuxControlClient[] = [];
const run = (...args: string[]) => execFileSync('tmux', ['-S', socket, ...args], { encoding: 'utf8' });
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-control-'));
  socket = path.join(directory, 'tmux.sock');
  run('new-session', '-d', '-s', 'fixture', '-x', '100', '-y', '30', '/bin/sh');
  run('set-option', '-t', 'fixture', 'status', 'off');
  run('set-option', '-t', 'fixture', 'window-size', 'latest');
});
afterEach(() => {
  for (const terminal of terminals.splice(0)) terminal.kill();
  for (const client of clients.splice(0)) client.close();
  try { run('kill-server'); } catch { /* Already stopped by the test. */ }
  fs.rmSync(directory, { recursive: true, force: true });
});
const wait = async (condition: () => boolean, timeout = 5000) => {
  const end = Date.now() + timeout;
  while (!condition() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
  expect(condition()).toBe(true);
};
async function terminal() {
  const instance = await TmuxControlTerminal.create('tmux', '=fixture', ['-S', socket]);
  terminals.push(instance); return instance;
}
function screen(cols = 100, rows = 30) {
  const term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
  const text = () => Array.from({ length: rows }, (_, i) => term.buffer.active.getLine(term.buffer.active.baseY + i)?.translateToString(true) ?? '').join('\n');
  return { term, text, flush: () => new Promise<void>(resolve => term.write('', resolve)) };
}

it('quotes command data, preserves UTF-8/octal bytes, and separates binding output from command replies', async () => {
  const client = new TmuxControlClient('tmux', '=fixture', ['-S', socket]); clients.push(client);
  await client.ready;
  const literal = 'quote " dollar $HOME backslash \\ ; 中文';
  await client.command(['set-buffer', '-b', 'literal', literal]);
  expect(run('save-buffer', '-b', 'literal', '-')).toBe(literal);
  expect(decodeTmuxBytes('a\\033\\134中文').toString()).toBe('a\x1b\\中文');
  await client.command(['send-keys', '-K', 'C-b']);
  await client.command(['send-keys', '-K', '%']);
  expect((await client.command(['list-panes', '-F', '#{pane_id}'])).split('\n')).toHaveLength(2);
  expect(await client.command(['display-message', '-p', 'after-binding'])).toBe('after-binding');
});

it('attaches without changing an existing grid and applies measured geometry before the initial screen', async () => {
  const before = run('display-message', '-p', '-t', 'fixture:', '#{window_width} #{window_height}').trim();
  const instance = await terminal();
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width} #{window_height}').trim()).toBe(before);
  const display = await instance.createDisplay(120, 40), output: string[] = [];
  display.onData(data => output.push(data));
  await wait(() => output.length > 0);
  expect(output[0]).toContain('\x1b[?2026l');
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width} #{window_height}').trim()).toBe('120 40');
  display.kill();
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width} #{window_height}').trim()).toBe('120 40');
});

it('shows live Unicode, keeps viewers independent and recovers the complete screen on reconnect', async () => {
  const instance = await terminal(), first = screen(), second = screen();
  const a = await instance.createDisplay(100, 30), b = await instance.createDisplay(100, 30);
  a.onData(data => first.term.write(data)); b.onData(data => second.term.write(data));
  a.write("printf '\\033[2J\\033[HCONTROL_中文_🙂\\n'\r");
  await wait(() => first.text().includes('CONTROL_中文_🙂') && second.text().includes('CONTROL_中文_🙂'));
  a.kill();
  b.write("printf 'VIEWER_ALIVE\\n'\r");
  await wait(() => second.text().includes('VIEWER_ALIVE'));
  const c = await instance.createDisplay(100, 30), third = screen();
  c.onData(data => third.term.write(data));
  await wait(() => third.text().includes('CONTROL_中文_🙂') && third.text().includes('VIEWER_ALIVE'));
  b.kill(); c.kill(); first.term.dispose(); second.term.dispose(); third.term.dispose();
});

it('uses tmux bindings for split/windows and renders all visible panes', async () => {
  const instance = await terminal(), view = screen(), display = await instance.createDisplay(100, 30);
  display.onData(data => view.term.write(data));
  display.write('printf LEFT_PANE\\n\r');
  await wait(() => view.text().includes('LEFT_PANE'));
  display.write('\x02%');
  await wait(() => run('list-panes', '-t', 'fixture', '-F', '#{pane_id}').trim().split('\n').length === 2);
  display.write('printf RIGHT_PANE\\n\r');
  await wait(() => view.text().includes('RIGHT_PANE') && view.text().includes('LEFT_PANE'));
  display.write('\x02c');
  await wait(() => run('list-windows', '-t', 'fixture', '-F', '#{window_id}').trim().split('\n').length === 2);
  display.kill(); view.term.dispose();
});

it('closes only its control client and fails pending commands when the server disappears', async () => {
  const instance = await terminal();
  instance.kill();
  expect(run('has-session', '-t', 'fixture')).toBe('');
  const client = new TmuxControlClient('tmux', '=fixture', ['-S', socket]); clients.push(client); await client.ready;
  const pending = client.command(['wait-for', 'never-signalled']);
  const queued = client.command(['display-message', '-p', 'queued']).catch(error => error);
  run('kill-server');
  await pending.catch(() => {});
  expect(await queued).toBeInstanceOf(Error);
  await expect(client.command(['send-keys', 'x'])).rejects.toThrow('TMUX_CONTROL_DISCONNECTED');
}, 10_000);

it('keeps partial key records, paste and modified arrows distinct from tmux bindings', () => {
  const keys = new TmuxControlKeys();
  expect(keys.push('\x1b[')).toEqual([]);
  expect(keys.push('1;5A')).toEqual([{ keys: ['C-Up'] }]);
  expect(keys.push('\x1b[200~hello\x02%')).toEqual([]);
  expect(keys.push('\x1b[201~')).toEqual([{ bytes: Buffer.from('\x1b[200~hello\x02%\x1b[201~') }]);
  expect(keys.push('\x1b]10;rgb:aaaa/bbbb/cccc\x1b\\\x1b]11;rgb:1111/2222/3333\x1b\\')).toEqual([]);
  expect(keys.push('\x1b[12;3R\x1b[?1;2c')).toEqual([]);
});

it('preserves copy-mode scrollback on reconnect and returns to the live pane', async () => {
  const instance = await terminal();
  const command = "i=0; while [ $i -lt 150 ]; do printf 'HISTORY_%s\\n' $i; i=$((i+1)); done; printf '\\033[2J\\033[HLIVE_SCREEN\\n'";
  run('send-keys', '-t', 'fixture:', command, 'Enter');
  await wait(() => run('capture-pane', '-p', '-t', 'fixture:').includes('LIVE_SCREEN'));
  run('copy-mode', '-t', 'fixture:'); run('send-keys', '-t', 'fixture:', '-X', 'history-top');
  const display = await instance.createDisplay(100, 30), view = screen();
  display.onData(data => view.term.write(data));
  await wait(() => view.text().includes('HISTORY_0'));
  display.write('q');
  await wait(() => view.text().includes('LIVE_SCREEN') && !view.text().includes('HISTORY_0'));
  display.kill(); view.term.dispose();
});

it('clears shortened and empty rows and paints alternate-screen cursor state', async () => {
  const instance = await terminal(), display = await instance.createDisplay(100, 30), view = screen();
  display.onData(data => view.term.write(data));
  const program = "printf '\\033[?1049h\\033[2J\\033[HLONG_CONTENT\\033[2;1HSECOND_ROW\\033[?25l'; read line; printf '\\033[HSHORT\\033[K\\033[2;1H\\033[2K'; read line";
  run('respawn-pane', '-k', '-t', 'fixture:', `/bin/sh -c '${program.replaceAll("'", "'\\''")}'`);
  await wait(() => view.text().includes('LONG_CONTENT') && view.text().includes('SECOND_ROW'));
  display.write('x\r');
  await wait(() => view.text().includes('SHORT') && !view.text().includes('LONG_CONTENT') && !view.text().includes('SECOND_ROW'));
  display.kill(); view.term.dispose();
});

it('handles command and rename prompts without passing prompt text to the shell', async () => {
  const instance = await terminal(), display = await instance.createDisplay(100, 30), view = screen();
  display.onData(data => view.term.write(data));
  await display.write('\x02:rename-window prompt-result\r');
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_name}').trim()).toBe('prompt-result');
  expect(run('capture-pane', '-p', '-t', 'fixture:')).not.toContain('rename-window');
  await display.write('\x02,second-name\r');
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_name}').trim()).toBe('second-name');
  await display.write('\x02:DO_NOT_RUN\x1b');
  await display.write("printf 'AFTER_PROMPT\\n'\r");
  await wait(() => view.text().includes('AFTER_PROMPT'));
  expect(run('capture-pane', '-p', '-t', 'fixture:')).not.toContain('DO_NOT_RUN');
  display.kill(); view.term.dispose();
});

it('tracks renamed and switched sessions while keeping display streams attached', async () => {
  const instance = await terminal(), display = await instance.createDisplay(100, 30), view = screen();
  const names: string[] = []; instance.onSessionChanged(name => names.push(name));
  display.onData(data => view.term.write(data));
  await display.write('\x02$renamed-session\r');
  await wait(() => names.includes('renamed-session'));
  run('new-session', '-d', '-s', 'second', '-x', '100', '-y', '30', '/bin/sh');
  run('set-option', '-t', 'second', 'status', 'off');
  await instance.switchSession('=second');
  await display.write("printf 'SECOND_SESSION\\n'\r");
  await wait(() => view.text().includes('SECOND_SESSION'));
  expect(names).toContain('second');
  display.kill(); view.term.dispose();
});

it('joins UTF-8 bytes across separate control notifications before decoding pane text', async () => {
  const instance = await terminal();
  let output = ''; instance.onPaneOutput(data => { output += data; });
  const source = "const b=Buffer.from('中文🙂');process.stdout.write(Buffer.concat([Buffer.from('FRAME'),b.subarray(0,1)]));setTimeout(()=>process.stdout.write(Buffer.concat([b.subarray(1),Buffer.from('END')])),80);setInterval(()=>{},1000)";
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
  run('respawn-pane', '-k', '-t', 'fixture:', `${quote(process.execPath)} -e ${quote(source)}`);
  await wait(() => output.includes('END'));
  expect(output).toContain('FRAME中文🙂END');
  expect(output).not.toContain('\ufffd');
});

it('survives rapid wheel-up and wheel-down swipe bursts across copy-mode exit without ending the session', async () => {
  const instance = await terminal();
  const exited: Array<{ exitCode: number; signal: number | null }> = [];
  instance.onExit(event => exited.push(event));
  const command = "i=0; while [ $i -lt 80 ]; do printf 'LINE_%s\\n' $i; i=$((i+1)); done; printf 'BOTTOM_READY\\n'";
  run('send-keys', '-t', 'fixture:', command, 'Enter');
  await wait(() => run('capture-pane', '-p', '-t', 'fixture:').includes('BOTTOM_READY'));
  const display = await instance.createDisplay(100, 30), view = screen();
  display.onData(data => view.term.write(data));
  await wait(() => view.text().includes('BOTTOM_READY'));

  // Simulate repeated mobile touch scroll-up bursts, then scroll-down bursts past bottom.
  await display.write('\x1b[<64;20;10M'.repeat(4));
  await wait(() => run('display-message', '-p', '-t', 'fixture:', '#{pane_in_mode}').trim() === '1');
  await display.write('\x1b[<65;20;10M'.repeat(12));
  await display.write('\x1b[<65;20;10M'.repeat(8));
  await wait(() => run('display-message', '-p', '-t', 'fixture:', '#{pane_in_mode}').trim() === '0');

  expect(exited).toEqual([]);
  expect(instance.control.closed).toBe(false);
  await display.write("printf 'ALIVE_AFTER_SCROLL\\n'\r");
  await wait(() => view.text().includes('ALIVE_AFTER_SCROLL'));
  expect(exited).toEqual([]);
  display.kill(); view.term.dispose();
});

it('ignores wheel bursts on a zero-history pane without trapping copy-mode or ending the session', async () => {
  const instance = await terminal(), display = await instance.createDisplay(100, 30), view = screen();
  const exited: Array<{ exitCode: number; signal: number | null }> = [];
  instance.onExit(event => exited.push(event));
  display.onData(data => view.term.write(data));
  await display.write('\x1b[<64;20;10M'.repeat(4) + '\x1b[<65;20;10M'.repeat(6));
  await display.write('\x1b[<65;20;10M'.repeat(4));
  expect(run('display-message', '-p', '-t', 'fixture:', '#{pane_in_mode}').trim()).toBe('0');
  expect(exited).toEqual([]);
  await display.write("printf 'ZERO_HIST_ALIVE\\n'\r");
  await wait(() => view.text().includes('ZERO_HIST_ALIVE'));
  expect(exited).toEqual([]);
  display.kill(); view.term.dispose();
});

it('translates wheel bursts to arrow keys in alternate-screen panes without mouse tracking', async () => {
  const instance = await terminal(), display = await instance.createDisplay(100, 30), view = screen();
  const exited: Array<{ exitCode: number; signal: number | null }> = [];
  instance.onExit(event => exited.push(event));
  display.onData(data => view.term.write(data));
  const script = 'process.stdin.setRawMode(true);process.stdout.write("\\x1b[?1049hALT_READY");process.stdin.on("data",d=>{process.stdout.write("KEYS:"+Buffer.from(d).toString("hex")+" ");});';
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
  run('respawn-pane', '-k', '-t', 'fixture:', `${quote(process.execPath)} -e ${quote(script)}`);
  await wait(() => view.text().includes('ALT_READY'));
  await display.write('\x1b[<64;20;10M'.repeat(2));
  await wait(() => view.text().includes('1b5b41'));
  await display.write('\x1b[<65;20;10M'.repeat(2));
  await wait(() => view.text().includes('1b5b42'));
  expect(exited).toEqual([]);
  display.kill(); view.term.dispose();
});

it('attaches a passive display without resizing tmux, emits external size changes, and reclaims its previous size', async () => {
  run('set-window-option', '-t', 'fixture:', 'window-size', 'latest');
  const instance = await terminal();
  const observedSizes: Array<{ cols: number; rows: number }> = [];
  instance.onSizeChanged(size => observedSizes.push(size));

  const active = await instance.createDisplay(120, 36);
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width}x#{window_height}').trim()).toBe('120x36');
  expect(observedSizes).toEqual([]);

  const passive = await instance.createDisplay();
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width}x#{window_height}').trim()).toBe('120x36');

  // A second tmux client shrinks the window; the first control client observes it.
  const external = await terminal();
  await external.resizeAsync(57, 28);
  await wait(() => run('display-message', '-p', '-t', 'fixture:', '#{window_width}x#{window_height}').trim() === '57x28');
  await wait(() => observedSizes.some(size => size.cols === 57 && size.rows === 28));

  // Reclaiming the exact previous dimensions must still resize tmux back.
  await instance.resizeAsync(120, 36);
  expect(run('display-message', '-p', '-t', 'fixture:', '#{window_width}x#{window_height}').trim()).toBe('120x36');

  passive.kill();
  active.kill();
  external.kill();
});
