import { WHOLE } from './zoom';
import { readZoom, writeZoom, type ZoomMemory } from './zoom-store';

const memory = (): ZoomMemory => ({ places: new Map() });

describe('zoom store', () => {
  it('has the whole map for a map it knows nothing of', () => {
    expect(readZoom(memory(), 'image.map')).toStrictEqual(WHOLE);
  });

  it('keeps the place of each map apart', () => {
    const places = memory();
    writeZoom(places, 'image.up', { scale: 2, x: 0.25, y: 0.75 });
    writeZoom(places, 'image.down', { scale: 3, x: 0.5, y: 0.5 });
    expect(readZoom(places, 'image.up')).toEqual({ scale: 2, x: 0.25, y: 0.75 });
    expect(readZoom(places, 'image.down')).toEqual({ scale: 3, x: 0.5, y: 0.5 });
    writeZoom(places, 'image.up', WHOLE);
    expect(readZoom(places, 'image.up')).toStrictEqual(WHOLE);
  });
});
