// What moves on the map that the card draws: the way of the robot, inside the drawing
// (`MapFloor`), and what its job is for, the robot and its dock, each a drawing of its own
// over it. None of them is told to a screen reader, and none takes a tap.
import { useContext } from 'preact/hooks';
import { cellOf, type Drawing } from '../data/map-drawing';
import type { MapPose } from '../data/types';
import { areaPath } from '../map/extras';
import type { MapModel } from '../map/model';
import { DOCK, ROBOT_RADIUS } from '../map/places';
import { ICONS } from './icons';
import { MapHome, OnFloors } from './map-drawing';
import { spotStyle } from './map-picture';

/**
 * The way of the robot, for the inside of `MapFloor`: where it mopped, where it cleaned and
 * where it only drove. The mop leaves its trail on the floors only. Nothing of a map that
 * is held (the vacuum is on patrol).
 */
export function MapRoute({ model: { drawing, way } }: { model: MapModel }) {
  const home = useContext(MapHome);
  if (drawing.payload.held) {
    return null;
  }
  return (
    <>
      {way.mop !== '' && (
        <OnFloors home={home}>
          <path class="map-mop" d={way.mop} />
        </OnFloors>
      )}
      {way.full !== '' && <path class="map-way" d={way.full} />}
      {way.dots !== '' && (
        <>
          <path class="map-drive edge" d={way.dots} />
          <path class="map-drive" d={way.dots} />
        </>
      )}
    </>
  );
}

/**
 * What the job of the robot is for: the zones of the clean, dashed as those that the user
 * draws, and a pin, as wide as the buttons of those of the obstacles (`pin`, in pixels), so on a phone larger than these, on the place that
 * it was sent to, blue with a white eye. The map tells them only while that job runs.
 */
export function MapTask({ drawing: { payload }, pin }: { drawing: Drawing; pin: number }) {
  const { task_zones: zones, target, width, height, held } = payload;
  if (held) {
    return null;
  }
  const [x, y] = target ? cellOf(payload, target[0], target[1]) : [0, 0];
  return (
    <>
      {zones && zones.length > 0 && (
        <svg class="map-task" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {zones.map((zone, index) => (
            <path key={index} d={areaPath(payload, zone)} />
          ))}
        </svg>
      )}
      {target && (
        <svg class="map-spot map-target" style={{ ...spotStyle(x / width, y / height), '--pin': `${pin}px` }} viewBox="4 1 16 21" aria-hidden="true">
          <path d={ICONS.target} />
          <circle cx="12" cy="9" r="3" />
        </svg>
      )}
    </>
  );
}

/** The place of a pose and the size of the robot, for the stylesheet: in fractions of the map, as `spotStyle`. */
function poseStyle({ payload }: Drawing, { x, y }: MapPose): Record<string, string> {
  const [across, down] = cellOf(payload, x, y);
  return {
    '--x': String(across / payload.width),
    '--y': String(down / payload.height),
    '--across': String((2 * ROBOT_RADIUS) / payload.width),
  };
}

/** The size of the bolt on the dock, by half of the robot. */
const BOLT = 0.96;
const round = (value: number) => Math.round(value * 1000) / 1000;

/** The turn of a pose: the robot counts against the clock from the right, a drawing with it. */
const turnOf = (angle: number) => `rotate(${-angle})`;

/** The dock from above: its tower with a bolt, which stays upright, and its ramp, under a robot that stands on it and under the pins; also on the map of before a patrol. */
export function MapDock({ drawing }: { drawing: Drawing }) {
  const { dock } = drawing.payload;
  if (!dock) {
    return null;
  }
  const angle = dock.angle ?? 0;
  const { tower, ramp } = DOCK;
  // The middle of the tower that a robot on the ramp leaves free.
  const far = (tower.x - 1) / 2;
  const [x, y] = [Math.cos, Math.sin].map((part) => far * part((-angle * Math.PI) / 180));
  return (
    <svg class="map-dock" style={poseStyle(drawing, dock)} viewBox="-1 -1 2 2" aria-hidden="true">
      <g transform={turnOf(angle)}>
        <rect class="dock-ramp" {...ramp} rx=".2" />
        <rect class="dock-tower" {...tower} rx=".3" />
      </g>
      <path class="dock-bolt" transform={`translate(${round(x - BOLT / 2)} ${round(y - BOLT / 2)}) scale(${BOLT / 24})`} d={ICONS.bolt} />
    </svg>
  );
}

/**
 * The robot, over everything else on the map: 35 cm wide, but never under `min` pixels, with
 * its bumper ahead where its heading is known, and a halo during a clean.
 */
export function MapRobot({ drawing, cleaning, min }: { drawing: Drawing; cleaning: boolean; min: 19 | 24 }) {
  const { robot, held } = drawing.payload;
  if (!robot || held) {
    return null;
  }
  const { angle } = robot;
  return (
    <svg class="map-robot" style={{ ...poseStyle(drawing, robot), '--least': `${min}px` }} viewBox="-1 -1 2 2" aria-hidden="true">
      {cleaning && <circle class="robot-halo" r="1" />}
      <circle class="robot-rim" r="1" />
      <circle class="robot-body" r="1" />
      {angle === null ? (
        <circle class="robot-turret" r=".3" />
      ) : (
        <g transform={turnOf(angle)}>
          <path class="robot-bumper" d="M.36-.62A.74 .74 0 0 1 .36 .62" />
          <circle class="robot-turret" cx="-.1" r=".3" />
        </g>
      )}
    </svg>
  );
}
