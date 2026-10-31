import { expect, it } from 'vitest';
import { TerminalMouseInput } from './terminalMouseInput.js';

const move = '\x1b[<35;37;21M', drag = '\x1b[<32;37;21M';
const click = '\x1b[<0;37;21M\x1b[<0;37;21m', wheel = '\x1b[<64;37;21M';

it('drops delayed reports after a program disables tracking, including split output', () => {
  const output = '\x1b[?1003h\x1b[?1006h';
  for (let split = 0; split <= output.length; split++) {
    const guard = new TerminalMouseInput();
    expect(guard.filter(move + click + wheel)).toBe('');
    guard.observe(output.slice(0, split)); guard.observe(output.slice(split));
    expect(guard.filter(move + click + wheel)).toBe(move + click + wheel);
    guard.observe('\x1b[?1003'); guard.observe('l');
    expect(guard.filter(move + click + wheel)).toBe('');
  }
});

it('accepts only movement requested by the current mode and resets on RIS', () => {
  const guard = new TerminalMouseInput();
  guard.observe('\x1b[?1002h');
  expect(guard.filter(move + drag + click + wheel)).toBe(drag + click + wheel);
  guard.observe('\x1b[?1000h');
  expect(guard.filter(move + drag + click + wheel)).toBe(click + wheel);
  guard.observe('\x1b[?1003h\x1b[?1000l');
  expect(guard.filter(move)).toBe('');
  guard.observe('\x1b[?1003h');
  expect(guard.filter(move)).toBe(move);
  guard.observe('\x1bc');
  expect(guard.filter(click)).toBe('');
});

it('keeps keys and pasted literals intact and ignores modes inside control strings', () => {
  const guard = new TerminalMouseInput();
  for (const input of ['hello', '\x1b', '\x1b[A', `\x1b[200~${move}\x1b[201~`, `literal ${move}`]) expect(guard.filter(input)).toBe(input);
  for (const [start, end] of [['\x1b]', '\x07'], ['\x1bP', '\x1b\\'], ['\x9d', '\x9c']]) {
    for (const char of `${start}\x1b[?1003h${end}`) guard.observe(char);
    expect(guard.filter(move)).toBe('');
  }
});
