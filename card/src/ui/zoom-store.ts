// How far each map is zoomed and where: in memory for as long as the card lives,
// and in the browser's storage, so that a reload shows the map as it was left.
import { inStorage, storeKey, type StoreMemory } from '../data/browser-store';
import { clampScale, isWhole, WHOLE, type Zoom } from './zoom';

export interface ZoomMemory extends StoreMemory {
  /** By the entity id of the map. */
  places: Map<string, Zoom>;
  /**
   * Kept in memory only: the storage is neither read nor written. For the maps of
   * past cleans, of which there is one for each clean.
   */
  volatile?: boolean;
}

const keyOf = (entity: string) => storeKey('map-zoom', entity);

const WHAT = 'the map zoom';

/**
 * The zoom a stored text holds, its scale within the limits, or nothing. How far
 * the map may be moved depends on the view, which bounds it when it is shown.
 */
function parse(stored: string): Zoom | null {
  try {
    const { scale, x, y } = JSON.parse(stored) as Zoom;
    return [scale, x, y].every(Number.isFinite) ? { scale: clampScale(scale), x, y } : null;
  } catch {
    return null;
  }
}

/** The zoom the storage holds for a map, else the whole map. */
function restore(memory: ZoomMemory, entity: string): Zoom {
  const stored = memory.volatile
    ? undefined
    : inStorage(memory, WHAT, (storage) => storage.getItem(keyOf(entity)));
  if (typeof stored !== 'string') {
    return WHOLE;
  }
  const zoom = parse(stored);
  console.debug(
    zoom
      ? 'roborock-dashboard-card: the map zoom is restored'
      : 'roborock-dashboard-card: the stored map zoom is not valid',
  );
  return zoom ?? WHOLE;
}

export function readZoom(memory: ZoomMemory, entity: string): Zoom {
  let zoom = memory.places.get(entity);
  if (!zoom) {
    // Kept, so that the storage is read once and not with every draw.
    zoom = restore(memory, entity);
    memory.places.set(entity, zoom);
  }
  return zoom;
}

/** `store: false`: in memory only, as while a drag or a pinch goes on. */
export function writeZoom(
  memory: ZoomMemory,
  entity: string,
  zoom: Zoom,
  { store = true }: { store?: boolean } = {},
): void {
  memory.places.set(entity, zoom);
  if (!store || memory.volatile) {
    return;
  }
  inStorage(memory, WHAT, (storage) => {
    const { scale, x, y } = zoom;
    if (isWhole(zoom)) {
      storage.removeItem(keyOf(entity));
    } else {
      storage.setItem(keyOf(entity), JSON.stringify({ scale, x, y }));
    }
  });
}
