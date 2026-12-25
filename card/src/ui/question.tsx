// The question before something that cannot be undone, in the place of what asked for it.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ActionButton } from './controls';
import type { IconName } from './icons';

/**
 * A sentence with two pills. While it is on its way (`sending`) the first has the ring
 * and Cancel waits; while something else is (`busy`) the first waits.
 */
export function Question({
  name,
  text,
  confirm,
  cancel,
  icon,
  busy,
  sending,
  autoFocus = false,
  onConfirm,
  onCancel,
}: {
  /** What it is about, for assistive technology. */
  name: string;
  text: string;
  /** The words of the two pills. */
  confirm: string;
  cancel: string;
  /** The icon of the first pill, where it has one. */
  icon?: IconName;
  busy: boolean;
  sending: boolean;
  /** Cancel takes the focus as the question comes. */
  autoFocus?: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  const no = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (autoFocus) {
      no.current!.focus();
    }
  }, []);
  return (
    <div class="part-question" role="group" aria-label={name}>
      <p>{text}</p>
      <div class="station-actions">
        <ActionButton
          class="control control-secondary station-action part-reset"
          icon={icon}
          label={confirm}
          size={16}
          disabled={busy && !sending}
          pending={sending}
          onPress={onConfirm}
        />
        <ActionButton
          class="control control-secondary station-action"
          label={cancel}
          disabled={sending}
          pending={false}
          buttonRef={no}
          onPress={() => !sending && onCancel()}
        />
      </div>
    </div>
  );
}
