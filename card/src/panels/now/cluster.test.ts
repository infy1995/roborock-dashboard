import en from '../../i18n/en.json';
import { cluster, REACH } from './cluster';
import { colourOf, COLOURS, glyphOf, GLYPHS } from './kinds';

const size = { width: 400, height: 300 };

describe('cluster', () => {
  it('keeps markers apart that do not cover each other', () => {
    const spots = [
      { key: 'a', x: 0.1, y: 0.1 },
      { key: 'b', x: 0.5, y: 0.5 },
    ];
    expect(cluster(spots, size, 1)).toEqual([
      { keys: ['a'], x: 0.1, y: 0.1 },
      { keys: ['b'], x: 0.5, y: 0.5 },
    ]);
    expect(cluster([], size, 1)).toEqual([]);
  });

  it('merges markers nearer than a pin into one at their mean position', () => {
    // 20 px apart on a picture shown 400 px wide.
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.55, y: 0.5 },
    ];
    expect(cluster(spots, size, 1)).toEqual([{ keys: ['a', 'b'], x: 0.525, y: 0.5 }]);
  });

  it('separates them again when zoomed in far enough', () => {
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.55, y: 0.5 },
    ];
    // 20 px at 1, 40 px at 2.
    expect(cluster(spots, size, 1.5)).toHaveLength(1);
    expect(cluster(spots, size, 2)).toHaveLength(2);
  });

  it('counts the distance in both directions, by the size shown', () => {
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.5, y: 0.6 },
    ];
    // 30 px apart on 300 px, 60 px on 600 px.
    expect(cluster(spots, size, 1)).toHaveLength(1);
    expect(cluster(spots, { width: 400, height: 600 }, 1)).toHaveLength(2);
    expect(cluster(spots, size, 1, 20)).toHaveLength(2);
    expect(REACH).toBe(32);
  });

  it('merges the closest first and weighs a group by its obstacles', () => {
    // At 100 px: a and b are 10 px apart, c is 25 px from b and 35 px from a.
    const spots = [
      { key: 'c', x: 0.6, y: 0 },
      { key: 'a', x: 0.25, y: 0 },
      { key: 'b', x: 0.35, y: 0 },
      { key: 'far', x: 1, y: 0 },
    ];
    const groups = cluster(spots, { width: 100, height: 100 }, 1);
    // a and b first, at 30; then c, 30 px from them, joins: (0.25 + 0.35 + 0.6) / 3.
    expect(groups).toHaveLength(2);
    expect(groups[0].keys).toEqual(['c', 'a', 'b']);
    expect(groups[0].x).toBeCloseTo(0.4);
    expect(groups[1]).toEqual({ keys: ['far'], x: 1, y: 0 });
  });
});

/** The contrast of a colour on white, as WCAG counts it. */
function contrastOnWhite(hex: string): number {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05);
}

describe('kinds of obstacles', () => {
  const types = Object.keys(en)
    .filter((key) => key.startsWith('obstacle.'))
    .map((key) => key.slice('obstacle.'.length));

  it('has a glyph of its own for every type the card names', () => {
    expect(types.length).toBeGreaterThan(15);
    for (const type of types) {
      expect(GLYPHS[type], type).toMatch(/^M/);
    }
    // Only these share one.
    const shared = [
      ['wire', 'cords'],
      ['plastic_bag', 'carryout_bag'],
      ['fabric', 'curled_fabric'],
      ['unknown', 'obstacle'],
    ];
    for (const [one, other] of shared) {
      expect(GLYPHS[one]).toBe(GLYPHS[other]);
    }
    const distinct = new Set(types.map((type) => GLYPHS[type]));
    expect(distinct.size).toBe(types.length - shared.length);
  });

  it('gives a type newer than the card the glyph of an obstacle', () => {
    expect(glyphOf('robot_toy')).toBe(GLYPHS.obstacle);
    expect(glyphOf('pet')).toBe(GLYPHS.pet);
  });

  it('colours each group of kinds, readable on the white pin', () => {
    expect(colourOf('pet')).toBe(COLOURS.pet);
    expect(colourOf('pet_waste')).toBe(COLOURS.waste);
    for (const type of ['wire', 'cords', 'power_strip']) {
      expect(colourOf(type)).toBe(COLOURS.cables);
    }
    for (const type of ['shoe', 'fabric', 'curled_fabric']) {
      expect(colourOf(type)).toBe(COLOURS.textiles);
    }
    expect(colourOf('green_plant')).toBe(COLOURS.plant);
    for (const type of ['scale', 'unknown', 'obstacle', 'robot_toy']) {
      expect(colourOf(type)).toBe(COLOURS.other);
    }
    expect(new Set(Object.values(COLOURS)).size).toBe(6);
    for (const colour of Object.values(COLOURS)) {
      expect(contrastOnWhite(colour), colour).toBeGreaterThanOrEqual(3);
    }
  });
});
