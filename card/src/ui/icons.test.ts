import { mdiFloorPlan, mdiFullscreen, mdiStar, mdiStarOutline } from '@mdi/js';
import { ICONS, type IconName } from './icons';
import { glyphOf, GLYPHS } from './kinds';

const names = Object.keys(ICONS) as IconName[];

describe('the icons of the card', () => {
  it('has a glyph of its own for every meaning', () => {
    expect(names.length).toBeGreaterThanOrEqual(28);
    for (const name of names) expect(ICONS[name], name).toMatch(/^M/);
    expect(new Set(Object.values(ICONS)).size).toBe(names.length);
  });

  it('draws a low battery as a battery, not as the generic warning triangle', () => {
    // A specific case of a general meaning (FRONTEND rule 11), with a glyph of its own.
    expect(ICONS.lowBattery).not.toBe(ICONS.warning);
  });

  it('area is drawn as a floor plan, as on the boards', () => {
    expect(ICONS.area).toBe(mdiFloorPlan);
  });

  it('reuses no glyph of an obstacle kind for another meaning', () => {
    const kinds = new Set([...Object.values(GLYPHS), glyphOf('a-type-newer-than-the-card')]);
    for (const name of names) expect(kinds.has(ICONS[name]), name).toBe(false);
  });
});

describe('the marks of a favorite', () => {
  it('draw a starred photo filled and the action as an outline, and open large with a glyph of its own', () => {
    expect(ICONS.favorite).toBe(mdiStar);
    expect(ICONS.star).toBe(mdiStarOutline);
    expect(ICONS.openLarge).toBe(mdiFullscreen);
    // Not the map's "Show the whole map" (rule 11).
    expect(ICONS.openLarge).not.toBe(ICONS.zoomFit);
  });
});
