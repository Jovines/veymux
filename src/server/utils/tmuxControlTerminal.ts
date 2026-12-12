import { StringDecoder } from 'node:string_decoder';
import { TmuxControlClient, decodeTmuxBytes } from './tmuxControlClient.js';
import type { AttachedPty } from './terminalClientAttachment.js';

interface Pane {
  id: string; left: number; top: number; width: number; height: number; active: boolean;
  x: number; y: number; cursor: boolean; inMode: boolean; scroll: number; history: number;
  mouse: boolean; mouseMode: number; alternate: boolean; applicationCursor: boolean; paste: boolean; lines: string[];
}
const paneFields = ['pane_id', 'pane_left', 'pane_top', 'pane_width', 'pane_height', 'pane_active',
  'cursor_x', 'cursor_y', 'cursor_flag', 'pane_in_mode', 'scroll_position', 'mouse_any_flag',
  'keypad_cursor_flag', 'bracketed_paste_flag', 'window_width', 'window_height', 'status', 'status-position',
  'copy_cursor_x', 'copy_cursor_y', 'mouse_all_flag', 'mouse_button_flag', 'alternate_on', 'history_size'];
const format = paneFields.map(field => `#{${field}}`).join('\t');
const safeText = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, '');

/** Decode keyboard records before passing them to tmux's client key table.
 * Paste bytes bypass bindings. Incomplete escape records survive WS chunks. */
export class TmuxControlKeys {
  private pending = '';
  private paste = false;
  push(data: string): Array<{ keys?: string[]; bytes?: Buffer; mouse?: number[] }> {
    this.pending += data;
    const result: Array<{ keys?: string[]; bytes?: Buffer; mouse?: number[] }> = [];
    const keys: string[] = [];
    const flush = () => { if (keys.length) result.push({ keys: keys.splice(0) }); };
    while (this.pending) {
      if (this.paste) {
        const end = this.pending.indexOf('\x1b[201~');
        if (end < 0) break;
        flush(); result.push({ bytes: Buffer.from(`\x1b[200~${this.pending.slice(0, end)}\x1b[201~`) });
        this.pending = this.pending.slice(end + 6); this.paste = false; continue;
      }
      if (this.pending.startsWith('\x1b[200~')) { this.paste = true; this.pending = this.pending.slice(6); continue; }
      // Browser color/identity replies used to terminate at an attach PTY.
      // A control client has no terminal to query: tmux answers pane queries
      // itself. Never let unsolicited display replies become shell input.
      const stringRecord = /^\x1b([\]P])([\s\S]*?)(?:\x07|\x1b\\)/.exec(this.pending);
      if (stringRecord) {
        flush();
        const reply = stringRecord[1] === ']' ? /^(?:(?:10|11|12);|4;\d+;)rgb:/i.test(stringRecord[2]) : /^>\|/.test(stringRecord[2]);
        if (!reply) result.push({ bytes: Buffer.from(stringRecord[0]) });
        this.pending = this.pending.slice(stringRecord[0].length); continue;
      }
      if (this.pending.startsWith('\x1b]') || this.pending.startsWith('\x1bP')) break;
      const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([mM])/.exec(this.pending);
      if (mouse) {
        flush(); result.push({ mouse: [Number(mouse[1]), Number(mouse[2]), Number(mouse[3]), mouse[4] === 'm' ? 1 : 0] });
        this.pending = this.pending.slice(mouse[0].length); continue;
      }
      const sequence = /^\x1b(?:\[([0-9;?]*)([ -/]*)([@-~])|O([A-Za-z]))/.exec(this.pending);
      if (sequence) {
        const code = sequence[4] ?? sequence[3], params = sequence[1] ?? '';
        if (!sequence[4] && (code === 'c' || code === 'R' && /^\d+;\d+$/.test(params))) {
          this.pending = this.pending.slice(sequence[0].length); continue;
        }
        const named: Record<string, string> = { A: 'Up', B: 'Down', C: 'Right', D: 'Left', H: 'Home', F: 'End', P: 'F1', Q: 'F2', R: 'F3', S: 'F4', Z: 'BTab' };
        const tilde: Record<string, string> = { '1': 'Home', '2': 'IC', '3': 'DC', '4': 'End', '5': 'PPage', '6': 'NPage', '15': 'F5', '17': 'F6', '18': 'F7', '19': 'F8', '20': 'F9', '21': 'F10', '23': 'F11', '24': 'F12' };
        let key = code === '~' ? tilde[params.split(';')[0]] : named[code];
        if (key && /^\d+;[2-8]$/.test(params)) {
          const modifiers = Number(params.split(';')[1]) - 1;
          key = `${modifiers & 4 ? 'C-' : ''}${modifiers & 2 ? 'M-' : ''}${modifiers & 1 ? 'S-' : ''}${key}`;
        }
        if (key && !(code === 'R' && !sequence[4])) keys.push(key);
        else { flush(); result.push({ bytes: Buffer.from(sequence[0]) }); }
        this.pending = this.pending.slice(sequence[0].length); continue;
      }
      if (this.pending.startsWith('\x1b[') || this.pending.startsWith('\x1bO')) break;
      const char = String.fromCodePoint(this.pending.codePointAt(0)!); this.pending = this.pending.slice(char.length);
      const value = char.charCodeAt(0);
      keys.push(value === 27 ? 'Escape' : value === 127 || value === 8 ? 'BSpace' : value === 13 ? 'Enter'
        : value === 9 ? 'Tab' : value === 0 ? 'C-Space' : value < 27 ? `C-${String.fromCharCode(value + 96)}`
        : value < 32 ? ['C-\\', 'C-]', 'C-^', 'C-_'][value - 28] : char);
    }
    flush();
    if (Buffer.byteLength(this.pending) > 2 * 1024 * 1024) throw new Error('TMUX_INPUT_LIMIT');
    return result;
  }
}

/** One control connection owns a session's input and size. Browsers subscribe
 * to independent display streams without creating a PTY or another tmux CLI.
 * Screen captures are event-driven and coalesced, never an idle polling loop.
 */
export class TmuxControlTerminal {
  private data = new Set<(data: string) => void>();
  private paneOutput = new Set<(data: string, pane: string) => void>();
  private exits = new Set<(event: { exitCode: number; signal: number | null }) => void>();
  private displays = new Set<(data: string) => void>();
  private decoders = new Map<string, StringDecoder>();
  private keys = new TmuxControlKeys();
  private panes: Pane[] = [];
  private screen = '';
  private previous = new Map<string, string>();
  private layoutKey = '';
  private dirty = false;
  private timer?: ReturnType<typeof setTimeout>;
  private rendering?: Promise<void>;
  private renderRetries = 0;
  private input: Promise<void> = Promise.resolve();
  private stopped = false;
  private cols = 80;
  private rows = 24;
  private clientName = '';
  private windows = '';
  private windowsDirty = true;
  private urgent = false;
  private copyCapture = true;
  private prefixes = new Set(['C-b']);
  private prefixPending = false;
  private statusOffset = 0;
  private sessionChanges = new Set<(name: string) => void>();
  private sizeChanges = new Set<(size: { cols: number; rows: number }) => void>();
  private renderedCols = 0;
  private renderedRows = 0;
  private managedResizeDepth = 0;
  private prompt?: { kind: 'command' | 'window' | 'session'; text: string; failed?: boolean };

  private constructor(readonly control: TmuxControlClient, public target: string) {
    control.onNotification(line => this.notification(line));
    control.onExit(() => {
      this.stopped = true; clearTimeout(this.timer);
      for (const handler of this.exits) handler({ exitCode: 1, signal: null });
      this.displays.clear(); this.data.clear(); this.paneOutput.clear(); this.exits.clear(); this.sessionChanges.clear(); this.sizeChanges.clear();
    });
  }

  static async create(binary: string, target: string, serverArgs: string[] = []): Promise<TmuxControlTerminal> {
    const terminal = new TmuxControlTerminal(new TmuxControlClient(binary, target, serverArgs), target);
    try {
      await terminal.control.ready;
      terminal.clientName = (await terminal.control.command(['display-message', '-p', '#{client_name}'])).trim();
      for (const option of ['prefix', 'prefix2']) {
        const prefix = (await terminal.control.command(['show-options', '-A', '-v', '-t', target.replace(/^=/, ''), option])).trim();
        if (option === 'prefix') terminal.prefixes.clear();
        if (prefix && prefix !== 'None') terminal.prefixes.add(prefix);
      }
      await terminal.render();
      return terminal;
    } catch (error) { terminal.kill(); throw error; }
  }

  get pid(): number | undefined { return this.control.pid; }
  private get paneTarget(): string { return this.target.includes(':') ? this.target : `${this.target}:`; }
  onData(handler: (data: string) => void) { this.data.add(handler); return { dispose: () => { this.data.delete(handler); } }; }
  onPaneOutput(handler: (data: string, pane: string) => void) { this.paneOutput.add(handler); return { dispose: () => { this.paneOutput.delete(handler); } }; }
  onExit(handler: (event: { exitCode: number; signal: number | null }) => void) { this.exits.add(handler); return { dispose: () => { this.exits.delete(handler); } }; }
  onSessionChanged(handler: (name: string) => void) { this.sessionChanges.add(handler); return { dispose: () => { this.sessionChanges.delete(handler); } }; }
  onSizeChanged(handler: (size: { cols: number; rows: number }) => void) { this.sizeChanges.add(handler); return { dispose: () => { this.sizeChanges.delete(handler); } }; }
  kill(): void { this.control.close(); }
  pause(): void { /* Keep draining the control channel; only a viewer may lag. */ }
  resume(): void { this.invalidate(); }

  write(data: string): Promise<void> {
    const records = this.keys.push(data);
    const operation = this.input.then(async () => {
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (record.keys) {
          let direct: string[] = [];
          const flush = async () => {
            if (direct.length) await this.control.command(['send-keys', '-t', this.paneTarget, ...direct]);
            direct = [];
          };
          for (const key of record.keys) {
            if (this.prompt) { await this.promptKey(key); continue; }
            if (this.prefixPending || this.prefixes.has(key)) {
              await flush();
              if (this.prefixPending && [':', ',', '$'].includes(key)) {
                await this.control.command(['send-keys', '-K', '-c', this.clientName, 'Escape']);
                this.prefixPending = false;
                this.prompt = { kind: key === ':' ? 'command' : key === ',' ? 'window' : 'session', text: '' };
                this.invalidate(); continue;
              }
              await this.control.command(['send-keys', '-K', '-c', this.clientName, key]);
              this.prefixPending = !this.prefixPending;
            } else {
              direct.push(key);
              if (direct.length >= 128) await flush();
            }
          }
          await flush();
        }
        if (record.bytes && this.prompt) {
          this.prompt.text += record.bytes.toString('utf8').replace(/^\x1b\[200~/, '').replace(/\x1b\[201~$/, '').replace(/[\x00-\x1f\x7f]/g, ' ');
          this.prompt.text = this.prompt.text.slice(0, 8192);
        } else if (record.bytes) for (let at = 0; at < record.bytes.length; at += 1024) {
          await this.control.command(['send-keys', '-H', '-t', this.paneTarget,
            ...Array.from(record.bytes.subarray(at, at + 1024), byte => byte.toString(16).padStart(2, '0'))]);
        }
        if (record.mouse) {
          const batch: number[][] = [record.mouse];
          while (i + 1 < records.length && records[i + 1].mouse && !records[i + 1].keys && !records[i + 1].bytes) {
            batch.push(records[++i].mouse!);
          }
          await this.sendMouseBatch(batch);
        }
      }
      this.invalidate(true);
    });
    this.input = operation.catch(error => {
      if (this.isRecoverableCommandError(error)) {
        this.invalidate();
        return;
      }
      this.kill();
    });
    return operation;
  }

  async switchSession(target: string): Promise<void> {
    await this.control.command(['switch-client', '-t', target]);
    await this.refresh();
  }

  resize(cols: number, rows: number): void {
    void this.resizeAsync(cols, rows).catch(error => {
      if (this.isRecoverableCommandError(error) || (error instanceof Error && error.message === 'Invalid terminal dimensions')) {
        if (!this.stopped && !this.control.closed) this.invalidate();
        return;
      }
      this.kill();
    });
  }
  async resizeAsync(cols: number, rows: number): Promise<void> {
    if (![cols, rows].every(n => Number.isSafeInteger(n) && n > 0 && n <= 1000)) throw new Error('Invalid terminal dimensions');
    this.managedResizeDepth += 1;
    try {
      await this.control.command(['refresh-client', '-f', '!ignore-size']);
      await this.control.command(['refresh-client', '-C', `${cols},${rows}`]);
      this.cols = cols; this.rows = rows;
      await this.refresh();
      // Under window-size=latest, if another tmux client took over while this
      // control client still held the same dimensions, refresh-client -C alone
      // can be a no-op. Reclaim client activity once and re-apply.
      if (this.cols !== cols || this.rows !== rows) {
        await this.runRecoverable(['switch-client', '-t', this.target]);
        await this.control.command(['refresh-client', '-C', `${cols},${rows}`]);
        await this.refresh();
      }
    } finally {
      this.managedResizeDepth -= 1;
    }
  }

  async createDisplay(cols?: number, rows?: number): Promise<AttachedPty> {
    if (cols !== undefined && rows !== undefined) await this.resizeAsync(cols, rows);
    else await this.refresh();
    let closed = false;
    const subscriptions = new Set<(data: string) => void>();
    const exitSubscriptions = new Set<(event: { exitCode: number; signal: number | null }) => void>();
    const forward = (data: string) => { for (const handler of subscriptions) handler(data); };
    this.displays.add(forward);
    const exit = this.onExit(event => { for (const handler of exitSubscriptions) handler(event); });
    return {
      pid: this.pid,
      onData: handler => {
        subscriptions.add(handler);
        // TerminalClientAttachment registers its handlers after createDisplay.
        queueMicrotask(() => { if (!closed && subscriptions.has(handler)) handler(`\x1bc${this.screen}`); });
        return { dispose: () => { subscriptions.delete(handler); } };
      },
      onExit: handler => { exitSubscriptions.add(handler); return { dispose: () => { exitSubscriptions.delete(handler); } }; },
      write: data => this.write(data), resize: (cols, rows) => this.resize(cols, rows),
      kill: () => {
        if (closed) return; closed = true;
        this.displays.delete(forward); subscriptions.clear(); exitSubscriptions.clear(); exit.dispose();
      },
    };
  }

  private notification(line: string): void {
    const session = /^%session-changed (\$\d+) (.*)$/.exec(line);
    if (session) {
      const changed = this.target !== session[1]; this.target = session[1];
      if (changed) for (const handler of this.sessionChanges) handler(decodeTmuxBytes(session[2], 'latin1').toString('utf8'));
    }
    const renamed = /^%session-renamed (?:(\$\d+) )?(.*)$/.exec(line);
    if (renamed && (!renamed[1] || renamed[1] === this.target)) {
      for (const handler of this.sessionChanges) handler(decodeTmuxBytes(renamed[2], 'latin1').toString('utf8'));
    }
    const output = /^%output (%\d+) ([\s\S]*)$/.exec(line);
    if (output) {
      let decoder = this.decoders.get(output[1]);
      if (!decoder) {
        if (this.decoders.size >= 256) this.decoders.delete(this.decoders.keys().next().value!);
        this.decoders.set(output[1], decoder = new StringDecoder('utf8'));
      }
      const text = decoder.write(decodeTmuxBytes(output[2], 'latin1'));
      for (const handler of this.paneOutput) handler(text, output[1]);
      if (this.panes.some(pane => pane.id === output[1] && pane.active)) for (const handler of this.data) handler(text);
      // Background Agents still produce real observations and hook events,
      // but do not pay for composing a screen nobody has subscribed to.
      if (!this.displays.size) return;
    } else if (/^%(?:window|session|layout|pane-mode)/.test(line)) this.windowsDirty = true;
    else return;
    this.invalidate();
  }

  private invalidate(urgent = false): void {
    if (this.stopped) return;
    this.dirty = true;
    this.urgent ||= urgent;
    if (urgent && this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.timer || this.rendering) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh().catch(error => {
        if (this.isRecoverableCommandError(error)) {
          this.scheduleRenderRetry();
          return;
        }
        this.kill();
      });
    }, this.urgent ? 0 : 32);
    this.timer.unref();
  }

  private async refresh(): Promise<void> {
    while (this.rendering) await this.rendering;
    if (this.stopped) return;
    const operation = this.render(); this.rendering = operation;
    try { await operation; }
    finally { if (this.rendering === operation) this.rendering = undefined; if (this.dirty) this.invalidate(); }
  }

  private async render(): Promise<void> {
    this.dirty = false;
    this.urgent = false;
    const target = this.target;
    const raw = await this.control.command(['list-panes', '-t', this.target, '-F', format]);
    const panes: Pane[] = [];
    let statusRows = 0, statusTop = false;
    for (const row of raw.split('\n')) {
      const f = row.split('\t');
      if (!/^%\d+$/.test(f[0])) throw new Error('TMUX_CONTROL_LAYOUT_INVALID');
      const n = f.map(Number);
      if (![1, 2, 3, 4, 6, 7, 14, 15].every(i => Number.isSafeInteger(n[i]) && n[i] >= 0)
        || n[3] < 1 || n[4] < 1 || n[14] > 1000 || n[15] > 1000) throw new Error('TMUX_CONTROL_LAYOUT_INVALID');
      statusRows = f[16] === 'on' ? 1 : f[16] === 'off' ? 0 : Number(f[16]);
      if (!Number.isSafeInteger(statusRows) || statusRows < 0 || statusRows > 5) throw new Error('TMUX_CONTROL_LAYOUT_INVALID');
      statusTop = f[17] === 'top'; this.cols = n[14]; this.rows = n[15] + statusRows;
      panes.push({ id: f[0], left: n[1], top: n[2], width: n[3], height: n[4], active: f[5] === '1',
        x: f[9] === '1' ? Number(f[18]) || 0 : n[6], y: f[9] === '1' ? Number(f[19]) || 0 : n[7],
        cursor: f[8] === '1', inMode: f[9] === '1', scroll: Number(f[10]) || 0, history: Number(f[23]) || 0,
        mouse: f[11] === '1', mouseMode: f[20] === '1' ? 1003 : f[21] === '1' ? 1002 : 1000,
        alternate: f[22] === '1', applicationCursor: f[12] === '1', paste: f[13] === '1', lines: [] });
    }
    // The same persistent connection performs captures; no per-frame fork.
    for (const pane of panes) {
      let capture: string;
      if (pane.inMode && this.copyCapture) {
        try { capture = await this.control.command(['capture-pane', '-p', '-e', '-C', '-N', '-M', '-t', pane.id]); }
        catch { this.copyCapture = false; capture = await this.capture(pane); }
      } else capture = await this.capture(pane);
      pane.lines = capture.split('\n').map(line => decodeTmuxBytes(line).toString('utf8'));
    }
    if (this.windowsDirty) {
      this.windowsDirty = false;
      this.windows = safeText((await this.control.command(['list-windows', '-t', this.target, '-F', '#{window_index}:#{window_name}#{?window_active,*,}'])).replace(/\n/g, ' '));
    }
    if (this.target !== target) { this.invalidate(); return; }
    const previousPanes = this.panes;
    this.panes = panes;
    const next = new Map<string, string>();
    const position = (x: number, y: number) => `\x1b[${y + 1};${x + 1}H`;
    const offset = statusTop ? statusRows : 0;
    this.statusOffset = offset;
    const put = (key: string, value: string) => next.set(key, value);
    for (const pane of panes) {
      for (let row = 0; row < pane.height; row++) put(`${pane.id}:${row}`,
        `${position(pane.left, pane.top + row + offset)}\x1b[0m\x1b[${pane.width}X${pane.lines[row] ?? ''}\x1b[0m`);
      if (pane.left > 0) for (let row = 0; row < pane.height; row++) put(`v:${pane.left}:${pane.top + row}`,
        `${position(pane.left - 1, pane.top + row + offset)}\x1b[0m│`);
      if (pane.top > 0) put(`h:${pane.left}:${pane.top}`, `${position(pane.left, pane.top - 1 + offset)}\x1b[0m${'─'.repeat(pane.width)}`);
    }
    for (let row = 0; row < statusRows; row++) put(`status:${row}`,
      `${position(0, statusTop ? row : this.rows - statusRows + row)}\x1b[0;7m${(row === 0 ? this.windows : '').slice(0, this.cols).padEnd(this.cols)}\x1b[0m`);
    if (this.prompt) put('prompt', `${position(0, this.rows - 1)}\x1b[0m${' '.repeat(this.cols)}${position(0, this.rows - 1)}\x1b[7m${this.promptLabel().slice(-this.cols)}\x1b[0m`);
    const layoutKey = JSON.stringify([this.cols, this.rows, statusTop, !!this.prompt, panes.map(p => [p.id, p.left, p.top, p.width, p.height])]);
    const active = panes.find(pane => pane.active);
    const end = `${this.prompt ? position(Math.min(this.cols - 1, this.promptLabel().length), this.rows - 1) : active ? position(active.left + active.x, active.top + active.y + offset) : ''}\x1b[?7h`
      + `\x1b[?1${active?.applicationCursor ? 'h' : 'l'}\x1b[?2004${active?.paste ? 'h' : 'l'}`
      + `\x1b[?1000;1002;1003l\x1b[?${active?.mouseMode ?? 1000}h\x1b[?1006h\x1b[?25${this.prompt || active?.cursor ? 'h' : 'l'}\x1b[?2026l`;
    const start = '\x1b[?2026h\x1b[?25l\x1b[?7l';
    this.screen = start + '\x1b[H\x1b[2J' + [...next.values()].join('') + end;
    const full = this.layoutKey !== layoutKey;
    const shifted = new Map<string, number>();
    let scrolling = '';
    if (!full) for (const pane of panes) {
      const before = previousPanes.find(p => p.id === pane.id);
      // Native terminal scrolling is safe only for full-width panes. Narrow
      // splits keep their row diffs so a scroll cannot move a sibling's cells.
      if (!before || pane.left !== 0 || pane.width !== this.cols || pane.top !== before.top
        || pane.height !== before.height || pane.width !== before.width) continue;
      for (let distance = 1; distance <= Math.min(20, pane.height - 3); distance++) {
        let matches = 0, meaningful = 0;
        for (let row = 0; row < pane.height - distance; row++) {
          if (pane.lines[row] === before.lines[row + distance]) {
            matches++; if (pane.lines[row]?.trim()) meaningful++;
          }
        }
        if (meaningful >= 3 && matches >= Math.max(3, (pane.height - distance - 2) * .8)) {
          shifted.set(pane.id, distance);
          scrolling += `\x1b[${pane.top + offset + 1};${pane.top + offset + pane.height}r\x1b[${distance}S\x1b[r`;
          break;
        }
      }
    }
    const changed = [...next].filter(([key, value]) => {
      if (full) return true;
      const split = key.lastIndexOf(':'), id = key.slice(0, split), row = Number(key.slice(split + 1));
      const distance = shifted.get(id);
      if (distance) {
        const pane = panes.find(p => p.id === id)!, before = previousPanes.find(p => p.id === id)!;
        return row + distance >= pane.height || pane.lines[row] !== before.lines[row + distance];
      }
      return this.previous.get(key) !== value;
    }).map(([, value]) => value).join('');
    this.previous = next; this.layoutKey = layoutKey;
    this.renderRetries = 0;
    const sizeChanged = this.renderedCols > 0 && (this.renderedCols !== this.cols || this.renderedRows !== this.rows);
    this.renderedCols = this.cols;
    this.renderedRows = this.rows;
    for (const handler of this.displays) handler(start + (full ? '\x1b[H\x1b[2J' : '') + scrolling + changed + end);
    if (sizeChanged && this.managedResizeDepth === 0) {
      for (const handler of this.sizeChanges) handler({ cols: this.cols, rows: this.rows });
    }
  }

  private capture(pane: Pane): Promise<string> {
    return this.control.command(['capture-pane', '-p', '-e', '-C', '-N', '-t', pane.id,
      ...(pane.inMode ? ['-S', String(-pane.scroll), '-E', String(pane.height - pane.scroll - 1)] : [])]);
  }

  private promptLabel(): string {
    const prompt = this.prompt!;
    return `${prompt.failed ? '! ' : ''}${prompt.kind === 'command' ? ':' : prompt.kind === 'window' ? 'Rename window: ' : 'Rename session: '}${safeText(prompt.text)}`;
  }

  private async promptKey(key: string): Promise<void> {
    const prompt = this.prompt!;
    if (key === 'Escape' || key === 'C-c') this.prompt = undefined;
    else if (key === 'BSpace') prompt.text = [...prompt.text].slice(0, -1).join('');
    else if (key === 'C-u') prompt.text = '';
    else if (key === 'C-w') prompt.text = prompt.text.replace(/\S+\s*$/, '');
    else if (key === 'Enter') {
      try {
        if (prompt.text.trim()) {
          if (prompt.kind === 'command') await this.control.commandLine(prompt.text);
          else await this.control.command([prompt.kind === 'window' ? 'rename-window' : 'rename-session', '-t',
            prompt.kind === 'window' ? this.paneTarget : this.target, prompt.text]);
        }
        this.prompt = undefined;
      } catch { prompt.failed = true; }
    } else if ([...key].length === 1 && prompt.text.length < 8192) { prompt.text += key; prompt.failed = false; }
    this.invalidate();
  }

  private isRecoverableCommandError(error: unknown): boolean {
    if (this.stopped || this.control.closed) return false;
    const message = error instanceof Error ? error.message : String(error);
    return message === 'TMUX_CONTROL_COMMAND_FAILED' || message === 'TMUX_CONTROL_QUEUE_FULL';
  }

  private async runRecoverable(args: string[]): Promise<boolean> {
    try {
      await this.control.command(args);
      return true;
    } catch (error) {
      if (this.isRecoverableCommandError(error)) {
        this.invalidate();
        return false;
      }
      throw error;
    }
  }

  private scheduleRenderRetry(): void {
    if (this.stopped || this.control.closed) return;
    if (this.renderRetries >= 5) { this.kill(); return; }
    this.renderRetries += 1;
    const delay = Math.min(50 * (2 ** (this.renderRetries - 1)), 800);
    this.dirty = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh().catch(error => {
        if (this.isRecoverableCommandError(error)) { this.scheduleRenderRetry(); return; }
        this.kill();
      });
    }, delay);
    this.timer.unref();
  }

  private async sendMouseBatch(events: number[][]): Promise<void> {
    let i = 0;
    while (i < events.length) {
      const [button, x, rawY, release] = events[i];
      const y = rawY - this.statusOffset;
      const pane = this.panes.find(p => x > p.left && x <= p.left + p.width && y > p.top && y <= p.top + p.height);
      if (!pane) { i++; continue; }
      if (!pane.active && !(button & 32) && !(button & 64) && !release) {
        await this.runRecoverable(['select-pane', '-t', pane.id]);
      }
      if (pane.mouse && !pane.inMode) {
        const chunks: Buffer[] = [];
        while (i < events.length) {
          const [b, ex, erawY, erel] = events[i];
          const ey = erawY - this.statusOffset;
          if (!(ex > pane.left && ex <= pane.left + pane.width && ey > pane.top && ey <= pane.top + pane.height)) break;
          chunks.push(Buffer.from(`\x1b[<${b};${ex - pane.left};${ey - pane.top}${erel ? 'm' : 'M'}`));
          i++;
        }
        const bytes = Buffer.concat(chunks);
        for (let at = 0; at < bytes.length; at += 1024) {
          await this.runRecoverable([
            'send-keys', '-H', '-t', pane.id,
            ...Array.from(bytes.subarray(at, at + 1024), byte => byte.toString(16).padStart(2, '0')),
          ]);
        }
        continue;
      }
      if (button & 64) {
        const down = Boolean(button & 1);
        let ticks = 0;
        while (i < events.length) {
          const [b, ex, erawY, erel] = events[i];
          const ey = erawY - this.statusOffset;
          if (!(b & 64) || Boolean(b & 1) !== down) break;
          if (!(ex > pane.left && ex <= pane.left + pane.width && ey > pane.top && ey <= pane.top + pane.height)) break;
          if (!erel) ticks++;
          i++;
        }
        if (ticks === 0) continue;
        const lines = Math.min(ticks * 3, 1000);
        if (pane.alternate && !pane.inMode) {
          await this.runRecoverable(['send-keys', '-t', pane.id, '-N', String(lines), down ? 'Down' : 'Up']);
          continue;
        }
        if (!down) {
          if (!pane.inMode) {
            if (pane.history <= 0) continue;
            if (!(await this.runRecoverable(['copy-mode', '-e', '-t', pane.id]))) continue;
            pane.inMode = true;
          }
          if (!(await this.runRecoverable(['send-keys', '-X', '-t', pane.id, '-N', String(lines), 'scroll-up']))) {
            pane.inMode = false;
          }
        } else if (pane.inMode) {
          // copy-mode -e exits automatically at the bottom; trailing wheel-down
          // ticks in the same swipe burst may hit "not in a mode" and recover.
          if (!(await this.runRecoverable(['send-keys', '-X', '-t', pane.id, '-N', String(lines), 'scroll-down']))) {
            pane.inMode = false;
          }
        }
        continue;
      }
      i++;
    }
  }
}
