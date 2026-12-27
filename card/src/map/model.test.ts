import type { Drawing } from '../data/map-drawing';
import { drawingOf, rows } from '../testing/maps';
import { modelOf, newModelMemory, nextModel } from './model';

const MAP = rows(['.'.repeat(30), 4], [`..${'a'.repeat(12)}#${'b'.repeat(13)}..`, 12], ['.'.repeat(30), 4]);
const SQUARE = [[10500, 5800], [11000, 5800], [11000, 5400], [10500, 5400]];
const THINGS = {
  furniture: [{ kind: 45, points: SQUARE }],
  carpets: { areas: [SQUARE], cells: null, cells_known: false },
  limits: { no_go: [SQUARE], no_mop: [], walls: null, thresholds: [SQUARE], no_carpet: null },
};
const ROUTE = { points: [[10500, 5500], [10900, 5500]] as const };

describe('the model of a drawing', () => {
  it('has the shapes, their colours, the way and the box of the map', () => {
    const model = nextModel(null, drawingOf(MAP, THINGS, ROUTE));
    expect([...model.paths.rooms.keys()]).toEqual([1, 2]);
    expect([...model.hues]).toEqual([[1, 5], [2, 6]]);
    expect([model.way.full, model.pieces.length, model.carpet !== '']).toEqual(['M10 10L18 10', 1, true]);
    // The map with a margin of 2 % of its larger side, to a quarter of a cell.
    expect(model.box).toEqual({ x0: 1.5, y0: 3.5, x1: 28.5, y1: 16.5 });
  });

  it('has the zones in fractions of the grid, and what is not known as that', () => {
    const { limits } = nextModel(null, drawingOf(MAP, THINGS));
    const place = [[10 / 30, 4 / 20], [20 / 30, 4 / 20], [20 / 30, 12 / 20], [10 / 30, 12 / 20]];
    expect(limits).toEqual({ no_go: [place], no_mop: [], walls: null, thresholds: [place], no_carpet: null });
    expect(nextModel(null, drawingOf(MAP)).limits).toBeNull();
  });

  it('gives a room the same colour on a map that differs otherwise, as Now and History do', () => {
    const map = (floor: string) => drawingOf(rows(['.'.repeat(30), 3], [`..${floor}..`, 14], ['.'.repeat(30), 3]));
    const now = nextModel(null, map('a'.repeat(20) + 'b'.repeat(6)));
    // Room 2 alone, and larger, on another map.
    const past = nextModel(null, map('b'.repeat(26)));
    expect(past.hues.get(2)).toBe(now.hues.get(2));
  });

  it('counts the rooms also of a drawing whose grid is gone with its connection', () => {
    const drawing = drawingOf(MAP);
    expect(nextModel(null, { ...drawing, grid: null }).hues).toEqual(nextModel(null, drawing).hues);
  });

  it('keeps every part that a new drawing does not change', () => {
    const first = nextModel(null, drawingOf(MAP, THINGS, ROUTE));
    const { drawing } = first;
    const same = nextModel(first, { ...drawing, payload: { ...drawing.payload, version: 'd2', robot: { x: 1, y: 1, angle: 0 } } });
    for (const part of ['outline', 'paths', 'hues', 'box', 'carpet', 'pieces', 'way', 'limits'] as const) {
      expect(same[part], part).toBe(first[part]);
    }
    expect(same.drawing.payload.version).toBe('d2');
  });

  it('has the dirty places again once the map is no longer held, though they are the same', () => {
    const dirty = [{ kind: 'dry' as const, points: [[10100, 5900], [10500, 5900], [10500, 5500]] }];
    const { drawing } = nextModel(null, drawingOf(MAP, { ...THINGS, dirty }));
    const given = (held: boolean) => ({ ...drawing, payload: { ...drawing.payload, held } });
    const [found, held] = [nextModel(null, given(false)), nextModel(null, given(true))];
    expect([found, held, nextModel(found, given(true)), nextModel(held, given(false))].map((one) => one.dirty.length)).toEqual([1, 0, 0, 1]);
    expect(nextModel(found, given(false)).dirty).toBe(found.dirty);
  });

  it('lets a room beyond ten keep its colour as the map changes', () => {
    /** Rooms as strips side by side, in this order. */
    const strips = (ids: readonly number[]): Drawing => {
      const [wide, high] = [10 * ids.length + 4, 20];
      const drawing = drawingOf(rows(['.'.repeat(wide), 4], [`..${'a'.repeat(wide - 4)}..`, 12], ['.'.repeat(wide), 4]));
      return { ...drawing, rooms: Uint8Array.from({ length: wide * high }, (_one, at) => (drawing.rooms[at] ? ids[Math.floor(((at % wide) - 2) / 10)] : 0)) };
    };
    const first = nextModel(null, strips([16, 26, 17, 18, 19, 20, 21, 22, 23, 24, 25]));
    const moved = strips([16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
    // Without the map before, it would take another one.
    expect([first.hues.get(26), nextModel(null, moved).hues.get(26), nextModel(first, moved).hues.get(26)]).toEqual([2, 0, 2]);
  });

  it('works out again what a new drawing changes, and what lies elsewhere on a larger grid', () => {
    const first = nextModel(null, drawingOf(MAP, THINGS, ROUTE));
    const { drawing } = first;
    const longer = nextModel(first, { ...drawing, route: Int32Array.from([10500, 5500, 11000, 5500]) });
    expect([longer.way.full, longer.pieces === first.pieces]).toEqual(['M10 10L20 10', true]);
    const bare = nextModel(first, { ...drawing, payload: { ...drawing.payload, furniture: null, carpets: null, limits: null } });
    expect([bare.pieces, bare.carpet, bare.limits]).toEqual([[], '', null]);
    const grown = nextModel(first, drawingOf([...rows(['.'.repeat(30), 3]), ...MAP], THINGS, ROUTE));
    expect([grown.outline === first.outline, grown.way.full, grown.pieces[0].y - first.pieces[0].y, grown.box.y0]).toEqual([true, 'M10 13L18 13', 3, 6.5]);
    // A room keeps its colour as the shapes change.
    const other = nextModel(first, drawingOf(MAP.map((row) => row.replace(/b{4}/, 'cccc')), THINGS));
    expect([other.outline === first.outline, other.hues.get(1), other.hues.get(2)]).toEqual([false, 5, 6]);
  });
});

describe('a drawing that cannot be worked out', () => {
  const broken = (version: string): Drawing => {
    const drawing = drawingOf(MAP, { version });
    return { ...drawing, get kinds(): Uint8Array { throw new RangeError('room Kitchen'); } };
  };
  let said: string[];
  beforeEach(() => {
    said = [];
    vi.spyOn(console, 'debug').mockImplementation((text: string, ...more: unknown[]) => {
      said.push(more.reduce<string>((line, one) => line.replace('%s', String(one)), text));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('is one model for as long as it is the same drawing', () => {
    const memory = newModelMemory();
    const drawing = drawingOf(MAP);
    expect(modelOf(memory, drawing)).toBe(modelOf(memory, drawing));
    expect(said).toEqual([]);
  });

  it('leaves its version to the picture, says once why without a word of it, and the next one is tried again', () => {
    const memory = newModelMemory();
    expect([modelOf(memory, broken('d1')), modelOf(memory, broken('d1')), modelOf(memory, drawingOf(MAP, { version: 'd1' }))]).toEqual([null, null, null]);
    expect(said).toEqual(['roborock-dashboard-card: the drawing of the map: not drawn (RangeError)']);
    expect(modelOf(memory, drawingOf(MAP, { version: 'd2' }))).not.toBeNull();
  });

  it('leaves the map to the picture for good after a second one', () => {
    const memory = newModelMemory();
    modelOf(memory, broken('d1'));
    modelOf(memory, drawingOf(MAP, { version: 'd2' }));
    expect(modelOf(memory, broken('d3'))).toBeNull();
    expect(modelOf(memory, drawingOf(MAP, { version: 'd4' }))).toBeNull();
    expect(said).toHaveLength(2);
    expect(said[1]).toContain('not drawn (RangeError); the picture stays');
  });
});
