import { cacheHash } from './cache-utils';
import { DRAFT_CACHE_MAX_BYTES, DRAFT_CACHE_MAX_ENTRIES } from './constants';
import { sessionCache, TranslationMemory } from './session-cache';
import type { DraftTranslationRequest } from './types';

export function draftCacheKey(request: DraftTranslationRequest, apiBaseUrl: string): Promise<string> {
  return cacheHash(JSON.stringify({
    apiBaseUrl,
    target: request.targetLanguage,
    text: request.text,
  }));
}

export class DraftTranslationCache extends TranslationMemory<string> {
  constructor(maxEntries = DRAFT_CACHE_MAX_ENTRIES, maxBytes = DRAFT_CACHE_MAX_BYTES) {
    super(maxEntries, maxBytes);
  }
}

export const draftTranslationCache = sessionCache(
  'fastAiTranslator.draftCache',
  new DraftTranslationCache(),
);
