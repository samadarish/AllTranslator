import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from 'idb';
import { cacheHash, expirationCutoff } from './cache-utils';
import { CACHE_MAX_BYTES, PROMPT_VERSION } from './constants';
import type { TranslationSegment, TranslatorSettings } from './types';
import { isUsefulEnglishTranslation } from './translation-validation';

interface CacheRecord {
  key: string;
  // Only legacy rows need a plaintext source to recover their model-specific keys.
  source?: string;
  translation: string;
  createdAt: number;
  lastAccessed: number;
  size: number;
}

interface TranslatorCacheDb extends DBSchema {
  translations: {
    key: string;
    value: CacheRecord;
    indexes: {
      'by-last-accessed': number;
      'by-legacy-source': string;
    };
  };
}

const HOT_CACHE_MAX_ENTRIES = 500;

function normalizeSource(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export async function buildCacheKey(text: string, settings: TranslatorSettings): Promise<string> {
  const hash = await cacheHash(normalizeSource(text));
  return `page:${PROMPT_VERSION}:${settings.targetLanguage}:${hash}`;
}

function pageRecord(key: string, translation: string, createdAt: number, lastAccessed = createdAt): CacheRecord {
  return { key, translation, createdAt, lastAccessed, size: key.length + translation.length * 2 };
}

// The old key normalized whitespace, but its stored source did not. Bound the working
// set during upgrade and let IndexedDB index all already-normalized rows directly.
async function normalizeLegacySources(
  store: IDBPObjectStore<TranslatorCacheDb, 'translations'[], 'translations', 'versionchange'>,
): Promise<void> {
  const batchSize = 2_048;
  let range: IDBKeyRange | undefined;
  while (true) {
    const records = await store.getAll(range, batchSize);
    const writes = [];
    for (const record of records) {
      if (typeof record.source !== 'string') continue;
      const source = normalizeSource(record.source);
      if (source !== record.source) writes.push(store.put({ ...record, source }));
    }
    await Promise.all(writes);
    if (records.length < batchSize) return;
    range = IDBKeyRange.lowerBound(records[records.length - 1]!.key, true);
  }
}

// Old model keys can't be decoded, but the original source text was stored alongside them.
// Only convert matching rows, preserving their age and removing duplicates atomically.
async function readAndMigrate(
  store: IDBPObjectStore<TranslatorCacheDb, ['translations'], 'translations', 'readwrite'>,
  key: string,
  text: string,
): Promise<CacheRecord | undefined> {
  const source = normalizeSource(text);
  const [current, legacy] = await Promise.all([
    store.get(key),
    store.index('by-legacy-source').getAll(source),
  ]);
  if (!legacy.length) return current;

  const candidates = current ? [current, ...legacy] : legacy;
  candidates.sort((a, b) => b.createdAt - a.createdAt || b.lastAccessed - a.lastAccessed);
  const best = candidates.find((entry) => isUsefulEnglishTranslation(source, entry.translation));
  await Promise.all(legacy.map((entry) => store.delete(entry.key)));
  if (!best) return current;
  if (best === current && !current.source) return current;
  const record = pageRecord(key, best.translation, best.createdAt, best.lastAccessed);
  await store.put(record);
  return record;
}

export class TranslationCache {
  private databasePromise?: Promise<IDBPDatabase<TranslatorCacheDb>>;
  private hasLegacyEntries = false;
  private readonly hot = new Map<string, CacheRecord>();
  private readonly pendingTouches = new Set<string>();
  private readonly pendingDeletes = new Set<string>();
  private maintenanceTimer?: ReturnType<typeof setTimeout>;
  private maintenanceEpoch = 0;

  private database(): Promise<IDBPDatabase<TranslatorCacheDb>> {
    this.databasePromise ??= openDB<TranslatorCacheDb>('fast-ai-translator', 2, {
      upgrade(database, oldVersion, _version, transaction) {
        const store = oldVersion === 0
          ? database.createObjectStore('translations', { keyPath: 'key' })
          : transaction.objectStore('translations');
        if (oldVersion === 0) store.createIndex('by-last-accessed', 'lastAccessed');
        store.createIndex('by-legacy-source', 'source');
        if (oldVersion === 1) void normalizeLegacySources(store).catch(() => transaction.abort());
      },
    }).then(async (database) => {
      this.hasLegacyEntries = Boolean(await database.getKeyFromIndex(
        'translations', 'by-legacy-source', IDBKeyRange.lowerBound(''),
      ));
      return database;
    });
    return this.databasePromise;
  }

  private remember(record: CacheRecord): void {
    this.hot.delete(record.key);
    this.hot.set(record.key, record);
    while (this.hot.size > HOT_CACHE_MAX_ENTRIES) {
      const oldest = this.hot.keys().next().value as string | undefined;
      if (!oldest) break;
      this.hot.delete(oldest);
    }
  }

  private deferMaintenance(touches: Iterable<string>, deletes: Iterable<string>): void {
    for (const key of touches) {
      if (!this.pendingDeletes.has(key)) this.pendingTouches.add(key);
    }
    for (const key of deletes) {
      this.pendingTouches.delete(key);
      this.pendingDeletes.add(key);
    }
    if (this.maintenanceTimer || (!this.pendingTouches.size && !this.pendingDeletes.size)) return;
    this.maintenanceTimer = setTimeout(() => {
      this.maintenanceTimer = undefined;
      void this.flushMaintenance(this.maintenanceEpoch);
    }, 0);
  }

  private async flushMaintenance(epoch: number): Promise<void> {
    const touches = [...this.pendingTouches];
    const deletes = [...this.pendingDeletes];
    this.pendingTouches.clear();
    this.pendingDeletes.clear();
    if (!touches.length && !deletes.length) return;

    try {
      const database = await this.database();
      if (epoch !== this.maintenanceEpoch) return;
      const transaction = database.transaction('translations', 'readwrite');
      const now = Date.now();
      await Promise.all([
        ...deletes.map((key) => transaction.store.delete(key)),
        ...touches.map(async (key) => {
          const record = await transaction.store.get(key);
          if (!record) return;
          record.lastAccessed = now;
          await transaction.store.put(record);
        }),
      ]);
      await transaction.done;
    } catch {
      // Cache maintenance is best effort and never blocks a translation.
    }
  }

  async getMany(
    segments: TranslationSegment[],
    settings: TranslatorSettings,
  ): Promise<Record<string, string>> {
    if (!settings.useCache || segments.length === 0) return {};
    const epoch = this.maintenanceEpoch;
    const keys = await Promise.all(segments.map((segment) => buildCacheKey(segment.text, settings)));
    const expiresBefore = expirationCutoff(settings.cacheTtlDays);
    const translations: Record<string, string> = {};
    const missing = new Map<string, TranslationSegment[]>();
    const touches = new Set<string>();
    const deletes = new Set<string>();

    segments.forEach((segment, index) => {
      const key = keys[index];
      if (!key) return;
      const record = this.hot.get(key);
      if (
        record &&
        record.createdAt >= expiresBefore &&
        isUsefulEnglishTranslation(segment.text, record.translation)
      ) {
        translations[segment.id] = record.translation;
        this.remember(record);
        touches.add(key);
        return;
      }
      if (record) {
        this.hot.delete(key);
      }
      missing.set(key, [...(missing.get(key) ?? []), segment]);
    });

    if (missing.size > 0) {
      const database = await this.database();
      // Only English prompt v2 used the old model-specific key format.
      const migration = this.hasLegacyEntries && PROMPT_VERSION === 2 && settings.targetLanguage === 'English'
        ? database.transaction('translations', 'readwrite')
        : undefined;
      const transaction = migration ?? database.transaction('translations', 'readonly');
      await Promise.all(
        [...missing].map(async ([key, matchingSegments]) => {
          const record = migration
            ? await readAndMigrate(migration.store, key, matchingSegments[0]!.text)
            : await transaction.store.get(key);
          if (!record || epoch !== this.maintenanceEpoch) return;
          const validSegments = matchingSegments.filter((segment) =>
            isUsefulEnglishTranslation(segment.text, record.translation),
          );
          if (record.createdAt < expiresBefore || validSegments.length !== matchingSegments.length) {
            deletes.add(key);
            return;
          }
          this.remember(record);
          touches.add(key);
          for (const segment of validSegments) translations[segment.id] = record.translation;
        }),
      );
      await transaction.done;
    }

    if (epoch !== this.maintenanceEpoch) return {};
    this.deferMaintenance(touches, deletes);
    return translations;
  }

  async putMany(
    segments: TranslationSegment[],
    translations: Record<string, string>,
    settings: TranslatorSettings,
  ): Promise<void> {
    if (!settings.useCache || segments.length === 0) return;
    const epoch = this.maintenanceEpoch;
    const database = await this.database();
    const now = Date.now();
    const records = await Promise.all(
      segments.map(async (segment) => {
        const translation = translations[segment.id];
        if (!translation || !isUsefulEnglishTranslation(segment.text, translation)) return undefined;
        const key = await buildCacheKey(segment.text, settings);
        return pageRecord(key, translation, now);
      }),
    );
    if (epoch !== this.maintenanceEpoch) return;
    const transaction = database.transaction('translations', 'readwrite');
    await Promise.all(
      records
        .filter((record): record is CacheRecord => Boolean(record))
        .map((record) => {
          this.pendingDeletes.delete(record.key);
          this.remember(record);
          return transaction.store.put(record);
        }),
    );
    await transaction.done;
  }

  async prune(settings: TranslatorSettings): Promise<void> {
    const database = await this.database();
    const transaction = database.transaction('translations', 'readwrite');
    const records = await transaction.store.getAll();
    const expiresBefore = expirationCutoff(settings.cacheTtlDays);
    const valid = records.filter((record) => record.createdAt >= expiresBefore);
    let totalSize = valid.reduce((total, record) => total + record.size, 0);
    const deleteKeys = records
      .filter((record) => record.createdAt < expiresBefore)
      .map((record) => record.key);
    if (totalSize > CACHE_MAX_BYTES) valid.sort((a, b) => a.lastAccessed - b.lastAccessed);
    for (const record of valid) {
      if (totalSize <= CACHE_MAX_BYTES) break;
      totalSize -= record.size;
      deleteKeys.push(record.key);
    }

    await Promise.all(deleteKeys.map((key) => transaction.store.delete(key)));
    await transaction.done;
    this.hot.clear();
  }

  async clear(): Promise<void> {
    this.maintenanceEpoch += 1;
    if (this.maintenanceTimer) clearTimeout(this.maintenanceTimer);
    this.maintenanceTimer = undefined;
    this.pendingTouches.clear();
    this.pendingDeletes.clear();
    this.hot.clear();
    const database = await this.database();
    await database.clear('translations');
    this.hasLegacyEntries = false;
  }
}

export const translationCache = new TranslationCache();
