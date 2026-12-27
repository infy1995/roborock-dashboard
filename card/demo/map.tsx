// The demo page of the map that the card draws itself (map.html): the drawing with the
// robot, the dock and today's layers over it, on the made-up house of the recordings. The
// boards now-map-* of docs/design/card/ are made of this page. Not part of the card bundle.
import { render } from 'preact';
import { CELL_MM, cellOf, decodeDrawing, KIND, type Drawing } from '../src/data/map-drawing';
import { cellsOf } from '../src/data/map-rooms';
import type { LivePayload, MapDrawingPayload, MapLimits } from '../src/data/types';
import { ageStep, type RoomAge } from '../src/format/room-age';
import { createTranslator } from '../src/i18n';
import { huesOf } from '../src/map/look';
import { boxOf, outlineOf, type Outline } from '../src/map/outline';
import { roomAtRobot } from '../src/map/places';
import { MAP_DRAWING_STYLES, ROBOT_MIN } from '../src/styles/map-drawing';
import { STYLES } from '../src/styles/styles';
import { MapFloor, type ShownAge } from '../src/ui/map-drawing';
import { LimitsLayer } from '../src/ui/map-limits';
import { MapDock, MapRobot, MapRoute } from '../src/ui/map-moving';
import type { OverlayPlace } from '../src/ui/map-picture';
import { ObstaclePins, pinWidth, shownPins } from '../src/ui/obstacles';
import { RoomLayer, type RoomChoice } from '../src/ui/room-choice';
import { INSET } from '../src/ui/zoom';
import { loadScenario } from './scenarios';

const STATES = ['rest', 'choose', 'clean', 'limits', 'no-rooms', 'aged'] as const;
type State = (typeof STATES)[number];
type Theme = 'dark' | 'light';

const THEMES: Record<Theme, string> = {
  dark: '--primary-color:#03a9f4;--primary-text-color:#e1e1e1;--card-background-color:#1c1c1c',
  light: '--primary-color:#03a9f4;--primary-text-color:#212121;--card-background-color:#ffffff',
};

/** What Now does with today's layers over the drawing is not built yet: here as the boards want it. */
const LAYERS = `
.surface { box-sizing: border-box; padding: 16px; border-radius: 12px; background: var(--card-background-color); color: var(--primary-text-color); font-family: Roboto, system-ui, sans-serif; }
.surface .map-frame { margin: 0; }
:host { --wet: 60%; }
:host([dark]) { --wet: 40%; }
.map-room { color: var(--name); text-shadow: none; -webkit-text-stroke: 3.5px var(--under); paint-order: stroke fill; }
.map-room-check { -webkit-text-stroke: 0; }
.limit > .limit-edge { stroke: var(--rr-map-open); stroke-opacity: 1; }
.limit > .limit-line { stroke: var(--rr-map-no-go); }
.limit.no_mop > .limit-line { stroke: var(--rr-map-no-mop); }
`;

/** Below this width the card has its phone form, with smaller names, pins and robot. */
const NARROW = 480;

/** Ages in days, by the size of the rooms; null where it is not known. */
const DAYS = [9, 3, 5, null, 0, 7];

const t = createTranslator('en');
const scenario = loadScenario('obstacles', new Date());
const frame = scenario.frame(0);
const live = frame.event({ type: 'roborock_dashboard/subscribe_live', entity_id: scenario.vacuum }) as LivePayload;
const payload = frame.reply({ type: 'roborock_dashboard/map_drawing', entity_id: scenario.vacuum }) as MapDrawingPayload;
const house = (await decodeDrawing(payload))!;
const outline = outlineOf(house);
const cells = cellsOf(house.grid!);
const bySize = [...cells.keys()].sort((one, other) => cells.get(other)! - cells.get(one)!);
const chosen = [17, 19];

/** The way of a clean of two rooms, the second one half done, in cells: from the dock through their doors, in lanes 30 cm apart. */
function cleanOf(drawing: Drawing, plan: Outline): Drawing {
  const { width, left, top, height, dock } = drawing.payload;
  const points: [number, number][] = [cellOf(drawing.payload, dock!.x, dock!.y)];
  const flags = [8];
  const go = (x: number, y: number, flag: number) => {
    points.push([x, y]);
    flags.push(flag);
  };
  const doors = plan.open.map((line) => {
    const [from, to] = [line[0], line[line.length - 1]];
    return [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const;
  });
  chosen.forEach((room, index) => {
    const inside = [...drawing.rooms.keys()].filter((at) => drawing.rooms[at] === room);
    const [xs, ys] = [inside.map((at) => at % width), inside.map((at) => Math.floor(at / width))];
    const [x0, x1] = [Math.min(...xs) + 4, Math.max(...xs) - 3];
    const [y0, y1] = [Math.min(...ys) + 4, Math.max(...ys) - 3];
    const door = doors.filter(([x, y]) => x > x0 && x < x1 && y > y0).sort((one, other) => one[1] - other[1])[0];
    const hall = door[1] + 8;
    go(points.at(-1)![0], hall, 8);
    go(door[0], hall, 8);
    go(door[0], y1, 8);
    go(x0, y1, 1);
    const end = index === 0 ? x1 : (x0 + x1) / 2;
    for (let x = x0, up = true; x <= end; x += 6, up = !up) {
      go(x, up ? y1 : y0, 1);
      go(x, up ? y0 : y1, 1);
    }
    if (index === 0) {
      go(points.at(-1)![0], y1, 8);
      go(door[0], y1, 8);
      go(door[0], hall, 8);
    }
  });
  const mm = points.map(([x, y]) => [Math.round((x + left) * CELL_MM), Math.round((top + height - y) * CELL_MM)] as const);
  const [[beforeX, beforeY], [x, y]] = mm.slice(-2);
  const angle = (Math.atan2(y - beforeY, x - beforeX) * 180) / Math.PI;
  return {
    ...drawing,
    payload: { ...drawing.payload, robot: { x, y, angle } },
    route: Int32Array.from(mm.flat()),
    flags: Uint8Array.from(flags),
  };
}

/** The same house as a vacuum tells it that has made no rooms yet. */
const withoutRooms = (drawing: Drawing): Drawing => ({
  ...drawing,
  payload: { ...drawing.payload, map_rooms_version: null },
  kinds: drawing.kinds.map((kind) => (kind === KIND.floor ? KIND.inside : kind)),
  rooms: new Uint8Array(drawing.rooms.length),
  grid: null,
});

/** The zones and walls in fractions of the map, as the live payload has them. */
function limitsOf(drawing: Drawing): MapLimits | null {
  const { limits, width, height } = drawing.payload;
  const place = (shapes: MapLimits['no_go']) =>
    shapes?.map((shape) => shape.map(([x, y]) => cellOf(drawing.payload, x, y)).map(([x, y]) => [x / width, y / height])) as MapLimits['no_go'];
  return limits && { no_go: place(limits.no_go), no_mop: place(limits.no_mop), walls: place(limits.walls) as MapLimits['walls'] };
}

function Home({ state, width, surface }: { state: State; width: number; surface: HTMLElement }) {
  const cleaning = state === 'clean';
  const drawing = state === 'no-rooms' ? withoutRooms(house) : cleaning ? cleanOf(house, outline) : { ...house, route: null, flags: null, payload: { ...house.payload, robot: house.payload.dock } };
  const shapes = state === 'no-rooms' ? outlineOf(drawing) : outline;
  const hues = huesOf(shapes, cells, new Map());
  const some = state === 'choose' || cleaning ? new Set(chosen) : null;
  const here = cleaning ? roomAtRobot(drawing) : null;
  const ring = new Set(state === 'choose' ? chosen : here === null ? [] : [here]);
  const ages = state === 'aged' ? new Map(bySize.map((room, index): [number, RoomAge | null] => {
    const days = DAYS[index % DAYS.length];
    return [room, days === null ? null : { days, never: false }];
  })) : null;
  const aged = ages && new Map([...ages].map(([room, age]): [number, ShownAge] => [room, age ? ageStep(age.days) : 'none']));
  const { width: across, height: down } = drawing.payload;
  const box = boxOf(drawing.kinds, across, down);
  const [boxWidth, boxHeight] = [box.x1 - box.x0, box.y1 - box.y0];
  const whole = { width: width * INSET, height: (width * INSET * boxHeight) / boxWidth };
  const part = (from: number, of: number) => `${(from / of) * 100}%`;
  const all = { x0: box.x0 / across, y0: box.y0 / down, x1: box.x1 / across, y1: box.y1 / down };
  const place: OverlayPlace = {
    natural: { width: across * 4, height: down * 4 },
    shown: { width: (whole.width * across) / boxWidth, height: (whole.height * down) / boxHeight },
    whole,
    scale: 1,
    view: all,
    wholeView: all,
    seen: () => true,
    taken: [],
    // Asked for the form of the card and the font of the names.
    frame: surface,
  };
  const choice = { grid: drawing.grid, names: live.rooms, chosen: state === 'choose' ? chosen : [], toggle: () => {} } as unknown as RoomChoice;
  const obstacles = state === 'choose' || state === 'aged' ? null : live.obstacles;
  const limits = state === 'limits' ? limitsOf(drawing) : null;
  const inks = [...hues].map(([room, hue]) => {
    const off = some !== null && !some.has(room);
    const floor = `var(--rr-map-floor-${hue})`;
    return `.map-room[data-room="${room}"] { --name: var(--rr-map-${off ? 'off-name' : 'name'}); --under: ${off ? 'var(--rr-map-off)' : cleaning ? `color-mix(in srgb, #fff var(--wet), ${floor})` : floor}; }`;
  });
  return (
    <div class="map-frame">
      <style>{aged ? '.map-room { --name: #fff; --under: transparent; } .map-room.on-light { --name: #0b0b0b; }' : inks.join('\n')}</style>
      <div class="map-view" style={{ '--map-w': String(boxWidth), '--map-h': String(boxHeight), '--map-max-height': 'none', '--img-width': part(across, boxWidth), '--img-height': part(down, boxHeight), '--img-left': part(-box.x0, boxWidth), '--img-top': part(-box.y0, boxHeight) }}>
        <div class="map-zoom">
          <div class="map-clip">
            <MapFloor drawing={drawing} outline={shapes} hues={hues} shown={some} ring={ring} aged={aged} label={t('map.alt', { name: 'Downstairs' })}>
              {cleaning && <MapRoute drawing={drawing} cleaning />}
            </MapFloor>
          </div>
          <div class="map-over">
            {limits && <LimitsLayer limits={limits} place={place} />}
            <RoomLayer
              choice={choice}
              place={place}
              disabled={false}
              mode={state === 'choose' ? 'order' : 'read'}
              numbers={new Map(chosen.map((room, index) => [room, index + 1]))}
              ages={ages}
              today={ages ? '2026-12-27' : ''}
              pins={shownPins(obstacles, place, false).pins}
              pin={pinWidth(place.whole)}
              t={t}
            />
            <MapDock drawing={drawing} />
            <ObstaclePins obstacles={obstacles} place={place} preview={false} onOpen={() => {}} logged={{ current: null }} focused={{ current: null }} t={t} />
            <MapRobot drawing={drawing} cleaning={cleaning} min={width < NARROW ? ROBOT_MIN.narrow : ROBOT_MIN.wide} />
          </div>
        </div>
      </div>
    </div>
  );
}

const query = new URLSearchParams(location.search);
const state = STATES.find((one) => one === query.get('state')) ?? 'rest';
const theme = query.get('theme') ?? 'dark';
const width = Number(query.get('width')) || 350;

/** A host of its own, as the card is one: its styles are those of the card. */
function mount(shown: Theme): void {
  const host = document.createElement('div');
  host.toggleAttribute('dark', shown === 'dark');
  host.setAttribute('style', THEMES[shown]);
  host.dataset.theme = shown;
  document.body.append(host);
  const styles = document.createElement('style');
  styles.textContent = STYLES + MAP_DRAWING_STYLES + LAYERS;
  const surface = document.createElement('div');
  surface.className = width < NARROW ? 'surface narrow' : 'surface';
  surface.style.width = `${width + 32}px`;
  host.attachShadow({ mode: 'open' }).append(styles, surface);
  render(<Home state={state} width={width} surface={surface} />, surface);
}
for (const shown of ['dark', 'light'] as const) {
  if (theme === shown || theme === 'both') {
    mount(shown);
  }
}
