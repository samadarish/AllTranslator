/**
 * Shared styles for the controls the extension draws on webpages. They live in
 * a Shadow DOM, so page styles cannot leak in and these cannot leak out.
 */
export const OVERLAY_BASE_CSS = `
:host {
  all: initial;
  --fat-font: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --fat-surface: #ffffff;
  --fat-surface-2: #f7f8fa;
  --fat-surface-3: #eef1f4;
  --fat-border: #e4e7ec;
  --fat-border-strong: #d0d5dd;
  --fat-text: #101828;
  --fat-text-2: #475467;
  --fat-text-3: #8a94a6;
  --fat-accent: #0f766e;
  --fat-accent-hover: #115e59;
  --fat-accent-contrast: #ffffff;
  --fat-accent-soft: #e7f6f4;
  --fat-accent-text: #0f766e;
  --fat-danger: #c4320a;
  --fat-danger-soft: #fef3f2;
  --fat-focus: 0 0 0 3px rgb(20 184 166 / 0.28);
  --fat-shadow: 0 22px 48px -14px rgb(16 24 40 / 0.28), 0 6px 14px -6px rgb(16 24 40 / 0.12);
  --fat-brand: linear-gradient(140deg, #2dd4bf 0%, #14b8a6 38%, #0f766e 100%);
  color: var(--fat-text);
  font: 400 13px/1.5 var(--fat-font);
  letter-spacing: 0;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  :host {
    --fat-surface: #151a21;
    --fat-surface-2: #1b2129;
    --fat-surface-3: #232a34;
    --fat-border: #2a323d;
    --fat-border-strong: #3a4350;
    --fat-text: #e7edf4;
    --fat-text-2: #a8b3c1;
    --fat-text-3: #6f7b8b;
    --fat-accent: #2dd4bf;
    --fat-accent-hover: #5eead4;
    --fat-accent-contrast: #042f2c;
    --fat-accent-soft: rgb(45 212 191 / 0.12);
    --fat-accent-text: #5eead4;
    --fat-danger: #fb8b72;
    --fat-danger-soft: rgb(251 139 114 / 0.1);
    --fat-shadow: 0 22px 48px -14px rgb(0 0 0 / 0.7), 0 6px 14px -6px rgb(0 0 0 / 0.45);
  }
}
* { box-sizing: border-box; }
button, input { font: inherit; letter-spacing: 0; color: inherit; }
button { cursor: pointer; }
svg { display: block; flex: 0 0 auto; }

.overlay-shell { position: fixed; inset: 0; pointer-events: none; }

/* Floating launcher beside an editor or over an image. */
.fab {
  position: fixed;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 10px;
  padding: 0;
  color: #fff;
  background: var(--fat-brand);
  box-shadow:
    inset 0 0 0 1px rgb(255 255 255 / 0.28),
    0 8px 18px -6px rgb(13 148 136 / 0.6),
    0 2px 5px rgb(16 24 40 / 0.2);
  pointer-events: auto;
  transition: transform 140ms ease, box-shadow 140ms ease, filter 140ms ease;
  animation: fat-pop 180ms cubic-bezier(0.2, 0.9, 0.3, 1.25);
}
.fab:hover { transform: translateY(-1px); filter: brightness(1.06); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.32), 0 12px 22px -6px rgb(13 148 136 / 0.65), 0 2px 5px rgb(16 24 40 / 0.2); }
.fab:active { transform: scale(0.95); }
.fab:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--fat-surface), 0 0 0 4px #14b8a6; }

.popover {
  position: fixed;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(392px, calc(100vw - 16px));
  max-height: min(540px, calc(100vh - 16px));
  overflow: visible;
  border: 1px solid var(--fat-border);
  border-radius: 14px;
  color: var(--fat-text);
  background: var(--fat-surface);
  box-shadow: var(--fat-shadow);
  pointer-events: auto;
  transform-origin: top center;
  animation: fat-rise 170ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.popover-header {
  display: flex;
  min-height: 52px;
  align-items: center;
  gap: 10px;
  padding: 10px 10px 10px 12px;
  border-bottom: 1px solid var(--fat-border);
}
.brand-badge {
  display: grid;
  width: 26px;
  height: 26px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 8px;
  color: #fff;
  background: var(--fat-brand);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.25);
}
.header-copy { display: grid; min-width: 0; flex: 1; gap: 1px; }
.header-title { overflow: hidden; color: var(--fat-text); font-size: 12.5px; font-weight: 650; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.header-subtitle { overflow: hidden; color: var(--fat-text-3); font-size: 11px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }

.icon-button {
  display: grid;
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  place-items: center;
  border: 0;
  border-radius: 8px;
  padding: 0;
  color: var(--fat-text-3);
  background: transparent;
  transition: background 120ms ease, color 120ms ease;
}
.icon-button:hover { color: var(--fat-text); background: var(--fat-surface-3); }

/* Target language picker. */
.target-wrap { position: relative; min-width: 0; flex: 0 1 auto; }
.target-button {
  display: inline-flex;
  max-width: 176px;
  height: 30px;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fat-border);
  border-radius: 999px;
  padding: 0 10px 0 9px;
  color: var(--fat-accent-text);
  background: var(--fat-accent-soft);
  font-size: 12px;
  font-weight: 600;
  transition: border-color 120ms ease, background 120ms ease;
}
.target-button:hover { border-color: var(--fat-border-strong); }
.target-button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.picker {
  position: absolute;
  top: 38px;
  right: 0;
  z-index: 3;
  display: grid;
  width: min(300px, calc(100vw - 32px));
  overflow: hidden;
  border: 1px solid var(--fat-border);
  border-radius: 12px;
  background: var(--fat-surface);
  box-shadow: var(--fat-shadow);
  animation: fat-rise 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.search-row { position: relative; display: block; padding: 8px; border-bottom: 1px solid var(--fat-border); }
.search-row svg { position: absolute; top: 18px; left: 18px; color: var(--fat-text-3); }
.search-row input,
.custom-grid input {
  width: 100%;
  height: 32px;
  border: 1px solid var(--fat-border);
  border-radius: 8px;
  outline: none;
  color: var(--fat-text);
  background: var(--fat-surface-2);
  font-size: 12px;
}
.search-row input { padding: 0 10px 0 30px; }
.search-row input:focus, .custom-grid input:focus { border-color: #14b8a6; box-shadow: var(--fat-focus); }
.search-row input::-webkit-search-cancel-button { display: none; }
.language-list { max-height: 196px; overflow: auto; padding: 4px; scrollbar-width: thin; }
.language-option {
  display: flex;
  width: 100%;
  min-height: 32px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 0;
  border-radius: 7px;
  padding: 0 10px;
  color: var(--fat-text);
  background: transparent;
  font-size: 12px;
  text-align: left;
}
.language-option:hover { background: var(--fat-surface-3); }
.language-option.selected { color: var(--fat-accent-text); background: var(--fat-accent-soft); font-weight: 600; }
.language-option small { color: var(--fat-text-3); font-size: 10.5px; font-weight: 500; }
.custom-toggle { border-top: 1px solid var(--fat-border); border-radius: 0; color: var(--fat-accent-text); font-weight: 600; }
.custom-grid { display: grid; grid-template-columns: 1fr 82px; gap: 7px; padding: 8px; border-top: 1px solid var(--fat-border); }
.custom-grid input { padding: 0 9px; }
.custom-grid .custom-error { grid-column: 1 / -1; margin: 0; color: var(--fat-danger); font-size: 11px; line-height: 1.35; }
.custom-grid .command { grid-column: 1 / -1; justify-self: end; }

/* Body. */
.preview-area {
  min-height: 150px;
  overflow: auto;
  padding: 14px 14px 12px;
  font-size: 13px;
  line-height: 1.55;
  scrollbar-width: thin;
}
.preview-meta { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
.preview-label { color: var(--fat-text-3); font-size: 10.5px; font-weight: 650; letter-spacing: 0.04em; text-transform: uppercase; }
.source-language { border-radius: 999px; padding: 1px 8px; color: var(--fat-accent-text); background: var(--fat-accent-soft); font-size: 10.5px; font-weight: 600; }
.preview-text {
  margin: 0;
  border: 1px solid var(--fat-border);
  border-radius: 10px;
  padding: 10px 12px;
  color: var(--fat-text);
  background: var(--fat-surface-2);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.status-line {
  display: grid;
  min-height: 112px;
  align-content: center;
  justify-items: center;
  gap: 10px;
  color: var(--fat-text-2);
  font-size: 12.5px;
  text-align: center;
}
.status-row { display: inline-flex; align-items: center; gap: 8px; }
.skeleton { display: grid; width: 100%; gap: 7px; }
.skeleton i {
  display: block;
  height: 9px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--fat-surface-3) 0%, var(--fat-surface-2) 50%, var(--fat-surface-3) 100%);
  background-size: 220% 100%;
  animation: fat-shimmer 1.3s ease-in-out infinite;
}
.skeleton i:nth-child(2) { width: 86%; }
.skeleton i:nth-child(3) { width: 58%; }
.status-error { justify-items: start; color: var(--fat-danger); text-align: left; }
.error-block { display: grid; width: 100%; gap: 12px; justify-items: start; border-radius: 10px; padding: 11px 12px; background: var(--fat-danger-soft); }
.error-copy { display: flex; gap: 8px; line-height: 1.45; }
.error-copy svg { margin-top: 1px; }
.empty-state { color: var(--fat-text-2); }

.shortcut-hints {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 12px 0 0;
  color: var(--fat-text-3);
  font-size: 11px;
}
.shortcut-hints span { display: inline-flex; align-items: center; gap: 5px; }
kbd {
  display: inline-block;
  min-width: 18px;
  border: 1px solid var(--fat-border);
  border-bottom-width: 2px;
  border-radius: 5px;
  padding: 0 5px;
  color: var(--fat-text-2);
  background: var(--fat-surface-2);
  font: 600 10px/16px var(--fat-font);
  text-align: center;
}

/* Footer and buttons. */
.popover-footer {
  display: flex;
  min-height: 52px;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 9px 10px;
  border-top: 1px solid var(--fat-border);
  border-radius: 0 0 14px 14px;
  background: var(--fat-surface-2);
}
.command {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--fat-border-strong);
  border-radius: 8px;
  padding: 0 12px;
  color: var(--fat-text);
  background: var(--fat-surface);
  font-size: 12px;
  font-weight: 600;
  transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
}
.command:hover:not(:disabled) { border-color: var(--fat-text-3); background: var(--fat-surface-3); }
.command:active:not(:disabled) { transform: translateY(1px); }
.command-primary { border-color: var(--fat-accent); color: var(--fat-accent-contrast); background: var(--fat-accent); }
.command-primary:hover:not(:disabled) { border-color: var(--fat-accent-hover); background: var(--fat-accent-hover); }
.command:disabled { cursor: not-allowed; opacity: 0.45; }

.icon-button:focus-visible,
.target-button:focus-visible,
.language-option:focus-visible,
.command:focus-visible {
  outline: none;
  box-shadow: var(--fat-focus);
}

.spin { animation: fat-spin 850ms linear infinite; }
@keyframes fat-spin { to { transform: rotate(360deg); } }
@keyframes fat-pop { from { opacity: 0; transform: scale(0.85); } to { opacity: 1; transform: scale(1); } }
@keyframes fat-rise { from { opacity: 0; transform: translateY(6px) scale(0.985); } to { opacity: 1; transform: none; } }
@keyframes fat-shimmer { 0% { background-position: 100% 0; } 100% { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) {
  .fab, .popover, .picker { animation: none; }
  .fab, .command, .icon-button { transition: none; }
  .skeleton i { animation: none; }
}
@media (max-width: 440px) {
  .popover { width: calc(100vw - 16px); }
}
`;

/**
 * Creates the fixed, click-through host element that holds an overlay's
 * Shadow DOM. It sits directly under <html> so page layout is unaffected.
 */
export function createOverlayHost(
  document: Document,
  name: string,
  zIndex: string,
  css: string,
): { host: HTMLDivElement; mount: HTMLDivElement } {
  const host = document.createElement('div');
  host.setAttribute('data-fast-ai-translator', name);
  Object.assign(host.style, {
    all: 'initial',
    position: 'fixed',
    inset: '0',
    zIndex,
    pointerEvents: 'none',
  });
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css;
  const mount = document.createElement('div');
  shadow.append(style, mount);
  return { host, mount };
}

/** Re-attaches an overlay host if the page removed it (for example during hydration). */
export function ensureOverlayAttached(document: Document, host: HTMLElement): void {
  if (host.isConnected) return;
  (document.documentElement ?? document.body)?.append(host);
}
