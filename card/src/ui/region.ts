// A box that scrolls on its own: the keyboard reaches it and it has a name.
import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/** Set on a box that scrolls while more lies below it: the stylesheet fades its bottom edge. */
export const MORE = 'data-more';

/** More content below what the box shows (a pixel is rounding). */
function moreBelow(box: HTMLElement): boolean {
  return box.scrollTop + box.clientHeight < box.scrollHeight - 1;
}

/**
 * Whether the stylesheet lets the box scroll on its own (not whether it has
 * more than it shows). A wrapper with `display: contents` has no box to scroll,
 * whatever its overflow says (History's Details in three columns), and one that
 * is not drawn (`display: none`, Photos' Details on the medium zones) neither.
 */
export function scrollsOnItsOwn(box: Element): boolean {
  const { overflowY, display } = getComputedStyle(box);
  return display !== 'contents' && display !== 'none' && (overflowY === 'auto' || overflowY === 'scroll');
}

/** Where a box may scroll, its name as a region; the stylesheet decides whether it does. */
export const SCROLL_NAME = 'data-scroll-name';

/**
 * Makes the boxes with a `data-scroll-name` in `ref` (and `ref` itself) regions
 * the keyboard reaches exactly while the stylesheet lets them scroll, and plain
 * boxes otherwise: which box scrolls depends on the width, the height of the
 * window and what is shown, which only the stylesheet knows. Read again after
 * every render, in the frame after the box or one right in it changed its
 * size, and when boxes are added or taken away inside.
 */
export function useScrollRegions(
  ref: RefObject<HTMLElement | null>,
  /** Sets what the stylesheet needs to know first, from the sizes of the boxes. */
  arrange: (root: HTMLElement) => void = () => {},
): void {
  const mark = (element: HTMLElement) => {
    arrange(element);
    markScrolling(element);
  };
  useLayoutEffect(() => {
    if (ref.current) {
      mark(ref.current);
    }
  });
  // Scrolling does not bubble: heard on the way down to the box.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const scrolled = (event: Event) => {
      const box = event.target as HTMLElement;
      if (box.getAttribute?.('role') === 'region' && box.hasAttribute(SCROLL_NAME)) {
        box.toggleAttribute(MORE, moreBelow(box));
      }
    };
    element.addEventListener('scroll', scrolled, true);
    return () => element.removeEventListener('scroll', scrolled, true);
  }, []);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    // The box and the boxes right in it, such as warnings whose text grows as a
    // font loads or the text is zoomed. Read in the next frame: what `arrange`
    // sets changes the sizes of those boxes, which the browser would otherwise
    // have to report again in the same frame (a loop of sizes it reports as an
    // error).
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          // A size change can be a wrapper that got or lost its box.
          watch();
          mark(element);
        });
      }
    });
    const watch = () => {
      for (const box of [element, ...boxesIn(element)]) {
        observer.observe(box);
      }
    };
    watch();
    // A part that renders by itself, such as steps that open, adds or takes away
    // boxes without a render of the whole.
    const added = new MutationObserver(() => {
      watch();
      mark(element);
    });
    added.observe(element, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      added.disconnect();
    };
  }, []);
}

/**
 * The boxes right in `root` and the boxes right in them (the blocks of a zone).
 * A wrapper with `display: contents` has no box, which would report its size
 * once and never again: the blocks are watched instead, as they are right in
 * `root` as far as its layout goes.
 */
function boxesIn(root: HTMLElement): HTMLElement[] {
  return [...root.children].flatMap((child) => {
    const box = child as HTMLElement;
    const inside = [...box.children] as HTMLElement[];
    return getComputedStyle(box).display === 'contents' ? inside : [box, ...inside];
  });
}

/** The boxes `markScrolling` made regions, so that it can take that away again. */
const made = new WeakSet<HTMLElement>();

/**
 * Sets or takes away the attributes of a region on each box that may scroll. A
 * box that stops being one while it has the focus (the window got lower, so its
 * zone scrolls instead) would drop the focus to the page: it goes to the box
 * that scrolls now, the one around it or else the one in it.
 */
export function markScrolling(root: HTMLElement): void {
  const boxes = [root, ...root.querySelectorAll<HTMLElement>(`[${SCROLL_NAME}]`)];
  const scope = root.getRootNode() as Document | ShadowRoot;
  const focused = scope.activeElement;
  let lost: HTMLElement | null = null;
  // A box made a region that lost its name since (a list of steps that holds a
  // notice now) is no region either.
  for (const box of root.querySelectorAll<HTMLElement>(`[role="region"]:not([${SCROLL_NAME}])`)) {
    if (made.has(box)) {
      boxes.push(box);
    }
  }
  for (const box of boxes) {
    const name = box.getAttribute(SCROLL_NAME);
    if (name === null && !made.has(box)) {
      continue;
    }
    if (name !== null && scrollsOnItsOwn(box)) {
      made.add(box);
      box.setAttribute('tabindex', '0');
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', name);
      box.toggleAttribute(MORE, moreBelow(box));
    } else {
      made.delete(box);
      box.removeAttribute(MORE);
      if (box === focused) {
        lost = box;
      }
      box.removeAttribute('tabindex');
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
    }
  }
  if (lost) {
    const now = '[role="region"][tabindex]';
    const next = lost.parentElement?.closest<HTMLElement>(`${now}[${SCROLL_NAME}]`) ?? lost.querySelector<HTMLElement>(now);
    next?.focus({ preventScroll: true });
  }
}

/**
 * Sets `data-more` on a box that scrolls while more lies below it, for a box that
 * has a name and a role of its own (the dialog of the photo viewer), which
 * `markScrolling` would make a region.
 */
export function markMore(box: HTMLElement): void {
  box.toggleAttribute(MORE, moreBelow(box));
}
