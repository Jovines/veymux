import { memo, useEffect, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, Bot, ChevronDown, ChevronUp, Users } from 'lucide-react';
import type { ChatMessage } from './chatMessages';
import { ChatMarkdown } from './ChatMarkdown';
import { ChatTime } from './ChatTime';

const builtInIcons = new Set(['amp', 'antigravity', 'claude', 'codex', 'copilot', 'cursor', 'droid', 'gemini', 'goose', 'grok', 'kimi', 'opencode']);

const COLLAPSE_CHAR_LIMIT = 220;
const COLLAPSE_LINE_LIMIT = 3;

function peerStatusLabel(status: string): { label: string; destructive?: boolean } | null {
  if (status === 'pending') return { label: '发送中' };
  if (status === 'partial_failed') return { label: '部分发送失败', destructive: true };
  if (status === 'failed' || status === 'expired') return { label: '发送失败', destructive: true };
  if (status === 'cancelled') return { label: '已取消' };
  return null;
}

function PeerAgentBadge({ name, slug, available, sessionId }: {
  name: string;
  slug?: string;
  available?: boolean;
  sessionId: string;
}) {
  const icon = slug && builtInIcons.has(slug) ? `url(/icons/agents/${slug}.svg) center / contain no-repeat` : undefined;
  const inner = (
    <>
      {icon
        ? <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 bg-current opacity-85" style={{ mask: icon, WebkitMask: icon }} />
        : <Bot size={13} aria-hidden="true" className="shrink-0 opacity-75" />}
      <span className="truncate font-medium">{name}</span>
    </>
  );
  if (!available) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground/80">
        {inner}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-chat-peer-jump={sessionId}
      title={`切换到「${name}」会话`}
      aria-label={`切换到「${name}」会话`}
      className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-foreground transition-colors hover:bg-surface-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={event => event.preventDefault()}
      onClick={event => {
        event.stopPropagation();
        window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: sessionId }));
      }}
    >
      {inner}
    </button>
  );
}

export const ChatPeerMessage = memo(function ChatPeerMessage({
  message,
  actionsOpen,
  located,
  replyTarget,
  actions,
}: {
  message: ChatMessage;
  actionsOpen?: boolean;
  located?: boolean;
  replyTarget?: ReactNode;
  actions?: ReactNode;
}) {
  const peer = message.peer;
  const isLong = message.content.length > COLLAPSE_CHAR_LIMIT || message.content.split('\n').length > COLLAPSE_LINE_LIMIT;
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (located) setExpanded(true);
  }, [located]);

  if (!peer) return null;
  const outgoing = peer.direction === 'outgoing';
  const statusInfo = peerStatusLabel(message.status);
  const collapsed = isLong && !expanded;
  const targets = peer.targets && peer.targets.length > 1
    ? peer.targets
    : [{ sessionId: peer.sessionId, name: peer.name, agentSlug: peer.agentSlug, agentName: peer.agentName, serviceLabel: peer.serviceLabel, available: peer.available }];
  const visibleTargets = targets.slice(0, 3);
  const hiddenTargets = targets.slice(3);

  return (
    <div
      data-chat-message={message.id}
      data-chat-peer-direction={peer.direction}
      data-chat-peer-session={peer.sessionId}
      data-actions-open={actionsOpen || undefined}
      className={`chat-reply min-w-0 rounded-xl border border-border/50 border-l-2 bg-surface px-3.5 py-2.5 ${outgoing ? 'border-l-primary/60' : 'border-l-foreground/30'}`}
    >
      <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-4 text-muted-foreground">
        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-muted-foreground">
          {outgoing
            ? <ArrowUpRight size={13} aria-hidden="true" className="shrink-0 text-primary" />
            : <ArrowDownLeft size={13} aria-hidden="true" className="shrink-0 text-foreground/75" />}
          <span>{outgoing ? '发给' : '来自'}</span>
        </span>
        {visibleTargets.map((target, index) => (
          <span key={target.sessionId} className="inline-flex min-w-0 items-center gap-1">
            {index > 0 && <span aria-hidden="true" className="text-muted-foreground/50">·</span>}
            <PeerAgentBadge
              name={target.name}
              slug={target.agentSlug}
              available={target.available}
              sessionId={target.sessionId}
            />
          </span>
        ))}
        {hiddenTargets.length > 0 && (
          <span
            className="inline-flex shrink-0 items-center rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground"
            title={targets.map(target => target.name).join('、')}
          >
            +{hiddenTargets.length}
          </span>
        )}
        {peer.groupName && (
          <span
            className="inline-flex min-w-0 max-w-[10rem] items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted-foreground"
            title={`协作组：${peer.groupName}`}
          >
            <Users size={10} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{peer.groupName}</span>
          </span>
        )}
        {targets.length === 1 && peer.serviceLabel && (
          <span className="max-w-[8rem] truncate rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-muted-foreground">
            {peer.serviceLabel}
          </span>
        )}
        <span className="ml-auto inline-flex shrink-0 items-center gap-2">
          {statusInfo && (
            <span className={`text-[10px] ${statusInfo.destructive ? 'text-destructive' : 'text-muted-foreground/80'}`}>
              {statusInfo.label}
            </span>
          )}
          <ChatTime at={message.createdAt} className="tabular-nums text-muted-foreground/60" />
        </span>
      </div>

      {replyTarget}

      <div
        data-chat-message-content
        data-chat-peer-collapsed={collapsed || undefined}
        className={`session-chat-markdown veymux-native-select relative min-w-0 break-words text-[13px] leading-6 text-foreground/85 ${collapsed ? 'max-h-[5.25rem] cursor-pointer overflow-hidden' : ''}`}
        onClick={collapsed ? (event) => {
          const target = event.target instanceof Element ? event.target : null;
          if (target?.closest('a, button') || window.getSelection()?.toString().trim()) return;
          setExpanded(true);
        } : undefined}
      >
        <ChatMarkdown content={message.content} />
        {collapsed && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface via-surface/75 to-transparent"
          />
        )}
      </div>

      {(isLong || actions) && (
        <div data-chat-message-actions className="chat-reply-meta mt-1.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center">
            {isLong && (
              <button
                type="button"
                data-chat-peer-toggle
                aria-expanded={expanded}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onPointerDown={event => event.preventDefault()}
                onClick={event => {
                  event.stopPropagation();
                  setExpanded(value => !value);
                }}
              >
                {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                <span>{expanded ? '收起' : '展开全文'}</span>
              </button>
            )}
          </div>
          {actions && <span className="chat-message-tools shrink-0">{actions}</span>}
        </div>
      )}
    </div>
  );
});
