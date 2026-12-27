import { dice, fitOf, HOUSE, houseOf, type Rect } from '../testing/houses';
import { drawingOf, rows } from '../testing/maps';
import { outlineOf } from './outline';

/** A house cut into rooms by chance, with walls of one cell. */
const houseByChance = (random: () => number): Rect[] => {
  const cut = ([x0, y0, x1, y1]: Rect, times: number): Rect[] => {
    const upright = x1 - x0 > y1 - y0;
    const long = Math.max(x1 - x0, y1 - y0);
    if (times === 0 || long < 40) {
      return [[x0, y0, x1, y1]];
    }
    const at = Math.round(long * (0.3 + 0.4 * random()));
    return upright
      ? [...cut([x0, y0, x0 + at, y1], times - 1), ...cut([x0 + at + 1, y0, x1, y1], times - 1)]
      : [...cut([x0, y0, x1, y0 + at], times - 1), ...cut([x0, y0 + at + 1, x1, y1], times - 1)];
  };
  return cut([0, 0, 110 + Math.round(60 * random()), 80 + Math.round(40 * random())], 3);
};

describe('the outlines of a house', () => {
  it.each([0, 2, 5, 15, 30])('lie by its cells when it is turned by %s degrees', (degrees) => {
    const [plain, rough] = [0, 0.25].map((part) => {
      const drawing = houseOf(HOUSE, degrees, part);
      return fitOf(drawing, outlineOf(drawing));
    });
    expect(Math.max(plain.out, plain.into)).toBeLessThanOrEqual(2);
    // The cells that the robot got wrong stand out themselves.
    expect(Math.max(rough.out, rough.into)).toBeLessThanOrEqual(3.5);
    expect(Math.max(plain.share, rough.share)).toBeLessThan(0.015);
    expect([plain.twice, rough.twice]).toEqual([0, 0]);
  });

  it('lie by its cells whatever the house is like', () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const random = dice(seed);
      const drawing = houseOf(houseByChance(random), random() < 0.5 ? 6 * random() : 45 * random(), 0.4 * random(), random);
      const { out, into, twice } = fitOf(drawing, outlineOf(drawing));
      expect(Math.max(out, into), `seed ${seed}`).toBeLessThanOrEqual(4);
      expect(twice, `seed ${seed}`).toBe(0);
    }
  });

  it('are level and upright where it stands straight, also with rough edges', () => {
    for (const seed of [1, 2]) {
      const { rooms } = outlineOf(houseOf(HOUSE, 0, 0.4, dice(seed)));
      const lines = [...rooms.values()].flat().flatMap((ring) => ring.map((to, at) => [ring.at(at - 1)!, to]));
      const long = (all: typeof lines) => all.reduce((sum, [from, to]) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
      const slanted = lines.filter(([from, to]) => Math.min(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])) > 1e-6);
      expect(long(slanted) / long(lines), `seed ${seed}`).toBeLessThan(0.05);
    }
  });
});

describe('the wall of a room', () => {
  /** A room under a line from the left to the right that is so many cells lower at each of them, and the heights of its upper corners. */
  const topOf = (lower: readonly number[]) => {
    const picture = Array.from({ length: 24 }, (_, row) => lower.map((from) => (row >= from ? 'a' : '.')).join(''));
    const points = outlineOf(drawingOf(picture)).rooms.get(1)!.flat();
    return points.filter(([, y]) => y < 10).sort((one, other) => one[0] - other[0]);
  };

  it('stays slanted where it falls by three cells of twenty, and is level where by two of eight', () => {
    const slanted = topOf(Array.from({ length: 20 }, (_, at) => Math.floor(at / 5)));
    expect(slanted.at(-1)![1] - slanted[0][1]).toBeGreaterThanOrEqual(2);
    const level = topOf([0, 0, 0, 1, 1, 1, 2, 2]);
    expect(new Set(level.map(([, y]) => y)).size).toBe(1);
  });

  it('is straight over a notch that one round of smoothing leaves', () => {
    expect(topOf([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 2, 0, 1, 0])).toHaveLength(2);
  });

  it('keeps a corner that is cut out by three cells', () => {
    expect(topOf(Array.from({ length: 20 }, (_, at) => (at >= 17 ? 3 : 0))).map(String)).toEqual(['0,0', '17,3', '17,0', '20,3']);
  });
});

describe('a small part', () => {
  /** A home of room 1, 40 x 40 cells, with something else put on it, and the size of each room by its outline. */
  const sizes = (...put: readonly (readonly [string, number, number, number, number])[]) => {
    const picture = rows(['a'.repeat(40), 40]).map((row) => [...row]);
    for (const [letter, left, top, width, height] of put) {
      for (let at = 0; at < width * height; at += 1) {
        picture[top + Math.floor(at / width)][left + (at % width)] = letter;
      }
    }
    const { rooms } = outlineOf(drawingOf(picture.map((row) => row.join(''))));
    return Object.fromEntries([...rooms].map(([room, rings]) => [room, rings.map((ring) => {
      const twice = ring.reduce((sum, [x, y], at) => sum + ring.at(at - 1)![0] * y - x * ring.at(at - 1)![1], 0);
      return Math.round(Math.abs(twice) / 2);
    }).sort((one, other) => one - other)]));
  };

  it('of the floor goes to a room beside it, not to the outside that is around most of it', () => {
    // A part of room 2, 5 x 11 cells, at the edge of the home between nothing and room 1.
    const all = sizes(['.', 0, 0, 40, 20], ['b', 0, 0, 12, 12], ['b', 20, 9, 5, 11]);
    expect(all).toEqual({ 1: [855], 2: [144] });
  });

  it('goes with those that it touches: to the room beside one of them, or to the largest of them', () => {
    // 30 cells of room 1 and 42 of room 2 away from both rooms: no speck together.
    const away = ['.', 0, 0, 40, 25] as const;
    expect(sizes(away, ['b', 0, 0, 12, 12], ['a', 20, 5, 5, 6], ['b', 25, 5, 7, 6])).toEqual({ 1: [600], 2: [72, 144] });
    expect(sizes(away, ['b', 0, 0, 12, 12], ['a', 20, 5, 5, 4], ['b', 25, 5, 5, 4])).toEqual({ 1: [600], 2: [144] });
    // The upper one touches only the lower one, which touches room 1; and the other way round.
    expect(sizes(away, ['b', 0, 0, 12, 12], ['c', 20, 0, 10, 10], ['c', 20, 14, 7, 5], ['b', 20, 19, 7, 6])).toEqual({ 1: [677], 2: [144], 3: [100] });
    expect(sizes(['.', 0, 15, 40, 25], ['b', 0, 28, 12, 12], ['c', 20, 30, 10, 10], ['b', 20, 15, 7, 6], ['c', 20, 21, 7, 5])).toEqual({ 1: [677], 2: [144], 3: [100] });
  });

  it('is kept where it is all that there is of a room, whatever its size', () => {
    for (const [width, height] of [[1, 1], [3, 1], [2, 2], [6, 5], [8, 7]]) {
      const all = sizes(['b', 15, 12, width, height]);
      expect(all[2], `${width} x ${height}`).toEqual([width * height]);
      const alone = sizes(['.', 0, 0, 40, 20], ['b', 15, 5, width, height]);
      expect(alone[2], `${width} x ${height}`).toEqual([width * height]);
    }
    // Only the largest one of two.
    expect(sizes(['b', 5, 5, 6, 5], ['b', 25, 25, 7, 5])[2]).toEqual([35]);
  });
});
