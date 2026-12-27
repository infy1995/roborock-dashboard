// The demo page of the map that the card draws itself (map.html): the drawing with the
// robot, the dock and today's layers over it, on the made-up house of the recordings. The
// boards now-map-* and history-map-* of docs/design/card/ are made of this page. Not part of the card bundle.
import { render } from 'preact';
import { CELL_MM, cellOf, decodeDrawing, KIND, type Drawing } from '../src/data/map-drawing';
import { cellsOf } from '../src/data/map-rooms';
import { useRef } from 'preact/hooks';
import type { DashboardData } from '../src/card/panels';
import { newCardMemory } from '../src/card/shell';
import type { Hass } from '../src/data/hass';
import { PhotoChanges } from '../src/data/photo-changes';
import { useRecordDrawing } from '../src/data/record-drawing';
import type { HistoryPayload, LivePayload, MapDrawingPayload, PastMapPayload, RecordPayload } from '../src/data/types';
import { ageStep, type RoomAge } from '../src/format/room-age';
import { createTranslator } from '../src/i18n';
import { nextModel } from '../src/map/model';
import { outlineOf, type Outline } from '../src/map/outline';
import { roomAtRobot } from '../src/map/places';
import { PastMap } from '../src/panels/history/past-map';
import { STYLES } from '../src/styles/styles';
import { clearAreas, robotMin, UnderNames } from '../src/ui/drawn-map';
import { DirtyLegend, rowsOf } from '../src/ui/dirty-places';
import { EVERYTHING, MapFloor, PLAN, type ShownAge } from '../src/ui/map-drawing';
import { MapLayers } from '../src/ui/map-layers';
import { LimitsLegend } from '../src/ui/map-limits';
import { MapDock, MapRobot, MapRoute } from '../src/ui/map-moving';
import type { Area, OverlayPlace } from '../src/ui/map-picture';
import { ObstaclePins, pinWidth, shownPins } from '../src/ui/obstacles';
import { RoomLayer, type RoomChoice } from '../src/ui/room-choice';
import { INSET } from '../src/ui/zoom';
import { loadScenario } from './scenarios';

const STATES = ['rest', 'choose', 'clean', 'zones', 'target', 'limits', 'no-rooms', 'aged', 'dirty', 'menu', 'history'] as const;
type State = (typeof STATES)[number];
type Theme = 'dark' | 'light';

const THEMES: Record<Theme, string> = {
  dark: '--primary-color:#03a9f4;--primary-text-color:#e1e1e1;--card-background-color:#1c1c1c',
  light: '--primary-color:#03a9f4;--primary-text-color:#212121;--card-background-color:#ffffff',
};

/** What the frame of the map stands in. */
const LAYERS = `
.surface { box-sizing: border-box; padding: 16px; border-radius: 12px; background: var(--card-background-color); color: var(--primary-text-color); font-family: Roboto, system-ui, sans-serif; }
.surface .map-frame { margin: 0; }
/* As high as the map is, whatever the window. */
.surface .map-frame, .surface .map-view { --map-max-height: 40rem !important; }
`;

/** Below this width the card has its phone form, with smaller names, pins and robot. */
const NARROW = 480;

/** Ages in days, by the size of the rooms; null where it is not known. */
const DAYS = [9, 3, 5, null, 0, 7];

const t = createTranslator('en');
/** The menu of the layers, as on a map that has all of them. */
const rows = (['names', 'obstacles', 'furniture', 'floors', 'dirty', 'cleaned', 'limits'] as const).map((key) => ({
  key,
  label: t(`map.layer_${key}`),
  on: key !== 'cleaned' && key !== 'limits',
  set: () => {},
}));
const scenario = loadScenario('obstacles', new Date());
const frame = scenario.frame(0);
const live = frame.event({ type: 'roborock_dashboard/subscribe_live', entity_id: scenario.vacuum }) as LivePayload;
const payload = frame.reply({ type: 'roborock_dashboard/map_drawing', entity_id: scenario.vacuum }) as MapDrawingPayload;
/** The house without the dirty places, which only the state of them shows. */
const house = (await decodeDrawing({ ...payload, dirty: null }))!;
const outline = outlineOf(house);
const cells = cellsOf(house.grid!);
const bySize = [...cells.keys()].sort((one, other) => cells.get(other)! - cells.get(one)!);
const chosen = [17, 19];

/** The middles of the open doors, in cells. */
const doorsOf = (plan: Outline) =>
  plan.open.map((line) => {
    const [from, to] = [line[0], line[line.length - 1]];
    return [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const;
  });

/** The robot at the end of a way that begins at the dock; `points` are the places after it in cells, each with the flag of the way to it. */
function onWay(drawing: Drawing, points: readonly (readonly [number, number, number])[]): Drawing {
  const { left, top, height, dock } = drawing.payload;
  const mm = [[dock!.x, dock!.y] as const, ...points.map(([x, y]) => [Math.round((x + left) * CELL_MM), Math.round((top + height - y) * CELL_MM)] as const)];
  const [[beforeX, beforeY], [x, y]] = mm.slice(-2);
  const angle = (Math.atan2(y - beforeY, x - beforeX) * 180) / Math.PI;
  return {
    ...drawing,
    payload: { ...drawing.payload, robot: { x, y, angle } },
    route: Int32Array.from(mm.flat()),
    flags: Uint8Array.from([8, ...points.map(([, , flag]) => flag)]),
  };
}

/** The way of a clean of two rooms, the second one half done: from the dock through their doors, in lanes 30 cm apart. */
function cleanOf(drawing: Drawing, plan: Outline): Drawing {
  const { width, dock } = drawing.payload;
  const points: [number, number, number][] = [];
  const go = (x: number, y: number, flag: number) => points.push([x, y, flag]);
  const doors = doorsOf(plan);
  chosen.forEach((room, index) => {
    const inside = [...drawing.rooms.keys()].filter((at) => drawing.rooms[at] === room);
    const [xs, ys] = [inside.map((at) => at % width), inside.map((at) => Math.floor(at / width))];
    const [x0, x1] = [Math.min(...xs) + 4, Math.max(...xs) - 3];
    const [y0, y1] = [Math.min(...ys) + 4, Math.max(...ys) - 3];
    const door = doors.filter(([x, y]) => x > x0 && x < x1 && y > y0).sort((one, other) => one[1] - other[1])[0];
    const hall = door[1] + 8;
    go(points.at(-1)?.[0] ?? cellOf(drawing.payload, dock!.x, dock!.y)[0], hall, 8);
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
  return onWay(drawing, points);
}

/** A box in cells as the integration tells a zone: its corners in mm. */
const zoneOf = ({ left, top, height }: MapDrawingPayload, x0: number, y0: number, x1: number, y1: number) =>
  [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [(x + left) * CELL_MM, (top + height - y) * CELL_MM]);

/** A clean of two zones, the first one half done. */
function zonesOf(drawing: Drawing, plan: Outline): Drawing {
  const { payload } = drawing;
  // The first door of the upper row.
  const door = doorsOf(plan).sort((one, other) => one[1] - other[1] || one[0] - other[0])[0];
  const points: [number, number, number][] = [[door[0], door[1] + 6, 8], [door[0], 44, 8], [28, 44, 8]];
  for (let x = 28, up = true; x <= 46; x += 6, up = !up) {
    points.push([x, up ? 44 : 18, 1], [x, up ? 18 : 44, 1]);
  }
  return onWay({ ...drawing, payload: { ...payload, task_zones: [zoneOf(payload, 25, 14, 62, 47), zoneOf(payload, 118, 16, 146, 40)] } }, points);
}

/** On the way to a place in another room. */
function sentOf(drawing: Drawing): Drawing {
  const { payload } = drawing;
  const [x, y] = cellOf(payload, payload.dock!.x, payload.dock!.y);
  return onWay({ ...drawing, payload: { ...payload, target: zoneOf(payload, 146, 44, 0, 0)[0] } }, [[x, y + 2, 8], [x + 40, y + 2, 8], [x + 70, y + 1, 8]]);
}

/** The same house as a vacuum tells it that has made no rooms yet. */
const withoutRooms = (drawing: Drawing): Drawing => ({
  ...drawing,
  payload: { ...drawing.payload, map_rooms_version: null },
  kinds: drawing.kinds.map((kind) => (kind === KIND.floor ? KIND.inside : kind)),
  rooms: new Uint8Array(drawing.rooms.length),
  route: null,
  flags: null,
  grid: null,
});

/** With a zone without carpets and a threshold in the first door, which the made-up house has not. */
function withNoCarpet(drawing: Drawing, plan: Outline): Drawing {
  const { payload } = drawing;
  const [x, y] = doorsOf(plan)[0];
  const more = { no_carpet: [zoneOf(payload, 126, 101, 146, 118)], thresholds: [zoneOf(payload, x - 4, y - 1.5, x + 4, y + 1.5)] };
  return { ...drawing, payload: { ...payload, limits: payload.limits && { ...payload.limits, ...more } } };
}

/** The robot on its dock, with no way to draw. */
const atRest = (drawing: Drawing): Drawing => ({ ...drawing, route: null, flags: null, payload: { ...drawing.payload, robot: drawing.payload.dock } });

function Home({ state, width, surface }: { state: State; width: number; surface: HTMLElement }) {
  const isDirty = state === 'dirty' || state === 'menu';
  const layers = isDirty ? EVERYTHING : PLAN;
  const cleaning = state === 'clean' || state === 'zones' || state === 'dirty';
  const moving = { clean: cleanOf, dirty: cleanOf, zones: zonesOf, target: sentOf, limits: (drawing: Drawing, plan: Outline) => withNoCarpet(atRest(drawing), plan) }[state as string];
  const plain = state === 'no-rooms' ? withoutRooms(house) : moving ? moving(house, outline) : atRest(house);
  const drawing = isDirty ? { ...plain, payload: { ...plain.payload, dirty: payload.dirty } } : plain;
  const model = nextModel(null, drawing);
  const some = state === 'choose' || state === 'clean' || state === 'dirty' ? new Set(chosen) : null;
  const here = state === 'clean' || state === 'dirty' ? roomAtRobot(drawing) : null;
  const ring = new Set(state === 'choose' ? chosen : here === null ? [] : [here]);
  const ages = state === 'aged' ? new Map(bySize.map((room, index): [number, RoomAge | null] => {
    const days = DAYS[index % DAYS.length];
    return [room, days === null ? null : { days, never: false }];
  })) : null;
  const aged = ages && new Map([...ages].map(([room, age]): [number, ShownAge] => [room, age ? ageStep(age.days) : 'none']));
  const { width: across, height: down } = drawing.payload;
  const { box } = model;
  const [boxWidth, boxHeight] = [box.x1 - box.x0, box.y1 - box.y0];
  const whole = { width: width * INSET, height: (width * INSET * boxHeight) / boxWidth };
  const part = (from: number, of: number) => `${(from / of) * 100}%`;
  const all = { x0: box.x0 / across, y0: box.y0 / down, x1: box.x1 / across, y1: box.y1 / down };
  const place: OverlayPlace = {
    natural: { width: across * 4, height: down * 4 },
    shown: { width: (whole.width * across) / boxWidth, height: (whole.height * down) / boxHeight },
    whole,
    scale: 1,
    settled: 1,
    view: all,
    wholeView: all,
    seen: () => true,
    taken: [],
    // Asked for the form of the card and the font of the names.
    frame: surface,
  };
  const choice = { grid: drawing.grid, names: live.rooms, chosen: state === 'choose' ? chosen : [], toggle: () => {} } as unknown as RoomChoice;
  const obstacles = ['choose', 'aged', 'menu'].includes(state) ? null : live.obstacles;
  const limits = state === 'limits' ? model.limits : null;
  const { pins } = shownPins(obstacles, place, false);
  const pin = pinWidth(place.whole);
  return (
    <div class="map-frame">
      <div class="map-view" style={{ '--map-w': String(boxWidth), '--map-h': String(boxHeight), '--map-max-height': 'none', '--img-width': part(across, boxWidth), '--img-height': part(down, boxHeight), '--img-left': part(-box.x0, boxWidth), '--img-top': part(-box.y0, boxHeight) }}>
        <div class="map-zoom">
          <div class="map-clip">
            <MapFloor model={model} shown={some} ring={ring} aged={aged} layers={layers} label={t('map.alt', { name: 'Downstairs' })}>
              <MapRoute model={model} />
            </MapFloor>
          </div>
          <div class="map-over">
            <RoomLayer
              choice={choice}
              place={place}
              disabled={false}
              mode={state === 'choose' ? 'order' : 'read'}
              numbers={new Map(chosen.map((room, index) => [room, index + 1]))}
              ages={ages}
              today={ages ? '2026-12-27' : ''}
              pins={pins}
              pin={pin}
              drawn={{ model, shown: some, route: true, clear: clearAreas(model, place, pin, { ...layers, furniture: !ages, zones: !!limits, least: robotMin(width < NARROW), still: !cleaning && state !== 'target' }) }}
              under={(names: Area[]) => <UnderNames model={model} shown={some} limits={limits} place={place} names={names} pins={pins} pin={pin} layers={{ ...layers, furniture: !ages }} />}
              t={t}
            />
            <MapDock drawing={drawing} />
            <ObstaclePins obstacles={obstacles} place={place} preview={false} onOpen={() => {}} logged={{ current: null }} focused={{ current: null }} t={t} />
            <MapRobot drawing={drawing} cleaning={cleaning} min={robotMin(width < NARROW)} />
          </div>
        </div>
        {state === 'menu' && (
          <div class="map-head">
            <MapLayers items={rows} hidden={[]} t={t} />
          </div>
        )}
      </div>
      {limits && <LimitsLegend limits={limits} t={t} />}
      {state === 'dirty' && <DirtyLegend rows={rowsOf(model.dirty)} t={t} />}
    </div>
  );
}

/** The kept map of a past clean of the recordings, as History shows it. */
const past = loadScenario('past-map', new Date());
const kept = past.frame(0);
/** The clean with obstacles on its map. */
const KEPT = 1;

function Past() {
  const { records } = kept.event({ type: 'roborock_dashboard/subscribe_history', entity_id: past.vacuum, limit: 10 }) as HistoryPayload;
  const memory = useRef(newCardMemory());
  const changes = useRef(new PhotoChanges());
  const { record_id } = records[KEPT];
  const callWS = (message: object) => Promise.resolve(kept.drawingOf(message));
  const data = {
    entityId: past.vacuum,
    live: { status: 'loading' },
    ...memory.current,
    photoChanges: changes.current,
    usePhotos: () => ({ status: 'loading' }),
    usePastMap: (_id: number, map: PastMapPayload) => ({ view: { kind: 'ready', map }, asking: false, load: () => {} }),
    useRecordDrawing: (id: number, wanted: boolean) => useRecordDrawing({ callWS } as unknown as Hass, past.vacuum, id, wanted, 1, memory.current.drawnRecords),
  } as unknown as DashboardData;
  const record = kept.reply({ type: 'roborock_dashboard/record', entity_id: past.vacuum, record_id }) as RecordPayload;
  return <PastMap record={record} data={data} ask={false} fixed={false} phone={width < NARROW} t={t} language="en" />;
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
  host.toggleAttribute('vivid', query.get('colors') === 'vivid');
  document.body.append(host);
  const styles = document.createElement('style');
  styles.textContent = STYLES + LAYERS;
  const surface = document.createElement('div');
  surface.className = width < NARROW ? 'surface narrow' : 'surface';
  surface.style.width = `${width + 32}px`;
  if (state === 'menu') {
    // Room for the open menu, which is higher than a small map.
    surface.style.minHeight = '470px';
  }
  host.attachShadow({ mode: 'open' }).append(styles, surface);
  render(state === 'history' ? <Past /> : <Home state={state} width={width} surface={surface} />, surface);
  surface.querySelector<HTMLElement>('.map-layers-button')?.click();
}
for (const shown of ['dark', 'light'] as const) {
  if (theme === shown || theme === 'both') {
    mount(shown);
  }
}
