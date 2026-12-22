// The editor of the cleaning order, in the place of the Clean section while the
// map shows the numbers (ui/room-choice.tsx: `RoomLayer` in 'order').
import type { Ref } from 'preact';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';
import { Section } from './section';

/**
 * Save, Start over and Cancel under a note of where the rooms without a number
 * come. As the Clean section, one tree for every width: on a phone Save and
 * Cancel are the action row under the map, and the note and Start over stand in
 * a section of their own below it (the stylesheet shows the one or the other).
 */
export function OrderSection({
  draft,
  rooms,
  saving,
  disabled,
  onSave,
  onRestart,
  onCancel,
  main,
  settings,
  t,
}: {
  /** The order under edit. */
  draft: readonly number[];
  /** The rooms of the map; null while they are not known. */
  rooms: readonly number[] | null;
  /** Whether the save waits for its answer: everything waits with it. */
  saving: boolean;
  /** Whether Save cannot be sent now. */
  disabled: boolean;
  onSave(): void;
  onRestart(): void;
  onCancel(): void;
  /** The section, and the one of a phone, for the focus. */
  main: Ref<HTMLElement>;
  settings: Ref<HTMLElement>;
  t: Translate;
}) {
  const numbered = rooms?.filter((id) => draft.includes(id)).length;
  const key =
    rooms === null ? null : numbered === 0 ? 'order.none' : numbered! < rooms.length ? 'order.rest_last' : null;
  const note = key && <p class="control-note order-note">{t(key)}</p>;
  const restart = (
    <ActionButton
      class="control control-secondary order-restart"
      icon="restart"
      label={t('order.restart')}
      disabled={saving}
      pending={false}
      onPress={() => {
        if (!saving) {
          onRestart();
        }
      }}
    />
  );
  return (
    <>
      <Section class="controls part-controls" icon="order" title={t('order.title')} sectionRef={main}>
        {note}
        <div class="control-row order-row">
          <ActionButton
            class="control control-main"
            icon="chosen"
            label={t('order.save')}
            disabled={disabled || saving}
            pending={saving}
            onPress={() => {
              if (!disabled && !saving) {
                onSave();
              }
            }}
          />
          {restart}
          <ActionButton
            class="control control-secondary"
            icon="close"
            label={t('order.cancel')}
            disabled={saving}
            pending={false}
            onPress={() => {
              if (!saving) {
                onCancel();
              }
            }}
          />
        </div>
      </Section>
      <Section class="controls-settings part-settings order-settings" icon="order" title={t('order.title')} sectionRef={settings}>
        {note}
        <div class="control-row">{restart}</div>
      </Section>
    </>
  );
}
