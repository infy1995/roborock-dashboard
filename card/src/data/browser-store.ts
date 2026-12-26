// What the card keeps in the browser's storage, under a name of its own for each thing
// and each entity: how far a map is zoomed in (ui/zoom-store.ts), its proportions
// (ui/map-shape-store.ts) and which layers of the map are hidden (map-view.ts).

/** What a user of the storage remembers of it. */
export interface StoreMemory {
  /** The storage failed, which was logged. */
  broken?: boolean;
}

export const storeKey = (thing: string, entity: string) => `roborock-dashboard-card:${thing}:${entity}`;

/**
 * What `use` gives of the browser's storage, or nothing where there is none: a
 * browser may refuse it, also the mere look at `localStorage`, or have no room.
 * `what` names what is kept, for the log: "the map zoom".
 */
export function inStorage<T>(memory: StoreMemory, what: string, use: (storage: Storage) => T): T | undefined {
  try {
    return use(window.localStorage);
  } catch (error) {
    if (!memory.broken) {
      memory.broken = true;
      console.debug(`roborock-dashboard-card: ${what} cannot be stored: %s`, (error as Error).name);
    }
    return undefined;
  }
}
