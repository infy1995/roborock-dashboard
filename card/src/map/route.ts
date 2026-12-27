// The way of the robot on a drawn map, as paths in cells: where it cleaned, where it only
// drove, where it mopped, and the last of it.
import { cellOf, type Drawing } from '../data/map-drawing';

/** The bits of a point's flag: with the mop on the floor, and driving, to the dock or at the dock. */
const MOPPED = 1;
const DROVE = 14;
/** How much of the way the bright end shows, in mm. */
const TAIL_MM = 3000;

export interface Route {
  /** Where it cleaned; all of the way where the robot gave no flags. */
  full: string;
  /** Where it only drove. */
  dots: string;
  /** Where the mop was on the floor, also of a way that it drove. */
  mop: string;
  /** The last 3 m, whatever it did. */
  tail: string;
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
  let tail = '';
  let left = TAIL_MM;
  for (let at = points.length - 4; at >= 0 && left > 0; at -= 2) {
    const [toX, toY, x, y] = [points[at + 2], points[at + 3], points[at], points[at + 1]];
    const long = Math.hypot(x - toX, y - toY);
    const share = long > left ? left / long : 1;
    tail += `${tail === '' ? `M${place(toX, toY)}` : ''}L${place(toX + (x - toX) * share, toY + (y - toY) * share)}`;
    left -= long;
  }
  return {
    full: parts((flag) => (flag & DROVE) === 0),
    dots: parts((flag) => (flag & DROVE) !== 0),
    mop: parts((flag) => (flag & MOPPED) !== 0),
    tail,
  };
}
