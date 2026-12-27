// Which of the ten colours of the floors each room of a drawn map has, and what its name
// has with it. The colours themselves are the tokens `--rr-map-*` of styles/styles.ts.
import { HOME, type Outline } from './outline';

/** How many colours there are for the floors: `--rr-map-floor-0` and on. */
export const HUES = 10;
/** The number of the vacuum's first room, whose colour is the first one. */
const FIRST_ROOM = 16;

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
 * The colour of each room, 0 to 9, by its id and never by its size: with the same rooms, and up to
 * ten of them, Now, Schedule and every map of History agree without a memory. Other rooms or more
 * than ten can give a room another colour. The colour a room prefers is its id less 16,
 * modulo ten: first each preferred colour goes to the lowest id that prefers it, then the
 * others, by id, take the first unused one counted on from theirs. Once all ten are used, a room keeps the one that
 * it had (`old`) unless a neighbour has it, else it gets the one that the fewest neighbours
 * have, then the fewest at a corner, then the fewest rooms. A map without rooms has colour 0.
 */
export function huesOf({ rooms, near, corners }: Pick<Outline, 'rooms' | 'near' | 'corners'>, old: ReadonlyMap<number, number>): Map<number, number> {
  const ids = [...rooms.keys()].sort((one, other) => one - other);
  const preferred = (room: number) => (((room - FIRST_ROOM) % HUES) + HUES) % HUES;
  const hues = new Map<number, number>();
  const used = () => new Set(hues.values());
  const huesIn = (some: ReadonlySet<number>) => [...some].flatMap((next) => hues.get(next) ?? []);
  for (const room of ids) {
    const hue = room === HOME ? 0 : preferred(room);
    if (!used().has(hue)) {
      hues.set(room, hue);
    }
  }
  for (const room of ids) {
    const next = Array.from({ length: HUES }, (_, step) => (preferred(room) + step) % HUES).find((hue) => !used().has(hue));
    if (!hues.has(room) && next !== undefined) {
      hues.set(room, next);
    }
  }
  const rest = ids.filter((room) => !hues.has(room));
  for (const room of rest) {
    const had = old.get(room);
    if (had !== undefined && !huesIn(near.get(room)!).includes(had)) {
      hues.set(room, had);
    }
  }
  for (const room of rest.filter((one) => !hues.has(one))) {
    const beside = huesIn(near.get(room)!);
    const atCorner = huesIn(corners.get(room)!);
    const all = [...hues.values()];
    const count = (some: readonly number[], hue: number) => some.filter((one) => one === hue).length;
    const [best] = Array.from({ length: HUES }, (_, hue) => hue).sort(
      (one, other) => count(beside, one) - count(beside, other) || count(atCorner, one) - count(atCorner, other) || count(all, one) - count(all, other) || one - other,
    );
    hues.set(room, best);
  }
  return hues;
}
