import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { STYLES } from '../styles/styles';
import { drawingOf, rows } from '../testing/maps';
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
  /** The map's colours of a theme, as the card's styles have them. */
  const tokens = (from: string) => {
    const block = STYLES.slice(STYLES.indexOf(from), STYLES.indexOf('\n}', STYLES.indexOf(from)));
    return new Map([...block.matchAll(/--rr-map-([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, colour]) => [name, colour]));
  };
  const light = (colour: string) =>
    [1, 3, 5]
      .map((at) => parseInt(colour.slice(at, at + 2), 16) / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
      .reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);
  const contrast = (one: string, other: string) => {
    const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b);
    return (bright + 0.05) / (dark + 0.05);
  };

  it.each([['light', ':host {'], ['dark', ':host([dark]) {']])('is enough on the colour of every floor of a %s card, which their halo has', (_, from) => {
    const colours = tokens(from);
    const colourOf = (ink: string) => colours.get(ink.match(/^var\(--rr-map-([\w-]+)\)$/)![1])!;
    const inks = Array.from({ length: HUES }, (_one, hue) => inksOf(hue, false));
    expect(new Set(inks.map(({ floor }) => colourOf(floor))).size).toBe(HUES);
    inks.forEach(({ floor, name }) => expect(contrast(colourOf(name), colourOf(floor)), floor).toBeGreaterThanOrEqual(4.5));
    const off = inksOf(3, true);
    expect(off).toEqual(inksOf(0, true));
    expect(contrast(colourOf(off.name), colourOf(off.floor))).toBeGreaterThanOrEqual(6);
  });

  it.each(['read', 'read dim', '', 'chosen', 'dim', 'aged'])('keeps lines off the letters: a name "%s" has a halo over a drawn map, and none over a picture', (state) => {
    const rules = [...MAP_DRAWING_STYLES.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, name, body]) => ({ name: name.trim(), body }));
    const [halo, ...more] = rules.filter(({ body }) => body.includes('var(--under'));
    expect(more).toEqual([]);
    // 3 px around each letter: half of the line lies under it.
    expect(halo.body).toContain('-webkit-text-stroke: 6px var(--under');
    expect(halo.body).toContain('paint-order: stroke fill;');
    const page = document.createElement('div');
    page.innerHTML = ['<svg class="map-drawing"></svg>', '<img>'].map((map) => `<div class="map-view">${map}<i class="map-room ${state}"></i></div>`).join('');
    expect([...page.querySelectorAll('.map-room')].map((one) => one.matches(halo.name))).toEqual([true, false]);
  });
});
