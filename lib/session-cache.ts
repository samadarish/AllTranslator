import { browser } from 'wxt/browser';
import { expirationCutoff } from './cache-utils';

interface CacheEntry<T> {
  value: T;
  createdAt: number;
  size: number;
}

export class TranslationMemory<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private bytes = 0;

  constructor(private readonly maxEntries: number, private readonly maxBytes: number) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return structuredClone(entry.value);
  }

  set(key: string, value: T, createdAt = Date.now()): void {
    const size = new TextEncoder().encode(key + JSON.stringify(value)).byteLength;
    if (size > this.maxBytes || this.maxEntries < 1) return;
    this.remove(key);
    this.entries.set(key, { value: structuredClone(value), createdAt, size });
    this.bytes += size;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.remove(oldest);
    }
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.size;
    this.entries.delete(key);
  }

  prune(days: number): void {
    const cutoff = expirationCutoff(days);
    for (const [key, entry] of this.entries) {
      if (entry.createdAt < cutoff) this.remove(key);
    }
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }

  snapshot(): Array<[string, CacheEntry<T>]> {
    return Array.from(this.entries);
  }

  get size(): number {
    return this.entries.size;
  }

  get byteSize(): number {
    return this.bytes;
  }
}

// Session storage is private to extension contexts and lives in RAM across worker stops.
// Never fall back to disk for draft or image results.
export function sessionCache<T>(name: string, memory: TranslationMemory<T>) {
  let loaded = false;
  let pending = Promise.resolve();

  // Order restores, writes and clears so a late write cannot undo a user's clear.
  function run<R>(task: () => Promise<R>): Promise<R> {
    const result = pending.then(task);
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  async function restore(): Promise<void> {
    if (loaded) return;
    loaded = true;
    try {
      const stored = await browser.storage.session?.get<Record<string, Array<[string, CacheEntry<T>]>>>(name);
      for (const [key, entry] of stored?.[name] ?? []) {
        memory.set(key, entry.value, entry.createdAt);
      }
    } catch {
      // The in-worker cache is still usable when session storage is unavailable.
    }
  }

  async function save(): Promise<void> {
    try {
      await browser.storage.session?.set({ [name]: memory.snapshot() });
    } catch {
      // A browser quota may be smaller than our memory budget. Drop any stale snapshot.
      await browser.storage.session?.remove(name).catch(() => undefined);
    }
  }

  async function prune(days: number): Promise<void> {
    await restore();
    const before = memory.size;
    memory.prune(days);
    if (memory.size !== before) await save();
  }

  return {
    get: (key: string, days: number) => run(async () => {
      await prune(days);
      return memory.get(key);
    }),
    set: (key: string, value: T) => run(async () => {
      await restore();
      memory.set(key, value);
      await save();
    }),
    prune: (days: number) => run(() => prune(days)),
    clear: () => run(async () => {
      loaded = true;
      memory.clear();
      await browser.storage.session?.remove(name);
    }),
  };
}
