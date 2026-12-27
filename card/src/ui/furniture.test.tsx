import * as mdi from '@mdi/js';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import type { Drawing } from '../data/map-drawing';
import { outlineOf } from '../map/outline';
import { drawingOf, rows } from '../testing/maps';
import { FURNITURE_GLYPHS, FurnitureIcons, iconSize, shownIcons } from './furniture';
import type { OverlayPlace } from './map-picture';

/** 100 x 50 cells; their top left corner is x 10000 mm, y 7500 mm. Shown 400 x 200 px large a cell has 4 px. */
const MAP = rows(['a'.repeat(100), 50]);
const BED = 45;
const mm = (x: number, y: number) => [10000 + 50 * x, 7500 - 50 * y];
/** A piece by its middle and its size, in cells. */
const piece = (kind: number, x: number, y: number, wide: number, high: number) => ({
  kind,
  points: [mm(x - wide / 2, y - high / 2), mm(x + wide / 2, y - high / 2), mm(x + wide / 2, y + high / 2), mm(x - wide / 2, y + high / 2)],
});
const home = (...furniture: ReturnType<typeof piece>[]) => drawingOf(MAP, { furniture });
const NOTHING = { pins: [], pin: 32, names: [] };
/** The icons of a drawing, with the outlines of its rooms. */
const icons = (drawing: Drawing, place: OverlayPlace, rooms: ReadonlySet<number> | null = null) => <FurnitureIcons drawing={drawing} outline={outlineOf(drawing)} place={place} rooms={rooms} {...NOTHING} />;
const kinds = (drawing: ReturnType<typeof home>, around: Partial<Parameters<typeof shownIcons>[3]> = {}, zoom = 1) =>
  shownIcons(drawing, 400 * zoom, 200 * zoom, { ...NOTHING, ...around }).map(({ kind }) => kind);

describe('the size of an icon', () => {
  it('is that of the glyph in a pin, and never under 12 px', () => {
    expect([iconSize(32), iconSize(56), iconSize(16)]).toEqual([18, 31.5, 12]);
  });
});

describe('the pieces with an icon', () => {
  it('are those at least as large as it both ways, also under a name or a pin', () => {
    // 18 px are 4.5 cells.
    const drawing = home(piece(BED, 20, 20, 4.5, 4.5), piece(46, 50, 20, 4.4, 4.4));
    expect(kinds(drawing)).toEqual([BED]);
    expect(kinds(drawing, { names: [{ x0: 0, y0: 0, x1: 1, y1: 1 }], pins: [{ x: 0.2, y: 0.4 }] })).toEqual([BED]);
    // Zoomed in the smaller one is large enough.
    expect(kinds(drawing, {}, 2)).toEqual([BED, 46]);
  });

  it('are of the narrow ones those whose icon touches no name, no pin and no other icon', () => {
    const narrow = home(piece(51, 50, 25, 2, 10));
    expect(kinds(narrow)).toEqual([51]);
    // Its icon goes from 47.75 to 52.25 cells across, and from 22.75 to 27.25 down.
    expect(kinds(narrow, { names: [{ x0: 0.52, y0: 0.4, x1: 0.7, y1: 0.5 }] })).toEqual([]);
    expect(kinds(narrow, { names: [{ x0: 0.53, y0: 0.4, x1: 0.7, y1: 0.5 }] })).toEqual([51]);
    // A pin stands on its tip, 32 px wide and 42 px high.
    expect(kinds(narrow, { pins: [{ x: 0.5, y: 0.7 }] })).toEqual([]);
    expect(kinds(narrow, { pins: [{ x: 0.5, y: 0.45 }] })).toEqual([51]);
    expect(kinds(home(piece(51, 50, 25, 2, 10), piece(BED, 53, 25, 5, 5)))).toEqual([BED]);
    expect(kinds(home(piece(51, 50, 25, 2, 10), piece(43, 52, 25, 2, 10)))).toEqual([51]);
  });

  it('are none whose icon would lie under that of a dirty place, also of the large ones', () => {
    const drawing = home(piece(BED, 20, 20, 10, 10), piece(46, 60, 20, 10, 10));
    expect(kinds(drawing, { dirty: [{ x0: 0.22, y0: 0.4, x1: 0.3, y1: 0.5 }] })).toEqual([46]);
  });

  it('are none of a kind that the card does not know', () => {
    expect(kinds(home(piece(99, 20, 20, 20, 20)))).toEqual([]);
    expect(kinds(drawingOf(MAP))).toEqual([]);
  });

  it('have a glyph that is there', () => {
    const glyphs = new Set<string>(Object.values(mdi));
    for (const [kind, glyph] of Object.entries(FURNITURE_GLYPHS)) {
      expect(glyphs.has(glyph), kind).toBe(true);
    }
    expect([44, 45, 46].map((kind) => FURNITURE_GLYPHS[kind])).toEqual([mdi.mdiToilet, mdi.mdiBed, mdi.mdiSofa]);
  });
});

describe('the icons', () => {
  let page: HTMLElement;
  beforeEach(() => {
    page = document.createElement('div');
    document.body.append(page);
  });
  afterEach(() => {
    render(null, page);
    page.remove();
  });
  const draw = (place: Partial<OverlayPlace>, drawing = home(piece(BED, 25, 10, 10, 10))) =>
    act(() => render(icons(drawing, { shown: { width: 400, height: 200 }, scale: 1, settled: 1, ...place } as OverlayPlace), page));

  it('stand in the middle of the piece, for no screen reader and no tap, as large at every zoom', () => {
    draw({ scale: 3 });
    const icon = page.querySelector<SVGElement>('.map-furniture-icon')!;
    expect(['width', 'height', 'aria-hidden', 'data-kind'].map((name) => icon.getAttribute(name))).toEqual(['18', '18', 'true', '45']);
    expect([icon.style.getPropertyValue('--x'), icon.style.getPropertyValue('--y')]).toEqual(['0.25', '0.2']);
    // What undoes the zoom.
    expect(icon.classList.contains('map-spot')).toBe(true);
    expect(icon.querySelector('path')!.getAttribute('d')).toBe(mdi.mdiBed);
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-spot:is\(\.map-furniture-icon, \.map-dirty-icon, \.map-target\) \{[^}]*pointer-events: none;/);
  });

  /** Whether the icon of a bed there has the ink of a grey room's name. */
  const isOff = (drawing: Drawing, rooms: ReadonlySet<number> | null = null) => {
    act(() => render(icons(drawing, { shown: { width: 400, height: 200 }, scale: 1, settled: 1 } as OverlayPlace, rooms), page));
    return page.querySelector('.map-furniture-icon')!.classList.contains('off');
  };

  it("have the ink of a grey room's name in a room that is grey, and only there", () => {
    const drawing = home(piece(BED, 25, 10, 10, 10));
    expect([isOff(drawing), isOff(drawing, new Set([1])), isOff(drawing, new Set([2]))]).toEqual([false, false, true]);
  });

  it('have it outside every room, and not on a hole that the outline fills', () => {
    // Room 1 on the left half, with a small hole in it; the right half is outside.
    const half = rows(['a'.repeat(50) + '.'.repeat(50), 8], ['a'.repeat(20) + '.'.repeat(10) + 'a'.repeat(20) + '.'.repeat(50), 4], ['a'.repeat(50) + '.'.repeat(50), 38]);
    const bed = (x: number) => drawingOf(half, { furniture: [piece(BED, x, 10, 10, 10)] });
    expect([isOff(bed(25)), isOff(bed(75))]).toEqual([false, true]);
  });

  it('have it also without a grid of rooms, as in History and while the connection is lost', () => {
    const half = rows(['a'.repeat(50) + '.'.repeat(50), 50]);
    const bed = (x: number) => ({ ...drawingOf(half, { furniture: [piece(BED, x, 10, 10, 10)] }), grid: null });
    expect([isOff(bed(75)), isOff(bed(25), new Set([2])), isOff(bed(25), new Set([1]))]).toEqual([true, true, false]);
  });

  it('never have it on a map without rooms', () => {
    const half = rows(['_'.repeat(50) + '.'.repeat(50), 50]);
    const bed = (x: number) => drawingOf(half, { map_rooms_version: null, furniture: [piece(BED, x, 10, 10, 10)] });
    expect([isOff(bed(25)), isOff(bed(75))]).toEqual([false, false]);
  });

  it('are judged by the size at this zoom, and are none before the map is measured', () => {
    const small = home(piece(BED, 25, 10, 2, 2));
    draw({}, small);
    expect(page.innerHTML).toBe('');
    draw({ scale: 3 }, small);
    // Which stand is judged once the zoom has settled.
    expect(page.innerHTML).toBe('');
    draw({ scale: 3, settled: 3 }, small);
    expect(page.querySelectorAll('svg')).toHaveLength(1);
    draw({ scale: 1.5, settled: 3 }, small);
    expect(page.querySelectorAll('svg')).toHaveLength(1);
    draw({ shown: null }, small);
    expect(page.innerHTML).toBe('');
  });
});
