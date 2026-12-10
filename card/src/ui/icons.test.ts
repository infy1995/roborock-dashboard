import { ICONS, type IconName } from './icons';
import { glyphOf, GLYPHS } from './kinds';

const names = Object.keys(ICONS) as IconName[];

describe('the icons of the card', () => {
  it('has a glyph of its own for every meaning', () => {
    expect(names.length).toBeGreaterThanOrEqual(28);
    for (const name of names) expect(ICONS[name], name).toMatch(/^M/);
    expect(new Set(Object.values(ICONS)).size).toBe(names.length);
  });

  it('reuses no glyph of an obstacle kind for another meaning', () => {
    const kinds = new Set([...Object.values(GLYPHS), glyphOf('a-type-newer-than-the-card')]);
    for (const name of names) expect(kinds.has(ICONS[name]), name).toBe(false);
  });
});
