import { TerminalVersionReplies } from './terminalVersionReplies.js';
import { TerminalMouseInput } from './terminalMouseInput.js';

export interface AttachedPty {
  pid?: number;
  onData(handler: (data: string) => void): { dispose(): void };
  onExit(handler: (event: { exitCode: number; signal?: number | null }) => void): { dispose(): void };
  write(data: string): void | Promise<void>;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/** A display connection owns its PTY parser stream; the tmux task is separate.
 * Epoch checks also cover disconnect/unsubscribe while spawning asynchronously.
 */
export class TerminalClientAttachment {
  private epoch = 0;
  private process: AttachedPty | null = null;
  private subscriptions: Array<{ dispose(): void }> = [];
  private versionReplies = new TerminalVersionReplies(data => this.process?.write(data));
  private mouseInput = new TerminalMouseInput();

  constructor(
    private readonly spawn: (cols: number, rows: number) => Promise<AttachedPty>,
    private readonly onData: (data: string) => void,
    private readonly onExit: () => void,
    private readonly stop: (process: AttachedPty) => void = process => process.kill(),
  ) {}

  get pid(): number | undefined { return this.process?.pid; }
  get attached(): boolean { return this.process !== null; }

  async open(cols: number, rows: number): Promise<boolean> {
    this.close();
    const epoch = this.epoch;
    const process = await this.spawn(cols, rows);
    if (epoch !== this.epoch) {
      this.stop(process);
      return false;
    }
    this.process = process;
    this.subscriptions = [
      process.onData(data => {
        if (epoch !== this.epoch) return;
        this.versionReplies.observe(data);
        this.mouseInput.observe(data);
        this.onData(data);
      }),
      process.onExit(() => {
        if (epoch !== this.epoch) return;
        this.process = null;
        this.disposeSubscriptions();
        this.onExit();
      }),
    ];
    return true;
  }

  write(data: string): void | Promise<void> {
    const input = this.mouseInput.filter(this.versionReplies.filter(data));
    if (input) return this.process?.write(input);
  }
  resize(cols: number, rows: number): boolean {
    if (!this.process) return false;
    this.process.resize(cols, rows);
    return true;
  }

  close(): void {
    this.epoch += 1;
    this.versionReplies = new TerminalVersionReplies(data => this.process?.write(data));
    this.mouseInput = new TerminalMouseInput();
    this.disposeSubscriptions();
    const process = this.process;
    this.process = null;
    // This is the attached tmux CLI process, never a pane or tmux server.
    if (process) this.stop(process);
  }

  private disposeSubscriptions(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions = [];
  }
}
