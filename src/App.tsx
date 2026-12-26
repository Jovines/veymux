import { sessionNeedsReview } from './lib/utils/agentAttention';
import { writeClipboardText } from './lib/utils/clipboard';
import { switchToAttentionSession } from './lib/utils/sessionAttentionNavigation';
import { useAppFeedback } from './lib/components/ui/AppFeedback';
import { observeDragLifetime } from './lib/gesture/dragLifetime';
import { DragDropContext } from './lib/components/DragDropContext';
import { confirmPageAction, runConfirmedPageAction, showPageFeedback } from './lib/desktop/pageFeedback';
import { readBrowserServices } from './lib/services/serviceDirectory';
import { parseArchitectureLink, consumeArchitectureLink, queueArchitectureLink } from './lib/architecture/link';
import { sessionCreationErrorKey, type NewSessionCreationResult, type NewSessionRequestOptions } from './lib/terminal/newSessionRequest';
import { interruptActiveDrag } from './lib/hooks/useDragInterruptionSensor';
import { SessionCollaborationActions } from './lib/components/sidebar/SessionCollaborationActions';
import { isKeyboardLayerOpen, useKeyboardLayer } from './lib/hooks/useKeyboardLayer';
import { hasUnclaimedFocus } from './lib/utils/focusOwnership';
import { CollaborationWorkspaceFrame } from './lib/components/CollaborationWorkspaceFrame';
import { useCollaborationNavigation } from './lib/stores/useCollaborationNavigation';
import { TodoNavigationButton } from './lib/components/todos/TodoNavigationButton';
import { todoWorkspaceKey } from './lib/components/todos/TodoSessionDropTarget';
import { useTodoWorkspace } from './lib/todos/workspace';
import { OptionalFeaturesContext } from './lib/optionalFeatures';
import { LoadingSpinner as RiLoaderLine, LoadingSpinner as RiLoaderCircle } from './lib/components/ui/Loading';
import { useSessionOrderStore } from './lib/stores/useSessionOrderStore';
import { savedConnection, currentSecureClient, SECURE_STATE_EVENT } from './lib/federation/browserIntegration';
import { consumeWorkspaceSession, getWorkspaceHost, reportWorkspace, activateServiceWorkspace, isWorkspaceActive } from './lib/services/workspaceHost';
import React, { useEffect, useCallback, useState, useRef } from 'react';
const MobileSetupGuide = React.lazy(() => import('./lib/components/settings/MobileSetupGuide').then(m => ({ default: m.MobileSetupGuide })));
const ViewportDiagnostics = React.lazy(() => import('./lib/components/terminal/ViewportDiagnostics').then(m => ({ default: m.ViewportDiagnostics })));
// test comment
import { MultiTerminalView, type TerminalSessionInfo } from './lib/components/MultiTerminalView';
import { SessionViewActions } from './lib/components/chat/SessionViewActions';
import { TODO_GUIDANCE } from './lib/todos/guidance';
import { insertSessionDraft } from './lib/terminal/insertSessionDraft';
import { SessionModeSwitch } from './lib/components/chat/SessionModeSwitch';
import { initializeSessionViewMode, readSessionViewMode } from './lib/components/chat/sessionViewMode';
import { CommandPalette, type CommandPaletteMode } from './lib/components/CommandPalette';
import { SessionTabStrip } from './lib/components/SessionTabStrip';
import { SessionCurrentTitle } from './lib/components/SessionCurrentTitle';
import { Switch } from './lib/components/ui/Switch';
import {
  Plus as RiAddLine,
  X as RiCloseLine,
  LayoutGrid as RiLayoutGridLine,
  RefreshCw as RiRefreshLine,
  PenLine as RiPencilLine,
  Keyboard as RiKeyboardLine,
  SlidersHorizontal as RiEqualizerLine,
  Layers as RiStackLine,
  History as RiHistoryLine,
  Trash2 as RiDeleteBinLine,
  Unplug as RiLogoutBoxRLine,
  Bot as RiBotLine,
  Bell as RiBellLine,
  ChevronRight as RiChevronRightLine,
  Moon as RiMoonLine,
  Sun as RiSunLine,
  Folder as RiFolderLine,
  Hash as RiHashLine,
  Clock as RiClockLine,
  CircleHelp as RiCircleHelp,
  BellDot as RiBellDot,
  Play as RiPlayLine,
  FolderOpen as RiFolderOpenLine,
  Cable as RiLinkLine,
  Type as RiFontSize,
  Workflow as RiWorkflowLine,
  ListTodo as RiListTodoLine,
  Search as RiSearchLine,
} from 'lucide-react';
import { Droppable, Draggable, type DragStart, type DragUpdate, type DropResult, type DraggableProvidedDragHandleProps } from '@hello-pangea/dnd';
import { useTerminalSettings } from './lib/hooks/useTerminalSettings';
import { useViewportHeight } from './lib/hooks/useViewportHeight';
import { useNewSessionDefaults } from './lib/hooks/useNewSessionDefaults';
import { readCachedSessionPersistenceSnapshot } from './lib/hooks/useSessionPersistence';
import { useSuperLongPress } from './lib/hooks/useSuperLongPress';
import { markStartupMilestone } from './lib/utils/startupPerformance';
import type { TerminalSessionState, TmuxSessionSummary, TmuxStatus } from './lib/terminal/types';
import { requiresSessionCloseConfirmation, sameSessionCloseBinding } from './lib/terminal/sessionClose';
import { SessionCloseConfirmationKeyboard } from './lib/components/SessionCloseConfirmationKeyboard';
import { getSessionFontSize, setSessionFontSize } from './lib/terminal/sessionFontSize';
import { getCwdLeafName, getSessionDisplayLines, buildFolderGroups, deriveGroupedOrder, reorderGroupedSessionIds } from './lib/terminal/display';
import type { TerminalRendererMode } from './lib/terminal/renderer';
import { getTmuxStatus, killTmuxSession, listTmuxSessions, getToolbarPresetsDoc, replaceToolbarPresetsDoc, logout, getSettings, updateSettings, replaceProgramRules, resetProgramRules, getProgramDetection, replaceProgramDetection, resetProgramDetection, resumeAgentSession, checkVeymuxUpdate, confirmVeymuxUpdateRestart, getServerHealth, dismissServerHealthIncident } from './lib/terminal/api';
import { useVeymuxUpdateState } from './lib/terminal/useVeymuxUpdateState';
import { useServiceUpdatePlan, updateConnectedServices } from './lib/terminal/useServiceUpdatePlan';
import { captureServiceUpdatePlan, type ServiceUpdatePlan } from './lib/terminal/serviceUpdatePlan';
import { inspectServiceUpdates } from './lib/terminal/inspectServiceUpdates';
import { summarizeServiceUpdates } from './lib/terminal/serviceUpdateOverview';
import type { ProgramLabelRule, ProgramDetectionConfig, LocalAccessState, VeymuxUpdateState, ServerHealthState } from './lib/terminal/api';
import { readCache, writeCache, shallowJsonEqual } from './lib/utils/localStorageCache';
import { syncThemeColorMeta } from './lib/utils/themeColorMeta';
import {
  clearPwaAppBadge,
  dismissPwaNotificationsForSession,
  getStoredPwaAiNotificationsEnabled,
  getStoredPwaExitNotificationsEnabled,
  getStoredPwaNotificationAlertStyle,
  getPwaNotificationPermission,
  getStoredPwaNotificationsEnabled,
  isPwaNotificationSupported,
  isPwaNotificationEffective,
  requestPwaNotificationPermission,
  setStoredPwaAiNotificationsEnabled,
  setStoredPwaExitNotificationsEnabled,
  setStoredPwaNotificationAlertStyle,
  setStoredPwaNotificationsEnabled,
  showPwaNotification,
  syncPwaPushPreferences,
  syncPwaPushSubscription,
  unsubscribePwaPush,
  type PwaNotificationAlertStyle,
} from './lib/utils/pwaNotifications';
import { useTerminalStore } from './lib/stores/useTerminalStore';
import {
  PINNED_SIDEBAR_SEPARATOR_WIDTH_PX,
  clampPinnedRightSidebarWidth,
  useSidebarStore,
} from './lib/stores/useSidebarStore';
import { subscribeClientState } from './lib/utils/clientStateSync';
import { clientLog } from './lib/utils/clientLog';
import { shouldClearSessionFilePreview } from './lib/utils/rightSidebarSessionState';
import { useI18n } from './lib/i18n';
import { LeftSidebar } from './lib/components/sidebar/LeftSidebar';
import { SidebarVisibilityButton } from './lib/components/sidebar/SidebarVisibilityButton';
import { DESKTOP_SIDEBAR_QUERY, clampDesktopLeftSidebarWidth } from './lib/utils/sidebarLayout';
import { beginSidebarResize } from './lib/components/sidebar/sidebarResize';
import { DeferredRightSidebar as RightSidebar } from './lib/components/sidebar/DeferredRightSidebar';
import { AndroidMirrorDock } from './lib/components/android/AndroidMirrorDock';
const QuotaView = React.lazy(() => import('./lib/components/sidebar/QuotaView').then(m => ({ default: m.QuotaView })));
import { CodexQuotaBadge } from './lib/components/sidebar/CodexQuotaBadge';
import { AgentTabIcon, AgentCountBadge, AgentCompactStatusOverlay, AgentFloatingSessionButtons } from './lib/components/AgentIndicators';
import { shouldShowTuiLoading } from './lib/utils/agentAttention';
import { type ToolbarSaveState } from './lib/components/settings/ToolbarPresetSettings';
const ToolbarSettingsDialog = React.lazy(() => import('./lib/components/settings/ToolbarSettingsDialog').then(m => ({ default: m.ToolbarSettingsDialog })));
import { createToolbarPresetWriter } from './lib/terminal/toolbarPresetWriter';
const AgentHooksSettings = React.lazy(() => import('./lib/components/settings/AgentHooksSettings'));
const VeymuxUpdateSettings = React.lazy(() => import('./lib/components/settings/VeymuxUpdateSettings').then(m => ({ default: m.VeymuxUpdateSettings })));
const ConnectionQualitySettings = React.lazy(() => import('./lib/components/settings/ConnectionQualitySettings').then(m => ({ default: m.ConnectionQualitySettings })));
const ServerHealthSettings = React.lazy(() => import('./lib/components/settings/ServerHealthSettings').then(m => ({ default: m.ServerHealthSettings })));
import { NewSessionShortcut } from './lib/components/NewSessionShortcut';
import { WorkspaceRetentionSettings } from './lib/components/settings/WorkspaceRetentionSettings';
import { SettingsSections } from './lib/components/settings/SettingsSections';
import { useServiceWorkspaceActivity } from './lib/components/ServiceSwitcher';
import { BUILTIN_TOOLBAR_PRESETS_VERSION, createDefaultToolbarPresets, materializeToolbarPresets, sanitizeToolbarPresets, type ToolbarConfigurationTarget, type ToolbarPresetDefinition } from './lib/components/terminal/mobileKeyboardPresets';
import type { VeymuxColorTheme } from './lib/terminal/theme';
import { getVeymuxDesktopBridge, type DesktopAppUpdateState, type DesktopNativeSnapshot } from './lib/desktop/nativeBridge';
import { StartupScreen } from './lib/components/StartupScreen';
import { useInitialRestoreGate } from './lib/hooks/useInitialRestoreGate';
import { setSessionShellNames, useSessionDirectory } from './lib/stores/useSessionDirectory';
import type { SplitLayout, SplitWorkspaceSummary } from './lib/terminal/splitWorkspaces';
import { MOBILE_SESSION_DESTROY_DROPPABLE_ID, isMobileSessionDestroyDrop } from './lib/terminal/mobileSessionDestroy';

// Cache keys for app-level lazy data fetched from the server. 缓存只是"上次看到"的
// 快照，每次启动还是会发 HTTP 校准；命中时让 UI 不再闪烁默认值 → 自定义值。
const PROGRAM_RULES_CACHE_KEY = 'veymux-program-rules-cache';
const TOOLBAR_PRESETS_CACHE_KEY = 'veymux-toolbar-presets-cache';
const SETTINGS_CACHE_KEY = 'veymux-settings-cache';
const COLOR_THEME_CACHE_KEY = 'veymux-color-theme';
const RIGHT_SIDEBAR_FILE_PREVIEW_OPEN_BY_SESSION_CACHE_KEY = 'veymux:right-sidebar:file-preview-open-by-session:v2';
const RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY = 'veymux:running-session-button-enabled:v1';
const ATTENTION_BUTTON_ENABLED_CACHE_KEY = 'veymux:attention-button-enabled:v1';
const WORKSPACES_ENABLED_CACHE_KEY = 'veymux:workspaces-enabled:v1';
const TODOS_ENABLED_CACHE_KEY = 'veymux:todos-enabled:v1';
const MAX_RIGHT_SIDEBAR_FILE_PREVIEW_OPEN_ROOTS = 60;
const DESKTOP_TAB_MENU_WIDTH = 280;
const DESKTOP_TAB_MENU_MAX_HEIGHT = 420;
const DESKTOP_TAB_MENU_GAP = 8;

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function getDesktopTabMenuPosition(anchor: { x: number; y: number } | null, height = DESKTOP_TAB_MENU_MAX_HEIGHT): React.CSSProperties {
  if (typeof window === 'undefined') {
    return { left: DESKTOP_TAB_MENU_GAP, top: DESKTOP_TAB_MENU_GAP };
  }
  const fallbackX = window.innerWidth / 2;
  const fallbackY = Math.min(64, window.innerHeight / 4);
  const sourceX = anchor?.x ?? fallbackX;
  const sourceY = anchor?.y ?? fallbackY;
  const maxLeft = Math.max(DESKTOP_TAB_MENU_GAP, window.innerWidth - DESKTOP_TAB_MENU_WIDTH - DESKTOP_TAB_MENU_GAP);
  const maxTop = Math.max(DESKTOP_TAB_MENU_GAP, window.innerHeight - height - DESKTOP_TAB_MENU_GAP);
  return {
    left: clampNumber(sourceX + DESKTOP_TAB_MENU_GAP, DESKTOP_TAB_MENU_GAP, maxLeft),
    top: clampNumber(sourceY + DESKTOP_TAB_MENU_GAP, DESKTOP_TAB_MENU_GAP, maxTop),
    width: DESKTOP_TAB_MENU_WIDTH,
    maxHeight: `min(${DESKTOP_TAB_MENU_MAX_HEIGHT}px, calc(100vh - ${DESKTOP_TAB_MENU_GAP * 2}px))`,
  };
}

function isVeymuxColorTheme(v: unknown): v is VeymuxColorTheme {
  return v === 'dark' || v === 'light';
}

type RightSidebarFilePreviewOpenCache = Record<string, { updatedAt: number }>;

function isRightSidebarFilePreviewOpenCache(value: unknown): value is RightSidebarFilePreviewOpenCache {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(([key, entry]) => {
    if (!key || !entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const maybeEntry = entry as { updatedAt?: unknown };
    return typeof maybeEntry.updatedAt === 'number' && Number.isFinite(maybeEntry.updatedAt);
  });
}

function normalizeOpenByRootCache(cache: RightSidebarFilePreviewOpenCache): RightSidebarFilePreviewOpenCache {
  const entries = Object.entries(cache)
    .filter(([key, entry]) => key && Number.isFinite(entry.updatedAt))
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_RIGHT_SIDEBAR_FILE_PREVIEW_OPEN_ROOTS);
  return Object.fromEntries(entries);
}

function isProgramRulesArray(v: unknown): v is ProgramLabelRule[] {
  return Array.isArray(v) && v.every((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const rule = entry as Partial<ProgramLabelRule>;
    return typeof rule.id === 'string'
      && typeof rule.pattern === 'string'
      && typeof rule.output === 'string'
      && (rule.matchType === 'exact' || rule.matchType === 'includes' || rule.matchType === 'prefix' || rule.matchType === 'regex');
  });
}

interface ToolbarPresetsCacheDoc {
  version: number;
  presets: ToolbarPresetDefinition[];
  updatedAt?: number;
}
function isToolbarPresetsCacheDoc(v: unknown): v is ToolbarPresetsCacheDoc {
  return typeof v === 'object' && v !== null &&
    typeof (v as { version?: unknown }).version === 'number' &&
    Array.isArray((v as { presets?: unknown }).presets);
}

interface SettingsCacheDoc {
  preventSleep: boolean;
  networkAvailable: boolean;
  localAccess?: LocalAccessState;
}
function isSettingsCacheDoc(v: unknown): v is SettingsCacheDoc {
  return typeof v === 'object' && v !== null &&
    typeof (v as { preventSleep?: unknown }).preventSleep === 'boolean' &&
    typeof (v as { networkAvailable?: unknown }).networkAvailable === 'boolean';
}

const DEFAULT_LOCAL_ACCESS: LocalAccessState = {
  name: '',
  source: 'auto',
  hostname: '',
  fallbackHostname: '',
  url: '',
  fallbackUrl: '',
  onboardingUrl: null,
  status: 'disabled',
  reason: null,
  httpsEnabled: false,
  caAvailable: false,
  lanAddresses: [],
  interfaces: [],
};
const HISTORY_OVERLAY_STATE_KEY = '__veymuxOverlay';
const HISTORY_BASE_ANCHOR_STATE_KEY = '__veymuxBaseAnchor';
const HISTORY_BASE_GUARD_STATE_KEY = '__veymuxBaseGuard';
const BASE_HISTORY_GUARD_BUFFER_SIZE = 3;
const BASE_HISTORY_GUARD_REARM_DELAY_MS = 250;
const NOTIFICATION_TARGET_CACHE = 'veymux-notification-target-v1';
const NOTIFICATION_TARGET_KEY = '/__veymux-notification-target';
const NOTIFICATION_TARGET_MAX_AGE_MS = 30_000;
const HISTORY_GUARD_DEBUG_ENABLED = false;
type HistoryOverlay =
  | 'left-sidebar'
  | 'right-sidebar'
  | 'right-sidebar-repo-picker'
  | 'right-sidebar-file-preview'
  | 'settings'
  | 'markdown-outline'
  | 'markdown-image-lightbox';

function reportHistoryGuardDebug(message: string, data: Record<string, unknown> = {}): void {
  if (!HISTORY_GUARD_DEBUG_ENABLED) return;
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify({
    level: 'info',
    message: `DEBUG_HistoryBack ${message}`,
    data: {
      ...data,
      href: window.location.href,
      historyLength: window.history.length,
      historyState: window.history.state,
      visibilityState: typeof document === 'undefined' ? null : document.visibilityState,
      userAgent: window.navigator.userAgent,
      ts: Date.now(),
    },
  });
  // sendBeacon bypasses the paired fetch transport, even when it reports success.
  void fetch('/api/client-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => undefined);
}

function isHistoryOverlay(value: unknown): value is HistoryOverlay {
  return value === 'left-sidebar'
    || value === 'right-sidebar'
    || value === 'right-sidebar-repo-picker'
    || value === 'right-sidebar-file-preview'
    || value === 'settings'
    || value === 'markdown-outline'
    || value === 'markdown-image-lightbox';
}

function getHistoryOverlay(state: unknown): HistoryOverlay | null {
  if (!state || typeof state !== 'object') return null;
  const value = (state as Record<string, unknown>)[HISTORY_OVERLAY_STATE_KEY];
  return isHistoryOverlay(value) ? value : null;
}

function toHistoryStateObject(state: unknown): Record<string, unknown> {
  return state && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
}

function withoutHistoryOverlay(state: unknown): Record<string, unknown> {
  const next = toHistoryStateObject(state);
  delete next[HISTORY_OVERLAY_STATE_KEY];
  return next;
}

function toBaseHistoryAnchorState(state: unknown): Record<string, unknown> {
  const next = withoutHistoryOverlay(state);
  delete next[HISTORY_BASE_GUARD_STATE_KEY];
  return {
    ...next,
    [HISTORY_BASE_ANCHOR_STATE_KEY]: true,
  };
}

function pushBaseHistoryGuard(): void {
  if (typeof window === 'undefined') return;
  reportHistoryGuardDebug('pushBaseHistoryGuard:before');
  window.history.pushState(
    {
      ...withoutHistoryOverlay(window.history.state),
      [HISTORY_BASE_ANCHOR_STATE_KEY]: true,
      [HISTORY_BASE_GUARD_STATE_KEY]: true,
    },
    '',
    window.location.href,
  );
  reportHistoryGuardDebug('pushBaseHistoryGuard:after');
}

function pushBaseHistoryGuardBuffer(): void {
  reportHistoryGuardDebug('pushBaseHistoryGuardBuffer:start', { size: BASE_HISTORY_GUARD_BUFFER_SIZE });
  for (let index = 0; index < BASE_HISTORY_GUARD_BUFFER_SIZE; index += 1) {
    pushBaseHistoryGuard();
  }
  reportHistoryGuardDebug('pushBaseHistoryGuardBuffer:end', { size: BASE_HISTORY_GUARD_BUFFER_SIZE });
}

function ensureBaseHistoryGuard(): void {
  if (typeof window === 'undefined') return;
  reportHistoryGuardDebug('ensureBaseHistoryGuard:before');
  window.history.replaceState(
    toBaseHistoryAnchorState(window.history.state),
    '',
    window.location.href,
  );
  pushBaseHistoryGuardBuffer();
  reportHistoryGuardDebug('ensureBaseHistoryGuard:after');
}

function pushHistoryOverlay(overlay: HistoryOverlay): void {
  if (typeof window === 'undefined') return;
  reportHistoryGuardDebug('pushHistoryOverlay:before', { overlay });
  window.history.pushState(
    {
      ...toHistoryStateObject(window.history.state),
      [HISTORY_BASE_ANCHOR_STATE_KEY]: true,
      [HISTORY_OVERLAY_STATE_KEY]: overlay,
      [HISTORY_BASE_GUARD_STATE_KEY]: false,
    },
    '',
    window.location.href,
  );
  reportHistoryGuardDebug('pushHistoryOverlay:after', { overlay });
}

function replaceHistoryOverlay(overlay: HistoryOverlay): void {
  if (typeof window === 'undefined') return;
  reportHistoryGuardDebug('replaceHistoryOverlay:before', { overlay });
  window.history.replaceState(
    {
      ...toHistoryStateObject(window.history.state),
      [HISTORY_BASE_ANCHOR_STATE_KEY]: true,
      [HISTORY_OVERLAY_STATE_KEY]: overlay,
      [HISTORY_BASE_GUARD_STATE_KEY]: false,
    },
    '',
    window.location.href,
  );
  reportHistoryGuardDebug('replaceHistoryOverlay:after', { overlay });
}
// Default shell names for initial render — overridden once the server responds
// with the actual config. Kept in sync with the backend DEFAULT_PROGRAM_DETECTION.shellNames.
const DEFAULT_SHELL_NAMES = ['bash', 'zsh', 'fish', 'sh', 'dash', 'ksh', 'tcsh', 'csh', 'nu'];
let SHELL_NAMES = new Set(DEFAULT_SHELL_NAMES);

type TabTerminalSessionState = Pick<
  TerminalSessionState,
  | 'cwd'
  | 'activeProgram'
  | 'activeProgramRaw'
  | 'inCopyMode'
  | 'isConnecting'
  | 'agentStatus'
  | 'terminalOutputActive'
  | 'agentIndicator'
  | 'agentStatusDetail'
  | 'agent'
  | 'agentMessage'
  | 'agentNativeSessionId'
  | 'agentResumeRecovered'
  | 'terminalSessionId'
  | 'agentNeedsReview'
  | 'chatAttention'
  | 'gitStatus'
  | 'shellTitle'
  | 'promptState'
  | 'tuiProgress'
>;

function pickTabTerminalSessions(
  source: Map<string, TerminalSessionState>,
): Map<string, TabTerminalSessionState> {
  const picked = new Map<string, TabTerminalSessionState>();
  for (const [id, state] of source) {
    picked.set(id, {
      cwd: state.cwd,
      activeProgram: state.activeProgram,
      activeProgramRaw: state.activeProgramRaw,
      inCopyMode: state.inCopyMode,
      isConnecting: state.isConnecting,
      agentStatus: state.agentStatus,
      terminalOutputActive: state.terminalOutputActive,
      agentIndicator: state.agentIndicator,
      agentStatusDetail: state.agentStatusDetail,
      agent: state.agent,
      agentMessage: state.agentMessage,
      agentNativeSessionId: state.agentNativeSessionId,
      agentResumeRecovered: state.agentResumeRecovered,
      terminalSessionId: state.terminalSessionId,
      agentNeedsReview: state.agentNeedsReview,
      chatAttention: state.chatAttention,
      gitStatus: state.gitStatus,
      shellTitle: state.shellTitle,
      promptState: state.promptState,
      tuiProgress: state.tuiProgress,
    });
  }
  return picked;
}

function areTabTerminalSessionsEqual(
  current: Map<string, TabTerminalSessionState>,
  next: Map<string, TabTerminalSessionState>,
): boolean {
  if (current.size !== next.size) return false;

  for (const [id, nextState] of next) {
    const currentState = current.get(id);
    if (!currentState) return false;
    if (
      currentState.cwd !== nextState.cwd ||
      currentState.activeProgram !== nextState.activeProgram ||
      currentState.activeProgramRaw !== nextState.activeProgramRaw ||
      currentState.inCopyMode !== nextState.inCopyMode ||
      currentState.isConnecting !== nextState.isConnecting ||
      currentState.agentStatus !== nextState.agentStatus ||
      currentState.terminalOutputActive !== nextState.terminalOutputActive ||
      currentState.agentIndicator !== nextState.agentIndicator ||
      currentState.agentStatusDetail !== nextState.agentStatusDetail ||
      currentState.agent !== nextState.agent ||
      currentState.agentMessage !== nextState.agentMessage ||
      currentState.agentNativeSessionId !== nextState.agentNativeSessionId ||
      currentState.agentResumeRecovered !== nextState.agentResumeRecovered ||
      currentState.terminalSessionId !== nextState.terminalSessionId ||
      currentState.agentNeedsReview !== nextState.agentNeedsReview ||
      currentState.chatAttention !== nextState.chatAttention ||
      currentState.gitStatus !== nextState.gitStatus ||
      currentState.shellTitle !== nextState.shellTitle ||
      currentState.promptState !== nextState.promptState ||
      currentState.tuiProgress?.state !== nextState.tuiProgress?.state ||
      currentState.tuiProgress?.progress !== nextState.tuiProgress?.progress ||
      currentState.tuiProgress?.source !== nextState.tuiProgress?.source ||
      currentState.tuiProgress?.app !== nextState.tuiProgress?.app ||
      currentState.tuiProgress?.message !== nextState.tuiProgress?.message ||
      currentState.tuiProgress?.kind !== nextState.tuiProgress?.kind ||
      currentState.tuiProgress?.reviewed !== nextState.tuiProgress?.reviewed
    ) {
      return false;
    }
  }

  return true;
}

function renderTabIcon(
  sessionMode: 'shell' | 'tmux',
  state?: TabTerminalSessionState,
): React.ReactNode {
  return <AgentTabIcon sessionMode={sessionMode} state={state} />;
}

interface CloseSessionEventDetail {
  sessionId: string;
  source?: 'sidebar' | 'tab-menu' | 'other';
  closeMode?: 'auto' | 'destroy';
}

type AgentResumeActionStatus = 'submitting' | 'waiting';
type AgentResumeActionState = {
  sessionId: string;
  status: AgentResumeActionStatus;
  error: string | null;
};
type AgentResumeNotice = {
  tone: 'success' | 'error';
  message: string;
};

function reorderSessionsByIds<T extends { id: string }>(items: T[], orderedIds: string[]): T[] {
  const idToItem = new Map(items.map((item) => [item.id, item]));
  const reordered = orderedIds
    .map((id) => idToItem.get(id))
    .filter((item): item is T => item !== undefined);
  const covered = new Set(orderedIds);
  const remaining = items.filter((item) => !covered.has(item.id));
  return [...reordered, ...remaining];
}

const CollaborationMainWorkspace = React.lazy(() => import('./lib/components/sidebar/CollaborationMainWorkspace'));
const PersistentWorkspaces = React.lazy(() => import('./lib/components/workspaces/PersistentWorkspaces'));
const TodoWorkspace = React.lazy(() => import('./lib/components/todos/TodoWorkspace'));

/** One confirmation belongs to one live service/page, including the CSRF await. */
export async function runServiceUpdateConfirmation(lock: { busy: boolean }, action: {
  confirm: () => boolean | Promise<boolean>; current: () => boolean;
  submit: (current: () => boolean) => Promise<VeymuxUpdateState>;
  apply: (state: VeymuxUpdateState) => void; pending: (value: boolean) => void;
  failure: (message: string) => void; expiredMessage: string;
}) {
  return runConfirmedPageAction(lock,action);
}

function App() {
  const { t, locale, setLocale } = useI18n();
  const safeTopInset = 'env(safe-area-inset-top, 0px)';
  const safeBottomInset = 'env(safe-area-inset-bottom, 0px)';

  useViewportHeight();

  const isIOS = React.useMemo(() => {
    if (typeof window === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }, []);

  const [showDebug, setShowDebug] = React.useState(false);
  const [colorTheme, setColorTheme] = React.useState<VeymuxColorTheme>(() =>
    readCache(COLOR_THEME_CACHE_KEY, isVeymuxColorTheme) ?? 'dark',
  );
  // Hydrate settings from cache so the toggles show user's real choice on cold
  // start instead of flashing the defaults until the HTTP fetch resolves.
  const [cachedSettings] = React.useState<SettingsCacheDoc | null>(() => readCache(SETTINGS_CACHE_KEY, isSettingsCacheDoc));
  const [preventSleep, setPreventSleep] = React.useState(cachedSettings?.preventSleep ?? false);
  const [networkAvailable, setNetworkAvailable] = React.useState(cachedSettings?.networkAvailable ?? true);
  const [pwaNotificationsEnabled, setPwaNotificationsEnabled] = React.useState(getStoredPwaNotificationsEnabled);
  const [pwaAiNotificationsEnabled, setPwaAiNotificationsEnabled] = React.useState(getStoredPwaAiNotificationsEnabled);
  const [pwaExitNotificationsEnabled, setPwaExitNotificationsEnabled] = React.useState(getStoredPwaExitNotificationsEnabled);
  const [pwaNotificationAlertStyle, setPwaNotificationAlertStyle] = React.useState<PwaNotificationAlertStyle>(getStoredPwaNotificationAlertStyle);
  const [pwaNotificationPermission, setPwaNotificationPermission] = React.useState(getPwaNotificationPermission);
  const [localAccess, setLocalAccess] = React.useState<LocalAccessState>(cachedSettings?.localAccess ?? DEFAULT_LOCAL_ACCESS);
  const [localAccessNameInput, setLocalAccessNameInput] = React.useState(cachedSettings?.localAccess?.name ?? '');
  const [localAccessSaving, setLocalAccessSaving] = React.useState(false);
  const [localAccessError, setLocalAccessError] = React.useState<string | null>(null);
  const [localAccessCopied, setLocalAccessCopied] = React.useState<string | null>(null);
  const { state: veymuxUpdateState, apply: setVeymuxUpdateState, refresh: refreshVeymuxUpdateState } = useVeymuxUpdateState();
  const [updateActionPending, setUpdateActionPending] = React.useState(false);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const serviceUpdateContext = useServiceUpdatePlan(locale === 'zh', veymuxUpdateState, Boolean(updateActionError));
  const [serviceUpdateProgress, setServiceUpdateProgress] = useState<string | null>(null);
  const updateActionLock = useRef({ busy: false });
  const updatePageEpoch = useRef(0);
  const updateLifetimeEpoch = useRef(0);
  const updateLatestVersion = useRef(veymuxUpdateState?.latestVersion);
  updateLatestVersion.current = veymuxUpdateState?.latestVersion;
  useAppFeedback(updateActionError ? { message: updateActionError } : null);
  useEffect(() => {
    const invalidate = (event?: Event) => { updatePageEpoch.current++; if (event?.type !== SECURE_STATE_EVENT) updateLifetimeEpoch.current++; };
    for (const event of ['pagehide', 'auth:unauthorized', SECURE_STATE_EVENT]) window.addEventListener(event, invalidate);
    return () => { invalidate(); for (const event of ['pagehide', 'auth:unauthorized', SECURE_STATE_EVENT]) window.removeEventListener(event, invalidate); };
  }, []);
  const [serverHealthState, setServerHealthState] = React.useState<ServerHealthState | null>(null);
  const desktopBridge = React.useMemo(() => getVeymuxDesktopBridge(), []);
  const desktopUpdateSupported = Boolean(
    desktopBridge?.desktopUpdateState &&
    desktopBridge.checkDesktopUpdate &&
    desktopBridge.installDesktopUpdate,
  );
  const [desktopSnapshot, setDesktopSnapshot] = React.useState<DesktopNativeSnapshot | null>(null);
  const [desktopUpdateState, setDesktopUpdateState] = React.useState<DesktopAppUpdateState | null>(null);
  const [desktopUpdatePending, setDesktopUpdatePending] = React.useState(false);
  const desktopUpdateLock=useRef({busy:false});
  const desktopUpdateCurrent=useRef(desktopUpdateState);desktopUpdateCurrent.current=desktopUpdateState;
  const [desktopActionMessage, setDesktopActionMessage] = React.useState<string | null>(null);
  const [showBackGuardHint, setShowBackGuardHint] = React.useState(false);
  const [rightSidebarFilePreviewOpenByRoot, setRightSidebarFilePreviewOpenByRoot] = React.useState<RightSidebarFilePreviewOpenCache>(() => (
    normalizeOpenByRootCache(readCache(RIGHT_SIDEBAR_FILE_PREVIEW_OPEN_BY_SESSION_CACHE_KEY, isRightSidebarFilePreviewOpenCache) ?? {})
  ));
  const [rightSidebarFilePreviewCloseSignal, setRightSidebarFilePreviewCloseSignal] = React.useState(0);
  const [rightSidebarRepoPickerOpen, setRightSidebarRepoPickerOpen] = React.useState(false);
  const [rightSidebarRepoPickerCloseSignal, setRightSidebarRepoPickerCloseSignal] = React.useState(0);
  const [markdownOutlineOpen, setMarkdownOutlineOpen] = React.useState(false);
  const [markdownOutlineCloseSignal, setMarkdownOutlineCloseSignal] = React.useState(0);
  const [markdownImageLightboxOpen, setMarkdownImageLightboxOpen] = React.useState(false);
  const [markdownImageLightboxCloseSignal, setMarkdownImageLightboxCloseSignal] = React.useState(0);
  const backGuardHintTimerRef = React.useRef<number | null>(null);
  const [debugInfo, setDebugInfo] = React.useState<Record<string, any>>({});
  const { terminalSettings, updateTerminalSettings } = useTerminalSettings();
  const fontSize = terminalSettings.fontSize;
  const rendererMode = terminalSettings.rendererMode;
  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);
  const [initialSessionChrome] = React.useState(() => readCachedSessionPersistenceSnapshot());
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>(() => initialSessionChrome.sessions.map((session) => ({
    id: session.sessionId,
    name: session.name,
    customName: session.customName,
    mode: session.mode,
    tmuxSessionName: session.tmuxSessionName,
  })));
  const mainCollaborationGroup = useCollaborationNavigation(state => state.groupId);
  const rawPersistentWorkspacesOpen = useCollaborationNavigation(state => state.workspacesOpen);
  const rawTodoWorkspaceOpen = useCollaborationNavigation(state => state.todoOpen);
  const workspacesEnabledTouchedRef = useRef(false);
  const [workspacesEnabled, setWorkspacesEnabled] = useState(() => (
    readCache(
      WORKSPACES_ENABLED_CACHE_KEY,
      (value): value is boolean => typeof value === 'boolean',
    ) ?? false
  ));
  const todosEnabledTouchedRef = useRef(false);
  const [todosEnabled, setTodosEnabled] = useState(() => (
    readCache(
      TODOS_ENABLED_CACHE_KEY,
      (value): value is boolean => typeof value === 'boolean',
    ) ?? false
  ));
  const persistentWorkspacesOpen = workspacesEnabled && rawPersistentWorkspacesOpen;
  const todoWorkspaceOpen = todosEnabled && rawTodoWorkspaceOpen;
  const optionalFeatures = React.useMemo(
    () => ({ workspaces: workspacesEnabled, todos: todosEnabled }),
    [workspacesEnabled, todosEnabled],
  );
  const handleWorkspacesEnabledChange = useCallback(async (enabled: boolean) => {
    const previous = workspacesEnabled;
    workspacesEnabledTouchedRef.current = true;
    setWorkspacesEnabled(enabled);
    writeCache(WORKSPACES_ENABLED_CACHE_KEY, enabled);
    if (!enabled && useCollaborationNavigation.getState().workspacesOpen) {
      useCollaborationNavigation.getState().terminal();
    }
    try {
      const result = await updateSettings({ workspacesEnabled: enabled });
      const next = result.workspacesEnabled === true;
      setWorkspacesEnabled(next);
      writeCache(WORKSPACES_ENABLED_CACHE_KEY, next);
    } catch {
      setWorkspacesEnabled(previous);
      writeCache(WORKSPACES_ENABLED_CACHE_KEY, previous);
    }
  }, [workspacesEnabled]);
  const handleTodosEnabledChange = useCallback(async (enabled: boolean) => {
    const previous = todosEnabled;
    todosEnabledTouchedRef.current = true;
    setTodosEnabled(enabled);
    writeCache(TODOS_ENABLED_CACHE_KEY, enabled);
    if (!enabled) {
      if (useCollaborationNavigation.getState().todoOpen) {
        useCollaborationNavigation.getState().terminal();
      }
      const scope = todoWorkspaceKey();
      if (useTodoWorkspace.getState().views[scope]?.modal?.kind === 'recipient') {
        useTodoWorkspace.getState().patch(scope, { modal: null });
      }
    }
    try {
      const result = await updateSettings({ todosEnabled: enabled });
      const next = result.todosEnabled === true;
      setTodosEnabled(next);
      writeCache(TODOS_ENABLED_CACHE_KEY, next);
    } catch {
      setTodosEnabled(previous);
      writeCache(TODOS_ENABLED_CACHE_KEY, previous);
    }
  }, [todosEnabled]);
  React.useEffect(() => {
    if (!workspacesEnabled && rawPersistentWorkspacesOpen) {
      useCollaborationNavigation.getState().terminal();
    }
  }, [workspacesEnabled, rawPersistentWorkspacesOpen]);
  React.useEffect(() => {
    if (!todosEnabled && rawTodoWorkspaceOpen) {
      useCollaborationNavigation.getState().terminal();
    }
    if (!todosEnabled) {
      const scope = todoWorkspaceKey();
      if (useTodoWorkspace.getState().views[scope]?.modal?.kind === 'recipient') {
        useTodoWorkspace.getState().patch(scope, { modal: null });
      }
    }
  }, [todosEnabled, rawTodoWorkspaceOpen]);
  const sessionDirectory = useSessionDirectory();
  const sessionLabels = React.useMemo(() => new Map(sessionDirectory.map(session => [session.sessionId, session])), [sessionDirectory]);
  React.useEffect(() => {
    const showTerminal = () => useCollaborationNavigation.getState().terminal();
    window.addEventListener("switch-terminal-session", showTerminal);
    return () => window.removeEventListener("switch-terminal-session", showTerminal);
  }, []);
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(initialSessionChrome.activeSessionId);
  // Cached chrome makes the tab/sidebar shell available immediately, but the
  // active xterm still needs to replay history and complete its first fit.
  // Keep the boot surface until MultiTerminalView confirms that whole path.
  const [hasRestoredSessionChrome, setHasRestoredSessionChrome] = React.useState(false);
  const workspaceActive = persistentWorkspacesOpen || todoWorkspaceOpen || !!mainCollaborationGroup;
  const showInitialRestore = useInitialRestoreGate(hasRestoredSessionChrome, workspaceActive);
  React.useEffect(() => {
    if (hasRestoredSessionChrome || workspaceActive) reportWorkspace({ rendered: true });
  }, [hasRestoredSessionChrome, workspaceActive]);
  const [agentResumeAction, setAgentResumeAction] = React.useState<AgentResumeActionState | null>(null);
  const [agentResumeNotice, setAgentResumeNotice] = React.useState<AgentResumeNotice | null>(null);
  useAppFeedback(agentResumeNotice);
  const [splitWorkspaces, setSplitWorkspaces] = React.useState<SplitWorkspaceSummary[]>([]);
  // Only re-render the chrome when tab metadata changes, not on every terminal output chunk.
  const [terminalSessions, setTerminalSessions] = useState(() => {
    const store = useTerminalStore.getState();
    // Preheat the chrome-facing store from the same cache as the tab list. This
    // keeps folder grouping and display names stable on the very first paint;
    // MultiTerminalView will reconcile the authoritative inventory afterward.
    initialSessionChrome.sessions.forEach((session) => {
      if (session.backendSessionId) {
        store.setTerminalSession(session.sessionId, {
          sessionId: session.backendSessionId,
          cols: 80,
          rows: 24,
          mode: session.mode,
          tmuxSessionName: session.tmuxSessionName,
        });
      }
      if (session.activeProgram != null) {
        store.setSessionActiveProgram(session.sessionId, session.activeProgram);
      }
      if (session.cwd != null) {
        store.setSessionCwd(session.sessionId, session.cwd);
      }
      if (session.shellTitle != null) {
        store.setSessionShellTitle(session.sessionId, session.shellTitle);
      }
    });
    markStartupMilestone('session-chrome-hydrated');
    // Zustand replaces its state object on every setter call. `store` above is
    // therefore the pre-hydration snapshot; reading its sessions here makes the
    // first grouped-tab paint fall back to "Other" until the next store event.
    return pickTabTerminalSessions(useTerminalStore.getState().sessions);
  });

  useEffect(() => {
    if (!desktopBridge || !isDrawerOpen) return;
    Promise.all([
      desktopBridge.snapshot(),
      desktopBridge.desktopUpdateState?.() ?? Promise.resolve(null),
    ])
      .then(([snapshot, updateState]) => {
        setDesktopSnapshot(snapshot);
        setDesktopUpdateState(updateState);
      })
      .catch((error) => setDesktopActionMessage(error instanceof Error ? error.message : String(error)));
  }, [desktopBridge, isDrawerOpen]);

  useEffect(() => {
    if (!desktopBridge?.onDesktopUpdateState) return;
    desktopBridge.onDesktopUpdateState(setDesktopUpdateState);
  }, [desktopBridge]);

  useEffect(() => {
    return useTerminalStore.subscribe((state, prevState) => {
      if (state.sessions === prevState.sessions) return;
      const next = pickTabTerminalSessions(state.sessions);
      setTerminalSessions((current) => (
        areTabTerminalSessionsEqual(current, next) ? current : next
      ));
    });
  }, []);

  const handleResumeAgent = useCallback(async (frontendSessionId: string, backendSessionId: string) => {
    setAgentResumeNotice(null);
    setAgentResumeAction({ sessionId: frontendSessionId, status: 'submitting', error: null });
    try {
      await resumeAgentSession(backendSessionId);
      setAgentResumeAction((current) => current?.sessionId === frontendSessionId
        ? { ...current, status: 'waiting', error: null }
        : current);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
      const message = code === 'AGENT_SESSION_ACTIVE_ELSEWHERE'
        ? t('tab.resumeAgentConflict')
        : error instanceof Error && /busy/i.test(error.message)
          ? t('tab.resumeAgentBusy')
          : t('tab.resumeAgentFailed');
      setAgentResumeAction((current) => current?.sessionId === frontendSessionId
        ? { ...current, error: message }
        : current);
      setAgentResumeNotice({ tone: 'error', message });
    }
  }, [t]);

  useEffect(() => {
    if (!agentResumeAction || agentResumeAction.status !== 'waiting') return;
    const session = terminalSessions.get(agentResumeAction.sessionId);
    // Rich hooks confirm with agentStatus; process-level resume detection
    // confirms with agent identity when a session-start hook is late/missing.
    if (!session || session.agentResumeRecovered || (session.agentStatus === null && !session.agent)) return;
    const agentName = session.agent?.displayName ?? 'Agent';
    setAgentResumeAction(null);
    setAgentResumeNotice({ tone: 'success', message: t('tab.resumeAgentSuccess', { agent: agentName }) });
  }, [agentResumeAction, terminalSessions, t]);

  useEffect(() => {
    if (!agentResumeAction || agentResumeAction.status !== 'waiting' || agentResumeAction.error) return;
    const sessionId = agentResumeAction.sessionId;
    const timer = window.setTimeout(() => {
      const message = t('tab.resumeAgentTimeout');
      setAgentResumeAction((current) => current?.sessionId === sessionId && current.status === 'waiting'
        ? { ...current, error: message }
        : current);
      setAgentResumeNotice({ tone: 'error', message });
    }, 15_000);
    return () => window.clearTimeout(timer);
  }, [agentResumeAction, t]);

  useEffect(() => {
    if (agentResumeNotice?.tone !== 'success') return;
    const timer = window.setTimeout(() => setAgentResumeNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [agentResumeNotice]);

  useEffect(() => {
    let cancelled = false;
    // 服务健康同理：首屏拉一次，之后靠控制 WS 的推送。注意推送只在连上时发一次快照，
    // 服务自己崩掉时当然没人推——重连拿到的那份才是关键。
    void getServerHealth()
      .then((state) => { if (!cancelled) setServerHealthState(state); })
      .catch(() => undefined);
    const unsubscribe = subscribeClientState((event) => {
      if (cancelled) return;
      if (event.type === 'server-health') setServerHealthState(event.state);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleDismissServerHealth = useCallback(async () => {
    try {
      setServerHealthState(await dismissServerHealthIncident());
    } catch (error) {
      showPageFeedback(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const handleConfirmUpdateRestart = useCallback(async () => {
    const pendingVersion = veymuxUpdateState?.latestVersion;
    // A previous attempt may already have updated the target, while its relay
    // still needs updating. Keep the same action available for that recovery.
    const latestVersion = serviceUpdateContext?.available
      ? serviceUpdateContext.version
      : !serviceUpdateContext ? pendingVersion : undefined;
    if (!latestVersion || updateActionPending) return;
    const epoch = updatePageEpoch.current, target = savedConnection(), client = currentSecureClient();
    const lifetime = updateLifetimeEpoch.current;
    let plan: ServiceUpdatePlan | undefined;
    let executingTogether = false;
    const current = () => executingTogether
      ? lifetime === updateLifetimeEpoch.current && target?.targetPeerId === savedConnection()?.targetPeerId && isWorkspaceActive()
      : epoch === updatePageEpoch.current && target === savedConnection()
        && client === currentSecureClient() && !client?.closed && updateLatestVersion.current === pendingVersion;
    const pageConfirmation = desktopBridge?.confirmationUI === 'page-v1' && typeof desktopBridge.confirm === 'function';
    setUpdateActionError(null);
    setServiceUpdateProgress(null);
    await runServiceUpdateConfirmation(updateActionLock.current, {
      current, submit: guard => {
        if (plan && plan.nodes.length > 1) {
          if (!guard()) throw new Error(locale === 'zh' ? '连接已变化，请重新确认。' : 'Connection changed. Please confirm again.');
          executingTogether = true;
          return updateConnectedServices(plan, latestVersion, current, setServiceUpdateProgress, locale === 'zh');
        }
        return confirmVeymuxUpdateRestart(guard, latestVersion);
      }, apply: setVeymuxUpdateState, pending: setUpdateActionPending,
      expiredMessage: locale === 'zh' ? '连接已变化，请重新确认。' : 'Connection changed. Please confirm again.',
      confirm: async () => {
        plan = await captureServiceUpdatePlan();
        let together: ReturnType<typeof summarizeServiceUpdates> | undefined;
        if (plan.nodes.length > 1) {
          setServiceUpdateProgress(locale === 'zh' ? '正在确认更新范围…' : 'Confirming which services need updating…');
          const snapshots = await inspectServiceUpdates(plan, { signal: AbortSignal.timeout(20_000), check: false, includeTarget: true, chinese: locale === 'zh', changed() {} });
          together = summarizeServiceUpdates(plan, snapshots, locale === 'zh', Boolean(updateActionError));
          if (!current()) throw new Error(locale === 'zh' ? '连接已变化，请重新确认。' : 'Connection changed. Please confirm again.');
          if (!together.available) throw new Error(together.notice);
          if (together.version !== latestVersion) throw new Error(locale === 'zh' ? '更新版本已变化，请重新检查后确认。' : 'The update version changed. Check again before confirming.');
          setServiceUpdateProgress(null);
        }
        const label = together?.actionLabel || t('sidebar.updateRestart');
        const message = together ? `${t('sidebar.updateAvailable', { version: latestVersion })}\n\n${together.confirmation}` : t('sidebar.updateRestartConfirm', { version: latestVersion });
        return pageConfirmation ? desktopBridge.confirm!({ title: label, message, confirmLabel: label, cancelLabel: t('common.cancel') }) : window.confirm(message);
      },
      failure: message => { setServiceUpdateProgress(null); setUpdateActionError(message); if (!pageConfirmation) window.alert(message); },
    });
    if (current()) void refreshVeymuxUpdateState();
  }, [veymuxUpdateState?.latestVersion, veymuxUpdateState?.currentVersion, serviceUpdateContext, t, updateActionPending, updateActionError, desktopBridge, locale, setVeymuxUpdateState, refreshVeymuxUpdateState]);

  const handleRetryUpdate = useCallback(async () => {
    if (updateActionPending) return;
    const epoch = updatePageEpoch.current, target = savedConnection();
    const current = () => epoch === updatePageEpoch.current && target === savedConnection();
    setUpdateActionPending(true);
    try {
      if (serviceUpdateContext) {
        const next = await serviceUpdateContext.check();
        if (next && current()) setVeymuxUpdateState(next);
      } else await checkVeymuxUpdate();
      if (current()) void refreshVeymuxUpdateState();
    } catch (error) {
      if (current()) showPageFeedback(error instanceof Error ? error.message : String(error));
    } finally {
      setUpdateActionPending(false);
    }
  }, [updateActionPending, serviceUpdateContext, setVeymuxUpdateState, refreshVeymuxUpdateState]);

  const handleCheckDesktopUpdate = useCallback(async () => {
    if (!desktopBridge?.checkDesktopUpdate || desktopUpdatePending) return;
    setDesktopUpdatePending(true);
    try {
      setDesktopUpdateState(await desktopBridge.checkDesktopUpdate());
    } catch (error) {
      setDesktopActionMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDesktopUpdatePending(false);
    }
  }, [desktopBridge, desktopUpdatePending]);

  const handleInstallDesktopUpdate = useCallback(async () => {
    const ready=desktopUpdateState;
    if(!desktopBridge?.installDesktopUpdate||desktopUpdatePending||ready?.status!=='ready')return;
    const epoch=updatePageEpoch.current,target=savedConnection(),client=currentSecureClient();
    const current=()=>epoch===updatePageEpoch.current&&ready===desktopUpdateCurrent.current&&ready.status==='ready'&&target===savedConnection()&&client===currentSecureClient()&&!client?.closed;
    await runConfirmedPageAction(desktopUpdateLock.current,{
      current,confirm:()=>confirmPageAction({title:t('settings.desktopUpdateRestartConfirm'),message:t('settings.desktopUpdateRestartConfirm'),confirmLabel:t('sidebar.updateRestart'),cancelLabel:t('common.cancel')}),
      submit:async()=>{if(!current())throw new Error('Desktop update context changed');return desktopBridge.installDesktopUpdate!();},
      apply:setDesktopUpdateState,pending:setDesktopUpdatePending,failure:setDesktopActionMessage,
      expiredMessage:locale==='zh'?'连接已变化，请重新确认。':'Connection changed. Please confirm again.',
    });
  }, [desktopBridge, desktopUpdatePending, desktopUpdateState, t, locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = colorTheme;
    syncThemeColorMeta(colorTheme);
    writeCache(COLOR_THEME_CACHE_KEY, colorTheme);
  }, [colorTheme]);

  useEffect(() => {
    writeCache(
      RIGHT_SIDEBAR_FILE_PREVIEW_OPEN_BY_SESSION_CACHE_KEY,
      normalizeOpenByRootCache(rightSidebarFilePreviewOpenByRoot),
    );
  }, [rightSidebarFilePreviewOpenByRoot]);

  // Per-session xterm scrollback + tab metadata cache 已撤回：高频写 + 多种边界
  // （clearBuffer 写空、setTerminalSession reset、auto-recreate 路径等）导致缓存
  // 经常被脏写，xterm 首帧反而经常拿到空内容。等想清楚每一种状态变迁该不该入缓存
  // 之前，先不做这一层。设置 / 工具栏 / agent rules 这种简单 KV 缓存继续保留。

  // Sidebar state — only subscribe to the booleans we render, not the whole store.
  const sidebarLeftDrawerOpen = useSidebarStore((s) => s.leftOpen);
  const sidebarRightDrawerOpen = useSidebarStore((s) => s.rightOpen);
  const sidebarLeftPinned = useSidebarStore((s) => s.desktopLeftOpen);
  const storedSidebarLeftWidth = useSidebarStore((s) => s.leftSidebarWidth);
  const sidebarRightPinned = useSidebarStore((s) => s.desktopRightOpen);
  const sidebarRightWidth = useSidebarStore((s) => s.rightSidebarWidth);
  const sidebarRootPath = useSidebarStore((s) => s.rootPath);
  const sidebarContextKey = useSidebarStore((s) => s.contextKey);
  const sidebarSelectedFilePath = useSidebarStore((s) => s.selectedFilePath);
  const groupByFolder = useSidebarStore((s) => s.groupByFolder);
  const collaborationGroups = useSessionOrderStore((state) => state.collaborationGroups);
  const collapsedGroups = useSidebarStore((s) => s.collapsedGroups);
  const toggleGroupCollapsed = useSidebarStore((s) => s.toggleGroupCollapsed);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() => (
    typeof window === 'undefined' ? true : window.matchMedia(DESKTOP_SIDEBAR_QUERY).matches
  ));
  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window === 'undefined' ? 1024 : window.innerWidth
  ));
  const sidebarLeftOpen = isDesktopViewport ? sidebarLeftPinned : sidebarLeftDrawerOpen;
  const sidebarRightOpen = isDesktopViewport ? sidebarRightPinned : sidebarRightDrawerOpen;
  const sidebarLeftWidth = clampDesktopLeftSidebarWidth(storedSidebarLeftWidth, viewportWidth, sidebarRightPinned);
  // Landscape orientation. A phone in landscape (typically 667-896px wide)
  // has plenty of room for a wide workbench-style drawer, even though
  // its *short* side is < 1024px so the regular desktop check returns
  // false. We re-derive the drawer width when orientation flips so the
  // layout upgrades immediately after the user rotates the device.
  const [isLandscape, setIsLandscape] = useState(() => (
    typeof window === 'undefined' ? false : window.matchMedia('(orientation: landscape)').matches
  ));

  const [tmuxSessions, setTmuxSessions] = useState<TmuxSessionSummary[]>([]);
  const [tmuxStatus, setTmuxStatus] = useState<TmuxStatus>({ available: true, version: null, reason: null });
  const [tmuxRefreshing, setTmuxRefreshing] = useState(false);
  const [tmuxConfirmKillName, setTmuxConfirmKillName] = useState<string | null>(null);
  const [tmuxKillingName, setTmuxKillingName] = useState<string | null>(null);
  const [tmuxKillError, setTmuxKillError] = useState<string | null>(null);
  const [tmuxAttachingName, setTmuxAttachingName] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [tabMenuSessionId, setTabMenuSessionId] = useState<string | null>(null);
  const [tabMenuAnchor, setTabMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  // Bumped after per-session font writes so the menu re-reads the override map.
  const [, setTabMenuFontTick] = useState(0);
  const [renamePopupAnchor, setRenamePopupAnchor] = useState<{ x: number; y: number } | null>(null);
  const [tabCopiedHint, setTabCopiedHint] = useState<string | null>(null);
  const [mobileDraggedSessionId, setMobileDraggedSessionId] = useState<string | null>(null);
  const [mobileDestroyTargetActive, setMobileDestroyTargetActive] = useState(false);
  const [runningSessionButtonEnabled, setRunningSessionButtonEnabled] = useState(() => (
    readCache(
      RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY,
      (value): value is boolean => typeof value === 'boolean',
    ) ?? false
  ));
  const handleRunningSessionButtonEnabledChange = useCallback(async (enabled: boolean) => {
    const previous = runningSessionButtonEnabled;
    setRunningSessionButtonEnabled(enabled);
    writeCache(RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY, enabled);
    try {
      const result = await updateSettings({ runningSessionButtonEnabled: enabled });
      setRunningSessionButtonEnabled(result.runningSessionButtonEnabled);
      writeCache(RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY, result.runningSessionButtonEnabled);
    } catch {
      setRunningSessionButtonEnabled(previous);
      writeCache(RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY, previous);
    }
  }, [runningSessionButtonEnabled]);
  const [attentionButtonEnabled, setAttentionButtonEnabled] = useState(() => (
    readCache(
      ATTENTION_BUTTON_ENABLED_CACHE_KEY,
      (value): value is boolean => typeof value === 'boolean',
    ) ?? true
  ));
  const handleAttentionButtonEnabledChange = useCallback(async (enabled: boolean) => {
    const previous = attentionButtonEnabled;
    setAttentionButtonEnabled(enabled);
    writeCache(ATTENTION_BUTTON_ENABLED_CACHE_KEY, enabled);
    try {
      const result = await updateSettings({ attentionButtonEnabled: enabled });
      setAttentionButtonEnabled(result.attentionButtonEnabled);
      writeCache(ATTENTION_BUTTON_ENABLED_CACHE_KEY, result.attentionButtonEnabled);
    } catch {
      setAttentionButtonEnabled(previous);
      writeCache(ATTENTION_BUTTON_ENABLED_CACHE_KEY, previous);
    }
  }, [attentionButtonEnabled]);
  const [terminalAreaElement, setTerminalAreaElement] = useState<HTMLDivElement | null>(null);
  const terminalAreaRef = useCallback((element: HTMLDivElement | null) => {
    setTerminalAreaElement(element);
  }, []);
  const mobileDestroyTargetActiveRef = useRef(false);
  const [sidebarCloseChoiceSessionId, setSidebarCloseChoiceSessionId] = useState<string | null>(null);
  const sidebarCloseIdentity = React.useRef<{
    id: string; target: ReturnType<typeof savedConnection>; client: ReturnType<typeof currentSecureClient>;
    backend: string | null; mode: string; tmux: string | null;
  } | null>(null);
  const beginSidebarCloseConfirmation = useCallback((id: string) => {
    const session = sessions.find(candidate => candidate.id === id);
    if (!session) return;
    sidebarCloseIdentity.current = { id, target: savedConnection(), client: currentSecureClient(),
      backend: useTerminalStore.getState().sessions.get(id)?.terminalSessionId ?? null,
      mode: session.mode, tmux: session.tmuxSessionName };
    setSidebarCloseChoiceSessionId(id);
  }, [sessions]);
  const isSidebarCloseIdentityCurrent = useCallback(() => {
    const identity = sidebarCloseIdentity.current;
    const session = identity && sessions.find(candidate => candidate.id === identity.id);
    return !!identity && !identity.client?.closed && sameSessionCloseBinding(identity, session ? {
      id: session.id, target: savedConnection(), client: currentSecureClient(),
      backend: useTerminalStore.getState().sessions.get(session.id)?.terminalSessionId ?? null,
      mode: session.mode, tmux: session.tmuxSessionName,
    } : null);
  }, [sessions]);
  const [sidebarCloseAnchor, setSidebarCloseAnchor] = useState<{ x: number; y: number } | null>(null);
  const renameInputRef = React.useRef<HTMLInputElement | null>(null);
  // 移动端重命名卡片每次打开只自动聚焦一次——父组件会随终端输出频繁重渲染，
  // 回调 ref 不设防的话会反复 focus/select，把用户正在输入的内容全选掉。
  const renameSheetFocusedRef = React.useRef(false);
  const tabMenuPanelRef = useRef<HTMLDivElement>(null);
  const closeTabMenu = useCallback(() => {
    setTabMenuSessionId(null);
    setTabMenuAnchor(null);
  }, []);
  const [promptInsertionError, setPromptInsertionError] = useState<string | null>(null);
  useAppFeedback(promptInsertionError ? { message: promptInsertionError } : null);
  const insertTodoGuidance = useCallback(async (sessionId: string) => {
    setPromptInsertionError(null); closeTabMenu();
    const result = await insertSessionDraft(sessionId, ` ${TODO_GUIDANCE} `);
    if (result === 'failed') setPromptInsertionError('会话输入暂未就绪，提示词未插入，请稍后重试。');
  }, [closeTabMenu]);
  useKeyboardLayer(tabMenuPanelRef, !!tabMenuSessionId, closeTabMenu);
  React.useLayoutEffect(() => {
    const panel = tabMenuPanelRef.current;
    if (!tabMenuSessionId || !isDesktopViewport || !panel) return;
    const position = () => {
      const { top, left } = getDesktopTabMenuPosition(tabMenuAnchor, panel.getBoundingClientRect().height);
      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [tabMenuSessionId, tabMenuAnchor, isDesktopViewport]);
  useEffect(() => {
    if (tabMenuSessionId && !sessions.some(session => session.id === tabMenuSessionId)) closeTabMenu();
  }, [sessions, tabMenuSessionId, closeTabMenu]);
  // 通知点击 / SW postMessage 请求聚焦的目标 session。会话列表可能还没恢复完，
  // 先记在 ref 里，等对应 session 出现在列表里再 dispatch 切换。
  const initialConnectionPriorityRef = React.useRef<string | null>(
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('session'),
  );
  const [connectionPrioritySessionId, setConnectionPrioritySessionId] = React.useState<string | null>(
    initialConnectionPriorityRef.current,
  );
  // Cache Storage is only a fallback for notification-click routing. Some PWA
  // runtimes can take seconds to open that cache, so it must never gate the
  // visible terminal's viewport or WebSocket. A cached target can switch the
  // foreground session asynchronously once it arrives.
  const [connectionPriorityReady, setConnectionPriorityReady] = React.useState(true);
  const pendingFocusSessionRef = React.useRef<string | null>(initialConnectionPriorityRef.current);
  const notificationTraceRef = React.useRef<string | null>(
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('_notifTrace'),
  );

  const sidebarViewportModeRef = useRef(isDesktopViewport);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia(DESKTOP_SIDEBAR_QUERY);
    const updateViewportMode = () => {
      if (sidebarViewportModeRef.current !== media.matches) useSidebarStore.getState().closeAll();
      sidebarViewportModeRef.current = media.matches;
      setIsDesktopViewport(media.matches);
      setViewportWidth(window.innerWidth);
    };
    updateViewportMode();
    media.addEventListener('change', updateViewportMode);
    window.addEventListener('resize', updateViewportMode);
    return () => {
      media.removeEventListener('change', updateViewportMode);
      window.removeEventListener('resize', updateViewportMode);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(orientation: landscape)');
    const updateOrientation = () => setIsLandscape(media.matches);
    updateOrientation();
    media.addEventListener('change', updateOrientation);
    return () => media.removeEventListener('change', updateOrientation);
  }, []);

  // Sync the active session's cwd to the sidebar from the live terminal store.
  // The tab metadata snapshot can lag during session switches, which otherwise
  // leaves Git/files browsing pointed at the previously active workspace.
  const activeSplitWorkspace = React.useMemo(() => (
    activeSessionId
      ? splitWorkspaces.find((workspace) => workspace.sessionIds.includes(activeSessionId)) ?? null
      : null
  ), [activeSessionId, splitWorkspaces]);
  const activeSplitWorkspaceId = activeSplitWorkspace?.id ?? null;
  const sidebarSessionId = activeSplitWorkspace?.sessionIds[0] ?? activeSessionId;

  const previousSplitWorkspacesRef = React.useRef<SplitWorkspaceSummary[]>([]);
  React.useLayoutEffect(() => {
    const previousWorkspaces = previousSplitWorkspacesRef.current;
    previousSplitWorkspacesRef.current = splitWorkspaces;
    if (previousWorkspaces.length === 0) return;

    const currentSplitSessionIds = new Set(
      splitWorkspaces.flatMap((workspace) => workspace.sessionIds),
    );
    for (const workspace of previousWorkspaces) {
      const departingSessions = workspace.sessionIds
        .filter((sessionId) => !currentSplitSessionIds.has(sessionId))
        .map((sessionId) => ({
          sessionId,
          rootPath: useTerminalStore.getState().sessions.get(sessionId)?.cwd ?? null,
        }));
      if (departingSessions.length > 0) {
        useSidebarStore.getState().inheritRightSidebarStateFromSplitWorkspace(
          workspace.id,
          departingSessions,
        );
      }
    }
  }, [splitWorkspaces]);

  React.useLayoutEffect(() => {
    const syncRootPath = () => {
      const cwd = sidebarSessionId
        ? useTerminalStore.getState().sessions.get(sidebarSessionId)?.cwd ?? null
        : null;
      useSidebarStore.getState().setRootPath(cwd, sidebarSessionId, activeSplitWorkspaceId);
    };

    syncRootPath();
    return useTerminalStore.subscribe((state, previous) => {
      const current = sidebarSessionId ? state.sessions.get(sidebarSessionId)?.cwd ?? null : null;
      const prev = sidebarSessionId ? previous.sessions.get(sidebarSessionId)?.cwd ?? null : null;
      if (current !== prev) {
        useSidebarStore.getState().setRootPath(current, sidebarSessionId, activeSplitWorkspaceId);
      }
    });
  }, [activeSplitWorkspaceId, sidebarSessionId]);

  const architectureLink = React.useRef<ReturnType<typeof parseArchitectureLink> | undefined>(undefined);
  if (architectureLink.current === undefined) {
    architectureLink.current = parseArchitectureLink(window.location.search) ?? consumeArchitectureLink(savedConnection()?.targetPeerId);
  }
  const [architectureLinkError, setArchitectureLinkError] = React.useState('');
  useAppFeedback(architectureLinkError ? { message: architectureLinkError } : null);
  React.useEffect(() => {
    const target = architectureLink.current; if (!target) return;
    if (target.peerId && target.peerId !== savedConnection()?.targetPeerId) {
      const service = readBrowserServices().find(service => service.targetPeerId === target.peerId);
      if (service && getWorkspaceHost()) {
        try { queueArchitectureLink(target); } catch { setArchitectureLinkError(locale === 'zh' ? '无法在此浏览器打开架构链接。' : 'Cannot open this architecture link in this browser.'); return; }
        if (activateServiceWorkspace(service)) {
          architectureLink.current = null;
          const url = new URL(window.location.href); url.searchParams.delete('architecture'); window.history.replaceState(window.history.state, '', url);
          return;
        }
      }
      setArchitectureLinkError(locale === 'zh' ? `此架构属于 ${target.serviceName ?? target.peerId}。请先连接该 Veymux 服务，再打开链接。` : `This architecture belongs to ${target.serviceName ?? target.peerId}. Connect to that Veymux service, then open this link.`);
      return;
    }
    setArchitectureLinkError('');
    try { sessionStorage.setItem(`veymux.architecture.selection:${target.root}`, target.file); } catch { /* Browsing works without persistent storage. */ }
    const sidebar = useSidebarStore.getState();
    sidebar.setRootPath(target.root, sidebarSessionId, activeSplitWorkspaceId);
    sidebar.setRightTab('architecture'); sidebar.openRight();
    const url = new URL(window.location.href); url.searchParams.delete('architecture');
    window.history.replaceState(window.history.state, '', url);
    // A cold load can establish its active terminal after the sidebar first
    // mounts. Apply the requested project once more when that context arrives.
    if (sidebarSessionId) architectureLink.current = null;
  }, [sidebarSessionId, activeSplitWorkspaceId, locale]);

  // Sidebar drawer dimensions — overlays on both mobile & desktop, so we
  // never cause the terminal column to resize when toggling the sidebar.
  // Left and right have different ergonomic widths:
  //  - Right (file tree + diff): wide so we can fit a dual-column workspace.
  //  - Left  (session list):     narrow; one row per session is enough.
  const useDesktopLeftDrawer = isDesktopViewport || isLandscape;
  const rightDrawerWidthPx = viewportWidth * 0.95;
  const leftDrawerWidthPx = useDesktopLeftDrawer
    ? Math.min(Math.max(viewportWidth * 0.22, 280), 340)
    : Math.min(viewportWidth * 0.86, 380);

  const rightSidebarFilePreviewKey = activeSessionId && sidebarRootPath
    ? `${activeSessionId}\u0000${sidebarRootPath}`
    : '';
  const rightSidebarFilePreviewOpen = Boolean(
    rightSidebarFilePreviewKey &&
    sidebarSelectedFilePath &&
    rightSidebarFilePreviewOpenByRoot[rightSidebarFilePreviewKey],
  );
  const setCurrentRightSidebarFilePreviewOpen = useCallback((open: boolean) => {
    if (!rightSidebarFilePreviewKey) return;
    if (open && !useSidebarStore.getState().selectedFilePath) return;
    setRightSidebarFilePreviewOpenByRoot((current) => {
      const isOpen = Boolean(current[rightSidebarFilePreviewKey]);
      if (isOpen === open) return current;
      if (open) {
        return normalizeOpenByRootCache({
          ...current,
          [rightSidebarFilePreviewKey]: { updatedAt: Date.now() },
        });
      }
      const next = { ...current };
      delete next[rightSidebarFilePreviewKey];
      return next;
    });
  }, [rightSidebarFilePreviewKey]);

  useEffect(() => {
    // activeSessionId changes one render before the sidebar store swaps to the
    // matching session context. During that transition selectedFilePath still
    // belongs to the previous session; treating it as B's empty selection
    // deletes B's persisted second-page state just before B is restored.
    if (!shouldClearSessionFilePreview(
      rightSidebarFilePreviewKey,
      sidebarContextKey,
      sidebarSelectedFilePath,
    )) return;
    setRightSidebarFilePreviewOpenByRoot((current) => {
      if (!current[rightSidebarFilePreviewKey]) return current;
      const next = { ...current };
      delete next[rightSidebarFilePreviewKey];
      return next;
    });
  }, [rightSidebarFilePreviewKey, sidebarContextKey, sidebarSelectedFilePath]);

  const rightSidebarFilePreviewOverlayOpen = sidebarRightOpen && rightSidebarFilePreviewOpen;
  const activeHistoryOverlay: HistoryOverlay | null = markdownImageLightboxOpen
    ? 'markdown-image-lightbox'
    : markdownOutlineOpen
      ? 'markdown-outline'
      : rightSidebarRepoPickerOpen
        ? 'right-sidebar-repo-picker'
        : rightSidebarFilePreviewOverlayOpen
          ? 'right-sidebar-file-preview'
          : isDrawerOpen
            ? 'settings'
            : sidebarRightOpen && !(sidebarRightPinned && isDesktopViewport)
              ? 'right-sidebar'
              : sidebarLeftOpen && !(sidebarLeftPinned && isDesktopViewport)
                ? 'left-sidebar'
                : null;
  const activeHistoryOverlayRef = React.useRef<HistoryOverlay | null>(activeHistoryOverlay);
  const lastHistoryOverlayRef = React.useRef<HistoryOverlay | null>(activeHistoryOverlay);
  const closingFromPopStateRef = React.useRef(false);
  const baseHistoryGuardArmedByUserRef = React.useRef(false);

  const requestDesktopTerminalFocus = useCallback(() => {
    if (typeof window === 'undefined') return;
    const hasDesktopPointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!isDesktopViewport || !hasDesktopPointer || navigator.maxTouchPoints > 0) return;
    window.setTimeout(() => {
      if (activeHistoryOverlayRef.current || isKeyboardLayerOpen() || !isWorkspaceActive() || !hasUnclaimedFocus()) return;
      window.dispatchEvent(new CustomEvent('focus-active-terminal-session'));
    }, 0);
  }, [isDesktopViewport]);

  const closeHistoryOverlayDirect = useCallback((overlay: HistoryOverlay) => {
    if (overlay === 'markdown-image-lightbox') {
      setMarkdownImageLightboxOpen(false);
      setMarkdownImageLightboxCloseSignal((value) => value + 1);
      return;
    }
    if (overlay === 'markdown-outline') {
      setMarkdownOutlineOpen(false);
      setMarkdownOutlineCloseSignal((value) => value + 1);
      return;
    }
    if (overlay === 'right-sidebar-file-preview') {
      setMarkdownOutlineOpen(false);
      setMarkdownOutlineCloseSignal((value) => value + 1);
      setCurrentRightSidebarFilePreviewOpen(false);
      setRightSidebarFilePreviewCloseSignal((value) => value + 1);
      return;
    }
    if (overlay === 'right-sidebar-repo-picker') {
      setRightSidebarRepoPickerOpen(false);
      setRightSidebarRepoPickerCloseSignal((value) => value + 1);
      return;
    }
    if (overlay === 'settings') {
      setIsDrawerOpen(false);
      setIsToolbarPresetsOpen(false);
      setIsNotificationsOpen(false);
      setIsAgentRulesOpen(false);
      return;
    }
    if (overlay === 'left-sidebar') {
      useSidebarStore.setState({ leftOpen: false });
      return;
    }
    setMarkdownOutlineOpen(false);
    setMarkdownOutlineCloseSignal((value) => value + 1);
    setRightSidebarRepoPickerOpen(false);
    setRightSidebarRepoPickerCloseSignal((value) => value + 1);
    setMarkdownImageLightboxOpen(false);
    setMarkdownImageLightboxCloseSignal((value) => value + 1);
    useSidebarStore.setState({ rightOpen: false });
  }, [setCurrentRightSidebarFilePreviewOpen]);

  const requestCloseHistoryOverlay = useCallback((overlay: HistoryOverlay) => {
    if (!isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current === overlay
      && getHistoryOverlay(window.history.state) === overlay) {
      window.history.back();
      return;
    }
    closeHistoryOverlayDirect(overlay);
  }, [closeHistoryOverlayDirect, isIOS]);

  const handleOpenLeftSidebar = useCallback(() => {
    setIsDrawerOpen(false);
    const sidebar = useSidebarStore.getState();
    sidebar.openLeft();
  }, []);

  const handleOpenRightSidebar = useCallback(() => {
    setIsDrawerOpen(false);
    const sidebar = useSidebarStore.getState();
    sidebar.openRight();
  }, []);

  const handleOpenRightSearch = useCallback(() => {
    setIsDrawerOpen(false);
    const sidebar = useSidebarStore.getState();
    sidebar.openRight();
    sidebar.setRightTab('files');
    sidebar.openRightSearch();
  }, []);

  const handleToggleLeftSidebar = useCallback(() => {
    if (isDesktopViewport) {
      useSidebarStore.getState().toggleLeft();
    } else if (sidebarLeftOpen) {
      requestCloseHistoryOverlay('left-sidebar');
    } else {
      handleOpenLeftSidebar();
    }
  }, [isDesktopViewport, sidebarLeftOpen, requestCloseHistoryOverlay, handleOpenLeftSidebar]);

  const handleClosePinnedLeft = useCallback(() => {
    useSidebarStore.getState().setDesktopSidebarOpen('left', false);
  }, []);

  const handleClosePinnedRight = useCallback(() => {
    useSidebarStore.getState().setDesktopSidebarOpen('right', false);
  }, []);

  // Live drag only adjusts the layout box. Persist/reconcile the application once on release.
  const pinnedLeftPanelRef = useRef<HTMLDivElement>(null);
  const stopLeftResizeRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopLeftResizeRef.current?.(), []);
  const handleResizeMouseDown = useCallback((event: React.MouseEvent) => {
    if (event.button !== 0 || !pinnedLeftPanelRef.current) return;
    event.preventDefault();
    stopLeftResizeRef.current?.();
    const store = useSidebarStore.getState();
    stopLeftResizeRef.current = beginSidebarResize(
      pinnedLeftPanelRef.current, event.clientX, store.leftSidebarWidth,
      width => clampDesktopLeftSidebarWidth(width, window.innerWidth, useSidebarStore.getState().desktopRightOpen),
      width => useSidebarStore.getState().setLeftSidebarWidth(width),
    );
  }, []);

  const rightResizeStartXRef = useRef<number>(0);
  const rightResizeStartWidthRef = useRef<number>(0);
  const rightResizeRafRef = useRef<number | null>(null);
  const stopRightResizeRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRightResizeRef.current?.(), []);

  const handleRightResizeMouseDown = useCallback((event: React.MouseEvent) => {
    if (event.button !== 0) return;
    stopRightResizeRef.current?.();
    event.preventDefault();
    const cursor = document.body.style.cursor;
    const userSelect = document.body.style.userSelect;
    rightResizeStartXRef.current = event.clientX;
    const initialSidebarState = useSidebarStore.getState();
    const pinnedLeftWidth = initialSidebarState.desktopLeftOpen ? clampDesktopLeftSidebarWidth(initialSidebarState.leftSidebarWidth, window.innerWidth, true) : 0;
    rightResizeStartWidthRef.current = clampPinnedRightSidebarWidth(
      initialSidebarState.rightSidebarWidth,
      window.innerWidth,
      pinnedLeftWidth,
    );

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (rightResizeRafRef.current !== null) return;
      rightResizeRafRef.current = requestAnimationFrame(() => {
        rightResizeRafRef.current = null;
        const delta = rightResizeStartXRef.current - moveEvent.clientX;
        const sidebarState = useSidebarStore.getState();
        const currentPinnedLeftWidth = sidebarState.desktopLeftOpen ? clampDesktopLeftSidebarWidth(sidebarState.leftSidebarWidth, window.innerWidth, true) : 0;
        sidebarState.setRightSidebarWidth(clampPinnedRightSidebarWidth(
          rightResizeStartWidthRef.current + delta,
          window.innerWidth,
          currentPinnedLeftWidth,
        ));
      });
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      stopRightResizeRef.current = null;
      if (rightResizeRafRef.current !== null) {
        cancelAnimationFrame(rightResizeRafRef.current);
        rightResizeRafRef.current = null;
      }
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    stopRightResizeRef.current = observeDragLifetime({ onFinish: handleMouseUp });
    window.addEventListener('mousemove', handleMouseMove);
  }, []);

  const handleToggleRightSidebar = useCallback(() => {
    if (isDesktopViewport) {
      useSidebarStore.getState().toggleRight();
    } else if (sidebarRightOpen) {
      requestCloseHistoryOverlay('right-sidebar');
    } else {
      handleOpenRightSidebar();
    }
  }, [isDesktopViewport, sidebarRightOpen, requestCloseHistoryOverlay, handleOpenRightSidebar]);

  const handleOpenRightSidebarFilePreview = useCallback(() => {
    if (!rightSidebarFilePreviewOpen
      && !isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current === 'right-sidebar'
      && getHistoryOverlay(window.history.state) === 'right-sidebar') {
      pushHistoryOverlay('right-sidebar-file-preview');
      lastHistoryOverlayRef.current = 'right-sidebar-file-preview';
    }
    setCurrentRightSidebarFilePreviewOpen(true);
  }, [rightSidebarFilePreviewOpen, isIOS, setCurrentRightSidebarFilePreviewOpen]);

  const handleCloseRightSidebarFilePreview = useCallback(() => {
    requestCloseHistoryOverlay('right-sidebar-file-preview');
  }, [requestCloseHistoryOverlay]);

  const handleOpenRightSidebarRepoPicker = useCallback(() => {
    if (!rightSidebarRepoPickerOpen
      && !isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current === 'right-sidebar'
      && getHistoryOverlay(window.history.state) === 'right-sidebar') {
      pushHistoryOverlay('right-sidebar-repo-picker');
      lastHistoryOverlayRef.current = 'right-sidebar-repo-picker';
    }
    setRightSidebarRepoPickerOpen(true);
  }, [rightSidebarRepoPickerOpen, isIOS]);

  const handleCloseRightSidebarRepoPicker = useCallback(() => {
    requestCloseHistoryOverlay('right-sidebar-repo-picker');
  }, [requestCloseHistoryOverlay]);

  const handleOpenMarkdownOutline = useCallback(() => {
    if (!markdownOutlineOpen
      && !isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current
      && getHistoryOverlay(window.history.state) === activeHistoryOverlayRef.current) {
      pushHistoryOverlay('markdown-outline');
      lastHistoryOverlayRef.current = 'markdown-outline';
    }
    setMarkdownOutlineOpen(true);
  }, [markdownOutlineOpen, isIOS]);

  const handleCloseMarkdownOutline = useCallback(() => {
    requestCloseHistoryOverlay('markdown-outline');
  }, [requestCloseHistoryOverlay]);

  const handleOpenMarkdownImageLightbox = useCallback(() => {
    if (!isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current
      && getHistoryOverlay(window.history.state) === activeHistoryOverlayRef.current) {
      pushHistoryOverlay('markdown-image-lightbox');
      lastHistoryOverlayRef.current = 'markdown-image-lightbox';
    }
    setMarkdownImageLightboxOpen(true);
  }, [isIOS]);

  const handleCloseMarkdownImageLightbox = useCallback(() => {
    requestCloseHistoryOverlay('markdown-image-lightbox');
  }, [requestCloseHistoryOverlay]);

  const handleOpenSettings = useCallback(() => {
    if (!isIOS
      && typeof window !== 'undefined'
      && activeHistoryOverlayRef.current
      && getHistoryOverlay(window.history.state) === activeHistoryOverlayRef.current) {
      replaceHistoryOverlay('settings');
      lastHistoryOverlayRef.current = 'settings';
    }
    useSidebarStore.getState().closeAll();
    setIsDrawerOpen(true);
  }, [isIOS]);

  const handleCloseSettings = useCallback(() => {
    requestCloseHistoryOverlay('settings');
  }, [requestCloseHistoryOverlay]);

  useEffect(() => {
    if (!desktopBridge) return;
    const openSettings = () => handleOpenSettings();
    window.addEventListener('veymux:open-settings', openSettings);
    return () => window.removeEventListener('veymux:open-settings', openSettings);
  }, [desktopBridge, handleOpenSettings]);

  const showMainBackGuardHint = useCallback(() => {
    setShowBackGuardHint(true);
    if (backGuardHintTimerRef.current !== null) {
      window.clearTimeout(backGuardHintTimerRef.current);
      backGuardHintTimerRef.current = null;
    }
  }, []);

  const handleContinueAfterBackGuard = useCallback(() => {
    reportHistoryGuardDebug('continueAfterBackGuard:click');
    if (backGuardHintTimerRef.current !== null) {
      window.clearTimeout(backGuardHintTimerRef.current);
      backGuardHintTimerRef.current = null;
    }
    setShowBackGuardHint(false);
    baseHistoryGuardArmedByUserRef.current = true;
    ensureBaseHistoryGuard();
    reportHistoryGuardDebug('continueAfterBackGuard:rearmed', { armedByUser: baseHistoryGuardArmedByUserRef.current });
  }, []);

  useEffect(() => () => {
    if (backGuardHintTimerRef.current !== null) {
      window.clearTimeout(backGuardHintTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (isIOS) return;
    ensureBaseHistoryGuard();
  }, [isIOS]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isIOS) return;

    let rearmTimer: number | null = null;
    const clearRearmTimer = () => {
      if (rearmTimer !== null) {
        window.clearTimeout(rearmTimer);
        rearmTimer = null;
      }
    };
    const rearmBaseHistoryGuard = (options?: { force?: boolean; userActivated?: boolean }) => {
      reportHistoryGuardDebug('rearmBaseHistoryGuard:called', {
        options: options ?? null,
        activeOverlay: activeHistoryOverlayRef.current,
        armedByUser: baseHistoryGuardArmedByUserRef.current,
      });
      if (activeHistoryOverlayRef.current) {
        reportHistoryGuardDebug('rearmBaseHistoryGuard:skip-active-overlay', { activeOverlay: activeHistoryOverlayRef.current });
        return;
      }
      if (!options?.force && baseHistoryGuardArmedByUserRef.current) {
        reportHistoryGuardDebug('rearmBaseHistoryGuard:skip-already-armed');
        return;
      }
      if (options?.userActivated) {
        baseHistoryGuardArmedByUserRef.current = true;
      }
      ensureBaseHistoryGuard();
      reportHistoryGuardDebug('rearmBaseHistoryGuard:done', { armedByUser: baseHistoryGuardArmedByUserRef.current });
    };
    const rearmBaseHistoryGuardSoon = () => {
      reportHistoryGuardDebug('rearmBaseHistoryGuardSoon:schedule');
      clearRearmTimer();
      rearmTimer = window.setTimeout(() => {
        rearmTimer = null;
        reportHistoryGuardDebug('rearmBaseHistoryGuardSoon:fire');
        rearmBaseHistoryGuard({ force: true });
      }, BASE_HISTORY_GUARD_REARM_DELAY_MS);
    };
    const handleUserActivation = () => {
      reportHistoryGuardDebug('userActivation', { type: 'pointer/touch/key' });
      rearmBaseHistoryGuard({ userActivated: true });
    };
    const handlePageShow = () => {
      reportHistoryGuardDebug('pageshow');
      rearmBaseHistoryGuardSoon();
    };
    const handleVisibilityChange = () => {
      reportHistoryGuardDebug('visibilitychange', { visibilityState: document.visibilityState });
      if (document.visibilityState === 'visible') {
        rearmBaseHistoryGuardSoon();
      }
    };

    window.addEventListener('pointerdown', handleUserActivation, { capture: true, passive: true });
    window.addEventListener('touchstart', handleUserActivation, { capture: true, passive: true });
    window.addEventListener('keydown', handleUserActivation, { capture: true });
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearRearmTimer();
      window.removeEventListener('pointerdown', handleUserActivation, { capture: true });
      window.removeEventListener('touchstart', handleUserActivation, { capture: true });
      window.removeEventListener('keydown', handleUserActivation, { capture: true });
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isIOS]);

  useEffect(() => {
    activeHistoryOverlayRef.current = activeHistoryOverlay;
    reportHistoryGuardDebug('activeHistoryOverlayRef:update', { activeHistoryOverlay });
  }, [activeHistoryOverlay]);

  useEffect(() => {
    if (typeof window === 'undefined' || activeHistoryOverlay) return;
    if (isIOS) return;
    reportHistoryGuardDebug('mainPageRearm:schedule', { activeHistoryOverlay });
    const rearmTimer = window.setTimeout(() => {
      if (!activeHistoryOverlayRef.current) {
        reportHistoryGuardDebug('mainPageRearm:fire');
        ensureBaseHistoryGuard();
      } else {
        reportHistoryGuardDebug('mainPageRearm:skip-active-overlay', { activeOverlay: activeHistoryOverlayRef.current });
      }
    }, BASE_HISTORY_GUARD_REARM_DELAY_MS);
    return () => window.clearTimeout(rearmTimer);
  }, [activeHistoryOverlay, isIOS]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isIOS) return;

    const previousOverlay = lastHistoryOverlayRef.current;
    reportHistoryGuardDebug('overlayEffect', { activeHistoryOverlay, previousOverlay, closingFromPopState: closingFromPopStateRef.current });
    if (activeHistoryOverlay && activeHistoryOverlay !== previousOverlay && !closingFromPopStateRef.current) {
      pushHistoryOverlay(activeHistoryOverlay);
    }
    if (!activeHistoryOverlay && previousOverlay) {
      requestDesktopTerminalFocus();
    }
    lastHistoryOverlayRef.current = activeHistoryOverlay;

    if (!activeHistoryOverlay && closingFromPopStateRef.current) {
      window.setTimeout(() => {
        closingFromPopStateRef.current = false;
      }, 0);
    }
  }, [activeHistoryOverlay, isIOS, requestDesktopTerminalFocus]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isIOS) return;

    const handlePopState = () => {
      const overlay = activeHistoryOverlayRef.current;
      reportHistoryGuardDebug('popstate', {
        overlay,
        armedByUser: baseHistoryGuardArmedByUserRef.current,
      });
      if (!overlay) {
        // 本次返回已消耗一个 base guard。重置 latch，让下一次用户交互能重新补上
        // “被信任(user-activated)”的 guard —— popstate 里补的 guard 不带用户激活，
        // Android/Chrome 可能跳过，仅靠它无法持续拦截返回退出。
        baseHistoryGuardArmedByUserRef.current = false;
        reportHistoryGuardDebug('popstate:main-page-guard', { armedByUser: baseHistoryGuardArmedByUserRef.current });
        showMainBackGuardHint();
        pushBaseHistoryGuardBuffer();
        return;
      }
      closingFromPopStateRef.current = true;
      reportHistoryGuardDebug('popstate:close-overlay', { overlay });
      closeHistoryOverlayDirect(overlay);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [closeHistoryOverlayDirect, showMainBackGuardHint, isIOS]);

  const [commandPaletteOpen, setCommandPaletteOpen] = React.useState(false);
  const [commandPaletteMode, setCommandPaletteMode] = React.useState<CommandPaletteMode>('commands');

  // Desktop keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      const lowerKey = e.key.toLowerCase();
      const target = e.target instanceof HTMLElement ? e.target : null;
      const inTerminal = Boolean(target?.closest('.terminal-viewport-container'));
      const openPaletteCombo =
        (mod && e.shiftKey && !e.altKey && lowerKey === 'k')
        || (e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && lowerKey === 'p')
        || (!inTerminal && mod && !e.shiftKey && !e.altKey && (lowerKey === 'p' || lowerKey === 'k'));
      if (openPaletteCombo) {
        if (isKeyboardLayerOpen() && !commandPaletteOpen) return;
        e.preventDefault();
        setCommandPaletteMode('commands');
        setCommandPaletteOpen((open) => !open);
        return;
      }
      const openShortcutsCombo =
        (mod && e.shiftKey && !e.altKey && (e.key === '?' || e.code === 'Slash'))
        || (e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === '/' || e.code === 'Slash'))
        || (!inTerminal && mod && !e.shiftKey && !e.altKey && (e.key === '/' || e.code === 'Slash'));
      if (openShortcutsCombo) {
        if (isKeyboardLayerOpen() && !commandPaletteOpen) return;
        e.preventDefault();
        setCommandPaletteMode('shortcuts');
        setCommandPaletteOpen((open) => (open && commandPaletteMode === 'shortcuts' ? false : true));
        return;
      }
      if (isKeyboardLayerOpen()) return;
      if (mod && lowerKey === 'b' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleToggleLeftSidebar();
      }
      if (mod && e.shiftKey && !e.altKey && lowerKey === 'e') {
        e.preventDefault();
        handleToggleRightSidebar();
      }
      if (mod && e.shiftKey && !e.altKey && lowerKey === 'p') {
        e.preventDefault();
        handleOpenRightSearch();
      }
      // Session 切换：Cmd/Ctrl+Alt+←/→ 或 Cmd/Ctrl+Shift+[/]
      if (mod && !e.shiftKey && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const direction = e.key === 'ArrowRight' ? 'next' : 'prev';
        window.dispatchEvent(new CustomEvent('cycle-terminal-session', { detail: { direction } }));
        return;
      }
      if (mod && e.shiftKey && !e.altKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        e.preventDefault();
        const direction = e.code === 'BracketRight' ? 'next' : 'prev';
        window.dispatchEvent(new CustomEvent('cycle-terminal-session', { detail: { direction } }));
        return;
      }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
    };
  }, [commandPaletteOpen, commandPaletteMode, handleToggleLeftSidebar, handleToggleRightSidebar, handleOpenRightSearch]);

  const handleSaveLocalAccess = useCallback(async () => {
    setLocalAccessSaving(true);
    setLocalAccessError(null);
    try {
      const result = await updateSettings({ localAccess: { name: localAccessNameInput } });
      setLocalAccess(result.localAccess);
      setLocalAccessNameInput(result.localAccess.name);
      writeCache(SETTINGS_CACHE_KEY, {
        preventSleep: result.preventSleep,
        networkAvailable: result.networkAvailable,
        localAccess: result.localAccess,
      });
    } catch (error) {
      setLocalAccessError(error instanceof Error ? error.message : 'Failed to save local access name');
    } finally {
      setLocalAccessSaving(false);
    }
  }, [localAccessNameInput]);

  const handleResetLocalAccess = useCallback(async () => {
    setLocalAccessSaving(true);
    setLocalAccessError(null);
    try {
      const result = await updateSettings({ localAccess: { reset: true } });
      setLocalAccess(result.localAccess);
      setLocalAccessNameInput(result.localAccess.name);
      writeCache(SETTINGS_CACHE_KEY, {
        preventSleep: result.preventSleep,
        networkAvailable: result.networkAvailable,
        localAccess: result.localAccess,
      });
    } catch (error) {
      setLocalAccessError(error instanceof Error ? error.message : 'Failed to reset local access name');
    } finally {
      setLocalAccessSaving(false);
    }
  }, []);

  const handleCopyText = useCallback(async (value: string | null | undefined, label = 'url') => {
    if (!value) return;
    try {
      if (!await writeClipboardText(value)) { setLocalAccessCopied(null); return; }
      setLocalAccessCopied(label);
      window.setTimeout(() => setLocalAccessCopied((current) => current === label ? null : current), 1600);
    } catch {
      setLocalAccessCopied(null);
    }
  }, []);

  const applySessionOrder = useCallback((orderedIds: string[]) => {
    const newOrder = reorderSessionsByIds(sessions, orderedIds);
    if (newOrder.map((session) => session.id).join('\u0000') === sessions.map((session) => session.id).join('\u0000')) {
      return;
    }
    // 乐观更新本地顺序,避免 MultiTerminalView 异步回传期间发生一帧布局回弹
    setSessions(newOrder);
    window.dispatchEvent(new CustomEvent('reorder-terminal-session', {
      detail: { sessionIds: newOrder.map(s => s.id) },
    }));
  }, [sessions]);

  const handleSessionDragStart = useCallback((start: DragStart) => {
    if (isDesktopViewport || start.type !== 'session') return;
    mobileDestroyTargetActiveRef.current = false;
    setMobileDestroyTargetActive(false);
    setMobileDraggedSessionId(start.draggableId);
  }, [isDesktopViewport]);

  const handleSessionDragUpdate = useCallback((update: DragUpdate) => {
    if (isDesktopViewport || update.type !== 'session') return;
    const isOverTarget = update.destination?.droppableId === MOBILE_SESSION_DESTROY_DROPPABLE_ID;
    if (isOverTarget === mobileDestroyTargetActiveRef.current) return;
    mobileDestroyTargetActiveRef.current = isOverTarget;
    setMobileDestroyTargetActive(isOverTarget);
    if (isOverTarget) navigator.vibrate?.(20);
  }, [isDesktopViewport]);

  const finishSessionDrag = useCallback((result: DropResult): boolean => {
    const shouldClose = isMobileSessionDestroyDrop(result, !isDesktopViewport);
    mobileDestroyTargetActiveRef.current = false;
    setMobileDestroyTargetActive(false);
    setMobileDraggedSessionId(null);
    if (!shouldClose) return false;
    const session = sessions.find((candidate) => candidate.id === result.draggableId);
    const terminalState = session ? terminalSessions.get(session.id) : null;
    if (session && requiresSessionCloseConfirmation({
      mode: session.mode,
      activeProgram: terminalState?.activeProgram ?? null,
      promptState: terminalState?.promptState ?? null,
      shellNames: SHELL_NAMES,
    })) {
      setSidebarCloseAnchor(null);
      beginSidebarCloseConfirmation(session.id);
      setTmuxKillError(null);
    } else if (session) {
      window.dispatchEvent(new CustomEvent('close-terminal-session', {
        detail: {
          sessionId: session.id,
          source: 'other',
          closeMode: session.mode === 'tmux' ? 'destroy' : 'auto',
        } satisfies CloseSessionEventDetail,
      }));
    }
    return true;
  }, [isDesktopViewport, sessions, terminalSessions, beginSidebarCloseConfirmation]);

  // 顶栏 tab 分组（贯穿式胶囊）：groups = 按 cwd 聚拢的组，每组一个胶囊容器。
  const { groups: tabGroups, arranged: arrangedSessions } = React.useMemo(
    () => deriveGroupedOrder(
      sessions,
      (s) => terminalSessions.get(s.id)?.cwd ?? null,
      groupByFolder,
      t('sidebar.ungrouped'),
      splitWorkspaces,
      collaborationGroups,
    ),
    [sessions, terminalSessions, groupByFolder, t, splitWorkspaces, collaborationGroups],
  );

  const handleDragEnd = useCallback((result: DropResult) => {
    if (finishSessionDrag(result) || result.reason === 'CANCEL') return;
    if (!result.destination || result.source.index === result.destination.index) return;
    window.dispatchEvent(new CustomEvent('reorder-navigation-session', { detail: {
      sourceId: arrangedSessions[result.source.index]?.id,
      targetId: arrangedSessions[result.destination.index]?.id,
    } }));
  }, [finishSessionDrag, arrangedSessions]);

  const renameSession = useCallback((sessionId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    window.dispatchEvent(new CustomEvent('rename-terminal-session', { detail: { sessionId, name: trimmed } }));
  }, []);

  // 把自定义名称清空回退为「程序名/目录名」默认显示
  const resetSessionName = useCallback((sessionId: string) => {
    window.dispatchEvent(new CustomEvent('reset-terminal-session-name', { detail: { sessionId } }));
  }, []);

  const {
    newSessionMode,
    newSessionTmuxName,
  } = useNewSessionDefaults();
  const [newSessionShortcutSettingsOpen, setNewSessionShortcutSettingsOpen] = useState(false);

  const [isToolbarPresetsOpen, setIsToolbarPresetsOpen] = React.useState(false);
  const [toolbarConfigurationTarget, setToolbarConfigurationTarget] = React.useState<ToolbarConfigurationTarget>();
  const [isLocalAccessOpen, setIsLocalAccessOpen] = React.useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = React.useState(false);
  const [notificationTestStatus, setNotificationTestStatus] = React.useState<'idle' | 'checking' | 'delivered' | 'failed'>('idle');
  // Toolbar presets are owned by the server (~/.veymux/toolbar-presets.json)
  // and shared across every browser pointing at this server. We start with the
  // built-in defaults so the UI is usable on first paint, then load + reconcile
  // with the server state on mount.
  //
  // 缓存：上次从服务端拿到的 presets 也会缓存到 localStorage，下次冷启动同步
  // hydrate，避免短暂出现"内置默认 → 用户自定义"的闪烁。
  const cachedToolbarPresets = React.useRef<ToolbarPresetsCacheDoc | null>(
    readCache(TOOLBAR_PRESETS_CACHE_KEY, isToolbarPresetsCacheDoc)
  ).current;
  const [toolbarPresets, setToolbarPresets] = React.useState<ToolbarPresetDefinition[]>(() => {
    // 注意：必须把 cached 取出来用作 type narrowing，否则 closure 里 cached?.presets
    // ?? [] 在 sanitize 后可能返回非空数组（sanitize 会补默认字段），又会回到 if
    // 分支去用 cached!.presets 引发 null 解引用。直接显式判 null 最稳。
    const cached = cachedToolbarPresets?.presets;
    if (cached && cached.length > 0) {
      const sanitized = sanitizeToolbarPresets(cached);
      if (sanitized.length > 0) return sanitized;
    }
    return createDefaultToolbarPresets();
  });
  const [toolbarSaveState, setToolbarSaveState] = React.useState<ToolbarSaveState>('loading');
  const [selectedToolbarPresetId, setSelectedToolbarPresetId] = React.useState<string>('default');
  const toolbarPresetsBaseUpdatedAtRef = React.useRef<number | null>(
    typeof cachedToolbarPresets?.updatedAt === 'number' ? cachedToolbarPresets.updatedAt : null
  );
  const toolbarWriter = React.useMemo(() => createToolbarPresetWriter({
    save: presets => replaceToolbarPresetsDoc({ version: BUILTIN_TOOLBAR_PRESETS_VERSION, presets, baseUpdatedAt: toolbarPresetsBaseUpdatedAtRef.current ?? undefined }),
    acknowledged: (updatedAt, presets, current) => {
      toolbarPresetsBaseUpdatedAtRef.current = updatedAt ?? null;
      if (current) writeCache(TOOLBAR_PRESETS_CACHE_KEY, { version: BUILTIN_TOOLBAR_PRESETS_VERSION, presets, updatedAt });
    },
    state: setToolbarSaveState,
  }), []);
  const handleToolbarPresetsChange = React.useCallback((next: ToolbarPresetDefinition[]) => {
    const presets = sanitizeToolbarPresets(next);
    setToolbarPresets(presets);
    writeCache(TOOLBAR_PRESETS_CACHE_KEY, { version: BUILTIN_TOOLBAR_PRESETS_VERSION, presets, updatedAt: toolbarPresetsBaseUpdatedAtRef.current ?? undefined });
    toolbarWriter.enqueue(presets);
  }, [toolbarWriter]);

  // Agent detection rules — owned by server (~/.veymux/agent-rules.json)
  // 同样缓存到 localStorage，让 agent 检测在冷启动后立即生效。
  const [isAgentRulesOpen, setIsAgentRulesOpen] = React.useState(false);
  const [isQuotaOpen, setIsQuotaOpen] = React.useState(false);

  const cachedProgramRules = React.useRef<ProgramLabelRule[] | null>(
    readCache(PROGRAM_RULES_CACHE_KEY, isProgramRulesArray)
  ).current;
  const [programRules, setProgramRules] = React.useState<ProgramLabelRule[]>(cachedProgramRules ?? []);
  const [programRulesLoaded, setProgramRulesLoaded] = React.useState(cachedProgramRules !== null);
  const [programRulesSaving, setProgramRulesSaving] = React.useState(false);
  const terminalReferenceAvailable = !mainCollaborationGroup && !todoWorkspaceOpen && !persistentWorkspacesOpen
    && (!activeHistoryOverlay || activeHistoryOverlay === 'right-sidebar' || activeHistoryOverlay === 'right-sidebar-file-preview' || activeHistoryOverlay === 'left-sidebar')
    && !isLocalAccessOpen
    && !isNotificationsOpen
    && !isToolbarPresetsOpen
    && !isAgentRulesOpen
    && !isQuotaOpen
    && !commandPaletteOpen
    && !tabMenuSessionId
    && !sidebarCloseChoiceSessionId;
  // When RightSidebar is pinned inline on desktop, previewing a file beside
  // the terminal must still allow clicking back into the terminal to type.
  const pinnedDesktopFilePreview = activeHistoryOverlay === 'right-sidebar-file-preview'
    && sidebarRightPinned
    && isDesktopViewport;
  const terminalFocusAvailable = terminalReferenceAvailable && (!activeHistoryOverlay || pinnedDesktopFilePreview);

  const applyToolbarPresetsDoc = React.useCallback((doc: { version?: unknown; presets?: unknown; updatedAt?: unknown }) => {
    if (toolbarWriter.dirty()) return;
    if (typeof doc.updatedAt === 'number' && doc.updatedAt < (toolbarPresetsBaseUpdatedAtRef.current ?? 0)) return;
    const storedVersion = typeof doc.version === 'number' ? doc.version : 0;
    const next = materializeToolbarPresets(Array.isArray(doc.presets) ? doc.presets : [], storedVersion);
    toolbarPresetsBaseUpdatedAtRef.current = typeof doc.updatedAt === 'number' ? doc.updatedAt : null;
    setToolbarPresets((current) => {
      if (shallowJsonEqual(current, next)) return current;
      return next;
    });
    writeCache(TOOLBAR_PRESETS_CACHE_KEY, {
      version: BUILTIN_TOOLBAR_PRESETS_VERSION,
      presets: next,
      updatedAt: toolbarPresetsBaseUpdatedAtRef.current ?? undefined,
    });
    setToolbarSaveState('saved');
  }, [toolbarWriter]);
  const reloadToolbarPresets = React.useCallback(async () => {
    toolbarWriter.reset();
    setToolbarSaveState('loading');
    try { applyToolbarPresetsDoc(await getToolbarPresetsDoc()); }
    catch { setToolbarSaveState('load-error'); }
  }, [toolbarWriter, applyToolbarPresetsDoc]);

  // 全局 ESC：按"返回键"语义，从最里层往外依次关闭浮层。
  // 顺序：通知/工具栏/AI 规则 二级 modal → tab 长按菜单 → settings drawer → 侧边栏。
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || isKeyboardLayerOpen()) return;
      if (isLocalAccessOpen) {
        event.preventDefault();
        setIsLocalAccessOpen(false);
        return;
      }
      if (isNotificationsOpen) {
        event.preventDefault();
        setIsNotificationsOpen(false);
        return;
      }
      if (isToolbarPresetsOpen) {
        event.preventDefault();
        setIsToolbarPresetsOpen(false);
        return;
      }
      if (isAgentRulesOpen) {
        event.preventDefault();
        setIsAgentRulesOpen(false);
        return;
      }
      if (isQuotaOpen) {
        event.preventDefault();
        setIsQuotaOpen(false);
        return;
      }
      if (tabMenuSessionId) {
        event.preventDefault();
        closeTabMenu();
        return;
      }
      if (renamePopupAnchor) {
        event.preventDefault();
        setEditingSessionId(null);
        setRenamePopupAnchor(null);
        return;
      }
      if (isDrawerOpen) {
        event.preventDefault();
        handleCloseSettings();
        return;
      }
      const rightPinnedInline = sidebarRightPinned && isDesktopViewport;
      if (sidebarRightOpen && !rightPinnedInline) {
        event.preventDefault();
        requestCloseHistoryOverlay('right-sidebar');
        return;
      }
      const leftPinnedInline = sidebarLeftPinned && isDesktopViewport;
      if (sidebarLeftOpen && !leftPinnedInline) {
        event.preventDefault();
        requestCloseHistoryOverlay('left-sidebar');
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [
    isLocalAccessOpen,
    isNotificationsOpen,
    isToolbarPresetsOpen,
    isAgentRulesOpen,
    isQuotaOpen,
    tabMenuSessionId,
    renamePopupAnchor,
    closeTabMenu,
    isDrawerOpen,
    sidebarRightOpen,
    sidebarRightPinned,
    sidebarLeftOpen,
    sidebarLeftPinned,
    isDesktopViewport,
    handleCloseSettings,
    requestCloseHistoryOverlay,
  ]);

  useEffect(() => {
    setProgramRulesLoaded(true);
  }, []);

  // Program detection config — single source of truth is the backend;
  // initial state is empty until the server responds.
  const [programDetection, setProgramDetection] = React.useState<ProgramDetectionConfig>({
    genericProgramNames: [],
    wrapperScriptNames: [],
    shellNames: DEFAULT_SHELL_NAMES,
  });
  const [, setProgramDetectionLoaded] = React.useState(false);

  const refreshProgramDetectionFromServer = React.useCallback(() => {
    return getProgramDetection()
      .then((config) => {
        setProgramDetection(config);
        SHELL_NAMES = new Set(config.shellNames); setSessionShellNames(config.shellNames);
        setProgramDetectionLoaded(true);
      })
      .catch(() => { /* use defaults */ });
  }, []);

  useEffect(() => {
    void refreshProgramDetectionFromServer();
  }, [refreshProgramDetectionFromServer]);

  useEffect(() => {
    return subscribeClientState((event) => {
      if (event.type !== 'config-updated') return;
      if (event.key === 'toolbar-presets') {
        if (toolbarWriter.dirty()) return;
        void getToolbarPresetsDoc()
          .then((doc) => applyToolbarPresetsDoc(doc))
          .catch((error) => {
            console.warn('[toolbar-presets] Failed to refresh after remote update:', error);
          });
        return;
      }
      if (event.key === 'program-detection') {
        void refreshProgramDetectionFromServer();
      }
    });
  }, [applyToolbarPresetsDoc, refreshProgramDetectionFromServer, toolbarWriter]);

  // Initial load from server: apply versioned built-in migrations and preserve
  // user presets. Version 19 only adds the missing CustomAgent shortcut.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const doc = await getToolbarPresetsDoc();
        if (cancelled) return;
        applyToolbarPresetsDoc(doc);
      } catch (error) {
        if (!cancelled) setToolbarSaveState('load-error');
        console.warn('[toolbar-presets] Failed to load from server:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyToolbarPresetsDoc]);

  // Load settings (prevent sleep) from server on mount
  useEffect(() => {
    getSettings()
      .then((s) => {
        setPreventSleep((cur) => (cur === s.preventSleep ? cur : s.preventSleep));
        setNetworkAvailable((cur) => (cur === s.networkAvailable ? cur : s.networkAvailable));
        setLocalAccess(s.localAccess);
        setLocalAccessNameInput(s.localAccess.name);
        setRunningSessionButtonEnabled(s.runningSessionButtonEnabled);
        writeCache(RUNNING_SESSION_BUTTON_ENABLED_CACHE_KEY, s.runningSessionButtonEnabled);
        setAttentionButtonEnabled(s.attentionButtonEnabled);
        writeCache(ATTENTION_BUTTON_ENABLED_CACHE_KEY, s.attentionButtonEnabled);
        if (!workspacesEnabledTouchedRef.current) {
          const nextWorkspaces = s.workspacesEnabled === true;
          setWorkspacesEnabled(nextWorkspaces);
          writeCache(WORKSPACES_ENABLED_CACHE_KEY, nextWorkspaces);
        }
        if (!todosEnabledTouchedRef.current) {
          const nextTodos = s.todosEnabled === true;
          setTodosEnabled(nextTodos);
          writeCache(TODOS_ENABLED_CACHE_KEY, nextTodos);
        }
        writeCache(SETTINGS_CACHE_KEY, {
          preventSleep: s.preventSleep,
          networkAvailable: s.networkAvailable,
          localAccess: s.localAccess,
        });
      })
      .catch(() => { /* ignore — settings not available */ });
  }, []);

  useEffect(() => {
    if (!pwaNotificationsEnabled) return;
    const permission = getPwaNotificationPermission();
    setPwaNotificationPermission(permission);
    if (permission !== 'granted') {
      setPwaNotificationsEnabled(false);
      setStoredPwaNotificationsEnabled(false);
    }
  }, [pwaNotificationsEnabled]);

  useEffect(() => {
    if (!pwaNotificationsEnabled) return;
    void syncPwaPushSubscription();
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void syncPwaPushSubscription();
        // 回到前台 = 用户已看到会话状态,badge 使命完成。
        void clearPwaAppBadge();
      }
    };
    const interval = window.setInterval(() => void syncPwaPushSubscription(), 6 * 60 * 60 * 1000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [pwaNotificationsEnabled]);

  const handleTogglePwaNotifications = useCallback(async () => {
    if (pwaNotificationsEnabled) {
      setPwaNotificationsEnabled(false);
      setStoredPwaNotificationsEnabled(false);
      void unsubscribePwaPush();
      setPwaNotificationPermission(getPwaNotificationPermission());
      return;
    }

    const permission = await requestPwaNotificationPermission();
    setPwaNotificationPermission(permission);
    if (permission !== 'granted') {
      setPwaNotificationsEnabled(false);
      setStoredPwaNotificationsEnabled(false);
      return;
    }

    setPwaNotificationsEnabled(true);
    setStoredPwaNotificationsEnabled(true);
    await syncPwaPushSubscription(true, true);
    setNotificationTestStatus('idle');
  }, [pwaNotificationsEnabled]);

  const handleTestNotification = useCallback(async () => {
    setNotificationTestStatus('checking');
    await getVeymuxDesktopBridge()?.prepareNotificationTest?.();
    const delivered = await showPwaNotification({
      title: 'Veymux',
      body: t('settings.notificationsTestBody'),
      tag: 'veymux-notification-test',
      requireHidden: false,
      data: { url: '/' },
    });
    setNotificationTestStatus(delivered ? 'delivered' : 'failed');
  }, [t]);

  const handleTogglePwaAiNotifications = useCallback((enabled: boolean) => {
    setPwaAiNotificationsEnabled(enabled);
    setStoredPwaAiNotificationsEnabled(enabled);
    void syncPwaPushPreferences();
  }, []);

  const handleTogglePwaExitNotifications = useCallback((enabled: boolean) => {
    setPwaExitNotificationsEnabled(enabled);
    setStoredPwaExitNotificationsEnabled(enabled);
    void syncPwaPushPreferences();
  }, []);

  const handleSelectPwaNotificationAlertStyle = useCallback((style: PwaNotificationAlertStyle) => {
    setPwaNotificationAlertStyle(style);
    setStoredPwaNotificationAlertStyle(style);
    void syncPwaPushPreferences();
  }, []);

  useEffect(() => {
    if (!toolbarPresets.some((preset) => preset.id === selectedToolbarPresetId)) {
      setSelectedToolbarPresetId(toolbarPresets[0]?.id ?? 'default');
    }
  }, [selectedToolbarPresetId, toolbarPresets]);



  useEffect(() => {
    const info: Record<string, any> = {};

    if (typeof navigator !== 'undefined') {
      info.userAgent = navigator.userAgent;
      info.platform = navigator.platform;
      info.maxTouchPoints = navigator.maxTouchPoints;
      info.hasTouch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
      info.vendor = navigator.vendor;
    }

    if (typeof window !== 'undefined') {
      info.screenWidth = window.innerWidth;
      info.screenHeight = window.innerHeight;
      info.pixelRatio = window.devicePixelRatio;
      info.orientation = window.screen?.orientation?.type || 'unknown';
      info.hasVisualViewport = !!window.visualViewport;
      info.visualViewportHeight = window.visualViewport?.height;
      info.visualViewportWidth = window.visualViewport?.width;
      info.location = window.location.href;
    }

    info.timestamp = new Date().toISOString();
    info.isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    info.isAndroid = /Android/.test(navigator.userAgent);

    setDebugInfo(info);
  }, []);

  // 分组模式下的拖拽：单个 DragDropContext，按 result.type 区分两种拖动。
  //  - type 'group'：整组顺序拖动（组与组之间排序），组内顺序保持不变。
  //  - type 'session'：组内排序；禁止跨组拖动（分组依据是 cwd，跨组无意义）。
  const handleGroupedDragEnd = useCallback((result: DropResult) => {
    if (finishSessionDrag(result) || result.reason === 'CANCEL') return;
    if (!result.destination) return;
    if (result.type === 'group') {
      if (result.source.index === result.destination.index) return;
      applySessionOrder(reorderGroupedSessionIds(tabGroups, result.source.index, result.destination.index));
      return;
    }
    // 组内 session 排序：源与目标必须同组。
    if (result.source.droppableId !== result.destination.droppableId) return;
    if (result.source.index === result.destination.index) return;
    const groupKey = result.source.droppableId.replace(/^group-sessions:/, '');
    const group = tabGroups.find((candidate) => candidate.key === groupKey);
    if (!group) return;
    window.dispatchEvent(new CustomEvent('reorder-navigation-session', { detail: {
      sourceId: group.sessions[result.source.index]?.id,
      targetId: group.sessions[result.destination.index]?.id,
    } }));
  }, [tabGroups, applySessionOrder, finishSessionDrag]);

  // 位置角标 N/total 按当前可见的分组后顺序算，避免分组时编号与视觉顺序不一致。
  const runningSessionShortcuts = React.useMemo(
    () => arrangedSessions.flatMap((session) => {
      const terminalSession = terminalSessions.get(session.id);
      if (terminalSession?.agentStatus !== 'working') return [];
      const { primary, secondary } = getSessionDisplayLines(
        session,
        terminalSession?.activeProgram ?? null,
        terminalSession?.cwd ?? null,
        SHELL_NAMES,
        terminalSession?.shellTitle ?? null,
        terminalSession?.promptState ?? null,
      );
      return [{ id: session.id, label: primary, detail: secondary }];
    }),
    [arrangedSessions, terminalSessions],
  );
  const agentTabCounts = React.useMemo(() => {
    let review = 0;
    for (const s of sessions) {
      const ts = terminalSessions.get(s.id);
      if (ts?.agentStatus === 'waiting' || sessionNeedsReview(ts)) review += 1;
    }
    return { running: runningSessionShortcuts.length, review };
  }, [runningSessionShortcuts.length, sessions, terminalSessions]);
  const attentionSessionShortcuts = React.useMemo(() => arrangedSessions.flatMap(session => {
    const state = terminalSessions.get(session.id);
    if (!state || state.agentStatus !== 'waiting' && !sessionNeedsReview(state)) return [];
    const { primary } = getSessionDisplayLines(session, state.activeProgram, state.cwd, SHELL_NAMES, state.shellTitle, state.promptState);
    return [{ id: state.terminalSessionId ?? session.id, label: primary, waiting: state.agentStatus === 'waiting' }];
  }), [arrangedSessions, terminalSessions]);
  useServiceWorkspaceActivity(agentTabCounts.running, agentTabCounts.review, attentionSessionShortcuts);
  const activeResumeSession = activeSessionId
    ? sessions.find((session) => session.id === activeSessionId) ?? null
    : null;
  const activeResumeTs = activeResumeSession
    ? terminalSessions.get(activeResumeSession.id)
    : undefined;
  const showRecoveredAgentResume = Boolean(
    activeResumeSession
    && activeResumeTs?.agentResumeRecovered
    && activeResumeTs.agentNativeSessionId
    && activeResumeTs.terminalSessionId,
  );
  const activeResumeAction = activeResumeSession && agentResumeAction?.sessionId === activeResumeSession.id
    ? agentResumeAction
    : null;

  useEffect(() => {
    if (editingSessionId && renameInputRef.current) {
      renameInputRef.current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
    if (!editingSessionId) {
      renameSheetFocusedRef.current = false;
    }
  }, [editingSessionId]);

  const handleTabClick = useCallback((sessionId: string) => {
    window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: sessionId }));
  }, []);

  // 触屏设备上系统 contextmenu 不可用（全局禁用了 touch-callout / user-select，
  // iOS PWA 不会触发），而 dnd 又占用了 120ms 长按进入拖拽排序。「超长按」
  // （按住不动 ~550ms）是唯一不与「点按切换 / 按住拖动排序」冲突的手势，
  // 用它打开 tab 操作菜单；左侧边栏会话行复用同一手势（见 LeftSidebar）。
  const openTabMenu = useCallback((sessionId: string, anchor?: { x: number; y: number }) => {
    interruptActiveDrag();
    setTabMenuAnchor(anchor ?? null);
    setTabMenuSessionId(sessionId);
  }, []);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; x: number; y: number }>).detail;
      if (detail && sessions.some(session => session.id === detail.sessionId)) openTabMenu(detail.sessionId, { x: detail.x, y: detail.y });
    };
    window.addEventListener('veymux:session-context-menu', open);
    return () => window.removeEventListener('veymux:session-context-menu', open);
  }, [openTabMenu, sessions]);
  const bindTabLongPress = useSuperLongPress();

  // 请求聚焦某个 session：若它已在当前会话列表里，立即切换；否则记下来，
  // 等会话恢复 / inventory 同步后由下面的 effect 补发。
  const requestFocusSession = useCallback((sessionId: string | null) => {
    if (!sessionId) return;
    setConnectionPrioritySessionId(sessionId);
    if (notificationTraceRef.current) {
      clientLog('info', 'PWA_NOTIFICATION_CLICK app-focus-request', {
        traceId: notificationTraceRef.current,
        requestedSessionId: sessionId,
        activeSessionId,
        sessions: sessions.map((session) => ({
          id: session.id,
          terminalSessionId: terminalSessions.get(session.id)?.terminalSessionId ?? null,
        })),
      });
    }
    // 用户点进了这个会话 —— 把它的已送达通知一并清掉(含 badge 重计)。
    void dismissPwaNotificationsForSession(sessionId);
    const target = sessions.find((session) => (
      session.id === sessionId
      || terminalSessions.get(session.id)?.terminalSessionId === sessionId
    ));
    if (target) {
      pendingFocusSessionRef.current = null;
      if (notificationTraceRef.current) {
        clientLog('info', 'PWA_NOTIFICATION_CLICK app-focus-dispatch', {
          traceId: notificationTraceRef.current,
          requestedSessionId: sessionId,
          targetSessionId: target.id,
        });
      }
      window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: target.id }));
    } else {
      pendingFocusSessionRef.current = sessionId;
      if (notificationTraceRef.current) {
        clientLog('info', 'PWA_NOTIFICATION_CLICK app-focus-pending', {
          traceId: notificationTraceRef.current,
          requestedSessionId: sessionId,
        });
      }
    }
  }, [activeSessionId, sessions, terminalSessions]);

  // iOS 冷启动时，通知点击可能已经创建 WindowClient，但此处的 SW
  // message 监听器还没挂载。SW 会先把目标写入 Cache Storage；页面
  // 启动 / 恢复可见时消费它，无需二次 navigate 或 openWindow。
  useEffect(() => {
    if (typeof window === 'undefined' || typeof caches === 'undefined') return;
    let disposed = false;

    const consumeStoredTarget = async () => {
      // Only the root consumes the shared SW fallback; child workspaces receive
      // a target-scoped pending session from the host instead.
      if (window.parent !== window && getWorkspaceHost()) { setConnectionPriorityReady(true); return; }
      try {
        const cache = await caches.open(NOTIFICATION_TARGET_CACHE);
        const response = await cache.match(NOTIFICATION_TARGET_KEY);
        if (!response) return;
        await cache.delete(NOTIFICATION_TARGET_KEY);
        const stored = await response.json() as {
          sessionId?: unknown;
          targetPeerId?: unknown;
          traceId?: unknown;
          clickedAt?: unknown;
        };
        if (disposed) return;
        const sessionId = typeof stored.sessionId === 'string' ? stored.sessionId : null;
        const traceId = typeof stored.traceId === 'string' ? stored.traceId : null;
        const clickedAt = typeof stored.clickedAt === 'number' ? stored.clickedAt : 0;
        const ageMs = Date.now() - clickedAt;
        clientLog('info', 'PWA_NOTIFICATION_CLICK app-cache-consumed', {
          traceId,
          sessionId,
          ageMs,
          valid: Boolean(sessionId && ageMs >= 0 && ageMs <= NOTIFICATION_TARGET_MAX_AGE_MS),
          visibilityState: document.visibilityState,
        });
        if (sessionId && ageMs >= 0 && ageMs <= NOTIFICATION_TARGET_MAX_AGE_MS) {
          notificationTraceRef.current = traceId;
          if (typeof stored.targetPeerId === 'string' && stored.targetPeerId !== savedConnection()?.targetPeerId) {
            getWorkspaceHost()?.focusSession(stored.targetPeerId, sessionId);
          } else requestFocusSession(sessionId);
        }
      } catch (error) {
        clientLog('warn', 'PWA_NOTIFICATION_CLICK app-cache-failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        if (!disposed) setConnectionPriorityReady(true);
      }
    };

    const handleVisible = () => {
      if (document.visibilityState === 'visible') void consumeStoredTarget();
    };
    void consumeStoredTarget();
    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('pageshow', consumeStoredTarget);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('pageshow', consumeStoredTarget);
    };
  }, [requestFocusSession]);

  // 启动时解析 ?session=<id>（来自通知点击的 SW 导航），切换后清理 query。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const target = params.get('session');
    if (!target) return;
    clientLog('info', 'PWA_NOTIFICATION_CLICK app-url-received', {
      traceId: notificationTraceRef.current,
      targetSessionId: target,
      href: window.location.href,
      visibilityState: document.visibilityState,
    });
    const targetService = params.get('service');
    if (targetService && targetService !== savedConnection()?.targetPeerId) getWorkspaceHost()?.focusSession(targetService, target);
    else pendingFocusSessionRef.current = target;
    params.delete('service');
    params.delete('session');
    params.delete('_notifTrace');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  }, []);

  // 通知弹窗自检：SW openWindow 时带了 _notif=1 标记，检测是否已有其他实例在运行。
  // 有则把 session 切换委托给已有实例并自动关闭自身，避免用户看到重复窗口。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('_notif') !== '1') return;

    const sessionId = params.get('session');
    params.delete('_notif');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);

    if (window.parent !== window && getWorkspaceHost()) return;
    const channel = new BroadcastChannel('veymux:notif');
    let closed = false;

    const pongHandler = (e: MessageEvent) => {
      if (e.data?.type === 'veymux:notif-pong' && !closed) {
        closed = true;
        channel.close();
        window.close();
      }
    };
    channel.addEventListener('message', pongHandler);
    channel.postMessage({ type: 'veymux:notif-ping', sessionId, targetPeerId: params.get('service') });

    // 500ms 内无应答则视为唯一实例，正常处理（后续 ?session= effect 会接管）。
    const timeout = setTimeout(() => {
      if (!closed) channel.close();
    }, 500);

    return () => {
      clearTimeout(timeout);
      if (!closed) channel.close();
    };
  }, []);

  // 响应其他弹窗的 ping：告知对方本实例存在，并切到目标 session。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.parent !== window && getWorkspaceHost()) return;
    const channel = new BroadcastChannel('veymux:notif');

    const pingHandler = (e: MessageEvent) => {
      if (e.data?.type === 'veymux:notif-ping') {
        channel.postMessage({ type: 'veymux:notif-pong' });
        if (typeof e.data.sessionId === 'string') {
          if (typeof e.data.targetPeerId === 'string' && e.data.targetPeerId !== savedConnection()?.targetPeerId) getWorkspaceHost()?.focusSession(e.data.targetPeerId, e.data.sessionId);
          else requestFocusSession(e.data.sessionId);
        }
      }
    };
    channel.addEventListener('message', pingHandler);

    return () => channel.close();
  }, [requestFocusSession]);

  // 监听 SW 转发的「已有窗口」聚焦消息：点击通知时若 PWA 已开着，SW 走
  // postMessage 而非新开窗口，这里收到后切到目标 session。
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (data && data.type === 'veymux:focus-session' && typeof data.sessionId === 'string') {
        if (typeof data.targetPeerId === 'string' && data.targetPeerId !== savedConnection()?.targetPeerId) {
          if (getWorkspaceHost()?.focusSession(data.targetPeerId, data.sessionId)) event.ports[0]?.postMessage({ type: 'veymux:focus-session-ack' });
          return;
        }
        event.ports[0]?.postMessage({ type: 'veymux:focus-session-ack' });
        requestFocusSession(data.sessionId);
      } else if (data?.type === 'veymux:push-subscription-changed') {
        void syncPwaPushSubscription(true);
      } else if (data?.type === 'veymux:push-received') {
        // The SW now always shows the notification itself (iOS requires a
        // visible notification for every push or it revokes permission), so
        // there is nothing to re-show here. The message is kept so the app
        // could react in place later (state sync already flows over WS).
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [requestFocusSession]);

  useEffect(() => {
    const handler = (event: Event) => {
      const sessionId = (event as CustomEvent<string>).detail;
      if (typeof sessionId === 'string') requestFocusSession(sessionId);
    };
    window.addEventListener('veymux:focus-session', handler);
    return () => window.removeEventListener('veymux:focus-session', handler);
  }, [requestFocusSession]);

  useEffect(() => {
    const consume = () => {
      const sessionId = consumeWorkspaceSession(savedConnection()?.targetPeerId);
      if (sessionId) requestFocusSession(sessionId);
    };
    consume();
    window.addEventListener('veymux:workspace-session', consume);
    return () => window.removeEventListener('veymux:workspace-session', consume);
  }, [requestFocusSession]);

  // 会话列表变化时，补发尚未兑现的聚焦请求（目标 session 刚恢复出来）。
  useEffect(() => {
    const pending = pendingFocusSessionRef.current;
    if (!pending) return;
    const target = sessions.find((session) => (
      session.id === pending
      || terminalSessions.get(session.id)?.terminalSessionId === pending
    ));
    if (target) {
      pendingFocusSessionRef.current = null;
      if (notificationTraceRef.current) {
        clientLog('info', 'PWA_NOTIFICATION_CLICK app-pending-dispatch', {
          traceId: notificationTraceRef.current,
          requestedSessionId: pending,
          targetSessionId: target.id,
          activeSessionId,
        });
      }
      window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: target.id }));
    } else if (notificationTraceRef.current) {
      clientLog('info', 'PWA_NOTIFICATION_CLICK app-pending-unmatched', {
        traceId: notificationTraceRef.current,
        requestedSessionId: pending,
        activeSessionId,
        sessions: sessions.map((session) => ({
          id: session.id,
          terminalSessionId: terminalSessions.get(session.id)?.terminalSessionId ?? null,
        })),
      });
    }
  }, [activeSessionId, sessions, terminalSessions]);

  // 按 tab 顺序列出「需要我处理」的 session（waiting / 跑完待查看）。
  const attentionSessionIds = React.useMemo(() => {
    const ids: string[] = [];
    for (const s of sessions) {
      const ts = terminalSessions.get(s.id);
      if (ts?.agentStatus === 'waiting' || sessionNeedsReview(ts)) {
        ids.push(s.id);
      }
    }
    return ids;
  }, [sessions, terminalSessions]);

  // 一键轮转到下一个待处理 session：从当前 active 之后找第一个，环回到列表头。
  const handleJumpToNextAttention = useCallback(() => {
    if (attentionSessionIds.length === 0) return;
    // If current session needs review, clear it first — the bell click itself
    // is the user acknowledging they've seen the notification.
    if (activeSessionId) {
      useTerminalStore.getState().clearAgentNeedsReview(activeSessionId);
    }
    const fromIndex = activeSessionId ? sessions.findIndex((s) => s.id === activeSessionId) : -1;
    const next = attentionSessionIds.find((id) => sessions.findIndex((s) => s.id === id) > fromIndex)
      ?? attentionSessionIds[0];
    if (next) {
      switchToAttentionSession(next);
    }
  }, [attentionSessionIds, sessions, activeSessionId]);

  const handleJumpToPreviousAttention = useCallback(() => {
    if (attentionSessionIds.length === 0) return;
    if (activeSessionId) useTerminalStore.getState().clearAgentNeedsReview(activeSessionId);
    const fromIndex = activeSessionId ? sessions.findIndex((s) => s.id === activeSessionId) : sessions.length;
    const previous = [...attentionSessionIds].reverse()
      .find((id) => sessions.findIndex((s) => s.id === id) < fromIndex)
      ?? attentionSessionIds[attentionSessionIds.length - 1];
    if (previous) switchToAttentionSession(previous);
  }, [attentionSessionIds, sessions, activeSessionId]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      if (event.key === 'ArrowUp') handleJumpToPreviousAttention();
      else handleJumpToNextAttention();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleJumpToNextAttention, handleJumpToPreviousAttention]);

  const copyCwdToClipboard = useCallback(async (sessionId: string) => {
    const ts = useTerminalStore.getState().sessions.get(sessionId);
    const cwd = ts?.cwd;
    if (!cwd) return;
    try {
      if (!await writeClipboardText(cwd)) return;
      setTabCopiedHint(cwd);
      window.setTimeout(() => {
        setTabCopiedHint((current) => (current === cwd ? null : current));
      }, 1400);
    } catch {
      /* ignore */
    }
  }, []);

  const handleSessionDataUpdate = useCallback((data: {
    sessions: TerminalSessionInfo[];
    activeSessionId: string | null;
    splitWorkspaces: SplitWorkspaceSummary[];
  }) => {
    setSessions(data.sessions);
    setActiveSessionId(data.activeSessionId);
    setSplitWorkspaces(data.splitWorkspaces);
    useTerminalStore.getState().setActiveSessionId(data.activeSessionId);
  }, []);

  const handleInitialRecoveryRequired = useCallback(() => {
    setHasRestoredSessionChrome(true);
  }, []);

  const handleInitialViewportReady = useCallback(() => {
    setHasRestoredSessionChrome(true);
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('veymux:initial-viewport-presented'));
    });
  }, []);

  // Priority is a one-shot handoff. Once its target is the active session,
  // normal user selection becomes the source of truth for future reconnects.
  useEffect(() => {
    if (!connectionPrioritySessionId || !activeSessionId) return;
    const target = sessions.find((session) => (
      session.id === connectionPrioritySessionId
      || terminalSessions.get(session.id)?.terminalSessionId === connectionPrioritySessionId
    ));
    if (target?.id === activeSessionId) {
      setConnectionPrioritySessionId(null);
    }
  }, [activeSessionId, connectionPrioritySessionId, sessions, terminalSessions]);

  const quickSessionPendingRef = useRef(false);
  const [quickSessionPending, setQuickSessionPending] = useState(false);
  const dispatchNewSession = useCallback((overrides?: NewSessionRequestOptions) => {
    const quick = !overrides?.onResult;
    if (quick && quickSessionPendingRef.current) return;
    if (quick) { quickSessionPendingRef.current = true; setQuickSessionPending(true); }
    const mode = overrides?.mode ?? newSessionMode;
    const tmuxSessionName = mode === 'tmux'
      ? (overrides?.tmuxSessionName?.trim() || newSessionTmuxName.trim() || undefined)
      : undefined;
    // Inherit cwd from the currently active session
    const activeCwd = overrides?.cwd || (activeSessionId
      ? useTerminalStore.getState().sessions.get(activeSessionId)?.cwd
      : undefined);
    window.dispatchEvent(new CustomEvent('new-terminal-session', {
      detail: {
        mode,
        tmuxSessionName,
        cwd: activeCwd,
        command: overrides?.command,
        shouldActivate: overrides?.shouldActivate,
        onResult: overrides?.onResult ?? ((result: NewSessionCreationResult) => {
          quickSessionPendingRef.current = false;
          setQuickSessionPending(false);
          if (!result.ok) setAgentResumeNotice({ tone: 'error', message: t(sessionCreationErrorKey(result.error)) });
        }),
      },
    }));
  }, [newSessionMode, newSessionTmuxName, activeSessionId, t]);

  const refreshTmuxSessions = useCallback(async () => {
    setTmuxRefreshing(true);
    try {
      const status = await getTmuxStatus();
      setTmuxStatus(status);
      if (!status.available) {
        setTmuxSessions([]);
        return;
      }
      const list = await listTmuxSessions();
      setTmuxSessions(list);
    } catch {
      setTmuxStatus({ available: false, version: null, reason: 'tmux integration is unavailable with the current server build.' });
      setTmuxSessions([]);
    } finally {
      setTmuxRefreshing(false);
    }
  }, []);

  const closeRecoverableTmuxSession = useCallback(async (name: string) => {
    const { cleanedSessions } = await killTmuxSession(name);
    // Drop any frontend tabs that were attached to this tmux session.
    for (const backendId of cleanedSessions) {
      window.dispatchEvent(new CustomEvent('close-terminal-session-by-backend', { detail: backendId }));
    }
    await refreshTmuxSessions();
  }, [refreshTmuxSessions]);

  const handleKillTmuxSession = useCallback(async (name: string) => {
    setTmuxKillingName(name);
    setTmuxKillError(null);
    try {
      await closeRecoverableTmuxSession(name);
      setTmuxConfirmKillName(null);
    } catch (error) {
      setTmuxKillError(error instanceof Error ? error.message : 'Failed to kill tmux session');
    } finally {
      setTmuxKillingName(null);
    }
  }, [closeRecoverableTmuxSession]);

  // Clear attaching state when the tmux session becomes connected or after timeout
  useEffect(() => {
    if (!tmuxAttachingName) return;
    const attached = tmuxSessions.find(s => s.name === tmuxAttachingName && (s.connected || s.boundFrontendSessionId));
    if (attached) {
      setTmuxAttachingName(null);
      return;
    }
    const timer = setTimeout(() => setTmuxAttachingName(null), 10000);
    return () => clearTimeout(timer);
  }, [tmuxAttachingName, tmuxSessions]);

  const dispatchCloseSession = useCallback((detail: string | CloseSessionEventDetail) => {
    window.dispatchEvent(new CustomEvent('close-terminal-session', { detail }));
  }, []);

  const dispatchOpenSplitChooser = useCallback((sessionId?: string | null) => {
    const targetSessionId = sessionId ?? activeSessionId;
    if (!targetSessionId) return;
    window.dispatchEvent(new CustomEvent('open-terminal-split-chooser', { detail: targetSessionId }));
  }, [activeSessionId]);

  const dispatchSetSplitLayout = useCallback((sessionId: string, layout: SplitLayout) => {
    window.dispatchEvent(new CustomEvent('set-terminal-split-direction', { detail: { sessionId, layout } }));
  }, []);

  const dispatchReorderSplitWorkspace = useCallback((workspaceId: string, sessionIds: string[]) => {
    window.dispatchEvent(new CustomEvent('reorder-terminal-split-workspace', {
      detail: { workspaceId, sessionIds },
    }));
  }, []);

  const dispatchRenameSplitWorkspace = useCallback((workspaceId: string, name: string) => {
    window.dispatchEvent(new CustomEvent('rename-terminal-split-workspace', {
      detail: { workspaceId, name },
    }));
  }, []);

  const dispatchCombineSplitSessions = useCallback((primaryId: string, secondaryId: string) => {
    window.dispatchEvent(new CustomEvent('combine-terminal-split-sessions', {
      detail: { primaryId, secondaryId },
    }));
  }, []);

  const handleSidebarCloseSession = useCallback((
    sessionId: string,
    event?: Pick<React.MouseEvent, 'clientX' | 'clientY'>,
    options?: { skipConfirmation?: boolean },
  ) => {
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const terminalState = terminalSessions.get(sessionId);
    if (options?.skipConfirmation || !requiresSessionCloseConfirmation({
      mode: session.mode,
      activeProgram: terminalState?.activeProgram ?? null,
      promptState: terminalState?.promptState ?? null,
      shellNames: SHELL_NAMES,
    })) {
      dispatchCloseSession({
        sessionId,
        source: 'sidebar',
        closeMode: session.mode === 'tmux' ? 'destroy' : 'auto',
      });
      return;
    }
    setSidebarCloseAnchor(event ? { x: event.clientX, y: event.clientY } : null);
    beginSidebarCloseConfirmation(sessionId);
    setTmuxKillError(null);
  }, [sessions, terminalSessions, dispatchCloseSession, beginSidebarCloseConfirmation]);

  useEffect(() => {
    if (!desktopBridge) return;
    const handleNativeCommand = (event: Event) => {
      const command = (event as CustomEvent<string>).detail;
      if (command === 'new-session') {
        dispatchNewSession();
      } else if (command === 'close-session') {
        if (activeSessionId && !sidebarCloseChoiceSessionId) handleSidebarCloseSession(activeSessionId);
      } else if (command === 'previous-session' || command === 'next-session') {
        window.dispatchEvent(new CustomEvent('cycle-terminal-session', {
          detail: { direction: command === 'next-session' ? 'next' : 'prev' },
        }));
      } else if (command === 'toggle-left-sidebar') {
        handleToggleLeftSidebar();
      } else if (command === 'toggle-right-sidebar') {
        handleToggleRightSidebar();
      } else if (command === 'previous-attention') {
        handleJumpToPreviousAttention();
      } else if (command === 'next-attention') {
        handleJumpToNextAttention();
      }
    };
    window.addEventListener('veymux:native-command', handleNativeCommand);
    return () => window.removeEventListener('veymux:native-command', handleNativeCommand);
  }, [
    activeSessionId,
    sidebarCloseChoiceSessionId,
    desktopBridge,
    dispatchNewSession,
    handleSidebarCloseSession,
    handleToggleLeftSidebar,
    handleToggleRightSidebar,
    handleJumpToNextAttention,
    handleJumpToPreviousAttention,
  ]);

  const sidebarCloseChoiceSession = React.useMemo(
    () => sessions.find((s) => s.id === sidebarCloseChoiceSessionId) ?? null,
    [sessions, sidebarCloseChoiceSessionId],
  );
  const confirmSidebarCloseSession = useCallback(() => {
    if (!sidebarCloseChoiceSession || !isSidebarCloseIdentityCurrent()) {
      setSidebarCloseChoiceSessionId(null);
      setSidebarCloseAnchor(null);
      return;
    }
    dispatchCloseSession({
      sessionId: sidebarCloseChoiceSession.id,
      source: 'sidebar',
      closeMode: 'destroy',
    });
    setSidebarCloseChoiceSessionId(null);
    setSidebarCloseAnchor(null);
  }, [sidebarCloseChoiceSession, dispatchCloseSession, isSidebarCloseIdentityCurrent]);

  const sidebarCloseConfirmButton = React.useRef<HTMLButtonElement>(null);
  const cancelSidebarCloseSession = useCallback(() => {
    setSidebarCloseChoiceSessionId(null);
    setSidebarCloseAnchor(null);
    setTmuxKillError(null);
  }, []);

  React.useLayoutEffect(() => {
    if (!sidebarCloseChoiceSessionId) return;
    const validate = () => { if (!isSidebarCloseIdentityCurrent()) cancelSidebarCloseSession(); };
    const unauthorized = () => cancelSidebarCloseSession();
    validate();
    const unsubscribe = useTerminalStore.subscribe(validate);
    window.addEventListener(SECURE_STATE_EVENT, validate);
    window.addEventListener('auth:unauthorized', unauthorized);
    return () => {
      unsubscribe();
      window.removeEventListener(SECURE_STATE_EVENT, validate);
      window.removeEventListener('auth:unauthorized', unauthorized);
    };
  }, [sidebarCloseChoiceSessionId, terminalSessions, isSidebarCloseIdentityCurrent, cancelSidebarCloseSession]);

  const sidebarCloseChoiceDisplayName = React.useMemo(() => {
    if (!sidebarCloseChoiceSession) return '';
    const terminalState = terminalSessions.get(sidebarCloseChoiceSession.id);
    return getSessionDisplayLines(
      sidebarCloseChoiceSession,
      terminalState?.activeProgram ?? null,
      terminalState?.cwd ?? null,
      SHELL_NAMES,
      terminalState?.shellTitle ?? null,
      terminalState?.promptState ?? null,
    ).primary;
  }, [sidebarCloseChoiceSession, terminalSessions]);

  // Auto-refresh tmux sessions when drawer is open
  useEffect(() => {
    if (!isDrawerOpen) return;

    let cancelled = false;
    let pollingDisabled = false;
    let statusChecked = false;
    let tmuxAvailable = false;
    const fetchSessions = async () => {
      if (pollingDisabled || document.visibilityState === 'hidden') return;
      try {
        if (!statusChecked) {
          const status = await getTmuxStatus();
          statusChecked = true;
          tmuxAvailable = status.available;
          if (!cancelled) setTmuxStatus(status);
        }
        if (!tmuxAvailable) {
          if (!cancelled) setTmuxSessions([]);
          return;
        }
        const list = await listTmuxSessions();
        if (!cancelled) setTmuxSessions(list);
      } catch {
        pollingDisabled = true;
        if (!cancelled) {
          setTmuxStatus({ available: false, version: null, reason: 'tmux integration is unavailable with the current server build.' });
          setTmuxSessions([]);
        }
      }
    };

    void fetchSessions();
    const interval = setInterval(() => { void fetchSessions(); }, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isDrawerOpen]);

  const tmuxSessionGroups = React.useMemo(
    () => buildFolderGroups(
      tmuxSessions.map((session) => ({ ...session, id: session.name })),
      (session) => session.cwd ?? null,
      t('sidebar.ungrouped'),
    ),
    [tmuxSessions, t],
  );
  const recoverableTmuxSessions = React.useMemo(
    () => tmuxSessions
      .filter((session) => session.recoveryCandidate === true && !session.connected && !session.boundFrontendSessionId)
      .sort((a, b) => (b.lastActiveAt ?? b.createdAt ?? 0) - (a.lastActiveAt ?? a.createdAt ?? 0)),
    [tmuxSessions],
  );

  useEffect(() => {
    if (!sidebarLeftOpen && !(sidebarLeftPinned && isDesktopViewport)) return;
    void refreshTmuxSessions();
  }, [sidebarLeftOpen, sidebarLeftPinned, isDesktopViewport, sessions.length, refreshTmuxSessions]);

  // 单个 tab 的渲染（编辑态 input / 普通态 tab 外壳），flat 与 分组 两种布局共用。
  //  - showDir: 是否显示目录副行（分组时为 false，只显示程序名/主名）
  //  - dragHandleProps: flat 模式由 Draggable 注入；分组模式不传（禁用拖拽）
  const renderTabShell = (
    session: TerminalSessionInfo,
    showDir: boolean,
    dragHandleProps?: DraggableProvidedDragHandleProps | null,
    compact = false,
  ): React.ReactNode => {
    const isActive = session.id === activeSessionId;
    const isEditing = session.id === editingSessionId;
    const ts = terminalSessions.get(session.id);
    const fallbackDisplay = getSessionDisplayLines(
      session,
      ts?.activeProgram ?? null,
      ts?.cwd ?? null,
      SHELL_NAMES,
      ts?.shellTitle ?? null,
      ts?.promptState ?? null,
    );
    const displayName = sessionLabels.get(session.id)?.displayName ?? fallbackDisplay.primary;
    const displaySubName = sessionLabels.get(session.id)?.displaySubtitle ?? fallbackDisplay.secondary;
    const cwdLeaf = getCwdLeafName(ts?.cwd ?? null);
    const tabDirLabel = showDir
      ? (displaySubName ?? (cwdLeaf && cwdLeaf !== displayName ? cwdLeaf : null))
      : null;
    const git = ts?.gitStatus;
    const tooltip = `${ts?.cwd || session.name}${git ? `\n⎇ ${git.branch}  +${git.added} −${git.removed}` : ''}`;
    const tuiProgressActive = shouldShowTuiLoading(ts);
    const accentColor = ts?.agentStatus === 'working' || tuiProgressActive
      ? 'var(--success)'
      : (ts?.agentStatus === 'waiting' || sessionNeedsReview(ts))
        ? 'var(--warning)'
        : ts?.inCopyMode
          ? 'var(--tmux)'
          : null;

    // 内联重命名输入只在桌面端使用；移动端改用独立重命名卡片
    //（32px/12px 的内联输入在触屏上太小，且 <16px 字号会触发 iOS 聚焦缩放）。
    // 有 renamePopupAnchor 时走弹出卡片（从侧边栏右键触发），不用 tab 栏内联输入
    if (isEditing && isDesktopViewport && !renamePopupAnchor) {
      // 预填「当前显示名」：reset 只翻 customName 标志，旧自定义名会残留在
      // session.name 里，直接预填 name 会显示界面上看不到的旧名字。
      const nameSeed = session.customName ? session.name : displayName;
      const commitRename = (sessionId: string, value: string) => {
        const trimmed = value.trim();
        if (!trimmed) {
          resetSessionName(sessionId);
        } else if (trimmed !== nameSeed) {
          renameSession(sessionId, trimmed);
        }
        setEditingSessionId(null);
      };
      return (
        <input
          ref={(el) => { renameInputRef.current = el; }}
          type="text"
          defaultValue={nameSeed}
          className="h-8 shrink-0 rounded-md bg-surface-elevated px-2 text-[12px] leading-none text-foreground outline-none ring-1 ring-primary/50 sm:h-8 min-w-[5rem]"
          style={{ width: `${Math.max(nameSeed.length, 5)}ch` }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitRename(session.id, (e.target as HTMLInputElement).value);
            } else if (e.key === 'Escape') {
              setEditingSessionId(null);
            }
          }}
          onBlur={(e) => commitRename(session.id, e.target.value)}
        />
      );
    }

    return (
      <div
        data-session-tab-id={session.id}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openTabMenu(session.id, { x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(event) => {
          if (!(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
          event.preventDefault(); event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          openTabMenu(session.id, { x: rect.left, y: rect.bottom });
        }}
        {...bindTabLongPress(() => openTabMenu(session.id))}
        className={
          compact
            ? `group relative inline-flex h-5 shrink-0 items-center rounded-sm text-[11px] leading-none transition ${
                isActive
                  ? 'bg-surface-elevated text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-surface-elevated/40 hover:text-foreground'
              }`
            : `group relative inline-flex h-8 shrink-0 items-center rounded-md text-[12px] leading-none transition sm:h-8 ${
                isActive
                  ? 'bg-surface-elevated text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-surface-elevated/50 hover:text-foreground'
              }`
        }
        style={!compact && isActive && accentColor
          ? { boxShadow: `inset 2px 0 0 0 ${accentColor}` }
          : !compact && isActive
            ? { boxShadow: 'inset 2px 0 0 0 rgb(var(--primary-rgb, 99 102 241))' }
            : undefined}
        title={tooltip}
      >
        <button
          type="button"
          {...(dragHandleProps ?? {})}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => handleTabClick(session.id)}
          className={`inline-flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-left ${
            compact ? 'px-1' : 'py-1 pl-1 pr-1.5 sm:pl-1.5 sm:pr-2'
          } ${dragHandleProps ? 'cursor-grab active:cursor-grabbing' : ''}`}
          title={tooltip}
        >
          <span className="inline-flex min-w-0 items-center gap-1 overflow-hidden">
            <span className="inline-flex shrink-0 items-center">
              {renderTabIcon(session.mode, ts)}
              {ts?.agentResumeRecovered && (
                <RiHistoryLine
                  size={compact ? 9 : 10}
                  className="-ml-0.5 shrink-0 text-[color:var(--warning)]"
                  aria-label={t('tab.resumeAgentAvailable')}
                />
              )}
            </span>
            {tabDirLabel ? (
              <span className="flex min-w-0 flex-col justify-center leading-[0.82rem] sm:leading-[0.85rem]">
                <span className={`truncate text-[11px] sm:text-[12px] ${ts?.inCopyMode ? 'text-[color:var(--tmux)]' : ''}`}>{displayName}</span>
                <span className="truncate text-[9px] text-muted-foreground/80 sm:text-[9.5px]">
                  {tabDirLabel}
                </span>
              </span>
            ) : (
              <span className={`truncate text-[11px] sm:text-[12px] ${ts?.inCopyMode ? 'text-[color:var(--tmux)]' : ''}`}>{displayName}</span>
            )}
          </span>
        </button>
      </div>
    );
  };

  const renderMobileSessionDestroyTarget = () => (
    <Droppable
      droppableId={MOBILE_SESSION_DESTROY_DROPPABLE_ID}
      type="session"
      isDropDisabled={isDesktopViewport}
    >
      {(provided, snapshot) => {
        const highlighted = mobileDestroyTargetActive || snapshot.isDraggingOver;
        return (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className="pointer-events-none fixed left-1/2 top-[42%] z-toast flex h-32 w-32 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            role="status"
            aria-live="polite"
            aria-hidden={!mobileDraggedSessionId}
            data-mobile-session-destroy-target=""
            data-active={highlighted ? 'true' : 'false'}
          >
            <div className={`flex h-28 w-28 flex-col items-center justify-center gap-2 rounded-full border bg-surface-elevated/95 shadow-2xl backdrop-blur transition duration-200 ${
                mobileDraggedSessionId
                  ? highlighted
                    ? 'scale-110 border-destructive bg-destructive text-destructive-foreground opacity-100'
                    : 'scale-100 border-destructive/50 text-destructive opacity-100'
                  : 'scale-75 border-transparent opacity-0'
              }`}
            >
              <RiDeleteBinLine size={28} strokeWidth={1.8} />
              <span className="px-2 text-center text-[11px] font-semibold leading-tight">
                {highlighted ? t('tab.releaseToClose') : t('tab.dragToClose')}
              </span>
            </div>
            {provided.placeholder}
          </div>
        );
      }}
    </Droppable>
  );

  const showPinnedLeft = sidebarLeftPinned && isDesktopViewport;
  const showPinnedRight = sidebarRightPinned && isDesktopViewport;
  const effectiveRightSidebarWidth = clampPinnedRightSidebarWidth(
    sidebarRightWidth,
    viewportWidth,
    showPinnedLeft ? sidebarLeftWidth : 0,
  );
  const pinnedRightSidebarInset = showPinnedRight
    ? effectiveRightSidebarWidth + PINNED_SIDEBAR_SEPARATOR_WIDTH_PX
    : 0;

  // Mobile and pinned desktop chrome share the current Session presentation.
  const singleSessionHeader = showPinnedLeft || !isDesktopViewport;
  const headerActiveSession = singleSessionHeader
    ? sessions.find((s) => s.id === activeSessionId)
    : null;
  const headerActiveTs = headerActiveSession
    ? terminalSessions.get(headerActiveSession.id)
    : undefined;
  const headerDisplayName = headerActiveSession
    ? sessionLabels.get(headerActiveSession.id)?.displayName ?? getSessionDisplayLines(
        headerActiveSession,
        headerActiveTs?.activeProgram ?? null,
        headerActiveTs?.cwd ?? null,
        SHELL_NAMES,
        headerActiveTs?.shellTitle ?? null,
        headerActiveTs?.promptState ?? null,
      ).primary
    : '';
  const desktopSplitWorkspace = isDesktopViewport ? activeSplitWorkspace : null;
  const topBarAgentBg = singleSessionHeader && !desktopSplitWorkspace && headerActiveTs
    ? headerActiveTs.agentStatus === 'working'
      ? 'bg-gradient-to-r from-[rgb(var(--success-rgb)_/_0.08)] to-transparent'
      : headerActiveTs.agentStatus === 'waiting'
        ? 'bg-gradient-to-r from-[rgb(var(--warning-rgb)_/_0.14)] to-transparent'
        : sessionNeedsReview(headerActiveTs)
          ? 'bg-gradient-to-r from-[rgb(var(--warning-rgb)_/_0.08)] to-transparent'
          : headerActiveTs.inCopyMode
            ? 'bg-gradient-to-r from-[rgb(var(--tmux-rgb)_/_0.07)] to-transparent'
            : ''
    : '';

  const body = (
    <div className="w-full h-full flex flex-col app-chrome-bg text-foreground">
      <main className="relative min-h-0 flex-1 overflow-visible px-0 pb-0 pt-0">
        <CollaborationWorkspaceFrame rightInset={pinnedRightSidebarInset} workspace={persistentWorkspacesOpen ? <React.Suspense fallback={<div className="p-4 text-sm text-muted-foreground">正在打开工作空间…</div>}><PersistentWorkspaces activeSessionId={activeSessionId} onOpenSidebar={handleToggleLeftSidebar} leftSidebarVisible={sidebarLeftOpen || showPinnedLeft} /></React.Suspense> : todoWorkspaceOpen ? <React.Suspense fallback={<div className="absolute inset-0 flex items-center justify-center bg-[var(--chrome-bg)] text-sm text-muted-foreground">正在打开待办…</div>}><TodoWorkspace activeSessionId={activeSessionId} onOpenSidebar={handleToggleLeftSidebar} leftSidebarVisible={sidebarLeftOpen || showPinnedLeft} /></React.Suspense> : mainCollaborationGroup && <React.Suspense fallback={<div className="absolute inset-0 flex items-center justify-center bg-[var(--chrome-bg)] text-sm text-muted-foreground">正在打开协作工作区…</div>}><CollaborationMainWorkspace key={mainCollaborationGroup} groupId={mainCollaborationGroup} activeSessionId={activeSessionId} defaultSessionMode={newSessionMode} onOpenSidebar={handleToggleLeftSidebar} leftSidebarVisible={sidebarLeftOpen || showPinnedLeft} onToggleRightSidebar={handleToggleRightSidebar} rightSidebarOpen={sidebarRightOpen || showPinnedRight} /></React.Suspense>}>
          <div
            data-veymux-window-header="true"
            className={`${isDesktopViewport ? 'absolute inset-x-0 top-0 z-20' : 'relative'} shrink-0 items-center gap-1 app-chrome-bg px-1 sm:px-1.5 transition-colors duration-500 ${
              showPinnedLeft
                ? 'flex justify-end'
                : 'flex justify-between'
            } ${isDesktopViewport ? 'h-10' : 'h-11'} ${topBarAgentBg}`}
            style={{
              // Older desktop shells inject position: relative for this bar.
              // Keep it floating: each terminal slide already reserves its height.
              position: isDesktopViewport ? 'absolute' : undefined,
              marginRight: pinnedRightSidebarInset || undefined,
              display: desktopSplitWorkspace ? 'none' : undefined,
            }}
          >
            {!showPinnedLeft && <SidebarVisibilityButton side="left" expanded={sidebarLeftOpen} onClick={handleToggleLeftSidebar}
              className="relative h-8 w-8">
              <AgentCompactStatusOverlay
                runningCount={agentTabCounts.running}
                reviewCount={agentTabCounts.review}
                className="sm:hidden"
              />
            </SidebarVisibilityButton>}
            {singleSessionHeader ? (
              <SessionCurrentTitle
                sessionId={headerActiveSession?.id}
                name={headerDisplayName || t('sidebar.sessions')}
                mobile={!isDesktopViewport} copyMode={headerActiveTs?.inCopyMode}
                icon={headerActiveSession && renderTabIcon(headerActiveSession.mode, headerActiveTs)}
                quota={headerActiveTs?.agent?.slug === 'codex' && <CodexQuotaBadge compact={!isDesktopViewport} onOpen={() => setIsQuotaOpen(true)} />}
                status={headerActiveTs?.agentStatus === 'working' ? <span title={headerActiveTs.agentMessage ?? undefined}><RiLoaderCircle size={12} className="shrink-0 animate-spin text-[color:var(--success)]" /></span>
                  : headerActiveTs?.agentStatus === 'waiting' ? <span title={headerActiveTs.agentMessage ?? undefined}><RiCircleHelp size={12} className="shrink-0 animate-bounce-y text-[color:var(--warning)]" /></span>
                  : !headerActiveTs?.agentStatus && sessionNeedsReview(headerActiveTs) ? <span title={headerActiveTs?.agentMessage ?? undefined}><RiBellDot size={13} className="shrink-0 animate-pulse text-[color:var(--warning)]" /></span> : undefined}
                labelProps={headerActiveSession ? {
                  onContextMenu: event => { event.preventDefault(); openTabMenu(headerActiveSession.id, { x: event.clientX, y: event.clientY }); },
                  ...bindTabLongPress(() => openTabMenu(headerActiveSession.id)),
                } : undefined}
              />
            ) : groupByFolder ? (
            <DragDropContext onDragStart={handleSessionDragStart} onDragUpdate={handleSessionDragUpdate} onDragEnd={handleGroupedDragEnd}>
            {renderMobileSessionDestroyTarget()}
            <Droppable droppableId="groups" type="group" direction="horizontal">
              {(groupsProvided) => (
            <SessionTabStrip
              ref={groupsProvided.innerRef}
              {...groupsProvided.droppableProps}
              className="px-0.5 py-0.5"
              activeSessionId={activeSessionId} ready={connectionPriorityReady}
              onInitialPositioned={() => markStartupMilestone('active-tab-positioned')}
            >
              {tabGroups.map((group, groupIndex) => {
                let groupRunning = 0;
                let groupReview = 0;
                for (const s of group.sessions) {
                  const ts = terminalSessions.get(s.id);
                  if (ts?.agentStatus === 'working') groupRunning += 1;
                  if (ts?.agentStatus === 'waiting' || sessionNeedsReview(ts)) groupReview += 1;
                }
                const hasActive = group.sessions.some((s) => s.id === activeSessionId);
                const collapsed = collapsedGroups.has(group.key);
                // 「其他」组（无 cwd）永远被 buildFolderGroups 排到最后，禁止整组拖动。
                const groupDragDisabled = group.key === '';
                return (
                  <Draggable
                    key={group.key || '__ungrouped__'}
                    draggableId={`group-${group.key || '__ungrouped__'}`}
                    index={groupIndex}
                    isDragDisabled={groupDragDisabled}
                    disableInteractiveElementBlocking
                  >
                    {(groupDragProvided, groupSnapshot) => (
                  // 一个组 = 一个垂直胶囊：顶部目录名（点击折叠/展开 + 整组拖动手柄），下面是子 tab 行。
                  // 压缩间距，内容自然撑开高度。
                  <div
                    ref={groupDragProvided.innerRef}
                    {...groupDragProvided.draggableProps}
                    className={`flex w-fit shrink-0 flex-col justify-center gap-px rounded-md py-0.5 px-1 ring-1 transition-colors ${
                      groupSnapshot.isDragging
                        ? 'bg-surface-elevated ring-primary/30 shadow-lg opacity-90'
                        : hasActive
                          ? 'bg-primary/[0.06] ring-primary/20'
                          : 'bg-surface-2/40 ring-border/10'
                    }`}
                  >
                    {/* 组目录名：点击折叠/展开该组，长按/拖动整组重排。多 session 时 w-0 min-w-full
                        让目录名宽度跟随下方 tab 行；单 session 时去掉限制，让目录名自然撑宽胶囊，
                        避免短程序名导致长目录名被截断。 */}
                    <button
                      type="button"
                      {...(groupDragDisabled ? {} : groupDragProvided.dragHandleProps)}
                      onClick={() => toggleGroupCollapsed(group.key)}
                      className={`flex ${collapsed ? '' : group.sessions.length > 1 ? 'w-0 min-w-full' : ''} items-center gap-0.5 rounded text-[9px] font-semibold uppercase tracking-[0.08em] leading-none transition hover:bg-surface-elevated/40 ${
                        groupDragDisabled ? '' : 'cursor-grab active:cursor-grabbing'
                      } ${
                        hasActive ? 'text-primary/80' : 'text-muted-foreground/55'
                      }`}
                      title={group.key || group.label}
                    >
                      <RiChevronRightLine size={9} className={`shrink-0 opacity-70 transition-transform ${collapsed ? '' : 'rotate-90'}`} />
                      <span className="min-w-0 truncate">{group.label}</span>
                      {groupRunning > 0 && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--success)]" />}
                      {groupReview > 0 && <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)] ${groupRunning > 0 ? '' : 'ml-auto'}`} />}

                    </button>
                    {/* 展开时显示子 tab（组内可拖动排序）；折叠时显示 session 数，保持高度一致 */}
                    {collapsed ? (
                      <span className="flex h-5 items-center text-[10px] leading-none text-muted-foreground/50">{t('tab.sessionCount', { count: group.sessions.length })}</span>
                    ) : (
                      <Droppable droppableId={`group-sessions:${group.key}`} type="session" direction="horizontal">
                        {(sessionsProvided) => (
                          <div
                            ref={sessionsProvided.innerRef}
                            {...sessionsProvided.droppableProps}
                            className="flex items-center gap-px"
                          >
                            {group.sessions.map((session, sessionIndex) => (
                              <Draggable key={session.id} draggableId={session.id} index={sessionIndex} disableInteractiveElementBlocking>
                                {(sessionDragProvided, sessionSnapshot) => (
                                  <div
                                    ref={sessionDragProvided.innerRef}
                                    {...sessionDragProvided.draggableProps}
                                    className={`flex shrink-0 items-center ${sessionSnapshot.isDragging ? 'opacity-70' : ''}`}
                                  >
                                    {renderTabShell(session, false, sessionDragProvided.dragHandleProps, true)}
                                  </div>
                                )}
                              </Draggable>
                            ))}
                            {sessionsProvided.placeholder}
                          </div>
                        )}
                      </Droppable>
                    )}
                  </div>
                    )}
                  </Draggable>
                );
              })}
              {groupsProvided.placeholder}
              <button
                type="button"
                onClick={() => dispatchNewSession()}
                disabled={quickSessionPending}
                aria-busy={quickSessionPending}
                className="my-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground ring-1 ring-border/10 transition hover:bg-primary/15 hover:text-primary active:scale-95"
                aria-label={t('tab.new')}
                title={t('tab.new')}
              >
                <RiAddLine size={14} />
              </button>
            </SessionTabStrip>
              )}
            </Droppable>
            </DragDropContext>
            ) : (
            <DragDropContext onDragStart={handleSessionDragStart} onDragUpdate={handleSessionDragUpdate} onDragEnd={handleDragEnd}>
            {renderMobileSessionDestroyTarget()}
            <Droppable droppableId="tabs" type="session" direction="horizontal">
              {(provided) => (
            <SessionTabStrip
              ref={provided.innerRef}
              {...provided.droppableProps}
              activeSessionId={activeSessionId} ready={connectionPriorityReady}
              onInitialPositioned={() => markStartupMilestone('active-tab-positioned')}
            >
              {arrangedSessions.map((session, index) => {
                const isEditing = session.id === editingSessionId;
                if (isEditing) {
                  return (
                    <React.Fragment key={session.id}>
                      <Draggable draggableId={session.id} index={index} isDragDisabled>
                        {(provided) => (
                          <div
                            ref={provided.innerRef}
                            {...provided.draggableProps}
                            className="flex h-full items-center"
                          >
                            {renderTabShell(session, true)}
                          </div>
                        )}
                      </Draggable>
                    </React.Fragment>
                  );
                }
                return (
                  <React.Fragment key={session.id}>
                  <Draggable draggableId={session.id} index={index} disableInteractiveElementBlocking>
                    {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.draggableProps}
                      className={`flex h-full shrink-0 items-center ${snapshot.isDragging ? 'opacity-70' : ''}`}
                    >
                      {renderTabShell(session, true, provided.dragHandleProps)}
                    </div>
                    )}
                  </Draggable>
                  </React.Fragment>
                );
              })}
              <button
                type="button"
                onClick={() => dispatchNewSession()}
                disabled={quickSessionPending}
                aria-busy={quickSessionPending}
                className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted-foreground ring-1 ring-border/10 transition hover:bg-primary/15 hover:text-primary active:scale-95"
                aria-label={t('tab.new')}
                title={t('tab.new')}
              >
                <RiAddLine size={14} />
              </button>
              {provided.placeholder}
            </SessionTabStrip>
              )}
            </Droppable>
            </DragDropContext>
            )}
            <div className="flex shrink-0 items-center gap-1.5">
              {!showPinnedLeft && agentTabCounts.running > 0 && (
                <span className="hidden items-center gap-1 sm:inline-flex">
                <AgentCountBadge count={agentTabCounts.running} tone="running" title={t('agent.aiRunning')} />
                </span>
              )}
              {activeSessionId && <SessionModeSwitch sessionId={activeSessionId} share={false} />}
              {!showPinnedLeft && todosEnabled && <TodoNavigationButton placement="toolbar" onOpen={() => useCollaborationNavigation.getState().openTodos()} />}
              {isDesktopViewport && (
                <button
                  type="button"
                  onClick={() => { setCommandPaletteMode('commands'); setCommandPaletteOpen(true); }}
                  aria-label={t('commandPalette.open')}
                  title={`${t('commandPalette.open')} (${typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? '⌘P' : 'Ctrl+Shift+K'})`}
                  className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-muted-foreground transition hover:bg-surface-2 hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RiSearchLine size={14} />
                  <kbd className="hidden rounded border border-border/50 bg-surface-2 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground lg:inline">
                    {typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? '⌘P' : 'Ctrl⇧K'}
                  </kbd>
                </button>
              )}
              {!showPinnedRight && <SidebarVisibilityButton side="right" expanded={sidebarRightOpen} onClick={handleToggleRightSidebar}
                className="h-8 w-8" />}
            </div>
          </div>

          {showRecoveredAgentResume && activeResumeSession && activeResumeTs?.terminalSessionId && (
            <div
              className="flex shrink-0 items-center gap-2 border-b border-border/15 bg-surface/80 px-3 py-2 animate-fade-in sm:px-4"
              style={{ marginRight: pinnedRightSidebarInset || undefined }}
              role="status"
              data-testid="agent-resume-recovery-banner"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgb(var(--warning-rgb)_/_0.14)] text-[color:var(--warning)]">
                {!activeResumeAction?.error && (activeResumeAction?.status === 'submitting' || activeResumeAction?.status === 'waiting')
                  ? <RiLoaderCircle size={14} className="animate-spin" />
                  : <RiHistoryLine size={14} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-medium text-foreground">
                  {t('tab.resumeAgentRecoveredTitle', { agent: activeResumeTs.agent?.displayName ?? 'Agent' })}
                </div>
                <div className={`truncate text-[10px] sm:text-[11px] ${activeResumeAction?.error ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {activeResumeAction?.error
                    ?? (activeResumeAction?.status === 'submitting'
                      ? t('tab.resumeAgentSubmitting')
                      : activeResumeAction?.status === 'waiting'
                        ? t('tab.resumeAgentWaiting')
                        : t('tab.resumeAgentRecoveredHint'))}
                </div>
              </div>
              <button
                type="button"
                disabled={!activeResumeAction?.error && (activeResumeAction?.status === 'submitting' || activeResumeAction?.status === 'waiting')}
                onClick={() => void handleResumeAgent(activeResumeSession.id, activeResumeTs.terminalSessionId!)}
                className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground transition hover:opacity-90 active:scale-95 disabled:cursor-wait disabled:opacity-60 sm:text-[12px]"
              >
                {activeResumeAction?.error ? t('common.retry') : t('tab.resumeAgentNow')}
              </button>
              <button
                type="button"
                onClick={() => {
                  useTerminalStore.getState().setAgentResumeRecovered(activeResumeSession.id, false);
                  setAgentResumeAction((current) => current?.sessionId === activeResumeSession.id ? null : current);
                }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                aria-label={t('tab.resumeAgentLater')}
                title={t('tab.resumeAgentLater')}
              >
                <RiCloseLine size={13} />
              </button>
            </div>
          )}

          <div ref={terminalAreaRef} className="min-h-0 flex-1 flex overflow-hidden app-chrome-bg">
            <div className="min-h-0 flex-1 overflow-hidden">
              <MultiTerminalView
                terminalSettings={terminalSettings}
                colorTheme={colorTheme}
                toolbarPresets={toolbarPresets}
                onConfigureToolbar={target => { setToolbarConfigurationTarget(target); setSelectedToolbarPresetId(target.presetId); setIsToolbarPresetsOpen(true); }}
                showDebug={showDebug && isDesktopViewport}
                terminalFocusAvailable={terminalFocusAvailable}
                terminalReferenceAvailable={terminalReferenceAvailable}
                defaultSessionMode={newSessionMode}
                defaultTmuxSessionName={newSessionTmuxName}
                connectionPrioritySessionId={connectionPrioritySessionId}
                connectionPriorityReady={connectionPriorityReady}
                desktopRightSidebarEnabled={isDesktopViewport}
                onToggleRightSidebar={handleToggleRightSidebar}
                onToggleLeftSidebar={handleToggleLeftSidebar}
                leftSidebarOpen={sidebarLeftOpen}
                rightSidebarOpen={sidebarRightOpen}
                desktopFloatingTitle={isDesktopViewport}
                desktopLeftSidebarPinned={showPinnedLeft}
                desktopPinnedLeftSidebarWidth={showPinnedLeft ? sidebarLeftWidth : 0}
                desktopViewportWidth={viewportWidth}
                onSessionDataUpdate={handleSessionDataUpdate}
                onInitialViewportReady={handleInitialViewportReady}
                onInitialRecoveryRequired={handleInitialRecoveryRequired}
              />
            </div>
          </div>
        </CollaborationWorkspaceFrame>
      </main>

      {!mainCollaborationGroup && !todoWorkspaceOpen && !persistentWorkspacesOpen && <AgentFloatingSessionButtons
        reviewCount={agentTabCounts.review}
        runningSessions={runningSessionShortcuts}
        activeSessionId={activeSessionId}
        runningButtonEnabled={runningSessionButtonEnabled}
        attentionButtonEnabled={attentionButtonEnabled}
        isDesktopLayout={isDesktopViewport}
        containerElement={terminalAreaElement}
        occlusionInsets={{ right: pinnedRightSidebarInset }}
      />}

      {/* Settings modal (single page) */}
      <NewSessionShortcut
        onCreate={dispatchNewSession}
        disabled={!activeSessionId || isDrawerOpen || quickSessionPending || !!mainCollaborationGroup || todoWorkspaceOpen || persistentWorkspacesOpen}
        configureOpen={newSessionShortcutSettingsOpen}
        onConfigureClose={() => setNewSessionShortcutSettingsOpen(false)}
      />
      {isDrawerOpen && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-drawer-backdrop bg-[var(--app-backdrop)] backdrop-blur-sm animate-fade-in cursor-default"
            onClick={handleCloseSettings}
            aria-label={t('settings.closeSettings')}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-dialog-title"
            className="pointer-events-none fixed inset-0 z-drawer-panel flex items-stretch justify-center p-0 animate-fade-in sm:p-4 md:p-6"
          >
          <div
            className="pointer-events-auto flex h-full w-full max-w-5xl flex-col overflow-hidden bg-surface shadow-[0_28px_90px_var(--app-shadow-strong),0_14px_34px_var(--app-shadow-soft)] sm:max-h-[calc(100dvh-3rem)] sm:rounded-3xl sm:border sm:border-border/15"
            style={{ paddingTop: safeTopInset, paddingBottom: safeBottomInset }}
          >
            {/* Header — compact single row */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/15 px-4 py-3 sm:px-6 sm:py-4">
              <div className="min-w-0 flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-primary sm:h-9 sm:w-9">
                  <RiEqualizerLine size={15} />
                </span>
                <h2 id="settings-dialog-title" className="text-[15px] font-semibold text-foreground sm:text-[16px]">{t('settings.title')}</h2>
              </div>
              <button
                type="button"
                onClick={handleCloseSettings}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted-foreground transition hover:bg-destructive/20 hover:text-destructive"
                aria-label={t('common.close')}
              >
                <RiCloseLine size={16} />
              </button>
            </div>

            {/* Content */}
            <SettingsSections footer={
              <button
                type="button"
                onClick={async () => {
                  try {
                    await logout();
                  } catch {
                    // ignore — auth gate will handle 401
                  }
                  window.dispatchEvent(new CustomEvent('auth:unauthorized'));
                }}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-destructive/10 px-3 py-2.5 text-[13px] font-medium text-destructive transition hover:bg-destructive/20 active:scale-[0.98]"
              >
                <RiLogoutBoxRLine size={14} />
                {t('settings.signOut')}
              </button>
            }>
              <section aria-labelledby="settings-appearance-title" className="space-y-2">
                <h3 id="settings-appearance-title" className="px-1 text-[12px] font-semibold text-muted-foreground">{t('settings.appearanceSection')}</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {/* Font size */}
                  <div className="space-y-3 rounded-xl bg-surface-2 p-3 sm:col-span-2">
                    <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium text-foreground/90 w-14 shrink-0">{t('settings.font')}</span>
                    <button
                      type="button"
                      aria-label={`${t('settings.font')} −`}
                      onClick={() => updateTerminalSettings({ fontSize: Math.max(8, fontSize - 1) })}
                      className="h-11 w-11 shrink-0 rounded-lg bg-surface text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground active:scale-95"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min="8"
                      max="32"
                      value={fontSize}
                      onChange={(e) => updateTerminalSettings({ fontSize: parseInt(e.target.value, 10) })}
                      className="min-w-0 flex-1 accent-[var(--primary)]"
                      aria-label={t('settings.font')}
                    />
                    <button
                      type="button"
                      aria-label={`${t('settings.font')} +`}
                      onClick={() => updateTerminalSettings({ fontSize: Math.min(32, fontSize + 1) })}
                      className="h-11 w-11 shrink-0 rounded-lg bg-surface text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground active:scale-95"
                    >
                      +
                    </button>
                    <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{fontSize}px</span>
                    </div>
                    <div aria-hidden="true" className="overflow-hidden rounded-lg bg-[var(--chrome-bg)] px-4 py-3 font-mono leading-relaxed" style={{ fontSize }}><span className="text-primary">➜</span> <span className="text-foreground">veymux</span><span className="ml-2 inline-block h-[1em] w-[0.5em] translate-y-0.5 bg-primary align-baseline" /></div>
                  </div>

                  {/* Preferences stay saved, but only the selected browser/fallback exposes them. */}
                  <details data-terminal-renderer-controls="browser-fallback" className="rounded-xl border border-border/20 px-3 py-1 sm:col-span-2">
                    <summary className="cursor-pointer py-3 text-xs text-muted-foreground">{t('settings.render')}<span className="ml-2 text-foreground">{rendererMode === 'auto' ? t('settings.auto') : rendererMode === 'webgl' ? t('settings.webgl') : t('settings.canvas')}</span></summary>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-foreground/90 w-14 shrink-0">{t('settings.render')}</span>
                      <div className="flex flex-1 items-center gap-1 rounded-md bg-surface p-0.5">
                        {(['auto', 'webgl', 'canvas'] as TerminalRendererMode[]).map((mode) => {
                          const selected = rendererMode === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateTerminalSettings({ rendererMode: mode })}
                              className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                                selected ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-surface-elevated'
                              }`}
                            >
                              {mode === 'auto' ? t('settings.auto') : mode === 'webgl' ? t('settings.webgl') : t('settings.canvas')}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </details>

                  {/* Theme */}
                  <div className="space-y-1.5 rounded-xl bg-surface-2 px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-foreground/90 w-14 shrink-0">{t('settings.theme')}</span>
                      <div className="flex flex-1 items-center gap-1 rounded-md bg-surface p-0.5">
                        {([
                          ['dark', RiMoonLine, t('settings.darkTheme')],
                          ['light', RiSunLine, t('settings.lightTheme')],
                        ] as const).map(([theme, Icon, label]) => {
                          const selected = colorTheme === theme;
                          return (
                            <button
                              key={theme}
                              type="button"
                              onClick={() => setColorTheme(theme)}
                              className={`flex flex-1 items-center justify-center gap-1 min-h-11 rounded-lg border px-2 py-2 text-xs font-medium transition ${
                                selected ? 'border-primary bg-surface-2 text-primary' : 'border-transparent text-muted-foreground hover:bg-surface-elevated'
                              }`}
                            >
                              <Icon size={12} />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Language switcher */}
                  <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-2">
                    <span className="text-[12px] font-medium text-foreground/90 w-14 shrink-0">{t('settings.language')}</span>
                    <div className="flex flex-1 items-center gap-1 rounded-md bg-surface p-0.5">
                      {([
                        { code: 'en' as const, label: 'English' },
                        { code: 'zh' as const, label: '中文' },
                      ]).map((opt) => {
                        const selected = locale === opt.code;
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            onClick={() => setLocale(opt.code)}
                            className={`flex-1 min-h-11 rounded-lg border px-2 py-2 text-xs font-medium transition ${
                              selected
                                ? 'border-primary bg-surface-2 text-primary'
                                : 'border-transparent text-muted-foreground hover:bg-surface-elevated'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                </div>
                <WorkspaceRetentionSettings />
              </section>

              <section aria-labelledby="settings-controls-title" className="space-y-2">
                <h3 id="settings-controls-title" className="px-1 text-[12px] font-semibold text-muted-foreground">{t('settings.controlsSection')}</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button type="button" onClick={() => setNewSessionShortcutSettingsOpen(true)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2 text-left text-[12px] hover:bg-surface-elevated">
                    <span className="font-medium">{locale === 'zh' ? 'Command+D 新建会话' : 'Command+D new session'}</span>
                    <span className="shrink-0 text-primary">{locale === 'zh' ? '配置' : 'Configure'}</span>
                  </button>

                  {/* Toggles row */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDebug(!showDebug)}
                      role="switch"
                      aria-checked={showDebug}
                      className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] transition ${
                        showDebug ? 'bg-primary/15 text-primary' : 'bg-surface-2 text-foreground hover:bg-surface-elevated'
                      }`}
                    >
                      <span className="font-medium">{t('settings.debug')}</span>
                      <Switch checked={showDebug} size="sm" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const newValue = !preventSleep;
                        setPreventSleep(newValue);
                        try {
                          const result = await updateSettings({ preventSleep: newValue });
                          setPreventSleep(result.preventSleep);
                          setNetworkAvailable(result.networkAvailable);
                          setLocalAccess(result.localAccess);
                          writeCache(SETTINGS_CACHE_KEY, {
                            preventSleep: result.preventSleep,
                            networkAvailable: result.networkAvailable,
                            localAccess: result.localAccess,
                          });
                        } catch {
                          setPreventSleep(!newValue);
                        }
                      }}
                      role="switch"
                      aria-checked={preventSleep}
                      className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] transition ${
                        preventSleep ? 'bg-[rgb(var(--success-rgb)_/_0.15)] text-[color:var(--success)]' : 'bg-surface-2 text-foreground hover:bg-surface-elevated'
                      }`}
                      title={!networkAvailable && preventSleep ? t('settings.noSleepUnavailable') : undefined}
                    >
                      <span className="font-medium truncate">{t('settings.noSleep')}</span>
                      <Switch checked={preventSleep} size="sm" />
                    </button>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={runningSessionButtonEnabled}
                    aria-label={t('sidebar.runningSessionButton')}
                    onClick={() => void handleRunningSessionButtonEnabledChange(!runningSessionButtonEnabled)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <RiPlayLine size={14} className={runningSessionButtonEnabled ? 'shrink-0 text-[color:var(--success)]' : 'shrink-0 text-muted-foreground'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">{t('sidebar.runningSessionButton')}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{t('sidebar.runningSessionButtonHint')}</span>
                    </span>
                    <Switch checked={runningSessionButtonEnabled} size="sm" />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={attentionButtonEnabled}
                    aria-label={t('sidebar.attentionButton')}
                    onClick={() => void handleAttentionButtonEnabledChange(!attentionButtonEnabled)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <RiBellDot size={14} className={attentionButtonEnabled ? 'shrink-0 text-[color:var(--warning)]' : 'shrink-0 text-muted-foreground'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">{t('sidebar.attentionButton')}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{t('sidebar.attentionButtonHint')}</span>
                    </span>
                    <Switch checked={attentionButtonEnabled} size="sm" />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={workspacesEnabled}
                    aria-label={t('sidebar.workspacesFeature')}
                    onClick={() => void handleWorkspacesEnabledChange(!workspacesEnabled)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <RiWorkflowLine size={14} className={workspacesEnabled ? 'shrink-0 text-primary' : 'shrink-0 text-muted-foreground'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">{t('sidebar.workspacesFeature')}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{t('sidebar.workspacesFeatureHint')}</span>
                    </span>
                    <Switch checked={workspacesEnabled} size="sm" />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={todosEnabled}
                    aria-label={t('sidebar.todosFeature')}
                    onClick={() => void handleTodosEnabledChange(!todosEnabled)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <RiListTodoLine size={14} className={todosEnabled ? 'shrink-0 text-primary' : 'shrink-0 text-muted-foreground'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">{t('sidebar.todosFeature')}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">{t('sidebar.todosFeatureHint')}</span>
                    </span>
                    <Switch checked={todosEnabled} size="sm" />
                  </button>
                  {/* Notifications */}
                  <button
                    type="button"
                    onClick={() => setIsNotificationsOpen(true)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <RiBellLine size={14} className={pwaNotificationsEnabled ? 'shrink-0 text-primary' : 'shrink-0 text-muted-foreground'} />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">{t('settings.notifications')}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {pwaNotificationsEnabled
                            ? (pwaAiNotificationsEnabled && pwaExitNotificationsEnabled
                              ? t('settings.notificationsBothOnSummary')
                              : pwaAiNotificationsEnabled
                                ? t('settings.notificationsAiOnSummary')
                                : pwaExitNotificationsEnabled
                                  ? t('settings.notificationsExitOnSummary')
                                  : t('settings.notificationsNoEventsSummary'))
                            : t('settings.notificationsOffSummary')}
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>{pwaNotificationsEnabled ? t('common.on') : t('common.off')}</span>
                      <RiChevronRightLine size={14} className="shrink-0 text-muted-foreground" />
                    </span>
                  </button>

                  <button type="button" onClick={() => setIsLocalAccessOpen(true)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left transition hover:bg-surface-elevated">
                    <span className="flex min-w-0 items-center gap-2">
                      <RiLinkLine size={14} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0">
                        <span className="block text-[12px] font-medium text-foreground/90">{t('settings.localAccess')}</span>
                        <span className="mt-0.5 block text-[10px] text-muted-foreground">{t('settings.localAccessHint')}</span>
                      </span>
                    </span>
                    <RiChevronRightLine size={14} className="shrink-0 text-muted-foreground" />
                  </button>
                  {/* Toolbar presets */}
                  <button
                    type="button"
                    onClick={() => { setToolbarConfigurationTarget(undefined); setIsToolbarPresetsOpen(true); }}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <RiKeyboardLine size={14} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0">
                      <span className="block font-medium text-foreground">{t('settings.keyboardToolbar')}</span>
                      <span className="block text-[10px] text-muted-foreground">{t('toolbarPresets.entryHint')}</span>
                    </span>
                    </span>
                    <RiChevronRightLine size={14} className="shrink-0 text-muted-foreground" />
                  </button>

                  {/* Agent detection */}
                  <button
                    type="button"
                    onClick={() => setIsAgentRulesOpen(true)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[12px] transition hover:bg-surface-elevated"
                  >
                    <span className="flex items-center gap-2">
                      <RiBotLine size={14} className="shrink-0 text-muted-foreground" />
                      <span className="font-medium text-foreground">{t('settings.aiAgentDetection')}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>hooks</span>
                      <RiChevronRightLine size={14} className="shrink-0 text-muted-foreground" />
                    </span>
                  </button>

                </div>
              </section>

              <section aria-labelledby="settings-service-title" className="space-y-2">
                <h3 id="settings-service-title" className="px-1 text-[12px] font-semibold text-muted-foreground">{t('settings.serviceSection')}</h3>
                <React.Suspense fallback={null}>
                <VeymuxUpdateSettings
                  state={veymuxUpdateState}
                  pending={updateActionPending}
                  updateContext={serviceUpdateContext}
                  updateProgress={serviceUpdateProgress || updateActionError}
                  onCheck={() => void handleRetryUpdate()}
                  onConfirmRestart={() => void handleConfirmUpdateRestart()}
                  desktopState={desktopUpdateSupported ? desktopUpdateState : undefined}
                  desktopPending={desktopUpdatePending}
                  onCheckDesktop={desktopUpdateSupported ? () => void handleCheckDesktopUpdate() : undefined}
                  onInstallDesktop={() => void handleInstallDesktopUpdate()}
                  desktopSnapshot={desktopSnapshot}
                  desktopActions={desktopBridge ? (
                    <>
                      <div className="grid grid-cols-1 gap-px border-t border-border/10 bg-border/10 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => void desktopBridge.showConnectionCenter()}
                          className="flex items-center gap-2 bg-surface-2 px-3 py-2.5 text-left text-[11px] text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground"
                        >
                          <RiLinkLine size={13} className="shrink-0 text-primary" />
                          {t('settings.desktopSwitchService')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDesktopActionMessage(null);
                            void desktopBridge.revealDataDirectory()
                              .catch((error) => setDesktopActionMessage(error instanceof Error ? error.message : String(error)));
                          }}
                          className="flex items-center gap-2 bg-surface-2 px-3 py-2.5 text-left text-[11px] text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground"
                        >
                          <RiFolderOpenLine size={13} className="shrink-0 text-primary" />
                          {t('settings.desktopOpenDataDirectory')}
                        </button>
                      </div>
                      {desktopActionMessage && (
                        <div className="border-t border-border/10 px-3 py-2 text-[10px] text-muted-foreground">
                          {desktopActionMessage}
                        </div>
                      )}
                    </>
                  ) : undefined}
                />

                <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
                  <ConnectionQualitySettings backendSessionId={activeSessionId ? terminalSessions.get(activeSessionId)?.terminalSessionId ?? null : null} />

                  <ServerHealthSettings
                    state={serverHealthState}
                    onDismiss={() => void handleDismissServerHealth()}
                  />

                </div>
                </React.Suspense>

                {/* Tmux server (only when available or has sessions) */}
                {(tmuxStatus.available || tmuxSessions.length > 0) && (
                  <details className="group rounded-xl bg-surface-2 [&[open]]:bg-surface-2">
                    <summary className="flex min-h-11 cursor-pointer items-center justify-between rounded-xl px-3 py-1.5 text-[12px] hover:bg-surface-elevated">
                      <span className="flex items-center gap-2">
                        <span className={`inline-flex h-2 w-2 rounded-full ${tmuxStatus.available ? 'bg-primary' : 'bg-destructive'}`} />
                        <span className="font-medium">{t('settings.tmuxServer')}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {tmuxStatus.available
                            ? t('settings.sessions', { n: tmuxSessions.length })
                            : t('settings.tmuxUnavailable')}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); void refreshTmuxSessions(); }}
                        disabled={tmuxRefreshing}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground disabled:opacity-50"
                        aria-label={t('settings.refresh')}
                      >
                        <RiRefreshLine size={12} className={tmuxRefreshing ? 'animate-spin' : ''} />
                      </button>
                    </summary>
                    <div className="px-2 pb-2">
                      {!tmuxStatus.available ? (
                        <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
                          {tmuxStatus.reason || t('settings.installTmuxHint')}
                        </p>
                      ) : tmuxSessions.length === 0 ? (
                        <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
                          {t('settings.noTmuxSessions')}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {tmuxSessionGroups.map((group) => (
                            <div key={group.key || '__ungrouped_tmux__'} className="space-y-1">
                              <div className="flex min-w-0 items-center gap-2 px-1.5 py-1 text-[10px] text-muted-foreground">
                                <RiFolderLine size={11} className="shrink-0 text-muted-foreground/70" />
                                <span className="shrink-0 font-medium text-foreground/75">{group.label}</span>
                                <span className="shrink-0 text-muted-foreground/70">{t('settings.sessions', { n: group.sessions.length })}</span>
                                {group.key && (
                                  <span className="min-w-0 truncate text-muted-foreground/60">{group.key}</span>
                                )}
                              </div>
                              {group.sessions.map((tmux) => {
                            const boundFrontendSessionId = tmux.boundFrontendSessionId ?? null;
                            const connected = Boolean(tmux.connected || boundFrontendSessionId);
                            const existingSession = boundFrontendSessionId
                              ? sessions.find((session) => session.id === boundFrontendSessionId) ?? null
                              : null;
                            const friendlyTitle = tmux.friendlyName?.trim() || null;
                            const labelTitle = tmux.label && tmux.label !== tmux.name ? tmux.label : null;
                            const title = friendlyTitle || labelTitle || tmux.name;
                            const subtitle = friendlyTitle || labelTitle ? `tmux:${tmux.name}` : null;
                            const veymuxClientLabel = tmux.clientCount && tmux.clientCount > 0
                              ? (locale === 'zh' ? `网页连接 ${tmux.clientCount}` : `Web clients ${tmux.clientCount}`)
                              : null;
                            const nativeTmuxClientLabel = tmux.attached > 0
                              ? (locale === 'zh' ? `原生 tmux ${tmux.attached}` : `Native tmux ${tmux.attached}`)
                              : null;
                            const subtitleParts = [
                              subtitle,
                              connected ? (tmux.restorable ? t('settings.restorable') : t('settings.attached')) : null,
                              veymuxClientLabel,
                              nativeTmuxClientLabel,
                            ].filter((part): part is string => Boolean(part));
                            const metaParts = [
                              t('settings.windows', { n: tmux.windows }),
                              tmux.createdAt ? new Date(tmux.createdAt).toLocaleDateString() : null,
                            ].filter((part): part is string => Boolean(part));
                            const confirming = tmuxConfirmKillName === tmux.name;
                            const killing = tmuxKillingName === tmux.name;
                            const attaching = tmuxAttachingName === tmux.name;
                            return (
                              <div
                                key={tmux.name}
                                className={`flex items-start gap-2 rounded-lg px-2.5 py-2 ${
                                  confirming ? 'bg-destructive/10 ring-1 ring-destructive/40' : 'bg-surface'
                                }`}
                              >
                                <RiLayoutGridLine size={13} className={connected ? 'mt-0.5 shrink-0 text-primary' : 'mt-0.5 shrink-0 text-muted-foreground'} />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <div className="truncate text-[12px] font-semibold text-foreground">{title}</div>
                                    {tmux.friendlyName && (
                                      <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-medium text-primary">
                                        {locale === 'zh' ? '自定义' : 'custom'}
                                      </span>
                                    )}
                                  </div>
                                  {subtitleParts.length > 0 && (
                                    <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                                      {subtitleParts.map((part) => (
                                        <span key={part} className="max-w-full truncate">{part}</span>
                                      ))}
                                    </div>
                                  )}
                                  {(tmux.program || tmux.cwd) && (
                                    <div className="grid min-w-0 gap-0.5 text-[10px] text-muted-foreground">
                                      {tmux.program && (
                                        <div className="flex min-w-0 items-center gap-1">
                                          <RiHashLine size={10} className="shrink-0 text-muted-foreground/70" />
                                          <span className="truncate text-foreground/75">{tmux.program}</span>
                                        </div>
                                      )}
                                      {tmux.cwd && (
                                        <div className="flex min-w-0 items-center gap-1">
                                          <RiFolderLine size={10} className="shrink-0 text-muted-foreground/70" />
                                          <span className="truncate">{tmux.cwd}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                  <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground/80">
                                    {metaParts.map((part) => (
                                      <span key={part} className="inline-flex items-center gap-1">
                                        <RiClockLine size={10} className="shrink-0 text-muted-foreground/60" />
                                        {part}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                                {!confirming ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (existingSession) {
                                          handleTabClick(existingSession.id);
                                        } else {
                                          setTmuxAttachingName(tmux.name);
                                          dispatchNewSession({ mode: 'tmux', tmuxSessionName: tmux.name });
                                        }
                                      }}
                                      disabled={attaching}
                                      className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                                        connected
                                          ? 'bg-surface text-foreground hover:bg-surface-elevated'
                                          : attaching
                                            ? 'bg-primary/10 text-primary'
                                            : 'bg-primary/15 text-primary hover:bg-primary/25'
                                      }`}
                                    >
                                      {attaching ? <><RiLoaderLine size={10} className="animate-spin" />{t('settings.attaching')}</> : connected ? t('settings.attached') : t('settings.attach')}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={killing}
                                      onClick={() => { setTmuxKillError(null); setTmuxConfirmKillName(tmux.name); }}
                                      className="shrink-0 inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-destructive/15 hover:text-destructive"
                                      aria-label={`Kill tmux session ${tmux.name}`}
                                    >
                                      <RiDeleteBinLine size={12} />
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      disabled={killing}
                                      onClick={() => void handleKillTmuxSession(tmux.name)}
                                      className="shrink-0 rounded-full bg-destructive/90 px-2.5 py-1 text-[11px] font-medium text-destructive-foreground transition hover:bg-destructive disabled:opacity-50"
                                    >
                                      {killing ? '…' : t('settings.destroy')}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={killing}
                                      onClick={() => { setTmuxConfirmKillName(null); setTmuxKillError(null); }}
                                      className="shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:bg-surface-elevated"
                                    >
                                      {t('common.cancel')}
                                    </button>
                                  </>
                                )}
                              </div>
                            );
                              })}
                            </div>
                          ))}
                          {tmuxKillError && (
                            <p className="px-2 text-[11px] text-destructive">{tmuxKillError}</p>
                          )}
                        </div>
                      )}
                    </div>
                  </details>
                )}

              </section>
            </SettingsSections>
          </div>
          </div>
        </>
      )}

      {/* Destructive confirmation for tmux sessions */}
      {sidebarCloseChoiceSession && (
        <>
          <SessionCloseConfirmationKeyboard
            sessionId={sidebarCloseChoiceSession.id}
            confirmButton={sidebarCloseConfirmButton}
            onConfirm={confirmSidebarCloseSession}
            onCancel={cancelSidebarCloseSession}
            isCurrent={isSidebarCloseIdentityCurrent}
          />
          <button
            type="button"
            className="fixed inset-0 z-menu-backdrop bg-[var(--app-backdrop-soft)] backdrop-blur-sm cursor-default animate-fade-in"
            onClick={() => {
              setSidebarCloseChoiceSessionId(null);
              setSidebarCloseAnchor(null);
              setTmuxKillError(null);
            }}
            aria-label={t('common.close')}
          />
          <div
            className={`fixed z-menu-panel rounded-2xl bg-surface-elevated border border-border/15 shadow-[0_18px_48px_var(--app-shadow-soft)] animate-fade-in ${
              sidebarCloseAnchor && isDesktopViewport
                ? ''
                : 'inset-x-3 bottom-6 mx-auto max-w-sm sm:bottom-auto sm:top-[15%]'
            }`}
            style={sidebarCloseAnchor && isDesktopViewport
              ? { ...getDesktopTabMenuPosition(sidebarCloseAnchor), paddingBottom: safeBottomInset }
              : { paddingBottom: safeBottomInset }
            }
          >
            <div className="border-b border-border/15 px-4 py-3">
              <div className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{t('tab.closeChooserTitle')}</div>
              <div className="mt-0.5 truncate text-[14px] font-medium text-foreground">{sidebarCloseChoiceDisplayName}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground/80">{t('tab.closeChooserDescription')}</div>
            </div>
            <div className="flex flex-col py-1">
              <button
                type="button"
                ref={sidebarCloseConfirmButton}
                onClick={confirmSidebarCloseSession}
                className="flex items-center gap-3 px-4 py-3 text-left text-[13px] text-destructive transition hover:bg-destructive/10"
              >
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                  <RiDeleteBinLine size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t('tab.confirmDestroySession')}</span>
                  <span className="block text-[11px] text-muted-foreground">{t('tab.destroySessionHint')}</span>
                </span>
              </button>
              {tmuxKillError && (
                <p className="px-4 py-2 text-[11px] text-destructive">{tmuxKillError}</p>
              )}
            </div>
            <div className="border-t border-border/15 px-3 py-2">
              <button
                type="button"
                onClick={() => {
                  setSidebarCloseChoiceSessionId(null);
                  setSidebarCloseAnchor(null);
                  setTmuxKillError(null);
                }}
                className="w-full rounded-full bg-surface-2 px-3 py-2 text-[12px] font-medium text-muted-foreground transition hover:bg-surface hover:text-foreground"
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Tab actions menu */}
      {tabMenuSessionId && (() => {
        const menuSession = sessions.find((s) => s.id === tabMenuSessionId);
        if (!menuSession) return null;
        const ts = terminalSessions.get(menuSession.id);
        const { primary: menuName } = getSessionDisplayLines(
          menuSession,
          ts?.activeProgram ?? null,
          ts?.cwd ?? null,
          SHELL_NAMES,
        );
        const isDesktopTabMenu = isDesktopViewport;
        const menuPanelStyle = isDesktopTabMenu
          ? getDesktopTabMenuPosition(tabMenuAnchor)
          : { paddingBottom: safeBottomInset, maxHeight: 'calc(100dvh - 3rem)' };
        const menuPanelClassName = isDesktopTabMenu
          ? 'fixed z-menu-panel overflow-y-auto overflow-x-hidden rounded-lg bg-surface-elevated border border-border/15 shadow-[0_18px_48px_var(--app-shadow-soft)] animate-fade-in'
          : 'fixed inset-x-3 bottom-6 z-menu-panel mx-auto flex max-w-sm flex-col overflow-hidden rounded-2xl bg-surface-elevated border border-border/15 shadow-[0_18px_48px_var(--app-shadow-soft)] animate-fade-in';
        const menuHeaderClassName = isDesktopTabMenu
          ? 'border-b border-border/15 px-3 py-2'
          : 'border-b border-border/15 px-4 py-3';
        const menuItemClassName = isDesktopTabMenu
          ? 'flex min-h-8 items-center gap-2 px-3 py-1 text-left text-[12px] transition'
          : 'flex items-center gap-3 px-4 py-3 text-left text-[13px] transition';
        const menuIconClassName = isDesktopTabMenu
          ? 'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded'
          : 'inline-flex h-7 w-7 items-center justify-center rounded-full';
        return (
          <>
            <button
              type="button"
              className={`fixed inset-0 z-menu-backdrop cursor-default animate-fade-in ${
                isDesktopTabMenu ? 'bg-transparent' : 'bg-[var(--app-backdrop-soft)] backdrop-blur-sm'
              }`}
              onClick={closeTabMenu}
              aria-label={t('tab.closeMenu')}
            />
            <div
              ref={tabMenuPanelRef}
              role="dialog"
              aria-modal="true"
              aria-label={`${t('tab.session')}: ${menuName}`}
              tabIndex={-1}
              className={menuPanelClassName}
              style={menuPanelStyle}
            >
              <div className={`${menuHeaderClassName} shrink-0`}>
                {!isDesktopTabMenu && <div className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{t('tab.session')}</div>}
                <div className={`truncate font-medium text-foreground ${isDesktopTabMenu ? 'text-[12px]' : 'mt-0.5 text-[14px]'}`}>{menuName}</div>
                {ts?.cwd && (
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground/80">{ts.cwd}</div>
                )}
              </div>
              <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain py-1">
                <SessionViewActions sessionId={menuSession.id} compact={isDesktopTabMenu} onDone={closeTabMenu} onInsertTodoPrompt={todosEnabled ? () => void insertTodoGuidance(menuSession.id) : undefined} />
                <button
                  type="button"
                  onClick={() => {
                    // 从右键菜单触发的重命名：记录菜单位置，稍后在附近弹出重命名卡片
                    //（而不是跳到顶部 tab 栏内联输入，从侧边栏触发时用户视线不在那）
                    const savedAnchor = tabMenuAnchor;
                    closeTabMenu();
                    setRenamePopupAnchor(savedAnchor);
                    setEditingSessionId(menuSession.id);
                  }}
                  className={`${menuItemClassName} text-foreground hover:bg-surface-2`}
                >
                  <span className={`${menuIconClassName} bg-primary/15 text-primary`}>
                    <RiPencilLine size={14} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t('tab.rename')}</span>
                    {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.renameHint')}</span>}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!ts?.cwd}
                  onClick={() => {
                    void copyCwdToClipboard(menuSession.id);
                    closeTabMenu();
                  }}
                  className={`${menuItemClassName} ${
                    ts?.cwd
                      ? 'text-foreground hover:bg-surface-2'
                      : 'text-muted-foreground/50 cursor-not-allowed'
                  }`}
                >
                  <span className={`${menuIconClassName} bg-surface-2 text-muted-foreground`}>
                    <RiStackLine size={14} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t('tab.copyCwd')}</span>
                    {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.copyCwdHint')}</span>}
                  </span>
                  {tabCopiedHint && tabCopiedHint === ts?.cwd && (
                    <span className="ml-auto text-[11px] text-primary">{t('tab.copied')}</span>
                  )}
                </button>
                {(() => {
                  const menuFontOverride = getSessionFontSize(menuSession.id);
                  const menuFontSize = menuFontOverride ?? fontSize;
                  return (
                    <div className={`${menuItemClassName} text-foreground`}>
                      <span className={`${menuIconClassName} bg-surface-2 text-muted-foreground`}>
                        <RiFontSize size={14} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{t('tab.fontSize')}</span>
                        {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.fontSizeHint')}</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSessionFontSize(menuSession.id, menuFontSize - 1);
                            setTabMenuFontTick((tick) => tick + 1);
                          }}
                          className="h-7 w-7 shrink-0 rounded-md bg-surface text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground active:scale-95"
                          aria-label={`${t('tab.fontSize')} -1`}
                        >
                          −
                        </button>
                        <span className="w-8 text-center text-[11px] tabular-nums text-muted-foreground">{menuFontSize}px</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSessionFontSize(menuSession.id, menuFontSize + 1);
                            setTabMenuFontTick((tick) => tick + 1);
                          }}
                          className="h-7 w-7 shrink-0 rounded-md bg-surface text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground active:scale-95"
                          aria-label={`${t('tab.fontSize')} +1`}
                        >
                          +
                        </button>
                        {menuFontOverride !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              setSessionFontSize(menuSession.id, null);
                              setTabMenuFontTick((tick) => tick + 1);
                            }}
                            className={`ml-1 shrink-0 rounded-md text-[11px] text-primary transition hover:bg-primary/10 ${isDesktopTabMenu ? 'inline-flex h-7 w-7 items-center justify-center' : 'px-1.5 py-1'}`}
                            aria-label={t('tab.fontSizeReset')}
                            title={t('tab.fontSizeReset')}
                          >
                            {isDesktopTabMenu ? <RiRefreshLine size={13} /> : t('tab.fontSizeReset')}
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })()}
                {ts?.agentNativeSessionId && ts.agentStatus !== 'working' && ts.agentStatus !== 'waiting' && ts.terminalSessionId && (
                  <button
                    type="button"
                    onClick={() => {
                      const backendId = ts.terminalSessionId;
                      if (!backendId) return;
                      closeTabMenu();
                      void handleResumeAgent(menuSession.id, backendId);
                    }}
                    className={`${menuItemClassName} text-foreground hover:bg-surface-2`}
                  >
                    <span className={`${menuIconClassName} bg-[rgb(var(--success-rgb)_/_0.14)] text-[color:var(--success)]`}>
                      <RiHistoryLine size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {t('tab.resumeAgent')}{ts.agent?.displayName ? ` · ${ts.agent.displayName}` : ''}
                      </span>
                      {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.resumeAgentHint')}</span>}
                    </span>
                  </button>
                )}
                <SessionCollaborationActions key={menuSession.id} sessionId={menuSession.id} backendSessionId={ts?.terminalSessionId}
                  itemClassName={menuItemClassName} iconClassName={menuIconClassName} compact={isDesktopTabMenu} onDone={closeTabMenu}
                  onOpen={(groupId) => {
                    closeTabMenu();
                    useCollaborationNavigation.getState().open(groupId);
                    if (!showPinnedLeft) useSidebarStore.getState().closeLeft();
                  }} />
                <div className="my-1 border-t border-border/15" />
                {menuSession.mode === 'tmux' ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeTabMenu();
                      handleSidebarCloseSession(menuSession.id);
                    }}
                    className={`${menuItemClassName} text-destructive hover:bg-destructive/10`}
                  >
                    <span className={`${menuIconClassName} bg-destructive/15 text-destructive`}>
                      <RiDeleteBinLine size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{t('tab.destroySession')}</span>
                      {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.destroySessionHint')}</span>}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      closeTabMenu();
                      dispatchCloseSession({ sessionId: menuSession.id, source: 'tab-menu', closeMode: 'auto' });
                    }}
                    className={`${menuItemClassName} text-destructive hover:bg-destructive/10`}
                  >
                    <span className={`${menuIconClassName} bg-destructive/15 text-destructive`}>
                      <RiCloseLine size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{t('tab.close')}</span>
                      {!isDesktopTabMenu && <span className="block text-[11px] text-muted-foreground">{t('tab.closeHint')}</span>}
                    </span>
                  </button>
                )}
                {!isDesktopTabMenu && (
                  <p className="px-4 py-2 text-[11px] leading-5 text-muted-foreground/80">
                    {t('tab.longPressTip')}
                  </p>
                )}
              </div>
              {!isDesktopTabMenu && (
                <div className="shrink-0 border-t border-border/15 px-3 py-2">
                  <button
                    type="button"
                    onClick={closeTabMenu}
                    className="w-full rounded-full bg-surface-2 px-3 py-2 text-[12px] font-medium text-muted-foreground transition hover:bg-surface hover:text-foreground"
                  >
                    {t('tab.closeMenu')}
                  </button>
                </div>
              )}
            </div>
          </>
        );
      })()}

      {/* 桌面端重命名弹出卡片 —— 从侧边栏右键菜单触发重命名时，在光标附近弹出
          重命名卡片，而不是跳到顶部 tab 栏的内联输入（用户视线在侧边栏不在 tab 栏）。
          移动端用下面的独立卡片，tab 栏内联输入仅在没有锚点时作为兜底。 */}
      {editingSessionId && renamePopupAnchor && isDesktopViewport && (() => {
        const editingSession = sessions.find((s) => s.id === editingSessionId);
        if (!editingSession) return null;
        const editingTs = terminalSessions.get(editingSession.id);
        const { primary: editingDisplayName } = getSessionDisplayLines(
          editingSession,
          editingTs?.activeProgram ?? null,
          editingTs?.cwd ?? null,
          SHELL_NAMES,
          editingTs?.shellTitle ?? null,
          editingTs?.promptState ?? null,
        );
        const nameSeed = editingSession.customName ? editingSession.name : editingDisplayName;
        const commitDesktopRename = (value: string) => {
          const trimmed = value.trim();
          if (!trimmed) {
            resetSessionName(editingSession.id);
          } else if (trimmed !== nameSeed) {
            renameSession(editingSession.id, trimmed);
          }
          setEditingSessionId(null);
          setRenamePopupAnchor(null);
        };
        // Position near cursor, clamp to viewport
        const popupWidth = 300;
        const popupHeight = 160;
        const anchorX = renamePopupAnchor.x;
        const anchorY = renamePopupAnchor.y;
        const left = Math.min(Math.max(anchorX - popupWidth / 2, 12), window.innerWidth - popupWidth - 12);
        const top = anchorY + popupHeight + 20 > window.innerHeight
          ? Math.max(anchorY - popupHeight - 12, 12)
          : anchorY + 12;
        return (
          <>
            <button
              type="button"
              className="fixed inset-0 z-menu-backdrop cursor-default animate-fade-in bg-transparent"
              onClick={() => { setEditingSessionId(null); setRenamePopupAnchor(null); }}
              aria-label={t('common.cancel')}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('tab.rename')}
              className="fixed z-menu-panel w-[300px] rounded-xl bg-surface-elevated border border-border/15 shadow-[0_12px_36px_var(--app-shadow-soft)] animate-fade-in"
              style={{ left: `${left}px`, top: `${top}px` }}
            >
              <div className="border-b border-border/15 px-3 py-2.5">
                <div className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{t('tab.rename')}</div>
                <div className="mt-0.5 truncate text-[13px] font-medium text-foreground">{editingDisplayName}</div>
                {editingTs?.cwd && (
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground/70">{editingTs.cwd}</div>
                )}
              </div>
              <form
                className="px-3 py-2.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = new FormData(event.currentTarget).get('session-name');
                  commitDesktopRename(typeof value === 'string' ? value : '');
                }}
              >
                <input
                  ref={(el) => {
                    renameInputRef.current = el;
                    if (el && !renameSheetFocusedRef.current) {
                      renameSheetFocusedRef.current = true;
                      el.focus({ preventScroll: true });
                      el.select();
                    }
                  }}
                  type="text"
                  name="session-name"
                  defaultValue={nameSeed}
                  placeholder={t('tab.renamePlaceholder')}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full rounded-lg bg-surface-2 px-3 py-2 text-[13px] leading-snug text-foreground outline-none ring-1 ring-primary/40 placeholder:text-muted-foreground/60 focus:ring-primary/70"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setEditingSessionId(null);
                      setRenamePopupAnchor(null);
                    }
                  }}
                />
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setEditingSessionId(null); setRenamePopupAnchor(null); }}
                    className="flex-1 rounded-full bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition hover:bg-surface hover:text-foreground"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 rounded-full bg-primary px-3 py-1.5 text-[12px] font-semibold text-primary-foreground transition hover:bg-primary/90 active:scale-[0.97]"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </>
        );
      })()}

      {/* 移动端重命名卡片 —— 触屏上替代 tab 栏内联输入。
          放在顶部而不是底部：iOS 软键盘弹出会遮住屏幕下缘的浮层；
          16px 字号避免 iOS 聚焦时的自动缩放。语义与桌面端 commitRename 一致：
          留空 = 恢复默认名称，未修改 = 直接关闭。 */}
      {editingSessionId && !isDesktopViewport && (() => {
        const editingSession = sessions.find((s) => s.id === editingSessionId);
        if (!editingSession) return null;
        // 预填「当前显示名」而不是原始 session.name：reset 只翻 customName 标志、
        // 旧自定义名会留在 name 里，直接预填 name 会显示一个界面上根本看不到的旧名字；
        // 而且输入恰好等于残留旧名时会被当成「未修改」静默丢弃。
        const editingTs = terminalSessions.get(editingSession.id);
        const { primary: editingDisplayName } = getSessionDisplayLines(
          editingSession,
          editingTs?.activeProgram ?? null,
          editingTs?.cwd ?? null,
          SHELL_NAMES,
          editingTs?.shellTitle ?? null,
          editingTs?.promptState ?? null,
        );
        const nameSeed = editingSession.customName ? editingSession.name : editingDisplayName;
        const commitMobileRename = (value: string) => {
          const trimmed = value.trim();
          if (!trimmed) {
            resetSessionName(editingSession.id);
          } else if (trimmed !== nameSeed) {
            // 与当前显示名相同则视为未修改——否则会把动态程序标签冻结成静态自定义名
            renameSession(editingSession.id, trimmed);
          }
          setEditingSessionId(null);
        };
        return (
          <>
            <button
              type="button"
              className="fixed inset-0 z-menu-backdrop cursor-default animate-fade-in bg-[var(--app-backdrop-soft)] backdrop-blur-sm"
              onClick={() => setEditingSessionId(null)}
              aria-label={t('common.cancel')}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('tab.rename')}
              className="fixed inset-x-3 z-menu-panel mx-auto max-w-sm rounded-2xl bg-surface-elevated border border-border/15 shadow-[0_18px_48px_var(--app-shadow-soft)] animate-fade-in"
              style={{ top: `calc(${safeTopInset} + 3.5rem)` }}
            >
              <div className="border-b border-border/15 px-4 py-3">
                <div className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{t('tab.session')}</div>
                <div className="mt-0.5 text-[14px] font-medium text-foreground">{t('tab.rename')}</div>
              </div>
              <form
                className="px-4 py-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = new FormData(event.currentTarget).get('session-name');
                  commitMobileRename(typeof value === 'string' ? value : '');
                }}
              >
                <input
                  ref={(el) => {
                    renameInputRef.current = el;
                    if (el && !renameSheetFocusedRef.current) {
                      renameSheetFocusedRef.current = true;
                      el.focus({ preventScroll: true });
                      el.select();
                    }
                  }}
                  type="text"
                  name="session-name"
                  defaultValue={nameSeed}
                  placeholder={t('tab.renamePlaceholder')}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  className="w-full rounded-lg bg-surface-2 px-3 py-2.5 text-[16px] leading-snug text-foreground outline-none ring-1 ring-primary/40 placeholder:text-muted-foreground/60 focus:ring-primary/70"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setEditingSessionId(null);
                    }
                  }}
                />
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSessionId(null)}
                    className="flex-1 rounded-full bg-surface-2 px-3 py-2 text-[12px] font-medium text-muted-foreground transition hover:bg-surface hover:text-foreground"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 rounded-full bg-primary/20 px-3 py-2 text-[12px] font-medium text-primary transition hover:bg-primary/30"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </>
        );
      })()}

      {isLocalAccessOpen && (
        <>
          <button type="button" aria-label={t('common.close')} className="fixed inset-0 z-modal-backdrop bg-[var(--app-backdrop)] backdrop-blur-sm" onClick={() => setIsLocalAccessOpen(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby="local-access-title" className="fixed inset-x-3 top-[max(1.5rem,env(safe-area-inset-top,0px))] bottom-[max(1.5rem,env(safe-area-inset-bottom,0px))] z-modal-panel mx-auto flex max-w-xl flex-col overflow-hidden rounded-2xl border border-border/15 bg-surface sm:top-[10%] sm:bottom-auto sm:max-h-[80vh]">
            <div className="flex shrink-0 items-center justify-between border-b border-border/15 p-4">
              <h2 id="local-access-title" className="section-title">{t('settings.localAccess')}</h2>
              <button autoFocus type="button" aria-label={t('common.close')} onClick={() => setIsLocalAccessOpen(false)} className="rounded-full bg-surface-2 p-2 text-muted-foreground"><RiCloseLine size={18} /></button>
            </div>
            <div className="overflow-y-auto overscroll-contain p-4">
              <React.Suspense fallback={null}>
                <MobileSetupGuide state={localAccess} onCopy={(url) => void handleCopyText(url, 'setup')} copied={localAccessCopied === 'setup'} />
              </React.Suspense>
                <div className="mt-3 flex items-center overflow-hidden rounded-lg bg-surface ring-1 ring-border/10 focus-within:ring-primary/40">
                  <input
                    value={localAccessNameInput}
                    onChange={(event) => setLocalAccessNameInput(event.target.value.toLowerCase())}
                    className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-[12px] text-foreground outline-none"
                    placeholder="jovn"
                    spellCheck={false}
                  />
                  <span className="shrink-0 border-l border-border/10 px-2.5 py-2 text-[11px] text-muted-foreground">.veymux.local</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={localAccessSaving}
                    onClick={() => void handleSaveLocalAccess()}
                    className="rounded-full bg-primary/15 px-3 py-1.5 text-[11px] font-medium text-primary transition hover:bg-primary/25 disabled:opacity-50"
                  >
                    {localAccessSaving ? t('settings.saving') : t('common.save')}
                  </button>
                  <button
                    type="button"
                    disabled={localAccessSaving}
                    onClick={() => void handleResetLocalAccess()}
                    className="rounded-full bg-surface px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition hover:bg-surface-elevated disabled:opacity-50"
                  >
                    {t('settings.resetAutoName')}
                  </button>
                </div>
                <div className="mt-3 space-y-1.5 text-[11px]">
                  {localAccess.url && (
                    <button type="button" onClick={() => void handleCopyText(localAccess.url, 'lan')} className="flex w-full items-center justify-between gap-2 rounded-lg bg-surface px-2.5 py-2 text-left text-muted-foreground transition hover:bg-surface-elevated">
                      <span className="min-w-0 truncate">Branded: {localAccess.url}</span>
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium">{localAccessCopied === 'lan' ? 'Copied' : t('common.copy')}</span>
                    </button>
                  )}
                  {localAccess.interfaces.length > 0 && (
                    <details className="rounded-lg bg-surface px-2.5 py-2 text-muted-foreground" open={false}>
                      <summary className="cursor-pointer text-[11px] font-medium text-foreground/80">IP fallback addresses</summary>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {localAccess.interfaces.map((entry) => {
                          const url = entry.url ?? `${localAccess.httpsEnabled ? 'https' : 'http'}://${entry.address}:9834`;
                          return (
                            <div key={`${entry.name}-${entry.address}`} className="rounded-lg bg-surface-2 p-2">
                              <div className="text-[11px] font-medium text-foreground/85">{entry.label} ({entry.name})</div>
                              <div className="mt-0.5 text-[10px] text-muted-foreground">{entry.address}</div>
                              {entry.qrDataUrl && (
                                <div className="mt-2 inline-block rounded-lg bg-[var(--background)] p-1.5">
                                  <img src={entry.qrDataUrl} alt={`QR code for ${url}`} className="h-28 w-28" />
                                </div>
                              )}
                              <button type="button" onClick={() => void handleCopyText(url, `ip-${entry.address}`)} className="mt-2 flex w-full items-center justify-between gap-2 rounded-md bg-surface px-2 py-1.5 text-left text-[11px] transition hover:bg-surface-elevated">
                                <span className="min-w-0 truncate">{url}</span>
                                <span className="shrink-0 text-[10px]">{localAccessCopied === `ip-${entry.address}` ? 'Copied' : t('common.copy')}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  )}
                  <div className="text-muted-foreground">
                    {localAccess.httpsEnabled ? t('settings.httpsActive') : t('settings.httpsInactive')}
                    {!localAccess.caAvailable && ` · ${t('settings.caMissing')}`}
                  </div>
                  {localAccess.reason && <div className="text-[color:var(--warning)]">{localAccess.reason}</div>}
                  {localAccessError && <div className="text-destructive">{localAccessError}</div>}
                </div>
            </div>
          </div>
        </>
      )}

      {isNotificationsOpen && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-modal-backdrop bg-[var(--app-backdrop)] backdrop-blur-sm cursor-default"
            onClick={() => setIsNotificationsOpen(false)}
          />
          <div className="fixed left-[max(0.75rem,env(safe-area-inset-left,0px))] right-[max(0.75rem,env(safe-area-inset-right,0px))] top-[max(1.5rem,env(safe-area-inset-top,0px))] bottom-[max(1.5rem,env(safe-area-inset-bottom,0px))] z-modal-panel mx-auto flex max-w-xl flex-col overflow-hidden rounded-2xl bg-surface border border-border/15 shadow-[0_28px_70px_var(--app-shadow-strong),0_14px_32px_var(--app-shadow-soft)] sm:top-[10%] sm:bottom-auto sm:max-h-[80vh]">
            <div className="flex shrink-0 items-center justify-between border-b border-border/15 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="ui-kicker">{t('settings.notifications')}</div>
                <h2 className="section-title mt-1">{t('settings.notificationsTitle')}</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsNotificationsOpen(false)}
                className="shrink-0 rounded-full bg-surface-2 p-2 text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground"
                aria-label="Close notifications settings"
              >
                <RiCloseLine size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {t('settings.notificationsPageHint')}
              </p>

              <div className="mt-4 rounded-2xl bg-surface-2 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-foreground">{t('settings.notificationsMaster')}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {pwaNotificationPermission === 'denied'
                        ? t('settings.notificationsDenied')
                        : !isPwaNotificationSupported()
                          ? t('settings.notificationsUnsupported')
                          : t('settings.notificationsMasterHint')}
                    </div>
                  {isPwaNotificationSupported() && !isPwaNotificationEffective() && (
                    <div className="mt-1.5 text-[11px] leading-relaxed text-[var(--warning)]">
                      {t('settings.notificationsIOSInstallHint')}
                    </div>
                  )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTogglePwaNotifications()}
                    disabled={!isPwaNotificationSupported() || pwaNotificationPermission === 'denied'}
                    className="shrink-0 transition disabled:cursor-not-allowed"
                    aria-pressed={pwaNotificationsEnabled}
                  >
                    <Switch
                      checked={pwaNotificationsEnabled}
                      disabled={!isPwaNotificationSupported() || pwaNotificationPermission === 'denied'}
                    />
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className={`rounded-full px-2 py-0.5 ${pwaNotificationPermission === 'granted' ? 'bg-primary/15 text-primary' : 'bg-surface text-muted-foreground'}`}>
                    {t('settings.notificationsPermission')}: {getVeymuxDesktopBridge()
                      ? t('settings.notificationsPermissionSystem')
                      : locale === 'zh'
                        ? ({ default: '未请求', granted: '已允许', denied: '已拒绝', unsupported: '不支持' }[pwaNotificationPermission] ?? pwaNotificationPermission)
                        : ({ default: 'Not asked', granted: 'Allowed', denied: 'Denied', unsupported: 'Unsupported' }[pwaNotificationPermission] ?? pwaNotificationPermission)}
                  </span>
                  <button
                    type="button"
                    disabled={!pwaNotificationsEnabled || pwaNotificationPermission !== 'granted' || notificationTestStatus === 'checking'}
                    onClick={() => void handleTestNotification()}
                    className="rounded-full bg-surface px-3 py-1.5 font-medium text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {notificationTestStatus === 'checking' ? t('settings.notificationsTestChecking') : t('settings.notificationsTest')}
                  </button>
                  {getVeymuxDesktopBridge()?.openNotificationSettings && (
                    <button
                      type="button"
                      onClick={() => void getVeymuxDesktopBridge()?.openNotificationSettings?.()}
                      className="rounded-full bg-surface px-3 py-1.5 font-medium text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground"
                    >
                      {t('settings.notificationsOpenSystemSettings')}
                    </button>
                  )}
                </div>
                {notificationTestStatus !== 'idle' && notificationTestStatus !== 'checking' && (
                  <div className={`mt-2 text-[11px] leading-relaxed ${notificationTestStatus === 'delivered' ? 'text-primary' : 'text-[var(--warning)]'}`}>
                    {notificationTestStatus === 'delivered'
                      ? t('settings.notificationsTestDelivered')
                      : t('settings.notificationsTestFailed')}
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-2xl bg-surface-2 p-3">
                <div className="text-[13px] font-semibold text-foreground">{t('settings.notificationsAlertStyle')}</div>
                <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {t('settings.notificationsAlertStyleHint')}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-surface p-1">
                  {([
                    ['normal', t('settings.notificationsStyleNormal'), t('settings.notificationsStyleNormalHint')],
                    ['quiet', t('settings.notificationsStyleQuiet'), t('settings.notificationsStyleQuietHint')],
                    ['persistent', t('settings.notificationsStylePersistent'), t('settings.notificationsStylePersistentHint')],
                  ] as const).map(([style, label, hint]) => {
                    const selected = pwaNotificationAlertStyle === style;
                    return (
                      <button
                        key={style}
                        type="button"
                        disabled={!pwaNotificationsEnabled}
                        onClick={() => handleSelectPwaNotificationAlertStyle(style)}
                        className={`min-w-0 rounded-lg px-2 py-2 text-left transition ${
                          selected && pwaNotificationsEnabled
                            ? 'bg-primary/15 text-primary'
                            : selected
                              ? 'cursor-not-allowed bg-surface-2/80 text-muted-foreground/75 ring-1 ring-border/30'
                              : pwaNotificationsEnabled
                                ? 'text-muted-foreground hover:bg-surface-elevated hover:text-foreground'
                                : 'cursor-not-allowed text-muted-foreground/40'
                        }`}
                        title={hint}
                      >
                        <span className="block truncate text-[11px] font-semibold">{label}</span>
                        <span className="mt-0.5 block truncate text-[9px] opacity-80">{hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4">
                <div className="ui-kicker">{t('settings.notificationsEvents')}</div>
                <div className="mt-2 rounded-2xl bg-surface-2 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-foreground">{t('settings.notificationsAiFinished')}</div>
                      <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {t('settings.notificationsAiFinishedHint')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!pwaNotificationsEnabled}
                      onClick={() => handleTogglePwaAiNotifications(!pwaAiNotificationsEnabled)}
                      className="shrink-0 transition disabled:cursor-not-allowed"
                      aria-pressed={pwaAiNotificationsEnabled && pwaNotificationsEnabled}
                    >
                      <Switch
                        checked={pwaAiNotificationsEnabled && pwaNotificationsEnabled}
                        disabled={!pwaNotificationsEnabled}
                      />
                    </button>
                  </div>
                  <div className="mt-3 flex items-start justify-between gap-3 border-t border-border/10 pt-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-foreground">{t('settings.notificationsSessionExited')}</div>
                      <div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {t('settings.notificationsSessionExitedHint')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!pwaNotificationsEnabled}
                      onClick={() => handleTogglePwaExitNotifications(!pwaExitNotificationsEnabled)}
                      className="shrink-0 transition disabled:cursor-not-allowed"
                      aria-pressed={pwaExitNotificationsEnabled && pwaNotificationsEnabled}
                    >
                      <Switch
                        checked={pwaExitNotificationsEnabled && pwaNotificationsEnabled}
                        disabled={!pwaNotificationsEnabled}
                      />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {isToolbarPresetsOpen && <React.Suspense fallback={null}><ToolbarSettingsDialog
        presets={toolbarPresets}
        selectedPresetId={selectedToolbarPresetId}
        onSelectPreset={setSelectedToolbarPresetId}
        onChange={handleToolbarPresetsChange}
        saveState={toolbarSaveState}
        onRetry={() => toolbarWriter.retry()}
        onReload={() => void reloadToolbarPresets()}
        previewMode={toolbarConfigurationTarget?.presetId === selectedToolbarPresetId ? toolbarConfigurationTarget.mode : toolbarConfigurationTarget ? selectedToolbarPresetId : 'auto'}
        onUsePreset={toolbarConfigurationTarget ? () => {
          const selected = toolbarPresets.find(preset => preset.id === selectedToolbarPresetId);
          if (toolbarConfigurationTarget.presentation === 'desktop-actions' && selected && selected.id !== 'default' && !selected.showOnDesktop) {
            handleToolbarPresetsChange(toolbarPresets.map(preset => preset.id === selected.id ? { ...preset, showOnDesktop: true } : preset));
          }
          toolbarConfigurationTarget.select(toolbarConfigurationTarget.presetId === selectedToolbarPresetId ? toolbarConfigurationTarget.mode : selectedToolbarPresetId);
          setIsToolbarPresetsOpen(false);
        } : undefined}
        onClose={() => setIsToolbarPresetsOpen(false)}
      /></React.Suspense>}

      {isAgentRulesOpen && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-modal-backdrop bg-[var(--app-backdrop)] backdrop-blur-sm cursor-default"
            onClick={() => setIsAgentRulesOpen(false)}
          />
          <div className="fixed left-[max(0.75rem,env(safe-area-inset-left,0px))] right-[max(0.75rem,env(safe-area-inset-right,0px))] top-[max(1.5rem,env(safe-area-inset-top,0px))] bottom-[max(1.5rem,env(safe-area-inset-bottom,0px))] z-modal-panel mx-auto flex max-w-4xl flex-col overflow-hidden rounded-2xl bg-surface border border-border/15 shadow-[0_28px_70px_var(--app-shadow-strong),0_14px_32px_var(--app-shadow-soft)]">
            <div className="flex shrink-0 items-center justify-between border-b border-border/15 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="ui-kicker">{t('settings.aiAgentDetection')}</div>
                <h2 className="section-title mt-1">{t('settings.detectionRules')}</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAgentRulesOpen(false)}
                  className="shrink-0 rounded-full bg-surface-2 p-2 text-muted-foreground transition hover:bg-surface-elevated hover:text-foreground"
                  aria-label="Close agent rules"
                >
                  <RiCloseLine size={18} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <p className="mb-4 text-[11px] text-muted-foreground">
                {t('settings.agentHooksHint')}
              </p>
              <React.Suspense fallback={null}>
                <AgentHooksSettings />
              </React.Suspense>

              <div className="mt-6 border-t border-border/15 pt-4">
                <div className="ui-kicker">{t('settings.programLabelResolution')}</div>
                <h3 className="mt-1 text-sm font-semibold text-foreground">{t('settings.rawCommandMapping')}</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t('settings.rawCommandMappingHint')}
                </p>
                <div className="mt-3 space-y-2 rounded-xl bg-surface-2 p-3">
                  {sessions.map((session) => {
                    const ts = terminalSessions.get(session.id);
                    const raw = ts?.activeProgramRaw ?? null;
                    const display = ts?.activeProgram ?? null;
                    return (
                      <div key={`raw-${session.id}`} className="rounded-lg bg-surface/60 px-2.5 py-2">
                        <div className="truncate text-[11px] text-muted-foreground">{session.name}</div>
                        <div className="mt-0.5 text-[11px] text-foreground"><span className="text-muted-foreground">display:</span> {display || '—'}</div>
                        <div className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground"><span className="text-muted-foreground/80">raw:</span> {raw || '—'}</div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 space-y-3">
                  {/* Detection config tag lists */}
                  {([
                    { key: 'genericProgramNames' as const, label: t('settings.genericProgramNames'), hint: t('settings.genericProgramNamesHint') },
                    { key: 'wrapperScriptNames' as const, label: t('settings.wrapperScriptNames'), hint: t('settings.wrapperScriptNamesHint') },
                    { key: 'shellNames' as const, label: t('settings.shellNamesConfig'), hint: t('settings.shellNamesHint') },
                  ] as const).map(({ key, label, hint }) => (
                    <div key={key}>
                      <div className="mb-0.5 text-[11px] font-medium text-foreground">{label}</div>
                      <div className="text-[10px] text-muted-foreground">{hint}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {programDetection[key].map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center gap-0.5 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-mono text-foreground"
                          >
                            {name}
                            <button
                              type="button"
                              onClick={() => {
                                const next = { ...programDetection, [key]: programDetection[key].filter((n) => n !== name) };
                                setProgramDetection(next);
                                if (key === 'shellNames') { SHELL_NAMES = new Set(next.shellNames); setSessionShellNames(next.shellNames); }
                                replaceProgramDetection(next).catch(() => {});
                              }}
                              className="ml-0.5 text-muted-foreground hover:text-destructive"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <input
                          placeholder={t('settings.addTag')}
                          className="w-16 rounded bg-surface px-1.5 py-0.5 text-[11px] font-mono"
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            const val = (e.target as HTMLInputElement).value.trim().toLowerCase();
                            if (!val || programDetection[key].includes(val)) return;
                            const next = { ...programDetection, [key]: [...programDetection[key], val] };
                            setProgramDetection(next);
                            if (key === 'shellNames') { SHELL_NAMES = new Set(next.shellNames); setSessionShellNames(next.shellNames); }
                            (e.target as HTMLInputElement).value = '';
                            replaceProgramDetection(next).catch(() => {});
                          }}
                        />
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      resetProgramDetection().then((config) => {
                        setProgramDetection(config);
                        SHELL_NAMES = new Set(config.shellNames); setSessionShellNames(config.shellNames);
                      }).catch(() => {});
                    }}
                    className="rounded-full bg-surface-2 px-3 py-1 text-[11px] text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
                  >
                    {t('settings.resetDefaults')}
                  </button>
                </div>

                <div className="mt-3">
                  <div className="mb-1 text-[11px] font-medium text-foreground">{t('settings.customRules')}</div>
                  {programRules.map((rule, idx) => (
                    <div key={rule.id} className="mb-2 rounded-lg bg-surface-2 p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled !== false}
                          onChange={(e) => {
                            const next = programRules.map((r, i) => i === idx ? { ...r, enabled: e.target.checked } : r);
                            setProgramRules(next);
                            writeCache(PROGRAM_RULES_CACHE_KEY, next);
                            setProgramRulesSaving(true);
                            replaceProgramRules(next).then((saved) => {
                              setProgramRules(saved);
                              writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                            }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                          }}
                        />
                        <select
                          value={rule.matchType}
                          onChange={(e) => {
                            const next = programRules.map((r, i) => i === idx ? { ...r, matchType: e.target.value as ProgramLabelRule['matchType'] } : r);
                            setProgramRules(next);
                            writeCache(PROGRAM_RULES_CACHE_KEY, next);
                            setProgramRulesSaving(true);
                            replaceProgramRules(next).then((saved) => {
                              setProgramRules(saved);
                              writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                            }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                          }}
                          className="rounded bg-surface px-2 py-1 text-[11px]"
                        >
                          <option value="includes">includes</option>
                          <option value="exact">exact</option>
                          <option value="prefix">prefix</option>
                          <option value="regex">regex</option>
                        </select>
                        <input
                          value={rule.pattern}
                          onChange={(e) => {
                            const next = programRules.map((r, i) => i === idx ? { ...r, pattern: e.target.value } : r);
                            setProgramRules(next);
                            writeCache(PROGRAM_RULES_CACHE_KEY, next);
                          }}
                          onBlur={() => {
                            setProgramRulesSaving(true);
                            replaceProgramRules(programRules).then((saved) => {
                              setProgramRules(saved);
                              writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                            }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                          }}
                          placeholder="pattern"
                          className="min-w-[180px] flex-1 rounded bg-surface px-2 py-1 text-[11px] font-mono"
                        />
                        <input
                          value={rule.output}
                          onChange={(e) => {
                            const next = programRules.map((r, i) => i === idx ? { ...r, output: e.target.value } : r);
                            setProgramRules(next);
                            writeCache(PROGRAM_RULES_CACHE_KEY, next);
                          }}
                          onBlur={() => {
                            setProgramRulesSaving(true);
                            replaceProgramRules(programRules).then((saved) => {
                              setProgramRules(saved);
                              writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                            }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                          }}
                          placeholder="output"
                          className="w-28 rounded bg-surface px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = programRules.filter((_, i) => i !== idx);
                            setProgramRules(next);
                            writeCache(PROGRAM_RULES_CACHE_KEY, next);
                            setProgramRulesSaving(true);
                            replaceProgramRules(next).then((saved) => {
                              setProgramRules(saved);
                              writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                            }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                          }}
                          className="rounded bg-surface px-2 py-1 text-[11px] text-muted-foreground hover:text-destructive"
                        >
                          {t('common.delete')}
                        </button>
                      </div>
                    </div>
                  ))}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next: ProgramLabelRule[] = [
                          ...programRules,
                          {
                            id: `rule-${Date.now()}`,
                            enabled: true,
                            priority: 100,
                            matchType: 'includes',
                            pattern: '',
                            output: '',
                          },
                        ];
                        setProgramRules(next);
                        writeCache(PROGRAM_RULES_CACHE_KEY, next);
                        setProgramRulesSaving(true);
                        replaceProgramRules(next).then((saved) => {
                          setProgramRules(saved);
                          writeCache(PROGRAM_RULES_CACHE_KEY, saved);
                        }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                      }}
                      className="rounded-full bg-primary/15 px-3 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/25"
                    >
                      {t('settings.addRule')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProgramRulesSaving(true);
                        resetProgramRules().then((rules) => {
                          setProgramRules(rules);
                          writeCache(PROGRAM_RULES_CACHE_KEY, rules);
                        }).catch(() => { /* keep local */ }).finally(() => setProgramRulesSaving(false));
                      }}
                      className="rounded-full bg-surface-2 px-3 py-1.5 text-[11px] font-medium text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
                    >
                      {t('settings.resetDefaults')}
                    </button>
                    <span className="text-[11px] text-muted-foreground">{programRulesSaving ? t('settings.saving') : (programRulesLoaded ? `${programRules.length} rules` : '…')}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {isQuotaOpen && (
        <React.Suspense fallback={null}>
          <QuotaView
            isOpen={isQuotaOpen}
            onClose={() => setIsQuotaOpen(false)}
          />
        </React.Suspense>
      )}

      <CommandPalette
        open={commandPaletteOpen}
        initialMode={commandPaletteMode}
        activeSessionId={activeSessionId}
        colorTheme={colorTheme}
        workspacesEnabled={workspacesEnabled}
        todosEnabled={todosEnabled}
        canSearchTerminal={Boolean(activeSessionId)}
        hasAttentionSession={attentionSessionIds.length > 0}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectSession={(sessionId) => {
          useCollaborationNavigation.getState().terminal();
          window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: sessionId }));
        }}
        onNewSession={() => dispatchNewSession()}
        onToggleLeftSidebar={handleToggleLeftSidebar}
        onToggleRightSidebar={handleToggleRightSidebar}
        onOpenRightTab={(tab) => {
          setIsDrawerOpen(false);
          const sidebar = useSidebarStore.getState();
          sidebar.openRight();
          sidebar.setRightTab(tab);
        }}
        onOpenWorkspaces={() => useCollaborationNavigation.getState().openWorkspaces()}
        onOpenTodos={() => useCollaborationNavigation.getState().openTodos()}
        onSearchActiveSession={() => {
          if (!activeSessionId) return;
          useCollaborationNavigation.getState().terminal();
          window.dispatchEvent(new CustomEvent('veymux:open-session-search', { detail: { sessionId: activeSessionId } }));
        }}
        onToggleSessionViewMode={() => {
          if (!activeSessionId) return;
          const current = readSessionViewMode(activeSessionId);
          initializeSessionViewMode(activeSessionId, current === 'chat' ? 'terminal' : 'chat');
        }}
        onJumpAttention={handleJumpToNextAttention}
        onToggleTheme={() => setColorTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onToggleLanguage={() => setLocale(locale === 'zh' ? 'en' : 'zh')}
        onOpenSettings={handleOpenSettings}
        onOpenQuota={() => setIsQuotaOpen(true)}
      />

      {/* Overlay sidebars (both desktop and mobile) — overlays prevent the
          terminal area from resizing when the user toggles them, which would
          otherwise force xterm.js to refit on every open/close.
          Only rendered when not in pinned-desktop mode (pinned sidebar renders inline above). */}
      {!isDesktopViewport && (
      <LeftSidebar
        isOpen={sidebarLeftOpen}
        drawerWidthPx={leftDrawerWidthPx}
        onClose={() => requestCloseHistoryOverlay('left-sidebar')}
        onOpen={handleOpenLeftSidebar}
        sessions={sessions}
        activeSessionId={activeSessionId}
        sessionStates={terminalSessions}
        onNewSession={(opts) => dispatchNewSession(opts)}
        recoverableTmuxSessions={recoverableTmuxSessions}
        recoverableTmuxSessionsLoading={tmuxRefreshing}
        onRefreshRecoverableTmuxSessions={() => { void refreshTmuxSessions(); }}
        onCloseRecoverableTmuxSession={closeRecoverableTmuxSession}
        onCloseSession={handleSidebarCloseSession}
        onSplitSession={dispatchOpenSplitChooser}
        onCloseSplit={(sessionId) => window.dispatchEvent(new CustomEvent('close-terminal-split', { detail: sessionId }))}
        onRemoveFromSplit={(sessionId) => window.dispatchEvent(new CustomEvent('remove-terminal-split-pane', { detail: sessionId }))}
        splitWorkspaces={splitWorkspaces}
        onSetSplitLayout={dispatchSetSplitLayout}
        onReorderSplitWorkspace={dispatchReorderSplitWorkspace}
        onRenameSplitWorkspace={dispatchRenameSplitWorkspace}
        onCombineSplitSessions={dispatchCombineSplitSessions}
        onReorderSessions={applySessionOrder}
        onSessionMenu={openTabMenu}
        onOpenSettings={handleOpenSettings}
        onJumpToNextAttention={attentionSessionIds.length > 0 ? handleJumpToNextAttention : undefined}
        onOpenQuota={() => setIsQuotaOpen(true)}
        updateState={veymuxUpdateState}
        updateActionPending={updateActionPending}
        updateContext={serviceUpdateContext}
        updateProgress={serviceUpdateProgress || updateActionError}
        onConfirmUpdateRestart={handleConfirmUpdateRestart}
        onRetryUpdate={handleRetryUpdate}
        serverHealthState={serverHealthState}
        tmuxAvailable={tmuxStatus.available}
        defaultSessionMode={newSessionMode}
        workspacesEnabled={workspacesEnabled}
        todosEnabled={todosEnabled}
      />)}
      {!isDesktopViewport && <RightSidebar
        isOpen={sidebarRightOpen}
        sessionId={activeSessionId}
        drawerWidthPx={rightDrawerWidthPx}
        onClose={() => requestCloseHistoryOverlay('right-sidebar')}
        onOpen={handleOpenRightSidebar}
        rightSidebarFilePreviewOpen={rightSidebarFilePreviewOpen}
        rightSidebarFilePreviewCloseSignal={rightSidebarFilePreviewCloseSignal}
        onOpenRightSidebarFilePreview={handleOpenRightSidebarFilePreview}
        onCloseRightSidebarFilePreview={handleCloseRightSidebarFilePreview}
        rightSidebarRepoPickerOpen={rightSidebarRepoPickerOpen}
        rightSidebarRepoPickerCloseSignal={rightSidebarRepoPickerCloseSignal}
        onOpenRightSidebarRepoPicker={handleOpenRightSidebarRepoPicker}
        onCloseRightSidebarRepoPicker={handleCloseRightSidebarRepoPicker}
        markdownOutlineOpen={markdownOutlineOpen}
        markdownOutlineCloseSignal={markdownOutlineCloseSignal}
        onOpenMarkdownOutline={handleOpenMarkdownOutline}
        onCloseMarkdownOutline={handleCloseMarkdownOutline}
        markdownImageLightboxOpen={markdownImageLightboxOpen}
        markdownImageLightboxCloseSignal={markdownImageLightboxCloseSignal}
        onOpenMarkdownImageLightbox={handleOpenMarkdownImageLightbox}
        onCloseMarkdownImageLightbox={handleCloseMarkdownImageLightbox}
      />}

      {showBackGuardHint && !isIOS && (
        <button
          type="button"
          onClick={handleContinueAfterBackGuard}
          className="fixed inset-0 z-toast flex cursor-default items-center justify-center bg-[var(--app-backdrop-soft)] px-6 text-left backdrop-blur-[1px]"
          aria-label={locale === 'zh' ? '继续使用 Veymux' : 'Continue using Veymux'}
        >
          <div className="max-w-[18rem] rounded-2xl border border-border/15 bg-surface/95 px-5 py-4 text-center shadow-[0_18px_50px_var(--app-shadow-strong)] backdrop-blur animate-fade-in">
            <div className="text-[14px] font-semibold text-foreground">
              {locale === 'zh' ? '建议使用 Home' : 'Use Home instead'}
            </div>
            <div className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
              {locale === 'zh'
                ? '按 Home 退后台，点任意位置继续。'
                : 'Use Home to leave. Tap anywhere to continue.'}
            </div>
            <div className="mt-3 text-[11px] font-medium text-muted-foreground/80">
              {locale === 'zh' ? '轻点关闭提示' : 'Tap to dismiss'}
            </div>
          </div>
        </button>
      )}

      {/* Debug Info Panel */}
      {showDebug && (
        <>
        {!isDesktopViewport && <React.Suspense fallback={null}><ViewportDiagnostics onClose={() => setShowDebug(false)} /></React.Suspense>}
        <div className="fixed bottom-0 left-0 right-0 z-toast hidden max-h-48 overflow-y-auto border-t border-border/15 bg-surface p-3 animate-fade-in md:block">
          <div className="flex items-center justify-between mb-2">
            <h4 className="ui-kicker">Debug Info</h4>
            <button
              type="button"
              onClick={() => setShowDebug(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Close
            </button>
          </div>
          <pre className="text-xs font-mono whitespace-pre-wrap break-all">
            {JSON.stringify(debugInfo, null, 2)}
          </pre>
        </div>
        </>
      )}
    </div>
  );

  // Keep the original boot surface above the already-mounted app while
  // MultiTerminalView restores the active terminal. Cached chrome may render
  // behind it, but must not expose the empty/history-replay/first-fit frames.
  const initialSessionRestoreOverlay = showInitialRestore ? (
    <StartupScreen className="z-modal-panel" status="正在恢复会话…" />
  ) : null;

  // Keep desktop panels mounted when hidden so previews, drafts and scroll positions survive.
  if (isDesktopViewport) {
    return (
      <OptionalFeaturesContext.Provider value={optionalFeatures}>
      <div className="w-screen h-full flex flex-row">
        <div ref={pinnedLeftPanelRef} data-desktop-sidebar="left" hidden={!showPinnedLeft}
          className="relative" style={{ display: showPinnedLeft ? undefined : 'none', width: sidebarLeftWidth, flexShrink: 0, height: '100%' }}>
          <LeftSidebar
            isOpen={sidebarLeftOpen}
            drawerWidthPx={sidebarLeftWidth}
            onClose={handleClosePinnedLeft}
            onOpen={handleOpenLeftSidebar}
            sessions={sessions}
            activeSessionId={activeSessionId}
            sessionStates={terminalSessions}
            onNewSession={(opts) => dispatchNewSession(opts)}
            recoverableTmuxSessions={recoverableTmuxSessions}
            recoverableTmuxSessionsLoading={tmuxRefreshing}
            onRefreshRecoverableTmuxSessions={() => { void refreshTmuxSessions(); }}
            onCloseRecoverableTmuxSession={closeRecoverableTmuxSession}
            onCloseSession={handleSidebarCloseSession}
            onSplitSession={dispatchOpenSplitChooser}
            onCloseSplit={(sessionId) => window.dispatchEvent(new CustomEvent('close-terminal-split', { detail: sessionId }))}
            onRemoveFromSplit={(sessionId) => window.dispatchEvent(new CustomEvent('remove-terminal-split-pane', { detail: sessionId }))}
            splitWorkspaces={splitWorkspaces}
            onSetSplitLayout={dispatchSetSplitLayout}
            onReorderSplitWorkspace={dispatchReorderSplitWorkspace}
            onRenameSplitWorkspace={dispatchRenameSplitWorkspace}
            onCombineSplitSessions={dispatchCombineSplitSessions}
            onReorderSessions={applySessionOrder}
            onSessionMenu={openTabMenu}
            onOpenSettings={handleOpenSettings}
            onJumpToNextAttention={attentionSessionIds.length > 0 ? handleJumpToNextAttention : undefined}
            onOpenQuota={() => setIsQuotaOpen(true)}
            updateState={veymuxUpdateState}
            updateActionPending={updateActionPending}
            updateContext={serviceUpdateContext}
            updateProgress={serviceUpdateProgress || updateActionError}
            onConfirmUpdateRestart={handleConfirmUpdateRestart}
            onRetryUpdate={handleRetryUpdate}
            serverHealthState={serverHealthState}
            tmuxAvailable={tmuxStatus.available}
            defaultSessionMode={newSessionMode}
            workspacesEnabled={workspacesEnabled}
            todosEnabled={todosEnabled}
            pinned={true}
          />
        <div
          role="separator"
          tabIndex={-1}
          className="absolute inset-y-0 right-0 z-20 w-[5px] cursor-col-resize hover:bg-border/30 active:bg-border/50 transition-colors"
          onMouseDown={handleResizeMouseDown}
        />
        </div>
        <div className="relative flex-1 min-w-0 h-full overflow-hidden">
          {body}
            <div data-desktop-sidebar="right" hidden={!showPinnedRight}
              className="absolute inset-y-0 right-0 z-20 flex"
              style={{ display: showPinnedRight ? undefined : 'none', width: effectiveRightSidebarWidth + PINNED_SIDEBAR_SEPARATOR_WIDTH_PX }}
            >
              <div
                role="separator"
                tabIndex={-1}
                className="h-full w-[5px] shrink-0 cursor-col-resize bg-border/10 transition-colors hover:bg-primary/30 active:bg-primary/50"
                onMouseDown={handleRightResizeMouseDown}
              />
              <div style={{ width: effectiveRightSidebarWidth, flexShrink: 0, height: '100%' }}>
                <RightSidebar
                  isOpen={showPinnedRight}
                  sessionId={activeSessionId}
                  drawerWidthPx={effectiveRightSidebarWidth}
                  onClose={handleClosePinnedRight}
                  onOpen={handleOpenRightSidebar}
                  pinned
                  rightSidebarFilePreviewOpen={rightSidebarFilePreviewOpen}
                  rightSidebarFilePreviewCloseSignal={rightSidebarFilePreviewCloseSignal}
                  onOpenRightSidebarFilePreview={handleOpenRightSidebarFilePreview}
                  onCloseRightSidebarFilePreview={handleCloseRightSidebarFilePreview}
                  rightSidebarRepoPickerOpen={rightSidebarRepoPickerOpen}
                  rightSidebarRepoPickerCloseSignal={rightSidebarRepoPickerCloseSignal}
                  onOpenRightSidebarRepoPicker={handleOpenRightSidebarRepoPicker}
                  onCloseRightSidebarRepoPicker={handleCloseRightSidebarRepoPicker}
                  markdownOutlineOpen={markdownOutlineOpen}
                  markdownOutlineCloseSignal={markdownOutlineCloseSignal}
                  onOpenMarkdownOutline={handleOpenMarkdownOutline}
                  onCloseMarkdownOutline={handleCloseMarkdownOutline}
                  markdownImageLightboxOpen={markdownImageLightboxOpen}
                  markdownImageLightboxCloseSignal={markdownImageLightboxCloseSignal}
                  onOpenMarkdownImageLightbox={handleOpenMarkdownImageLightbox}
                  onCloseMarkdownImageLightbox={handleCloseMarkdownImageLightbox}
                />
              </div>
            </div>
        </div>
        <AndroidMirrorDock sessionId={activeSessionId} />
        {initialSessionRestoreOverlay}
      </div>
      </OptionalFeaturesContext.Provider>
    );
  }

  return (
    <OptionalFeaturesContext.Provider value={optionalFeatures}>
      {body}
      <AndroidMirrorDock sessionId={activeSessionId} />
      {initialSessionRestoreOverlay}
    </OptionalFeaturesContext.Provider>
  );
}

export default App;
