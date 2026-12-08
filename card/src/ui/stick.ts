// Keeping a box that scrolls at its newest content.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** Less than this from the end, in px, counts as at the end. */
const END = 4;

/**
 * Scrolls `ref` to its end on mount, when `changes` changes and when the box
 * changes its size, unless the user scrolled away from the end.
 */
export function useStickToEnd(
  ref: RefObject<HTMLElement | null>,
  changes: unknown,
  /** False while there is nothing to follow, as while the vacuum rests. */
  on = true,
): void {
  // Judged from the last scroll: content that grows below moves nothing by itself.
  const atEnd = useRef(true);
  const following = useRef(on);
  following.current = on;

  useLayoutEffect(() => {
    const element = ref.current!;
    const look = () => {
      // A scroll while there is nothing to follow does not count for later.
      if (!following.current) {
        return;
      }
      const now = element.scrollHeight - element.clientHeight - element.scrollTop < END;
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

  // Something to follow again starts at the end.
  const was = useRef(on);
  useLayoutEffect(() => {
    if (on && !was.current) {
      atEnd.current = true;
    }
    was.current = on;
    follow();
  }, [changes, on]);
}
