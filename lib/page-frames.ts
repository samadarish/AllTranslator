import { browser } from 'wxt/browser';
import type { PageRequest, PageTranslationStatus, TranslationState } from './types';

export type PageCommand = PageRequest['type'];

/** Name of the per-frame handle the content script exposes in its isolated world. */
export const FRAME_HANDLE_KEY = '__fastAiTranslator';

export interface FrameHandle {
  run(command: PageCommand): Promise<PageTranslationStatus>;
}

export interface FrameStatus extends PageTranslationStatus {
  /** Frames on the page whose content script answered, including the top frame. */
  frames: number;
}

const EMPTY_STATUS: PageTranslationStatus = {
  state: 'idle',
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
};

// Busy states win so the popup keeps polling until every frame settles.
const STATE_PRIORITY: Record<TranslationState, number> = {
  translating: 5,
  scanning: 4,
  complete: 3,
  error: 2,
  restored: 1,
  idle: 0,
};

function isStatus(value: unknown): value is PageTranslationStatus {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as PageTranslationStatus).state === 'string' &&
      typeof (value as PageTranslationStatus).total === 'number',
  );
}

/**
 * Combines per-frame statuses into one page status. The first entry must be
 * the top frame: its error message is preferred because it is the page the
 * person is looking at.
 */
export function aggregateFrameStatuses(statuses: PageTranslationStatus[]): FrameStatus {
  if (statuses.length === 0) return { ...EMPTY_STATUS, frames: 0 };
  const [top] = statuses;
  const sum = (key: keyof PageTranslationStatus) =>
    statuses.reduce((total, status) => total + ((status[key] as number) || 0), 0);
  const max = (key: keyof PageTranslationStatus) =>
    statuses.reduce((largest, status) => Math.max(largest, (status[key] as number) || 0), 0);
  const firstResults = statuses.map((status) => status.firstResultMs).filter((value) => value > 0);

  // A frame that found nothing to do should not mask real work elsewhere.
  const active = statuses.filter((status) => status.total > 0 || status.state !== 'complete');
  let state = (active.length > 0 ? active : statuses).reduce<TranslationState>(
    (current, status) =>
      STATE_PRIORITY[status.state] > STATE_PRIORITY[current] ? status.state : current,
    'idle',
  );
  const translated = sum('translated');
  if (state === 'error' && translated > 0) state = 'complete';
  // Restoring the top frame restores the page, even if a frame was still idle.
  if (top?.state === 'restored' && state !== 'translating' && state !== 'scanning') state = 'restored';

  const lastError = top?.lastError ?? statuses.find((status) => status.lastError)?.lastError;
  return {
    state,
    total: sum('total'),
    translated,
    cached: sum('cached'),
    failed: sum('failed'),
    pending: sum('pending'),
    scanMs: sum('scanMs'),
    cacheMs: sum('cacheMs'),
    firstResultMs: firstResults.length > 0 ? Math.min(...firstResults) : 0,
    totalMs: max('totalMs'),
    providerMs: sum('providerMs'),
    requestCount: sum('requestCount'),
    ...(lastError ? { lastError } : {}),
    frames: statuses.length,
  };
}

/**
 * Runs a page command in every frame of a tab and returns the combined status.
 * Falls back to messaging the top frame when script injection is unavailable.
 */
export async function runPageCommand(tabId: number, command: PageCommand): Promise<FrameStatus> {
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      // Serialized into each frame; it must not reference anything outside itself.
      func: (key: string, request: string) => {
        const handle = (globalThis as unknown as Record<string, FrameHandle | undefined>)[key];
        return handle?.run(request as PageCommand);
      },
      args: [FRAME_HANDLE_KEY, command],
    });
    const statuses = [...results]
      .sort((a, b) => (a.frameId ?? 0) - (b.frameId ?? 0))
      .map((result) => result.result)
      .filter(isStatus);
    if (statuses.length > 0) return aggregateFrameStatuses(statuses);
  } catch {
    // Fall through: older builds or pages where injection is refused.
  }
  const status = (await browser.tabs.sendMessage(tabId, { type: command }, { frameId: 0 })) as
    | PageTranslationStatus
    | undefined;
  if (!isStatus(status)) throw new Error('This page has not finished loading the translator.');
  return { ...status, frames: 1 };
}
