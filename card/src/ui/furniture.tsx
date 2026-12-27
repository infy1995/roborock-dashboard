// The icons of the furniture on the map that the card draws. The pieces themselves lie in the
// drawing (ui/map-drawing.tsx); their icons are a layer over it, as the pins are: as large on
// the screen at every zoom, upright on a piece that is turned. Told to no screen reader, and
// a tap goes through.
import {
  mdiBathtub,
  mdiBed,
  mdiDresser,
  mdiDumbbell,
  mdiFan,
  mdiSeat,
  mdiSofa,
  mdiTableFurniture,
  mdiTelevision,
  mdiToilet,
  mdiWardrobe,
} from '@mdi/js';
import { useRef } from 'preact/hooks';
import type { Drawing } from '../data/map-drawing';
import { piecesOf, type Piece } from '../map/extras';
import { HOME, paintedRoom, type Outline } from '../map/outline';
import { GLYPHS } from './kinds';
import { spotStyle, type Area, type OverlayPlace } from './map-picture';
import { PIN_RATIO } from './obstacles';

const PETS = GLYPHS.pet;

/** The glyph by the vacuum's number of a piece; what is also an obstacle (a plant, a scale) has the one of its pin. */
export const FURNITURE_GLYPHS: Readonly<Record<number, string>> = {
  43: mdiTelevision,
  44: mdiToilet,
  45: mdiBed,
  46: mdiSofa,
  47: mdiTableFurniture,
  48: mdiTableFurniture,
  49: mdiWardrobe,
  50: mdiDresser,
  51: mdiWardrobe,
  52: PETS,
  53: PETS,
  54: PETS,
  55: PETS,
  56: PETS,
  57: GLYPHS.floor_mirror,
  58: PETS,
  59: PETS,
  61: mdiBathtub,
  62: mdiWardrobe,
  63: mdiSeat,
  64: mdiSeat,
  65: mdiSeat,
  66: mdiSeat,
  67: mdiTableFurniture,
  68: GLYPHS.green_plant,
  69: GLYPHS.scale,
  72: mdiDumbbell,
  73: mdiFan,
};

/** The least size of an icon, in pixels. */
const LEAST = 12;
/** The size of the glyph in a pin, as a part of the width of the pin (ui/obstacles.tsx). */
const IN_PIN = 18 / 32;

/** How large an icon is on the screen, by the width of a pin: as the glyph in one that is drawn as wide, so not smaller on a phone. */
export const iconSize = (pin: number): number => Math.max(LEAST, pin * IN_PIN);

/** What an icon keeps clear of. */
interface Around {
  /** Where the pins of the obstacles are drawn: their tips, and how wide they are in pixels. */
  pins: readonly { x: number; y: number }[];
  pin: number;
  /** What the names of the rooms take, in fractions of the picture. */
  names: readonly Area[];
  /** What the icons of the dirty places take, in fractions of the picture; no icon of a piece lies under one. */
  dirty?: readonly Area[];
}

export const touch = (one: Area, other: Area) => one.x0 < other.x1 && one.x1 > other.x0 && one.y0 < other.y1 && one.y1 > other.y0;

/** Whether the middle of something lies on the drawing: elsewhere an icon would stand beside the map and make the page wider. */
export const isOnDrawing = ({ width, height }: Drawing['payload'], { x, y }: { x: number; y: number }) => x >= 0 && y >= 0 && x <= width && y <= height;

/** What an icon in the middle of something takes on a map `width` by `height` pixels large, in these pixels. */
export function iconArea(payload: Drawing['payload'], { x, y }: { x: number; y: number }, width: number, height: number, size: number): Area {
  const [middleX, middleY] = [(x / payload.width) * width, (y / payload.height) * height];
  return { x0: middleX - size / 2, y0: middleY - size / 2, x1: middleX + size / 2, y1: middleY + size / 2 };
}

/**
 * The icons that stand whatever is around them, in fractions of the map, for the names to
 * keep clear of. Which these are goes by how wide the map is with its zoom settled (`settled`).
 */
export function wideIcons({ payload }: Drawing, width: number, height: number, pin: number, settled: number): Area[] {
  const size = iconSize(pin);
  return piecesOf(payload)
    .filter((piece) => piece.kind in FURNITURE_GLYPHS && (piece.sides[0] / payload.width) * settled >= size && isOnDrawing(payload, piece))
    .map((piece) => iconArea(payload, piece, width, height, size))
    .map(({ x0, y0, x1, y1 }) => ({ x0: x0 / width, y0: y0 / height, x1: x1 / width, y1: y1 / height }));
}

/**
 * The pieces with an icon, where the map is shown `width` by `height` pixels large: those at
 * least as large as it both ways, and of those that are so one way only the ones whose icon
 * touches no name, no pin and no other icon. None whose icon would touch that of a dirty place
 * or stand beside the drawing.
 */
export function shownIcons({ payload }: Drawing, width: number, height: number, { pins, pin, names, dirty = [] }: Around): Piece[] {
  const size = iconSize(pin);
  const cell = width / payload.width;
  const iconOf = (piece: Piece) => iconArea(payload, piece, width, height, size);
  const inPixels = ({ x0, y0, x1, y1 }: Area): Area => ({ x0: x0 * width, y0: y0 * height, x1: x1 * width, y1: y1 * height });
  const spots = dirty.map(inPixels);
  const known = piecesOf(payload).filter(
    (piece) => piece.kind in FURNITURE_GLYPHS && isOnDrawing(payload, piece) && piece.sides[1] * cell >= size && !spots.some((spot) => touch(iconOf(piece), spot)),
  );
  const isWide = ({ sides }: Piece) => sides[0] * cell >= size;
  const shown = known.filter(isWide);
  const taken = [
    ...names.map(inPixels),
    ...pins.map(({ x, y }) => ({ x0: x * width - pin / 2, y0: y * height - pin * PIN_RATIO, x1: x * width + pin / 2, y1: y * height })),
    ...shown.map(iconOf),
  ];
  for (const piece of known) {
    const icon = iconOf(piece);
    if (!isWide(piece) && !taken.some((other) => touch(icon, other))) {
      shown.push(piece);
      taken.push(icon);
    }
  }
  return shown;
}

/** The icons over the map; none before it is measured. While the zoom changes they stay the ones that they were. */
export function FurnitureIcons({ drawing, outline, place, rooms = null, ...around }: {
  drawing: Drawing;
  outline: Outline;
  place: OverlayPlace;
  /** The rooms that are not grey; null for all. */
  rooms?: ReadonlySet<number> | null;
} & Around) {
  const { shown, scale, settled } = place;
  const last = useRef<Piece[] | null>(null);
  if (!shown) {
    return null;
  }
  const { width, height } = drawing.payload;
  const size = iconSize(around.pin);
  // The ink of a grey room's name (light in the dark theme) in a grey room and outside every
  // room, by the painted shapes: a past map has no grid of rooms, and a connection that is lost
  // takes it away. Never on a map without rooms.
  const isOff = (x: number, y: number) => {
    if (outline.rooms.has(HOME)) {
      return false;
    }
    const room = paintedRoom(outline, drawing.payload, x, y);
    return room === null || (rooms !== null && !rooms.has(room));
  };
  if (!last.current || scale === settled) {
    last.current = shownIcons(drawing, shown.width * scale, shown.height * scale, around);
  }
  return (
    <>
      {last.current.map(({ kind, x, y }, index) => (
        <svg key={index} class={`map-spot map-furniture-icon${isOff(x, y) ? ' off' : ''}`} data-kind={kind} style={spotStyle(x / width, y / height)} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
          <path d={FURNITURE_GLYPHS[kind]} />
        </svg>
      ))}
    </>
  );
}
