// The way back to a list whose place an opened entry took, on a phone.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { focusIfLost } from './focus';
import { Icon } from './icon';

/**
 * Opening an entry in one column removes the row that had the focus, and so does a
 * card that becomes too narrow for the list: the focus comes here. It shows
 * "‹ History" (`text`, the name of the tab) and is named "Back to History"
 * (`label`): a button named "History" alone would be the tab's.
 */
export function Back({ text, label, waits = false, quiet = false, onBack }: {
  text: string;
  label: string;
  /** Dimmed, and a tap does nothing, as while what is open has changes; never `disabled`, so that a focus on it stays. */
  waits?: boolean;
  /** It comes by itself, not for a tap or what had the focus: it leaves the focus alone. */
  quiet?: boolean;
  onBack(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!quiet) {
      focusIfLost(button.current!);
    }
  }, []);
  return (
    <button ref={button} type="button" class="back" aria-label={label} aria-disabled={waits || undefined} onClick={() => !waits && onBack()}>
      <Icon name="previous" size={22} />
      {text}
    </button>
  );
}
