import { spySqliteCommits } from '../../../tests/helpers/sqliteCommits.js';
import { readStoredFixture, storedFixturePath } from '../../../tests/helpers/storedState.js';
// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IntegrationStore, type IntegrationPolicy, type IntegrationStorageOptions } from './integrationStore.js';

let directory: string;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-persistence-')); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });
function setup(retention = 10000, options: IntegrationStorageOptions = {}) {
  const file = path.join(directory, 'events.json'), store = new IntegrationStore(file, retention, options);
  const policy: IntegrationPolicy = { id: 'bridge', groupId: 'group', permissions: ['events.read'], launchProfiles: [] };
  const issued = store.provision(policy), p = store.authenticate('bridge', issued.token);
  const fact = (n: number, group = 'group') => ({ sourceKey: `source-${group}-${n}`, sourceVersion: '1',
    event: { group_id: group, kind: 'message.reply', created_at: n, payload: { text: `event-${n}` } } });
  return { file, store, p, fact, issued, policy };
}

it('does no clone, serialization, write, or fsync for a duplicate durable ACK, but validates it first', () => {
  const f = setup(); f.store.page(f.p, 'inbox'); f.store.append([f.fact(1)]);
  const event = f.store.page(f.p, 'inbox').events[0]!;
  f.store.ack(f.p, 'inbox', event.cursor);
  const clone = vi.spyOn(globalThis, 'structuredClone'), stringify = vi.spyOn(JSON, 'stringify'), write = spySqliteCommits(), fsync = spySqliteCommits();
  f.store.ack(f.p, 'inbox', event.cursor);
  expect(clone).not.toHaveBeenCalled(); expect(stringify).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled(); expect(fsync).not.toHaveBeenCalled();
  expect(() => f.store.ack(f.p, 'new-consumer', event.cursor)).toThrow(expect.objectContaining({ code: 'EVENT_CONSUMER_NOT_STARTED' }));
  f.store.append([f.fact(2)]); const second = f.store.page(f.p, 'inbox').events[0]!; f.store.ack(f.p, 'inbox', second.cursor);
  expect(() => f.store.ack(f.p, 'inbox', event.cursor)).toThrow(expect.objectContaining({ code: 'EVENT_ACK_REWIND' }));
  f.store.revoke('bridge');
  expect(() => f.store.ack(f.p, 'inbox', second.cursor)).toThrow(expect.objectContaining({ code: 'INTEGRATION_REVOKED' }));
});

it('keeps existing encoded events immutable across caller mutations, ACK, policy update and restart', () => {
  const f = setup();
  const update = f.fact(1); f.store.append([update]); f.store.page(f.p, 'inbox');
  const first = f.store.page(f.p, 'inbox').events[0]!;
  update.event.payload.text = 'Mutated input'; (first.payload as { text: string }).text = 'Mutated response';
  f.store.ack(f.p, 'inbox', first.cursor);
  f.store.update({ ...f.policy, launchProfiles: [] });
  const restarted = new IntegrationStore(f.file);
  expect(restarted.page(f.p, 'inbox').events).toEqual([]);
  expect(restarted.page(f.p, 'audit').events[0]!.payload).toEqual({ text: 'event-1' });
});

it('does not re-encode old event payloads or clone the journal for new ACKs and events', () => {
  const f = setup(); f.store.page(f.p, 'inbox'); f.store.append([f.fact(1)]);
  const first = f.store.page(f.p, 'inbox').events[0]!;
  const stringify = vi.spyOn(JSON, 'stringify'), clone = vi.spyOn(globalThis, 'structuredClone');
  f.store.ack(f.p, 'inbox', first.cursor);
  expect(clone).not.toHaveBeenCalled();
  expect(stringify.mock.calls.some(([value]) => value && typeof value === 'object' && 'event_id' in value)).toBe(false);
  stringify.mockClear(); clone.mockClear();
  f.store.append([f.fact(2)]);
  expect(clone).toHaveBeenCalledTimes(1);
  expect(clone.mock.calls[0]![0]).toMatchObject({ kind: 'message.reply' });
  const encodedEvents = stringify.mock.calls.map(([value]) => value).filter(value => value && typeof value === 'object' && 'event_id' in value);
  expect(encodedEvents).toHaveLength(1); expect(encodedEvents[0]).toMatchObject({ payload: { text: 'event-2' } });
  const doc = readStoredFixture(f.file);
  expect(new IntegrationStore(f.file).page(f.p, 'audit').events.map(event => event.sequence)).toEqual([1, 2]);
  expect(doc.consumers['bridge:group:inbox']).toBe(1);
});

it('keeps ACK progress and indexed events unchanged when fsync fails, then retries durably', () => {
  const f = setup(); f.store.page(f.p, 'inbox'); f.store.append([f.fact(1)]);
  const first = f.store.page(f.p, 'inbox').events[0]!;
  spySqliteCommits().mockImplementationOnce(() => { throw new Error('disk unavailable'); });
  expect(() => f.store.ack(f.p, 'inbox', first.cursor)).toThrow('disk unavailable');
  expect(f.store.page(f.p, 'inbox').events).toEqual([first]);
  f.store.ack(f.p, 'inbox', first.cursor);
  const second = f.fact(2);
  spySqliteCommits().mockImplementationOnce(() => { throw new Error('disk unavailable'); });
  expect(() => f.store.append([second])).toThrow('disk unavailable');
  expect(f.store.page(f.p, 'inbox').events).toEqual([]);
  f.store.append([second]);
  const restarted = new IntegrationStore(f.file);
  expect(restarted.page(f.p, 'inbox').events).toMatchObject([{ sequence: 2, payload: { text: 'event-2' } }]);
});

it('protects a slow consumer beyond the count target and indexes other groups separately', () => {
  const f = setup(2); f.store.page(f.p, 'slow');
  f.store.append([f.fact(1), f.fact(1, 'other'), f.fact(2), f.fact(2, 'other'), f.fact(3)]);
  expect(f.store.page(f.p, 'slow').events.map(event => event.sequence)).toEqual([1, 2, 3]);
  const events = f.store.page(f.p, 'new').events;
  expect(events.map(event => event.sequence)).toEqual([1, 2, 3]);
  f.store.ack(f.p, 'new', events[0]!.cursor);
  expect(f.store.page(f.p, 'new').events.map(event => event.sequence)).toEqual([2, 3]);
  expect(f.store.ack(f.p, 'slow', events[1]!.cursor).ack_semantics).toBe('durable_received');
});

it('checks the configured capacity against exact UTF-8 segment bytes before persistence', () => {
  const f = setup(10000, { maxBytes: 4096 });
  const update = f.fact(1); update.event.payload.text = '汉'.repeat(1400);
  const write = vi.spyOn(fs, 'writevSync');
  expect(() => f.store.append([update])).toThrow(expect.objectContaining({ code: 'EVENT_STORAGE_FULL' }));
  expect(write).not.toHaveBeenCalled();
  expect(f.store.page(f.p, 'new').events).toEqual([]);
});

it('preserves Unicode across SQLite commits and keeps a failed event transaction uncommitted', () => {
  const f=setup(); f.store.page(f.p,'inbox'); const update=f.fact(1);
  update.event.payload.text='消息，含有不同长度的字节。'.repeat(10); f.store.append([update]);
  expect(new IntegrationStore(f.file).page(f.p,'inbox').events[0]!.payload).toEqual(update.event.payload);
  const before=readStoredFixture(f.file);
  const fault=spySqliteCommits().mockImplementationOnce(()=>{throw new Error('disk full during commit');});
  expect(()=>f.store.append([f.fact(2)])).toThrow('disk full during commit');
  expect(readStoredFixture(f.file)).toEqual(before); fault.mockRestore(); f.store.append([f.fact(2)]);
  expect(new IntegrationStore(f.file).page(f.p,'inbox').events.map(event=>event.sequence)).toEqual([1,2]);
  expect(fs.statSync(storedFixturePath(f.file)).mode & 0o777).toBe(0o600);
});

it('pushes the same authorized, ordered wire facts without cloning or re-encoding retained payloads', () => {
  const f = setup(); f.store.page(f.p, 'inbox'); f.store.append([f.fact(1), f.fact(2), f.fact(1, 'other')]);
  const expected = f.store.page(f.p, 'inbox');
  const clone = vi.spyOn(globalThis, 'structuredClone'), stringify = vi.spyOn(JSON, 'stringify');
  const page = f.store.streamPage(f.p, 'inbox');
  expect(clone).not.toHaveBeenCalled();
  expect(stringify.mock.calls.some(([value]) => value && typeof value === 'object' && 'event_id' in value)).toBe(false);
  expect(page.events.map(event => JSON.parse(event.line.toString('utf8')))).toEqual(expected.events.map(event => ({ type: 'event', ...event })));
  expect(page.events.map(event => event.sequence)).toEqual([1, 2]);
  page.events[0]!.line.fill(0);
  expect(JSON.parse(f.store.streamPage(f.p, 'inbox').events[0]!.line.toString('utf8')).type).toBe('event');
  f.store.revoke('bridge');
  expect(() => f.store.streamPage(f.p, 'inbox')).toThrow(expect.objectContaining({ code: 'INTEGRATION_REVOKED' }));
});
