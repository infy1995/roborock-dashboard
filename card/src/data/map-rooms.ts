// The rooms of the current map (`roborock_dashboard/map_rooms`): asked when the
// live payload's `map_rooms_version` changes, never pushed, and turned into the
// room of each spot of the picture.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed } from './client';
import type { CustomRoomsCall, RoomsCall } from './controls';
import { numbers } from './order';
import type { Hass } from './hass';
import type { CleaningPayload, MapRoomsPayload } from './types';

export const MAP_ROOMS = 'roborock_dashboard/map_rooms';

/** The letter of each room in `cells`: `a` is no room, `b` room 1, `c` room 2 and so on. */
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEF';
const RUN = /([a-zA-Z])(\d*)/y;

/** The rooms of the current map, with the room of each cell. */
export interface RoomGrid {
  /** The packed cells only of an answer of `map_rooms`: the drawing (data/map-drawing.ts) packs them another way. */
  payload: Omit<MapRoomsPayload, 'cells'> & { cells?: string };
  /** The room of each cell, left to right, top to bottom; 0 is no room. */
  cells: Uint8Array;
}

/**
 * The room of each cell of `cells` (runs of a letter and its count); null where
 * they are no grid of this size: an unknown letter, or runs that do not add up
 * to its cells.
 */
export function decodeCells(cells: string, width: number, height: number): Uint8Array | null {
  const total = width * height;
  const out = new Uint8Array(total);
  let at = 0;
  RUN.lastIndex = 0;
  while (RUN.lastIndex < cells.length) {
    const match = RUN.exec(cells);
    const room = match ? LETTERS.indexOf(match[1]) : -1;
    if (!match || room < 0) {
      return null;
    }
    const count = match[2] === '' ? 1 : Number(match[2]);
    if (count < 1 || at + count > total) {
      return null;
    }
    out.fill(room, at, at + count);
    at += count;
  }
  return at === total ? out : null;
}

/** The grid of an answer; null for none, or for one that is no grid. */
export function gridOf(payload: MapRoomsPayload | null): RoomGrid | null {
  if (
    !payload ||
    typeof payload.cells !== 'string' ||
    !Array.isArray(payload.labels) ||
    !(payload.width >= 1 && payload.height >= 1)
  ) {
    return null;
  }
  const cells = decodeCells(payload.cells, payload.width, payload.height);
  return cells ? { payload, cells } : null;
}

/** The room at a spot of the picture, in fractions of it from its top left corner; null for none. */
export function roomAt(grid: RoomGrid, x: number, y: number): number | null {
  const { width, height } = grid.payload;
  if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) {
    return null;
  }
  const room = grid.cells[Math.floor(y * height) * width + Math.floor(x * width)];
  return room === 0 ? null : room;
}

/** The ids of the rooms the grid has. */
export function roomsOf(grid: RoomGrid): Set<number> {
  return new Set(grid.cells.filter((room) => room !== 0));
}

/** How far across the picture the middle of its rooms is, in fractions of it: the picture may have wide margins. Half without rooms. */
export function middleAcross(grid: RoomGrid): number {
  const { width } = grid.payload;
  let [left, right] = [width, 0];
  grid.cells.forEach((room, at) => {
    if (room !== 0) {
      left = Math.min(left, at % width);
      right = Math.max(right, (at % width) + 1);
    }
  });
  return right > left ? (left + right) / 2 / width : 0.5;
}

/** How many cells (5 cm by 5 cm) each room of the grid has. */
export function cellsOf(grid: RoomGrid): Map<number, number> {
  const counts = new Map<number, number>();
  for (const room of grid.cells) {
    if (room !== 0) {
      counts.set(room, (counts.get(room) ?? 0) + 1);
    }
  }
  return counts;
}

/** The grey that dims a room that is not chosen, and how much of it covers the room (of 255). */
const DIM: Pixel = [48, 48, 48, 210];

/** A pixel: red, green, blue and how much of it covers (of 255). */
export type Pixel = readonly [number, number, number, number];

/**
 * Paints the rooms of the grid, one pixel for each cell: RGBA, what `colourOf` gives of the
 * room (and of the cell, for a pattern), clear for null and where there is no room.
 */
export function paintRooms(
  cells: Uint8Array,
  colourOf: (room: number, index: number) => Pixel | null,
  into: Uint8ClampedArray,
): void {
  into.fill(0);
  cells.forEach((room, index) => {
    const colour = room === 0 ? null : colourOf(room, index);
    if (colour) {
      into.set(colour, index * 4);
    }
  });
}

/**
 * The pixels, one for each cell, that dim the rooms not chosen while some are:
 * RGBA, grey over such a room, clear elsewhere (no room, a chosen room). All
 * clear while none is chosen.
 */
export function dimMask(cells: Uint8Array, chosen: ReadonlySet<number>, into: Uint8ClampedArray): void {
  paintRooms(cells, (room) => (chosen.size === 0 || chosen.has(room) ? null : DIM), into);
}

/** The pixels that take the colour out of every room (a saturation blend), for a layer that gives them one of its own. */
export const greyMask = (cells: Uint8Array, into: Uint8ClampedArray): void => paintRooms(cells, () => DIM, into);

/**
 * The cells of the grid that the outside reaches without crossing the room: a
 * fill through the cells not of the room, by their four sides, from those on
 * the grid's edge. A cell not of the room that it does not reach is a hole in
 * the room (furniture, an obstacle), which its outline leaves out.
 */
function outsideOf(grid: RoomGrid, id: number): Uint8Array {
  const { width, height } = grid.payload;
  const reached = new Uint8Array(width * height);
  const queue: number[] = [];
  const reach = (x: number, y: number) => {
    const index = y * width + x;
    if (grid.cells[index] !== id && reached[index] === 0) {
      reached[index] = 1;
      queue.push(index);
    }
  };
  for (let x = 0; x < width; x++) {
    reach(x, 0);
    reach(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    reach(0, y);
    reach(width - 1, y);
  }
  for (let at = 0; at < queue.length; at++) {
    const x = queue[at] % width;
    const y = Math.floor(queue[at] / width);
    if (x > 0) reach(x - 1, y);
    if (x < width - 1) reach(x + 1, y);
    if (y > 0) reach(x, y - 1);
    if (y < height - 1) reach(x, y + 1);
  }
  return reached;
}

/**
 * The outer outline of a room on the grid as an SVG path in cells (the grid's
 * own units, top row first): every edge between the room, its holes counted
 * as part of it, and what the outside reaches, the edges of a row or a column
 * joined. A room in two parts has two outlines. Empty for a room without cells.
 */
export function roomOutline(grid: RoomGrid, id: number): string {
  const { width, height } = grid.payload;
  const outside = outsideOf(grid, id);
  const inside = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && outside[y * width + x] === 0;
  const parts: string[] = [];
  // The edges above each row (and below the last), then left of each column.
  for (let y = 0; y <= height; y++) {
    let from = -1;
    for (let x = 0; x <= width; x++) {
      const edge = x < width && inside(x, y) !== inside(x, y - 1);
      if (edge && from < 0) {
        from = x;
      } else if (!edge && from >= 0) {
        parts.push(`M${from} ${y}H${x}`);
        from = -1;
      }
    }
  }
  for (let x = 0; x <= width; x++) {
    let from = -1;
    for (let y = 0; y <= height; y++) {
      const edge = y < height && inside(x, y) !== inside(x - 1, y);
      if (edge && from < 0) {
        from = y;
      } else if (!edge && from >= 0) {
        parts.push(`M${x} ${from}V${y}`);
        from = -1;
      }
    }
  }
  return parts.join('');
}

/** The room of a running clean to ring, or why none is. */
export type RingRoom = { room: number } | { room: null; why: 'no room' | 'not one room of the name' | 'not of the clean' };

/**
 * The room the robot is in, among the rooms of the clean, from the name core's
 * sensor gives (it gives no number): the room whose name in `names` is that
 * name, only when exactly one room of the map has it (a room renamed since, or
 * two of one name, get none) and it is one of `task`.
 */
export function ringRoom(task: readonly number[], names: Record<string, string>, current: string | null): RingRoom {
  if (!current) {
    return { room: null, why: 'no room' };
  }
  const named = Object.keys(names).filter((id) => names[id] === current);
  if (named.length !== 1) {
    return { room: null, why: 'not one room of the name' };
  }
  const room = Number(named[0]);
  return task.includes(room) ? { room } : { room: null, why: 'not of the clean' };
}

/**
 * The control that cleans the chosen rooms of this grid: the map's flag, the
 * grid's version, the rooms as chosen (the order of the taps, which does not
 * count, as in the Roborock app) and the robot's live passes where its room
 * clean takes passes, else one; one in vac then mop.
 */
export function roomsCall(
  grid: RoomGrid,
  segments: readonly number[],
  cleaning: CleaningPayload | null | undefined,
): RoomsCall {
  const passes = cleaning?.settings.find((row) => row.key === 'passes')?.current ?? null;
  const repeat = cleaning?.rooms_take_passes && cleaning.mode !== 'vac_then_mop' && passes !== null ? passes : 1;
  return {
    action: 'rooms',
    map: grid.payload.map,
    map_rooms_version: grid.payload.version,
    segments: [...segments],
    repeat,
  };
}

/**
 * The same in Customize, each room with its own settings, of which `version` was
 * shown: the rooms with a number of the stored order first, by it, then the rest as
 * they were chosen, since the integration keeps this order.
 */
export function customRoomsCall(
  grid: RoomGrid,
  segments: readonly number[],
  version: string,
  order: readonly number[],
): CustomRoomsCall {
  const placed = [...numbers(order, segments).keys()];
  return {
    action: 'custom_rooms',
    map: grid.payload.map,
    map_rooms_version: grid.payload.version,
    settings_version: version,
    segments: [...placed, ...segments.filter((id) => !placed.includes(id))],
  };
}

export type MapRoomsState =
  /** No version of the rooms, or the controls are off: nothing is asked. */
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; grid: RoomGrid }
  /** The integration has no usable grid of the map (`null`, or one that is no grid). */
  | { status: 'unknown' }
  | { status: 'error'; code: string };

/** Asks for the rooms of the current map; resolves to them, null, or the code it was refused with. */
export function requestMapRooms(
  hass: Hass,
  entityId: string,
): Promise<MapRoomsPayload | null | { code: string }> {
  return hass.callWS<MapRoomsPayload | null>({ type: MAP_ROOMS, entity_id: entityId }).then(
    (payload) => payload,
    (error: unknown) => ({ code: failed(MAP_ROOMS, error) }),
  );
}

/** How often the rooms of one version are asked for: a reload can answer that there is no vacuum, then no rooms, then them. */
export const MAX_ASKS = 3;

/**
 * The rooms of the current map. Asked once for each `version` of the live
 * payload, vacuum and connection (`epoch`), while `on`; never pushed. An answer
 * for a version that is no longer the current one is dropped.
 *
 * After a reload of the integration the version held is still that of before: it may
 * answer that it knows no rooms, or not the vacuum yet, and then name the same version
 * again. So the card asks again when a `live` payload later than the one the request went
 * with still has the version, at most `MAX_ASKS` times in all: the first push after the
 * reload can still be that of before.
 */
export function useMapRooms(
  hass: Hass,
  entityId: string,
  version: string | null | undefined,
  on: boolean,
  epoch = 0,
  live: object | null = null,
): MapRoomsState {
  const latest = useRef({ hass, live });
  latest.current = { hass, live };
  const key = on && version ? `${entityId} ${version} ${epoch}` : null;
  /** `early`: no rooms were told, to a request that went with this live payload. */
  const [state, setState] = useState<{ key: string | null; value: MapRoomsState; early?: { live: object | null } }>({
    key: null,
    value: { status: 'none' },
  });
  const [attempt, setAttempt] = useState(0);
  const asks = useRef(0);
  useEffect(() => {
    asks.current = 0;
    // An answer from before the controls went off and on again asks for nothing more.
    setState((last) => (last.early ? { key: last.key, value: last.value } : last));
  }, [key]);
  useEffect(() => {
    if (key === null) {
      return;
    }
    let current = true;
    asks.current += 1;
    // Of the request, not of the answer: a push may come before the answer, or with it.
    const { hass: asked, live: sentWith } = latest.current;
    console.debug('roborock-dashboard-card: asking for the rooms of the map');
    void requestMapRooms(asked, entityId).then((answer) => {
      if (!current) {
        console.debug('roborock-dashboard-card: the rooms of the map came for an older map; dropped');
        return;
      }
      let value: MapRoomsState;
      if (answer !== null && 'code' in answer) {
        value = { status: 'error', code: answer.code };
        console.debug('roborock-dashboard-card: the rooms of the map: failed (%s)', answer.code);
      } else {
        const grid = gridOf(answer);
        value = grid ? { status: 'ready', grid } : { status: 'unknown' };
        console.debug(
          'roborock-dashboard-card: the rooms of the map: %s',
          grid ? `${roomsOf(grid).size} rooms` : answer === null ? 'none' : 'not a grid',
        );
      }
      const early = value.status === 'error' ? value.code === 'not_found' : answer === null;
      setState({ key, value, ...(early && { early: { live: sentWith } }) });
    });
    return () => {
      current = false;
    };
  }, [key, attempt]);
  const early = state.key === key ? state.early : undefined;
  useEffect(() => {
    if (key !== null && early && live !== null && live !== early.live && asks.current < MAX_ASKS) {
      console.debug('roborock-dashboard-card: the rooms of the map: asked once more, the live data still names them');
      // Nothing more until this request is answered.
      setState((last) => ({ key: last.key, value: last.value }));
      setAttempt((count) => count + 1);
    }
  }, [key, early, live]);
  if (key === null) {
    return { status: 'none' };
  }
  return state.key === key ? state.value : { status: 'loading' };
}
