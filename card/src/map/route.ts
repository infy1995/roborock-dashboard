// The way of the robot on a drawn map, as paths in cells: where it cleaned, where it only
// drove, and where it mopped.
import { cellOf, type Drawing } from '../data/map-drawing';

/** The bits of a point's flag: with the mop on the floor, and driving, to the dock or at the dock. */
const MOPPED = 1;
const DROVE = 14;
/** The width of the trail of the mop, in cells: 32 cm. */
export const MOP_WIDTH = 6.4;

export interface Route {
  /** Where it cleaned; all of the way where the robot gave no flags. */
  full: string;
  /** Where it only drove. */
  dots: string;
  /** Where the mop was on the floor, also of a way that it drove. */
  mop: string;
}

/** The paths of a drawing's route; empty ones where there is none. The flag of a point is that of the way to it. */
export function routeOf({ payload, route, flags }: Drawing): Route {
  const points = route ?? [];
  const place = (x: number, y: number) =>
    cellOf(payload, x, y)
      .map((value) => Math.round(value * 100) / 100)
      .join(' ');
  /** The parts of the way that `isOf` tells by their flag. */
  const parts = (isOf: (flag: number) => boolean): string => {
    let path = '';
    let on = false;
    for (let at = 2; at < points.length; at += 2) {
      const here = isOf(flags ? flags[at / 2] : 0);
      if (here) {
        path += `${on ? '' : `M${place(points[at - 2], points[at - 1])}`}L${place(points[at], points[at + 1])}`;
      }
      on = here;
    }
    return path;
  };
  return {
    full: parts((flag) => (flag & DROVE) === 0),
    dots: parts((flag) => (flag & DROVE) !== 0),
    mop: parts((flag) => (flag & MOPPED) !== 0),
  };
}

/** Whether a place, in cells, lies on the trail of the mop: for the colour under a name. */
export function isMopped({ payload, route, flags }: Drawing, x: number, y: number): boolean {
  if (!route || !flags) {
    return false;
  }
  return flags.some((flag, at) => {
    if (at === 0 || (flag & MOPPED) === 0) {
      return false;
    }
    const [fromX, fromY] = cellOf(payload, route[at * 2 - 2], route[at * 2 - 1]);
    const [toX, toY] = cellOf(payload, route[at * 2], route[at * 2 + 1]);
    const [across, down] = [toX - fromX, toY - fromY];
    // The nearest point of this part of the way; one without a length is its end.
    const along = Math.min(1, Math.max(0, ((x - fromX) * across + (y - fromY) * down) / (across ** 2 + down ** 2 || 1)));
    return Math.hypot(x - fromX - along * across, y - fromY - along * down) <= MOP_WIDTH / 2;
  });
}
