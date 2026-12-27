import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import type { MapLimits } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { STYLES } from '../styles/styles';
import { ICONS } from './icons';
import { hasLimits, LimitsLayer, LimitsLegend, limitsSaid } from './map-limits';
import type { OverlayPlace } from './map-picture';

const t = createTranslator('en');
/** A turned no-go zone, a no-mop zone and a wall that leaves the picture. */
const ALL: MapLimits = liveActive.map_limits;
const UNKNOWN: MapLimits = { no_go: null, no_mop: null, walls: null };
const NONE: MapLimits = { no_go: [], no_mop: [], walls: [] };
/** A picture of 800 x 600 shown at half its size: a pixel of the screen has two of its units. */
const place = (more: Partial<OverlayPlace> = {}): OverlayPlace => ({
  natural: { width: 800, height: 600 },
  shown: { width: 400, height: 300 },
  whole: { width: 400, height: 300 },
  scale: 1,
  settled: 1,
  view: { x0: -0.125, y0: -0.125, x1: 1.125, y1: 1.125 },
  wholeView: { x0: -0.125, y0: -0.125, x1: 1.125, y1: 1.125 },
  seen: () => true,
  taken: [],
  frame: document.createElement('div'),
  ...more,
});
const layer = (limits: Parameters<typeof LimitsLayer>[0]['limits'], at = place()) => mount(<LimitsLayer limits={limits} place={at} />);
const paths = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map((path) => path.getAttribute('d'));
const widths = (root: ParentNode) => [...root.querySelectorAll('.limit-line, .limit-edge')].map((path) => Number(path.getAttribute('stroke-width')));

describe('the no-go zones and the walls on the map', () => {
  it('stand by their own corners, a turned one turned, hidden from a screen reader and with no tap of their own', async () => {
    const root = await layer(ALL);
    const svg = root.querySelector('svg.map-limits')!;
    expect(svg.getAttribute('viewBox')).toBe('-100 -75 1000 750');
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
    const mark = root.querySelector('.no_mop > .limit-sign > .limit-mark')!;
    expect(mark.getAttribute('d')).toBe(ICONS.noMop);
    // The icon of 24 in the middle of the round sign of 16.
    expect(mark.getAttribute('transform')).toBe('translate(1.7 1.7) scale(.525)');
    expect(root.querySelector('pattern')).toBeNull();
  });

  it('show where a carpet is not treated as one, dotted, with a crossed rug, under the others', async () => {
    const zone = [[0.5, 0.5], [0.75, 0.5], [0.75, 0.75], [0.5, 0.75]];
    const root = await layer({ ...ALL, no_carpet: [zone] });
    expect(root.querySelector('.map-limits > .limit')!.classList.contains('no_carpet')).toBe(true);
    const line = root.querySelector('.no_carpet > .limit-line')!;
    expect([line.getAttribute('d'), line.getAttribute('stroke-dasharray')]).toEqual(['M400 300L600 300L600 450L400 450Z', '0 10']);
    const sign = root.querySelector('.no_carpet > .limit-sign')!;
    expect([sign.querySelector('.limit-mark')!.getAttribute('d'), sign.querySelectorAll('.limit-cross')]).toMatchObject([ICONS.carpets, { length: 2 }]);
    // Not in the live payload, and not known on an older map.
    expect((await layer({ ...ALL, no_carpet: null })).querySelector('.no_carpet')).toBeNull();
  });

  describe('the thresholds', () => {
    // 200 x 20 of the picture, whose units are half a pixel of the screen.
    const SILL = [[0.5, 0.5], [0.75, 0.5], [0.75, 0.5333333333], [0.5, 0.5333333333]];
    const sill = (root: ParentNode) => {
      const rect = root.querySelector('.thresholds > .limit-sill')!;
      return [rect.parentElement!.getAttribute('transform'), ...['x', 'y', 'width', 'height'].map((name) => Number(rect.getAttribute(name)))];
    };

    it('are ladders along their doorway, at least 10 px high, with rungs about 7 px apart', async () => {
      const root = await layer({ ...NONE, thresholds: [SILL] });
      expect(sill(root)).toEqual(['translate(500 310) rotate(0)', -100, -10, 200, 20]);
      const rungs = root.querySelector('.limit-rungs')!.getAttribute('d')!;
      expect([rungs.match(/M/g)!.length, rungs.slice(0, 14)]).toEqual([14, 'M-92.86 -6v12M']);
      // The threshold itself is higher once the map is enlarged.
      expect(sill(await layer({ ...NONE, thresholds: [SILL] }, place({ scale: 4 })))).toEqual(['translate(500 310) rotate(0)', -100, -10, 200, 20]);
      expect(sill(await layer({ ...NONE, thresholds: [SILL] }, place({ scale: 0.5 })))[4]).toBe(40);
    });

    it('lie across where their longer side does, whichever corner comes first', async () => {
      const upright = [[0.5, 0.5], [0.5125, 0.5], [0.5125, 0.75], [0.5, 0.75]];
      expect(sill(await layer({ ...NONE, thresholds: [upright] }))).toEqual(['translate(405 375) rotate(90)', -75, -10, 150, 20]);
    });

    it('have a row in the legend after the others, as the zones without carpets have, only where there are some', async () => {
      const legend = async (more: object, base: MapLimits = NONE) => mount(<LimitsLegend limits={{ ...base, ...more }} t={t} />);
      const all = await legend({ no_carpet: [SILL, SILL], thresholds: [SILL] }, ALL);
      expect(texts(all, '.legend-rows > span')).toEqual(['No-go zones: 1', 'No-mop zones: 1', 'Virtual walls: 1', 'No-carpet zones: 2', 'Thresholds: 1']);
      // The signs of the map: the crossed rug, and a ladder of two rungs.
      const signs = [...all.querySelectorAll('.legend-rows svg')];
      expect(signs[3].querySelectorAll('.limit-disc.no_carpet, .limit-cross')).toHaveLength(3);
      expect(signs[4].querySelector('.limit-rungs')!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
      expect(texts(await legend({ no_carpet: [], thresholds: [SILL] }), '.legend-rows > span')).toEqual(['Thresholds: 1']);
      const polish = await mount(<LimitsLegend limits={{ ...NONE, no_carpet: [SILL], thresholds: [SILL] }} t={createTranslator('pl')} />);
      expect(texts(polish, '.legend-rows > span')).toEqual(['Strefy bez dywanu: 1', 'Progi: 1']);
    });

    it('are none on the map and have no row where they are not known, never a 0', async () => {
      expect((await layer({ ...ALL, thresholds: null })).querySelector('.thresholds')).toBeNull();
      const root = await mount(<LimitsLegend limits={{ ...ALL, thresholds: null, no_carpet: null }} t={t} />);
      expect(texts(root, '.legend-rows > span')).toEqual(['No-go zones: 1', 'No-mop zones: 1', 'Virtual walls: 1']);
    });

    it('do not offer the switch by being known as none where no kind of the others is known', () => {
      expect([hasLimits({ ...UNKNOWN, thresholds: [], no_carpet: [] }), hasLimits({ ...UNKNOWN, thresholds: [] }), hasLimits({ ...UNKNOWN, no_carpet: [] })]).toEqual([false, false, false]);
    });

    it('stand alone in the legend where no kind of the others is known: no word of those', async () => {
      const alone = { ...UNKNOWN, thresholds: [SILL], no_carpet: [] };
      expect([hasLimits(alone), hasLimits({ ...UNKNOWN, no_carpet: [SILL] })]).toEqual([true, true]);
      expect(texts(await mount(<LimitsLegend limits={alone} t={t} />), '.legend-rows > span')).toEqual(['Thresholds: 1']);
      expect(texts(await mount(<LimitsLegend limits={{ ...alone, no_mop: [] }} t={t} />), '.legend-rows > span')).toEqual([
        'No-go zones: no data', 'Virtual walls: no data', 'Thresholds: 1',
      ]);
    });

    it('alone offer the switch of the zones; so does a zone without carpets', () => {
      const alone = { ...NONE, thresholds: [SILL] };
      expect([hasLimits(alone), hasLimits({ ...NONE, no_carpet: [SILL] }), hasLimits(ALL)]).toEqual([true, true, true]);
      expect([hasLimits({ ...NONE, thresholds: [], no_carpet: null }), hasLimits({ ...UNKNOWN, thresholds: null, no_carpet: null })]).toEqual([false, false]);
      expect(limitsSaid({ ...alone, no_carpet: [] })).toBe('0 no-go, 0 no-mop, 0 walls, 1 thresholds, 0 no-carpet');
    });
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

  it('are drawn in the box of the view, past the picture, whatever part of the map it shows', async () => {
    // The map at half its size and moved: the view shows far more than it.
    const root = await layer(ALL, place({ scale: 0.5, view: { x0: -1, y0: -0.75, x1: 1.5, y1: 1.75 } }));
    const svg = root.querySelector<SVGSVGElement>('.map-limits')!;
    // Not in the box that cuts the other layers to the map.
    expect(svg.closest('.map-cut')).toBeNull();
    expect(svg.getAttribute('viewBox')).toBe('-800 -450 2000 1500');
    expect(['--x', '--y', '--w', '--h'].map((name) => svg.style.getPropertyValue(name))).toEqual(['-1', '-0.75', '2.5', '2.5']);
    const rule = STYLES.slice(STYLES.indexOf('\n.map-limits {'), STYLES.indexOf('\n}', STYLES.indexOf('\n.map-limits {')));
    expect(rule).toContain('left: calc(var(--img-left, 0%) + var(--x) * var(--img-width, 100%));');
    expect(rule).toContain('height: calc(var(--h) * var(--img-height, 100%));');
    expect(rule).toContain('overflow: hidden;');
    expect(rule).toContain('pointer-events: none;');
  });

  describe('that reach past the picture', () => {
    /** Where the middle of the sign of one no-go zone stands, in pixels of the picture. */
    const signOf = async (zone: number[][], at = place()) => {
      const root = await layer({ ...NONE, no_go: [zone] }, at);
      const [, x, y, scale] = root.querySelector('.limit-sign')!.getAttribute('transform')!.match(/translate\((\S+) (\S+)\) scale\((\S+)\)/)!.map(Number);
      return [x + 8 * scale, y + 8 * scale].map((value) => Math.round(value * 10) / 10);
    };
    const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

    it('have the sign in their middle where the view of the whole map holds it, also beside the picture', async () => {
      // The view ends at 900; the sign has 16 px to each side.
      expect(await signOf(box(0.9, 0.2, 1.2, 0.6))).toEqual([840, 240]);
      expect(await signOf(box(0.9, 0.2, 1.31, 0.6))).toEqual([884, 240]);
      // Judged by its size on the whole map, so it does not jump at another zoom.
      expect(await signOf(box(0.9, 0.2, 1.31, 0.6), place({ scale: 0.5 }))).toEqual([884, 240]);
    });

    it('else in the middle of the part in that view, at every zoom', async () => {
      const zone = box(0.9, 0.2, 1.4, 0.6);
      // From 720 to the edge of the view at 900.
      expect(await signOf(zone)).toEqual([810, 240]);
      expect(await signOf(zone, place({ scale: 0.5, view: { x0: -1, y0: -1, x1: 2, y1: 2 } }))).toEqual([810, 240]);
      expect(await signOf(zone, place({ scale: 4, view: { x0: 0.8, y0: 0, x1: 1.1, y1: 0.3 } }))).toEqual([810, 240]);
      // Past a corner: both edges count.
      expect(await signOf(box(-0.5, -0.625, 0.25, 0.125))).toEqual([50, 0]);
      // Past every edge.
      expect(await signOf(box(-1, -1, 4, 4))).toEqual([400, 300]);
    });

    it('have it in their middle where that part is too small for it, or there is none', async () => {
      expect(await signOf(box(1.1, 0.2, 1.5, 0.6))).toEqual([1040, 240]);
      expect(await signOf(box(1.2, 0.2, 1.4, 0.6))).toEqual([1040, 240]);
    });
  });

  it('draw a wall without a length as a mark', async () => {
    const root = await layer({ ...NONE, walls: [[[0.5, 0.5], [0.5, 0.5]]] });
    expect(paths(root, '.limit-line')).toEqual(['M400 300L400 300M400 300L400 300M400 300L400 300']);
  });

  it('are counted under the map by kind, only those there are, with where they come from', async () => {
    const root = await mount(<LimitsLegend limits={ALL} t={t} />);
    expect(root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('No-go zones and walls');
    expect(texts(root, '.legend-rows > span')).toEqual(['No-go zones: 1', 'No-mop zones: 1', 'Virtual walls: 1']);
    expect(root.querySelectorAll('.legend-rows svg[aria-hidden="true"]')).toHaveLength(3);
    expect(root.textContent).toContain('From the last reading of the map. You can change them in the Roborock app.');
    const walls = await mount(<LimitsLegend limits={{ ...NONE, walls: [ALL.walls![0], ALL.walls![0]] }} t={t} />);
    expect(texts(walls, '.legend-rows > span')).toEqual(['Virtual walls: 2']);
  });

  it('say of a kind that is not known that there is no data, never that there is none', async () => {
    const legend = async (limits: Partial<MapLimits>, language = 'en') =>
      texts(await mount(<LimitsLegend limits={{ ...NONE, ...limits }} t={createTranslator(language)} />), '.legend-rows > span');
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
    expect(hasLimits(UNKNOWN)).toBe(false);
  });
});
