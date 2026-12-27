import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { STYLES } from '../styles/styles';
import { contrast, hexOf, LOOKS, mixed, paletteOf, tokensOf } from '../testing/colours';
import { drawingOf, rows } from '../testing/maps';
import { AGE_COLOURS, NO_AGE_COLOURS } from '../ui/room-choice';
import { HUES, huesOf, inksOf } from './look';
import { HOME, outlineOf, type Outline } from './outline';

/** Rooms by their ids, and which of them are neighbours or meet at a corner. */
const home = (ids: readonly number[], pairs: readonly (readonly [number, number])[] = [], atCorners: typeof pairs = []): Pick<Outline, 'rooms' | 'near' | 'corners'> => {
  const rooms: Outline['rooms'] = new Map(ids.map((room) => [room, []]));
  const sets = (of: typeof pairs): Outline['near'] => {
    const all: Outline['near'] = new Map(ids.map((room) => [room, new Set()]));
    of.forEach(([one, other]) => {
      all.get(one)!.add(other);
      all.get(other)!.add(one);
    });
    return all;
  };
  return { rooms, near: sets(pairs), corners: sets(atCorners) };
};
const NONE = new Map<number, number>();
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_one, at) => from + at);
const listed = (hues: ReadonlyMap<number, number>) => [...hues].sort(([a], [b]) => a - b).map(([, hue]) => hue);

describe('the colours of the rooms', () => {
  it('go by the id of a room, whatever its size: the ids 16 to 25 have all ten, in order', () => {
    expect(listed(huesOf(home(range(16, 25)), NONE))).toEqual(range(0, 9));
    // Also below the first number of the vacuum.
    expect(listed(huesOf(home(range(1, 9)), NONE))).toEqual([5, 6, 7, 8, 9, 0, 1, 2, 3]);
  });

  it('stay with a room when another id is added or gone, also in another order', () => {
    const six = huesOf(home(range(16, 21)), NONE);
    expect(listed(six)).toEqual(range(0, 5));
    const more = huesOf(home([30, 21, 20, 19, 18, 17, 16]), NONE);
    const fewer = huesOf(home([16, 18, 19, 21]), NONE);
    for (const hues of [more, fewer]) {
      for (const [room, hue] of hues) {
        expect(six.get(room) ?? hue, `room ${room}`).toBe(hue);
      }
    }
    expect(more.get(30)).toBe(6);
  });

  it('give a colour that two rooms prefer to the lowest id, and the other the next free one', () => {
    // 26 prefers 0 as 16 does: first every room that prefers a free one takes it.
    expect(huesOf(home([26, 17, 16]), NONE)).toEqual(new Map([[16, 0], [17, 1], [26, 2]]));
    // Also before a higher id that prefers the next one: without that, 26 would take it.
    expect(huesOf(home([16, 26, 27]), NONE)).toEqual(new Map([[16, 0], [27, 1], [26, 2]]));
    // The next free one counted on from the one it prefers, not from the first.
    expect(huesOf(home([18, 28]), NONE)).toEqual(new Map([[18, 2], [28, 3]]));
  });

  it('are never those of a neighbour with fourteen rooms', () => {
    const ids = range(16, 29);
    const pairs = ids.flatMap((id, at): [number, number][] => [at + 1, at + 5].filter((other) => other < ids.length).map((other) => [id, ids[other]]));
    const hues = huesOf(home(ids, pairs), NONE);
    pairs.forEach(([one, other]) => expect(hues.get(one), `${one} and ${other}`).not.toBe(hues.get(other)));
    expect(new Set(hues.values()).size).toBe(HUES);
  });

  it('are the one that the fewest neighbours have where all ten are taken', () => {
    // 26 and 27 prefer 0 and 1. 26 meets 16 to 24, so only the colour of 25 has no neighbour of it.
    const ids = [...range(16, 25), 26];
    expect(huesOf(home(ids, range(16, 24).map((room) => [room, 26])), NONE).get(26)).toBe(9);
    // Then the fewest at a corner, then the fewest rooms.
    expect(huesOf(home(ids, [], range(16, 24).map((room) => [room, 26])), NONE).get(26)).toBe(9);
    expect(huesOf(home([...ids, 27]), NONE).get(27)).toBe(1);
  });

  it('are kept by a room that came when all ten are used, unless a neighbour has it', () => {
    const ids = [...range(16, 25), 26];
    expect(huesOf(home(ids, [[16, 26]]), new Map([[26, 7]])).get(26)).toBe(7);
    expect(huesOf(home(ids, [[23, 26]]), new Map([[26, 7]])).get(26)).not.toBe(7);
    // A room that has the colour of its id keeps no other one.
    expect(huesOf(home([16]), new Map([[16, 7]])).get(16)).toBe(0);
  });

  it('are one for a map without rooms', () => {
    const outline = outlineOf(drawingOf(rows(['__________', 10]), { map_rooms_version: null }));
    expect([...huesOf(outline, NONE)]).toEqual([[HOME, 0]]);
  });
});

describe('the palettes', () => {
  const PALETTES = {
    'calm light': '#79d5c5 #c1b3f4 #f2c5e3 #cbd6b1 #febc91 #baf4fe #b6d6fd #a7f8cd #f8e1a2 #eaaba8',
    'calm dark': '#3fa6a0 #9973b9 #dba8bb #9abf88 #d68b67 #59c2df #5c9ad9 #58914e #d9af5a #b07679',
    'vivid light': '#adcafd #ff9994 #d4f795 #ffdeb8 #b1f0ff #9edd96 #4eecdc #c0a7fe #e3adce #edd366',
    'vivid dark': '#4995e9 #c47b7b #98c188 #ff9961 #0dc5eb #4c983d #00a7a0 #9979c7 #f992d8 #caa80d',
  };

  it.each(LOOKS)('%s has the ten colours in their order', (name, blocks) => {
    const colours = paletteOf(blocks);
    expect(range(0, HUES - 1).map((hue) => colours.get(`floor-${hue}`)).join(' ')).toBe(PALETTES[name]);
  });
});

describe('the contrast of the names', () => {
  it.each(LOOKS)('is enough on the colour of every floor of a %s card, which their halo has', (_, blocks) => {
    const colours = paletteOf(blocks);
    const colourOf = (ink: string) => colours.get(ink.match(/^var\(--rr-map-([\w-]+)\)$/)![1])!;
    const inks = Array.from({ length: HUES }, (_one, hue) => inksOf(hue, false));
    inks.forEach(({ floor, name }) => expect(contrast(colourOf(name), colourOf(floor)), floor).toBeGreaterThanOrEqual(4.5));
    const off = inksOf(3, true);
    expect(off).toEqual(inksOf(0, true));
    expect(contrast(colourOf(off.name), colourOf(off.floor))).toBeGreaterThanOrEqual(6);
  });

  it.each(LOOKS)('is enough where the vacuum mopped in a %s card, also in a grey room, and the halo has the colour of that floor', (_, blocks) => {
    const colours = paletteOf(blocks);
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

describe('the contrast of the marks', () => {
  /** A token that may be see-through, laid over a ground. */
  const over = (blocks: readonly string[], name: string, ground: string) => {
    const set = blocks.flatMap((from) => {
      const block = STYLES.slice(STYLES.indexOf(from), STYLES.indexOf('\n}', STYLES.indexOf(from)));
      return [...block.matchAll(new RegExp(`--rr-map-${name}: ([^;]+);`, 'g'))].map(([, value]) => value);
    });
    const value = set.at(-1)!;
    if (value === 'transparent') {
      return ground;
    }
    const see = value.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
    return see ? mixed(hexOf(see.slice(1, 4).map(Number)), ground, Number(see[4])) : value;
  };
  const strength = (line: string) => Number(MAP_DRAWING_STYLES.match(new RegExp(`\\.map-drawing \\.map-${line} \\{\\s*stroke-opacity: ([\\d.]+);`))![1]);

  it.each(LOOKS)('keeps the furniture, the way and the drives of a %s card apart from what is under them', (name, blocks) => {
    const colours = paletteOf(blocks);
    const floors = range(0, HUES - 1).map((hue) => colours.get(`floor-${hue}`)!);
    // A grey room and the card around the rooms.
    const grey = [colours.get('off')!, name.endsWith('dark') ? '#1c1c1c' : '#ffffff'];
    for (const [ink, grounds] of [['icon', floors], ['off-name', grey]] as const) {
      for (const ground of grounds) {
        for (const under of [ground, over(blocks, 'piece', ground)]) {
          expect(contrast(colours.get(ink)!, under), `${ink} on ${under}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
    grey.forEach((ground) => expect(contrast(over(blocks, 'piece-edge', ground), ground), `edge on ${ground}`).toBeGreaterThanOrEqual(3));
    // The way is faint and the drives are clear: not as strong as a text, and no weaker than this.
    const line = (kind: string, ground: string) => mixed(colours.get('route')!, ground, strength(kind));
    for (const floor of floors) {
      expect(contrast(line('way', floor), floor), `way on ${floor}`).toBeGreaterThanOrEqual(1.8);
      expect(contrast(line('drive', floor), floor), `drive on ${floor}`).toBeGreaterThanOrEqual(3);
    }
    // On grey the dots stand on their band in the dark theme, and on the ground in the light one.
    grey.forEach((ground) => expect(contrast(line('drive', ground), over(blocks, 'route-edge', ground)), `drive on ${ground}`).toBeGreaterThanOrEqual(3));
  });

  it('has the ink of a grey room for the icons there', () => {
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-furniture-icon path \{\s*fill: var\(--rr-map-icon\);/);
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-furniture-icon\.off path \{\s*fill: var\(--rr-map-off-name\);/);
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
