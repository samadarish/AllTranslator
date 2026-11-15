import { browser } from 'wxt/browser';
import { PageTranslator } from '../lib/page-translator';
import { STORAGE_KEYS } from '../lib/constants';
import { FRAME_HANDLE_KEY, type FrameHandle, type PageCommand } from '../lib/page-frames';
import { isDomainExcluded } from '../lib/url';
import type {
  PageRequest,
  PageTranslationStatus,
  PublicSettingsResponse,
  TranslatorSettings,
} from '../lib/types';
import { WritingTranslator } from '../lib/writing-translator';
import { ImageTranslator } from '../lib/image-translator';

/** Embedded frames smaller than this (tracking pixels, hidden widgets) are left alone. */
const MIN_FRAME_WIDTH = 48;
const MIN_FRAME_HEIGHT = 24;

function isTopFrame(): boolean {
  try {
    return window.top === window;
  } catch {
    return false;
  }
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  // Many apps (dashboards, embedded editors, chat widgets) render their real
  // content inside iframes, including about:blank and blob: frames.
  allFrames: true,
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  runAt: 'document_end',
  async main() {
    const topFrame = isTopFrame();
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });

    let response = (await browser.runtime.sendMessage({
      type: 'GET_PUBLIC_SETTINGS',
    })) as PublicSettingsResponse;
    let translator = new PageTranslator(response.settings, document);
    const writingTranslator = new WritingTranslator(document);
    const imageTranslator = new ImageTranslator(document);
    let frameVisible = topFrame;

    const canRun = (settings: TranslatorSettings, configured: boolean) =>
      settings.enabled &&
      configured &&
      !isDomainExcluded(location.hostname, settings.excludedDomains);

    const isFrameUsable = () =>
      topFrame ||
      (window.innerWidth >= MIN_FRAME_WIDTH && window.innerHeight >= MIN_FRAME_HEIGHT);

    const updateWritingTranslator = () => {
      writingTranslator.setShortcuts(response.settings.writingShortcuts);
      writingTranslator.setEnabled(
        canRun(response.settings, response.configured) &&
          response.settings.writingTranslatorEnabled &&
          isFrameUsable(),
      );
    };

    const updateImageTranslator = () => {
      imageTranslator.setEnabled(
        canRun(response.settings, response.configured) &&
          response.settings.imageTranslatorEnabled &&
          isFrameUsable() &&
          imageTranslator.canCaptureImages(),
      );
    };

    const startAutomatically = async () => {
      if (!canRun(response.settings, response.configured) || !response.settings.autoTranslate) return;
      // Embedded frames wait until they are actually on screen.
      if (!topFrame && (!frameVisible || !isFrameUsable())) return;
      await translator.start();
    };

    const runCommand = async (command: PageCommand): Promise<PageTranslationStatus> => {
      await ready;
      if (command === 'GET_PAGE_STATUS') return translator.getStatus();
      if (command === 'RESTORE_PAGE') return translator.restore();
      if (!canRun(response.settings, response.configured)) {
        return {
          ...translator.getStatus(),
          state: 'error',
          lastError: response.configured
            ? 'Translation is disabled for this site.'
            : 'Complete provider setup first.',
        };
      }
      if (!topFrame && !isFrameUsable()) return translator.getStatus();
      return translator.start(true);
    };

    // Reachable from the popup through scripting.executeScript. This lives in
    // the extension's isolated world, so page scripts cannot see or call it.
    const handle: FrameHandle = { run: runCommand };
    (globalThis as unknown as Record<string, FrameHandle>)[FRAME_HANDLE_KEY] = handle;

    if (!topFrame && typeof IntersectionObserver !== 'undefined') {
      // The implicit root is the browser viewport, even across origins, so this
      // reports whether the frame is visible in the page that embeds it.
      translator.setViewportVisible(false);
      const observer = new IntersectionObserver((entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible === frameVisible) return;
        frameVisible = visible;
        translator.setViewportVisible(visible);
        if (!visible) return;
        // A frame that was hidden at load (for example a closed chat widget)
        // may only now have a usable size.
        updateWritingTranslator();
        updateImageTranslator();
        void startAutomatically();
      });
      observer.observe(document.documentElement);
    } else if (!topFrame) {
      frameVisible = true;
    }

    updateWritingTranslator();
    updateImageTranslator();
    markReady();
    await startAutomatically();

    browser.runtime.onMessage.addListener((message: unknown) => {
      if (!message || typeof message !== 'object' || !('type' in message)) return undefined;
      const request = message as PageRequest;
      if (
        request.type === 'GET_PAGE_STATUS' ||
        request.type === 'RESTORE_PAGE' ||
        request.type === 'TRANSLATE_PAGE'
      ) {
        return runCommand(request.type);
      }
      return undefined;
    });

    browser.storage.onChanged.addListener(async (changes, areaName) => {
      if (
        areaName !== 'local' ||
        (!changes[STORAGE_KEYS.settings] && !changes[STORAGE_KEYS.secrets])
      ) {
        return;
      }
      const previousPolicy = response.settings.englishPagePolicy;
      response = (await browser.runtime.sendMessage({
        type: 'GET_PUBLIC_SETTINGS',
      })) as PublicSettingsResponse;
      if (previousPolicy !== response.settings.englishPagePolicy) {
        translator.restore();
        translator = new PageTranslator(response.settings, document);
        if (!topFrame) translator.setViewportVisible(frameVisible);
      } else {
        translator.updateSettings(response.settings);
      }
      updateWritingTranslator();
      updateImageTranslator();
      if (!canRun(response.settings, response.configured)) translator.restore();
      else await startAutomatically();
    });
  },
});
