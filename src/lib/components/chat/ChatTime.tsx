import { memo, useEffect, useState } from 'react';

// Reuse ICU formatters across messages instead of constructing one for every
// timestamp on each conversation render. Refresh after page resume in case
// the viewer's timezone changed while the page was suspended.
let clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fullDateOptions = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' } as const;
let fullDate = new Intl.DateTimeFormat(undefined, fullDateOptions);
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  fullDate = new Intl.DateTimeFormat(undefined, fullDateOptions);
});

export function chatTime(at: number, now = Date.now()): string {
  const date = new Date(at), today = new Date(now);
  const time = clock.format(date);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, today)) return time;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(date, yesterday)) return `昨天 ${time}`;
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()}年${day}`} ${time}`;
}

export const ChatTime = memo(function ChatTime({ at, className }: { at: number; className?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const midnight = new Date(current);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, midnight.getTime() - current);
    };
    refresh();
    // A suspended tab may resume after its midnight timer was throttled.
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  return <time className={className} dateTime={new Date(at).toISOString()} title={fullDate.format(at)}>{chatTime(at, now)}</time>;
});
