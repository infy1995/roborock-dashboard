import { readMapShape, writeMapShape, type ProportionsMemory } from './map-shape-store';

const KEY = 'roborock-dashboard-card:map-shape:image.map';
const WIDE = { w: 736, h: 496 };

describe('the proportions of a map in the browser', () => {
  let debug: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives a new card what was written, for that map only, and says so once', () => {
    writeMapShape({}, 'image.map', WIDE);
    const memory: ProportionsMemory = {};
    const read = vi.spyOn(Storage.prototype, 'getItem');
    expect(readMapShape(memory, 'image.map')).toEqual(WIDE);
    expect(readMapShape(memory, 'image.map')).toEqual(WIDE);
    expect(read).toHaveBeenCalledTimes(1);
    expect(readMapShape(memory, 'image.other')).toBeNull();
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: the proportions of the map are restored']]);
  });

  it('writes only what the storage does not hold already', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const memory: ProportionsMemory = {};
    writeMapShape(memory, 'image.map', WIDE);
    writeMapShape(memory, 'image.map', { ...WIDE });
    writeMapShape({}, 'image.map', WIDE);
    expect(write).toHaveBeenCalledTimes(1);
    writeMapShape(memory, 'image.map', { w: 500, h: 496 });
    expect(write).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ w: 500, h: 496 });
    expect(readMapShape(memory, 'image.map')).toEqual({ w: 500, h: 496 });
  });

  it.each(['{', 'null', '3', '{"w":"736","h":496}', '{"w":736}', '{"w":0,"h":496}', '{"w":736,"h":-1}', '{"w":1e999,"h":496}'])(
    'reads %s as none, and logs it once',
    (stored) => {
      localStorage.setItem(KEY, stored);
      const memory: ProportionsMemory = {};
      expect(readMapShape(memory, 'image.map')).toBeNull();
      expect(readMapShape(memory, 'image.map')).toBeNull();
      expect(debug.mock.calls).toEqual([['roborock-dashboard-card: the stored proportions of the map are not valid']]);
    },
  );

  it('goes on in memory when the browser refuses the storage, and logs it once', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    const memory: ProportionsMemory = {};
    expect(readMapShape(memory, 'image.map')).toBeNull();
    writeMapShape(memory, 'image.map', WIDE);
    expect(readMapShape(memory, 'image.map')).toEqual(WIDE);
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: the proportions of the map cannot be stored: %s', 'SecurityError']]);
  });

  it('neither reads nor writes for a map that is not kept', () => {
    localStorage.setItem(KEY, JSON.stringify(WIDE));
    const memory: ProportionsMemory = { volatile: true };
    expect(readMapShape(memory, 'image.map')).toBeNull();
    writeMapShape(memory, 'image.map', { w: 1, h: 1 });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(WIDE);
  });
});
