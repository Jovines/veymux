import { expect, it } from 'vitest';
import { freezeJsonPayload, IncrementalJson } from './incrementalJson.js';
it('matches JSON encoding and byte sizes while detecting mutable nested changes', () => {
  const encoder = new IncrementalJson();
  const value = { text: '中文😀\n"\\', nested: { revision: 1 }, list: [null, true, undefined], optional: undefined };
  for (let n = 0; n < 3; n++) {
    value.nested.revision = n;
    const expected = JSON.stringify(value), result = encoder.encode(value);
    expect(result.json).toBe(expected); expect(result.bytes).toBe(Buffer.byteLength(expected));
  }
});
it('reuses immutable payload tokens and still records top-level delivery changes', () => {
  const encoder = new IncrementalJson(), payload = { body: 'x'.repeat(10000), values: [1,2] };
  freezeJsonPayload(payload);
  const message = { id: 'id', metadata: payload, status: 'pending' };
  const first = encoder.encode(message, false, true);
  expect(encoder.encode(message, false, true)).toBe(first);
  message.status = 'delivered'; const second = encoder.encode(message, false, true);
  expect(second.json).toBe(JSON.stringify(message)); expect(second).not.toBe(first);
  expect(Object.isFrozen(payload.values)).toBe(true);
});
