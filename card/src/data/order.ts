// The cleaning order of the rooms: read with `roborock_dashboard/clean_order`
// and edited on the map as a draft. An order belongs to one vacuum, one map and
// one version of its rooms, and an order that was not read is never one without
// rooms. Nothing is sent by a render, a push, a timer or a reconnect.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed } from './client';
import type { OrderCall } from './controls';
import type { Hass } from './hass';
import type { RoomGrid } from './map-rooms';
import type { CleanOrderAnswer } from './types';

export const CLEAN_ORDER = 'roborock_dashboard/clean_order';

/** The order without the room, so that the later ones move up, else with it at its end. */
export function toggled(order: readonly number[], id: number): number[] {
  return order.includes(id) ? order.filter((one) => one !== id) : [...order, id];
}

/**
 * The number of each room: its place among the chosen rooms, or among all of
 * them without a choice. A room without a place in the order has none.
 */
export function numbers(order: readonly number[], chosen: readonly number[] | null): Map<number, number> {
  const placed = chosen ? order.filter((id) => chosen.includes(id)) : order;
  return new Map(placed.map((id, index) => [id, index + 1]));
}

/** `unknown`: not asked, or not told now (`busy`); only `ready` says what the robot holds. */
export type OrderStatus = 'unknown' | 'reading' | 'ready' | 'failed';

export interface CleanOrder {
  status: OrderStatus;
  /** The stored order of the map shown; none while it is not known. */
  segments: readonly number[];
  /** Reads the order of the map shown; one request at a time for it. */
  read(): Promise<void>;
  /** The robot took this order: it is the stored one, and the editor closes. */
  stored(call: OrderCall): void;
  /** The order this save left is not known (it was not confirmed): the editor closes. */
  forget(call: OrderCall): void;
  /** The order under edit; null while the editor is closed. */
  draft: readonly number[] | null;
  /** Whether a tap on Order waits for its read. */
  opening: boolean;
  /**
   * Reads the stored order and opens the editor on that answer. False where the
   * robot did not give it; true otherwise, also where the editor was no longer
   * wanted by then.
   */
  open(): Promise<boolean>;
  set(draft: readonly number[]): void;
  cancel(): void;
}

export interface OrderInput {
  /** Whether Rooms is on screen, whose discs hold the numbers. */
  wanted: boolean;
  /** Whether the robot keeps an order. */
  supported: boolean;
  /** The grid of the map shown. */
  grid: RoomGrid | null;
  /** How often the connection was ready again. */
  epoch: number;
  /** Whether the editor may be open: the robot is free and Clean is offered. */
  allowed: boolean;
  /** The `map_rooms_version` of the live data. */
  version: string | null | undefined;
  /** The draft was dropped because the map or its rooms changed. */
  onMapChanged?: () => void;
  /** The panel and area shown: a tap on Order does not outlast a change of them. */
  place?: string;
}

interface Held {
  /** The vacuum, map and version it is of (`keyOf`); null for none. */
  key: string | null;
  epoch: number;
  status: OrderStatus;
  segments: readonly number[];
}

interface Draft {
  entityId: string;
  map: number;
  version: string;
  rooms: readonly number[];
}

const NO_ROOMS: readonly number[] = [];
const NOTHING: Held = { key: null, epoch: 0, status: 'unknown', segments: NO_ROOMS };

const keyOf = (entityId: string, map: number, version: string) => `${entityId} ${map} ${version}`;

/** Asks for the order; resolves to the answer, or to the code it was refused with. */
export function requestCleanOrder(hass: Hass, entityId: string): Promise<CleanOrderAnswer | { code: 'rejected' }> {
  return hass.callWS<CleanOrderAnswer>({ type: CLEAN_ORDER, entity_id: entityId }).then(
    (answer) => answer,
    (error: unknown) => {
      failed(CLEAN_ORDER, error);
      return { code: 'rejected' as const };
    },
  );
}

/**
 * The cleaning order of one vacuum: read once as Rooms comes on screen, once
 * more when the map or the version of its rooms changes while it shows, and on
 * every tap on Order. The draft lives here, so that a tab
 * switch keeps it; another vacuum, another map or version, and the editor no
 * longer being allowed drop it.
 */
export function useCleanOrder(hass: Hass, entityId: string, input: OrderInput): CleanOrder {
  const { wanted, supported, grid, epoch, allowed, version, place } = input;
  const key = grid ? keyOf(entityId, grid.payload.map, grid.payload.version) : null;
  const [held, setHeld] = useState<Held>(NOTHING);
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = held.key === key && held.epoch === epoch ? held : NOTHING;
  const latest = useRef({ hass, entityId, key, grid, held, current, input });
  latest.current = { hass, entityId, key, grid, held, current, input };
  // The newest read: an older one, or one overtaken by a save, changes nothing.
  const turn = useRef(0);
  const inFlight = useRef<{ mark: string; done: Promise<readonly number[] | null> } | null>(null);
  // The tap on Order that waits, each its own object, so that an earlier one does
  // not end the wait of a later one; the state says to the page that one waits.
  const opening = useRef<object | null>(null);
  const [waiting, setWaiting] = useState(false);
  const waitFor = (tap: object | null) => {
    opening.current = tap;
    setWaiting(tap !== null);
  };

  /** The stored order, or null where this read did not give it. */
  const ask = (): Promise<readonly number[] | null> => {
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
    const known = at.current.status === 'ready' ? at.current.segments : null;
    const mine = ++turn.current;
    setHeld((old) => ({
      key: asked,
      epoch: since,
      status: 'reading',
      segments: old.key === asked && old.epoch === since ? old.segments : NO_ROOMS,
    }));
    console.debug('roborock-dashboard-card: asking for the cleaning order');
    const done = requestCleanOrder(at.hass, at.entityId).then((answer) => {
      const now = latest.current;
      if (turn.current !== mine) {
        console.debug('roborock-dashboard-card: the cleaning order: an answer that was overtaken; dropped');
        return null;
      }
      inFlight.current = null;
      if (now.key !== asked || now.input.epoch !== since) {
        console.debug('roborock-dashboard-card: the cleaning order came for another map or connection; dropped');
        setHeld(NOTHING);
        return null;
      }
      // The integration may know newer rooms than this grid: their order is not of these.
      const segments =
        answer.code === 'ok' && answer.map === map && answer.map_rooms_version === of ? (answer.segments ?? null) : null;
      if (segments) {
        console.debug('roborock-dashboard-card: the cleaning order: read (%s room(s))', segments.length);
      } else {
        console.debug(
          'roborock-dashboard-card: the cleaning order: not read (%s)',
          answer.code === 'ok' ? 'another map or rooms' : answer.code,
        );
      }
      // `busy` says nothing new: what was known of this map still holds. It and
      // another map say nothing where nothing was.
      const kept = segments ?? (answer.code === 'busy' ? known : null);
      setHeld({
        key: asked,
        epoch: since,
        status: kept ? 'ready' : answer.code === 'busy' || answer.code === 'ok' ? 'unknown' : 'failed',
        segments: kept ?? NO_ROOMS,
      });
      return segments;
    });
    inFlight.current = { mark, done };
    return done;
  };

  // The map last read for while Rooms showed; a grid that is read again is no new one.
  const seen = useRef<{ on: boolean; key: string | null }>({ on: false, key: null });
  useEffect(() => {
    if (!wanted || !supported) {
      seen.current.on = false;
      return;
    }
    if (key === null) {
      return;
    }
    if (!seen.current.on || seen.current.key !== key) {
      void ask();
    }
    seen.current = { on: true, key };
  }, [wanted, supported, key]);

  // Why the draft no longer holds: it is not shown in that render already.
  const gone = !draft
    ? null
    : draft.entityId !== entityId
      ? 'another vacuum'
      : !allowed
        ? 'the robot is not free'
        : version !== draft.version || (key !== null && key !== keyOf(entityId, draft.map, draft.version))
          ? 'another map or rooms'
          : null;
  useEffect(() => {
    if (gone) {
      console.debug('roborock-dashboard-card: cleaning order: the editor closed; %s', gone);
      setDraft(null);
      if (gone === 'another map or rooms') {
        latest.current.input.onMapChanged?.();
      }
    }
  }, [gone]);
  // A tap on Order holds only where it was made: not once the editor is not
  // allowed, nor after another area, panel, version of the rooms or connection
  // (whose answer may never come), also when the user comes back.
  useEffect(() => {
    if (!allowed) {
      waitFor(null);
    }
  }, [allowed]);
  useEffect(() => waitFor(null), [place, version, epoch]);

  const close = () => {
    waitFor(null);
    setDraft(null);
  };

  /** Opens the editor, unless what the tap was on is gone by now. */
  const start = (tap: object, asked: string, map: number, of: string, rooms: readonly number[]) => {
    const now = latest.current;
    if (opening.current !== tap) {
      return;
    }
    waitFor(null);
    if (now.key !== asked || !now.input.allowed) {
      return;
    }
    console.debug('roborock-dashboard-card: cleaning order: the editor opened');
    setDraft({ entityId: now.entityId, map, version: of, rooms: [...rooms] });
  };

  return {
    status: current.status,
    segments: current.segments,
    read: () => ask().then(() => {}),
    stored(call) {
      const now = latest.current;
      close();
      // Of rooms that are gone: what is read, or being read, for the new ones stays.
      // By the order held, not by the grid shown, which may be away for a moment;
      // by the grid shown where none is held, as after a read a reconnect dropped.
      const of = keyOf(now.entityId, call.map, call.map_rooms_version);
      if ((now.held.key ?? now.key) !== of) {
        return;
      }
      turn.current += 1;
      inFlight.current = null;
      setHeld({ key: of, epoch: now.input.epoch, status: 'ready', segments: [...call.segments] });
    },
    forget(call) {
      const now = latest.current;
      close();
      if (now.held.key !== keyOf(now.entityId, call.map, call.map_rooms_version)) {
        return;
      }
      turn.current += 1;
      inFlight.current = null;
      setHeld(NOTHING);
    },
    draft: draft && !gone ? draft.rooms : null,
    opening: waiting,
    open() {
      const at = latest.current;
      if (!at.input.allowed || at.key === null || !at.grid) {
        return Promise.resolve(true);
      }
      const asked = at.key;
      const { map, version: of } = at.grid.payload;
      const tap = {};
      waitFor(tap);
      // Always read, also a known order: it may have been changed in the app since.
      return ask().then((segments) => {
        if (segments) {
          start(tap, asked, map, of, segments);
          return true;
        }
        const mine = opening.current === tap;
        if (mine) {
          waitFor(null);
        }
        // Said only where the map of the tap is still shown.
        return !(mine && latest.current.key === asked);
      });
    },
    set: (rooms) => setDraft((old) => old && { ...old, rooms }),
    cancel: close,
  };
}
