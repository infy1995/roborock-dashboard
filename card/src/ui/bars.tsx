// One figure over time as bars, of which one is chosen: a group of radio buttons, each as
// high as the tallest bar, so that a low one is as easy to tap. They stand at the right
// edge of eight places, whose number the stylesheet has too.
import { onRadioKey } from './radio-tabs';

/** The most bars there is a place for. */
const PLACES = 8;

export interface Bar {
  key: string;
  /** Null where it is not known, which is drawn as 0: a thin line. */
  value: number | null;
  /** What stands under it; null for nothing. */
  label: string | null;
  /** What a screen reader says of it: what it is of, and its value. */
  name: string;
  /** Its time goes on: striped. */
  open?: boolean;
}

export function Bars({ items, selected, onSelect, label }: {
  /** Oldest first, eight at most. */
  items: readonly Bar[];
  selected: string;
  onSelect(key: string): void;
  label: string;
}) {
  const largest = Math.max(...items.map(({ value }) => value ?? 0));
  const radios = items.map(({ key }) => ({ value: key }));
  return (
    <div
      role="radiogroup"
      class="bars"
      aria-label={label}
      onKeyDown={(event) => onRadioKey(event, radios, selected, onSelect)}
    >
      {items.map(({ key, value, label: under, name, open }, index) => (
        <button
          key={key}
          type="button"
          role="radio"
          class="bar"
          aria-checked={key === selected ? 'true' : 'false'}
          aria-label={name}
          // One stop for the group, the one chosen; the arrows move between them.
          tabIndex={key === selected ? 0 : -1}
          style={{ gridColumn: String(PLACES - items.length + index + 1) }}
          onClick={() => onSelect(key)}
        >
          <span class="bar-track">
            {value ? (
              <span class={open ? 'bar-fill open' : 'bar-fill'} style={{ '--share': String(value / largest) }} />
            ) : (
              <span class="bar-fill none" />
            )}
          </span>
          <span class="bar-label">{under}</span>
        </button>
      ))}
    </div>
  );
}
