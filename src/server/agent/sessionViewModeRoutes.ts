import { Router } from 'express';
import { readSqliteValue, writeSqliteValue, getSqliteValueToken } from '../utils/sqliteValue.js';
import { encryptedRequestSubject } from '../federation/requestContext.js';
import type { ChatEligibility } from '../shared/chatProgramPolicy.js';
export type SessionViewMode = 'terminal' | 'chat';
interface Preference { mode: SessionViewMode; updatedAt: number }
export class SessionViewModeStore {
  private cachedToken: string | null = null;
  private cachedRecords: Record<string, Preference> = {};
  constructor(private filePath: string) {}
  private read(): Record<string, Preference> {
    const token = getSqliteValueToken(this.filePath);
    if (token === this.cachedToken) return this.cachedRecords;
    try {
      const data = readSqliteValue<{ version:number; sessions:Record<string,Preference> }>(this.filePath);
      const nextToken = getSqliteValueToken(this.filePath);
      if (!data) {
        this.cachedRecords = {};
        this.cachedToken = nextToken;
        return this.cachedRecords;
      }
      if (data.version !== 1 || !data.sessions || typeof data.sessions !== 'object' || Array.isArray(data.sessions)) throw new Error('Invalid session view preferences');
      for (const value of Object.values(data.sessions) as Preference[]) if (!value || !['terminal', 'chat'].includes(value.mode) || !Number.isSafeInteger(value.updatedAt)) throw new Error('Invalid session view preference');
      this.cachedRecords = data.sessions;
      this.cachedToken = nextToken;
      return this.cachedRecords;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  }
  get(id: string): Preference | null { const records = this.read(); return Object.prototype.hasOwnProperty.call(records, id) ? records[id] : null; }
  set(id: string, mode: SessionViewMode): Preference {
    const records = this.read(), previous = Object.prototype.hasOwnProperty.call(records, id) ? records[id] : null;
    const next = { mode, updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1) };
    const nextRecords = { ...records, [id]: next };
    writeSqliteValue(this.filePath, { version:1, sessions: nextRecords });
    this.cachedRecords = nextRecords;
    this.cachedToken = getSqliteValueToken(this.filePath);
    return next;
  }
}
export function sessionViewModeRoutes(store: SessionViewModeStore, resolve: (id: string) => string | null | undefined,
  eligibility?: (id: string, command?: string) => ChatEligibility | Promise<ChatEligibility>,
  onSave?: (id: string, mode: SessionViewMode) => Promise<void>) {
  const router = Router();
  router.route('/:sessionId/view-mode').get(async (req, res) => {
    const id = encryptedRequestSubject(req) && resolve(req.params.sessionId);
    if (!id) { res.status(404).json({ code: 'SESSION_UNAVAILABLE', error: '会话不可用' }); return; }
    try {
      const chatEligibility = req.query.chatEligibility === '1' && eligibility
        ? await eligibility(id, typeof req.query.command === 'string' ? req.query.command.slice(0, 8192) : undefined) : undefined;
      res.setHeader('Cache-Control', 'no-store'); res.json({ ...(store.get(id) || { mode: null, updatedAt: 0 }), ...(chatEligibility ? { chatEligibility } : {}) });
    } catch (error) {
      console.warn('[session-view-mode] Program recognition failed', error);
      res.status(503).json({ code: 'CHAT_PROGRAM_UNAVAILABLE', error: '暂时无法识别当前程序，请重试' });
    }
  }).put(async (req, res) => {
    const id = encryptedRequestSubject(req) && resolve(req.params.sessionId);
    if (!id) { res.status(404).json({ error: '会话不可用' }); return; }
    if (!req.body || Object.keys(req.body).some(key => key !== 'mode') || !['chat', 'terminal'].includes(req.body.mode)) { res.status(400).json({ error: '显示模式无效' }); return; }
    try {
      const preference = store.set(id, req.body.mode);
      await onSave?.(id, preference.mode);
      res.json(preference);
    } catch { res.status(503).json({ error: '显示模式未保存，请重试' }); }
  });
  return router;
}
