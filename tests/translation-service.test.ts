import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCache,
  invalidateTranslationContext,
  lookupTranslations,
  testConnection,
  translateBatch,
  translateDraft,
  translateImage,
} from '../lib/translation-service';

const { getStorage, setStorage } = vi.hoisted(() => ({
  getStorage: vi.fn(async (key: string): Promise<Record<string, unknown>> => {
    if (key === 'fastAiTranslator.settings') {
      return {
        [key]: {
          apiBaseUrl: 'https://api.example.com/v1',
          model: 'fast-model',
          useCache: true,
        },
      };
    }
    return { [key]: { apiKey: 'test-key' } };
  }),
  setStorage: vi.fn(async () => undefined),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: getStorage, set: setStorage } },
  },
}));

function batch(segments = [{ id: 's1', text: 'Bonjour' }]) {
  return {
    requestId: 'request-1',
    generation: 4,
    pageTitle: 'Example',
    pageLanguage: 'fr',
    targetLanguage: 'English' as const,
    segments,
  };
}

function imageRequest(requestId = 'image-1') {
  return {
    requestId,
    imageDataUrl: 'data:image/png;base64,YQ==',
    targetLanguage: { code: 'en', name: 'English' },
  };
}

function completion(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

function rejectedParameters() {
  return new Response(JSON.stringify({
    error: { message: 'Invalid request. Please check the request parameters.', type: 'invalid_request_error' },
  }), { status: 400 });
}

describe('translation service scheduling contract', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    getStorage.mockClear();
    setStorage.mockClear();
    invalidateTranslationContext();
    await clearCache();
  });

  it('returns valid IDs immediately and marks only missing IDs retryable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"translations":{"s1":"Hello"}}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const response = await translateBatch(
      batch([
        { id: 's1', text: 'Bonjour' },
        { id: 's2', text: 'Monde' },
      ]),
    );

    expect(response).toMatchObject({
      requestId: 'request-1',
      generation: 4,
      translations: { s1: 'Hello' },
      failedIds: ['s2'],
      retryableIds: ['s2'],
      error: { code: 'PARTIAL_RESPONSE' },
      requestCount: 1,
    });
  });

  it('returns rate limits as structured errors without retrying internally', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('slow down', { status: 429, headers: { 'Retry-After': '1' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await translateBatch(batch());

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(response).toMatchObject({
      translations: {},
      failedIds: ['s1'],
      retryableIds: ['s1'],
      error: { code: 'RATE_LIMITED', status: 429, retryAfterMs: 1_000 },
      requestCount: 1,
    });
  });

  it('allows the scheduler to retry a rejected Chinese page request with only the necessary fields', async () => {
    const request = batch([{ id: 's1', text: '新' }, { id: 's2', text: '新' }]);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rejectedParameters())
      .mockResolvedValueOnce(completion('{"translations":{"s1":"New"}}'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(translateBatch(request)).resolves.toMatchObject({
      error: { code: 'INVALID_REQUEST' }, retryableIds: ['s1', 's2'], requestCount: 1,
    });
    await expect(translateBatch({ ...request, retry: true })).resolves.toMatchObject({
      translations: { s1: 'New', s2: 'New' }, failedIds: [], requestCount: 1,
    });
    const retry = JSON.parse(fetchMock.mock.calls[1]![1].body);
    expect(Object.keys(retry).sort()).toEqual(['messages', 'model']);
    expect(retry.messages[0].content).toContain('Chinese');
    expect(JSON.parse(retry.messages[1].content)).toEqual({
      target_language: 'English', segments: [{ id: 's1', text: '新' }],
    });
  });

  it('looks up a whole visible set without calling the provider', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"translations":{"s1":"Hello"}}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await translateBatch(batch());
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockClear();

    const result = await lookupTranslations([
      { id: 'cached-copy', text: 'Bonjour' },
      { id: 'miss', text: 'Au revoir' },
    ]);

    expect(result.translations).toEqual({ 'cached-copy': 'Hello' });
    expect(result.cachedIds).toEqual(['cached-copy']);
    expect(result.cacheMs).toBeGreaterThanOrEqual(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports model-list and translation latency separately', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: [{ id: 'fast-model' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"translations":{"probe":"Hello, world"}}' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
    );

    const result = await testConnection();

    expect(result).toMatchObject({ ok: true, models: ['fast-model'] });
    expect(result.modelsLatencyMs).toBeGreaterThanOrEqual(0);
    expect(result.translationLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reuses provider settings until storage invalidates the context', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"translations":{"s1":"Hello"}}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    await translateBatch(batch());
    await translateBatch({ ...batch(), requestId: 'request-2' });
    expect(getStorage).toHaveBeenCalledTimes(2);

    invalidateTranslationContext();
    await translateBatch({ ...batch(), requestId: 'request-3' });
    expect(getStorage).toHaveBeenCalledTimes(4);
  });

  it('keeps target-specific draft translations in memory only', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: '{"translation":"வணக்கம்"}' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = {
      requestId: 'draft-1',
      text: 'Private draft text',
      targetLanguage: { code: 'ta', name: 'Tamil' },
    };

    await expect(translateDraft(request)).resolves.toMatchObject({
      requestId: 'draft-1',
      translation: 'வணக்கம்',
      requestCount: 1,
    });
    await expect(translateDraft({ ...request, requestId: 'draft-2' })).resolves.toMatchObject({
      requestId: 'draft-2',
      translation: 'வணக்கம்',
      requestCount: 0,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.stringify(setStorage.mock.calls)).not.toContain('Private draft text');
  });

  it.each([
    ['zh-Hans', 'Chinese (Simplified)', 'Simplified Chinese', '请发送您的地址。'],
    ['zh-Hant', 'Chinese (Traditional)', 'Traditional Chinese', '請傳送您的地址。'],
  ])('retries a copied %s draft directly and caches only the Chinese translation', async (code, name, script, translated) => {
    const request = { requestId: 'direct', text: 'Please send your address.', targetLanguage: { code, name } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(completion(JSON.stringify({ translation: request.text })))
      .mockResolvedValueOnce(completion(JSON.stringify({ translation: translated })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(translateDraft(request)).resolves.toMatchObject({
      translation: translated, requestCount: 2,
    });
    await expect(translateDraft({ ...request, requestId: 'again' })).resolves.toMatchObject({
      translation: translated, requestCount: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const messages = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).messages);
    expect(JSON.parse(messages[0][1].content)).toMatchObject({ target_language: request.targetLanguage, text: request.text });
    expect(messages[1][1].content).toBe(request.text);
    for (const [system] of messages) expect(system.content).toContain(script);
    expect(messages[1][0].content).not.toEqual(messages[0][0].content);
  });

  it.each(['not JSON', '{"translation":""}', '{"translation":"Hello again!"}', '{"translation":"Привет!"}'])(
    'recovers from an invalid Chinese reply (%s) without caching the failure',
    async (content) => {
      const request = { requestId: 'retry', text: 'Hello!', targetLanguage: { code: 'zh-CN', name: 'Chinese' } };
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(completion(content))
        .mockResolvedValueOnce(completion('{"translation":"你好！"}'));
      vi.stubGlobal('fetch', fetchMock);
      await expect(translateDraft(request)).resolves.toMatchObject({ translation: '你好！', requestCount: 2 });
    },
  );

  it('limits a failed Chinese translation to one retry and allows a fresh attempt', async () => {
    const request = { requestId: 'failed', text: 'Hi', targetLanguage: { code: 'zh-Hans', name: 'Chinese (Simplified)' } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(completion('{"translation":"Hi"}'))
      .mockResolvedValueOnce(completion('{"translation":"Hi!"}'))
      .mockResolvedValueOnce(completion('{"translation":"你好"}'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await translateDraft(request);
    expect(response).toMatchObject({ error: { code: 'INVALID_RESPONSE' }, requestCount: 2 });
    expect(response.translation).toBeUndefined();
    await expect(translateDraft(request)).resolves.toMatchObject({ translation: '你好', requestCount: 1 });
  });

  it.each([502, 503, 400, 200])('recovers from "Upstream request failed" (HTTP %s) on a direct Chinese shortcut', async (status) => {
    const request = {
      requestId: 'upstream', text: 'Can you send the invoice?',
      targetLanguage: { code: 'zh-Hans', name: 'Chinese (Simplified)' },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Upstream request failed' } }), {
        status, headers: { 'Retry-After': '0' },
      }))
      .mockResolvedValueOnce(completion('{"translation":"你能发一下发票吗？"}'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(translateDraft(request)).resolves.toMatchObject({ translation: '你能发一下发票吗？', requestCount: 2 });
    const retry = JSON.parse(fetchMock.mock.calls[1]![1].body);
    expect(retry.model).toBe('fast-model');
    expect(retry.messages[0].content).toContain('Simplified Chinese');
    expect(retry.messages[1]).toEqual({ role: 'user', content: request.text });
  });

  it('cancels a pending upstream retry when the user leaves the editor', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('Upstream request failed', {
      status: 502, headers: { 'Retry-After': '1' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const request = { requestId: 'cancel', text: 'Hi', targetLanguage: { code: 'zh-TW', name: 'Chinese' } };
    const pending = translateDraft(request, controller.signal);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).resolves.toMatchObject({ error: { code: 'CANCELLED' }, requestCount: 1 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('retries the Chinese shortcut with a minimal request when the gateway rejects parameters', async () => {
    getStorage.mockResolvedValueOnce({
      'fastAiTranslator.settings': {
        apiBaseUrl: 'https://api.example.com/v1', model: 'fast-model', reasoningEffort: 'high', _schemaVersion: 8,
      },
    });
    const request = {
      requestId: 'invalid-parameters', text: 'its about 20 orders per day',
      targetLanguage: { code: 'zh-Hans', name: 'Chinese (Simplified)' },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rejectedParameters())
      .mockResolvedValueOnce(completion('{"translation":"每天大约有20个订单。"}'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(translateDraft(request)).resolves.toMatchObject({
      translation: '每天大约有20个订单。', requestCount: 2,
    });
    const [first, second] = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(first.reasoning_effort).toBe('high');
    expect(second).toEqual({
      model: 'fast-model',
      messages: [
        { role: 'system', content: expect.stringContaining('Simplified Chinese') },
        { role: 'user', content: request.text },
      ],
    });
  });

  it('stops after two failed upstream calls and does not cache either failure', async () => {
    const request = { requestId: 'gateway', text: 'Hello', targetLanguage: { code: 'zh', name: 'Chinese' } };
    const fetchMock = vi.fn(async () => new Response('Upstream request failed', {
      status: 502, headers: { 'Retry-After': '0' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const failed = await translateDraft(request);
    expect(failed).toMatchObject({ error: { code: 'UPSTREAM_ERROR', status: 502 }, requestCount: 2 });
    expect(failed.translation).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockResolvedValueOnce(completion('{"translation":"你好"}'));
    await expect(translateDraft(request)).resolves.toMatchObject({ translation: '你好', requestCount: 1 });
  });

  it('leaves a long upstream cooldown to manual retry', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('Upstream request failed', {
      status: 503, headers: { 'Retry-After': '30' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const request = { requestId: 'cooldown', text: 'Hello', targetLanguage: { code: 'zh', name: 'Chinese' } };
    await expect(translateDraft(request)).resolves.toMatchObject({
      error: { code: 'UPSTREAM_ERROR', retryAfterMs: 30_000 }, requestCount: 1,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('leaves retries for non-Chinese writing targets unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('Upstream request failed', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    const request = { requestId: 'other', text: 'Hello', targetLanguage: { code: 'ru', name: 'Russian' } };
    await expect(translateDraft(request)).resolves.toMatchObject({ error: { status: 502 }, requestCount: 1 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 404, 429])('does not retry a client error or a rate limit (HTTP %s)', async (status) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('Request rejected', { status }));
    vi.stubGlobal('fetch', fetchMock);
    const request = { requestId: 'busy', text: 'Hi', targetLanguage: { code: 'zh-TW', name: 'Chinese' } };
    await expect(translateDraft(request)).resolves.toMatchObject({ error: { status }, requestCount: 1 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects oversized drafts before provider dispatch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      translateDraft({
        requestId: 'too-long',
        text: 'x'.repeat(8_001),
        targetLanguage: { code: 'en', name: 'English' },
      }),
    ).resolves.toMatchObject({
      error: { code: 'DRAFT_TOO_LONG' },
      requestCount: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the dedicated image model and caches image results only in memory', async () => {
    getStorage.mockImplementation(async (key: string) => {
      if (key === 'fastAiTranslator.settings') {
        return {
          [key]: {
            apiBaseUrl: 'https://api.example.com/v1',
            model: 'text-model',
            imageModel: 'gpt-5.6-luna',
            _schemaVersion: 4,
          },
        };
      }
      return { [key]: { apiKey: 'test-key' } };
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"has_text":true,"source_language":"Spanish","translation":"Private image text"}',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(translateImage(imageRequest())).resolves.toMatchObject({
      requestId: 'image-1',
      hasText: true,
      sourceLanguage: 'Spanish',
      translation: 'Private image text',
      requestCount: 1,
    });
    await expect(translateImage(imageRequest('image-2'))).resolves.toMatchObject({
      requestId: 'image-2',
      translation: 'Private image text',
      requestCount: 0,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { model: string };
    expect(body.model).toBe('gpt-5.6-luna');
    expect(JSON.stringify(setStorage.mock.calls)).not.toContain('data:image');
    expect(JSON.stringify(setStorage.mock.calls)).not.toContain('Private image text');
  });

  it('rejects invalid images before reading provider settings or dispatching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      translateImage({ ...imageRequest(), imageDataUrl: 'https://example.com/image.png' }),
    ).resolves.toMatchObject({
      hasText: false,
      error: { code: 'INVALID_IMAGE' },
      requestCount: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getStorage).not.toHaveBeenCalled();
  });

  it('returns image rate limits with the provider cooldown', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }),
      ),
    );

    await expect(translateImage(imageRequest())).resolves.toMatchObject({
      hasText: false,
      error: { code: 'RATE_LIMITED', status: 429, retryAfterMs: 2_000 },
      requestCount: 1,
    });
  });

  it('propagates image request cancellation as a structured error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        const signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          const abort = () => reject(new DOMException('Aborted', 'AbortError'));
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        });
      }),
    );
    const controller = new AbortController();
    const result = translateImage(imageRequest(), controller.signal);
    controller.abort();

    await expect(result).resolves.toMatchObject({
      hasText: false,
      error: { code: 'CANCELLED' },
      requestCount: 1,
    });
  });
});

describe('translation memory across settings changes', () => {
  const draft = {
    requestId: 'draft',
    text: 'Hello',
    targetLanguage: { code: 'zh-Hans', name: 'Chinese (Simplified)' },
  };
  const fetchMock = vi.fn();
  const settings = {
    apiBaseUrl: 'https://api.example.com/v1',
    model: 'first',
    imageModel: 'vision-first',
    reasoningEffort: 'low',
    useCache: true,
    _schemaVersion: 8,
  };

  beforeEach(async () => {
    invalidateTranslationContext();
    await clearCache();
    getStorage.mockImplementation(async (key: string) => ({
      [key]: key === 'fastAiTranslator.settings' ? settings : { apiKey: 'test-key' },
    }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    getStorage.mockReset();
    vi.unstubAllGlobals();
  });

  function changeSettings(changes: Partial<typeof settings>) {
    getStorage.mockImplementation(async (key: string) => ({
      [key]: key === 'fastAiTranslator.settings' ? { ...settings, ...changes } : { apiKey: 'test-key' },
    }));
    invalidateTranslationContext();
  }

  function queuePrivateResponses() {
    fetchMock
      .mockResolvedValueOnce(completion('{"translation":"你好"}'))
      .mockResolvedValueOnce(completion('{"has_text":true,"translation":"Hello"}'));
  }

  it('reuses all three translation types and sends only new content to the new model', async () => {
    fetchMock.mockResolvedValueOnce(completion('{"translations":{"s1":"Hello"}}'));
    queuePrivateResponses();
    await translateBatch(batch());
    await translateDraft(draft);
    await translateImage(imageRequest());
    changeSettings({ model: 'second', imageModel: 'vision-second', reasoningEffort: 'high' });

    await expect(lookupTranslations(batch().segments)).resolves.toMatchObject({ cachedIds: ['s1'] });
    await expect(translateDraft({ ...draft, requestId: 'new' })).resolves.toMatchObject({
      translation: '你好', requestCount: 0,
    });
    await expect(translateImage(imageRequest('new'))).resolves.toMatchObject({
      translation: 'Hello', requestCount: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValueOnce(completion('{"translation":"Привет"}'));
    await expect(translateDraft({ ...draft, targetLanguage: { code: 'ru', name: 'Russian' } }))
      .resolves.toMatchObject({ translation: 'Привет', requestCount: 1 });
    expect(JSON.parse(fetchMock.mock.calls[3]![1].body)).toMatchObject({ model: 'second' });
    await clearCache();
    await expect(lookupTranslations(batch().segments)).resolves.toMatchObject({ cachedIds: [] });
    queuePrivateResponses();
    await expect(translateDraft(draft)).resolves.toMatchObject({ requestCount: 1 });
    await expect(translateImage(imageRequest())).resolves.toMatchObject({ requestCount: 1 });
    expect(JSON.parse(fetchMock.mock.calls[5]![1].body)).toMatchObject({ model: 'vision-second' });
  });

  it('bypasses private reads and writes when translation memory is off', async () => {
    queuePrivateResponses();
    await translateDraft(draft);
    await translateImage(imageRequest());
    changeSettings({ useCache: false });
    fetchMock
      .mockResolvedValueOnce(completion('{"translation":"您好"}'))
      .mockResolvedValueOnce(completion('{"has_text":true,"translation":"Hi"}'));
    await expect(translateDraft(draft)).resolves.toMatchObject({ translation: '您好', requestCount: 1 });
    await expect(translateImage(imageRequest())).resolves.toMatchObject({ translation: 'Hi', requestCount: 1 });
    changeSettings({ useCache: true });
    await expect(translateDraft(draft)).resolves.toMatchObject({ translation: '你好', requestCount: 0 });
    await expect(translateImage(imageRequest())).resolves.toMatchObject({ translation: 'Hello', requestCount: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('forgets private results when credentials are changed', async () => {
    queuePrivateResponses();
    await translateDraft(draft);
    await translateImage(imageRequest());
    await invalidateTranslationContext({ providerChanged: true });
    queuePrivateResponses();
    await expect(translateDraft(draft)).resolves.toMatchObject({ requestCount: 1 });
    await expect(translateImage(imageRequest())).resolves.toMatchObject({ requestCount: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not cache a pending request after a manual clear', async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; }));
    const pending = translateDraft(draft);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await clearCache();
    finish(completion('{"translation":"你好"}'));
    await expect(pending).resolves.toMatchObject({ translation: '你好' });
    fetchMock.mockResolvedValueOnce(completion('{"translation":"您好"}'));
    await expect(translateDraft(draft)).resolves.toMatchObject({ translation: '您好', requestCount: 1 });
  });
});

describe('saved provider request timeout', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    invalidateTranslationContext();
  });

  it.each([
    ['page', 600], ['writing', 600], ['image', 600],
    ['page', 0], ['writing', 0], ['image', 0],
  ] as const)('uses the saved %s timeout of %s seconds', async (mode, seconds) => {
    vi.useFakeTimers();
    invalidateTranslationContext();
    getStorage.mockImplementation(async (key: string) => ({
      [key]: key === 'fastAiTranslator.settings'
        ? { apiBaseUrl: 'https://api.example.com/v1', model: 'text', imageModel: 'vision', requestTimeoutSeconds: seconds, _schemaVersion: 8 }
        : { apiKey: 'key' },
    }));
    const fetchMock = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const pending = mode === 'page'
      ? translateBatch(batch(), controller.signal)
      : mode === 'image'
        ? translateImage(imageRequest(), controller.signal)
        : translateDraft({ requestId: 'draft', text: 'Bonjour', targetLanguage: { code: 'en', name: 'English' } }, controller.signal);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock.mock.calls[0]![1].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(480_000);
    if (seconds === 0) {
      expect(fetchMock.mock.calls[0]![1].signal?.aborted).toBe(false);
      controller.abort();
      await expect(pending).resolves.toMatchObject({ error: { code: 'CANCELLED' } });
    } else {
      await expect(pending).resolves.toMatchObject({ error: { code: 'TIMEOUT', message: expect.stringContaining('600 seconds') } });
    }
    expect(vi.getTimerCount()).toBe(0);
  });
});
