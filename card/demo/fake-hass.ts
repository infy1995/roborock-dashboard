// A stand-in for Home Assistant. Some states serve what the integration sent on
// the simulated vacuum (scenarios.ts); the others are made here, on the live
// websocket examples that the tests of the integration and the card share, and on
// a past clean of the recordings. Everything here is synthetic.
import activeExample from '../../tests/fixtures/websocket/live_active.json';
import idleExample from '../../tests/fixtures/websocket/live_idle.json';
import {
  OBSTACLE_PHOTO,
  PHOTO_DELETE,
  PHOTO_UPDATE,
  RECORD,
  RECORD_MAP,
  SUBSCRIBE_HISTORY,
  SUBSCRIBE_LIVE,
  SUBSCRIBE_PHOTOS,
  SUBSCRIBE_STATISTICS,
} from '../src/data/client';
import { CONTROL, REFRESH } from '../src/data/controls';
import { DEVICE_SECTIONS, DEVICE_SETTINGS } from '../src/data/device-settings';
import { MAP_DRAWING } from '../src/data/map-drawing';
import { RECORD_DRAWING } from '../src/data/record-drawing';
import { MAP_ROOMS } from '../src/data/map-rooms';
import { CLEAN_ORDER } from '../src/data/order';
import { ROOM_ADVICE } from '../src/data/room-advice';
import { ROOM_SETTINGS } from '../src/data/room-settings';
import type { PartKey } from '../src/data/facts';
import type { Hass, HassConnection, HassEntity } from '../src/data/hass';
import { dateAfter, daysAhead, nearestDate, SCHEDULES, wallTime, type SaveCall } from '../src/data/schedules';
import { READ_CLEANING } from '../src/data/settings';
import type {
  CleaningPayload,
  DeviceSettingRow,
  DeviceSettingsGroup,
  DockTask,
  HistoryPayload,
  LiveNotes,
  LivePayload,
  MapDrawingPayload,
  MapRoomsPayload,
  PastMapPayload,
  PastMapObstacle,
  Photo,
  PhotosPayload,
  StatisticsPayload,
  RecordPayload,
  RecordSummary,
  RoomModeSettings,
  RoomValues,
  AdvisedRoom,
  AdviceReason,
  RoomRow,
  ScheduleEntry,
  TimelineEvent,
} from '../src/data/types';
import { demoPhotos, demoUid, drawnPhoto, photoLink } from './photos';
import { folderOf, isRecorded, loadScenario } from './scenarios';

export const SCENARIOS = {
  cleaning: 'Cleaning',
  idle: 'Idle',
  'no-live': 'No live support',
  loading: 'Loading',
  'first-fill': 'First fill',
  'empty-history': 'Empty history',
  'missing-entity': 'Wrong entity: missing',
  'other-vacuum': 'Wrong entity: not Roborock',
  'no-integration': 'Integration not answering',
  'no-entity': 'No vacuum chosen',
  zone: 'Zone cleaning',
  sparse: 'Robot that reports little',
  'no-map': 'No map',
  'broken-map': 'Map picture that fails',
  'filling-empty': 'First fill, nothing yet',
  'history-loading': 'History loading',
  'history-unavailable': 'History unavailable',
  unavailable: 'Data unavailable',
  failed: 'Command failed',
  'older-fails': 'Older cleans fail once',
  'record-loading': 'Clean loading',
  'record-gone': 'Clean not found',
  'late-timeline': 'Timeline that arrives late',
  'new-clean': 'Clean added to the history',
  'more-steps': 'Cleaning, with a step that arrives',
  'past-map': 'Map of a past clean',
  'past-map-pending': 'Map of a past clean, read when opened',
  'past-map-unavailable': 'No map of a past clean: today\x27s map of the floor',
  patrols: 'Patrols beside the cleans',
  patrol: 'On patrol',
  'by-hand': 'Driven by hand',
  statistics: 'Statistics of ten weeks',
  photos: 'Obstacle photos',
  'photos-admins': 'Photos that only administrators may delete',
  'photos-off': 'Photos: saving off, one left',
  'photos-app-off': 'Photos: off on the vacuum, one left',
  'photos-none': 'Photos: none yet',
  'photos-unreadable': 'Photos that cannot be read',
  'photos-refused': 'Photos: changes not saved',
  'photos-expired': 'Photos: links that expired',
  'photos-broken': 'Photos: pictures that do not load',
  'photos-unsupported': 'Photos: one left, on a vacuum that sends none',
  obstacles: 'Obstacles on the map',
  paused: 'Paused, the buttons resume or end the clean',
  'control-fails': 'Controls: the vacuum does not confirm a call',
  warnings: 'Many warnings, gone after the next update',
  'parts-soon': 'Parts that are due soon, and one that is due',
  'parts-fails': 'Parts: the vacuum does not confirm a reset',
  'long-clean': 'Resting, the last clean with many steps',
  settings: 'Cleaning settings',
  'settings-unknown': 'Cleaning settings: the mode not read yet',
  'settings-mop': 'Mop only, days after the last clean',
  'settings-readonly': 'Cleaning settings that cannot be changed',
  'settings-fails': 'Cleaning settings: the vacuum does not take them',
  'settings-cleaning': 'Cleaning settings during a clean',
  'dock-settings': 'Settings of the dock',
  'room-settings': 'Settings of the rooms and of the zones',
  'room-settings-unread': 'Settings of the rooms that were not read',
  'room-settings-admins': 'Settings of the rooms that only administrators may all delete',
  'room-advice-basic': 'Settings suggested for the rooms without past cleans',
  'device-settings': 'Settings of the vacuum and its dock, all groups',
  'settings-clean': 'Settings while a clean is unfinished',
  'settings-no-map': 'Settings: the vacuum saves no map',
  'settings-no-recognition': 'Settings: the recognition of obstacles is off',
  'settings-admins': 'Settings that only administrators may change',
  'settings-two-levels': 'Settings: two levels of fewer collisions',
  'settings-unread': 'Settings that are being read or were not read',
  'settings-sending': 'Settings: a change without an answer',
  'settings-dnd-off': 'Settings: do not disturb is off',
  'settings-volume-odd': 'Settings: a volume between two steps',
  'settings-none': 'Settings: a vacuum without any, the parts alone',
  'settings-camera-no-consent': 'Camera: photos without the consent',
  'settings-camera-no-photos': 'Camera: obstacle photos are off',
  'settings-camera-busy': 'Camera: it waits for live video',
  schedules: 'Cleans that the vacuum starts by itself',
  'schedules-silent': 'Schedule: the vacuum does not confirm a save',
  'schedules-elsewhere': 'Schedule: the vacuum saves another place',
  'when-cleaned': 'Rooms cleaned at different times',
  'limits-past-map': 'No-go zones and a wall that reach past the map',
  'map-picture': "The map as core's picture, where the card has no drawing of it",
  'dock-task': 'The dock cleans its tray',
  'cleaning-rooms': 'Cleaning rooms: the rooms of the clean on the map',
  'cleaning-rooms-picture': "Cleaning rooms, on core's picture of the map",
  'new-grid': 'Cleaning, a new grid of the map',
  'long-room': 'Cleaning a room with a long name',
  'dock-work': 'The dock works during the clean (washing the mop)',
  unfinished: 'Unfinished clean: charging on the dock',
  'notes-paused': 'Paused: it may end the clean, and the dock was moved',
  'notes-paused-soon': 'Paused: it may end the clean soon',
  'notes-quiet': 'Unfinished clean: do not disturb may hold it back',
  'notes-off-peak': 'Waiting for off-peak hours to charge',
  'notes-off-peak-no-hour': 'Waiting for off-peak hours that are not known, and the map changed',
  'error-open': 'Error in the middle of a clean (main brush jammed)',
  error: 'Error with no clean open (main brush jammed)',
  'error-unknown': 'Error the library does not know',
  offline: 'Vacuum offline',
};

/**
 * The rooms of the recorded room clean (Bedroom, Living room, Hallway) and the
 * room core's sensor puts the robot in: the simulated vacuum sends no list of the
 * task's rooms in its map and core makes no such sensor of it, so the state
 * `cleaning-rooms` adds both.
 */
const TASK_ROOMS = ['Bedroom', 'Living room', 'Hallway'];
const ROBOT_ROOM = 'Hallway';
const CURRENT_ROOM = 'sensor.demo_robot_current_room';
export type Scenario = keyof typeof SCENARIOS;

const LONG_ROOM = "Children's room with the big wardrobe and the desk";

/** What `limits-past-map` adds: past the right edge a little and far, and past the lower one. */
const PAST_MAP = {
  no_go: [
    [[0.9, 0.3], [1.15, 0.3], [1.15, 0.52], [0.9, 0.52]],
    [[0.85, 0.6], [1.6, 0.6], [1.6, 0.85], [0.85, 0.85]],
  ],
  walls: [[[0.5, 0.9], [0.6, 1.1]]],
};

/** The version of the rooms of the map once `new-grid` has another grid. */
const NEW_GRID = 'new-grid';
/** How many cells further to the right that grid begins. */
const GRID_SHIFT = 4;

/** The states where the card has no drawing of the map. */
const isPicture = (scenario: Scenario) => scenario === 'map-picture' || scenario === 'cleaning-rooms-picture';

/**
 * The grid of a map cut out anew a few cells further to the right, as it comes
 * while the vacuum cleans: every place of the home is then elsewhere on it. The
 * picture of the recording stays, so the rooms no longer lie on theirs. The drawing says the
 * same by where its first column is (`shiftedDrawing`).
 */
function shiftedGrid(rooms: MapRoomsPayload): MapRoomsPayload {
  const all = rooms.cells.replace(/([a-zA-Z])(\d+)/g, (_, room: string, count: string) => room.repeat(Number(count)));
  const rows = Array.from({ length: rooms.height }, (_, row) => all.slice(row * rooms.width, (row + 1) * rooms.width));
  const by = GRID_SHIFT / rooms.width;
  return {
    ...rooms,
    version: NEW_GRID,
    cells: rows.map((row) => row.slice(GRID_SHIFT) + 'a'.repeat(GRID_SHIFT)).join(''),
    labels: rooms.labels.map((label) => ({ ...label, x: label.x - by })),
    frame: { ...rooms.frame, c: rooms.frame.c + rooms.frame.a * by },
  };
}

/** The drawing with that grid. */
const shiftedDrawing = (drawing: MapDrawingPayload): MapDrawingPayload => ({
  ...drawing,
  version: `${drawing.version}-${NEW_GRID}`,
  map_rooms_version: NEW_GRID,
  left: drawing.left + GRID_SHIFT,
  frame: drawing.frame && { ...drawing.frame, c: drawing.frame.c + (drawing.frame.a * GRID_SHIFT) / drawing.width },
});

/** What `limits-past-map` adds to the drawing, whose places are in mm. */
function drawnPastMap(drawing: MapDrawingPayload): MapDrawingPayload {
  const { left, top, width, height, limits } = drawing;
  const place = (shapes: number[][][]) => shapes.map((shape) => shape.map(([x, y]) => [Math.round((left + x * width) * 50), Math.round((top + height - y * height) * 50)]));
  return limits ? { ...drawing, limits: { ...limits, no_go: [...limits.no_go!, ...place(PAST_MAP.no_go)], walls: [...limits.walls!, ...place(PAST_MAP.walls)] } } : drawing;
}

/** How long an answer takes, and how long a lost connection stays lost. */
const ANSWER_MS = 150;
const LOST_MS = 5000;

const VACUUM = 'vacuum.demo_robot';
const OTHER = 'vacuum.other_brand';

const active = activeExample as unknown as LivePayload;
const idle = idleExample as unknown as LivePayload;

/** The image entity the examples name as the map (`map_entity`). */
const MAP = active.map_entity!;

const now = Date.now();

// The past cleans of the made states come from a recording: a whole-home clean
// with many steps, which the newest of them is, and an interrupted one.
const past = loadScenario('past-map', new Date(now)).frame(0);
const listed = (
  past.event({ type: SUBSCRIBE_HISTORY, entity_id: VACUUM }) as HistoryPayload
).records;
const whole = listed.find((item) => item.clean_type === 'all_zone')!;
const interrupted = listed.find((item) => item.result === 'interrupted')!;
const record: RecordPayload = {
  ...(past.reply({
    type: RECORD,
    entity_id: VACUUM,
    record_id: whole.record_id,
  }) as RecordPayload),
  map_entity: MAP,
};

// The demo moves them, so that the newest clean ended three hours ago and the
// running one began a minute longer ago than its duration.
const pastShift = now - 3 * 3600_000 - Date.parse(whole.end!);
const liveShift = Math.round(now / 1000) - 60 - active.duration_s! - active.begin!;

function moved(iso: string | null, by = pastShift): string | null {
  return iso === null ? null : new Date(Date.parse(iso) + by).toISOString();
}

const DAY = 86_400_000;
/** The newest clean, an interrupted one a day before it, and one of which nothing was reported. */
const examples: RecordSummary[] = [
  { ...whole, begin: moved(whole.begin), end: moved(whole.end) },
  {
    ...interrupted,
    begin: moved(whole.begin, pastShift - DAY),
    end: moved(whole.begin, pastShift - DAY + interrupted.duration_s! * 1000),
  },
  {
    record_id: whole.record_id - 93_600,
    begin: moved(whole.begin, pastShift - DAY - 7_200_000),
    end: null,
    duration_s: null,
    area_m2: null,
    cleaned_area_m2: null,
    clean_times: null,
    start_type: null,
    clean_type: null,
    finish_reason: null,
    error: null,
    result: 'interrupted',
  },
];

// More cleans than the first page of the list, so that "Show older" appears.
const older: RecordSummary[] = Array.from({ length: 21 }, (_, index) => {
  const days = (index + 1) * 2;
  const source = examples[index % 2];
  return {
    ...source,
    record_id: record.record_id - days * 86_400,
    begin: moved(source.begin, -days * 86_400_000),
    end: moved(source.end, -days * 86_400_000),
    start_type: ['app', 'schedule', 'button'][index % 3],
    clean_type: ['all_zone', 'select_zone'][index % 2],
    finish_reason: source.result === 'completed' ? 'finished_cleaning' : 'manual_interrupt',
    // Cleans of an hour and more, the first of which met a problem.
    ...(index === 3 && { duration_s: 3600, error: 5 }),
    ...(index === 4 && { duration_s: 5400 }),
  };
});

const allRecords = [...examples, ...older];

/** A step `after` seconds into the running clean. */
function step(
  after: number,
  type: string,
  rawType: number,
  values: Record<string, number> = {},
): TimelineEvent {
  return { time: active.begin! + after, type, raw_type: rawType, values };
}

// More steps than the example holds: problems, second lines and more small
// steps under the current room than are shown at first.
const events = [
  ...active.events,
  step(1, 'clean_start', 25, { '252': 1, '3': 10, '4': 9, '5': 6 }),
  step(60, 'mop_wash_start', 52, { '521': 10 }),
  step(90, 'mop_wash_end', 53, { '531': 10 }),
  step(95, 'mop_wash_start', 52, { '521': 13 }),
  step(500, 'error', 31, { '311': 38 }),
  step(790, 'segment_skipped', 63, { '2': 18 }),
  step(850, 'parameter_set', 21, { '211': 1, '212': 71834, '213': 65938 }),
  step(880, 'carpet_mop_lift', 45, { '451': 1 }),
  step(900, 'mop_wash_start', 52, { '521': 2 }),
  step(920, 'dust_collection_start', 54, { '541': 4 }),
]
  .map((event) =>
    // The settings of the rooms, shown under their starts.
    event.type === 'segment_clean_start'
      ? { ...event, values: { ...event.values, '3': 3, '4': 35, '5': 0, '6': 1 } }
      : event,
  )
  .sort((a, b) => a.time - b.time)
  .map((event) => ({ ...event, time: event.time + liveShift }));

const cleaning: LivePayload = { ...active, begin: active.begin! + liveShift, events };

/** The example clean in progress, as a robot that reports little tells of it. */
const sparse: LivePayload = {
  ...cleaning,
  battery: null,
  area_m2: null,
  duration_s: null,
  begin: null,
  room_id: null,
  events: [],
};

/** A record of which nothing was reported. */
const blank: RecordSummary = {
  record_id: record.record_id,
  begin: null,
  end: null,
  duration_s: null,
  area_m2: null,
  cleaned_area_m2: null,
  clean_times: null,
  start_type: null,
  clean_type: null,
  finish_reason: null,
  error: null,
  result: 'completed',
};

/** The modes of a vacuum like the Saros, in the order of the app's tabs. */
const SAROS_MODES = ['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum', 'custom'];
/** The robot's water slider: codes 221 to 250. */
const WATER_STEPS = Array.from({ length: 30 }, (_, index) => 221 + index);
/** What each mode of the made vacuum offers, as the integration lists it; SmartPlan and Customize offer none. */
const MODE_OPTIONS: Readonly<Record<string, Partial<Record<'fan' | 'water' | 'route' | 'passes', number[]>>>> = {
  vac_and_mop: { fan: [101, 102, 103, 104], water: WATER_STEPS, route: [304, 300], passes: [1, 2] },
  vac_then_mop: { fan: [101, 102, 103, 104], water: WATER_STEPS, route: [304, 300], passes: [1] },
  vacuum: { fan: [101, 102, 103, 104, 108], route: [304, 300], passes: [1, 2] },
  mop: { water: WATER_STEPS, route: [304, 300, 301, 303], passes: [1, 2] },
};
/** A choice of a setting as the card sends it; a mode carries the last values of a regular mode. */
type ControlMessage = {
  action: string;
  setting: string;
  option: string;
  last?: Partial<Record<'fan' | 'water' | 'route', number>>;
  segments?: number[];
  zones?: number[][];
  area?: number[];
  part?: PartKey;
  /** The group of a setting of the vacuum or its dock. */
  group?: DeviceSettingsGroup;
  /** The schedule of a change, and whether it is turned on. */
  schedule?: string;
  on?: boolean;
  /** The time of day of a setting of the dock that has one. */
  time?: string;
  /** The version of the settings of the rooms that a change was made on, and the changed rooms. */
  settings_version?: string;
  rooms?: Omit<RoomRow, 'own'>[];
};
/** The values the made vacuum holds, by setting: they stay when the mode changes, as on the robot. */
type Held = Record<'fan' | 'water' | 'route' | 'passes', number>;
const SAROS_START: Held = { fan: 104, water: 225, route: 300, passes: 1 };

/**
 * The values a mode button writes, as the integration does (the app's rules,
 * shortened to what the made vacuum offers): each the last value of a regular
 * mode, else the one held, unless the mode resets it or does not offer it: then
 * the mode's default. Mopping only writes suction 105, vacuum only water 200.
 * Entering or leaving Vac followed by Mop sends only the sequence command, but
 * that command carries these values too, and one pass when entering.
 */
function modeValues(mode: string, held: Held, last: Partial<Record<'fan' | 'water' | 'route', number>>): Held {
  const offered = MODE_OPTIONS[mode] ?? {};
  const tab = mode === 'vac_then_mop' ? 'vac_and_mop' : mode;
  const kept = (key: 'fan' | 'water' | 'route', reset: number[], fallback: number) => {
    const pick = last[key] ?? held[key];
    return reset.includes(pick) || !(offered[key] ?? []).includes(pick) ? fallback : pick;
  };
  const fanReset = tab === 'vacuum' ? [105, 106, 110] : [105, 106, 108, 110];
  const routeReset = tab === 'mop' ? [302, 306] : [301, 302, 303, 305, 306];
  return {
    fan: mode === 'mop' ? 105 : kept('fan', fanReset, 102),
    water: mode === 'vacuum' ? 200 : kept('water', [200, 204, 209], 237),
    route: kept('route', routeReset, 300),
    passes: mode === 'vac_then_mop' ? 1 : held.passes,
  };
}

/** The cleaning settings a mode shows with the values held, as the integration sends them. */
function settingsOf(mode: string | null, held: Held, stored: boolean): CleaningPayload['settings'] {
  // While the mode is not read, the rows of Vac & Mop show, passes without options (the integration's rows of an unknown mode).
  const offered = MODE_OPTIONS[mode ?? 'vac_and_mop'] ?? {};
  return (['fan', 'water', 'route', 'passes'] as const).flatMap((key) => {
    const options = offered[key];
    if (!options) {
      return [];
    }
    const unread = mode === null && key === 'passes';
    return [{ key, current: key === 'passes' && !stored ? null : held[key], options: unread ? [] : options }];
  });
}

/** The made vacuum's settings in a scenario of the settings, else null (the live examples keep theirs). */
function madeSettings(scenario: Scenario, mode: string | null, held: Held): CleaningPayload | null {
  if (!scenario.startsWith('settings') || scenario === 'settings-cleaning') {
    return null;
  }
  return {
    mode,
    modes: SAROS_MODES,
    settings: SELF_SETTING_MODES.includes(mode ?? '') ? [] : settingsOf(mode, held, true),
    passes_stored: true,
    editable: scenario !== 'settings-readonly',
    rooms_take_passes: true,
  };
}
const SELF_SETTING_MODES = ['smart_mode', 'custom'];
/** The mode of the made vacuums that are not in Vac & Mop; null is one not read yet. */
const STARTS_IN: Partial<Record<Scenario, string | null>> = { 'settings-unknown': null, 'settings-mop': 'mop' };

/** The settings a room gets in a mode when nothing is kept. */
const roomDefaults = (mode: string): Held => modeValues(mode, { fan: 0, water: 0, route: 0, passes: 1 }, {});
/** What a room of the made vacuum may be set to, as the integration lists it. */
const ROOM_MODES: RoomModeSettings[] = SAROS_MODES.filter((mode) => !SELF_SETTING_MODES.includes(mode)).map((mode) => ({
  mode,
  settings: (['fan', 'water', 'route', 'passes'] as const).map((key) => ({
    key,
    options: MODE_OPTIONS[mode][key] ?? [],
    default: roomDefaults(mode)[key],
  })),
}));
/** Those of a schedule: SmartPlan too, for the whole home, which offers no choice. */
const SCHEDULE_MODES: RoomModeSettings[] = [
  {
    mode: 'smart_mode',
    settings: ([['fan', 110], ['water', 209], ['route', 306], ['passes', 1]] as const).map(([key, code]) => ({ key, options: [], default: code })),
  },
  ...ROOM_MODES,
];
/** The settings the rooms start with: each in another mode, the last without settings of its own. */
const roomTable = (ids: readonly number[]): RoomRow[] =>
  ids.map((id, index) => {
    if (index === ids.length - 1) {
      return unsetRoom(id);
    }
    const { mode } = ROOM_MODES[index % ROOM_MODES.length];
    return { id, own: true, mode, ...roomDefaults(mode) };
  });
/** A room without settings of its own, as the integration tells it. */
const unsetRoom = (id: number): RoomRow => ({ id, own: false, mode: 'vac_and_mop', ...roomDefaults('vac_and_mop') });

/** What the rooms of the recorded map are suggested, by name; the others what is usual. */
const ADVISED: Readonly<Record<string, Partial<Pick<AdvisedRoom, 'kind' | 'floor'>> & { set: Partial<RoomValues>; reasons: AdviceReason[] }>> = {
  Bathroom: { kind: 'bathroom', floor: 'tile', set: { water: 245 }, reasons: [{ code: 'kind', water: 245 }] },
  Bedroom: { kind: 'bedroom', floor: 'wood', set: { fan: 102, water: 225 }, reasons: [{ code: 'kind', fan: 102, water: 225 }] },
  Hallway: { kind: 'hall', set: { fan: 104 }, reasons: [{ code: 'kind', fan: 104 }] },
  Kitchen: { kind: 'kitchen', floor: 'wood', set: { fan: 104, water: 235 }, reasons: [{ code: 'kind', fan: 104 }, { code: 'floor', water: 235 }] },
  Office: { set: { passes: 2 }, reasons: [{ code: 'often', passes: 2, days: 3 }, { code: 'usual' }] },
};
/** The suggestion for a room as the integration builds it: a room that is only vacuumed stays dry; `known`: from past cleans. */
const advised = ({ id, mode }: RoomRow, index: number, name: string | undefined, known: boolean): AdvisedRoom => {
  const { kind = null, floor = null, set, reasons } =
    (known ? ADVISED[name ?? ''] : undefined) ?? { set: {}, reasons: [{ code: known ? 'usual' : 'basic' }] };
  const dry = mode === 'vacuum';
  const values: RoomValues = { mode: 'vac_and_mop', fan: known ? 103 : 102, water: known ? 237 : 235, route: 300, passes: 1, ...set, ...(dry && { mode: 'vacuum', water: 200 }) };
  const why = [...(dry ? [{ code: 'dry' }] : []), ...reasons.filter(({ water }) => !dry || water === undefined)];
  const goal = (passes: number) => ({ ...values, passes, reasons: why });
  const time = 240 + 90 * index;
  return {
    id, kind, floor,
    goals: { quick: goal(1), usual: goal(values.passes), thorough: goal(2) },
    seconds: known ? { dry: [time, time * 1.8], wet: [time, time * 1.8] } : { dry: null, wet: null },
  };
};

/** The answer of the integration to each setting in the scenario where the vacuum does not take them. */
const FAILING: Readonly<Record<string, object>> = {
  fan: { code: 'timeout' },
  water: { code: 'busy' },
  route: { code: 'refused', reason: 'robot_busy' },
  mode: { code: 'partial', applied: ['fan'], unconfirmed: ['water', 'route'] },
  passes: { code: 'failed' },
};

/** `updated`: after "Next update". */
function livePayload(scenario: Scenario, updated: boolean): LivePayload {
  if (scenario === 'broken-map' || scenario === 'older-fails' || scenario === 'settings-fails' || scenario === 'long-room') {
    return cleaning;
  }
  if (scenario === 'zone') {
    // A zone clean in its first zone, after the next update in its second; when
    // it began is not known.
    const events = zones
      .slice(0, updated ? -1 : 2)
      .map((event) => ({ ...event, time: event.time + liveShift }));
    return { ...cleaning, room_id: updated ? 42 : 41, begin: null, events };
  }
  if (scenario === 'sparse') {
    // The next update: when the clean began.
    return updated ? { ...sparse, begin: cleaning.begin } : sparse;
  }
  if (scenario === 'paused') {
    return { ...cleaning, state: 'paused' };
  }
  if (scenario === 'no-live') {
    // It keeps the steps, which the card must not show without live support, so
    // that a card that does is seen.
    return { ...cleaning, supports_live: false, room_id: null, begin: null };
  }
  // The Photos tab follows the saved photos; see `createFakeHass`.
  return idle;
}

function historyPayload(scenario: Scenario, limit: number): HistoryPayload {
  if (scenario === 'empty-history' || scenario === 'filling-empty') {
    return { records: [], total: 0, complete: scenario === 'empty-history', patrols: { records: [], total: 0 } };
  }
  if (scenario === 'sparse') {
    return { records: [blank], total: 1, complete: true, patrols: { records: [], total: 0 } };
  }
  const records =
    scenario === 'first-fill'
      ? examples
      : scenario === 'settings-mop'
        ? allRecords.filter(({ begin }) => now - Date.parse(begin!) > 4 * DAY)
        : allRecords;
  return {
    records: records.slice(0, limit),
    total: records.length,
    complete: scenario !== 'first-fill',
    patrols: { records: [], total: 0 },
  };
}

/** The figures of the past cleans; without any, as the integration says it. */
function statisticsPayload(scenario: Scenario): StatisticsPayload {
  const figures = past.event({ type: SUBSCRIBE_STATISTICS, entity_id: VACUUM }) as StatisticsPayload;
  return scenario === 'empty-history' || scenario === 'filling-empty'
    ? { ...figures, since: null, weeks: [], months: [], maps: [], obstacles: null, errors: null, pace: null }
    : figures;
}

/** The figures of the recording with rooms cleaned today, 3, 5, 7 and 9 days ago, one not once and one not known. */
function agedStatistics(figures: StatisticsPayload): StatisticsPayload {
  const day = (ago: number) => new Date(Date.parse(`${figures.today}T00:00:00Z`) - ago * 86_400_000).toISOString().slice(0, 10);
  const days = [5, 3, 0, 9, 7, null, undefined];
  return {
    ...figures,
    maps: figures.maps.map((map) => ({
      ...map,
      rooms: map.rooms.map((room, index) => {
        const ago = days[index % days.length];
        return typeof ago === 'number'
          ? { ...room, last_day: day(ago) }
          : { ...room, last: null, last_day: null, times: 0, since: ago === null ? day(8) : null };
      }),
    })),
  };
}

/** Steps moved so that the first one is at the begin of a clean. */
function stepsFrom(steps: TimelineEvent[], begin: string | null): TimelineEvent[] {
  const by = begin === null ? 0 : Math.round(Date.parse(begin) / 1000) - steps[0].time;
  return steps.map((event) => ({ ...event, time: event.time + by }));
}

// A zone clean: its zones are segments from 41 up, which the map has no name for.
const zones = [
  step(0, 'clean_start', 25, { '252': 2 }),
  step(30, 'segment_clean_start', 42, { '2': 41 }),
  step(300, 'segment_clean_start', 42, { '2': 42 }),
  step(600, 'task_end', 56),
];

/** The timeline of the listed cleans besides the example: one of each kind. */
function timeline(summary: RecordSummary): Partial<RecordPayload> {
  const none = { events: [], rooms: {} };
  if (summary.duration_s === null) {
    return { ...none, timeline_status: 'unavailable' };
  }
  const index = older.findIndex((item) => item.record_id === summary.record_id);
  // The interrupted example, then the first of the older cleans.
  if (index < 0) {
    return { ...none, timeline_status: 'pending' };
  }
  if (index === 0) {
    return { timeline_status: 'ready', events: stepsFrom(zones, summary.begin), rooms: {} };
  }
  if (index === 1) {
    return { ...none, timeline_status: 'ready' };
  }
  if (index === 2) {
    return { ...none, timeline_status: 'unsupported' };
  }
  return { timeline_status: 'ready', events: stepsFrom(events, summary.begin) };
}

/**
 * The map of a past clean in the made states ('MAP_SVG' is today's): a drawing of
 * 800 x 600, with the pins of obstacles that fit it, one with a saved photo and
 * one without. Its link is an inline picture, as the signed one of the
 * integration is a link.
 */
const PAST_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">' +
  '<rect width="800" height="600" fill="#eceff1"/>' +
  '<path d="M60 60h300v250H60zM360 60h380v250H360zM60 310h680v230H60z" fill="#fff" stroke="#90a4ae" stroke-width="6"/>' +
  '<path d="M110 470C200 380 290 520 390 430S560 400 660 470M150 250C200 200 260 260 320 200" fill="none" stroke="#03a9f4" stroke-width="5"/>' +
  '<circle cx="660" cy="470" r="12" fill="#03a9f4"/>' +
  '</svg>';
const PAST_PICTURE = `data:image/svg+xml,${encodeURIComponent(PAST_SVG)}`;
const PAST_ITEMS: PastMapObstacle[] = [
  { key: 'p-pet', id: null, type: 'pet', code: 49, accuracy: 86, x: 0.27, y: 0.62, photo_url: drawnPhoto('pet', 0), photo_uid: demoUid(1) },
  { key: 'p-wire', id: null, type: 'wire', code: 0, accuracy: null, x: 0.72, y: 0.3, photo_url: null, photo_uid: demoUid(99) },
  { key: 'p-shoe', id: null, type: 'shoe', code: 2, accuracy: 91, x: 0.5, y: 0.82, photo_url: drawnPhoto('shoe', 2), photo_uid: demoUid(3) },
  // At the left edge of the map: its head stands out of the map by half a pin.
  { key: 'p-edge', id: null, type: 'plastic_bag', code: 69, accuracy: 70, x: 0.01, y: 0.2, photo_url: null, photo_uid: null },
];
const PAST_READY: PastMapPayload = {
  status: 'ready',
  url: PAST_PICTURE,
  obstacles: { width: 800, height: 600, items: PAST_ITEMS },
};

/** What a clean says of its map in a scenario. */
function pastMapOf(scenario: Scenario): PastMapPayload {
  if (scenario === 'past-map-pending') {
    return { status: 'pending' };
  }
  return scenario === 'past-map-unavailable' || scenario === 'sparse'
    ? { status: 'unavailable' }
    : PAST_READY;
}

/** The example record for its own id; the other listed cleans borrow its details. */
function baseRecord(scenario: Scenario, updated: boolean, id: number): RecordPayload {
  if (scenario === 'sparse') {
    return {
      ...record,
      ...blank,
      raw_start_type: null,
      raw_clean_type: null,
      raw_finish_reason: null,
      wash_count: null,
      dust_collection_status: null,
      events: [],
    };
  }
  if (scenario === 'late-timeline' && !updated) {
    return { ...recordPayload('idle', false, id), timeline_status: 'pending', events: [] };
  }
  const summary = allRecords.find((item) => item.record_id === id);
  if (!summary) {
    throw { code: 'not_found' };
  }
  if (id === record.record_id) {
    return { ...record, ...summary, events: stepsFrom(record.events!, summary.begin) };
  }
  return {
    ...record,
    ...summary,
    ...timeline(summary),
    raw_start_type: null,
    raw_clean_type: null,
    raw_finish_reason: null,
    wash_count: summary.duration_s === null ? null : record.wash_count,
    dust_collection_status: summary.duration_s === null ? null : record.dust_collection_status,
    // Two cleans of a robot that only says whether it emptied the dust bin.
    ...(id === older[3].record_id && { dust_count_supported: false, dust_collection_status: 1 }),
    ...(id === older[4].record_id && { dust_count_supported: false, dust_collection_status: 0 }),
  };
}

/** The record, with the map of the clean as the scenario has it. */
function recordPayload(scenario: Scenario, updated: boolean, id: number): RecordPayload {
  return { ...baseRecord(scenario, updated, id), past_map: pastMapOf(scenario) };
}

// A drawing that stands in for a map, as an inline picture: 392 x 400 inside a
// picture of 520 x 480 that is transparent around it, which the card leaves out.
// Neither has the 4:3 the card assumes before a picture loaded. It ends with `#`,
// so that the `?_=` the card appends to the address lands in the fragment.
const MAP_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="480" viewBox="0 0 520 480">' +
  '<g transform="translate(64 40)">' +
  '<rect width="392" height="400" fill="#eceff1"/>' +
  '<path d="M30 30h190v170H30zM220 30h142v170H220zM30 200h332v170H30z" fill="#fff" stroke="#90a4ae" stroke-width="4"/>' +
  '<path d="M60 310C120 260 180 350 240 290S320 270 345 320" fill="none" stroke="#03a9f4" stroke-width="3"/>' +
  '<circle cx="345" cy="320" r="9" fill="#03a9f4"/>' +
  '</g></svg>';
const MAP_PICTURE = `data:image/svg+xml,${encodeURIComponent(MAP_SVG)}#`;
// No image: it fails to load, without a request that the browser would report.
const BROKEN_PICTURE = 'data:image/png;base64,AAAA#';

const STATE_TEXTS: Record<string, Record<string, string>> = {
  en: {
    cleaning: 'Cleaning',
    docked: 'Docked',
    main_brush_jammed: 'Main brush jammed',
    duct_blockage: 'Duct blockage',
  },
  pl: {
    cleaning: 'Sprzątanie',
    docked: 'Zadokowany',
    main_brush_jammed: 'Zablokowana szczotka główna',
    duct_blockage: 'Zablokowany kanał',
  },
};

/** The devices of the vacuum and its dock, as core registers them. */
const DEVICES: NonNullable<Hass['devices']> = {
  demo: { identifiers: [['roborock', 'demo-robot']] },
  'demo-dock': { identifiers: [['roborock', 'demo-robot_dock']] },
};

/**
 * What core's entities of the vacuum and its dock say: translation key, device,
 * unit, and the state at rest and while cleaning. One part is due, the dock's
 * parts count uses, and the dirty water tank is full.
 */
const CORE_VALUES: readonly [key: string, dock: boolean, unit: string | null, rest: string, cleaning: string][] = [
  // As core has them: durations in hours, with the fraction of an hour.
  ['filter_time_left', false, 'h', '131.6', '131.6'],
  ['main_brush_time_left', false, 'h', '281.4', '281.4'],
  ['side_brush_time_left', false, 'h', '0', '0'],
  ['sensor_time_left', false, 'h', '17.3', '17.3'],
  ['cleaning_brush_time_left', true, 'h', '210', '210'],
  ['strainer_time_left', true, 'h', '45', '45'],
  ['clean_percent', false, '%', '100', '45'],
  ['vacuum_error', false, null, 'none', 'none'],
  ['dock_error', true, null, 'ok', 'ok'],
  ['mop_drying_remaining_time', true, 'min', '40', '0'],
  ['water_shortage', false, null, 'off', 'off'],
  ['clean_box_empty', true, null, 'off', 'off'],
  ['dirty_box_full', true, null, 'on', 'on'],
  ['clean_fluid_empty', true, null, 'off', 'off'],
  ['total_cleaning_count', false, null, '318', '318'],
  ['total_cleaning_area', false, 'm²', '4512', '4512'],
  ['total_cleaning_time', false, 'h', '152.5', '152.5'],
];
const coreId = (key: string) => `sensor.demo_robot_${key}`;
const CORE_ENTITIES: Hass['entities'] = Object.fromEntries(
  CORE_VALUES.map(([key, dock]) => [
    coreId(key),
    {
      entity_id: coreId(key),
      platform: 'roborock',
      device_id: dock ? 'demo-dock' : 'demo',
      translation_key: key,
    },
  ]),
);
/** Core's switches of the dock, by translation key, as the made states have them (the recordings have none). */
const DOCK_SWITCHES = ['dust_emptying', 'mop_washing', 'mop_drying'] as const;
const switchId = (key: string) => `switch.demo_robot_${key}`;
const DOCK_SWITCH_ENTITIES: Hass['entities'] = Object.fromEntries(
  DOCK_SWITCHES.map((key) => [
    switchId(key),
    { entity_id: switchId(key), platform: 'roborock', device_id: 'demo-dock', translation_key: key },
  ]),
);

/**
 * The buttons core makes of the app's routines, on the vacuum's device: no
 * translation key and no category, a name the user gave (in the demo, one in each
 * language, as two users would have typed them).
 */
const ROUTINES: readonly (readonly [id: string, en: string, pl: string])[] = [
  ['button.demo_robot_after_dinner', 'After dinner', 'Po obiedzie'],
  [
    'button.demo_robot_before_guests',
    'Guests are coming: kitchen, hallway and living room',
    'Przed gośćmi: kuchnia, przedpokój i salon',
  ],
];

/** Every warning there is: each water warning and an error of the vacuum and the dock. */
const ALL_WARNINGS: Record<string, string> = {
  vacuum_error: 'main_brush_jammed',
  dock_error: 'duct_blockage',
  water_shortage: 'on',
  clean_box_empty: 'on',
  dirty_box_full: 'on',
};
/** The dock out of floor cleaning solution. */
const NO_SOLUTION: Record<string, string> = { clean_fluid_empty: 'on' };
/** Little left of a part that is replaced and of two that are cleaned: 18%, 17% and 15%. */
const PARTS_SOON: Record<string, string> = {
  main_brush_time_left: '52.6',
  sensor_time_left: '5',
  strainer_time_left: '21',
};
/** The entity of each part and its full life, which a reset gives back. */
const PART_LIFE: Record<PartKey, readonly [key: string, hours: string]> = {
  filter: ['filter_time_left', '150'],
  main_brush: ['main_brush_time_left', '300'],
  side_brush: ['side_brush_time_left', '200'],
  sensor: ['sensor_time_left', '30'],
  dock_brush: ['cleaning_brush_time_left', '300'],
  strainer: ['strainer_time_left', '150'],
};
/** No warning, the mop not drying and no progress: nothing for a tile while cleaning. */
const NO_TILES: Record<string, string> = {
  dirty_box_full: 'off',
  mop_drying_remaining_time: '0',
  clean_percent: 'unavailable',
};
/** No warning at all. */
const NO_WARNINGS: Record<string, string> = {
  vacuum_error: 'none',
  dock_error: 'ok',
  water_shortage: 'off',
  clean_box_empty: 'off',
  dirty_box_full: 'off',
};

/**
 * The recorded clean with the vacuum put in another state, the way core and the
 * integration would show it: the state of core's vacuum (a tap changes it), what
 * the live push says of the clean, and the sensors that go with it.
 */
const MADE_VACUUM: Partial<Record<Scenario, string>> = {
  'dock-work': 'docked',
  unfinished: 'docked',
  'notes-paused': 'paused',
  'notes-paused-soon': 'paused',
  'notes-quiet': 'docked',
  'settings-clean': 'docked',
  'error-open': 'error',
  error: 'error',
  'error-unknown': 'error',
  offline: 'unavailable',
};
/**
 * The rows of the recorded settings in a state the recording
 * does not have, as the integration would send them.
 */
const THOROUGH: readonly string[] = DEVICE_SECTIONS.thorough;
const VACUUMING: readonly string[] = DEVICE_SECTIONS.vacuuming;
const SILENCED: readonly string[] = DEVICE_SECTIONS.quiet.filter((key) => key !== 'dnd');
const PHOTO_ROWS: readonly string[] = DEVICE_SECTIONS.camera_photos;
/** What goes off with an option of the camera, as in the integration. */
const OFF_WITH: Readonly<Record<string, readonly string[]>> = {
  obstacle_recognition: PHOTO_ROWS,
  pet_care: ['pet_photos'],
  obstacle_photos: ['pet_photos'],
};
/** Why an option of the camera that is off cannot be turned on, as the integration judges it, by the options that are on. */
function cameraBlock(key: string, on: (key: string) => boolean, consent: boolean): DeviceSettingRow['blocked'] {
  if (on(key) || key === 'obstacle_recognition' || key === 'fill_light') {
    return null;
  }
  if (!on('obstacle_recognition')) {
    return 'recognition_off';
  }
  if (key === 'pet_photos' && !(on('pet_care') && on('obstacle_photos'))) {
    return on('pet_care') ? 'photos_off' : 'pet_care_off';
  }
  return PHOTO_ROWS.includes(key) && !consent ? 'app_only' : null;
}
const photosOff = ({ key }: DeviceSettingRow): Partial<DeviceSettingRow> => (PHOTO_ROWS.includes(key) ? { value: '0' } : {});
const recognitionOff = ({ key }: DeviceSettingRow): Partial<DeviceSettingRow> =>
  ['obstacle_recognition', 'pet_care', ...PHOTO_ROWS].includes(key) ? { value: '0' } : {};
const duringClean = ({ key }: DeviceSettingRow, group: string): Partial<DeviceSettingRow> =>
  group === 'carpet' || THOROUGH.includes(key) || (group === 'camera' && key !== 'fill_light') ? { blocked: 'task_running' } : {};
const MADE_ROWS: Partial<Record<Scenario, (row: DeviceSettingRow, group: string) => Partial<DeviceSettingRow>>> = {
  'settings-clean': duringClean,
  'settings-no-map': (_, group) => (group === 'carpet' ? { blocked: 'map_not_saved' } : {}),
  'settings-no-recognition': recognitionOff,
  'settings-camera-no-consent': photosOff,
  'settings-camera-no-photos': photosOff,
  'settings-camera-busy': (_, group) => (group === 'camera' ? { blocked: 'camera_busy' } : {}),
  'settings-admins': () => ({ blocked: 'admins_only' }),
  'settings-two-levels': ({ key }) => (key === 'collision' ? { options: ['1', '2'] } : {}),
  'settings-dnd-off': ({ key }) => (key === 'dnd' ? { value: '0' } : {}),
  'settings-volume-odd': ({ key }) => (key === 'volume' ? { value: '33' } : {}),
  'settings-unread': ({ key }) =>
    ['carpet_deep_clean', 'clean_direction', 'voice_assistant', 'dnd'].includes(key)
      ? { status: 'unread', value: null, options: [] }
      : ['carpet_side_brush', 'carpet_wires', 'mop_reach', 'assistant_light'].includes(key)
        ? { status: 'reading', value: null, options: [] }
        : {},
};
/** A vacuum that says none of the notes of Now; the recordings have do not disturb on. */
const NO_NOTES: LiveNotes = { pause_minutes: null, quiet_hours: null, map: null, off_peak: false, off_peak_from: null };
const UNFINISHED: Partial<LivePayload> = { state: 'charging', active: true, battery: 62, clean_open: true, room_id: null };
const MADE_LIVE: Partial<Record<Scenario, Partial<LivePayload>>> = {
  // The clean was begun and is not over; the vacuum charges on its dock.
  'settings-clean': { state: 'charging', active: true, clean_open: true, room_id: null },
  // Charging in the middle of a clean (below full): Resume continues it. An open clean is active, as the integration says it.
  unfinished: { ...UNFINISHED, notes: NO_NOTES },
  'notes-paused': { state: 'paused', notes: { ...NO_NOTES, pause_minutes: 25, map: 'dock_moved' } },
  'notes-paused-soon': { state: 'paused', notes: { ...NO_NOTES, pause_minutes: 0 } },
  'notes-quiet': { ...UNFINISHED, notes: { ...NO_NOTES, quiet_hours: ['22:00', '07:00'] } },
  'notes-off-peak': { state: 'charging', battery: 80, notes: { ...NO_NOTES, off_peak: true, off_peak_from: '22:00' } },
  'notes-off-peak-no-hour': { state: 'charging', battery: 80, notes: { ...NO_NOTES, off_peak: true, map: 'map_changed' } },
  'error-open': { state: 'error', active: true, clean_open: true, room_id: null },
  error: { state: 'error', active: false, clean_open: false, room_id: null },
  // Core's error sensor says unknown (see madeSensors); the integration says whose it is.
  'error-unknown': { state: 'error', active: false, clean_open: false, room_id: null, unknown_errors: ['vacuum'] },
  offline: { clean_open: true },
};
/** The states of core's sensors that a made state changes, found by the end of their ids. */
function madeSensors(states: Hass['states'], scenario: Scenario): Hass['states'] {
  const set = (suffix: string, state: string): Hass['states'] =>
    Object.fromEntries(
      Object.entries(states)
        .filter(([id]) => id.endsWith(suffix))
        .map(([id]) => [id, { ...states[id]!, state }]),
    );
  if (scenario === 'unfinished') {
    return set('_charging', 'on');
  }
  if (scenario === 'error-open' || scenario === 'error') {
    return set('_vacuum_error', 'main_brush_jammed');
  }
  if (scenario === 'error-unknown') {
    return set('_vacuum_error', 'unknown');
  }
  return {};
}

function coreStates(cleaning: boolean, scenario: Scenario, updated: boolean): Hass['states'] {
  // Many warnings, gone after the next update; a robot that reports little has
  // nothing for the tiles while it cleans.
  const changed =
    scenario === 'warnings' ? (updated ? NO_WARNINGS : { ...ALL_WARNINGS, ...NO_SOLUTION }) : scenario === 'sparse' ? NO_TILES : scenario.startsWith('parts-') ? PARTS_SOON : {};
  return Object.fromEntries(
    CORE_VALUES.map(([key, , unit, rest, during]) => [
      coreId(key),
      {
        entity_id: coreId(key),
        state: changed[key] ?? (cleaning ? during : rest),
        attributes: unit === null ? {} : { unit_of_measurement: unit },
      },
    ]),
  );
}

/** The part of `Intl.DurationFormat` (newer than the library of TypeScript) used here. */
type DurationFormat = new (
  language: string,
  options: { style: 'narrow'; hoursDisplay?: 'always' },
) => { format(duration: { hours?: number; minutes?: number }): string };

/**
 * As Home Assistant words a duration in hours: in whole hours and minutes, short
 * ("288h 22m", "288 h i 22 min"), and "0 h" for none.
 */
function formatHours(hours: number, language: string): string {
  const minutes = Math.round(hours * 60);
  const Format = (Intl as unknown as { DurationFormat: DurationFormat }).DurationFormat;
  if (minutes === 0) {
    return new Format(language, { style: 'narrow', hoursDisplay: 'always' }).format({ hours: 0 });
  }
  return new Format(language, { style: 'narrow' }).format({
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
}

/** As Home Assistant words a state: a number in the language, with its unit. */
function formatState(entity: HassEntity, language: string): string {
  const unit = entity.attributes.unit_of_measurement;
  if (unit !== undefined && entity.state.trim() !== '' && !Number.isNaN(Number(entity.state))) {
    // The sensors of core in hours are durations.
    if (unit === 'h') {
      return formatHours(Number(entity.state), language);
    }
    const number = new Intl.NumberFormat(language).format(Number(entity.state));
    return `${number} ${unit}`;
  }
  return STATE_TEXTS[language]?.[entity.state] ?? entity.state;
}

/**
 * `changed` is called when the fake changes by itself (core answering a tap of a
 * control), so that the page gives the card a new `hass`.
 */
export function createFakeHass(scenario: Scenario, report: (text: string) => void, changed: () => void = () => {}) {
  let lost = false;
  let returns = 0;
  /** How often "Next update" was pressed. */
  let updates = 0;
  let updated = false;
  let refusedOlder = false;
  /** The state a tap of a control put the vacuum in: core's own answer to it. */
  let controlled: string | null = MADE_VACUUM[scenario] ?? null;
  /** Whether a call of a vacuum action went through: the made state of the scenario is then over. */
  let acted = false;
  /** Core's state after an action, and the live data of a clean that runs, pushed at once. */
  function moveTo(state: string): void {
    controlled = state;
    acted = true;
    setTimeout(() => livePushes.forEach((push) => push()));
  }
  /** The cleaning order the vacuum of a recording stores: none until one is saved. */
  let storedOrder: number[] = [];
  /** The settings of the rooms of a recording, and how often they were changed: their version. */
  let storedRooms: RoomRow[] | null = null;
  let roomWrites = 0;
  function roomSettings() {
    const { map, version: of, labels } = recordedRooms();
    storedRooms ??= roomTable(labels.map(({ id }) => id).sort((one, other) => one - other));
    const version = String(roomWrites).padStart(16, '0');
    return { code: 'ok', map, map_rooms_version: of, version, free_rooms: null, rooms: storedRooms, modes: ROOM_MODES };
  }
  /** The parts whose counter was reset: core has their full life from then on. */
  const resetParts = new Set<PartKey>();
  /** What the dock does, by switch: the mop dries at first where the sensor of its time says so. */
  const dock = new Map<string, boolean>([
    ['mop_drying', scenario !== 'sparse' && !(isRecorded(scenario) && ['dock-settings', 'settings'].includes(folderOf(scenario)))],
    ['mop_washing', scenario === 'dock-work' || scenario === 'dock-task'],
  ]);
  /** The job of its own that the dock does: from the tap on it, until its Stop turns the washing off. */
  let dockTask: DockTask | null = scenario === 'dock-task' ? 'clean_tray' : null;
  const recorded = isRecorded(scenario) ? loadScenario(scenario, new Date(now)) : null;
  /** A vacuum in Customize that starts rooms and zones with settings of their own, which no recording has. */
  const customStart = ['room-settings', 'room-settings-unread', 'room-settings-admins', 'room-advice-basic'].includes(scenario);
  /**
   * What a choice of a setting changed: the mode and the values held, over the
   * settings the scenario starts with. Undefined until the first choice.
   */
  let chosenMode: string | null | undefined = customStart ? 'custom' : undefined;
  const held: Held = { ...SAROS_START };
  /** What a choice set of the settings of the vacuum and its dock, by row, over those of the recording. */
  const deviceChosen = new Map<string, Pick<DeviceSettingRow, 'value' | 'time'>>();
  /** The schedules that a tap turned on or off, or deleted (null), over those of the recording. */
  const switched = new Map<string, Pick<ScheduleEntry, 'state' | 'version'> | ScheduleEntry | null>();
  let scheduleWrites = 0;
  /** Those schedules of a live payload, with the next clean worked out anew; one of the recording that runs once is the next where that says so. */
  const withSchedules = ({ schedules, rooms: names }: LivePayload): Partial<LivePayload> => {
    if (switched.size === 0 || !schedules) {
      return {};
    }
    const known = new Set(schedules.entries.map(({ id }) => id));
    const added = [...switched].flatMap(([id, entry]) => (entry && 'kind' in entry && !known.has(id) ? [entry] : []));
    const entries = [...schedules.entries, ...added]
      .flatMap((entry) => (switched.get(entry.id) === null ? [] : [{ ...entry, ...switched.get(entry.id) }]))
      .map((entry) => ({ ...entry, rooms: entry.rooms && entry.rooms.map((room) => ({ ...room, name: room.name ?? names[room.id] ?? null })) }));
    const now = wallTime(schedules.zone, new Date());
    const starts = entries.flatMap(({ id, state, kind, time, days, date: once }) => {
      // One that is stored already runs also when it is less than the 2 minutes of a Save away.
      const ahead = now && daysAhead({ date: once, time }, now);
      const stored = ahead !== null ? dateAfter(now!, ahead) : id === schedules.next?.id ? schedules.next.date : null;
      const date = once === null ? nearestDate({ time: time ?? '', once: false, days: days ?? [] }, now) : stored;
      const days_ahead = date === null || now === null ? null : (Date.parse(date) - Date.parse(now.date)) / 86_400_000;
      return state === 'on' && kind === 'clean' && days_ahead !== null ? [{ id, date: date!, time: time!, days_ahead }] : [];
    });
    const [next = null] = starts.sort((one, other) => `${one.date} ${one.time}`.localeCompare(`${other.date} ${other.time}`));
    // None is told during a clean.
    return { schedules: { ...schedules, next: schedules.next && next, entries } };
  };
  /** Whether the vacuum recognizes obstacles, as its camera shows; one that does not tell counts as if it does. */
  const recognizes = (live: LivePayload): boolean => {
    const row = live.device_settings?.camera?.rows.find(({ key }) => key === 'obstacle_recognition');
    return !row || { ...row, ...MADE_ROWS[scenario]?.(row, 'camera'), ...deviceChosen.get(row.key) }.value !== '0';
  };
  /** Those settings of a live payload, with what the choices changed, and the job the dock does. */
  const withDeviceSettings = (live: LivePayload): Partial<LivePayload> =>
    scenario === 'settings-none'
      ? { device_settings: null }
      : deviceChosen.size === 0 && dockTask === null && !MADE_ROWS[scenario]
      ? {}
      : {
          ...(dockTask && { state: 'washing_the_mop', dock_task: dockTask }),
          device_settings: Object.fromEntries(
            Object.entries(live.device_settings!).map(([group, { rows, actions }]) => [
              group,
              {
                rows: rows
                  .map((row) => ({ ...row, ...MADE_ROWS[scenario]?.(row, group), ...deviceChosen.get(row.key) }))
                  // As the integration: turning the voice assistant on stays in the Roborock app.
                  .map((row) => (row.key === 'voice_assistant' && row.value === '0' ? { ...row, blocked: row.blocked ?? ('app_only' as const) } : row))
                  // As the integration: an option of the camera may need another one, and fewer collisions recognition.
                  .map((row) => (row.key === 'collision' && !recognizes(live) ? { ...row, blocked: row.blocked ?? ('recognition_off' as const) } : row))
                  .map((row, _, all) =>
                    group === 'camera'
                      ? {
                          ...row,
                          blocked:
                            row.blocked ??
                            cameraBlock(row.key, (key) => all.find((one) => one.key === key)?.value === '1', scenario !== 'settings-camera-no-consent'),
                        }
                      : row,
                  )
                  // As the integration: these are there only while the vacuum vacuums carpets only, and while do not disturb is on.
                  .filter(({ key }) => !VACUUMING.includes(key) || (deviceChosen.get('carpet_mode')?.value ?? 'vacuum') === 'vacuum')
                  .filter(({ key }, _, all) => !SILENCED.includes(key) || all.some((row) => row.key === 'dnd' && row.value === '1')),
                actions: dockTask ? actions.map(({ key }) => ({ key, blocked: 'dock_busy' as const })) : actions,
              },
            ]),
          ),
        };
  /** How many times the card read the cleaning settings: the first answer is `ok`, the next `fresh`. */
  let cleaningReads = 0;
  /** The live payload of a recording. */
  const recordedLive = () =>
    fromRecording(() => frame().event({ type: SUBSCRIBE_LIVE, entity_id: VACUUM })) as LivePayload;
  /** The settings the scenario starts with: the made vacuum's, else those of its live payload. */
  function ownSettings(): CleaningPayload | null {
    const made = madeSettings(scenario, STARTS_IN[scenario] === undefined ? 'vac_and_mop' : STARTS_IN[scenario], SAROS_START);
    return made ?? (recorded ? recordedLive() : livePayload(scenario, updated)).cleaning ?? null;
  }
  /** The cleaning settings shown now, with what the choices changed. */
  function shownSettings(): CleaningPayload | null {
    const own = ownSettings();
    if (!own || chosenMode === undefined) {
      return own;
    }
    return {
      ...own,
      mode: chosenMode,
      settings: SELF_SETTING_MODES.includes(chosenMode ?? '') ? [] : settingsOf(chosenMode, held, own.passes_stored),
    };
  }
  /** Takes a choice as the integration does once the robot confirmed it, or answers as the scenario fails. */
  function control(message: ControlMessage): object {
    if (message.action === 'reset_part') {
      if (scenario === 'parts-fails') {
        return { code: 'timeout' };
      }
      report(`answered ${CONTROL} reset_part ${message.part}`);
      resetParts.add(message.part!);
      // Core reads the counters a moment later.
      setTimeout(changed, ANSWER_MS);
      return { code: 'ok' };
    }
    if (message.action === 'switch_schedule' || message.action === 'delete_schedule') {
      if (scenario === 'control-fails') {
        return { code: 'timeout' };
      }
      report(`answered ${CONTROL} ${message.action}`);
      const { schedule: id, on } = message;
      scheduleWrites += 1;
      const version = String(scheduleWrites).padStart(16, '0');
      switched.set(id!, message.action === 'delete_schedule' ? null : { ...switched.get(id!), state: on ? 'on' : 'off', version });
      // As the integration: what it read back comes before its answer.
      livePushes.forEach((push) => push());
      return { code: 'ok' };
    }
    if (message.action === 'save_schedule') {
      if (scenario === 'control-fails' || scenario === 'schedules-silent') {
        return { code: 'timeout' };
      }
      report(`answered ${CONTROL} ${message.action}`);
      scheduleWrites += 1;
      const version = String(scheduleWrites).padStart(16, '0');
      const { schedule: id, time, days = null, date = null, place: chosen, values } = message as unknown as SaveCall;
      // One stored elsewhere is turned off, as the integration does it.
      const elsewhere = scenario === 'schedules-elsewhere' && chosen.kind === 'rooms';
      const place: typeof chosen = elsewhere ? { kind: 'whole_home' } : chosen;
      const saved: ScheduleEntry = {
        id, version, time, days, values, state: elsewhere ? 'off' : 'on', kind: 'clean', date: date && date.slice(5), map_name: null, edit: 'all', blocked: null,
        map: place.kind === 'rooms' ? place.map : null,
        rooms: place.kind === 'rooms' ? place.segments.map((room) => ({ id: room, name: null, on_map: true })) : [],
      };
      switched.set(id, saved);
      livePushes.forEach((push) => push());
      return elsewhere ? { code: 'saved_differently', differs: 'time_or_place', schedule: saved } : { code: 'ok', schedule: saved };
    }
    if (message.action === 'whole_home' || message.action === 'back_to_clean') {
      if (scenario === 'control-fails') {
        return { code: 'timeout' };
      }
      // As core does once the robot took it: it cleans.
      report(`answered ${CONTROL} ${message.action}`);
      moveTo('cleaning');
      setTimeout(changed);
      return { code: 'ok' };
    }
    if (message.action === 'clean_tray' || message.action === 'drain_tank') {
      // As the robot: it says that it washes the mop, and core's switch is on.
      report(`answered ${CONTROL} ${message.action}`);
      dockTask = message.action;
      dock.set('mop_washing', true);
      setTimeout(() => livePushes.forEach((push) => push()));
      setTimeout(changed);
      return { code: 'ok' };
    }
    if (message.action === 'skip' || message.action === 'add_area') {
      report([`answered ${CONTROL} ${message.action}`, ...(message.area ?? [])].join(' '));
      return { code: 'ok' };
    }
    if (message.action === 'order') {
      report(`answered ${CONTROL} order ${message.segments!.join(' ')}`);
      storedOrder = message.segments!;
      return { code: 'ok' };
    }
    if (message.action === 'set_room_settings') {
      // As the integration: only on the settings that were shown, and with those there are after it.
      if (message.settings_version !== roomSettings().version) {
        report(`refused ${CONTROL} set_room_settings`);
        return { code: 'refused', reason: 'settings_changed', room_settings: roomSettings() };
      }
      report(`answered ${CONTROL} set_room_settings ${message.rooms!.map(({ id }) => id).join(' ')}`);
      storedRooms = roomSettings().rooms.map((room) => {
        const change = message.rooms!.find(({ id }) => id === room.id);
        return change ? { ...change, own: true } : room;
      });
      roomWrites += 1;
      return { code: 'ok', room_settings: roomSettings() };
    }
    if (scenario === 'room-settings-admins' && message.action === 'reset_room_settings') {
      report(`refused ${CONTROL} reset_room_settings`);
      return { code: 'refused', reason: 'admins_only' };
    }
    if (message.action === 'reset_room_settings') {
      // As the integration: only on the settings that were shown, and not in Customize.
      if (message.settings_version !== roomSettings().version || shownSettings()?.mode === 'custom') {
        report(`refused ${CONTROL} reset_room_settings`);
        return { code: 'refused', reason: shownSettings()?.mode === 'custom' ? 'not_offered' : 'settings_changed', room_settings: roomSettings() };
      }
      report(`answered ${CONTROL} reset_room_settings`);
      storedRooms = roomSettings().rooms.map(({ id }) => unsetRoom(id));
      roomWrites += 1;
      return { code: 'ok', room_settings: roomSettings() };
    }
    if (message.action === 'rooms' || message.action === 'custom_rooms') {
      // As core does once the robot took the room clean: it cleans.
      report(`answered ${CONTROL} ${message.action} ${message.segments!.join(' ')}`);
      moveTo('cleaning');
      setTimeout(changed);
      return { code: 'ok' };
    }
    if (message.action === 'zones' || message.action === 'custom_zones') {
      // As core does once the robot took the zone clean: it cleans.
      report(`answered ${CONTROL} ${message.action} ${message.zones!.length}`);
      moveTo('cleaning');
      setTimeout(changed);
      return { code: 'ok' };
    }
    report(`answered ${CONTROL} ${message.setting}`);
    if (message.action === 'set_device_setting') {
      // As the integration: the voice assistant is turned on in the Roborock app only.
      if (message.setting === 'voice_assistant' && message.option === '1') {
        return { code: 'refused', reason: 'app_only' };
      }
      // As the integration: a choice without a time leaves the one that is set, but for the hours of off-peak charging, which core tells only while it is on.
      const before =
        deviceChosen.get(message.setting) ??
        recordedLive().device_settings?.[message.group!]?.rows.find((row) => row.key === message.setting);
      deviceChosen.set(message.setting, { value: message.option, time: message.time ?? (message.setting === 'off_peak' ? null : (before?.time ?? null)) });
      if (message.option === '0') {
        OFF_WITH[message.setting]?.forEach((key) => deviceChosen.set(key, { value: '0', time: null }));
      }
      setTimeout(() => livePushes.forEach((push) => push()));
      return { code: 'ok' };
    }
    if (scenario === 'settings-fails') {
      return FAILING[message.setting] ?? { code: 'failed' };
    }
    if (chosenMode === undefined) {
      // From here the demo holds the settings: it starts from those shown.
      const own = ownSettings();
      chosenMode = own?.mode ?? null;
      own?.settings.forEach((row) => {
        if (row.current !== null) {
          held[row.key as keyof Held] = row.current;
        }
      });
    }
    if (message.setting === 'mode') {
      chosenMode = message.option;
      if (MODE_OPTIONS[message.option]) {
        Object.assign(held, modeValues(message.option, held, message.last ?? {}));
      }
    } else {
      held[message.setting as keyof Held] = Number(message.option);
    }
    // The integration reads core again: the new values come by push.
    setTimeout(() => livePushes.forEach((push) => push()));
    return { code: 'ok' };
  }
  /** The pushes of the live subscriptions. */
  const livePushes = new Set<() => void>();
  /** The settings of a live payload, once the scenario or a choice set them. */
  const withSettings = (): Partial<LivePayload> => {
    const shown = shownSettings();
    return shown ? { cleaning: shown } : {};
  };
  /**
   * The card's read of the cleaning settings: a made vacuum answers `ok`, then
   * `fresh`; the robot of a recording, which has no Vac followed by Mop,
   * `not_needed`; the mode that is not read stays so (`busy`).
   */
  function readCleaning(): object {
    report(`answered ${READ_CLEANING}`);
    if (scenario === 'settings-unknown' && chosenMode === undefined) {
      return { read: 'busy', cleaning: null };
    }
    const shown = shownSettings();
    if (recorded) {
      return { read: 'not_needed', cleaning: shown };
    }
    cleaningReads += 1;
    return { read: cleaningReads === 1 ? 'ok' : 'fresh', cleaning: shown };
  }
  /** The state of a recorded scenario that is shown. */
  const frame = () => recorded!.frame(updates);
  /** The rooms of the map of that state. */
  const recordedRooms = () => frame().reply({ type: MAP_ROOMS, entity_id: VACUUM }) as MapRoomsPayload;
  /** A recorded scenario holds the answer to a command or subscription of the card. */
  function fromRecording(read: () => unknown): unknown {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof Error)) {
        // Refused in the recording too.
        throw error;
      }
      // A request the recording lacks is an error of the page, not a refusal.
      console.error(error.message);
      report(error.message);
      throw error;
    }
  }
  /** The photos of the made states, newest first. */
  const made: Photo[] = ['photos-refused', 'photos-expired', 'photos-broken'].includes(scenario)
    ? demoPhotos(Math.round(now / 1000))
    : ['photos-unsupported', 'photos-off', 'photos-app-off'].includes(scenario)
      ? demoPhotos(Math.round(now / 1000)).slice(0, 1)
      : [];
  /** What the card changed of the saved photos: a star, or null for a delete. */
  const changes = new Map<string, boolean | null>();
  const recordedPhotos = () =>
    fromRecording(() =>
      frame().event({ type: SUBSCRIBE_PHOTOS, entity_id: VACUUM }),
    ) as PhotosPayload;
  /** The saved photos, which the card can star and delete. */
  function savedPhotos(): Photo[] {
    return (recorded ? recordedPhotos().photos : made)
      .filter((photo) => changes.get(photo.uid) !== null)
      .map((photo) => ({ ...photo, starred: changes.get(photo.uid) ?? photo.starred }));
  }
  /** Photo subscriptions so far: each one signs its links anew. */
  let photoRounds = 0;
  /** The subscriptions that were confirmed, to be told of an update. */
  const subscribed = new Set<() => void>();
  /** Those of the photos and of the live data, to be told of a star or a delete. */
  const photoSubscribed = new Set<() => void>();

  const supported = scenario !== 'photos-unsupported';
  const saving = scenario !== 'photos-off';
  const captureOff = scenario === 'photos-app-off';
  const readable = scenario !== 'photos-unreadable';
  /** As the integration has it: saved photos, or photos that can come. */
  const photosTab = () =>
    scenario.startsWith('photos') &&
    (savedPhotos().length > 0 || (supported && (!readable || (saving && !captureOff))));

  /** The list as one subscription sees it. */
  function photosPayload(round: number): PhotosPayload {
    if (recorded) {
      return {
        ...recordedPhotos(),
        photos: savedPhotos().map((photo) => ({ ...photo, url: `${photo.url}#${round}` })),
      };
    }
    return {
      supported,
      saving,
      capture_off: captureOff,
      readable,
      keep_days: 7,
      max_unstarred: 500,
      // The links of the first list have expired in one scenario, and never load
      // in another: three pictures fail.
      photos: savedPhotos().map((photo, index) => ({
        ...photo,
        url:
          ((scenario === 'photos-expired' && round === 1) || scenario === 'photos-broken') &&
          index < 3
            ? `${BROKEN_PICTURE}${photo.uid}-${round}`
            : photoLink(photo, round),
      })),
    };
  }

  /** Stars or deletes a photo, tells the subscriptions first, as Home Assistant does. */
  function changePhoto(type: string, uid: string, starred: boolean): null {
    if (scenario === 'photos-refused') {
      throw { code: 'unavailable' };
    }
    if (scenario === 'photos-admins' && type === PHOTO_DELETE) {
      throw { code: 'admins_only' };
    }
    if (!savedPhotos().some((photo) => photo.uid === uid)) {
      throw { code: 'not_found' };
    }
    changes.set(uid, type === PHOTO_DELETE ? null : starred);
    photoSubscribed.forEach((push) => push());
    report(`answered ${type}`);
    return null;
  }
  const listeners = { ready: new Set<() => void>(), disconnected: new Set<() => void>() };

  /** Whether the integration is there: in one scenario only after "Next update". */
  const loaded = () => scenario !== 'no-integration' || updated;

  /** The code Home Assistant rejects a command with in this scenario, if it does. */
  function refusal(type: string, limit: number): string | null {
    if (!loaded()) {
      return 'unknown_command';
    }
    if (scenario === 'other-vacuum' || (scenario === 'record-gone' && type === RECORD)) {
      return 'not_found';
    }
    if (scenario === 'history-unavailable' && type === SUBSCRIBE_HISTORY) {
      return 'unavailable';
    }
    // The first request for more than the first page of the history.
    if (scenario === 'older-fails' && type === SUBSCRIBE_HISTORY && limit > 20 && !refusedOlder) {
      refusedOlder = true;
      return 'unavailable';
    }
    return scenario === 'unavailable'
      ? 'unavailable'
      : scenario === 'failed'
        ? 'unknown_error'
        : null;
  }

  /** Whether a command is never answered, so that waiting for it can be looked at. */
  const silent = (type: string) =>
    scenario === 'loading' ||
    (scenario === 'settings-sending' && type === CONTROL) ||
    (scenario === 'history-loading' && type === SUBSCRIBE_HISTORY) ||
    (scenario === 'record-loading' && type === RECORD);

  /** How many answers are on their way, but for those that never come. */
  let coming = 0;

  /** Answers after a moment; not over a lost connection. */
  function answer<T>(type: string, limit: number, make: () => T): Promise<T> {
    if (silent(type)) {
      return new Promise(() => {});
    }
    coming += 1;
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        // After the first message of a subscription, which its answer puts off.
        setTimeout(() => setTimeout(() => (coming -= 1)));
        try {
          if (lost) {
            // As home-assistant-js-websocket rejects for a lost connection.
            throw { error: { code: 3 } };
          }
          const code = refusal(type, limit);
          if (code) {
            throw { code };
          }
          resolve(make());
        } catch (error) {
          reject(error);
        }
      }, ANSWER_MS);
    });
  }

  const connection: HassConnection = {
    addEventListener: (type, listener) => {
      listeners[type].add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners[type].delete(listener);
    },
    subscribeMessage<T>(callback: (message: T) => void, message: object) {
      const { type, limit = 50 } = message as { type: string; limit?: number };
      const round = type === SUBSCRIBE_PHOTOS ? ++photoRounds : 0;
      const push = () => {
        let payload: unknown;
        if (type === SUBSCRIBE_PHOTOS) {
          payload = photosPayload(round);
        } else if (recorded) {
          payload = fromRecording(() => frame().event(message));
          if (scenario === 'when-cleaned' && type === SUBSCRIBE_STATISTICS) {
            payload = agedStatistics(payload as StatisticsPayload);
          }
        } else if (type === SUBSCRIBE_LIVE) {
          payload = { ...livePayload(scenario, updated), has_photos_tab: photosTab() };
        } else if (type === SUBSCRIBE_STATISTICS) {
          payload = statisticsPayload(scenario);
        } else {
          payload = historyPayload(scenario, limit);
        }
        if (type === SUBSCRIBE_LIVE) {
          // The battery drops with each return, to show that the card asked again.
          const live = payload as LivePayload;
          payload = { ...live, battery: live.battery === null ? null : live.battery - returns, ...withSettings(), ...withDeviceSettings(live), ...withSchedules(live) };
          if (customStart) {
            payload = { ...(payload as LivePayload), control_features: { ...live.control_features!, custom_start: true } };
          }
          if (scenario === 'room-settings-admins') {
            payload = { ...(payload as LivePayload), can_reset_rooms: false };
          }
          if (scenario === 'photos-admins') {
            payload = { ...(payload as LivePayload), can_delete_photos: false };
          }
          if (scenario === 'dock-work') {
            // The clean is still open while the dock washes the mop: the robot's finer state says so, no room.
            payload = { ...(payload as LivePayload), state: 'washing_the_mop', room_id: null };
          }
          if (MADE_LIVE[scenario]) {
            // Until an action went through; then a clean that runs, as the integration says it.
            const running = { active: true, clean_open: true, unknown_errors: [], state: controlled!, notes: NO_NOTES };
            payload = { ...(payload as LivePayload), ...(acted ? running : MADE_LIVE[scenario]) };
          }
          if (scenario === 'long-room') {
            const rooms = { ...live.rooms, [String(live.room_id)]: LONG_ROOM };
            payload = { ...(payload as LivePayload), rooms };
          }
          if (scenario === 'new-grid' && updated) {
            payload = { ...(payload as LivePayload), map_rooms_version: NEW_GRID, map_drawing: live.map_drawing && { ...live.map_drawing, version: `${live.map_drawing.version}-${NEW_GRID}` } };
          }
          if (isPicture(scenario)) {
            payload = { ...(payload as LivePayload), map_drawing: null };
          }
          if (scenario === 'limits-past-map' && live.map_limits) {
            const { no_go, walls } = live.map_limits;
            payload = { ...(payload as LivePayload), map_limits: { ...live.map_limits, no_go: [...no_go!, ...PAST_MAP.no_go], walls: [...walls!, ...PAST_MAP.walls] } };
          }
          if (scenario === 'cleaning-rooms' || scenario === 'cleaning-rooms-picture') {
            const ids = Object.keys(live.rooms).filter((id) => TASK_ROOMS.includes(live.rooms[id]));
            payload = { ...(payload as LivePayload), task_rooms: ids.map(Number).sort((a, b) => a - b) };
          }
        }
        callback(payload as T);
      };
      return answer(type, limit, () => {
        // Home Assistant confirms the subscription before the first message.
        setTimeout(push);
        subscribed.add(push);
        // The live data tells whether the Photos tab is there.
        if (type === SUBSCRIBE_PHOTOS || type === SUBSCRIBE_LIVE) {
          photoSubscribed.add(push);
        }
        if (type === SUBSCRIBE_LIVE) {
          livePushes.add(push);
        }
        report(`answered ${type}`);
        return () => {
          subscribed.delete(push);
          photoSubscribed.delete(push);
          livePushes.delete(push);
          return Promise.resolve();
        };
      });
    },
  };

  /** What the made states tell of the vacuum, its map and core's entities. */
  function madeStates(): Pick<Hass, 'states' | 'entities' | 'devices'> {
    const state =
      scenario === 'paused'
        ? 'paused'
        : scenario === 'control-fails'
          ? 'idle'
          : scenario === 'no-live' || livePayload(scenario, updated).active
            ? 'cleaning'
            : 'docked';
    const broken = scenario === 'broken-map' && !updated;
    return {
      states: {
        ...coreStates(state === 'cleaning', scenario, updated),
        ...Object.fromEntries(
          DOCK_SWITCHES.map((key) => [
            switchId(key),
            { entity_id: switchId(key), state: dock.get(key) ? 'on' : 'off', attributes: {} },
          ]),
        ),
        [VACUUM]: { entity_id: VACUUM, state, attributes: { friendly_name: 'Demo robot' } },
        [OTHER]: { entity_id: OTHER, state, attributes: { friendly_name: 'Other vacuum' } },
        [MAP]: {
          entity_id: MAP,
          // The time of the picture: a new one has a new address.
          state: new Date(updated ? now + 1000 : now).toISOString(),
          attributes: {
            friendly_name: 'Downstairs',
            entity_picture: broken ? BROKEN_PICTURE : MAP_PICTURE,
          },
        },
      },
      entities: {
        [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'demo' },
        [OTHER]: { entity_id: OTHER, platform: 'other', device_id: 'other' },
        ...CORE_ENTITIES,
        ...DOCK_SWITCH_ENTITIES,
      },
      devices: DEVICES,
    };
  }

  /** A new object each time, as Home Assistant replaces `hass`. */
  function hass(language: string): Hass {
    const base = recorded
      ? { states: frame().states, entities: recorded.entities, devices: recorded.devices }
      : madeStates();
    if (scenario === 'cleaning-rooms' || scenario === 'cleaning-rooms-picture') {
      base.entities = {
        ...base.entities,
        [CURRENT_ROOM]: { entity_id: CURRENT_ROOM, platform: 'roborock', device_id: 'demo', translation_key: 'current_room' },
      };
      base.states = { ...base.states, [CURRENT_ROOM]: { entity_id: CURRENT_ROOM, state: ROBOT_ROOM, attributes: {} } };
    }
    const own = base.states[VACUUM];
    const device = base.entities[VACUUM]?.device_id;
    if (device) {
      base.entities = {
        ...base.entities,
        ...Object.fromEntries(
          ROUTINES.map(([id, en, pl]) => [
            id,
            { entity_id: id, platform: 'roborock', device_id: device, name: language === 'pl' ? pl : en },
          ]),
        ),
      };
      // A button never pressed reads `unknown`.
      base.states = {
        ...base.states,
        ...Object.fromEntries(ROUTINES.map(([id]) => [id, { entity_id: id, state: 'unknown', attributes: {} }])),
      };
    }
    // A recording holds the dock's switches as they were; a tap changes the ones it touched.
    const touched = recorded
      ? Object.entries(base.entities).flatMap(([id, entry]) =>
          entry.translation_key && dock.has(entry.translation_key) && base.states[id]
            ? [[id, dock.get(entry.translation_key)!] as const]
            : [],
        )
      : [];
    const full = [...resetParts].flatMap((part) => {
      const [key, hours] = PART_LIFE[part];
      const id = Object.keys(base.entities).find((one) => base.entities[one].translation_key === key);
      return id && base.states[id] ? [[id, { ...base.states[id]!, state: hours }] as const] : [];
    });
    const states = {
      ...base.states,
      ...Object.fromEntries(full),
      ...(acted ? {} : madeSensors(base.states, scenario)),
      ...Object.fromEntries(
        touched.map(([id, on]) => [id, { ...base.states[id]!, state: on ? 'on' : 'off' }]),
      ),
    };
    return {
      ...base,
      states:
        controlled !== null && own ? { ...states, [VACUUM]: { ...own, state: controlled } } : states,
      config: { components: loaded() ? ['roborock_dashboard'] : [] },
      language,
      formatEntityState: (entity) => formatState(entity, language),
      callService(domain, service, _data, target) {
        return answer('call_service', 0, () => {
          if (scenario === 'control-fails') {
            // Core's own words for a robot that does not answer.
            throw { code: 'home_assistant_error', message: `Error while calling ${service}` };
          }
          report(`answered ${domain}.${service}`);
          if (service === 'locate') {
            // The robot says where it is; nothing of its state changes.
            return;
          }
          if (domain === 'switch') {
            // The switch is found through the scenario's own registry (a recording has other ids).
            const id = [target?.entity_id].flat()[0] ?? '';
            const key = (recorded ? recorded.entities : DOCK_SWITCH_ENTITIES)[id]?.translation_key;
            if (key && (DOCK_SWITCHES as readonly string[]).includes(key)) {
              dock.set(key, service === 'turn_on');
            }
            if (key === 'mop_washing' && service === 'turn_off' && dockTask) {
              dockTask = null;
              setTimeout(() => livePushes.forEach((push) => push()));
            }
            setTimeout(changed);
            return;
          }
          // A routine of the demo starts a clean, as a start does.
          moveTo(service === 'start' || domain === 'button' ? 'cleaning' : service === 'pause' ? 'paused' : 'returning');
          // Core reads its status a moment later.
          setTimeout(changed);
        });
      },
      callWS<T>(message: object) {
        const { type, record_id, uid, starred } = message as {
          type: string;
          record_id: number;
          uid: string;
          starred: boolean;
        };
        return answer(type, 0, () => {
          if (type === PHOTO_UPDATE || type === PHOTO_DELETE) {
            return changePhoto(type, uid, starred) as T;
          }
          if (type === CONTROL) {
            return control(message as ControlMessage) as T;
          }
          if (type === READ_CLEANING) {
            return readCleaning() as T;
          }
          if (type === DEVICE_SETTINGS || type === SCHEDULES) {
            // The recording holds what was read already.
            report(`answered ${type}`);
            return { code: 'ok', ...(type === SCHEDULES && { can_save: true, takes_rooms: true, modes: SCHEDULE_MODES }) } as T;
          }
          if (type === REFRESH) {
            // Core's refresh of the state: the demo's state moves by its own script.
            report(`answered ${type}`);
            return { code: 'ok' } as T;
          }
          if (type === MAP_ROOMS && !recorded) {
            // The made states have no grid of their picture.
            report(`answered ${type}`);
            return null as T;
          }
          if (recorded && type === ROOM_SETTINGS) {
            report(`answered ${type}`);
            const { code, modes, ...read } = roomSettings();
            return (scenario === 'room-settings-unread' ? { code: 'unavailable', modes } : { code, modes, ...read }) as T;
          }
          if (recorded && type === ROOM_ADVICE) {
            report(`answered ${type}`);
            const { map, map_rooms_version, version, rooms } = roomSettings();
            const known = scenario !== 'room-advice-basic';
            return {
              code: 'ok', map, map_rooms_version, settings_version: version,
              usual: known ? { fan: 103, water: 237, route: 300, passes: 1 } : {},
              rooms: rooms.map((room, index) => advised(room, index, recordedLive().rooms[room.id], known)),
            } as T;
          }
          if (recorded && type === CLEAN_ORDER) {
            report(`answered ${type}`);
            const { map, version } = recordedRooms();
            return { code: 'ok', map, map_rooms_version: version, segments: storedOrder } as T;
          }
          if (type === RECORD_DRAWING) {
            // The recordings hold the drawings of the newest cleans and patrols only: the
            // older ones, and those of the made states, are from before their files held a plan.
            const drawing = recorded && !isPicture(scenario) && frame().drawingOf(message);
            report(`answered ${type} ${record_id}`);
            return (drawing || { code: 'none', reason: 'no_data' }) as T;
          }
          if (recorded) {
            const answered = fromRecording(() => frame().reply(message)) as T;
            report(`answered ${type}${record_id === undefined ? '' : ` ${record_id}`}`);
            if (type === MAP_DRAWING && scenario !== 'new-grid') {
              const drawing = answered as MapDrawingPayload;
              return (isPicture(scenario) ? { code: 'none', reason: 'rotated' } : scenario === 'limits-past-map' ? drawnPastMap(drawing) : drawing) as T;
            }
            if (type === MAP_DRAWING && updated) {
              return shiftedDrawing(answered as MapDrawingPayload) as T;
            }
            return type === MAP_ROOMS && scenario === 'new-grid' && updated
              ? (shiftedGrid(answered as MapRoomsPayload) as T)
              : answered;
          }
          if (type === RECORD_MAP) {
            // Only a clean that says it is pending is asked for.
            if (!allRecords.some((item) => item.record_id === record_id)) {
              throw { code: 'not_found' };
            }
            report(`answered ${type} ${record_id}`);
            return PAST_READY as T;
          }
          if (type === OBSTACLE_PHOTO) {
            // The made states have no pins of today's map.
            throw { code: 'not_found' };
          }
          if (type !== RECORD) {
            throw { code: 'unknown_command' };
          }
          const payload = recordPayload(scenario, updated, record_id) as T;
          report(`answered ${type} ${record_id}`);
          return payload;
        });
      },
      connection,
    };
  }

  const entityId =
    scenario === 'missing-entity'
      ? 'vacuum.no_such_robot'
      : scenario === 'other-vacuum'
        ? OTHER
        : scenario === 'no-entity'
          ? ''
          : VACUUM;

  /** Loses the connection and, a few seconds later, brings it back (`ready`). */
  function loseConnection(returned: () => void): void {
    lost = true;
    report(`connection lost; back in ${LOST_MS / 1000} s`);
    listeners.disconnected.forEach((listener) => listener());
    setTimeout(() => {
      lost = false;
      returns += 1;
      report('connection back (ready)');
      listeners.ready.forEach((listener) => listener());
      returned();
    }, LOST_MS);
  }

  /**
   * What Home Assistant tells by itself in time: the next state of the
   * scenario, sent to the subscriptions. The caller also sets a new `hass`.
   */
  function next(): void {
    updated = true;
    updates += 1;
    subscribed.forEach((push) => push());
  }

  return { entityId, hass, loseConnection, next, coming: () => coming };
}
