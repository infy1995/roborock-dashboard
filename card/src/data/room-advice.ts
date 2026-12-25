// The settings suggested for each room ("Choose automatically" of Room settings): asked
// with `roborock_dashboard/room_advice` on the user's tap only, and the draft that the user
// makes of the answer. Nothing here writes to the vacuum: Save sends the draft with
// `controls.chooseRooms` (data/controls.ts). The draft lives in memory only, by vacuum, map
// and version of its rooms.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SettingKey } from './controls';
import type { Hass } from './hass';
import { keyOf, requestOfMap } from './map-read';
import type { RoomGrid } from './map-rooms';
import { ROOM_KEYS, roomText, withValue, type RoomSettingsView } from './room-settings';
import type { AdviceGoal, AdvisedRoom, AdviceReason, RoomAdviceAnswer, RoomModeSettings, RoomRow, RoomValues } from './types';

export const ROOM_ADVICE = 'roborock_dashboard/room_advice';

export const GOALS: readonly AdviceGoal[] = ['quick', 'usual', 'thorough'];

/** One room of the draft. */
export interface DraftRoom {
  id: number;
  /** What the vacuum has for it now. */
  now: RoomRow;
  /** What Save gives it. */
  values: RoomValues;
  /** Why the suggestion is what it is, whatever became of the room since. */
  reasons: readonly AdviceReason[];
  kind: AdvisedRoom['kind'];
  floor: AdvisedRoom['floor'];
  /** Who decided its settings: `kept` is left as it is now, and not saved. */
  by: 'advice' | 'user' | 'kept';
  /** The settings that differ from now, only those its mode offers. */
  differs: ReadonlySet<SettingKey>;
}

export interface RoomAdvice {
  /** `failed`: the last tap brought none; it goes with the next tap. */
  state: 'closed' | 'asking' | 'open' | 'failed';
  goal: AdviceGoal;
  /** Every room of the map, by id; none while no draft is open. */
  rooms: readonly DraftRoom[];
  /** How long all rooms take with each goal, null where that is not known. */
  minutes: Readonly<Record<AdviceGoal, number | null>>;
  /** The goals that give every room what Usual gives it. */
  sameAsUsual: readonly AdviceGoal[];
  /** Whether the past cleans told nothing yet. */
  basic: boolean;
  /** What Save sends: the rooms that change, also those without settings of their own until now. */
  changes: ReadonlyMap<number, RoomValues>;
  /** How many of them the vacuum has no place for; 0 where all fit. */
  tooMany: number;
  open(): void;
  setGoal(goal: AdviceGoal): void;
  change(id: number, key: SettingKey, option: string): void;
  keep(id: number, on: boolean): void;
  /** What `changes` holds goes to the vacuum: that the vacuum has it later is no news. */
  sent(): void;
  /** Closes the draft: the user's Cancel, or a save that the vacuum took. */
  close(): void;
}

export interface RoomAdviceInput {
  /** The grid of the map shown; null also for a moment while it is read again. */
  grid: RoomGrid | null;
  /** The `map_rooms_version` of the live data, if it is there. */
  version: string | null | undefined;
  /** How often the connection was ready again. */
  epoch: number;
  /** Whether the vacuum is in Customize with no clean open; null while that is not known. */
  allowed: boolean | null;
  /** The settings of the rooms were changed elsewhere while the draft was open. */
  onChanged(): void;
}

interface Choice {
  by: 'user' | 'kept';
  /** The user's own settings, also of a room that is kept since. */
  own?: RoomValues;
}

interface Draft {
  entityId: string;
  map: number;
  /** The version of the map's rooms. */
  of: string;
  goal: AdviceGoal;
  advised: readonly AdvisedRoom[];
  basic: boolean;
  choices: ReadonlyMap<number, Choice>;
  /** What the last Save sent. */
  sent: ReadonlyMap<number, RoomValues>;
  /** The settings of the rooms as last known, also while they are read again. */
  rows: readonly RoomRow[];
}

const NO_WATER = 200;
const STEP_MINUTES = 5;
const NO_MINUTES = { quick: null, usual: null, thorough: null } as const;

const offers = ({ mode }: RoomValues, key: SettingKey, modes: readonly RoomModeSettings[]): boolean =>
  key === 'mode' || !!modes.find((one) => one.mode === mode)?.settings.some((row) => row.key === key && row.options.length > 0);

/** Without water, in any mode. */
const isDry = ({ mode, water }: RoomValues) => mode === 'vacuum' || water === NO_WATER;

const sameSet = (one: RoomValues, other: RoomValues, modes: readonly RoomModeSettings[]) =>
  roomText(one, modes) === roomText(other, modes);

/**
 * How long the rooms take, to 5 minutes; null when one of them has no time: too few
 * cleans, more than two passes, or Vac followed by Mop, which goes over it twice.
 */
export function adviceMinutes(
  rooms: readonly Pick<DraftRoom, 'id' | 'values'>[],
  advised: readonly AdvisedRoom[],
): number | null {
  let seconds = 0;
  for (const { id, values } of rooms) {
    const times = advised.find((one) => one.id === id)?.seconds;
    const time = (values.water === NO_WATER ? times?.dry : times?.wet)?.[values.passes - 1];
    if (time === undefined || values.mode === null || values.mode === 'vac_then_mop') {
      return null;
    }
    seconds += time;
  }
  return Math.max(1, Math.round(seconds / 60 / STEP_MINUTES)) * STEP_MINUTES;
}

/** The rooms of a draft with a goal: the goal moves only those that the user left to the suggestion. */
function draftRooms(
  { advised, choices }: Draft,
  goal: AdviceGoal,
  rows: readonly RoomRow[],
  modes: readonly RoomModeSettings[],
): DraftRoom[] {
  return rows.map((now) => {
    const { id } = now;
    const room = advised.find((one) => one.id === id);
    const choice = choices.get(id);
    const { reasons, ...suggested } = room?.goals[goal] ?? { reasons: [], ...now };
    // One that the suggestion does not name stays as it is, and so does one that became dry
    // since: only the user gives such a room water.
    const by = choice?.by ?? (room && !(now.own && isDry(now) && !isDry(suggested)) ? 'advice' : 'kept');
    const values: RoomValues = by === 'kept' ? now : by === 'user' ? choice!.own! : suggested;
    return {
      id,
      now,
      values,
      reasons,
      kind: room?.kind ?? null,
      floor: room?.floor ?? null,
      by,
      differs: new Set(ROOM_KEYS.filter((key) => values[key] !== now[key] && offers(values, key, modes))),
    };
  });
}

/**
 * The suggestion for the rooms of one vacuum. `open` reads the settings of the rooms anew
 * (they may have been changed in the app since) and then asks for the suggestion, once. The draft goes with another vacuum, another
 * map or version of its rooms, another mode, and as a clean begins; settings that were
 * changed elsewhere change only what it is compared with, and `onChanged` hears of it.
 */
export function useRoomAdvice(
  hass: Hass,
  entityId: string,
  table: Pick<RoomSettingsView, 'version' | 'rooms' | 'modes' | 'freeRooms' | 'ask' | 'now'>,
  input: RoomAdviceInput,
): RoomAdvice {
  const { grid, version, epoch, allowed } = input;
  const key = grid ? keyOf(entityId, grid.payload.map, grid.payload.version) : null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asked, setAsked] = useState<'asking' | 'failed' | null>(null);
  // The tap that waits, each its own object: a later one, or what ends it, leaves it behind.
  const asking = useRef<object | null>(null);
  const latest = useRef({ hass, entityId, key, table, input });
  latest.current = { hass, entityId, key, table, input };

  // Why the draft holds no longer: it is not shown in that render already.
  const gone = !draft
    ? null
    : draft.entityId !== entityId
      ? 'another vacuum'
      : allowed === false
        ? 'another mode or a clean'
        : (!!version && version !== draft.of) || (key !== null && key !== keyOf(entityId, draft.map, draft.of))
          ? 'another map or rooms'
          : null;
  useEffect(() => {
    if (gone) {
      console.debug('roborock-dashboard-card: room suggestion: closed; %s', gone);
      setDraft(null);
    }
  }, [gone]);
  // A tap holds only where it was made, and so does what is said of it.
  useEffect(() => {
    asking.current = null;
    setAsked(null);
  }, [entityId, version, epoch, allowed === false]);

  const shown = draft && !gone ? draft : null;
  const { modes } = table;
  const rows = shown && table.rooms.length > 0 ? table.rooms : (shown?.rows ?? []);
  const rooms = shown ? draftRooms(shown, shown.goal, rows, modes) : [];
  useEffect(() => {
    if (!shown || rows === shown.rows) {
      return;
    }
    const before = new Map(draftRooms(shown, shown.goal, shown.rows, modes).map((room) => [room.id, room]));
    const changed = rows.filter((row) => {
      const was = before.get(row.id);
      const isRow = (values: RoomValues | undefined) => !!values && sameSet(values, row, modes);
      // What the draft wanted, or sent before the user changed it again, is no news: it is
      // most often its own save that this shows.
      return !(was?.now.own === row.own && isRow(was.now)) && !(row.own && (isRow(was?.values) || isRow(shown.sent.get(row.id))));
    }).length;
    // From the state as it is then: a tap may have changed the draft since this render.
    setDraft((old) => old && { ...old, rows });
    if (changed > 0) {
      console.debug('roborock-dashboard-card: room suggestion: %s room(s) changed meanwhile', changed);
      latest.current.input.onChanged();
    }
  }, [shown, rows]);

  const changes = new Map(
    rooms
      .filter(({ by, now, values }) => by !== 'kept' && (!now.own || !sameSet(values, now, modes)))
      .map(({ id, values: { mode, fan, water, route, passes } }) => [id, { mode, fan, water, route, passes }]),
  );
  const added = rooms.filter(({ id, now }) => changes.has(id) && !now.own).length;

  const start = async (tap: object) => {
    const at = latest.current;
    const holds = () => asking.current === tap;
    const ask = async () => {
      await at.table.ask();
      if (!holds()) {
        return null;
      }
      const answer = await requestOfMap<RoomAdviceAnswer>(at.hass, at.entityId, ROOM_ADVICE);
      if (!holds()) {
        console.debug('roborock-dashboard-card: room suggestion: an answer for another moment; dropped');
        return null;
      }
      const now = latest.current.table.now();
      const why =
        answer.code !== 'ok'
          ? answer.code
          : !now || answer.map !== now.map || answer.map_rooms_version !== now.map_rooms_version
            ? 'another map or rooms'
            : answer.settings_version !== now.version
              ? 'other settings of the rooms'
              : null;
      return { answer: answer as RoomAdviceAnswer, now: now!, why };
    };
    let got = await ask();
    if (got?.why === 'other settings of the rooms') {
      // They changed between the two reads.
      console.debug('roborock-dashboard-card: room suggestion: %s; asked once more', got.why);
      got = await ask();
    }
    if (!got) {
      return;
    }
    asking.current = null;
    const { answer, now, why } = got;
    if (why !== null) {
      console.debug('roborock-dashboard-card: room suggestion: none (%s)', why);
      setAsked('failed');
      return;
    }
    const advised = answer.rooms!;
    console.debug('roborock-dashboard-card: room suggestion: opened (%s room(s))', advised.length);
    setAsked(null);
    setDraft({
      entityId: at.entityId,
      map: now.map,
      of: now.map_rooms_version,
      goal: 'usual',
      advised,
      basic: Object.keys(answer.usual!).length === 0 && advised.every(({ seconds }) => !seconds.dry && !seconds.wet),
      choices: new Map(),
      sent: new Map(),
      rows: now.rooms,
    });
  };
  const choose = (id: number, choice: Choice | null) =>
    setDraft((old) => {
      if (!old) {
        return old;
      }
      const choices = new Map(old.choices);
      if (choice) {
        choices.set(id, choice);
      } else {
        choices.delete(id);
      }
      return { ...old, choices };
    });

  return {
    state: shown ? 'open' : (asked ?? 'closed'),
    goal: shown?.goal ?? 'usual',
    rooms,
    minutes: shown
      ? (Object.fromEntries(
          GOALS.map((goal) => [goal, adviceMinutes(draftRooms(shown, goal, rows, modes), shown.advised)]),
        ) as Record<AdviceGoal, number | null>)
      : NO_MINUTES,
    sameAsUsual: shown
      ? GOALS.filter((goal) => goal !== 'usual' && shown.advised.every(({ goals }) => sameSet(goals[goal], goals.usual, modes)))
      : [],
    basic: shown?.basic ?? false,
    changes,
    tooMany: table.freeRooms === null ? 0 : Math.max(0, added - table.freeRooms),
    open() {
      if (asking.current || latest.current.input.allowed !== true || latest.current.key === null) {
        return;
      }
      const tap = {};
      asking.current = tap;
      setAsked('asking');
      void start(tap);
    },
    setGoal: (goal) => setDraft((old) => old && { ...old, goal }),
    change(id, setting, option) {
      const room = rooms.find((one) => one.id === id);
      if (!room) {
        return;
      }
      const own = withValue(room.values, setting, option, modes);
      if (!sameSet(own, room.values, modes)) {
        choose(id, { by: 'user', own });
      }
    },
    keep(id, on) {
      const own = shown?.choices.get(id)?.own;
      choose(id, on ? { by: 'kept', own } : own ? { by: 'user', own } : null);
    },
    sent: () => setDraft((old) => old && { ...old, sent: changes }),
    close: () => setDraft(null),
  };
}
