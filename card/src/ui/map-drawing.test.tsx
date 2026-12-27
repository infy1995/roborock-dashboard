import { options, render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import type { Drawing } from '../data/map-drawing';
import { huesOf } from '../map/look';
import { HOME, nextOutline, outlineOf } from '../map/outline';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { drawingOf, rows } from '../testing/maps';
import { MapFloor, type ShownAge } from './map-drawing';
import { MapRobot, MapRoute } from './map-moving';
import { AGE_COLOURS, NO_AGE_COLOURS } from './room-choice';

const WALL = `${'a'.repeat(14)}#${'b'.repeat(15)}`;
const DOOR = `${'a'.repeat(15)}${'b'.repeat(15)}`;
/** Two rooms with a door, and something that stands in room 2. */
const MAP = rows([WALL, 6], [DOOR, 8], [WALL, 16]).map((row, y) => (y >= 20 && y < 23 ? `${row.slice(0, 21)}BBB${row.slice(24)}` : row));
const NO_RING: ReadonlySet<number> = new Set();

let page: HTMLElement;
beforeEach(() => {
  page = document.createElement('div');
  document.body.append(page);
});
afterEach(() => {
  render(null, page);
  page.remove();
});

interface Look {
  outline?: ReturnType<typeof outlineOf>;
  hues?: ReadonlyMap<number, number>;
  shown?: ReadonlySet<number> | null;
  ring?: ReadonlySet<number>;
  aged?: ReadonlyMap<number, ShownAge> | null;
}
const floor = (
  drawing: Drawing,
  { outline = outlineOf(drawing), hues = huesOf(outline, new Map([[1, 9], [2, 8]]), new Map()), shown = null, ring = NO_RING, aged = null }: Look = {},
) => (
  <MapFloor drawing={drawing} outline={outline} hues={hues} shown={shown} ring={ring} aged={aged} label="Map: Home">
    <MapRoute drawing={drawing} cleaning />
  </MapFloor>
);
const draw = (what: ComponentChildren) => act(() => render(what, page));
const find = (selector: string) => page.querySelector<SVGElement>(selector)!;
const colours = () => [...page.querySelectorAll<SVGElement>('.map-floor')].map((one) => [Number(one.dataset.room), one.style.getPropertyValue('--floor')]);

describe('the floors', () => {
  it('are one picture with a name, the whole grid large', () => {
    draw(floor(drawingOf(MAP)));
    const map = find('svg');
    expect([...map.classList]).toEqual(['map', 'map-drawing']);
    expect([map.getAttribute('role'), map.getAttribute('aria-label'), map.getAttribute('viewBox')]).toEqual(['img', 'Map: Home', '0 0 30 30']);
    expect([...map.children].map((one) => one.getAttribute('aria-hidden'))).toEqual(['true']);
  });

  it('lie under what stands on them, the way under the lines and the walls, and the ring on top', () => {
    const route = { points: [[10100, 5900], [10900, 5900], [10900, 5500]] as const, flags: [0, 1, 8] };
    draw(floor(drawingOf(MAP, {}, route), { ring: new Set([1]) }));
    const all = [...page.querySelectorAll('path')].filter((one) => !one.closest('defs, clipPath'));
    expect(all.map((one) => one.getAttribute('class'))).toEqual([
      'map-floor', 'map-floor', 'map-marks', 'map-mop', 'map-way', 'map-drive', 'map-tail', 'map-open', 'map-wall', 'map-ring',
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

  it('have the colours of the days instead, hatched where that is not known, without what stands on them', () => {
    draw(floor(drawingOf(MAP), { shown: new Set([2]), aged: new Map<number, ShownAge>([[1, 2]]) }));
    const id = find('pattern').id;
    expect(colours()).toEqual([[1, `rgb(${AGE_COLOURS[2].join(', ')})`], [2, `url(#${id})`]]);
    expect(find('[data-room="2"]').style.getPropertyValue('--floor-edge')).toBe(`rgb(${NO_AGE_COLOURS[0].join(', ')})`);
    expect([...page.querySelectorAll('pattern rect')].map((one) => one.getAttribute('fill'))).toEqual(NO_AGE_COLOURS.map((one) => `rgb(${one.join(', ')})`));
    expect(find('.map-marks')).toBeNull();
    draw(floor(drawingOf(MAP), { aged: new Map<number, ShownAge>([[1, 'none'], [2, 0]]) }));
    expect(colours()).toEqual([[1, `url(#${id})`], [2, `rgb(${AGE_COLOURS[0].join(', ')})`]]);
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
    draw([one, floor(drawingOf(MAP), { ring: new Set([1, 2]), aged: new Map() })]);
    const ids = [...page.querySelectorAll('[id]')].map(({ id }) => id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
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
    const first = drawingOf(MAP);
    const outline = outlineOf(first);
    draw(floor(first, { outline }));
    const path = find('.map-floor').getAttribute('d');
    const grown = drawingOf([...rows(['.'.repeat(30), 3]), ...MAP]);
    draw(floor(grown, { outline: nextOutline(outline, grown) }));
    expect(find('.map-floor').getAttribute('d')).toBe(path);
    expect(find('.map-floor').parentElement!.getAttribute('transform')).toBe('translate(0 3)');
    expect(find('.map-wall').parentElement!.getAttribute('transform')).toBe('translate(0 3)');
    // The floors that cut the trail of the mop too.
    expect(find('clipPath path').getAttribute('transform')).toBe('translate(0 3)');
    expect(find('svg').getAttribute('viewBox')).toBe('0 0 30 33');
  });
});

describe('the lines', () => {
  it('keep their width at every size and zoom by the stylesheet, without a new drawing', () => {
    const rules = [...MAP_DRAWING_STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, name, body]) => ({ name, body }));
    for (const line of ['.map-floor', '.map-open', '.map-wall', '.map-ring', '.map-way']) {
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
