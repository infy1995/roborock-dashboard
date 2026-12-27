// What moves on the map that the card draws: the way of the robot, inside the drawing
// (`MapFloor`), and the robot and its dock, each a drawing of its own over it. None of
// them is told to a screen reader, and none takes a tap.
import { useContext, useMemo } from 'preact/hooks';
import { cellOf, type Drawing } from '../data/map-drawing';
import type { MapPose } from '../data/types';
import { dockPlate, ROBOT_RADIUS } from '../map/places';
import { routeOf } from '../map/route';
import { MapHome } from './map-drawing';

/**
 * The way of the robot, for the inside of `MapFloor`: where it mopped, where it cleaned and
 * where it only drove, and during a clean its last 3 m. The mop leaves its trail on the
 * floors only. Nothing of a map that is held (the vacuum is on patrol).
 */
export function MapRoute({ drawing, cleaning }: { drawing: Drawing; cleaning: boolean }) {
  const home = useContext(MapHome);
  const { left, top, height, held } = drawing.payload;
  const { route, flags } = drawing;
  const way = useMemo(() => routeOf(drawing), [route, flags, left, top, height]);
  if (held) {
    return null;
  }
  return (
    <>
      {way.mop !== '' && (
        <g clip-path={home && `url(#${home})`}>
          <path class="map-mop" d={way.mop} />
        </g>
      )}
      {way.full !== '' && <path class="map-way" d={way.full} />}
      {way.dots !== '' && <path class="map-drive" d={way.dots} />}
      {cleaning && way.tail !== '' && <path class="map-tail" d={way.tail} />}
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

/** The turn of a pose: the robot counts against the clock from the right, a drawing with it. */
const turnOf = (angle: number) => `rotate(${-angle})`;

/** The dock: its plate, behind a robot that stands on it, under the pins. */
export function MapDock({ drawing }: { drawing: Drawing }) {
  const { dock, held } = drawing.payload;
  if (!dock || held) {
    return null;
  }
  return (
    <svg class="map-dock" style={poseStyle(drawing, dock)} viewBox="-1 -1 2 2" aria-hidden="true">
      <rect {...dockPlate(1)} rx=".3" transform={turnOf(dock.angle ?? 0)} />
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
