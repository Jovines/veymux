// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearChatSnapshots } from './chatSnapshot';
const renderer = vi.hoisted(() => ({ load: vi.fn(), get: vi.fn() }));
vi.mock('./chatRenderers', () => ({ loadChatRichContent: renderer.load, getChatRichContent: renderer.get }));
vi.mock('../markdown/Markdown', () => ({ Markdown: ({ content }: { content: string }) => <p>{content}</p> }));
import { SessionChatView } from './SessionChatView';
afterEach(() => { cleanup(); clearChatSnapshots(); renderer.load.mockReset(); renderer.get.mockReset(); vi.unstubAllGlobals(); });
it('shows other replies while interactive content loads in its own message', async () => {
  let ready!: () => void;
  renderer.load.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
  renderer.get.mockReturnValue(undefined);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ agentAvailable: true, messages: [{ id: 'plain', role: 'assistant', content: '先显示普通消息', createdAt: 0, status: 'stored' }, { id: 'rich', role: 'assistant', content: '不应闪现的 Markdown 原文', createdAt: 1, status: 'stored', ui: { version: 1, code: 'example' } }] })));
  render(<SessionChatView sessionId="delayed-renderer" onTerminal={() => {}} />);
  await act(async () => {});
  expect(renderer.load).toHaveBeenCalledOnce();
  expect(screen.queryByText('不应闪现的 Markdown 原文')).toBeNull();
  expect(screen.getByText('先显示普通消息')).toBeTruthy();
  expect(screen.getByText('正在加载交互内容…')).toBeTruthy();
  expect(screen.queryByRole('status', { name: '正在加载对话' })).toBeNull();
  renderer.get.mockReturnValue(() => <table><tbody><tr><td>排版后的表格</td></tr></tbody></table>);
  await act(async () => ready());
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.queryByText('不应闪现的 Markdown 原文')).toBeNull();
});

it('keeps history visible when the renderer fails and retries only the interactive content', async () => {
  renderer.get.mockReturnValue(undefined);
  renderer.load.mockRejectedValueOnce(new Error('chunk unavailable')).mockImplementationOnce(async () => { renderer.get.mockReturnValue(() => <div>已恢复交互内容</div>); });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ agentAvailable: true, messages: [{ id: 'retry-rich', role: 'assistant', content: '仍可阅读的说明', createdAt: 1, status: 'stored', ui: { version: 1, code: 'example' } }] })));
  render(<SessionChatView sessionId="renderer-retry" onTerminal={() => {}} />);
  expect(await screen.findByText('仍可阅读的说明')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'重新加载交互内容'}));
  expect(await screen.findByText('已恢复交互内容')).toBeTruthy();
});
