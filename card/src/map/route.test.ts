import { drawingOf, rows } from '../testing/maps';
import { routeOf } from './route';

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

  it('has the last 3 m apart, from the robot back', () => {
    // 60 cells are 3 m: 20 up, 30 along, and 10 of the 40 before.
    expect(route([[0, 0], [10, 0], [50, 0], [50, 10], [80, 10], [80, 30]].map(([x, y]) => [x, y] as const)).tail).toBe('M80 30L80 10L50 10L50 0');
    expect(route([[0, 0], [90, 0]]).tail).toBe('M90 0L30 0');
    expect(route([[0, 0], [30, 0], [30, 5]]).tail).toBe('M30 5L30 0L0 0');
  });

  it('is nothing for one point, or without a route', () => {
    const none = { full: '', dots: '', mop: '', tail: '' };
    expect(route([[4, 4]], [1])).toEqual(none);
    expect(routeOf(drawingOf(MAP))).toEqual(none);
  });
});
