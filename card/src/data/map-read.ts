// A value the robot keeps for the rooms of one map, such as their cleaning order
// (data/order.ts) or the settings of each room (data/room-settings.ts): read by a
// websocket command as the card shows it, never pushed. It belongs to one vacuum,
// one map, one version of its rooms and one connection, and one that was not read
// is never told as empty.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed } from './client';
import type { Hass } from './hass';
import type { RoomGrid } from './map-rooms';

/** `unknown`: not asked, or not told now; only `ready` says what the robot holds. */
export type ReadStatus = 'unknown' | 'reading' | 'ready' | 'failed';

/** The map and the version of its rooms that a value is of, named as the integration names them. */
export interface MapOf {
  map: number;
  map_rooms_version: string;
}

/** What each answer of such a read has; the map comes with `ok` only. */
type MapAnswer = { code: string } & Partial<MapOf>;

export interface MapReadInput<T, A extends MapAnswer> {
  /** What is read, for the log: "the cleaning order". */
  name: string;
  /** Whether it is on screen. */
  wanted: boolean;
  /** Whether the robot keeps it. */
  supported: boolean;
  /** The grid of the map shown. */
  grid: RoomGrid | null;
  /** How often the connection was ready again or replaced. */
  epoch: number;
  /** Whether a new connection reads once more while it is on screen; else only a tap does. */
  rereadOnReconnect: boolean;
  /** What is told where a read ended without a value but did not fail (`busy`, another map), and after `forget`. */
  unread: 'unknown' | 'failed';
  request(hass: Hass, entityId: string): Promise<A | { code: 'rejected' }>;
  /** The value of an answer `ok` for the map shown; null where it has none. */
  valueOf(answer: A): T | null;
  /** How many rooms the value names, for the log. */
  count(value: T): number;
}

export interface MapRead<T> {
  status: ReadStatus;
  /** The value of the map shown, also the known one while it is read again; null while it is not known. */
  value: T | null;
  /** Reads it, one request at a time for one map; null where this read did not give it. */
  ask(): Promise<T | null>;
  /**
   * Takes a value that came another way, over a read in flight. False, and
   * nothing changes, where it is not of the map held or shown.
   */
  put(value: T, of: MapOf): boolean;
  /** What the robot holds for this map is not known any more, whatever a read in flight says. */
  forget(of: MapOf): void;
  /** The value of the map shown at this moment, also before the render that shows it. */
  now(): { value: T; of: MapOf } | null;
}

interface Held<T> {
  /** The vacuum, map and version it is of (`keyOf`); null for none. */
  key: string | null;
  epoch: number;
  status: ReadStatus;
  value: T | null;
}

const NOTHING: Held<never> = { key: null, epoch: 0, status: 'unknown', value: null };

/** What tells the rooms of one vacuum, map and version from any other. */
export const keyOf = (entityId: string, map: number, version: string) => `${entityId} ${map} ${version}`;

/** Sends such a read; resolves to the answer, or to the code it was refused with. */
export function requestOfMap<A extends MapAnswer>(
  hass: Hass,
  entityId: string,
  type: string,
): Promise<A | { code: 'rejected' }> {
  return hass.callWS<A>({ type, entity_id: entityId }).then(
    (answer) => answer,
    (error: unknown) => {
      failed(type, error);
      return { code: 'rejected' as const };
    },
  );
}

/**
 * Reads a value of the rooms once as it comes on screen, once more when the map or
 * the version of its rooms changes while it shows (with `rereadOnReconnect` also
 * on a new connection), and on `ask`; never on a render, a push or a timer.
 */
export function useMapRead<T, A extends MapAnswer>(
  hass: Hass,
  entityId: string,
  input: MapReadInput<T, A>,
): MapRead<T> {
  const { name, wanted, supported, grid, epoch } = input;
  const key = grid ? keyOf(entityId, grid.payload.map, grid.payload.version) : null;
  // In a ref, so that an answer counts at once, before the render that shows it.
  const held = useRef<Held<T>>(NOTHING);
  const [, redraw] = useState(0);
  const hold = (next: Held<T>) => {
    held.current = next;
    redraw((count) => count + 1);
  };
  const latest = useRef({ hass, entityId, key, grid, input });
  latest.current = { hass, entityId, key, grid, input };
  /** What is held of the map and connection shown. */
  const current = (): Held<T> => {
    const at = latest.current;
    return held.current.key === at.key && held.current.epoch === at.input.epoch ? held.current : NOTHING;
  };
  // The newest read: an older one, or one overtaken by `put` or `forget`, changes nothing.
  const turn = useRef(0);
  const inFlight = useRef<{ mark: string; done: Promise<T | null> } | null>(null);
  // The map and connection last read for while it showed; a grid that is read again is no new one.
  const seen = useRef<{ on: boolean; key: string | null; epoch: number }>({ on: false, key: null, epoch });

  const ask = (): Promise<T | null> => {
    const at = latest.current;
    if (!at.input.supported || at.key === null || !at.grid) {
      return Promise.resolve(null);
    }
    const asked = at.key;
    const since = at.input.epoch;
    const mark = `${asked} ${since}`;
    if (inFlight.current?.mark === mark) {
      return inFlight.current.done;
    }
    const { map, version: of } = at.grid.payload;
    const before = current();
    const mine = ++turn.current;
    hold({ key: asked, epoch: since, status: 'reading', value: before.value });
    console.debug(`roborock-dashboard-card: asking for ${name}`);
    const done = at.input.request(at.hass, at.entityId).then((answer) => {
      const now = latest.current;
      if (turn.current !== mine) {
        console.debug(`roborock-dashboard-card: ${name}: an answer that was overtaken; dropped`);
        return null;
      }
      inFlight.current = null;
      if (now.key !== asked || now.input.epoch !== since) {
        console.debug(`roborock-dashboard-card: ${name} came for another map or connection; dropped`);
        hold(NOTHING);
        if (now.input.rereadOnReconnect) {
          // The grid may only be away for a moment: it is asked again as it comes back.
          seen.current.key = null;
        }
        return null;
      }
      // The integration may know newer rooms than this grid: their value is not of these.
      const value =
        answer.code === 'ok' && (answer as A).map === map && (answer as A).map_rooms_version === of
          ? now.input.valueOf(answer as A)
          : null;
      if (value !== null) {
        console.debug(`roborock-dashboard-card: ${name}: read (%s room(s))`, now.input.count(value));
      } else {
        console.debug(
          `roborock-dashboard-card: ${name}: not read (%s)`,
          answer.code === 'ok' ? 'another map or rooms' : answer.code,
        );
      }
      // `busy` says nothing new: what was known of this map still holds. It and
      // another map say nothing where nothing was.
      const kept = value ?? (answer.code === 'busy' && before.status === 'ready' ? before.value : null);
      hold({
        key: asked,
        epoch: since,
        status: kept !== null ? 'ready' : answer.code === 'busy' || answer.code === 'ok' ? now.input.unread : 'failed',
        value: kept,
      });
      return value;
    });
    inFlight.current = { mark, done };
    return done;
  };

  useEffect(() => {
    if (!wanted || !supported) {
      seen.current.on = false;
      return;
    }
    if (key === null) {
      return;
    }
    const before = seen.current;
    seen.current = { on: true, key, epoch };
    if (!before.on || before.key !== key || (latest.current.input.rereadOnReconnect && before.epoch !== epoch)) {
      void ask();
    }
  }, [wanted, supported, key, epoch]);

  const overtake = (next: Held<T>) => {
    turn.current += 1;
    inFlight.current = null;
    hold(next);
  };
  const shown = current();
  return {
    status: shown.status,
    value: shown.value,
    ask,
    put(value, of) {
      const at = latest.current;
      const mine = keyOf(at.entityId, of.map, of.map_rooms_version);
      // By the value held or the grid shown: the grid may be away for a moment, and
      // none is held after a read that a reconnect dropped. Of rooms that are gone:
      // what is read, or being read, for the new ones stays.
      if (mine !== held.current.key && mine !== at.key) {
        return false;
      }
      overtake({ key: mine, epoch: at.input.epoch, status: 'ready', value });
      return true;
    },
    forget(of) {
      const at = latest.current;
      const mine = keyOf(at.entityId, of.map, of.map_rooms_version);
      if (held.current.key === mine) {
        overtake({ key: mine, epoch: at.input.epoch, status: at.input.unread, value: null });
      }
    },
    now() {
      const { value } = current();
      const { grid: at } = latest.current;
      return value !== null && at ? { value, of: { map: at.payload.map, map_rooms_version: at.payload.version } } : null;
    },
  };
}
