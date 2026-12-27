// What the vacuum tells of the things in the rooms, as shapes in cells of the grid: the
// carpets as one path, the furniture and the dirty places; and any area told by its corners.
import { cellOf, type Drawing } from '../data/map-drawing';
import type { DirtyPlace, MapDrawingPayload } from '../data/types';
import { ringsAround, smoothPath, type Point } from './outline';

/** How round the corners of a piece of furniture are, in cells. */
const PIECE_RADIUS = 2;
/** The same of a dirty place. */
const DIRTY_RADIUS = 3;

/** The corners of an area in cells. */
const cornersOf = (payload: MapDrawingPayload, points: readonly (readonly number[])[]): Point[] => points.map(([x, y]) => cellOf(payload, x, y));

/** The middle of an area by its corners. */
const middleOf = (corners: readonly Point[]) => {
  const [x, y] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length);
  return { x, y };
};

/** An area as a path with sharp corners. */
export const areaPath = (payload: MapDrawingPayload, points: readonly (readonly number[])[]): string => smoothPath(cornersOf(payload, points), true, 0);

/** Whether a point lies in a shape. */
const isIn = (corners: readonly Point[], x: number, y: number): boolean =>
  corners.reduce((inside, [toX, toY], index) => {
    const [fromX, fromY] = corners.at(index - 1)!;
    return fromY > y !== toY > y && x < fromX + ((y - fromY) / (toY - fromY)) * (toX - fromX) ? !inside : inside;
  }, false);

/**
 * One path around all carpets, for its hatching and its edge. The areas are laid out in cells
 * with the cells that are told, so that where two of them lie on each other, whichever
 * way their corners go, there is no hole, nothing is hatched twice and no edge crosses it.
 */
export function carpetPath({ payload, carpetCells }: Drawing): string {
  const { width, height, carpets } = payload;
  const cells = carpetCells?.slice() ?? new Uint8Array(width * height);
  for (const area of carpets?.areas ?? []) {
    const corners = cornersOf(payload, area);
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.max(...ys)); y += 1) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(width, Math.max(...xs)); x += 1) {
        if (isIn(corners, x + 0.5, y + 0.5)) {
          cells[y * width + x] = 1;
        }
      }
    }
  }
  return ringsAround(cells, width, height)
    .map((ring) => smoothPath(ring, true))
    .join('');
}

/** A piece of furniture on the map, in cells. */
export interface Piece {
  /** The vacuum's own number of what it is. */
  kind: number;
  /** Its shape, at its own angle. */
  path: string;
  /** Its middle. */
  x: number;
  y: number;
  /** Its two sides, the short one first. */
  sides: readonly [number, number];
}

/** The furniture of a map, in the order of the vacuum. */
export function piecesOf(payload: MapDrawingPayload): Piece[] {
  return (payload.furniture ?? []).map(({ kind, points }) => {
    const corners = cornersOf(payload, points);
    const side = (from: number) => Math.hypot(corners[from + 1][0] - corners[from][0], corners[from + 1][1] - corners[from][1]);
    const [one, other] = [side(0), side(1)];
    return { kind, path: smoothPath(corners, true, PIECE_RADIUS), ...middleOf(corners), sides: [Math.min(one, other), Math.max(one, other)] };
  });
}

/** A dirty place on the map, in cells. */
export interface DirtySpot {
  kind: DirtyPlace['kind'];
  /** Its shape, at its own angle. */
  path: string;
  /** Its middle. */
  x: number;
  y: number;
}

/** The dirty places of a map, in the order of the vacuum; none of a map that is held (the vacuum is on patrol). */
export function dirtyOf(payload: MapDrawingPayload): DirtySpot[] {
  return (payload.held ? [] : (payload.dirty ?? [])).map(({ kind, points }) => {
    const corners = cornersOf(payload, points);
    return { kind, path: smoothPath(corners, true, DIRTY_RADIUS), ...middleOf(corners) };
  });
}
