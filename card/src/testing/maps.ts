// Made-up maps for the tests of the drawing of the map, drawn as text with the top row
// first. No real map is ever used.
import { deflateSync } from 'node:zlib';
import type { Drawing } from '../data/map-drawing';
import type { MapDrawingPayload } from '../data/types';

/** What a letter is: its room and its kind. `a` to `h` are the floor of rooms 1 to 8, `A` to `H` what the laser saw in them. */
function cellOfLetter(letter: string): number {
  const other = { '.': 0, '#': 1, '?': 2, ':': 3, '_': 4 }[letter];
  if (other !== undefined) {
    return other;
  }
  const floor = 'abcdefgh'.indexOf(letter);
  const room = floor >= 0 ? floor : 'ABCDEFGH'.indexOf(letter);
  return ((room + 1) << 3) | (floor >= 0 ? 7 : 2);
}

/** Packs bytes as the integration does. */
export const packed = (bytes: Uint8Array | readonly number[]): string => deflateSync(Uint8Array.from(bytes)).toString('base64');

/** The steps of a route as the integration sends them. */
export function packedRoute(points: readonly (readonly [number, number])[]): string {
  const out: number[] = [];
  points.forEach(([x, y], index) => {
    const [beforeX, beforeY] = index > 0 ? points[index - 1] : [0, 0];
    for (const step of [x - beforeX, y - beforeY]) {
      let number = step >= 0 ? step * 2 : -step * 2 - 1;
      while (number > 127) {
        out.push((number & 127) | 128);
        number >>= 7;
      }
      out.push(number);
    }
  });
  return packed(out);
}

/** A row written once for each time it repeats. */
export const rows = (...parts: readonly (readonly [string, number])[]): string[] =>
  parts.flatMap(([row, times]) => new Array<string>(times).fill(row));

/** The answer with this map, at `left` 200 and `top` 100, and nothing else on it. */
export function payloadOf(picture: readonly string[], more: Partial<MapDrawingPayload> = {}): MapDrawingPayload {
  const [width, height] = [picture[0].length, picture.length];
  return {
    code: 'ok',
    version: 'd1',
    map: 0,
    held: false,
    map_rooms_version: 'r1',
    top: 100,
    left: 200,
    width,
    height,
    cells: packed([...picture.join('')].map(cellOfLetter)),
    labels: [],
    frame: { a: width * 50, b: 0, c: 10_000, d: 0, e: -height * 50, f: (100 + height) * 50 - 50 },
    robot: null,
    dock: null,
    route: null,
    limits: null,
    floors: null,
    carpets: null,
    furniture: null,
    dirty: null,
    pins: [],
    task_rooms: null,
    task_zones: null,
    target: null,
    ...more,
  };
}

/** The same map unpacked; `route` in mm with the flag of each point, `carpet` the map again with an `x` on each cell of a carpet. */
export function drawingOf(
  picture: readonly string[],
  more: Partial<MapDrawingPayload> = {},
  route: { points: readonly (readonly [number, number])[]; flags?: readonly number[] } | null = null,
  carpet: readonly string[] | null = null,
): Drawing {
  const cells = Uint8Array.from(picture.join(''), cellOfLetter);
  const payload = payloadOf(picture, more);
  const [kinds, rooms] = [cells.map((cell) => cell & 7), cells.map((cell) => cell >> 3)];
  const { map, map_rooms_version: version, width, height, labels, frame } = payload;
  return {
    payload,
    kinds,
    rooms,
    route: route && Int32Array.from(route.points.flat()),
    flags: route?.flags ? Uint8Array.from(route.flags) : null,
    grid: version === null ? null : { payload: { map, version, width, height, labels, frame }, cells: rooms.map((room, at) => (kinds[at] === 7 ? room : 0)) },
    carpetCells: carpet && Uint8Array.from(carpet.join(''), (letter) => Number(letter === 'x')),
  };
}
