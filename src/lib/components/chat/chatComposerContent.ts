import { isContextReference, type ContextReference } from '../../terminal/contextReference';
export interface ChatAttachment { path: string; name: string; type?: string; size?: number; reference?: string; context?: ContextReference }
export interface ChatInsertionPoint { value: string; start: number; end: number }
export interface ChatMention { sessionId: string; groupId: string; groupName: string; name: string; subtitle?: string }
export interface ChatQuote { reference: string; author: string; time: string; text: string }
export interface ChatComposerContent { text: string; attachments: ChatAttachment[]; mentions: ChatMention[]; quotes?: ChatQuote[] }
const marker = '```veymux-context\n';
export const mentionToken = (member: ChatMention) => `@「${member.name}${member.groupName ? ` · ${member.groupName}` : ''}」`;
export const attachmentToken = (file: ChatAttachment) => file.reference ? `【${file.reference}${file.context?.id ? `@${file.context.id}` : ''}】` : '';
export const quoteToken = (quote: ChatQuote) => quote.reference ? `【${quote.reference}】` : '';
export function activeChatMentions(text: string, mentions: ChatMention[]): ChatMention[] {
  return mentions.filter(member => text.includes(mentionToken(member)));
}
export function activeChatQuotes(text: string, quotes: ChatQuote[]): ChatQuote[] {
  return quotes.filter(quote => quote.reference && text.includes(quoteToken(quote)));
}
/** A readable text envelope keeps attachments and routing usable by existing Agents. */
export function composeChatDraft(text: string, attachments: ChatAttachment[], mentions: ChatMention[], quotes: ChatQuote[] = []): string {
  const active = activeChatMentions(text, mentions);
  const activeQuotes = activeChatQuotes(text, quotes);
  const body = text.trim();
  const payload = activeQuotes.length ? { attachments, mentions: active, quotes: activeQuotes } : { attachments, mentions: active };
  // A user may be discussing this envelope format. Wrap literal markers once
  // so their own code remains message text rather than becoming metadata.
  return body + (attachments.length || active.length || activeQuotes.length || body.includes(marker) ? `${body ? '\n\n' : ''}${marker}${JSON.stringify(payload)}\n\`\`\`` : '');
}
export function parseChatDraft(content: string): ChatComposerContent {
  const plain: ChatComposerContent = { text: content, attachments: [], mentions: [] };
  const at = content.lastIndexOf(marker);
  if (at < 0 || at > 0 && !content.slice(0, at).endsWith('\n\n') || !content.endsWith('\n```')) return plain;
  try {
    const value = JSON.parse(content.slice(at + marker.length, -4));
    if (!Array.isArray(value.attachments) || !Array.isArray(value.mentions)
      || (value.quotes !== undefined && (!Array.isArray(value.quotes)
        || !value.quotes.every((q: ChatQuote) => q && typeof q === 'object'
          && typeof q.reference === 'string' && q.reference.length > 0 && q.reference.length <= 64
          && typeof q.author === 'string' && typeof q.time === 'string'
          && typeof q.text === 'string' && q.text.length > 0 && q.text.length <= 32000)))
      || !value.attachments.every((a: ChatAttachment) => a && typeof a.path === 'string' && typeof a.name === 'string' && (a.type === undefined || typeof a.type === 'string') && (a.size === undefined || typeof a.size === 'number') && (a.reference === undefined || typeof a.reference === 'string') && (a.context === undefined || isContextReference(a.context) && a.context.path === a.path))
      || !value.mentions.every((m: ChatMention) => m && ['sessionId', 'groupId', 'groupName', 'name'].every(key => typeof m[key as keyof ChatMention] === 'string') && (m.subtitle === undefined || typeof m.subtitle === 'string'))) return plain;
    const quotes: ChatQuote[] = Array.isArray(value.quotes) ? value.quotes : [];
    return { text: content.slice(0, at ? at - 2 : 0), attachments: value.attachments, mentions: value.mentions, ...(quotes.length ? { quotes } : {}) };
  } catch { return plain; }
}
export function chatAttachmentKind(file: ChatAttachment): '图片' | '视频' | '文件' | '目录' | '代码' {
  if (file.context?.kind === 'directory') return '目录';
  if (file.context?.kind === 'code') return '代码';
  if (file.type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|avif|svg)$/i.test(file.name)) return '图片';
  if (file.type?.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name)) return '视频';
  return '文件';
}
export function chatDraftSummary(content: string): string {
  const draft = parseChatDraft(content);
  let text = draft.text;
  for (const file of draft.attachments) if (file.context) text = text.split(attachmentToken(file)).join(file.name);
  for (const quote of draft.quotes ?? []) text = text.split(quoteToken(quote)).join(`「${quote.text.replace(/\s+/g, ' ').trim()}」`);
  return [text, ...draft.attachments.map(file => file.context?.text || `${file.reference || chatAttachmentKind(file)}：${file.name}`)].filter(Boolean).join('\n');
}
