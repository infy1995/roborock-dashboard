// The maths of the zones of a zone clean, apart from what draws them
// (ui/zone-editor.tsx): a zone in the robot's cells as the integration computes
// it (control.py), why it would refuse one, the control that sends them, and
// where Add zone puts one. A zone is kept in fractions of the map's picture and
// sent as such; the integration turns it into the robot's millimetres through
// the frame of the room grid (`map_rooms`), as this file does only to show its
// size and to tell a zone it would refuse.
import type { Translate } from '../i18n';
import type { CustomZonesCall, ZonesCall } from './controls';
import type { RoomGrid } from './map-rooms';
import type { CleaningPayload, MapFrame, RoomValues } from './types';

/** A zone: its left, top, right and bottom edges, in fractions of the picture (left < right, top < bottom). */
export type Zone = readonly [number, number, number, number];

/** The most zones one clean takes, as the integration and the Roborock app. */
export const MAX_ZONES = 5;
/** The shortest side the integration takes, in mm (control.py: MIN_ZONE_MM). */
const MIN_ZONE_MM = 500;
/** The robot's cell, in mm: a zone's edges are on its edges. */
export const MM_PER_CELL = 50;
/** The side of a zone that Add zone puts on the map, in mm. */
const NEW_ZONE_MM = 2000;

/**
 * The frame of the grid where it can place a zone: six finite numbers that do
 * not flatten the picture; null without a grid, or for one that is no frame.
 */
export function zoneFrame(grid: RoomGrid | null): MapFrame | null {
  const frame = grid?.payload.frame;
  if (!frame) {
    return null;
  }
  const { a, b, c, d, e, f } = frame;
  return [a, b, c, d, e, f].every(Number.isFinite) && a * e - b * d !== 0 ? frame : null;
}

/** A fraction to six decimals, as a place of the picture is sent. */
const rounded = (fraction: number) => Math.round(fraction * 1e6) / 1e6;

/** A place of the picture in the robot's mm, as the integration computes it (map_rooms.py: to_mm). */
const toMm = (frame: MapFrame, x: number, y: number) => [frame.a * x + frame.b * y + frame.c, frame.d * x + frame.e * y + frame.f];

/** A place of the robot in mm on the picture (map_rooms.py: to_fraction). */
function toFraction(frame: MapFrame, xMm: number, yMm: number): [number, number] {
  const { a, b, c, d, e, f } = frame;
  const determinant = a * e - b * d;
  const x = xMm - c;
  const y = yMm - f;
  return [(e * x - b * y) / determinant, (a * y - d * x) / determinant];
}

/** A place in mm in whole cells, rounded half away from zero (control.py: _to_cells). */
function toCells(mm: number): number {
  const cells = mm / MM_PER_CELL;
  return Math.sign(cells) * Math.floor(Math.abs(cells) + 0.5);
}

/** A corner of the picture in the robot's cells: its x, and its y one cell above the frame's place. */
function cornerCells(frame: MapFrame, x: number, y: number): [number, number] {
  const [xMm, yMm] = toMm(frame, rounded(x), rounded(y));
  return [toCells(xMm), toCells(yMm + MM_PER_CELL)];
}

/**
 * A zone in the robot's cells, its left, bottom, right and top edges, as the
 * integration computes it (control.py: _zone_cells) from what the card sends
 * (the fractions to six decimals): each edge rounded to whole cells, the
 * robot's y one cell above the frame's place.
 */
export function zoneCells(frame: MapFrame, zone: Zone): [number, number, number, number] {
  const [ax, ay] = cornerCells(frame, zone[0], zone[1]);
  const [bx, by] = cornerCells(frame, zone[2], zone[3]);
  const [x1, x2] = [ax, bx].sort((p, q) => p - q);
  const [y1, y2] = [ay, by].sort((p, q) => p - q);
  return [x1, y1, x2, y2];
}

/** An area in the robot's mm: its left, bottom, right and top edges, each on the edge of a cell. */
export type AreaMm = [number, number, number, number];

/** A zone in the robot's mm, as the control `add_area` sends it. */
export function areaMm(frame: MapFrame, zone: Zone): AreaMm {
  return zoneCells(frame, zone).map((cells) => cells * MM_PER_CELL) as AreaMm;
}

/** The inverse of `areaMm`: the area on the picture of this frame, cut to it; null for one off it. */
export function zoneOfMm(frame: MapFrame, [x1, y1, x2, y2]: Readonly<AreaMm>): Zone | null {
  // The robot's y is one cell above the frame's place.
  const zone = between(...toFraction(frame, x1, y1 - MM_PER_CELL), ...toFraction(frame, x2, y2 - MM_PER_CELL));
  return zone[2] - zone[0] > SLACK && zone[3] - zone[1] > SLACK ? zone : null;
}

/** The width and the height of a zone in mm, as the robot gets it. */
export function zoneSize(frame: MapFrame, zone: Zone): { width: number; height: number } {
  const [x1, y1, x2, y2] = zoneCells(frame, zone);
  return { width: (x2 - x1) * MM_PER_CELL, height: (y2 - y1) * MM_PER_CELL };
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/** The zone between two corners, on the picture. */
export function between(x1: number, y1: number, x2: number, y2: number): Zone {
  const [left, right] = [clampUnit(x1), clampUnit(x2)].sort((p, q) => p - q);
  const [top, bottom] = [clampUnit(y1), clampUnit(y2)].sort((p, q) => p - q);
  return [left, top, right, bottom];
}

/** How far past the picture a corner put on a cell's edge may lie, for the rounding of the division. */
const SLACK = 1e-9;

/**
 * A corner of the picture moved onto the edges of the robot's cells it is
 * rounded to (the cell next to it, towards the picture, where that edge lies
 * past the picture), so that the card keeps what it sends and the integration
 * computes: an edge never half a cell away, where the sent decimals could round
 * it to the other cell.
 */
function cornerOnCells(frame: MapFrame, x: number, y: number): [number, number] {
  const [column, row] = cornerCells(frame, x, y);
  for (const across of [0, 1, -1]) {
    for (const down of [0, 1, -1]) {
      const [fx, fy] = toFraction(frame, (column + across) * MM_PER_CELL, (row + down - 1) * MM_PER_CELL);
      if (fx >= -SLACK && fx <= 1 + SLACK && fy >= -SLACK && fy <= 1 + SLACK) {
        // A place already on that edge stays as it is, not one rounding of the division away.
        return [Math.abs(fx - x) < SLACK ? x : clampUnit(fx), Math.abs(fy - y) < SLACK ? y : clampUnit(fy)];
      }
    }
  }
  return [clampUnit(x), clampUnit(y)];
}

/** A zone with its edges on the edges of the robot's cells: how the card keeps every zone. */
export function onCells(frame: MapFrame, zone: Zone): Zone {
  const [ax, ay] = cornerOnCells(frame, zone[0], zone[1]);
  const [bx, by] = cornerOnCells(frame, zone[2], zone[3]);
  return between(ax, ay, bx, by);
}

/** Why the integration would refuse a zone (its reasons `too_small`, `outside_map`). */
export type ZoneProblem = 'too_small' | 'outside_map';

/**
 * Why the integration would refuse this zone, or null: a side under 500 mm
 * after the rounding, or, on a map with rooms, no cell of a room in it
 * (control.py: _covers_a_room), so that Clean is disabled before it is sent.
 */
export function zoneProblem(grid: RoomGrid, frame: MapFrame, zone: Zone): ZoneProblem | null {
  const { width, height } = zoneSize(frame, zone);
  if (Math.min(width, height) < MIN_ZONE_MM) {
    return 'too_small';
  }
  return grid.payload.labels.length === 0 || coversARoom(grid, frame, zone) ? null : 'outside_map';
}

/** Whether a zone holds at least one cell of a room (control.py: _covers_a_room). */
function coversARoom(grid: RoomGrid, frame: MapFrame, zone: Zone): boolean {
  // The picture in cells: its left and top edges; the grid's rows go down from the top.
  const [left, , , top] = zoneCells(frame, [0, 0, 1, 1]);
  const [x1, y1, x2, y2] = zoneCells(frame, zone);
  const { width: across, height: down } = grid.payload;
  for (let row = Math.max(0, top - y2); row < Math.min(down, top - y1); row += 1) {
    for (let column = Math.max(0, x1 - left); column < Math.min(across, x2 - left); column += 1) {
      if (grid.cells[row * across + column] !== 0) {
        return true;
      }
    }
  }
  return false;
}

/** The zones as both controls send them, with the map and the version of its rooms. */
const drawnOn = (grid: RoomGrid, zones: readonly Zone[]) => ({
  map: grid.payload.map,
  map_rooms_version: grid.payload.version,
  zones: zones.map((zone) => zone.map(rounded) as [number, number, number, number]),
});

/** The same in Customize, all of them with these settings. */
export const customZonesCall = (grid: RoomGrid, zones: readonly Zone[], settings: RoomValues): CustomZonesCall => ({
  action: 'custom_zones',
  ...drawnOn(grid, zones),
  settings,
});

/**
 * The control that cleans these zones of this grid: the map's flag, the grid's
 * version, the zones in fractions of the picture and the robot's live passes,
 * else one; one in vac then mop.
 */
export function zonesCall(grid: RoomGrid, zones: readonly Zone[], cleaning: CleaningPayload | null | undefined): ZonesCall {
  const passes = cleaning?.settings.find((row) => row.key === 'passes')?.current ?? null;
  const repeat = cleaning && cleaning.mode !== 'vac_then_mop' && passes !== null ? passes : 1;
  return { action: 'zones', ...drawnOn(grid, zones), repeat };
}

/** The first problem of the zones, if one has any. */
export function zonesProblem(grid: RoomGrid, frame: MapFrame, zones: readonly Zone[]): ZoneProblem | null {
  for (const zone of zones) {
    const problem = zoneProblem(grid, frame, zone);
    if (problem) {
      return problem;
    }
  }
  return null;
}

/** The text of Clean in Zones: what to do first, why it cannot, or what it cleans. */
export function zonesLabel(zones: readonly Zone[], problem: ZoneProblem | null, t: Translate): string {
  if (zones.length === 0) {
    return t('zones.draw');
  }
  if (problem) {
    return t(problem === 'too_small' ? 'zones.label_too_small' : 'zones.label_outside');
  }
  return zones.length === 1 ? t('zones.clean_one') : t('zones.clean_count', { count: zones.length });
}

/** How many mm one whole fraction of the picture is, across and down. */
export function mmPer(frame: MapFrame): { x: number; y: number } {
  return { x: Math.hypot(frame.a, frame.d), y: Math.hypot(frame.b, frame.e) };
}

/** The whole picture, as the part of it on the screen when nothing else is known. */
export const WHOLE: Zone = [0, 0, 1, 1];

/** Whether two zones share more than an edge. */
const overlap = (one: Zone, other: Zone) =>
  one[0] < other[2] && other[0] < one[2] && one[1] < other[3] && other[1] < one[3];

/** How many sizes of the zone from the middle of the view Add zone looks for a free place. */
const RINGS = 3;
/** How far apart the places Add zone looks at are, in sizes of the zone. */
const GAP = 1.25;

/**
 * The zone Add zone puts on the map: 2 m square, at most half the picture and
 * the part of it on the screen (`view`, in fractions of the picture), on the
 * edges of the robot's cells. It goes in the middle of that part, or else the
 * nearest place of it, a size and a quarter of the zone away and around (sides first), that no zone
 * covers, one over a room before one over no room; with no free place, in the
 * middle anyway.
 */
export function placeZone(grid: RoomGrid, frame: MapFrame, zones: readonly Zone[], view: Zone = WHOLE): Zone {
  const per = mmPer(frame);
  const [left, top, right, bottom] = between(...view);
  const width = Math.min(NEW_ZONE_MM / per.x, 0.5, right - left);
  const height = Math.min(NEW_ZONE_MM / per.y, 0.5, bottom - top);
  const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
  /** The zone of that size around a place, kept in the view, on the cells. */
  const at = (x: number, y: number): Zone => {
    // Its upper left corner on the cells first, so that the size stays whole.
    const [x1, y1] = onCells(frame, [
      Math.min(right - width, Math.max(left, x - width / 2)),
      Math.min(bottom - height, Math.max(top, y - height / 2)),
      1,
      1,
    ]);
    return onCells(frame, [x1, y1, Math.min(1, x1 + width), Math.min(1, y1 + height)]);
  };
  // Steps of the size and a quarter, so that zones side by side keep their handles
  // and × apart; in each ring the sides before the corners.
  const steps: [number, number][] = [];
  for (let down = -RINGS; down <= RINGS; down += 1) {
    for (let across = -RINGS; across <= RINGS; across += 1) {
      steps.push([across, down]);
    }
  }
  const ring = ([across, down]: [number, number]) => Math.max(Math.abs(across), Math.abs(down));
  steps.sort((one, other) => ring(one) - ring(other) || Math.hypot(...one) - Math.hypot(...other));
  const places = steps.map(([across, down]) => at(middle.x + across * width * GAP, middle.y + down * height * GAP));
  // Clear of the others by a quarter of its size, also where the view pushed it back.
  const margin = { x: (width * (GAP - 1)) / 2, y: (height * (GAP - 1)) / 2 };
  const near = (place: Zone): Zone => [place[0] - margin.x, place[1] - margin.y, place[2] + margin.x, place[3] + margin.y];
  const free = places.filter((place) => !zones.some((zone) => overlap(near(place), zone)));
  return free.find((place) => zoneProblem(grid, frame, place) === null) ?? free[0] ?? places[0];
}
