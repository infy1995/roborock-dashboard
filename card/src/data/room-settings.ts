// The settings of each room, which the robot uses in the mode Customize: read with
// `roborock_dashboard/room_settings` while the card shows them (data/map-read.ts),
// or taken from the answer of a control, and what a choice makes of the settings of
// a room. Nothing here writes to the vacuum.
import { useRef, useState } from 'preact/hooks';
import type { MessageKey, Translate } from '../i18n';
import type { ControlAnswer, ControlRejected, SettingKey } from './controls';
import type { Hass } from './hass';
import { requestOfMap, useMapRead, type MapOf, type ReadStatus } from './map-read';
import type { RoomGrid } from './map-rooms';
import { notSentText, type ShownCleaning } from './settings';
import type { LivePayload, RoomModeSettings, RoomRow, RoomSettingsAnswer, RoomValues } from './types';

export const ROOM_SETTINGS = 'roborock_dashboard/room_settings';

/** The settings of a room, in the order in which they are shown. */
export const ROOM_KEYS: readonly SettingKey[] = ['mode', 'fan', 'water', 'route', 'passes'];

/** The settings of the rooms of one map, with the version that a change of them names. */
export interface RoomTable {
  version: string;
  rooms: readonly RoomRow[];
  /** How many more rooms may get settings of their own; null without a limit. */
  freeRooms: number | null;
}

export interface RoomSettingsInput {
  /** Whether something on screen shows them or needs them. */
  wanted: boolean;
  /** Whether the integration does not tell them now (`room_settings_withheld`): neither read nor told till then, and read once after it. */
  withheld?: boolean;
  /** Whether the robot keeps settings of each room. */
  supported: boolean;
  /** The grid of the map shown. */
  grid: RoomGrid | null;
  /** How often the connection was ready again or replaced. */
  epoch: number;
}

export interface RoomSettingsView {
  /** `failed` also after `busy` and wherever else a read ended without them: a tap may ask again. */
  status: ReadStatus;
  version: string | null;
  /** Every room of the map, by id; none while they are not known. */
  rooms: readonly RoomRow[];
  /** What a room may be set to, from the last answer that said it, also while the rooms are not known. */
  modes: readonly RoomModeSettings[];
  /** As `RoomTable` has it; null also while the rooms are not known. */
  freeRooms: number | null;
  /** The same read, for what goes on once it ended, however it did. */
  ask(): Promise<unknown>;
  read(): void;
  /** Takes the settings that the answer of a control brought, over a read in flight; false for those of other rooms than shown. */
  take(answer: RoomSettingsAnswer): boolean;
  /** What the robot holds for these rooms is not known any more. */
  forget(of: MapOf): void;
  /** The settings at this moment, also before the render that shows them; null while they are not known. */
  now(): (RoomTable & MapOf) | null;
}

const NO_ROWS: readonly RoomRow[] = [];
const NO_MODES: readonly RoomModeSettings[] = [];

/** Asks for the settings of the rooms; resolves to the answer, or to the code it was refused with. */
export const requestRoomSettings = (hass: Hass, entityId: string) =>
  requestOfMap<RoomSettingsAnswer>(hass, entityId, ROOM_SETTINGS);

const tableOf = ({ version, rooms, free_rooms: free = null }: RoomSettingsAnswer): RoomTable | null =>
  version !== undefined && rooms ? { version, rooms, freeRooms: free } : null;

/**
 * The settings of the rooms of one vacuum: read once as they are wanted, once more
 * for another map or version of its rooms and on a new connection, and on `read`.
 */
export function useRoomSettings(hass: Hass, entityId: string, input: RoomSettingsInput): RoomSettingsView {
  const [known, setKnown] = useState<{ entityId: string; modes: readonly RoomModeSettings[] } | null>(null);
  const shown = useRef(entityId);
  shown.current = entityId;
  /** The modes are of the vacuum, not of the map: also an answer whose rooms are dropped tells them. */
  const learn = (vacuum: string, { modes }: { modes?: readonly RoomModeSettings[] }) => {
    if (modes && vacuum === shown.current) {
      setKnown({ entityId: vacuum, modes });
    }
  };
  const withheld = input.withheld === true;
  const table = useMapRead<RoomTable, RoomSettingsAnswer>(hass, entityId, {
    ...input,
    wanted: input.wanted && !withheld,
    name: 'the room settings',
    rereadOnReconnect: true,
    unread: 'failed',
    request: (to, vacuum) =>
      requestRoomSettings(to, vacuum).then((answer) => {
        learn(vacuum, answer as RoomSettingsAnswer);
        return answer;
      }),
    valueOf: tableOf,
    count: ({ rooms }) => rooms.length,
  });
  const value = withheld ? null : table.value;
  return {
    // Not `failed`: nothing went wrong, and a tap could not read them.
    status: withheld ? 'unknown' : table.status,
    version: value?.version ?? null,
    rooms: value?.rooms ?? NO_ROWS,
    modes: known?.entityId === entityId ? known.modes : NO_MODES,
    freeRooms: value?.freeRooms ?? null,
    ask: table.ask,
    read: () => void table.ask(),
    take(answer) {
      learn(entityId, answer);
      const { map, map_rooms_version: of } = answer;
      const value = tableOf(answer);
      const taken = value !== null && map !== undefined && of !== undefined && table.put(value, { map, map_rooms_version: of });
      console.debug(
        'roborock-dashboard-card: the room settings: %s',
        taken ? 'taken from the answer of a control' : 'those of a control are of another map or rooms; left',
      );
      return taken;
    },
    forget: table.forget,
    now() {
      const at = withheld ? null : table.now();
      return at && { ...at.value, ...at.of };
    },
  };
}

/** The codes that make the mode, whatever else is set: no water is Vacuum, suction off is Mop. */
export const NO_WATER = 200;
const SUCTION_OFF = 105;

/** What a start in Customize goes by, on a vacuum that takes one with settings of its own. */
export interface CustomStart {
  /** The version of the settings of the rooms that are shown; null while they are not known. */
  version: string | null;
  /** The settings of the zones; null while what they may be is not known. */
  zones: RoomValues | null;
  /** The cleaning order of the rooms, as far as it was read. */
  order: readonly number[];
}

/**
 * The settings in a mode: what it offers too stays, the rest gets its default. A code
 * that makes a mode is not taken into another one, but stays in the mode it was set in.
 */
const inMode = (values: RoomValues, to: RoomModeSettings): RoomValues => {
  const other = values.mode !== to.mode;
  const kept = to.settings.map(({ key, options, default: standard }) => {
    const value = values[key];
    const ofMode =
      other && (key === 'water' ? to.mode === 'vacuum' || value === NO_WATER : key === 'fan' && value === SUCTION_OFF);
    return [key, value !== null && !ofMode && options.includes(value) ? value : standard];
  });
  return { ...values, ...Object.fromEntries(kept), mode: to.mode };
};

/**
 * The settings of a room in another mode: what that mode offers too stays, the rest
 * gets its default. So does a code that makes a mode, also where the mode offers it
 * (a robot without Mop offers no water in all of them), as with the mode buttons:
 * else the room would stay in the mode it had.
 */
export function withMode(values: RoomValues, mode: string, modes: readonly RoomModeSettings[]): RoomValues {
  const to = modes.find((one) => one.mode === mode);
  return !to || mode === values.mode ? values : inMode(values, to);
}

/** The mode the zones begin in, as a room without settings does. */
const FIRST_MODE = 'vac_and_mop';
/** Nothing chosen: no mode offers any of it, so all of it gets the default. */
const NOTHING: RoomValues = { mode: null, fan: SUCTION_OFF, water: NO_WATER, route: null, passes: 0 };

/**
 * The settings of the zones, from those the user chose before, if any: what the robot
 * does not offer (any more) gets its default. Null while its modes are not known.
 */
export function zoneValues(chosen: RoomValues | undefined, modes: readonly RoomModeSettings[]): RoomValues | null {
  const of = (mode: string | null | undefined) => modes.find((one) => one.mode === mode);
  const to = of(chosen?.mode) ?? of(FIRST_MODE) ?? modes[0];
  return to ? inMode(chosen ?? NOTHING, to) : null;
}

/**
 * The mode that the codes mean, as the integration tells it (`get_app_mode`): Vac
 * followed by Mop is a sequence, which no code changes; 105 is suction off only where
 * the robot has Mop, else a gentle one. A mode the robot does not offer changes nothing.
 */
function modeOfCodes({ mode, fan, water }: RoomValues, modes: readonly RoomModeSettings[]): string | null {
  const has = (name: string) => modes.some((one) => one.mode === name);
  if (mode === 'vac_then_mop' || water === null) {
    return mode;
  }
  const meant = water === NO_WATER ? 'vacuum' : fan === SUCTION_OFF && has('mop') ? 'mop' : 'vac_and_mop';
  return has(meant) ? meant : mode;
}

/**
 * The settings of the zones after a choice. Their mode follows from the codes, as that
 * of a room does once the robot's table is read back: Vacuum with water is Vac & Mop.
 */
export function zoneChoice(
  values: RoomValues,
  key: SettingKey,
  option: string,
  modes: readonly RoomModeSettings[],
): RoomValues {
  const chosen = withValue(values, key, option, modes);
  return key === 'mode' ? chosen : zoneValues({ ...chosen, mode: modeOfCodes(chosen, modes) }, modes)!;
}

/** The rooms without settings of their own, but for those with a change on its way. */
export const unsetRooms = (rooms: readonly RoomRow[], changed: ReadonlyMap<number, RoomValues>): readonly RoomRow[] =>
  rooms.filter(({ id, own }) => !own && !changed.has(id));

/** The settings of a room after a choice; the same ones where its mode does not offer the option. */
export function withValue(
  values: RoomValues,
  key: SettingKey,
  option: string,
  modes: readonly RoomModeSettings[],
): RoomValues {
  if (key === 'mode') {
    return withMode(values, option, modes);
  }
  const row = modes.find((one) => one.mode === values.mode)?.settings.find((one) => one.key === key);
  return row?.options.some((code) => String(code) === option) ? { ...values, [key]: Number(option) } : values;
}

/**
 * The settings of a room in the shape of the vacuum's own, so that their rows, their
 * summary and their choice serve a room too: like there, a setting without a choice
 * in the mode has no row. Codes of no mode the card knows leave the mode alone to choose.
 */
export function asCleaning(values: RoomValues, modes: readonly RoomModeSettings[]): ShownCleaning {
  const settings = modes.find((one) => one.mode === values.mode)?.settings ?? [];
  const passes = settings.some(({ key, options }) => key === 'passes' && options.length > 0);
  return {
    mode: values.mode,
    mode_final: true,
    modes: modes.map((one) => one.mode),
    settings: settings
      .filter(({ options }) => options.length > 0)
      .map(({ key, options }) => ({ key, current: values[key], options })),
    passes_stored: passes,
    editable: true,
    rooms_take_passes: passes,
  };
}

/** The settings of one room in a change. */
export type RoomChange = RoomValues & { id: number };

/** The changed rooms as the option of a change that waits: by id, so that the same ones are the same text. */
export const roomsOption = (rooms: ReadonlyMap<number, RoomValues>): string =>
  JSON.stringify(
    [...rooms]
      .sort(([one], [other]) => one - other)
      .map(([id, { mode, fan, water, route, passes }]) => ({ id, mode, fan, water, route, passes })),
  );

/** The rooms of such an option. */
export const roomsOfOption = (option: string): RoomChange[] => JSON.parse(option) as RoomChange[];

/** Whether two rooms are set the same. */
export const sameRoom = (one: RoomValues, other: RoomValues): boolean =>
  roomsOption(new Map([[0, one]])) === roomsOption(new Map([[0, other]]));

/**
 * The settings of one room as a text, to tell a change made elsewhere by. Without the
 * passes where its mode offers none: the robot may keep another number than was sent.
 */
export function roomText(values: RoomValues, modes: readonly RoomModeSettings[]): string {
  const passes = modes.find((one) => one.mode === values.mode)?.settings.find((one) => one.key === 'passes');
  return roomsOption(new Map([[0, passes?.options.length === 0 ? { ...values, passes: 0 } : values]]));
}

/** Whether this user may delete the settings of all rooms, as the integration says; it judges each request itself. */
export const mayResetRooms = (live: Pick<LivePayload, 'can_reset_rooms'> | null): boolean => live?.can_reset_rooms !== false;

/** What a map and a version of its rooms are held against, in a change that waits. */
export const markOf = ({ map, map_rooms_version: version }: MapOf): string => `${map} ${version}`;

const ROOMS: MessageKey = 'settings.rooms';

/** The settings were changed elsewhere meanwhile; `suggested`: a suggestion is open, which stays. */
const changedText = (t: Translate, suggested: boolean): string => t(suggested ? 'suggest.changed' : 'settings.rooms_changed');

/** What a change of the rooms that was not sent says; `changed`: as they were set elsewhere meanwhile. */
export const roomsNotSent = (t: Translate, changed = false, suggested = false): string =>
  changed ? changedText(t, suggested) : notSentText(ROOMS, t);

/**
 * What the answer to a change of the rooms says, with the word for the log; null when they
 * are as asked. `suggested`: it was the Save of a suggestion.
 */
export function roomSettingsNotice(
  answer: ControlAnswer | ControlRejected,
  t: Translate,
  suggested = false,
): [string, string] | null {
  if (answer.code === 'rejected') {
    return [
      t(answer.error === 'connection_lost' ? 'settings.rooms_unconfirmed' : 'controls.failed_plain'),
      `rejected ${answer.error}`,
    ];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
      return [t('settings.rooms_unconfirmed'), 'timeout'];
    case 'failed':
      return [t('settings.rooms_failed'), 'failed'];
    case 'busy':
      return [t('settings.busy'), 'busy'];
    case 'unavailable':
      return [roomsNotSent(t), 'unavailable'];
    case 'refused': {
      const why = `refused ${answer.reason ?? ''}`.trim();
      switch (answer.reason) {
        case 'settings_changed':
          return [changedText(t, suggested), why];
        case 'robot_busy':
          return [t('controls.robot_busy'), why];
        case 'not_custom':
          return [t('settings.rooms_not_custom'), why];
        default:
          return [t('settings.not_changed', { setting: t(ROOMS) }), why];
      }
    }
    default:
      return [t('controls.failed_plain'), answer.code];
  }
}
