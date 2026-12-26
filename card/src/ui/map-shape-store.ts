// The proportions of the map shown last, by the entity id of the map, in the browser's
// storage: the page keeps the room of a map whose picture has not loaded yet.
import { inStorage, storeKey, type StoreMemory } from '../data/browser-store';

/** How wide and how high the shown area of a map is, in pixels of its picture. */
export interface Proportions {
  w: number;
  h: number;
}

export interface ProportionsMemory extends StoreMemory {
  /** What the storage held for a map, so that it is read once and not with every draw. */
  stored?: Map<string, Proportions | null>;
  /**
   * The storage is neither read nor written. For the maps of past cleans, of which
   * there is one for each clean.
   */
  volatile?: boolean;
}

const keyOf = (entity: string) => storeKey('map-shape', entity);

const WHAT = 'the proportions of the map';

/** The proportions a stored text holds, or nothing. */
function parse(stored: string): Proportions | null {
  try {
    const { w, h } = JSON.parse(stored) as Proportions;
    return [w, h].every((side) => Number.isFinite(side) && side > 0) ? { w, h } : null;
  } catch {
    return null;
  }
}

/** The proportions the browser remembers for a map; null for none. */
export function readMapShape(memory: ProportionsMemory, entity: string): Proportions | null {
  if (memory.volatile) {
    return null;
  }
  const seen = (memory.stored ??= new Map()).get(entity);
  if (seen !== undefined) {
    return seen;
  }
  const text = inStorage(memory, WHAT, (storage) => storage.getItem(keyOf(entity)));
  const found = typeof text === 'string' ? parse(text) : null;
  if (typeof text === 'string') {
    console.debug(
      found
        ? 'roborock-dashboard-card: the proportions of the map are restored'
        : 'roborock-dashboard-card: the stored proportions of the map are not valid',
    );
  }
  memory.stored.set(entity, found);
  return found;
}

/** Remembers the proportions of a map whose picture loaded, where the storage holds others. */
export function writeMapShape(memory: ProportionsMemory, entity: string, { w, h }: Proportions): void {
  if (memory.volatile) {
    return;
  }
  (memory.stored ??= new Map()).set(entity, { w, h });
  inStorage(memory, WHAT, (storage) => {
    const text = JSON.stringify({ w, h });
    if (storage.getItem(keyOf(entity)) !== text) {
      storage.setItem(keyOf(entity), text);
    }
  });
}
