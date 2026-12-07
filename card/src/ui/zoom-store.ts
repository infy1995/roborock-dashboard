// How far each map is zoomed in and where, kept for as long as the card lives.
import { WHOLE, type Zoom } from './zoom';

export interface ZoomMemory {
  /** By the entity id of the map. */
  places: Map<string, Zoom>;
  broken?: boolean;
}

export function readZoom(memory: ZoomMemory, entity: string): Zoom {
  return memory.places.get(entity) ?? WHOLE;
}

export function writeZoom(memory: ZoomMemory, entity: string, zoom: Zoom): void {
  memory.places.set(entity, zoom);
}
