// Which of the five colours of the floors each room of a drawn map has, and what its name
// has with it. The colours themselves are the tokens `--rr-map-*` of styles/styles.ts.
import type { Outline } from './outline';

/** How many colours there are for the floors: `--rr-map-floor-0` and on. */
export const HUES = 5;

/**
 * The colours of a room: of its floor, of the name on it, and of what lies under the name,
 * which its halo has too (`--under` of styles/map-drawing.ts). `off` is a room that is not
 * chosen; `mopped`, that the middle of the name lies where the vacuum mopped (`isMopped` of
 * map/route.ts), whose floor is lighter: the light name of a grey room is not read there.
 */
export const inksOf = (hue: number, off: boolean, mopped = false): { floor: string; under: string; name: string } => {
  const floor = off ? 'var(--rr-map-off)' : `var(--rr-map-floor-${hue})`;
  return {
    floor,
    under: mopped ? `color-mix(in srgb, #fff var(--rr-map-wet), ${floor})` : floor,
    name: off && !mopped ? 'var(--rr-map-off-name)' : 'var(--rr-map-name)',
  };
};

/**
 * The colour of each room, 0 to 4: never that of a neighbour while one is free, else the
 * one that the fewest neighbours have, and rather not that of a room that it meets at a
 * corner. A room keeps the one that it had (`old`), so that the map does not change its
 * colours as it grows; where two that had the same are neighbours now, only the smaller one
 * gets another. `cells` is how many cells each room has (`cellsOf`). The rooms with the most neighbours choose first, then the largest: a hallway
 * that touches every room would find all five taken if it came last.
 */
export function huesOf(
  { rooms, near, corners }: Pick<Outline, 'rooms' | 'near' | 'corners'>,
  cells: ReadonlyMap<number, number>,
  old: ReadonlyMap<number, number>,
): Map<number, number> {
  const sizeOf = (room: number) => cells.get(room) ?? 0;
  const bySize = [...rooms.keys()].sort((one, other) => sizeOf(other) - sizeOf(one) || one - other);
  const hues = new Map<number, number>();
  const huesIn = (some: ReadonlySet<number>) => [...some].flatMap((next) => hues.get(next) ?? []);
  for (const room of bySize) {
    const had = old.get(room);
    if (had !== undefined && !huesIn(near.get(room)!).includes(had)) {
      hues.set(room, had);
    }
  }
  const rest = bySize.filter((room) => !hues.has(room)).sort((one, other) => near.get(other)!.size - near.get(one)!.size);
  for (const room of rest) {
    const beside = huesIn(near.get(room)!);
    const atCorner = huesIn(corners.get(room)!);
    const used = [...hues.values()];
    const count = (all: readonly number[], hue: number) => all.filter((one) => one === hue).length;
    const [best] = Array.from({ length: HUES }, (_, hue) => hue).sort(
      (one, other) =>
        count(beside, one) - count(beside, other) ||
        count(atCorner, one) - count(atCorner, other) ||
        count(used, one) - count(used, other) ||
        one - other,
    );
    hues.set(room, best);
  }
  return hues;
}
