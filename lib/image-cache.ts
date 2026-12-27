import { cacheHash } from './cache-utils';
import { IMAGE_CACHE_MAX_BYTES, IMAGE_CACHE_MAX_ENTRIES, IMAGE_PROMPT_VERSION } from './constants';
import { sessionCache, TranslationMemory } from './session-cache';
import type { ImageTranslationRequest, ImageTranslationResult } from './types';

export function imageCacheKey(
  request: ImageTranslationRequest,
  apiBaseUrl: string,
): Promise<string> {
  return cacheHash(JSON.stringify({
    promptVersion: IMAGE_PROMPT_VERSION,
    apiBaseUrl,
    target: request.targetLanguage,
    image: request.imageDataUrl,
  }));
}

export class ImageTranslationCache extends TranslationMemory<ImageTranslationResult> {
  constructor(maxEntries = IMAGE_CACHE_MAX_ENTRIES, maxBytes = IMAGE_CACHE_MAX_BYTES) {
    super(maxEntries, maxBytes);
  }
}

export const imageTranslationCache = sessionCache(
  'fastAiTranslator.imageCache',
  new ImageTranslationCache(),
);
