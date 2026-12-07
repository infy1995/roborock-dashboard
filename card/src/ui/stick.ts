// Keeping a box that scrolls at its newest content.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** Less than this from the end, in px, counts as at the end. */
const END = 4;

/**
 * Scrolls `ref` to its end on mount and when `changes` changes, unless the user
 * scrolled away from the end.
 */
export function useStickToEnd(ref: RefObject<HTMLElement | null>, changes: unknown): void {
  // Judged from the last scroll: content that grows below moves nothing by itself.
  const atEnd = useRef(true);

  useLayoutEffect(() => {
    const element = ref.current!;
    const look = () => {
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

  useLayoutEffect(() => {
    if (atEnd.current) {
      ref.current!.scrollTop = ref.current!.scrollHeight;
    }
  }, [changes]);
}
