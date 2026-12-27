import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { STYLES } from '../styles/styles';
import { contrast, hexOf, mixed, tokensOf } from '../testing/colours';
import { drawingOf, rows } from '../testing/maps';
import { AGE_COLOURS, NO_AGE_COLOURS } from '../ui/room-choice';
import { HUES, huesOf, inksOf } from './look';
import { HOME, outlineOf, type Outline } from './outline';

/** Rooms by their size, and which of them are neighbours. */
const home = (sizes: Record<number, number>, pairs: readonly (readonly [number, number])[], atCorners: typeof pairs = []) => {
  const rooms: Outline['rooms'] = new Map(Object.keys(sizes).map((room) => [Number(room), []]));
  const sets = (of: typeof pairs): Outline['near'] => {
    const all: Outline['near'] = new Map([...rooms.keys()].map((room) => [room, new Set()]));
    of.forEach(([one, other]) => {
      all.get(one)!.add(other);
      all.get(other)!.add(one);
    });
    return all;
  };
  return { outline: { rooms, near: sets(pairs), corners: sets(atCorners) }, cells: new Map(Object.entries(sizes).map(([room, size]) => [Number(room), size])), pairs };
};
const NONE = new Map<number, number>();

describe('the colours of the rooms', () => {
  it('are never those of a neighbour, and spread over all five', () => {
    // 1 in the middle of 2, 3, 4 and 5, which are a ring; 6 stands alone.
    const { outline, cells, pairs } = home({ 1: 60, 2: 50, 3: 40, 4: 30, 5: 20, 6: 10 }, [[1, 2], [1, 3], [1, 4], [1, 5], [2, 3], [3, 4], [4, 5], [5, 2]]);
    const hues = huesOf(outline, cells, NONE);
    pairs.forEach(([one, other]) => expect(hues.get(one)).not.toBe(hues.get(other)));
    // The largest takes the first one, and each next one a colour that nobody has yet.
    expect([...hues].sort(([a], [b]) => a - b).map(([, hue]) => hue)).toEqual([0, 1, 2, 3, 4, 0]);
  });

  it('are free for a hallway too, small as it is, that touches six rooms', () => {
    const { outline, cells, pairs } = home({ 1: 60, 2: 50, 3: 40, 4: 30, 5: 20, 6: 15, 7: 5 }, [1, 2, 3, 4, 5, 6].map((room) => [room, 7]));
    const hues = huesOf(outline, cells, NONE);
    pairs.forEach(([one, other]) => expect(hues.get(one)).not.toBe(hues.get(other)));
  });

  it('are the one that the fewest neighbours have where all five are taken', () => {
    const { outline, cells } = home({ 1: 90, 2: 80, 3: 70, 4: 60, 5: 50, 6: 40, 7: 5 }, [1, 2, 3, 4, 5, 6].map((room) => [room, 7]));
    const old = new Map([[1, 0], [2, 1], [3, 2], [4, 3], [5, 4], [6, 0]]);
    expect(huesOf(outline, cells, old).get(7)).toBe(1);
    // Also where that one is the most frequent elsewhere.
    const rooms = home({ 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 9, 8: 9, 9: 9, 10: 9, 12: 9, 11: 5 }, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((room) => [room, 11]));
    expect(huesOf(rooms.outline, rooms.cells, new Map([[12, 0], ...[0, 1, 1, 2, 2, 3, 3, 4, 4, 0].map((hue, room): [number, number] => [room + 1, hue])])).get(11)).toBe(0);
  });

  it('are four for four rooms around one point', () => {
    // The four others, each alone, have every colour but the first one.
    const alone = ['e', 'f', 'g', 'h'].flatMap((room) => rows(['.'.repeat(26), 4], [room.repeat(26), 10]));
    const picture = [...rows([`${'a'.repeat(12)}##${'b'.repeat(12)}`, 12], ['#'.repeat(26), 2], [`${'c'.repeat(12)}##${'d'.repeat(12)}`, 12]), ...alone];
    const hues = huesOf(outlineOf(drawingOf(picture)), new Map(), new Map([[5, 1], [6, 2], [7, 3], [8, 4]]));
    expect(new Set([1, 2, 3, 4].map((room) => hues.get(room))).size).toBe(4);
  });

  it('are rather that of a room at the corner than that of a neighbour, and a room keeps its own there', () => {
    const { outline, cells } = home({ 1: 9, 2: 8, 3: 7, 4: 6, 5: 5, 6: 4 }, [[1, 6], [2, 6], [3, 6], [4, 6]], [[5, 6]]);
    const old = new Map([[1, 0], [2, 1], [3, 2], [4, 3], [5, 4]]);
    expect(huesOf(outline, cells, old).get(6)).toBe(4);
    const two = home({ 1: 9, 2: 8 }, [], [[1, 2]]);
    expect(huesOf(two.outline, two.cells, new Map([[1, 3], [2, 3]]))).toEqual(new Map([[1, 3], [2, 3]]));
  });

  it('stay with a room as the map changes, also when the sizes trade places', () => {
    const { outline, cells } = home({ 1: 60, 2: 50 }, [[1, 2]]);
    const first = huesOf(outline, cells, NONE);
    const grown = home({ 1: 60, 2: 500, 3: 900 }, [[1, 2], [2, 3], [1, 3]]);
    const next = huesOf(grown.outline, grown.cells, first);
    expect([next.get(1), next.get(2)]).toEqual([first.get(1), first.get(2)]);
    expect([first.get(1), first.get(2)]).not.toContain(next.get(3));
    // A room that is gone is forgotten.
    expect(huesOf(outline, cells, next).has(3)).toBe(false);
  });

  it('change for the smaller room only where two of one colour have become neighbours', () => {
    const { outline, cells } = home({ 1: 20, 2: 50, 3: 40 }, [[1, 2], [2, 3]]);
    const next = huesOf(outline, cells, new Map([[1, 2], [2, 2], [3, 1]]));
    expect([next.get(2), next.get(3)]).toEqual([2, 1]);
    expect([1, 2]).not.toContain(next.get(1));
  });

  it('are there without the sizes of the rooms, as on a map that is held for a patrol', () => {
    const { outline } = home({ 2: 1, 1: 1 }, [[1, 2]]);
    expect(huesOf(outline, new Map(), NONE)).toEqual(new Map([[1, 0], [2, 1]]));
  });

  it('are one for a map without rooms', () => {
    const outline = outlineOf(drawingOf(rows(['__________', 10]), { map_rooms_version: null }));
    expect([...huesOf(outline, new Map(), NONE)]).toEqual([[HOME, 0]]);
  });
});

describe('the contrast of the names', () => {
  it.each([['light', ':host {'], ['dark', ':host([dark]) {']])('is enough on the colour of every floor of a %s card, which their halo has', (_, from) => {
    const colours = tokensOf(from);
    const colourOf = (ink: string) => colours.get(ink.match(/^var\(--rr-map-([\w-]+)\)$/)![1])!;
    const inks = Array.from({ length: HUES }, (_one, hue) => inksOf(hue, false));
    expect(new Set(inks.map(({ floor }) => colourOf(floor))).size).toBe(HUES);
    inks.forEach(({ floor, name }) => expect(contrast(colourOf(name), colourOf(floor)), floor).toBeGreaterThanOrEqual(4.5));
    const off = inksOf(3, true);
    expect(off).toEqual(inksOf(0, true));
    expect(contrast(colourOf(off.name), colourOf(off.floor))).toBeGreaterThanOrEqual(6);
  });

  it.each([['light', ':host {'], ['dark', ':host([dark]) {']])('is enough where the vacuum mopped in a %s card, also in a grey room, and the halo has the colour of that floor', (_, from) => {
    const colours = tokensOf(from);
    const wet = parseInt(colours.get('wet')!, 10) / 100;
    // The trail itself is white as strong as that: over a floor it gives the colour that is mixed.
    expect(STYLES.match(/--rr-map-mop: ([^;]*);/g)).toEqual(['--rr-map-mop: rgba(255, 255, 255, var(--rr-map-wet));']);
    const inks = [...Array.from({ length: HUES }, (_one, hue) => [hue, false] as const), [0, true] as const];
    for (const [hue, off] of inks) {
      const { floor, under, name } = inksOf(hue, off, true);
      expect([floor, under]).toEqual([inksOf(hue, off).floor, `color-mix(in srgb, #fff var(--rr-map-wet), ${floor})`]);
      const [dry, ink] = [floor, name].map((one) => colours.get(one.match(/--rr-map-([\w-]+)/)![1])!);
      expect(contrast(ink, mixed('#ffffff', dry, wet)), `${floor} mopped`).toBeGreaterThanOrEqual(4.5);
      expect(inksOf(hue, off).under).toBe(floor);
    }
  });

  it.each(['read', 'read dim', '', 'chosen', 'dim', 'aged'])('keeps lines off the letters: a name "%s" has a halo over a drawn map, and none over a picture', (state) => {
    const rules = [...MAP_DRAWING_STYLES.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, name, body]) => ({ name: name.trim(), body }));
    const [halo, ...more] = rules.filter(({ body }) => body.includes('var(--under'));
    expect(more).toEqual([]);
    // Older browsers draw a stroke over the letters.
    expect(MAP_DRAWING_STYLES).not.toContain('text-stroke');
    const copies = [...halo.body.matchAll(/(-?[\d.]+)px (-?[\d.]+)px 0 var\(--under, transparent\)/g)].map(([, x, y]) => [Number(x), Number(y)]);
    expect(halo.body.match(/var\(--under/g)).toHaveLength(copies.length);
    // 3 px each way, and not a gap: the lines of the letters are 1.4 px wide.
    for (let angle = 0; angle < 360; angle += 5) {
      for (let far = 0; far <= 2.9; far += 0.1) {
        const [x, y] = [far * Math.cos((angle * Math.PI) / 180), far * Math.sin((angle * Math.PI) / 180)];
        expect(Math.min(...[[0, 0], ...copies].map(([left, down]) => Math.hypot(left - x, down - y))), `${far} px at ${angle}`).toBeLessThanOrEqual(0.7);
      }
    }
    expect(Math.max(...copies.map(([left, down]) => Math.hypot(left, down)))).toBeCloseTo(3, 1);
    const page = document.createElement('div');
    page.innerHTML = ['<svg class="map-drawing"></svg>', '<img>'].map((map) => `<div class="map-view">${map}<i class="map-room ${state}"></i></div>`).join('');
    expect([...page.querySelectorAll('.map-room')].map((one) => one.matches(halo.name))).toEqual([true, false]);
  });
});

describe('the walls with When cleaned', () => {
  it('stand out from each of its colours and from the card in both themes, by the line or by its rim', () => {
    const [line, rim] = ['aged-wall', 'aged-rim'].map((name) => tokensOf(':host {').get(name)!);
    // Of the same colours in the dark theme.
    expect(tokensOf(':host([dark]) {').has('aged-wall') || tokensOf(':host([dark]) {').has('aged-rim')).toBe(false);
    expect(contrast(line, rim)).toBeGreaterThanOrEqual(3);
    for (const ground of [...AGE_COLOURS.map(hexOf), ...NO_AGE_COLOURS.map(hexOf), '#1c1c1c', '#ffffff']) {
      expect(Math.max(contrast(line, ground), contrast(rim, ground)), ground).toBeGreaterThanOrEqual(3);
    }
  });

  it('have the rim on both sides, as wide on each as a thin line', () => {
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-rimmed :is\(\.map-open, \.map-wall\)\.rim \{\s*--rim: 3px;/);
    expect(MAP_DRAWING_STYLES).toMatch(/:is\(\.narrow, \.split\) \.map-rimmed \.rim:is\(\.map-open, \.map-wall\) \{\s*--rim: 2\.4px;/);
  });
});
