// The pills of the choice of one setting: the pressed one is the current value, the pending one
// has the ring. The cleaning settings (ui/settings.tsx) name them and dim them.
import { Spinner } from './icon';

/**
 * The options of a setting as chips. While it is `off` a tap does nothing; the dimming is of
 * the block around them (`.setting-group.off`).
 */
export function Choice({
  options,
  pressed,
  name,
  off = false,
  pending = null,
  describedBy,
  onChoose,
}: {
  options: readonly { value: string; text: string }[];
  /** The value it is set to; none of them where that is not known. */
  pressed: string | null;
  /** The name of the group, for assistive technology. */
  name: string;
  off?: boolean;
  /** The change that is not shown yet: its option, and whether it is on its way or waits for its turn. */
  pending?: { option: string; sending: boolean } | null;
  /** The id of the line that says why it waits. */
  describedBy?: string;
  onChoose(value: string): void;
}) {
  return (
    <div class="setting-options" role="group" aria-label={name} aria-disabled={off || undefined} aria-describedby={describedBy}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          class="setting-option"
          aria-pressed={option.value === pressed}
          aria-disabled={off || undefined}
          aria-busy={option.value === pending?.option || undefined}
          onClick={() => {
            if (!off) {
              onChoose(option.value);
            }
          }}
        >
          {option.value === pending?.option && <Spinner size={16} waiting={!pending.sending} />}
          {option.text}
        </button>
      ))}
    </div>
  );
}
