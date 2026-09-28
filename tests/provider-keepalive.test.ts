import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withProviderKeepAlive } from '../lib/provider-keepalive';

const { getPlatformInfo } = vi.hoisted(() => ({ getPlatformInfo: vi.fn(async () => ({})) }));
vi.mock('wxt/browser', () => ({ browser: { runtime: { getPlatformInfo } } }));

describe('provider worker lifetime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getPlatformInfo.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('shares activity across pending requests and stops after the last completion', async () => {
    let finishFirst!: (value: string) => void;
    let finishSecond!: (value: string) => void;
    const first = withProviderKeepAlive(() => new Promise<string>((resolve) => { finishFirst = resolve; }));
    const second = withProviderKeepAlive(() => new Promise<string>((resolve) => { finishSecond = resolve; }));
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
    finishFirst('first');
    await expect(first).resolves.toBe('first');
    await vi.advanceTimersByTimeAsync(25_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
    finishSecond('second');
    await expect(second).resolves.toBe('second');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
  });

  it('releases the worker after a request fails or is cancelled', async () => {
    let fail!: (error: Error) => void;
    const pending = withProviderKeepAlive(() => new Promise((_, reject) => { fail = reject; }));
    const rejection = expect(pending).rejects.toThrow('Cancelled');
    await vi.advanceTimersByTimeAsync(25_000);
    fail(new Error('Cancelled'));
    await rejection;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up synchronous failures and can start another request', async () => {
    await expect(withProviderKeepAlive(() => { throw new Error('Invalid request'); })).rejects.toThrow('Invalid request');
    expect(vi.getTimerCount()).toBe(0);
    await expect(withProviderKeepAlive(async () => 'ok')).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });
});
