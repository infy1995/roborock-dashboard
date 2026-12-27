import { drawingOf, rows } from '../testing/maps';
import { isMopped, MOP_WIDTH, routeOf } from './route';

// The grid of testing/maps.ts: left 200, top 100; 100 cells wide and 20 high, so x 10000 mm and
// y 6000 mm are its top left corner, and 50 mm are a cell.
const MAP = rows(['a'.repeat(100), 20]);
/** The route through these places, in cells. */
const route = (places: readonly (readonly [number, number])[], flags?: number[]) =>
  routeOf(drawingOf(MAP, {}, { points: places.map(([x, y]) => [10000 + 50 * x, 6000 - 50 * y] as const), flags }));

describe('the way of the robot', () => {
  it('is full where it cleaned, dotted where it drove, and wide where it mopped', () => {
    const places = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0]] as const;
    // Its first flag is that of no way. 9 drove with the mop down: dots and a trail.
    const drawn = route(places, [0, 0, 1, 9, 8, 2, 1]);
    expect(drawn.full).toBe('M0 0L1 0L2 0M5 0L6 0');
    expect(drawn.dots).toBe('M2 0L3 0L4 0L5 0');
    expect(drawn.mop).toBe('M1 0L2 0L3 0M5 0L6 0');
  });

  it.each([2, 4, 8, 10, 12, 14])('is dotted for the flag %i', (flag) => {
    expect(route([[0, 0], [1, 0]], [0, flag])).toMatchObject({ full: '', dots: 'M0 0L1 0', mop: '' });
  });

  it('is one full line without a mop where the robot gave no flags', () => {
    expect(route([[0, 0], [1.5, 0], [1.5, 2]])).toMatchObject({ full: 'M0 0L1.5 0L1.5 2', dots: '', mop: '' });
  });

  it('is nothing for one point, or without a route', () => {
    const none = { full: '', dots: '', mop: '' };
    expect(route([[4, 4]], [1])).toEqual(none);
    expect(routeOf(drawingOf(MAP))).toEqual(none);
  });
});

describe('the mopped floor', () => {
  /** With the mop from 10,5 to 20,5 and on the spot at 40,5; driving from there to 60,5. */
  const places = [[10, 5], [20, 5], [40, 5], [40, 5], [60, 5]] as const;
  const drawing = (flags?: number[]) => drawingOf(MAP, {}, { points: places.map(([x, y]) => [10000 + 50 * x, 6000 - 50 * y] as const), flags });

  it.each([
    [15, 5, true],
    [15, 5 + MOP_WIDTH / 2 - 0.1, true],
    [15, 5 + MOP_WIDTH / 2 + 0.1, false],
    // Past the ends of the line, which are round.
    [7, 5, true],
    [7, 2, false],
    [22.5, 7.5, false],
    [41, 6, true],
    [50, 5, false],
    [30, 5, false],
  ])('at %f, %f: %s', (x, y, mopped) => {
    // The first flag is that of no way.
    expect(isMopped(drawing([1, 1, 0, 9, 8]), x, y)).toBe(mopped);
  });

  it('is nowhere without a route or its flags', () => {
    expect([isMopped(drawing(), 15, 5), isMopped(drawingOf(MAP), 15, 5)]).toEqual([false, false]);
  });
});
