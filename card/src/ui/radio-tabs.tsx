// A few choices side by side, of which one is chosen, as a group of radio buttons:
// What to clean (ui/room-choice.tsx), the goals of a suggestion (ui/room-advice.tsx), how often a clean of the schedule runs, what
// History shows (panels/history/view.tsx) and the weeks or months of its statistics.
import type { TargetedKeyboardEvent } from 'preact';

/**
 * The arrow keys of a group of radio buttons: chooses the next one offered that way and
 * moves the focus to it. Not round: none past the ends. `radios` are its buttons in
 * their order.
 */
export function onRadioKey<T>(
  event: TargetedKeyboardEvent<HTMLElement>,
  radios: readonly { value: T; waits?: boolean }[],
  chosen: T,
  onChoose: (value: T) => void,
): void {
  const by = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
  if (by === 0) {
    return;
  }
  event.preventDefault();
  let at = radios.findIndex(({ value }) => value === chosen) + by;
  // Past those that wait.
  while (radios[at]?.waits) {
    at += by;
  }
  if (radios[at]) {
    onChoose(radios[at].value);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[at].focus();
  }
}

export interface RadioTab<T extends string> {
  value: T;
  label: string;
  /** A second line under the label, such as how long it takes. */
  note?: string;
  /** Dimmed, and no tap or arrow takes it. Never `disabled`, so that a focus on it stays. */
  waits?: boolean;
}

/** `data-area` names each choice, for what moves the focus to one (ui/focus.ts). */
export function RadioTabs<T extends string>({ label, tabs, chosen, onChoose }: {
  label: string;
  tabs: readonly RadioTab<T>[];
  chosen: T;
  onChoose(value: T): void;
}) {
  return (
    <div
      role="radiogroup"
      class={`clean-tabs${tabs.some(({ note }) => note !== undefined) ? ' with-notes' : ''}`}
      aria-label={label}
      onKeyDown={(event) => onRadioKey(event, tabs, chosen, onChoose)}
    >
      {tabs.map(({ value, label: name, note, waits }) => (
        <button
          key={value}
          type="button"
          role="radio"
          class="clean-tab"
          data-area={value}
          aria-checked={value === chosen ? 'true' : 'false'}
          aria-disabled={waits ? 'true' : undefined}
          // One stop for the group, the one chosen; the arrows move between them.
          tabIndex={value === chosen ? 0 : -1}
          onClick={() => !waits && onChoose(value)}
        >
          {name}
          {note !== undefined && <span class="clean-tab-note">{note}</span>}
        </button>
      ))}
    </div>
  );
}
