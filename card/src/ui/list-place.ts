// The place of a list of entries (`EntryRow`): which row is in sight, and which has the focus.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { focusable, focusIfLost, holdsFocus } from './focus';
import { scrollsOnItsOwn } from './region';

type Id = string | number | null;

/**
 * The entry that History shows: the opened one, else, where it stands beside the list, the
 * newest as the columns first needed one, which stays for as long as the list holds it. What
 * goes with the focus (the shown entry of a card that became narrow, Back of one that became
 * wide) hands it to the list.
 */
export function useShownEntry<I extends string | number>(
  zones: RefObject<HTMLElement | null>,
  { opened, ids, beside, phone, said }: {
    opened: I | null;
    /** The entries, the newest first; null while there is no list. */
    ids: readonly I[] | null;
    /** Whether an entry stands beside the list, which then has one. */
    beside: boolean;
    /** Whether an opened one takes the place of the list, with Back in it. */
    phone: boolean;
    /** What the log says as the newest is shown. */
    said: string;
  },
): {
  shown: I | null;
  /** The one opened last, so that the list can give its row the focus back. */
  seen: { current: I | null };
} {
  const seen = useRef<I | null>(null);
  if (opened !== null) {
    seen.current = opened;
  }
  const preselected = useRef<I | null>(null);
  if (ids && !ids.some((id) => id === preselected.current)) {
    preselected.current = null;
  }
  if (beside && opened === null && preselected.current === null) {
    console.debug(`roborock-dashboard-card: ${said}`);
    preselected.current = ids![0];
  }
  const shown = opened ?? (beside ? preselected.current : null);
  // Both are read here, while what goes is still on the page.
  const closing =
    shown === null && zones.current?.querySelector('.zone-stage:focus-within, .zone-details:focus-within')
      ? preselected.current
      : null;
  const backGoes = !(phone && opened !== null) && holdsFocus(zones.current?.querySelector('.back') ?? null);
  useLayoutEffect(() => {
    // No row when the entry closed because the history failed or loads again:
    // then the zones went too.
    const row = zones.current && rowOf(zones.current, closing);
    if (row) {
      focusIfLost(row);
    } else if (backGoes && !zones.current?.querySelector('[data-record]')) {
      // No row to take Back's place (the history failed or loads): the focus goes
      // to the notice that stands in List (inside its region, where that scrolls).
      const notice = zones.current?.querySelector<HTMLElement>('.zone-list .notice');
      if (notice) {
        focusIfLost(focusable(notice));
      }
    }
  });
  return { shown, seen };
}

/** Gives a lost focus to the first row of the list in `place`, else to what says why there is none. */
export function focusList(place: Element | null): void {
  const next =
    place?.querySelector<HTMLElement>('[data-record]') ?? place?.querySelector<HTMLElement>('.notice, .wet-dry-unrecorded');
  if (next) {
    focusIfLost(focusable(next));
  }
}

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
