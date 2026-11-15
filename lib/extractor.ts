import { isPotentiallyTranslatableText, shouldTranslateText } from './language';
import { isUsefulEnglishTranslation } from './translation-validation';
import { PRIORITY_BATCH_SEGMENTS } from './constants';

const COMMON_SKIP_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  'code',
  'pre',
  'kbd',
  'samp',
  'svg',
  'canvas',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]',
  '[data-fast-ai-translator]',
  '[hidden]',
].join(',');

const TEXT_SKIP_SELECTOR = `${COMMON_SKIP_SELECTOR},input,textarea,select,option`;
const ATTRIBUTE_SKIP_SELECTOR = `${COMMON_SKIP_SELECTOR},input[type="password"]`;

const MAIN_CONTENT_SELECTOR = 'main,[role="main"],article';
const DEFAULT_MAX_SEGMENTS = 30;
const DEFAULT_MAX_CHARACTERS = 8_000;
const DEFAULT_PRIORITY_SLICE_SIZE = PRIORITY_BATCH_SEGMENTS;
const DEFAULT_SLICE_SIZE = 6;
const DEFAULT_SLICE_TIME_BUDGET_MS = 8;
const DEFAULT_NODES_PER_SLICE = 250;
/**
 * Subtrees whose box lies further than this (or one viewport, whichever is
 * larger) outside the viewport are not walked during a visible-only scan.
 */
const OFFSCREEN_SUBTREE_MARGIN_PX = 600;

const TRANSLATABLE_ATTRIBUTES = ['title', 'aria-label', 'alt', 'placeholder'] as const;
export type TranslatableAttribute = (typeof TRANSLATABLE_ATTRIBUTES)[number];

interface TextTarget {
  kind: 'text';
  node: Text;
}

interface AttributeTarget {
  kind: 'attribute';
  element: Element;
  attribute: TranslatableAttribute;
}

interface SelectLabelTarget {
  kind: 'select-label';
  element: HTMLOptionElement | HTMLOptGroupElement;
  attribute: 'label';
  originalLabel: string | null;
  originalText: string | null;
}

export type CandidateTarget = TextTarget | AttributeTarget | SelectLabelTarget;

export interface TranslationCandidate {
  id: string;
  source: string;
  prefix: string;
  suffix: string;
  target: CandidateTarget;
  observedElement: Element;
  translated?: string;
}

export interface ExtractionOptions {
  mainContentOnly?: boolean;
  textOnly?: boolean;
  visibleOnly?: boolean;
  maxSegments?: number;
  maxCharacters?: number;
  skipTextNode?: (node: Text) => boolean;
}

export interface VisibleCandidateCollectorOptions extends ExtractionOptions {
  semanticPriority?: boolean;
  prioritySliceSize?: number;
  sliceSize?: number;
  timeBudgetMs?: number;
  nodesPerSlice?: number;
  signal?: AbortSignal;
}

export interface VisibleCandidateSlice {
  candidates: TranslationCandidate[];
  done: boolean;
}

export interface VisibleCandidateCollector {
  nextSlice(): Promise<VisibleCandidateSlice>;
}

interface Box {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function isDocumentNode(node: Document | Element | ShadowRoot): node is Document {
  return node.nodeType === Node.DOCUMENT_NODE;
}

function composedParent(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

function closestInComposedTree(element: Element, selector: string): Element | null {
  let current: Element | null = element;
  while (current) {
    const match = current.closest(selector);
    if (match) return match;
    const root = current.getRootNode();
    current = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

function isTextSkipped(element: Element | null): boolean {
  return (
    !element ||
    element.matches('[translate="no"]') ||
    Boolean(closestInComposedTree(element, TEXT_SKIP_SELECTOR))
  );
}

function isAttributeSkipped(element: Element): boolean {
  return (
    element.matches('[translate="no"]') ||
    Boolean(closestInComposedTree(element, ATTRIBUTE_SKIP_SELECTOR))
  );
}

interface ChromeDomApi {
  openOrClosedShadowRoot?: (element: Element) => ShadowRoot | null;
}

/**
 * Returns an element's shadow root, including closed roots when the browser
 * exposes them to extensions (chrome.dom.openOrClosedShadowRoot).
 */
export function shadowRootOf(element: Element): ShadowRoot | null {
  if (element.shadowRoot) return element.shadowRoot;
  // Closed roots can only be attached to custom elements in practice; avoid
  // a native call for every ordinary element.
  if (!element.localName.includes('-')) return null;
  const api = (globalThis as { chrome?: { dom?: ChromeDomApi } }).chrome?.dom;
  try {
    return api?.openOrClosedShadowRoot?.(element) ?? null;
  } catch {
    return null;
  }
}

function hasVisiblePlaceholder(element: Element): boolean {
  const tagName = element.tagName.toLowerCase();
  if (tagName !== 'input' && tagName !== 'textarea') return false;
  if (!element.hasAttribute('placeholder')) return false;
  const control = element as HTMLInputElement | HTMLTextAreaElement;
  if (control.value !== '') return false;
  if (tagName === 'textarea') return true;
  return /^(?:email|number|search|tel|text|url)$/.test(
    (element.getAttribute('type') ?? 'text').toLowerCase(),
  );
}

function attributesForExtraction(
  element: Element,
  textOnly: boolean,
  visibleOnly: boolean,
): readonly TranslatableAttribute[] {
  if (visibleOnly) return hasVisiblePlaceholder(element) ? ['placeholder'] : [];
  return textOnly ? [] : TRANSLATABLE_ATTRIBUTES;
}

function whitespaceParts(value: string): { prefix: string; core: string; suffix: string } {
  const match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return {
    prefix: match?.[1] ?? '',
    core: match?.[2] ?? value,
    suffix: match?.[3] ?? '',
  };
}

function selectLabelCandidate(
  element: Element,
  pageLanguage: string,
  nextId: () => string,
  deferLanguageCheck: boolean,
): TranslationCandidate | undefined {
  if (!(element instanceof HTMLOptionElement || element instanceof HTMLOptGroupElement)) return;
  const select = element.closest('select');
  if (!select || isAttributeSkipped(element) || select.matches('[translate="no"]')) return;
  const originalLabel = element.getAttribute('label');
  const originalText = element instanceof HTMLOptionElement ? element.textContent : null;
  const value = originalLabel || (element instanceof HTMLOptionElement ? element.text : '');
  const { prefix, core, suffix } = whitespaceParts(value);
  if (!(deferLanguageCheck ? isPotentiallyTranslatableText(core) : shouldTranslateText(core, pageLanguage))) return;
  return {
    id: nextId(), source: core, prefix, suffix,
    target: { kind: 'select-label', element, attribute: 'label', originalLabel, originalText },
    observedElement: select,
  };
}

function rootsWithin(root: Document | Element | ShadowRoot): Array<Document | Element | ShadowRoot> {
  const roots: Array<Document | Element | ShadowRoot> = [root];
  const scope = isDocumentNode(root) ? root.documentElement : root;
  if (scope instanceof Element) {
    const shadow = shadowRootOf(scope);
    if (shadow) roots.push(...rootsWithin(shadow));
  }
  for (const element of scope.querySelectorAll('*')) {
    const shadow = shadowRootOf(element);
    if (shadow) roots.push(...rootsWithin(shadow));
  }
  return roots;
}

function viewportSize(document: Document): { width: number; height: number } {
  const view = document.defaultView;
  return {
    width: Math.max(0, view?.innerWidth ?? document.documentElement.clientWidth),
    height: Math.max(0, view?.innerHeight ?? document.documentElement.clientHeight),
  };
}

function rectIntersectionArea(rect: DOMRect | DOMRectReadOnly, width: number, height: number): number {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(width, rect.right);
  const bottom = Math.min(height, rect.bottom);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

function isComputedStyleHidden(style: CSSStyleDeclaration): boolean {
  const opacity = Number.parseFloat(style.opacity);
  return (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    (!Number.isNaN(opacity) && opacity <= 0) ||
    style.getPropertyValue('content-visibility') === 'hidden'
  );
}

function isVerticalScrollContainer(style: CSSStyleDeclaration | undefined): boolean {
  return /^(auto|scroll|overlay)$/.test(style?.overflowY ?? '');
}

function hasContainment(style: CSSStyleDeclaration): boolean {
  const contain = style.getPropertyValue('contain');
  return Boolean(
    (contain && contain !== 'none') ||
      /^(auto|hidden)$/.test(style.getPropertyValue('content-visibility')) ||
      /\b(size|inline-size)\b/.test(style.getPropertyValue('container-type')),
  );
}

const CLIPPING_OVERFLOW = /^(auto|clip|hidden|overlay|scroll)$/;

/**
 * Elements painted at a grid of on-screen points, plus all their ancestors.
 * Fixed-position content (cookie bars, chat widgets) can sit inside an
 * ancestor that is itself scrolled far away; such ancestors must still be
 * walked. Edge rows and columns catch bars docked to the viewport edges.
 */
export function onScreenAncestry(document: Document): Set<Element> {
  const ancestry = new Set<Element>();
  if (typeof document.elementsFromPoint !== 'function') return ancestry;
  const { width, height } = viewportSize(document);
  if (width <= 0 || height <= 0) return ancestry;
  const xs = [6, width * 0.25, width * 0.5, width * 0.75, width - 6];
  const ys = [6, height * 0.25, height * 0.5, height * 0.75, height - 6];
  for (const y of ys) {
    for (const x of xs) {
      let hits: Element[] = [];
      try {
        hits = document.elementsFromPoint(x, y);
      } catch {
        continue;
      }
      for (const hit of hits) {
        let current: Element | null = hit;
        while (current && !ancestry.has(current)) {
          ancestry.add(current);
          current = composedParent(current);
        }
      }
    }
  }
  return ancestry;
}

/**
 * Memoizes layout and style reads for one synchronous pass over the DOM.
 *
 * Visibility checks walk every composed ancestor of a node. Without a cache,
 * each text node repeated getComputedStyle for all of its ancestors, which was
 * the dominant cost of scanning large pages. A probe must not be kept across
 * tasks, because layout can change between them.
 */
export class LayoutProbe {
  readonly width: number;
  readonly height: number;
  private readonly view: Window | null;
  private readonly styles = new Map<Element, CSSStyleDeclaration>();
  private readonly styleVisibility = new Map<Element, boolean>();
  private readonly clips = new Map<Element, Box | null>();
  private readonly textSkips = new Map<Element, boolean>();
  private readonly observedElements = new Map<Element, Element>();
  private viewportOverflowElement?: Element;

  constructor(
    readonly document: Document,
    /** Ancestors of on-screen content; never skipped as offscreen. */
    private readonly onScreen: ReadonlySet<Element> = new Set(),
  ) {
    this.view = document.defaultView;
    const { width, height } = viewportSize(document);
    this.width = width;
    this.height = height;
  }

  style(element: Element): CSSStyleDeclaration | undefined {
    if (!this.view) return undefined;
    let style = this.styles.get(element);
    if (!style) {
      style = this.view.getComputedStyle(element);
      this.styles.set(element, style);
    }
    return style;
  }

  /** True when neither the element nor any composed ancestor is style-hidden. */
  isStyleVisible(element: Element): boolean {
    if (!this.view) return false;
    const chain: Element[] = [];
    let current: Element | null = element;
    let visible = true;
    while (current) {
      const known = this.styleVisibility.get(current);
      if (known !== undefined) {
        visible = known;
        break;
      }
      chain.push(current);
      current = composedParent(current);
    }
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const link = chain[index]!;
      visible = visible && !isComputedStyleHidden(this.style(link)!);
      this.styleVisibility.set(link, visible);
    }
    return visible;
  }

  /**
   * The part of the viewport left visible after clipping by the element and
   * all of its composed ancestors, or undefined when nothing remains.
   */
  clip(element: Element): Box | undefined {
    if (!this.view || this.width <= 0 || this.height <= 0) return undefined;
    const chain: Element[] = [];
    let current: Element | null = element;
    let box: Box | null = { top: 0, right: this.width, bottom: this.height, left: 0 };
    while (current) {
      const known = this.clips.get(current);
      if (known !== undefined) {
        box = known;
        break;
      }
      chain.push(current);
      current = composedParent(current);
    }
    const viewportOverflow = chain.length > 0 ? this.viewportOverflow() : undefined;
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const link = chain[index]!;
      if (box) {
        const style = this.style(link)!;
        if (isComputedStyleHidden(style)) {
          box = null;
        } else if (link !== viewportOverflow) {
          const overflow = style.overflow ?? '';
          const clipsX = CLIPPING_OVERFLOW.test(style.overflowX || overflow);
          const clipsY = CLIPPING_OVERFLOW.test(style.overflowY || overflow);
          if (clipsX || clipsY) {
            const rect = link.getBoundingClientRect();
            box = {
              top: clipsY ? Math.max(box.top, rect.top) : box.top,
              bottom: clipsY ? Math.min(box.bottom, rect.bottom) : box.bottom,
              left: clipsX ? Math.max(box.left, rect.left) : box.left,
              right: clipsX ? Math.min(box.right, rect.right) : box.right,
            };
            if (box.bottom <= box.top || box.right <= box.left) box = null;
          }
        }
      }
      this.clips.set(link, box);
    }
    return box ?? undefined;
  }

  isRectVisibleWithin(rect: DOMRect | DOMRectReadOnly, element: Element): boolean {
    const box = this.clip(element);
    if (!box) return false;
    const top = Math.max(box.top, rect.top);
    const bottom = Math.min(box.bottom, rect.bottom);
    const left = Math.max(box.left, rect.left);
    const right = Math.min(box.right, rect.right);
    return bottom > top && right > left;
  }

  isElementInViewport(element: Element): boolean {
    if (!element.isConnected || this.width <= 0 || this.height <= 0 || !this.isStyleVisible(element)) {
      return false;
    }
    return rectIntersectionArea(element.getBoundingClientRect(), this.width, this.height) > 0;
  }

  viewportCoverage(element: Element): number {
    const viewportArea = this.width * this.height;
    return viewportArea > 0
      ? rectIntersectionArea(element.getBoundingClientRect(), this.width, this.height) / viewportArea
      : 0;
  }

  observedElementFor(element: Element): Element {
    const known = this.observedElements.get(element);
    if (known) return known;
    let observed = element;
    while (this.view && observed.parentElement && this.style(observed)?.display === 'contents') {
      observed = observed.parentElement;
    }
    this.observedElements.set(element, observed);
    return observed;
  }

  isTextSkipped(element: Element | null): boolean {
    if (!element) return true;
    let skipped = this.textSkips.get(element);
    if (skipped === undefined) {
      skipped = isTextSkipped(element);
      this.textSkips.set(element, skipped);
    }
    return skipped;
  }

  /**
   * Whether a visible-only scan can skip an element's whole subtree. Every rule
   * here implies the per-node visibility check would reject all descendants,
   * except the offscreen rule, which assumes in-flow descendants stay within a
   * generous margin of their ancestor's box.
   */
  rejectsSubtree(element: Element): boolean {
    if (element.matches(COMMON_SKIP_SELECTOR)) return true;
    if (!this.view) return false;
    if (!this.clip(element)) return true;
    return this.isFarOffscreen(element);
  }

  candidatePosition(candidate: TranslationCandidate): { top: number; left: number } | undefined {
    if (!candidate.observedElement.isConnected) return undefined;
    if (
      candidate.target.kind === 'select-label' &&
      (!candidate.target.element.isConnected || !this.isStyleVisible(candidate.target.element))
    ) {
      return undefined;
    }
    let first: DOMRect | DOMRectReadOnly | undefined;
    for (const rect of candidateClientRects(candidate, this.document)) {
      if (!this.isRectVisibleWithin(rect, candidate.observedElement)) continue;
      if (!first || rect.top < first.top || (rect.top === first.top && rect.left < first.left)) {
        first = rect;
      }
    }
    return first ? { top: first.top, left: first.left } : undefined;
  }

  isCandidateInViewport(candidate: TranslationCandidate): boolean {
    return Boolean(this.candidatePosition(candidate));
  }

  private isFarOffscreen(element: Element): boolean {
    const document = this.document;
    if (element === document.documentElement || element === document.body) return false;
    if (this.onScreen.has(element)) return false;
    const position = this.style(element)?.position;
    if (position === 'fixed' || position === 'sticky') return false;
    const rect = element.getBoundingClientRect();
    // Zero-size wrappers (and display: contents) can still lay out visible children.
    if (rect.width === 0 && rect.height === 0) return false;
    const marginY = Math.max(this.height, OFFSCREEN_SUBTREE_MARGIN_PX);
    const marginX = Math.max(this.width, OFFSCREEN_SUBTREE_MARGIN_PX);
    return (
      rect.bottom < -marginY ||
      rect.top > this.height + marginY ||
      rect.right < -marginX ||
      rect.left > this.width + marginX
    );
  }

  private viewportOverflow(): Element {
    this.viewportOverflowElement ??= this.computeViewportOverflowElement();
    return this.viewportOverflowElement;
  }

  private computeViewportOverflowElement(): Element {
    const document = this.document;
    const root = document.documentElement;
    const body = document.body;
    if (
      root.localName !== 'html' ||
      root.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      body?.localName !== 'body' ||
      body.parentElement !== root
    ) {
      return root;
    }

    const rootStyle = this.style(root)!;
    const bodyStyle = this.style(body)!;
    // Propagated overflow clips at the viewport, even when the root/body box is empty.
    // https://www.w3.org/TR/css-overflow-3/#overflow-propagation
    const overflowX = rootStyle.overflowX || rootStyle.overflow || 'visible';
    const overflowY = rootStyle.overflowY || rootStyle.overflow || 'visible';
    return overflowX === 'visible' &&
      overflowY === 'visible' &&
      rootStyle.display !== 'none' &&
      bodyStyle.display !== 'none' &&
      !hasContainment(rootStyle) &&
      !hasContainment(bodyStyle)
      ? body
      : root;
  }
}

function scrollContainerAtViewportCenter(probe: LayoutProbe): Element | undefined {
  const { document, width, height } = probe;
  if (width <= 0 || height <= 0) return undefined;
  const centerX = width / 2;
  const centerY = height / 2;

  const hitElements = [document.elementFromPoint(centerX, centerY)];
  try {
    hitElements.push(...document.elementsFromPoint(centerX, centerY));
  } catch {
    // Some test DOMs expose elementFromPoint without elementsFromPoint.
  }
  const visited = new Set<Element>();
  for (const hit of hitElements) {
    let current: Element | null = hit;
    while (current) {
      if (visited.has(current)) break;
      visited.add(current);
      if (isVerticalScrollContainer(probe.style(current)) && probe.viewportCoverage(current) >= 0.35) {
        return current;
      }
      current = composedParent(current);
    }
  }
  return undefined;
}

export function findVisibleMainContentRoots(
  document: Document,
  probe = new LayoutProbe(document),
): Element[] {
  const semanticRoots = [...document.querySelectorAll(MAIN_CONTENT_SELECTOR)].filter((element) =>
    probe.isElementInViewport(element),
  );
  const unnestedRoots = semanticRoots.filter(
    (candidate) =>
      !semanticRoots.some((other) => other !== candidate && other.contains(candidate)),
  );
  if (unnestedRoots.length > 0) return unnestedRoots;

  const scrollContainer = scrollContainerAtViewportCenter(probe);
  if (scrollContainer) return [scrollContainer];
  return document.body ? [document.body] : [document.documentElement];
}

function textClientRects(node: Text, document: Document): DOMRect[] {
  try {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  } catch {
    return [];
  }
}

function candidateClientRects(
  candidate: TranslationCandidate,
  document: Document,
): Array<DOMRect | DOMRectReadOnly> {
  if (candidate.target.kind === 'select-label') {
    return [candidate.observedElement.getBoundingClientRect()];
  }
  if (candidate.target.kind === 'attribute') {
    return [candidate.target.element.getBoundingClientRect()];
  }
  const rects = textClientRects(candidate.target.node, document);
  return rects.length > 0
    ? rects
    : [candidate.observedElement.getBoundingClientRect()];
}

export function isCandidateInViewport(
  candidate: TranslationCandidate,
  document: Document,
  probe?: LayoutProbe,
): boolean {
  if (!candidate.observedElement.isConnected) return false;
  return (probe ?? new LayoutProbe(document)).isCandidateInViewport(candidate);
}

function rootsForExtraction(
  root: Document | Element | ShadowRoot,
  semanticPriority: boolean,
  probe?: LayoutProbe,
): Array<Document | Element | ShadowRoot> {
  if (!semanticPriority) return [root];
  const document = isDocumentNode(root) ? root : root.ownerDocument;
  if (!document) return [];
  const layout = probe ?? new LayoutProbe(document);
  const priorityRoots = isDocumentNode(root)
    ? findVisibleMainContentRoots(document, layout)
    : [
        ...(root instanceof Element && root.matches(MAIN_CONTENT_SELECTOR) ? [root] : []),
        ...root.querySelectorAll(MAIN_CONTENT_SELECTOR),
      ].filter((element) => layout.isElementInViewport(element));
  const unnestedPriorityRoots = priorityRoots.filter(
    (candidate) =>
      !priorityRoots.some((other) => other !== candidate && other.contains(candidate)),
  );
  const fallbackRoot = isDocumentNode(root)
    ? (document.body ?? document.documentElement)
    : root;
  return [...new Set<Document | Element | ShadowRoot>([...unnestedPriorityRoots, fallbackRoot])];
}

export function extractCandidates(
  root: Document | Element | ShadowRoot,
  pageLanguage: string,
  nextId: () => string,
  deferLanguageCheck = false,
  options?: ExtractionOptions,
): TranslationCandidate[] {
  const candidates: TranslationCandidate[] = [];
  const positions = new Map<TranslationCandidate, { top: number; left: number }>();
  const semanticPriority = options?.mainContentOnly ?? false;
  const textOnly = options?.textOnly ?? false;
  const visibleOnly = options?.visibleOnly ?? false;
  const seenTextNodes = new WeakSet<Text>();
  const seenAttributeElements = new WeakSet<Element>();
  const probes = new Map<Document, LayoutProbe>();
  const probeFor = (document: Document) => {
    let probe = probes.get(document);
    if (!probe) {
      probe = new LayoutProbe(document);
      probes.set(document, probe);
    }
    return probe;
  };
  const maxSegments = options
    ? Math.max(0, options.maxSegments ?? DEFAULT_MAX_SEGMENTS)
    : Infinity;
  const maxCharacters = options
    ? Math.max(0, options.maxCharacters ?? DEFAULT_MAX_CHARACTERS)
    : Infinity;
  const collectionMaxSegments = Number.isFinite(maxSegments) ? maxSegments + 16 : Infinity;
  const collectionMaxCharacters = Number.isFinite(maxCharacters)
    ? maxCharacters + Math.max(1_024, Math.min(maxCharacters, 4_000))
    : Infinity;
  let characters = 0;
  const addCandidate = (
    candidate: TranslationCandidate,
    document: Document,
  ): 'added' | 'ignored' | 'full' => {
    if (visibleOnly) {
      const position = probeFor(document).candidatePosition(candidate);
      if (!position) return 'ignored';
      positions.set(candidate, position);
    }
    if (
      candidates.length >= collectionMaxSegments ||
      characters + candidate.source.length > collectionMaxCharacters
    ) {
      return 'full';
    }
    candidates.push(candidate);
    characters += candidate.source.length;
    return 'added';
  };

  const rootDocument = isDocumentNode(root) ? root : root.ownerDocument;
  extraction: for (const extractionRoot of rootsForExtraction(
    root,
    semanticPriority,
    rootDocument ? probeFor(rootDocument) : undefined,
  )) {
    const currentRoots = rootsWithin(extractionRoot);
    for (const currentRoot of currentRoots) {
      const ownerDocument = isDocumentNode(currentRoot) ? currentRoot : currentRoot.ownerDocument;
      if (!ownerDocument) continue;
      const probe = probeFor(ownerDocument);
      const walker = ownerDocument.createTreeWalker(currentRoot, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      while (current) {
        const node = current as Text;
        if (seenTextNodes.has(node)) {
          current = walker.nextNode();
          continue;
        }
        seenTextNodes.add(node);
        if (options?.skipTextNode?.(node)) {
          current = walker.nextNode();
          continue;
        }
        const parent = node.parentElement;
        if (!probe.isTextSkipped(parent)) {
          const { prefix, core, suffix } = whitespaceParts(node.nodeValue ?? '');
          const shouldInclude = deferLanguageCheck
            ? isPotentiallyTranslatableText(core)
            : shouldTranslateText(core, pageLanguage);
          if (shouldInclude && parent) {
            const candidate: TranslationCandidate = {
              id: nextId(),
              source: core,
              prefix,
              suffix,
              target: { kind: 'text', node },
              observedElement: probe.observedElementFor(parent),
            };
            const result = addCandidate(candidate, ownerDocument);
            if (result === 'full') break extraction;
          }
        }
        current = walker.nextNode();
      }

      const scope = isDocumentNode(currentRoot) ? currentRoot.documentElement : currentRoot;
      const elements = [
        ...(scope instanceof Element ? [scope] : []),
        ...scope.querySelectorAll('*'),
      ];
      for (const element of elements) {
        if (seenAttributeElements.has(element)) continue;
        seenAttributeElements.add(element);
        if (isAttributeSkipped(element)) continue;
        const labelCandidate = selectLabelCandidate(element, pageLanguage, nextId, deferLanguageCheck);
        if (labelCandidate && addCandidate(labelCandidate, ownerDocument) === 'full') break extraction;
        for (const attribute of attributesForExtraction(element, textOnly, visibleOnly)) {
          const value = element.getAttribute(attribute) ?? '';
          const shouldInclude = deferLanguageCheck
            ? isPotentiallyTranslatableText(value)
            : shouldTranslateText(value, pageLanguage);
          if (!shouldInclude) continue;
          const candidate: TranslationCandidate = {
            id: nextId(),
            source: value.trim(),
            prefix: '',
            suffix: '',
            target: { kind: 'attribute', element, attribute },
            observedElement: probe.observedElementFor(element),
          };
          if (addCandidate(candidate, ownerDocument) === 'full') break extraction;
        }
      }
    }
  }

  if (!options) return candidates;

  const ownerDocument = isDocumentNode(root) ? root : root.ownerDocument;
  if (ownerDocument && visibleOnly) {
    candidates.sort((a, b) => {
      const aPosition = positions.get(a);
      const bPosition = positions.get(b);
      if (!aPosition || !bPosition) return 0;
      return aPosition.top - bPosition.top || aPosition.left - bPosition.left;
    });
  }

  const limited: TranslationCandidate[] = [];
  let limitedCharacters = 0;
  for (const candidate of candidates) {
    if (
      limited.length >= maxSegments ||
      limitedCharacters + candidate.source.length > maxCharacters
    ) {
      break;
    }
    limited.push(candidate);
    limitedCharacters += candidate.source.length;
  }
  return limited;
}

interface CollectorTraversalScope {
  root: Document | Element | ShadowRoot;
  walker: TreeWalker;
  pendingRoot?: Element;
}

function createCollectorTraversalScope(
  root: Document | Element | ShadowRoot,
  excludedSubtrees: readonly Element[],
  rejectsSubtree: (element: Element) => boolean,
): CollectorTraversalScope | undefined {
  const ownerDocument = isDocumentNode(root) ? root : root.ownerDocument;
  if (!ownerDocument) return undefined;
  const excluded = new Set(excludedSubtrees);
  return {
    root,
    walker: ownerDocument.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) =>
          node.nodeType === Node.ELEMENT_NODE &&
          (excluded.has(node as Element) || rejectsSubtree(node as Element))
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      },
    ),
    ...(root instanceof Element ? { pendingRoot: root } : {}),
  };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function createVisibleCandidateCollector(
  root: Document | Element | ShadowRoot,
  pageLanguage: string,
  nextId: () => string,
  deferLanguageCheck = true,
  options: VisibleCandidateCollectorOptions = {},
): VisibleCandidateCollector {
  const ownerDocument = isDocumentNode(root) ? root : root.ownerDocument;
  const semanticPriority = options.semanticPriority ?? options.mainContentOnly ?? true;
  const maxSegments = Math.max(0, options.maxSegments ?? DEFAULT_MAX_SEGMENTS);
  const maxCharacters = Math.max(0, options.maxCharacters ?? DEFAULT_MAX_CHARACTERS);
  const sliceSize = Math.max(1, options.sliceSize ?? DEFAULT_SLICE_SIZE);
  const prioritySliceSize = Math.max(
    1,
    Math.min(sliceSize, options.prioritySliceSize ?? DEFAULT_PRIORITY_SLICE_SIZE),
  );
  const timeBudgetMs = Math.max(1, options.timeBudgetMs ?? DEFAULT_SLICE_TIME_BUDGET_MS);
  const nodesPerSlice = Math.max(1, options.nodesPerSlice ?? DEFAULT_NODES_PER_SLICE);
  const scopes: CollectorTraversalScope[] = [];
  const queuedRoots = new WeakSet<Node>();
  const seenTextNodes = new WeakSet<Text>();
  const seenAttributeElements = new WeakSet<Element>();
  let currentScope: CollectorTraversalScope | undefined;
  let totalSegments = 0;
  let totalCharacters = 0;
  let done = !ownerDocument || maxSegments === 0 || maxCharacters === 0;
  let hasReturnedSlice = false;
  let hasEmittedCandidates = false;
  // Hit-tested once per collector; collectors are rebuilt when the page scrolls.
  const onScreen = ownerDocument && !done ? onScreenAncestry(ownerDocument) : new Set<Element>();
  // Layout is re-read for every slice because the page can change while the
  // collector yields to the event loop.
  let probe: LayoutProbe | undefined = ownerDocument
    ? new LayoutProbe(ownerDocument, onScreen)
    : undefined;
  const rejectsSubtree = (element: Element) => Boolean(probe?.rejectsSubtree(element));

  const enqueueRootPlan = (planRoot: Document | Element | ShadowRoot): void => {
    const plan = rootsForExtraction(planRoot, semanticPriority, probe);
    const fallbackRoot = plan.at(-1);
    const excludedFromFallback = plan
      .slice(0, -1)
      .filter((candidate): candidate is Element => candidate instanceof Element);
    for (const candidateRoot of plan) {
      if (queuedRoots.has(candidateRoot)) continue;
      queuedRoots.add(candidateRoot);
      const scope = createCollectorTraversalScope(
        candidateRoot,
        candidateRoot === fallbackRoot ? excludedFromFallback : [],
        rejectsSubtree,
      );
      if (scope) scopes.push(scope);
    }
  };

  if (!done) enqueueRootPlan(root);

  const nextTraversalNode = (): Node | undefined => {
    while (true) {
      currentScope ??= scopes.shift();
      if (!currentScope) return undefined;
      if (currentScope.pendingRoot) {
        const pending = currentScope.pendingRoot;
        currentScope.pendingRoot = undefined;
        return pending;
      }
      const next = currentScope.walker.nextNode();
      if (next) return next;
      currentScope = undefined;
    }
  };

  const rotateCurrentScope = (): void => {
    if (!currentScope) return;
    scopes.push(currentScope);
    currentScope = undefined;
  };

  const candidateForNode = (
    node: Node,
    layout: LayoutProbe,
  ): { candidate: TranslationCandidate; position: { top: number; left: number } } | undefined => {
    let candidate: TranslationCandidate | undefined;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text;
      if (seenTextNodes.has(text)) return undefined;
      seenTextNodes.add(text);
      if (options.skipTextNode?.(text)) return undefined;
      const parent = text.parentElement;
      if (!parent || layout.isTextSkipped(parent)) return undefined;
      const { prefix, core, suffix } = whitespaceParts(text.nodeValue ?? '');
      const shouldInclude = deferLanguageCheck
        ? isPotentiallyTranslatableText(core)
        : shouldTranslateText(core, pageLanguage);
      if (!shouldInclude) return undefined;
      candidate = {
        id: nextId(),
        source: core,
        prefix,
        suffix,
        target: { kind: 'text', node: text },
        observedElement: layout.observedElementFor(parent),
      };
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const shadow = shadowRootOf(element);
      if (shadow && !queuedRoots.has(shadow)) enqueueRootPlan(shadow);
      if (seenAttributeElements.has(element)) return undefined;
      seenAttributeElements.add(element);
      if (isAttributeSkipped(element)) return undefined;
      const labelCandidate = selectLabelCandidate(element, pageLanguage, nextId, deferLanguageCheck);
      if (labelCandidate) {
        const position = layout.candidatePosition(labelCandidate);
        return position ? { candidate: labelCandidate, position } : undefined;
      }
      const [attribute] = attributesForExtraction(element, options.textOnly ?? false, true);
      if (!attribute) return undefined;
      const value = element.getAttribute(attribute) ?? '';
      const shouldInclude = deferLanguageCheck
        ? isPotentiallyTranslatableText(value)
        : shouldTranslateText(value, pageLanguage);
      if (!shouldInclude) return undefined;
      candidate = {
        id: nextId(),
        source: value.trim(),
        prefix: '',
        suffix: '',
        target: { kind: 'attribute', element, attribute },
        observedElement: layout.observedElementFor(element),
      };
    }

    if (!candidate) return undefined;
    const position = layout.candidatePosition(candidate);
    return position ? { candidate, position } : undefined;
  };

  return {
    async nextSlice(): Promise<VisibleCandidateSlice> {
      if (done || !ownerDocument) return { candidates: [], done: true };
      if (hasReturnedSlice) await yieldToEventLoop();
      probe = new LayoutProbe(ownerDocument, onScreen);
      hasReturnedSlice = true;
      if (options.signal?.aborted) {
        done = true;
        return { candidates: [], done: true };
      }

      const layout = probe;
      const startedAt = performance.now();
      const targetSliceSize = hasEmittedCandidates ? sliceSize : prioritySliceSize;
      const slice: Array<{
        candidate: TranslationCandidate;
        position: { top: number; left: number };
      }> = [];
      let visitedNodes = 0;

      while (
        slice.length < targetSliceSize &&
        visitedNodes < nodesPerSlice &&
        (visitedNodes < 32 || slice.length > 0 || performance.now() - startedAt < timeBudgetMs)
      ) {
        if (totalSegments >= maxSegments || totalCharacters >= maxCharacters) {
          done = true;
          break;
        }
        const node = nextTraversalNode();
        if (!node) {
          done = true;
          break;
        }
        visitedNodes += 1;
        const result = candidateForNode(node, layout);
        if (!result) continue;
        if (totalCharacters + result.candidate.source.length > maxCharacters) {
          done = true;
          break;
        }
        slice.push(result);
        totalSegments += 1;
        totalCharacters += result.candidate.source.length;
      }

      if (!done) rotateCurrentScope();
      slice.sort(
        (a, b) =>
          a.position.top - b.position.top || a.position.left - b.position.left,
      );
      if (slice.length > 0) hasEmittedCandidates = true;
      return { candidates: slice.map(({ candidate }) => candidate), done };
    },
  };
}

export function currentCandidateValue(candidate: TranslationCandidate): string | null {
  if (candidate.target.kind === 'text') {
    return candidate.target.node.isConnected ? candidate.target.node.nodeValue : null;
  }
  if (!candidate.target.element.isConnected) return null;
  if (candidate.target.kind === 'select-label') {
    const { element, originalText } = candidate.target;
    if (originalText !== null && element.textContent !== originalText) return null;
    return element.getAttribute('label') || (element instanceof HTMLOptionElement ? element.text : '');
  }
  return candidate.target.element.getAttribute(candidate.target.attribute);
}

export function originalCandidateValue(candidate: TranslationCandidate): string {
  return `${candidate.prefix}${candidate.source}${candidate.suffix}`;
}

export function translatedCandidateValue(
  candidate: TranslationCandidate,
  translation: string,
): string {
  return candidate.target.kind !== 'attribute'
    ? `${candidate.prefix}${translation}${candidate.suffix}`
    : translation;
}

export function applyCandidate(candidate: TranslationCandidate, translation: string): boolean {
  if (!isUsefulEnglishTranslation(candidate.source, translation)) return false;
  if (currentCandidateValue(candidate) !== originalCandidateValue(candidate)) return false;
  const value = translatedCandidateValue(candidate, translation);
  if (candidate.target.kind === 'text') candidate.target.node.nodeValue = value;
  else candidate.target.element.setAttribute(candidate.target.attribute, value);
  candidate.translated = value;
  return true;
}

export function restoreCandidate(candidate: TranslationCandidate): boolean {
  if (candidate.target.kind === 'select-label') {
    const { element, originalLabel } = candidate.target;
    if (!candidate.translated || element.getAttribute('label') !== candidate.translated) return false;
    if (originalLabel === null) element.removeAttribute('label');
    else element.setAttribute('label', originalLabel);
    candidate.translated = undefined;
    return true;
  }
  if (!candidate.translated || currentCandidateValue(candidate) !== candidate.translated) return false;
  const original = originalCandidateValue(candidate);
  if (candidate.target.kind === 'text') candidate.target.node.nodeValue = original;
  else candidate.target.element.setAttribute(candidate.target.attribute, original);
  candidate.translated = undefined;
  return true;
}
