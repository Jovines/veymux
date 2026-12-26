// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPeerMessage } from './ChatPeerMessage';
import type { ChatMessage } from './chatMessages';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function peerMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'peer-msg-1',
    role: 'peer',
    content: '已核对完两部分资料。',
    createdAt: Date.UTC(2026, 0, 1, 12, 0),
    status: 'delivered',
    peer: {
      direction: 'incoming',
      sessionId: 'session-partner-1',
      name: '资料整理助手',
      agentSlug: 'codex',
      direct: true,
      available: true,
    },
    ...overrides,
  };
}

describe('ChatPeerMessage', () => {
  it('renders direction, peer name, group badge, and switches session when clicking an available peer', () => {
    const dispatched: string[] = [];
    const listener = (event: Event) => dispatched.push((event as CustomEvent<string>).detail);
    window.addEventListener('switch-terminal-session', listener);
    try {
      render(
        <ChatPeerMessage
          message={peerMessage({
            peer: {
              direction: 'outgoing',
              sessionId: 'session-partner-2',
              name: '分析助手',
              agentSlug: 'claude',
              groupName: '联合研究',
              direct: false,
              available: true,
            },
          })}
        />,
      );
      expect(screen.getByText('发给')).toBeTruthy();
      expect(screen.getByText('联合研究')).toBeTruthy();
      expect(screen.queryByRole('button', { name: '展开全文' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: '切换到「分析助手」会话' }));
      expect(dispatched).toEqual(['session-partner-2']);
    } finally {
      window.removeEventListener('switch-terminal-session', listener);
    }
  });

  it('collapses long peer messages by default, toggles expansion, and auto-expands when located', () => {
    const longBody = Array.from({ length: 8 }, (_, index) => `第 ${index + 1} 行：详细的协作同步内容与核对结果。`).join('\n');
    const { rerender, container } = render(<ChatPeerMessage message={peerMessage({ content: longBody })} />);
    expect(container.querySelector('[data-chat-peer-collapsed]')).not.toBeNull();
    const toggle = screen.getByRole('button', { name: '展开全文' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(container.querySelector('[data-chat-peer-collapsed]')).toBeNull();
    expect(screen.getByRole('button', { name: '收起' }).getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '收起' }));
    expect(container.querySelector('[data-chat-peer-collapsed]')).not.toBeNull();

    rerender(<ChatPeerMessage message={peerMessage({ content: longBody })} located />);
    expect(container.querySelector('[data-chat-peer-collapsed]')).toBeNull();
  });

  it('shows non-normal delivery status only and renders unavailable peer as plain text', () => {
    render(
      <ChatPeerMessage
        message={peerMessage({
          status: 'failed',
          peer: {
            direction: 'outgoing',
            sessionId: 'closed-session',
            name: '已关闭的会话',
            direct: true,
            available: false,
          },
        })}
      />,
    );
    expect(screen.getByText('发送失败')).toBeTruthy();
    expect(screen.getByText('已关闭的会话')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /切换到/ })).toBeNull();
  });

  it('renders merged multi-recipient group broadcast targets with overflow counter and partial failure status', () => {
    render(
      <ChatPeerMessage
        message={peerMessage({
          status: 'partial_failed',
          peer: {
            direction: 'outgoing',
            sessionId: 's1',
            name: '成员一',
            groupName: '协作组 A',
            available: true,
            targets: [
              { sessionId: 's1', name: '成员一', available: true },
              { sessionId: 's2', name: '成员二', available: true },
              { sessionId: 's3', name: '成员三', available: true },
              { sessionId: 's4', name: '成员四', available: false },
            ],
          },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: '切换到「成员一」会话' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '切换到「成员二」会话' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '切换到「成员三」会话' })).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByText('部分发送失败')).toBeTruthy();
    expect(screen.getByText('协作组 A')).toBeTruthy();
  });
});
