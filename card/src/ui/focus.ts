// Keeping the keyboard's place when what had the focus leaves the page.
import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/**
 * Focuses the element if nothing on the page has the focus, as after the focused
 * element was removed, and tells whether it did. A focus that the user has
 * elsewhere stays there.
 */
export function focusIfLost(target: HTMLElement): boolean {
  const { activeElement, body } = target.ownerDocument;
  if (activeElement !== body) {
    return false;
  }
  target.focus();
  return true;
}

/**
 * Gives a lost focus (`focusIfLost`) to the first of the candidates, in their
 * order, that takes it (one that cannot, as a hidden one, is passed over);
 * returns it, or null when none took it or the focus is elsewhere.
 */
export function focusFirstIfLost(candidates: readonly (HTMLElement | null | undefined)[]): HTMLElement | null {
  for (const one of candidates) {
    if (!one) {
      continue;
    }
    if (!focusIfLost(one)) {
      return null;
    }
    if ((one.getRootNode() as Document | ShadowRoot).activeElement === one) {
      return one;
    }
  }
  return null;
}

/** Whether the focus is inside the element, also in a shadow root. */
export function holdsFocus(element: Element | null): boolean {
  return !!element && element.contains((element.getRootNode() as Document | ShadowRoot).activeElement);
}

/** Lets an element take the focus: one that is no control does so out of the tab order. */
export function focusable<T extends HTMLElement>(element: T): T {
  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) {
    element.tabIndex = -1;
  }
  return element;
}

/** A part of the card as a place for the focus, out of the tab order. */
export function held(root: Document | ShadowRoot, selector: string): HTMLElement | null {
  const element = root.querySelector<HTMLElement>(selector);
  return element && focusable(element);
}

/** The Clean section, else the map, for a focus whose own part went. */
export function sectionFallbacks(root: Document | ShadowRoot): (HTMLElement | null)[] {
  return [held(root, '.part-controls'), held(root, '.map-view')];
}

/** What is chosen or drawn on the map: rooms or zones of What to clean, or an area added to a clean that runs. */
export type MapEdit = 'rooms' | 'zones' | 'area';

/**
 * Where the focus of a part of What to clean that went goes, in this order: its
 * tab of What to clean, Rooms or Zones (each of its places, one of which a form
 * hides), else the Clean section, else the map, which hold it while out of the
 * tab order (`tabIndex` -1, as a section the focus moves to elsewhere). For an
 * added area, instead of the tab: the area drawn, Clean this area, or the pill
 * Add an area, whichever is there.
 */
export function choiceFallbacks(root: Document | ShadowRoot, area: MapEdit): (HTMLElement | null)[] {
  const own =
    area === 'area'
      ? ['.zone-layer.editing .map-zone', '.action-area_clean', '.action-add_area']
      : [`.clean-tab[data-area="${area}"]`];
  return [...own.flatMap((selector) => [...root.querySelectorAll<HTMLElement>(selector)]), ...sectionFallbacks(root)];
}

/** What took the focus, for the log. */
function placeName(next: HTMLElement | null): string {
  if (!next) {
    return 'nothing';
  }
  if (next.dataset.area) {
    return next.dataset.area === 'rooms' ? 'Rooms' : 'Zones';
  }
  if (next.matches('.map-view')) {
    return 'the map';
  }
  return next.matches('.map-zone, .control') ? 'the added area' : 'the Clean section';
}

/**
 * Keeps the focus on the card when this element goes while it has it: once it
 * is gone, the focus goes to the first of `targets` that takes it, instead of
 * to the page; a focus elsewhere stays where it is. `said` words the debug line
 * by the target that took it (null: none did). Both are of the first render.
 */
export function useFocusFallback(
  self: RefObject<HTMLElement | null>,
  targets: (root: Document | ShadowRoot) => readonly (HTMLElement | null | undefined)[],
  said: (next: HTMLElement | null) => [format: string, ...words: string[]],
): void {
  useLayoutEffect(() => {
    const element = self.current!;
    return () => {
      const root = element.getRootNode() as Document | ShadowRoot;
      // It, or something in it (as the × of a zone), has the focus.
      if (!element.contains(root.activeElement)) {
        return;
      }
      // Once it is gone: it still has the focus while it goes.
      queueMicrotask(() => {
        console.debug(...said(focusFirstIfLost(targets(root))));
      });
    };
  }, []);
}

/**
 * Gives the focus to what was tapped and is about to go with its panel, for its `useFocusFallback` to
 * hand on, which also scrolls to where it goes: Safari on an iPhone gives a tapped button none.
 */
export const focusTapped = (element: HTMLElement | null | undefined): void => element?.focus({ preventScroll: true });

/**
 * `useFocusFallback` of a part of What to clean (a room's name, a zone, the
 * button of the zones) or of an added area, with the targets of its `area`
 * (`choiceFallbacks`); `what` names it in the log, and `went` hears what took
 * the focus.
 */
export function useChoiceFocusFallback(
  self: RefObject<HTMLElement | null>,
  area: MapEdit,
  what: string,
  went?: (next: HTMLElement | null) => void,
): void {
  useFocusFallback(
    self,
    (root) => choiceFallbacks(root, area),
    (next) => {
      went?.(next);
      return ['roborock-dashboard-card: %s: the focused %s went; the focus goes to %s', area, what, placeName(next)];
    },
  );
}

/** Places on the card of a wet-dry vacuum by their selector, the first to go to first, each with its name in the log. */
type WetDryPlaces = readonly (readonly [selector: string, name: string])[];

/** What stands in the place of a section that went. */
const WET_DRY_REST: WetDryPlaces = [
  ['.this-clean', 'this clean'],
  ['.panel', 'the panel'],
];
/** Where the focus of the dock goes: to its first button, else the row of the program, else the section. */
export const DOCK_PLACES: WetDryPlaces = [
  ['.wet-dry-dock .station-action', 'the first button'],
  ['.wet-dry-dock .wet-dry-program', 'the dock program'],
  ['.wet-dry-dock', 'the dock'],
  ...WET_DRY_REST,
];
/** Where that of the suction and the water goes: to a row of theirs, one that opens first, and never to the dock. */
export const CLEANING_PLACES: WetDryPlaces = [
  ['.wet-dry-clean button.setting-row', 'a row of Clean'],
  ['.wet-dry-clean .setting-row', 'a row of Clean'],
  ['.this-clean button.setting-row', 'a row of This clean'],
  ...WET_DRY_REST,
];

/**
 * `useFocusFallback` of a part of the card of a wet-dry vacuum that goes as what the vacuum does
 * changes, alone or with its section: its focus goes to the first of the `places` that is there.
 * `what` names it in the log.
 */
export function useWetDryFocusFallback(self: RefObject<HTMLElement | null>, what: string, places: WetDryPlaces): void {
  useFocusFallback(
    self,
    (root) => {
      const place = places.find(([selector]) => root.querySelector(selector));
      return [place && held(root, place[0])];
    },
    (next) => [
      `roborock-dashboard-card: controls: the focused ${what} went; the focus goes to %s`,
      next ? places.find(([selector]) => next.matches(selector))![1] : 'nothing',
    ],
  );
}

/** `useFocusFallback` of a part with no place of its own to go back to: to `sectionFallbacks`. `what` names it in the log. */
export function useSectionFocusFallback(self: RefObject<HTMLElement | null>, what: string): void {
  useFocusFallback(self, sectionFallbacks, (next) => [
    'roborock-dashboard-card: %s went with the focus; focus to %s',
    what,
    placeName(next),
  ]);
}
