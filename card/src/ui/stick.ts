// Keeping a box that scrolls at its newest content.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

/** Less than this from the end, in px, counts as at the end. */
const END = 4;

/**
 * Whether the user left the content at its end (`current`). Boxes that show
 * the same content, of which the stylesheet lets one or the other scroll, share
 * one, so that the user's last scroll counts whichever of them scrolled.
 * `clean` is the clean it is of (see `forClean`).
 */
export interface StickMemory {
  current: boolean;
  clean?: unknown;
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
  if (memory.clean !== undefined && memory.clean !== clean && !memory.current) {
    memory.current = true;
    console.debug('roborock-dashboard-card: another clean; the steps follow the newest one again');
  }
  memory.clean = clean;
}

/** Whether the stylesheet lets the box scroll; its content may still fit. */
const scrolls = (element: Element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);

/**
 * Where the end of `block` is in the content of the box (`bottom`) and the
 * scroll of the box that brings it to its bottom edge (`at`), or null where
 * nothing lies below the block: then the end of the box is its own.
 */
function blockEnd(element: HTMLElement, block: Element | null): { at: number; bottom: number } | null {
  if (!block?.nextElementSibling) {
    return null;
  }
  const bottom =
    block.getBoundingClientRect().bottom - element.getBoundingClientRect().top - element.clientTop + element.scrollTop;
  return { at: Math.max(0, Math.min(element.scrollHeight - element.clientHeight, bottom - element.clientHeight)), bottom };
}

/**
 * Scrolls `ref` to its end on mount, when `changes` changes and when the box
 * changes its size, unless the user scrolled away from the end. Then a box
 * that the stylesheet starts to let scroll, as after a change of width, starts
 * at its top: not where the browser kept it, which may be its end.
 */
export function useStickToEnd(
  ref: RefObject<HTMLElement | null>,
  changes: unknown,
  /** False while there is nothing to follow, as while the vacuum rests. */
  on = true,
  /** Shared with another box of the same content; the box's own if left out. */
  memory?: StickMemory,
  /**
   * The block in the box whose end is followed, where more lies below it that
   * the user may scroll to ("Before that" under the steps): the box is at its
   * end while the end of the block is in view, and follows it by no more than
   * brings it into view.
   */
  block?: () => Element | null,
): void {
  const blockOf = useRef(block);
  blockOf.current = block;
  /** Where the followed end is, as a scroll of the box; null for the box's own. */
  const endOf = (element: HTMLElement) => blockEnd(element, blockOf.current?.() ?? null);
  // Judged from the last scroll: content that grows below moves nothing by itself.
  const [own] = useState<StickMemory>(() => ({ current: true }));
  const atEnd = memory ?? own;
  const following = useRef(on);
  following.current = on;
  // Where the box itself moved to; the scroll that follows is not the user's.
  const placed = useRef<number | null>(null);
  // Whether the stylesheet let the box scroll when it was last looked at.
  const scrolled = useRef(false);

  useLayoutEffect(() => {
    const element = ref.current!;
    scrolled.current = scrolls(element);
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
      const end = endOf(element);
      const now =
        end === null
          ? element.scrollHeight - element.clientHeight - element.scrollTop < END
          : element.scrollTop > end.at - END && element.scrollTop < end.bottom + END;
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
    const element = ref.current!;
    const was = scrolled.current;
    scrolled.current = scrolls(element);
    if (!following.current) {
      return;
    }
    if (atEnd.current) {
      const end = endOf(element);
      if (end === null) {
        element.scrollTop = element.scrollHeight;
      } else if (element.scrollTop < end.at || element.scrollTop >= end.bottom) {
        element.scrollTop = end.at;
      } else {
        return;
      }
      // Its own move: the browser tells of it later, when the box may have
      // shrunk and left it short of the new end.
      placed.current = element.scrollTop;
    } else if (scrolled.current && !was && element.scrollTop > 0) {
      // Once, as it starts to scroll; never on a mere change of its size.
      element.scrollTop = 0;
      placed.current = element.scrollTop;
      console.debug('roborock-dashboard-card: the steps are not followed; the box that scrolls now starts at its top');
    }
  };

  // A lower box hides its end without a scroll, and a change of width may make
  // this box the one that scrolls.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(follow);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  // Something to follow again starts at the end. Already when it ends: a box
  // that shares the memory and comes with the next clean follows before this
  // one sees it start. The clean ended is no longer the one of the memory; one
  // that starts keeps what `forClean` set for it.
  const was = useRef(on);
  useLayoutEffect(() => {
    if (on !== was.current) {
      atEnd.current = true;
      if (!on) {
        delete atEnd.clean;
      }
    }
    was.current = on;
    follow();
  }, [changes, on]);
}
