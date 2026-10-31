// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { openTmuxDisplay } from '../../../tests/helpers/tmuxDisplay.js';
const execute = promisify(execFile);
afterEach(() => vi.unstubAllEnvs());
it.skipIf(process.platform === 'win32').each(['C', 'utf8'])('preserves Unicode through a real control display with %s launcher locale', async locale => {
  const socket = `veymux-control-utf8-${process.pid}-${Date.now()}-${locale}`;
  const utf8 = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const run = (args: string[]) => execute('tmux', ['-L', socket, '-f', '/dev/null', ...args], { env: { ...process.env, LANG: utf8, LC_ALL: utf8 }, timeout: 5000 });
  let display: Awaited<ReturnType<typeof openTmuxDisplay>> | undefined;
  try {
    await run(['new-session', '-d', '-s', 'glyph', "printf 'KNOWN\\344\\270\\255\\346\\226\\207\\342\\206\\220\\342\\206\\222\\n'; sleep 20"]);
    vi.stubEnv('LC_ALL', locale === 'C' ? 'C' : utf8); vi.stubEnv('LANG', locale === 'C' ? 'C' : utf8);
    display = await openTmuxDisplay(['-L', socket], '=glyph', 80, 24);
    let output = ''; display.onData(data => { output += data; });
    await vi.waitFor(() => expect(output).toContain('KNOWN中文←→'));
    expect(output).not.toContain('KNOWN______');
  } finally { display?.kill(); await run(['kill-server']).catch(() => {}); }
});
