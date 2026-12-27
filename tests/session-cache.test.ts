import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionCache, TranslationMemory } from '../lib/session-cache';

const { session, data, local } = vi.hoisted(() => {
  const data: Record<string, unknown> = {};
  return {
    data,
    session: {
      get: vi.fn(async () => structuredClone(data)),
      set: vi.fn(async (values: Record<string, unknown>) => {
        Object.assign(data, structuredClone(values));
      }),
      remove: vi.fn(async (name: string) => { delete data[name]; }),
    },
    local: { set: vi.fn() },
  };
});

vi.mock('wxt/browser', () => ({ browser: { storage: { session, local } } }));

const open = () => sessionCache('test', new TranslationMemory<string>(2, 1000));

describe('private translation session memory', () => {
  beforeEach(() => {
    delete data.test;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    expect(local.set).not.toHaveBeenCalled();
  });

  it('resumes bounded results after a worker restart and clears them across restarts', async () => {
    const first = open();
    await first.set('one', 'First');
    await first.set('two', 'Second');
    const next = open();
    await expect(next.get('one', 30)).resolves.toBe('First');
    await next.set('three', 'Third');
    const restarted = open();
    await expect(restarted.get('two', 30)).resolves.toBeUndefined();
    await expect(restarted.get('one', 30)).resolves.toBe('First');
    await expect(restarted.get('three', 30)).resolves.toBe('Third');
    await restarted.clear();
    await expect(open().get('three', 30)).resolves.toBeUndefined();
    expect(data).toEqual({});
  });

  it('preserves creation times and applies finite and unlimited expiry on restore', async () => {
    await open().set('one', 'First');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 730 * 86_400_000);
    await open().prune(0);
    await expect(open().get('one', 0)).resolves.toBe('First');
    await open().prune(365);
    await expect(open().get('one', 0)).resolves.toBeUndefined();
  });

  it('keeps the worker cache usable on a browser quota failure and drops stale snapshots', async () => {
    const cache = open();
    await cache.set('one', 'First');
    session.set.mockRejectedValueOnce(new Error('Quota exceeded'));
    await cache.set('one', 'Replacement');
    await expect(cache.get('one', 0)).resolves.toBe('Replacement');
    await expect(open().get('one', 0)).resolves.toBeUndefined();
  });

  it('serializes overlapping writes and a subsequent clear', async () => {
    const cache = open();
    await Promise.all([cache.set('one', 'First'), cache.set('two', 'Second'), cache.clear()]);
    expect(data).toEqual({});
    await expect(cache.get('one', 0)).resolves.toBeUndefined();
  });
});
