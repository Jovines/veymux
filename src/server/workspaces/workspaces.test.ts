// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceStore } from './store.js';
import { WorkspaceRunner, workspaceRoutes } from './routes.js';
import { executeWorkspaceCommand } from './cli.js';
import { resolveAccessRequest } from '../federation/accessPolicy.js';
let root: string, store: WorkspaceStore, runner: WorkspaceRunner, server: Server, origin: string;
let deliver: ReturnType<typeof vi.fn<(sessionId: string, prompt: string) => Promise<void>>>;
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-test-')); store = new WorkspaceStore(root); deliver = vi.fn(async () => {}); runner = new WorkspaceRunner(store, deliver);
  const app = express(); app.use(express.json({ limit: '3mb' })); app.use('/api/terminal/operations/workspaces', workspaceRoutes(store, runner, id => id === 'session-test'));
  server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(async () => { vi.restoreAllMocks(); await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(root, { recursive: true, force: true }); });
const create = () => store.save({ name: 'Daily research', goal: 'Maintain a useful report', sessionId: 'session-test', schedule: null, enabled: true });
const html = '<!doctype html><h1>Report</h1><button onclick="this.textContent=\'Done\'">Try</button>';
it('persists publication, rejects stale writers, restores versions without destroying history', async () => {
  const w = create(), r = runner.start(w.id, 'first');
  expect(() => runner.start(w.id, 'overlap')).toThrow('上一轮'); expect(runner.start(w.id, 'first').id).toBe(r.id); expect(deliver).toHaveBeenCalledTimes(1);
  const v1 = store.publish(r.id, html, 'First'); await Promise.resolve(); expect(store.run(r.id).status).toBe('published');
  expect(store.publish(r.id, html, 'First').id).toBe(v1.id);
  expect(() => store.publish(r.id, html+'x', 'different')).toThrow('本轮已结束');
  const next = runner.start(w.id, 'second'), v2 = store.publish(next.id, html+'<p>New</p>', 'Second');
  expect(fs.readFileSync(v1.path, 'utf8')).toBe(html);
  expect(() => store.restore(w.id, v1.id, v1.id)).toThrow('已更新');
  store.restore(w.id, v1.id, v2.id);
  const restored = new WorkspaceStore(root); expect(restored.get(w.id).currentVersionId).toBe(v1.id); expect(restored.snapshot().versions).toHaveLength(2);
  const other = create(); expect(() => store.restore(other.id, v1.id, null)).toThrow('版本不存在');
});
it('retains the last good result on failure, fences cancellation and restart', async () => {
  const w = create(); const initial = runner.start(w.id, 'initial'); store.publish(initial.id, html, 'Good');
  const r = runner.start(w.id, 'cancel'); store.finish(r.id, 'cancelled', 'Stop');
  expect(() => store.publish(r.id, html, 'Late')).toThrow();
  const hanging = runner.start(w.id, 'restart'); const restart = new WorkspaceStore(root);
  expect(restart.run(hanging.id).status).toBe('failed'); expect(restart.get(w.id).currentVersionId).toBeTruthy();
  expect(() => restart.publish(hanging.id, html, 'Old')).toThrow(); await Promise.resolve();
});
it('records unavailable Agent delivery as failure without inventing completion', async () => {
  deliver.mockRejectedValueOnce(new Error('Agent unavailable')); const w = create(), r = runner.start(w.id, 'offline');
  await vi.waitFor(() => expect(store.run(r.id).status).toBe('failed'));
  expect(store.run(r.id).summary).toBe('Agent unavailable'); expect(store.get(w.id).currentVersionId).toBeNull();
});
it('schedules only one round and expires missing reports', async () => {
  const w = store.save({ name:'Scheduled', goal:'Update report', sessionId:'session-test', enabled:true, schedule:{kind:'interval',everyMinutes:1} });
  const now = w.nextRunAt!; vi.spyOn(Date, 'now').mockReturnValue(now);
  runner.tick(); runner.tick(); expect(deliver).toHaveBeenCalledTimes(1);
  expect(store.due(now + 60 * 60_000)).toHaveLength(1); expect(store.snapshot().runs[0].status).toBe('failed');
});
it('rejects configuration conflicts and invalid inputs', () => {
  const w = create(); expect(() => store.save({...w, revision:0}, w.id)).toThrow('已更新');
  expect(() => store.save({...w, schedule:{kind:'interval', everyMinutes:0}}, w.id)).toThrow('无效');
  expect(() => store.begin(w.id, '')).toThrow();
  const r=runner.start(w.id,'valid'); expect(() => store.publish(r.id,'x'.repeat(2*1024*1024+1),'large')).toThrow();
});
it('executes the CLI through real HTTP routes, preserving HTML and idempotency', async () => {
  const output: string[] = []; const io = { self:async()=> 'session-test', stdin:async()=>'', write:(s:string)=>output.push(s), request:async(method:'GET'|'POST'|'DELETE', endpoint:string, body?:unknown)=>{const res=await fetch(origin+endpoint,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {statusCode:res.status,body:await res.text()};} };
  expect(await executeWorkspaceCommand(['create','--name','Report','--goal','Collect evidence','--self'],io)).toBe(0);
  const w=JSON.parse(output.at(-1)!).workspace;
  expect(await executeWorkspaceCommand(['run',w.id,'--key','round-1'],io)).toBe(0);const r=JSON.parse(output.at(-1)!).run;
  const file=path.join(root,'input.html');fs.writeFileSync(file,html);
  expect(await executeWorkspaceCommand(['publish',r.id,'--file',file,'--summary','Published from CLI'],io)).toBe(0);
  expect(store.get(w.id).currentVersionId).toBeTruthy();
  expect(await executeWorkspaceCommand(['show',w.id],io)).toBe(0);expect(JSON.parse(output.at(-1)!).versions).toHaveLength(1);
  const bad=await fetch(origin+'/api/terminal/operations/workspaces',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Bad',sessionId:'missing'})});expect(bad.status).toBe(400);
});
it('does not grant workspace operations to a session-only share',()=>{
  for(const method of ['GET','POST'])expect(resolveAccessRequest(method,'/api/terminal/operations/workspaces')).toBeNull();
});
