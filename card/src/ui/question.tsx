// The question before something that cannot be undone, in the place of what asked for it.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ActionButton } from './controls';
import type { IconName } from './icons';

/**
 * How long after the question appeared a tap on its first pill does nothing, in
 * milliseconds: a second quick tap that was meant for what stood there before.
 */
const QUICK = 500;

/**
 * A sentence with two pills. While it is on its way (`sending`) the first has the ring
 * and Cancel waits; while something else is (`busy`) the first waits.
 * Right after it appeared a tap does not confirm (`QUICK`); a key and assistive
 * technology do, as they press the button they are on, not what moves under a finger.
 */
export function Question({
  about,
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
  /** Which thing it asks about: another one is another question, which appears anew. */
  about: string;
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
  const appeared = useRef(0);
  useLayoutEffect(() => {
    appeared.current = performance.now();
  }, [about]);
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
          onPress={(event) => {
            // Without a count of clicks it is a key or assistive technology.
            if (event.detail > 0 && performance.now() - appeared.current < QUICK) {
              console.debug('roborock-dashboard-card: question: a tap right after it appeared ignored');
              return;
            }
            onConfirm();
          }}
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
