import { useEffect, useRef, useState } from 'react';
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Regex,
  Search,
  WholeWord,
  X,
} from 'lucide-react';
import type { ISearchOptions, SearchAddon } from '@xterm/addon-search';
import { useI18n } from '../../i18n';

export interface TerminalSearchBarProps {
  open: boolean;
  searchAddon: SearchAddon | null;
  initialQuery?: string;
  isLightTheme?: boolean;
  onClose: () => void;
}

function getSearchDecorations(isLightTheme: boolean): NonNullable<ISearchOptions['decorations']> {
  return {
    matchBackground: isLightTheme ? '#E6E4D9' : '#403E3C',
    matchBorder: '#878580',
    matchOverviewRuler: '#D0A215',
    activeMatchBackground: '#D0A215',
    activeMatchBorder: '#DA702C',
    activeMatchColorOverviewRuler: '#DA702C',
  };
}

export function TerminalSearchBar({
  open,
  searchAddon,
  initialQuery = '',
  isLightTheme = false,
  onClose,
}: TerminalSearchBarProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [resultIndex, setResultIndex] = useState(-1);
  const [resultCount, setResultCount] = useState(0);

  useEffect(() => {
    if (!open) return;
    if (initialQuery) setQuery(initialQuery);
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    });
  }, [open, initialQuery]);

  useEffect(() => {
    if (!searchAddon || typeof searchAddon.onDidChangeResults !== 'function') return;
    const sub = searchAddon.onDidChangeResults((event) => {
      setResultIndex(event.resultIndex);
      setResultCount(event.resultCount);
    });
    return () => sub?.dispose?.();
  }, [searchAddon]);

  useEffect(() => {
    if (!searchAddon) return;
    if (!open || !query) {
      if (typeof searchAddon.clearDecorations === 'function') searchAddon.clearDecorations();
      setResultIndex(-1);
      setResultCount(0);
      return;
    }
    if (typeof searchAddon.findNext !== 'function') return;
    try {
      searchAddon.findNext(query, {
        caseSensitive,
        wholeWord,
        regex,
        incremental: true,
        decorations: getSearchDecorations(isLightTheme),
      });
    } catch {
      // Invalid regex while typing: keep UI calm and clear stale count.
      setResultIndex(-1);
      setResultCount(0);
    }
  }, [open, query, caseSensitive, wholeWord, regex, isLightTheme, searchAddon]);

  const runSearch = (direction: 'next' | 'prev') => {
    if (!searchAddon || !query) return;
    const options: ISearchOptions = {
      caseSensitive,
      wholeWord,
      regex,
      decorations: getSearchDecorations(isLightTheme),
    };
    try {
      if (direction === 'next') searchAddon.findNext?.(query, options);
      else searchAddon.findPrevious?.(query, options);
    } catch {
      // Ignore invalid regex syntax while user edits.
    }
  };

  if (!open) return null;

  const statusText = !query
    ? ''
    : resultCount > 0 && resultIndex >= 0
      ? t('terminalSearch.matchCount', { current: resultIndex + 1, total: resultCount })
      : resultCount > 0
        ? t('terminalSearch.matchCount', { current: 1, total: resultCount })
        : t('terminalSearch.noMatches');

  return (
    <div
      data-terminal-search-bar="true"
      data-terminal-overlay-ui="true"
      data-sidebar-gesture-ignore
      role="search"
      aria-label={t('terminalSearch.placeholder')}
      className="absolute right-2 top-2 z-30 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-xl border border-border/70 bg-surface/95 px-2 py-1.5 shadow-[0_8px_24px_var(--app-shadow-soft)] backdrop-blur-md"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <Search size={13} className="shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              runSearch(event.shiftKey ? 'prev' : 'next');
            }
          }}
          placeholder={t('terminalSearch.placeholder')}
          aria-label={t('terminalSearch.placeholder')}
          className="w-36 min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none sm:w-48"
        />
        {statusText && (
          <span
            data-terminal-search-count="true"
            className={`shrink-0 font-mono text-[10px] ${
              resultCount === 0 ? 'text-destructive' : 'text-muted-foreground'
            }`}
          >
            {statusText}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => setCaseSensitive((v) => !v)}
          aria-pressed={caseSensitive}
          aria-label={t('terminalSearch.caseSensitive')}
          title={t('terminalSearch.caseSensitive')}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
            caseSensitive ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground'
          }`}
        >
          <CaseSensitive size={13} />
        </button>
        <button
          type="button"
          onClick={() => setWholeWord((v) => !v)}
          aria-pressed={wholeWord}
          aria-label={t('terminalSearch.wholeWord')}
          title={t('terminalSearch.wholeWord')}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
            wholeWord ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground'
          }`}
        >
          <WholeWord size={13} />
        </button>
        <button
          type="button"
          onClick={() => setRegex((v) => !v)}
          aria-pressed={regex}
          aria-label={t('terminalSearch.regex')}
          title={t('terminalSearch.regex')}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
            regex ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground'
          }`}
        >
          <Regex size={13} />
        </button>
        <span className="mx-0.5 h-3.5 w-px bg-border/40" aria-hidden="true" />
        <button
          type="button"
          onClick={() => runSearch('prev')}
          disabled={!query}
          aria-label={t('terminalSearch.previous')}
          title={`${t('terminalSearch.previous')} (Shift+Enter)`}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-surface-2 hover:text-foreground disabled:opacity-35"
        >
          <ChevronUp size={14} />
        </button>
        <button
          type="button"
          onClick={() => runSearch('next')}
          disabled={!query}
          aria-label={t('terminalSearch.next')}
          title={`${t('terminalSearch.next')} (Enter)`}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-surface-2 hover:text-foreground disabled:opacity-35"
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('terminalSearch.close')}
          title={`${t('terminalSearch.close')} (Esc)`}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
