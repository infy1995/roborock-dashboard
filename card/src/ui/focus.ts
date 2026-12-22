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

/** A part of the card as a place for the focus, out of the tab order. */
function held(root: Document | ShadowRoot, selector: string): HTMLElement | null {
  const element = root.querySelector<HTMLElement>(selector);
  if (element && !element.hasAttribute('tabindex')) {
    element.tabIndex = -1;
  }
  return element;
}

/** The Clean section, else the map, for a focus whose own part went. */
function sectionFallbacks(root: Document | ShadowRoot): (HTMLElement | null)[] {
  return [held(root, '.part-controls'), held(root, '.map-view')];
}

/**
 * Where the focus of a part of What to clean that went goes, in this order: its
 * tab of What to clean, Rooms or Zones (each of its places, one of which a form
 * hides), else the Clean section, else the map, which hold it while out of the
 * tab order (`tabIndex` -1, as a section the focus moves to elsewhere).
 */
export function choiceFallbacks(root: Document | ShadowRoot, area: 'rooms' | 'zones'): (HTMLElement | null)[] {
  return [...root.querySelectorAll<HTMLElement>(`.clean-tab[data-area="${area}"]`), ...sectionFallbacks(root)];
}

/**
 * Keeps the focus on the card when this element goes while it has it (a room's
 * name, a zone, the button of the zones): once it is gone, the focus goes on
 * (`choiceFallbacks` of `area`) instead of to the page; a focus elsewhere stays
 * where it is. `what` names it in the log.
 */
export function useFocusFallback(self: RefObject<HTMLElement | null>, area: 'rooms' | 'zones', what: string): void {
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
        const next = focusFirstIfLost(choiceFallbacks(root, area));
        console.debug(
          'roborock-dashboard-card: %s: the focused %s went; the focus goes to %s',
          area,
          what,
          next ? (next.dataset.area ? (area === 'rooms' ? 'Rooms' : 'Zones') : next.classList.contains('map-view') ? 'the map' : 'the Clean section') : 'nothing',
        );
      });
    };
  }, []);
}

/**
 * The same for the Routines section, which goes as a whole when a routine
 * starts a clean: if it held the focus, the Clean section takes it, else the map.
 */
export function useRoutinesFocusFallback(self: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = self.current!;
    return () => {
      const root = element.getRootNode() as Document | ShadowRoot;
      if (!element.contains(root.activeElement)) {
        return;
      }
      queueMicrotask(() => {
        const next = focusFirstIfLost(sectionFallbacks(root));
        console.debug(
          'roborock-dashboard-card: routines: the focused section went; the focus goes to %s',
          next ? (next.classList.contains('map-view') ? 'the map' : 'the Clean section') : 'nothing',
        );
      });
    };
  }, []);
}
