import frames from '../../demo/scenarios/cleaning/frames.json';
import { decodeDrawing, type Drawing } from '../data/map-drawing';
import type { MapDrawingPayload } from '../data/types';
import { drawingOf, rows } from '../testing/maps';
import { boxOf, HOME, nextOutline, outlineOf, paintedRoom, shiftOf, smoothPath, type Outline, type Point } from './outline';

/** The made-up house of the demo. */
const house = async (): Promise<Drawing> => {
  const reply = frames.frames[0].replies.find(({ request }) => request.type === 'roborock_dashboard/map_drawing')!;
  return (await decodeDrawing(reply.result as unknown as MapDrawingPayload))!;
};

const line = (...parts: readonly (readonly [string, number])[]) => parts.map(([letter, times]) => letter.repeat(times)).join('');
/** The corners of a closed line from the upper left one on, without what stands there twice. */
const corners = (points: readonly Point[]): string[] => {
  const once = points.filter(([x, y], at) => {
    const [beforeX, beforeY] = points.at(at - 1)!;
    return x !== beforeX || y !== beforeY;
  });
  return once.map(String).sort();
};
const square = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(String).sort();
const sorted = (lines: readonly (readonly Point[])[]) => lines.map((points) => [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(String).join(' ')).sort();

const WALL = line(['a', 12], ['#', 1], ['b', 12]);
const DOOR = line(['a', 13], ['b', 12]);
const TWO_ROOMS = rows([WALL, 6], [DOOR, 8], [WALL, 6]);

describe('two rooms with a door', () => {
  const outline = outlineOf(drawingOf(TWO_ROOMS));

  it('share one line, open in the door and a wall on both its sides', () => {
    expect(sorted(outline.open)).toEqual(['13,6 13,14']);
    const inner = outline.walls.filter((points) => points.every(([x]) => x === 13));
    expect(sorted(inner)).toEqual(['13,0 13,6', '13,14 13,20']);
    expect(outline.near).toEqual(new Map([[1, new Set([2])], [2, new Set([1])]]));
  });

  it('have every point of that line in common, and no room is that of the outside', () => {
    expect([...outline.rooms.keys()]).toEqual([1, 2]);
    const [one, other] = [outline.rooms.get(1)!, outline.rooms.get(2)!];
    expect([one.length, other.length]).toEqual([1, 1]);
    expect(corners(one[0])).toEqual(square(0, 0, 13, 20));
    expect(corners(other[0])).toEqual(square(13, 0, 25, 20));
  });

  it('keep their corners where three areas meet, so that no gap shows there', () => {
    const path = smoothPath(outline.rooms.get(1)![0], true);
    expect(path).toMatch(/[ML]13 0(?!\d)/);
    expect(path).toMatch(/[ML]13 20(?!\d)/);
    // The two others are rounded by 1.6 cells.
    expect(path.match(/Q/g)).toHaveLength(2);
  });

  it('have no wall where they only touch without one, nor in a shorter one than five cells', () => {
    expect(outlineOf(drawingOf(rows([DOOR, 20]))).walls.some((points) => points.every(([x]) => x === 13))).toBe(false);
    const short = outlineOf(drawingOf(rows([DOOR, 8], [WALL, 4], [DOOR, 8])));
    expect(sorted(short.open)).toEqual(['13,0 13,20']);
    const long = outlineOf(drawingOf(rows([DOOR, 8], [WALL, 5], [DOOR, 8])));
    expect(sorted(long.open)).toEqual(['13,0 13,8', '13,13 13,21']);
  });

  it('touch over a wall of two cells, and not over a wide gap', () => {
    const between = (gap: number) => outlineOf(drawingOf(rows([line(['a', 12], ['#', gap], ['b', 12]), 20]))).near.get(1)!.size;
    expect([between(1), between(2), between(6)]).toEqual([1, 1, 0]);
  });

  it('share the far side of a wall of two cells, straight, also where it is ragged', () => {
    const first = (picture: string[]) => corners(outlineOf(drawingOf(picture)).rooms.get(1)![0]);
    const wall = (between: string) => line(['a', 24], [between, 1], ['b', 24]);
    expect(first(rows([wall('##'), 40]))).toEqual(square(0, 0, 26, 40));
    // The robot told the near cell of the wall as outside for a part of it, longer than a small hole.
    expect(first(rows([wall('##'), 10], [wall('.#'), 40], [wall('##'), 10]))).toEqual(square(0, 0, 26, 60));
  });

  it('meet at a corner only, where at most one cell lies between them', () => {
    const { near, corners: met } = outlineOf(drawingOf(rows([line(['a', 12], ['#', 2], ['b', 12]), 12], [line(['#', 26]), 2], [line(['c', 12], ['#', 2], ['d', 12]), 12])));
    expect(near.get(1)).toEqual(new Set([2, 3]));
    expect(met).toEqual(new Map([[1, new Set([4])], [2, new Set([3])], [3, new Set([2])], [4, new Set([1])]]));
    const apart = (gap: number) =>
      outlineOf(drawingOf(rows([line(['a', 12], ['.', 12 + gap]), 12], [line(['.', 24 + gap]), gap], [line(['.', 12 + gap], ['b', 12]), 12]))).corners.get(1)!.size;
    expect([apart(0), apart(1), apart(2)]).toEqual([1, 1, 0]);
  });

  it('have one wall over a gap of up to four cells', () => {
    // The places along the line are a cell apart: three open cells leave four of them between two walls.
    const inner = (gap: number) =>
      outlineOf(drawingOf(rows([WALL, 8], [DOOR, gap], [WALL, 8]))).walls.filter((points) => points.every(([x]) => x === 13)).length;
    expect([inner(3), inner(4), inner(5)]).toEqual([1, 1, 2]);
  });

  it('take what the laser saw within three cells of the line as their wall', () => {
    const at = (x: number) => {
      const row = line(['a', 13], ['b', 12]);
      const near = row.slice(0, x) + (x < 13 ? 'A' : 'B') + row.slice(x + 1);
      return outlineOf(drawingOf(rows([near, 20]))).open.length;
    };
    expect([at(9), at(10), at(15), at(16)]).toEqual([1, 0, 0, 1]);
  });
});

describe('the outline of a room', () => {
  const roomOf = (picture: string[], more = {}) => outlineOf(drawingOf(picture, more)).rooms;

  it('is straight along a wall with teeth of one cell, on every side', () => {
    const picture = rows([line(['.', 24]), 2], [line(['.', 2], ['a', 20], ['.', 2]), 20], [line(['.', 24]), 2]).map((row) => [...row]);
    for (const at of [5, 9, 14]) {
      [picture[1][at], picture[22][at], picture[at][1], picture[at][22]] = ['a', 'a', 'a', 'a'];
      [picture[2][at + 3], picture[21][at + 3], picture[at + 3][2], picture[at + 3][21]] = ['.', '.', '.', '.'];
    }
    const rings = roomOf(picture.map((row) => row.join(''))).get(1)!;
    expect(rings).toHaveLength(1);
    expect(corners(rings[0])).toEqual(square(2, 2, 22, 22));
  });

  it('levels a wall that leans a little, with the walls that hang together with it', () => {
    // Two rooms whose upper wall is one cell lower to the right, as of a map that is turned a little.
    const picture = rows([line(['a', 15], ['.', 25]), 1], [line(['a', 20], ['b', 20]), 20]);
    const outline = outlineOf(drawingOf(picture));
    const tops = [...outline.rooms.values()].flatMap((rings) => rings[0].filter(([, y]) => y < 10).map(([, y]) => y));
    expect(new Set(tops).size).toBe(1);
  });

  it('begins at a corner, also where the uppermost cells are a step in the wall', () => {
    const rings = roomOf(rows([line(['.', 6], ['a', 24]), 1], [line(['a', 30]), 20])).get(1)!;
    expect(rings[0]).toHaveLength(4);
  });

  it('keeps the six corners of an L', () => {
    const rings = roomOf(rows([line(['a', 10], ['.', 10]), 10], [line(['a', 20]), 10])).get(1)!;
    expect(rings).toHaveLength(1);
    expect(corners(rings[0])).toEqual([[0, 0], [10, 0], [10, 10], [20, 10], [20, 20], [0, 20]].map(String).sort());
  });

  it('loses an island of 59 cells and keeps one of 61', () => {
    const island = (width: number, extra: number) =>
      rows([line(['.', 40]), 2], [line(['a', 12], ['.', 5], ['a', width], ['.', 23 - width]), 5], [line(['a', 12], ['.', 5], ['a', extra], ['.', 23 - extra]), 1], [line(['a', 12], ['.', 28]), 4]);
    expect(roomOf(island(10, 9)).get(1)).toHaveLength(1);
    expect(roomOf(island(11, 6)).get(1)).toHaveLength(2);
  });

  it('has a hole as a second line, and none for a small one', () => {
    const hole = (size: number) =>
      rows([line(['a', 30]), 10], [line(['a', 10], ['.', size], ['a', 20 - size]), size], [line(['a', 30]), 20 - size]);
    const rings = roomOf(hole(9)).get(1)!;
    expect(rings.map(corners).sort((a, b) => a.length - b.length || a[0].localeCompare(b[0]))).toEqual([square(0, 0, 30, 30), square(10, 10, 19, 19)]);
    expect(roomOf(hole(7)).get(1)).toHaveLength(1);
  });

  it('is closed at the edge of the grid, whole', () => {
    const rings = roomOf(rows([line(['a', 10]), 10])).get(1)!;
    expect(rings.map(corners)).toEqual([square(0, 0, 10, 10)]);
  });

  it('is one of the whole home on a map without rooms, with its walls and without open lines', () => {
    const picture = rows([line(['#', 30]), 1], [line(['#', 1], ['_', 12], [':', 8], ['?', 8], ['#', 1]), 20], [line(['#', 30]), 1]);
    const outline = outlineOf(drawingOf(picture, { map_rooms_version: null }));
    expect([...outline.rooms.keys()]).toEqual([HOME]);
    expect(outline.rooms.get(HOME)!.map(corners)).toEqual([square(1, 1, 29, 21)]);
    expect(outline.open).toEqual([]);
    expect(outline.walls).toHaveLength(1);
    expect(outline.near.get(HOME)!.size).toBe(0);
    // With rooms the scan and the inside are no floor.
    expect(roomOf(rows([line(['a', 10], ['_', 10], [':', 10]), 10])).get(1)!.map(corners)).toEqual([square(0, 0, 10, 10)]);
  });

  it('is none on an empty grid', () => {
    const outline = outlineOf(drawingOf(rows(['.....', 5])));
    expect([outline.rooms.size, outline.open.length, outline.walls.length, outline.marks.length]).toEqual([0, 0, 0, 0]);
    expect(boxOf(new Uint8Array(25), 5, 5)).toEqual({ x0: 0, y0: 0, x1: 5, y1: 5 });
  });

  it('is there for each of four rooms that meet in one place, and for one that lies in another', () => {
    const four = roomOf([...rows([line(['a', 10], ['b', 10]), 10]), ...rows([line(['b', 10], ['a', 10]), 10])]);
    expect([...four].map(([room, rings]) => [room, rings.flat().length > 0])).toEqual([[1, true], [2, true]]);
    const within = outlineOf(drawingOf(rows([line(['a', 30]), 10], [line(['a', 10], ['b', 10], ['a', 10]), 10], [line(['a', 30]), 10])));
    expect(within.rooms.get(1)).toHaveLength(2);
    expect(within.rooms.get(2)!.map(corners)).toEqual([square(10, 10, 20, 20)]);
    expect(within.open).toHaveLength(1);
  });
});

describe('what stands in a room', () => {
  const room = (cells: readonly (readonly [number, number])[]) => {
    const picture = rows([line(['a', 24]), 24]).map((row) => [...row]);
    cells.forEach(([x, y]) => (picture[y][x] = 'A'));
    return outlineOf(drawingOf(picture.map((row) => row.join('')))).marks;
  };
  const block = (x: number, y: number, width: number, height: number) =>
    Array.from({ length: width * height }, (_, at): [number, number] => [x + (at % width), y + Math.floor(at / width)]);

  it('is what the laser saw deep in it, from six cells together on', () => {
    expect(room(block(10, 10, 3, 2)).sort((a, b) => a - b)).toEqual(block(10, 10, 3, 2).map(([x, y]) => y * 24 + x));
    expect(room(block(10, 10, 5, 1))).toEqual([]);
    // Corner to corner is together.
    expect(room([0, 1, 2, 3, 4, 5].map((at): [number, number] => [8 + at, 8 + at]))).toHaveLength(6);
  });

  it('is there also where it fills nearly a whole hall', () => {
    const picture = rows([line(['a', 410]), 5], [line(['a', 5], ['A', 400], ['a', 5]), 400], [line(['a', 410]), 5]);
    expect(outlineOf(drawingOf(picture)).marks).toHaveLength(160_000);
  });

  it('is not what stands by its wall', () => {
    expect(room(block(0, 6, 4, 8))).toEqual([]);
    expect(room(block(4, 6, 1, 8))).toHaveLength(8);
  });
});

describe('the place of the map on its grid', () => {
  it("is that of core's picture of the demo house", async () => {
    // The opaque part of map-0.png (736 x 496, 4 px a cell) is 0, 8 to 728, 488; with a margin of
    // 15 px mapShape shows all of it.
    const { payload, kinds } = await house();
    expect(boxOf(kinds, payload.width, payload.height)).toEqual({ x0: 0, y0: 0, x1: 184, y1: 124 });
  });

  it('is every cell that is not outside and 2 % of the longer side, in whole pixels of the picture', () => {
    // 100 x 40 cells are 400 x 160 px: 8 px around; 90 are 360 px: 7.2, so 7.
    const map = (width: number) => drawingOf(rows([line(['.', 150]), 20], [line(['.', 20], [':', width], ['.', 130 - width]), 40], [line(['.', 150]), 20]));
    expect(boxOf(map(100).kinds, 150, 80)).toEqual({ x0: 18, y0: 18, x1: 122, y1: 62 });
    expect(boxOf(map(90).kinds, 150, 80)).toEqual({ x0: 18.25, y0: 18.25, x1: 111.75, y1: 61.75 });
  });
});

describe('the outline of the next drawing', () => {
  /** Room 1 of 40 x 30 cells with `missing` of them gone, one after another along its lower edge. */
  const room = (missing: number, letter = 'a') => {
    const cells = [...line([letter, 1200])].map((one, at) => (at >= 1200 - missing ? '.' : one));
    return Array.from({ length: 30 }, (_, y) => cells.slice(y * 40, (y + 1) * 40).join(''));
  };

  it('is the same one below 1 % of the cells of each room, and a new one from there on', () => {
    const first = nextOutline(null, drawingOf(room(0)));
    expect(nextOutline(first, drawingOf(room(11), { version: 'd2' }))).toBe(first);
    expect(nextOutline(first, drawingOf(room(12)))).not.toBe(first);
  });

  it('adds up small steps against the cells it was made of', () => {
    let outline: Outline = outlineOf(drawingOf(room(0)));
    const made: number[] = [];
    for (let step = 1; step <= 10; step += 1) {
      const next = nextOutline(outline, drawingOf(room(step * 6)));
      if (next !== outline) {
        made.push(step);
      }
      outline = next;
    }
    expect(made).toEqual([2, 4, 6, 8, 10]);
  });

  it('is a new one with a room more or less, however small, or with another number', () => {
    const two = room(0).map((row, y) => (y === 0 ? 'b' + row.slice(1) : row));
    const first = outlineOf(drawingOf(room(0)));
    expect(nextOutline(first, drawingOf(two))).not.toBe(first);
    const both = outlineOf(drawingOf(two));
    expect(nextOutline(both, drawingOf(room(0)))).not.toBe(both);
    expect(nextOutline(first, drawingOf(room(0, 'b')))).not.toBe(first);
  });

  it('is the same one when only the grid grew, and lies as far on as it grew', () => {
    const first = outlineOf(drawingOf(room(0)));
    const empty = '.'.repeat(40);
    const above = drawingOf([empty, empty, empty, ...room(0)]);
    expect(nextOutline(first, above)).toBe(first);
    expect(shiftOf(first, above.payload)).toEqual([0, 3]);
    // Below, the lowest row of the grid is another one.
    const below = drawingOf([...room(0), empty], { top: 99 });
    expect(nextOutline(first, below)).toBe(first);
    expect(shiftOf(first, below.payload)).toEqual([0, 0]);
    const beside = drawingOf(room(0).map((row) => `..${row}`), { left: 198 });
    expect(nextOutline(first, beside)).toBe(first);
    expect(shiftOf(first, beside.payload)).toEqual([2, 0]);
  });

  it('knows nothing of the place of the map on the grid, which is of each drawing', () => {
    const first = drawingOf([...rows(['.'.repeat(40), 5]), ...room(0)]);
    const grown = drawingOf([...rows(['.'.repeat(40), 15]), ...room(0)]);
    const outline = outlineOf(first);
    expect(nextOutline(outline, grown)).toBe(outline);
    expect(outline).not.toHaveProperty('box');
    // 2 % of 40 cells are 3 px of the picture.
    const box = ({ kinds, payload }: Drawing) => boxOf(kinds, payload.width, payload.height);
    expect([box(first), box(grown)]).toEqual([{ x0: 0, y0: 4.25, x1: 40, y1: 35 }, { x0: 0, y0: 14.25, x1: 40, y1: 45 }]);
  });

  it('is a new one when the room moved in the frame of the robot, or lost its cells with the grid', () => {
    const first = outlineOf(drawingOf(room(0)));
    expect(nextOutline(first, drawingOf(room(0), { top: 101 }))).not.toBe(first);
    expect(nextOutline(first, drawingOf(room(0).slice(1)))).not.toBe(first);
  });
});

describe('the path of a line', () => {
  const corner: Point[] = [[0, 0], [10, 0], [10, 10]];
  it('has its corners rounded and its ends where they are', () => {
    expect(smoothPath(corner, false)).toBe('M0 0L8.4 0Q10 0 10 1.6L10 10');
    expect(smoothPath(corner, false, 3)).toBe('M0 0L7 0Q10 0 10 3L10 10');
    // At most half of a short side.
    expect(smoothPath([[0, 0], [2, 0], [2, 10]], false)).toBe('M0 0L1 0Q2 0 2 1L2 10');
  });
  it('is closed where the line is, or ends where it began', () => {
    const triangle = smoothPath(corner, true);
    expect(triangle).toMatch(/^M1\.13 1\.13Q0 0 1\.6 0L.*Z$/);
    expect(smoothPath([...corner, corner[0]], false)).toBe(triangle);
  });
});

describe('the demo house', () => {
  it('has straight walls and a door to the hallway in each room', async () => {
    const outline = outlineOf(await house());
    expect([...outline.rooms.keys()].sort()).toEqual([16, 17, 18, 19, 20, 21, 22]);
    for (const [room, rings] of outline.rooms) {
      expect(rings, String(room)).toHaveLength(1);
      const points = rings[0];
      points.forEach(([x, y], at) => {
        const [beforeX, beforeY] = points.at(at - 1)!;
        expect(x === beforeX || y === beforeY, `${room}: ${x} ${y}`).toBe(true);
      });
    }
    expect(outline.open).toHaveLength(6);
    expect([...outline.near.get(18)!].sort()).toEqual([16, 17, 19, 20, 21, 22]);
  });
});

describe('the room of a painted place', () => {
  it('is found where the outline lies on a grid that grew, and is none outside every room', () => {
    const drawing = drawingOf(rows(['.'.repeat(30), 4], [`..${'a'.repeat(12)}${'b'.repeat(14)}..`, 12], ['.'.repeat(30), 4]));
    const outline = outlineOf(drawing);
    // Five cells more on the left and three more above: what was at (x, y) is at (x + 5, y + 3).
    const grid = { left: drawing.payload.left - 5, top: drawing.payload.top, height: drawing.payload.height + 3 };
    const at = (x: number, y: number) => paintedRoom(outline, grid, x + 5, y + 3);
    expect([at(8, 10), at(20, 10), at(1, 10), at(8, 1)]).toEqual([1, 2, null, null]);
  });

  it('is the inner one in a room that another one encloses', () => {
    const drawing = drawingOf(rows(['a'.repeat(30), 10], ['a'.repeat(9) + 'b'.repeat(12) + 'a'.repeat(9), 10], ['a'.repeat(30), 10]));
    const outline = outlineOf(drawing);
    const at = (x: number, y: number) => paintedRoom(outline, drawing.payload, x, y);
    expect([at(4, 15), at(15, 15)]).toEqual([1, 2]);
  });
});
