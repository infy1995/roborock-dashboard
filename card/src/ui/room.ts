// The room the view of the map has around the whole map, which the stylesheet
// places in its middle: the view fills its frame, the map keeps its shape and is
// drawn at `INSET` of the box the view fits it in, so with a margin.
import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { INSET, NO_ROOM, type Point } from './zoom';

export interface Size {
  width: number;
  height: number;
}

/**
 * How many times as wide and as high as the whole map, `map` in any unit, a view
 * of `view` is: the whole map is `INSET` of the box that fits the view, which is
 * `1 / INSET` times as wide and high as it in the direction that fits and more in
 * the other. `NO_ROOM` while the view has no measured size (before the first
 * measure, or where there is no `ResizeObserver`): nothing is drawn over the map
 * then, but the stylesheet's margin already applies, so the room is only right
 * once measured.
 */
export function roomOf(view: Size | null, map: Size): Point {
  if (!view) {
    return NO_ROOM;
  }
  const wider = view.width / view.height / (map.width / map.height);
  return wider >= 1
    ? { x: wider / INSET, y: 1 / INSET }
    : { x: 1 / INSET, y: 1 / wider / INSET };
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
