import { clamp, MAX_SCALE, panBy, STEP, transform, WHOLE, zoomAt, type Zoom } from './zoom';

const mid = { x: 0.5, y: 0.5 };

function expectZoom(found: Zoom, scale: number, x: number, y: number) {
  expect(found.scale).toBeCloseTo(scale);
  expect(found.x).toBeCloseTo(x);
  expect(found.y).toBeCloseTo(y);
}

describe('zoom', () => {
  it('starts from the whole map and goes to 5, by half as much again a press', () => {
    expect(WHOLE).toEqual({ scale: 1, x: 0.5, y: 0.5 });
    expect(MAX_SCALE).toBe(5);
    expect(STEP).toBe(1.5);
  });

  it('keeps the scale within its limits and the view within the map', () => {
    expectZoom(clamp({ scale: 9, x: 0, y: 1 }), 5, 0.1, 0.9);
    expect(clamp({ scale: 0.5, x: 0.2, y: 0.2 })).toStrictEqual(WHOLE);
  });

  it('takes a scale that is all but at a limit as the limit', () => {
    expect(clamp({ scale: 1 + 1e-12, x: 0.2, y: 0.8 })).toStrictEqual(WHOLE);
    expect(clamp({ scale: 5 - 1e-12, x: 0.5, y: 0.5 }).scale).toBe(5);
  });

  it('keeps the point of the view it zooms at where it is', () => {
    expectZoom(zoomAt(WHOLE, 2, { x: 0, y: 0 }), 2, 0.25, 0.25);
    expectZoom(zoomAt(WHOLE, 2, { x: 1, y: 0.5 }), 2, 0.75, 0.5);
    expectZoom(zoomAt({ scale: 2, x: 0.25, y: 0.25 }, 0.5, mid), 1, 0.5, 0.5);
  });

  it('changes nothing at a limit', () => {
    const most = { scale: 5, x: 0.3, y: 0.7 };
    expect(zoomAt(most, STEP, mid)).toBe(most);
    expect(zoomAt(WHOLE, 1 / STEP, mid)).toBe(WHOLE);
  });

  it('moves the map, but not out of its frame', () => {
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 0.5, y: 0 }), 2, 0.25, 0.5);
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 9, y: -9 }), 2, 0.25, 0.75);
  });

  it('is a transform of the layer, from its top left corner', () => {
    expect(transform({ scale: 2, x: 0.75, y: 0.5 })).toBe('translate(-100%, -50%) scale(2)');
    expect(transform({ scale: 1.5, x: 0.5, y: 0.5 })).toBe('translate(-25%, -25%) scale(1.5)');
    expect(transform({ scale: 2, x: 0.25, y: 0.25 })).toBe('translate(0%, 0%) scale(2)');
    expect(transform(WHOLE)).toBeUndefined();
  });

  it('is exactly whole again after as many steps back', () => {
    let zoom = WHOLE;
    for (const factor of [STEP, STEP, 1 / STEP, 1 / STEP]) {
      zoom = zoomAt(zoom, factor, mid);
    }
    expect(zoom).toStrictEqual(WHOLE);
  });
});
