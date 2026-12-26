import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Bot, Check, Copy, CornerUpLeft, Quote, X } from 'lucide-react';
import { chatTurns, chatSendStatus, type ChatMessage } from './chatMessages';
import { parseChatContent, type ChatReference } from './chatReferences';
import { ChatMessageViewport } from './ChatMessageViewport';
import { LoadingSpinner } from '../ui/Loading';
import { ChatMarkdown } from './ChatMarkdown';
import { getChatRichContent, loadChatRichContent } from './chatRenderers';
import { attachmentToken, type ChatQuote } from './chatComposerContent';
import { parseChatDisplayDraft } from './chatDisplayContent';
import { ChatAttachmentCards } from './ChatAttachmentCards';
import { useChatAttachmentPreview } from './useChatAttachmentPreview';
import { ChatInlineContent } from './ChatInlineContent';
import { ChatQuotePreview } from './ChatQuotePreview';
import { TerminalPeekTrigger } from './SessionTerminalPeek';
import { chatReplyExcerpt } from '../../../server/shared/chatReplyContext';
import { ChatTime } from './ChatTime';
import { ChatPeerMessage } from './ChatPeerMessage';
export { chatTime } from './ChatTime';
const builtInIcons = new Set(['amp', 'antigravity', 'claude', 'codex', 'copilot', 'cursor', 'droid', 'gemini', 'goose', 'grok', 'kimi', 'opencode']);
export function ChatAgentLabel({ name, slug, waiting = false }: { name: string; slug?: string; waiting?: boolean }) {
  const icon = slug && builtInIcons.has(slug) ? `url(/icons/agents/${slug}.svg) center / contain no-repeat` : undefined;
  return <span className={`inline-flex items-center gap-2 font-medium text-foreground/75${waiting ? ' chat-agent-waiting' : ''}`}>{icon ? <span aria-hidden="true" className="h-4 w-4 shrink-0 bg-current" style={{ mask: icon, WebkitMask: icon }} /> : <Bot size={15} aria-hidden="true" />}<span>{name}</span></span>;
}
export function ChatAgentHeader({ name, slug, children, waiting = false }: { name: string; slug?: string; children?: ReactNode; waiting?: boolean }) {
  return <div data-chat-agent-header data-chat-agent-awaiting={waiting || undefined} className="mb-2 flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] leading-4"><TerminalPeekTrigger label={`查看${name}的终端`} className="inline-flex items-center rounded-md"><ChatAgentLabel name={name} slug={slug} waiting={waiting} /></TerminalPeekTrigger>{children}</div>;
}
export function ChatReferenceCard({ reference, onRemove }: { reference: ChatReference; onRemove?: () => void }) {
  return <blockquote className="mb-2 min-w-0 rounded-lg border-l-2 border-primary/50 bg-surface px-3 py-2 text-left">
    <div className="flex items-center gap-2 text-[11px] leading-5 text-muted-foreground"><Quote size={12} /><span className="min-w-0 flex-1 truncate">{reference.author} · {reference.time}</span>{onRemove && <button type="button" aria-label="移除消息引用" title="移除引用" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-surface-2" onPointerDown={e => e.preventDefault()} onClick={onRemove}><X size={13} /></button>}</div>
    <p className="line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/75" title={reference.text}>{reference.text}</p>
  </blockquote>;
}
export function ChatUserContent({ content }: { content: string }) {
  const { parsed, draft, separateFiles } = useMemo(() => {
    const parsedContent = parseChatContent(content);
    const parsedDraft = parseChatDisplayDraft(parsedContent.text);
    const files = parsedDraft.attachments.filter(file => !file.reference || !parsedDraft.text.includes(attachmentToken(file)));
    return { parsed: parsedContent, draft: parsedDraft, separateFiles: files };
  }, [content]);
  const { onPreview, preview } = useChatAttachmentPreview(draft.attachments);
  const [previewQuote, setPreviewQuote] = useState<ChatQuote | null>(null);
  return <>{parsed.reference && <ChatReferenceCard reference={parsed.reference} />}<ChatAttachmentCards files={separateFiles} onPreview={onPreview} />{draft.text && <p className="whitespace-pre-wrap break-words text-base leading-7"><ChatInlineContent text={draft.text} files={draft.attachments} mentions={draft.mentions} quotes={draft.quotes} onPreview={onPreview} onPreviewQuote={setPreviewQuote} /></p>}{preview}{previewQuote && <ChatQuotePreview quote={previewQuote} close={() => setPreviewQuote(null)} />}</>;
}
export function ChatUserMessage({ content, createdAt, status, messageId, actionsOpen, children, delivery }: { content: string; createdAt: number; status: string; messageId?: string; actionsOpen?: boolean; children?: ReactNode; delivery?: ReactNode }) {
  return <article data-chat-turn="user" data-chat-message={messageId} data-actions-open={actionsOpen || undefined} className="ml-auto flex w-fit max-w-[88%] flex-col items-end sm:max-w-[85%]">
    <div data-chat-user-bubble data-chat-message-content className="veymux-native-select w-fit max-w-full rounded-2xl bg-surface-2 px-4 py-3"><ChatUserContent content={content} /></div>
    <div data-chat-message-actions className="chat-user-meta mt-1 flex min-h-8 flex-wrap items-center justify-end gap-2 text-[10px] text-muted-foreground">
      <span>{status}</span><ChatTime at={createdAt} className="opacity-60" />{children}
    </div>
    {delivery && <div className="max-w-full">{delivery}</div>}
  </article>;
}
function ChatReplyTarget({ message, original, onJump, loading }: { message: ChatMessage; original?: ChatMessage; onJump?: (target: string, reply: string) => void; loading?: boolean }) {
  if (!message.replyTo) return null;
  const context = message.replyContext?.id === message.replyTo ? message.replyContext
    : (original?.role === 'user' || original?.role === 'peer') ? { id: original.id, text: chatReplyExcerpt(original.content), createdAt: original.createdAt } : null;
  if (!context) return null;
  const className = 'mb-1 flex min-w-0 items-center gap-1.5 text-left text-[11px] leading-5 text-muted-foreground/70';
  const label = <>{loading ? <LoadingSpinner size={12} className="shrink-0" /> : <CornerUpLeft size={12} aria-hidden="true" className="shrink-0 opacity-70" />}<span className="shrink-0">回复 <ChatTime at={context.createdAt} /></span><span aria-hidden="true">·</span><span className="min-w-0 truncate">{context.text}</span></>;
  return onJump ? <button type="button" data-chat-reply-context={context.id} aria-label={`查看原消息：${context.text}`} aria-busy={loading || undefined} title={`点击定位原消息：${context.text}`} className={`${className} w-full rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} onPointerDown={event => event.preventDefault()} onClick={() => onJump(context.id, message.id)}>{label}</button>
    : <div data-chat-reply-context={context.id} title={`回复你的消息：${context.text}`} className={className}>{label}</div>;
}
const action = 'chat-message-action inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-lg text-muted-foreground/60 transition hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring';
export const ChatTimeline = memo(function ChatTimeline({ messages, agentName, agentSlug, canWrite, copied, onCopy, onReference, sessionId, uiWritable, onAction, pendingMessage, scrollRoot, nearbyIds, unreadIds, viewing, onViewed, replyStatus, replyFeedback, onJumpToReply, locatingReply, locatedMessageId, renderDelivery }: {
  scrollRoot?: RefObject<HTMLDivElement>; nearbyIds?: Set<string>;
  sessionId: string; uiWritable: boolean; onAction: (content: string) => Promise<boolean>;
  messages: ChatMessage[]; agentName: string; agentSlug?: string; canWrite: boolean; copied: string;
  pendingMessage?: ReactNode; replyStatus?: ReactNode; replyFeedback?: ReactNode;
  renderDelivery?: (message: ChatMessage) => ReactNode;
  unreadIds?: string[]; viewing?: boolean; onViewed?: (id: string) => void;
  onJumpToReply?: (target: string, reply: string) => void; locatingReply?: string; locatedMessageId?: string;
  onCopy: (text: string, id: string) => void; onReference: (message: ChatMessage, selected?: string) => void;
}) {
  const RichContent = getChatRichContent();
  const needsRenderer = messages.some(message => !!message.ui);
  const [rendererAttempt, setRendererAttempt] = useState(0);
  const [rendererFailed, setRendererFailed] = useState(false);
  const [, rendererReady] = useState(0);
  useEffect(() => {
    if (!needsRenderer || RichContent) return;
    let active = true;
    setRendererFailed(false);
    void loadChatRichContent().then(() => { if (active) rendererReady(value => value + 1); }, () => { if (active) setRendererFailed(true); });
    return () => { active = false; };
  }, [needsRenderer, RichContent, rendererAttempt]);
  const originals = useMemo(() => new Map(messages.filter(message => message.role === 'user' || message.role === 'peer').map(message => [message.id, message])), [messages]);
  const groupKeys = useRef(new Map<string, string>());
  const turns = useMemo(() => chatTurns(messages).map(turn => {
    if (turn.role !== 'assistant') return turn;
    const id = turn.messages.map(message => groupKeys.current.get(message.id)).find(Boolean) || turn.id;
    for (const message of turn.messages) groupKeys.current.set(message.id, id);
    return { ...turn, id };
  }), [messages]);
  const [openActions, setOpenActions] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pointerType = useRef('');
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpenActions(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenActions(null); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, []);
  return <div ref={root} className="space-y-6 sm:space-y-7" onPointerDownCapture={event => { pointerType.current = event.pointerType; }} onClick={event => {
    // Touch users reveal the same actions as hover, without intercepting text
    // selection, links, or controls rendered inside Markdown/OpenUI messages.
    if (!event.detail || (pointerType.current !== 'touch' && !window.matchMedia?.('(hover: none)').matches)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('button, a, input, textarea, select, label, summary, [role="button"], [contenteditable="true"]')) return;
    if (window.getSelection()?.toString().trim()) return;
    const id = target.closest<HTMLElement>('[data-chat-message]')?.dataset.chatMessage;
    setOpenActions(current => id && current !== id ? id : null);
  }}>{turns.map(turn => {
    const last = turn.messages[turn.messages.length - 1], user = turn.role === 'user';
    const text = turn.messages.map(message => message.content).join('\n\n');
    const quote = (message: ChatMessage) => canWrite && <button type="button" aria-label="引用消息" title="引用这条消息" className={`${action} shrink-0`} onPointerDown={e => e.preventDefault()} onClick={() => { setOpenActions(null); onReference(message); }}><Quote size={13} /></button>;
    if (user) return <ChatMessageViewport key={turn.id} id={turn.id} root={scrollRoot} nearby={nearbyIds} located={locatedMessageId === turn.id}><ChatUserMessage messageId={turn.id} actionsOpen={openActions === turn.id} content={text} createdAt={last.createdAt} status={last.status === 'pending' && last.delivery?.inputCheckFailed && renderDelivery ? '' : chatSendStatus(last.status, last.delivery)} delivery={renderDelivery?.(last)}><span className="chat-message-tools">{quote(last)}
      <button type="button" className={action} aria-label="复制消息" title="复制" onClick={() => onCopy(text, turn.id)}>{copied === turn.id ? <Check size={13} /> : <Copy size={13} />}{copied === turn.id && <span className="text-[10px]">已复制</span>}</button>
    </span></ChatUserMessage></ChatMessageViewport>;
    if (turn.role === 'peer') return <section key={turn.id} data-chat-turn="peer" aria-label="Agent 协作消息" className="w-full space-y-2">
      {turn.messages.map((message, index) => <ChatMessageViewport key={message.id} id={message.id} root={scrollRoot} nearby={nearbyIds} located={locatedMessageId === message.id}>
        <ChatPeerMessage
          message={message}
          actionsOpen={openActions === message.id}
          located={locatedMessageId === message.id}
          replyTarget={message.replyTo && message.replyTo !== turn.messages[index - 1]?.replyTo ? <ChatReplyTarget message={message} original={originals.get(message.replyTo)} onJump={onJumpToReply} loading={locatingReply === message.id} /> : undefined}
          actions={<>{quote(message)}<button type="button" className={action} aria-label="复制协作消息" title="复制" onClick={() => onCopy(message.content, message.id)}>{copied === message.id ? <Check size={13} /> : <Copy size={13} />}{copied === message.id && <span className="text-[10px]">已复制</span>}</button></>}
        />
      </ChatMessageViewport>)}
    </section>;
    return <article key={turn.id} data-chat-turn="assistant" className="w-full">
      <ChatAgentHeader name={agentName} slug={agentSlug} />
      <div className="chat-replies min-w-0">{turn.messages.map((message, index) => <ChatMessageViewport key={message.id} id={message.id} root={scrollRoot} nearby={nearbyIds} located={locatedMessageId === message.id} unread={unreadIds?.includes(message.id)} viewing={viewing && !message.ui?.streaming && (!message.ui || !!RichContent)} onViewed={onViewed}><div data-chat-message={message.id} data-actions-open={openActions === message.id || undefined} className="chat-reply min-w-0">
        {message.replyTo && message.replyTo !== turn.messages[index - 1]?.replyTo && <ChatReplyTarget message={message} original={originals.get(message.replyTo)} onJump={onJumpToReply} loading={locatingReply === message.id} />}
        <div data-chat-message-content className="session-chat-markdown veymux-native-select min-w-0 break-words">
          {message.ui && RichContent ? <RichContent key={message.id} message={message} sessionId={sessionId} canWrite={uiWritable} onAction={onAction} onReference={canWrite ? text => onReference(message, text) : undefined} /> : message.ui ? <div role="status" className="min-h-16 py-3 text-sm text-muted-foreground">{rendererFailed ? <><ChatMarkdown content={message.content} /><button type="button" className="mt-2 min-h-11 rounded-lg px-3 hover:bg-surface-2" onClick={() => setRendererAttempt(value => value + 1)}>重新加载交互内容</button></> : <span className="inline-flex items-center gap-2"><LoadingSpinner size={14} />正在加载交互内容…</span>}</div> : <ChatMarkdown content={message.content} />}
        </div>
        <div data-chat-message-actions className="chat-reply-meta flex items-center gap-2">
          <div data-chat-reply-leading className="flex min-w-0 flex-1 items-center gap-2">
            {message.id === messages.at(-1)?.id && replyStatus}
            {unreadIds?.includes(message.id) && <span data-chat-unread-label className="shrink-0 text-[10px] text-muted-foreground/70">新消息</span>}
            {index < turn.messages.length - 1 && <span aria-hidden="true" className="chat-reply-divider min-w-0 flex-1" />}
          </div>
          <span className="chat-message-tools shrink-0">{quote(message)}<button type="button" className={action} aria-label="复制回复" title="复制" onClick={() => onCopy(message.content, message.id)}>{copied === message.id ? <Check size={13} /> : <Copy size={13} />}{copied === message.id && <span className="text-[10px]">已复制</span>}</button></span>
          <ChatTime at={message.createdAt} className="shrink-0 text-[11px] tabular-nums text-muted-foreground/60" />
        </div>
      </div></ChatMessageViewport>)}</div>
    </article>;
  })}{pendingMessage}{replyFeedback && <article data-chat-reply-feedback data-chat-turn="assistant" className="w-full"><ChatAgentHeader name={agentName} slug={agentSlug} waiting>{replyFeedback}</ChatAgentHeader></article>}</div>;
});
