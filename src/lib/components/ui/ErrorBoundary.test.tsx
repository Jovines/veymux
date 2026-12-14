// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import * as pwaUpdate from '../../utils/pwaUpdate';
import {
  buildErrorDiagnostic,
  ErrorBoundary,
  isAssetPreloadError,
  removeFailedPreloadLink,
} from './ErrorBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ErrorBoundary diagnostics', () => {
  it('includes the actionable error context in copied text', () => {
    const error = new TypeError('bridge.onServiceActivity is not a function');
    error.stack = 'TypeError: bridge.onServiceActivity is not a function\n    at DesktopServiceSwitcher';
    const diagnostic = buildErrorDiagnostic(error, 'at DesktopServiceSwitcher', {
      url: 'https://localhost:9834/',
      userAgent: 'Veymux Desktop',
      capturedAt: '2026-08-30T08:00:00.000Z',
    });
    expect(diagnostic).toContain('TypeError: bridge.onServiceActivity is not a function');
    expect(diagnostic).toContain('URL: https://localhost:9834/');
    expect(diagnostic).toContain('React component stack:\nat DesktopServiceSwitcher');
  });

  it('offers a copy action when a child crashes', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const preventExpectedError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', preventExpectedError);
    const Broken = () => {
      throw new Error('render failed');
    };

    render(
      <I18nProvider>
        <ErrorBoundary><Broken /></ErrorBoundary>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy error details' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(writeText.mock.calls[0]?.[0]).toContain('Error: render failed');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    window.removeEventListener('error', preventExpectedError);
  });

  it('records error catch time instead of copy click time and cleans up failed preload links', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-13T03:00:00.000Z'));
      const writeText = vi.fn(async (_text: string) => undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const reloadSpy = vi.spyOn(pwaUpdate, 'reloadForErrorRecovery').mockResolvedValue(undefined);
      const preventExpectedError = (event: ErrorEvent) => event.preventDefault();
      window.addEventListener('error', preventExpectedError);

      const failedLink = document.createElement('link');
      failedLink.rel = 'stylesheet';
      failedLink.href = '/assets/FederationAccess-plefYZBC.css';
      document.head.appendChild(failedLink);

      const BrokenPreload = () => {
        throw new Error('Unable to preload CSS for /assets/FederationAccess-plefYZBC.css');
      };

      render(
        <I18nProvider>
          <ErrorBoundary><BrokenPreload /></ErrorBoundary>
        </I18nProvider>,
      );

      expect(document.head.querySelector('link[href="/assets/FederationAccess-plefYZBC.css"]')).toBeNull();
      expect(screen.getByText(/Failed to load page assets/)).toBeTruthy();

      vi.setSystemTime(new Date('2026-12-13T03:27:10.126Z'));
      fireEvent.click(screen.getByRole('button', { name: 'Copy error details' }));
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      expect(writeText.mock.calls[0]?.[0]).toContain('Time: 2026-12-13T03:00:00.000Z');
      expect(writeText.mock.calls[0]?.[0]).toContain('Error: Unable to preload CSS for /assets/FederationAccess-plefYZBC.css');

      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      expect(reloadSpy).toHaveBeenCalledOnce();
      window.removeEventListener('error', preventExpectedError);
    } finally {
      vi.useRealTimers();
    }
  });

  it('classifies asset preload errors and ignores unrelated stylesheet links', () => {
    expect(isAssetPreloadError(new Error('Unable to preload CSS for /assets/x.css'))).toBe(true);
    expect(isAssetPreloadError(new Error('Failed to fetch dynamically imported module: https://example.com/a.js'))).toBe(true);
    expect(isAssetPreloadError(new Error('Regular runtime error'))).toBe(false);

    const otherLink = document.createElement('link');
    otherLink.rel = 'stylesheet';
    otherLink.setAttribute('href', '/assets/index-1234.css');
    document.head.appendChild(otherLink);
    expect(removeFailedPreloadLink(new Error('Unable to preload CSS for /assets/other-5678.css'))).toBe(false);
    expect(otherLink.isConnected).toBe(true);
    otherLink.remove();
  });
});
