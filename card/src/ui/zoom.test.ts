import {
  clamp,
  INSET,
  MAX_SCALE,
  movable,
  panBy,
  pinch,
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
  it('starts from the whole map and goes to 6.25, by half as much again a press', () => {
    expect(WHOLE).toEqual({ scale: 1, x: 0.5, y: 0.5 });
    // The whole map is drawn at 0.8 of the view's fit, so 6.25 times it is the
    // 5 times of the fit that the largest magnification always was.
    expect(INSET).toBe(0.8);
    expect(MAX_SCALE).toBe(6.25);
    expect(STEP).toBe(1.5);
  });

  it('keeps the scale within its limits and the view within the map', () => {
    expectZoom(clamp({ scale: 9, x: 0, y: 1 }), 6.25, 0.08, 0.92);
    expect(clamp({ scale: 0.5, x: 0.2, y: 0.2 })).toStrictEqual(WHOLE);
    // A view with the shape of the map, the default.
    expectZoom(clamp({ scale: 4, x: 0, y: 1 }, { x: 1, y: 1 }), 4, 0.125, 0.875);
  });

  it('takes a scale that is all but at a limit as the limit', () => {
    expect(clamp({ scale: 1 + 1e-12, x: 0.2, y: 0.8 })).toStrictEqual(WHOLE);
    expect(clamp({ scale: MAX_SCALE - 1e-12, x: 0.5, y: 0.5 }).scale).toBe(MAX_SCALE);
  });

  it('keeps the point of the view it zooms at where it is', () => {
    expectZoom(zoomAt(WHOLE, 2, { x: 0, y: 0 }), 2, 0.25, 0.25);
    expectZoom(zoomAt(WHOLE, 2, { x: 1, y: 0.5 }), 2, 0.75, 0.5);
    expectZoom(zoomAt({ scale: 2, x: 0.25, y: 0.25 }, 0.5, mid), 1, 0.5, 0.5);
  });

  it('changes nothing at a limit', () => {
    const most = { scale: MAX_SCALE, x: 0.3, y: 0.7 };
    expect(zoomAt(most, STEP, mid)).toBe(most);
    expect(zoomAt(WHOLE, 1 / STEP, mid)).toBe(WHOLE);
  });

  it('moves the map, but not out of its frame', () => {
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 0.5, y: 0 }), 2, 0.25, 0.5);
    expectZoom(panBy({ scale: 2, x: 0.5, y: 0.5 }, { x: 9, y: -9 }), 2, 0.25, 0.75);
  });

  it('lets a view with room to spare show the map up to its edges, and no further', () => {
    // Three times as wide as the map: at 4 times, the map is wider than the view.
    expectZoom(clamp({ scale: 4, x: 0, y: 0 }, { x: 3, y: 1 }), 4, 0.375, 0.125);
    expectZoom(clamp({ scale: 4, x: 1, y: 1 }, { x: 3, y: 1 }), 4, 0.625, 0.875);
    expectZoom(clamp({ scale: 4, x: 0.45, y: 0.3 }, { x: 3, y: 1 }), 4, 0.45, 0.3);
    expectZoom(clamp({ scale: 4, x: 0.1, y: 0.1 }, { x: 1, y: 2 }), 4, 0.125, 0.25);
  });

  it('keeps a map in the middle of a view it does not fill', () => {
    expectZoom(clamp({ scale: 2, x: 0.2, y: 0.2 }, { x: 3, y: 1 }), 2, 0.5, 0.25);
    // Exactly as wide as the view, and all but that.
    expectZoom(clamp({ scale: 3, x: 0.2, y: 0.5 }, { x: 3, y: 1 }), 3, 0.5, 0.5);
    expect(clamp({ scale: 3, x: 0.2, y: 0.5 }, { x: 3 - 1e-12, y: 1 }).x).toBe(0.5);
  });

  it('keeps a point outside the map, in the room beside it, where it is', () => {
    const room = { x: 2, y: 1 };
    const at = { x: -0.25, y: 0.5 };
    const before = { scale: 2, x: 0.5, y: 0.5 };
    const after = zoomAt(before, 2, at, room);
    // The point of the map under `at`, before and after.
    expect(after.x + (at.x - 0.5) / after.scale).toBeCloseTo(before.x + (at.x - 0.5) / 2);
    expectZoom(after, 4, 0.3125, 0.5);
    // Where the map is no wider than the view, it stays in the middle.
    expectZoom(zoomAt(WHOLE, 1.5, at, room), 1.5, 0.5, 0.5);
  });

  it('moves the map within the view with room to spare', () => {
    expectZoom(panBy({ scale: 4, x: 0.5, y: 0.5 }, { x: 9, y: -9 }, { x: 2, y: 1 }), 4, 0.25, 0.875);
    expectZoom(panBy({ scale: 1.5, x: 0.5, y: 0.5 }, { x: 9, y: 0 }, { x: 2, y: 1 }), 1.5, 0.5, 0.5);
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
    expect(pinch(WHOLE, 0.5, at, now)).toStrictEqual(WHOLE);
    // Within the room of the view.
    const wide = { x: 2, y: 1 };
    expectZoom(pinch({ scale: 4, x: 0.5, y: 0.5 }, 1, mid, { x: 9, y: 0.5 }, wide), 4, 0.25, 0.5);
  });

  it('is a transform of the layer, from its top left corner', () => {
    expect(transform({ scale: 2, x: 0.75, y: 0.5 })).toBe('translate(-100%, -50%) scale(2)');
    expect(transform({ scale: 1.5, x: 0.5, y: 0.5 })).toBe('translate(-25%, -25%) scale(1.5)');
    expect(transform({ scale: 2, x: 0.25, y: 0.25 })).toBe('translate(0%, 0%) scale(2)');
    expect(transform(WHOLE)).toBeUndefined();
  });

  it('can be moved only once the map is larger than the view in at least one direction', () => {
    // A view of the map's shape has the room 1.25 of the margin; a view three
    // times as wide as the map has 3.75 across and 1.25 down; a high one 1.25 and 2.
    // The smaller room counts: at 1.3 the map is larger than the view in one
    // direction in each of these, although the other room is larger.
    const rooms = [
      { x: 1.25, y: 1.25 },
      { x: 3.75, y: 1.25 },
      { x: 1.25, y: 2 },
    ];
    for (const room of rooms) {
      // The map is smaller than the view in one axis until its scale passes the
      // smaller room: nothing can move before that.
      for (const scale of [1, 1.2, 1.25]) {
        expect(movable({ scale, x: 0.5, y: 0.5 }, room), `${scale} in ${room.x}x${room.y}`).toBe(
          false,
        );
      }
      for (const scale of [1.3, 1.5, 6.25]) {
        expect(movable({ scale, x: 0.5, y: 0.5 }, room), `${scale} in ${room.x}x${room.y}`).toBe(
          true,
        );
      }
    }
    // The smaller room counts, not the larger.
    expect(movable({ scale: 1.6, x: 0.5, y: 0.5 }, { x: 1.6, y: 3 })).toBe(false);
    expect(movable({ scale: 1.7, x: 0.5, y: 0.5 }, { x: 1.6, y: 3 })).toBe(true);
    // A scale that is all but at the room, as steps there and back leave it.
    expect(movable({ scale: 1.25 + 1e-12, x: 0.5, y: 0.5 }, rooms[0]!)).toBe(false);
    // Without a room, the whole map is the one that cannot move.
    expect(movable(WHOLE, { x: 1, y: 1 })).toBe(false);
    expect(movable({ scale: 1.1, x: 0.5, y: 0.5 }, { x: 1, y: 1 })).toBe(true);
  });

  it('is exactly whole again after as many steps back', () => {
    let zoom = WHOLE;
    for (const factor of [STEP, STEP, 1 / STEP, 1 / STEP]) {
      zoom = zoomAt(zoom, factor, mid);
    }
    expect(zoom).toStrictEqual(WHOLE);
  });
});
