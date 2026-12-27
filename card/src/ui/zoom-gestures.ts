// Zooming and moving the map with the mouse (the wheel, dragging and a double
// click) and by touch (a pinch, and one finger on a map that is not whole in the
// middle).
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isWhole, NEAR_MIDDLE, nearlyWhole, panBy, pinch, same, settle, WHOLE, zoomAt, type Room, type Zoom } from './zoom';

/** The most of a turn of the wheel that counts at once, in pixels. */
const MOST = 25;
/** The pixels a wheel that counts in lines or pages means by one of them. */
const LINE = 16;
/** How long the wheel rests, in milliseconds, before it zooms out past the whole map. */
export const WHEEL_REST = 250;
/** How long the wheel rests, in milliseconds, before the gesture it runs is over. */
export const WHEEL_STILL = 200;
/** How far a press may stray, in pixels, and still be a click. */
export const STILL = 4;

/**
 * One or two fingers on the map: which, the point between them and how far they
 * are apart, which is 0 for one.
 */
interface Fingers {
  ids: string;
  x: number;
  y: number;
  span: number;
}

function measure(touches: Touch[]): Fingers {
  const first = touches[0]!;
  const second = touches[1] ?? first;
  return {
    ids: touches.map((touch) => touch.identifier).join(),
    x: (first.clientX + second.clientX) / 2,
    y: (first.clientY + second.clientY) / 2,
    span: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
  };
}

/**
 * `view` is the box that shows the map; the gestures work while it holds a
 * map (`.map`). `fixed`: the page does not scroll, so the wheel alone zooms, else only
 * with Ctrl, which is also how a browser reports a pinch on a touchpad.
 * `set` stores a zoom it changes unless told not to: a drag or a pinch is stored
 * once, as it ends, by `store`, which stores where its last move left the map.
 * `room`: how many times as wide and as high as the whole map, in its middle,
 * the view is; the gestures count in fractions of that map, also beside it.
 * `taps`: a tap on the map itself means something (a room is chosen), so one
 * finger moves the map only once it strayed, as one on a marker.
 * A press of the mouse or of one finger on the zones being edited
 * (ui/zone-editor.tsx) is theirs: it draws, never pans; two fingers still pan
 * and zoom.
 * `onGesture`: whether a drag, a pinch or the wheel moves the map now: true at its
 * first move, false once it is over (the wheel: once it rested). A press, a tap, a
 * double click, the keys and the buttons are none.
 */
export function useZoomGestures(
  view: RefObject<HTMLElement | null>,
  current: () => Zoom,
  set: (zoom: Zoom, store?: boolean) => void,
  store: () => void,
  fixed: boolean,
  room: Room,
  taps = false,
  onGesture: (active: boolean) => void,
): void {
  // For the listeners, which stay while these change with every draw.
  const latest = useRef({ current, set, store, fixed, room, taps, onGesture });
  latest.current = { current, set, store, fixed, room, taps, onGesture };
  // The view is removed when a picture fails and is a new element with the next
  // one, so the listeners follow the element.
  const [element, setElement] = useState<HTMLElement | null>(null);
  /** Ends the drag and the touch gesture of the listeners, if there is one. */
  const release = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    setElement(view.current);
    // The release on a map that left the page is not heard of.
    if (!view.current?.querySelector('.map')) {
      release.current?.();
    }
  });
  useLayoutEffect(() => {
    if (!element) {
      return;
    }
    /**
     * The pointer that drags the map, and where it was last. One that was pressed
     * on a marker, or on the whole map in the middle, drags only once it strayed, so
     * that a click opens the marker and does not shift the map by a pixel. `click`: a press
     * on a marker of that whole map, which is a click of it for as far as the map would go back
     * to the middle at its release (`settle`), so until then nothing moves: a map that moved
     * is cut off at the view, and with it a marker that stands out of it.
     */
    let drag: { pointer: number; x: number; y: number; held: boolean; click: boolean } | null = null;
    /** When the wheel, on its way out, last turned at the whole map, where it stops first. */
    let stopped: number | null = null;
    /** The fingers that zoom or move the map, as they were last. */
    let held: Fingers | null = null;
    /** Whether these fingers made the map another size than the whole one, or found it so. */
    let resized = false;
    /** Whether the last press was of a finger, whose double tap is not a double click. */
    let tapped = false;
    /** Where the last press began, and whether it strayed from there. */
    let start = { x: 0, y: 0 };
    let strayed = false;
    /** One finger pressed on a marker of a map it can move, which it does only once it strayed. */
    let onMarker = false;
    /** Whether a drag or a pinch moved the map and that is not stored yet. */
    let unstored = false;
    /** Whether a gesture runs, as told to `onGesture`. */
    let running = false;
    /** Ends the gesture of the wheel, once it rested. */
    let wheelRest: ReturnType<typeof setTimeout> | undefined;
    const tell = (active: boolean) => {
      if (running !== active) {
        running = active;
        latest.current.onGesture(active);
      }
    };
    /** A gesture is over. */
    const rest = () => {
      clearTimeout(wheelRest);
      tell(false);
    };
    /** Moves the map while a drag or a pinch goes on. */
    const move = (next: Zoom) => {
      const { current, set } = latest.current;
      const before = current();
      set(next, false);
      if (!same(current(), before)) {
        unstored = true;
        tell(true);
      }
    };
    /** A turn of the wheel: it takes the map to `next`, or nowhere. */
    const turn = (next: Zoom | null) => {
      const { current, set } = latest.current;
      const before = current();
      if (next) {
        set(next);
      }
      if (running || !same(current(), before)) {
        tell(true);
        clearTimeout(wheelRest);
        wheelRest = setTimeout(() => {
          // A drag or a pinch that moved the map ends the gesture itself.
          if (!unstored) {
            tell(false);
          }
        }, WHEEL_STILL);
      }
    };
    /** Where the whole map lies on the screen: in the middle of the view. */
    const area = () => {
      const box = element.getBoundingClientRect();
      const { room } = latest.current;
      // A border under the view, where a legend stands (a past map), is no part of it.
      const inside = box.height * (element.offsetHeight ? element.clientHeight / element.offsetHeight : 1);
      const width = box.width / room.x;
      const height = inside / room.y;
      return {
        left: box.left + (box.width - width) / 2,
        top: box.top + (inside - height) / 2,
        width,
        height,
      };
    };
    /** Stores where a drag or a pinch left the map. */
    const keep = () => {
      if (unstored) {
        unstored = false;
        latest.current.store();
      }
    };
    /** However the drag ends, it ends here. */
    const endDrag = () => {
      if (drag) {
        drag = null;
        // A press that hardly moved the whole map meant no move.
        if (unstored && latest.current.current().scale === 1) {
          move(settle(latest.current.current(), false, area()));
        }
        keep();
        rest();
      }
    };
    const hasMap = () => element.querySelector('.map') !== null;
    const onButtons = (target: EventTarget | null) =>
      (target as Element).closest('.map-controls, .map-tools, .map-layers') !== null;
    /** The zones being edited, which take a press of the mouse or of one finger themselves. */
    const onZones = (target: EventTarget | null) => (target as Element).closest('.zone-layer.editing') !== null;
    /** While zones are edited the mouse moves nothing, also beside the map. */
    const editing = () => element.querySelector('.zone-layer.editing') !== null;
    /** A marker or a room's name on the map: a press on it may still drag the map, as on the map. */
    const onPin = (target: EventTarget | null) => (target as Element).closest('.map-pin, .map-room') !== null;
    const away = (x: number, y: number) => Math.hypot(x - start.x, y - start.y) > STILL;
    /** The fingers that started on the map, at most the two that count. */
    const onMap = (touches: TouchList) =>
      Array.from(touches)
        .filter(({ target }) => element.contains(target as Node) && !onButtons(target))
        .slice(0, 2);
    const onWheel = (event: WheelEvent) => {
      const { current, fixed } = latest.current;
      // The menu of the layers may scroll on its own.
      if (!hasMap() || !(event.ctrlKey || fixed) || (event.target as Element).closest('.map-layers-menu')) {
        return;
      }
      // A wheel turned sideways is not for zooming; with Ctrl, any wheel is.
      const sideways = event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!event.ctrlKey && sideways) {
        return;
      }
      // Also where nothing changes, else the browser would zoom the page.
      event.preventDefault();
      const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * LINE;
      const map = area();
      const zoom = current();
      const next = zoomAt(
        zoom,
        Math.exp(-Math.min(MOST, Math.max(-MOST, delta)) / 100),
        { x: (event.clientX - map.left) / map.width, y: (event.clientY - map.top) / map.height },
        latest.current.room,
      );
      const now = Date.now();
      if (zoom.scale > 1 && next.scale <= 1) {
        stopped = now;
        turn(WHOLE);
        return;
      }
      if (delta > 0 && stopped !== null && now - stopped < WHEEL_REST) {
        // Still the same turn.
        stopped = now;
        turn(null);
        return;
      }
      stopped = null;
      turn(next);
    };
    const onDown = (event: PointerEvent) => {
      tapped = event.pointerType === 'touch';
      start = { x: event.clientX, y: event.clientY };
      strayed = false;
      // A finger is for the touch events below.
      if (event.button !== 0 || tapped || onButtons(event.target) || editing()) {
        return;
      }
      if (!hasMap()) {
        return;
      }
      const whole = isWhole(latest.current.current());
      const pin = onPin(event.target);
      const held = !pin && !whole;
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, held, click: pin && whole };
      // Its moves and its release are then heard outside the map too. Not yet for
      // one that has to stray first: the click on a marker would go to the map.
      if (held) {
        element.setPointerCapture(event.pointerId);
      }
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== drag?.pointer) {
        return;
      }
      if ((event.buttons & 1) === 0 || !hasMap()) {
        endDrag();
        return;
      }
      strayed ||= away(event.clientX, event.clientY);
      if (!drag.held) {
        const way = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (drag.click ? way < NEAR_MIDDLE : !strayed) {
          return;
        }
        drag.held = true;
        element.setPointerCapture(event.pointerId);
        if (drag.click) {
          // From here on, so that the map does not jump by that way.
          drag = { ...drag, x: event.clientX, y: event.clientY };
          return;
        }
      }
      const map = area();
      const by = {
        x: (event.clientX - drag.x) / map.width,
        y: (event.clientY - drag.y) / map.height,
      };
      drag = { ...drag, x: event.clientX, y: event.clientY };
      move(panBy(latest.current.current(), by, latest.current.room));
    };
    const onEnd = (event: PointerEvent) => {
      if (event.pointerId === drag?.pointer) {
        endDrag();
      }
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (!hasMap() || tapped || onButtons(event.target) || onPin(event.target) || onZones(event.target)) {
        return;
      }
      // The browser counts a drag that follows a click as a double click too.
      if (strayed) {
        console.debug(
          'roborock-dashboard-card: the double click ended a drag, so the map stays zoomed',
        );
        return;
      }
      latest.current.set(WHOLE);
    };
    /** However the touch gesture ends, it ends here. */
    const letGo = () => {
      if (!held) {
        return;
      }
      held = null;
      // Not after a tap, which moved nothing.
      if (unstored) {
        move(settle(latest.current.current(), resized, area()));
      }
      keep();
      rest();
    };
    /** For a gesture that is cut off: its release is not heard of. */
    const cutOff = () => {
      if (drag || held) {
        console.debug('roborock-dashboard-card: a drag or a pinch of the map was cut off');
      }
      endDrag();
      letGo();
      // That of the wheel.
      rest();
    };
    release.current = cutOff;
    /**
     * Some engines send the end of a finger whose target left the page to that
     * node, where the view does not hear it: heard there then. The same function
     * for every finger, so a target holds it once. A browser may send it to the
     * document instead, as for a node that left a shadow root (`onAway`).
     */
    const onLost = (event: TouchEvent) => {
      const target = event.target as Node;
      if (!Array.from(event.touches).some((touch) => touch.target === target)) {
        target.removeEventListener('touchend', onLost as EventListener);
        target.removeEventListener('touchcancel', onLost as EventListener);
      }
      // One still on the map is heard by the view.
      if (!element.contains(target)) {
        onLift(event);
      }
    };
    // For a new finger and for a move. The card takes two fingers, and one on a map
    // that is not whole in the middle; the rest is the page's.
    const onTouch = (event: TouchEvent) => {
      if (event.type === 'touchstart') {
        for (const { target } of Array.from(event.changedTouches)) {
          target.addEventListener('touchend', onLost as EventListener, { signal });
          target.addEventListener('touchcancel', onLost as EventListener, { signal });
        }
        // A pen is a pointer and a touch at once, and must move the map once.
        endDrag();
        onMarker = false;
        if (!held) {
          resized = !nearlyWhole(latest.current.current().scale);
        }
      } else if (!held) {
        return;
      }
      // A tap on a button has to stay a click.
      if (onButtons(event.target)) {
        return;
      }
      const { current } = latest.current;
      const fingers = onMap(event.touches);
      // One finger on the zones being edited draws: not a move of the map.
      if (event.type === 'touchstart' && fingers.length === 1 && onZones(event.target)) {
        letGo();
        return;
      }
      // One finger on the whole map in the middle scrolls the page. One that is
      // moving the map goes on, also through the middle.
      const wanted = fingers.length === 2 || (fingers.length === 1 && (held !== null || !isWhole(current())));
      if (!hasMap() || !wanted) {
        letGo();
        return;
      }
      if (!event.cancelable) {
        console.debug(
          'roborock-dashboard-card: the page is scrolling, so the touch does not move the map',
        );
        letGo();
        return;
      }
      const now = measure(fingers);
      // One finger on a marker, or anywhere where a tap chooses a room: kept
      // from the page only once it strays, so that a tap opens the marker or
      // chooses the room; the map does not scroll the page meanwhile.
      if (fingers.length === 1 && event.type === 'touchstart' && (onPin(event.target) || latest.current.taps)) {
        onMarker = true;
        start = { x: now.x, y: now.y };
        held = now;
        return;
      }
      // Only a move of that finger can follow: another finger starts anew.
      if (onMarker) {
        if (!away(now.x, now.y)) {
          return;
        }
        onMarker = false;
      }
      // Not for the page, and not for a swipe to another view above the card.
      event.preventDefault();
      event.stopPropagation();
      // A new finger, or others than before, only start from where they are,
      // without a jump.
      if (event.type === 'touchmove' && held?.ids === now.ids) {
        const map = area();
        const at = (fingers: Fingers) => ({
          x: (fingers.x - map.left) / map.width,
          y: (fingers.y - map.top) / map.height,
        });
        // The point between the fingers stays between them.
        move(
          pinch(
            current(),
            held.span > 0 ? now.span / held.span : 1,
            at(held),
            at(now),
            latest.current.room,
          ),
        );
        resized ||= !nearlyWhole(current().scale);
      }
      held = now;
    };
    const onLift = (event: TouchEvent) => {
      if (!held || onButtons(event.target)) {
        return;
      }
      event.stopPropagation();
      const left = onMap(event.touches);
      // A finger that stays goes on moving the map, but not one that is whole by now.
      if (event.type === 'touchend' && left.length > 0 && !isWhole(settle(latest.current.current(), resized, area()))) {
        held = measure(left);
      } else {
        letGo();
      }
    };
    const listening = new AbortController();
    const { signal } = listening;
    // Not passive, so that the page can be kept from scrolling.
    element.addEventListener('wheel', onWheel, { passive: false, signal });
    element.addEventListener('touchstart', onTouch, { passive: false, signal });
    element.addEventListener('touchmove', onTouch, { passive: false, signal });
    element.addEventListener('touchend', onLift, { signal });
    element.addEventListener('touchcancel', onLift, { signal });
    element.addEventListener('pointerdown', onDown, { signal });
    element.addEventListener('pointermove', onMove, { signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      element.addEventListener(type, onEnd, { signal });
    }
    element.addEventListener('dblclick', onDoubleClick, { signal });
    window.addEventListener('blur', rest, { signal });
    /** An end the view does not hear: the gesture is over once none of its fingers is left. */
    const onAway = (event: TouchEvent) => {
      if (!held || event.composedPath().includes(element)) {
        return;
      }
      // By identifier: outside the shadow root the target of a touch is the card.
      const left = Array.from(event.touches, (touch) => String(touch.identifier));
      if (!held.ids.split(',').some((id) => left.includes(id))) {
        letGo();
      }
    };
    window.addEventListener('touchend', onAway, { signal });
    window.addEventListener('touchcancel', onAway, { signal });
    return () => {
      listening.abort();
      // Also as the card leaves the page.
      cutOff();
    };
  }, [element]);
}
