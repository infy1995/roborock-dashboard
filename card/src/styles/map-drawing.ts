// The styles of the map that the card draws (ui/map-drawing.tsx, ui/map-moving.tsx), on
// the tokens `--rr-map-*` of styles.ts. Apart from it as long as only the demo's page of
// the map uses them.

/** The least size of the robot on a phone and elsewhere, in pixels. */
export const ROBOT_MIN = { narrow: 19, wide: 24 } as const;

export const MAP_DRAWING_STYLES = `
/* Its colours carry the meaning, so forced colours leave them, and the names that lie on
   them too: those are chosen for the colours under them. */
.map-drawing, .map-robot, .map-dock, .map-view:has(.map-drawing) .map-room {
  forced-color-adjust: none;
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
.map-drawing .map-open {
  stroke: var(--rr-map-open);
  stroke-width: calc(1.5px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
.map-drawing .map-wall {
  stroke: var(--rr-map-wall);
  stroke-width: calc(3px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
/* Half of it is cut off by the shape of its room. */
.map-drawing .map-ring {
  stroke: var(--rr-map-ring);
  stroke-width: calc(6px * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
/* The trail of the mop is as wide as the mop: 32 cm, in cells. */
.map-drawing .map-mop {
  stroke: var(--rr-map-mop);
  stroke-width: 6.4;
}
.map-drawing :is(.map-way, .map-drive, .map-tail) {
  --way: 1.2px;
  stroke: var(--rr-map-route);
  stroke-width: calc(var(--way) * var(--unzoom, 1));
  vector-effect: non-scaling-stroke;
}
.map-drawing .map-way {
  stroke-opacity: 0.2;
}
.map-drawing .map-drive {
  stroke-opacity: 0.45;
  stroke-dasharray: calc(1px * var(--unzoom, 1)) calc(3.2 * var(--way) * var(--unzoom, 1));
}
.map-drawing .map-tail {
  stroke-width: calc((var(--way) + 1.2px) * var(--unzoom, 1));
}
:is(.narrow, .split) .map-drawing .map-open {
  stroke-width: calc(1.2px * var(--unzoom, 1));
}
:is(.narrow, .split) .map-drawing .map-wall {
  stroke-width: calc(2.1px * var(--unzoom, 1));
}
:is(.narrow, .split) .map-drawing .map-ring {
  stroke-width: calc(4px * var(--unzoom, 1));
}
:is(.narrow, .split) .map-drawing :is(.map-way, .map-drive, .map-tail) {
  --way: 0.9px;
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
.map-dock rect {
  fill: var(--rr-map-dock);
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
/* Its line grows with the robot. */
.map-robot .robot-turret {
  fill: none;
  stroke: #5b666d;
  stroke-width: 0.13;
  vector-effect: none;
}
`;
