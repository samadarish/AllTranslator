import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from '../lib/settings';
import type { TranslatorSettings } from '../lib/types';

const { getStorage, setStorage } = vi.hoisted(() => ({
  getStorage: vi.fn(),
  setStorage: vi.fn(async () => undefined),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: getStorage, set: setStorage } },
  },
}));

const SETTINGS_KEY = 'fastAiTranslator.settings';

describe('translator settings', () => {
  beforeEach(() => {
    getStorage.mockReset();
    setStorage.mockClear();
  });

  it.each([
    [undefined, 300], [0, 0], [1, 1], [0.1, 1], [90.6, 91], [600, 600],
    [86_400, 86_400], [100_000, 86_400], [-1, 300], [NaN, 300], [Infinity, 300],
    [-Infinity, 300], ['0', 300], [null, 300],
  ])('normalizes the request timeout %s to %s seconds', (input, expected) => {
    expect(sanitizeSettings({ requestTimeoutSeconds: input as number }).requestTimeoutSeconds).toBe(expected);
  });

  it('migrates existing installs to five minutes without changing their provider choices', async () => {
    getStorage.mockResolvedValue({
      [SETTINGS_KEY]: { model: 'chosen-model', imageModel: 'vision-model', concurrency: 3, _schemaVersion: 7 },
    });
    await expect(loadSettings()).resolves.toMatchObject({
      model: 'chosen-model', imageModel: 'vision-model', concurrency: 3, requestTimeoutSeconds: 300,
    });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ requestTimeoutSeconds: 300, _schemaVersion: 8 }),
    });
  });

  it.each([0, 600])('persists and reloads the %s-second timeout', async (requestTimeoutSeconds) => {
    const saved = await saveSettings({ requestTimeoutSeconds });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ requestTimeoutSeconds, _schemaVersion: 8 }),
    });
    getStorage.mockResolvedValue({ [SETTINGS_KEY]: { ...saved, _schemaVersion: 8 } });
    await expect(loadSettings()).resolves.toMatchObject({ requestTimeoutSeconds });
  });

  it.each([
    [0, 0], [0.2, 1], [12.8, 13], [365, 365], [999, 365], [-1, 1],
    [NaN, 30], [Infinity, 30], [undefined, 30], [null, 30], ['0', 30], ['', 30],
  ])('normalizes a cache lifetime of %s to %s days', (input, expected) => {
    expect(sanitizeSettings({ cacheTtlDays: input as number }).cacheTtlDays).toBe(expected);
  });

  it.each([0, 1, 90, 365])('keeps a %s-day cache lifetime through model changes', async (cacheTtlDays) => {
    const saved = await saveSettings({ cacheTtlDays, model: 'model-a' });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ cacheTtlDays }),
    });
    getStorage.mockResolvedValue({ [SETTINGS_KEY]: { ...saved, _schemaVersion: 8 } });
    const loaded = await loadSettings();
    expect(loaded.cacheTtlDays).toBe(cacheTtlDays);
    await expect(saveSettings({ ...loaded, model: 'model-b' })).resolves.toMatchObject({ cacheTtlDays });
  });

  it('defaults to eight concurrent requests and clamps the turbo range', () => {
    expect(DEFAULT_SETTINGS.concurrency).toBe(8);
    expect(DEFAULT_SETTINGS.writingTranslatorEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.imageTranslatorEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.imageModel).toBe('');
    expect(DEFAULT_SETTINGS.reasoningEffort).toBe('');
    expect(DEFAULT_SETTINGS.englishPagePolicy).toBe('strong-evidence');
    expect(sanitizeSettings({ concurrency: 0 }).concurrency).toBe(1);
    expect(sanitizeSettings({ concurrency: 24 }).concurrency).toBe(24);
    expect(sanitizeSettings({ concurrency: 40 }).concurrency).toBe(24);
  });

  it('migrates the unversioned legacy default from three to eight once', async () => {
    getStorage.mockResolvedValue({
      [SETTINGS_KEY]: { model: 'fast-model', concurrency: 3 },
    });

    await expect(loadSettings()).resolves.toMatchObject({
      model: 'fast-model',
      concurrency: 8,
    });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({
        concurrency: 8,
        writingTranslatorEnabled: true,
        imageTranslatorEnabled: true,
        imageModel: '',
        reasoningEffort: '',
        englishPagePolicy: 'strong-evidence',
        _schemaVersion: 8,
      }),
    });
  });

  it('preserves non-default legacy and versioned concurrency choices', async () => {
    getStorage.mockResolvedValueOnce({
      [SETTINGS_KEY]: { concurrency: 5 },
    });
    await expect(loadSettings()).resolves.toMatchObject({ concurrency: 5 });
    expect(setStorage).toHaveBeenCalledOnce();

    setStorage.mockClear();
    getStorage.mockResolvedValueOnce({
      [SETTINGS_KEY]: { concurrency: 3, _schemaVersion: 2 },
    });
    await expect(loadSettings()).resolves.toMatchObject({ concurrency: 3 });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ concurrency: 3, _schemaVersion: 8 }),
    });
  });

  it('marks newly saved settings with the current schema version', async () => {
    const saved = await saveSettings({ concurrency: 24 });

    expect(saved.concurrency).toBe(24);
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ concurrency: 24, _schemaVersion: 8 }),
    });
  });

  it('preserves an intentional image model while adding image defaults to older settings', async () => {
    getStorage.mockResolvedValue({
      [SETTINGS_KEY]: {
        model: 'text-model',
        imageModel: 'vision-model',
        imageTranslatorEnabled: false,
        _schemaVersion: 3,
      },
    });

    await expect(loadSettings()).resolves.toMatchObject({
      model: 'text-model',
      imageModel: 'vision-model',
      imageTranslatorEnabled: false,
    });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({
        imageModel: 'vision-model',
        imageTranslatorEnabled: false,
        _schemaVersion: 8,
      }),
    });
  });

  it('migrates version 4 installs to the strong-evidence English page policy', async () => {
    getStorage.mockResolvedValue({
      [SETTINGS_KEY]: { model: 'fast-model', _schemaVersion: 4 },
    });

    await expect(loadSettings()).resolves.toMatchObject({
      model: 'fast-model',
      englishPagePolicy: 'strong-evidence',
    });
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({
        englishPagePolicy: 'strong-evidence',
        _schemaVersion: 8,
      }),
    });
  });

  it('accepts known English page policies and rejects malformed stored values', async () => {
    expect(sanitizeSettings({ englishPagePolicy: 'strict' }).englishPagePolicy).toBe('strict');
    getStorage.mockResolvedValue({
      [SETTINGS_KEY]: {
        englishPagePolicy: 'translate-everything' as TranslatorSettings['englishPagePolicy'],
        _schemaVersion: 6,
      },
    });

    await expect(loadSettings()).resolves.toMatchObject({
      englishPagePolicy: 'strong-evidence',
    });
  });

  it('accepts known reasoning efforts and falls back to the provider default', () => {
    expect(sanitizeSettings({ reasoningEffort: 'high' }).reasoningEffort).toBe('high');
    expect(
      sanitizeSettings({ reasoningEffort: 'unsupported' as TranslatorSettings['reasoningEffort'] })
        .reasoningEffort,
    ).toBe('');
  });

  it('migrates version 6 with English in the first writing shortcut and the rest unassigned', async () => {
    getStorage.mockResolvedValue({ [SETTINGS_KEY]: { model: 'fast-model', _schemaVersion: 6 } });
    const loaded = await loadSettings();
    expect(loaded.writingShortcuts).toEqual([{ code: 'en', name: 'English' }, ...Array(8).fill(null)]);
    expect(setStorage).toHaveBeenCalledWith({
      [SETTINGS_KEY]: expect.objectContaining({ writingShortcuts: loaded.writingShortcuts, _schemaVersion: 8 }),
    });
  });

  it('saves assignments, custom languages, and intentionally unassigned slots', async () => {
    const saved = await saveSettings({ writingShortcuts: [null, { code: 'HI', name: 'Hindi' }, { code: 'eo', name: 'Esperanto' }] });
    getStorage.mockResolvedValue({ [SETTINGS_KEY]: { ...saved, _schemaVersion: 8 } });
    const loaded = await loadSettings();
    expect(loaded.writingShortcuts).toEqual([
      null, { code: 'hi', name: 'Hindi' }, { code: 'eo', name: 'Esperanto' }, ...Array(6).fill(null),
    ]);
    expect(sanitizeSettings({ writingShortcuts: [] }).writingShortcuts).toEqual(Array(9).fill(null));
  });

  it('sanitizes malformed shortcut entries without shifting their slots', () => {
    const invalid = [42, { code: null }, { code: 'en', name: 123 }, { code: 'invalid code', name: 'Invalid' }, { code: 'fr', name: 'French' }];
    expect(sanitizeSettings({ writingShortcuts: invalid as TranslatorSettings['writingShortcuts'] }).writingShortcuts)
      .toEqual([null, null, null, null, { code: 'fr', name: 'French' }, ...Array(4).fill(null)]);
    expect(sanitizeSettings({ writingShortcuts: Array(12).fill(null) }).writingShortcuts).toHaveLength(9);
  });
});
