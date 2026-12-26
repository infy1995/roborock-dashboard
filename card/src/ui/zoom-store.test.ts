import { WHOLE } from './zoom';
import { readZoom, writeZoom, type ZoomMemory } from './zoom-store';

const KEY = 'roborock-dashboard-card:map-zoom:image.map';
const TWICE = { scale: 2, x: 0.25, y: 0.75 };

const memory = (): ZoomMemory => ({ places: new Map() });

let debug: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;

beforeEach(() => {
  debug = vi.fn<(...args: unknown[]) => void>();
  vi.spyOn(console, 'debug').mockImplementation(debug);
});

afterEach(() => vi.restoreAllMocks());

describe('zoom store', () => {
  it('has the whole map for a map it knows nothing of', () => {
    expect(readZoom(memory(), 'image.map')).toStrictEqual(WHOLE);
    expect(debug).not.toHaveBeenCalled();
  });

  it('keeps the place of each map apart', () => {
    const places = memory();
    writeZoom(places, 'image.up', TWICE);
    writeZoom(places, 'image.down', { scale: 3, x: 0.5, y: 0.5 });
    expect(readZoom(places, 'image.up')).toEqual(TWICE);
    expect(readZoom(places, 'image.down')).toEqual({ scale: 3, x: 0.5, y: 0.5 });
    writeZoom(places, 'image.up', WHOLE);
    expect(readZoom(places, 'image.up')).toStrictEqual(WHOLE);
  });
});

describe('zoom store in the browser', () => {
  it('stores a zoom, which a new memory reads', () => {
    writeZoom(memory(), 'image.map', TWICE);
    expect(localStorage.getItem(KEY)).toBe('{"scale":2,"x":0.25,"y":0.75}');
    expect(readZoom(memory(), 'image.map')).toEqual(TWICE);
  });

  it('removes the item for the whole map', () => {
    writeZoom(memory(), 'image.map', TWICE);
    writeZoom(memory(), 'image.map', { ...WHOLE });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('stores the whole map that was moved, and one that is smaller', () => {
    for (const zoom of [{ scale: 1, x: 0.9, y: 0.5 }, { scale: 0.5, x: 0.5, y: 0.5 }]) {
      writeZoom(memory(), 'image.map', zoom);
      expect(readZoom(memory(), 'image.map')).toEqual(zoom);
    }
  });

  it('keeps a zoom in memory only when told not to store it', () => {
    const places = memory();
    writeZoom(places, 'image.map', TWICE, { store: false });
    expect(readZoom(places, 'image.map')).toEqual(TWICE);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('reads storage once, and logs once that a stored zoom is restored', () => {
    localStorage.setItem(KEY, JSON.stringify(TWICE));
    const places = memory();
    const read = vi.spyOn(Storage.prototype, 'getItem');
    readZoom(places, 'image.map');
    expect(readZoom(places, 'image.map')).toEqual(TWICE);
    expect(read).toHaveBeenCalledTimes(1);
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: the map zoom is restored']]);
  });

  it.each([
    '{',
    'null',
    '3',
    '{"scale":"2"}',
    '{"scale":2,"x":"0.5","y":0.5}',
    '{"scale":2,"x":0.5}',
    '{"scale":1e999,"x":0.5,"y":0.5}',
  ])('reads %s as the whole map, and logs it once', (stored) => {
    localStorage.setItem(KEY, stored);
    const places = memory();
    expect(readZoom(places, 'image.map')).toStrictEqual(WHOLE);
    expect(readZoom(places, 'image.map')).toStrictEqual(WHOLE);
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: the stored map zoom is not valid']]);
  });

  it.each([
    [99, 6.25],
    [0.01, 0.5],
    [-3, 0.5],
  ])('reads a stored scale of %s as %s, and leaves the place to the view that shows it', (scale, read) => {
    localStorage.setItem(KEY, `{"scale":${scale},"x":-1,"y":2}`);
    expect(readZoom(memory(), 'image.map')).toEqual({ scale: read, x: -1, y: 2 });
  });

  it.each(['getItem', 'setItem', 'removeItem', 'localStorage'] as const)(
    'goes on in memory when %s throws, and logs it once',
    (what) => {
      const fail = () => {
        throw new DOMException('no', 'SecurityError');
      };
      if (what === 'localStorage') {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(fail);
      } else {
        vi.spyOn(Storage.prototype, what).mockImplementation(fail);
      }
      const places = memory();
      expect(readZoom(places, 'image.map')).toStrictEqual(WHOLE);
      for (const zoom of [TWICE, WHOLE, TWICE, WHOLE, TWICE]) {
        writeZoom(places, 'image.map', zoom);
        expect(readZoom(places, 'image.map')).toEqual(zoom);
      }
      expect(debug.mock.calls).toEqual([
        ['roborock-dashboard-card: the map zoom cannot be stored: %s', 'SecurityError'],
      ]);
    },
  );
});

describe('zoom store of a volatile memory', () => {
  const volatile = (): ZoomMemory => ({ places: new Map(), volatile: true });

  it('keeps a zoom in memory and never touches the browser storage', () => {
    localStorage.setItem(KEY, '{"scale":3,"x":0.5,"y":0.5}');
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const places = volatile();
    // What the storage holds for the same entity is not read.
    expect(readZoom(places, 'image.map')).toStrictEqual(WHOLE);
    writeZoom(places, 'image.map', TWICE);
    writeZoom(places, 'image.other', TWICE, { store: false });
    expect(readZoom(places, 'image.map')).toEqual(TWICE);
    writeZoom(places, 'image.map', WHOLE);
    expect(readZoom(places, 'image.map')).toStrictEqual(WHOLE);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe('{"scale":3,"x":0.5,"y":0.5}');
    expect(debug).not.toHaveBeenCalled();
  });
});
