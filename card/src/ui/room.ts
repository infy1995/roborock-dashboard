// The room the view of the map has around the whole map, which the stylesheet
// places in its middle: the view fills its frame, the map keeps its shape.
import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { NO_ROOM, type Point } from './zoom';

export interface Size {
  width: number;
  height: number;
}

/**
 * How many times as wide and as high as the whole map, `map` in any unit, a view
 * of `view` is; no room without a size of the view.
 */
export function roomOf(view: Size | null, map: Size): Point {
  if (!view) {
    return NO_ROOM;
  }
  const wider = view.width / view.height / (map.width / map.height);
  return wider >= 1 ? { x: wider, y: 1 } : { x: 1, y: 1 / wider };
}

/**
 * The size of the element in `ref`, followed as it changes; `null` until it has
 * been measured and where the browser cannot report sizes. An element without a
 * size, as in a hidden tab, keeps the last one. The element may be replaced.
 */
export function useSize(ref: RefObject<HTMLElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setElement(ref.current);
  });
  // Before the first paint, so that a zoomed map is not drawn elsewhere first.
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const measure = () => {
      // Not the bounding box, which a dialog that zooms in would scale.
      const { clientWidth: width, clientHeight: height } = element;
      if (width > 0 && height > 0) {
        setSize((last) =>
          last?.width === width && last.height === height ? last : { width, height },
        );
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [element]);
  return size;
}
