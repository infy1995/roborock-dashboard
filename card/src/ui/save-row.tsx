// Save and Cancel of a draft: the editor of the cleaning order and the suggestion for the rooms,
// which stand in the place of Clean, and the form of a schedule. Cancel has no icon: the × closes
// a view or removes a thing. As it goes, Clean may stand right where Cancel was: a second
// tap on it is dropped by `useSwapGuard` (ui/press.ts) of the Clean section.
import type { ComponentChildren } from 'preact';
import type { MessageKey, Translate } from '../i18n';
import { ActionButton } from './controls';

export function SaveRow({
  class: name,
  label = 'order.save',
  waits = false,
  saving,
  onSave,
  onCancel,
  children,
  t,
}: {
  /** Of which one it is, for its layout. */
  class: 'order-row' | 'suggest-row' | 'schedule-row';
  /** What Save reads, where it does more. */
  label?: MessageKey;
  /** Save cannot be sent now. */
  waits?: boolean;
  /** The save is on its way: both wait with it. */
  saving: boolean;
  onSave(): void;
  onCancel(): void;
  /** Between the two. */
  children?: ComponentChildren;
  t: Translate;
}) {
  const row = (saves: boolean, off: boolean, act: () => void) => (
    <ActionButton
      class={`control ${saves ? 'control-main' : 'control-secondary'}`}
      icon={saves ? 'chosen' : undefined}
      label={t(saves ? label : 'order.cancel')}
      disabled={off || saving}
      pending={saves && saving}
      onPress={() => {
        if (!off && !saving) {
          act();
        }
      }}
    />
  );
  return (
    <div class={`control-row ${name}`}>
      {row(true, waits, onSave)}
      {children}
      {row(false, false, onCancel)}
    </div>
  );
}
