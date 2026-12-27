// The map of the vacuum as the card draws it (map/outline.ts and map/extras.ts have its
// shapes): the floors in the colours of the rooms with their planks and tiles, the carpets,
// what stands on them, the furniture (its icons are ui/furniture.tsx's), the dirty places
// (ui/dirty-places.tsx), the walls and the ring of a chosen room. Drawn only when one of these changes: a new place of the robot or a longer route
// (ui/map-moving.tsx) leaves it alone, and the lines keep their width by the stylesheet
// (styles/map-drawing.ts), so a zoom does too.
import { createContext, type ComponentChildren, type VNode } from 'preact';
import { useId, useRef } from 'preact/hooks';
import type { RoomFloor } from '../data/types';
import type { AgeStep } from '../format/room-age';
import type { Piece } from '../map/extras';
import { inksOf } from '../map/look';
import type { MapModel, OutlinePaths } from '../map/model';
import { HOME, shiftOf } from '../map/outline';
import { DirtyAreas } from './dirty-places';
import { AGE_COLOURS, NO_AGE_COLOURS } from './room-choice';

/** What `clip-path` of the way of the mop names: the floors of the map it is drawn in. */
export const MapHome = createContext<string | undefined>(undefined);

/**
 * What is seen on the floors only (`home` names their shape). WebKit cuts a clipped group at
 * the box of its shapes without their strokes, which took the outer half of the mop's trail
 * away: an empty box as large as the map keeps
 * all of it. (A larger one makes the edges of what is cut coarse there.)
 */
export function OnFloors({ home, children }: { home: string | undefined; children: ComponentChildren }) {
  return (
    <g clip-path={home && `url(#${home})`}>
      <rect width="100%" height="100%" fill="none" />
      {children}
    </g>
  );
}

/** When a room was cleaned, by the step of its colour; `none` where that is not known. */
export type ShownAge = AgeStep | 'none';

/** What is drawn on the floors besides the rooms, the walls and the way. */
export interface PlanLayers {
  furniture: boolean;
  /** What the floors are made of, and the carpets. */
  floors: boolean;
  dirty: boolean;
}
/** The plan alone, as Schedule has it. */
export const PLAN: PlanLayers = { furniture: true, floors: true, dirty: false };
/** All of it, as on the map of a past clean. */
export const EVERYTHING: PlanLayers = { ...PLAN, dirty: true };

/** Whether a drawing has floors of a known kind or carpets. */
export const hasFloors = ({ carpet, paths, drawing: { payload } }: MapModel): boolean =>
  carpet !== '' || [...paths.rooms.keys()].some((room) => !!payload.floors?.[room]);

/** What the floors say besides the rooms. */
export interface FloorLook {
  /** The rooms that are chosen, or that a clean is for: the others are grey. Null for all. */
  shown: ReadonlySet<number> | null;
  /** The rooms with a ring. */
  ring: ReadonlySet<number>;
  /** With the layer When cleaned the colour says that, not the room; null without it. */
  aged: ReadonlyMap<number, ShownAge> | null;
  /** `PLAN` without it. With When cleaned neither the furniture nor the floors show, whatever it says. */
  layers?: PlanLayers;
}

interface FloorProps extends FloorLook {
  model: MapModel;
}

const rgb = (colour: readonly number[]) => `rgb(${colour.join(', ')})`;
/** The hatching where a day is not known, in cells: the width of a pair of its stripes, and of the light one. */
const HATCH = 8 / Math.SQRT2;
const LIGHT = (3 / 8) * HATCH;

const sameSet = (one: ReadonlySet<number> | null, other: ReadonlySet<number> | null) =>
  one === other || (!!one && !!other && one.size === other.size && [...one].every((room) => other.has(room)));
const sameMap = (one: ReadonlyMap<number, unknown> | null, other: ReadonlyMap<number, unknown> | null) =>
  one === other || (!!one && !!other && one.size === other.size && [...one].every(([room, value]) => other.get(room) === value));

const sameLayers = (one = PLAN, other = PLAN) => one.furniture === other.furniture && one.floors === other.floors && one.dirty === other.dirty;

/** What the floors are made of, by the pattern of it. */
const PATTERNS = ['planks', 'planks-up', 'tiles'] as const;
const patternOf = ({ kind, angle }: RoomFloor): (typeof PATTERNS)[number] => (kind === 'tile' ? 'tiles' : angle === 90 ? 'planks-up' : 'planks');

/** The place of an outline on the grid of a drawing, for `transform`. */
const placeOf = ({ outline, drawing }: MapModel) => `translate(${shiftOf(outline, drawing.payload).join(' ')})`;

/**
 * Whether two draws of the floors would be alike: of the model only the shapes and their place
 * count, and what lies and stands on them, which `nextModel` keeps while it is as it was.
 */
const alike = (one: FloorProps, other: FloorProps) =>
  one.model.outline === other.model.outline &&
  placeOf(one.model) === placeOf(other.model) &&
  one.model.drawing.payload.floors === other.model.drawing.payload.floors &&
  one.model.carpet === other.model.carpet &&
  one.model.pieces === other.model.pieces &&
  one.model.dirty === other.model.dirty &&
  sameLayers(one.layers, other.layers) &&
  sameMap(one.model.hues, other.model.hues) &&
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

interface FloorsProps extends Omit<FloorProps, 'model' | 'ring' | 'layers'> {
  paths: OutlinePaths;
  hues: ReadonlyMap<number, number>;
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
        <OnFloors home={`${id}-home`}>
          <path class="map-carpet" d={carpet} style={{ '--pattern': `url(#${id}-carpet)` }} />
        </OnFloors>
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

/**
 * The lines over the way of the robot: between the rooms, the walls, and the rings, each inside its room.
 * With When cleaned (`rimmed`) the first two are dark with a light rim, so that they part any two of its colours.
 */
function Lines({ paths, place, ring, rimmed, id }: { paths: OutlinePaths; place: string; ring: ReadonlySet<number>; rimmed: boolean; id: string }) {
  const ringed = [...paths.rooms].filter(([room]) => room !== HOME && ring.has(room));
  return (
    <g class={rimmed ? 'map-rimmed' : undefined} transform={place}>
      {rimmed && paths.open !== '' && <path class="map-open rim" d={paths.open} />}
      {paths.open !== '' && <path class="map-open" d={paths.open} />}
      {rimmed && <path class="map-wall rim" d={paths.walls} />}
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
  const { drawing } = props.model;
  const { width, height } = drawing.payload;
  const floors = useAlike(props, alike, ({ model, shown, aged, layers = PLAN }) => (
    <Floors
      paths={model.paths}
      place={placeOf(model)}
      hues={model.hues}
      shown={shown}
      aged={aged}
      floors={layers.floors ? model.drawing.payload.floors : null}
      carpet={layers.floors ? model.carpet : ''}
      id={id}
    />
  ));
  const lines = useAlike(props, alike, ({ model, ring, aged, layers = PLAN }) => (
    <>
      {!aged && layers.furniture && <Furniture pieces={model.pieces} />}
      {layers.dirty && <DirtyAreas spots={model.dirty} />}
      <Lines paths={model.paths} place={placeOf(model)} ring={ring} rimmed={!!aged} id={id} />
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
