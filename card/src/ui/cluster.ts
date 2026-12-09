// Obstacles that would cover each other on the map at the current zoom become one
// marker with their count. Zooming in spreads them, and separates them again.

/** An obstacle where it lies, in fractions of the picture. */
export interface Spot {
  key: string;
  x: number;
  y: number;
}

/** One marker: its obstacles in the order given, at their mean position. */
export interface Group {
  keys: string[];
  x: number;
  y: number;
}

/** How close two markers may come, in pixels: the width of a pin. */
export const REACH = 32;

/**
 * The markers for `spots` on a picture shown `size` pixels large when whole, at
 * `scale`. The two closest markers nearer than `REACH` merge, until none are;
 * markers are in the order of their first obstacle.
 */
export function cluster(
  spots: readonly Spot[],
  size: { width: number; height: number },
  scale: number,
  reach = REACH,
): Group[] {
  const width = size.width * scale;
  const height = size.height * scale;
  const order = new Map(spots.map((spot, index) => [spot.key, index]));
  const groups = spots.map((spot) => ({ keys: [spot.key], x: spot.x, y: spot.y }));
  for (;;) {
    let closest: { distance: number; one: number; other: number } | null = null;
    for (let one = 0; one < groups.length; one += 1) {
      for (let other = one + 1; other < groups.length; other += 1) {
        const distance = Math.hypot(
          (groups[one].x - groups[other].x) * width,
          (groups[one].y - groups[other].y) * height,
        );
        if (distance < reach && (closest === null || distance < closest.distance)) {
          closest = { distance, one, other };
        }
      }
    }
    if (closest === null) {
      return groups;
    }
    const [kept, merged] = [groups[closest.one], groups[closest.other]];
    const count = kept.keys.length + merged.keys.length;
    // The mean of all their obstacles, weighed by how many each marker holds.
    kept.x = (kept.x * kept.keys.length + merged.x * merged.keys.length) / count;
    kept.y = (kept.y * kept.keys.length + merged.y * merged.keys.length) / count;
    kept.keys = [...kept.keys, ...merged.keys].sort((a, b) => order.get(a)! - order.get(b)!);
    groups.splice(closest.other, 1);
  }
}
