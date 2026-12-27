import { drawingOf, rows } from '../testing/maps';
import { keepClear, nearRoom, roomAtRobot } from './places';

/** 40 x 20 cells: room 1 on the left, 10 cells of wall, room 2. The top left corner is x 10000 mm, y 6000 mm. */
const MAP = rows(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]);
const at = (x: number, y: number, angle: number | null = 0) => ({ x: 10000 + 50 * x, y: 6000 - 50 * y, angle });
const spot = ({ x, y }: { x: number; y: number }): [number, number] => [x, y];

describe('the room nearest to a tap', () => {
  const near = (map: string[], x: number, y: number, reach = 3) => nearRoom(drawingOf(map).grid!, x / map[0].length, y / map.length, reach);

  it('is the one of the cell, else the one next to a wall, up to three cells away', () => {
    expect([near(MAP, 14.5, 10), near(MAP, 15.5, 10), near(MAP, 17.5, 10), near(MAP, 18.5, 10)]).toEqual([1, 1, 1, null]);
    expect([near(MAP, 21.5, 10), near(MAP, 22.5, 10), near(MAP, 24.5, 10)]).toEqual([null, 2, 2]);
    // Three across and three down are farther than three.
    const corner = rows(['a.....', 1], ['......', 5]);
    expect([near(corner, 2.5, 2.5), near(corner, 3.5, 3.5)]).toEqual([1, null]);
  });

  it('is the one whose cell is nearest to the spot where two are as many cells away', () => {
    const thin = rows(['aaa#bbb', 5]);
    expect([near(thin, 3.4, 2.5), near(thin, 3.6, 2.5)]).toEqual([1, 2]);
  });

  it('is found at the edges of the map, and none beside it', () => {
    const edge = rows(['aaaa', 1], ['....', 6], ['bbbb', 1]);
    expect([near(edge, 0, 1.5), near(edge, 3.9, 6.5)]).toEqual([1, 2]);
    // Not on the far side of the map, where the row before ends and the next one begins.
    const sides = ['.......b', '........', '........', '........', 'a.......'];
    expect([near(sides, 0.5, 1.9, 1), near(sides, 7.5, 3.1, 1), near(sides, 3.5, 0.5, 1)]).toEqual([null, null, null]);
    expect([near(MAP, 41, 10), near(MAP, -1, 10), near(MAP, 5, 20)]).toEqual([null, null, null]);
  });
});

describe('the room of the robot', () => {
  it('is where it stands, also at a wall', () => {
    expect(roomAtRobot(drawingOf(MAP, { robot: at(30, 10) }))).toBe(2);
    expect(roomAtRobot(drawingOf(MAP, { robot: at(16.5, 10) }))).toBe(1);
    expect(roomAtRobot(drawingOf(MAP, { robot: at(20, 10) }))).toBeNull();
  });
  it('is none without a robot or without rooms', () => {
    expect(roomAtRobot(drawingOf(MAP))).toBeNull();
    expect(roomAtRobot(drawingOf(MAP, { robot: at(30, 10), map_rooms_version: null }))).toBeNull();
  });
});

describe('what the names keep clear of', () => {
  const box = (corners: readonly (readonly [number, number])[]) => corners.map(([x, y]) => spot(at(x, y)));
  const limits = { no_go: null, no_mop: null, walls: null, thresholds: null, no_carpet: null };

  it('is the dock with a robot on it, turned as it stands', () => {
    const rounded = ({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) => [x0, y0, x1, y1].map((one) => Math.round(one * 1000) / 1000);
    // To the right the tower ends 2.1 radii behind, and 1.25 to both sides.
    const right = keepClear(drawingOf(MAP, { dock: at(20, 10) })).dock!;
    expect(rounded(right)).toEqual([12.65, 5.625, 23.5, 14.375]);
    // Upwards it is below.
    const up = keepClear(drawingOf(MAP, { dock: at(20, 10, 90) })).dock!;
    expect(rounded(up)).toEqual([15.625, 6.5, 24.375, 17.35]);
    expect(keepClear(drawingOf(MAP, { dock: at(20, 10, null) }))).toEqual({ dock: right, robot: null, signs: [] });
    // As large as the robot is drawn.
    expect(rounded(keepClear(drawingOf(MAP, { dock: at(20, 10) }), { radius: 7 }).dock!)).toEqual([5.3, 1.25, 27, 18.75]);
  });

  it('is the robot, as large as it is drawn', () => {
    const drawing = drawingOf(MAP, { robot: at(20, 10, 90) });
    expect(keepClear(drawing).robot).toEqual({ x0: 16.5, y0: 6.5, x1: 23.5, y1: 13.5 });
    expect(keepClear(drawing, { radius: 5 }).robot).toEqual({ x0: 15, y0: 5, x1: 25, y1: 15 });
  });

  it('is no zone that is too narrow for a sign', () => {
    const drawing = drawingOf(MAP, { limits: { ...limits, no_go: [box([[2, 2], [6, 2], [6, 4], [2, 4]]), box([[20, 2], [24, 2], [24, 6], [20, 6]])] } });
    const signs = (signed: number) => keepClear(drawing, { signed }).signs.map(({ x0 }) => x0);
    expect([signs(2), signs(2.1), signs(4.1)]).toEqual([[4, 22], [22], []]);
  });

  it('is the middle of each zone, of the part on the map where it reaches past it', () => {
    const zones = {
      ...limits,
      no_go: [box([[2, 2], [6, 2], [6, 4], [2, 4]]), box([[-10, 0], [4, 0], [4, 10], [-10, 10]]), box([[-9, 0], [-5, 0], [-5, 9], [-9, 9]])],
      no_mop: [box([[30, 10], [34, 10], [34, 14], [30, 14]])],
      walls: [box([[1, 1], [9, 9]])],
      no_carpet: [box([[20, 2], [24, 2], [24, 6], [20, 6]])],
    };
    const points = keepClear(drawingOf(MAP, { limits: zones })).signs;
    expect(points.map(({ x0, y0 }) => [x0, y0])).toEqual([[4, 3], [2, 5], [32, 12], [22, 4]]);
    points.forEach(({ x0, y0, x1, y1 }) => expect([x1, y1]).toEqual([x0, y0]));
  });

  it('is nothing without a dock and zones', () => {
    expect(keepClear(drawingOf(MAP, { limits }))).toEqual({ dock: null, robot: null, signs: [] });
  });
});
