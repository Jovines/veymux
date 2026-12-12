import { FileCode, FileText, Folder, Image, Quote, Video } from 'lucide-react';
import { attachmentToken, chatAttachmentKind, mentionToken, quoteToken, type ChatAttachment, type ChatMention, type ChatQuote } from './chatComposerContent';

import { contextReferenceLabel } from '../../terminal/contextReference';

export const chatInlineTokenClass = 'mx-0.5 inline-flex min-h-8 max-w-full items-center gap-1 rounded-lg border border-border/60 bg-surface-2 px-2 py-0.5 align-middle text-sm text-primary';
export const chatInlineTokenTitleClass = 'max-w-[12rem] truncate';
export const chatQuoteExcerpt = (quote: ChatQuote) => quote.text.replace(/\s+/g, ' ').trim();
export const chatInlineTitle = (part: ChatInlinePart) => part.quote ? `${part.quote.reference} · ${chatQuoteExcerpt(part.quote)}` : part.file?.context ? contextReferenceLabel(part.file.context) : part.file && chatAttachmentKind(part.file) !== '文件' ? part.file.reference || chatAttachmentKind(part.file) : chatInlineLabel(part);
export const chatInlineLabel = (part: ChatInlinePart) => part.quote ? `${part.quote.reference} · ${chatQuoteExcerpt(part.quote)}` : part.file?.context ? contextReferenceLabel(part.file.context) : part.file ? `${part.file.reference} · ${part.file.name}` : `@${part.member!.name}`;
export const chatInlineTooltip = (part: ChatInlinePart) => part.quote ? `${part.quote.reference} · ${part.quote.author} · ${part.quote.time}\n${part.quote.text}` : chatInlineLabel(part);

export interface ChatInlinePart { text: string; token?: string; file?: ChatAttachment; member?: ChatMention; quote?: ChatQuote }
export function chatInlineParts(text: string, files: ChatAttachment[], members: ChatMention[], quotes: ChatQuote[] = []): ChatInlinePart[] {
  const choices = [
    ...files.filter(file => file.reference).map(file => ({ token: attachmentToken(file), file })),
    ...quotes.filter(quote => quote.reference).map(quote => ({ token: quoteToken(quote), quote })),
    ...members.map(member => ({ token: mentionToken(member), member })),
  ].filter(item => item.token).sort((a, b) => b.token.length - a.token.length);
  const parts: ChatInlinePart[] = [];
  let rest = text;
  while (rest) {
    let index = rest.length, found: typeof choices[number] | undefined;
    for (const item of choices) { const at = rest.indexOf(item.token); if (at >= 0 && at < index) { index = at; found = item; } }
    if (!found) { parts.push({ text: rest }); break; }
    if (index) parts.push({ text: rest.slice(0, index) });
    parts.push({ text: found.token, token: found.token, ...('file' in found ? { file: found.file } : 'quote' in found ? { quote: found.quote } : { member: found.member }) });
    rest = rest.slice(index + found.token.length);
  }
  return parts;
}

/** Use the editor's inline ordering and chip geometry in sent and pending messages. */
export function ChatInlineContent({ text, files, mentions, quotes = [], onPreview, onPreviewQuote, mirror = false }: { text: string; files: ChatAttachment[]; mentions: ChatMention[]; quotes?: ChatQuote[]; onPreview?: (file: ChatAttachment) => void; onPreviewQuote?: (quote: ChatQuote) => void; mirror?: boolean }) {
  return <>{chatInlineParts(text, files, mentions, quotes).map((part, index) => {
    if (!part.file && !part.member && !part.quote) return part.text;
    const label = chatInlineLabel(part), tooltip = chatInlineTooltip(part), kind = part.file ? chatAttachmentKind(part.file) : undefined;
    const Icon = part.quote ? Quote : part.file?.context?.kind === 'code' ? FileCode : part.file?.context?.kind === 'directory' ? Folder : kind === '图片' ? Image : kind === '视频' ? Video : FileText;
    const body = <><Icon size={13} aria-hidden="true" className="shrink-0" /><span className={chatInlineTokenTitleClass}>{chatInlineTitle(part)}</span></>;
    return <span key={index} role={mirror ? undefined : 'group'} aria-label={mirror ? undefined : `${part.quote ? '引用' : part.file ? '附件' : '提及'} ${label}`} data-chat-inline-token={mirror ? undefined : part.token} data-chat-inline-kind={mirror ? undefined : part.quote ? 'quote' : part.file ? 'attachment' : 'mention'} className={chatInlineTokenClass} title={tooltip}>
      {part.file && onPreview && !mirror ? <button type="button" aria-label={`预览${kind} ${part.file!.name}`} title={tooltip} className="inline-flex min-w-0 items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onPointerDown={event => event.preventDefault()} onClick={() => onPreview(part.file!)}>{body}</button>
        : part.quote && onPreviewQuote && !mirror ? <button type="button" aria-label={`预览引用 ${part.quote.reference}`} title={tooltip} className="inline-flex min-w-0 items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onPointerDown={event => event.preventDefault()} onClick={() => onPreviewQuote(part.quote!)}>{body}</button>
          : body}
      {mirror && <span aria-hidden="true" className="h-6 w-6 shrink-0" />}
    </span>;
  })}</>;
}
