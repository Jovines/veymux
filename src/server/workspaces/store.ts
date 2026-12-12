import { readSqliteValue, writeSqliteValue } from '../utils/sqliteValue.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { atomicIntegrationWrite } from '../agent/integrationJournal.js';
import { normalizeAutomationSchedule, nextAutomationRunAt } from '../agent/automationStore.js';
import type { PersistentWorkspace, WorkspaceRun, WorkspaceVersion, WorkspaceSnapshot } from './types.js';
export class WorkspaceError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const active = (r: WorkspaceRun) => r.status === 'dispatching' || r.status === 'delivered';
const text = (v: unknown, max: number, name: string) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new WorkspaceError(`${name}不能为空且不能过长`); return v.trim(); };
export class WorkspaceStore {
  private data: Omit<WorkspaceSnapshot, 'timezone'> = { workspaces: [], runs: [], versions: [] };
  constructor(readonly root: string) {
    const file = path.join(root, 'state.json');
    const saved = readSqliteValue<typeof this.data>(file);
    if (saved) { this.data = saved; if (!Array.isArray(this.data.workspaces) || !Array.isArray(this.data.runs) || !Array.isArray(this.data.versions)) throw new Error('Invalid workspace state'); }
    // Delivery cannot be replayed safely after a service restart.
    if (this.data.runs.some(active)) this.change(d => { for (const r of d.runs.filter(active)) { r.status = 'failed'; r.finishedAt = Date.now(); r.summary = '服务重启，本轮交付结果未确认；请核对原会话后重新执行'; } });
  }
  private change<T>(fn: (draft: typeof this.data) => T): T {
    const draft = structuredClone(this.data); const result = fn(draft);
    writeSqliteValue(path.join(this.root, 'state.json'), draft); this.data = draft; return structuredClone(result);
  }
  snapshot(): WorkspaceSnapshot { return { ...structuredClone(this.data), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }; }
  get(id: string) { const w = this.data.workspaces.find(w => w.id === id); if (!w) throw new WorkspaceError('工作空间不存在', 404); return structuredClone(w); }
  run(id: string) { const r = this.data.runs.find(r => r.id === id); if (!r) throw new WorkspaceError('执行记录不存在', 404); return structuredClone(r); }
  save(input: Record<string, unknown>, id?: string) {
    const old = id ? this.get(id) : null;
    if (old && input.revision !== old.revision) throw new WorkspaceError('配置已更新，请刷新后重试', 409);
    const name = text(input.name, 120, '名称'), goal = text(input.goal, 20000, '目标'), sessionId = text(input.sessionId, 200, '会话');
    const schedule = input.schedule == null ? null : normalizeAutomationSchedule(input.schedule);
    if (input.schedule != null && !schedule) throw new WorkspaceError('无效的时间计划');
    if (typeof input.enabled !== 'boolean') throw new WorkspaceError('无效的启用状态');
    const now = Date.now(), key = old?.id ?? randomUUID();
    const w: PersistentWorkspace = { id: key, name, goal, sessionId, directory: path.join(this.root, key, 'work'), schedule, enabled: input.enabled,
      nextRunAt: input.enabled && schedule ? nextAutomationRunAt(schedule, now) : null, revision: (old?.revision ?? 0) + 1, createdAt: old?.createdAt ?? now, currentVersionId: old?.currentVersionId ?? null };
    fs.mkdirSync(w.directory, { recursive: true, mode: 0o700 });
    return this.change(d => { if (old) d.workspaces[d.workspaces.findIndex(x => x.id === key)] = w; else d.workspaces.push(w); return w; });
  }
  begin(id: string, key: string) {
    text(key, 200, '请求标识'); const w = this.get(id); const previous = this.data.runs.find(r => r.workspaceId === id && r.key === key);
    if (previous) return { run: structuredClone(previous), fresh: false };
    if (this.data.runs.some(r => r.workspaceId === id && active(r))) throw new WorkspaceError('上一轮仍等待回报，请先查看记录', 409);
    const now = Date.now(); const r: WorkspaceRun = { id: randomUUID(), workspaceId: id, sessionId: w.sessionId, key, status: 'dispatching', startedAt: now, finishedAt: null, summary: '', versionId: null };
    return this.change(d => { d.runs.push(r); const item = d.workspaces.find(x => x.id === id)!; item.nextRunAt = item.enabled && item.schedule ? nextAutomationRunAt(item.schedule, now) : null; return { run: r, fresh: true }; });
  }
  delivered(id: string, error?: string) { return this.change(d => { const r = d.runs.find(r => r.id === id); if (r && active(r)) { r.status = error ? 'failed' : 'delivered'; r.summary = error ?? ''; if (error) r.finishedAt = Date.now(); } }); }
  finish(id: string, status: 'complete' | 'failed' | 'cancelled', summary: string) {
    text(summary, 10000, '结果说明'); const run = this.run(id);
    if (!active(run)) { if (run.status === status && run.summary === summary) return run; throw new WorkspaceError('本轮已结束，拒绝过期回报', 409); }
    return this.change(d => { const r = d.runs.find(r => r.id === id)!; r.status = status; r.summary = summary; r.finishedAt = Date.now(); return r; });
  }
  publish(id: string, html: string, summary: string) {
    text(html, 2 * 1024 * 1024, 'HTML'); text(summary, 10000, '更新说明');
    const r = this.run(id), digest = createHash('sha256').update(html).digest('hex');
    if (r.status === 'published') { const prior = this.data.versions.find(v => v.id === r.versionId)!; if (prior.digest === digest && prior.summary === summary) return structuredClone(prior); }
    if (!active(r)) throw new WorkspaceError('本轮已结束，不能发布或覆盖成果', 409);
    const versionId = randomUUID(); const file = path.join(this.root, r.workspaceId, 'versions', versionId, 'index.html');
    atomicIntegrationWrite(file, fd => fs.writeFileSync(fd, html));
    const version: WorkspaceVersion = { id: versionId, workspaceId: r.workspaceId, runId: id, createdAt: Date.now(), summary, path: file, digest };
    return this.change(d => { d.versions.push(version); d.workspaces.find(w => w.id === r.workspaceId)!.currentVersionId = versionId; const run = d.runs.find(x => x.id === id)!; run.status = 'published'; run.versionId = versionId; run.summary = summary; run.finishedAt = Date.now(); return version; });
  }
  restore(id: string, versionId: string, expected: string | null) {
    const w = this.get(id); if (w.currentVersionId !== expected) throw new WorkspaceError('成果已更新，请刷新后重试', 409);
    if (!this.data.versions.some(v => v.id === versionId && v.workspaceId === id)) throw new WorkspaceError('版本不存在', 404);
    return this.change(d => { d.workspaces.find(w => w.id === id)!.currentVersionId = versionId; });
  }
  due(now = Date.now()) {
    for (const r of this.data.runs.filter(r => active(r) && now - r.startedAt >= 60 * 60_000)) this.finish(r.id, 'failed', '超过一小时未收到完成回报；原终端未被终止，请核对后再执行');
    return this.snapshot().workspaces.filter(w => w.enabled && w.nextRunAt !== null && w.nextRunAt <= now && !this.data.runs.some(r => r.workspaceId === w.id && active(r)));
  }
}
