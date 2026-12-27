import { openDB } from 'idb';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationCache, buildCacheKey } from '../lib/cache';
import { CACHE_MAX_BYTES } from '../lib/constants';
import { DEFAULT_SETTINGS } from '../lib/settings';

const settings = { ...DEFAULT_SETTINGS, model: 'gpt-5-nano' };
const unlimited = { ...settings, cacheTtlDays: 0 };
const day = 86_400_000;

function storedRecord(key: string, source: string, translation: string, createdAt: number) {
  return {
    key, source, translation, createdAt, lastAccessed: createdAt,
    size: key.length + (source.length + translation.length) * 2,
  };
}

function legacyDatabase() {
  return openDB('fast-ai-translator', 1, {
    upgrade(db) {
      const store = db.createObjectStore('translations', { keyPath: 'key' });
      store.createIndex('by-last-accessed', 'lastAccessed');
    },
  });
}

describe('translation memory', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shares cache keys across models', async () => {
    const first = await buildCacheKey('Bonjour', settings);
    const second = await buildCacheKey('Bonjour', { ...settings, model: 'gpt-5-mini' });
    expect(first).toBe(second);
  });

  it('shares cache keys across reasoning effort levels but keeps different text separate', async () => {
    const first = await buildCacheKey('Bonjour', settings);
    const second = await buildCacheKey('Bonjour', { ...settings, reasoningEffort: 'high' });
    expect(first).toBe(second);
    expect(first).not.toBe(await buildCacheKey('Bonsoir', settings));
  });

  it('recovers the newest useful translation from old model keys without resetting its age', async () => {
    const db = await legacyDatabase();
    const time = Date.now() - 5 * day;
    const source = '操作  成功';
    await db.put('translations', storedRecord('a'.repeat(64), source, 'Success', time - 1));
    await db.put('translations', storedRecord('b'.repeat(64), source, 'Operation successful', time));
    await db.put('translations', storedRecord('c'.repeat(64), source, source, time + 1));
    db.close();
    const cache = new TranslationCache();
    const segments = [{ id: 'other-id', text: ' 操作 成功 ' }];
    await expect(cache.getMany(segments, { ...settings, model: 'another-model' })).resolves.toEqual({
      'other-id': 'Operation successful',
    });
    const upgraded = await openDB('fast-ai-translator');
    expect(await upgraded.getAll('translations')).toEqual([
      expect.objectContaining({
        key: await buildCacheKey(source, settings), translation: 'Operation successful', createdAt: time,
      }),
    ]);
    upgraded.close();
    await expect(new TranslationCache().getMany(segments, { ...settings, cacheTtlDays: 3 }))
      .resolves.toEqual({});
  });

  it('converts only requested legacy entries without overwriting a newer shared translation', async () => {
    const db = await legacyDatabase();
    const time = Date.now();
    const key = await buildCacheKey('Bonjour', settings);
    await db.put('translations', { key, translation: 'Hello', createdAt: time, lastAccessed: time, size: 100 });
    const transaction = db.transaction('translations', 'readwrite');
    for (let i = 0; i < 300; i += 1) {
      const legacyKey = i.toString(16).padStart(64, '0');
      const record = i === 299
        ? storedRecord(legacyKey, 'Bonsoir', 'Good evening', time)
        : storedRecord(legacyKey, 'Bonjour', 'Hi', time - i - 1);
      void transaction.store.put(record);
    }
    await transaction.done;
    db.close();
    await expect(new TranslationCache().getMany([{ id: 'a', text: 'Bonjour' }], settings))
      .resolves.toEqual({ a: 'Hello' });
    const upgraded = await openDB('fast-ai-translator');
    expect(await upgraded.count('translations')).toBe(2);
    expect(await upgraded.countFromIndex('translations', 'by-legacy-source')).toBe(1);
    await expect(new TranslationCache().getMany([{ id: 'b', text: 'Bonsoir' }], settings))
      .resolves.toEqual({ b: 'Good evening' });
    expect(await upgraded.countFromIndex('translations', 'by-legacy-source')).toBe(0);
    upgraded.close();
  });

  it('keeps unlimited entries in memory, on disk and after scheduled pruning', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 'a', text: '你好' }];
    await cache.putMany(segments, { a: 'Hello' }, settings);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3650 * day);
    const changed = { ...unlimited, model: 'other-model', reasoningEffort: 'high' as const };
    await expect(cache.getMany(segments, changed)).resolves.toEqual({ a: 'Hello' });
    await cache.prune(changed);
    await expect(new TranslationCache().getMany(segments, changed)).resolves.toEqual({ a: 'Hello' });
    await cache.clear();
    await expect(new TranslationCache().getMany(segments, changed)).resolves.toEqual({});
  });

  it('respects the finite lifetime again after switching back from Unlimited', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 'a', text: 'Bonjour' }];
    await cache.putMany(segments, { a: 'Hello' }, unlimited);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * day);
    await expect(cache.getMany(segments, settings)).resolves.toEqual({});
    await cache.prune(settings);
    await expect(new TranslationCache().getMany(segments, unlimited)).resolves.toEqual({});
  });

  it('still evicts the least recently used page translations at the storage limit', async () => {
    const db = await legacyDatabase();
    const older = storedRecord(await buildCacheKey('Bonjour', settings), 'Bonjour', 'Hello', 1);
    const newer = storedRecord(await buildCacheKey('Bonsoir', settings), 'Bonsoir', 'Good evening', 2);
    await db.put('translations', { ...older, size: CACHE_MAX_BYTES });
    await db.put('translations', newer);
    db.close();
    await new TranslationCache().prune(unlimited);
    const upgraded = await openDB('fast-ai-translator');
    expect(await upgraded.getAll('translations')).toEqual([newer]);
    upgraded.close();
  });

  it('stores and retrieves translated segments', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 's1', text: 'Bonjour' }];
    await cache.putMany(segments, { s1: 'Hello' }, settings);
    await expect(cache.getMany(segments, settings)).resolves.toEqual({ s1: 'Hello' });
  });

  it('serves repeated lookups from the bounded hot cache', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 's1', text: 'Bonjour' }];
    await cache.putMany(segments, { s1: 'Hello' }, settings);

    await expect(cache.getMany(segments, settings)).resolves.toEqual({ s1: 'Hello' });
    await expect(cache.getMany([{ id: 's2', text: 'Bonjour' }], settings)).resolves.toEqual({
      s2: 'Hello',
    });
  });

  it('returns one cached value for duplicate text IDs', async () => {
    const cache = new TranslationCache();
    await cache.putMany([{ id: 's1', text: 'Bonjour' }], { s1: 'Hello' }, settings);

    await expect(
      cache.getMany(
        [
          { id: 's1', text: 'Bonjour' },
          { id: 's2', text: 'Bonjour' },
        ],
        settings,
      ),
    ).resolves.toEqual({ s1: 'Hello', s2: 'Hello' });
  });

  it('does not read or write when caching is disabled', async () => {
    const cache = new TranslationCache();
    const disabled = { ...settings, useCache: false };
    const segments = [{ id: 's1', text: 'Bonjour' }];
    await cache.putMany(segments, { s1: 'Hello' }, disabled);
    await expect(cache.getMany(segments, disabled)).resolves.toEqual({});
  });

  it('does not repopulate the cache when a clear interrupts a pending page write', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 'a', text: 'Bonjour' }];
    const pending = cache.putMany(segments, { a: 'Hello' }, settings);
    await cache.clear();
    await pending;
    await expect(cache.getMany(segments, unlimited)).resolves.toEqual({});
    await expect(new TranslationCache().getMany(segments, unlimited)).resolves.toEqual({});
  });

  it('prevents an unusable result from overwriting a good translation from another model', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 'a', text: '帮助中心' }];
    await cache.putMany(segments, { a: 'Help center' }, settings);
    await cache.putMany(segments, { a: '帮助中心' }, { ...settings, model: 'another-model' });
    await expect(new TranslationCache().getMany(segments, unlimited)).resolves.toEqual({ a: 'Help center' });
  });

  it('rejects output that is still in the source language', async () => {
    const cache = new TranslationCache();
    const segments = [{ id: 's1', text: '大量出售官方账号' }];
    await cache.putMany(segments, { s1: '大量出售官方账号' }, settings);

    await expect(cache.getMany(segments, settings)).resolves.toEqual({});
  });
});
