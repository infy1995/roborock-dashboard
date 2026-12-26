// The settings of each room, which the vacuum uses in the mode Customize (the boards'
// now-room-settings-wide and now-room-settings-phone): one row under Mode, in the rows
// of the Clean section and in the sheet of a phone alike. Open, it lists every room of
// the map with its settings in one line, and a room opens all its choices at once
// (`RowChoices` of ui/settings.tsx). What they are is data/room-settings.ts, what a
// choice sends `controls.chooseRoom` (data/controls.ts). In Zones the row is Zone
// settings instead: one set for all of them, kept by the card (card/shell.tsx).
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls, PendingSetting, SettingKey } from '../data/controls';
import { ROOM_KEYS, asCleaning, unsetRooms, type RoomSettingsView } from '../data/room-settings';
import { rowKey } from '../data/setting-queue';
import { gentleSuction, settingRows, settingsSummary, valueText } from '../data/settings';
import type { RoomModeSettings, RoomRow, RoomValues } from '../data/types';
import { roomName } from '../format/labels';
import { DASH } from '../format/values';
import { localeFor, type Translate } from '../i18n';
import { ActionButton } from './controls';
import { focusFirstIfLost, holdsFocus } from './focus';
import type { RoomChoice } from './room-choice';
import { RowChoices, type OwnRow } from './settings';
import { SettingRow } from './setting-list';

/** The button "Suggest settings" over the list of the rooms. */
export interface SuggestionStart {
  /** The suggestion is on its way. */
  asking: boolean;
  /** The last tap brought none. */
  failed: boolean;
  open(): void;
}

/** The last row of the list, which opens the deletion of them all (ui/room-reset.tsx). */
export interface ResetStart {
  open(): void;
  /** The user may not delete them: the row is dimmed and says why. */
  denied: boolean;
}

/** The settings of the rooms where they are shown, with what the rooms are called. */
export interface RoomsShown extends Pick<RoomSettingsView, 'status' | 'rooms' | 'modes' | 'read'> {
  /** What opens the suggestion for them (ui/room-advice.tsx). */
  suggest?: SuggestionStart;
  /** Left out where no room has settings of its own. */
  reset?: ResetStart;
  /** The map they are of; null while it is not known. */
  map: number | null;
  names: Record<string, string>;
  language: string;
  /** Whether Clean starts chosen rooms with these settings. */
  starts: boolean;
}

/** The settings of the drawn zones, one set for all of them. */
export interface ZonesShown extends Pick<RoomSettingsView, 'status' | 'modes' | 'read'> {
  /** Null while what they may be is not known. */
  values: RoomValues | null;
  choose(key: SettingKey, option: string): void;
}

/** Rooms with their names, by name. */
export const byName = <T extends { id: number }>(
  rooms: readonly T[],
  { names, language }: Pick<RoomsShown, 'names' | 'language'>,
  t: Translate,
) =>
  rooms
    .map((room) => ({ room, name: roomName(room.id, names, t)! }))
    .sort((one, other) => one.name.localeCompare(other.name, localeFor(language), { numeric: true }));

/**
 * What stands under Clean: why the chosen rooms cannot be cleaned while their settings
 * were not read, or which of the rooms it cleans have none and what they get. Null for nothing.
 */
export function startNote(
  table: RoomsShown,
  choice: Pick<RoomChoice, 'area' | 'chosen'> | null,
  changed: ReadonlyMap<number, RoomValues>,
  t: Translate,
): string | null {
  const chosen = choice?.area === 'rooms' ? choice.chosen : null;
  const starts = chosen !== null && table.starts;
  if (starts && table.rooms.length === 0) {
    return table.status === 'failed' ? t('rooms.settings_unread') : null;
  }
  const unset = byName(unsetRooms(table.rooms, changed), table, t).filter(({ room }) => chosen?.includes(room.id) ?? true);
  if (unset.length === 0) {
    return null;
  }
  const rooms = unset.map(({ name }) => name).join(', ');
  return starts
    ? t('rooms.unset_default', { rooms, mode: valueText('mode', unset[0].room.mode, t) })
    : t('rooms.unset_vacuum', { rooms });
}

const NONE: ReadonlyMap<string, PendingSetting> = new Map();
const MODE = rowKey({ group: 'cleaning', key: 'mode' });

/** The changes of a room that the vacuum has not taken yet, by the row of their setting. */
const pendingOfRoom = (controls: Controls, id: number): ReadonlyMap<string, PendingSetting> =>
  new Map(
    ROOM_KEYS.flatMap((key) => {
      const pending = controls.roomPending(id, key);
      return pending ? [[rowKey({ group: 'cleaning', key }), pending] as const] : [];
    }),
  );

/** One ring for several changes; null for none. */
const ringOf = (pending: readonly PendingSetting[]): { sending: boolean } | null =>
  pending.length > 0 ? { sending: pending.some((one) => one.sending) } : null;

/** Every choice of one set of settings at once, under its name. */
export function Choices({
  values,
  set = values,
  modes,
  name,
  pending = NONE,
  disabled,
  onChoose,
  t,
}: {
  /** The settings chosen, whose mode says what there is to choose. */
  values: RoomValues;
  /** Those the vacuum has, which are the pressed ones. */
  set?: RoomValues;
  modes: readonly RoomModeSettings[];
  name: string;
  pending?: ReadonlyMap<string, PendingSetting>;
  disabled: boolean;
  onChoose(key: SettingKey, option: string): void;
  t: Translate;
}) {
  const { settings, ...rest } = asCleaning(values, modes);
  const shown = {
    ...rest,
    mode: set.mode,
    settings: settings.map((row) => ({ ...row, current: set[row.key as Exclude<SettingKey, 'mode'>] })),
  };
  return (
    <div class="setting-choice" role="group" aria-label={name}>
      {settingRows(shown, t).rows.map((row) => (
        <RowChoices
          key={row.id}
          row={row}
          gentle={gentleSuction(shown)}
          pending={pending}
          disabled={() => disabled}
          onChoose={onChoose}
          t={t}
        />
      ))}
    </div>
  );
}

/** One room: its settings in a line and, open, every choice its mode has. */
function RoomItem({
  room,
  name,
  modes,
  controls,
  disabled,
  open,
  rowRef,
  onTap,
  starts,
  t,
}: {
  room: RoomRow;
  name: string;
  modes: readonly RoomModeSettings[];
  controls: Controls;
  /** Its settings take no change now; it still opens, to look at them. */
  disabled: boolean;
  open: boolean;
  rowRef(element: HTMLElement | null): void;
  onTap(): void;
  /** Whether Clean starts chosen rooms with these settings: else the default ones are none of this clean. */
  starts: boolean;
  t: Translate;
}) {
  const changed = controls.roomValues.get(room.id);
  const values = changed ?? room;
  const pending = pendingOfRoom(controls, room.id);
  const unset = !room.own && !changed;
  const summary = settingsSummary(asCleaning(values, modes), t, true);
  return (
    <div class={`setting-item${open ? ' open' : ''}`}>
      <SettingRow
        label={name}
        note={!unset ? summary : starts || open ? t('settings.room_unset', { summary }) : t('settings.room_unset_plain')}
        value=""
        pending={open ? null : ringOf([...pending.values()])}
        dim={disabled}
        open={open}
        end={open ? 'collapse' : 'next'}
        rowRef={rowRef}
        onTap={onTap}
      />
      {open && unset && <p class="setting-line">{t('settings.room_first')}</p>}
      {open && (
        <Choices
          values={values}
          set={room}
          modes={modes}
          name={name}
          pending={pending}
          disabled={disabled}
          onChoose={(key, option) => controls.chooseRoom(room.id, key, option)}
          t={t}
        />
      )}
    </div>
  );
}

/**
 * Keeps the focus among rows that open: what had it in `box` and went gives it to the first
 * of `candidates` that takes it. `name` is what the debug line calls them.
 */
export function useRowFocus(
  box: RefObject<HTMLElement | null>,
  candidates: () => readonly (HTMLElement | null | undefined)[],
  name: string,
): void {
  const focusWasIn = holdsFocus(box.current);
  useLayoutEffect(() => {
    if (focusWasIn) {
      const all = candidates();
      const next = focusFirstIfLost(all);
      if (next) {
        console.debug(`roborock-dashboard-card: ${name}: the focused part went; focus to %s`, next === all[0] ? 'its room' : 'their row');
      }
    }
  });
}

/**
 * The row Room settings, whose value counts the rooms without settings of their own,
 * and the rooms under it, one open at a time. While they are read it is a dimmed dash;
 * not read, a tap asks again. While the vacuum is not free they can only be looked at.
 */
function RoomSettings({
  table,
  controls,
  editable,
  open,
  onOpen,
  t,
}: {
  table: RoomsShown;
  controls: Controls;
  editable: boolean;
  open: boolean;
  onOpen(open: boolean): void;
  t: Translate;
}) {
  const { rooms, status, map } = table;
  // With its map: the same number on another floor is another room.
  const [opened, setOpened] = useState<{ map: number | null; id: number } | null>(null);
  const openRoom = opened?.map === map ? opened.id : null;
  const known = rooms.length > 0;
  const unread = !known && status === 'failed';
  const blocked = controls.settingsBlocked('rooms');
  // A change of the mode on its way decides whether these count at all.
  const disabled = !editable || blocked || controls.pendingSettings.has(MODE);
  const unset = unsetRooms(rooms, controls.roomValues).length;

  // What had the focus and went (the rooms as they are read again, an option of another
  // mode) gives it to its room, else to the row of them all.
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const rows = useRef(new Map<number, HTMLElement | null>());
  useRowFocus(box, () => [openRoom === null ? null : rows.current.get(openRoom), head.current], 'room settings');
  // Not over a change on its way, whose answer the suggestion would not know; nor does a
  // room change while the suggestion is on its way, which would propose to undo it.
  const { suggest, reset } = table;
  const asking = suggest?.asking === true;
  const waits = disabled || controls.roomValues.size > 0 || status !== 'ready' || asking;

  return (
    <div ref={box}>
      {suggest && known && (
        <ActionButton
          class="control control-tinted suggest-start"
          icon="suggest"
          label={t('suggest.start')}
          disabled={waits}
          pending={suggest.asking}
          onPress={() => {
            if (!waits) {
              suggest.open();
            }
          }}
        />
      )}
      {suggest?.failed && known && (
        <p class="setting-line" role="alert">
          {t('suggest.failed')}
        </p>
      )}
      <SettingRow
        icon="rooms"
        label={t('settings.rooms')}
        value={unread ? t('device.unread') : !known ? DASH : unset > 0 ? t('settings.rooms_unset', { count: unset }) : ''}
        pending={open ? null : ringOf([...controls.roomValues.keys()].flatMap((id) => [...pendingOfRoom(controls, id).values()]))}
        dim={!known && !unread}
        open={known ? open : undefined}
        end={unread ? 'readAgain' : known && open ? 'collapse' : 'next'}
        class={unread ? 'unread' : ''}
        rowRef={head}
        onTap={known ? () => onOpen(!open) : unread ? table.read : undefined}
      />
      {open && known && (
        <div class="room-rows" role="group" aria-label={t('settings.rooms')}>
          {blocked && <p class="setting-line">{t('settings.rooms_wait')}</p>}
          {byName(rooms, table, t).map(({ room, name }) => (
            <RoomItem
              key={room.id}
              room={room}
              name={name}
              modes={table.modes}
              controls={controls}
              disabled={disabled || asking}
              open={openRoom === room.id}
              starts={table.starts}
              rowRef={(element) => rows.current.set(room.id, element)}
              onTap={() => setOpened(openRoom === room.id ? null : { map, id: room.id })}
              t={t}
            />
          ))}
          {reset && (
            <div class="setting-item">
              <SettingRow
                class="room-reset-start"
                icon="delete"
                label={t('reset.start')}
                off={waits || reset.denied}
                end="next"
                describedBy={reset.denied ? 'room-reset-denied' : undefined}
                onTap={() => !waits && !reset.denied && reset.open()}
              />
              {reset.denied && (
                <p class="control-note" id="room-reset-denied">
                  {t('reset.admins_only')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The settings of the rooms as the row under Mode, for the rows and the sheet. */
export const roomSettingsRow = (table: RoomsShown, controls: Controls, editable: boolean, t: Translate): OwnRow => ({
  id: 'rooms',
  line: t('settings.rooms_line'),
  render: (open, onOpen) => <RoomSettings table={table} controls={controls} editable={editable} open={open} onOpen={onOpen} t={t} />,
});

/** The settings of the zones as that row: its choices change nothing of the vacuum, and wait as the zones do. */
export const zoneSettingsRow = ({ status, values, modes, read, choose }: ZonesShown, controls: Controls, t: Translate): OwnRow => {
  const unread = !values && status === 'failed';
  const disabled = controls.choiceDisabled;
  return {
    id: 'zones',
    line: t('settings.zones_line'),
    render: (open, onOpen) => (
      <>
        <SettingRow
          icon="zoneSettings"
          label={t('settings.zones')}
          note={values ? settingsSummary(asCleaning(values, modes), t, true) : undefined}
          value={values ? '' : unread ? t('device.unread') : DASH}
          dim={values ? disabled : !unread}
          open={values ? open : undefined}
          end={unread ? 'readAgain' : values && open ? 'collapse' : 'next'}
          class={unread ? 'unread' : ''}
          onTap={values ? () => onOpen(!open) : unread ? read : undefined}
        />
        {open && values && (
          <Choices values={values} modes={modes} name={t('settings.zones')} disabled={disabled} onChoose={choose} t={t} />
        )}
      </>
    ),
  };
};
