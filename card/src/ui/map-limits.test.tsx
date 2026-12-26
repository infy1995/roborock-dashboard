import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import type { MapLimits } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { STYLES } from '../styles/styles';
import { hasLimits, LimitsLayer, LimitsLegend, limitsSaid } from './map-limits';
import type { OverlayPlace } from './map-picture';

const t = createTranslator('en');
/** A turned no-go zone, a no-mop zone and a wall that leaves the picture. */
const ALL: MapLimits = liveActive.map_limits;
const NONE: MapLimits = { no_go: [], no_mop: [], walls: [] };
/** A picture of 800 x 600 shown at half its size: a pixel of the screen has two of its units. */
const place = (more: Partial<OverlayPlace> = {}): OverlayPlace => ({
  natural: { width: 800, height: 600 },
  shown: { width: 400, height: 300 },
  whole: { width: 400, height: 300 },
  scale: 1,
  seen: () => true,
  taken: [],
  frame: document.createElement('div'),
  ...more,
});
const layer = (limits: MapLimits, at = place()) => mount(<LimitsLayer limits={limits} place={at} />);
const paths = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map((path) => path.getAttribute('d'));
const widths = (root: ParentNode) => [...root.querySelectorAll('.limit-line, .limit-edge')].map((path) => Number(path.getAttribute('stroke-width')));

describe('the no-go zones and the walls on the map', () => {
  it('stand by their own corners, a turned one turned, hidden from a screen reader and with no tap of their own', async () => {
    const root = await layer(ALL);
    const svg = root.querySelector('.map-cut svg.map.map-limits')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 800 600');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(paths(root, '.limit.no_go > .limit-line')).toEqual(['M100 150L250 135L260 210L110 225Z']);
    expect(paths(root, '.limit.no_mop > .limit-line')).toEqual(['M480 300L600 300L600 375L480 375Z']);
    // A line and a bar of 6 px to each side at both ends.
    expect(paths(root, '.limit.walls > .limit-line')).toEqual(['M400 450L810 450M400 438L400 462M810 438L810 462']);
  });

  it('tell the kinds apart by more than the colour: the line, the sign and no hatching', async () => {
    const root = await layer(ALL);
    expect(root.querySelector('.no_go > .limit-line')!.getAttribute('stroke-dasharray')).toBeNull();
    expect(root.querySelector('.no_mop > .limit-line')!.getAttribute('stroke-dasharray')).toBe('12 10');
    expect(root.querySelectorAll('.no_go > .limit-sign, .no_mop > .limit-sign')).toHaveLength(2);
    expect(root.querySelector('.walls > .limit-sign')).toBeNull();
    expect(root.querySelector('pattern')).toBeNull();
  });

  it('keep their lines and signs as large at every size and zoom', async () => {
    const whole = await layer(ALL);
    const zoomed = await layer(ALL, place({ scale: 4 }));
    expect(widths(whole)).toEqual([10, 5, 10, 5, 14, 8]);
    expect(widths(zoomed)).toEqual(widths(whole).map((width) => width / 4));
    const sign = (root: ParentNode) => root.querySelector('.no_mop > .limit-sign')!.getAttribute('transform');
    // 16 px in the middle of the zone, which is at (540, 337.5).
    expect(sign(whole)).toBe('translate(524 321.5) scale(2)');
    expect(sign(zoomed)).toBe('translate(536 333.5) scale(0.5)');
    // Not measured yet: as if the picture were shown at its own size.
    expect(widths(await layer(ALL, place({ shown: null })))[0]).toBe(5);
  });

  it('have no sign where the zone is narrower than 24 px on the screen', async () => {
    const wide = (width: number): MapLimits => ({ ...NONE, no_go: [[[0, 0], [width, 0], [width, 0.5], [0, 0.5]]] });
    expect((await layer(wide(23.9 / 400))).querySelector('.limit-sign')).toBeNull();
    expect((await layer(wide(24 / 400))).querySelector('.limit-sign')).not.toBeNull();
    expect((await layer(wide(12 / 400), place({ scale: 2 }))).querySelector('.limit-sign')).not.toBeNull();
    // A narrow zone that is turned has a large box around it, and is narrow all the same.
    const turned: MapLimits = { ...NONE, no_go: [[[0, 0.05], [0.0375, 0], [0.5375, 0.6667], [0.5, 0.7167]]] };
    expect((await layer(turned)).querySelector('.limit-sign')).toBeNull();
  });

  it('draw the bars of a slanted wall across it', async () => {
    // Down to the right at 45 degrees, so the bars go up to the right.
    const root = await layer({ ...NONE, walls: [[[0.25, 0.25], [0.5, 0.5833]]] }, place({ natural: { width: 800, height: 600 }, scale: 2 }));
    const [, first, second] = root.querySelector('.limit-line')!.getAttribute('d')!.split('M').slice(1).map((line) =>
      line.split('L').map((corner) => corner.split(' ').map(Number)),
    );
    for (const [[fromX, fromY], [toX, toY]] of [first, second]) {
      expect(toX - fromX).toBeCloseTo(-8.49, 1);
      expect(toY - fromY).toBeCloseTo(8.49, 1);
    }
  });

  it('are cut off at the edge of the map, not a little beyond it as the ring of a room', async () => {
    expect((await layer(ALL)).querySelector('.map-cut')!.matches('.flush')).toBe(true);
    expect(STYLES).toMatch(/\.map-cut\.flush, \.map-cut\.flush > div \{\s*inset: 0;/);
  });

  it('draw a wall without a length as a mark', async () => {
    const root = await layer({ ...NONE, walls: [[[0.5, 0.5], [0.5, 0.5]]] });
    expect(paths(root, '.limit-line')).toEqual(['M400 300L400 300M400 300L400 300M400 300L400 300']);
  });

  it('are counted under the map by kind, only those there are, with where they come from', async () => {
    const root = await mount(<LimitsLegend limits={ALL} t={t} />);
    expect(root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('No-go zones and walls');
    expect(texts(root, '.limits-kinds > span')).toEqual(['No-go zones: 1', 'No-mop zones: 1', 'Virtual walls: 1']);
    expect(root.querySelectorAll('.limits-kinds svg[aria-hidden="true"]')).toHaveLength(3);
    expect(root.textContent).toContain('From the last reading of the map. You can change them in the Roborock app.');
    const walls = await mount(<LimitsLegend limits={{ ...NONE, walls: [ALL.walls![0], ALL.walls![0]] }} t={t} />);
    expect(texts(walls, '.limits-kinds > span')).toEqual(['Virtual walls: 2']);
  });

  it('say of a kind that is not known that there is no data, never that there is none', async () => {
    const legend = async (limits: Partial<MapLimits>, language = 'en') =>
      texts(await mount(<LimitsLegend limits={{ ...NONE, ...limits }} t={createTranslator(language)} />), '.limits-kinds > span');
    expect(await legend({ no_go: ALL.no_go, no_mop: null })).toEqual(['No-go zones: 1', 'No-mop zones: no data']);
    expect(await legend({ no_go: null })).toEqual(['No-go zones: no data']);
    expect(await legend({ walls: null })).toEqual(['Virtual walls: no data']);
    expect(await legend({ no_mop: null }, 'pl')).toEqual(['Strefy bez mopowania: brak danych']);
    // The others are drawn all the same.
    expect((await layer({ ...ALL, no_mop: null })).querySelectorAll('.limit')).toHaveLength(2);
  });

  it('are none, not known or some', () => {
    expect([hasLimits(null), hasLimits(undefined), hasLimits(NONE), hasLimits(ALL)]).toEqual([false, false, false, true]);
    expect([limitsSaid(null), limitsSaid(undefined), limitsSaid(NONE), limitsSaid(ALL)]).toEqual([
      'not known',
      'not known',
      '0 no-go, 0 no-mop, 0 walls',
      '1 no-go, 1 no-mop, 1 walls',
    ]);
    const partly: MapLimits = { ...NONE, no_mop: null };
    expect([hasLimits(partly), limitsSaid(partly)]).toEqual([true, '0 no-go, no-mop not known, 0 walls']);
    expect(hasLimits({ no_go: null, no_mop: null, walls: null })).toBe(false);
  });
});
