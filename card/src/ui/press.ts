// What a button was as it was pressed: a push may change it before the click comes, and
// something else may take its place.
import { useLayoutEffect, useRef } from 'preact/hooks';

/**
 * How soon after something came on screen a press still belongs to the double click or
 * tap whose first one brought it, in milliseconds: the time of a double click.
 */
export const QUICK = 500;

/** For a button: a held Enter, which would click again and again, clicks once, as a held space does. */
export function onceHeld(event: KeyboardEvent): void {
  if (event.repeat && event.key === 'Enter') {
    event.preventDefault();
  }
}

/**
 * Notes what `look` says of a button as the pointer or a key goes down on it, for the
 * click that follows. The handlers go on the button or on a block around it. A held
 * Enter clicks once (`onceHeld`).
 */
export function usePress<T>(look: (button: Element) => T) {
  const down = useRef<{ key: boolean; button: Element; was: T } | null>(null);
  const buttonOf = (event: Event) => (event.target as Element).closest('button');
  const note = (event: Event, key: boolean) => {
    const button = buttonOf(event);
    down.current = button && { key, button, was: look(button) };
  };
  return {
    handlers: {
      onPointerDownCapture: (event: PointerEvent) => note(event, false),
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        if (!event.repeat) {
          note(event, true);
        } else if (buttonOf(event)) {
          onceHeld(event);
        }
      },
      // A space let go elsewhere clicks nothing: its note is not for a later click.
      onBlurCapture: (event: FocusEvent) => {
        if (down.current?.key && down.current.button === event.target) {
          down.current = null;
        }
      },
    },
    /**
     * What was noted for this click, once; null for one that nothing was pressed for.
     * A click without a count came from the keyboard, or from assistive technology,
     * which presses nothing first.
     */
    pressed: (event: MouseEvent): { was: T } | null => {
      const own = down.current;
      down.current = null;
      return own !== null && own.button === buttonOf(event) && own.key === (event.detail === 0) ? own : null;
    },
  };
}

/**
 * For what takes the place of something else, as Clean that of Save and Cancel: a press on
 * a button counts only when it began on what stands there now, and not right after that came
 * (`QUICK`). So the second tap of a double tap on Cancel starts nothing, nor does a tap
 * on Save that the answer overtook, nor a key still held. `stands` names what
 * is there; `part` gives any element of it, for the page to listen on, as the new
 * content may be other elements than the old one or the same ones. The sections and the
 * dialogs are guarded, as all of them may move; the map, the tabs and the head of a sheet (Back and Close,
 * and Done of the zones in full screen, which always mean the same) stay where they are.
 * What stops, pauses or sends the vacuum home (`data-halts`, from `halts` of `ActionButton`)
 * takes every tap at once; only the repeats of a key that is held are no tap on it. With `strict` it
 * waits as the rest does: for a part whose Pause or Stop comes where the start was pressed, or takes its
 * focus, and where a moment later is soon enough (the dock of a wet-dry vacuum).
 * A click of assistive technology, which presses nothing first, counts. A double tap whose
 * first tap moved something is judged for the whole card in ui/taps.ts; this is for an answer
 * that comes between the press and its click, or a while after it, and for keys.
 */
export function useSwapGuard(stands: string, part: () => Element | null | undefined, strict = false): void {
  const shown = useRef(stands);
  const swapped = useRef<number | null>(null);
  const root = useRef<Node | null>(null);
  const leave = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    if (shown.current !== stands) {
      shown.current = stands;
      swapped.current = performance.now();
    }
    const now = part()?.getRootNode();
    if (!now || now === root.current) {
      return;
    }
    leave.current();
    root.current = now;
    leave.current = guard(now, (at) => swapped.current !== null && at - swapped.current < QUICK, strict);
  });
  useLayoutEffect(() => () => leave.current(), []);
}

/** Drops what was pressed too `early` on a button of the sections and dialogs in `root`. */
function guard(root: Node, early: (at: number) => boolean, strict: boolean): () => void {
  // When the pointer went down for the next click, and when the key held now did.
  let pointer: number | null = null;
  let held: number | null = null;
  const drop = (event: Event, at: number | null) => {
    const button = (event.target as Element).closest(':is(.section, .modal-dialog) button:not(.sheet-head *)');
    if (!button || !early(at ?? performance.now())) {
      return;
    }
    if (!strict && button.matches('[data-halts]') && !(event as Partial<KeyboardEvent>).repeat) {
      return;
    }
    console.debug('roborock-dashboard-card: controls: a tap ignored (%s)', 'what it was for was just replaced');
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const isPress = (event: Event) => ['Enter', ' '].includes((event as KeyboardEvent).key);
  const listeners: Record<string, (event: Event) => void> = {
    pointerdown: () => {
      pointer = performance.now();
    },
    click: (event) => {
      const at = pointer;
      pointer = null;
      // Without a count it is of a key, judged below, or of assistive technology.
      if ((event as MouseEvent).detail !== 0) {
        drop(event, at);
      }
    },
    keydown: (event) => {
      if (isPress(event)) {
        held = (event as KeyboardEvent).repeat ? held : performance.now();
        drop(event, held);
      }
    },
    // A space clicks as it is let go; an Enter clicked as it went down.
    keyup: (event) => {
      if ((event as KeyboardEvent).key === ' ') {
        drop(event, held);
      }
      if (isPress(event)) {
        held = null;
      }
    },
  };
  for (const [type, listener] of Object.entries(listeners)) {
    root.addEventListener(type, listener, true);
  }
  return () => {
    for (const [type, listener] of Object.entries(listeners)) {
      root.removeEventListener(type, listener, true);
    }
  };
}
