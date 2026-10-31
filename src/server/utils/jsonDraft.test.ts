import { expect, it } from 'vitest';
import { jsonDraft } from './jsonDraft.js';
it('copies changed paths while retaining unrelated large records and rollback safety', () => {
  const base = { tasks: [{ id: 'a', events: [{ content: 'old' }] }, { id: 'b', events: [{ content: 'x'.repeat(10000) }] }], requests: { previous: 1 } };
  const draft = jsonDraft(base);
  draft.value.tasks[0].events[0].content = 'new'; draft.value.requests.previous = 2;
  const output = draft.unwrap(draft.value.tasks[0]);
  const next = draft.finish();
  expect(base.tasks[0].events[0].content).toBe('old'); expect(base.requests.previous).toBe(1);
  expect(next.tasks[0].events[0].content).toBe('new'); expect(next.tasks[1]).toBe(base.tasks[1]);
  expect(structuredClone(output)).toEqual(next.tasks[0]);
});
it('handles array push, filtering, sorting, spreads, deletes and newly assigned containers', () => {
  const base = { items: [{ id: 'a', n: 1 }, { id: 'b', n: 2 }], keys: { a: true, b: true } };
  const draft = jsonDraft(base);
  const found = draft.value.items.find(item => item.id === 'b')!; found.n = 3;
  draft.value.items = draft.value.items.filter(item => item.id !== 'a');
  draft.value.items.push({ id: 'c', n: 4 }); draft.value.items.sort((a,b) => b.n-a.n);
  delete (draft.value.keys as Partial<typeof base.keys>).a;
  const output = draft.unwrap({ entry: found });
  const next = draft.finish();
  expect(structuredClone(next)).toEqual({ items: [{ id: 'c', n: 4 }, { id: 'b', n: 3 }], keys: { b: true } });
  expect(base).toEqual({ items: [{ id: 'a', n: 1 }, { id: 'b', n: 2 }], keys: { a: true, b: true } });
  expect(structuredClone(output)).toEqual({ entry: { id: 'b', n: 3 } });
});

it('unwraps drafts retained in an assigned array even when that array is only read afterwards', () => {
  const base = { items: [{ id: 'a', n: 1 }, { id: 'b', n: 2 }] };
  const draft = jsonDraft(base);
  draft.value.items = draft.value.items.filter(item => item.id !== 'a');
  const item = draft.value.items.find(item => item.id === 'b')!;
  item.n = 3;
  expect(structuredClone(draft.finish())).toEqual({ items: [{ id: 'b', n: 3 }] });
  expect(base.items[1].n).toBe(2);
});
