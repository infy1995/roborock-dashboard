// What a button was as it was pressed: a push may change it before the click comes.
import { useRef } from 'preact/hooks';

/**
 * Notes what `look` says of a button as the pointer or a key goes down on it, for the
 * click that follows. The handlers go on the button or on a block around it. A held
 * Enter, which would click again and again, clicks once, as a held space does.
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
        } else if (event.key === 'Enter' && buttonOf(event)) {
          event.preventDefault();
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
