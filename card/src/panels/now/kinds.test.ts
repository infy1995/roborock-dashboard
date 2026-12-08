import { mdiChairRolling } from '@mdi/js';
import en from '../../i18n/en.json';
import { colourOf, glyphOf, GLYPHS, OTHER } from './kinds';

/** The contrast of a colour with white, as WCAG counts it. */
function contrastWithWhite(hex: string): number {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05);
}

const types = Object.keys(en)
  .filter((key) => key.startsWith('obstacle.'))
  .map((key) => key.slice('obstacle.'.length));

/** The types that share a glyph, and so a colour. */
const SHARED = [
  ['wire', 'cords'],
  ['plastic_bag', 'carryout_bag'],
  ['fabric', 'curled_fabric'],
  ['unknown', 'obstacle'],
];

describe('kinds of obstacles', () => {
  it('has a glyph of its own for every type the card names', () => {
    expect(types.length).toBeGreaterThan(15);
    for (const type of types) {
      expect(GLYPHS[type], type).toMatch(/^M/);
    }
    for (const [one, other] of SHARED) {
      expect(GLYPHS[one]).toBe(GLYPHS[other]);
    }
    const distinct = new Set(types.map((type) => GLYPHS[type]));
    expect(distinct.size).toBe(types.length - SHARED.length);
  });

  it('draws furniture as a chair, which reads as one when small', () => {
    expect(GLYPHS.crossbar_furniture).toBe(mdiChairRolling);
  });

  it('gives a type newer than the card the glyph and colour of an obstacle', () => {
    expect(glyphOf('robot_toy')).toBe(GLYPHS.obstacle);
    expect(glyphOf('pet')).toBe(GLYPHS.pet);
    expect(colourOf('robot_toy')).toBe(OTHER);
    expect(colourOf('obstacle')).toBe(OTHER);
  });

  it.each([
    ['pet', '#e8590c'],
    ['pet_waste', '#6d4c41'],
    ['wire', '#1971c2'],
    ['cords', '#1971c2'],
    ['power_strip', '#3b5bdb'],
    ['shoe', '#9c36b5'],
    ['fabric', '#c2255c'],
    ['curled_fabric', '#c2255c'],
    ['green_plant', '#2b8a3e'],
    ['plastic_bag', '#0b7285'],
    ['carryout_bag', '#0b7285'],
    ['hanger', '#5f3dc4'],
    ['scale', '#087f5b'],
    ['crossbar_furniture', '#8d6e00'],
    ['floor_mirror', '#1098ad'],
    ['dustpan', '#a61e4d'],
    ['pedestal', '#495057'],
    ['card', '#364fc7'],
    ['obstacle', '#c92a2a'],
    ['unknown', '#c92a2a'],
  ])('colours %s %s', (type, colour) => {
    expect(colourOf(type)).toBe(colour);
  });

  it('gives each glyph its own colour, under which white stands out', () => {
    for (const [one, other] of SHARED) {
      expect(colourOf(one)).toBe(colourOf(other));
    }
    const glyphs = new Set(types.map((type) => GLYPHS[type]));
    const colours = new Set(types.map((type) => colourOf(type)));
    expect(colours.size).toBe(glyphs.size);
    for (const type of types) {
      expect(contrastWithWhite(colourOf(type)), type).toBeGreaterThanOrEqual(3);
    }
  });
});
