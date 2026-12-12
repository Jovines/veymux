import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Quote, X } from 'lucide-react';
import { useKeyboardLayer } from '../../hooks/useKeyboardLayer';
import type { ChatQuote } from './chatComposerContent';

/** Inspect the full text of an inline chat quote without disturbing the draft. */
export function ChatQuotePreview({ quote, close }: { quote: ChatQuote; close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useKeyboardLayer(panel, true, close);
  return createPortal(<div data-sidebar-gesture-ignore className="fixed inset-0 z-modal-backdrop flex items-center justify-center bg-[var(--app-backdrop)] preview-safe-area [--preview-safe-area-gap:0.5rem] sm:[--preview-safe-area-gap:1.5rem]" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="引用内容预览" className="z-modal-panel flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground">
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border/30 px-4">
        <Quote size={15} aria-hidden="true" className="shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{quote.reference}</h2>
          <p className="truncate text-xs text-muted-foreground">{quote.author} · {quote.time}</p>
        </div>
        <button type="button" aria-label="关闭引用预览" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-2" onClick={close}><X size={17} /></button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
        <blockquote className="veymux-native-select whitespace-pre-wrap break-words rounded-xl border-l-2 border-primary/50 bg-surface-2/60 px-4 py-3 text-sm leading-7 text-foreground">{quote.text}</blockquote>
      </div>
    </section>
  </div>, document.body);
}
