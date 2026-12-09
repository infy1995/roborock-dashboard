// Keeping a box that scrolls at its newest content.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** Less than this from the end, in px, counts as at the end. */
const END = 4;

/**
 * Whether the user left the content at its end. Boxes that show the same
 * content, of which the stylesheet lets one or the other scroll, share one, so
 * that the user's last scroll counts whichever of them scrolled.
 */
export type StickMemory = { current: boolean };

/**
 * Scrolls `ref` to its end on mount, when `changes` changes and when the box
 * changes its size, unless the user scrolled away from the end.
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
  const own = useRef(true);
  const atEnd = memory ?? own;
  const following = useRef(on);
  following.current = on;

  useLayoutEffect(() => {
    const element = ref.current!;
    const look = () => {
      // A scroll while there is nothing to follow does not count for later, nor
      // one of a box that cannot scroll: the browser moving it to its top when
      // the stylesheet lets another box scroll instead.
      const room = element.scrollHeight - element.clientHeight;
      if (!following.current || room < END) {
        return;
      }
      const now = room - element.scrollTop < END;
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

  // A lower box hides its end without a scroll.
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
  // one sees it start.
  const was = useRef(on);
  useLayoutEffect(() => {
    if (on !== was.current) {
      atEnd.current = true;
    }
    was.current = on;
    follow();
  }, [changes, on]);
}
