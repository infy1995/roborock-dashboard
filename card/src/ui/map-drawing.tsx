// The map of the vacuum as the card draws it (map/outline.ts and map/extras.ts have its
// shapes): the floors in the colours of the rooms with their planks and tiles, the carpets,
// what stands on them, the furniture (its icons are ui/furniture.tsx's), the walls and the
// ring of a chosen room. Drawn only when one of these changes: a new place of the robot or a longer route
// (ui/map-moving.tsx) leaves it alone, and the lines keep their width by the stylesheet
// (styles/map-drawing.ts), so a zoom does too.
import { createContext, type ComponentChildren, type VNode } from 'preact';
import { useId, useMemo, useRef } from 'preact/hooks';
import type { Drawing } from '../data/map-drawing';
import type { RoomFloor } from '../data/types';
import type { AgeStep } from '../format/room-age';
import { carpetPath, piecesOf, type Piece } from '../map/extras';
import { inksOf } from '../map/look';
import { HOME, shiftOf, smoothPath, type Outline, type Ring } from '../map/outline';
import { AGE_COLOURS, NO_AGE_COLOURS } from './room-choice';

/** What `clip-path` of the way of the mop names: the floors of the map it is drawn in. */
export const MapHome = createContext<string | undefined>(undefined);

/** When a room was cleaned, by the step of its colour; `none` where that is not known. */
export type ShownAge = AgeStep | 'none';

interface FloorProps {
  drawing: Drawing;
  outline: Outline;
  /** The colour of each room (`huesOf`). */
  hues: ReadonlyMap<number, number>;
  /** The rooms that are chosen, or that a clean is for: the others are grey. Null for all. */
  shown: ReadonlySet<number> | null;
  /** The rooms with a ring. */
  ring: ReadonlySet<number>;
  /** With the layer When cleaned the colour says that, not the room; null without it. */
  aged: ReadonlyMap<number, ShownAge> | null;
}

const rgb = (colour: readonly number[]) => `rgb(${colour.join(', ')})`;
/** The hatching where a day is not known, in cells: the width of a pair of its stripes, and of the light one. */
const HATCH = 8 / Math.SQRT2;
const LIGHT = (3 / 8) * HATCH;

const sameSet = (one: ReadonlySet<number> | null, other: ReadonlySet<number> | null) =>
  one === other || (!!one && !!other && one.size === other.size && [...one].every((room) => other.has(room)));
const sameMap = (one: ReadonlyMap<number, unknown> | null, other: ReadonlyMap<number, unknown> | null) =>
  one === other || (!!one && !!other && one.size === other.size && [...one].every(([room, value]) => other.get(room) === value));

/** What the floors are made of, by the pattern of it. */
const PATTERNS = ['planks', 'planks-up', 'tiles'] as const;
const patternOf = ({ kind, angle }: RoomFloor): (typeof PATTERNS)[number] => (kind === 'tile' ? 'tiles' : angle === 90 ? 'planks-up' : 'planks');

/** The place of an outline on the grid of a drawing, for `transform`. */
const placeOf = (outline: Outline, { payload }: Drawing) => `translate(${shiftOf(outline, payload).join(' ')})`;

/**
 * Whether two draws of the floors would be alike: of the drawing only the place and the size of
 * its grid count (the carpets end with it), and the floors, carpets and furniture, which `decodeDrawing` keeps while they are equal.
 */
const alike = (one: FloorProps, other: FloorProps) =>
  one.outline === other.outline &&
  placeOf(one.outline, one.drawing) === placeOf(other.outline, other.drawing) &&
  one.drawing.payload.width === other.drawing.payload.width &&
  one.drawing.payload.height === other.drawing.payload.height &&
  one.drawing.payload.floors === other.drawing.payload.floors &&
  one.drawing.payload.carpets === other.drawing.payload.carpets &&
  one.drawing.carpetCells === other.drawing.carpetCells &&
  one.drawing.payload.furniture === other.drawing.payload.furniture &&
  sameMap(one.hues, other.hues) &&
  sameSet(one.shown, other.shown) &&
  sameSet(one.ring, other.ring) &&
  sameMap(one.aged, other.aged);

/** What is drawn of the props, the same as before while they are alike: nothing in it is drawn again then. */
function useAlike<P>(props: P, same: (one: P, other: P) => boolean, draw: (props: P) => VNode): VNode {
  const last = useRef<{ props: P; drawn: VNode } | null>(null);
  if (!last.current || !same(last.current.props, props)) {
    last.current = { props, drawn: draw(props) };
  }
  return last.current.drawn;
}

const pathOf = (rings: readonly Ring[]) => rings.map((ring) => smoothPath(ring, true)).join('');

/** The paths of an outline, in the cells of its own grid. */
function pathsOf({ rooms, open, walls, marks, of }: Outline) {
  const lines = (all: Outline['walls']) => all.map((line) => smoothPath(line, false)).join('');
  /** What stands in the rooms, the cells that lie side by side as one: deep in a room, none is at the end of a row. */
  const runs: [number, number][] = [];
  for (const at of [...marks].sort((one, other) => one - other)) {
    const run = runs.at(-1);
    if (run && run[0] + run[1] === at) {
      run[1] += 1;
    } else {
      runs.push([at, 1]);
    }
  }
  return {
    rooms: new Map([...rooms].map(([room, rings]) => [room, pathOf(rings)])),
    open: lines(open),
    walls: lines(walls),
    marks: runs.map(([at, long]) => `M${at % of.width} ${Math.floor(at / of.width)}h${long}v1h-${long}z`).join(''),
  };
}

type Paths = ReturnType<typeof pathsOf>;

interface FloorsProps extends Omit<FloorProps, 'drawing' | 'outline' | 'ring'> {
  paths: Paths;
  place: string;
  floors: Readonly<Record<string, RoomFloor>> | null;
  /** All carpets, in the cells of the grid. */
  carpet: string;
  id: string;
}

/** The floors, and what lies and stands on them; with the days only their colours, as nothing is to compete with those. */
function Floors({ paths, place, hues, shown, aged, floors, carpet, id }: FloorsProps) {
  const colourOf = (room: number): Record<string, string> => {
    const step = aged && (aged.get(room) ?? 'none');
    if (step === 'none') {
      return { '--floor': `url(#${id}-none)`, '--floor-edge': rgb(NO_AGE_COLOURS[0]) };
    }
    if (step !== null) {
      return { '--floor': rgb(AGE_COLOURS[step]) };
    }
    const off = shown !== null && room !== HOME && !shown.has(room);
    return { '--floor': inksOf(hues.get(room) ?? 0, off).floor };
  };
  const made = aged ? [] : [...paths.rooms].flatMap(([room, d]) => (floors?.[room] ? [{ room, d, pattern: patternOf(floors[room]) }] : []));
  const used = PATTERNS.filter((one) => made.some(({ pattern }) => pattern === one));
  return (
    <>
      <defs>
        {/* For the way, which is in the cells of the grid: a clip path does not have the place of what holds it. */}
        <clipPath id={`${id}-home`}>
          {[...paths.rooms].map(([room, d]) => (
            <path key={room} d={d} clip-rule="evenodd" transform={place} />
          ))}
        </clipPath>
        {aged && (
          <pattern id={`${id}-none`} width={HATCH} height={HATCH} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={HATCH} height={HATCH} fill={rgb(NO_AGE_COLOURS[0])} />
            <rect width={LIGHT} height={HATCH} fill={rgb(NO_AGE_COLOURS[1])} />
          </pattern>
        )}
        {/* In cells: planks 5 wide and 24 long, every other row moved by half of one; tiles of 12; the hatching of a carpet. */}
        {used.map((one) =>
          one === 'tiles' ? (
            <pattern key={one} id={`${id}-${one}`} width="12" height="12" patternUnits="userSpaceOnUse">
              <path class="map-tiles" d="M0 6H12M6 0V12" />
            </pattern>
          ) : (
            <pattern key={one} id={`${id}-${one}`} width="24" height="10" patternUnits="userSpaceOnUse" patternTransform={one === 'planks-up' ? 'rotate(90)' : undefined}>
              <path class="map-planks" d="M0 2.5H24M0 7.5H24M6 2.5V7.5M18 7.5V10M18 0V2.5" />
            </pattern>
          ),
        )}
        {!aged && carpet !== '' && (
          <pattern id={`${id}-carpet`} width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path class="map-hatch" d="M1 0V2" />
          </pattern>
        )}
      </defs>
      <g transform={place}>
        {[...paths.rooms].map(([room, d]) => (
          <path key={room} class="map-floor" data-room={room} d={d} style={colourOf(room)} />
        ))}
        {made.map(({ room, d, pattern }) => (
          <path key={`${room} made`} class="map-pattern" data-room={room} d={d} style={{ '--pattern': `url(#${id}-${pattern})` }} />
        ))}
      </g>
      {!aged && carpet !== '' && (
        <g clip-path={`url(#${id}-home)`}>
          <path class="map-carpet" d={carpet} style={{ '--pattern': `url(#${id}-carpet)` }} />
        </g>
      )}
      {!aged && paths.marks !== '' && <path class="map-marks" d={paths.marks} transform={place} />}
    </>
  );
}

/** The furniture, over the way of the robot, also where it stands in the walls. */
const Furniture = ({ pieces }: { pieces: readonly Piece[] }) => (
  <>
    {pieces.map(({ kind, path }, index) => (
      <path key={index} class="map-piece" data-kind={kind} d={path} />
    ))}
  </>
);

/** The lines over the way of the robot: between the rooms, the walls, and the rings, each inside its room. */
function Lines({ paths, place, ring, id }: { paths: Paths; place: string; ring: ReadonlySet<number>; id: string }) {
  const ringed = [...paths.rooms].filter(([room]) => room !== HOME && ring.has(room));
  return (
    <g transform={place}>
      {paths.open !== '' && <path class="map-open" d={paths.open} />}
      <path class="map-wall" d={paths.walls} />
      {ringed.map(([room, d]) => (
        <g key={room}>
          <clipPath id={`${id}-room-${room}`}>
            <path d={d} clip-rule="evenodd" />
          </clipPath>
          <path class="map-ring" data-room={room} d={d} clip-path={`url(#${id}-room-${room})`} />
        </g>
      ))}
    </g>
  );
}

/**
 * The map, as large as core's picture of it, in cells of the grid. `label` is its name for
 * a screen reader, which hears nothing of what is in it. The way of the robot (`MapRoute`)
 * goes in as `children`: it lies on the floors and under the furniture and the walls.
 */
export function MapFloor({ label, children, ...props }: FloorProps & { label: string; children?: ComponentChildren }) {
  const id = useId();
  const { drawing, outline } = props;
  const paths = useMemo(() => pathsOf(outline), [outline]);
  const place = placeOf(outline, drawing);
  const { width, height, left, top, carpets, furniture } = drawing.payload;
  // Both are in the cells of the grid, and the carpets end with it.
  const carpet = useMemo(() => carpetPath(drawing), [carpets, drawing.carpetCells, left, top, width, height]);
  const pieces = useMemo(() => piecesOf(drawing.payload), [furniture, left, top + height]);
  const floors = useAlike(props, alike, ({ hues, shown, aged }) => (
    <Floors paths={paths} place={place} hues={hues} shown={shown} aged={aged} floors={drawing.payload.floors} carpet={carpet} id={id} />
  ));
  const lines = useAlike(props, alike, ({ ring, aged }) => (
    <>
      {!aged && <Furniture pieces={pieces} />}
      <Lines paths={paths} place={place} ring={ring} id={id} />
    </>
  ));
  return (
    <svg class="map map-drawing" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <g aria-hidden="true">
        {floors}
        <MapHome.Provider value={`${id}-home`}>{children}</MapHome.Provider>
        {lines}
      </g>
    </svg>
  );
}
