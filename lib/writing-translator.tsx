import {
  AlertCircle,
  Check,
  Languages,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { type CSSProperties } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import type { DraftTranslationResponse, TargetLanguage } from './types';
import {
  captureDraftSnapshot,
  findWritingEditor,
  isDraftSnapshotCurrent,
  isEligibleWritingEditor,
  replaceDraftSnapshot,
  type DraftSnapshot,
  type WritingEditor,
} from './writing-editor';
import {
  DEFAULT_WRITING_TARGET,
  validateTargetLanguage,
} from './writing-languages';
import { loadWritingTarget, rememberWritingTarget } from './writing-preferences';
import { TargetLanguagePicker } from './target-language-picker';
import { normalizeWritingShortcuts } from './writing-shortcuts';
import { createOverlayHost, ensureOverlayAttached, OVERLAY_BASE_CSS } from './overlay-styles';

type TranslationPhase = 'idle' | 'loading' | 'success' | 'error';

interface AnchorPosition {
  iconLeft: number;
  iconTop: number;
  popoverLeft: number;
  popoverTop?: number;
  popoverBottom?: number;
}

interface WritingTranslatorViewProps {
  visible: boolean;
  open: boolean;
  phase: TranslationPhase;
  position: AnchorPosition;
  target: TargetLanguage;
  preview: string;
  error: string;
  translatingSelection: boolean;
  shortcuts: Array<TargetLanguage | null>;
  autoReplace: boolean;
  onOpen: () => void;
  onClose: () => void;
  onRetry: () => void;
  onReplace: () => void;
  onTarget: (target: TargetLanguage) => void;
}

const WRITING_UI_CSS = `${OVERLAY_BASE_CSS}
.writing-button { width: 30px; height: 30px; border-radius: 9px; }
`;

function ShortcutKeys({ last }: { last: string }) {
  return (
    <>
      <kbd>Alt</kbd>
      <kbd>Shift</kbd>
      <kbd>{last}</kbd>
    </>
  );
}

function WritingTranslatorView(props: WritingTranslatorViewProps) {
  if (!props.visible) return null;
  const iconStyle: CSSProperties = {
    left: props.position.iconLeft,
    top: props.position.iconTop,
  };
  const popoverStyle: CSSProperties = {
    left: props.position.popoverLeft,
    ...(props.position.popoverTop === undefined ? {} : { top: props.position.popoverTop }),
    ...(props.position.popoverBottom === undefined
      ? {}
      : { bottom: props.position.popoverBottom }),
  };
  const assignedShortcuts = props.shortcuts
    .map((target, index) => ({ target, slot: index + 1 }))
    .filter((entry): entry is { target: TargetLanguage; slot: number } => Boolean(entry.target));

  return (
    <div className="overlay-shell writing-shell">
      <button
        className="fab writing-button"
        type="button"
        style={iconStyle}
        title={`Translate writing (Alt + Shift + Enter)${assignedShortcuts.map(({ target, slot }) => `\nAlt + Shift + ${slot}: ${target.name}`).join('')}`}
        aria-label="Translate writing"
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onOpen}
      >
        <Languages size={16} strokeWidth={2.2} />
      </button>

      {props.open && (
        <section
          className="popover"
          style={popoverStyle}
          role="dialog"
          aria-label="Writing translator"
        >
          <header className="popover-header">
            <span className="brand-badge" aria-hidden="true">
              <Languages size={14} strokeWidth={2.2} />
            </span>
            <div className="header-copy">
              <span className="header-title">Translate writing</span>
              <span className="header-subtitle">
                {props.translatingSelection ? 'Selected text' : 'Complete draft'}
              </span>
            </div>
            <TargetLanguagePicker target={props.target} onTarget={props.onTarget} />
            <button
              className="icon-button"
              type="button"
              title="Close"
              aria-label="Close writing translator"
              onClick={props.onClose}
            >
              <X size={16} />
            </button>
          </header>

          <div className="preview-area" aria-live="polite">
            {props.phase === 'loading' && (
              <div className="status-line">
                <div className="skeleton" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </div>
                <span className="status-row">
                  <LoaderCircle className="spin" size={15} />
                  {props.autoReplace
                    ? `Translating to ${props.target.name} and replacing...`
                    : `Translating to ${props.target.name}...`}
                </span>
              </div>
            )}
            {props.phase === 'error' && (
              <div className="status-line status-error">
                <div className="error-block">
                  <div className="error-copy">
                    <AlertCircle size={16} />
                    <span>{props.error}</span>
                  </div>
                  <button className="command" type="button" onClick={props.onRetry}>
                    <RefreshCw size={14} />
                    Retry
                  </button>
                </div>
              </div>
            )}
            {props.phase === 'success' && (
              <>
                <p className="preview-meta">
                  <span className="preview-label">Translation</span>
                  <span className="source-language">{props.target.name}</span>
                </p>
                <p className="preview-text">{props.preview}</p>
              </>
            )}
            <div className="shortcut-hints">
              <span>
                <ShortcutKeys last="Enter" /> preview, then replace
              </span>
              {assignedShortcuts.map(({ target, slot }) => (
                <span key={slot}>
                  <ShortcutKeys last={String(slot)} /> {target.name}
                </span>
              ))}
            </div>
          </div>

          <footer className="popover-footer">
            <button className="command" type="button" onClick={props.onClose}>
              Cancel
            </button>
            <button
              className="command command-primary"
              type="button"
              disabled={props.phase !== 'success'}
              onClick={props.onReplace}
            >
              <Check size={14} strokeWidth={2.4} />
              Replace
            </button>
          </footer>
        </section>
      )}
    </div>
  );
}

function eventPathFromElement(element: Element): EventTarget[] {
  const path: EventTarget[] = [];
  let current: Element | null = element;
  while (current) {
    path.push(current);
    if (current.parentElement) current = current.parentElement;
    else {
      const root = current.getRootNode();
      current = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return path;
}

function deepestActiveElement(document: Document): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'Writing translation failed.';
}

export class WritingTranslator {
  // Created on first enable, so pages and frames where the feature is off
  // never receive a Shadow DOM host or a React root.
  private host?: HTMLDivElement;
  private root?: Root;
  private viewportFrame?: number;
  private enabled = false;
  private editor?: WritingEditor;
  private snapshot?: DraftSnapshot;
  private open = false;
  private phase: TranslationPhase = 'idle';
  private target: TargetLanguage = { ...DEFAULT_WRITING_TARGET };
  private preview = '';
  private error = '';
  private requestSequence = 0;
  private activeRequestId?: string;
  private targetTouched = false;
  private shortcuts = normalizeWritingShortcuts();
  private autoReplace = false;
  private position: AnchorPosition = { iconLeft: 8, iconTop: 8, popoverLeft: 8, popoverTop: 48 };

  private readonly handleFocusIn = (event: FocusEvent) => {
    const path = event.composedPath();
    if (this.host && path.includes(this.host)) return;
    const editor = findWritingEditor(path);
    if (editor) this.setEditor(editor);
    else this.clearEditor();
  };

  private readonly handlePointerDown = (event: PointerEvent) => {
    const path = event.composedPath();
    if (this.host && path.includes(this.host)) return;
    const editor = findWritingEditor(path);
    if (editor) this.setEditor(editor);
    else this.clearEditor();
  };

  private readonly handleFocusOut = (event: FocusEvent) => {
    if (this.autoReplace && this.activeRequestId && this.editor && event.composedPath().includes(this.editor)) {
      this.clearEditor();
    }
  };

  private readonly handleWindowBlur = () => {
    if (this.autoReplace && this.activeRequestId) this.clearEditor();
  };

  private readonly handleInput = (event: Event) => {
    if (!this.editor || !event.composedPath().includes(this.editor)) return;
    if (!isEligibleWritingEditor(this.editor)) {
      this.clearEditor();
      return;
    }
    if (this.open && this.snapshot && !isDraftSnapshotCurrent(this.snapshot)) {
      this.cancelActiveRequest();
      this.phase = 'error';
      this.preview = '';
      this.error = 'The draft changed. Translate it again before replacing text.';
    }
    this.updatePosition();
    this.render();
  };

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (event.key === 'Escape' && this.open) {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
      const target = this.shortcuts[Number(event.code.slice(-1)) - 1];
      const editor = findWritingEditor(event.composedPath());
      const active = deepestActiveElement(this.document);
      if (!target || !editor || !active || (active !== editor && !editor.contains(active))) return;
      event.preventDefault();
      event.stopPropagation();
      this.setEditor(editor);
      this.rememberTarget(target);
      this.beginTranslation(true);
      return;
    }
    if (
      event.key === 'Enter' &&
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const editor = findWritingEditor(event.composedPath()) ?? this.editor;
      if (!editor || !isEligibleWritingEditor(editor)) return;
      event.preventDefault();
      event.stopPropagation();
      this.setEditor(editor);
      if (!this.open) {
        this.openTranslator();
      } else if (this.phase === 'success') {
        this.replace();
      } else if (this.phase === 'error') {
        this.retry();
      }
    }
  };

  // Scroll fires many times per frame; reposition at most once per frame.
  private readonly handleViewportChange = () => {
    if (!this.editor || this.viewportFrame !== undefined) return;
    const view = this.document.defaultView;
    const run = () => {
      this.viewportFrame = undefined;
      if (!this.editor) return;
      this.updatePosition();
      this.render();
    };
    if (!view) run();
    else this.viewportFrame = view.requestAnimationFrame(run);
  };

  constructor(private readonly document: Document) {}

  private ensureHost(): void {
    if (this.host) return;
    const { host, mount } = createOverlayHost(
      this.document,
      'writing-ui',
      '2147483647',
      WRITING_UI_CSS,
    );
    this.host = host;
    (this.document.documentElement ?? this.document.body).append(host);
    this.root = createRoot(mount);
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.ensureHost();
      this.document.addEventListener('focusin', this.handleFocusIn, true);
      this.document.addEventListener('focusout', this.handleFocusOut, true);
      this.document.addEventListener('pointerdown', this.handlePointerDown, true);
      this.document.addEventListener('input', this.handleInput, true);
      this.document.addEventListener('keydown', this.handleKeyDown, true);
      this.document.addEventListener('scroll', this.handleViewportChange, true);
      this.document.defaultView?.addEventListener('resize', this.handleViewportChange);
      this.document.defaultView?.addEventListener('blur', this.handleWindowBlur);
      const active = deepestActiveElement(this.document);
      const editor = active ? findWritingEditor(eventPathFromElement(active)) : undefined;
      if (editor) this.setEditor(editor);
      void this.loadRememberedTarget();
    } else {
      this.document.removeEventListener('focusin', this.handleFocusIn, true);
      this.document.removeEventListener('focusout', this.handleFocusOut, true);
      this.document.removeEventListener('pointerdown', this.handlePointerDown, true);
      this.document.removeEventListener('input', this.handleInput, true);
      this.document.removeEventListener('keydown', this.handleKeyDown, true);
      this.document.removeEventListener('scroll', this.handleViewportChange, true);
      this.document.defaultView?.removeEventListener('resize', this.handleViewportChange);
      this.document.defaultView?.removeEventListener('blur', this.handleWindowBlur);
      if (this.viewportFrame !== undefined) {
        this.document.defaultView?.cancelAnimationFrame(this.viewportFrame);
        this.viewportFrame = undefined;
      }
      this.clearEditor();
    }
    this.render();
  }

  setShortcuts(shortcuts: Array<TargetLanguage | null>): void {
    this.shortcuts = normalizeWritingShortcuts(shortcuts);
    this.render();
  }

  destroy(): void {
    this.setEnabled(false);
    this.root?.unmount();
    this.host?.remove();
    this.root = undefined;
    this.host = undefined;
  }

  private async loadRememberedTarget(): Promise<void> {
    try {
      const target = await loadWritingTarget(this.document.location.hostname);
      if (target && !this.targetTouched) {
        this.target = target;
        this.render();
      }
    } catch {
      // A storage failure should not disable the writing translator.
    }
  }

  private setEditor(editor: WritingEditor): void {
    if (this.editor !== editor) {
      this.cancelActiveRequest();
      this.open = false;
      this.phase = 'idle';
      this.preview = '';
      this.error = '';
      this.snapshot = undefined;
      this.autoReplace = false;
      this.editor = editor;
    }
    this.updatePosition();
    this.render();
  }

  private clearEditor(): void {
    this.cancelActiveRequest();
    this.editor = undefined;
    this.snapshot = undefined;
    this.autoReplace = false;
    this.open = false;
    this.phase = 'idle';
    this.preview = '';
    this.error = '';
    this.render();
  }

  private updatePosition(): void {
    if (!this.editor) return;
    const view = this.document.defaultView;
    const rect = this.editor.getBoundingClientRect();
    const viewportWidth = Math.max(1, view?.innerWidth ?? 1);
    const viewportHeight = Math.max(1, view?.innerHeight ?? 1);
    const iconLeft = Math.max(
      8,
      Math.min(viewportWidth - 40, rect.right + 38 <= viewportWidth ? rect.right + 6 : rect.right - 38),
    );
    const iconTop = Math.max(8, Math.min(viewportHeight - 40, rect.top + Math.max(0, (rect.height - 32) / 2)));
    const popoverWidth = Math.min(392, viewportWidth - 16);
    const popoverLeft = Math.max(8, Math.min(viewportWidth - popoverWidth - 8, iconLeft));
    const roomBelow = viewportHeight - rect.bottom;
    this.position = {
      iconLeft,
      iconTop,
      popoverLeft,
      ...(roomBelow >= 280
        ? { popoverTop: Math.max(8, rect.bottom + 8) }
        : { popoverBottom: Math.max(8, viewportHeight - rect.top + 8) }),
    };
  }

  private openTranslator = (): void => {
    this.beginTranslation(false);
  };

  private beginTranslation(autoReplace: boolean): void {
    if (!this.editor || !isEligibleWritingEditor(this.editor)) return;
    this.cancelActiveRequest();
    this.autoReplace = autoReplace;
    this.open = true;
    const snapshot = captureDraftSnapshot(this.editor);
    if (!snapshot) {
      this.snapshot = undefined;
      this.phase = 'error';
      this.error = 'Enter text to translate.';
      this.preview = '';
      this.render();
      return;
    }
    this.snapshot = snapshot;
    void this.requestTranslation(snapshot);
  }

  private retry = (): void => {
    if (!this.editor) return;
    if (this.autoReplace) this.editor.focus({ preventScroll: true });
    const snapshot =
      this.snapshot && isDraftSnapshotCurrent(this.snapshot)
        ? this.snapshot
        : captureDraftSnapshot(this.editor);
    if (!snapshot) {
      this.phase = 'error';
      this.error = 'Enter text to translate.';
      this.render();
      return;
    }
    this.snapshot = snapshot;
    void this.requestTranslation(snapshot);
  };

  private selectTarget = (input: TargetLanguage): void => {
    const target = validateTargetLanguage(input);
    if (!target) return;
    this.autoReplace = false;
    this.rememberTarget(target);
    if (this.editor) {
      const snapshot =
        this.snapshot && isDraftSnapshotCurrent(this.snapshot)
          ? this.snapshot
          : captureDraftSnapshot(this.editor);
      if (snapshot) {
        this.snapshot = snapshot;
        void this.requestTranslation(snapshot);
      }
    }
    this.render();
  };

  private rememberTarget(target: TargetLanguage): void {
    this.target = target;
    this.targetTouched = true;
    void rememberWritingTarget(this.document.location.hostname, target).catch(() => undefined);
  }

  private async requestTranslation(snapshot: DraftSnapshot): Promise<void> {
    this.cancelActiveRequest();
    const requestId = `writing-${Date.now().toString(36)}-${this.requestSequence++}`;
    this.activeRequestId = requestId;
    this.phase = 'loading';
    this.preview = '';
    this.error = '';
    this.render();
    try {
      const response = (await browser.runtime.sendMessage({
        type: 'TRANSLATE_DRAFT',
        payload: {
          requestId,
          text: snapshot.source,
          targetLanguage: this.target,
        },
      })) as DraftTranslationResponse;
      if (this.activeRequestId !== requestId) return;
      this.activeRequestId = undefined;
      if (response.error || !response.translation) {
        this.phase = 'error';
        this.error = response.error?.message ?? 'The provider returned an empty translation.';
      } else {
        this.phase = 'success';
        this.preview = response.translation;
        if (this.autoReplace) {
          const active = deepestActiveElement(this.document);
          if (!this.enabled || !isEligibleWritingEditor(snapshot.editor) || !active ||
            (active !== snapshot.editor && !snapshot.editor.contains(active))) {
            this.clearEditor();
            return;
          }
          this.replace();
          return;
        }
      }
    } catch (error) {
      if (this.activeRequestId !== requestId) return;
      this.activeRequestId = undefined;
      this.phase = 'error';
      this.error = readableError(error);
    }
    this.render();
  }

  private cancelActiveRequest(): void {
    const requestId = this.activeRequestId;
    if (!requestId) return;
    this.activeRequestId = undefined;
    void browser.runtime.sendMessage({
      type: 'CANCEL_DRAFT_TRANSLATION',
      requestId,
    }).catch(() => undefined);
  }

  private replace = (): void => {
    if (!this.snapshot || this.phase !== 'success') return;
    const result = replaceDraftSnapshot(this.snapshot, this.preview);
    if (!result.ok) {
      this.phase = 'error';
      this.preview = '';
      this.error = result.error ?? 'The draft could not be replaced.';
      this.render();
      return;
    }
    this.close();
  };

  private close = (): void => {
    this.cancelActiveRequest();
    this.open = false;
    this.phase = 'idle';
    this.preview = '';
    this.error = '';
    this.snapshot = undefined;
    this.autoReplace = false;
    this.editor?.focus({ preventScroll: true });
    this.updatePosition();
    this.render();
  };

  private render(): void {
    if (!this.root || !this.host) return;
    const visible = this.enabled && Boolean(this.editor);
    if (visible) ensureOverlayAttached(this.document, this.host);
    const translatingSelection = Boolean(
      this.snapshot &&
        (this.snapshot.start !== 0 || this.snapshot.end !== this.snapshot.draft.length),
    );
    this.root.render(
      <WritingTranslatorView
        visible={visible}
        open={this.open}
        phase={this.phase}
        position={this.position}
        target={this.target}
        preview={this.preview}
        error={this.error}
        translatingSelection={translatingSelection}
        shortcuts={this.shortcuts}
        autoReplace={this.autoReplace}
        onOpen={this.openTranslator}
        onClose={this.close}
        onRetry={this.retry}
        onReplace={this.replace}
        onTarget={this.selectTarget}
      />,
    );
  }
}
