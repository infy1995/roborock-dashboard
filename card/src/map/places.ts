// What stands where on a drawn map: the room of the robot, the room nearest to a tap, and
// what the names keep clear of.
import { cellOf, type Drawing } from '../data/map-drawing';
import { roomAt, type RoomGrid } from '../data/map-rooms';
import type { MapPose } from '../data/types';
import { narrowest, signAt } from '../ui/map-limits';
import type { Area } from '../ui/map-picture';
import { boxOf } from './outline';

/** How far a room may be from a tap or from the robot, in cells (15 cm). */
export const NEAR = 3;
/** Half of the robot, in cells: it is 35 cm wide. */
export const ROBOT_RADIUS = 3.5;

/**
 * The room at a spot of the map, in fractions of it as `roomAt` has them; where there is
 * none, as on a wall, the one within `reach` cells whose cell is nearest to the spot.
 */
export function nearRoom(grid: RoomGrid, x: number, y: number, reach: number): number | null {
  const { width, height } = grid.payload;
  const here = roomAt(grid, x, y);
  if (here !== null || !(x >= 0 && x < 1 && y >= 0 && y < 1)) {
    return here;
  }
  const [column, row] = [Math.floor(x * width), Math.floor(y * height)];
  let [best, least]: [number | null, number] = [null, Infinity];
  for (let down = Math.max(0, row - reach); down <= Math.min(height - 1, row + reach); down += 1) {
    for (let across = Math.max(0, column - reach); across <= Math.min(width - 1, column + reach); across += 1) {
      const room = grid.cells[down * width + across];
      const far = Math.hypot(across + 0.5 - x * width, down + 0.5 - y * height);
      if (room !== 0 && Math.hypot(across - column, down - row) <= reach && far < least) {
        [best, least] = [room, far];
      }
    }
  }
  return best;
}

/** The room the robot is in, or stands at the wall of; null where it is in none, or not known. */
export function roomAtRobot({ payload, grid }: Drawing): number | null {
  const { robot, width, height } = payload;
  if (!robot || !grid) {
    return null;
  }
  const [x, y] = cellOf(payload, robot.x, robot.y);
  return nearRoom(grid, x / width, y / height, NEAR);
}

/**
 * The dock seen from above, by half of the robot, from its place and before it is turned to where the
 * robot drives off: the tower behind the robot, and the ramp that the robot stands on.
 */
export const DOCK = {
  tower: { x: -2.1, y: -1.25, width: 1.1, height: 2.5 },
  ramp: { x: -1.2, y: -0.95, width: 1.5, height: 1.9 },
} as const;

/** What the dock takes on the floor with a robot on it that is `radius` large, turned as it stands. */
function dockArea(payload: Drawing['payload'], dock: MapPose, radius: number): Area {
  const [x, y] = cellOf(payload, dock.x, dock.y);
  const turn = (-(dock.angle ?? 0) * Math.PI) / 180;
  const { tower } = DOCK;
  const corners = [tower.x, tower.x + tower.width].flatMap((across) =>
    [tower.y, tower.y + tower.height].map((down) => [
      x + radius * (across * Math.cos(turn) - down * Math.sin(turn)),
      y + radius * (across * Math.sin(turn) + down * Math.cos(turn)),
    ]),
  );
  const [xs, ys] = [corners.map(([one]) => one), corners.map(([, one]) => one)];
  return {
    x0: Math.min(x - radius, ...xs),
    y0: Math.min(y - radius, ...ys),
    x1: Math.max(x + radius, ...xs),
    y1: Math.max(y + radius, ...ys),
  };
}

/**
 * What no name may cover, in cells of the grid: the dock with a robot on it, the robot, and the middle
 * of the sign of each no-go, no-mop and no-carpet zone on the map that has one, as it is `signed` cells
 * wide. A sign is as large on the screen at every zoom, so its area is a point, and who places the names
 * adds the half of a sign. `radius` is that of the robot as it is drawn, which on a small map is larger than it is.
 */
export function keepClear({ payload, kinds }: Drawing, { radius = ROBOT_RADIUS, signed = 0 } = {}): { dock: Area | null; robot: Area | null; signs: Area[] } {
  const { width, height, dock, robot, limits } = payload;
  const box = boxOf(kinds, width, height);
  const signs = [...(limits?.no_go ?? []), ...(limits?.no_mop ?? []), ...(limits?.no_carpet ?? [])]
    .map((corners) => corners.map(([x, y]) => cellOf(payload, x, y)))
    .filter((corners) => narrowest(corners) >= signed)
    .map((corners) => signAt(corners, box, 0))
    .filter(([x, y]) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1);
  const [x, y] = robot ? cellOf(payload, robot.x, robot.y) : [0, 0];
  return {
    dock: dock && dockArea(payload, dock, radius),
    robot: robot && { x0: x - radius, y0: y - radius, x1: x + radius, y1: y + radius },
    signs: signs.map(([x, y]) => ({ x0: x, y0: y, x1: x, y1: y })),
  };
}
