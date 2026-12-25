// What to clean (Whole home, Rooms or Zones) and the rooms chosen on the map of
// "Now"; the zones drawn there are ui/zone-editor.tsx's.
// The names of the rooms are always on the map (`RoomLayer`): read only in Whole
// home and while a clean runs, buttons in Rooms and in the editor of the
// cleaning order.
// The rooms of the map come from `map_rooms` (data/map-rooms.ts); a room is
// chosen by a tap inside it (a tap that hits no pin, ui/map-picture.tsx) or by
// its name on the map, which is a button (Tab, Enter or Space). The order of the
// taps does not count, as in the Roborock app, which sends the same command: a
// number on a room is its place in the order the vacuum stores, never the order
// of the taps in Rooms. A chosen room has that number among the chosen rooms, or
// a check where it has no place; in the editor of the order a tap gives the next
// number or takes one (data/order.ts). While a room clean runs, its rooms
// stand out on the map the same way, read-only (`TaskRoomLayer`).
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CleanTarget, RoomStart } from '../data/controls';
import {
  customRoomsCall,
  dimMask,
  greyMask,
  paintRooms,
  roomAt,
  roomOutline,
  roomsCall,
  type MapRoomsState,
  type Pixel,
  type RoomGrid,
} from '../data/map-rooms';
import type { CustomStart } from '../data/room-settings';
import type { CleaningPayload, MapFrame } from '../data/types';
import { customZonesCall, zoneFrame, zonesCall, zonesLabel, zonesProblem, type Zone } from '../data/zones';
import { roomName } from '../format/labels';
import { ageStep, ageText, type AgeStep, type RoomAge } from '../format/room-age';
import type { Translate } from '../i18n';
import { useChoiceFocusFallback } from './focus';
import { Icon } from './icon';
import { spotStyle, type OverlayPlace } from './map-picture';
import { PIN_RATIO } from './obstacles';
import { RadioTabs } from './radio-tabs';

export type CleanArea = 'whole' | 'rooms' | 'zones';

/** The choice of what Clean cleans, shared by the Clean section and the map. */
export interface RoomChoice {
  /** What Clean cleans. Rooms stays while the rooms of the map are not known. */
  area: CleanArea;
  /**
   * The rooms of the map the choice is for: the grid of the live
   * `map_rooms_version`; null while they are not known or still being read.
   */
  grid: RoomGrid | null;
  /** The rooms chosen on that grid, in the order of the taps (which counts only in `customRoomsCall`, for those without a number). */
  chosen: readonly number[];
  /** The zones drawn on that grid, in fractions of the map's picture. */
  zones: readonly Zone[];
  /** The frame of that grid, which a zone is placed by; null without one (then no Zones). */
  frame: MapFrame | null;
  /** The names of the rooms of the map, by id. */
  names: Record<string, string>;
  choose(area: CleanArea): void;
  /** Adds a room, or removes it if it was chosen. */
  toggle(id: number): void;
  /** Goes to Rooms with exactly these chosen (nothing without a grid). */
  select(ids: readonly number[]): void;
  /** Keeps these zones, drawn on the grid of now (nothing without one). */
  setZones(zones: readonly Zone[]): void;
  /**
   * Takes back every chosen room and drawn zone when the integration said the
   * map changed for a clean sent with this `map_rooms_version`, if they were
   * chosen or drawn on it.
   */
  clear(version: string): void;
}

interface Held {
  area: CleanArea;
  chosen: number[];
  zones: readonly Zone[];
  /** The grid the rooms were chosen and the zones drawn on: its key (`keyOf`); null for none. */
  on: string | null;
}

/** No zone: one array, so that what draws them sees no change. */
const NO_ZONES: readonly Zone[] = [];

/** What a grid is told apart by: the map and the version of its rooms. */
const keyOf = (grid: RoomGrid) => `${grid.payload.map} ${grid.payload.version}`;

/**
 * The choice of what to clean. It starts with the whole home. The chosen rooms
 * belong to one grid, the one of the live `map_rooms_version`: another map or
 * a new version of the rooms clears them, and so does losing the grid, so that
 * they never come back with it. Which rooms are chosen is worked out while
 * drawing, so that no drawing has rooms of an older grid as what Clean cleans.
 * Without a grid Rooms stays chosen, with none to clean.
 */
export function useRoomChoice(
  rooms: MapRoomsState,
  names: Record<string, string>,
  version?: string | null,
): RoomChoice {
  const grid = rooms.status === 'ready' && rooms.grid.payload.version === version ? rooms.grid : null;
  const key = grid ? keyOf(grid) : null;
  const [held, setHeld] = useState<Held>({ area: 'whole', chosen: [], zones: NO_ZONES, on: null });
  const chosen = key !== null && held.on === key ? held.chosen : [];
  const zones = key !== null && held.on === key ? held.zones : NO_ZONES;
  const latest = useRef(key);
  latest.current = key;
  // The drawing already has none chosen; this forgets them, so that a grid that
  // comes back (the same one after a loss) does not bring them back.
  useEffect(() => {
    if (held.on !== null && held.on !== key) {
      console.debug('roborock-dashboard-card: rooms: another map, new rooms or none; the choice and the zones are cleared');
      setHeld((old) => ({ ...old, chosen: [], zones: NO_ZONES, on: null }));
    }
  }, [key, held.on]);
  const choose = (area: CleanArea) => {
    setHeld((old) => {
      if (old.area === area) {
        return old;
      }
      console.debug('roborock-dashboard-card: what to clean: %s', area);
      return { ...old, area };
    });
  };
  const toggle = (id: number) => {
    const on = latest.current;
    if (on === null) {
      return;
    }
    setHeld((old) => {
      const was = old.on === on ? old.chosen : [];
      const next = was.includes(id) ? was.filter((one) => one !== id) : [...was, id];
      console.debug('roborock-dashboard-card: rooms: %s chosen', next.length);
      return { ...old, chosen: next, zones: old.on === on ? old.zones : NO_ZONES, on };
    });
  };
  const select = (ids: readonly number[]) => {
    const on = latest.current;
    if (on === null) {
      return;
    }
    console.debug('roborock-dashboard-card: what to clean: rooms, %s chosen at once', ids.length);
    setHeld((old) => ({ area: 'rooms', chosen: [...ids], zones: old.on === on ? old.zones : NO_ZONES, on }));
  };
  const setZones = (next: readonly Zone[]) => {
    const on = latest.current;
    if (on === null) {
      return;
    }
    setHeld((old) => ({ ...old, chosen: old.on === on ? old.chosen : [], zones: next.length > 0 ? next : NO_ZONES, on }));
  };
  const clear = (version: string) => {
    setHeld((old) => {
      // A late answer for rooms of an older version leaves a newer choice be.
      if ((old.chosen.length === 0 && old.zones.length === 0) || old.on === null || old.on.split(' ')[1] !== version) {
        return old;
      }
      console.debug('roborock-dashboard-card: rooms: the map changed; the choice and the zones are cleared');
      return { ...old, chosen: [], zones: NO_ZONES, on: null };
    });
  };
  return { area: held.area, grid, chosen, zones, frame: zoneFrame(grid), names, choose, toggle, select, setZones, clear };
}

/**
 * How long the rooms sent stay on the map after the integration took the clean
 * while no clean starts, in ms: the robot may not have started it.
 */
export const STARTING_MS = 60_000;

/** Core's states of an open clean, in which the rooms sent wait for the robot's own. */
const OPEN_CLEAN = new Set(['cleaning', 'paused', 'returning']);

/** What the rooms sent are kept for: the vacuum, its map and the connection they were sent on. */
export interface CleanSight {
  entityId: string;
  /** Core's state of the vacuum. */
  state: string;
  /** Whether the live payload says a clean is open. */
  active: boolean;
  /** The rooms the robot reports for the clean (`task_rooms`). */
  taskRooms: readonly number[];
  /** How often the connection was ready again. */
  epoch: number;
}

/** The rooms a tap on Clean sent, until the robot's own come. */
export interface StartingRooms {
  /** The rooms to show as the clean's: none once the robot's come or they no longer hold. */
  rooms: readonly number[];
  /** A clean of rooms was sent: they show at once. */
  sent(call: RoomStart): void;
  /** The answer of that call: `ok`, or not (refused, failed): then they go at once. One of another call is ignored. */
  answered(call: RoomStart, ok: boolean): void;
}

interface Starting {
  /** The call that sent them, which its answer belongs to. */
  call: RoomStart;
  rooms: readonly number[];
  /** The grid they were chosen on (`keyOf`), the vacuum and the connection. */
  on: string;
  entityId: string;
  epoch: number;
  answered: boolean;
  /** Core's state and the live payload's at the tap. */
  at: string;
  /** Whether a state after the tap showed the clean open. */
  started: boolean;
}

/**
 * The rooms a tap on Clean sent in Rooms, shown as the rooms of the clean from
 * the tap (the user's request) until the robot's own `task_rooms` come, which
 * always win. They never outlive a refusal or a failure of the call, another
 * grid (map or version), another vacuum, a reconnect, the end of the clean
 * after it opened, or `STARTING_MS` after the integration took it with no clean
 * open. Nothing is sent for them; they are display only.
 */
export function useStartingRooms(grid: RoomGrid | null, sight: CleanSight): StartingRooms {
  const [held, setHeld] = useState<Starting | null>(null);
  const open = sight.active || OPEN_CLEAN.has(sight.state);
  const moment = `${sight.state}/${sight.active}`;
  const key = grid ? keyOf(grid) : null;
  // Why they no longer hold, if they do not: they show only while this is null.
  const why = !held
    ? null
    : held.entityId !== sight.entityId
      ? 'another vacuum'
      : held.epoch !== sight.epoch
        ? 'a reconnect'
        : held.on !== key
          ? 'another map or rooms'
          : sight.taskRooms.length > 0
            ? "the robot's rooms came"
            : held.started && !open
              ? 'the clean ended'
              : null;
  useEffect(() => {
    if (why) {
      console.debug('roborock-dashboard-card: rooms sent: no longer shown; %s', why);
      setHeld(null);
    } else if (held && open && !held.started && moment !== held.at) {
      setHeld({ ...held, started: true });
    }
  }, [why, open, held, moment]);
  // The integration took it, and no clean opened: kept a while at most.
  const waiting = !!held && held.answered && !held.started;
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    const timer = setTimeout(() => {
      console.debug('roborock-dashboard-card: rooms sent: no longer shown; no clean started');
      setHeld(null);
    }, STARTING_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const latest = useRef({ key, sight });
  latest.current = { key, sight };
  return {
    rooms: held && why === null ? held.rooms : NO_ROOMS,
    sent(call) {
      const at = latest.current;
      if (at.key === null || at.key !== `${call.map} ${call.map_rooms_version}`) {
        return;
      }
      console.debug('roborock-dashboard-card: rooms sent: shown until the robot says its own (%s)', call.segments.length);
      setHeld({
        call,
        rooms: call.segments,
        on: at.key,
        entityId: at.sight.entityId,
        epoch: at.sight.epoch,
        at: `${at.sight.state}/${at.sight.active}`,
        answered: false,
        // Not taken from a state of the tap (dock work, on the way back): the
        // clean is open only once a state after the tap says so.
        started: false,
      });
    },
    answered(call, ok) {
      setHeld((old) => {
        if (!old || old.call !== call) {
          return old;
        }
        if (!ok) {
          console.debug('roborock-dashboard-card: rooms sent: no longer shown; the call did not go through');
        }
        return ok ? { ...old, answered: true } : null;
      });
    },
  };
}

/** No rooms sent: one array, so that what draws them sees no change. */
const NO_ROOMS: readonly number[] = [];

/**
 * What Clean cleans now (data/controls.ts): the whole home, the chosen rooms,
 * the drawn zones, or none (no room chosen; no zone, or one the integration
 * would refuse). `custom`: rooms and zones start with settings of their own
 * (in Customize), and with none while those are not known.
 */
export function choiceTarget(
  choice: RoomChoice,
  cleaning: CleaningPayload | null,
  custom: CustomStart | null = null,
): CleanTarget {
  if (choice.area === 'whole') {
    return { action: 'whole_home' };
  }
  const { grid, frame, zones } = choice;
  if (choice.area === 'zones') {
    if (!grid || !frame || zones.length === 0 || zonesProblem(grid, frame, zones)) {
      return 'none';
    }
    if (!custom) {
      return zonesCall(grid, zones, cleaning);
    }
    return custom.zones ? customZonesCall(grid, zones, custom.zones) : 'none';
  }
  if (!grid || choice.chosen.length === 0) {
    return 'none';
  }
  if (!custom) {
    return roomsCall(grid, choice.chosen, cleaning);
  }
  return custom.version === null ? 'none' : customRoomsCall(grid, choice.chosen, custom.version, custom.order);
}

/** The most rooms Clean names; from one more it counts them. */
const NAMED = 2;

/** The text of Clean in Rooms; null for the whole home, which says its own. */
export function roomsLabel(choice: RoomChoice, t: Translate): string | null {
  if (choice.area === 'whole') {
    return null;
  }
  if (choice.area === 'zones') {
    const { grid, frame, zones } = choice;
    return zonesLabel(zones, grid && frame ? zonesProblem(grid, frame, zones) : null, t);
  }
  const { chosen } = choice;
  if (chosen.length === 0) {
    return t('controls.choose_rooms');
  }
  if (chosen.length > NAMED) {
    return t('controls.clean_room_count', { count: chosen.length });
  }
  return t('controls.clean_rooms', { rooms: chosen.map((id) => roomName(id, choice.names, t)!).join(', ') });
}

/** Chooses the room at a spot of the picture, if there is one; says whether there was. */
export function tapRoom(choice: RoomChoice, x: number, y: number): boolean {
  const id = choice.grid && roomAt(choice.grid, x, y);
  if (!id) {
    return false;
  }
  choice.toggle(id);
  return true;
}

/**
 * What to clean, as a group of radio buttons: Whole home, Rooms (with the count
 * of the chosen rooms) and Zones (with the count of the drawn zones), which is
 * there only where the grid of the map has a frame to place a zone by (and
 * while it is chosen, dimmed without one). Rooms is dimmed while the rooms of
 * the map are not known, with a line that says so; all are dimmed while the
 * settings wait (`disabled`). Never `disabled`, so that a focus on them stays.
 */
export function RoomTabs({ choice, disabled, t }: { choice: RoomChoice; disabled: boolean; t: Translate }) {
  const known = choice.grid !== null;
  const framed = choice.frame !== null;
  const areas: CleanArea[] = framed || choice.area === 'zones' ? ['whole', 'rooms', 'zones'] : ['whole', 'rooms'];
  const offered = (area: CleanArea) => !disabled && (area === 'whole' || (area === 'rooms' ? known : framed));
  const count = choice.chosen.length;
  const drawn = choice.zones.length;
  const names: Record<CleanArea, string> = {
    whole: t('rooms.whole'),
    rooms: count > 0 ? t('rooms.rooms_count', { count }) : t('rooms.rooms'),
    zones: drawn > 0 ? t('zones.tab_count', { count: drawn }) : t('zones.tab'),
  };
  return (
    <div class="clean-choice">
      <RadioTabs
        label={t('rooms.what')}
        tabs={areas.map((area) => ({ value: area, label: names[area], waits: !offered(area) }))}
        chosen={choice.area}
        onChoose={choice.choose}
      />
      {!known && <p class="clean-choice-line">{t('rooms.unknown')}</p>}
    </div>
  );
}

/** The height of a room's name on the map, in pixels: two names nearer in height share a line. */
const NAME_LINE = 28;
/** The widest a room's name gets, as a share of the shown map. */
const NAME_SHARE = 0.4;
/**
 * How wide each room's name may be, in pixels, its padding and check included,
 * so that names on one line never overlap: a name is centred on its place, so
 * it may take the gap to the nearest name on its line (`line`: how near in
 * height two of them are on one, by their ids; half on each side, as
 * much for that one), less a little air, and at most a share of the map. Two
 * names closer than a short name get as little as the gap leaves, even none:
 * cut, never over each other. `width` and `height` are the size the picture is
 * shown at, zoom included (the names keep their size).
 */
export function nameWidths(
  labels: readonly { id: number; x: number; y: number }[],
  width: number,
  height: number,
  line: (one: number, other: number) => number = () => NAME_LINE,
): Map<number, number> {
  const widths = new Map<number, number>();
  for (const one of labels) {
    let room = width * NAME_SHARE;
    for (const other of labels) {
      if (other !== one && Math.abs((other.y - one.y) * height) < line(one.id, other.id)) {
        room = Math.min(room, Math.abs(other.x - one.x) * width - 4);
      }
    }
    widths.set(one.id, Math.max(0, Math.floor(room)));
  }
  return widths;
}

/** No room chosen: what a read-only layer has. */
const NONE: readonly number[] = [];
/**
 * The height of a name's box, in pixels: the one source of it, which the layer
 * hands to the stylesheet (`--name-height`) and the names keep clear of the pins
 * by. Smaller on a phone, where the map is narrow.
 */
const NAME_HEIGHT = 28;
const NAME_HEIGHT_NARROW = 24;
/** A name's width when nothing measures it: a pixel count per letter, and its padding. */
const LETTER = 7;
const PADDING = 12;
/** What the check of a chosen room adds before its text: 20 px and the 4 px gap. */
const CHECK = 24;
/** The height of a line of words under a name (When cleaned), and the letters of one: more wrap onto a second. */
const WORDS_LINE = 16;
const WORDS_LETTERS = 14;
const WORDS_AIR = 6;

/** The pixels of the grid (one for each cell) on canvases of these classes, stretched over the picture. */
function Cells({
  grid,
  classes,
  paint,
  of,
}: {
  grid: RoomGrid;
  classes: readonly string[];
  paint(cells: Uint8Array, into: Uint8ClampedArray): void;
  /** What `paint` goes by, as a text: it paints again when this changes. */
  of: string;
}) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const { width, height } = grid.payload;
  useLayoutEffect(() => {
    // The mask is worked out once, on the first canvas with a context, and the
    // same pixels go to all.
    let pixels: ImageData | null = null;
    for (const canvas of canvases.current) {
      const context = canvas?.getContext('2d');
      if (!context) {
        continue;
      }
      if (!pixels) {
        pixels = context.createImageData(width, height);
        paint(grid.cells, pixels.data);
      }
      context.putImageData(pixels, 0, 0);
    }
  }, [grid, of]);
  return (
    <>
      {classes.map((name, index) => (
        <canvas
          key={name}
          ref={(canvas) => {
            canvases.current[index] = canvas;
          }}
          class={`map ${name}`}
          width={width}
          height={height}
          aria-hidden="true"
        />
      ))}
    </>
  );
}

/**
 * The rooms of the grid that are not `bright` dimmed while some are, over the
 * map picture, by two canvases of one pixel per cell, stretched over it, drawn
 * from the same mask: the first (`map-rooms-dim`) takes the colour out of the
 * picture under it (a saturation blend), the second (`map-rooms-shade`) lays a
 * light dark layer over it, so that a dimmed room still reads as dimmed and the
 * robot and its trail stay visible. Shared by the room choice and the rooms of
 * a running clean.
 */
function RoomDim({ grid, bright }: { grid: RoomGrid; bright: readonly number[] }) {
  return (
    <Cells
      grid={grid}
      classes={DIM_CLASSES}
      paint={(cells, into) => dimMask(cells, new Set(bright), into)}
      of={bright.join(' ')}
    />
  );
}

const DIM_CLASSES = ['map-rooms-dim', 'map-rooms-shade'];
const GREY_CLASSES = ['map-rooms-dim'];
const AGE_CLASSES = ['map-rooms-age'];

type Colour = readonly [number, number, number];

/** The colours of the layer When cleaned by `ageStep`: one hue, from dark (just cleaned) to light. */
export const AGE_COLOURS: readonly Colour[] = [
  [20, 80, 122],
  [47, 134, 189],
  [127, 189, 227],
  [212, 235, 248],
];
/** The two of the hatching where it is not known. */
export const NO_AGE_COLOURS: readonly [Colour, Colour] = [
  [69, 69, 69],
  [119, 119, 119],
];
/** How much of the picture they cover (of 255): the robot and its path stay visible through them. */
const AGE_COVER = 215;
/** The hatching: how many cells a pair of its stripes takes along a row, and the light one of them. */
const STRIPES = 8;
const LIGHT_STRIPE = 3;

/** The rooms coloured by when each was last cleaned, over the picture without its own colours. */
export function RoomTint({ grid, ages }: { grid: RoomGrid; ages: ReadonlyMap<number, RoomAge | null> }) {
  const steps = new Map([...ages].map(([id, age]) => [id, age && ageStep(age.days)]));
  const { width } = grid.payload;
  const colourOf = (room: number, index: number): Pixel => {
    const step = steps.get(room) ?? null;
    const light = ((index % width) + Math.floor(index / width)) % STRIPES < LIGHT_STRIPE;
    return [...(step === null ? NO_AGE_COLOURS[light ? 1 : 0] : AGE_COLOURS[step]), AGE_COVER];
  };
  return (
    <MapCut>
      <Cells grid={grid} classes={GREY_CLASSES} paint={greyMask} of="" />
      <Cells
        grid={grid}
        classes={AGE_CLASSES}
        paint={(cells, into) => paintRooms(cells, colourOf, into)}
        of={[...steps].join(' ')}
      />
    </MapCut>
  );
}

/**
 * Cuts what has the box of the picture (`.map`) to the whole map, so that the
 * margins of the picture do not widen the page (styles.ts: .map-cut).
 */
function MapCut({ children }: { children: ComponentChildren }) {
  return (
    <div class="map-cut">
      <div>{children}</div>
    </div>
  );
}

/**
 * The rooms of a room clean that runs over the map, read-only: the other rooms
 * dimmed (`RoomDim`, as the room choice dims the rooms not chosen) and the room
 * the robot is in ringed in the primary colour, when it is one of them (`ring`).
 * Its names are the read-only ones of `RoomLayer`, drawn over it. With `dimmed` false (the
 * layer When cleaned gives the rooms their colours) only the ring.
 */
export function TaskRoomLayer({
  grid,
  rooms,
  ring,
  dimmed = true,
}: {
  grid: RoomGrid;
  rooms: readonly number[];
  ring: number | null;
  dimmed?: boolean;
}) {
  const outline = useMemo(() => (ring === null ? '' : roomOutline(grid, ring)), [grid, ring]);
  const { width, height } = grid.payload;
  return (
    <MapCut>
      {dimmed && <RoomDim grid={grid} bright={rooms} />}
      {outline && (
        <svg
          class="map map-room-ring"
          data-room={ring}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path class="map-room-ring-halo" d={outline} />
          <path class="map-room-ring-line" d={outline} />
        </svg>
      )}
    </MapCut>
  );
}

/** What `clearOfPins` needs to know of the map as shown. */
export interface Clearing {
  /** The size the picture is shown at, zoom included, in pixels. */
  width: number;
  height: number;
  /** The width of a pin, in pixels. */
  pin: number;
  /** The height of a name's box, in pixels, where the name has none of its own. */
  nameHeight: number;
  /**
   * Whether a place of the picture (fractions of it) is in the room, and how many
   * cells the room grid has across and down: a name moves only to a spot where
   * every cell its box touches is in its room. Absent: anywhere.
   */
  inRoom?: (id: number, x: number, y: number) => boolean;
  cells?: { width: number; height: number };
}

/**
 * How far, in pixels of the shown map, each name moves down or up to stand
 * clear of the pins (as they are drawn: the markers of `shownPins`), in steps of
 * the height of a name (down, up, then two steps down or up). Only a name that a pin
 * would cover moves, and only to a spot where its whole box is in its own room,
 * clear of every pin and of the box of every other name; else it stays. A pin
 * is a box of its width above its tip, as the obstacles draw it.
 */
export function clearOfPins(
  labels: readonly { id: number; x: number; y: number; name: string; check?: boolean; letters?: number; tall?: number }[],
  pins: readonly { x: number; y: number }[],
  widths: ReadonlyMap<number, number> | null,
  clearing: Clearing,
): Map<number, number> {
  const { width, height, pin, nameHeight, inRoom, cells } = clearing;
  const tall = pin * PIN_RATIO;
  interface Box {
    id: number;
    x0: number;
    x1: number;
    y0: number;
    y1: number;
  }
  const boxOf = (one: (typeof labels)[number], dy: number): Box => {
    // As rendered: the text and padding, and the check of a chosen room.
    const own = Math.max(one.name.length, one.letters ?? 0) * LETTER + PADDING + (one.check ? CHECK : 0);
    const half = Math.min(widths?.get(one.id) ?? Infinity, own) / 2;
    const middle = one.y * height + dy;
    const high = one.tall ?? nameHeight;
    return {
      id: one.id,
      x0: one.x * width - half,
      x1: one.x * width + half,
      y0: middle - high / 2,
      y1: middle + high / 2,
    };
  };
  const covered = (box: Box) =>
    pins.some((at) => {
      const tipX = at.x * width;
      const tipY = at.y * height;
      return tipX > box.x0 - pin / 2 && tipX < box.x1 + pin / 2 && tipY > box.y0 && tipY - tall < box.y1;
    });
  const inside = (box: Box) => {
    if (!inRoom) {
      return true;
    }
    // Every cell of the grid that the box touches (the cell's middle stands for it).
    const across = cells?.width ?? 3;
    const down = cells?.height ?? 3;
    const [first, last] = [Math.floor((box.x0 / width) * across), Math.floor(((box.x1 - 1e-6) / width) * across)];
    const [top, bottom] = [Math.floor((box.y0 / height) * down), Math.floor(((box.y1 - 1e-6) / height) * down)];
    for (let row = top; row <= bottom; row += 1) {
      for (let column = first; column <= last; column += 1) {
        if (!inRoom(box.id, (column + 0.5) / across, (row + 0.5) / down)) {
          return false;
        }
      }
    }
    return true;
  };
  const boxes = labels.map((one) => boxOf(one, 0));
  const moves = new Map<number, number>();
  labels.forEach((one, index) => {
    if (!covered(boxes[index])) {
      return;
    }
    for (const dy of [nameHeight, -nameHeight, 2 * nameHeight, -2 * nameHeight]) {
      const box = boxOf(one, dy);
      const meets = boxes.some(
        (other, at) => at !== index && box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0,
      );
      if (!covered(box) && inside(box) && !meets) {
        moves.set(one.id, dy);
        boxes[index] = box;
        return;
      }
    }
  });
  return moves;
}

/**
 * The names of the rooms over the map, each where the integration places it,
 * the middle of the room: in Rooms ('choose') a button that adds or removes the
 * room (a check before the name of a chosen one, or its number of `numbers`)
 * and the rooms not chosen dimmed while some are; in the editor of the cleaning
 * order ('order') such buttons too, none dimmed, with `choice.chosen` the rooms
 * that have a number; else ('read') plain text, white, that takes no focus
 * and no tap. A name is cut with an ellipsis where it would reach the next one,
 * and stands clear of a pin where a step up or down does it. With `ages` (the layer
 * When cleaned) each has under it when the room was cleaned, and nothing is dimmed; with
 * `bare` that stands without the name, in 'read' only. Under the pins,
 * which are drawn over the names and so take a tap first.
 */
export function RoomLayer({
  choice,
  place,
  disabled,
  mode = 'choose',
  lit,
  numbers,
  ages = null,
  today = '',
  bare = false,
  language = 'en',
  pins = [],
  pin = 32,
  t,
}: {
  choice: RoomChoice;
  place: OverlayPlace;
  disabled: boolean;
  mode?: 'choose' | 'order' | 'read';
  /** The places of the chosen rooms in the cleaning order (data/order.ts: `numbers`). */
  numbers?: ReadonlyMap<number, number>;
  /** How long ago each room was cleaned, by the day `today`; null without the layer. */
  ages?: ReadonlyMap<number, RoomAge | null> | null;
  today?: string;
  language?: string;
  /** The names are hidden: only what the layers say of the rooms, if anything. */
  bare?: boolean;
  /** In read mode, the rooms of a clean that runs: the names of the others are grey, as their dimmed rooms. */
  lit?: readonly number[];
  /** Where the pins of the obstacles are drawn (their tips, `shownPins`), which a name keeps clear of. */
  pins?: readonly { x: number; y: number }[];
  /** The width of a pin, in pixels. */
  pin?: number;
  t: Translate;
}) {
  const { grid } = choice;
  const chosen = mode === 'read' ? NONE : choice.chosen;
  if (!grid) {
    return null;
  }
  const some = mode === 'choose' && !ages && chosen.length > 0;
  const width = place.shown ? place.shown.width * place.scale : 0;
  const height = place.shown ? place.shown.height * place.scale : 0;
  // Smaller names on a phone, where the map is narrow (the one source of the height).
  const nameHeight = place.frame.closest('.narrow, .split') ? NAME_HEIGHT_NARROW : NAME_HEIGHT;
  const words = new Map(
    ages
      ? grid.payload.labels.map(({ id }) => {
          const age = ages.get(id) ?? null;
          const text = ageText(age, today, t, language);
          // A long line wraps onto two.
          const lines = text.length > WORDS_LETTERS ? 2 : 1;
          const tall = (bare ? 0 : nameHeight) + lines * WORDS_LINE;
          return [id, { text, long: lines > 1, tall, letters: Math.ceil(text.length / lines), light: age !== null && LIGHT_STEPS.has(ageStep(age.days)) }];
        })
      : [],
  );
  const widths = place.shown
    ? nameWidths(
        grid.payload.labels,
        width,
        height,
        // With words by their own heights, less the air around the text.
        ages ? (one, other) => (words.get(one)!.tall + words.get(other)!.tall) / 2 - WORDS_AIR : undefined,
      )
    : null;
  const moves = place.shown
    ? clearOfPins(
        grid.payload.labels.map((one) => ({
          ...one,
          name: bare ? '' : roomName(one.id, choice.names, t)!,
          letters: words.get(one.id)?.letters,
          tall: words.get(one.id)?.tall,
          check: chosen.includes(one.id),
        })),
        pins,
        widths,
        {
          width,
          height,
          pin,
          nameHeight,
          inRoom: (id, x, y) => roomAt(grid, x, y) === id,
          cells: grid.payload,
        },
      )
    : null;
  return (
    <>
      {mode === 'choose' && !ages && (
        <MapCut>
          <RoomDim grid={grid} bright={chosen} />
        </MapCut>
      )}
      {grid.payload.labels.map(({ id, x, y }) => {
        const on = chosen.includes(id);
        const name = roomName(id, choice.names, t)!;
        const word = words.get(id);
        const aged = word ? (word.light ? ' aged on-light' : ' aged') : '';
        const style = {
          ...spotStyle(x, y),
          ...(widths ? { '--name-width': `${widths.get(id)}px` } : {}),
          // In the pixels of the layer, which is zoomed with the map.
          '--name-height': `${word?.tall ?? nameHeight}px`,
          ...(moves?.has(id) ? { '--spot-dy': `${moves.get(id)! / place.scale}px` } : {}),
        };
        if (mode === 'read') {
          return (
            <span key={id} class={`map-spot map-room read${aged}${lit && !ages && !lit.includes(id) ? ' dim' : ''}`} data-room={id} style={style}>
              <RoomText name={bare ? null : name} words={word} />
            </span>
          );
        }
        return (
          <RoomName
            key={id}
            id={id}
            name={name}
            words={word}
            aged={aged}
            number={on ? numbers?.get(id) : undefined}
            look={on ? 'chosen' : some ? 'dim' : null}
            disabled={disabled}
            // As the pins: on a map that can move, only what the view shows.
            // Where the name stands, moved aside or not.
            reachable={!(place.scale > 1 && !place.seen(x, y + (moves?.get(id) ?? 0) / height))}
            style={style}
            toggle={() => choice.toggle(id)}
          />
        );
      })}
    </>
  );
}

/** The steps whose colour is light: dark words stand on it. */
const LIGHT_STEPS: ReadonlySet<AgeStep> = new Set([2, 3]);

/** When a room was cleaned, in words, and whether they take two lines. */
interface Words {
  text: string;
  long: boolean;
}

/** The name of a room and, with the layer When cleaned, its words under it. */
function RoomText({ name, words }: { name: string | null; words: Words | undefined }) {
  return (
    <>
      {name !== null && <span class="map-room-name">{name}</span>}
      {words && <span class={words.long ? 'map-room-words long' : 'map-room-words'}>{words.text}</span>}
    </>
  );
}

/**
 * The button of a room's name: its name whole as its label, also where it is
 * cut, and a check or its number before it when chosen; a number is also said,
 * after the name. When it goes while it has the focus
 * (the rooms were lost, or the map no longer shows them), the focus goes on
 * (`useChoiceFocusFallback`: Rooms, the Clean section, the map) instead of to the page; a focus elsewhere stays where it is.
 */
function RoomName({
  id,
  name,
  words,
  aged,
  number,
  look,
  disabled,
  reachable,
  style,
  toggle,
}: {
  id: number;
  name: string;
  /** When it was cleaned, with that layer; said after the name too. */
  words: Words | undefined;
  /** The classes of a name with such words. */
  aged: string;
  number: number | undefined;
  look: 'chosen' | 'dim' | null;
  disabled: boolean;
  reachable: boolean;
  style: Record<string, string>;
  toggle: () => void;
}) {
  const self = useRef<HTMLButtonElement>(null);
  useChoiceFocusFallback(self, 'rooms', 'room');
  return (
    <button
      ref={self}
      type="button"
      class={`map-spot map-room${aged}${look ? ` ${look}` : ''}`}
      data-room={id}
      aria-pressed={look === 'chosen' ? 'true' : 'false'}
      aria-disabled={disabled ? 'true' : undefined}
      aria-label={[name, number, words?.text].filter((part) => part !== undefined).join(', ')}
      tabIndex={reachable ? 0 : -1}
      style={style}
      onClick={() => {
        if (!disabled) {
          toggle();
        }
      }}
    >
      {look === 'chosen' && (
        <span class="map-room-check">
          {number ?? <Icon name="chosen" size={14} />}
        </span>
      )}
      <RoomText name={name} words={words} />
    </button>
  );
}
