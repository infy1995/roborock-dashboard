// Which layers the map of "Now" shows, by vacuum: what the user hid or turned on stays so in
// this browser, also after a reload; When cleaned is on for as long as the page is open.
import { useState } from 'preact/hooks';
import { inStorage, storeKey, type StoreMemory } from './browser-store';

/** The layers whose switch the browser keeps, and how each is until the user says otherwise. */
const USUAL = { names: true, obstacles: true, furniture: true, floors: true, dirty: true, limits: false };

type Kept = typeof USUAL;
type KeptLayer = keyof Kept;

export interface MapViewMemory extends StoreMemory {
  /** By the entity id of the vacuum, so that the storage is read once. */
  kept: Map<string, Kept>;
  /** The vacuums whose map shows when each room was cleaned. */
  cleaned: Set<string>;
}

export const newMapViewMemory = (): MapViewMemory => ({ kept: new Map(), cleaned: new Set() });

/** The layers of the map of a vacuum: which are on, and the switch of each. */
export interface MapView extends Readonly<Kept> {
  /** When each room was last cleaned; off at each load of the page. */
  cleaned: boolean;
  setNames(on: boolean): void;
  setObstacles(on: boolean): void;
  setFurniture(on: boolean): void;
  /** What the floors are made of, and the carpets. */
  setFloors(on: boolean): void;
  /** The dirty places. */
  setDirty(on: boolean): void;
  /** The no-go zones, the no-mop zones and the walls. */
  setLimits(on: boolean): void;
  setCleaned(on: boolean): void;
}

const LAYERS = Object.keys(USUAL) as KeptLayer[];
const isUsual = (kept: Kept) => LAYERS.every((layer) => kept[layer] === USUAL[layer]);

/** The switches a stored text holds; one it lacks, or that is no switch, is as usual. */
function parse(stored: string): Kept {
  let held: Partial<Record<KeptLayer, unknown>> | null;
  try {
    held = JSON.parse(stored) as typeof held;
  } catch {
    held = null;
  }
  const kept = { ...USUAL };
  for (const layer of LAYERS) {
    const on = held?.[layer];
    if (typeof on === 'boolean') {
      kept[layer] = on;
    }
  }
  return kept;
}

const WHAT = 'the choice of the map layers';

/** What the storage holds now: as usual without an entry, nothing where there is no storage. */
function stored(memory: MapViewMemory, entityId: string): Kept | undefined {
  const text = inStorage(memory, WHAT, (storage) => storage.getItem(storeKey('map-view', entityId)));
  return text === undefined ? undefined : text === null ? USUAL : parse(text);
}

function read(memory: MapViewMemory, entityId: string): Kept {
  let kept = memory.kept.get(entityId);
  if (!kept) {
    kept = stored(memory, entityId) ?? USUAL;
    memory.kept.set(entityId, kept);
  }
  return kept;
}

/** Another card of this vacuum may have changed the storage; one that failed lacks our own choice. */
const latest = (memory: MapViewMemory, entityId: string): Kept =>
  (memory.broken ? undefined : stored(memory, entityId)) ?? read(memory, entityId);

/** The layers of the map of this vacuum. Without the browser's storage they are kept in `memory` only. */
export function useMapView(entityId: string, memory: MapViewMemory): MapView {
  const [, redraw] = useState(0);
  const changed = (layer: string, on: boolean) => {
    console.debug('roborock-dashboard-card: map layers: %s %s', layer, on ? 'on' : 'off');
    redraw((count) => count + 1);
  };
  const set = (layer: KeptLayer, on: boolean) => {
    const kept = { ...latest(memory, entityId), [layer]: on };
    memory.kept.set(entityId, kept);
    inStorage(memory, WHAT, (storage) => {
      const key = storeKey('map-view', entityId);
      if (isUsual(kept)) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, JSON.stringify(kept));
      }
    });
    changed(layer, on);
  };
  return {
    ...read(memory, entityId),
    cleaned: memory.cleaned.has(entityId),
    setNames: (on) => set('names', on),
    setObstacles: (on) => set('obstacles', on),
    setFurniture: (on) => set('furniture', on),
    setFloors: (on) => set('floors', on),
    setDirty: (on) => set('dirty', on),
    setLimits: (on) => set('limits', on),
    setCleaned: (on) => {
      if (on) {
        memory.cleaned.add(entityId);
      } else {
        memory.cleaned.delete(entityId);
      }
      changed('when cleaned', on);
    },
  };
}
