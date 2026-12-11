// Which of four layouts the card has room for, by the width of its content, and
// whether the window is high enough for columns that scroll on their own.
import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

export type Form = 'narrow' | 'split' | 'medium' | 'wide';

const FORMS: readonly Form[] = ['narrow', 'split', 'medium', 'wide'];
/** The width in px from which each of them has room. */
const FROM = [0, 560, 700, 1000];
/**
 * A form is left only this far below that width, so that a scrollbar of the
 * page (about 15 px) cannot make the card flip between two forms.
 */
const HOLD = 24;

const roomFor = (width: number) => FROM.filter((from) => width >= from).length - 1;

/** The form for a width; `current` is the one the card has. */
export function formFor(width: number, current: Form = 'narrow'): Form {
  const held = Math.min(FORMS.indexOf(current), roomFor(width + HOLD));
  return FORMS[Math.max(roomFor(width), held)];
}

/** The width in px of content from which a wide card has three columns of "Now". */
const FULL = 1300;

/** Whether a wide card has three columns; `current` is whether it has them now. */
export function isFull(width: number, current: boolean): boolean {
  return width >= FULL || (current && width + HOLD >= FULL);
}

/**
 * The form of the element in `ref` and whether it has three columns (`full`, only
 * with the `wide` form), `narrow` until it has been measured and
 * where the browser cannot report sizes. An element without a width, as in a
 * hidden tab, keeps its form.
 */
export function useForm(ref: RefObject<HTMLElement | null>): { form: Form; full: boolean } {
  const [state, setState] = useState<{ form: Form; full: boolean }>({ form: 'narrow', full: false });

  // Before the first paint, so that a wide card is not drawn narrow first.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const element = ref.current!;
    let current: Form = 'narrow';
    let currentFull = false;
    const measure = () => {
      // Not the bounding box, which a dialog that zooms in would scale.
      const width = element.clientWidth;
      if (width <= 0) {
        return;
      }
      const next = formFor(width, current);
      const nextFull = next === 'wide' && isFull(width, currentFull);
      if (next !== current) {
        console.debug('roborock-dashboard-card: the card has the %s form', next);
      }
      if (nextFull !== currentFull) {
        console.debug('roborock-dashboard-card: three columns: %s', nextFull ? 'on' : 'off');
      }
      if (next !== current || nextFull !== currentFull) {
        current = next;
        currentFull = nextFull;
        setState({ form: next, full: nextFull });
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  return state;
}

/**
 * The window in which the columns of a panel view are high enough to use: the
 * zones of a panel have about 183 px of the window above and below them (the
 * header of Home Assistant, the card's padding, the header, the tabs) and need
 * a map and a list in what is left. Lower than this the view is not fixed; the
 * card grows and the page scrolls.
 */
export const TALL = '(min-height: 650px)';

/**
 * Whether the window is that high; true where the browser cannot say, as the
 * stylesheet asks the same.
 */
export function useTall(): boolean {
  return useWindowMatches(TALL, true);
}

/**
 * Whether the window matches a media query, followed as it changes; `otherwise`
 * where the browser cannot say.
 */
export function useWindowMatches(media: string, otherwise: boolean): boolean {
  const [matches, setMatches] = useState(otherwise);

  useLayoutEffect(() => {
    if (typeof matchMedia === 'undefined') {
      return;
    }
    const query = matchMedia(media);
    const follow = () => setMatches(query.matches);
    query.addEventListener('change', follow);
    follow();
    return () => query.removeEventListener('change', follow);
  }, [media]);

  return matches;
}
