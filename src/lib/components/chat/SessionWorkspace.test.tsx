// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SessionWorkspace } from './SessionWorkspace';
import { SessionViewActions } from './SessionViewActions';
import { ShareAccessContext } from '../../federation/ShareAccessContext';
import { useSessionDirectoryStore } from '../../stores/useSessionDirectory';
vi.mock('./SessionChatView', () => ({ SessionChatView: ({ active, visible }: { active: boolean; visible: boolean }) => <div data-chat-active={active} data-chat-visible={visible}>Chat view</div> }));
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async (_url, init?: RequestInit) => Response.json({ mode: init?.body ? JSON.parse(String(init.body)).mode : null, updatedAt: 1, chatEligibility: { allowed: true, program: 'codex' } }))); });
afterEach(() => { cleanup(); useSessionDirectoryStore.getState().replace([]); localStorage.clear(); vi.unstubAllGlobals(); });
it('does not construct terminals for chat slides, and creates one on the first explicit terminal switch', async () => {
  const { SessionModeSwitch } = await import('./SessionModeSwitch');
  useSessionDirectoryStore.getState().replace([{ sessionId: 'chat-only-slide', name: 'Session', lastActivity: 1, viewMode: 'chat' }]);
  const terminal = vi.fn((visible: boolean) => <textarea aria-label="on-demand terminal" data-visible={visible} defaultValue="preserved" />);
  const tree = (active: boolean) => <><SessionModeSwitch sessionId="chat-only-slide" /><SessionWorkspace sessionId="chat-only-slide" name="Session" active={active} visible={active}>{terminal}</SessionWorkspace></>;
  const view = render(tree(false));
  await screen.findByText('Chat view');
  expect(terminal).not.toHaveBeenCalled();
  view.rerender(tree(true));
  expect(terminal).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '切换到终端' }));
  const input = await screen.findByRole('textbox');
  fireEvent.click(screen.getByRole('button', { name: '切换到对话' }));
  await waitFor(() => expect(input.getAttribute('data-visible')).toBe('false'));
  expect(screen.getByRole('textbox')).toBe(input);
});
it('still creates the measured terminal for a new Agent launched into chat', async () => {
  useSessionDirectoryStore.getState().replace([{ sessionId: 'chat-startup-terminal', name: 'Session', lastActivity: 1, viewMode: 'chat' }]);
  const terminal = vi.fn((visible: boolean) => <textarea aria-label="startup terminal" data-visible={visible} />);
  render(<SessionWorkspace sessionId="chat-startup-terminal" name="Session" active terminalStartupPending>{terminal}</SessionWorkspace>);
  expect(screen.getByRole('textbox', { hidden: true }).getAttribute('data-visible')).toBe('true');
  expect(terminal).toHaveBeenCalled();
  await screen.findByText('Chat view');
});
it('keeps mode actions in the existing session menu and retains the terminal when switching', async () => {
  const done = vi.fn();
  const { container } = render(<><div data-workspace><SessionWorkspace sessionId="canvas-test" name="Task" active>{visible => <textarea data-visible={visible} defaultValue="keep terminal" />}</SessionWorkspace></div><SessionViewActions sessionId="canvas-test" onDone={done} /></>);
  expect(container.querySelector('[data-workspace] button')).toBeNull();
  const terminal = screen.getByRole('textbox');
  fireEvent.click(screen.getByRole('button', { name: '普通对话' }));
  await screen.findByText('Chat view');
  expect(terminal.getAttribute('data-visible')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: '终端' }));
  expect(screen.getByRole('textbox')).toBe(terminal); expect((terminal as HTMLTextAreaElement).value).toBe('keep terminal'); expect(done).toHaveBeenCalledTimes(2);
});

it('restores the server view mode and loads a visible pane without giving it input focus', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ mode: 'chat', updatedAt: 1 })));
  const view = render(<SessionWorkspace sessionId="visible-unfocused-mode" name="Other pane" active={false} visible>{() => <textarea aria-label="retained terminal" />}</SessionWorkspace>);
  await screen.findByText('Chat view');
  await waitFor(() => expect(view.container.querySelector('[data-chat-visible="true"]')).toBeTruthy());
  expect(view.container.querySelector('[data-chat-active="false"]')).toBeTruthy();
  expect(document.activeElement).not.toBe(screen.getByRole('textbox', { hidden: true }));
});

it('switches either way directly in the navigation and blurs the previous input without recreating the terminal', async () => {
  const { SessionModeSwitch } = await import('./SessionModeSwitch');
  render(<><SessionModeSwitch sessionId="quick-toggle" /><SessionWorkspace sessionId="quick-toggle" name="Task" active>{visible => <textarea data-visible={visible} defaultValue="preserved" />}</SessionWorkspace></>);
  const terminal = screen.getByRole('textbox'); terminal.focus();
  fireEvent.click(screen.getByRole('button', { name: '切换到对话' }));
  await screen.findByText('Chat view'); expect(document.activeElement).not.toBe(terminal);
  fireEvent.click(screen.getByRole('button', { name: '切换到终端' }));
  expect(screen.getByRole('textbox')).toBe(terminal); expect(terminal.getAttribute('data-visible')).toBe('true');
  expect((terminal as HTMLTextAreaElement).value).toBe('preserved');
});
it('opens the common session menu from content without stealing native text selection', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('fine') }));
  const menu = vi.fn(); window.addEventListener('veymux:session-context-menu', menu);
  const view = render(<SessionWorkspace sessionId="context" name="Task" active terminalReady>{() => <textarea defaultValue="existing input" />}</SessionWorkspace>);
  const input = screen.getByRole('textbox') as HTMLTextAreaElement; input.setSelectionRange(4, 4);
  fireEvent.contextMenu(input, { clientX: 100, clientY: 80 }); expect(menu).toHaveBeenCalledOnce();
  expect((menu.mock.calls[0][0] as CustomEvent).detail).toEqual({ sessionId: 'context', x: 100, y: 80 });
  expect(view.container.querySelector('[data-session-input-ready="true"]')).toBeTruthy();
  input.setSelectionRange(0, 3); fireEvent.contextMenu(input); expect(menu).toHaveBeenCalledOnce();
  window.removeEventListener('veymux:session-context-menu', menu);
});
it('keeps the todo prompt action as one menu item instead of adding a composer form', () => {
  const insert = vi.fn(); render(<SessionViewActions sessionId="action" onDone={vi.fn()} onInsertTodoPrompt={insert} />);
  fireEvent.click(screen.getByRole('button', { name: '插入待办提示' })); expect(insert).toHaveBeenCalledOnce();
});
it('blocks owner menus and draft targeting in shared content while preserving native selection', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const outerMenu = vi.fn(), insert = vi.fn();
  const view = render(<div onContextMenu={outerMenu}><ShareAccessContext.Provider value={{}}>
    <SessionWorkspace sessionId="guest-context" name="Shared" active terminalReady>{() => <textarea defaultValue="shared text" />}</SessionWorkspace>
    <SessionViewActions sessionId="guest-context" onDone={vi.fn()} onInsertTodoPrompt={insert} />
  </ShareAccessContext.Provider></div>);
  const input = screen.getByRole('textbox') as HTMLTextAreaElement;
  input.setSelectionRange(4, 4);
  expect(fireEvent.contextMenu(input)).toBe(false);
  expect(outerMenu).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '插入待办提示' })).toBeNull();
  expect(screen.queryByRole('button', { name: '分享这个会话' })).toBeNull();
  expect(view.container.querySelector('[data-session-input-ready="true"]')).toBeNull();
  input.setSelectionRange(0, 6);
  expect(fireEvent.contextMenu(input)).toBe(true);
  expect(outerMenu).not.toHaveBeenCalled(); expect(insert).not.toHaveBeenCalled();
});
