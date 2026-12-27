// Made-up houses on a grid, straight or turned, and how well their outlines fit them, for
// the tests of map/outline.ts.
import type { Drawing } from '../data/map-drawing';
import type { Outline, Point } from '../map/outline';
import { drawingOf } from './maps';

/** A room of a house in cells: from its upper left corner to its lower right one, without its walls. */
export type Rect = readonly [number, number, number, number];

/** 12 m x 8 m with six rooms, the walls between them one cell thick. */
export const HOUSE: readonly Rect[] = [
  [0, 0, 89, 70], [90, 0, 159, 70], [160, 0, 240, 70],
  [0, 71, 59, 160], [60, 71, 159, 160], [160, 71, 240, 160],
];

/** Numbers from 0 to 1 that are the same in every run. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The rooms turned by so many degrees, with a wall of one cell around the house; `rough` is the part of the cells at an edge that the robot got wrong. */
export function houseOf(rects: readonly Rect[], degrees: number, rough = 0, random = dice(1)): Drawing {
  const [wide, high] = [Math.max(...rects.map((rect) => rect[2])), Math.max(...rects.map((rect) => rect[3]))];
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  const [width, height] = [Math.ceil(wide * cos + high * sin) + 12, Math.ceil(wide * sin + high * cos) + 12];
  const letterAt = (column: number, row: number) => {
    const [x, y] = [column + 0.5 - width / 2, row + 0.5 - height / 2];
    const [across, down] = [x * cos + y * sin + wide / 2, y * cos - x * sin + high / 2];
    const room = rects.findIndex(([x0, y0, x1, y1]) => across >= x0 && across < x1 && down >= y0 && down < y1);
    return room >= 0 ? String.fromCharCode(97 + room) : across >= -1 && across < wide + 1 && down >= -1 && down < high + 1 ? '#' : '.';
  };
  const plain = Array.from({ length: height }, (_, row) => Array.from({ length: width }, (_one, column) => letterAt(column, row)));
  const picture = plain.map((letters, row) =>
    letters
      .map((letter, column) => {
        const beside = [plain[row - 1]?.[column], plain[row + 1]?.[column], letters[column - 1], letters[column + 1]].filter((one) => one && one !== letter);
        return beside.length > 0 && random() < rough ? beside[Math.floor(random() * beside.length)]! : letter;
      })
      .join(''),
  );
  return drawingOf(picture);
}

/** How far a place is from a line. */
function away([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const long = (bx - ax) ** 2 + (by - ay) ** 2;
  const part = long === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long));
  return Math.hypot(ax + part * (bx - ax) - x, ay + part * (by - ay) - y);
}

export interface Fit {
  /** How far a cell lies outside the outline of its own room, at most, in cells. */
  out: number;
  /** The part of all cells of rooms that lies outside. */
  share: number;
  /** How far a cell of one room lies inside the outline of another one, at most. */
  into: number;
  /** The cells that lie in the outlines of two rooms. */
  twice: number;
}

/** How the cells of the rooms lie in their outlines, by the middle of each cell. */
export function fitOf({ rooms: told, payload: { width, height } }: Drawing, { rooms }: Outline): Fit {
  const inside = [...rooms].map(([room, rings]) => {
    const lines = rings.flatMap((ring) => ring.map((to, at) => [ring.at(at - 1)!, to] as const));
    const cells = new Uint8Array(width * height);
    for (let row = 0; row < height; row += 1) {
      const y = row + 0.5;
      const crossed = lines
        .filter(([from, to]) => from[1] > y !== to[1] > y)
        .map(([from, to]) => from[0] + ((y - from[1]) * (to[0] - from[0])) / (to[1] - from[1]))
        .sort((one, other) => one - other);
      for (let at = 0; at < crossed.length; at += 2) {
        for (let column = Math.max(0, Math.ceil(crossed[at] - 0.5)); column < width && column + 0.5 < crossed[at + 1]; column += 1) {
          cells[row * width + column] = 1;
        }
      }
    }
    return { room, lines, cells };
  });
  const fit: Fit = { out: 0, share: 0, into: 0, twice: 0 };
  let all = 0;
  told.forEach((own, at) => {
    const place: Point = [(at % width) + 0.5, Math.floor(at / width) + 0.5];
    const deep = (lines: (typeof inside)[number]['lines']) => Math.min(...lines.map(([from, to]) => away(place, from, to)));
    const around = inside.filter(({ cells }) => cells[at] === 1);
    fit.twice += around.length > 1 ? 1 : 0;
    if (own === 0) {
      return;
    }
    all += 1;
    if (!around.some(({ room }) => room === own)) {
      fit.share += 1;
      fit.out = Math.max(fit.out, deep(inside.find(({ room }) => room === own)?.lines ?? []));
    }
    for (const { room, lines } of around) {
      fit.into = room === own ? fit.into : Math.max(fit.into, deep(lines));
    }
  });
  fit.share /= all;
  return fit;
}
