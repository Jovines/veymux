import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const CONVERSATION_ID_RE = /^[A-Za-z0-9._-]{1,256}$/;
const MAX_TITLE_CHARS = 160;

interface SummaryCacheEntry {
  dbPath: string;
  stamp: string;
  titles: Map<string, string>;
}

let summaryCache: SummaryCacheEntry | null = null;

export function antigravityDataDir(): string {
  const configured = process.env.ANTIGRAVITY_APP_DATA_DIR?.trim();
  if (configured) return configured;
  return path.join(os.homedir(), '.gemini', 'antigravity-cli');
}

export function antigravityPresenceDir(): string {
  return path.join(antigravityDataDir(), 'presence');
}

export function antigravitySummariesDbPath(): string {
  return path.join(antigravityDataDir(), 'conversation_summaries.db');
}

function sanitizeConversationTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_TITLE_CHARS);
}

function dbStatStamp(dbPath: string): string | null {
  try {
    const main = fs.statSync(dbPath);
    let walStamp = '';
    try {
      const wal = fs.statSync(`${dbPath}-wal`);
      walStamp = `:${wal.mtimeMs}:${wal.size}`;
    } catch { /* WAL absent when idle */ }
    return `${main.mtimeMs}:${main.size}${walStamp}`;
  } catch {
    return null;
  }
}

function loadSummaryTitles(dbPath: string): Map<string, string> {
  const stamp = dbStatStamp(dbPath);
  if (!stamp) return new Map();
  if (summaryCache && summaryCache.dbPath === dbPath && summaryCache.stamp === stamp) {
    return summaryCache.titles;
  }

  const titles = new Map<string, string>();
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(
      'SELECT conversation_id, title FROM conversation_summaries WHERE title != \'\'',
    ).all() as Array<{ conversation_id?: unknown; title?: unknown }>;
    for (const row of rows) {
      if (typeof row.conversation_id !== 'string' || !CONVERSATION_ID_RE.test(row.conversation_id)) continue;
      const title = sanitizeConversationTitle(row.title);
      if (title) titles.set(row.conversation_id, title);
    }
    summaryCache = { dbPath, stamp, titles };
  } catch {
    return summaryCache?.dbPath === dbPath ? summaryCache.titles : titles;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
  return titles;
}

/** Read Antigravity's own conversation title for a verified conversation ID. */
export function readAntigravityConversationTitle(
  conversationId: string | null | undefined,
  dbPath: string = antigravitySummariesDbPath(),
): string | null {
  if (!conversationId || !CONVERSATION_ID_RE.test(conversationId)) return null;
  return loadSummaryTitles(dbPath).get(conversationId) ?? null;
}

export function clearAntigravityTitleCache(): void {
  summaryCache = null;
}
