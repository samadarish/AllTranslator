import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App';

const { executeScript } = vi.hoisted(() => ({ executeScript: vi.fn() }));

vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { query: async () => [{ id: 7, url: 'https://example.org/' }] },
    runtime: {
      sendMessage: async () => ({
        configured: true,
        settings: { enabled: true, model: 'test-model', excludedDomains: [] },
      }),
    },
    scripting: { executeScript },
  },
}));

afterEach(() => {
  cleanup();
  executeScript.mockReset();
});

it('offers to retry a partially translated page while keeping Restore available', async () => {
  const partial = { state: 'complete', total: 3, translated: 2, failed: 1 };
  executeScript.mockResolvedValueOnce([{ frameId: 0, result: partial }])
    .mockResolvedValueOnce([{ frameId: 0, result: { ...partial, translated: 3, failed: 0 } }]);

  render(<App />);
  expect(await screen.findByText('Partially translated')).toBeInTheDocument();
  expect(screen.getByText('2 of 3 segments')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore original' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry remaining' }));
  expect(await screen.findByText('Page translated')).toBeInTheDocument();
  expect(executeScript).toHaveBeenLastCalledWith(expect.objectContaining({
    target: { tabId: 7, allFrames: true },
    args: ['__fastAiTranslator', 'TRANSLATE_PAGE'],
  }));
  expect(screen.queryByRole('button', { name: 'Retry remaining' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Restore original' })).toBeEnabled();
});
