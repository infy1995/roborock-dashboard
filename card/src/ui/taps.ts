// The one rule of the card for a double tap whose first tap changed what lies under the finger.
import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import { QUICK } from './press';

/** How far apart two taps of a double tap may land, in CSS pixels. */
export const NEAR = 24;
const STEP = 6;

const CONTROL = 'button, a[href], input, select, textarea, [role="button"]';
/** The rooms and pins of the map are not judged after a press on the map; its tools are. */
const ON_MAP = '.map-room, .map-pin';

/** A control and what it is for: Pause that became Resume is another one, though the element stays. */
interface Control {
  element: Element | null;
  name: string;
}
interface Press extends Control {
  /** On a room, a pin or the free map, not on a tool of it. */
  onMap: boolean;
  /** When it was last heard of: as it went down, was let go or clicked. */
  at: number;
  x: number;
  y: number;
  /** What stood around it, at places `STEP` apart. */
  around: (Control & { x: number; y: number })[];
}

/**
 * What a control is for, by its name. The name of a switch, and of a button with `data-toggle`, tells
 * its state, which its own tap changes: it stays the same one, the latter for as long as the mark says
 * so. `aria-pressed` would not do: the chips of two settings can be the same elements.
 */
const named = (element: Element | null): Control => ({
  element,
  name:
    !element || element.matches('[role="switch"]')
      ? ''
      : (element.getAttribute('data-toggle') ?? element.getAttribute('aria-label') ?? element.textContent ?? ''),
});
const same = (one: Control, other: Control) => one.element === other.element && one.name === other.name;

/** The control at a place of the screen. */
const controlAt = (root: ShadowRoot | Document, x: number, y: number): Control =>
  named(root.elementFromPoint(x, y)?.closest(CONTROL) ?? null);

/** What stands around a place, as far as the second tap of a double tap may land. */
function aroundOf(root: ShadowRoot | Document, x: number, y: number): Press['around'] {
  const steps = Array.from({ length: (2 * NEAR) / STEP + 1 }, (_, step) => step * STEP - NEAR);
  return steps.flatMap((dx) => steps.map((dy) => ({ ...controlAt(root, x + dx, y + dy), x: x + dx, y: y + dy })));
}

/**
 * Drops a press, from the pointer going down to its click, that comes within `QUICK` and `NEAR`
 * of the one before it when another control stands there now than the user saw: the second tap
 * of a double tap whose first one opened, closed, moved or renamed something. The same control
 * takes every tap. So does one that stood at this very place already at the press before, while
 * what was pressed then is still there: a near miss, or two small buttons side by side.
 *
 * The time runs from the release, as the page changes at the click, and by when the events came
 * (`timeStamp`), not by when the page got to them: a busy page hears two quick taps far apart.
 * A dropped press begins the time anew, but what the user saw stays what stood there at the last
 * press that counted: so a third and a fourth quick tap are dropped too, until a pause.
 * What halts (`data-halts`) always counts, and so do the rooms and pins of the map right after
 * a press on the map, where several are chosen quickly; after one elsewhere they are judged as the rest. Keys and assistive technology press nothing first
 * and are not judged. A press that became a scroll or a drag is no tap and is forgotten,
 * as is one that a key followed, or a wheel turned further than `NEAR` (a trackpad rolls out a little).
 */
export function useTapGuard(part: RefObject<Element | null>): void {
  useLayoutEffect(() => guardTaps(part.current!.getRootNode() as ShadowRoot | Document), []);
}

function guardTaps(root: ShadowRoot | Document): () => void {
  let last: Press | null = null;
  let dropping = false;
  let rolled = 0;
  const stop = (event: Event) => {
    event.stopImmediatePropagation();
    // A slider moves by itself; elsewhere a touch may still begin to scroll.
    if (event.cancelable && (event.type !== 'touchstart' || (event.target as Element).matches('input'))) {
      event.preventDefault();
    }
  };
  const down = (event: PointerEvent) => {
    if (!event.isPrimary) {
      return;
    }
    dropping = false;
    if (event.button !== 0) {
      return;
    }
    const target = event.target as Element;
    const { clientX: x, clientY: y } = event;
    const now = named(target.closest(CONTROL));
    const at = event.timeStamp;
    rolled = 0;
    const quick = last !== null && at - last.at < QUICK && Math.hypot(x - last.x, y - last.y) <= NEAR;
    const place = now.element?.matches(ON_MAP) ?? true;
    const onMap = place && target.closest('.map-view') !== null;
    const judged = now.element && !(onMap && last?.onMap) && !now.element.closest('[data-halts]');
    const stood = () =>
      last!.around.some((one) => Math.hypot(one.x - x, one.y - y) < STEP && same(one, now)) && same(controlAt(root, last!.x, last!.y), last!);
    dropping = !!judged && quick && !same(last!, now) && !stood();
    if (dropping) {
      last = { ...last!, at, x, y, around: [] };
      console.debug('roborock-dashboard-card: controls: a tap ignored (%s)', 'another control came under the finger');
      stop(event);
    } else {
      last = { ...now, onMap, at, x, y, around: aroundOf(root, x, y) };
    }
  };
  const rest = (event: Event) => {
    const { detail, pointerType } = event as PointerEvent;
    const tapped = event.type !== 'click' || (detail !== 0 && pointerType !== '');
    if (event.type === 'click' && tapped && last) {
      last.at = event.timeStamp;
    }
    // A second finger is a gesture of its own.
    if (dropping && tapped && !((event as TouchEvent).touches?.length > 1)) {
      stop(event);
    }
  };
  const forget = () => {
    last = null;
  };
  const up = ({ clientX, clientY, isPrimary, timeStamp }: PointerEvent) => {
    if (!last || !isPrimary) {
      return;
    }
    if (Math.hypot(clientX - last.x, clientY - last.y) > NEAR) {
      forget();
    } else {
      last.at = timeStamp;
    }
  };
  const roll = ({ deltaX, deltaY, deltaMode }: WheelEvent) => {
    // A mouse may count in lines, each about as high as a text.
    rolled += Math.hypot(deltaX, deltaY) * (deltaMode === 0 ? 1 : 16);
    if (rolled > NEAR) {
      forget();
    }
  };
  const abort = new AbortController();
  const on = (types: string[], hear: (event: never) => void) =>
    types.forEach((type) =>
      root.addEventListener(type, hear as (event: Event) => void, { capture: true, passive: type === 'wheel', signal: abort.signal }),
    );
  on(['pointerdown'], down);
  on(['pointercancel', 'keydown'], forget);
  on(['pointerup'], up);
  on(['wheel'], roll);
  on(['pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'dblclick'], rest);
  return () => abort.abort();
}
