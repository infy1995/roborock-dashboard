// The place of a list of entries (`EntryRow`): which row is in sight, and which has the focus.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { focusIfLost } from './focus';
import { scrollsOnItsOwn } from './region';

type Id = string | number | null;

const rowOf = (root: Element, id: Id | undefined) => root.querySelector<HTMLElement>(`[data-record="${id}"]`);

/**
 * Keeps the place of the list in `root`: as it comes, the row of `returnTo` gets a focus
 * that was lost and that of `selected` comes into view, and whatever arrives later does not
 * move what a scrolled list shows.
 */
export function useListPlace(
  root: RefObject<HTMLElement | null>,
  { selected, returnTo }: {
    /** The entry shown beside the list, whose row is marked. */
    selected: Id;
    /** The entry whose row gets the focus back when the list returns. */
    returnTo: Id;
  },
): void {
  // The box that scrolls the list: the one around it in the zone List, below what
  // stands above it, where the stylesheet lets it scroll; on a phone none, as the
  // page scrolls it.
  const scroller = () => {
    const box = root.current?.closest<HTMLElement>('.history-scroll');
    return box && scrollsOnItsOwn(box) ? box : null;
  };
  useLayoutEffect(() => {
    const row = rowOf(root.current!, returnTo);
    if (row) {
      focusIfLost(row);
    }
  }, []);
  // A list that comes with an entry beside it, as when the tab is opened again,
  // shows the row of that entry. Not `scrollIntoView`, which also moves the page.
  useLayoutEffect(() => {
    const list = scroller();
    const row = list && rowOf(list, selected);
    if (list && row) {
      const below = row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
      if (below > 0) {
        list.scrollTop += below;
      }
    }
  }, []);
  // An entry that arrives must not move what a scrolled list shows, wherever it
  // belongs in it. Not left to the browser: Safari has no scroll anchoring. The
  // first row in sight and its distance from the top of the list are read here,
  // before this render changes the list.
  const sight = () => {
    const list = scroller();
    if (!list || !(list.scrollTop > 0)) {
      return null;
    }
    const edge = list.getBoundingClientRect().top;
    for (const row of root.current!.querySelectorAll<HTMLElement>('.record')) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom > edge) {
        return { id: row.dataset.record, offset: top - edge };
      }
    }
    return null;
  };
  const before = sight();
  useLayoutEffect(() => {
    const list = scroller();
    const row = before && list && rowOf(list, before.id);
    if (list && row) {
      const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += offset - before.offset;
    }
  });
}

/**
 * The focus of "Show older" under the list in `root`: with nothing older left the button is
 * gone, and the first of the new rows takes it. To be called as older ones are asked for.
 */
export function useOlderFocus(
  root: RefObject<HTMLElement | null>,
  /** The entries in the order of the list on the screen. */
  ids: readonly (string | number)[],
  /** Whether there are older ones still, and so the button. */
  older: boolean,
): () => void {
  // The oldest entry shown when older ones were asked for.
  const oldest = useRef<Id>(null);
  useLayoutEffect(() => {
    const next = ids.findIndex((id) => id === oldest.current) + 1;
    if (oldest.current !== null && next < ids.length) {
      oldest.current = null;
      if (!older) {
        focusIfLost(root.current!.querySelectorAll<HTMLElement>('.record')[next]);
      }
    }
  });
  return () => {
    oldest.current = ids.at(-1) ?? null;
  };
}
