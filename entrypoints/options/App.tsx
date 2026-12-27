import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FlaskConical,
  ImageIcon,
  Keyboard,
  KeyRound,
  Languages,
  List,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { CACHE_MAX_BYTES, MAX_REQUEST_TIMEOUT_SECONDS, UNLIMITED_CACHE_DAYS } from '../../lib/constants';
import { BrandMark } from '../../lib/brand-mark';
import {
  DEFAULT_SECRETS,
  DEFAULT_SETTINGS,
  loadSecrets,
  loadSettings,
  saveSecrets,
  saveSettings,
} from '../../lib/settings';
import type {
  ModelsResponse,
  ProviderDraft,
  TestConnectionResponse,
  TestImageModelResponse,
  TranslatorSecrets,
  TranslatorSettings,
} from '../../lib/types';
import { normalizeDomain } from '../../lib/url';
import { TargetLanguagePicker } from '../../lib/target-language-picker';

type Notice = { kind: 'success' | 'error'; message: string } | undefined;

const SECTIONS = [
  { id: 'provider', label: 'Provider', icon: KeyRound },
  { id: 'translation', label: 'Translation', icon: SlidersHorizontal },
  { id: 'shortcuts', label: 'Writing shortcuts', icon: Keyboard },
  { id: 'privacy', label: 'Cache & privacy', icon: ShieldCheck },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

function formatLatency(milliseconds: number): string {
  return milliseconds < 1_000 ? `${milliseconds} ms` : `${(milliseconds / 1_000).toFixed(1)} s`;
}

function snapshot(settings: TranslatorSettings, secrets: TranslatorSecrets): string {
  return JSON.stringify({ settings, secrets });
}

export default function App() {
  const [settings, setSettings] = useState<TranslatorSettings>(DEFAULT_SETTINGS);
  const [secrets, setSecrets] = useState<TranslatorSecrets>(DEFAULT_SECRETS);
  const [savedState, setSavedState] = useState(() => snapshot(DEFAULT_SETTINGS, DEFAULT_SECRETS));
  const [models, setModels] = useState<string[]>([]);
  const [domain, setDomain] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [manualModel, setManualModel] = useState(false);
  const [manualImageModel, setManualImageModel] = useState(false);
  const [loading, setLoading] = useState<
    'models' | 'test' | 'image-test' | 'save' | 'cache'
  >();
  const [notice, setNotice] = useState<Notice>();
  const [activeSection, setActiveSection] = useState<SectionId>('provider');

  useEffect(() => {
    let active = true;

    void Promise.all([loadSettings(), loadSecrets()]).then(async ([storedSettings, storedSecrets]) => {
      if (!active) return;
      setSettings(storedSettings);
      setSecrets(storedSecrets);
      setSavedState(snapshot(storedSettings, storedSecrets));

      if (!storedSettings.apiBaseUrl || !storedSecrets.apiKey) {
        setManualModel(true);
        setManualImageModel(true);
        return;
      }

      try {
        const response = (await browser.runtime.sendMessage({
          type: 'LIST_MODELS',
          draft: {
            apiBaseUrl: storedSettings.apiBaseUrl,
            apiKey: storedSecrets.apiKey,
            model: storedSettings.model,
            requestTimeoutSeconds: storedSettings.requestTimeoutSeconds,
          },
        })) as ModelsResponse;
        if (!active) return;
        setModels(response.models);
        setManualModel(response.models.length === 0);
        setManualImageModel(response.models.length === 0);
      } catch {
        if (active) {
          setManualModel(true);
          setManualImageModel(true);
        }
      }
    });

    return () => {
      active = false;
    };
  }, []);

  // Highlight the section currently on screen in the sidebar.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActiveSection(visible.target.id as SectionId);
      },
      { rootMargin: '-20% 0px -65% 0px' },
    );
    for (const section of SECTIONS) {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, []);

  // Success messages fade on their own; errors stay until the next action.
  useEffect(() => {
    if (notice?.kind !== 'success') return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), 5_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const dirty = snapshot(settings, secrets) !== savedState;

  const draft = useMemo<ProviderDraft>(
    () => ({
      apiBaseUrl: settings.apiBaseUrl,
      apiKey: secrets.apiKey,
      model: settings.model,
      reasoningEffort: settings.reasoningEffort,
      requestTimeoutSeconds: settings.requestTimeoutSeconds,
    }),
    [settings.apiBaseUrl, settings.model, settings.reasoningEffort, settings.requestTimeoutSeconds, secrets.apiKey],
  );

  const imageDraft = useMemo<ProviderDraft>(
    () => ({
      apiBaseUrl: settings.apiBaseUrl,
      apiKey: secrets.apiKey,
      model: settings.imageModel || settings.model,
      reasoningEffort: settings.reasoningEffort,
      requestTimeoutSeconds: settings.requestTimeoutSeconds,
    }),
    [settings.apiBaseUrl, settings.imageModel, settings.model, settings.reasoningEffort, settings.requestTimeoutSeconds, secrets.apiKey],
  );

  const modelChoices = useMemo(
    () =>
      Array.from(new Set([...models, settings.model].map((model) => model.trim()).filter(Boolean))).sort(
        (a, b) => a.localeCompare(b),
      ),
    [models, settings.model],
  );

  const imageModelChoices = useMemo(
    () =>
      Array.from(
        new Set([...models, settings.imageModel].map((model) => model.trim()).filter(Boolean)),
      ).sort((a, b) => {
        const preferred = ['gpt-5.6-luna', 'gpt-5.6-terra'];
        const aRank = preferred.indexOf(a);
        const bRank = preferred.indexOf(b);
        if (aRank >= 0 || bRank >= 0) {
          return (aRank < 0 ? preferred.length : aRank) -
            (bRank < 0 ? preferred.length : bRank);
        }
        return a.localeCompare(b);
      }),
    [models, settings.imageModel],
  );

  const update = <Key extends keyof TranslatorSettings>(key: Key, value: TranslatorSettings[Key]) => {
    setSettings((current) => ({ ...current, [key]: value }));
    if (notice?.kind === 'error') setNotice(undefined);
  };

  const readableError = (error: unknown) => {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'The operation failed.';
  };

  const refreshModels = async () => {
    setLoading('models');
    setNotice(undefined);
    try {
      const response = (await browser.runtime.sendMessage({
        type: 'LIST_MODELS',
        draft,
      })) as ModelsResponse;
      setModels(response.models);
      setManualModel(false);
      setManualImageModel(false);
      if (!settings.model && response.models[0]) update('model', response.models[0]);
      setNotice({ kind: 'success', message: `${response.models.length} models loaded.` });
    } catch (error) {
      setNotice({ kind: 'error', message: readableError(error) });
    } finally {
      setLoading(undefined);
    }
  };

  const testProvider = async () => {
    setLoading('test');
    setNotice(undefined);
    try {
      const response = (await browser.runtime.sendMessage({
        type: 'TEST_CONNECTION',
        draft,
      })) as TestConnectionResponse;
      setModels(response.models);
      setManualModel(false);
      setManualImageModel(false);
      const latency = response.translationLatencyMs ?? response.modelsLatencyMs;
      setNotice({
        kind: response.ok ? 'success' : 'error',
        message: `${response.message} Response time: ${formatLatency(latency)}`,
      });
    } catch (error) {
      setNotice({ kind: 'error', message: readableError(error) });
    } finally {
      setLoading(undefined);
    }
  };

  const testImageModel = async () => {
    setLoading('image-test');
    setNotice(undefined);
    try {
      const response = (await browser.runtime.sendMessage({
        type: 'TEST_IMAGE_MODEL',
        draft: imageDraft,
      })) as TestImageModelResponse;
      setNotice({
        kind: response.ok ? 'success' : 'error',
        message: `${response.message} Response time: ${formatLatency(response.latencyMs)}`,
      });
    } catch (error) {
      setNotice({ kind: 'error', message: readableError(error) });
    } finally {
      setLoading(undefined);
    }
  };

  const save = async () => {
    setLoading('save');
    setNotice(undefined);
    try {
      const [savedSettings, savedSecrets] = await Promise.all([
        saveSettings(settings),
        saveSecrets(secrets),
      ]);
      setSettings(savedSettings);
      setSecrets(savedSecrets);
      setSavedState(snapshot(savedSettings, savedSecrets));
      setNotice({ kind: 'success', message: 'Settings saved. Open tabs use them right away.' });
    } catch (error) {
      setNotice({ kind: 'error', message: readableError(error) });
    } finally {
      setLoading(undefined);
    }
  };

  const clearCache = async () => {
    setLoading('cache');
    setNotice(undefined);
    try {
      await browser.runtime.sendMessage({ type: 'CLEAR_CACHE' });
      setNotice({ kind: 'success', message: 'Translation cache cleared.' });
    } catch (error) {
      setNotice({ kind: 'error', message: readableError(error) });
    } finally {
      setLoading(undefined);
    }
  };

  const addDomain = () => {
    const normalized = normalizeDomain(domain);
    if (!normalized || settings.excludedDomains.includes(normalized)) return;
    update('excludedDomains', [...settings.excludedDomains, normalized].sort());
    setDomain('');
  };

  const providerReady = Boolean(settings.apiBaseUrl && settings.model && secrets.apiKey);

  return (
    <div className="settings-app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandMark size={34} />
          <div>
            <strong>Fast AI Translator</strong>
            <span>Settings</span>
          </div>
        </div>
        <nav aria-label="Settings sections">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              href={`#${id}`}
              className={activeSection === id ? 'active' : undefined}
              aria-current={activeSection === id ? 'true' : undefined}
              onClick={() => setActiveSection(id)}
            >
              <Icon size={16} />
              {label}
            </a>
          ))}
        </nav>
        <div className={`sidebar-status ${providerReady ? 'ready' : 'pending'}`}>
          <i />
          <div>
            <strong>{providerReady ? 'Provider configured' : 'Provider not configured'}</strong>
            <span>{providerReady ? settings.model : 'Add a URL, key, and model'}</span>
          </div>
        </div>
      </aside>

      <main className="settings-main">
        <header className="topbar">
          <div>
            <h1>Settings</h1>
            <p>Changes apply to open tabs as soon as you save.</p>
          </div>
          <div className="topbar-actions">
            {dirty && (
              <span className="dirty-pill" role="status">
                <i /> Unsaved changes
              </span>
            )}
            <button className="save-button" type="button" onClick={() => void save()} disabled={Boolean(loading)}>
              {loading === 'save' ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}
              Save settings
            </button>
          </div>
        </header>

        <section id="provider" className="card" aria-labelledby="provider-heading">
          <SectionHeading
            icon={<KeyRound size={18} />}
            id="provider-heading"
            title="Provider connection"
            description="Any OpenAI-compatible endpoint, such as Sub2API"
          >
            <button className="text-button" type="button" onClick={() => void refreshModels()} disabled={Boolean(loading)}>
              {loading === 'models' ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
              Load models
            </button>
            <button className="text-button" type="button" onClick={() => void testProvider()} disabled={Boolean(loading)}>
              {loading === 'test' ? <LoaderCircle className="spin" size={15} /> : <FlaskConical size={15} />}
              Test connection
            </button>
            <button className="text-button" type="button" onClick={() => void testImageModel()} disabled={Boolean(loading)}>
              {loading === 'image-test' ? <LoaderCircle className="spin" size={15} /> : <ImageIcon size={15} />}
              Test image model
            </button>
          </SectionHeading>

          <div className="form-grid">
            <label className="field field-wide">
              <span>API base URL</span>
              <input
                type="url"
                value={settings.apiBaseUrl}
                placeholder="https://api.example.com/v1"
                onChange={(event) => update('apiBaseUrl', event.target.value)}
                spellCheck={false}
              />
            </label>

            <label className="field">
              <span>API key</span>
              <div className="input-with-action">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={secrets.apiKey}
                  placeholder="sk-..."
                  onChange={(event) => setSecrets({ apiKey: event.target.value })}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  title={showKey ? 'Hide API key' : 'Show API key'}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  onClick={() => setShowKey((visible) => !visible)}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <span className="field-hint">Stored only in this browser profile.</span>
            </label>

            <div className="field">
              <div className="model-label-row">
                <label htmlFor="provider-model">Model</label>
                {models.length > 0 && (
                  <button
                    className="model-mode-button"
                    type="button"
                    onClick={() => setManualModel((current) => !current)}
                  >
                    {manualModel ? <List size={13} /> : <Pencil size={13} />}
                    {manualModel ? 'Choose from list' : 'Enter manually'}
                  </button>
                )}
              </div>
              {manualModel || modelChoices.length === 0 ? (
                <input
                  id="provider-model"
                  type="text"
                  value={settings.model}
                  placeholder="Enter the exact model ID"
                  onChange={(event) => update('model', event.target.value)}
                  spellCheck={false}
                />
              ) : (
                <select
                  id="provider-model"
                  value={settings.model}
                  onChange={(event) => update('model', event.target.value)}
                >
                  {!settings.model && <option value="">Select a model</option>}
                  {modelChoices.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              )}
              <span className="field-hint">
                {models.length > 0
                  ? `${models.length} provider model${models.length === 1 ? '' : 's'} available`
                  : 'Load models from the provider or enter a model ID manually.'}
              </span>
            </div>

            <div className="field field-wide">
              <div className="model-label-row">
                <label htmlFor="image-model">Image model</label>
                {models.length > 0 && (
                  <button
                    className="model-mode-button"
                    type="button"
                    aria-label={
                      manualImageModel
                        ? 'Choose image model from list'
                        : 'Enter image model manually'
                    }
                    onClick={() => setManualImageModel((current) => !current)}
                  >
                    {manualImageModel ? <List size={13} /> : <Pencil size={13} />}
                    {manualImageModel ? 'Choose from list' : 'Enter manually'}
                  </button>
                )}
              </div>
              {manualImageModel || imageModelChoices.length === 0 ? (
                <input
                  id="image-model"
                  type="text"
                  value={settings.imageModel}
                  placeholder="Leave blank to use the main model"
                  onChange={(event) => update('imageModel', event.target.value)}
                  spellCheck={false}
                />
              ) : (
                <select
                  id="image-model"
                  value={settings.imageModel}
                  onChange={(event) => update('imageModel', event.target.value)}
                >
                  <option value="">Same as main model</option>
                  {imageModelChoices.map((model) => (
                    <option key={model} value={model}>
                      {model === 'gpt-5.6-luna' ? `${model} (recommended)` : model}
                    </option>
                  ))}
                </select>
              )}
              <span className="field-hint">
                Use gpt-5.6-luna for speed, or gpt-5.6-terra for small or dense image text.
              </span>
            </div>

            <div className="field">
              <label htmlFor="reasoning-effort">Reasoning effort</label>
              <select
                id="reasoning-effort"
                value={settings.reasoningEffort}
                onChange={(event) =>
                  update('reasoningEffort', event.target.value as TranslatorSettings['reasoningEffort'])
                }
              >
                <option value="">Provider default</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
                <option value="max">Maximum</option>
              </select>
              <span className="field-hint">
                Applies to page, writing, and image translations. Leave at provider default for models
                that do not support reasoning effort. Lower effort responds faster.
              </span>
            </div>

            <div className="field">
              <label htmlFor="request-timeout">Request timeout (seconds)</label>
              <input
                id="request-timeout"
                type="number"
                min="0"
                max={MAX_REQUEST_TIMEOUT_SECONDS}
                step="1"
                aria-describedby="request-timeout-hint"
                value={Number.isNaN(settings.requestTimeoutSeconds) ? '' : settings.requestTimeoutSeconds}
                onChange={(event) => update('requestTimeoutSeconds', event.target.valueAsNumber)}
              />
              <span id="request-timeout-hint" className="field-hint">
                Default: 300 seconds (5 minutes). Set 0 for no extension timeout, or 1–86400 seconds.
                Includes waiting for the first token and the full response. Applies to page, writing,
                and image translations, model loading, and connection tests. Your provider may still
                impose its own limit. Save to apply to new requests.
              </span>
            </div>
          </div>
        </section>

        <section id="translation" className="card" aria-labelledby="translation-heading">
          <SectionHeading
            icon={<Languages size={18} />}
            id="translation-heading"
            title="Translation behavior"
            description="English output, page handling, and throughput"
          />

          <div className="setting-rows">
            <SettingRow title="Extension enabled" description="Allow translation on supported browser pages">
              <Toggle label="Extension enabled" checked={settings.enabled} onChange={(checked) => update('enabled', checked)} />
            </SettingRow>
            <SettingRow
              title="Translate automatically"
              description="Translate content as it appears on screen, including embedded frames"
            >
              <Toggle
                label="Translate automatically"
                checked={settings.autoTranslate}
                onChange={(checked) => update('autoTranslate', checked)}
              />
            </SettingRow>
            <div className="setting-row setting-row-policy">
              <div>
                <strong id="english-page-policy-label">English page policy</strong>
                <span id="english-page-policy-description">
                  Strong evidence preserves clear mixed-language passages; strict skips Latin-script
                  text on English pages.
                </span>
              </div>
              <fieldset
                className="policy-segmented"
                aria-labelledby="english-page-policy-label"
                aria-describedby="english-page-policy-description"
              >
                <legend className="visually-hidden">English page policy</legend>
                <label>
                  <input
                    type="radio"
                    name="english-page-policy"
                    value="strong-evidence"
                    checked={settings.englishPagePolicy === 'strong-evidence'}
                    onChange={() => update('englishPagePolicy', 'strong-evidence')}
                  />
                  <span>Strong evidence</span>
                </label>
                <label>
                  <input
                    type="radio"
                    name="english-page-policy"
                    value="strict"
                    checked={settings.englishPagePolicy === 'strict'}
                    onChange={() => update('englishPagePolicy', 'strict')}
                  />
                  <span>Strict English</span>
                </label>
              </fieldset>
            </div>
            <SettingRow title="Writing translator" description="Offer translation beside supported text editors">
              <Toggle
                label="Writing translator"
                checked={settings.writingTranslatorEnabled}
                onChange={(checked) => update('writingTranslatorEnabled', checked)}
              />
            </SettingRow>
            <SettingRow
              title="Image translator"
              description="Show a manual translation control over supported webpage images"
            >
              <Toggle
                label="Image translator"
                checked={settings.imageTranslatorEnabled}
                onChange={(checked) => update('imageTranslatorEnabled', checked)}
              />
            </SettingRow>
            <SettingRow title="Page target language" description="Webpages and dropdown labels translate into English">
              <output className="fixed-value">English</output>
            </SettingRow>
            <SettingRow
              title="Maximum concurrent requests"
              description="Turbo mode defaults to 8 and reduces automatically after rate limits"
            >
              <input
                className="number-input"
                type="number"
                min="1"
                max="24"
                aria-label="Maximum concurrent requests"
                value={settings.concurrency}
                onChange={(event) => update('concurrency', Number(event.target.value))}
              />
            </SettingRow>
          </div>
        </section>

        <section id="shortcuts" className="card shortcut-settings" aria-labelledby="writing-shortcuts-heading">
          <SectionHeading
            icon={<Keyboard size={18} />}
            id="writing-shortcuts-heading"
            title="Writing shortcuts"
            description="Translate selected text or your whole draft and replace it immediately. You send it when ready."
          />
          <div className="shortcut-grid">
            {settings.writingShortcuts.map((target, index) => (
              <div className={`shortcut-row ${target ? 'assigned' : ''}`} key={index}>
                <span className="shortcut-keys" aria-hidden="true">
                  <kbd>Alt</kbd>
                  <kbd>Shift</kbd>
                  <kbd>{index + 1}</kbd>
                </span>
                <TargetLanguagePicker
                  target={target}
                  ariaLabel={`Language for Alt + Shift + ${index + 1}`}
                  onTarget={(language) => update('writingShortcuts', settings.writingShortcuts.map(
                    (current, slot) => slot === index ? language : current,
                  ))}
                  onClear={() => update('writingShortcuts', settings.writingShortcuts.map(
                    (current, slot) => slot === index ? null : current,
                  ))}
                />
              </div>
            ))}
          </div>
          <p className="shortcut-hint">
            <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd> opens a preview; press it again to replace.{' '}
            <kbd>Esc</kbd> cancels. Save settings to apply shortcuts to open tabs.
          </p>
        </section>

        <section id="privacy" className="card" aria-labelledby="privacy-heading">
          <SectionHeading
            icon={<ShieldCheck size={18} />}
            id="privacy-heading"
            title="Cache and privacy"
            description="Repeated translations stay in this browser"
          >
            <button className="danger-button" type="button" onClick={() => void clearCache()} disabled={Boolean(loading)}>
              {loading === 'cache' ? <LoaderCircle className="spin" size={15} /> : <Trash2 size={15} />}
              Clear cache
            </button>
          </SectionHeading>

          <div className="setting-rows">
            <SettingRow title="Translation memory" description="Reuse translations across models to save tokens">
              <Toggle label="Translation memory" checked={settings.useCache} onChange={(checked) => update('useCache', checked)} />
            </SettingRow>
            <CacheLifetime days={settings.cacheTtlDays} onChange={(days) => update('cacheTtlDays', days)} />
          </div>
          <p className="field-hint">Draft and image results stay in memory only and are cleared when the browser session ends.</p>

          <div className="domain-editor">
            <label className="field">
              <span>Excluded domains</span>
              <div className="domain-input">
                <input
                  value={domain}
                  placeholder="mail.example.com"
                  onChange={(event) => setDomain(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addDomain();
                    }
                  }}
                  spellCheck={false}
                />
                <button type="button" title="Add domain" aria-label="Add domain" onClick={addDomain}>
                  <Plus size={17} />
                </button>
              </div>
              <span className="field-hint">Subdomains are excluded too. You can also turn a site off from the popup.</span>
            </label>
            <div className="domain-list">
              {settings.excludedDomains.length === 0 ? (
                <span className="empty-list">No domains excluded</span>
              ) : (
                settings.excludedDomains.map((item) => (
                  <span className="domain-chip" key={item}>
                    {item}
                    <button
                      type="button"
                      title={`Remove ${item}`}
                      aria-label={`Remove ${item}`}
                      onClick={() =>
                        update(
                          'excludedDomains',
                          settings.excludedDomains.filter((domainName) => domainName !== item),
                        )
                      }
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))
              )}
            </div>
          </div>
        </section>
      </main>

      <div className="toast-region" aria-live="polite">
        {notice && (
          <div className={`notice notice-${notice.kind}`} role="status">
            {notice.kind === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span>{notice.message}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setNotice(undefined)}>
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function SectionHeading({
  icon,
  id,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  id: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <span className="section-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="section-copy">
        <h2 id={id}>{title}</h2>
        <p>{description}</p>
      </div>
      {children && <div className="section-actions">{children}</div>}
    </div>
  );
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      {children}
    </div>
  );
}

function CacheLifetime({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const [lastDays, setLastDays] = useState(DEFAULT_SETTINGS.cacheTtlDays);
  const unlimited = days === UNLIMITED_CACHE_DAYS;
  const limit = CACHE_MAX_BYTES / (1024 * 1024);

  return (
    <SettingRow
      title="Cache lifetime"
      description={unlimited
        ? `Page translations never expire. The ${limit} MB storage limit still applies.`
        : `Keep page translations for 1–365 days, up to ${limit} MB.`}
    >
      <div className="cache-lifetime">
        {!unlimited && (
          <div className="number-suffix">
            <input
              className="number-input"
              type="number"
              min="1"
              max="365"
              aria-label="Cache lifetime in days"
              value={Number.isFinite(days) ? days : ''}
              onChange={(event) => onChange(event.currentTarget.valueAsNumber || NaN)}
            />
            <span>days</span>
          </div>
        )}
        <label>
          <input
            type="checkbox"
            checked={unlimited}
            onChange={(event) => {
              if (event.target.checked) {
                if (days >= 1 && days <= 365) setLastDays(days);
                onChange(UNLIMITED_CACHE_DAYS);
              } else {
                onChange(lastDays);
              }
            }}
          />
          Unlimited
        </label>
      </div>
    </SettingRow>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span />
    </label>
  );
}
