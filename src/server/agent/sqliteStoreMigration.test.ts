import { readStoredFixture, writeStoredFixture } from '../../../tests/helpers/storedState.js';
// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CollaborationStore } from './collaborationStore.js';
import { CollaborationTaskStore } from './collaborationTaskStore.js';
import { CollaborationDeliveryWorker } from './collaborationDeliveryWorker.js';
import { TodoStore } from '../todos/store.js';
let directory: string;
const opened: Array<{ close(): void }> = [];
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-migrate-domains-')); });
afterEach(() => { vi.restoreAllMocks(); for (const store of opened.splice(0)) store.close(); fs.rmSync(directory, { recursive: true, force: true }); });
const owner = `12D3KooW${'a'.repeat(40)}`;
const config = { agentSlug: 'fixture', command: 'fixture', cwd: '/tmp', prompt: 'Original work' };
function keep<T extends {close():void}>(store: T): T { opened.push(store); return store; }
// Build actual legacy JSON fixtures with independently seeded SQLite stores.
function seedPath(file:string):string { return fs.existsSync(file) ? file : `${file}.seed`; }
function legacyInput(file:string):Buffer {
  if (!fs.existsSync(file) && fs.existsSync(`${file}.seed.sqlite`)) fs.writeFileSync(file,JSON.stringify(readStoredFixture(`${file}.seed`)));
  return fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
}
it('automatically preserves messages, IDs, receipts, consumer watermarks, attention and idempotency across upgrades and restarts', () => {
  const file = path.join(directory, 'messages.json'), original = new CollaborationStore(seedPath(file));
  const group = original.save({ name: 'Existing', sessionIds: ['a', 'b'] });
  const first = original.send({ groupId: group.id, fromSessionId: 'a', toSessionIds: ['b'], kind: 'message', content: '原有消息', idempotencyKey: 'original' })[0]!;
  original.markDelivered([first.id]); original.setSnapshot(first.id, '终端现场');
  const page = original.page('b', { consumer: 'inbox' }); original.commitCursor('b', page.next_cursor, 'inbox');
  const pending = original.send({ groupId: group.id, fromSessionId: 'a', toSessionIds: ['b'], kind: 'message', content: '仍在等待' })[0]!;
  const expected = original.snapshotMessages(), raw = legacyInput(file);
  const upgraded = keep(new CollaborationStore((legacyInput(file),file), undefined, { backend: 'sqlite' }));
  expect(upgraded.snapshotMessages()).toEqual(expected); expect(upgraded.receipt(first.id).snapshot).toContain('终端现场');
  expect(upgraded.page('b', { consumer: 'inbox' }).messages.map(message => message.id)).toEqual([pending.id]);
  expect(upgraded.send({ groupId: group.id, fromSessionId: 'a', toSessionIds: ['b'], kind: 'message', content: '原有消息', idempotencyKey: 'original' })[0].id).toBe(first.id);
  upgraded.markDelivered([pending.id]);
  const restarted = keep(new CollaborationStore((legacyInput(file),file), undefined, { backend: 'sqlite' }));
  expect(restarted.getMessage(pending.id)?.status).toBe('delivered'); expect(restarted.pendingRecipients()).toEqual([]);
  expect(fs.readFileSync(file)).toEqual(raw); expect(fs.readFileSync(`${file}.pre-sqlite`)).toEqual(raw);
});
it('does not replay unconfirmed terminal writes after automatic migration', async () => {
  const file = path.join(directory, 'messages.json'), old = new CollaborationStore(seedPath(file));
  const group = old.save({ name: 'Original', sessionIds: ['a', 'b'] });
  const message = old.send({ groupId: group.id, fromSessionId: 'a', toSessionIds: ['b'], kind: 'message', content: 'already pasted' })[0];
  old.recordTransport(message.id, { relay_online: null, peer_reachable: true, attempt_count: 1, write_stage: 'paste_written', next_retry_at: null, last_error: 'DELIVERY_OUTCOME_UNCONFIRMED', checked_at: Date.now() }, true);
  const store = keep(new CollaborationStore((legacyInput(file),file), undefined, { backend: 'sqlite' })), write = vi.fn();
  const worker = new CollaborationDeliveryWorker({ store, isLocal: () => true, resolve: async () => ({ state: 'ready', write }), onError: error => { throw error; } });
  await worker.run('b'); expect(write).not.toHaveBeenCalled(); expect(store.getMessage(message.id)?.status).toBe('pending');
  expect(store.diagnostic(message.id)?.write_stage).toBe('paste_written');
});
it('preserves task/outbox/request state and commits subsequent decisions together', () => {
  const file = path.join(directory, 'tasks.json'), old = new CollaborationTaskStore(seedPath(file));
  const input = { groupId: 'group', title: 'Original', spec: 'Work', assignee: { serviceId: owner, sessionId: 'worker' }, idempotencyKey: 'original' };
  const task = old.create(owner, input, null), pending = old.pending(), raw = legacyInput(file);
  const store = keep(new CollaborationTaskStore((legacyInput(file),file), { backend: 'sqlite' }));
  expect(store.get(task.id)).toEqual(old.get(task.id)); expect(store.pending()).toEqual(pending);
  expect(store.create(owner, input, null).id).toBe(task.id);
  store.delivered(pending[0].id, { messageId: 'historical-message', status: 'delivered', deliveredAt: 123, error: null });
  store.apply(task.id, { kind: 'close', expectedRevision: store.get(task.id)!.revision, idempotencyKey: 'close-original' }, null);
  const restarted = keep(new CollaborationTaskStore((legacyInput(file),file), { backend: 'sqlite' }));
  expect(restarted.get(task.id)?.status).toBe('closed'); expect(restarted.pending()).toEqual([]);
  expect(restarted.create(owner, input, null).id).toBe(task.id); expect(fs.readFileSync(file)).toEqual(raw);
});
it('preserves Todo history and converts interrupted launches without starting them again', () => {
  const file = path.join(directory, 'todos.json'), old = new TodoStore(seedPath(file)), todo = old.create({ title: 'Original', idempotencyKey: 'todo-original' });
  const run = old.begin('execute', todo.id, config, 'run-original').run;
  const store = keep(new TodoStore((legacyInput(file),file), { backend: 'sqlite' }));
  expect(store.run(run.id).status).toBe('failed'); expect(store.begin('execute', todo.id, config, 'run-original').fresh).toBe(false);
  expect(store.create({ title: 'Original', idempotencyKey: 'todo-original' }).id).toBe(todo.id);
  store.update(todo.id, { revision: store.get(todo.id).revision, status: 'completed' });
  expect(keep(new TodoStore((legacyInput(file),file), { backend: 'sqlite' })).get(todo.id).status).toBe('completed');
});
it('supports collector transactions with checkpoints after upgrade', () => {
  const file = path.join(directory, 'todos.json'), old = new TodoStore(seedPath(file)), collector = old.saveCollector({ name: 'Original', config });
  const store = keep(new TodoStore((legacyInput(file),file), { backend: 'sqlite' }));
  const run = store.beginCollection(collector.id, config, 'collect-original', { triggerType: 'manual' }).run;
  store.mark(run.id, { status: 'delivered', sessionId: 'existing-session' });
  store.finishCollection(run.id, { revision: store.run(run.id).collection!.revision, idempotencyKey: 'finish-original', status: 'success', summary: 'done', coverage: [{sourceKey:'source',status:'success'}], checkpoints:[{sourceKey:'source',expectedRevision:0,cursor:{offset:42}}] });
  const restarted = keep(new TodoStore((legacyInput(file),file), { backend: 'sqlite' }));
  expect(restarted.run(run.id).collection!.state).toBe('complete'); expect((restarted.checkpoints(collector.id) as Array<{cursor:unknown}>)[0].cursor).toEqual({offset:42});
});
it('keeps control outcomes writable above quota and rolls back failed new content', () => {
  const file = path.join(directory, 'messages.json'), old = new CollaborationStore(seedPath(file)), group = old.save({ name: 'Original', sessionIds: ['a','b'] });
  const message = old.send({ groupId: group.id, fromSessionId: 'a', toSessionIds: ['b'], kind: 'message', content: 'Original' })[0];
  const store = keep(new CollaborationStore((legacyInput(file),file), undefined, { backend: 'sqlite', maxBytes: 1 }));
  expect(() => store.send({groupId:group.id,fromSessionId:'a',toSessionIds:['b'],kind:'message',content:'new'})).toThrow(expect.objectContaining({code:'MESSAGE_STORAGE_FULL'}));
  expect(store.getMessage(message.id)?.status).toBe('pending'); store.markDelivered([message.id]);
  expect(keep(new CollaborationStore((legacyInput(file),file), undefined, {backend:'sqlite'})).getMessage(message.id)?.status).toBe('delivered');
});
it('accepts group-only historical collaboration data without inventing confirmed message history', () => {
  const file = path.join(directory, 'groups-v1.json');
  const data = { version: 1, groups: [{ id: 'legacy-group', name: 'Legacy', sessionIds:['a','b'], createdAt:1,updatedAt:1 }] };
  fs.writeFileSync(file, JSON.stringify(data));
  const before = new CollaborationStore(seedPath(file)), after = keep(new CollaborationStore((legacyInput(file),file), undefined, {backend:'sqlite'}));
  expect(after.list()).toEqual(before.list()); expect(after.hasTerminalMessageHistory('a')).toBe(before.hasTerminalMessageHistory('a'));
});

it('keeps historical UUID identities and their idempotency receipts usable after migration', () => {
  const file=path.join(directory,'uuid.json'), initial=new CollaborationStore(seedPath(file));
  const group=initial.save({name:'Old UUID group',sessionIds:['a','b']});
  const groupId='b1996f53-530b-43b4-aefb-910cf2a035f3', messageId='5b4d922a-9a12-41b5-99fb-5f6b05ee2e62';
  legacyInput(file);const doc=JSON.parse(fs.readFileSync(file,'utf8'));doc.groups[0].id=groupId;writeStoredFixture(file,doc);
  const legacy=new CollaborationStore(seedPath(file)), sent=legacy.send({groupId,fromSessionId:'a',toSessionIds:['b'],kind:'message',content:'Original UUID message',idempotencyKey:'old-key'})[0];
  writeStoredFixture(file,JSON.parse(JSON.stringify(readStoredFixture(file)).replaceAll(JSON.stringify(sent.id),JSON.stringify(messageId))));
  const upgraded=keep(new CollaborationStore((legacyInput(file),file),undefined,{backend:'sqlite'}));
  expect(upgraded.getGroup(groupId)?.name).toBe(group.name);expect(upgraded.getMessage(messageId)?.id).toBe(messageId);
  expect(upgraded.resolveMessageId(messageId.slice(0,8))).toMatchObject({status:'ok',id:messageId});
  expect(upgraded.send({groupId,fromSessionId:'a',toSessionIds:['b'],kind:'message',content:'Original UUID message',idempotencyKey:'old-key'})[0].id).toBe(messageId);
});
it('persists task plan, questions, answers, results and revisions through SQLite transactions', () => {
  const file=path.join(directory,'task-flow.json'), store=keep(new CollaborationTaskStore((legacyInput(file),file),{backend:'sqlite'})), member={serviceId:owner,sessionId:'worker'};
  const task=store.create(owner,{groupId:'team',title:'Flow',spec:'Work',assignee:member,idempotencyKey:'flow'},null);
  store.apply(task.id,{kind:'submit-plan',attemptId:task.activeAttemptId!,content:'Plan',idempotencyKey:'plan'},member);
  const plan = store.get(task.id)!.artifacts.find(artifact => artifact.kind === 'plan')!;
  store.apply(task.id,{kind:'approve-plan',artifactId:plan.id,expectedRevision:store.get(task.id)!.revision,content:'Approved',idempotencyKey:'approve-plan'},null);
  store.apply(task.id,{kind:'ask',attemptId:task.activeAttemptId!,content:'Which?',options:['A','B'],idempotencyKey:'ask'},member);
  const decision=store.get(task.id)!.decisions[0];
  store.apply(task.id,{kind:'answer',decisionId:decision.id,content:'A',idempotencyKey:'answer'},null);
  store.apply(task.id,{kind:'report',attemptId:task.activeAttemptId!,status:'complete',content:'Result',summary:'Done',idempotencyKey:'result'},member);
  const expected=store.get(task.id)!;
  expect(expected.artifacts.some(artifact=>artifact.kind==='result')).toBe(true);
  const restarted=keep(new CollaborationTaskStore((legacyInput(file),file),{backend:'sqlite'}));
  expect(restarted.get(task.id)).toEqual(expected);expect(restarted.pending()).toEqual(store.pending());
});
