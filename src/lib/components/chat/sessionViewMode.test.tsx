// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readSessionViewMode, useSessionViewMode } from './sessionViewMode';
import { useSessionDirectoryStore } from '../../stores/useSessionDirectory';
const connection = vi.hoisted(() => ({ client: { closed: false } }));
vi.mock('../../federation/browserIntegration', () => ({ currentSecureClient: () => connection.client, savedConnection: () => undefined }));
afterEach(() => { cleanup(); useSessionDirectoryStore.getState().replace([]); vi.unstubAllGlobals(); localStorage.clear(); });
it('opens the inventory mode before a delayed preference read without writing a preference', async () => {
  let finish!: (value: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetch);
  useSessionDirectoryStore.getState().replace([{ sessionId: 'inventory-chat', name: 'Session', lastActivity: 1, viewMode: 'chat' }]);
  localStorage.setItem(`veymux:session-view:${location.origin}:inventory-chat`, 'terminal');
  expect(readSessionViewMode('inventory-chat')).toBe('chat');
  const view = renderHook(() => useSessionViewMode('inventory-chat'));
  expect(view.result.current[0]).toBe('chat');
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/terminal/inventory-chat/view-mode');
  await act(async () => finish(Response.json({ mode: 'terminal', updatedAt: 2 })));
  expect(view.result.current[0]).toBe('terminal');
});
it('uses arriving inventory while disconnected but preserves a newer local choice', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const view = renderHook(() => useSessionViewMode('arriving-inventory'));
  expect(view.result.current[0]).toBe('terminal');
  const records = [{ sessionId: 'arriving-inventory', name: 'Session', lastActivity: 1, viewMode: 'chat' as const }];
  act(() => useSessionDirectoryStore.getState().replace(records));
  expect(view.result.current[0]).toBe('chat');
  act(() => view.result.current[1]('terminal'));
  act(() => useSessionDirectoryStore.getState().replace([...records]));
  expect(view.result.current[0]).toBe('terminal');
});
it('keeps an explicitly requested shared layout ahead of the directory fallback', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  useSessionDirectoryStore.getState().replace([{ sessionId: 'shared-default', name: 'Session', lastActivity: 1, viewMode: 'terminal' }]);
  const view = renderHook(() => useSessionViewMode('shared-default', true, 'chat', true));
  expect(view.result.current[0]).toBe('chat');
});
it('loads server state, follows another client, and restores the persisted mode after remount', async () => {
  let mode = 'chat';
  vi.stubGlobal('fetch', vi.fn(async (_url, init?: RequestInit) => { if (init?.method === 'PUT') mode = JSON.parse(String(init.body)).mode; return Response.json({ mode, updatedAt: 1 }); }));
  const first = renderHook(() => useSessionViewMode('sync'));
  await waitFor(() => expect(first.result.current[0]).toBe('chat'));
  mode = 'terminal'; act(() => window.dispatchEvent(new Event('online'))); await waitFor(() => expect(first.result.current[0]).toBe('terminal'));
  act(() => first.result.current[1]('chat')); await waitFor(() => expect(mode).toBe('chat'));
  first.unmount(); const reopened = renderHook(() => useSessionViewMode('sync')); await waitFor(() => expect(reopened.result.current[0]).toBe('chat'));
});
it('serializes rapid toggles and ignores an older GET completing after a local choice', async () => {
  let resolveRead!: (value: Response) => void, resolveWrite!: (value: Response) => void;
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn((_url, init?: RequestInit) => {
    if (!init?.method) return new Promise<Response>(resolve => { resolveRead = resolve; });
    const mode = JSON.parse(String(init.body)).mode; writes.push(mode);
    if (writes.length === 1) return new Promise<Response>(resolve => { resolveWrite = resolve; });
    return Promise.resolve(Response.json({ mode, updatedAt: 2 }));
  }));
  const f = renderHook(() => useSessionViewMode('rapid'));
  act(() => { f.result.current[1]('chat'); f.result.current[1]('terminal'); }); expect(writes).toEqual(['chat']);
  await act(async () => resolveRead(Response.json({ mode: 'chat', updatedAt: 0 }))); expect(f.result.current[0]).toBe('terminal');
  await act(async () => resolveWrite(Response.json({ mode: 'chat', updatedAt: 1 })));
  await waitFor(() => expect(writes).toEqual(['chat', 'terminal'])); expect(f.result.current[0]).toBe('terminal');
});
it('resumes synchronization after reconnect and discards responses from the previous connection', async () => {
  let resolveOld!: (value: Response) => void;
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((_url, init?: RequestInit) => {
    if (!init?.method && ++reads === 1) return new Promise<Response>(resolve => { resolveOld = resolve; });
    return Promise.resolve(Response.json({ mode: 'chat', updatedAt: 2 }));
  }));
  const f = renderHook(() => useSessionViewMode('reconnect'));
  connection.client.closed = true;
  connection.client = { closed: false };
  await act(async () => resolveOld(Response.json({ mode: 'terminal', updatedAt: 1 })));
  act(() => window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(f.result.current[0]).toBe('chat'));
  expect(reads).toBe(2);
});
