// The area added to a clean that runs, while the user draws it
// (ui/added-area.tsx draws it). During a clean the grid of the map is renewed
// often, with a new version and at times another frame, and is missing while it
// is read. So the area is kept in the robot's mm, not in fractions of the
// picture: on each grid of the same map it stands in the same place of the home,
// and while there is none nothing is drawn, as its place would be a guess.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RoomGrid } from './map-rooms';
import type { MapFrame } from './types';
import { areaMm, zoneOfMm, zoneProblem, type AreaMm, type Zone, type ZoneProblem } from './zones';

export interface AddedArea {
  /** Whether an area is being drawn, also while nothing can be shown of it. */
  drawing: boolean;
  /** The area on the picture of the grid of now, cut to it; null for none, and while not `ready`. */
  zone: Zone | null;
  /** Why the integration would refuse that zone. */
  problem: ZoneProblem | null;
  /** Whether the grid of the map drawn on is there: else nothing is drawn, taken or sent. */
  ready: boolean;
  /** Starts with nothing drawn; ignored without a grid. */
  start(): void;
  /** Keeps this zone of the grid of this drawing, or none; ignored while not `ready`, and once the grid is another one. */
  set(zone: Zone | null): void;
  cancel(): void;
  /** What closed the last drawing other than `cancel`, until the next start. */
  closed: 'clean_ended' | 'map_changed' | null;
}

const WHY = { clean_ended: 'the clean has ended', map_changed: 'another map' };

/**
 * The area being drawn, held above the panels so that a tab switch and a
 * reconnect keep it (the shell is drawn anew for another vacuum, which drops
 * it). `grid` is the one of the live `map_rooms_version` with its `frame`, null
 * while it is read or missing; `open` whether the clean goes on, so that it can
 * take an area now or later. Another map and the end of the clean close it.
 */
export function useAddedArea(grid: RoomGrid | null, frame: MapFrame | null, open: boolean): AddedArea {
  const [held, setHeld] = useState<{ map: number; mm: AreaMm | null } | null>(null);
  const [closed, setClosed] = useState<AddedArea['closed']>(null);
  // Worked out while drawing, so that no drawing has an area that no longer holds.
  const why = !held ? null : !open ? 'clean_ended' : grid && grid.payload.map !== held.map ? 'map_changed' : null;
  const drawing = held !== null && why === null;
  const on = drawing && grid && frame ? { grid, frame } : null;
  const ready = on !== null;
  const zone = on && held?.mm ? zoneOfMm(on.frame, held.mm) : null;
  const latest = useRef({ grid, frame, open, on, drawing });
  latest.current = { grid, frame, open, on, drawing };
  useEffect(() => {
    if (why) {
      console.debug('roborock-dashboard-card: added area: the drawing closed; %s', WHY[why]);
      setHeld(null);
      setClosed(why);
    }
  }, [why]);
  const was = useRef(true);
  useEffect(() => {
    if (drawing && ready !== was.current) {
      console.debug(
        ready
          ? 'roborock-dashboard-card: added area: the rooms of the map are there'
          : 'roborock-dashboard-card: added area: waits for the rooms of the map; nothing is drawn',
      );
    }
    was.current = ready || !drawing;
  }, [drawing, ready]);
  return {
    drawing,
    zone,
    problem: on && zone ? zoneProblem(on.grid, on.frame, zone) : null,
    ready,
    start: () => {
      const now = latest.current;
      if (now.grid && now.frame && now.open && !now.drawing) {
        console.debug('roborock-dashboard-card: added area: the drawing opened');
        setClosed(null);
        setHeld({ map: now.grid.payload.map, mm: null });
      }
    },
    set: (next) => {
      const now = latest.current.on;
      // A zone of an older grid, as the map holds it during a gesture, is another place now.
      if (now && now.grid === on?.grid) {
        setHeld({ map: now.grid.payload.map, mm: next && areaMm(now.frame, next) });
      }
    },
    cancel: () => {
      if (latest.current.drawing) {
        console.debug('roborock-dashboard-card: added area: the drawing closed; %s', 'cancelled or taken');
      }
      setHeld(null);
    },
    closed: why ?? closed,
  };
}
