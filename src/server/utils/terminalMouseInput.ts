/** Track the live PTY's mouse modes, rather than a browser's replayed modes.
 * A report already in flight when a TUI exits must not become shell input.
 */
export class TerminalMouseInput {
  private state: 'text' | 'escape' | 'csi' | 'string' | 'string-escape' = 'text';
  private csi = '';
  private osc = false;
  private tracking = 0;

  observe(data: string): void {
    for (const char of data) {
      if (this.state === 'string' || this.state === 'string-escape') {
        if (char === '\x9c' || char === '\x18' || char === '\x1a'
          || (this.osc && char === '\x07') || (this.state === 'string-escape' && char === '\\')) this.state = 'text';
        else this.state = char === '\x1b' ? 'string-escape' : 'string';
        continue;
      }
      if (char === '\x1b') { this.state = 'escape'; continue; }
      if (char === '\x9b' || (this.state === 'escape' && char === '[')) {
        this.state = 'csi'; this.csi = ''; continue;
      }
      if ('\x90\x98\x9d\x9e\x9f'.includes(char) || (this.state === 'escape' && 'P]X^_'.includes(char))) {
        this.osc = char === '\x9d' || char === ']'; this.state = 'string'; continue;
      }
      if (this.state === 'csi') {
        if (char >= '@' && char <= '~') {
          if ((char === 'h' || char === 'l') && /^\?[\d;]+$/.test(this.csi)) {
            for (const mode of this.csi.slice(1).split(';').map(Number)) {
              if (![9, 1000, 1002, 1003].includes(mode)) continue;
              if (char === 'h') this.tracking = mode;
              else this.tracking = 0;
            }
          }
          this.state = 'text';
        } else if (char >= ' ' && char <= '?' && this.csi.length < 256) this.csi += char;
        else this.state = 'text';
      } else {
        if (this.state === 'escape' && char === 'c') this.tracking = 0;
        this.state = 'text';
      }
    }
  }

  filter(data: string): string {
    // Only whole report records are eligible. Never rewrite a paste or key.
    if (!/^(?:\x1b\[<[\d]+;[\d]+;[\d]+[mM])+$/.test(data)) return data;
    return data.replace(/\x1b\[<(\d+);\d+;\d+[mM]/g, (report, code: string) => {
      if (!this.tracking) return '';
      const button = Number(code);
      if (button & 32) {
        if (this.tracking !== 1003 && (this.tracking !== 1002 || (button & 3) === 3)) return '';
      }
      return report;
    });
  }
}
