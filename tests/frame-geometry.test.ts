import { describe, expect, it } from 'vitest';
import { mapRectToTopViewport, topViewportGeometry } from '../lib/frame-geometry';

interface FakeFrame {
  rect: { left: number; top: number; width: number; height: number };
  offsetWidth: number;
  offsetHeight: number;
  border?: number;
  padding?: number;
}

/** Builds a chain of windows, outermost first, as seen from the innermost frame. */
function windowChain(topSize: { width: number; height: number }, frames: Array<FakeFrame | null>): Window {
  const top = { innerWidth: topSize.width, innerHeight: topSize.height } as Window & { parent: Window };
  top.parent = top;
  let parent: Window = top;
  let current: Window = top;
  for (const frame of frames) {
    const child = { innerWidth: 300, innerHeight: 200, parent } as unknown as Window & {
      frameElement: Element | null;
    };
    if (frame) {
      const parentView = {
        getComputedStyle: () => ({
          borderLeftWidth: `${frame.border ?? 0}px`,
          borderTopWidth: `${frame.border ?? 0}px`,
          paddingLeft: `${frame.padding ?? 0}px`,
          paddingTop: `${frame.padding ?? 0}px`,
        }),
      };
      child.frameElement = {
        getBoundingClientRect: () => frame.rect,
        offsetWidth: frame.offsetWidth,
        offsetHeight: frame.offsetHeight,
        ownerDocument: { defaultView: parentView },
      } as unknown as Element;
    } else {
      // A cross-origin parent hides the embedding element.
      child.frameElement = null;
    }
    parent = child;
    current = child;
  }
  return current;
}

describe('frame geometry', () => {
  it('uses the identity mapping for the top frame', () => {
    expect(topViewportGeometry(window)).toEqual({
      left: 0,
      top: 0,
      scaleX: 1,
      scaleY: 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
  });

  it('adds nested same-origin frame offsets, borders, and padding', () => {
    const inner = windowChain({ width: 1200, height: 800 }, [
      { rect: { left: 100, top: 50, width: 800, height: 600 }, offsetWidth: 800, offsetHeight: 600, border: 2 },
      { rect: { left: 10, top: 20, width: 300, height: 200 }, offsetWidth: 300, offsetHeight: 200, padding: 4 },
    ]);
    const geometry = topViewportGeometry(inner)!;
    expect(geometry).toMatchObject({ left: 116, top: 76, scaleX: 1, scaleY: 1, viewportWidth: 1200, viewportHeight: 800 });
  });

  it('accounts for transformed frames', () => {
    const inner = windowChain({ width: 1000, height: 700 }, [
      { rect: { left: 40, top: 30, width: 400, height: 300 }, offsetWidth: 800, offsetHeight: 600 },
    ]);
    expect(topViewportGeometry(inner)).toMatchObject({ left: 40, top: 30, scaleX: 0.5, scaleY: 0.5 });
  });

  it('refuses frames below a cross-origin ancestor', () => {
    expect(topViewportGeometry(windowChain({ width: 1000, height: 700 }, [null]))).toBeUndefined();
  });

  it('clips to the frame viewport before mapping into the top viewport', () => {
    const mapped = mapRectToTopViewport(
      { left: -20, top: 150, width: 200, height: 100 },
      300,
      200,
      { left: 100, top: 50, scaleX: 2, scaleY: 2, viewportWidth: 1200, viewportHeight: 800 },
    );
    expect(mapped).toEqual({ left: 100, top: 350, width: 360, height: 100 });
  });
});
