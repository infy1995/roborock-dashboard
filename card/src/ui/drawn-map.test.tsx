import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { DashboardData } from '../card/panels';
import type { LivePayload, MapObstacles } from '../data/types';
import { createTranslator } from '../i18n';
import { nextModel, type MapModel } from '../map/model';
import { mount } from '../testing/fake-hass';
import { drawingOf, rows } from '../testing/maps';
import { clearAreas, drawnPicture, mapOnPage, ringOf, robotMin, UnderNames, useObstaclesOn } from './drawn-map';
import type { OverlayPlace } from './map-picture';

/** 40 x 20 cells: room 1, 10 cells of wall, room 2. The top left corner is x 10000 mm, y 6000 mm. */
const MAP = rows(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]);
const mm = (x: number, y: number) => [10000 + 50 * x, 6000 - 50 * y];
const pose = (x: number, y: number) => ({ x: mm(x, y)[0], y: mm(x, y)[1], angle: 0 });
const modelOf = (more: Parameters<typeof drawingOf>[1] = {}) => nextModel(null, drawingOf(MAP, more));

afterEach(() => document.body.replaceChildren());

describe('what stands in the frame of the map', () => {
  const PICTURE = { url: '/a', name: 'Downstairs' };
  const page = (
    { model = null, fallback = false, picture = PICTURE, failed = [] }: { model?: MapModel | null; fallback?: boolean; picture?: ReturnType<DashboardData['mapPicture']>; failed?: string[] },
    live: Partial<LivePayload> = {},
  ) => {
    const mapPicture = vi.fn(() => picture);
    const data = { mapDrawing: { model, fallback, name: '' } as DashboardData['mapDrawing'], mapPicture, failedPictures: new Set(failed), entityId: 'vacuum.robot' };
    const { picture: shown, noMap, entity } = mapOnPage(data, { map_entity: 'image.map', map_drawing: { map: 1, version: 'd1' }, ...live } as LivePayload);
    return { shown, noMap, entity, asked: mapPicture.mock.calls.length };
  };

  it('is a drawing, and nobody asks for a picture', () => {
    expect(page({ model: modelOf() })).toEqual({ shown: null, noMap: false, entity: 'image.map', asked: 0 });
  });

  it('is the frame alone while a drawing is on its way, never the picture', () => {
    expect(page({})).toMatchObject({ shown: 'held', noMap: false });
    // Also where core has none, as with its entity disabled.
    expect(page({ picture: null }, { map_entity: null })).toMatchObject({ shown: 'held', noMap: false, entity: 'vacuum.robot map 1' });
    // Nothing tells of a map: no frame waits for one.
    expect(page({ picture: null }, { map_entity: null, map_drawing: null })).toMatchObject({ shown: null, noMap: true, entity: '' });
    expect(page({}, { map_drawing: null })).toMatchObject({ shown: 'held', noMap: false });
  });

  it("is core's picture where there is surely no drawing", () => {
    expect(page({ fallback: true })).toMatchObject({ shown: PICTURE, noMap: false, entity: 'image.map' });
    expect(page({ fallback: true, failed: ['/a'] })).toMatchObject({ shown: PICTURE, noMap: true });
    expect(page({ fallback: true, picture: 'held' })).toMatchObject({ shown: 'held', noMap: false });
    expect(page({ fallback: true, picture: null }, { map_entity: null })).toMatchObject({ shown: null, noMap: true, entity: '' });
  });

  it('is kept by the map of the drawing where core has no entity of it', () => {
    expect(page({ model: modelOf({ map: 2 }) }, { map_entity: null }).entity).toBe('vacuum.robot map 2');
  });
});

describe('the drawing for the frame', () => {
  const t = createTranslator('en');
  const look = { shown: null, ring: new Set<number>(), aged: null };

  it('has the size of the grid and the part with the map, and the floors with their name', async () => {
    const walled = rows(['.'.repeat(40), 3], ['.....' + 'a'.repeat(30) + '.....', 14], ['.'.repeat(40), 3]);
    const model = nextModel(null, drawingOf(walled));
    const { width, height, box, floor } = drawnPicture({ model, fallback: false, name: 'Downstairs' }, { ...look, route: false }, t)!;
    expect([width, height, box]).toEqual([40, 20, model.box]);
    const svg = (await mount(<>{floor}</>)).querySelector('svg.map')!;
    expect(svg.getAttribute('aria-label')).toBe('Map: Downstairs');
    expect(drawnPicture({ model: null, fallback: false, name: '' }, { ...look, route: false }, t)).toBeNull();
  });

  it('has the way of the robot only where it is wanted', async () => {
    const model = nextModel(null, drawingOf(MAP, {}, { points: [[10100, 5900], [10500, 5500]] }));
    const ways = async (route: boolean) => {
      const { floor } = drawnPicture({ model, fallback: false, name: '' }, { ...look, route }, t)!;
      return (await mount(<>{floor}</>)).querySelectorAll('.map-way').length;
    };
    expect([await ways(true), await ways(false)]).toEqual([1, 0]);
  });
});

it('the ring in a clean is on the room of the robot, of a clean of rooms only on one of them', () => {
  const at = (x: number) => modelOf({ robot: pose(x, 10) });
  expect(ringOf(at(5), [])).toEqual({ room: 1 });
  expect(ringOf(at(30), [2, 1])).toEqual({ room: 2 });
  expect(ringOf(at(30), [1])).toEqual({ room: null, why: 'not of the clean' });
  expect(ringOf(at(20), [1])).toEqual({ room: null, why: 'no room' });
  expect([robotMin(true), robotMin(false)]).toEqual([19, 24]);
});

describe('what the names keep clear of', () => {
  // Ten pixels for a cell.
  const place = { shown: { width: 400, height: 200 }, scale: 1, settled: 1 } as OverlayPlace;
  const box = (x0: number, y0: number, x1: number, y1: number) => [mm(x0, y0), mm(x1, y0), mm(x1, y1), mm(x0, y1)];
  const limits = { no_go: [box(2, 2, 6, 6)], no_mop: null, walls: [], thresholds: [box(20, 10, 24, 11)], no_carpet: null };
  const px = ({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) => [x0 * 400, y0 * 200, x1 * 400, y1 * 200].map((one) => Math.round(one * 10) / 10);
  const areas = (more: Parameters<typeof modelOf>[0], what: { furniture: boolean; zones: boolean; dirty?: boolean; still?: boolean; least?: number }, at = place) => clearAreas(modelOf(more), at, 32, { dirty: false, still: false, least: 24, ...what }).map(px);

  it('is the dock, but not the robot while it moves', () => {
    const [dock, ...more] = areas({ dock: pose(20, 10), robot: pose(5, 5) }, { furniture: true, zones: true });
    expect(more).toEqual([]);
    expect([dock[0] < 200, dock[2] > 200, dock[1] < 100, dock[3] > 100]).toEqual([true, true, true, true]);
  });

  it('is the robot while it stands, as large as it is drawn', () => {
    const [robot] = areas({ robot: pose(5, 5) }, { furniture: false, zones: false, still: true });
    expect(robot).toEqual([15, 15, 85, 85]);
    // On a small map it is drawn larger than it is: 19 pixels.
    const small = { ...place, shown: { width: 40, height: 20 } } as OverlayPlace;
    const [drawn] = clearAreas(modelOf({ robot: pose(5, 5) }), small, 32, { furniture: false, dirty: false, zones: false, still: true, least: 19 });
    expect((drawn.x1 - drawn.x0) * 40).toBeCloseTo(19);
  });

  it('is the pin of the place that the vacuum is sent to, over that place', () => {
    expect(areas({ target: mm(20, 10) }, { furniture: false, zones: false })).toEqual([[184, 58, 216, 100]]);
    expect(areas({ target: mm(20, 10), robot: pose(5, 5), held: true }, { furniture: false, zones: false, still: true })).toEqual([]);
  });

  it('is a wall along all of it, also a slanted one, and no sign of a zone too narrow for one', () => {
    const only = { no_go: [box(2, 2, 4, 6)], no_mop: null, walls: [[mm(10, 5), mm(14, 8)]], thresholds: null, no_carpet: null };
    const along = areas({ limits: only }, { furniture: false, zones: true });
    expect([along[0], along.at(-1)]).toEqual([[95, 45, 105, 55], [135, 75, 145, 85]]);
    // Nothing fits between two of them, and none is far off the wall.
    along.slice(1).forEach((one, at) => expect(one[0]).toBeLessThan(along[at][2]));
    expect(areas({ limits: only }, { furniture: false, zones: false })).toEqual([]);
  });

  it('is the sign of each zone and each threshold with a little air, only while they are shown', () => {
    expect(areas({ limits }, { furniture: true, zones: true })).toEqual([[31, 31, 49, 49], [194, 94, 246, 116]]);
    expect(areas({ limits }, { furniture: true, zones: false })).toEqual([]);
    // A sign is as large at every zoom.
    expect(areas({ limits }, { furniture: true, zones: true }, { ...place, scale: 2 })[0]).toEqual([35.5, 35.5, 44.5, 44.5]);
  });

  it('is an icon that stands in its piece, which goes by the settled zoom', () => {
    const bed = { furniture: [{ kind: 45, points: box(9.25, 9.25, 10.75, 10.75) }] };
    const count = (at: Partial<OverlayPlace>, furniture = true) => areas(bed, { furniture, zones: false }, { ...place, ...at }).length;
    expect([count({}), count({ scale: 3 }), count({ scale: 3, settled: 3 }), count({ scale: 3, settled: 3 }, false)]).toEqual([0, 0, 1, 0]);
  });

  it('is no icon of a piece whose middle lies outside of the drawing', () => {
    const bed = (x: number) => areas({ furniture: [{ kind: 45, points: box(x - 4, 6, x + 4, 14) }] }, { furniture: true, zones: false }).length;
    expect([bed(-1), bed(41), bed(20)]).toEqual([0, 0, 1]);
  });

  it('is the icon of each dirty place, as large at every zoom, only while they are shown', () => {
    const spots = { dirty: [{ kind: 'dry' as const, points: box(8, 8, 12, 12) }] };
    // 22 px in the middle of it, at (100, 100).
    expect(areas(spots, { furniture: true, zones: false, dirty: true })).toEqual([[89, 89, 111, 111]]);
    expect(areas(spots, { furniture: true, zones: false, dirty: true }, { ...place, scale: 2 })).toEqual([[94.5, 94.5, 105.5, 105.5]]);
    expect(areas(spots, { furniture: true, zones: true })).toEqual([]);
  });

  it('is not known before the map is measured', () => {
    expect(clearAreas(modelOf({ dock: pose(20, 10) }), { ...place, shown: null }, 32, { furniture: true, dirty: true, zones: true, least: 24, still: true })).toEqual([]);
  });
});

describe('the icons under the names', () => {
  it('are those of the layers that are shown, and no piece of furniture has its own under a dirty place', async () => {
    const box = [mm(2, 2), mm(12, 2), mm(12, 12), mm(2, 12)];
    const model = modelOf({ furniture: [{ kind: 45, points: box }], dirty: [{ kind: 'dry', points: box }] });
    const whole = { width: 400, height: 200 };
    const place = { shown: whole, whole, scale: 1, settled: 1, seen: () => true, frame: null } as unknown as OverlayPlace;
    const icons = async (furniture: boolean, dirty: boolean) => {
      const root = await mount(<UnderNames model={model} shown={null} limits={null} place={place} names={[]} pins={[]} pin={32} layers={{ furniture, dirty }} />);
      return ['.map-furniture-icon', '.map-dirty-icon'].map((one) => root.querySelectorAll(one).length);
    };
    expect([await icons(true, true), await icons(true, false), await icons(false, true), await icons(false, false)]).toEqual([[0, 1], [1, 0], [0, 1], [0, 0]]);
  });
});

it('no piece of furniture has its icon beside the drawing', async () => {
  const bed = (x: number) => ({ kind: 45, points: [mm(x - 5, 2), mm(x + 5, 2), mm(x + 5, 12), mm(x - 5, 12)] });
  const whole = { width: 400, height: 200 };
  const place = { shown: whole, whole, scale: 1, settled: 1, seen: () => true, frame: null } as unknown as OverlayPlace;
  const root = await mount(
    <UnderNames model={modelOf({ furniture: [bed(-2), bed(42), bed(20)] })} shown={null} limits={null} place={place} names={[]} pins={[]} pin={32} layers={{ furniture: true, dirty: false }} />,
  );
  expect(root.querySelectorAll('.map-furniture-icon')).toHaveLength(1);
});

describe('the pins on a drawing', () => {
  const item = (key: string, more: object = {}) => ({ key, id: `uid-${key}`, type: 'shoes', code: 1, accuracy: 80, x: 0.1, y: 0.1, ...more });
  const told = (...items: object[]) => ({ width: 160, height: 80, items }) as unknown as MapObstacles;
  let seen: MapObstacles | null | undefined;
  const Probe = ({ model, live }: { model: MapModel | null; live: MapObstacles | null | undefined }) => {
    seen = useObstaclesOn(model, live);
    return null;
  };
  const page = document.createElement('div');
  const show = (model: MapModel | null, live: MapObstacles | null | undefined) => {
    act(() => render(<Probe model={model} live={live} />, page));
    return seen;
  };
  const pins = (...keys: string[]) => modelOf({ pins: keys.map((key, index) => ({ key, x: 0.25 * (index + 1), y: 0.5 })) });

  it('are those of the drawing, at its places, with what the live payload tells of each', () => {
    const live = told(item('b'), item('a'), item('gone'));
    expect(show(pins('a', 'b'), live)).toEqual({
      width: 160, height: 80,
      // One row lower, as the live payload has them.
      items: [{ ...item('a'), x: 0.25, y: 0.55 }, { ...item('b'), x: 0.5, y: 0.55 }],
    });
    expect(show(null, live)).toBe(live);
  });

  it('have no photo while the live payload does not know them, and keep their kind', () => {
    expect(show(pins('new'), told())!.items).toEqual([{ key: 'new', id: null, type: 'unknown', code: null, accuracy: null, x: 0.25, y: 0.55 }]);
    show(pins('a'), told(item('a')));
    expect(show(pins('a'), told())!.items).toEqual([{ ...item('a'), id: null, x: 0.25, y: 0.55 }]);
  });

  it('are the same as long as neither changed, and keep why there are none', () => {
    const [model, live] = [pins('a'), told(item('a'))];
    const first = show(model, live);
    expect(show({ ...model }, live)).toBe(first);
    expect([show(modelOf(), undefined), show(modelOf(), null)]).toEqual([undefined, null]);
  });
});
