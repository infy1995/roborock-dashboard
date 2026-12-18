// Keeping the keyboard's place when what had the focus leaves the page.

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
