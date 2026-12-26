// The arithmetic of a zoomed map. Everything is in fractions of the shown area of
// the picture (the map), so that it holds at any size of the map. The whole map
// lies in the middle of the view, which is wider or higher than the map, by a
// margin at least; at any scale the map may be moved from there, past its edges.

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
/**
 * How large the whole map is drawn, as a part of the box its view fits it in: it
 * lies in the middle of that box, with a margin of a tenth of it on every side.
 * Here and not in `room.ts`, which imports this file.
 */
export const INSET = 0.8;
/** 5 times the box the view fits the map in, which is what the zoom always reached. */
export const MAX_SCALE = 5 / INSET;
/** Half the whole map: smaller, a phone shows little more than its outline. */
export const MIN_SCALE = 0.5;
/** What one press of a button zooms by. */
export const STEP = 1.5;
/**
 * How many times as wide and as high as the whole map the view is, which shows
 * it in its middle: a view that is the map and no more. The default of the
 * functions below, and what `roomOf` says before the view was measured; a
 * measured view has at least `1 / INSET` of room in both directions.
 */
export const NO_ROOM: Room = { x: 1, y: 1 };
/**
 * The room of a view, and how much of its height the buttons take from below (`lift`), in
 * heights of the whole map.
 */
export interface Room extends Point {
  lift?: number;
}

/** What is left of a scale at a limit after steps there and back. */
const NEARLY = 1e-9;

/** Whether a zoom shows the map whole and in the middle, as it starts. */
export const isWhole = (zoom: Zoom): boolean => same(zoom, WHOLE);

/** The scale within its limits. */
export function clampScale(scale: number): number {
  const within = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  return [MIN_SCALE, 1, MAX_SCALE].find((mark) => Math.abs(within - mark) < NEARLY) ?? within;
}

/**
 * The scale within its limits, and the map in sight: in `room`, the room of the
 * view, it moves in each direction until half of it, or of the view where that is
 * smaller, is left in view. So the middle of the view stays on the map, or the
 * middle of the map in the view, and at least a quarter of the smaller of the two
 * is always seen. Downwards the view counts only to the top of the buttons (`lift`), so
 * the upper half of a small map never goes under them; in a view so low that they take more
 * than half of it, only to its middle, so that the top of an enlarged map can be reached.
 */
export function clamp({ scale, x, y }: Zoom, room: Room = NO_ROOM): Zoom {
  const within = clampScale(scale);
  const inside = (centre: number, space: number, lift = 0) => {
    // How far the centre of what is seen may lie from the middle of the map.
    const reach = Math.max(0.5, space / (2 * within));
    return Math.abs(centre - 0.5) < NEARLY
      ? 0.5
      : Math.min(0.5 + reach, Math.max(0.5 - (reach - Math.min(lift, space / 2) / within), centre));
  };
  return { scale: within, x: inside(x, room.x), y: inside(y, room.y, room.lift) };
}

/**
 * Zooms by `factor` and keeps the point at `at`, a fraction of the map that may
 * lie beside it, where it is. At a limit the zoom is returned as it is.
 */
export function zoomAt(zoom: Zoom, factor: number, at: Point, room: Room = NO_ROOM): Zoom {
  const scale = clampScale(zoom.scale * factor);
  if (scale === zoom.scale) {
    return zoom;
  }
  // The point of the map under `at` stays there.
  const centre = (old: number, offset: number) =>
    old + (offset - 0.5) / zoom.scale - (offset - 0.5) / scale;
  return clamp({ scale, x: centre(zoom.x, at.x), y: centre(zoom.y, at.y) }, room);
}

/**
 * What a press of a button does: zooms by `factor` around the middle of the view,
 * and a press that reaches or passes the size of the whole map stops there, with
 * the map in the middle. So the buttons always lead back to the whole map.
 */
export function step(zoom: Zoom, factor: number, room: Room = NO_ROOM): Zoom {
  const next = zoomAt(zoom, factor, { x: 0.5, y: 0.5 }, room);
  return zoom.scale !== 1 && (zoom.scale - 1) * (next.scale - 1) <= 0 ? WHOLE : next;
}

/** Whether a scale is so close to the whole map's that fingers cannot tell. */
export const nearlyWhole = (scale: number): boolean => scale > 1 / 1.05 && scale < 1.05;
/** How close to the middle a map is left that is meant to be there, in pixels on the screen. */
export const NEAR_MIDDLE = 24;

/**
 * Where a map, drawn `size` large when whole, lies once the fingers or the mouse that moved it let go. About as large as the
 * whole map it is exactly so large. It is in the middle too when it was another
 * size meanwhile (`resized`), as a pinch back means the whole map, or when it
 * lies all but there (`NEAR_MIDDLE`); else it was only moved, and stays.
 */
export function settle(zoom: Zoom, resized: boolean, size: { width: number; height: number }): Zoom {
  if (!nearlyWhole(zoom.scale)) {
    return zoom;
  }
  const off = Math.hypot((zoom.x - 0.5) * size.width, (zoom.y - 0.5) * size.height);
  return resized || (size.width > 0 && off < NEAR_MIDDLE) ? WHOLE : { ...zoom, scale: 1 };
}

/** Moves the map by `by`, a fraction of the map. */
export function panBy(zoom: Zoom, by: Point, room: Room = NO_ROOM): Zoom {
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
  room: Room = NO_ROOM,
): Zoom {
  const scale = clampScale(zoom.scale * factor);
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
 * top left; none for the whole map in the middle. The layer is the whole map, in the middle of
 * the view.
 */
export function transform(zoom: Zoom): string | undefined {
  if (isWhole(zoom)) {
    return undefined;
  }
  const { scale, x, y } = zoom;
  // To four decimals: 25.000000000000004% is 25%.
  const shift = (centre: number) => `${Math.round((0.5 - centre * scale) * 1e6) / 1e4}%`;
  return `translate(${shift(x)}, ${shift(y)}) scale(${scale})`;
}
