// What to clean (Whole home, Rooms or Zones) and the rooms chosen on the map of
// "Now"; the zones drawn there are ui/zone-editor.tsx's.
// The names of the rooms are on the map (`RoomLayer`): read only in Whole home and while
// a clean runs, where the user may hide them (ui/map-layers.tsx), buttons in Rooms and in
// the editor of the cleaning order, where they always stand.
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
import type { Drawing } from '../data/map-drawing';
import { inksOf } from '../map/look';
import type { MapModel } from '../map/model';
import { nearRoom } from '../map/places';
import { isMopped } from '../map/route';
import { useChoiceFocusFallback } from './focus';
import { Icon } from './icon';
import { spotStyle, type Area, type OverlayPlace } from './map-picture';
import { PHONE_PIN } from '../styles/map-drawing';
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

const nothing = () => {};
/** A choice of rooms apart from what Clean cleans, of none and to look at: what a panel has of its own goes over it. */
export const OWN_CHOICE: Omit<RoomChoice, 'grid' | 'names'> = {
  area: 'rooms', chosen: [], zones: NO_ZONES, frame: null,
  choose: nothing, toggle: nothing, select: nothing, setZones: nothing, clear: nothing,
};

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
  /** Whether the rooms of this drawing are still those of now: what the map held back during a gesture may be of older ones. */
  const holds = () => key !== null && key === latest.current;
  const toggle = (id: number) => {
    if (!holds()) {
      return;
    }
    setHeld((old) => {
      const was = old.on === key ? old.chosen : [];
      const next = was.includes(id) ? was.filter((one) => one !== id) : [...was, id];
      console.debug('roborock-dashboard-card: rooms: %s chosen', next.length);
      return { ...old, chosen: next, zones: old.on === key ? old.zones : NO_ZONES, on: key };
    });
  };
  const select = (ids: readonly number[]) => {
    if (!holds()) {
      return;
    }
    console.debug('roborock-dashboard-card: what to clean: rooms, %s chosen at once', ids.length);
    setHeld((old) => ({ area: 'rooms', chosen: [...ids], zones: old.on === key ? old.zones : NO_ZONES, on: key }));
  };
  const setZones = (next: readonly Zone[]) => {
    if (!holds()) {
      return;
    }
    setHeld((old) => ({ ...old, chosen: old.on === key ? old.chosen : [], zones: next.length > 0 ? next : NO_ZONES, on: key }));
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
  /** How often the connection was ready again or replaced. */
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

/**
 * Chooses the room at a spot of the map, if there is one, or within `reach` cells of it on a
 * drawn map, whose walls are drawn over the edges of the rooms; says whether there was.
 */
export function tapRoom(choice: RoomChoice, x: number, y: number, reach = 0): boolean {
  const id = choice.grid && nearRoom(choice.grid, x, y, reach);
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
 * much for that one), less a little air, and at most a `share` of the map. Two
 * names closer than a short name get as little as the gap leaves, even none:
 * cut, never over each other. With `needs`, how wide each has to be to be whole, a
 * name that needs less than its half of the gap leaves the rest to the other, and one that
 * needs nothing (it is hidden) takes no place. `width` and `height` are the size the picture is
 * shown at, zoom included (the names keep their size).
 */
export function nameWidths(
  labels: readonly { id: number; x: number; y: number }[],
  width: number,
  height: number,
  line: (one: number, other: number) => number = () => NAME_LINE,
  needs: (id: number) => number = () => Infinity,
  share = NAME_SHARE,
): Map<number, number> {
  const widths = new Map<number, number>();
  for (const one of labels) {
    let room = width * share;
    for (const other of labels) {
      if (other !== one && needs(other.id) > 0 && Math.abs((other.y - one.y) * height) < line(one.id, other.id)) {
        const gap = Math.abs(other.x - one.x) * width - 4;
        room = Math.min(room, Math.max(gap, 2 * gap - needs(other.id)));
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
/** How wide a room is where its name stands, as far as that is the middle of it, in fractions of the picture. */
function widthInRoom(grid: RoomGrid, id: number): number {
  const { x, y } = grid.payload.labels.find((one) => one.id === id)!;
  const cell = 1 / grid.payload.width;
  let half = 0;
  while (roomAt(grid, x - half - cell, y) === id && roomAt(grid, x + half + cell, y) === id) {
    half += cell;
  }
  return 2 * half + cell;
}

/** How high a room is where its name stands, in the same way. */
function heightInRoom(grid: RoomGrid, id: number): number {
  const { x, y } = grid.payload.labels.find((one) => one.id === id)!;
  const cell = 1 / grid.payload.height;
  let half = 0;
  while (roomAt(grid, x, y - half - cell) === id && roomAt(grid, x, y + half + cell) === id) {
    half += cell;
  }
  return 2 * half + cell;
}

/** A name's width when nothing measures it: a pixel count per letter, and its padding. */
const LETTER = 7;
const PADDING = 12;
/** What the check of a chosen room adds before its text: 20 px and the 4 px gap. */
const CHECK = 24;
/** Between the parts of a line. */
const LINE_GAP = 4;
/** The words as they stand beside a name. */
const besideName = (words: string) => `· ${words}`;
/** The width a name needs, in pixels. */
const textWidth = (text: string, check = false) => text.length * LETTER + PADDING + (check ? CHECK : 0);
/**
 * In pixels: a line of a name of two lines or of the words under a name, the padding above and
 * below both, and the name (or its check) with When cleaned; the stylesheet draws the same
 * (.map-room.aged, .map-room-name.long, .map-room-head.beside).
 */
const TEXT_LINE = 16;
const BOX_PADDING = 4;
const AGED_NAME = 20;
/**
 * What a letter of the name and of the words of When cleaned, which are bold, takes in width,
 * and the padding at both sides: smaller on a phone (.narrow, .split).
 */
interface TextSizes {
  name: number;
  words: number;
  padding: number;
  /** The width of a text in the font of the card, where the browser tells it; else it is counted by its letters. */
  measure?(text: string, kind: 'name' | 'words'): number | null;
}
export const AGED_TEXT: TextSizes = { name: LETTER, words: 7, padding: PADDING };
export const AGED_TEXT_NARROW: TextSizes = { name: 6, words: 6.5, padding: 0 };
const NAME_TEXT_NARROW: TextSizes = { name: 6.5, words: 6.5, padding: 8 };

const pen = { context: undefined as CanvasRenderingContext2D | null | undefined };
/** The widths of texts in a font, remembered: the names are placed at every push. */
const measured = new Map<string, number>();

/** How wide a text is in a font; null where no canvas tells. */
function measuredWidth(text: string, font: string): number | null {
  if (pen.context === undefined) {
    pen.context = document.createElement('canvas').getContext('2d');
  }
  if (!pen.context?.measureText) {
    return null;
  }
  const key = `${font} ${text}`;
  let width = measured.get(key);
  if (width === undefined) {
    pen.context.font = font;
    width = Math.ceil(pen.context.measureText(text).width);
    measured.set(key, width);
  }
  return width;
}

/**
 * Forgets the widths once a web font has loaded, as they may be of the font that stood in for
 * it, and draws the names again. What loads while no map is there is not heard, so they are
 * forgotten with the map too.
 */
function useLoadedFonts(): void {
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    // Not every browser has it (nor the tests).
    const fonts = document.fonts as FontFaceSet | undefined;
    const loaded = () => {
      measured.clear();
      redraw((times) => times + 1);
    };
    fonts?.addEventListener('loadingdone', loaded);
    return () => {
      fonts?.removeEventListener('loadingdone', loaded);
      measured.clear();
    };
  }, []);
}

/** What the names of a map take in width, in the weights and sizes of the stylesheet. */
export function sizesOf(frame: HTMLElement, narrow: boolean, aged: boolean): TextSizes {
  const sizes = !narrow ? AGED_TEXT : aged ? AGED_TEXT_NARROW : NAME_TEXT_NARROW;
  const font = `${narrow ? 12 : 13}px ${getComputedStyle(frame).fontFamily}`;
  return {
    ...sizes,
    measure: (text, kind) => measuredWidth(text, `${kind === 'words' ? 700 : aged ? 400 : 500} ${font}`),
  };
}

/** How wide a text is on one line, or on two, broken between words where they are the most even. */
function lineWidth(text: string, kind: 'name' | 'words', sizes: TextSizes, long: boolean): number {
  const widthOf = (part: string) => sizes.measure?.(part, kind) ?? part.length * sizes[kind];
  if (!long) {
    return widthOf(text);
  }
  const parts = text.split(' ');
  return Math.min(
    ...parts.slice(1).map((_, at) => Math.max(widthOf(parts.slice(0, at + 1).join(' ')), widthOf(parts.slice(at + 1).join(' ')))),
  );
}

/** A room's name with what stands under it. */
interface NameLabel {
  id: number;
  x: number;
  y: number;
  /** Its name; null while the names are hidden. */
  name: string | null;
  /** When it was cleaned, with that layer. */
  words?: string;
  /** Whether a check or a number stands before the name. */
  check?: boolean;
  /** The words stand beside the name on its one line, not under it (`inLowRooms`). */
  beside?: boolean;
}

/** How a name is drawn: the lines of it and of its words, how high and wide its box may be, and how wide it has to be to be whole. */
export interface NameBox {
  nameLines: 1 | 2;
  lines: 1 | 2;
  tall: number;
  width: number;
  needs: number;
}

/** Whether a name or its words are on two lines. */
const folded = ({ nameLines, lines }: Pick<NameBox, 'nameLines' | 'lines'>) => nameLines > 1 || lines > 1;

/**
 * How wide the box of each name may be (`nameWidths`): one of two lines is as wide as it may
 * be, so it gets no more than its lines need and a tenth, which its neighbour then leaves it.
 */
function boxWidths(
  labels: readonly { id: number; x: number; y: number }[],
  width: number,
  height: number,
  boxOf: (id: number) => Omit<NameBox, 'width'>,
  share?: number,
): Map<number, number> {
  const takes = (id: number) => {
    const box = boxOf(id);
    return folded(box) ? Math.ceil(box.needs * 1.1) : box.needs;
  };
  const widths = nameWidths(labels, width, height, (one, other) => (boxOf(one).tall + boxOf(other).tall) / 2, takes, share);
  return new Map([...widths].map(([id, room]) => [id, folded(boxOf(id)) ? Math.min(room, takes(id)) : room]));
}

/**
 * How many lines each name and its words take, how high its box is then and how wide it may be
 * (`nameWidths`). One line, and two (never more) where one would be cut or wider than its room (`roomWidth`), unless the higher box
 * would then share a line with another name and leave one of the two less room than it needs.
 * A name takes two only between its words, and only where both are whole then. `single` is the
 * height of a name of one line without words.
 */
export function nameBoxes(
  labels: readonly NameLabel[],
  width: number,
  height: number,
  text: TextSizes = AGED_TEXT,
  single = NAME_HEIGHT,
  roomWidth: (id: number) => number = () => Infinity,
  share = NAME_SHARE,
): Map<number, NameBox> {
  const byId = new Map(labels.map((one) => [one.id, one]));
  const longWords = new Set<number>();
  const longNames = new Set<number>();
  const wordsWidth = ({ id, words = '', beside }: NameLabel) =>
    words === '' || beside ? 0 : lineWidth(words, 'words', text, longWords.has(id)) + text.padding;
  const nameWidth = ({ id, name, check, beside, words = '' }: NameLabel) =>
    beside
      ? (check ? CHECK : 0) + (name === null ? 0 : lineWidth(name, 'name', text, false) + LINE_GAP) + lineWidth(name === null ? words : besideName(words), 'words', text, false) + text.padding
    : name === null ? (check ? CHECK - 4 + text.padding : 0) : lineWidth(name, 'name', text, longNames.has(id)) + text.padding + (check ? CHECK : 0);
  const needs = (one: NameLabel) => Math.max(nameWidth(one), wordsWidth(one));
  const tall = (id: number) => {
    const { name, words, beside, check } = byId.get(id)!;
    const long = longNames.has(id);
    if (beside) {
      return (check ? AGED_NAME : TEXT_LINE) + BOX_PADDING;
    }
    if (words === undefined) {
      return long ? 2 * TEXT_LINE + BOX_PADDING : single;
    }
    return (name === null ? 0 : long ? 2 * TEXT_LINE : AGED_NAME) + (longWords.has(id) ? 2 : 1) * TEXT_LINE + BOX_PADDING;
  };
  const boxOf = (id: number): Omit<NameBox, 'width'> => ({
    nameLines: longNames.has(id) ? 2 : 1, lines: longWords.has(id) ? 2 : 1, tall: tall(id), needs: needs(byId.get(id)!),
  });
  const place = () => boxWidths(labels, width, height, boxOf, share);
  let widths = place();
  const fold = (one: NameLabel, long: Set<number>, whole: boolean) => {
    const before = new Map(labels.map((other) => [other.id, Math.min(widths.get(other.id)!, needs(other))]));
    long.add(one.id);
    const next = place();
    const cuts =
      labels.some((other) => {
        // The one that folds needs less now: it is judged by what it has.
        const least = Math.min(before.get(other.id)!, needs(other));
        return Math.min(next.get(other.id)!, needs(other)) < least;
      }) || (whole && next.get(one.id)! < nameWidth(one));
    if (cuts) {
      long.delete(one.id);
    } else {
      widths = next;
    }
  };
  const mayTake = ({ id }: NameLabel) => Math.min(widths.get(id)!, roomWidth(id));
  for (const one of labels) {
    if (one.words?.includes(' ') && mayTake(one) < wordsWidth(one)) {
      fold(one, longWords, false);
    }
    if (one.name?.includes(' ') && !one.beside && mayTake(one) < nameWidth(one)) {
      fold(one, longNames, true);
    }
  }
  return new Map(labels.map(({ id }) => [id, { ...boxOf(id), width: widths.get(id)! }]));
}

/**
 * With When cleaned, on a map that is whole or zoomed in: where a room (`roomOf`, as for
 * `wholeNames`) is too low for its name and its words in the lines of `boxes`, they stand on one
 * line, and where the room is too narrow for that the words alone, which the layer is for, so
 * that none lies on the walls or on the colour of the next room.
 */
function inLowRooms(
  labels: readonly NameLabel[],
  boxesOf: (some: readonly NameLabel[]) => ReadonlyMap<number, NameBox>,
  roomOf: (id: number) => { width: number; height: number },
): readonly NameLabel[] {
  const boxes = boxesOf(labels);
  return labels.map((one) => {
    const room = roomOf(one.id);
    if (one.name === null || one.words === undefined || boxes.get(one.id)!.tall - BOX_PADDING <= room.height) {
      return one;
    }
    const line = { ...one, beside: true };
    return boxesOf([line]).get(one.id)!.needs <= room.width ? line : { ...one, name: null, beside: one.check };
  });
}

/**
 * On a map drawn smaller than whole: the names and the words that are whole in their room
 * (`roomOf`: how wide and high it is where the name stands, in pixels); the others are left
 * out, not cut. Of a name and its words that do not fit together, on one line either, the words stay, which the
 * layer is for, else the name. Only the room bounds them, no share of the map. The rest as
 * for `nameBoxes`.
 */
export function wholeNames(
  labels: readonly NameLabel[],
  width: number,
  height: number,
  text: TextSizes,
  single: number,
  roomOf: (id: number) => { width: number; height: number },
): NameLabel[] {
  const boxesOf = (some: readonly NameLabel[]) => nameBoxes(some, width, height, text, single, (id) => roomOf(id).width, 1);
  const fits = (one: NameLabel, box: NameBox) => {
    const room = roomOf(one.id);
    // The letters: a name of one line stands in a box that is higher than they are.
    const letters = one.words === undefined ? box.nameLines * TEXT_LINE : box.tall - BOX_PADDING;
    return box.needs <= Math.min(box.width, room.width) && letters <= room.height;
  };
  const none = (one: NameLabel): NameLabel => ({ ...one, name: null, words: undefined });
  let kept = labels.map(
    (one) =>
      [one, ...(one.name !== null && one.words !== undefined ? [{ ...one, beside: true }] : []), { ...one, name: null }, { ...one, words: undefined }].find((less) => fits(less, boxesOf([less]).get(one.id)!)) ?? none(one),
  );
  // And beside each other: where two meet, one goes, and the other has the place.
  for (;;) {
    const boxes = boxesOf(kept);
    const meets = kept.find((one) => (one.name !== null || one.words !== undefined) && !fits(one, boxes.get(one.id)!));
    if (!meets) {
      return kept;
    }
    kept = kept.map((one) => (one === meets ? none(one) : one));
  }
}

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

/**
 * The colours of the layer When cleaned by `ageStep`: one hue, from dark (just cleaned) to light,
 * in even steps of lightness. The words on each keep 4.5:1, also over a white place of the picture.
 */
export const AGE_COLOURS: readonly Colour[] = [
  [10, 46, 76],
  [24, 100, 150],
  [104, 168, 210],
  [212, 235, 248],
];
/** The two of the hatching where it is not known. */
export const NO_AGE_COLOURS: readonly [Colour, Colour] = [
  [48, 48, 48],
  [90, 90, 90],
];
/** How much of the picture they cover (of 255): the robot and its path still show through, faintly. */
export const AGE_COVER = 215;
const covering = (colour: Colour): Pixel => [...colour, AGE_COVER];
const AGE_PIXELS = AGE_COLOURS.map(covering);
const NO_AGE_PIXELS = NO_AGE_COLOURS.map(covering);
/** The hatching: how many cells a pair of its stripes takes along a row, and the light one of them. */
const STRIPES = 8;
const LIGHT_STRIPE = 3;

/** The rooms coloured by when each was last cleaned, over the picture without its own colours. */
export function RoomTint({ grid, ages }: { grid: RoomGrid; ages: ReadonlyMap<number, RoomAge | null> }) {
  const steps = new Map([...ages].map(([id, age]) => [id, age && ageStep(age.days)]));
  const { width } = grid.payload;
  const colourOf = (room: number, index: number): Pixel => {
    const step = steps.get(room) ?? null;
    if (step !== null) {
      return AGE_PIXELS[step];
    }
    const light = ((index % width) + Math.floor(index / width)) % STRIPES < LIGHT_STRIPE;
    return NO_AGE_PIXELS[light ? 1 : 0];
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
 * margins of the picture do not widen the page (styles.ts: .map-cut), a little beyond
 * its edge; the zones further out, for their handles and their ×.
 */
export function MapCut({ zones = false, children }: { zones?: boolean; children: ComponentChildren }) {
  return (
    <div class={`map-cut${zones ? ' zones-cut' : ''}`}>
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

/** The step of the search for the least a name moves, in pixels: fine, as the place between a name above and a button below may be a pixel high. */
const FINE = 0.5;

/** A box over the map, in fractions of the picture. */
export type Taken = OverlayPlace['taken'][number];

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
  /** The buttons on the map, which cover a name as a pin does. */
  taken?: readonly Taken[];
  /** What else covers one, as the dock on a drawn map. */
  clear?: readonly Area[];
}

/** A name as it is placed: at a spot of the picture, with what its box needs. */
interface PlacedName {
  id: number;
  x: number;
  y: number;
  name: string;
  check?: boolean;
  needs?: number;
  cut?: boolean;
  tall?: number;
}

/** The box of a name, in pixels of the shown map. */
interface Box extends Area {
  id: number;
}

/** What a name on the map can meet: `boxOf` it, moved by `dy`, `whole` as if nothing cut it. */
function aroundNames(
  pins: readonly { x: number; y: number }[],
  widths: ReadonlyMap<number, number> | null,
  { width, height, pin, nameHeight, inRoom, cells, taken = [], clear = [] }: Clearing,
) {
  const tall = pin * PIN_RATIO;
  const boxOf = (one: PlacedName, dy: number, whole = false): Box => {
    // As rendered: the text and padding, and the check of a chosen room.
    const own = one.needs ?? textWidth(one.name, one.check);
    const half = Math.min((whole ? null : widths?.get(one.id)) ?? Infinity, own) / 2;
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
  const touches = (areas: readonly Area[], box: Box) =>
    areas.some((at) => at.x0 * width < box.x1 && at.x1 * width > box.x0 && at.y0 * height < box.y1 && at.y1 * height > box.y0);
  const underButton = (box: Box) => touches(taken, box);
  const covered = (box: Box) =>
    underButton(box) ||
    touches(clear, box) ||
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
  /** Whether a name may stand there: whole in its room, or, where it is wider than that (`wide`), with its middle, as it stands over the walls beside it already. */
  const fits = (box: Box, wide: boolean) => {
    const middle = (box.x0 + box.x1) / 2;
    return inside(wide ? { ...box, x0: middle, x1: middle + 1 } : box);
  };
  return { boxOf, underButton, covered, inside, fits };
}

const meet = (one: Box, other: Box) => one.x0 < other.x1 && one.x1 > other.x0 && one.y0 < other.y1 && one.y1 > other.y0;

/**
 * How far, in pixels of the shown map, each name moves down or up to stand
 * clear of the pins (as they are drawn: the markers of `shownPins`), in steps of
 * the height of a name (down, up, then two steps down or up), and where none of these does it by the least that does. Only a name that a pin
 * or a button of the map (`taken`) would cover moves, or one that its neighbour cuts (`cut`)
 * to where it is whole, and only to a spot where its whole box is in its own room,
 * clear of every pin and button and of the box of every other name; else it stays. A pin
 * is a box of its width above its tip, as the obstacles draw it.
 */
export function clearOfPins(
  labels: readonly PlacedName[],
  pins: readonly { x: number; y: number }[],
  widths: ReadonlyMap<number, number> | null,
  clearing: Clearing,
): Map<number, number> {
  const { nameHeight } = clearing;
  const { boxOf, underButton, covered, inside, fits } = aroundNames(pins, widths, clearing);
  const boxes = labels.map((one) => boxOf(one, 0));
  const moves = new Map<number, number>();
  labels.forEach((one, index) => {
    const meets = (box: Box) =>
      boxes.some((other, at) => at !== index && meet(box, other));
    // Not one cut by a name that moved away before it.
    const cut = !!one.cut && meets(boxOf(one, 0, true));
    if (!covered(boxes[index]) && !cut) {
      return;
    }
    const steps = [nameHeight, -nameHeight, 2 * nameHeight, -2 * nameHeight];
    for (let dy = FINE; dy < 2 * nameHeight; dy += FINE) {
      steps.push(dy, -dy);
    }
    // To clear a button.
    const wide = underButton(boxes[index]) && !inside(boxes[index]);
    for (const dy of steps) {
      const box = boxOf(one, dy, cut);
      if (!covered(box) && !meets(box) && fits(box, wide)) {
        moves.set(one.id, dy);
        boxes[index] = box;
        return;
      }
    }
  });
  return moves;
}

/** How far a name goes for a free place, in heights of a name: down or up, and to the side; and in which steps, in pixels. */
const ASIDE = { down: 4, across: 7, step: 6 };
/** The air that two names on a line keep between them, in pixels (`nameWidths`). */
const AIR = 4;

/**
 * On a map that the card draws: the names that no step up or down clears (`clearOfPins`), each at the nearest free
 * place of its room, also to the side; those without one stay where they are. One that has no
 * place whole in its room, as it is wider, stands over the walls beside it already: it goes down or up only, with its middle in the room.
 */
export function asideNames<Label extends { id: number; x: number; y: number }>(
  labels: readonly Label[],
  placed: readonly PlacedName[],
  pins: readonly { x: number; y: number }[],
  widths: ReadonlyMap<number, number>,
  clearing: Clearing,
): readonly Label[] {
  const { width, height, nameHeight } = clearing;
  const { boxOf, covered, inside, fits } = aroundNames(pins, widths, clearing);
  const moves = clearOfPins(placed, pins, widths, clearing);
  const steps = (heights: number) => {
    const most = Math.floor((heights * nameHeight) / ASIDE.step);
    return Array.from({ length: 2 * most + 1 }, (_, at) => (at - most) * ASIDE.step);
  };
  // The nearest first; made once, and only when a name needs them.
  let ways: { dx: number; dy: number }[] | null = null;
  const boxes = placed.map((one) => boxOf(one, moves.get(one.id) ?? 0));
  const spots = new Map<number, { x: number; y: number }>();
  placed.forEach((one, index) => {
    if (moves.has(one.id) || !covered(boxes[index])) {
      return;
    }
    ways ??= steps(ASIDE.down)
      .flatMap((dy) => steps(ASIDE.across).map((dx) => ({ dx, dy })))
      .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    const isWide = !inside(boxes[index]);
    // Only what a name can reach is looked at for each of the places.
    const own = boxOf(one, 0, true);
    const [far, high] = [ASIDE.across * nameHeight, ASIDE.down * nameHeight];
    const near = ({ x0, y0, x1, y1 }: Area) => x0 * width < own.x1 + far && x1 * width > own.x0 - far && y0 * height < own.y1 + high && y1 * height > own.y0 - high;
    const { covered: hidden } = aroundNames(pins, widths, { ...clearing, clear: clearing.clear?.filter(near) });
    // One that pokes over a wall looks for a place whole in its room first.
    const tries = [...ways.map((way) => ({ ...way, wide: false })), ...(isWide ? ways.filter(({ dx }) => dx === 0).map((way) => ({ ...way, wide: true })) : [])];
    for (const { dx, dy, wide } of tries) {
      const spot = { x: one.x + dx / width, y: one.y + dy / height };
      const box = boxOf({ ...one, ...spot }, 0, true);
      const airy = { ...box, x0: box.x0 - AIR, x1: box.x1 + AIR };
      if (!hidden(box) && !boxes.some((other, at) => at !== index && meet(airy, other)) && fits(box, wide)) {
        spots.set(one.id, spot);
        boxes[index] = box;
        return;
      }
    }
  });
  return spots.size === 0 ? labels : labels.map((one) => (spots.has(one.id) ? { ...one, ...spots.get(one.id) } : one));
}

/** The names that stand in their rooms whole, clear of the pins, of the buttons and of each other. */
export function freeNames(
  labels: readonly PlacedName[],
  pins: readonly { x: number; y: number }[],
  widths: ReadonlyMap<number, number> | null,
  clearing: Clearing,
): Set<number> {
  const { boxOf, covered, inside } = aroundNames(pins, widths, clearing);
  const boxes = labels.map((one) => boxOf(one, 0));
  return new Set(boxes.filter((box) => !covered(box) && inside(box) && !boxes.some((other) => other !== box && meet(box, other))).map(({ id }) => id));
}

/** What the names need of a map that the card draws. */
export interface DrawnNames {
  model: MapModel;
  /** The rooms that are not grey; null for all. */
  shown: ReadonlySet<number> | null;
  /** The way of the robot is drawn: a name that lies on the trail of the mop has the colours for it. */
  route: boolean;
  /** What no name may cover, in fractions of the map. */
  clear: readonly Area[];
}

/** What the layer keeps of the names on a drawn map, by room. */
interface NamesMemory {
  /** Where each stood, in cells of the robot's map, which do not move as the grid grows. */
  spots: Map<number, readonly [number, number]>;
  /** Whether each stood on the trail of the mop, of which way and where. */
  wet: Map<number, { flags: Uint8Array | null; x: number; y: number; mopped: boolean }>;
}

/** The names where they stood (`spots`), those that still have their place there (`free` of all of them); the others at their own. */
export function keptNames<Label extends { id: number; x: number; y: number }>(
  { payload: { left, top, width, height } }: Drawing,
  spots: NamesMemory['spots'],
  labels: readonly Label[],
  free: (labels: readonly Label[]) => ReadonlySet<number>,
): readonly Label[] {
  const stood = labels.map((one) => {
    const spot = spots.get(one.id);
    return spot ? { ...one, x: (spot[0] - left) / width, y: (top + height - spot[1]) / height } : one;
  });
  if (stood.every((one, at) => one === labels[at])) {
    return labels;
  }
  const still = free(stood);
  return stood.map((one, at) => (still.has(one.id) ? one : labels[at]));
}

/** Remembers where the names stand, and forgets those that have no place of their own (not in `free`). */
function rememberNames(
  { payload: { left, top, width, height } }: Drawing,
  spots: NamesMemory['spots'],
  labels: ReadonlyMap<number, { x: number; y: number }>,
  free: ReadonlySet<number>,
): void {
  for (const id of [...spots.keys()]) {
    if (!labels.has(id)) {
      spots.delete(id);
    }
  }
  for (const [id, { x, y }] of labels) {
    if (free.has(id)) {
      spots.set(id, [left + x * width, top + height - y * height]);
    } else {
      spots.delete(id);
    }
  }
}

/** The colours of a name on a drawn map, for its style (`inksOf`). */
function inkStyle({ model: { drawing, hues }, shown, route }: DrawnNames, wet: NamesMemory['wet'], id: number, { x, y }: { x: number; y: number }) {
  let known = wet.get(id);
  if (!known || known.flags !== drawing.flags || known.x !== x || known.y !== y) {
    known = { flags: drawing.flags, x, y, mopped: isMopped(drawing, x * drawing.payload.width, y * drawing.payload.height) };
    wet.set(id, known);
  }
  const { under, name } = inksOf(hues.get(id) ?? 0, shown !== null && !shown.has(id), route && known.mopped);
  return { '--name': name, '--under': under };
}

/**
 * The names of the rooms over the map, each where the integration places it,
 * the middle of the room: in Rooms ('choose') a button that adds or removes the
 * room (a check before the name of a chosen one, or its number of `numbers`)
 * and the rooms not chosen dimmed while some are; in the editor of the cleaning
 * order ('order') such buttons too, none dimmed, with `choice.chosen` the rooms
 * that have a number; else ('read') plain text, white, that takes no focus
 * and no tap. A name takes two lines, or a step up or down, before it is cut with an
 * ellipsis where it would reach the next one, and stands clear of a pin and of the
 * buttons of the map where a step does it. On a map drawn smaller than whole nothing is
 * cut: what does not fit its room is hidden (`wholeNames`), but for the check or the number
 * of a chosen room, and stays the label of its button and the text for a screen reader. With `ages` (the layer
 * When cleaned) each has under it when the room was cleaned, and nothing is dimmed; with
 * `bare` that stands without the name, in 'read' only. `under` is drawn over the dimmed
 * rooms and under the names. Under the pins,
 * which are drawn over the names and so take a tap first.
 * Over a map that the card draws (`drawn`) the rooms are not dimmed here, as the drawing has them in
 * grey: there each name has the colours of its floor, and stays where it was (`keptNames`).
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
  drawn = null,
  under,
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
  /** The map is drawn by the card. */
  drawn?: DrawnNames | null;
  /**
   * What lies between the dimmed rooms and the names (the no-go zones); also without a grid.
   * As a function it is told where the names stand, in fractions of the map.
   */
  under?: ComponentChildren | ((names: Area[]) => ComponentChildren);
  t: Translate;
}) {
  const { grid } = choice;
  const chosen = mode === 'read' ? NONE : choice.chosen;
  useLoadedFonts();
  const kept = useRef<NamesMemory>({ spots: new Map(), wet: new Map() });
  const below = (names: Area[]) => (typeof under === 'function' ? under(names) : under);
  if (!grid) {
    return <>{below([])}</>;
  }
  const some = mode === 'choose' && !ages && chosen.length > 0;
  const width = place.shown ? place.shown.width * place.scale : 0;
  const height = place.shown ? place.shown.height * place.scale : 0;
  // Smaller names on a phone, where the map is narrow (the one source of the height).
  const narrow = place.frame.closest('.narrow, .split') !== null;
  const nameHeight = narrow ? NAME_HEIGHT_NARROW : NAME_HEIGHT;
  const all: NameLabel[] = grid.payload.labels.map(({ id, x, y }) => ({
    id,
    x,
    y,
    name: bare ? null : roomName(id, choice.names, t)!,
    check: chosen.includes(id),
    words: ages ? ageText(ages.get(id) ?? null, today, t, language) : undefined,
  }));
  const text = sizesOf(place.frame, narrow, ages !== null);
  const small = place.scale < 1 && width > 0 && height > 0;
  // The room bounds a name there (`wholeNames`), no share of the map.
  const share = small ? 1 : undefined;
  // Not measured yet: as if there were room for all.
  const boxesOf = (some: readonly NameLabel[]) =>
    nameBoxes(some, width || Infinity, height || Infinity, text, nameHeight, (id) => widthInRoom(grid, id) * (width || Infinity), share);
  const roomOf = (id: number) => ({ width: widthInRoom(grid, id) * width, height: heightInRoom(grid, id) * height });
  const own = small ? wholeNames(all, width, height, text, nameHeight, roomOf) : ages && place.shown ? inLowRooms(all, boxesOf, roomOf) : all;
  // The names that something is drawn of, with what they take.
  const placed = (some: readonly NameLabel[], taking: ReturnType<typeof boxesOf>): PlacedName[] =>
    some
      .filter((one) => one.name !== null || one.words !== undefined || one.check)
      .map((one) => {
        const { tall, needs, width: may } = taking.get(one.id)!;
        return { ...one, name: one.name ?? '', tall, needs, cut: may < needs };
      });
  const clearing: Clearing = {
    width,
    height,
    pin: narrow ? pin * PHONE_PIN : pin,
    nameHeight,
    inRoom: (id, x, y) => roomAt(grid, x, y) === id,
    cells: grid.payload,
    taken: place.taken,
    clear: drawn?.clear,
  };
  const stood = drawn && place.shown
    ? keptNames(drawn.model.drawing, kept.current.spots, own, (some) => freeNames(placed(some, boxesOf(some)), pins, null, clearing))
    : own;
  const widthsOf = (taking: ReturnType<typeof boxesOf>) => new Map([...taking].map(([id, box]) => [id, box.width]));
  const standing = boxesOf(stood);
  const aside = drawn && place.shown ? asideNames(stood, placed(stood, standing), pins, widthsOf(standing), clearing) : stood;
  const asideBoxes = aside === stood ? standing : boxesOf(aside);
  // Its place was judged with the box that it had: one of two lines, which its neighbour made it take, may be wider away from it.
  const labels = aside.every((one, at) => one === stood[at] || asideBoxes.get(one.id)!.needs <= standing.get(one.id)!.needs) ? aside : stood;
  const shown = new Map(labels.map((one) => [one.id, one]));
  const boxes = labels === stood ? standing : asideBoxes;
  const words = new Map(
    all.flatMap(({ id, words: said }) => {
      const age = ages?.get(id) ?? null;
      return said === undefined
        ? []
        : [[id, { text: said, long: boxes.get(id)!.lines > 1, beside: !!shown.get(id)!.beside, light: age !== null && LIGHT_STEPS.has(ageStep(age.days)) }] as const];
    }),
  );
  const moves = place.shown
    ? clearOfPins(placed(labels, boxes), pins, widthsOf(boxes), clearing)
    : null;
  // A name that moved may have left a line, and the others on it their room.
  const free = !place.shown
    ? null
    : !moves!.size
      ? widthsOf(boxes)
      : boxWidths(
          labels.map((one) => ({ ...one, y: one.y + (moves!.get(one.id) ?? 0) / height })),
          width,
          height,
          (id) => boxes.get(id)!,
          share,
        );
  // Beside its days a name that is cut is cut inside its room, not on the walls or in the next one; the days stay whole.
  const widths = free && ages ? new Map(labels.map((one) => {
    const width = free.get(one.id)!;
    if (width >= boxes.get(one.id)!.needs) {
      return [one.id, width];
    }
    const days = one.words === undefined ? 0 : boxesOf([{ ...one, name: null }]).get(one.id)!.needs;
    return [one.id, Math.min(width, Math.max(roomOf(one.id).width, days))];
  })) : free;
  const spots = new Map(labels.map((one) => [one.id, { ...one, y: one.y + (height ? (moves?.get(one.id) ?? 0) / height : 0) }]));
  if (drawn && place.shown && place.scale === place.settled) {
    rememberNames(drawn.model.drawing, kept.current.spots, spots, freeNames(placed([...spots.values()], boxes), pins, null, clearing));
  }
  /** Where the names stand, for what gives way to them. */
  const areas = place.shown
    ? placed([...spots.values()], boxes).map(({ id, x, y, tall }): Area => {
        const [across, down] = [widths!.get(id)! / width / 2, tall! / height / 2];
        return { x0: x - across, y0: y - down, x1: x + across, y1: y + down };
      })
    : [];
  return (
    <>
      {mode === 'choose' && !ages && !drawn && (
        <MapCut>
          <RoomDim grid={grid} bright={chosen} />
        </MapCut>
      )}
      {below(areas)}
      {labels.map(({ id, x, y }) => {
        const on = chosen.includes(id);
        const name = roomName(id, choice.names, t)!;
        const word = words.get(id);
        const { tall, nameLines } = boxes.get(id)!;
        const long = nameLines > 1;
        const { name: whole, words: said } = shown.get(id)!;
        // Left out for want of room, to be read by a screen reader only.
        const hides = { name: !bare && whole === null, words: small && said === undefined };
        const look = word ? (word.light ? ' aged on-light' : ' aged') : '';
        const style = {
          ...spotStyle(x, y),
          ...(widths ? { '--name-width': `${widths.get(id)}px` } : {}),
          // In the pixels of the layer, which is zoomed with the map.
          '--name-height': `${tall}px`,
          ...(moves?.has(id) ? { '--spot-dy': `${moves.get(id)! / place.scale}px` } : {}),
          ...(drawn && !ages ? inkStyle(drawn, kept.current.wet, id, spots.get(id)!) : {}),
        };
        if (mode === 'read') {
          return (
            <span key={id} class={`map-spot map-room read${look}${lit && !drawn && !ages && !lit.includes(id) ? ' dim' : ''}`} data-room={id} style={style}>
              <RoomText name={bare ? null : name} long={long} words={word} hides={hides} />
            </span>
          );
        }
        return (
          <RoomName
            key={id}
            id={id}
            name={name}
            long={long}
            words={word}
            aged={look}
            hides={hides}
            number={on ? numbers?.get(id) : undefined}
            look={on ? 'chosen' : some ? 'dim' : null}
            disabled={disabled}
            // As the pins: only what the view shows.
            // Where the name stands, moved aside or not.
            reachable={place.seen(x, y + (moves?.get(id) ?? 0) / height)}
            style={style}
            toggle={() => choice.toggle(id)}
            t={t}
          />
        );
      })}
    </>
  );
}

/** The steps whose colour is light: dark words stand on it. */
const LIGHT_STEPS: ReadonlySet<AgeStep> = new Set([2, 3]);

/** When a room was cleaned, in words, and whether they take two lines or stand beside the name. */
interface Words {
  text: string;
  long: boolean;
  beside: boolean;
}

/** What of a name is not drawn, as it does not fit its room (`wholeNames`). */
interface Hides {
  name: boolean;
  words: boolean;
}

/** The name of a room, after the check of a chosen one, and, with the layer When cleaned, its words under both, or beside them. */
function RoomText({ name, long, words, check, hides }: { name: string | null; long: boolean; words: Words | undefined; check?: ComponentChildren; hides: Hides }) {
  const unseen = 'visually-hidden';
  const beside = words?.beside;
  const said = words && (
    <span class={hides.words ? unseen : words.long ? 'map-room-words long' : 'map-room-words'}>{beside && !hides.name ? besideName(words.text) : words.text}</span>
  );
  const head = (
    <>
      {check}
      {name !== null && <span class={hides.name ? unseen : long ? 'map-room-name long' : 'map-room-name'}>{name}</span>}
      {beside && said}
    </>
  );
  return (
    <>
      {words && name !== null && (check || !hides.name) ? <span class={beside ? 'map-room-head beside' : 'map-room-head'}>{head}</span> : head}
      {!beside && said}
    </>
  );
}

/**
 * The button of a room's name: its name whole as its label, also where it is
 * cut, and a check or its number before it when chosen; a number is also said,
 * after the name, as the place in the order. When it goes while it has the focus
 * (the rooms were lost, or the map no longer shows them), the focus goes on
 * (`useChoiceFocusFallback`: Rooms, the Clean section, the map) instead of to the page; a focus elsewhere stays where it is.
 */
function RoomName({
  id,
  name,
  long,
  words,
  aged,
  hides,
  number,
  look,
  disabled,
  reachable,
  style,
  toggle,
  t,
}: {
  id: number;
  name: string;
  /** It takes two lines. */
  long: boolean;
  /** When it was cleaned, with that layer; said after the name too. */
  words: Words | undefined;
  /** The classes of a name with such words. */
  aged: string;
  hides: Hides;
  number: number | undefined;
  look: 'chosen' | 'dim' | null;
  disabled: boolean;
  reachable: boolean;
  style: Record<string, string>;
  toggle: () => void;
  t: Translate;
}) {
  const self = useRef<HTMLButtonElement>(null);
  useChoiceFocusFallback(self, 'rooms', 'room');
  return (
    <button
      ref={self}
      type="button"
      class={`map-spot map-room${aged}${hides.name && (!words || hides.words) ? ' textless' : ''}${look ? ` ${look}` : ''}`}
      data-room={id}
      aria-pressed={look === 'chosen' ? 'true' : 'false'}
      aria-disabled={disabled ? 'true' : undefined}
      aria-label={[name, number && t('order.place', { number }), words?.text].filter(Boolean).join(', ')}
      tabIndex={reachable ? 0 : -1}
      style={style}
      onClick={() => {
        if (!disabled) {
          toggle();
        }
      }}
    >
      <RoomText
        name={name}
        long={long}
        words={words}
        hides={hides}
        check={look === 'chosen' && <span class="map-room-check">{number ?? <Icon name="chosen" size={14} />}</span>}
      />
    </button>
  );
}
