// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import { useCollaborationNavigation } from '../../stores/useCollaborationNavigation';
import { useCollaborationPanelDock } from '../../stores/useCollaborationPanelDock';
import { useSessionOrderStore } from '../../stores/useSessionOrderStore';
import { LeftSidebar } from './LeftSidebar';

const todoApi = vi.hoisted(() => ({ count: vi.fn() }));
vi.mock('../../todos/api', () => ({ todoCount: todoApi.count }));
vi.mock('../../terminal/api', async original => ({
  ...await original<typeof import('../../terminal/api')>(),
  getSettings: vi.fn().mockResolvedValue({ locale: 'zh' }),
  listAgentResumeHistory: vi.fn().mockResolvedValue([]),
  listCollaborationGroups: vi.fn().mockResolvedValue({ groups: [] }),
  subscribeCollaborationGroups: vi.fn(() => () => {}),
}));

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value: () => [] });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  localStorage.clear();
  localStorage.setItem('veymux:locale', 'zh');
  todoApi.count.mockReset().mockResolvedValue({ count: 3 });
  useCollaborationNavigation.setState({ groupId: null, workspacesOpen: false, todoOpen: false, drafts: {} });
  useCollaborationPanelDock.setState({ docks: {}, hosts: {} });
  useSessionOrderStore.setState({ collaborationGroups: [] });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ locale: 'zh', groups: [], sessions: [], messages: [], tasks: [], agents: [], automations: [], runs: [] }),
  })));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function renderSidebar(opts?: { workspacesEnabled?: boolean; todosEnabled?: boolean }) {
  return render(
    <I18nProvider>
      <LeftSidebar
        isOpen
        pinned
        drawerWidthPx={320}
        sessions={[{ id: 'shell-1', name: 'Main shell', mode: 'shell' }]}
        activeSessionId="shell-1"
        sessionStates={new Map()}
        onNewSession={vi.fn()}
        onClose={vi.fn()}
        onCloseSession={vi.fn()}
        onSplitSession={vi.fn()}
        onCloseSplit={vi.fn()}
        splitWorkspaces={[]}
        onRemoveFromSplit={vi.fn()}
        onSetSplitLayout={vi.fn()}
        onReorderSplitWorkspace={vi.fn()}
        onRenameSplitWorkspace={vi.fn()}
        onCombineSplitSessions={vi.fn()}
        onReorderSessions={vi.fn()}
        onOpenSettings={vi.fn()}
        workspacesEnabled={opts?.workspacesEnabled}
        todosEnabled={opts?.todosEnabled}
      />
    </I18nProvider>,
  );
}

describe('LeftSidebar optional workspaces and todos toggles', () => {
  it('hides both workspaces and todos by default and skips todo count polling', () => {
    renderSidebar();
    expect(screen.queryByRole('button', { name: '工作空间' })).toBeNull();
    expect(screen.queryByRole('button', { name: '待办' })).toBeNull();
    expect(todoApi.count).not.toHaveBeenCalled();
  });

  it('shows only workspaces when workspacesEnabled is true', () => {
    renderSidebar({ workspacesEnabled: true, todosEnabled: false });
    const workspacesButton = screen.getByRole('button', { name: '工作空间' });
    expect(screen.queryByRole('button', { name: '待办' })).toBeNull();
    expect(todoApi.count).not.toHaveBeenCalled();
    fireEvent.click(workspacesButton);
    expect(useCollaborationNavigation.getState().workspacesOpen).toBe(true);
    expect(useCollaborationNavigation.getState().todoOpen).toBe(false);
  });

  it('shows only todos when todosEnabled is true', () => {
    renderSidebar({ workspacesEnabled: false, todosEnabled: true });
    expect(screen.queryByRole('button', { name: '工作空间' })).toBeNull();
    const todosButton = screen.getByRole('button', { name: '待办' });
    fireEvent.click(todosButton);
    expect(useCollaborationNavigation.getState().todoOpen).toBe(true);
    expect(useCollaborationNavigation.getState().workspacesOpen).toBe(false);
  });

  it('shows both entries when both toggles are enabled', () => {
    renderSidebar({ workspacesEnabled: true, todosEnabled: true });
    expect(screen.getByRole('button', { name: '工作空间' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '待办' })).toBeTruthy();
  });
});
