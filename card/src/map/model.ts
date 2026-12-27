// All that the card draws of one drawing of the map, worked out in one step before anything of
// it is drawn: the shapes, their colours, the way and the zones. What did not change since the
// drawing before stays the same object. A throw in here leaves the map to core's picture.
import { cellOf, KIND, type Drawing } from '../data/map-drawing';
import type { DrawingLimits } from '../data/types';
import type { Area } from '../ui/map-picture';
import { carpetPath, dirtyOf, piecesOf, type DirtySpot, type Piece } from './extras';
import { huesOf } from './look';
import { boxOf, nextOutline, smoothPath, type Outline, type Ring } from './outline';
import { routeOf, type Route } from './route';

/** The paths of an outline, in the cells of its own grid. */
export interface OutlinePaths {
  rooms: ReadonlyMap<number, string>;
  open: string;
  walls: string;
  marks: string;
}

export interface MapModel {
  drawing: Drawing;
  outline: Outline;
  paths: OutlinePaths;
  /** The colour of each room (`huesOf`). */
  hues: ReadonlyMap<number, number>;
  /** The part of the grid that holds the map, in cells. */
  box: Area;
  /** All carpets, in cells. */
  carpet: string;
  pieces: readonly Piece[];
  dirty: readonly DirtySpot[];
  way: Route;
  /** The zones, walls and thresholds in fractions of the grid, as the live payload has them; null where they are not known. */
  limits: DrawingLimits | null;
}

const pathOf = (rings: readonly Ring[]) => rings.map((ring) => smoothPath(ring, true)).join('');

export function pathsOf({ rooms, open, walls, marks, of }: Outline): OutlinePaths {
  const lines = (all: Outline['walls']) => all.map((line) => smoothPath(line, false)).join('');
  /** What stands in the rooms, the cells that lie side by side as one: deep in a room, none is at the end of a row. */
  const runs: [number, number][] = [];
  for (const at of [...marks].sort((one, other) => one - other)) {
    const run = runs.at(-1);
    if (run && run[0] + run[1] === at) {
      run[1] += 1;
    } else {
      runs.push([at, 1]);
    }
  }
  return {
    rooms: new Map([...rooms].map(([room, rings]) => [room, pathOf(rings)])),
    open: lines(open),
    walls: lines(walls),
    marks: runs.map(([at, long]) => `M${at % of.width} ${Math.floor(at / of.width)}h${long}v1h-${long}z`).join(''),
  };
}

/** How many cells of floor each room has. */
function sizesOf({ kinds, rooms }: Drawing): Map<number, number> {
  const sizes = new Map<number, number>();
  rooms.forEach((room, at) => {
    if (room !== 0 && kinds[at] === KIND.floor) {
      sizes.set(room, (sizes.get(room) ?? 0) + 1);
    }
  });
  return sizes;
}

/** The zones, walls and thresholds of a drawing, in fractions of its grid. */
function limitsOf({ payload }: Drawing): DrawingLimits | null {
  const { limits, width, height } = payload;
  const place = (shapes: number[][][] | null) =>
    shapes?.map((shape) => shape.map(([x, y]) => cellOf(payload, x, y)).map(([x, y]) => [x / width, y / height])) ?? null;
  return (
    limits && {
      no_go: place(limits.no_go),
      no_mop: place(limits.no_mop),
      walls: place(limits.walls),
      thresholds: place(limits.thresholds),
      no_carpet: place(limits.no_carpet),
    }
  );
}

/** The model of the next drawing, with the parts of the one before (`old`) that are as they were. */
export function nextModel(old: MapModel | null, drawing: Drawing): MapModel {
  const { payload } = drawing;
  const before = old?.drawing;
  const was = before?.payload;
  const outline = nextOutline(old?.outline ?? null, drawing);
  const same = old?.outline === outline ? old : null;
  const isPlaced = !!was && was.left === payload.left && was.top === payload.top && was.width === payload.width && was.height === payload.height;
  const placed = isPlaced ? old : null;
  return {
    drawing,
    outline,
    paths: same?.paths ?? pathsOf(outline),
    hues: same?.hues ?? huesOf(outline, sizesOf(drawing), old?.hues ?? new Map()),
    box: placed && before!.kinds === drawing.kinds ? placed.box : boxOf(drawing.kinds, payload.width, payload.height),
    carpet: placed && was!.carpets === payload.carpets && before!.carpetCells === drawing.carpetCells ? placed.carpet : carpetPath(drawing),
    pieces: placed && was!.furniture === payload.furniture ? placed.pieces : piecesOf(payload),
    dirty: placed && was!.dirty === payload.dirty && was!.held === payload.held ? placed.dirty : dirtyOf(payload),
    way: placed && before!.route === drawing.route && before!.flags === drawing.flags ? placed.way : routeOf(drawing),
    limits: placed && was!.limits === payload.limits ? placed.limits : limitsOf(drawing),
  };
}

/** What the card keeps of the model of a vacuum's map, for as long as it lives. */
export interface ModelMemory {
  model: MapModel | null;
  /** The versions that could not be worked out: after a second one core's picture stays. */
  failed: string[];
}

export const newModelMemory = (): ModelMemory => ({ model: null, failed: [] });

/** The model of a drawing; null where it cannot be worked out, and core's picture is to take its place. */
export function modelOf(memory: ModelMemory, drawing: Drawing): MapModel | null {
  const { version } = drawing.payload;
  if (memory.failed.length > 1 || memory.failed.includes(version)) {
    return null;
  }
  if (memory.model?.drawing !== drawing) {
    try {
      memory.model = nextModel(memory.model, drawing);
    } catch (error) {
      memory.failed.push(version);
      memory.model = null;
      console.debug(
        'roborock-dashboard-card: the drawing of the map: not drawn (%s)%s',
        error instanceof Error ? error.name : typeof error,
        memory.failed.length > 1 ? '; the picture stays' : '',
      );
      return null;
    }
  }
  return memory.model;
}
