// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { TmuxControlTerminal } from './utils/tmuxControlTerminal.js';
import { applyAgentEvent, defaultAgentSessionState, parseAgentEvent } from './agent/session.js';

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
it.skipIf(process.platform === 'win32')('observes real hook transitions through control mode without rendering hook payloads to viewers', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-control-hook-'));
  const socket = path.join(directory, 'tmux.sock');
  const run = (...args: string[]) => execFileSync('tmux', ['-S', socket, ...args], { encoding: 'utf8' });
  const clients: TmuxControlTerminal[] = [];
  const output = ['', ''], visible: string[] = [];
  try {
    run('-f', '/dev/null', 'new-session', '-d', '-s', 'fixture', '-c', process.cwd(), '-x', '80', '-y', '24', '/bin/sh');
    run('set-option', '-t', 'fixture', 'allow-passthrough', 'on');
    for (let i = 0; i < output.length; i++) {
      const client = await TmuxControlTerminal.create('tmux', '=fixture', ['-S', socket]);
      client.onPaneOutput(data => { output[i] += data; }); clients.push(client);
    }
    const display = await clients[0].createDisplay(80, 24); display.onData(data => visible.push(data));
    const states = [defaultAgentSessionState(), defaultAgentSessionState()];
    for (const [event, phase, input] of [
      ['prompt-submit', 'working', { prompt: '中文'.repeat(6000) }],
      ['tool-start', 'waiting', { tool_name: 'request_user_input' }],
      ['tool-complete', 'working', {}], ['stop', 'done', {}],
    ] as const) {
      output.fill('');
      const payload = path.join(directory, 'payload.json');
      fs.writeFileSync(payload, JSON.stringify({ session_id: 'fixture-native', ...input }));
      const hook = path.resolve('src/server/agentHook.ts');
      const loader = path.resolve('node_modules/tsx/dist/loader.mjs');
      const command = `VEYMUX=1 ${quote(process.execPath)} --import ${quote(loader)} ${quote(hook)} agent-hook codex ${quote(event)} < ${quote(payload)}`;
      run('send-keys', '-t', 'fixture:', command, 'Enter');
      await expect.poll(() => output.every(data => /\x1b\](777;notify;veymux:\/\/cli-agent;[^\x07]+)\x07/.test(data))).toBe(true);
      for (let i = 0; i < states.length; i++) {
        const payload = output[i].match(/\x1b\](777;notify;veymux:\/\/cli-agent;[^\x07]+)\x07/)?.[1];
        const parsed = payload && parseAgentEvent(payload);
        expect(parsed).toBeTruthy();
        if (parsed) applyAgentEvent(states[i], parsed);
        expect(states[i].status).toBe(phase); expect(states[i].sessionId).toBe('fixture-native');
        if (event === 'prompt-submit') {
          const prompt = JSON.parse(parsed && parsed.promptPayload || '{}').prompt;
          expect(prompt?.length).toBe(12000);
          expect(prompt?.replaceAll('中文', '').length).toBe(0);
        }
      }
    }
    expect(visible.join('')).not.toContain('\x1b]777;notify;veymux://cli-agent');
    display.kill();
  } finally {
    for (const client of clients) client.kill();
    try { run('kill-server'); } catch { /* already gone */ }
    fs.rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
