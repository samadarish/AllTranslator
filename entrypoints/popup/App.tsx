import {
  AlertCircle,
  Check,
  Globe,
  Image as ImageIcon,
  Languages,
  LoaderCircle,
  PenLine,
  Power,
  RotateCcw,
  Settings,
  Sparkles,
  Zap,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { runPageCommand, type FrameStatus, type PageCommand } from '../../lib/page-frames';
import { saveSettings } from '../../lib/settings';
import type { PublicSettingsResponse, TranslatorSettings } from '../../lib/types';
import { isDomainExcluded, normalizeDomain } from '../../lib/url';
import { BrandMark } from '../../lib/brand-mark';

const INITIAL_STATUS: FrameStatus = {
  state: 'idle',
  total: 0,
  translated: 0,
  cached: 0,
  failed: 0,
  pending: 0,
  scanMs: 0,
  cacheMs: 0,
  firstResultMs: 0,
  totalMs: 0,
  providerMs: 0,
  requestCount: 0,
  frames: 0,
};

type BooleanSetting = {
  [Key in keyof TranslatorSettings]: TranslatorSettings[Key] extends boolean ? Key : never;
}[keyof TranslatorSettings];

interface ActiveTab {
  id?: number;
  hostname?: string;
}

function formatDuration(milliseconds: number): string {
  if (milliseconds <= 0) return '—';
  return milliseconds < 1_000
    ? `${Math.round(milliseconds)} ms`
    : `${(milliseconds / 1_000).toFixed(1)} s`;
}

async function activeTab(): Promise<ActiveTab> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  let hostname: string | undefined;
  try {
    const url = tab?.url ? new URL(tab.url) : undefined;
    if (url && (url.protocol === 'http:' || url.protocol === 'https:')) hostname = url.hostname;
  } catch {
    hostname = undefined;
  }
  return { id: tab?.id, hostname };
}

function statusLabel(status: FrameStatus, reachable: boolean): string {
  if (!reachable) return 'Unavailable here';
  switch (status.state) {
    case 'scanning':
      return 'Scanning page';
    case 'translating':
      return 'Translating';
    case 'complete':
      if (status.failed > 0) return 'Partially translated';
      return status.translated > 0 ? 'Page translated' : 'Nothing to translate';
    case 'restored':
      return 'Original restored';
    case 'error':
      return 'Translation stopped';
    default:
      return 'Ready to translate';
  }
}

function statusDetail(status: FrameStatus, reachable: boolean): string {
  if (!reachable) return 'Browser pages and the web store cannot be translated.';
  if (status.state === 'restored') return 'The page shows its original text.';
  if (status.total === 0) {
    return status.state === 'complete'
      ? 'Visible text is already in English.'
      : 'Only text visible on screen is translated.';
  }
  const parts = [`${status.translated} of ${status.total} segments`];
  if (status.cached > 0) parts.push(`${status.cached} from memory`);
  if (status.frames > 1) parts.push(`${status.frames} frames`);
  return parts.join(' · ');
}

function ProgressRing({ value, state }: { value: number; state: FrameStatus['state'] | 'partial' }) {
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const busy = state === 'scanning' || state === 'translating';
  const icon =
    state === 'error' || state === 'partial' ? (
      <AlertCircle size={18} />
    ) : state === 'complete' && value >= 100 ? (
      <Check size={18} strokeWidth={2.6} />
    ) : state === 'restored' ? (
      <RotateCcw size={17} />
    ) : busy ? (
      <span className="ring-value">{value}%</span>
    ) : (
      <Sparkles size={18} />
    );
  return (
    <div className={`progress-ring ring-${state}`} aria-hidden="true">
      <svg viewBox="0 0 56 56" width="56" height="56">
        <circle className="ring-track" cx="28" cy="28" r={radius} />
        <circle
          className="ring-fill"
          cx="28"
          cy="28"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - value / 100)}
        />
      </svg>
      <span className="ring-icon">{icon}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ToggleRow({
  icon,
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={`toggle-row ${disabled ? 'is-disabled' : ''}`}>
      <span className="toggle-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="toggle-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </span>
      <span className="switch">
        <input
          type="checkbox"
          role="switch"
          aria-label={title}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span />
      </span>
    </label>
  );
}

export default function App() {
  const [publicSettings, setPublicSettings] = useState<PublicSettingsResponse>();
  const [tab, setTab] = useState<ActiveTab>({});
  const [status, setStatus] = useState<FrameStatus>(INITIAL_STATUS);
  const [reachable, setReachable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const [settings, currentTab] = await Promise.all([
      browser.runtime.sendMessage({ type: 'GET_PUBLIC_SETTINGS' }) as Promise<PublicSettingsResponse>,
      activeTab(),
    ]);
    setPublicSettings(settings);
    setTab(currentTab);
    if (currentTab.id === undefined) return;
    try {
      setStatus(await runPageCommand(currentTab.id, 'GET_PAGE_STATUS'));
      setReachable(true);
      setError('');
    } catch {
      setStatus(INITIAL_STATUS);
      setReachable(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!['scanning', 'translating'].includes(status.state)) return undefined;
    const timer = window.setInterval(() => void refresh(), 500);
    return () => window.clearInterval(timer);
  }, [refresh, status.state]);

  const progress = useMemo(() => {
    if (status.total === 0) return status.state === 'complete' ? 100 : 0;
    return Math.min(100, Math.round((status.translated / status.total) * 100));
  }, [status]);

  const sendPageCommand = async (command: Extract<PageCommand, 'TRANSLATE_PAGE' | 'RESTORE_PAGE'>) => {
    setBusy(true);
    setError('');
    try {
      if (tab.id === undefined) throw new Error('No active browser tab.');
      const nextStatus = await runPageCommand(tab.id, command);
      setStatus(nextStatus);
      if (nextStatus.lastError) setError(nextStatus.lastError);
    } catch (commandError) {
      setError(commandError instanceof Error ? commandError.message : 'Unable to reach this page.');
    } finally {
      setBusy(false);
    }
  };

  const updateSettings = async (patch: Partial<TranslatorSettings>) => {
    if (!publicSettings) return;
    const settings = await saveSettings({ ...publicSettings.settings, ...patch });
    setPublicSettings({ ...publicSettings, settings });
  };

  const updateSetting = (key: BooleanSetting, value: boolean) => void updateSettings({ [key]: value });

  const settings = publicSettings?.settings;
  const configured = publicSettings?.configured ?? false;
  const enabled = settings?.enabled ?? false;
  const siteExcluded = Boolean(
    settings && tab.hostname && isDomainExcluded(tab.hostname, settings.excludedDomains),
  );
  const siteHost = tab.hostname ? normalizeDomain(tab.hostname) : '';

  const toggleSite = (active: boolean) => {
    if (!settings || !tab.hostname) return;
    const host = tab.hostname;
    const excludedDomains = active
      ? settings.excludedDomains.filter((entry) => !isDomainExcluded(host, [entry]))
      : [...settings.excludedDomains, normalizeDomain(host)];
    void updateSettings({ excludedDomains });
  };

  const translated = status.translated > 0 && status.state !== 'restored';
  const working = status.state === 'scanning' || status.state === 'translating';
  const partial = status.state === 'complete' && status.failed > 0;
  const connection = !configured
    ? { tone: 'warning', label: 'Setup required' }
    : !enabled
      ? { tone: 'muted', label: 'Paused' }
      : siteExcluded
        ? { tone: 'muted', label: 'Off for this site' }
        : { tone: 'ready', label: 'Ready' };

  return (
    <main className="popup-shell">
      <header className="app-header">
        <BrandMark size={36} />
        <div className="brand-copy">
          <h1>Fast AI Translator</h1>
          <span className={`connection connection-${connection.tone}`}>
            <i /> {connection.label}
            {configured && settings?.model ? <em title={settings.model}>{settings.model}</em> : null}
          </span>
        </div>
        <button
          className="icon-button"
          type="button"
          title="Open settings"
          aria-label="Open settings"
          onClick={() => void browser.runtime.openOptionsPage()}
        >
          <Settings size={18} />
        </button>
      </header>

      <section className={`status-card status-${status.state}`} aria-live="polite">
        <div className="status-heading">
          <ProgressRing
            value={reachable ? progress : 0}
            state={!reachable ? 'idle' : partial ? 'partial' : status.state}
          />
          <div className="status-copy">
            <strong>{statusLabel(status, reachable)}</strong>
            <span>{statusDetail(status, reachable)}</span>
          </div>
        </div>
        {(status.requestCount > 0 || status.firstResultMs > 0 || status.failed > 0) && (
          <div className="stats" aria-label="Translation performance">
            <Stat label="First result" value={formatDuration(status.firstResultMs)} />
            <Stat label="Requests" value={String(status.requestCount)} />
            <Stat label={status.failed > 0 ? 'Failed' : 'Cached'} value={String(status.failed > 0 ? status.failed : status.cached)} />
          </div>
        )}
      </section>

      {error && (
        <div className="inline-error" role="alert">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      <div className="actions">
        {!configured ? (
          <button
            className="primary-button"
            type="button"
            onClick={() => void browser.runtime.openOptionsPage()}
          >
            <Settings size={17} /> Configure provider
          </button>
        ) : (!translated || partial) && (
          <button
            className="primary-button"
            type="button"
            disabled={busy || working || !enabled || siteExcluded || !reachable}
            onClick={() => void sendPageCommand('TRANSLATE_PAGE')}
          >
            {busy || working ? <LoaderCircle className="spin" size={17} /> : <Languages size={17} />}
            {working ? 'Translating…' : status.failed > 0 ? 'Retry remaining' : 'Translate this page'}
          </button>
        )}
        {configured && translated && (
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={() => void sendPageCommand('RESTORE_PAGE')}
          >
            <RotateCcw size={17} /> Restore original
          </button>
        )}
      </div>

      <section className="toggle-card" aria-label="Quick settings">
        <ToggleRow
          icon={<Power size={16} />}
          title="Extension"
          description={enabled ? 'Enabled on supported pages' : 'Paused everywhere'}
          checked={enabled}
          disabled={!settings}
          onChange={(checked) => updateSetting('enabled', checked)}
        />
        {siteHost && (
          <ToggleRow
            icon={<Globe size={16} />}
            title="This site"
            description={siteExcluded ? `Off on ${siteHost}` : `On for ${siteHost}`}
            checked={!siteExcluded}
            disabled={!settings || !enabled}
            onChange={toggleSite}
          />
        )}
        <ToggleRow
          icon={<Zap size={16} />}
          title="Translate automatically"
          description="Visible text into English as you browse"
          checked={settings?.autoTranslate ?? false}
          disabled={!settings || !enabled}
          onChange={(checked) => updateSetting('autoTranslate', checked)}
        />
        <ToggleRow
          icon={<PenLine size={16} />}
          title="Writing translator"
          description="Translate drafts in text fields"
          checked={settings?.writingTranslatorEnabled ?? false}
          disabled={!settings || !enabled}
          onChange={(checked) => updateSetting('writingTranslatorEnabled', checked)}
        />
        <ToggleRow
          icon={<ImageIcon size={16} />}
          title="Image translator"
          description="Read and translate text in images"
          checked={settings?.imageTranslatorEnabled ?? false}
          disabled={!settings || !enabled}
          onChange={(checked) => updateSetting('imageTranslatorEnabled', checked)}
        />
      </section>

      <footer>
        <span>
          <kbd>Alt</kbd>
          <kbd>Shift</kbd>
          <kbd>T</kbd> opens this panel
        </span>
        <button type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </footer>
    </main>
  );
}
