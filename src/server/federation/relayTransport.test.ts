import { expect, it } from 'vitest';
import { RelayTransport } from './relayTransport.js';
import { RelaySocket } from '../../lib/federation/relaySocket.js';
import { RELAY_MAX_BUFFERED_BYTES, RELAY_MAX_FRAME_BYTES } from './streamLimits.js';

class Wire extends EventTarget {
  readyState = 1;
  bufferedAmount = 0;
  binaryType = 'arraybuffer';
  sent: Record<string, any>[] = [];
  sentBinary: Uint8Array[] = [];
  send(data: string | Uint8Array) {
    if (typeof data === 'string') this.sent.push(JSON.parse(data));
    else this.sentBinary.push(new Uint8Array(data));
  }
  close() { this.readyState = 3; this.dispatchEvent(Object.assign(new Event('close'), { code: 1000 })); }
  receive(frame: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) })); }
  receiveBinary(bytes: Uint8Array) { this.dispatchEvent(new MessageEvent('message', { data: bytes.slice().buffer })); }
}

it.each([RelayTransport, RelaySocket])('%s applies the same relay state, access failures and byte budgets', Transport => {
  const wire = new Wire();
  const socket = new Transport('wss://b.example/api/federation/relay', 'A', () => wire, { entryServiceId: 'B', entryUrl: 'https://b.example' });
  const states: string[] = [], output: ArrayBuffer[] = [];
  socket.addEventListener('open', () => states.push('open'));
  socket.addEventListener('message', event => output.push((event as MessageEvent).data));
  wire.receive({ type: 'ready' });
  expect(wire.sent).toMatchObject([{ type: 'open', serviceId: 'A' }]);
  const streamId = wire.sent[0].streamId;
  wire.receive({ type: 'opened', streamId });
  wire.receive({ type: 'data', streamId, encoding: 'base64', payload: 'cHJpdmF0ZQ==' });
  expect(states).toEqual(['open']); expect(new TextDecoder().decode(output[0])).toBe('private');
  socket.send(new TextEncoder().encode('ciphertext'));
  expect(wire.sent.at(-1)).toMatchObject({ type: 'data', streamId, encoding: 'base64' });
  const sends = wire.sent.length;
  wire.receive({ type: 'close', streamId, code: 'RELAY_AUTHORIZATION_REQUIRED' });
  expect(socket.transportFailure).toMatchObject({ code: 'RELAY_AUTHORIZATION_REQUIRED', context: { targetServiceId: 'A', entryServiceId: 'B' } });
  expect(socket.readyState).toBe(3);
  wire.receive({ type: 'opened', streamId });
  expect(() => socket.send(new Uint8Array(1))).toThrow(); expect(wire.sent).toHaveLength(sends);

  for (const frame of [{ type: 'ready' }, { type: 'data', encoding: 'base64', payload: '*invalid*' }]) {
    const bad = new Wire(), client = new Transport('wss://b.example/api/federation/relay', 'A', () => bad);
    bad.receive({ type: 'ready' });
    bad.receive({ ...frame, streamId: bad.sent[0].streamId });
    expect(client.readyState).toBe(3);
  }
  const congested = new Wire(), limited = new Transport('wss://b.example/api/federation/relay', 'A', () => congested);
  congested.receive({ type: 'ready' }); congested.receive({ type: 'opened', streamId: congested.sent[0].streamId });
  congested.bufferedAmount = RELAY_MAX_BUFFERED_BYTES;
  expect(() => limited.send(new Uint8Array(1))).toThrow(); expect(limited.readyState).toBe(3);
  const oversized = new Wire(), bounded = new Transport('wss://b.example/api/federation/relay', 'A', () => oversized);
  oversized.receive({ type: 'ready' }); oversized.receive({ type: 'opened', streamId: oversized.sent[0].streamId });
  expect(() => bounded.send(new Uint8Array(RELAY_MAX_FRAME_BYTES))).toThrow(); expect(bounded.readyState).toBe(3);
  expect(() => new Transport('wss://b.example/api/federation/relay', 'B', () => new Wire(), { entryServiceId: 'B' })).toThrow();
});

it.each([RelayTransport, RelaySocket])('%s negotiates binary relay frames and rejects invalid binary frames', Transport => {
  const wire = new Wire();
  const socket = new Transport('wss://b.example/api/federation/relay', 'A', () => wire, { entryServiceId: 'B', entryUrl: 'https://b.example' });
  const output: ArrayBuffer[] = [];
  socket.addEventListener('message', event => output.push((event as MessageEvent).data));
  wire.receive({ type: 'ready' });
  expect(wire.sent[0]).toMatchObject({ type: 'open', serviceId: 'A', binaryFrames: true });
  const streamId = wire.sent[0].streamId as string;
  wire.receive({ type: 'opened', streamId, binaryFrames: true });

  const idBytes = new TextEncoder().encode(streamId);
  const incomingPayload = new Uint8Array([0, 1, 2, 255]);
  const incomingFrame = new Uint8Array(2 + idBytes.length + incomingPayload.length);
  incomingFrame[0] = 0x01;
  incomingFrame[1] = idBytes.length;
  incomingFrame.set(idBytes, 2);
  incomingFrame.set(incomingPayload, 2 + idBytes.length);
  wire.receiveBinary(incomingFrame);
  expect([...new Uint8Array(output[0])]).toEqual([0, 1, 2, 255]);

  const outgoingPayload = new Uint8Array([9, 8, 7, 6]);
  socket.send(outgoingPayload);
  expect(wire.sentBinary).toHaveLength(1);
  expect(wire.sentBinary[0][0]).toBe(0x01);
  expect(wire.sentBinary[0][1]).toBe(idBytes.length);
  expect([...wire.sentBinary[0].subarray(2 + idBytes.length)]).toEqual([9, 8, 7, 6]);

  // Malformed binary tag closes the transport.
  const bad = new Wire(), client = new Transport('wss://b.example/api/federation/relay', 'A', () => bad);
  bad.receive({ type: 'ready' });
  bad.receive({ type: 'opened', streamId: bad.sent[0].streamId, binaryFrames: true });
  bad.receiveBinary(new Uint8Array([0x02, 1, 65]));
  expect(client.readyState).toBe(3);
});
