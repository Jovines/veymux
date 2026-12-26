import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BellDot,
  ChartBar,
  FolderOpen,
  GitCompare,
  Keyboard,
  Languages,
  ListTodo,
  MessageCircle,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings,
  Sun,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useKeyboardLayer } from '../hooks/useKeyboardLayer';
import { useSessionDirectory } from '../stores/useSessionDirectory';
import { useTerminalStore } from '../stores/useTerminalStore';
import { sessionNeedsReview } from '../utils/agentAttention';
import type { RightSidebarTab } from '../stores/useSidebarStore';
import type { VeymuxColorTheme } from '../terminal/theme';

export type CommandPaletteMode = 'commands' | 'shortcuts';

export interface CommandPaletteProps {
  open: boolean;
  initialMode?: CommandPaletteMode;
  activeSessionId: string | null;
  colorTheme: VeymuxColorTheme;
  workspacesEnabled: boolean;
  todosEnabled: boolean;
  canSearchTerminal: boolean;
  hasAttentionSession: boolean;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onOpenRightTab: (tab: RightSidebarTab) => void;
  onOpenWorkspaces: () => void;
  onOpenTodos: () => void;
  onSearchActiveSession: () => void;
  onToggleSessionViewMode: () => void;
  onJumpAttention: () => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onOpenSettings: () => void;
  onOpenQuota: () => void;
}

interface PaletteItem {
  id: string;
  section: 'sessions' | 'navigation' | 'actions';
  title: string;
  subtitle?: string | null;
  keywords?: string;
  shortcut?: string[];
  badge?: { text: string; tone: 'primary' | 'success' | 'warning' | 'muted' };
  icon: ReactNode;
  onSelect: () => void;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

function matchesQuery(haystack: string, rawQuery: string): boolean {
  const q = rawQuery.trim().toLocaleLowerCase();
  if (!q) return true;
  const target = haystack.toLocaleLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((token) => target.includes(token));
}

function KeyCap({ keys }: { keys: string[] }) {
  return (
    <span className="hidden shrink-0 items-center gap-0.5 sm:inline-flex" aria-hidden="true">
      {keys.map((key, idx) => (
        <kbd
          key={`${key}-${idx}`}
          className="inline-flex min-w-[20px] items-center justify-center rounded border border-border/50 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

export function CommandPalette({
  open,
  initialMode = 'commands',
  activeSessionId,
  colorTheme,
  workspacesEnabled,
  todosEnabled,
  canSearchTerminal,
  hasAttentionSession,
  onClose,
  onSelectSession,
  onNewSession,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onOpenRightTab,
  onOpenWorkspaces,
  onOpenTodos,
  onSearchActiveSession,
  onToggleSessionViewMode,
  onJumpAttention,
  onToggleTheme,
  onToggleLanguage,
  onOpenSettings,
  onOpenQuota,
}: CommandPaletteProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<CommandPaletteMode>(initialMode);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const sessionDirectory = useSessionDirectory();
  const terminalSessions = useTerminalStore((state) => state.sessions);

  useKeyboardLayer(panelRef, open, onClose);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setQuery('');
    setSelectedIndex(0);
    if (initialMode === 'commands') {
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (open && mode === 'commands') {
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }, [open, mode]);

  const mac = useMemo(() => isMacPlatform(), []);
  const modKey = mac ? '⌘' : 'Ctrl';
  const altKey = mac ? '⌥' : 'Alt';
  const shiftKey = mac ? '⇧' : 'Shift';

  const allItems = useMemo<PaletteItem[]>(() => {
    const run = (fn: () => void) => () => {
      onClose();
      fn();
    };

    const sessionItems: PaletteItem[] = sessionDirectory.map((session) => {
      const live = terminalSessions.get(session.sessionId);
      const isActive = session.sessionId === activeSessionId;
      const isWorking = live?.agentStatus === 'working';
      const needsAttention = live?.agentStatus === 'waiting' || sessionNeedsReview(live);
      const badge = isActive
        ? { text: t('commandPalette.current'), tone: 'primary' as const }
        : needsAttention
          ? { text: t('commandPalette.attention'), tone: 'warning' as const }
          : isWorking
            ? { text: t('commandPalette.working'), tone: 'success' as const }
            : undefined;
      return {
        id: `session:${session.sessionId}`,
        section: 'sessions',
        title: session.displayName,
        subtitle: session.displaySubtitle || session.cwd,
        keywords: `${session.displayName} ${session.displaySubtitle ?? ''} ${session.cwd ?? ''} ${session.agent?.displayName ?? ''} ${session.mode ?? ''}`,
        badge,
        icon: (
          <span
            className={`inline-flex h-2 w-2 shrink-0 rounded-full ${
              needsAttention
                ? 'bg-[var(--warning)]'
                : isWorking
                  ? 'bg-[var(--success)] animate-pulse'
                  : isActive
                    ? 'bg-primary'
                    : 'bg-muted-foreground/40'
            }`}
          />
        ),
        onSelect: run(() => onSelectSession(session.sessionId)),
      };
    });

    const navItems: PaletteItem[] = [
      {
        id: 'nav:left-sidebar',
        section: 'navigation',
        title: t('commandPalette.toggleLeftSidebar'),
        keywords: 'sidebar sessions left 侧栏 会话栏',
        shortcut: [modKey, 'B'],
        icon: <PanelLeft size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onToggleLeftSidebar),
      },
      {
        id: 'nav:right-sidebar',
        section: 'navigation',
        title: t('commandPalette.toggleRightSidebar'),
        keywords: 'sidebar right tools 工具栏 右侧栏',
        shortcut: [modKey, shiftKey, 'E'],
        icon: <PanelRight size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onToggleRightSidebar),
      },
      {
        id: 'nav:files',
        section: 'navigation',
        title: t('commandPalette.openFiles'),
        keywords: 'files explorer search tree 文件 目录',
        shortcut: [modKey, shiftKey, 'P'],
        icon: <FolderOpen size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(() => onOpenRightTab('files')),
      },
      {
        id: 'nav:git',
        section: 'navigation',
        title: t('commandPalette.openGit'),
        keywords: 'git diff changes review 变更 审阅',
        icon: <GitCompare size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(() => onOpenRightTab('git')),
      },
      {
        id: 'nav:architecture',
        section: 'navigation',
        title: t('commandPalette.openArchitecture'),
        keywords: 'architecture diagram map 架构 图谱',
        icon: <Network size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(() => onOpenRightTab('architecture')),
      },
    ];

    if (workspacesEnabled) {
      navItems.push({
        id: 'nav:workspaces',
        section: 'navigation',
        title: t('commandPalette.openWorkspaces'),
        keywords: 'workspaces project 工作空间',
        icon: <Workflow size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onOpenWorkspaces),
      });
    }

    if (todosEnabled) {
      navItems.push({
        id: 'nav:todos',
        section: 'navigation',
        title: t('commandPalette.openTodos'),
        keywords: 'todos tasks 待办 任务',
        icon: <ListTodo size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onOpenTodos),
      });
    }

    const actionItems: PaletteItem[] = [
      {
        id: 'action:new-terminal',
        section: 'actions',
        title: t('commandPalette.newTerminal'),
        keywords: 'new session terminal create 新建 终端 会话',
        shortcut: mac ? [modKey, 'D'] : undefined,
        icon: <Plus size={15} className="shrink-0 text-primary" />,
        onSelect: run(onNewSession),
      },
    ];

    if (activeSessionId && canSearchTerminal) {
      actionItems.push({
        id: 'action:search-session',
        section: 'actions',
        title: t('commandPalette.searchTerminal'),
        keywords: 'find search terminal chat output 查找 搜索 输出',
        shortcut: [modKey, 'F'],
        icon: <Search size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onSearchActiveSession),
      });
    }

    if (activeSessionId) {
      actionItems.push({
        id: 'action:toggle-view-mode',
        section: 'actions',
        title: t('commandPalette.toggleViewMode'),
        keywords: 'chat terminal view mode 对话 终端 视图 切换',
        icon: <MessageCircle size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onToggleSessionViewMode),
      });
    }

    if (hasAttentionSession) {
      actionItems.push({
        id: 'action:jump-attention',
        section: 'actions',
        title: t('commandPalette.jumpAttention'),
        keywords: 'attention review waiting notification 待处理 提醒',
        shortcut: [altKey, shiftKey, '↓'],
        icon: <BellDot size={15} className="shrink-0 text-[color:var(--warning)]" />,
        onSelect: run(onJumpAttention),
      });
    }

    actionItems.push(
      {
        id: 'action:toggle-theme',
        section: 'actions',
        title: colorTheme === 'dark' ? t('commandPalette.toggleThemeLight') : t('commandPalette.toggleThemeDark'),
        keywords: 'theme dark light flexoki color 主题 深色 浅色',
        icon: colorTheme === 'dark'
          ? <Sun size={15} className="shrink-0 text-muted-foreground" />
          : <Moon size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onToggleTheme),
      },
      {
        id: 'action:toggle-language',
        section: 'actions',
        title: t('commandPalette.switchLanguage'),
        keywords: 'language locale chinese english 语言 中文 英文',
        icon: <Languages size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onToggleLanguage),
      },
      {
        id: 'action:open-quota',
        section: 'actions',
        title: t('commandPalette.openQuota'),
        keywords: 'quota usage subscription 额度 订阅',
        icon: <ChartBar size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onOpenQuota),
      },
      {
        id: 'action:open-settings',
        section: 'actions',
        title: t('commandPalette.openSettings'),
        keywords: 'settings preferences config 设置 偏好',
        icon: <Settings size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: run(onOpenSettings),
      },
      {
        id: 'action:show-shortcuts',
        section: 'actions',
        title: t('commandPalette.showShortcuts'),
        keywords: 'shortcuts hotkeys keyboard help 快捷键 帮助',
        shortcut: mac ? [modKey, '/'] : [modKey, shiftKey, '/'],
        icon: <Keyboard size={15} className="shrink-0 text-muted-foreground" />,
        onSelect: () => setMode('shortcuts'),
      },
    );

    return [...sessionItems, ...actionItems, ...navItems];
  }, [
    sessionDirectory,
    terminalSessions,
    activeSessionId,
    colorTheme,
    workspacesEnabled,
    todosEnabled,
    canSearchTerminal,
    hasAttentionSession,
    modKey,
    altKey,
    shiftKey,
    mac,
    t,
    onClose,
    onSelectSession,
    onNewSession,
    onToggleLeftSidebar,
    onToggleRightSidebar,
    onOpenRightTab,
    onOpenWorkspaces,
    onOpenTodos,
    onSearchActiveSession,
    onToggleSessionViewMode,
    onJumpAttention,
    onToggleTheme,
    onToggleLanguage,
    onOpenSettings,
    onOpenQuota,
  ]);

  const filteredItems = useMemo(() => {
    if (!query.trim()) return allItems;
    return allItems.filter((item) => matchesQuery(`${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''}`, query));
  }, [allItems, query]);

  const safeSelectedIndex = filteredItems.length > 0 ? Math.min(selectedIndex, filteredItems.length - 1) : 0;

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const activeItem = filteredItems[safeSelectedIndex];
    if (!activeItem) return;
    const node = itemRefs.current.get(activeItem.id);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [filteredItems, safeSelectedIndex]);

  const groupedSections = useMemo(() => {
    const order: Array<{ key: PaletteItem['section']; label: string }> = [
      { key: 'sessions', label: t('commandPalette.sectionSessions') },
      { key: 'actions', label: t('commandPalette.sectionActions') },
      { key: 'navigation', label: t('commandPalette.sectionNavigation') },
    ];
    return order
      .map((section) => ({
        ...section,
        items: filteredItems.filter((item) => item.section === section.key),
      }))
      .filter((section) => section.items.length > 0);
  }, [filteredItems, t]);

  const shortcutGroups = useMemo(() => [
    {
      title: t('commandPalette.groupNavigation'),
      items: [
        { label: t('commandPalette.shortcutPalette'), keys: mac ? [modKey, 'P'] : [modKey, shiftKey, 'K'] },
        { label: t('commandPalette.shortcutShortcuts'), keys: mac ? [modKey, '/'] : [modKey, shiftKey, '/'] },
        { label: t('commandPalette.shortcutLeftSidebar'), keys: [modKey, 'B'] },
        { label: t('commandPalette.shortcutRightSidebar'), keys: [modKey, shiftKey, 'E'] },
        { label: t('commandPalette.shortcutFileSearch'), keys: [modKey, shiftKey, 'P'] },
        { label: t('commandPalette.shortcutCycleSession'), keys: [modKey, shiftKey, '[ / ]'] },
        { label: t('commandPalette.shortcutNextAttention'), keys: [altKey, shiftKey, '↑ / ↓'] },
      ],
    },
    {
      title: t('commandPalette.groupTerminal'),
      items: [
        { label: t('commandPalette.shortcutTerminalSearch'), keys: [modKey, 'F'] },
        { label: t('commandPalette.shortcutClearTerminal'), keys: [modKey, 'K'] },
        ...(mac ? [{ label: t('commandPalette.shortcutNewSession'), keys: [modKey, 'D'] }] : []),
      ],
    },
    {
      title: t('commandPalette.groupSplits'),
      items: [
        { label: t('commandPalette.shortcutSplitNavigate'), keys: [modKey, shiftKey, '←↑↓→'] },
        { label: t('commandPalette.shortcutSplitClose'), keys: [modKey, shiftKey, mac ? '⌫' : 'Backspace'] },
      ],
    },
    {
      title: t('commandPalette.groupFiles'),
      items: [
        { label: t('commandPalette.shortcutFileFind'), keys: [modKey, 'F'] },
        { label: t('commandPalette.shortcutDiffHunk'), keys: [mac ? 'F7 / ⇧F7' : 'F7 / Shift+F7'] },
      ],
    },
  ], [t, modKey, altKey, shiftKey, mac]);

  if (!open) return null;

  const badgeToneClass = (tone: NonNullable<PaletteItem['badge']>['tone']) => {
    switch (tone) {
      case 'primary':
        return 'bg-primary/15 text-primary';
      case 'success':
        return 'bg-[rgb(var(--success-rgb)_/_0.14)] text-[color:var(--success)]';
      case 'warning':
        return 'bg-[rgb(var(--warning-rgb)_/_0.14)] text-[color:var(--warning)]';
      default:
        return 'bg-surface-2 text-muted-foreground';
    }
  };

  let runningFlatIndex = -1;

  return (
    <>
      <div
        className="fixed inset-0 z-modal-backdrop bg-[var(--app-backdrop)]"
        onMouseDown={onClose}
        aria-hidden="true"
      />
      <div className="pointer-events-none fixed inset-0 z-modal-panel flex items-start justify-center px-3 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-[10vh]">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t('commandPalette.open')}
          data-command-palette="true"
          className="pointer-events-auto flex max-h-[min(36rem,calc(100dvh-2rem))] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface shadow-[0_20px_50px_var(--app-shadow-strong)]"
        >
        {/* Mode tabs & close */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/30 px-3 py-2">
          <div className="inline-flex items-center rounded-lg bg-surface-2 p-0.5" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'commands'}
              onClick={() => setMode('commands')}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${
                mode === 'commands' ? 'bg-surface-elevated text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Terminal size={13} />
              <span>{t('commandPalette.commandsTab')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'shortcuts'}
              onClick={() => setMode('shortcuts')}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${
                mode === 'shortcuts' ? 'bg-surface-elevated text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Keyboard size={13} />
              <span>{t('commandPalette.shortcutsTab')}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <X size={15} />
          </button>
        </div>

        {mode === 'commands' ? (
          <>
            <div className="flex shrink-0 items-center gap-2 border-b border-border/30 px-3.5 py-2.5">
              <Search size={16} className="shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (filteredItems.length > 0) setSelectedIndex((safeSelectedIndex + 1) % filteredItems.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (filteredItems.length > 0) setSelectedIndex((safeSelectedIndex - 1 + filteredItems.length) % filteredItems.length);
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    setSelectedIndex(0);
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    if (filteredItems.length > 0) setSelectedIndex(filteredItems.length - 1);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    filteredItems[safeSelectedIndex]?.onSelect();
                  }
                }}
                placeholder={t('commandPalette.placeholder')}
                aria-label={t('commandPalette.placeholder')}
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => { setQuery(''); inputRef.current?.focus({ preventScroll: true }); }}
                  aria-label={t('sidebarFilter.clear')}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" role="listbox" aria-label={t('commandPalette.commandsTab')}>
              {groupedSections.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-muted-foreground">
                  {t('commandPalette.noResults')}
                </div>
              ) : (
                groupedSections.map((section) => (
                  <div key={section.key} className="mb-2 last:mb-0">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {section.label}
                    </div>
                    <div className="space-y-0.5">
                      {section.items.map((item) => {
                        runningFlatIndex += 1;
                        const flatIndex = runningFlatIndex;
                        const isSelected = flatIndex === safeSelectedIndex;
                        return (
                          <button
                            key={item.id}
                            ref={(el) => {
                              if (el) itemRefs.current.set(item.id, el);
                              else itemRefs.current.delete(item.id);
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onMouseEnter={() => setSelectedIndex(flatIndex)}
                            onClick={item.onSelect}
                            className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                              isSelected ? 'bg-surface-2 text-foreground' : 'text-foreground/90 hover:bg-surface-2/60'
                            }`}
                          >
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                              {item.icon}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium sm:text-[13px]">{item.title}</span>
                              {item.subtitle && (
                                <span className="block truncate text-[11px] text-muted-foreground">{item.subtitle}</span>
                              )}
                            </span>
                            {item.badge && (
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badgeToneClass(item.badge.tone)}`}>
                                {item.badge.text}
                              </span>
                            )}
                            {item.shortcut && <KeyCap keys={item.shortcut} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="hidden shrink-0 items-center justify-between border-t border-border/30 bg-surface-2/40 px-3.5 py-1.5 text-[11px] text-muted-foreground sm:flex">
              <span>{t('commandPalette.footerHint')}</span>
              <span className="font-mono text-[10px]">{mac ? `${modKey}+P` : `${modKey}+${shiftKey}+K`}</span>
            </div>
          </>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {shortcutGroups.map((group) => (
                <div key={group.title} className="rounded-xl border border-border/30 bg-surface-2/40 p-3">
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    {group.title}
                  </h3>
                  <div className="space-y-2">
                    {group.items.map((shortcut) => (
                      <div key={shortcut.label} className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 text-foreground/90">{shortcut.label}</span>
                        <span className="inline-flex shrink-0 items-center gap-0.5">
                          {shortcut.keys.map((key, idx) => (
                            <kbd
                              key={`${shortcut.label}-${key}-${idx}`}
                              className="inline-flex min-w-[20px] items-center justify-center rounded border border-border/50 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground"
                            >
                              {key}
                            </kbd>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>
      </div>
    </>
  );
}
