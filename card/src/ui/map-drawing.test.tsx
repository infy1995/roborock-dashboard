import { options, render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import type { Drawing } from '../data/map-drawing';
import { huesOf } from '../map/look';
import { nextModel, pathsOf, type MapModel } from '../map/model';
import { HOME, nextOutline, outlineOf, type Outline } from '../map/outline';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { drawingOf, rows } from '../testing/maps';
import { EVERYTHING, hasFloors, MapFloor, PLAN, type PlanLayers, type ShownAge } from './map-drawing';
import { MapRobot, MapRoute } from './map-moving';
import { AGE_COLOURS, NO_AGE_COLOURS } from './room-choice';

const WALL = `${'a'.repeat(14)}#${'b'.repeat(15)}`;
const DOOR = `${'a'.repeat(15)}${'b'.repeat(15)}`;
/** Two rooms with a door, and something that stands in room 2. */
const MAP = rows([WALL, 6], [DOOR, 8], [WALL, 16]).map((row, y) => (y >= 20 && y < 23 ? `${row.slice(0, 21)}BBB${row.slice(24)}` : row));
const NO_RING: ReadonlySet<number> = new Set();

let page: HTMLElement;
beforeEach(() => {
  model = null;
  page = document.createElement('div');
  document.body.append(page);
});
afterEach(() => {
  render(null, page);
  page.remove();
});

interface Look {
  outline?: Outline;
  hues?: ReadonlyMap<number, number>;
  shown?: ReadonlySet<number> | null;
  ring?: ReadonlySet<number>;
  aged?: ReadonlyMap<number, ShownAge> | null;
  layers?: PlanLayers;
}
/** The model drawn last, as the card keeps it. */
let model: MapModel | null;
const floor = (
  drawing: Drawing,
  { outline = outlineOf(drawing), hues, shown = null, ring = NO_RING, aged = null, layers }: Look = {},
) => {
  model = nextModel(model, drawing);
  model = { ...model, outline, paths: pathsOf(outline), hues: hues ?? huesOf(outline, new Map([[1, 9], [2, 8]]), new Map()) };
  return (
    <MapFloor model={model} shown={shown} ring={ring} aged={aged} layers={layers} label="Map: Home">
      <MapRoute model={model} />
    </MapFloor>
  );
};
const draw = (what: ComponentChildren) => act(() => render(what, page));
const find = (selector: string) => page.querySelector<SVGElement>(selector)!;
/** The corners of a box in mm: their place on `MAP` in cells. */
const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [10000 + 50 * x, 6500 - 50 * y]);
const THINGS = {
  floors: { 1: { kind: 'wood', angle: 0 }, 2: { kind: 'tile', angle: 0 } } as const,
  carpets: { areas: [box(2, 2, 10, 8)], cells: null, cells_known: false },
  furniture: [{ kind: 45, points: box(18, 2, 26, 8) }],
  dirty: [{ kind: 'dry' as const, points: box(3, 12, 9, 18) }],
};
const colours = () => [...page.querySelectorAll<SVGElement>('.map-floor')].map((one) => [Number(one.dataset.room), one.style.getPropertyValue('--floor')]);

describe('the floors', () => {
  it('are one picture with a name, the whole grid large', () => {
    draw(floor(drawingOf(MAP)));
    const map = find('svg');
    expect([...map.classList]).toEqual(['map', 'map-drawing']);
    expect([map.getAttribute('role'), map.getAttribute('aria-label'), map.getAttribute('viewBox')]).toEqual(['img', 'Map: Home', '0 0 30 30']);
    expect([...map.children].map((one) => one.getAttribute('aria-hidden'))).toEqual(['true']);
  });

  it('lie under their patterns, the carpets and what stands on them, the way under the furniture and the walls, and the ring on top', () => {
    const route = { points: [[10100, 5900], [10900, 5900], [10900, 5500]] as const, flags: [0, 1, 8] };
    draw(floor(drawingOf(MAP, THINGS, route), { ring: new Set([1]), layers: EVERYTHING }));
    const all = [...page.querySelectorAll('path')].filter((one) => !one.closest('defs, clipPath'));
    expect(all.map((one) => one.getAttribute('class'))).toEqual([
      'map-floor', 'map-floor', 'map-pattern', 'map-pattern', 'map-carpet', 'map-marks', 'map-mop', 'map-way', 'map-drive edge', 'map-drive', 'map-piece', 'map-dirty', 'map-open', 'map-wall', 'map-ring',
    ]);
    // One row of what stands there is one box.
    expect(find('.map-marks').getAttribute('d')).toBe('M21 20h3v1h-3zM21 21h3v1h-3zM21 22h3v1h-3z');
  });

  it('have the colours of their rooms, and grey for a room that is not shown', () => {
    draw(floor(drawingOf(MAP)));
    expect(colours()).toEqual([[1, 'var(--rr-map-floor-0)'], [2, 'var(--rr-map-floor-1)']]);
    draw(floor(drawingOf(MAP), { shown: new Set([2]) }));
    expect(colours()).toEqual([[1, 'var(--rr-map-off)'], [2, 'var(--rr-map-floor-1)']]);
  });

  it('have the pattern of what they are made of, in the shape of the room, also of one that is not shown', () => {
    const patterns = () => [...page.querySelectorAll<SVGElement>('.map-pattern')].map((one) => [one.dataset.room, one.style.getPropertyValue('--pattern').slice(5, -1)] as const);
    const turnOf = (id: string) => page.querySelector(`pattern[id="${id}"]`)!.getAttribute('patternTransform');
    draw(floor(drawingOf(MAP, THINGS), { shown: new Set([2]) }));
    const [[one, planks], [two, tiles]] = patterns();
    expect([one, two]).toEqual(['1', '2']);
    expect([planks, tiles].map((id) => id.replace(/.*-/, ''))).toEqual(['planks', 'tiles']);
    expect(turnOf(planks)).toBeNull();
    expect(find('.map-pattern').getAttribute('d')).toBe(find('.map-floor').getAttribute('d'));
    // Along y the same planks turned. A room without a known floor is plain, and so is one that is not on the map.
    draw(floor(drawingOf(MAP, { floors: { 2: { kind: 'wood', angle: 90 }, 9: { kind: 'tile', angle: 0 } } })));
    const [[room, upright], ...more] = patterns();
    expect([room, more, turnOf(upright)]).toEqual(['2', [], 'rotate(90)']);
    // No pattern that nothing has.
    expect(page.querySelectorAll('pattern')).toHaveLength(1);
    draw(floor(drawingOf(MAP)));
    expect(page.querySelectorAll('pattern')).toHaveLength(0);
  });

  it('have the carpets inside the home only, and the furniture whole', () => {
    draw(floor(drawingOf(MAP, THINGS)));
    const carpet = find('.map-carpet');
    const clip = carpet.parentElement!.getAttribute('clip-path')!.slice(5, -1);
    expect(page.querySelectorAll(`[id="${clip}"] path`)).toHaveLength(2);
    expect(page.querySelector(`pattern[id="${carpet.style.getPropertyValue('--pattern').slice(5, -1)}"]`)).not.toBeNull();
    expect(carpet.getAttribute('d')).toContain('Q10 2 ');
    const piece = find('.map-piece');
    expect([piece.dataset.kind, piece.closest('[clip-path]')]).toEqual(['45', null]);
    expect(piece.getAttribute('d')).toContain('Q26 8 ');
  });

  it('have the colours of the days instead, hatched where that is not known, without what stands on them', () => {
    draw(floor(drawingOf(MAP, THINGS), { shown: new Set([2]), aged: new Map<number, ShownAge>([[1, 2]]) }));
    expect(page.querySelectorAll('.map-pattern, .map-carpet, .map-piece')).toHaveLength(0);
    const id = find('pattern').id;
    expect(colours()).toEqual([[1, `rgb(${AGE_COLOURS[2].join(', ')})`], [2, `url(#${id})`]]);
    expect(find('[data-room="2"]').style.getPropertyValue('--floor-edge')).toBe(`rgb(${NO_AGE_COLOURS[0].join(', ')})`);
    expect([...page.querySelectorAll('pattern rect')].map((one) => one.getAttribute('fill'))).toEqual(NO_AGE_COLOURS.map((one) => `rgb(${one.join(', ')})`));
    expect(find('.map-marks')).toBeNull();
    draw(floor(drawingOf(MAP), { aged: new Map<number, ShownAge>([[1, 'none'], [2, 0]]) }));
    expect(colours()).toEqual([[1, `url(#${id})`], [2, `rgb(${AGE_COLOURS[0].join(', ')})`]]);
  });

  it('are without the layers that are off, a room then in its plain colour', () => {
    const drawing = drawingOf(MAP, THINGS);
    const parts = (layers?: Partial<PlanLayers>) => {
      draw(floor(drawing, { layers: layers && { ...EVERYTHING, ...layers } }));
      return ['.map-pattern', '.map-carpet', '.map-piece', '.map-dirty', '.map-marks', 'pattern'].map((one) => page.querySelector(one) !== null);
    };
    expect(parts({})).toEqual([true, true, true, true, true, true]);
    const plain = colours();
    expect(parts({ floors: false })).toEqual([false, false, true, true, true, false]);
    expect(colours()).toEqual(plain);
    expect(parts({ furniture: false })).toEqual([true, true, false, true, true, true]);
    expect(parts({ dirty: false })).toEqual([true, true, true, false, true, true]);
    // With the days of When cleaned nothing of the rooms shows, whatever the layers say.
    draw(floor(drawing, { layers: EVERYTHING, aged: new Map<number, ShownAge>([[1, 2]]) }));
    expect(page.querySelector('.map-pattern, .map-carpet, .map-piece, .map-dirty, .map-marks')).toBeNull();
    // The plan alone, without the dirty places, unless they are asked for.
    expect([parts(), PLAN.dirty]).toEqual([[true, true, true, false, true, true], false]);
  });

  it('are known where a room of the map has one, or a carpet lies there', () => {
    const known = (more: object) => hasFloors(nextModel(null, drawingOf(MAP, more)));
    expect([known({}), known({ floors: { 9: THINGS.floors[1] } }), known({ floors: { 2: THINGS.floors[2] } }), known({ carpets: THINGS.carpets })]).toEqual([false, false, true, true]);
  });

  it('have dark walls and lines with a light rim under each with When cleaned, and no other time', () => {
    const lines = () => [...page.querySelectorAll('.map-open, .map-wall')].map((one) => [one.getAttribute('class'), one.getAttribute('d')]);
    draw(floor(drawingOf(MAP)));
    const [[, open], [, wall]] = lines();
    expect([lines().length, find('.map-rimmed')]).toEqual([2, null]);
    draw(floor(drawingOf(MAP), { aged: new Map<number, ShownAge>([[1, 2]]) }));
    expect(lines()).toEqual([['map-open rim', open], ['map-open', open], ['map-wall rim', wall], ['map-wall', wall]]);
    expect(find('.map-rimmed').contains(find('.map-wall'))).toBe(true);
  });

  it('have the ring of a room inside that room', () => {
    draw(floor(drawingOf(MAP), { ring: new Set([2]) }));
    const ring = find('.map-ring');
    expect(ring.dataset.room).toBe('2');
    const clip = ring.getAttribute('clip-path')!.slice(5, -1);
    expect(page.querySelector(`#${clip} path`)!.getAttribute('d')).toBe(ring.getAttribute('d'));
    expect(ring.getAttribute('d')).toBe(find('.map-floor[data-room="2"]').getAttribute('d'));
  });

  it('are one colour without a ring on a map without rooms', () => {
    const home = drawingOf(rows([`${'#'}${'_'.repeat(28)}#`, 20]), { map_rooms_version: null });
    draw(floor(home, { shown: new Set([1]), ring: new Set([HOME, 1]) }));
    expect(colours()).toEqual([[HOME, 'var(--rr-map-floor-0)']]);
    expect([find('.map-ring'), find('.map-open')]).toEqual([null, null]);
  });

  it('are an empty map where the grid is', () => {
    draw(floor(drawingOf(rows(['....', 4]))));
    expect(colours()).toEqual([]);
    expect(find('svg')).not.toBeNull();
  });

  it('have no name in common with those of another map on the page', () => {
    const one = floor(drawingOf(MAP), { ring: new Set([1, 2]), aged: new Map() });
    draw([one, floor(drawingOf(MAP), { ring: new Set([1, 2]), aged: new Map() }), floor(drawingOf(MAP, THINGS)), floor(drawingOf(MAP, THINGS))]);
    const ids = [...page.querySelectorAll('[id]')].map(({ id }) => id);
    expect(ids).toHaveLength(16);
    expect(new Set(ids).size).toBe(16);
  });
});

describe('a new drawing', () => {
  /** How often each part of the floors was drawn. */
  let drawn: Record<string, number>;
  const before = options.vnode;
  beforeEach(() => {
    drawn = { 'map-marks': 0, 'map-wall': 0, 'map-way': 0 };
    options.vnode = (node) => {
      before?.(node);
      const name = (node.props as { class?: string }).class ?? '';
      if (name in drawn) {
        drawn[name] += 1;
      }
    };
  });
  afterEach(() => {
    options.vnode = before;
  });

  const at = (x: number) => ({ x, y: 5000, angle: 0 });
  const map = (robot: number, points: readonly (readonly [number, number])[], more = {}) =>
    drawingOf(MAP, { robot: at(robot), ...more }, { points });
  const home = (drawing: Drawing, look: Look) => (
    <div>
      {floor(drawing, look)}
      <MapRobot drawing={drawing} cleaning min={24} />
    </div>
  );

  it('with the robot elsewhere draws the way and the robot only, and the floors stay the same elements', () => {
    const first = map(10200, [[10100, 5900], [10200, 5900]]);
    const outline = outlineOf(first);
    draw(home(first, { outline, ring: new Set([1]), shown: new Set([1]) }));
    const [svg, room, robot] = [find('svg.map'), find('.map-floor'), find('.map-robot')];
    const next = map(10900, [[10100, 5900], [10900, 5900]], { version: 'd2' });
    draw(home(next, { outline: nextOutline(outline, next), ring: new Set([1]), shown: new Set([1]) }));
    expect(drawn).toEqual({ 'map-marks': 1, 'map-wall': 1, 'map-way': 2 });
    expect([find('svg.map') === svg, find('.map-floor') === room, find('.map-robot') === robot]).toEqual([true, true, true]);
    expect(find('.map-robot').style.getPropertyValue('--x')).toBe('0.6');
    expect(find('.map-way').getAttribute('d')).toBe('M2 12L18 12');
  });

  it('with another floor, carpet or piece of furniture draws them again, and with the same ones it does not', () => {
    const outline = outlineOf(drawingOf(MAP));
    const cells = MAP.map((row, y) => row.replace(/./g, y < 9 ? 'x' : '.'));
    const next = (more: object, marked: string[] | null = null, layers = EVERYTHING) => draw(home(drawingOf(MAP, { ...THINGS, ...more }, null, marked), { outline, layers }));
    next({});
    // Another answer: `decodeDrawing` keeps the objects that are equal.
    next({ version: 'd2' });
    expect(drawn['map-wall']).toBe(1);
    // One of them alone each time, and back: a step from one to the next would change two at once.
    const now = () => [page.querySelectorAll('.map-pattern').length, find('.map-carpet').getAttribute('d'), page.querySelectorAll('.map-piece').length];
    const [patterns, carpet, pieces] = now();
    next({ floors: { 1: { kind: 'tile', angle: 0 } } });
    expect(now()).toEqual([1, carpet, pieces]);
    next({});
    next({ carpets: { ...THINGS.carpets, areas: [box(2, 2, 6, 6)] } });
    expect(now()).toEqual([patterns, expect.stringContaining('Q6 6 '), pieces]);
    next({});
    next({}, cells);
    expect(now()).toEqual([patterns, expect.stringContaining('Q30 9 '), pieces]);
    next({});
    next({ furniture: [] });
    expect(now()).toEqual([patterns, carpet, 0]);
    next({});
    expect(now()).toEqual([patterns, carpet, pieces]);
    expect(drawn['map-wall']).toBe(9);
    next({ dirty: [] });
    expect(page.querySelector('.map-dirty')).toBeNull();
    next({});
    expect(page.querySelectorAll('.map-dirty')).toHaveLength(1);
    // The same drawing with other layers.
    for (const layer of ['furniture', 'floors', 'dirty'] as const) {
      next({}, null, { ...EVERYTHING, [layer]: false });
      expect(page.querySelectorAll({ furniture: '.map-piece', floors: '.map-pattern', dirty: '.map-dirty' }[layer]), layer).toHaveLength(0);
      next({});
    }
    next({}, null, { ...EVERYTHING });
    expect(drawn['map-wall']).toBe(17);
  });

  it('with other rooms chosen, another ring or other days draws them again', () => {
    const drawing = map(10200, []);
    const outline = outlineOf(drawing);
    const looks: Look[] = [{}, { shown: new Set([1]) }, { shown: new Set([2]) }, { ring: new Set([2]) }, { ring: new Set([1]) }, { aged: new Map([[1, 0]]) }, { aged: new Map([[1, 1]]) }, { aged: new Map([[1, 1]]) }];
    looks.forEach((look) => draw(home(drawing, { outline, ...look })));
    // The last one is as the one before it; with the colours of the days nothing stands on the floors.
    expect([drawn['map-wall'], drawn['map-marks']]).toEqual([7, 5]);
    // Other shapes in the same place, as after a change of a room.
    draw(home(drawing, { outline: { ...outline, walls: [[[1, 1], [9, 1]]] }, aged: new Map([[1, 1]]) }));
    expect(find('.map-wall').getAttribute('d')).toBe('M1 1L9 1');
  });

  it('with other colours of the same shapes draws them again, and with the same ones it does not', () => {
    const drawing = map(10200, []);
    const outline = outlineOf(drawing);
    const hues = [[0, 1], [0, 1], [2, 1]].map(([one, other]) => new Map([[1, one], [2, other]]));
    hues.forEach((of) => draw(home(drawing, { outline, hues: of })));
    expect(colours()).toEqual([[1, 'var(--rr-map-floor-2)'], [2, 'var(--rr-map-floor-1)']]);
    expect(drawn['map-wall']).toBe(2);
  });

  it('on a grid that grew puts the same shapes where they were', () => {
    const first = drawingOf(MAP, THINGS);
    const outline = outlineOf(first);
    draw(floor(first, { outline }));
    const path = find('.map-floor').getAttribute('d');
    const grown = drawingOf([...rows(['.'.repeat(30), 3]), ...MAP], THINGS);
    draw(floor(grown, { outline: nextOutline(outline, grown) }));
    expect(find('.map-floor').getAttribute('d')).toBe(path);
    expect(find('.map-floor').parentElement!.getAttribute('transform')).toBe('translate(0 3)');
    expect(find('.map-wall').parentElement!.getAttribute('transform')).toBe('translate(0 3)');
    // What the robot tells in mm goes with it.
    expect([find('.map-carpet'), find('.map-piece')].map((one) => one.getAttribute('d')!.match(/Q\S+ \S+/)![0])).toEqual(['Q2 5', 'Q18 5']);
    // The floors that cut the trail of the mop too.
    expect(find('clipPath path').getAttribute('transform')).toBe('translate(0 3)');
    expect(find('svg').getAttribute('viewBox')).toBe('0 0 30 33');
  });

  it.each([
    ['right', MAP.map((row) => `${row}${'.'.repeat(14)}`), {}],
    ['down', [...MAP, ...rows(['.'.repeat(30), 14])], { top: 86 }],
  ])('on a grid that grew %s, with the same shapes, has the whole of a carpet that ended with the grid', (_, picture, more) => {
    const things = { ...THINGS, carpets: { ...THINGS.carpets, areas: [box(20, 20, 40, 40)] } };
    const outline = outlineOf(drawingOf(MAP));
    draw(floor(drawingOf(MAP, things), { outline }));
    const cut = find('.map-carpet').getAttribute('d');
    const grown = drawingOf(picture, { ...things, ...more });
    draw(floor(grown, { outline: nextOutline(outline, grown) }));
    const whole = find('.map-carpet').getAttribute('d');
    render(null, page);
    draw(floor(grown));
    expect(find('.map-carpet').getAttribute('d')).toBe(whole);
    expect(whole).not.toBe(cut);
  });
});

describe('the lines', () => {
  it('keep their width at every size and zoom by the stylesheet, without a new drawing', () => {
    const rules = [...MAP_DRAWING_STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, name, body]) => ({ name, body }));
    for (const line of ['.map-floor', '.map-open', '.map-wall', '.map-dirty', '.map-ring', '.map-way']) {
      const rule = rules.find(({ name, body }) => name.includes(line) && body.includes('vector-effect'))!;
      expect(rule.body, line).toContain('vector-effect: non-scaling-stroke');
      expect(rule.body, line).toMatch(/stroke-width: calc\(.*var\(--unzoom, 1\)\)/);
    }
    // The trail is as wide as the mop on the floor.
    expect(rules.find(({ name }) => name.includes('.map-mop'))!.body).not.toContain('vector-effect');
  });
  it('and the names over them keep their colours where colours are forced; names over a picture do not', () => {
    const [, names] = MAP_DRAWING_STYLES.match(/([^{}]*)\{\s*forced-color-adjust: none;/)!;
    page.innerHTML = '<div class="map-view"><svg class="map-drawing"/><i class="map-room"></i></div><div class="map-view"><img><i class="map-room"></i></div>';
    const left = names.replace(/\/\*[^]*?\*\//, '').trim();
    expect([...page.querySelectorAll('.map-drawing, .map-room')].map((one) => one.matches(left))).toEqual([true, true, false]);
  });
});
