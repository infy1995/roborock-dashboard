// The cleans the vacuum starts by itself, by their time of day, in one section, and
// what stands in it while there is no list.
import type { ComponentChildren, Ref } from 'preact';
import { blockText, schedulesStand, type ScheduleControls, type ScheduleReads } from '../../data/schedules';
import type { ScheduleEntry, SchedulesPayload } from '../../data/types';
import { cleanText, datePassed, goneText, refusedText, repeatText, whenText } from '../../format/schedules';
import type { Translate } from '../../i18n';
import { Icon } from '../../ui/icon';
import { Notice } from '../../ui/notice';
import { Section } from '../../ui/section';
import { EntryRow, SettingRow } from '../../ui/setting-list';

interface ListProps {
  schedules: SchedulesPayload;
  /** Its cleans in the order they are shown. */
  entries: readonly ScheduleEntry[];
  reads: ScheduleReads;
  now: Date;
  /** The clean shown beside the list, whose row is marked. */
  selected: string | null;
  /** Changes are not saved yet: every switch and all other cleans wait for that, which a line says. */
  unsaved: boolean;
  /** The Save of the form is out: they wait too, without the line. */
  saving: boolean;
  /** Add in the head; null where there is none. */
  add: { disabled: boolean; ref: Ref<HTMLButtonElement>; onAdd(): void } | null;
  /** What its switches send; null without the controls. Whoever may not change the schedule has them dimmed. */
  controls: ScheduleControls | null;
  t: Translate;
  language: string;
  onOpen(id: string): void;
}

export function List(props: ListProps) {
  const { schedules, entries, reads, unsaved, add, t } = props;
  const stands = schedulesStand(schedules, reads);
  return (
    <Section
      class="schedule-list"
      title={t('panel.schedule')}
      icon="schedule"
      action={add ? { label: t('schedule.add'), icon: 'add', disabled: add.disabled, ref: add.ref, onClick: add.onAdd } : undefined}
    >
      {unsaved && <p class="control-note schedule-unsaved">{t('schedule.save_first')}</p>}
      {stands === 'app' ? (
        <Notice>{t('schedule.kept_in_app')}</Notice>
      ) : stands === 'reading' ? (
        <Notice>{t('notice.loading')}</Notice>
      ) : stands === 'unread' ? (
        // Never as an empty schedule: a clean may start tonight.
        <div class="setting-list">
          <SettingRow class="unread" label={t('schedule.unread')} value={t('history.try_again')} end="readAgain" onTap={reads.retry} />
        </div>
      ) : (
        <>
          {entries.length === 0 ? (
            <Notice>{t('schedule.empty')}</Notice>
          ) : (
            <ul class="entries">
              {entries.map((entry) => (
                <li key={entry.id} data-entry={entry.id}>
                  <Row {...props} entry={entry} />
                </li>
              ))}
            </ul>
          )}
          <p class="control-note">{t('schedule.note')}</p>
        </>
      )}
    </Section>
  );
}

function Row({ entry, schedules, now, selected, unsaved, saving, controls, t, language, onOpen }: ListProps & { entry: ScheduleEntry }) {
  const { id, state, time, version } = entry;
  const refused = refusedText(entry, t);
  // Why the vacuum does not accept it, or what is missing of what it cleans.
  const warning = refused ?? goneText(entry, t);
  const clean = cleanText(entry, t);
  const when = time === null ? t('schedule.in_app') : null;
  // What is said of the same thing twice is said once.
  const place = refused || clean === when ? null : clean;
  const passed = !refused && datePassed(entry, schedules.zone, now);
  const flips = controls !== null && (state === 'on' || state === 'off');
  // The line over the list says it for all of them where nothing may be changed.
  const locked = !schedules.can_change;
  const block = flips && !locked ? blockText(entry, t) : null;
  const sending = controls?.sending ?? null;
  const pending = sending?.id === id && sending.action === 'switch_schedule';
  const aside: ComponentChildren =
    state === 'disable' ? <Icon name="warning" size={20} /> : state && t(state === 'on' ? 'device.on' : 'device.off');
  return (
    <EntryRow
      label={
        when ?? (
          <span class="entry-when">
            <span class="entry-time">{time}</span> <span>{repeatText(entry, t, language)}</span>
          </span>
        )
      }
      note={
        <>
          {place && <span class="entry-line">{place}</span>}
          {warning && <span class="entry-line warn">{warning}</span>}
          {passed && <span class="entry-line">{t('schedule.date_passed')}</span>}
          {block && <span class="entry-line">{block}</span>}
        </>
      }
      selected={id === selected}
      dim={state === 'off'}
      toggle={
        flips
          ? {
              checked: state === 'on',
              pending,
              // One change at a time; and what cannot be turned on can still be turned off.
              disabled: !pending && (locked || unsaved || sending !== null || (state === 'off' && entry.blocked !== null)),
              name: [...new Set([whenText(entry, t, language), clean])].join(', '),
              onToggle: () => void controls.send({ action: 'switch_schedule', schedule: id, on: state === 'off', version }),
            }
          : null
      }
      aside={aside}
      waits={(unsaved || saving) && id !== selected}
      onOpen={() => onOpen(id)}
    />
  );
}
