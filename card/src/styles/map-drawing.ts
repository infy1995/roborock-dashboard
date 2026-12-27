// The styles of the map that the card draws (ui/map-drawing.tsx, ui/map-moving.tsx,
// ui/furniture.tsx, ui/dirty-places.tsx) and of what lies on it, on the tokens `--rr-map-*` of styles.ts, which
// takes them in. None of them changes a map that is core's picture.

import { MOP_WIDTH } from '../map/route';

/** The least size of the robot on a phone and elsewhere, in pixels. */
export const ROBOT_MIN = { narrow: 19, wide: 24 } as const;

/** On a phone a pin of the obstacles is drawn this much smaller than the button that it is, so that it hides less of a small map. */
export const PHONE_PIN = 26 / 32;

/** `count` copies of a text all around it, `far` pixels away, for its halo. */
const around = (far: number, count: number): string[] =>
  Array.from({ length: count }, (_, at) => (at * 2 * Math.PI) / count).map((angle) => `${[Math.cos(angle), Math.sin(angle)].map((part) => `${(far * part).toFixed(1)}px`).join(' ')} 0 var(--under, transparent)`);
/** The halo of a name: copies near enough to each other that nothing shows between them, also at three pixels of the screen for one. */
const HALO = [...around(3, 16), ...around(2, 12), ...around(1, 8)].join(', ');

export const MAP_DRAWING_STYLES = `
/* Its colours carry the meaning, so forced colours leave them, and the names that lie on
   them too: those are chosen for the colours under them. */
.map-drawing, .map-robot, .map-dock, .map-task, .map-target, .map-furniture-icon, .map-dirty-icon, .map-view:has(.map-drawing) .map-room {
  forced-color-adjust: none;
}
/* A name has the colours of inksOf (map/look.ts) as --name and --under: its halo is the
   colour of the floor under it, opaque and 3 px wide, so that no plank, carpet or piece of furniture
   touches a letter. Made of shadows: a stroke under the letters (paint-order) lies over them
   in browsers before Chrome 123. */
.map-view:has(.map-drawing) .map-room {
  color: var(--name, var(--rr-map-name));
  text-shadow: ${HALO};
}
/* With When cleaned the words are read on the colours of the days, as over a picture. */
.map-view:has(.map-drawing) .map-room.aged {
  --name: #fff;
  --under: transparent;
}
.map-view:has(.map-drawing) .map-room.aged.on-light {
  --name: #0b0b0b;
}
/* The name cuts what is too long for it, but not its halo. */
.map-view:has(.map-drawing) .map-room-name {
  margin: -3px;
  padding: 3px;
}
/* The colour of a room is on its shape, as --floor: its outline has it too, so that no
   gap shows between two rooms. The lines keep their width at every size and zoom. */
.map-drawing path {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.map-drawing .map-floor {
  fill: var(--floor);
  fill-rule: evenodd;
  stroke: var(--floor-edge, var(--floor));
  stroke-width: calc(0.8px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
.map-drawing .map-marks {
  fill: var(--rr-map-marks);
}
/* What the floors are made of, the carpets and the furniture: as things in the rooms their
   lines are in cells and grow with the map. */
.map-drawing .map-pattern {
  fill: var(--pattern);
  fill-rule: evenodd;
}
.map-drawing :is(.map-planks, .map-tiles) {
  stroke: var(--rr-map-lines);
  stroke-width: 0.26;
}
.map-drawing .map-tiles {
  stroke-width: 0.18;
}
.map-drawing .map-hatch {
  stroke: var(--rr-map-carpet);
  stroke-width: 0.45;
}
.map-drawing .map-carpet {
  fill: var(--pattern);
  fill-rule: evenodd;
  stroke: var(--rr-map-carpet-edge);
  stroke-width: 0.5;
}
.map-drawing .map-piece {
  fill: var(--rr-map-piece);
  stroke: var(--rr-map-piece-edge);
  stroke-width: 0.6;
}
/* A dirty place: its area lies in the rooms and grows with the map, its edge does not. */
.map-drawing .map-dirty {
  fill: var(--rr-map-dirty);
  stroke: var(--rr-map-dirty-edge);
  stroke-width: calc(1.5px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
.map-drawing .map-open {
  --line: 1.5px;
  stroke: var(--rr-map-open);
}
.map-drawing .map-wall {
  --line: 3px;
  stroke: var(--rr-map-wall);
}
.map-drawing :is(.map-open, .map-wall) {
  stroke-width: calc((var(--line) + var(--rim, 0px)) * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
/* With When cleaned, in both themes: dark with a light rim on both sides, a line of its own
   under each, as its colours go from nearly black to nearly white. */
.map-rimmed :is(.map-open, .map-wall) {
  stroke: var(--rr-map-aged-wall);
}
.map-rimmed :is(.map-open, .map-wall).rim {
  --rim: 3px;
  stroke: var(--rr-map-aged-rim);
}
/* Half of it is cut off by the shape of its room. */
.map-drawing .map-ring {
  stroke: var(--rr-map-ring);
  stroke-width: calc(6px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
/* The trail of the mop is as wide as the mop, in cells. */
.map-drawing .map-mop {
  stroke: var(--rr-map-mop);
  stroke-width: ${MOP_WIDTH};
}
.map-drawing :is(.map-way, .map-drive) {
  --way: 1.2px;
  stroke: var(--rr-map-route);
  stroke-width: calc(var(--way) * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
.map-drawing .map-way {
  stroke-opacity: 0.45;
}
.map-drawing .map-drive {
  stroke-opacity: 0.8;
  stroke-dasharray: calc(1px * var(--unzoom, 1)) calc(3.2 * var(--way) * var(--unzoom, 1));
}
/* A light band under the dots, which are dark: only a dark theme has it, for the rooms that are grey there. */
.map-drawing .map-drive.edge {
  stroke: var(--rr-map-route-edge);
  stroke-width: calc(2 * var(--way) * var(--unzoom, 1));
  stroke-opacity: 1;
  stroke-dasharray: none;
}
:is(.narrow, .split) .map-drawing .map-open {
  --line: 1.2px;
}
:is(.narrow, .split) .map-drawing .map-wall {
  --line: 2.1px;
}
:is(.narrow, .split) .map-rimmed .rim:is(.map-open, .map-wall) {
  --rim: 2.4px;
}
:is(.narrow, .split) .map-drawing .map-ring {
  stroke-width: calc(4px * var(--unzoom, 1));
}
:is(.narrow, .split) .map-drawing :is(.map-way, .map-drive) {
  --way: 0.9px;
}
/* The zones of a clean, as those that the user draws (.map-zone). */
.map-task {
  position: absolute;
  left: var(--img-left, 0%);
  top: var(--img-top, 0%);
  width: var(--img-width, 100%);
  height: var(--img-height, 100%);
  pointer-events: none;
}
.map-task path {
  fill: color-mix(in srgb, var(--primary-color) 22%, transparent);
  stroke: var(--primary-color);
  stroke-width: calc(3px * var(--unzoom, 1));
  stroke-dasharray: calc(9px * var(--unzoom, 1)) calc(6px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
/* The icons of the furniture and of the dirty places and the pin of a target: a tap goes through them. */
.map-spot:is(.map-furniture-icon, .map-dirty-icon, .map-target) {
  overflow: visible;
  pointer-events: none;
}
.map-furniture-icon path {
  fill: var(--rr-map-icon);
}
/* In a room that is grey, and outside every room: as the name of a grey room. */
.map-furniture-icon.off path {
  fill: var(--rr-map-off-name);
}
/* On the map and in the legend: brown and white, so that one of them stands out on any floor. */
.dirty-disc {
  fill: var(--rr-map-dirty-sign);
  stroke: #fff;
  stroke-width: 2;
}
.dirty-glyph {
  fill: #fff;
}
/* Its tip is the spot, as that of a pin. */
.map-spot.map-target {
  --spot-y: 100%;
  width: var(--pin);
  /* Over the names. */
  z-index: 1;
}
.map-target path {
  fill: var(--primary-color);
  stroke: #fff;
  stroke-width: 1.5;
  stroke-linejoin: round;
  paint-order: stroke;
}
.map-target circle {
  fill: #fff;
}
/* Where a carpet is not treated as one (ui/map-limits.tsx): of no colour, as nothing is forbidden there. */
.limit.no_carpet > .limit-line {
  fill: var(--rr-map-piece);
  stroke: var(--rr-map-no-carpet);
}
.limit-disc.no_carpet {
  fill: var(--rr-map-no-carpet-sign);
}
path.limit-cross {
  stroke: #fff;
  stroke-width: 1.25;
}
path.limit-cross.gap {
  stroke: var(--rr-map-no-carpet-sign);
  stroke-width: 3.5;
}
/* The zones and walls in colours for these floors. */
.map-view:has(.map-drawing) .limit > .limit-edge {
  stroke: var(--rr-map-open);
  stroke-opacity: 1;
}
.map-view:has(.map-drawing) .limit:is(.no_go, .walls) > .limit-line {
  stroke: var(--rr-map-no-go);
}
.map-view:has(.map-drawing) .limit.no_mop > .limit-line {
  stroke: var(--rr-map-no-mop);
}
/* A threshold: a ladder across its doorway. */
.limit-sill {
  fill: var(--rr-map-sill);
  stroke: var(--rr-map-sill-edge);
}
path.limit-rungs {
  stroke: var(--rr-map-sill-edge);
  stroke-linecap: butt;
}
/* The robot and the dock: as large as they are (--across, of the width of the picture),
   but on the screen never under --least. They lie in .map-over, and a place is that of
   .map-spot. */
.map-robot, .map-dock {
  position: absolute;
  left: calc(var(--img-left, 0%) + var(--img-width, 100%) * var(--x));
  top: calc(var(--img-top, 0%) + var(--img-height, 100%) * var(--y));
  width: max(calc(var(--least) * var(--unzoom, 1)), calc(var(--img-width, 100%) * var(--across)));
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  overflow: visible;
  pointer-events: none;
}
.map-dock {
  --least: ${ROBOT_MIN.wide}px;
}
:is(.narrow, .split) .map-dock {
  --least: ${ROBOT_MIN.narrow}px;
}
:is(.map-robot, .map-dock) :is(circle, rect) {
  vector-effect: non-scaling-stroke;
}
/* Over the pins; the one with the focus is over it. */
.map-robot {
  z-index: 99999;
}
.dock-tower {
  fill: var(--rr-map-dock);
}
.dock-ramp {
  fill: var(--rr-map-ramp);
}
.dock-bolt {
  fill: #fff;
}
.map-dock rect {
  stroke: #fff;
  stroke-width: calc(1.5px * var(--unzoom, 1));
}
/* Rings around the body, which lies over their inner half: 5 px and 1.6 px wide. */
.robot-halo {
  fill: none;
  stroke: var(--rr-map-halo);
  stroke-width: calc(10px * var(--unzoom, 1));
}
.robot-rim {
  fill: none;
  stroke: #fff;
  stroke-width: calc(3.2px * var(--unzoom, 1));
}
.robot-body {
  fill: #fff;
  stroke: #0b0b0b;
  stroke-width: calc(2px * var(--unzoom, 1));
}
.robot-bumper {
  fill: none;
  stroke: var(--rr-map-bumper);
  stroke-width: 0.3;
  stroke-linecap: round;
}
.robot-turret {
  fill: #37474f;
}
`;
