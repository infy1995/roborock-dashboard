// The form of a clean of the schedule: when it starts and what it does, a new one or one of
// the list. It changes a draft (data/schedules.ts) and sends nothing by itself: Save does, once.
import type { ComponentChildren } from 'preact';
import type { RoomGrid } from '../../data/map-rooms';
import { asCleaning } from '../../data/room-settings';
import {
  modesFor,
  nearestDate,
  withSetting,
  type DraftProblem,
  type HeldDraft,
  type ScheduleDraft,
  type ScheduleOffer,
  type WallTime,
} from '../../data/schedules';
import { toggled } from '../../data/order';
import type { ScheduleEntry } from '../../data/types';
import { DAYS_FROM_MONDAY, dayName, daysText, dayText, goneText, modeText, nearestText, refusedText, repeatText } from '../../format/schedules';
import type { Translate } from '../../i18n';
import { FactList } from '../../ui/blocks';
import { ActionButton } from '../../ui/controls';
import { Icon } from '../../ui/icon';
import { RadioTabs } from '../../ui/radio-tabs';
import { RoomTabs, type RoomChoice } from '../../ui/room-choice';
import { Section } from '../../ui/section';
import { SettingRows, type RowControls } from '../../ui/settings';
import { WarningList } from '../../ui/warnings';

/** What a choice of the form makes of the draft, and its word for the log. */
export type DraftChange = (what: string, next: (held: HeldDraft) => ScheduleDraft) => void;

/** What Save waits for; null for nothing to say here: What says itself that the rooms are not known yet. */
function problemText(problem: DraftProblem, once: boolean, grid: RoomGrid | null, closed: string | null, t: Translate): string | null {
  switch (problem) {
    case null:
      return null;
    case 'not_editable':
      return closed;
    case 'zone':
      return t('schedule.once_no_zone');
    case 'when':
      return t(once ? 'schedule.need_time' : 'schedule.need_when');
    case 'rooms':
      return grid ? t('schedule.need_room') : null;
    case 'grid':
      return grid ? t('rooms.failed_map_changed') : null;
    case 'full':
      return t('schedule.full');
    default:
      return t('schedule.overlaps', { days: daysText(problem.overlaps, t) });
  }
}

export function ScheduleForm({
  held,
  entry,
  offer,
  choice,
  problem,
  closed,
  clock,
  dateSent,
  passed,
  phone,
  saving,
  locked,
  waits,
  unsaved,
  map,
  remove,
  onChange,
  onSave,
  onCancel,
  t,
  language,
}: {
  held: HeldDraft;
  /** What the list has of it now; null for a new clean, and for one that is gone. */
  entry: ScheduleEntry | null;
  offer: ScheduleOffer;
  choice: RoomChoice;
  problem: DraftProblem;
  /** Why its entry cannot be changed here any more, where it cannot. */
  closed: string | null;
  /** The clock of the vacuum; null while it is not known. */
  clock: WallTime | null;
  /** The date that a Save which is out has sent, of one that runs once. */
  dateSent: string | undefined;
  /** The clean as stored runs once, and its date has passed. */
  passed: boolean;
  phone: boolean;
  /** Its Save is out: everything waits with it. */
  saving: boolean;
  /** Nothing of it can be changed now. */
  locked: boolean;
  /** Another change is out, which Save waits for. */
  waits: boolean;
  /** It has changes, for which the way back of a phone waits. */
  unsaved: boolean;
  /** The map to choose the rooms on, where it stands in What (on a phone). */
  map: ComponentChildren;
  /** Delete, where there is something to delete. */
  remove: ComponentChildren;
  onChange: DraftChange;
  onSave(): void;
  onCancel(): void;
  t: Translate;
  language: string;
}) {
  const { draft } = held;
  const { grid } = choice;
  const isNew = draft.version === null;
  const showsPassed = passed && draft.once;
  const nearest = dateSent ?? nearestDate(draft, clock);
  const warning = entry && (refusedText(entry, t) ?? goneText(entry, t));
  // On a phone the way back says here why it waits, where nothing moves for it.
  const line = saving ? null : (problemText(problem, draft.once, grid, closed, t) ?? (phone && unsaved ? t('schedule.save_first') : null));
  const off = entry !== null && !isNew && entry.state !== 'on';
  // The rows of Clean, whose choices change the draft and wait for nothing.
  const rows: RowControls = {
    pendingSettings: new Map(),
    disabledSettings: new Set(),
    settingsBlocked: () => locked,
    choose: (key, option) => onChange(key, ({ draft: now, from }) => withSetting(now, from, key, option, offer.modes)),
  };
  const save = (
    <div key="save" class="schedule-save">
      <div class="control-row schedule-save-row">
        <ActionButton
          class="control control-main"
          icon="chosen"
          label={t(off ? 'schedule.save_on' : 'schedule.save')}
          disabled={problem !== null || waits}
          pending={saving}
          onPress={onSave}
        />
        <ActionButton
          class="control control-secondary"
          label={t('schedule.cancel')}
          disabled={saving}
          pending={false}
          onPress={() => !saving && onCancel()}
        />
      </div>
      <p class="control-note" aria-live="polite">
        {line}
      </p>
    </div>
  );
  const deletes = remove && <div key="delete">{remove}</div>;
  return (
    <>
      {(isNew || phone) && (
        <h2 class="schedule-head">
          {isNew || !entry ? t(isNew ? 'schedule.new' : 'region.clean') : `${entry.time}, ${repeatText(entry, t, language)}`}
        </h2>
      )}
      {warning && (
        <Section class="schedule-warning" warning role="group" aria-label={t('schedule.what')}>
          <WarningList warnings={[]} notices={[warning]} repeated t={t} />
        </Section>
      )}
      <Section class="schedule-when" title={t('schedule.when')} icon="schedule">
        <label class="schedule-time">
          <span>{t('schedule.time')}</span>
          <span class="time-field">
            <input
              type="time"
              value={draft.time}
              readOnly={locked}
              aria-disabled={locked || undefined}
              onInput={(event) => {
                const { value } = event.currentTarget;
                onChange('the time', (now) => ({ ...now.draft, time: value }));
              }}
            />
            <Icon name="timeOfDay" size={18} />
          </span>
        </label>
        {/* Without the clock of the vacuum no date is known, so nothing can run once. */}
        {(clock !== null || draft.once) && (
          <RadioTabs
            label={t('schedule.when')}
            tabs={[
              { value: 'days', label: t('schedule.chosen_days'), waits: locked },
              { value: 'once', label: t('schedule.once'), waits: locked },
            ]}
            chosen={draft.once ? 'once' : 'days'}
            onChoose={(value) =>
              onChange('how often', ({ draft: now }) => (now.once === (value === 'once') ? now : { ...now, once: value === 'once' }))
            }
          />
        )}
        {/* Once has no days: unseen in their place, so that nothing moves with the choice; what to say of a date that has passed stands there. */}
        <div class="schedule-often">
          <div
            class={`schedule-days${draft.once ? ' held' : ''}`}
            role="group"
            aria-label={t('schedule.chosen_days')}
            aria-hidden={draft.once || undefined}
            aria-disabled={locked || undefined}
          >
            {DAYS_FROM_MONDAY.map((day) => (
              <button
                key={day}
                type="button"
                aria-label={dayName(day, language)}
                aria-pressed={draft.days.includes(day)}
                aria-disabled={locked || undefined}
                onClick={() => onChange('the days', (now) => ({ ...now.draft, days: toggled(now.draft.days, day) }))}
              >
                {dayText(day, t)}
              </button>
            ))}
          </div>
          {showsPassed && <p class="control-note schedule-passed">{t('schedule.date_passed')}</p>}
        </div>
        <p class="control-note schedule-nearest">{nearest !== null && nearestText(nearest, showsPassed, t, language)}</p>
      </Section>
      <Section class="schedule-what" title={t('schedule.what')} icon="start">
        {draft.only === 'time' ? (
          <>
            <FactList
              rows={[
                // Such a clean is always of the whole home: rooms have no mode that only names itself.
                [t('rooms.what'), t('rooms.whole')],
                [t('settings.mode'), entry && modeText(entry, t)],
              ]}
            />
            <p class="control-note">{t('schedule.only_time')}</p>
          </>
        ) : (
          <>
            {offer.takesRooms ? (
              <RoomTabs choice={choice} disabled={locked} t={t} />
            ) : (
              <FactList rows={[[t('rooms.what'), t('rooms.whole')]]} />
            )}
            {map}
            <SettingRows cleaning={asCleaning(draft.values, modesFor(draft.whole, offer.modes))} controls={rows} t={t} />
          </>
        )}
      </Section>
      {/* On a phone Save stays in view under all of it, and so it comes last. */}
      <div class="schedule-actions">{phone ? [deletes, save] : [save, deletes]}</div>
    </>
  );
}
