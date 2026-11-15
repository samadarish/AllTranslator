/**
 * Maps a frame's viewport coordinates onto the top-level browser viewport.
 * A point (x, y) in the frame appears at (left + scaleX * x, top + scaleY * y)
 * in the top-level viewport.
 */
export interface FrameGeometry {
  left: number;
  top: number;
  scaleX: number;
  scaleY: number;
  /** Size of the top-level viewport, which is what tab screenshots cover. */
  viewportWidth: number;
  viewportHeight: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function pixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns the frame's placement in the top-level viewport, or undefined when an
 * ancestor frame is cross-origin and its layout cannot be read.
 */
export function topViewportGeometry(view: Window | null | undefined): FrameGeometry | undefined {
  if (!view) return undefined;
  let left = 0;
  let top = 0;
  let scaleX = 1;
  let scaleY = 1;
  let current: Window = view;
  for (let depth = 0; depth < 32; depth += 1) {
    let parent: Window;
    try {
      parent = current.parent;
    } catch {
      return undefined;
    }
    if (!parent || parent === current) {
      return {
        left,
        top,
        scaleX,
        scaleY,
        viewportWidth: Math.max(1, current.innerWidth),
        viewportHeight: Math.max(1, current.innerHeight),
      };
    }

    let frame: Element | null;
    try {
      // Null when the parent document is cross-origin.
      frame = current.frameElement;
    } catch {
      return undefined;
    }
    const parentView = frame?.ownerDocument.defaultView;
    if (!frame || !parentView) return undefined;

    const rect = frame.getBoundingClientRect();
    const style = parentView.getComputedStyle(frame);
    const element = frame as HTMLElement;
    // getBoundingClientRect includes CSS transforms; offset sizes do not.
    const frameScaleX = element.offsetWidth > 0 ? rect.width / element.offsetWidth : 1;
    const frameScaleY = element.offsetHeight > 0 ? rect.height / element.offsetHeight : 1;
    const contentLeft =
      rect.left + frameScaleX * (pixels(style.borderLeftWidth) + pixels(style.paddingLeft));
    const contentTop =
      rect.top + frameScaleY * (pixels(style.borderTopWidth) + pixels(style.paddingTop));

    left = contentLeft + frameScaleX * left;
    top = contentTop + frameScaleY * top;
    scaleX *= frameScaleX;
    scaleY *= frameScaleY;
    current = parent;
  }
  return undefined;
}

/**
 * Clips a rectangle to the frame's own viewport, then maps it into top-level
 * viewport coordinates. Content outside the frame is never included.
 */
export function mapRectToTopViewport(
  rect: ViewportRect,
  frameWidth: number,
  frameHeight: number,
  geometry: FrameGeometry,
): ViewportRect {
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(frameWidth, rect.left + rect.width);
  const bottom = Math.min(frameHeight, rect.top + rect.height);
  return {
    left: geometry.left + geometry.scaleX * left,
    top: geometry.top + geometry.scaleY * top,
    width: Math.max(0, right - left) * geometry.scaleX,
    height: Math.max(0, bottom - top) * geometry.scaleY,
  };
}
