// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { useSessionDirectoryStore } from '../stores/useSessionDirectory';
import { useTerminalStore } from '../stores/useTerminalStore';
import { CommandPalette } from './CommandPalette';

describe('CommandPalette', () => {
  beforeEach(() => {
    useSessionDirectoryStore.getState().replace([
      {
        sessionId: 'sess-alpha',
        name: 'alpha',
        customName: true,
        mode: 'tmux',
        cwd: '/path/to/alpha',
        lastActivity: 200,
      },
      {
        sessionId: 'sess-beta',
        name: 'beta',
        customName: true,
        mode: 'tmux',
        cwd: '/path/to/beta',
        lastActivity: 100,
      },
    ]);
    useTerminalStore.setState({ sessions: new Map() });
  });

  afterEach(() => {
    cleanup();
    useSessionDirectoryStore.getState().replace([]);
  });

  function renderPalette(overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {}) {
    const props: React.ComponentProps<typeof CommandPalette> = {
      open: true,
      initialMode: 'commands',
      activeSessionId: 'sess-alpha',
      colorTheme: 'dark',
      workspacesEnabled: true,
      todosEnabled: true,
      canSearchTerminal: true,
      hasAttentionSession: false,
      onClose: vi.fn(),
      onSelectSession: vi.fn(),
      onNewSession: vi.fn(),
      onToggleLeftSidebar: vi.fn(),
      onToggleRightSidebar: vi.fn(),
      onOpenRightTab: vi.fn(),
      onOpenWorkspaces: vi.fn(),
      onOpenTodos: vi.fn(),
      onSearchActiveSession: vi.fn(),
      onToggleSessionViewMode: vi.fn(),
      onJumpAttention: vi.fn(),
      onToggleTheme: vi.fn(),
      onToggleLanguage: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenQuota: vi.fn(),
      ...overrides,
    };
    render(
      <I18nProvider>
        <CommandPalette {...props} />
      </I18nProvider>,
    );
    return props;
  }

  it('filters sessions from SessionDirectory and selects via Enter', () => {
    const props = renderPalette();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'beta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSelectSession).toHaveBeenCalledWith('sess-beta');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('switches to the keyboard shortcuts view and closes on Escape', () => {
    const props = renderPalette();
    fireEvent.click(screen.getByRole('tab', { name: /shortcuts|快捷键/i }));
    expect(screen.getByText(/F7 \/ (?:⇧|Shift\+)F7/)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalled();
  });
});
