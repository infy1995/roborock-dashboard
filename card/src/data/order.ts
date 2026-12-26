// The cleaning order of the rooms: read with `roborock_dashboard/clean_order`
// and edited on the map as a draft. An order belongs to one vacuum, one map and
// one version of its rooms, and an order that was not read is never one without
// rooms. Nothing is sent by a render, a push, a timer or a reconnect.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { OrderCall } from './controls';
import type { Hass } from './hass';
import { keyOf, requestOfMap, useMapRead, type ReadStatus } from './map-read';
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

export interface CleanOrder {
  status: ReadStatus;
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
  /** How often the connection was ready again or replaced. */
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

interface Draft {
  entityId: string;
  map: number;
  version: string;
  rooms: readonly number[];
}

const NO_ROOMS: readonly number[] = [];

/** Asks for the order; resolves to the answer, or to the code it was refused with. */
export const requestCleanOrder = (hass: Hass, entityId: string) =>
  requestOfMap<CleanOrderAnswer>(hass, entityId, CLEAN_ORDER);

/**
 * The cleaning order of one vacuum: read (data/map-read.ts) once as Rooms comes on
 * screen, once more when the map or the version of its rooms changes while it
 * shows, not on a reconnect, and on every tap on Order. The draft lives here, so that a tab
 * switch keeps it; another vacuum, another map or version, and the editor no
 * longer being allowed drop it.
 */
export function useCleanOrder(hass: Hass, entityId: string, input: OrderInput): CleanOrder {
  const { wanted, supported, grid, epoch, allowed, version, place } = input;
  const key = grid ? keyOf(entityId, grid.payload.map, grid.payload.version) : null;
  const read = useMapRead<readonly number[], CleanOrderAnswer>(hass, entityId, {
    name: 'the cleaning order',
    wanted,
    supported,
    grid,
    epoch,
    rereadOnReconnect: false,
    unread: 'unknown',
    request: requestCleanOrder,
    valueOf: (answer) => answer.segments ?? null,
    count: (segments) => segments.length,
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const latest = useRef({ entityId, key, grid, input });
  latest.current = { entityId, key, grid, input };
  // The tap on Order that waits, each its own object, so that an earlier one does
  // not end the wait of a later one; the state says to the page that one waits.
  const opening = useRef<object | null>(null);
  const [waiting, setWaiting] = useState(false);
  const waitFor = (tap: object | null) => {
    opening.current = tap;
    setWaiting(tap !== null);
  };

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
    status: read.status,
    segments: read.value ?? NO_ROOMS,
    read: () => read.ask().then(() => {}),
    stored(call) {
      close();
      read.put([...call.segments], call);
    },
    forget(call) {
      close();
      read.forget(call);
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
      return read.ask().then((segments) => {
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
