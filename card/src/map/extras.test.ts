import type { MapDrawingPayload } from '../data/types';
import { drawingOf, payloadOf, rows } from '../testing/maps';
import { areaPath, carpetPath, dirtyOf, piecesOf } from './extras';

// The grid of testing/maps.ts: left 200, top 100; 40 cells wide and 20 high, so x 10000 mm and
// y 6000 mm are its top left corner, and 50 mm are a cell.
const MAP = rows(['a'.repeat(40), 20]);
const mm = (x: number, y: number) => [10000 + 50 * x, 6000 - 50 * y];
const box = (x0: number, y0: number, x1: number, y1: number) => [mm(x0, y0), mm(x1, y0), mm(x1, y1), mm(x0, y1)];

/** Where the lines of a path lead, without their rounded corners: the corners themselves. */
const cornersOf = (path: string) => [...path.matchAll(/Q(\S+) (\S+) /g)].map(([, x, y]) => `${x},${y}`).sort();
const carpets = (areas: number[][][] | null, cells: string[] | null = null) =>
  carpetPath(drawingOf(MAP, { carpets: { areas, cells: null, cells_known: true } }, null, cells));
/** The map with an `x` in these columns and rows. */
const marked = (x0: number, y0: number, x1: number, y1: number) =>
  MAP.map((_row, y) => Array.from({ length: 40 }, (_one, x) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? 'x' : '.')).join(''));

describe('the carpets', () => {
  it('are none where the map tells none, or does not know them', () => {
    expect(carpetPath(drawingOf(MAP))).toBe('');
    expect(carpets(null)).toBe('');
    expect(carpets([], MAP.map((row) => '.'.repeat(row.length)))).toBe('');
  });

  it('are the areas and the cells in one path', () => {
    const path = carpets([box(2, 2, 10, 8)], marked(20, 4, 30, 12));
    expect(path.match(/M/g)).toHaveLength(2);
    expect(cornersOf(path)).toEqual(['10,2', '10,8', '2,2', '2,8', '20,12', '20,4', '30,12', '30,4']);
  });

  it('are one shape without a hole where they lie on each other, whichever way their corners go', () => {
    const [one, other] = [box(2, 2, 20, 12), box(6, 4, 16, 10)];
    for (const inner of [other, [...other].reverse()]) {
      const path = carpets([one, inner], marked(4, 3, 12, 11));
      expect(path.match(/M/g)).toHaveLength(1);
      expect(cornersOf(path)).toEqual(['2,12', '2,2', '20,12', '20,2']);
    }
    // Side by side with a part of both.
    expect(cornersOf(carpets([one], marked(20, 2, 30, 12)))).toEqual(['2,12', '2,2', '30,12', '30,2']);
  });

  it('keep the angle of a turned one, and a hole that a carpet has', () => {
    const turned = cornersOf(carpets([[mm(20, 2), mm(28, 10), mm(20, 18), mm(12, 10)]])).map((corner) => corner.split(',').map(Number));
    for (const [x, y] of turned) {
      expect(Math.abs(Math.abs(x - 20) + Math.abs(y - 10) - 8)).toBeLessThanOrEqual(1.5);
    }
    const ring = marked(4, 2, 24, 18).map((row, y) => (y >= 6 && y < 14 ? `${row.slice(0, 10)}${'.'.repeat(8)}${row.slice(18)}` : row));
    const path = carpets(null, ring);
    expect(cornersOf(path)).toEqual(['10,14', '10,6', '18,14', '18,6', '24,18', '24,2', '4,18', '4,2']);
    // The line around the hole goes the other way, so that the hole stays one.
    const turns = path.split('M').slice(1).map((part) => {
      const points = [...`M${part}`.matchAll(/Q(\S+) (\S+) /g)].map(([, x, y]) => [Number(x), Number(y)]);
      return Math.sign(points.reduce((sum, [x, y], at) => sum + points.at(at - 1)![0] * y - x * points.at(at - 1)![1], 0));
    });
    expect(turns[0]).toBe(-turns[1]);
  });

  it('leave the cells of the drawing as they are: the areas go into a copy', () => {
    const drawing = drawingOf(MAP, { carpets: { areas: [box(2, 2, 10, 8)], cells: null, cells_known: true } }, null, marked(20, 4, 30, 12));
    const before = drawing.carpetCells!.slice();
    const path = carpetPath(drawing);
    expect(drawing.carpetCells).toEqual(before);
    expect(carpetPath(drawing)).toBe(path);
  });

  it('end with the grid', () => {
    expect(cornersOf(carpets([box(-5, -5, 6, 6), box(34, 15, 60, 60)]))).toEqual(['0,0', '0,6', '34,15', '34,20', '40,15', '40,20', '6,0', '6,6']);
  });
});

describe('the furniture', () => {
  const pieces = (furniture: MapDrawingPayload['furniture']) => piecesOf(payloadOf(MAP, { furniture }));

  it('has its shape with round corners, its middle and its sides, the short one first', () => {
    expect(pieces([{ kind: 45, points: box(2, 2, 12, 6) }, { kind: 51, points: box(20, 0, 21, 8) }])).toEqual([
      { kind: 45, path: 'M2 4Q2 2 4 2L10 2Q12 2 12 4L12 4Q12 6 10 6L4 6Q2 6 2 4Z', x: 7, y: 4, sides: [4, 10] },
      { kind: 51, path: 'M20 0.5Q20 0 20.5 0L20.5 0Q21 0 21 0.5L21 7.5Q21 8 20.5 8L20.5 8Q20 8 20 7.5Z', x: 20.5, y: 4, sides: [1, 8] },
    ]);
  });

  it('keeps its own angle', () => {
    const [piece] = pieces([{ kind: 63, points: [mm(10, 2), mm(14, 5), mm(8, 13), mm(4, 10)] }]);
    expect(piece.sides).toEqual([5, 10]);
    expect([piece.x, piece.y]).toEqual([9, 7.5]);
    expect(cornersOf(piece.path)).toEqual(['10,2', '14,5', '4,10', '8,13']);
  });

  it('is none where the map tells none, or does not know it', () => {
    expect([pieces([]), pieces(null)]).toEqual([[], []]);
  });
});

describe('the dirty places', () => {
  const dirty = [{ kind: 'wet' as const, points: box(2, 2, 12, 10) }];

  it('have their shape with round corners and their middle', () => {
    expect(dirtyOf(payloadOf(MAP, { dirty }))).toEqual([{ kind: 'wet', path: 'M2 5Q2 2 5 2L9 2Q12 2 12 5L12 7Q12 10 9 10L5 10Q2 10 2 7Z', x: 7, y: 6 }]);
  });

  it('are none where the map tells none, does not know them, or is held for a patrol', () => {
    expect([dirtyOf(payloadOf(MAP, { dirty: [] })), dirtyOf(payloadOf(MAP)), dirtyOf(payloadOf(MAP, { dirty, held: true }))]).toEqual([[], [], []]);
  });
});

describe('an area', () => {
  it('is a path with sharp corners in cells', () => {
    expect(areaPath(payloadOf(MAP), box(1, 2, 5.5, 4))).toBe('M1 2L5.5 2L5.5 4L1 4Z');
  });
});
