// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { TmuxDisplayGeometry } from './tmuxDisplayGeometry.js';
import type { TerminalClientAttachment } from './terminalClientAttachment.js';

function fixture(measured = true) {
  let clients = '1 /dev/observer ignore-size\n';
  const order: string[] = [];
  const observer = { cols: 80, rows: 24, ptyProcess: { pid: 1, resize: vi.fn(() => { order.push('observer'); }) } };
  const display = { pid: 2, attached: true, resize: vi.fn(() => { order.push('display'); return true; }) };
  let externalSize: { cols: number; rows: number } | undefined;
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'list-clients') return clients;
    if (args[0] === 'display-message') { const size = externalSize ?? observer; return `${size.cols} ${size.rows} off`; }
    order.push('ownership'); return '';
  });
  const geometry = new TmuxDisplayGeometry(observer, run, 'work', () => new Set([2]), measured ? { cols: 120, rows: 40 } : undefined);
  return { geometry, observer, display: display as unknown as TerminalClientAttachment, run, order,
    clients: (value: string) => { clients = value; }, serverSize: (value: typeof externalSize) => { externalSize = value; } };
}

it('prepares a replacement display at measured size before any output is attached', async () => {
  const f = fixture();
  await f.geometry.prepareAttach({ cols: 120, rows: 40 }, true);
  expect(f.observer).toMatchObject({ cols: 120, rows: 40 });
  expect(f.observer.ptyProcess.resize).toHaveBeenCalledExactlyOnceWith(120, 40);
});

it('cannot overwrite another display owner or elect an unmeasured background viewer', async () => {
  const owned = fixture(); owned.clients('1 /dev/observer ignore-size\n2 /dev/display attached\n');
  await owned.geometry.prepareAttach({ cols: 120, rows: 40 }, true);
  expect(owned.observer.cols).toBe(80);
  const passive = fixture(false);
  await passive.geometry.prepareAttach({ cols: 120, rows: 40 }, true);
  expect(passive.observer.cols).toBe(80);
});

it('resizes display and fallback together but never redraws an unchanged grid', async () => {
  const f = fixture(); f.clients('1 /dev/observer ignore-size\n2 /dev/display ignore-size\n');
  expect(await f.geometry.resize(f.display, { cols: 120, rows: 40 }, true)).toMatchObject({ ok: true, redraw: false });
  f.order.length = 0;
  expect(await f.geometry.resize(f.display, { cols: 140, rows: 45 }, true)).toEqual({ ok: true, cols: 140, rows: 45, redraw: false, changed: true });
  expect(f.order).toEqual(['ownership', 'display', 'observer']);
  expect(f.observer).toMatchObject({ cols: 140, rows: 45 });
  f.order.length = 0;
  expect(await f.geometry.resize(f.display, { cols: 140, rows: 45 }, true)).toMatchObject({ redraw: false, changed: false });
  expect(f.order).toEqual([]);
});

it('checks the live tmux window before suppressing a same-display resize after another client took over', async () => {
  const f = fixture();
  f.clients('1 /dev/observer ignore-size\n2 /dev/display ignore-size\n');
  f.serverSize({ cols: 60, rows: 20 });
  expect(await f.geometry.readServerSize()).toEqual({ cols: 60, rows: 20 });
  expect(await f.geometry.resize(f.display, { cols: 120, rows: 40 }, true)).toMatchObject({ ok: true, changed: true });
  expect(f.order).toContain('ownership');
  expect(f.display.resize).not.toHaveBeenCalled();
});

it('does not retain failed or invalid display resizes as real geometry', async () => {
  const f = fixture();
  vi.mocked(f.display.resize).mockReturnValue(false);
  expect(await f.geometry.resize(f.display, { cols: 140, rows: 45 }, false)).toMatchObject({ ok: false, cols: 120, rows: 40 });
  expect(await f.geometry.resize(f.display, { cols: NaN, rows: 45 }, false)).toMatchObject({ ok: false });
  expect(f.observer.ptyProcess.resize).not.toHaveBeenCalled();
});

it('updates observer and reports change when attaching a measured control display', async () => {
  const observer = { cols: 146, rows: 43, ptyProcess: { pid: 1, resize: vi.fn(), resizeAsync: vi.fn(async () => {}) } };
  let server = { cols: 146, rows: 43 };
  const run = vi.fn(async () => `${server.cols} ${server.rows} off`);
  const geometry = new TmuxDisplayGeometry(observer, run, 'work', () => new Set(), { cols: 57, rows: 38 });
  const fakeDisplay = { pid: 1, onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
  const createDisplay = vi.fn(async (cols?: number, rows?: number) => {
    if (cols && rows) server = { cols, rows };
    return fakeDisplay;
  });
  const result = await geometry.attach(createDisplay);
  expect(createDisplay).toHaveBeenCalledExactlyOnceWith(57, 38);
  expect(result).toMatchObject({ cols: 57, rows: 38, changed: true });
  expect(observer).toMatchObject({ cols: 57, rows: 38 });
});

it('attaches an unmeasured viewer passively without resizing tmux from stale observer geometry', async () => {
  const observer = { cols: 57, rows: 38, ptyProcess: { pid: 1, resize: vi.fn(), resizeAsync: vi.fn(async () => {}) } };
  let server = { cols: 146, rows: 43 };
  const run = vi.fn(async () => `${server.cols} ${server.rows} off`);
  const geometry = new TmuxDisplayGeometry(observer, run, 'work', () => new Set(), undefined);
  const fakeDisplay = { pid: 1, onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
  const createDisplay = vi.fn(async (cols?: number, rows?: number) => {
    if (cols && rows) server = { cols, rows };
    return fakeDisplay;
  });
  const result = await geometry.attach(createDisplay);
  expect(createDisplay).toHaveBeenCalledExactlyOnceWith();
  expect(result).toMatchObject({ cols: 146, rows: 43, changed: false });
  expect(server).toEqual({ cols: 146, rows: 43 });
  expect(observer).toMatchObject({ cols: 146, rows: 43 });
});

it('uses the post-resize server dimensions for control-mode resizes and marks geometry measured', async () => {
  const observer = { cols: 57, rows: 38, ptyProcess: { pid: 1, resize: vi.fn(), resizeAsync: vi.fn(async (cols: number, rows: number) => { server = { cols, rows }; }) } };
  let server = { cols: 57, rows: 38 };
  const run = vi.fn(async () => `${server.cols} ${server.rows} off`);
  const display = { pid: 1, attached: true, resize: vi.fn(() => true) } as unknown as TerminalClientAttachment;
  const geometry = new TmuxDisplayGeometry(observer, run, 'work', () => new Set(), undefined);
  expect(geometry.attachSize).toBeUndefined();
  const result = await geometry.resize(display, { cols: 146, rows: 43 }, true);
  expect(result).toEqual({ ok: true, cols: 146, rows: 43, redraw: false, changed: true });
  expect(observer).toMatchObject({ cols: 146, rows: 43 });
  expect(geometry.attachSize).toEqual({ cols: 146, rows: 43 });
});
