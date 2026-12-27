import { mdiGrain, mdiWater } from '@mdi/js';
import type { DirtyPlace } from '../data/types';
import { createTranslator } from '../i18n';
import { inksOf } from '../map/look';
import { nextModel } from '../map/model';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { STYLES } from '../styles/styles';
import { contrast, hexOf, mixed, tokensOf } from '../testing/colours';
import { mount, texts } from '../testing/fake-hass';
import { drawingOf, rows } from '../testing/maps';
import { DirtyAreas, DirtyIcons, DirtyLegend, dirtyIcons, dirtySaid, dirtySize } from './dirty-places';
import type { OverlayPlace } from './map-picture';
import { AGE_COLOURS, NO_AGE_COLOURS } from './room-choice';

/** 100 x 50 cells; their top left corner is x 10000 mm, y 7500 mm. Shown 400 x 200 px large a cell has 4 px. */
const MAP = rows(['a'.repeat(100), 50]);
const mm = (x: number, y: number) => [10000 + 50 * x, 7500 - 50 * y];
const box = (x0: number, y0: number, x1: number, y1: number) => [mm(x0, y0), mm(x1, y0), mm(x1, y1), mm(x0, y1)];
const DRY: DirtyPlace = { kind: 'dry', points: box(10, 10, 30, 20) };
const WET: DirtyPlace = { kind: 'wet', points: box(70, 30, 80, 40) };
const modelWith = (...dirty: DirtyPlace[]) => nextModel(null, drawingOf(MAP, { dirty }));
const place = (more: Partial<OverlayPlace> = {}) => ({ shown: { width: 400, height: 200 }, scale: 1, settled: 1, ...more }) as OverlayPlace;
const t = createTranslator('en');

afterEach(() => document.body.replaceChildren());

describe('the dirty places', () => {
  it('have an area each, in the cells of the drawing, so that it moves and grows with the map', async () => {
    const root = await mount(<svg><DirtyAreas spots={modelWith(DRY, WET).dirty} /></svg>);
    const areas = [...root.querySelectorAll<SVGElement>('.map-dirty')];
    expect(areas.map((one) => one.dataset.kind)).toEqual(['dry', 'wet']);
    expect(areas[0].getAttribute('d')).toBe('M10 13Q10 10 13 10L27 10Q30 10 30 13L30 17Q30 20 27 20L13 20Q10 20 10 17Z');
  });

  it('have an icon in the middle of it, by another glyph for each kind, as large at every zoom, for no tap', async () => {
    const root = await mount(<DirtyIcons model={modelWith(DRY, WET)} place={place({ scale: 3, settled: 3 })} pin={32} />);
    const icons = [...root.querySelectorAll<SVGElement>('.map-spot.map-dirty-icon')];
    expect(icons.map((one) => [one.dataset.kind, one.style.getPropertyValue('--x'), one.style.getPropertyValue('--y'), one.getAttribute('width')])).toEqual([
      ['dry', '0.2', '0.3', '22'], ['wet', '0.75', '0.7', '22'],
    ]);
    expect(icons.map((one) => one.querySelector('path')!.getAttribute('d'))).toEqual([mdiGrain, mdiWater]);
    expect(icons.map((one) => one.getAttribute('aria-hidden'))).toEqual(['true', 'true']);
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-spot:is\([^)]*\.map-dirty-icon[^)]*\) \{[^}]*pointer-events: none;/);
  });

  it('have an icon as large as on the accepted boards: 22 px on a phone and 26 px on a wide map', () => {
    expect([dirtySize(32), Math.round(dirtySize(38))]).toEqual([22, 26]);
  });

  it('have the icon also where the area is smaller than it, and of two that would lie on each other only the first until the map is enlarged', () => {
    const [small, near] = [{ ...DRY, points: box(10, 10, 11, 11) }, { ...WET, points: box(15, 10, 16, 11) }];
    // 5 cells apart: 20 px, and an icon has 22.
    const kinds = (scale: number, settled = scale) => dirtyIcons(modelWith(small, near), place({ scale, settled }), 32).map(({ spot }) => spot.kind);
    expect([kinds(1), kinds(2)]).toEqual([['dry'], ['dry', 'wet']]);
    // Judged by the settled zoom, so that none comes and goes during a gesture.
    expect(kinds(2, 1)).toEqual(['dry']);
  });

  it('take on the map what their icon covers at this zoom', () => {
    const [{ area }] = dirtyIcons(modelWith(DRY), place({ scale: 2 }), 32);
    expect([area.x0 * 800, area.y0 * 400, area.x1 * 800, area.y1 * 400].map(Math.round)).toEqual([149, 109, 171, 131]);
    expect(dirtyIcons(modelWith(DRY), place({ shown: null }), 32)).toEqual([]);
  });
});

describe('the legend of the dirty places', () => {
  const legend = (...dirty: DirtyPlace[]) => mount(<DirtyLegend spots={modelWith(...dirty).dirty} t={t} />);

  it('says to a screen reader too how many there are of each kind, only of a kind that there is', async () => {
    const root = await legend(DRY, WET, WET);
    expect(root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Dirty places');
    expect(texts(root, '.legend-rows > span')).toEqual(['Dry dirt: 1', 'Wet dirt: 2']);
    expect([...root.querySelectorAll('.legend-rows svg path')].map((one) => one.getAttribute('d'))).toEqual([mdiGrain, mdiWater]);
    expect(texts(await legend(WET), '.legend-rows > span')).toEqual(['Wet dirt: 1']);
  });

  it('is not there without any', async () => {
    expect((await legend()).querySelector('.map-legend')).toBeNull();
  });

  it('has its words in Polish', async () => {
    const root = await mount(<DirtyLegend spots={modelWith(DRY, WET).dirty} t={createTranslator('pl')} />);
    expect(texts(root, '.legend-rows > span')).toEqual(['Suchy brud: 1', 'Mokry brud: 1']);
  });
});

it('the log says how many there are, and that they are not known, never where', () => {
  const said = (dirty: DirtyPlace[] | null) => dirtySaid(nextModel(null, drawingOf(MAP, { dirty })));
  expect([said([DRY, WET, WET]), said([]), said(null), dirtySaid(null)]).toEqual(['1 dry, 2 wet', '0 dry, 0 wet', 'not known', 'not known']);
});

describe('the mark of a dirty place', () => {
  const all = tokensOf(':host {');
  it.each([['light', ':host {'], ['dark', ':host([dark]) {']])('stands out from every floor of a %s card, from its own area and from the card, and its glyph from it', (_, from) => {
    const own = tokensOf(from);
    const colour = (name: string) => own.get(name) ?? all.get(name)!;
    const sign = colour('dirty-sign');
    // A white ring around a brown disc: on any ground one of them stands out.
    const stands = (ground: string) => Math.max(contrast(sign, ground), contrast('#ffffff', ground));
    const strength = Number(STYLES.match(/--rr-map-dirty: rgba\(138, 90, 43, ([\d.]+)\);/)![1]);
    const wet = parseInt(colour('wet'), 10) / 100;
    const floors = [0, 1, 2, 3, 4].map((hue) => colour(inksOf(hue, false).floor.match(/--rr-map-([\w-]+)/)![1]));
    const grounds = [...floors, colour('off'), ...[...floors, colour('off')].map((floor) => mixed('#ffffff', floor, wet)), ...AGE_COLOURS.map(hexOf), ...NO_AGE_COLOURS.map(hexOf), '#1c1c1c', '#ffffff'];
    for (const ground of grounds) {
      expect(stands(ground), ground).toBeGreaterThanOrEqual(3);
      expect(stands(mixed('#8a5a2b', ground, strength)), `${ground} with dirt`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(sign, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves the words of When cleaned readable on its area', () => {
    const strength = Number(STYLES.match(/--rr-map-dirty: rgba\(138, 90, 43, ([\d.]+)\);/)![1]);
    const inks = ['#ffffff', '#ffffff', '#0b0b0b', '#0b0b0b'];
    AGE_COLOURS.forEach((parts, step) => {
      const ground = hexOf(parts);
      const best = Math.max(contrast('#ffffff', ground), contrast('#0b0b0b', ground));
      expect(best).toBe(contrast(inks[step], ground));
      expect(contrast(inks[step], mixed('#8a5a2b', ground, strength)), ground).toBeGreaterThanOrEqual(4.5);
    });
  });
});
