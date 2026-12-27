// The whole current map for the card to draw (`roborock_dashboard/map_drawing`): asked
// when the live payload names another version of it, never pushed, and unpacked once for
// each version. One entry for each vacuum holds the last drawing for as long as the card
// lives, so that a map that is read again, or not there for a moment, stays as it was.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed, CONNECTION_LOST } from './client';
import type { Hass } from './hass';
import { MAX_ASKS, type MapRoomsState, type RoomGrid } from './map-rooms';
import type { MapDrawingAnswer, MapDrawingPayload, NamedDrawing } from './types';

export const MAP_DRAWING = 'roborock_dashboard/map_drawing';

/** The size of a cell of the grid, in mm. */
export const CELL_MM = 50;
/** What a cell is (`Drawing.kinds`); 0 is outside. */
export const KIND = { wall: 1, seen: 2, scan: 3, inside: 4, floor: 7 } as const;
/** The bits of a cell that hold its kind; the room stands above them. */
const KIND_BITS = 3;
const KIND_MASK = 7;

/** A map as it was told, unpacked. */
export interface Drawing {
  payload: MapDrawingPayload;
  /** What each cell is, left to right, top to bottom (`KIND`). */
  kinds: Uint8Array;
  /** The room of each cell, also of one where the laser saw something inside it; 0 for none. */
  rooms: Uint8Array;
  /** The points of the route in mm: x, y, x, y and so on. */
  route: Int32Array | null;
  /** The robot's flag of each point. */
  flags: Uint8Array | null;
  /** The rooms by their floor, as `map_rooms` gives them; null without a `map_rooms_version`. */
  grid: RoomGrid | null;
  /** 1 for each cell with a carpet; null where the map tells none by its cells. */
  carpetCells: Uint8Array | null;
}

export type DrawingState =
  /** Not on screen: nothing is asked. */
  | { status: 'off'; last: Drawing | null }
  /** Asked, or not known now; `last` is to stay on screen meanwhile. */
  | { status: 'waiting'; last: Drawing | null }
  | { status: 'ready'; drawing: Drawing }
  /** There is surely nothing to draw: core's picture takes its place. */
  | { status: 'none'; reason: string; /** The rooms of the last drawing, of the live map and this connection. */ grid?: RoomGrid };

/** The bytes of a packed text (base64 of zlib); rejects for a damaged one. */
async function unpack(packed: string): Promise<Uint8Array> {
  const bytes = Uint8Array.from(atob(packed), (letter) => letter.charCodeAt(0));
  const stream = new DecompressionStream('deflate');
  const writer = stream.writable.getWriter();
  // What is wrong with the bytes is told where they are read, below.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

const isInt32 = (value: number) => (value | 0) === value;

/** The points of a route out of its steps; throws where they do not add up to points. */
function pointsOf(bytes: Uint8Array): Int32Array {
  const steps: number[] = [];
  let [value, shift] = [0, 0];
  for (const byte of bytes) {
    // A step has five bytes at most.
    if (shift > 28) {
      throw new Error('step');
    }
    value += (byte & 0x7f) * 2 ** shift;
    if (byte & 0x80) {
      shift += 7;
    } else {
      // The sign stands in the lowest bit: 0, -1, 1, -2 are 0, 1, 2, 3.
      steps.push(value % 2 === 0 ? value / 2 : -(value + 1) / 2);
      [value, shift] = [0, 0];
    }
  }
  if (shift > 0 || steps.length % 2 !== 0) {
    throw new Error('steps');
  }
  // Each is a step from the point before; x and y take turns.
  for (let at = 2; at < steps.length; at += 1) {
    steps[at] += steps[at - 2];
  }
  if (!steps.every(isInt32)) {
    throw new Error('bounds');
  }
  return Int32Array.from(steps);
}

/** The rooms of a drawing as `map_rooms` gives them: the same cells, names and frame. */
function gridOfDrawing({ map, map_rooms_version: version, width, height, labels, frame }: MapDrawingPayload, kinds: Uint8Array, rooms: Uint8Array): RoomGrid | null {
  if (version === null) {
    return null;
  }
  return {
    payload: { map, version, width, height, labels, frame },
    cells: rooms.map((room, at) => (kinds[at] === KIND.floor ? room : 0)),
  };
}

/** The parts of an answer that are compared by the object as they are drawn (`alike` of ui/map-drawing.tsx). */
const KEPT = ['floors', 'carpets', 'furniture', 'dirty'] as const;

/** The answer with the parts of the one before it that are equal: every answer of the integration is made of new objects. */
function withKept(payload: MapDrawingPayload, before: MapDrawingPayload | undefined): MapDrawingPayload {
  const same = before ? KEPT.filter((part) => JSON.stringify(before[part]) === JSON.stringify(payload[part])) : [];
  return same.length > 0 ? { ...payload, ...Object.fromEntries(same.map((part) => [part, before![part]])) } : payload;
}

/**
 * The drawing of an answer; null for a damaged one. What did not change since `last` is
 * not unpacked again and stays the same object: the cells, the route, the rooms while
 * the map and the version of its rooms are the same, and the floors, the carpets, the
 * furniture and the dirty places.
 */
export async function decodeDrawing(payload: MapDrawingPayload, last: Drawing | null = null): Promise<Drawing | null> {
  const { width, height, route: way } = payload;
  const before = last?.payload;
  try {
    let kinds: Uint8Array;
    let rooms: Uint8Array;
    if (last && before?.cells === payload.cells && last.kinds.length === width * height) {
      ({ kinds, rooms } = last);
    } else {
      const cells = await unpack(payload.cells);
      if (!(width >= 1 && height >= 1) || cells.length !== width * height) {
        return null;
      }
      kinds = cells.map((cell) => cell & KIND_MASK);
      rooms = cells.map((cell) => cell >> KIND_BITS);
    }
    const route = !way ? null : before?.route?.points === way.points ? last!.route! : pointsOf(await unpack(way.points));
    const flags = !way?.flags ? null : before?.route?.flags === way.flags ? last!.flags! : await unpack(way.flags);
    if (flags && flags.length * 2 !== route!.length) {
      return null;
    }
    const carpet = payload.carpets?.cells ?? null;
    const carpetCells = carpet === null ? null : before?.carpets?.cells === carpet ? last!.carpetCells! : await unpack(carpet);
    if (carpetCells && carpetCells.length !== width * height) {
      return null;
    }
    const sameRooms = last?.grid && before?.map === payload.map && before.map_rooms_version === payload.map_rooms_version;
    const grid = sameRooms ? last!.grid : gridOfDrawing(payload, kinds, rooms);
    return { payload: withKept(payload, before), kinds, rooms, route, flags, grid, carpetCells };
  } catch {
    // The caller logs that it is damaged.
    return null;
  }
}

/**
 * The place of a point of the robot's map (mm) on the grid, in cells from its top left
 * corner. The only place that sets a point of the drawing. `frame` is one row off on
 * purpose: core's picture, and all that is placed on it, has its points one row higher.
 */
export function cellOf(
  { left, top, height }: Pick<MapDrawingPayload, 'left' | 'top' | 'width' | 'height'>,
  x: number,
  y: number,
): [number, number] {
  return [x / CELL_MM - left, top + height - y / CELL_MM];
}

/**
 * The rooms of the map by its drawing, for what works on `MapRoomsState`: known while the
 * last drawing has those of the live `version`, else being read, never "no rooms". Where
 * there is no drawing any more those of the last one count while they are of that `version`,
 * else null: `map_rooms` is to be asked.
 */
export function mapRoomsOf(state: DrawingState, version: string | null | undefined): MapRoomsState | null {
  if (state.status === 'none') {
    return version && state.grid?.payload.version === version ? { status: 'ready', grid: state.grid } : null;
  }
  if (!version) {
    return { status: 'none' };
  }
  const grid = (state.status === 'ready' ? state.drawing : state.last)?.grid;
  return grid?.payload.version === version ? { status: 'ready', grid } : { status: 'loading' };
}

/** What was asked for one version of the live payload. */
interface Ask {
  /** The connection and what the live payload named. */
  key: string;
  /** How often it was sent, and how often answered. */
  sent: number;
  answered: number;
  /** The live payload the last request went with. */
  live: object | null;
  result: 'ok' | { reason: string; /** Worth another try with a later live payload. */ again: boolean } | null;
}

/** All the card holds of the map of one vacuum. */
interface Entry {
  last: Drawing | null;
  /** Why none came last, over which connection, until a drawing comes: a newer version is no reason to wait again. */
  refused: { epoch: number; reason: string } | null;
  /** The connection that drawing came over. */
  epoch: number;
  /** The same without its rooms, once that connection is gone. */
  adrift: Drawing | null;
  ask: Ask | null;
  /** The number of the newest request, and of the newest one that brought a map. */
  asked: number;
  arrived: number;
  /** The request without an answer yet: on one connection there is one at a time. */
  flying: { number: number; epoch: number } | null;
  /** The answers are unpacked one after another, each knowing what the one before it brought. */
  work: Promise<void>;
}

const newEntry = (): Entry => ({ last: null, refused: null, epoch: 0, adrift: null, ask: null, asked: 0, arrived: 0, flying: null, work: Promise.resolve() });

/** Whether the browser can unpack an answer, and style the names on the drawing, whose rules need `:has()`. */
export const canDraw = () => typeof DecompressionStream === 'function' && (globalThis.CSS?.supports?.('selector(:has(*))') ?? true);

const say = (text: string, ...more: unknown[]) => console.debug(`roborock-dashboard-card: the drawing of the map: ${text}`, ...more);

/**
 * The drawing of the current map of a vacuum. `named` is `map_drawing` of the live
 * payload: undefined in an older integration, null where it has no drawing to give. Asked
 * once for each version, vacuum and connection (`epoch`) while `on`, one at a time: what is
 * named by the time of an answer is asked after it. Without a version it is asked too, as
 * the answer says why there is none.
 *
 * The last drawing stays (`waiting`) until an answer, not a missing one, says that there
 * is none; that of another map or vacuum never shows. As the integration comes up again
 * it may not know the vacuum yet, or tell no map while `live` still names one: that is
 * asked again with a later live payload, `MAX_ASKS` times in all. Meanwhile the last
 * drawing stays, and without one core's picture comes at once, as a vacuum that rests may
 * push nothing more.
 *
 * After such an answer the versions named later are each asked for once too, but it stays
 * `none` until one brings a drawing, or the connection changes: else the map and the choice
 * on it would come and go at every version.
 */
export function useMapDrawing(
  hass: Hass,
  entityId: string,
  named: NamedDrawing | null | undefined,
  on: boolean,
  epoch: number,
  live: object | null,
): DrawingState {
  const entries = useRef(new Map<string, Entry>());
  const [, setDrawn] = useState(0);
  const latest = useRef({ hass, live, epoch });
  latest.current = { hass, live, epoch };
  let entry = entries.current.get(entityId);
  if (!entry) {
    entry = newEntry();
    entries.current.set(entityId, entry);
  }
  const held = entry;
  const key = `${epoch} ${named ? `${named.map} ${named.version}` : 'none'}`;
  const asking = on && named !== undefined && canDraw();

  const send = (ask: Ask) => {
    const { hass: with_, live: sentWith, epoch: over } = latest.current;
    const number = (held.asked += 1);
    ask.sent += 1;
    held.flying = { number, epoch: over };
    ask.live = sentWith;
    /** An answer without a map; what an older question got is not looked at any more. */
    const nothing = (reason: string, again: boolean) => {
      ask.answered += 1;
      ask.result = { reason, again };
      say('none (%s)', reason);
    };
    const unpackIt = async (payload: MapDrawingPayload) => {
      if (number < held.arrived) {
        say('an older one came late; dropped');
        return;
      }
      const drawing = held.last?.payload.version === payload.version ? held.last : await decodeDrawing(payload, held.last);
      if (!drawing) {
        nothing('damaged', false);
        return;
      }
      if (drawing !== held.last) {
        say('%s cells, %s points', drawing.kinds.length, (drawing.route?.length ?? 0) / 2);
      }
      held.last = drawing;
      held.adrift = null;
      held.epoch = over;
      held.refused = null;
      ask.answered += 1;
      ask.result = 'ok';
    };
    say('asking for it');
    void with_
      .callWS<MapDrawingAnswer>({ type: MAP_DRAWING, entity_id: entityId })
      .then(
        (answer) => {
          if (answer?.code === 'ok') {
            held.arrived = Math.max(held.arrived, number);
            held.work = held.work.then(() => unpackIt(answer));
            return held.work;
          }
          return answer?.code === 'none' ? nothing(answer.reason, named !== null) : nothing('damaged', false);
        },
        (error: unknown) => {
          const code = failed(MAP_DRAWING, error);
          // The next connection asks again.
          if (code !== CONNECTION_LOST) {
            nothing(code, code === 'not_found');
          }
        },
      )
      .then(() => {
        if (held.flying?.number === number) {
          held.flying = null;
        }
        setDrawn((count) => count + 1);
      });
  };

  const known = held.epoch === epoch && !!named && held.last?.payload.version === named.version;
  // One that is never answered on a connection that lives holds back all later versions
  // until the next connection: accepted, as Home Assistant answers every command.
  const busy = held.flying?.epoch === epoch;
  // Also as another drawing comes: a late one of an older version may take the place of the named one.
  useEffect(() => {
    if (known && held.ask?.key !== key) {
      // What was answered to an older question does not count once this one is over.
      held.ask = null;
    }
    if (asking && !known && !busy && held.ask?.key !== key) {
      held.ask = { key, sent: 0, answered: 0, live: null, result: null };
      send(held.ask);
    }
  }, [asking, known, busy, held, key]);
  const ask = held.ask?.key === key ? held.ask : null;
  const told = ask?.result ?? null;
  const again = asking && !!ask && ask.sent === ask.answered && ask.sent < MAX_ASKS && told !== null && told !== 'ok' && told.again;
  useEffect(() => {
    if (again && live !== null && live !== ask!.live) {
      say('asked once more');
      send(ask!);
    }
  }, [again, live]);

  if (named === undefined && live !== null) {
    return { status: 'none', reason: 'not_offered' };
  }
  if (!canDraw()) {
    return { status: 'none', reason: 'old_browser' };
  }
  let last = held.last && (!named || held.last.payload.map === named.map) ? held.last : null;
  if (last && held.epoch !== epoch) {
    // What was chosen on its rooms ends with the connection, as over core's picture.
    held.adrift ??= { ...held.last!, grid: null };
    last = held.adrift;
  }
  // Without a map the fallback keeps its rooms in every tab too.
  if (told && told !== 'ok' && !(told.again && last && ask!.answered < MAX_ASKS)) {
    held.refused = { epoch, reason: told.reason };
  } else if (known) {
    held.refused = null;
  }
  if (held.refused?.epoch === epoch) {
    const grid = held.epoch === epoch ? last?.grid : null;
    return { status: 'none', reason: held.refused.reason, ...(named && grid && { grid }) };
  }
  if (!on) {
    const result = held.ask?.result;
    return !last && result && result !== 'ok' ? { status: 'none', reason: result.reason } : { status: 'off', last };
  }
  if (known || told === 'ok') {
    return { status: 'ready', drawing: held.last! };
  }
  return { status: 'waiting', last };
}
