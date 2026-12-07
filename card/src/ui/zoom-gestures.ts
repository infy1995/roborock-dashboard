// Zooming and moving the map with the mouse: the wheel, dragging and a double
// click.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { panBy, WHOLE, zoomAt, type Zoom } from './zoom';

/** The most of a turn of the wheel that counts at once, in pixels. */
const MOST = 25;
/** The pixels a wheel that counts in lines or pages means by one of them. */
const LINE = 16;

/**
 * `view` is the box that shows the map; the gestures work while it holds the
 * image. `fixed`: the page does not scroll, so the wheel alone zooms, else only
 * with Ctrl, which is also how a browser reports a pinch on a touchpad.
 */
export function useZoomGestures(
  view: RefObject<HTMLElement | null>,
  current: () => Zoom,
  set: (zoom: Zoom) => void,
  fixed: boolean,
): void {
  // For the listeners, which stay while these change with every draw.
  const latest = useRef({ current, set, fixed });
  latest.current = { current, set, fixed };
  // The view is removed when a picture fails and is a new element with the next
  // one, so the listeners follow the element.
  const [element, setElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setElement(view.current));
  useLayoutEffect(() => {
    if (!element) {
      return;
    }
    /** The pointer that drags the map, and where it was last. */
    let drag: { pointer: number; x: number; y: number } | null = null;
    const hasImage = () => element.querySelector('img') !== null;
    const onButtons = (event: Event) =>
      (event.target as Element).closest('.map-controls') !== null;
    const onWheel = (event: WheelEvent) => {
      const { current, set, fixed } = latest.current;
      if (!hasImage() || !(event.ctrlKey || fixed)) {
        return;
      }
      // Also where nothing changes, else the browser would zoom the page.
      event.preventDefault();
      const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * LINE;
      const box = element.getBoundingClientRect();
      set(
        zoomAt(current(), Math.exp(-Math.min(MOST, Math.max(-MOST, delta)) / 100), {
          x: (event.clientX - box.left) / box.width,
          y: (event.clientY - box.top) / box.height,
        }),
      );
    };
    const onDown = (event: PointerEvent) => {
      // A finger is left to the page.
      if (event.button !== 0 || event.pointerType === 'touch' || onButtons(event)) {
        return;
      }
      if (!hasImage() || latest.current.current().scale === 1) {
        return;
      }
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
      // Its moves and its release are then heard outside the map too.
      element.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== drag?.pointer) {
        return;
      }
      if ((event.buttons & 1) === 0 || !hasImage()) {
        drag = null;
        return;
      }
      const { current, set } = latest.current;
      const box = element.getBoundingClientRect();
      const by = {
        x: (event.clientX - drag.x) / box.width,
        y: (event.clientY - drag.y) / box.height,
      };
      drag = { pointer: drag.pointer, x: event.clientX, y: event.clientY };
      set(panBy(current(), by));
    };
    const onEnd = () => {
      drag = null;
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (hasImage() && !onButtons(event)) {
        latest.current.set(WHOLE);
      }
    };
    const listening = new AbortController();
    const { signal } = listening;
    // Not passive, so that the page can be kept from scrolling.
    element.addEventListener('wheel', onWheel, { passive: false, signal });
    element.addEventListener('pointerdown', onDown, { signal });
    element.addEventListener('pointermove', onMove, { signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, onEnd, { signal });
    }
    element.addEventListener('dblclick', onDoubleClick, { signal });
    return () => listening.abort();
  }, [element]);
}
