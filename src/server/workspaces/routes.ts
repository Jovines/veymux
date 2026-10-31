import { Router } from 'express';
import type { WorkspaceRun } from './types.js';
import { WorkspaceError, WorkspaceStore } from './store.js';
export function workspacePrompt(store: WorkspaceStore, run: WorkspaceRun) {
  const w = store.get(run.workspaceId);
  return `请执行以下长期工作空间的一轮工作。\n目标：${w.goal}\n工作目录：${w.directory}\n工作空间 ID：${w.id}\n本轮 ID：${run.id}\n请先检查工作目录里的历史数据与说明，自行选择需要的 Skill 和方法，持续资料写入该目录。不要仅依赖会话记忆。\n完成后将成果写为独立 HTML（内嵌样式、脚本和数据，不依赖相对资源），通过 veymux workspace publish ${run.id} --file <HTML路径> --summary <更新说明> 发布。发布即完成本轮；页面在隔离环境运行，无任意本机文件或业务接口权限。无需更新页面时用 veymux workspace report ${run.id} --status complete --summary <结果>；失败用 --status failed。旧轮次和已结束轮次不能发布。先用 veymux workspace show ${w.id} 查看已有版本和本轮状态。需要用户授权时先报告原因，不把未授权能力当成已配置。`;
}
export class WorkspaceRunner {
  constructor(readonly store: WorkspaceStore, private readonly deliver: (sessionId: string, prompt: string) => Promise<void>) {}
  start(id: string, key: string) {
    const result = this.store.begin(id, key);
    if (result.fresh) void this.deliver(result.run.sessionId, workspacePrompt(this.store, result.run)).then(() => this.store.delivered(result.run.id)).catch(e => this.store.delivered(result.run.id, e instanceof Error ? e.message : '投递失败'));
    return result.run;
  }
  tick() { for (const w of this.store.due()) this.start(w.id, `schedule:${w.nextRunAt}`); }
}
export function workspaceRoutes(store: WorkspaceStore, runner: WorkspaceRunner, sessionExists: (id: string) => boolean) {
  const router = Router();
  const handle = (fn: (body: any, params: any) => unknown) => (req: any, res: any) => { try { res.json(fn(req.body ?? {}, req.params)); } catch (e) { res.status(e instanceof WorkspaceError ? e.status : 500).json({ error: e instanceof WorkspaceError ? e.message : '工作空间存储失败，请稍后重试' }); } };
  router.get('/', handle(() => store.snapshot()));
  router.get('/:id', handle((_, p) => { const w = store.get(p.id), s = store.snapshot(); return { workspace: w, runs: s.runs.filter(r => r.workspaceId === w.id), versions: s.versions.filter(v => v.workspaceId === w.id) }; }));
  const save = (b: any, p: any) => { if (!sessionExists(b.sessionId)) throw new WorkspaceError('请选择当前服务上的有效会话'); return { workspace: store.save(b, p.id) }; };
  router.post('/', handle(save)); router.post('/:id/config', handle(save));
  router.post('/:id/run', handle((b, p) => ({ run: runner.start(p.id, b.idempotencyKey) })));
  router.post('/:id/restore', handle((b, p) => { store.restore(p.id, b.versionId, b.expectedVersionId); return { ok: true }; }));
  router.post('/runs/:id/publish', handle((b, p) => ({ version: store.publish(p.id, b.html, b.summary) })));
  router.post('/runs/:id/report', handle((b, p) => { if (!['complete', 'failed', 'cancelled'].includes(b.status)) throw new WorkspaceError('无效的回报状态'); return { run: store.finish(p.id, b.status, b.summary) }; }));
  return router;
}
