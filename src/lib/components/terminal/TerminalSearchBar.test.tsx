// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search';
import { I18nProvider } from '../../i18n';
import { TerminalSearchBar } from './TerminalSearchBar';

function createMockSearchAddon() {
  let listener: ((event: ISearchResultChangeEvent) => void) | null = null;
  const addon = {
    findNext: vi.fn(() => true),
    findPrevious: vi.fn(() => true),
    clearDecorations: vi.fn(),
    clearActiveDecoration: vi.fn(),
    onDidChangeResults: vi.fn((cb: (event: ISearchResultChangeEvent) => void) => {
      listener = cb;
      return { dispose: vi.fn() };
    }),
    emitResults(event: ISearchResultChangeEvent) {
      listener?.(event);
    },
  };
  return addon;
}

describe('TerminalSearchBar', () => {
  afterEach(() => {
    cleanup();
  });

  it('drives SearchAddon incrementally, navigates prev/next, and closes on Escape', () => {
    const addon = createMockSearchAddon();
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <TerminalSearchBar
          open
          searchAddon={addon as unknown as SearchAddon}
          onClose={onClose}
        />
      </I18nProvider>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'error' } });
    expect(addon.findNext).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ incremental: true, caseSensitive: false, wholeWord: false, regex: false }),
    );

    act(() => {
      addon.emitResults({ resultIndex: 1, resultCount: 4 });
    });
    expect(screen.getByText('2 / 4')).toBeTruthy();

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(addon.findPrevious).toHaveBeenCalledWith('error', expect.objectContaining({ caseSensitive: false }));

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
