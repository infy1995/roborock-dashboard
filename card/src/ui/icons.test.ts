import { mdiFullscreen, mdiHomeImportOutline, mdiStar, mdiStarOutline, mdiTrafficCone } from '@mdi/js';
import { ICONS, type IconName } from './icons';
import { glyphOf, GLYPHS } from './kinds';
import * as own from './own-icons';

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

  it('tells the dock from the way to it', () => {
    expect(ICONS.toDock).toBe(mdiHomeImportOutline);
    expect(ICONS.station).toBe(own.ownStation);
  });

  it('reuses no glyph of an obstacle kind for another meaning, but the cone, an obstacle in general in both', () => {
    const kinds = new Set([...Object.values(GLYPHS), glyphOf('a-type-newer-than-the-card')]);
    expect(names.filter((name) => kinds.has(ICONS[name]))).toEqual(['recognition']);
    expect([ICONS.recognition, GLYPHS.obstacle, GLYPHS.unknown]).toEqual(Array(3).fill(mdiTrafficCone));
  });

  it('gives each drawing of ours one meaning, and that of the battery to the battery only', () => {
    const used = new Set<string>(Object.values(ICONS));
    const unused = Object.entries(own).filter(([, path]) => !used.has(path));
    expect(unused.map(([name]) => name)).toEqual(['ownBatteryCharging']);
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
