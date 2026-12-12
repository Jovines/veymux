// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { listCollaborationGroups } from '../../terminal/api';
import { useChatMentions } from './useChatMentions';

vi.mock('../../terminal/api', () => ({
  listCollaborationGroups: vi.fn(),
  subscribeCollaborationGroups: () => () => {},
}));
vi.mock('../../stores/useSessionDirectory', () => ({
  useSessionDirectory: () => [{ sessionId: 'other', agent: { slug: 'agent' }, displayName: 'Example Agent' }],
  useSessionPresentations: () => [],
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('keeps existing choices usable while reopening refreshes the roster', async () => {
  const data = { groups: [], sessions: [] } as unknown as Awaited<ReturnType<typeof listCollaborationGroups>>;
  vi.mocked(listCollaborationGroups).mockResolvedValueOnce(data);
  const { result, rerender } = renderHook(({ open }) => useChatMentions('current', true, open), { initialProps: { open: true } });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ open: false });
  let complete!: (value: typeof data) => void;
  vi.mocked(listCollaborationGroups).mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  rerender({ open: true });
  expect(listCollaborationGroups).toHaveBeenCalledTimes(2);
  expect(result.current.status).toBe('ready');
  expect(result.current.members[0]).toMatchObject({ sessionId: 'other', name: 'Example Agent' });
  await act(async () => complete(data));
});
