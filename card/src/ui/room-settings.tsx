// The settings of each room, which the vacuum uses in the mode Customize (the boards'
// now-room-settings-wide and now-room-settings-phone): one row under Mode, in the rows
// of the Clean section and in the sheet of a phone alike. Open, it lists every room of
// the map with its settings in one line, and a room opens all its choices at once
// (`RowChoices` of ui/settings.tsx). What they are is data/room-settings.ts, what a
// choice sends `controls.chooseRoom` (data/controls.ts).
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls, PendingSetting, SettingKey } from '../data/controls';
import { asCleaning, type RoomSettingsView } from '../data/room-settings';
import { rowKey } from '../data/setting-queue';
import { gentleSuction, settingRows, settingsSummary } from '../data/settings';
import type { RoomModeSettings, RoomRow } from '../data/types';
import { roomName } from '../format/labels';
import { DASH } from '../format/values';
import { localeFor, type Translate } from '../i18n';
import { focusFirstIfLost, holdsFocus } from './focus';
import { RowChoices, type OwnRow } from './settings';
import { SettingRow } from './setting-list';

/** The settings of the rooms where they are shown, with what the rooms are called. */
export interface RoomsShown extends Pick<RoomSettingsView, 'status' | 'rooms' | 'modes' | 'read'> {
  names: Record<string, string>;
  language: string;
}

const KEYS: readonly SettingKey[] = ['mode', 'fan', 'water', 'route', 'passes'];
const MODE = rowKey({ group: 'cleaning', key: 'mode' });

/** The changes of a room that the vacuum has not taken yet, by the row of their setting. */
const pendingOfRoom = (controls: Controls, id: number): ReadonlyMap<string, PendingSetting> =>
  new Map(
    KEYS.flatMap((key) => {
      const pending = controls.roomPending(id, key);
      return pending ? [[rowKey({ group: 'cleaning', key }), pending] as const] : [];
    }),
  );

/** One ring for several changes; null for none. */
const ringOf = (pending: readonly PendingSetting[]): { sending: boolean } | null =>
  pending.length > 0 ? { sending: pending.some((one) => one.sending) } : null;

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
  t: Translate;
}) {
  const changed = controls.roomValues.get(room.id);
  const values = asCleaning(changed ?? room, modes);
  const pending = pendingOfRoom(controls, room.id);
  const unset = !room.own && !changed;
  const summary = settingsSummary(values, t, true);
  // The choices are those of the mode chosen, as the next tap builds on it; what is
  // pressed is what the vacuum has.
  const shown = { ...values, mode: room.mode, settings: values.settings.map((row) => ({ ...row, current: room[row.key as Exclude<SettingKey, 'mode'>] })) };
  return (
    <div class={`setting-item${open ? ' open' : ''}`}>
      <SettingRow
        label={name}
        note={unset ? t('settings.room_unset', { summary }) : summary}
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
        <div class="setting-choice" role="group" aria-label={name}>
          {settingRows(shown, t).rows.map((row) => (
            <RowChoices
              key={row.id}
              row={row}
              gentle={gentleSuction(shown)}
              pending={pending}
              disabled={() => disabled}
              onChoose={(key, option) => controls.chooseRoom(room.id, key, option)}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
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
  const { rooms, status, names } = table;
  const [openRoom, setOpenRoom] = useState<number | null>(null);
  const known = rooms.length > 0;
  const unread = !known && status === 'failed';
  const blocked = controls.settingsBlocked('rooms');
  // A change of the mode on its way decides whether these count at all.
  const disabled = !editable || blocked || controls.pendingSettings.has(MODE);
  const unset = rooms.filter(({ id, own }) => !own && !controls.roomValues.has(id)).length;
  const sorted = rooms
    .map((room) => ({ room, name: roomName(room.id, names, t)! }))
    .sort((one, other) => one.name.localeCompare(other.name, localeFor(table.language), { numeric: true }));

  // What had the focus and went (the rooms as they are read again, an option of another
  // mode) gives it to its room, else to the row of them all.
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const rows = useRef(new Map<number, HTMLElement | null>());
  const focusWasIn = holdsFocus(box.current);
  useLayoutEffect(() => {
    if (focusWasIn) {
      const own = openRoom === null ? null : rows.current.get(openRoom);
      const next = focusFirstIfLost([own, head.current]);
      if (next) {
        console.debug('roborock-dashboard-card: room settings: the focused part went; focus to %s', next === own ? 'its room' : 'their row');
      }
    }
  });

  return (
    <div ref={box}>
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
          {sorted.map(({ room, name }) => (
            <RoomItem
              key={room.id}
              room={room}
              name={name}
              modes={table.modes}
              controls={controls}
              disabled={disabled}
              open={openRoom === room.id}
              rowRef={(element) => rows.current.set(room.id, element)}
              onTap={() => setOpenRoom(openRoom === room.id ? null : room.id)}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The settings of the rooms as the row under Mode, for the rows and the sheet. */
export const roomSettingsRow = (table: RoomsShown, controls: Controls, editable: boolean, t: Translate): OwnRow => ({
  line: t('settings.rooms_line'),
  render: (open, onOpen) => <RoomSettings table={table} controls={controls} editable={editable} open={open} onOpen={onOpen} t={t} />,
});
