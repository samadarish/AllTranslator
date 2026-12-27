# Fast AI Translator

Fast AI Translator is a Chrome and Edge extension that translates visible website text, writing drafts, and text inside webpage images through an OpenAI-compatible API such as Sub2API.

## Features

- Fast translation of all safe, visible viewport text, including sidebars and navigation
- Content inside embedded frames (iframes, including `about:blank` and `blob:` frames), translated once the frame is on screen
- OpenAI-compatible `/v1/models` and `/v1/chat/completions` support
- Dynamic page and single-page application updates
- Mixed-language application support, including virtualized Telegram messages
- English-page filtering that avoids sending already-English text to the provider
- In-place translation without removing links or formatting
- One-click restoration of original text
- Local translation memory shared across models, with an optional unlimited lifetime
- Popup with live progress across every frame, a per-site on/off switch, and quick feature toggles
- Light and dark themes for the popup, settings, and on-page controls, following the system setting
- Domain exclusions, request concurrency controls, and local-only API key storage
- Turbo batching with 8 concurrent requests by default, a maximum of 24, and automatic rate-limit backoff
- Red blinking text while a translation is pending, followed by a brief green flash once it is translated
- An opt-in writing control for selected text or complete drafts, with preview and confirm-to-replace behavior
- Common global and Indian writing targets, custom language codes, and per-host target memory
- A manual image control that translates text in the selected visible webpage image into a preview
- Searchable image target languages, retry and rate-limit states, and one-click copy
- Provider timing in the popup and connection test for comparing model speed
- Configurable request timeout, with a 5-minute default and an option to wait without an extension deadline
- Passwords, one-time codes, numeric/email/URL fields, code editors, and oversized drafts are excluded

## Writing translation

Focus a supported editor and select the Languages control, or press `Alt+Shift+Enter`. The translator uses the selected text when there is a selection and the complete draft otherwise. Review the preview and choose **Replace**, or press `Alt+Shift+Enter` again to confirm it. The extension never submits or sends the result.

For immediate replacement while typing, configure **Writing shortcuts** in Settings. Assign a language to any of `Alt+Shift+1` through `Alt+Shift+9`, then select **Save settings**. Assignments apply to open tabs immediately. Slot 1 defaults to English; slots 2–9 start unassigned. Search the language list, enter a custom language, or choose **Unassigned** to disable a slot.

Focus a text field or message editor and press its assigned shortcut. It translates the selected text, or the whole draft if nothing is selected, and replaces it automatically. You still send the message yourself. `Escape` cancels; editing the draft or leaving the editor while translation is pending prevents replacement. `Alt+Shift+Enter` retains the preview-and-confirm workflow.

Simplified and Traditional Chinese shortcuts translate directly from your draft. If the provider rejects the request parameters, has a temporary upstream failure, or returns an unusable translation, the extension can retry once with a shorter request to the same model. This retry omits optional parameters such as reasoning effort. If both attempts fail, your draft stays unchanged.

Page translation also translates native dropdown option and group labels into English while preserving submitted values and selection. **Restore original** restores their original labels. Editable text areas are translated only when you use the writing translator or a typing shortcut.

When a provider skips Chinese labels or copies them into an English page translation, the extension retries those labels individually. If some text still fails, open the popup and choose **Retry remaining** to translate the missing visible text while keeping successful translations in place.

## Image translation

Hover or focus a substantial webpage image and select its Languages control. The extension captures the visible part of that image only after the control is selected, translates readable text into English by default, and shows a text preview. Change the target from the searchable language picker, then choose **Copy**. Images are never modified and no action is submitted automatically.

High-detail image translation can take longer than page text. Increase **Request timeout (seconds)** under **Provider connection** when your model is slow, then save and retry. Retry reuses the in-memory image crop instead of capturing the page again.

Images inside embedded frames can be translated when every frame between the image and the page is from the same site, because the extension must know where the frame sits on screen to crop the capture. The image control is not shown in frames embedded from other sites.

## Embedded frames and the popup

Many apps render their main content inside an iframe. The extension runs in every frame of a page, skips tiny frames such as tracking pixels, and starts translating a frame only when it scrolls into view. **Translate this page** and **Restore original** in the popup apply to every frame, and the progress shown combines all of them.

Use the **This site** switch in the popup to turn translation off for the current site. It adds the site to **Excluded domains** in Settings; switching it back on removes the entry.

## Performance

Translation is limited to text on screen. Scans cache style and layout reads for the duration of each pass, skip hidden subtrees and content far outside the viewport, and wait for scrolling to pause briefly (at most about a quarter of a second) before rescanning. Rescans caused only by class or style changes, such as animations, run at most every 250 ms. On-page controls are created only when their feature is enabled.

## Translation memory

Under **Settings → Cache & privacy**, keep **Translation memory** enabled to reuse matching results when you change models or reasoning effort. New requests use your selected model. To translate the same content again with that model, select **Clear cache** and reload the page.

Page translations are saved locally for **30 days** by default. Set a lifetime of **1–365 days** or check **Unlimited**, then select **Save settings**. Unlimited removes time-based expiry. The browser still removes the least recently used entries during cleanup if the page cache exceeds **50 MB**. An update from a previous build reuses existing entries and preserves their original age.

Writing and image results stay in bounded session memory for the same provider and target language. They survive background worker restarts and use the same expiry setting. Ending the browser session, reloading the extension or changing provider credentials clears these private results, even with Unlimited selected. **Clear cache** removes results for all three features. Turning off **Translation memory** bypasses the cache without deleting saved page translations.

## Slow providers and request timeout

Under **Settings → Provider connection**, set **Request timeout (seconds)** and select **Save settings**. The default is **300 seconds (5 minutes)** per request. Enter **0** to disable the extension's deadline, or a value from **1 to 86400** seconds (up to 24 hours).

This covers the whole request, including time to first token and downloading the complete response, for page, writing, and image translations, model loading, and connection tests. Test buttons use the timeout currently entered before saving. Saved changes apply to new requests; an already-running request retains its original deadline. Cancellation still works with the deadline disabled. Providers and network intermediaries can still enforce their own limits.

The extension keeps its background worker active only while provider requests are pending and releases it when they finish, fail, or are cancelled. Chrome/Edge 110 or later is required.

## English-page filtering

Under **Translation behavior**, **Strong evidence** is the default English page policy. It skips text that appears to already be English while preserving clear mixed-language passages. **Strict English** skips all Latin-script text on English pages to minimize provider requests; non-Latin text can still be translated in either mode.

## Build

```powershell
npm install
npm run check
```

The unpacked extension is generated at:

- Chrome: `.output/chrome-mv3`
- Edge: `.output/edge-mv3`

ZIP packages can be generated with `npm run zip` and `npm run zip:edge`.

## Install in Chrome or Edge

1. Open the browser extension management page.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select `.output/chrome-mv3` for Chrome or `.output/edge-mv3` for Edge.
5. Open **Fast AI Translator** and select **Configure provider**.

After updating an unpacked build, select **Reload** on the extension card and refresh open tabs so the new content script is used.

## Configure Sub2API

1. Enter the hosted API base URL, with or without `/v1`.
2. Enter the Sub2API API key.
3. Select **Load models** and choose a model for page and writing translation.
4. For image translation, choose `gpt-5.6-luna` for speed or `gpt-5.6-terra` for small or dense text when those models are available from your provider. Leaving **Image model** blank uses the main model.
5. Choose a **Reasoning effort** when the selected model and provider support it, or leave it at **Provider default**.
6. Under **Translation behavior**, keep **Strong evidence** for mixed-language pages or choose **Strict English** to minimize requests on English pages.
7. Select **Test connection** and **Test image model**.
8. Save the settings and reload the page to translate automatically.

The API key is stored in browser extension storage. It is never committed to this repository or inserted into website JavaScript. Page text is sent to the configured provider when translation is enabled. Draft translations are cached only in bounded extension memory; persistent storage contains only the selected target language for recently used hostnames, never draft content.

The extension requests access to all webpages for page translation and browser-supported image capture, while its content scripts remain limited to HTTP and HTTPS pages and the frames they embed. The `scripting` permission lets the popup read translation progress from every frame; it adds no browser warning. Image capture is manual and starts only after selecting an image's Languages control. The selected image crop and translated image text are held only in bounded extension memory and are never written to persistent storage.
