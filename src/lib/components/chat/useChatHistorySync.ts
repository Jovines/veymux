import { useEffect } from 'react';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { SECURE_READY_EVENT } from '../../federation/connectionRecovery';

/** Stream notifications wake the visible history; polling remains a fallback.
 * An invalidation during a request must survive until that request finishes. */
export function useChatHistorySync(sessionId: string, visible: boolean,
  refresh: (signal: AbortSignal) => Promise<void>, onFailure: () => void) {
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    let fetching = false, queued = false, failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => { clearTimeout(timer); timer = setTimeout(() => void poll(), delay); };
    const poll = async () => {
      if (abort.signal.aborted || document.visibilityState === 'hidden') return;
      if (fetching) { queued = true; return; }
      clearTimeout(timer); fetching = true; queued = false;
      try { await refresh(abort.signal); failures = 0; }
      catch { if (!abort.signal.aborted) { failures++; onFailure(); } }
      finally {
        fetching = false;
        if (!abort.signal.aborted) schedule(queued ? 0 : failures === 0 ? 6000 : Math.min(30_000, 2500 * 2 ** failures));
      }
    };
    const wake = () => {
      if (abort.signal.aborted || document.visibilityState === 'hidden') return;
      if (fetching) queued = true;
      else schedule(0);
    };
    const unsubscribe = useTerminalStore.subscribe((state, previous) => {
      const index = state.sessions.get(sessionId)?.chatAttention?.index;
      const before = previous.sessions.get(sessionId)?.chatAttention?.index;
      if (!index || index === before) return;
      // Acknowledging exposure changes viewed IDs, not message contents.
      const streams = index.streamingIds ?? [], prevStreams = before?.streamingIds ?? [];
      if (index.conversationId !== before?.conversationId || index.messageIds.length !== before.messageIds.length
        || index.messageIds.some((id, at) => id !== before.messageIds[at])
        || streams.length !== prevStreams.length
        || streams.some((id, at) => id !== prevStreams[at])) wake();
    });
    const resume = () => { void poll(); };
    void poll();
    window.addEventListener('online', resume); window.addEventListener(SECURE_READY_EVENT, resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      abort.abort(); clearTimeout(timer); unsubscribe();
      window.removeEventListener('online', resume); window.removeEventListener(SECURE_READY_EVENT, resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [sessionId, visible, refresh, onFailure]);
}
