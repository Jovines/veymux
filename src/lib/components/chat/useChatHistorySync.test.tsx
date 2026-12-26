// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useChatHistorySync } from './useChatHistorySync';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { SECURE_READY_EVENT } from '../../federation/connectionRecovery';
const id = 'history-sync';
const index = (ids: string[], viewed: string[] = []) => useTerminalStore.getState().setSessionChatIndex(id, { conversationId: 'conversation', messageIds: ids, viewedMessageIds: viewed });
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(1); }); };
afterEach(() => { cleanup(); useTerminalStore.getState().clearAllTerminalSessions(); vi.useRealTimers(); vi.restoreAllMocks(); });
it('coalesces notifications and ignores viewed acknowledgements and unrelated sessions', async () => {
  vi.useFakeTimers(); index(['first']);
  const refresh = vi.fn(async () => {}), failure = vi.fn();
  renderHook(() => useChatHistorySync(id, true, refresh, failure)); await tick();
  act(() => { index(['first', 'second']); index(['first', 'second', 'third']); });
  await tick(); expect(refresh).toHaveBeenCalledTimes(2);
  act(() => { index(['first', 'second', 'third'], ['second']); useTerminalStore.getState().setSessionChatIndex('other', {conversationId:'other',messageIds:['new']}); });
  await tick(); expect(refresh).toHaveBeenCalledTimes(2);
});
it('does not lose notifications or reconnect events received during a slow request', async () => {
  vi.useFakeTimers(); index(['first']);
  let finish!: () => void;
  const refresh = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
  renderHook(() => useChatHistorySync(id, true, refresh, vi.fn()));
  act(() => { index(['first', 'second']); window.dispatchEvent(new Event(SECURE_READY_EVENT)); });
  await tick(); expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => finish()); await tick(); expect(refresh).toHaveBeenCalledTimes(2);
});
it('wakes immediately after a failure instead of waiting out the retry backoff', async () => {
  vi.useFakeTimers(); index(['first']);
  const refresh = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined), failure = vi.fn();
  renderHook(() => useChatHistorySync(id, true, refresh, failure)); await tick();
  expect(failure).toHaveBeenCalledOnce();
  act(() => window.dispatchEvent(new Event('online'))); await tick();
  expect(refresh).toHaveBeenCalledTimes(2);
});
it('suspends background work and aborts requests and subscriptions on leaving the chat', async () => {
  vi.useFakeTimers(); index(['first']);
  const refresh = vi.fn(async (_signal: AbortSignal) => {}), failure = vi.fn();
  const view = renderHook(({visible}) => useChatHistorySync(id, visible, refresh, failure), {initialProps:{visible:true}}); await tick();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => index(['first', 'second'])); await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(refresh).toHaveBeenCalledOnce();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  act(() => document.dispatchEvent(new Event('visibilitychange'))); await tick(); expect(refresh).toHaveBeenCalledTimes(2);
  view.rerender({visible:false});
  expect(refresh.mock.calls[1][0].aborted).toBe(true);
  act(() => index(['first', 'second', 'third'])); await tick(); expect(refresh).toHaveBeenCalledTimes(2);
});
it('wakes immediately when a streaming reply starts without adding it to unread ids', async () => {
  vi.useFakeTimers(); index(['first'], ['first']);
  const refresh = vi.fn(async () => {}), failure = vi.fn();
  renderHook(() => useChatHistorySync(id, true, refresh, failure)); await tick();
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => {
    useTerminalStore.getState().setSessionChatIndex(id, { conversationId: 'conversation', messageIds: ['first'], viewedMessageIds: ['first'], streamingIds: ['stream-1'] });
  });
  await tick();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(useTerminalStore.getState().sessions.get(id)?.chatAttention?.unreadIds).toEqual([]);
});
