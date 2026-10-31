import type { AutomationSchedule } from '../agent/automationStore.js';
export interface PersistentWorkspace {
  id: string; name: string; goal: string; sessionId: string; directory: string;
  schedule: AutomationSchedule | null; enabled: boolean; nextRunAt: number | null;
  revision: number; createdAt: number; currentVersionId: string | null;
}
export interface WorkspaceRun {
  id: string; workspaceId: string; sessionId: string; key: string;
  status: 'dispatching' | 'delivered' | 'published' | 'complete' | 'failed' | 'cancelled';
  startedAt: number; finishedAt: number | null; summary: string; versionId: string | null;
}
export interface WorkspaceVersion { id: string; workspaceId: string; runId: string; createdAt: number; summary: string; path: string; digest: string }
export interface WorkspaceSnapshot { workspaces: PersistentWorkspace[]; runs: WorkspaceRun[]; versions: WorkspaceVersion[]; timezone: string }
