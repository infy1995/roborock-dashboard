// Keeping a box that scrolls at its newest content.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

/** Less than this from the end, in px, counts as at the end. */
const END = 4;

/** What the user reads in such a box: the steps of a clean. */
const ITEM = '.step';

/**
 * Whether the user left the content at its end (`current`), and otherwise the
 * item at the top of what they saw, `offset` px below the top of the box. Boxes
 * that show the same content, of which the stylesheet lets one or the other
 * scroll, share one, so that the user's last scroll counts whichever of them
 * scrolled. `clean` is what the memory is of (see `forClean`).
 */
export interface StickMemory {
  current: boolean;
  anchor?: { item: Element; offset: number };
  clean?: unknown;
}

/** The memory follows the newest content again, of no clean yet. */
function startOver(memory: StickMemory): void {
  memory.current = true;
  delete memory.anchor;
  delete memory.clean;
}

/**
 * Starts the memory at the end for another clean than the one it was left in,
 * as when a clean ended and another began while nothing showed it. A clean
 * without a value (`null`) changes nothing.
 */
export function forClean(memory: StickMemory, clean: unknown): void {
  if (clean === null) {
    return;
  }
  if (memory.clean !== undefined && memory.clean !== clean) {
    startOver(memory);
  }
  memory.clean = clean;
}

/** Whether the stylesheet lets the box scroll; its content may still fit. */
const scrolls = (element: Element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);

/** The first item the user sees at the top of the box, if any. */
function anchorOf(element: Element): StickMemory['anchor'] {
  const top = element.getBoundingClientRect().top;
  for (const item of element.querySelectorAll(ITEM)) {
    const box = item.getBoundingClientRect();
    if (box.bottom > top) {
      return { item, offset: box.top - top };
    }
  }
  return undefined;
}

/**
 * Scrolls `ref` to its end on mount, when `changes` changes and when the box
 * changes its size, unless the user scrolled away from the end. A box that
 * changes its size then, as one that scrolls again after a change of width
 * (where the browser gives back where it was before), shows the item the user
 * last saw at the top where they saw it, and without one it does not stay at
 * its end.
 */
export function useStickToEnd(
  ref: RefObject<HTMLElement | null>,
  changes: unknown,
  /** False while there is nothing to follow, as while the vacuum rests. */
  on = true,
  /** Shared with another box of the same content; the box's own if left out. */
  memory?: StickMemory,
): void {
  // Judged from the last scroll: content that grows below moves nothing by itself.
  const [own] = useState<StickMemory>(() => ({ current: true }));
  const atEnd = memory ?? own;
  const following = useRef(on);
  following.current = on;
  // Where the box itself moved to; the scroll that follows is not the user's.
  const placed = useRef<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current!;
    const look = () => {
      if (placed.current !== null && Math.abs(element.scrollTop - placed.current) < 1) {
        placed.current = null;
        return;
      }
      placed.current = null;
      // A scroll while there is nothing to follow does not count for later, nor
      // one of a box the stylesheet does not let scroll: the browser moving it
      // to its top when another box scrolls instead.
      if (!following.current || !scrolls(element)) {
        return;
      }
      const now = element.scrollHeight - element.clientHeight - element.scrollTop < END;
      atEnd.anchor = now ? undefined : anchorOf(element);
      if (now !== atEnd.current) {
        atEnd.current = now;
        console.debug(
          'roborock-dashboard-card: the steps follow the newest one: %s',
          now ? 'yes' : 'no',
        );
      }
    };
    element.addEventListener('scroll', look, { passive: true });
    return () => element.removeEventListener('scroll', look);
  }, []);

  const follow = () => {
    if (atEnd.current && following.current) {
      ref.current!.scrollTop = ref.current!.scrollHeight;
    }
  };

  /** Off the end, where the user left the content, after a change of size. */
  const place = () => {
    const element = ref.current!;
    if (atEnd.current || !following.current || !scrolls(element)) {
      return;
    }
    const { anchor } = atEnd;
    let to: number | null = null;
    if (anchor?.item.isConnected && element.contains(anchor.item)) {
      const shift = anchor.item.getBoundingClientRect().top - element.getBoundingClientRect().top;
      to = element.scrollTop + shift - anchor.offset;
    } else if (element.scrollHeight - element.clientHeight - element.scrollTop < END) {
      to = 0;
    }
    if (to !== null && Math.abs(to - element.scrollTop) >= 1) {
      element.scrollTop = to;
      placed.current = element.scrollTop;
    }
  };

  // A lower box hides its end without a scroll; one that scrolls again after a
  // change of width is where the browser kept it.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      follow();
      place();
    });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  // Something to follow again starts at the end. Already when it ends: a box
  // that shares the memory and comes with the next clean follows before this
  // one sees it start.
  const was = useRef(on);
  useLayoutEffect(() => {
    if (on !== was.current) {
      startOver(atEnd);
    }
    was.current = on;
    follow();
  }, [changes, on]);
}
