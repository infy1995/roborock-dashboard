// Save and Cancel of what stands in the place of Clean: the editor of the cleaning order and
// the suggestion for the rooms. As it goes, Clean may stand right where Cancel was: a second
// tap on it is dropped by `useSwapGuard` (ui/press.ts) of the Clean section.
import type { ComponentChildren } from 'preact';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';

export function SaveRow({
  class: name,
  waits = false,
  saving,
  onSave,
  onCancel,
  children,
  t,
}: {
  /** Of which one it is, for its layout. */
  class: 'order-row' | 'suggest-row';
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
  const row = (label: 'order.save' | 'order.cancel', off: boolean, act: () => void) => (
    <ActionButton
      class={`control ${label === 'order.save' ? 'control-main' : 'control-secondary'}`}
      // The boards draw Cancel of a suggestion without one.
      icon={label === 'order.save' ? 'chosen' : name === 'order-row' ? 'close' : undefined}
      label={t(label)}
      disabled={off || saving}
      pending={label === 'order.save' && saving}
      onPress={() => {
        if (!off && !saving) {
          act();
        }
      }}
    />
  );
  return (
    <div class={`control-row ${name}`}>
      {row('order.save', waits, onSave)}
      {children}
      {row('order.cancel', false, onCancel)}
    </div>
  );
}
