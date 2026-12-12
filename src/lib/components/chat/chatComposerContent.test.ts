import { expect, it } from 'vitest';
import { chatDraftSummary, composeChatDraft, mentionToken, parseChatDraft, quoteToken } from './chatComposerContent';
import { composeChatContent, parseChatContent } from './chatReferences';
const attachment = { path: '/tmp/截图 "新版".png', name: '截图 "新版".png', type: 'image/png', size: 1200 };
const member = { sessionId: 'worker', groupId: 'team', groupName: '界面打磨', name: '设计助手' };
const quotes = [
  { reference: '引用1', author: 'Codex', time: '12:34', text: '第一段原话' },
  { reference: '引用2', author: '用户', time: '12:35', text: '第二段\n多行原话' },
];
it.each(['', '请看看这些文件', `${mentionToken(member)} 帮忙看看`])('round trips rich drafts through the existing plain-text and quote envelope (%s)', text => {
  const content = composeChatContent(composeChatDraft(text, [attachment], [member]), { author: '用户', time: '12:34', text: '原话' });
  const parsed = parseChatDraft(parseChatContent(content).text);
  expect(parsed.text).toBe(text); expect(parsed.attachments).toEqual([attachment]);
  expect(parsed.mentions).toEqual(text.includes(mentionToken(member)) ? [member] : []);
  expect(parseChatDraft(composeChatContent(composeChatDraft(text, [attachment], [member]), null))).toEqual(parsed);
});
it('round trips multiple inline quotes and prunes unreferenced quotes cleanly', () => {
  const text = `对比 ${quoteToken(quotes[0])} 与 ${quoteToken(quotes[1])} 的差别`;
  const composed = composeChatDraft(text, [], [], quotes);
  expect(parseChatDraft(composed)).toEqual({ text, attachments: [], mentions: [], quotes });
  expect(chatDraftSummary(composed)).toBe('对比 「第一段原话」 与 「第二段 多行原话」 的差别');
  const onlyFirst = composeChatDraft(`只看 ${quoteToken(quotes[0])}`, [], [], quotes);
  expect(parseChatDraft(onlyFirst).quotes).toEqual([quotes[0]]);
  const none = composeChatDraft('普通文本', [], [], quotes);
  expect(none).toBe('普通文本');
});
it('preserves ordinary code and malformed context as text', () => {
  for (const text of ['```json\n{}\n```', '```veymux-context\n{broken}\n```', '```veymux-context\n{"attachments":[null],"mentions":[]}\n```', '```veymux-context\n{"attachments":[],"mentions":[],"quotes":[{"reference":""}]}\n```']) expect(parseChatDraft(text)).toEqual({ text, attachments: [], mentions: [] });
});
