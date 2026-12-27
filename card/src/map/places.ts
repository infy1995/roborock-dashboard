// What stands where on a drawn map: the room of the robot, the room nearest to a tap, and
// what the names keep clear of.
import { cellOf, type Drawing } from '../data/map-drawing';
import { roomAt, type RoomGrid } from '../data/map-rooms';
import type { MapPose } from '../data/types';
import { signAt } from '../ui/map-limits';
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
 * The plate of the dock behind the robot that is on it, which is `radius` large: from the
 * place of the dock, before it is turned to where the robot drives off.
 */
export const dockPlate = (radius: number) => ({
  x: -1.3 * radius,
  y: -1.3 * radius,
  width: 1.15 * radius,
  height: 2.6 * radius,
});

/** What the dock takes on the floor with a robot on it, turned as it stands. */
function dockArea(payload: Drawing['payload'], dock: MapPose): Area {
  const [x, y] = cellOf(payload, dock.x, dock.y);
  const turn = (-(dock.angle ?? 0) * Math.PI) / 180;
  const plate = dockPlate(ROBOT_RADIUS);
  const corners = [plate.x, plate.x + plate.width].flatMap((across) =>
    [plate.y, plate.y + plate.height].map((down) => [
      x + across * Math.cos(turn) - down * Math.sin(turn),
      y + across * Math.sin(turn) + down * Math.cos(turn),
    ]),
  );
  const [xs, ys] = [corners.map(([one]) => one), corners.map(([, one]) => one)];
  return {
    x0: Math.min(x - ROBOT_RADIUS, ...xs),
    y0: Math.min(y - ROBOT_RADIUS, ...ys),
    x1: Math.max(x + ROBOT_RADIUS, ...xs),
    y1: Math.max(y + ROBOT_RADIUS, ...ys),
  };
}

/**
 * What no name may cover, in cells of the grid: the dock with a robot on it, and the middle
 * of the sign of each no-go, no-mop and no-carpet zone on the map. A sign is as large on the screen at
 * every zoom, so its area is a point, and who places the names adds the half of a sign.
 */
export function keepClear({ payload, kinds }: Drawing): { dock: Area | null; signs: Area[] } {
  const { width, height, dock, limits } = payload;
  const box = boxOf(kinds, width, height);
  const signs = [...(limits?.no_go ?? []), ...(limits?.no_mop ?? []), ...(limits?.no_carpet ?? [])]
    .map((corners) => signAt(corners.map(([x, y]) => cellOf(payload, x, y)), box, 0))
    .filter(([x, y]) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1);
  return { dock: dock && dockArea(payload, dock), signs: signs.map(([x, y]) => ({ x0: x, y0: y, x1: x, y1: y })) };
}
