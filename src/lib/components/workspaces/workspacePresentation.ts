import type { PersistentWorkspace, WorkspaceRun } from '../../../server/workspaces/types';
export const runLabels: Record<WorkspaceRun['status'], string> = {
  dispatching: '正在投递', delivered: '等待回报', published: '成果已更新', complete: '已完成 · 无新版本', failed: '需要处理', cancelled: '本轮已结束',
};
export function shortTime(value: number | null) {
  return value ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(value) : '尚未更新';
}
export function planLabel(workspace: PersistentWorkspace) {
  if (!workspace.schedule) return '手动执行';
  if (!workspace.enabled) return '计划已暂停';
  const schedule = workspace.schedule;
  return schedule.kind === 'daily' ? `每天 ${schedule.time}` : `每 ${schedule.everyMinutes} 分钟`;
}
