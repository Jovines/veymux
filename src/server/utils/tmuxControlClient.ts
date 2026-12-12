import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/** Quote one tmux argument, not a shell command. Never put a newline on the
 * control channel except at the end of a complete command. */
export function quoteTmuxArgument(value: string): string {
  if (value.includes('\0')) throw new Error('Invalid tmux argument');
  return `"${value.replace(/[\\"]/g, '\\$&').replace(/\$/g, '\\044').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

export function decodeTmuxBytes(value: string, encoding: BufferEncoding = 'utf8'): Buffer {
  const len = value.length;
  if (value.indexOf('\\') === -1) return Buffer.from(value, encoding);
  if (encoding === 'latin1' || encoding === 'binary') {
    const out = Buffer.allocUnsafe(len);
    let pos = 0;
    for (let i = 0; i < len; ) {
      const code = value.charCodeAt(i);
      if (code === 92 && i + 3 < len) {
        const d1 = value.charCodeAt(i + 1) - 48;
        const d2 = value.charCodeAt(i + 2) - 48;
        const d3 = value.charCodeAt(i + 3) - 48;
        if ((d1 | d2 | d3) >= 0 && d1 < 8 && d2 < 8 && d3 < 8) {
          out[pos++] = (d1 << 6) | (d2 << 3) | d3;
          i += 4;
          continue;
        }
      }
      out[pos++] = code & 0xff;
      i++;
    }
    return out.subarray(0, pos);
  }
  const parts: Buffer[] = [];
  let start = 0;
  const escaped = /\\([0-7]{3})/g;
  for (let match; (match = escaped.exec(value));) {
    if (match.index > start) parts.push(Buffer.from(value.slice(start, match.index), encoding));
    parts.push(Buffer.from([parseInt(match[1], 8)]));
    start = escaped.lastIndex;
  }
  if (start < len) parts.push(Buffer.from(value.slice(start), encoding));
  return Buffer.concat(parts);
}

interface Request {
  line: string;
  resolve(output: string): void;
  reject(error: Error): void;
  timer?: ReturnType<typeof setTimeout>;
}

/** A single bounded, persistent pipe connection. Notifications never complete
 * commands. Binding-generated blocks (flag 0) are not replies to our requests.
 * Failed writes are never replayed into a possibly different pane/session. */
export class TmuxControlClient {
  readonly child: ChildProcessWithoutNullStreams;
  readonly ready: Promise<void>;
  private pending: Request[] = [];
  private active?: Request;
  private block?: { key: string; own: boolean; lines: string[]; bytes: number };
  private buffer = '';
  private queuedBytes = 0;
  private stopped = false;
  private exits = new Set<(error: Error) => void>();
  private notifications = new Set<(line: string) => void>();

  constructor(binary: string, target: string, serverArgs: string[] = []) {
    const env = { ...process.env }; delete env.TMUX; delete env.TMUX_PANE;
    this.child = spawn(binary, [...serverArgs, '-u', '-C', 'attach-session', '-f', 'ignore-size', '-t', target],
      { stdio: 'pipe', env });
    // Notifications may split a pane's UTF-8 character before their newline.
    // Frame bytes losslessly first; only the per-pane decoder may join UTF-8.
    this.child.stdout.on('data', (bytes: Buffer) => this.feed(bytes.toString('latin1')));
    // Drain diagnostics without logging terminal contents or environment data.
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.fail(new Error('TMUX_CONTROL_WRITE_FAILED')));
    this.child.on('error', () => this.fail(new Error('TMUX_CONTROL_START_FAILED')));
    this.child.on('exit', () => this.fail(new Error('TMUX_CONTROL_DISCONNECTED')));
    this.ready = this.command(['display-message', '-p', '#{session_id}']).then(output => {
      if (!/^\$\d+$/.test(output.trim())) throw new Error('TMUX_CONTROL_ATTACH_FAILED');
    });
  }

  get pid(): number | undefined { return this.child.pid; }
  get closed(): boolean { return this.stopped; }
  onNotification(handler: (line: string) => void) { this.notifications.add(handler); return { dispose: () => { this.notifications.delete(handler); } }; }
  onExit(handler: (error: Error) => void) { this.exits.add(handler); return { dispose: () => { this.exits.delete(handler); } }; }

  command(args: string[]): Promise<string> {
    return this.enqueue(args.map(quoteTmuxArgument).join(' '));
  }

  /** Used only by the terminal's explicit tmux command prompt. */
  commandLine(line: string): Promise<string> {
    if (/[\r\n\0]/.test(line) || line.length > 8192) return Promise.reject(new Error('Invalid tmux command'));
    return this.enqueue(line);
  }

  private enqueue(command: string): Promise<string> {
    if (this.stopped) return Promise.reject(new Error('TMUX_CONTROL_DISCONNECTED'));
    const line = command + '\n';
    if (this.pending.length >= 256 || this.queuedBytes + Buffer.byteLength(line) > 1024 * 1024) {
      return Promise.reject(new Error('TMUX_CONTROL_QUEUE_FULL'));
    }
    return new Promise((resolve, reject) => {
      this.pending.push({ line, resolve, reject }); this.queuedBytes += Buffer.byteLength(line); this.flush();
    });
  }

  close(): void { this.fail(new Error('TMUX_CONTROL_CLOSED')); }

  private flush(): void {
    if (this.active || this.stopped || !this.pending.length) return;
    const request = this.active = this.pending.shift()!;
    request.timer = setTimeout(() => this.fail(new Error('TMUX_CONTROL_TIMEOUT')), 10_000);
    request.timer.unref();
    this.child.stdin.write(request.line);
  }

  private feed(data: string): void {
    if (this.stopped) return;
    this.buffer += data;
    // Buffer holds latin1 text where 1 char === 1 byte.
    if (this.buffer.length > 8 * 1024 * 1024) { this.fail(new Error('TMUX_CONTROL_OUTPUT_LIMIT')); return; }
    let cursor = 0;
    let end: number;
    while (!this.stopped && (end = this.buffer.indexOf('\n', cursor)) >= 0) {
      const line = this.buffer.slice(cursor, end);
      cursor = end + 1;
      if (this.block) {
        if (line === `%end ${this.block.key}` || line === `%error ${this.block.key}`) {
          const block = this.block; this.block = undefined;
          if (block.own && this.active) {
            const request = this.active; this.active = undefined;
            clearTimeout(request.timer); this.queuedBytes -= Buffer.byteLength(request.line);
            if (line.startsWith('%error ')) request.reject(new Error('TMUX_CONTROL_COMMAND_FAILED'));
            else request.resolve(Buffer.from(block.lines.join('\n'), 'latin1').toString('utf8'));
            this.flush();
          }
        } else {
          this.block.bytes += line.length;
          if (this.block.bytes > 8 * 1024 * 1024) { this.fail(new Error('TMUX_CONTROL_OUTPUT_LIMIT')); return; }
          if (this.block.own) this.block.lines.push(line);
        }
        continue;
      }
      const begin = /^%begin (\d+ \d+ (\d+))$/.exec(line);
      if (begin) { this.block = { key: begin[1], own: (Number(begin[2]) & 1) === 1, lines: [], bytes: 0 }; continue; }
      if (line === '%exit' || line.startsWith('%exit ')) { this.fail(new Error('TMUX_CONTROL_DISCONNECTED')); return; }
      for (const handler of this.notifications) handler(line);
    }
    if (!this.stopped && cursor > 0) {
      this.buffer = cursor === this.buffer.length ? '' : this.buffer.slice(cursor);
    }
  }

  private fail(error: Error): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const request of [...(this.active ? [this.active] : []), ...this.pending]) {
      clearTimeout(request.timer); request.reject(error);
    }
    this.pending = []; this.active = undefined; this.block = undefined; this.buffer = ''; this.queuedBytes = 0;
    this.child.stdin.destroy(); this.child.kill();
    for (const handler of this.exits) handler(error);
    this.notifications.clear(); this.exits.clear();
  }
}
