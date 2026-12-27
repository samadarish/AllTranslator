import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/options/App';

const { getStorage, sendMessage, setStorage } = vi.hoisted(() => ({
  getStorage: vi.fn(async (key: string): Promise<Record<string, unknown>> => {
    if (key === 'fastAiTranslator.settings') {
      return {
        [key]: {
          apiBaseUrl: 'http://127.0.0.1:8080/v1',
          model: 'model-a',
        },
      };
    }
    return { [key]: { apiKey: 'test-key' } };
  }),
  sendMessage: vi.fn(async (_request?: { type: string }): Promise<unknown> => ({
    models: ['model-a', 'model-b'],
  })),
  setStorage: vi.fn(async () => undefined),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage },
    storage: { local: { get: getStorage, set: setStorage } },
  },
}));

describe('options model picker', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('loads provider models and supports selecting or manually entering a model', async () => {
    render(<App />);

    const picker = await screen.findByRole('combobox', { name: 'Model' });
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LIST_MODELS' }),
    );
    expect(within(picker).getByRole('option', { name: 'model-b' })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: 'model-b' } });
    expect(picker).toHaveValue('model-b');

    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }));
    const manualInput = screen.getByRole('textbox', { name: 'Model' });
    fireEvent.change(manualInput, { target: { value: 'custom-model' } });

    await waitFor(() => expect(manualInput).toHaveValue('custom-model'));

    const imagePicker = screen.getByRole('combobox', { name: 'Image model' });
    expect(within(imagePicker).getByRole('option', { name: 'Same as main model' })).toBeInTheDocument();
    fireEvent.change(imagePicker, { target: { value: 'model-b' } });
    expect(imagePicker).toHaveValue('model-b');
  });

  it('shows measured model latency after testing the connection', async () => {
    sendMessage.mockImplementation(async (request?: { type: string }) =>
      request?.type === 'TEST_CONNECTION'
        ? {
            ok: true,
            message: 'Connection and translation succeeded.',
            models: ['model-a', 'model-b'],
            modelsLatencyMs: 40,
            translationLatencyMs: 245,
          }
        : { models: ['model-a', 'model-b'] },
    );
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(await screen.findByText(/Response time: 245 ms/)).toBeInTheDocument();
  });

  it('offers the turbo concurrency range and default', async () => {
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });

    const concurrency = screen.getByRole('spinbutton', {
      name: 'Maximum concurrent requests',
    });
    expect(concurrency).toHaveAttribute('min', '1');
    expect(concurrency).toHaveAttribute('max', '24');
    expect(concurrency).toHaveValue(8);
    expect(screen.getByText(/Turbo mode defaults to 8/)).toBeInTheDocument();
    expect(screen.getByText('Writing translator')).toBeInTheDocument();
    expect(screen.getByText('Image translator')).toBeInTheDocument();
  });

  it('saves Unlimited with a model change and can restore the previous day count', async () => {
    render(<App />);
    const picker = await screen.findByRole('combobox', { name: 'Model' });
    const days = screen.getByRole('spinbutton', { name: 'Cache lifetime in days' });
    const unlimited = screen.getByRole('checkbox', { name: 'Unlimited' });
    expect(days).toHaveValue(30);
    expect(unlimited).not.toBeChecked();
    fireEvent.change(days, { target: { value: '45' } });
    fireEvent.click(unlimited);
    expect(unlimited).toBeChecked();
    expect(screen.queryByRole('spinbutton', { name: 'Cache lifetime in days' })).toBeNull();
    expect(screen.getByText(/never expire.*50 MB/)).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: 'model-b' } });
    setStorage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await screen.findByText(/Settings saved/);
    expect(setStorage).toHaveBeenCalledWith({
      'fastAiTranslator.settings': expect.objectContaining({ cacheTtlDays: 0, model: 'model-b' }),
    });
    fireEvent.click(unlimited);
    expect(screen.getByRole('spinbutton', { name: 'Cache lifetime in days' })).toHaveValue(45);
  });

  it('does not enable Unlimited when the day count is cleared', async () => {
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });
    const days = screen.getByRole('spinbutton', { name: 'Cache lifetime in days' });
    fireEvent.change(days, { target: { value: '' } });
    expect(days).toHaveValue(null);
    expect(screen.getByRole('checkbox', { name: 'Unlimited' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(days).toHaveValue(30));
  });

  it('selects and persists the global English page policy', async () => {
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });

    const strongEvidence = screen.getByRole('radio', { name: 'Strong evidence' });
    const strictEnglish = screen.getByRole('radio', { name: 'Strict English' });
    expect(strongEvidence).toBeChecked();
    expect(strictEnglish).not.toBeChecked();

    fireEvent.click(strictEnglish);
    expect(strictEnglish).toBeChecked();
    expect(screen.getByText(/preserves clear mixed-language passages/)).toBeInTheDocument();

    setStorage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(setStorage).toHaveBeenCalledWith({
        'fastAiTranslator.settings': expect.objectContaining({
          englishPagePolicy: 'strict',
          _schemaVersion: 8,
        }),
      }),
    );
  });

  it('recommends and tests the fast image model independently', async () => {
    sendMessage.mockImplementation(async (request?: { type: string }) => {
      if (request?.type === 'TEST_IMAGE_MODEL') {
        return { ok: true, message: 'Image input succeeded.', latencyMs: 180 };
      }
      return { models: ['gpt-5.6-terra', 'gpt-5.6-luna', 'model-a'] };
    });
    render(<App />);

    const imagePicker = await screen.findByRole('combobox', { name: 'Image model' });
    expect(
      within(imagePicker).getByRole('option', { name: 'gpt-5.6-luna (recommended)' }),
    ).toBeInTheDocument();
    fireEvent.change(imagePicker, { target: { value: 'gpt-5.6-luna' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test image model' }));

    expect(await screen.findByText(/Image input succeeded.*180 ms/)).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'TEST_IMAGE_MODEL',
      draft: expect.objectContaining({ model: 'gpt-5.6-luna' }),
    });
  });

  it('saves the selected reasoning effort and uses it when testing the provider', async () => {
    sendMessage.mockImplementation(async (request?: { type: string }) =>
      request?.type === 'TEST_CONNECTION'
        ? {
            ok: true,
            message: 'Connection and translation succeeded.',
            models: ['model-a', 'model-b'],
            modelsLatencyMs: 40,
            translationLatencyMs: 245,
          }
        : { models: ['model-a', 'model-b'] },
    );
    render(<App />);
    const model = await screen.findByRole('combobox', { name: 'Model' });
    await waitFor(() => expect(model).toHaveValue('model-a'));
    const effort = await screen.findByRole('combobox', { name: 'Reasoning effort' });
    fireEvent.change(effort, { target: { value: 'high' } });
    setStorage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'TEST_CONNECTION',
      draft: expect.objectContaining({ reasoningEffort: 'high' }),
    });

    await screen.findByText(/Connection and translation succeeded.*245 ms/);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(setStorage).toHaveBeenCalledWith({
        'fastAiTranslator.settings': expect.objectContaining({
          reasoningEffort: 'high',
          _schemaVersion: 8,
        }),
      }),
    );
  });

  it('assigns, clears, and saves writing shortcuts including custom languages', async () => {
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });
    const first = screen.getByRole('button', { name: 'Language for Alt + Shift + 1' });
    expect(first).toHaveTextContent('English');
    fireEvent.click(first);
    fireEvent.click(screen.getByRole('option', { name: 'Unassigned' }));
    expect(first).toHaveTextContent('Unassigned');

    const second = screen.getByRole('button', { name: 'Language for Alt + Shift + 2' });
    fireEvent.click(first);
    fireEvent.blur(first, { relatedTarget: second });
    expect(screen.queryByRole('listbox', { name: 'Target language' })).not.toBeInTheDocument();
    fireEvent.click(second);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search languages' }), { target: { value: 'Hindi' } });
    fireEvent.click(screen.getByRole('option', { name: 'Hindi hi' }));
    expect(second).toHaveTextContent('Hindi');

    fireEvent.click(screen.getByRole('button', { name: 'Language for Alt + Shift + 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom language' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom language name' }), { target: { value: 'Esperanto' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom language code' }), { target: { value: 'eo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use language' }));
    setStorage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(setStorage).toHaveBeenCalledWith({
      'fastAiTranslator.settings': expect.objectContaining({
        writingShortcuts: [null, { code: 'hi', name: 'Hindi' }, { code: 'eo', name: 'Esperanto' }, ...Array(6).fill(null)],
      }),
    }));
  });

  it.each([600, 0])('saves the %s-second timeout and uses it for unsaved provider tests', async (seconds) => {
    sendMessage.mockImplementation(async (request?: { type: string }) => {
      if (request?.type === 'TEST_CONNECTION') {
        return { ok: true, message: 'Connection succeeded.', models: ['model-a'], modelsLatencyMs: 40 };
      }
      if (request?.type === 'TEST_IMAGE_MODEL') {
        return { ok: true, message: 'Image input succeeded.', latencyMs: 80 };
      }
      return { models: ['model-a'] };
    });
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });
    const timeout = screen.getByRole('spinbutton', { name: 'Request timeout (seconds)' });
    expect(timeout).toHaveValue(300);
    expect(timeout).toHaveAttribute('min', '0');
    expect(timeout).toHaveAttribute('max', '86400');
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'LIST_MODELS', draft: expect.objectContaining({ requestTimeoutSeconds: 300 }),
    });
    fireEvent.change(timeout, { target: { value: String(seconds) } });
    expect(timeout).toHaveValue(seconds);
    for (const [button, type] of [
      ['Load models', 'LIST_MODELS'], ['Test connection', 'TEST_CONNECTION'], ['Test image model', 'TEST_IMAGE_MODEL'],
    ]) {
      const control = screen.getByRole('button', { name: button });
      fireEvent.click(control);
      await waitFor(() => expect(control).not.toBeDisabled());
      expect(sendMessage).toHaveBeenCalledWith({ type, draft: expect.objectContaining({ requestTimeoutSeconds: seconds }) });
    }
    setStorage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(setStorage).toHaveBeenCalledWith({
      'fastAiTranslator.settings': expect.objectContaining({ requestTimeoutSeconds: seconds, _schemaVersion: 8 }),
    }));
  });

  it('does not silently disable the timeout when its input is cleared', async () => {
    render(<App />);
    await screen.findByRole('combobox', { name: 'Model' });
    const timeout = screen.getByRole('spinbutton', { name: 'Request timeout (seconds)' });
    fireEvent.change(timeout, { target: { value: '' } });
    expect(timeout).toHaveValue(null);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(timeout).toHaveValue(300));
  });

  it('keeps a stored custom image model editable when model discovery fails', async () => {
    getStorage.mockImplementation(async (key: string): Promise<Record<string, unknown>> => {
      if (key === 'fastAiTranslator.settings') {
        return {
          [key]: {
            apiBaseUrl: 'https://api.example.com/v1',
            model: 'text-model',
            imageModel: 'custom-vision-model',
            _schemaVersion: 6,
          },
        };
      }
      return { [key]: { apiKey: 'test-key' } };
    });
    sendMessage.mockRejectedValue(new Error('Model listing unavailable'));

    render(<App />);

    const imageModel = await screen.findByRole('textbox', { name: 'Image model' });
    expect(imageModel).toHaveValue('custom-vision-model');
  });
});
