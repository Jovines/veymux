import { describe, expect, it } from 'vitest';
import {
  extractProgramLabelFromArgs,
  normalizeTmuxMetadataProgram,
  selectTmuxForegroundProgram,
  tmuxMetadataChanged,
  type TmuxProcessRow,
} from './tmuxProgramDetection.js';

const shellNames = new Set(['bash', 'zsh', 'fish', 'sh']);
const genericProgramNames = new Set(['node', 'python', 'python3']);
const wrapperScriptNames = new Set(['agent-runner', 'task-runner', 'npx']);

function extract(args: string, comm?: string): string | null {
  return extractProgramLabelFromArgs(args, { genericProgramNames, wrapperScriptNames, comm });
}

describe('tmux program detection helpers', () => {
  it('reads a foreground program execd as the pane PID only for an explicit identity probe', () => {
    const row: TmuxProcessRow = { pid: 115, ppid: 10, pgid: 115, tpgid: 115, stat: 'Ss+', comm: 'fixture-agent', args: 'fixture-agent resume original-native' };
    const input = { panePid: 115, rows: [row], shellNames, genericProgramNames, extractProgramLabel: extract };
    expect(selectTmuxForegroundProgram(input)).toBeNull();
    expect(selectTmuxForegroundProgram({ ...input, includePaneProcess: true }))
      .toEqual({ command: 'fixture-agent', rawArgs: row.args, processPid: 115, processComm: 'fixture-agent' });
    expect(selectTmuxForegroundProgram({ ...input, includePaneProcess: true, rows: [{ ...row, tpgid: 999 }] })).toBeNull();
    expect(selectTmuxForegroundProgram({ ...input, includePaneProcess: true, rows: [{ ...row, stat: 'Z+' }] })).toBeNull();
  });

  it('keeps the pane shell excluded even when its foreground argv is visible', () => {
    const row: TmuxProcessRow = { pid: 115, ppid: 10, pgid: 115, tpgid: 115, stat: 'Ss+', comm: 'zsh', args: '-zsh' };
    expect(selectTmuxForegroundProgram({ panePid: 115, rows: [row], shellNames, genericProgramNames,
      includePaneProcess: true, extractProgramLabel: extract })).toBeNull();
  });

  it('prefers the real Claude process over node wrapper and caffeinate helper', () => {
    const rows: TmuxProcessRow[] = [
      { pid: 95690, ppid: 69188, pgid: 95690, tpgid: 36657, stat: 'Ss', comm: '-zsh', args: '-zsh' },
      { pid: 36657, ppid: 95690, pgid: 36657, tpgid: 36657, stat: 'S+', comm: 'node', args: 'node /tmp/bin/agent-runner x claude --dangerously-skip-permissions' },
      { pid: 39240, ppid: 36657, pgid: 36657, tpgid: 36657, stat: 'S+', comm: 'claude', args: 'claude --model haiku' },
      { pid: 24556, ppid: 39240, pgid: 36657, tpgid: 36657, stat: 'S+', comm: 'caffeinate', args: 'caffeinate -i -t 300' },
    ];

    const selected = selectTmuxForegroundProgram({
      panePid: 95690,
      rows,
      shellNames,
      genericProgramNames,
      extractProgramLabel: extract,
    });

    expect(selected).toEqual({ command: 'claude', rawArgs: 'claude --model haiku' });
  });

  it('keeps Claude when its MCP server shares the foreground process group', () => {
    const rows: TmuxProcessRow[] = [
      { pid: 2125697, ppid: 4990, pgid: 2125697, tpgid: 2126039, stat: 'Ss', comm: 'zsh', args: '-zsh' },
      { pid: 2126039, ppid: 2125697, pgid: 2126039, tpgid: 2126039, stat: 'Sl+', comm: 'claude', args: 'claude --dangerously-skip-permissions --dangerously-skip-permissions' },
      { pid: 2126090, ppid: 2126039, pgid: 2126039, tpgid: 2126039, stat: 'Sl+', comm: 'npm', args: 'exec @upsta npm exec @upstash/context7-mcp' },
      { pid: 2126218, ppid: 2126090, pgid: 2126039, tpgid: 2126039, stat: 'S+', comm: 'sh', args: 'sh -c context7-mcp' },
      { pid: 2126219, ppid: 2126218, pgid: 2126039, tpgid: 2126039, stat: 'Sl+', comm: 'node', args: 'node /home/qiao/.npm/_npx/eea2bd7412d4593b/node_modules/.bin/context7-mcp' },
    ];

    const selected = selectTmuxForegroundProgram({
      panePid: 2125697,
      includePaneProcess: true,
      rows,
      shellNames,
      genericProgramNames,
      wrapperScriptNames,
      extractProgramLabel: extract,
    });

    expect(selected).toEqual({
      command: 'claude',
      rawArgs: 'claude --dangerously-skip-permissions --dangerously-skip-permissions',
      processPid: 2126039,
      processComm: 'claude',
    });
  });

  it('prefers the foreground agent over direct child helpers in its process group', () => {
    const rows: TmuxProcessRow[] = [
      { pid: 100, ppid: 1, pgid: 100, tpgid: 120, stat: 'Ss', comm: 'zsh', args: 'zsh' },
      { pid: 120, ppid: 100, pgid: 120, tpgid: 120, stat: 'S+', comm: 'claude', args: 'claude' },
      { pid: 121, ppid: 120, pgid: 120, tpgid: 120, stat: 'S+', comm: 'bun', args: 'bun /tmp/mcp-server.ts --stdio' },
      { pid: 122, ppid: 120, pgid: 120, tpgid: 120, stat: 'S+', comm: 'context7-mcp', args: 'context7-mcp --stdio' },
    ];

    const selected = selectTmuxForegroundProgram({
      panePid: 100,
      rows,
      shellNames,
      genericProgramNames,
      wrapperScriptNames,
      extractProgramLabel: extract,
    });

    expect(selected).toEqual({ command: 'claude', rawArgs: 'claude' });
  });

  it('trusts kernel comm when a process rewrites its command line', () => {
    expect(extract('exec @upsta npm exec @upstash/context7-mcp', 'npm')).toBe('npm');
    expect(extract('claude --dangerously-skip-permissions', 'claude')).toBe('claude');
    expect(extract('-zsh', 'zsh')).toBe('zsh');
    expect(extract('node /tmp/bin/agent-runner x claude --flag', 'node')).toBe('claude');
  });

  it('falls back to a wrapper label when the real process is not listed', () => {
    const rows: TmuxProcessRow[] = [
      { pid: 95690, ppid: 69188, pgid: 95690, tpgid: 36657, stat: 'Ss', comm: '-zsh', args: '-zsh' },
      { pid: 36657, ppid: 95690, pgid: 36657, tpgid: 36657, stat: 'S+', comm: 'node', args: 'node /tmp/bin/agent-runner x claude --dangerously-skip-permissions' },
      { pid: 24556, ppid: 36657, pgid: 36657, tpgid: 36657, stat: 'S+', comm: 'caffeinate', args: 'caffeinate -i -t 300' },
    ];

    const selected = selectTmuxForegroundProgram({
      panePid: 95690,
      rows,
      shellNames,
      genericProgramNames,
      extractProgramLabel: extract,
    });

    expect(selected).toEqual({
      command: 'claude',
      rawArgs: 'node /tmp/bin/agent-runner x claude --dangerously-skip-permissions',
    });
  });

  it('normalizes shell and helper programs out of persisted metadata', () => {
    expect(normalizeTmuxMetadataProgram('zsh', { shellNames })).toBeNull();
    expect(normalizeTmuxMetadataProgram('caffeinate', { shellNames })).toBeNull();
    expect(normalizeTmuxMetadataProgram('claude', { shellNames })).toBe('claude');
  });

  it('treats program and cwd changes as metadata changes even when label is stable', () => {
    expect(tmuxMetadataChanged(
      { program: 'claude', cwd: '/repo/a', label: 'Friendly' },
      { program: null, cwd: '/repo/a', label: 'Friendly' },
    )).toBe(true);

    expect(tmuxMetadataChanged(
      { program: 'claude', cwd: '/repo/a', label: 'Friendly' },
      { program: 'claude', cwd: '/repo/b', label: 'Friendly' },
    )).toBe(true);

    expect(tmuxMetadataChanged(
      { program: 'claude', cwd: '/repo/a', label: 'Friendly' },
      { program: 'claude', cwd: '/repo/a', label: 'Friendly' },
    )).toBe(false);
  });
});
