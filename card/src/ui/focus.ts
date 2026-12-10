// Keeping the keyboard's place when what had the focus leaves the page.

/**
 * Focuses the element if nothing on the page has the focus, as after the focused
 * element was removed. A focus that the user has elsewhere stays there.
 */
export function focusIfLost(target: HTMLElement): void {
  const { activeElement, body } = target.ownerDocument;
  if (activeElement === body) {
    target.focus();
  }
}

/** Whether the focus is inside the element, also in a shadow root. */
export function holdsFocus(element: Element | null): boolean {
  return !!element && element.contains((element.getRootNode() as Document | ShadowRoot).activeElement);
}
