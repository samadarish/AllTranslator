import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aggregateFrameStatuses, runPageCommand } from '../lib/page-frames';
import type { PageTranslationStatus } from '../lib/types';

const { executeScript, sendMessage } = vi.hoisted(() => ({
  executeScript: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    scripting: { executeScript },
    tabs: { sendMessage },
  },
}));

function status(overrides: Partial<PageTranslationStatus> = {}): PageTranslationStatus {
  return {
    state: 'complete',
    total: 0,
    translated: 0,
    cached: 0,
    failed: 0,
    pending: 0,
    scanMs: 0,
    cacheMs: 0,
    firstResultMs: 0,
    totalMs: 0,
    providerMs: 0,
    requestCount: 0,
    ...overrides,
  };
}

describe('frame status aggregation', () => {
  it('sums counts across frames and keeps polling while any frame is busy', () => {
    const result = aggregateFrameStatuses([
      status({ state: 'complete', total: 4, translated: 4, cached: 1, firstResultMs: 300, totalMs: 900, requestCount: 1 }),
      status({ state: 'translating', total: 6, translated: 2, pending: 4, firstResultMs: 120, totalMs: 1_400, requestCount: 2 }),
    ]);
    expect(result).toMatchObject({
      state: 'translating',
      total: 10,
      translated: 6,
      cached: 1,
      pending: 4,
      firstResultMs: 120,
      totalMs: 1_400,
      requestCount: 3,
      frames: 2,
    });
  });

  it('does not let idle embedded frames hide a completed top frame', () => {
    const result = aggregateFrameStatuses([
      status({ state: 'complete', total: 3, translated: 3 }),
      status({ state: 'idle' }),
    ]);
    expect(result.state).toBe('complete');
  });

  it('reports partial success instead of an error when one frame fails', () => {
    const result = aggregateFrameStatuses([
      status({ state: 'complete', total: 2, translated: 2 }),
      status({ state: 'error', total: 1, failed: 1, lastError: 'Rate limited' }),
    ]);
    expect(result.state).toBe('complete');
    expect(result.lastError).toBe('Rate limited');
  });

  it('prefers the top frame error message', () => {
    const result = aggregateFrameStatuses([
      status({ state: 'error', lastError: 'Translation is disabled for this site.' }),
      status({ state: 'error', lastError: 'Something else' }),
    ]);
    expect(result).toMatchObject({ state: 'error', lastError: 'Translation is disabled for this site.' });
  });
});

describe('page commands', () => {
  beforeEach(() => {
    executeScript.mockReset();
    sendMessage.mockReset();
  });

  it('runs the command in every frame and orders the top frame first', async () => {
    executeScript.mockResolvedValue([
      { frameId: 7, result: status({ state: 'translating', total: 2, lastError: 'frame error' }) },
      { frameId: 0, result: status({ state: 'complete', total: 1, translated: 1 }) },
      { frameId: 9, result: undefined },
    ]);
    const result = await runPageCommand(12, 'TRANSLATE_PAGE');
    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 12, allFrames: true },
        args: ['__fastAiTranslator', 'TRANSLATE_PAGE'],
      }),
    );
    expect(result).toMatchObject({ state: 'translating', total: 3, frames: 2, lastError: 'frame error' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('falls back to messaging the top frame when injection is refused', async () => {
    executeScript.mockRejectedValue(new Error('Cannot access contents of the page.'));
    sendMessage.mockResolvedValue(status({ state: 'restored' }));
    const result = await runPageCommand(3, 'RESTORE_PAGE');
    expect(sendMessage).toHaveBeenCalledWith(3, { type: 'RESTORE_PAGE' }, { frameId: 0 });
    expect(result).toMatchObject({ state: 'restored', frames: 1 });
  });

  it('reports pages without the translator as unreachable', async () => {
    executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    await expect(runPageCommand(3, 'GET_PAGE_STATUS')).rejects.toThrow();
  });
});
