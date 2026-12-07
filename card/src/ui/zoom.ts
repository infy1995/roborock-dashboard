// The arithmetic of a zoomed map. Everything is in fractions, so that it holds at
// any size of the map.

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

/** What is left of a scale at a limit after steps there and back. */
const NEARLY = 1e-9;

/** The scale within its limits, and what is seen within the map. */
export function clamp({ scale, x, y }: Zoom): Zoom {
  let within = Math.min(MAX_SCALE, Math.max(1, scale));
  for (const limit of [1, MAX_SCALE]) {
    if (Math.abs(within - limit) < NEARLY) {
      within = limit;
    }
  }
  // Half of what is seen, so the closest the centre may come to an edge.
  const half = 0.5 / within;
  const inside = (centre: number) => Math.min(1 - half, Math.max(half, centre));
  return { scale: within, x: inside(x), y: inside(y) };
}

/**
 * Zooms by `factor` and keeps the point at `at`, a fraction of the view, where it
 * is. At a limit the zoom is returned as it is.
 */
export function zoomAt(zoom: Zoom, factor: number, at: Point): Zoom {
  const { scale } = clamp({ ...zoom, scale: zoom.scale * factor });
  if (scale === zoom.scale) {
    return zoom;
  }
  // The point of the map under `at` stays there.
  const centre = (old: number, offset: number) =>
    old + (offset - 0.5) / zoom.scale - (offset - 0.5) / scale;
  return clamp({ scale, x: centre(zoom.x, at.x), y: centre(zoom.y, at.y) });
}

/** Moves the map by `by`, a fraction of the view. */
export function panBy(zoom: Zoom, by: Point): Zoom {
  return clamp({ scale: zoom.scale, x: zoom.x - by.x / zoom.scale, y: zoom.y - by.y / zoom.scale });
}

/**
 * The CSS transform of the layer that holds the picture, with its origin at the
 * top left; none for the whole map.
 */
export function transform({ scale, x, y }: Zoom): string | undefined {
  if (scale === 1) {
    return undefined;
  }
  // To four decimals: 25.000000000000004% is 25%.
  const shift = (centre: number) => `${Math.round((0.5 - centre * scale) * 1e6) / 1e4}%`;
  return `translate(${shift(x)}, ${shift(y)}) scale(${scale})`;
}
