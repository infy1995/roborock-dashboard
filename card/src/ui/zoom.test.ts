import {
  clamp,
  INSET,
  isWhole,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  pinch,
  settle,
  step,
  STEP,
  transform,
  WHOLE,
  zoomAt,
  type Zoom,
} from './zoom';

const mid = { x: 0.5, y: 0.5 };

function expectZoom(found: Zoom, scale: number, x: number, y: number) {
  expect(found.scale).toBeCloseTo(scale);
  expect(found.x).toBeCloseTo(x);
  expect(found.y).toBeCloseTo(y);
}

describe('zoom', () => {
  it('starts from the whole map and goes from half of it to 6.25, by half as much again a press', () => {
    expect(WHOLE).toEqual({ scale: 1, x: 0.5, y: 0.5 });
    // The whole map is drawn at 0.8 of the view's fit, so 6.25 times it is the
    // 5 times of the fit that the largest magnification always was.
    expect(INSET).toBe(0.8);
    expect(MAX_SCALE).toBe(6.25);
    expect(MIN_SCALE).toBe(0.5);
    expect(STEP).toBe(1.5);
  });

  it('keeps the scale within its limits', () => {
    expect(clamp({ scale: 9, x: 0.5, y: 0.5 }).scale).toBe(6.25);
    expect(clamp({ scale: 0.1, x: 0.5, y: 0.5 }).scale).toBe(0.5);
    expect(clamp({ scale: 0.7, x: 0.5, y: 0.5 }).scale).toBe(0.7);
  });

  it('knows the whole map in the middle from any other place or size', () => {
    expect(isWhole({ ...WHOLE })).toBe(true);
    for (const other of [{ scale: 0.9 }, { scale: 1.1 }, { x: 0.4 }, { y: 0.6 }]) {
      expect(isWhole({ ...WHOLE, ...other }), JSON.stringify(other)).toBe(false);
    }
  });

  it('takes a scale that is all but at a limit as the limit', () => {
    expect(clamp({ scale: 1 + 1e-12, x: 0.2, y: 0.8 })).toStrictEqual({ scale: 1, x: 0.2, y: 0.8 });
    // And a place that is all but the middle as the middle.
    expect(clamp({ scale: 1 - 1e-12, x: 0.5 + 1e-12, y: 0.5 - 1e-12 })).toStrictEqual(WHOLE);
    expect(clamp({ scale: MIN_SCALE + 1e-12, x: 0.5, y: 0.5 }).scale).toBe(MIN_SCALE);
    expect(clamp({ scale: MAX_SCALE - 1e-12, x: 0.5, y: 0.5 }).scale).toBe(MAX_SCALE);
  });

  it('keeps the point of the view it zooms at where it is', () => {
    expectZoom(zoomAt(WHOLE, 2, { x: 0, y: 0 }), 2, 0.25, 0.25);
    expectZoom(zoomAt(WHOLE, 2, { x: 1, y: 0.5 }), 2, 0.75, 0.5);
    expectZoom(zoomAt({ scale: 2, x: 0.25, y: 0.25 }, 0.5, mid), 1, 0.25, 0.25);
    expectZoom(zoomAt(WHOLE, 0.5, { x: 0, y: 1 }), 0.5, 1, 0);
  });

  it('changes nothing at a limit', () => {
    const most = { scale: MAX_SCALE, x: 0.3, y: 0.7 };
    expect(zoomAt(most, STEP, mid)).toBe(most);
    const least = { scale: MIN_SCALE, x: 0.3, y: 0.7 };
    expect(zoomAt(least, 1 / STEP, mid)).toBe(least);
  });

  it('moves the map past its edges at any scale, until half of it or of the view is left', () => {
    // A view of the shape of the map. Larger than it, the map may leave half of the view empty.
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 0.5, y: 0 }), 2, 0.25, 0.5);
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 9, y: -9 }), 2, 0, 1);
    // Whole and smaller, half of the map stays.
    expectZoom(panBy(WHOLE, { x: 0.2, y: 0 }), 1, 0.3, 0.5);
    expectZoom(panBy(WHOLE, { x: 9, y: -9 }), 1, 0, 1);
    expectZoom(panBy({ scale: 0.5, x: 0.5, y: 0.5 }, { x: 9, y: -9 }), 0.5, -0.5, 1.5);
  });

  it('always leaves a quarter of the view or of the map in sight', () => {
    for (const room of [{ x: 1, y: 1 }, { x: 1.25, y: 1.25 }, { x: 3.75, y: 1.25 }, { x: 1.25, y: 4 }]) {
      for (const scale of [0.5, 0.8, 1, 1.3, 2, 6.25]) {
        for (const [x, y] of [[-99, -99], [99, 99], [-99, 99], [0.5, 99]]) {
          const found = clamp({ scale, x, y }, room);
          // How much of the smaller of the two is seen along an axis.
          const seen = (centre: number, space: number) => {
            const view = space / scale;
            return (Math.min(1, centre + view / 2) - Math.max(0, centre - view / 2)) / Math.min(1, view);
          };
          const label = `${scale} in ${room.x}x${room.y} at ${x}, ${y}`;
          expect(seen(found.x, room.x) * seen(found.y, room.y), label).toBeGreaterThanOrEqual(0.25 - 1e-9);
          // And no more than that where it was pushed as far as it goes.
          expect(seen(found.y, room.y), label).toBeCloseTo(0.5);
        }
      }
    }
  });

  it('goes by the room of the view on each axis', () => {
    // Three times as wide as the map: at 2 times the map is narrower than the view
    // and moves until its middle is at the edge; in height it fills the view.
    expectZoom(clamp({ scale: 2, x: -9, y: -9 }, { x: 3, y: 1 }), 2, -0.25, 0);
    expectZoom(clamp({ scale: 2, x: 9, y: 9 }, { x: 3, y: 1 }), 2, 1.25, 1);
    expectZoom(clamp({ scale: 2, x: -0.2, y: 0.3 }, { x: 3, y: 1 }), 2, -0.2, 0.3);
  });

  it('keeps the middle of a small map above the buttons, and their height clear at any size', () => {
    const room = { x: 1.25, y: 1.25, lift: 0.25 };
    const lowest = (scale: number) => {
      const { y } = clamp({ scale, x: 0.5, y: -9 }, room);
      // Where its middle is below that of the view, in heights of the whole map.
      return (0.5 - y) * scale;
    };
    expect(lowest(0.5)).toBeCloseTo(0.625 - 0.25);
    expect(lowest(1)).toBeCloseTo(0.625 - 0.25);
    // Larger than the view: its top edge stays as much above the middle of it.
    expect(lowest(4)).toBeCloseTo(2 - 0.25);
    // Upwards as without them, and never away from the middle.
    expect(clamp({ scale: 0.5, x: 0.5, y: 9 }, room).y).toBeCloseTo(1.75);
    expect(clamp({ scale: 1, x: 0.5, y: 0.4 }, { x: 1.25, y: 1.25, lift: 2 })).toEqual(WHOLE);
  });

  it('reaches the top of an enlarged map also in a view that the buttons nearly fill', () => {
    // A view of 60 px on a map of 48: the pill and its edge take 52 px of it.
    const room = { x: 1.25, y: 1.25, lift: 52 / 48 };
    for (const scale of [1.5, 4]) {
      const { y } = clamp({ scale, x: 0.5, y: -9 }, room);
      // The upper edge of the view, in fractions of the map.
      expect(y - room.y / (2 * scale), String(scale)).toBeLessThanOrEqual(1e-9);
    }
  });

  it('keeps a point outside the map, in the room beside it, where it is', () => {
    const room = { x: 2, y: 1 };
    const at = { x: -0.25, y: 0.5 };
    const before = { scale: 2, x: 0.5, y: 0.5 };
    const after = zoomAt(before, 2, at, room);
    // The point of the map under `at`, before and after.
    expect(after.x + (at.x - 0.5) / after.scale).toBeCloseTo(before.x + (at.x - 0.5) / 2);
    expectZoom(after, 4, 0.3125, 0.5);
    expectZoom(zoomAt(WHOLE, 1.5, at, room), 1.5, 0.25, 0.5);
  });

  it('pinches: the point under the held fingers goes to where they are now', () => {
    // Zoomed out from the left edge while the fingers move from the right edge to
    // the left one: the point of the map they held, 0.25, is under them, in the
    // middle of what is seen, as a zoom and then a move, each kept within the
    // map, would not have it.
    const edge = { scale: 4, x: 0.125, y: 0.5 };
    expectZoom(pinch(edge, 0.5, { x: 1, y: 0.5 }, { x: 0, y: 0.5 }), 2, 0.5, 0.5);
    const before = { scale: 2, x: 0.4, y: 0.6 };
    // Fingers that only spread zoom as at the point between them.
    const at = { x: 0.3, y: 0.7 };
    expect(pinch(before, 1.5, at, at)).toEqual(zoomAt(before, 1.5, at));
    // Fingers that only move, or at a limit of the scale, move the map.
    const by = { x: 0.1, y: -0.2 };
    const now = { x: at.x + by.x, y: at.y + by.y };
    const moved = panBy(before, by);
    expectZoom(pinch(before, 1, at, now), moved.scale, moved.x, moved.y);
    const most = { scale: MAX_SCALE, x: 0.4, y: 0.6 };
    const movedMost = panBy(most, by);
    expectZoom(pinch(most, 2, at, now), MAX_SCALE, movedMost.x, movedMost.y);
    const least = { scale: MIN_SCALE, x: 0.4, y: 0.6 };
    const movedLeast = panBy(least, by);
    expectZoom(pinch(least, 0.5, at, now), MIN_SCALE, movedLeast.x, movedLeast.y);
    expectZoom(pinch(WHOLE, 0.5, mid, mid), 0.5, 0.5, 0.5);
    // Within the room of the view.
    const wide = { x: 2, y: 1 };
    expectZoom(pinch({ scale: 4, x: 0.5, y: 0.5 }, 1, mid, { x: 9, y: 0.5 }, wide), 4, 0, 0.5);
  });

  it('is a transform of the layer, from its top left corner', () => {
    expect(transform({ scale: 2, x: 0.75, y: 0.5 })).toBe('translate(-100%, -50%) scale(2)');
    expect(transform({ scale: 1.5, x: 0.5, y: 0.5 })).toBe('translate(-25%, -25%) scale(1.5)');
    expect(transform({ scale: 2, x: 0.25, y: 0.25 })).toBe('translate(0%, 0%) scale(2)');
    expect(transform(WHOLE)).toBeUndefined();
    expect(transform({ scale: 1, x: 0.25, y: 0.5 })).toBe('translate(25%, 0%) scale(1)');
    expect(transform({ scale: 0.5, x: 0.5, y: 0.5 })).toBe('translate(25%, 25%) scale(0.5)');
  });

  it('is exactly whole again after as many steps back', () => {
    for (const factors of [
      [STEP, STEP, 1 / STEP, 1 / STEP],
      [1 / STEP, STEP],
    ]) {
      let zoom = WHOLE;
      for (const factor of factors) {
        zoom = zoomAt(zoom, factor, mid);
      }
      expect(zoom).toStrictEqual(WHOLE);
    }
  });

  it('stops a press of a button at the whole map in the middle, from either side', () => {
    expectZoom(step(WHOLE, STEP), 1.5, 0.5, 0.5);
    expectZoom(step(WHOLE, 1 / STEP), 1 / 1.5, 0.5, 0.5);
    // Reached and passed, wherever the map was.
    expect(step({ scale: 1.5, x: 0.9, y: 0.1 }, 1 / STEP)).toStrictEqual(WHOLE);
    expect(step({ scale: 1.2, x: 0.9, y: 0.1 }, 1 / STEP)).toStrictEqual(WHOLE);
    expect(step({ scale: 0.75, x: 0.9, y: 0.1 }, STEP)).toStrictEqual(WHOLE);
    // Not reached: around the middle of the view, where the map was moved to.
    expectZoom(step({ scale: 2.25, x: 0.9, y: 0.1 }, 1 / STEP), 1.5, 0.9, 0.1);
    expectZoom(step({ scale: 0.5, x: 0.9, y: 0.1 }, STEP), 0.75, 0.9, 0.1);
    // From the whole map that was moved it goes on.
    expectZoom(step({ scale: 1, x: 0.9, y: 0.1 }, 1 / STEP), 1 / 1.5, 0.9, 0.1);
    // In the room of the view.
    expectZoom(step({ scale: 0.5, x: 2.4, y: 0.5 }, STEP, { x: 2, y: 1 }), 0.75, 0.5 + 2 / 1.5, 0.5);
    const most = { scale: MAX_SCALE, x: 0.3, y: 0.7 };
    expect(step(most, STEP)).toBe(most);
  });

  const size = { width: 200, height: 100 };

  it('settles on the whole map after a pinch back to about its size, from either side', () => {
    for (const scale of [0.96, 1, 1.04]) {
      expect(settle({ scale, x: 0.2, y: 0.8 }, true, size), String(scale)).toStrictEqual(WHOLE);
    }
  });

  it('leaves a zoom that was meant, in or out, as the fingers left it', () => {
    for (const scale of [0.5, 0.95, 1.05, 2]) {
      const zoom = { scale, x: 0.5, y: 0.52 };
      expect(settle(zoom, true, size), String(scale)).toBe(zoom);
      expect(settle(zoom, false, size), String(scale)).toBe(zoom);
    }
  });

  it('leaves the whole map where fingers only moved it, but for all but the middle', () => {
    expect(settle({ scale: 1.03, x: 0.3, y: 0.5 }, false, size)).toStrictEqual({ scale: 1, x: 0.3, y: 0.5 });
    // Less than 24 px on the screen, however large the map is.
    expect(settle({ scale: 0.98, x: 0.5, y: 0.74 }, false, size)).toStrictEqual({ scale: 1, x: 0.5, y: 0.74 });
    expect(settle({ scale: 1.02, x: 0.5, y: 0.73 }, false, size)).toStrictEqual(WHOLE);
    expect(settle({ scale: 1, x: 0.6, y: 0.65 }, false, size).x).toBe(0.6);
    expect(settle({ scale: 1, x: 0.54, y: 0.5 }, false, { width: 800, height: 400 }).x).toBe(0.54);
    // One that has no size any more, as it left the page, stays.
    expect(settle({ scale: 1, x: 0.54, y: 0.5 }, false, { width: 0, height: 0 }).x).toBe(0.54);
  });
});
