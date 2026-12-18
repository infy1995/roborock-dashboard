// A room grid that a zone fits on, for the tests of the zones: the example of
// tests/fixtures/websocket is a map of 0.4 x 0.3 m, where every zone is too small.
import { gridOf } from '../data/map-rooms';
import type { MapFrame, MapRoomsPayload } from '../data/types';
import type { Zone } from '../ui/zone-editor';

/** A map of 8 x 6 m, from (20 m, 20.1 m) of the robot's mm to (28 m, 26.1 m). */
export const HOUSE_FRAME: MapFrame = { a: 8000, b: 0, c: 20000, d: 0, e: -6000, f: 26050 };

/**
 * Its 160 x 120 cells of 50 mm: room 1 in the upper left quarter, nothing in
 * the upper right one, room 2 over the lower half.
 */
export const HOUSE: MapRoomsPayload = {
  map: 0,
  version: 'v1',
  width: 160,
  height: 120,
  cells: 'b80a80'.repeat(60) + 'c9600',
  labels: [
    { id: 1, x: 0.25, y: 0.25 },
    { id: 2, x: 0.5, y: 0.75 },
  ],
  frame: HOUSE_FRAME,
};

export const houseGrid = gridOf(HOUSE)!;

/** Over room 1: 2.0 x 2.4 m. */
export const ROOM_ZONE: Zone = [0.1, 0.1, 0.35, 0.5];
/** Over no room, in the upper right quarter. */
export const EMPTY_ZONE: Zone = [0.6, 0.05, 0.9, 0.4];
/** 0.4 m across. */
export const THIN_ZONE: Zone = [0.1, 0.1, 0.15, 0.5];
