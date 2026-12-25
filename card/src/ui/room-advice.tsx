// The suggestion for the rooms (the boards' now-room-suggestion-*): the draft that "Choose
// automatically" of Room settings opens, in the place of the Clean section on wide and
// medium cards and of the settings in the sheet of a phone. The goals with the time they
// take, every room with what it gets and why, and Save and Cancel. What the draft is, is
// data/room-advice.ts; nothing goes to the vacuum but by Save. An open room has the same
// choices as in Room settings (`Choices` of ui/room-settings.tsx), which change the draft.
import type { Ref } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { SettingKey } from '../data/controls';
import { GOALS, type DraftRoom, type RoomAdvice } from '../data/room-advice';
import { asCleaning } from '../data/room-settings';
import { gentleSuction, settingsSummary, valueText } from '../data/settings';
import type { RoomModeSettings } from '../data/types';
import { changeLines, changeText, suctionBars, waterBars, whyLines } from '../format/room-advice';
import { DASH } from '../format/values';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';
import { Icon } from './icon';
import { Level } from './level';
import { RadioTabs } from './radio-tabs';
import { Choices, byName, useRowFocus, type RoomsShown } from './room-settings';
import { Section } from './section';
import { SettingRow } from './setting-list';

/** An open suggestion, with what it needs of the settings of the rooms and of the controls. */
export interface Suggestion extends RoomAdvice, Pick<RoomsShown, 'names' | 'language' | 'modes' | 'status' | 'read'> {
  /** Whether the settings of the rooms are known now: Save goes by them. */
  known: boolean;
  /** The Save is on its way, or waits for its turn. */
  saving: boolean;
  /** The vacuum takes no change of its rooms now. */
  blocked: boolean;
  save(): void;
}

/** What each room gets, in columns: the suction, the water and the passes, each only where its mode has it. */
function Levels({ room, modes, t }: { room: DraftRoom; modes: readonly RoomModeSettings[]; t: Translate }) {
  const { values, differs } = room;
  const cleaning = asCleaning(values, modes);
  const gentle = gentleSuction(cleaning);
  const has = (key: SettingKey) => cleaning.settings.some((row) => row.key === key);
  const name = (key: 'fan' | 'water' | 'passes') =>
    differs.has(key) ? changeText(room, key, t, gentle) : `${t(`settings.${key}`)}: ${valueText(key, values[key], t, gentle)}`;
  return (
    <span class="suggest-levels">
      {has('fan') ? <Level icon="suction" level={suctionBars(values.fan)} of={4} changed={differs.has('fan')} name={name('fan')} /> : <span />}
      {has('water') ? <Level icon="water" level={waterBars(values.water)} of={3} changed={differs.has('water')} name={name('water')} /> : <span />}
      {has('passes') ? (
        <span class={`suggest-passes${differs.has('passes') ? ' changed' : ''}`} role="img" aria-label={name('passes')}>
          {valueText('passes', values.passes, t)}
        </span>
      ) : (
        <span />
      )}
    </span>
  );
}

function AdviceRoom({
  room,
  name,
  suggestion,
  open,
  rowRef,
  onTap,
  t,
}: {
  room: DraftRoom;
  name: string;
  suggestion: Suggestion;
  open: boolean;
  rowRef(element: HTMLElement | null): void;
  onTap(): void;
  t: Translate;
}) {
  const { modes, language, saving } = suggestion;
  const kept = room.by === 'kept';
  const now = settingsSummary(asCleaning(room.now, modes), t, true);
  return (
    <div class={`setting-item${open ? ' open' : ''}`}>
      <SettingRow
        class="suggest-room"
        label={<span class="suggest-name">{name}</span>}
        note={
          <>
            {whyLines(room, open, t, language).map((line) => (
              <span key={line}>{line}</span>
            ))}
            {changeLines(room, t).map((line) => (
              <span key={line} class="changed">
                {line}
              </span>
            ))}
          </>
        }
        value={<Levels room={room} modes={modes} t={t} />}
        dim={saving}
        open={open}
        end={open ? 'collapse' : 'next'}
        rowRef={rowRef}
        onTap={onTap}
      />
      {open && (
        <>
          <div class="suggest-now">
            <p>{room.now.own ? t('suggest.now', { summary: now }) : t('settings.room_unset', { summary: now })}</p>
            <button
              type="button"
              class="section-action suggest-keep"
              aria-pressed={kept}
              aria-disabled={saving || undefined}
              onClick={() => {
                if (!saving) {
                  suggestion.keep(room.id, !kept);
                }
              }}
            >
              {kept && <Icon name="chosen" size={18} />}
              {t('suggest.keep')}
            </button>
          </div>
          <Choices
            values={room.values}
            modes={modes}
            name={name}
            disabled={saving}
            onChoose={(key, option) => suggestion.change(room.id, key, option)}
            t={t}
          />
        </>
      )}
    </div>
  );
}

/** The goals and the rooms, between the head and `SuggestionActions` of either place. */
export function SuggestionBody({ suggestion, t }: { suggestion: Suggestion; t: Translate }) {
  const { goal, minutes, sameAsUsual, saving, rooms } = suggestion;
  const [openRoom, setOpenRoom] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<number, HTMLElement | null>());
  useRowFocus(box, () => [openRoom === null ? null : rows.current.get(openRoom)], 'room suggestion');
  const timed = Object.values(minutes).some((one) => one !== null);
  return (
    <div class="suggest" ref={box}>
      {suggestion.basic && <p class="control-note">{t('suggest.no_history')}</p>}
      <RadioTabs
        label={t('suggest.title')}
        tabs={GOALS.map((value) => ({
          value,
          label: t(`suggest.goal_${value}`),
          note: minutes[value] === null ? undefined : t('suggest.minutes', { n: minutes[value] }),
          waits: saving || sameAsUsual.includes(value),
        }))}
        chosen={goal}
        onChoose={suggestion.setGoal}
      />
      {sameAsUsual.length > 0 && <p class="control-note">{t('suggest.same')}</p>}
      <p class="control-note">
        {timed && `${t('suggest.cleaning_only')} `}
        {t('suggest.until_saved')}
      </p>
      <div class="suggest-rooms" role="group" aria-label={t('settings.rooms')}>
        {byName(rooms, suggestion, t).map(({ room, name }) => (
          <AdviceRoom
            key={room.id}
            room={room}
            name={name}
            suggestion={suggestion}
            open={openRoom === room.id}
            rowRef={(element) => rows.current.set(room.id, element)}
            onTap={() => setOpenRoom(openRoom === room.id ? null : room.id)}
            t={t}
          />
        ))}
      </div>
    </div>
  );
}

/** Save and Cancel, with the line that says why Save waits. */
export function SuggestionActions({ suggestion, t }: { suggestion: Suggestion; t: Translate }) {
  const { changes, tooMany, known, saving, blocked, rooms, status } = suggestion;
  const waits = !known || saving || blocked || tooMany > 0 || changes.size === 0;
  const why = blocked && !saving
    ? t('settings.rooms_wait')
    : tooMany > 0
      ? t('suggest.too_many', { n: tooMany })
      : // Not where the user left them all as they are.
        changes.size === 0 && rooms.some(({ by }) => by === 'advice')
        ? t('suggest.nothing')
        : null;
  return (
    <>
      {!known && (
        <SettingRow
          class={status === 'failed' ? 'unread' : ''}
          label={t('settings.rooms')}
          value={status === 'failed' ? t('device.unread') : DASH}
          dim={status !== 'failed'}
          end={status === 'failed' ? 'readAgain' : undefined}
          onTap={status === 'failed' ? suggestion.read : undefined}
        />
      )}
      {why !== null && <p class="control-note suggest-why">{why}</p>}
      <div class="control-row suggest-row">
        <ActionButton
          class="control control-main"
          icon="chosen"
          label={t('order.save')}
          disabled={waits}
          pending={saving}
          onPress={() => {
            if (!waits) {
              suggestion.save();
            }
          }}
        />
        <ActionButton
          class="control control-secondary"
          icon="close"
          label={t('order.cancel')}
          disabled={saving}
          pending={false}
          onPress={() => {
            if (!saving) {
              suggestion.close();
            }
          }}
        />
      </div>
    </>
  );
}

/** The suggestion in the place of the Clean section, on wide and medium cards. */
export function SuggestionSection({ suggestion, sectionRef, t }: { suggestion: Suggestion; sectionRef: Ref<HTMLElement>; t: Translate }) {
  return (
    <Section class="controls part-controls" icon="suggest" title={t('suggest.title')} sectionRef={sectionRef}>
      <SuggestionBody suggestion={suggestion} t={t} />
      <SuggestionActions suggestion={suggestion} t={t} />
    </Section>
  );
}
