// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { clearAntigravityTitleCache, readAntigravityConversationTitle } from './antigravityMetadata.js';

const tempDirs: string[] = [];

function createSummariesDb(rows: Array<{ id: string; title: string }>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veymux-agy-meta-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'conversation_summaries.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT ''
    );
  `);
  const insert = db.prepare('INSERT INTO conversation_summaries (conversation_id, title) VALUES (?, ?)');
  for (const row of rows) insert.run(row.id, row.title);
  db.close();
  return dbPath;
}

afterEach(() => {
  clearAntigravityTitleCache();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('readAntigravityConversationTitle', () => {
  it('reads and sanitizes conversation titles from conversation_summaries.db', () => {
    const dbPath = createSummariesDb([
      { id: 'conv-1', title: 'Workspace Todo Toggle Feature' },
      { id: 'conv-2', title: '  修复\t换行\n标题  ' },
      { id: 'conv-empty', title: '   ' },
    ]);
    expect(readAntigravityConversationTitle('conv-1', dbPath)).toBe('Workspace Todo Toggle Feature');
    expect(readAntigravityConversationTitle('conv-2', dbPath)).toBe('修复 换行 标题');
    expect(readAntigravityConversationTitle('conv-empty', dbPath)).toBeNull();
    expect(readAntigravityConversationTitle('missing', dbPath)).toBeNull();
    expect(readAntigravityConversationTitle('../escape', dbPath)).toBeNull();
  });

  it('returns null gracefully when the database does not exist', () => {
    expect(readAntigravityConversationTitle('conv-1', path.join(os.tmpdir(), 'nonexistent-agy.db'))).toBeNull();
  });

  it('refreshes titles when the SQLite file changes', () => {
    const dbPath = createSummariesDb([{ id: 'conv-1', title: 'Initial Title' }]);
    expect(readAntigravityConversationTitle('conv-1', dbPath)).toBe('Initial Title');

    const db = new DatabaseSync(dbPath);
    db.prepare('UPDATE conversation_summaries SET title = ? WHERE conversation_id = ?')
      .run('Updated Conversation Title', 'conv-1');
    db.close();
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(dbPath, future, future);

    expect(readAntigravityConversationTitle('conv-1', dbPath)).toBe('Updated Conversation Title');
  });
});
