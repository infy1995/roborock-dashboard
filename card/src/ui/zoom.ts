// The arithmetic of a zoomed map. Everything is in fractions of the shown area of
// the picture (the map), so that it holds at any size of the map. The whole map
// lies in the middle of the view, which may be wider or higher than the map.

/** A point, or a movement, in fractions. */
export interface Point {
  x: number;
  y: number;
}

/** `x` and `y`: the centre of what is seen, in fractions of the shown area. */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}

export const WHOLE: Zoom = { scale: 1, x: 0.5, y: 0.5 };
export const MAX_SCALE = 5;
/** What one press of a button zooms by. */
export const STEP = 1.5;
/**
 * How many times as wide and as high as the whole map the view is, which shows
 * it in its middle; one of them is 1. This: a view with the shape of the map.
 */
export const NO_ROOM: Point = { x: 1, y: 1 };

/** What is left of a scale at a limit after steps there and back. */
const NEARLY = 1e-9;

/**
 * The scale within its limits, and what is seen within the map: in `room`, the
 * room of the view, a map that is larger than the view reaches up to its edges
 * and no further, and one that is not stays in the middle.
 */
export function clamp({ scale, x, y }: Zoom, room: Point = NO_ROOM): Zoom {
  let within = Math.min(MAX_SCALE, Math.max(1, scale));
  for (const limit of [1, MAX_SCALE]) {
    if (Math.abs(within - limit) < NEARLY) {
      within = limit;
    }
  }
  const inside = (centre: number, space: number) => {
    // Half of what is seen, so the closest the centre may come to an edge.
    const half = space / (2 * within);
    return half >= 0.5 - NEARLY ? 0.5 : Math.min(1 - half, Math.max(half, centre));
  };
  return { scale: within, x: inside(x, room.x), y: inside(y, room.y) };
}

/**
 * Zooms by `factor` and keeps the point at `at`, a fraction of the map that may
 * lie beside it, where it is. At a limit the zoom is returned as it is.
 */
export function zoomAt(zoom: Zoom, factor: number, at: Point, room: Point = NO_ROOM): Zoom {
  const { scale } = clamp({ ...zoom, scale: zoom.scale * factor });
  if (scale === zoom.scale) {
    return zoom;
  }
  // The point of the map under `at` stays there.
  const centre = (old: number, offset: number) =>
    old + (offset - 0.5) / zoom.scale - (offset - 0.5) / scale;
  return clamp({ scale, x: centre(zoom.x, at.x), y: centre(zoom.y, at.y) }, room);
}

/** Moves the map by `by`, a fraction of the map. */
export function panBy(zoom: Zoom, by: Point, room: Point = NO_ROOM): Zoom {
  const { scale } = zoom;
  return clamp({ scale, x: zoom.x - by.x / scale, y: zoom.y - by.y / scale }, room);
}

/**
 * Zooms by `factor` and moves the point of the map that was at `held` to `now`,
 * fractions of the map that may lie beside it, as two fingers do: once, so that
 * a zoom that would end beyond an edge does not lose the movement. At a limit of
 * the scale only the movement counts.
 */
export function pinch(
  zoom: Zoom,
  factor: number,
  held: Point,
  now: Point,
  room: Point = NO_ROOM,
): Zoom {
  const { scale } = clamp({ ...zoom, scale: zoom.scale * factor });
  if (scale === zoom.scale) {
    // As a movement only, so that fingers that stay leave the map exactly there.
    return panBy(zoom, { x: now.x - held.x, y: now.y - held.y }, room);
  }
  const centre = (old: number, from: number, to: number) =>
    old + (from - 0.5) / zoom.scale - (to - 0.5) / scale;
  const x = centre(zoom.x, held.x, now.x);
  const y = centre(zoom.y, held.y, now.y);
  return clamp({ scale, x, y }, room);
}

/** Whether two zooms show the same. */
export const same = (one: Zoom, other: Zoom): boolean =>
  one.scale === other.scale && one.x === other.x && one.y === other.y;

/**
 * The CSS transform of the layer that holds the picture, with its origin at the
 * top left; none for the whole map. The layer is the whole map, in the middle of
 * the view.
 */
export function transform({ scale, x, y }: Zoom): string | undefined {
  if (scale === 1) {
    return undefined;
  }
  // To four decimals: 25.000000000000004% is 25%.
  const shift = (centre: number) => `${Math.round((0.5 - centre * scale) * 1e6) / 1e4}%`;
  return `translate(${shift(x)}, ${shift(y)}) scale(${scale})`;
}
