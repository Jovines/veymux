// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { claimTmuxSize } from './tmuxSizeOwnership.js';
describe('tmux display size ownership', () => {
  it('transfers ownership between displays without touching an external terminal', async () => {
    const flags = new Map([['/dev/pts/1', true], ['/dev/pts/2', true], ['/dev/pts/3', false]]);
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'list-clients') return '11 /dev/pts/1\n22 /dev/pts/2\n33 /dev/pts/3\n';
      for (let i = 0; i < args.length; i += 6) flags.set(args[i + 2], args[i + 4] === 'ignore-size');
      return '';
    });
    const displays = new Set([11, 22]);
    await claimTmuxSize(run, 'shared', 11, displays);
    expect([...flags.values()]).toEqual([false, true, false]);
    await claimTmuxSize(run, 'shared', 22, displays);
    expect([...flags.values()]).toEqual([true, false, false]);
    expect(run.mock.calls[3][0]).toEqual([
      'refresh-client', '-t', '/dev/pts/1', '-f', 'ignore-size', ';',
      'refresh-client', '-t', '/dev/pts/2', '-f', '!ignore-size',
    ]);
  });

  it('does not transfer ownership when the selected display detached', async () => {
    const run = vi.fn(async () => '11 /dev/pts/1\n');
    await claimTmuxSize(run, 'shared', 22, new Set([11, 22]));
    expect(run).toHaveBeenCalledTimes(1);
    await claimTmuxSize(run, 'shared', undefined, new Set([11]));
    expect(run).toHaveBeenCalledTimes(1);
  });
});
