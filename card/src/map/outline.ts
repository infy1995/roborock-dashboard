// The shapes of a map out of its cells: the rooms with smooth outlines that neighbours
// share, the walls, the lines between rooms where there is none, and what the laser saw
// standing in a room. Pure functions; every place is in cells from the top left corner of
// the grid (x to the right, y down). The components of ui/map-drawing.tsx draw them.
import { KIND, type Drawing } from '../data/map-drawing';
import type { Area } from '../ui/map-picture';
import { MARGIN } from './margin';

export type Point = readonly [number, number];
/** A closed line. A point given twice, where three areas meet, keeps its corner: else a gap would show there. */
export type Ring = Point[];
/** An open line, or one that ends where it began. */
export type Line = Point[];

/** The room of all cells on a map without rooms. */
export const HOME = -1;

export interface Outline {
  /** The place of the grid that it was made of, in cells of the robot's frame, as in the payload. */
  left: number;
  top: number;
  /** By room, with the outlines of holes (even-odd). Never room 0. */
  rooms: Map<number, Ring[]>;
  /** Between two rooms where no wall stands. */
  open: Line[];
  /** Around the rooms, and between them where the laser saw a wall. */
  walls: Line[];
  /** What the laser saw standing inside a room: cells of the grid, by row and column. */
  marks: number[];
  /** The neighbours of each room. */
  near: Map<number, Set<number>>;
  /** The rooms that each one only meets at a corner, or nearly. */
  corners: Map<number, Set<number>>;
  /** The rooms by cell that it was made of. */
  of: { cells: Uint8Array; left: number; top: number; width: number; height: number };
}

/** How `HOME` stands in the cells; the robot's rooms are 1 to 31. */
const HOME_CELL = 32;
/** The free cells laid around the grid, so that a room at its edge is closed like any other. */
const PAD = 3;
/** How often ragged edges are smoothed, and how much a cell counts for itself among its eight neighbours. */
const ROUNDS = 2;
const OWN = 2;
/** Fewer cells are no island and no hole. */
const SPECK = 60;
/** How far a line may leave the cells. */
const TOLERANCE = 1.7;
/** The same beside a room of less than `SPECK` cells, which would lose its shape. */
const FINE = 0.5;
/** A line longer than `LONG` that leaves the level or the upright by no more than `SLANT` of it, or `STEP` cells, becomes it. */
const LONG = 4;
const STEP = 2;
const SLANT = 0.09;
/** No point goes farther than this for it: lines that hang together over a house that stands slanted stay slanted. */
const MOVE = 2;
/** A wall between rooms: within `REACH` cells of the line, over gaps to `GAP`, at least `WALL` long. */
const REACH = 3;
const GAP = 4;
const WALL = 5;
/** What stands in a room: deeper in it than this, and at least so many cells together. */
const DEEP = 4;
const CLUSTER = 6;
/** The corners are rounded by so much. */
const RADIUS = 1.6;
/** From this part of its cells on a changed room gets a new outline. */
const CHANGED = 0.01;
/** Rooms so many cells apart to the side and up or down meet at a corner. */
const CORNER = 2;
/** The size of a cell on core's picture. */
export const PICTURE_CELL = 4;

/** The room of each cell; on a map without rooms all that is inside is one. */
function cellsOf({ kinds, rooms }: Drawing): Uint8Array {
  if (rooms.some((room) => room > 0)) {
    return rooms;
  }
  return kinds.map((kind) => (kind >= KIND.seen ? HOME_CELL : 0));
}

const roomOf = (cell: number) => (cell === HOME_CELL ? HOME : cell);

/** The value counted most often; the one met first where two are equal. */
class Votes {
  private readonly counts = new Uint16Array(HOME_CELL + 1);
  private readonly met: number[] = [];
  add(value: number, times = 1): void {
    if (this.counts[value] === 0) {
      this.met.push(value);
    }
    this.counts[value] += times;
  }
  /** The winner, or `favoured` where that has as many, 0 without a vote; everything is forgotten. */
  take(favoured = -1): number {
    let best = this.met[0] ?? 0;
    for (const value of this.met) {
      if (this.counts[value] > this.counts[best]) {
        best = value;
      }
    }
    if (favoured >= 0 && this.counts[favoured] === this.counts[best]) {
      best = favoured;
    }
    for (const value of this.met) {
      this.counts[value] = 0;
    }
    this.met.length = 0;
    return best;
  }
}

/** Takes the raggedness off the edges: the majority around a cell, its own value counted twice. */
function smoothed(cells: Uint8Array, width: number, height: number): Uint8Array {
  const out = cells.slice();
  const votes = new Votes();
  const around = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  for (let y = 1; y < height - 1; y += 1) {
    for (let at = y * width + 1; at < (y + 1) * width - 1; at += 1) {
      const own = cells[at];
      const beside = [cells[at - 1], cells[at + 1], cells[at - width], cells[at + width]];
      const same = beside.filter((value) => value === own).length;
      if (same === beside.length) {
        continue;
      }
      for (const step of around) {
        votes.add(cells[at + step]);
      }
      votes.add(own, OWN);
      // The corner of a room and a tooth on its wall both have half of the votes: only the
      // corner goes on to two sides, and stays.
      out[at] = votes.take(same >= 2 ? own : -1);
    }
  }
  return out;
}

/** Goes over the parts of the areas, each cell once; the list of the cells of one is only good for the call. */
function forParts(cells: Uint8Array, width: number, done: (part: Int32Array, own: number) => void): void {
  const seen = new Uint8Array(cells.length);
  const part = new Int32Array(cells.length);
  for (let start = 0; start < cells.length; start += 1) {
    if (seen[start]) {
      continue;
    }
    const own = cells[start];
    let size = 1;
    part[0] = start;
    seen[start] = 1;
    for (let next = 0; next < size; next += 1) {
      const at = part[next];
      for (const to of [at - 1, at + 1, at - width, at + width]) {
        if (cells[to] === own && !seen[to]) {
          seen[to] = 1;
          part[size] = to;
          size += 1;
        }
      }
    }
    done(part.subarray(0, size), own);
  }
}

/**
 * Gives small islands and holes to the room that lies around them most, to the outside only
 * where no room does. The largest part of a room stays, however small it is: its name and
 * its tap stay too. Those that touch each other go one after another to the room beside one
 * of them; where there is none, they are a part of the room that has most of them if they
 * are no speck together, and else nothing.
 */
function withoutSpecks(cells: Uint8Array, width: number): void {
  /** By room, the size of its largest part and a cell of it. */
  const largest = new Map<number, { size: number; at: number }>();
  forParts(cells, width, ({ length: size, 0: at }, own) => {
    if (own !== 0 && size > (largest.get(own)?.size ?? 0)) {
      largest.set(own, { size, at });
    }
  });
  /** The parts that are to go, and 1 for each cell of them. */
  let waiting: Int32Array[] = [];
  const going = new Uint8Array(cells.length);
  forParts(cells, width, (part, own) => {
    if (part.length < SPECK && !part.includes(largest.get(own)?.at ?? -1)) {
      waiting.push(part.slice());
      part.forEach((at) => (going[at] = 1));
    }
  });
  const votes = new Votes();
  for (let settled = true; settled; ) {
    // All of one round by what stood before it, so that none depends on which comes first.
    const rooms = waiting.map((part) => {
      for (const at of part) {
        for (const to of [at - 1, at + 1, at - width, at + width]) {
          if (cells[to] && !going[to]) {
            votes.add(cells[to]);
          }
        }
      }
      return votes.take();
    });
    waiting.forEach((part, index) => {
      if (rooms[index] !== 0) {
        part.forEach((at) => ([cells[at], going[at]] = [rooms[index], 0]));
      }
    });
    waiting = waiting.filter((_, index) => rooms[index] === 0);
    settled = rooms.some((room) => room !== 0);
  }
  forParts(going, width, (part, isGoing) => {
    if (isGoing) {
      const floor = part.filter((at) => cells[at] !== 0);
      floor.forEach((at) => votes.add(cells[at]));
      const most = votes.take();
      part.forEach((at) => (cells[at] = floor.length < SPECK ? 0 : most));
    }
  });
}

/** A line between two areas: from one place where three meet to the next, or around one area. */
interface Border {
  points: Point[];
  /** Its ends, by the corner of the grid. */
  from: number;
  to: number;
  /** What lies to its left and to its right, as one goes along it. */
  sides: [number, number];
  /** Around one area, met by no other line: it may begin anywhere. */
  loop: boolean;
}

/** The lines along which the cells differ, each once. */
function bordersOf(cells: Uint8Array, width: number, height: number): Border[] {
  const across = width + 1;
  /** The four ways from a corner of the grid, and the bit of each. */
  const ways = [1, across, -1, -across];
  const links = new Uint8Array(across * (height + 1));
  for (let y = 1; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      const at = y * width + x;
      const corner = y * across + x;
      if (cells[at - width] !== cells[at]) {
        links[corner] |= 1;
        links[corner + 1] |= 4;
      }
      if (cells[at - 1] !== cells[at]) {
        links[corner] |= 2;
        links[corner + across] |= 8;
      }
    }
  }
  const count = (bits: number) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);
  const meets = links.map((bits) => (count(bits) > 2 ? 1 : 0));
  const left = links.slice();
  const borders: Border[] = [];
  const pointOf = (corner: number): Point => [corner % across, Math.floor(corner / across)];
  const walk = (from: number, first: number) => {
    const points: Point[] = [pointOf(from)];
    let [corner, way] = [from, first];
    do {
      left[corner] &= ~(1 << way);
      corner += ways[way];
      left[corner] &= ~(1 << ((way + 2) % 4));
      points.push(pointOf(corner));
      // Where only two lines meet it goes on along the other one.
      way = [0, 1, 2, 3].find((one) => left[corner] & (1 << one)) ?? -1;
    } while (!meets[corner] && corner !== from);
    const [x, y] = pointOf(from);
    const cell = (column: number, row: number) => cells[row * width + column];
    // Right, down, left, up: what lies to the left hand, then to the right one.
    const sides: [number, number][] = [
      [cell(x, y - 1), cell(x, y)],
      [cell(x, y), cell(x - 1, y)],
      [cell(x - 1, y), cell(x - 1, y - 1)],
      [cell(x - 1, y - 1), cell(x, y - 1)],
    ];
    borders.push({ points, from, to: corner, sides: sides[first], loop: !meets[corner] });
  };
  for (const only of [true, false]) {
    for (let corner = 0; corner < links.length; corner += 1) {
      if (only && !meets[corner]) {
        continue;
      }
      for (let way = 0; way < 4; way += 1) {
        if (left[corner] & (1 << way)) {
          walk(corner, way);
        }
      }
    }
  }
  return borders;
}

const distance = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(bx - ax, by - ay);

/** How far a point is from the line through two others. */
function offLine(from: Point, to: Point, point: Point): number {
  const long = distance(from, to);
  return long === 0
    ? distance(from, point)
    : Math.abs((to[0] - from[0]) * (from[1] - point[1]) - (from[0] - point[0]) * (to[1] - from[1])) / long;
}

/** The points of a line that it cannot do without (Douglas and Peucker). */
function simplified(points: Point[], tolerance: number): Point[] {
  const keep = (from: number, to: number): Point[] => {
    let [worst, at] = [tolerance, -1];
    for (let index = from + 1; index < to; index += 1) {
      const off = offLine(points[from], points[to], points[index]);
      if (off > worst) {
        [worst, at] = [off, index];
      }
    }
    return at < 0 ? [points[from]] : [...keep(from, at), ...keep(at, to)];
  };
  const end = points.length - 1;
  // One around an area is split where it is farthest from its beginning.
  return [...keep(0, end), points[end]];
}

/** Drops what a line has twice or on its way; a line around an area may also begin elsewhere then. */
function tidied(points: Point[], loop: boolean, tolerance: number): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    while (out.length > 1 && offLine(out[out.length - 2], point, out[out.length - 1]) < 1e-6) {
      out.pop();
    }
    if (out.length === 0 || distance(out[out.length - 1], point) > 1e-6) {
      out.push(point);
    }
  }
  if (loop && out.length > 4 && offLine(out[out.length - 2], out[1], out[0]) <= tolerance) {
    return [...out.slice(1, -1), out[1]];
  }
  return out;
}

/** Makes what is almost level or upright so: all the lines that hang together at once, or none of them, so that rooms keep touching. */
function squared(borders: Border[]): void {
  /** For x and for y: the group of a point, and how much line lies at it. */
  const axes = [0, 1].map(() => ({ parent: new Map<number, number>(), weight: new Map<number, number>() }));
  const idOf = ([x, y]: Point) => y * 65536 + x;
  const find = (parent: Map<number, number>, id: number): number => {
    let at = id;
    for (let up = parent.get(at); up !== undefined && up !== at; up = parent.get(at)) {
      parent.set(at, parent.get(up) ?? up);
      at = up;
    }
    return at;
  };
  for (const { points } of borders) {
    for (let index = 1; index < points.length; index += 1) {
      const [from, to] = [points[index - 1], points[index]];
      const long = [Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])];
      const axis = [1, 0].find((one) => long[1 - one] > LONG && long[one] <= Math.max(STEP, SLANT * long[1 - one]));
      if (axis !== undefined) {
        const { parent, weight } = axes[axis];
        parent.set(find(parent, idOf(from)), find(parent, idOf(to)));
        for (const point of [from, to]) {
          const id = idOf(point);
          if (!parent.has(id)) {
            parent.set(id, id);
          }
          weight.set(id, (weight.get(id) ?? 0) + long[1 - axis]);
        }
      }
    }
  }
  /** The middle of each group, by what lies at its points, and where it reaches from and to. */
  const middles = axes.map(({ parent, weight }, axis) => {
    const groups = new Map<number, { sum: number; weight: number; from: number; to: number }>();
    for (const [id, amount] of weight) {
      const place = axis === 0 ? id % 65536 : Math.floor(id / 65536);
      const group = groups.get(find(parent, id)) ?? { sum: 0, weight: 0, from: place, to: place };
      group.sum += place * amount;
      group.weight += amount;
      [group.from, group.to] = [Math.min(group.from, place), Math.max(group.to, place)];
      groups.set(find(parent, id), group);
    }
    return (point: Point) => {
      if (!weight.has(idOf(point))) {
        return point[axis];
      }
      const group = groups.get(find(parent, idOf(point)))!;
      const middle = group.sum / group.weight;
      return Math.max(middle - group.from, group.to - middle) <= MOVE ? middle : point[axis];
    };
  });
  for (const border of borders) {
    border.points = border.points.map((point): Point => [middles[0](point), middles[1](point)]);
  }
}

/** The closed lines around a room, out of the borders that have it on one side. */
function ringsOf(room: number, borders: Border[]): Ring[] {
  // Turned so that the room lies to the left of all of them.
  const parts = borders
    .filter(({ sides }) => sides.includes(room))
    .map(({ points, from, to, sides, loop }) =>
      sides[0] === room ? { points, from, to, loop } : { points: points.slice().reverse(), from: to, to: from, loop },
    );
  const rings: Ring[] = [];
  while (parts.length > 0) {
    const first = parts.pop()!;
    const ring: Ring = [];
    for (let part = first; ; ) {
      // Its ends are there twice, once with the next line, as they keep their corners.
      ring.push(...(part.loop ? part.points.slice(0, -1) : part.points));
      const next = parts.findIndex(({ from }) => from === part.to);
      if (part.to === first.from || next < 0) {
        break;
      }
      [part] = parts.splice(next, 1);
    }
    rings.push(ring);
  }
  return rings;
}

/** Cuts a line between two rooms into the parts where the laser saw a wall and the open ones. */
function wallsAlong(points: Point[], isSeen: (x: number, y: number) => boolean): { walls: Line[]; open: Line[] } {
  /** Along the line, about a cell apart: the place, and whether a wall is near. */
  const steps: { point: Point; corner: boolean; hit: boolean }[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
    const count = Math.max(1, Math.floor(distance(points[index - 1], points[index])));
    const level = Math.abs(bx - ax) > Math.abs(by - ay);
    for (let step = index === 1 ? 0 : 1; step <= count; step += 1) {
      const point: Point = [ax + ((bx - ax) * step) / count, ay + ((by - ay) * step) / count];
      const [x, y] = [Math.floor(point[0]), Math.floor(point[1])];
      // The cell before the place too, so that a wall is as long from either end.
      const [x0, y0] = level ? [Math.ceil(point[0]) - 1, y] : [x, Math.ceil(point[1]) - 1];
      let hit = false;
      for (let side = -REACH; side < REACH && !hit; side += 1) {
        const [across, down] = level ? [0, side] : [side, 0];
        hit = isSeen(x + across, y + down) || isSeen(x0 + across, y0 + down);
      }
      steps.push({ point, corner: step === count, hit });
    }
  }
  const runs: [number, number][] = [];
  steps.forEach(({ hit }, index) => {
    const last = runs.at(-1);
    if (hit && last && index - last[1] <= GAP) {
      last[1] = index;
    } else if (hit) {
      runs.push([index, index]);
    }
  });
  const long = runs.filter(([from, to]) => to - from >= WALL);
  /** A part of the line: its ends and the corners between them. */
  const part = (from: number, to: number): Line =>
    steps.slice(from, to + 1).filter(({ corner }, index) => index === 0 || index === to - from || corner).map(({ point }) => point);
  const open: Line[] = [];
  let at = 0;
  for (const [from, to] of [...long, [steps.length - 1, steps.length - 1]]) {
    if (from > at) {
      open.push(part(at, from));
    }
    at = to;
  }
  return { walls: long.map(([from, to]) => part(from, to)), open };
}

/** How many cells it is from each cell of a room to the nearest one that is not of it. */
function depthsOf(cells: Uint8Array, width: number): Uint16Array {
  const depths = new Uint16Array(cells.length);
  const queue: number[] = [];
  cells.forEach((cell, at) => {
    if (cell !== 0 && (cells[at - 1] !== cell || cells[at + 1] !== cell || cells[at - width] !== cell || cells[at + width] !== cell)) {
      depths[at] = 1;
      queue.push(at);
    }
  });
  for (let next = 0; next < queue.length; next += 1) {
    const at = queue[next];
    for (const to of [at - 1, at + 1, at - width, at + width]) {
      if (cells[to] !== 0 && depths[to] === 0) {
        depths[to] = depths[at] + 1;
        queue.push(to);
      }
    }
  }
  return depths;
}

/** The rooms that come close to each other without a line that they share. */
function cornersOf(cells: Uint8Array, width: number, near: Outline['near']): Outline['corners'] {
  const corners: Outline['corners'] = new Map([...near.keys()].map((room) => [room, new Set()]));
  const steps: number[] = [];
  for (let down = 1; down <= CORNER; down += 1) {
    for (let across = 1; across <= CORNER; across += 1) {
      steps.push(down * width - across, down * width + across);
    }
  }
  cells.forEach((cell, at) => {
    for (const step of cell === 0 ? [] : steps) {
      const other = cells[at + step];
      if (other && other !== cell && !near.get(roomOf(cell))!.has(roomOf(other))) {
        corners.get(roomOf(cell))!.add(roomOf(other));
        corners.get(roomOf(other))!.add(roomOf(cell));
      }
    }
  });
  return corners;
}

/** What the laser saw deep in a room, without single cells. */
function marksOf(seen: Uint8Array, cells: Uint8Array, width: number): number[] {
  const depths = depthsOf(cells, width);
  const waiting = seen.map((one, at) => (one && depths[at] > DEEP ? 1 : 0));
  const marks: number[] = [];
  waiting.forEach((one, start) => {
    if (!waiting[start]) {
      return;
    }
    const cluster = [start];
    waiting[start] = 0;
    for (let next = 0; next < cluster.length; next += 1) {
      const at = cluster[next];
      for (const to of [at - width - 1, at - width, at - width + 1, at - 1, at + 1, at + width - 1, at + width, at + width + 1]) {
        if (waiting[to]) {
          waiting[to] = 0;
          cluster.push(to);
        }
      }
    }
    if (cluster.length >= CLUSTER) {
      // Not spread: a large one has more cells than a call takes arguments.
      for (const at of cluster) {
        marks.push(at);
      }
    }
  });
  return marks;
}

/** The cells without their raggedness, with every room that they had. */
function cleaned(told: Uint8Array, width: number, height: number): Uint8Array {
  let cells = told;
  for (let round = 0; round < ROUNDS; round += 1) {
    cells = smoothed(cells, width, height);
  }
  // A room of a few cells has no majority anywhere.
  const left = new Set(cells);
  told.forEach((room, at) => {
    if (!left.has(room)) {
      cells[at] = room;
    }
  });
  withoutSpecks(cells, width);
  return cells;
}

/** The outlines of a drawing. */
export function outlineOf(d: Drawing): Outline {
  const { left, top, width, height } = d.payload;
  const told = cellsOf(d);
  const [wide, high] = [width + 2 * PAD, height + 2 * PAD];
  let cells: Uint8Array = new Uint8Array(wide * high);
  const seen = new Uint8Array(wide * high);
  const wallCells: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [from, at] = [y * width + x, (y + PAD) * wide + x + PAD];
      const kind = d.kinds[from];
      cells[at] = told[from];
      if (kind === KIND.wall || kind === KIND.seen) {
        seen[at] = 1;
      }
      if (kind === KIND.wall) {
        wallCells.push(at);
      }
    }
  }
  // A wall of one or two cells between two rooms is the line that they share.
  for (const at of wallCells) {
    for (const step of [1, wide]) {
      const before = cells[at - step] || cells[at - 2 * step];
      const after = cells[at + step] || cells[at + 2 * step];
      if (before && after && !cells[at]) {
        cells[at] = before;
      }
    }
  }
  cells = cleaned(cells, wide, high);
  const sizes = new Uint32Array(HOME_CELL + 1);
  cells.forEach((room) => (sizes[room] += 1));
  const borders = bordersOf(cells, wide, high);
  for (const border of borders) {
    const tolerance = border.sides.some((room) => sizes[room] < SPECK) ? FINE : TOLERANCE;
    border.points = tidied(simplified(border.points, tolerance), border.loop, tolerance);
  }
  squared(borders);
  const isSeen = (x: number, y: number) => seen[y * wide + x] === 1;
  const walls: Line[] = [];
  const open: Line[] = [];
  const near = new Map<number, Set<number>>();
  for (const border of borders) {
    border.points = tidied(border.points, border.loop, 1e-6);
    const [one, other] = border.sides;
    if (one === 0 || other === 0) {
      walls.push(border.points);
      continue;
    }
    const parts = wallsAlong(border.points, isSeen);
    walls.push(...parts.walls);
    open.push(...parts.open);
    for (const [room, next] of [[one, other], [other, one]]) {
      near.set(roomOf(room), (near.get(roomOf(room)) ?? new Set()).add(roomOf(next)));
    }
  }
  const rooms = new Map<number, Ring[]>();
  for (const room of new Set(cells)) {
    if (room !== 0) {
      rooms.set(roomOf(room), ringsOf(room, borders));
      near.set(roomOf(room), near.get(roomOf(room)) ?? new Set());
    }
  }
  /** From the grid with its free cells back to the grid. */
  const back = (points: Point[]): Point[] => points.map(([x, y]) => [x - PAD, y - PAD]);
  return {
    left,
    top,
    rooms: new Map([...rooms].map(([room, rings]) => [room, rings.map(back)])),
    open: open.map(back),
    walls: walls.map(back),
    marks: marksOf(seen, cells, wide).map((at) => (Math.floor(at / wide) - PAD) * width + (at % wide) - PAD),
    near,
    corners: cornersOf(cells, wide, near),
    of: { cells: told, left, top, width, height },
  };
}

/** Whether a point lies in a shape. */
export const isIn = (corners: readonly Point[], x: number, y: number): boolean =>
  corners.reduce((inside, [toX, toY], index) => {
    const [fromX, fromY] = corners.at(index - 1)!;
    return fromY > y !== toY > y && x < fromX + ((y - fromY) / (toY - fromY)) * (toX - fromX) ? !inside : inside;
  }, false);

/**
 * The room whose painted shape holds a place, in cells of a grid laid as `shiftOf` has it:
 * the cells that its outline fills, also the holes that it closed; null outside every room.
 */
export function paintedRoom(outline: Outline, grid: Parameters<typeof shiftOf>[1], x: number, y: number): number | null {
  const [across, down] = shiftOf(outline, grid);
  const [u, v] = [x - across, y - down];
  for (const [room, rings] of outline.rooms) {
    // Even-odd over all of its rings, as it is filled: in a hole is outside.
    if (rings.filter((ring) => isIn(ring, u, v)).length % 2 === 1) {
      return room;
    }
  }
  return null;
}

/** The closed lines around the marked cells of a grid, as far off them as those of the rooms; that of a hole goes the other way. */
export function ringsAround(marked: Uint8Array, width: number, height: number): Ring[] {
  const wide = width + 2;
  const cells = new Uint8Array(wide * (height + 2));
  marked.forEach((mark, at) => {
    cells[(Math.floor(at / width) + 1) * wide + (at % width) + 1] = mark;
  });
  const borders = bordersOf(cells, wide, height + 2);
  for (const border of borders) {
    border.points = tidied(simplified(border.points, TOLERANCE), border.loop, TOLERANCE);
  }
  return ringsOf(1, borders).map((ring) => ring.map(([x, y]): Point => [x - 1, y - 1]));
}

/**
 * How far an outline lies from the top left corner of another grid, in cells: it stays
 * where it is in the robot's frame when only the grid grew.
 */
export function shiftOf({ of }: Outline, { left, top, height }: { left: number; top: number; height: number }): Point {
  return [of.left - left, top + height - (of.top + of.height)];
}

/**
 * The outline of the next drawing: the one there was, the same object, while the rooms are
 * the same ones and none has changed by 1 % of its cells since that was made. The robot
 * tells other edges of the rooms at nearly every read of a clean, and neighbours share
 * their lines, so the whole map stays or none of it.
 */
export function nextOutline(old: Outline | null, d: Drawing): Outline {
  return old && isAlike(old, d) ? old : outlineOf(d);
}

function isAlike(old: Outline, d: Drawing): boolean {
  const cells = cellsOf(d);
  const { width, height } = d.payload;
  const [across, down] = shiftOf(old, d.payload);
  const was = old.of;
  const sizes = new Uint32Array(HOME_CELL + 1);
  const now = new Uint32Array(HOME_CELL + 1);
  const changed = new Uint32Array(HOME_CELL + 1);
  was.cells.forEach((room, at) => {
    sizes[room] += 1;
    // What the new grid has no cell for.
    const [x, y] = [(at % was.width) + across, Math.floor(at / was.width) + down];
    if (x < 0 || x >= width || y < 0 || y >= height) {
      changed[room] += 1;
    }
  });
  cells.forEach((room, at) => {
    now[room] += 1;
    const [x, y] = [(at % width) - across, Math.floor(at / width) - down];
    const before = x < 0 || x >= was.width || y < 0 || y >= was.height ? 0 : was.cells[y * was.width + x];
    if (before !== room) {
      changed[room] += 1;
      changed[before] += 1;
    }
  });
  return sizes.every((size, room) => room === 0 || (size > 0 === now[room] > 0 && (size === 0 || changed[room] < CHANGED * size)));
}

/** A number of a path: to a hundredth of a cell. */
const short = (value: number) => Math.round(value * 100) / 100;
const place = ([x, y]: Point) => `${short(x)} ${short(y)}`;

/**
 * The path of a line in SVG with its corners rounded; the ends of an open one stay where
 * they are. One that ends where it began is closed too.
 */
export function smoothPath(points: Point[], closed: boolean, radius = RADIUS): string {
  if (!closed && points.length > 3 && distance(points[0], points[points.length - 1]) === 0) {
    return smoothPath(points.slice(0, -1), true, radius);
  }
  /** Both sides of a corner, and the corner between them. */
  const corner = (before: Point, at: Point, after: Point): [string, string] => {
    const [a, b] = [distance(before, at), distance(at, after)];
    const by = Math.min(radius, a / 2, b / 2);
    if (by === 0) {
      return [place(at), ''];
    }
    const towards = ([x, y]: Point, long: number): Point => [at[0] + ((x - at[0]) * by) / long, at[1] + ((y - at[1]) * by) / long];
    return [place(towards(before, a)), `Q${place(at)} ${place(towards(after, b))}`];
  };
  const count = points.length;
  const corners = points.map((point, index): [string, string] =>
    closed || (index > 0 && index < count - 1)
      ? corner(points[(index + count - 1) % count], point, points[(index + 1) % count])
      : [place(point), ''],
  );
  return `${corners.map(([at, turn], index) => `${index === 0 ? 'M' : 'L'}${at}${turn}`).join('')}${closed ? 'Z' : ''}`;
}

/**
 * The part of the grid that holds the map: every cell that is not outside, with the margin
 * that core's picture gets (`mapShape` of ui/map-shape.ts), so that a drawing and a
 * picture of one map have the same place. Of each drawing: an outline that stays may be of
 * a smaller grid.
 */
export function boxOf(kinds: Uint8Array, width: number, height: number): Area {
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  kinds.forEach((kind, at) => {
    if (kind !== 0) {
      const [x, y] = [at % width, Math.floor(at / width)];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
    }
  });
  if (x1 === 0) {
    return { x0: 0, y0: 0, x1: width, y1: height };
  }
  const margin = Math.round(MARGIN * Math.max(x1 - x0, y1 - y0) * PICTURE_CELL) / PICTURE_CELL;
  return {
    x0: Math.max(0, x0 - margin),
    y0: Math.max(0, y0 - margin),
    x1: Math.min(width, x1 + margin),
    y1: Math.min(height, y1 + margin),
  };
}
