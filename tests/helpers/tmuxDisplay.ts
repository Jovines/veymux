import { TmuxControlTerminal } from '../../src/server/utils/tmuxControlTerminal.js';

/** Exercise the production display path on a test-owned tmux socket. */
export async function openTmuxDisplay(serverArgs: string[], target: string, cols: number, rows: number) {
  const terminal = await TmuxControlTerminal.create('tmux', target, serverArgs);
  try {
    const display = await terminal.createDisplay(cols, rows);
    return { ...display, kill: () => { display.kill(); terminal.kill(); } };
  } catch (error) { terminal.kill(); throw error; }
}
