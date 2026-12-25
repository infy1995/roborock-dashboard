// A few choices side by side, of which one is chosen, as a group of radio buttons:
// What to clean (ui/room-choice.tsx), how often a clean of the schedule runs and
// what History lists (panels/history/view.tsx).
import { useRef } from 'preact/hooks';

export interface RadioTab<T extends string> {
  value: T;
  label: string;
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
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const by = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
    if (by === 0) {
      return;
    }
    event.preventDefault();
    // The next one offered that way, past those that wait, not round: none past the ends.
    let at = tabs.findIndex(({ value }) => value === chosen) + by;
    while (tabs[at]?.waits) {
      at += by;
    }
    if (tabs[at]) {
      onChoose(tabs[at].value);
      group.current?.querySelector<HTMLElement>(`[data-area="${tabs[at].value}"]`)?.focus();
    }
  };
  return (
    <div role="radiogroup" class="clean-tabs" aria-label={label} ref={group} onKeyDown={onKeyDown}>
      {tabs.map(({ value, label: name, waits }) => (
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
        </button>
      ))}
    </div>
  );
}
