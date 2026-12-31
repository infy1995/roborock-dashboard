// The contract with the integration, from the card's side. The integration's
// tests check the same files from the other side (tests/fixtures/websocket/):
// it accepts each request of commands.json, answers with exactly the payload
// examples, and refuses with the codes listed there.
import commands from '../../../tests/fixtures/websocket/commands.json';
import history from '../../../tests/fixtures/websocket/history.json';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import liveCameraSettings from '../../../tests/fixtures/websocket/live_camera_settings.json';
import liveCarpetSettings from '../../../tests/fixtures/websocket/live_carpet_settings.json';
import liveDockSettings from '../../../tests/fixtures/websocket/live_dock_settings.json';
import liveFloorSettings from '../../../tests/fixtures/websocket/live_floor_settings.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import liveModeUnknown from '../../../tests/fixtures/websocket/live_mode_unknown.json';
import liveRobotSettings from '../../../tests/fixtures/websocket/live_robot_settings.json';
import liveSchedules from '../../../tests/fixtures/websocket/live_schedules.json';
import obstaclePhoto from '../../../tests/fixtures/websocket/obstacle_photo.json';
import pastMaps from '../../../tests/fixtures/websocket/past_map.json';
import patrolPhotos from '../../../tests/fixtures/websocket/patrol_photos.json';
import photos from '../../../tests/fixtures/websocket/photos.json';
import record from '../../../tests/fixtures/websocket/record.json';
import roomAdvice from '../../../tests/fixtures/websocket/room_advice.json';
import statistics from '../../../tests/fixtures/websocket/statistics.json';
import wetDryBasic from '../../../tests/fixtures/websocket/wet_dry_basic.json';
import wetDryCleaning from '../../../tests/fixtures/websocket/wet_dry_cleaning.json';
import wetDryDocked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import wetDryDrying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import wetDryFixedModes from '../../../tests/fixtures/websocket/wet_dry_fixed_modes.json';
import wetDryHistory from '../../../tests/fixtures/websocket/wet_dry_history.json';
import wetDryOffline from '../../../tests/fixtures/websocket/wet_dry_offline.json';
import wetDryStatistics from '../../../tests/fixtures/websocket/wet_dry_statistics.json';
import { reasonText } from '../format/room-advice';
import { createTranslator } from '../i18n';
import { fakeConnection, fakeHass, mount, settle, VACUUM } from '../testing/fake-hass';
import { ErrorNotice } from '../ui/notice';
import {
  deletePhoto,
  RECORD_MAP,
  requestObstaclePhoto,
  requestPatrolPhotos,
  requestRecord,
  requestRecordMap,
  subscribeHistory,
  subscribeLive,
  subscribePhotos,
  subscribeStatistics,
  updatePhoto,
} from './client';
import {
  CONTROL,
  sendControl,
  sendRefresh,
  REFRESH,
  type RefreshCode,
  type ControlAnswer,
  type ControlCall,
  type ControlCode,
  type ControlSetting,
  type DeviceSettingInParts,
  type RefusalReason,
  type ScheduleDifference,
} from './controls';
import { DEVICE_SECTIONS, DEVICE_SETTINGS, deviceNotice, requestDeviceSettings, type DeviceReadCode, type DeviceSection } from './device-settings';
import { refusalText } from '../ui/media-viewer';
import { requestCleanOrder } from './order';
import { requestOfMap } from './map-read';
import { GOALS, ROOM_ADVICE } from './room-advice';
import { requestRoomSettings } from './room-settings';
import { READ_CLEANING, readCleaning, settingCall, type CleaningRead } from './settings';
import { usePastMap, type PastMapView } from './hooks';
import { listWetDry, parseWetDry, subscribeWetDry } from './wet-dry';
import { requestWetDry, type WetDryRequest } from './wet-dry-controls';
import { parseWetDryHistory, parseWetDryStatistics } from './wet-dry-history';
import type {
  HistoryPayload,
  CleanOrderAnswer,
  DeviceBlock,
  DeviceRowStatus,
  DeviceSettingRow,
  DockAction,
  LiveNotes,
  LivePayload,
  MapLimits,
  MapRoomsPayload,
  PastMapPayload,
  PhotosPayload,
  RecordPayload,
  RecordSummary,
  RoomAdviceAnswer,
  RoomModeSettings,
  RoomRow,
  RoomSettingsAnswer,
  ScheduleBlock,
  ScheduleEntry,
  ScheduleReadAnswer,
  ScheduleReadCode,
  SchedulesPayload,
  StatisticsPayload,
  TimelineEvent,
} from './types';

const { requests, errors } = commands;
const UID = requests.photo_update.uid;
const RECORD_ID = requests.record.record_id;

/** A record's `result`, which JSON types as any string, checked to be one the card knows. */
function known<T extends { result: string }>(summary: T): T & Pick<RecordSummary, 'result'> {
  expect(['completed', 'interrupted']).toContain(summary.result);
  return summary as T & Pick<RecordSummary, 'result'>;
}

/**
 * Steps with their values checked to be numbers. JSON types the values of a
 * list of steps as possibly undefined, as not every step has every field.
 */
function steps(
  events: { time: number; type: string; raw_type: number; values: Record<string, number | undefined> }[],
): TimelineEvent[] {
  for (const { values } of events) {
    expect(Object.values(values).every((value) => typeof value === 'number')).toBe(true);
  }
  return events as TimelineEvent[];
}

/** The fixture's words are any text to TypeScript; every other field is checked against the card's type. */
type RoomSettingsJson = Omit<RoomSettingsAnswer, 'code' | 'modes'> & {
  code: string;
  modes?: { mode: string; settings: { key: string; options: number[]; default: number | null }[] }[];
};
type RoomModeSetting = RoomModeSettings['settings'][number];
const modesOf = (modes: NonNullable<RoomSettingsJson['modes']>): RoomModeSettings[] =>
  modes.map(({ mode, settings }) => ({
    mode,
    settings: settings.map((one) => ({ ...one, key: one.key as RoomModeSetting['key'] })),
  }));
const roomSettings = ({ modes, ...rest }: RoomSettingsJson): RoomSettingsAnswer => ({
  ...rest,
  code: rest.code as RoomSettingsAnswer['code'],
  ...(modes && { modes: modesOf(modes) }),
});

/** An entry of a schedule, its words checked to be ones the card knows; the rest is typed without a cast. */
type ScheduleJson = Omit<ScheduleEntry, 'state' | 'kind' | 'edit' | 'blocked'> &
  Record<'kind' | 'edit', string> & Record<'state' | 'blocked', string | null>;
const scheduleEntry = (entry: ScheduleJson): ScheduleEntry => {
  const states: Record<NonNullable<ScheduleEntry['state']>, true> = { on: true, off: true, disable: true };
  const kinds: Record<ScheduleEntry['kind'], true> = { clean: true, patrol: true, other: true };
  const edits: Record<ScheduleEntry['edit'], true> = { all: true, time: true, none: true };
  expect([...Object.keys(states), null]).toContain(entry.state);
  expect(Object.keys(kinds)).toContain(entry.kind);
  expect(Object.keys(edits)).toContain(entry.edit);
  expect([...commands.answers.schedules.blocks, null]).toContain(entry.blocked);
  return {
    ...entry,
    state: entry.state as ScheduleEntry['state'],
    kind: entry.kind as ScheduleEntry['kind'],
    edit: entry.edit as ScheduleEntry['edit'],
    blocked: entry.blocked as ScheduleBlock | null,
  };
};

describe('the payload examples', () => {
  // Assigned without a cast, so that `npm run typecheck` fails when an example
  // misses a field of types.ts or holds a value of another type. `Required`:
  // also the fields an older integration left out are in the examples.
  it('are what types.ts describes', () => {
    // The status is a plain string in JSON: stated here, the rest is checked.
    const kept: PastMapPayload[] = [
      { ...record.past_map, status: 'ready' },
      { ...pastMaps.ready, status: 'ready' },
      { ...pastMaps.patrol, status: 'ready' },
      { ...pastMaps.pending, status: 'pending' },
      { ...pastMaps.unavailable, status: 'unavailable' },
      { ...pastMaps.unavailable_saving_off, status: 'unavailable', reason: pastMaps.unavailable_saving_off.reason },
    ];
    // What the examples say, not what was just set above.
    expect(kept.map(({ status }) => status)).toEqual(
      [record.past_map, pastMaps.ready, pastMaps.patrol, pastMaps.pending, pastMaps.unavailable, pastMaps.unavailable_saving_off].map(
        ({ status }) => status,
      ),
    );
    expect(kept.map(({ status }) => status)).toEqual(['ready', 'ready', 'ready', 'pending', 'unavailable', 'unavailable']);
    // The pins of a past map never ask the robot for a photo, and give a link or none.
    expect(record.past_map.obstacles.items.map((pin) => pin.id)).toEqual([null, null, null]);
    // Our own photo uid goes with every pin that has one; the link only with a saved photo.
    const pins = record.past_map.obstacles.items;
    expect(pins.map((pin) => pin.photo_uid)).toEqual(['00000000000000000001', null, '00000000000000000002']);
    expect(pins[0].photo_url).toContain(`/${pins[0].photo_uid}?`);
    expect(pins.map((pin) => pin.photo_url === null)).toEqual([false, true, true]);
    const live: Required<LivePayload>[] = [liveActive, liveIdle, liveModeUnknown].map((payload) => ({
      ...payload,
      events: steps(payload.events),
    }));
    const patrols = { ...history.patrols, records: history.patrols.records.map(known) };
    const list: Required<HistoryPayload> = { ...history, records: history.records.map(known), patrols };
    // The integration keeps them apart: the card shows each list as it is.
    expect(list.records.map((summary) => summary.patrol)).toEqual([false, false, false]);
    expect(list.patrols.records.map((summary) => summary.patrol)).toEqual([true]);
    const one: Required<RecordPayload> = {
      ...known(record),
      events: steps(record.events),
      past_map: kept[0],
    };
    const saved: PhotosPayload = photos;
    expect([live.length, list.records.length, one.record_id, saved.photos.length]).toEqual([
      3,
      history.records.length,
      record.record_id,
      photos.photos.length,
    ]);
    const figures: Required<StatisticsPayload> = statistics;
    // A figure that some clean does not tell is named by its own field.
    const partial = [...figures.weeks, ...figures.months].flatMap((period) => period.partial);
    expect(partial.length).toBeGreaterThan(0);
    for (const name of partial) {
      expect(['interrupted', 'area', 'duration', 'mop_washes', 'emptyings', 'avoided']).toContain(name);
    }
  });
});

describe('the requests', () => {
  afterEach(() => vi.restoreAllMocks());

  it('subscribe as the integration expects', () => {
    const fake = fakeConnection();
    const handlers = { data: vi.fn(), error: vi.fn() };
    subscribeLive(fake.connection, VACUUM, handlers);
    subscribeHistory(fake.connection, VACUUM, requests.subscribe_history.limit, handlers);
    subscribePhotos(fake.connection, VACUUM, handlers);
    subscribeStatistics(fake.connection, VACUUM, handlers);
    expect(fake.subscriptions.map((subscription) => subscription.message)).toEqual([
      requests.subscribe_live,
      requests.subscribe_history,
      requests.subscribe_photos,
      requests.subscribe_statistics,
    ]);
  });

  it('ask for a record, change photos and ask for an obstacle photo as the integration expects', async () => {
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() =>
      Promise.resolve(obstaclePhoto.result),
    );
    const hass = fakeHass({ callWS: callWS as never });
    const handlers = { data: vi.fn(), error: vi.fn() };
    requestRecord(hass, VACUUM, RECORD_ID, handlers);
    requestRecord(hass, VACUUM, RECORD_ID, handlers, false);
    await updatePhoto(hass, VACUUM, UID, true);
    await deletePhoto(hass, VACUUM, UID);
    // The answer of the example is the link the card shows.
    expect(await requestObstaclePhoto(hass, VACUUM, UID)).toEqual(obstaclePhoto.result);
    expect(callWS.mock.calls.map(([message]) => message)).toEqual([
      requests.record,
      requests.record_without_fetch,
      requests.photo_update,
      requests.photo_delete,
      requests.obstacle_photo,
    ]);
  });

  it('tell a delete that only an administrator may do from the other refusals of a photo change', () => {
    expect(errors.photo_delete).toEqual(['admins_only', 'not_found', 'unavailable']);
    expect(errors.photo_update).toEqual(errors.photo_delete);
    expect(errors.photo_delete.map((code) => refusalText(code, createTranslator('en')))).toEqual([
      'Only a Home Assistant administrator can delete photos.',
      'This photo was already deleted.',
      null,
    ]);
  });

  it('ask for the map of a past clean as the integration expects', async () => {
    expect(requests.record_map).toEqual({
      type: 'roborock_dashboard/record_map',
      entity_id: requests.record.entity_id,
      record_id: RECORD_ID,
    });
    expect(requests.record_map_without_fetch).toEqual({ ...requests.record_map, fetch: false });
    expect(RECORD_MAP).toBe(requests.record_map.type);
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() =>
      Promise.resolve(pastMaps.ready),
    );
    const hass = fakeHass({ callWS: callWS as never });
    // The answer of the example is what the card shows.
    expect(await requestRecordMap(hass, VACUUM, RECORD_ID)).toEqual(pastMaps.ready);
    await requestRecordMap(hass, VACUUM, RECORD_ID, true);
    await requestRecordMap(hass, VACUUM, RECORD_ID, false);
    expect(callWS.mock.calls.map(([message]) => message)).toEqual([
      requests.record_map,
      requests.record_map,
      requests.record_map_without_fetch,
    ]);
    expect(errors.record_map).toEqual(['busy', 'not_found', 'unavailable']);
    expect(pastMaps.busy.code).toBe('busy');
    expect(errors.record_map).toContain(pastMaps.busy.code);
  });

  it.each(errors.record_map)('report the code %s of a refusal of the map of a past clean', async (code) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const hass = fakeHass({
      callWS: (() => Promise.reject({ code, message: 'No map of this clean now' })) as never,
    });
    expect(await requestRecordMap(hass, VACUUM, RECORD_ID)).toEqual({ code });
    // By code only: neither the message nor the clean is logged.
    expect(debug.mock.calls).toEqual([
      ['roborock-dashboard-card: %s failed: %s', 'roborock_dashboard/record_map', code],
    ]);
  });

  it('report the code of the refusal of the example', async () => {
    const hass = fakeHass({ callWS: (() => Promise.reject(obstaclePhoto.error)) as never });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    expect(await requestObstaclePhoto(hass, VACUUM, UID)).toEqual({ code: obstaclePhoto.error.code });
  });

  it('ask for the photos of a patrol as the integration expects', async () => {
    // The place asked for is one of those the map of the patrol tells.
    const kept: PastMapPayload = { ...pastMaps.patrol, status: 'ready' };
    expect(kept).toMatchObject({ photos: [2, 1] });
    const { record: patrol, point } = requests.patrol_photos;
    expect(pastMaps.patrol.photos[point]).toBe(patrolPhotos.result.urls.length);
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(patrolPhotos.result));
    expect(await requestPatrolPhotos(fakeHass({ callWS: callWS as never }), VACUUM, patrol, point)).toEqual(patrolPhotos.result);
    expect(callWS.mock.calls).toEqual([[requests.patrol_photos]]);
    expect(errors.patrol_photos).toContain(patrolPhotos.error.code);
  });

  it.each(errors.patrol_photos)('report the code %s of a refusal of the photos of a patrol', async (code) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const hass = fakeHass({ callWS: (() => Promise.reject({ code, message: 'No photos of this patrol now' })) as never });
    expect(await requestPatrolPhotos(hass, VACUUM, 1700090000, 0)).toEqual({ code });
    // By code only: neither the message nor the patrol is logged.
    expect(debug.mock.calls).toEqual([
      ['roborock-dashboard-card: %s failed: %s', 'roborock_dashboard/patrol_photos', code],
    ]);
  });
});

describe('the card of a wet-dry vacuum', () => {
  const examples = { wetDryBasic, wetDryCleaning, wetDryDocked, wetDryDrying, wetDryFixedModes, wetDryOffline };

  it.each(Object.entries(examples))('takes all of the example %s as it is', (_, example) => {
    // A model without a choice of the water temperature is not sent its list, which is read as an empty one.
    const { controls } = example;
    const read = controls && {
      ...controls,
      program: { ...controls.program, choices: { temperature: [], ...controls.program.choices } },
    };
    expect(parseWetDry(example, 5)).toEqual({ ...example, controls: read, received: 5 });
  });

  // How the card asks for the two is tested with its hooks (wet-dry-history.test.tsx).
  it('takes all of the recorded cleans and their figures as they are', () => {
    const { state, ...history } = wetDryHistory;
    expect(state).toBe('ready');
    expect(parseWetDryHistory(wetDryHistory)).toEqual(history);
    const { state: other, ...figures } = wetDryStatistics;
    expect(other).toBe('ready');
    expect(parseWetDryStatistics(wetDryStatistics)).toEqual(figures);
  });

  it('asks as the integration expects', async () => {
    const { subscribe_wet_dry: subscribing, wet_dry_devices: listing } = commands.wet_dry.requests;
    const fake = fakeConnection();
    subscribeWetDry(fake.connection, subscribing.device_id, { data: vi.fn(), error: vi.fn() });
    expect(fake.subscriptions.map(({ message }) => message)).toEqual([subscribing]);
    const callWS = vi.fn(() => Promise.resolve({ devices: [subscribing.device_id] }));
    expect(await listWetDry(fakeHass({ callWS: callWS as never }))).toEqual([subscribing.device_id]);
    expect(callWS.mock.calls).toEqual([[listing]]);
  });

  const { requests: sending, answers } = commands.wet_dry;
  it.each<[object, WetDryRequest]>([
    [sending.wet_dry_control_start, { action: 'start_self_clean' }],
    [
      sending.wet_dry_control_drying,
      { action: 'set_program', setting: 'drying', value: { kind: 'quiet', minutes: null }, seen: { kind: 'fast', minutes: null } },
    ],
    [sending.wet_dry_control_minutes, { action: 'set_program', setting: 'drying', value: { kind: 'minutes', minutes: 120 }, seen: null }],
    [sending.wet_dry_control_temperature, { action: 'set_program', setting: 'temperature', value: 4, seen: 3 }],
    [sending.wet_dry_control_part, { action: 'reset_part', part: 'brush' }],
    [sending.wet_dry_control_suction, { action: 'set_cleaning', setting: 'suction', value: 4, seen: 3, mode: 1 }],
    [sending.wet_dry_control_water, { action: 'set_cleaning', setting: 'water', value: 2, seen: null, mode: 1 }],
    [sending.wet_dry_control_setting, { action: 'set_setting', setting: 'solution', value: 2, seen: 1 }],
    [sending.wet_dry_control_volume, { action: 'set_setting', setting: 'volume', value: 40, seen: null }],
    [
      sending.wet_dry_control_screen,
      {
        action: 'set_setting',
        setting: 'screen_off',
        value: { on: true, from: 1320, to: 420 },
        seen: { on: false, from: 1320, to: 420 },
      },
    ],
  ])('sends %o', async (message, request) => {
    const callWS = vi.fn(() => Promise.resolve({ code: 'ok' }));
    await requestWetDry(fakeHass({ callWS: callWS as never }), sending.wet_dry_control_start.device_id, request);
    expect(callWS.mock.calls).toEqual([[message]]);
  });

  it.each(answers.wet_dry_control)('takes the answer %o', async (answer) => {
    const hass = fakeHass({ callWS: (() => Promise.resolve(answer)) as never });
    expect(await requestWetDry(hass, 'device', { action: 'stop_drying' })).toEqual({ reason: null, needs: null, ...answer });
  });
});

describe('the control command', () => {
  afterEach(() => vi.restoreAllMocks());

  const { control: answers } = commands.answers;
  const calls: [ControlCall, object][] = [
    [{ action: 'set_setting', setting: 'fan', option: '102' }, requests.control_set_setting],
    [
      { action: 'set_setting', setting: 'mode', option: 'vac_and_mop', last: { fan: 103, water: 230, route: 304 } },
      requests.control_set_mode,
    ],
    [
      { action: 'rooms', map: 0, map_rooms_version: '208732d03d5584ab', segments: [17, 16], repeat: 1 },
      requests.control_rooms,
    ],
    [
      {
        action: 'zones',
        map: 0,
        map_rooms_version: '208732d03d5584ab',
        zones: [
          [0.1, 0.2, 0.4, 0.5],
          [0.5, 0.5, 1, 1],
        ],
        repeat: 2,
      },
      requests.control_zones,
    ],
    [{ action: 'reset_part', part: 'main_brush' }, requests.control_reset_part],
    [{ action: 'order', map: 0, map_rooms_version: '208732d03d5584ab', segments: [2, 1, 3] }, requests.control_order],
    [{ action: 'order', map: 0, map_rooms_version: '208732d03d5584ab', segments: [] }, requests.control_order_none],
    [
      { action: 'set_device_setting', group: 'dock', setting: 'smart_wash', option: '600' },
      requests.control_dock_setting,
    ],
    [
      { action: 'set_device_setting', group: 'dock', setting: 'dry_status', option: '2', time: '07:05' },
      requests.control_dock_dry_at,
    ],
    [
      { action: 'set_device_setting', group: 'carpet', setting: 'carpet_mode', option: 'cross' },
      requests.control_carpet_mode,
    ],
    [
      { action: 'set_device_setting', group: 'floor', setting: 'gap_clean', option: '1' },
      requests.control_floor_switch,
    ],
    [
      { action: 'set_device_setting', group: 'robot', setting: 'volume', option: '50' },
      requests.control_robot_volume,
    ],
    [
      { action: 'set_device_setting', group: 'robot', setting: 'dnd', option: '1', time: '22:00-07:00' },
      requests.control_robot_quiet_hours,
    ],
    [
      { action: 'set_device_setting', group: 'camera', setting: 'obstacle_photos', option: '0' },
      requests.control_camera_photos,
    ],
    [
      {
        action: 'set_room_settings',
        map: 0,
        map_rooms_version: '208732d03d5584ab',
        settings_version: commands.answers.room_settings.examples.ok.version,
        rooms: [
          { id: 3, mode: 'vac_and_mop', fan: 104, water: 203, route: 300, passes: 2 },
          { id: 2, mode: 'vacuum', fan: 102, water: 200, route: null, passes: 1 },
        ],
      },
      requests.control_room_settings,
    ],
    [
      {
        action: 'reset_room_settings',
        map: 0,
        map_rooms_version: '208732d03d5584ab',
        settings_version: commands.answers.room_settings.examples.ok.version,
      },
      requests.control_reset_room_settings,
    ],
    [
      {
        action: 'custom_rooms',
        map: 0,
        map_rooms_version: '208732d03d5584ab',
        settings_version: commands.answers.room_settings.examples.ok.version,
        segments: [3, 2],
      },
      requests.control_custom_rooms,
    ],
    [
      {
        action: 'custom_zones',
        map: 0,
        map_rooms_version: '208732d03d5584ab',
        zones: [
          [0.1, 0.2, 0.4, 0.5],
          [0.5, 0.5, 1, 1],
        ],
        settings: { mode: 'vac_and_mop', fan: 104, water: 203, route: 300, passes: 2 },
      },
      requests.control_custom_zones,
    ],
    [{ action: 'whole_home' }, requests.control_whole_home],
    [{ action: 'skip', place: requests.control_skip.place }, requests.control_skip],
    [
      {
        action: 'add_area',
        map: requests.control_add_area.map,
        area: requests.control_add_area.area as [number, number, number, number],
      },
      requests.control_add_area,
    ],
    [{ action: 'back_to_clean' }, requests.control_back_to_clean],
    [{ action: 'clean_tray' }, requests.control_clean_tray],
    [{ action: 'drain_tank' }, requests.control_drain_tank],
    [
      { action: 'switch_schedule', schedule: '1766570000001', on: false, version: '74493407751456b8' },
      requests.control_switch_schedule,
    ],
    [{ action: 'delete_schedule', schedule: '1766570000001' }, requests.control_delete_schedule],
    [
      {
        action: 'save_schedule',
        schedule: '1766570000001',
        version: '74493407751456b8',
        time: '17:43',
        days: [1, 2, 3, 4, 5],
        place: { kind: 'whole_home' },
        values: { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 },
      },
      requests.control_save_schedule,
    ],
    [
      {
        action: 'save_schedule',
        schedule: '1766570000009',
        version: null,
        time: '07:05',
        days: [0, 6],
        place: { kind: 'rooms', map: 0, map_rooms_version: '208732d03d5584ab', segments: [3, 2] },
        values: { mode: 'vacuum', fan: 102, water: 200, route: null, passes: 1 },
      },
      requests.control_save_schedule_rooms,
    ],
    [
      {
        action: 'save_schedule',
        schedule: '1766570000009',
        version: null,
        time: '15:00',
        date: '2026-12-08',
        place: { kind: 'whole_home' },
        values: { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 },
      },
      requests.control_save_schedule_once,
    ],
  ];

  it('sends each action as the integration expects', async () => {
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(answers.examples.not_allowed));
    const hass = fakeHass({ callWS: callWS as never });
    for (const [call] of calls) {
      expect(await sendControl(hass, VACUUM, call)).toEqual({ code: 'not_allowed' });
    }
    expect(callWS.mock.calls.map(([message]) => message)).toEqual(calls.map(([, request]) => request));
    expect(CONTROL).toBe(requests.control_rooms.type);
  });

  it('set_setting requests of the card match commands.json', async () => {
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(answers.examples.ok));
    const hass = fakeHass({ callWS: callWS as never });
    // As a choice of the rows builds them (data/settings.ts).
    const chosen: [ControlCall, object][] = [
      [settingCall('mode', 'vac_and_mop', { fan: 103, water: 230, route: 304 }), requests.control_set_mode],
      [settingCall('fan', '102'), requests.control_set_setting],
      [settingCall('water', '225'), requests.control_set_water],
      [settingCall('route', '304'), requests.control_set_route],
      [settingCall('passes', '2'), requests.control_set_passes],
    ];
    for (const [call] of chosen) {
      expect(await sendControl(hass, VACUUM, call)).toEqual({ code: 'ok' });
    }
    expect(callWS.mock.calls.map(([message]) => message)).toEqual(chosen.map(([, request]) => request));
  });

  it('knows every answer code and refusal reason of the integration', () => {
    // Typed without a cast: `npm run typecheck` fails when the card misses a code.
    const codes: Record<ControlCode, true> = {
      ok: true,
      not_allowed: true,
      refused: true,
      busy: true,
      unavailable: true,
      timeout: true,
      partial: true,
      failed: true,
      saved_differently: true,
    };
    const differs: Record<ScheduleDifference, true> = { time_or_place: true, settings: true };
    const reasons: Record<RefusalReason, true> = {
      map_changed: true,
      not_offered: true,
      custom_per_room: true,
      robot_busy: true,
      too_many: true,
      too_small: true,
      outside_map: true,
      place_changed: true,
      nothing_to_resume: true,
      not_docked: true,
      dock_busy: true,
      dirty_tank: true,
      map_not_saved: true,
      recognition_off: true,
      task_running: true,
      settings_changed: true,
      not_custom: true,
      app_only: true,
      camera_busy: true,
      pet_care_off: true,
      photos_off: true,
      admins_only: true,
      time_passed: true,
    };
    expect(Object.keys(codes)).toEqual(answers.codes);
    expect(Object.keys(differs)).toEqual(answers.differs);
    expect(Object.keys(reasons)).toEqual(answers.reasons);
    const refused: ControlAnswer = {
      code: 'refused',
      reason: answers.examples.refused.reason as RefusalReason,
    };
    expect(refused).toEqual(answers.examples.refused);
    // With the settings of each room, as their read answers them.
    const changed: ControlAnswer = {
      ...(answers.room_settings.settings_changed as ControlAnswer),
      room_settings: roomSettings(commands.answers.room_settings.examples.ok),
    };
    expect(Object.keys(reasons)).toContain(changed.reason);
    // The integration answers every outcome; only a malformed request is an error.
    expect(errors.control).toEqual([]);
  });

  it('reads the cleaning settings as the integration expects', async () => {
    const { read_cleaning: read } = commands.answers;
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(read.example));
    const hass = fakeHass({ callWS: callWS as never });
    expect(await readCleaning(hass, VACUUM)).toEqual(read.example);
    expect(callWS.mock.calls.map(([message]) => message)).toEqual([requests.read_cleaning]);
    expect(READ_CLEANING).toBe(requests.read_cleaning.type);
    // Typed without a cast: `npm run typecheck` fails when the card misses one.
    const reads: Record<CleaningRead, true> = {
      ok: true,
      fresh: true,
      not_needed: true,
      busy: true,
      unavailable: true,
      timeout: true,
      failed: true,
    };
    expect(Object.keys(reads)).toEqual(read.reads);
    expect(errors.read_cleaning).toEqual([]);
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const lost = fakeHass({ callWS: (() => Promise.reject(3)) as never });
    expect(await readCleaning(lost, VACUUM)).toEqual({ code: 'rejected', error: 'connection_lost' });
  });

  it('asks for one refresh as the integration expects, and knows its answers', async () => {
    const { refresh } = commands.answers;
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(refresh.examples.busy));
    const hass = fakeHass({ callWS: callWS as never });
    expect(await sendRefresh(hass, VACUUM)).toEqual(refresh.examples.busy);
    expect(callWS.mock.calls.map(([message]) => message)).toEqual([requests.refresh]);
    expect(REFRESH).toBe(requests.refresh.type);
    // Typed without a cast: `npm run typecheck` fails when the card misses one.
    const codes: Record<RefreshCode, true> = { ok: true, busy: true, unavailable: true };
    expect(Object.keys(codes)).toEqual(refresh.codes);
    expect(Object.keys(refresh.examples)).toEqual(refresh.codes);
    expect(errors.refresh).toEqual([]);
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const lost = fakeHass({ callWS: (() => Promise.reject(3)) as never });
    expect(await sendRefresh(lost, VACUUM)).toEqual({ code: 'rejected', error: 'connection_lost' });
  });

  it('asks for the settings of a group as the integration expects, and knows its answers', async () => {
    const { device_settings: read } = commands.answers;
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(read.examples.busy));
    const hass = fakeHass({ callWS: callWS as never });
    expect(await requestDeviceSettings(hass, VACUUM, 'dock')).toEqual(read.examples.busy);
    await requestDeviceSettings(hass, VACUUM, 'dock', requests.device_settings_row.row);
    await requestDeviceSettings(hass, VACUUM, 'carpet');
    await requestDeviceSettings(hass, VACUUM, 'floor');
    await requestDeviceSettings(hass, VACUUM, 'camera');
    // As sent: no `row` at all without one.
    expect(callWS.mock.calls.map(([message]) => JSON.parse(JSON.stringify(message)))).toEqual([
      requests.device_settings,
      requests.device_settings_row,
      requests.device_settings_carpet,
      requests.device_settings_floor,
      requests.device_settings_camera,
    ]);
    expect(callWS.mock.calls[0][0]).not.toHaveProperty('row');
    expect(DEVICE_SETTINGS).toBe(requests.device_settings.type);
    // Typed without a cast: `npm run typecheck` fails when the card misses one.
    const codes: Record<DeviceReadCode, true> = { ok: true, busy: true, not_offered: true, unavailable: true };
    expect(Object.keys(codes)).toEqual(read.codes);
    expect(Object.keys(read.examples)).toEqual(read.codes);
    expect(errors.device_settings).toEqual([]);
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const lost = fakeHass({ callWS: (() => Promise.reject(3)) as never });
    expect(await requestDeviceSettings(lost, VACUUM, 'dock')).toEqual({ code: 'rejected', error: 'connection_lost' });
  });

  /** The rows the card draws in these sections, in its order. */
  const keysOf = (...sections: DeviceSection[]): string[] => sections.flatMap((section) => [...DEVICE_SECTIONS[section]]);

  it('the settings of the dock are typed as the integration builds them', () => {
    const known: Record<DeviceRowStatus, true> = { ready: true, reading: true, unread: true, unasked: true };
    // The status is a plain string in JSON: checked here, the rest is typed without a cast.
    const rows: DeviceSettingRow[] = liveDockSettings.device_settings.dock.rows.map((row) => {
      expect(Object.keys(known)).toContain(row.status);
      return { ...row, status: row.status as DeviceRowStatus };
    });
    // No row of the dock is ever blocked.
    expect(rows.map((row) => row.blocked)).toEqual(rows.map(() => null));
    const blocks: Record<DeviceBlock, true> = {
      map_not_saved: true,
      recognition_off: true,
      task_running: true,
      app_only: true,
      camera_busy: true,
      pet_care_off: true,
      photos_off: true,
      admins_only: true,
    };
    expect(Object.keys(blocks)).toEqual(commands.answers.device_settings.blocks);
    // As strings in JSON too: every job, and every reason of a job or none.
    const jobs: Record<DockAction['key'], true> = { clean_tray: true, drain_tank: true };
    const reasons: Record<NonNullable<DockAction['blocked']>, true> = {
      not_docked: true,
      dock_busy: true,
      dirty_tank: true,
    };
    expect(Object.keys(answers.dock_action)).toEqual(Object.keys(reasons));
    const actions = liveDockSettings.device_settings.dock.actions as DockAction[];
    expect(actions.map(({ key }) => key)).toEqual(Object.keys(jobs));
    expect(actions.map(({ blocked }) => blocked)).toEqual([null, 'dirty_tank']);
    const live: Required<LivePayload> = {
      ...liveDockSettings,
      unknown_errors: [],
      events: [],
      device_settings: { dock: { rows, actions } },
    };
    // Every state of a row but `unasked`, in the order of the table.
    expect(live.device_settings?.dock?.rows.map(({ key, status }) => [key, status])).toEqual([
      ['smart_wash', 'ready'],
      ['wash_towel_mode', 'ready'],
      ['wash_water_temperature', 'reading'],
      ['cleaning_fluid', 'unread'],
      ['dust_collection_switch', 'ready'],
      ['dust_collection_mode', 'ready'],
      ['dry_status', 'ready'],
      ['dry_time', 'ready'],
    ]);
    expect(rows.filter(({ time }) => time !== null).map(({ key, time }) => [key, time])).toEqual([
      ['dry_status', '13:33'],
    ]);
    // The card draws each of them, in this order.
    expect(keysOf('washing', 'emptying', 'drying')).toEqual(rows.map(({ key }) => key));
    // Without a value there is nothing to choose.
    expect(rows.filter(({ value }) => value === null).map(({ options }) => options)).toEqual([[], []]);
    expect(liveIdle.device_settings).toBeNull();
  });

  it('the rooms of the current map are typed as the integration builds them', () => {
    const { example, example_none: none } = commands.answers.map_rooms;
    const rooms: MapRoomsPayload | null = example;
    expect(rooms?.labels.map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(none).toBeNull();
    expect(requests.map_rooms.type).toBe('roborock_dashboard/map_rooms');
    expect(errors.map_rooms).toEqual(['not_found']);
    // Only the version goes with the live payload; the grid is asked for.
    expect(liveActive.map_rooms_version).toBe('0123456789abcdef');
    expect(liveIdle.map_rooms_version).toBeNull();
    expect('cells' in liveActive).toBe(false);
  });

  it('the cleaning order is asked for and answered as the integration builds it', async () => {
    const { codes, examples } = commands.answers.clean_order;
    const known: Record<CleanOrderAnswer['code'], true> = {
      ok: true, unsupported: true, busy: true, timeout: true, failed: true, unavailable: true,
    };
    expect(Object.keys(known)).toEqual(codes);
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(examples.ok));
    expect(await requestCleanOrder(fakeHass({ callWS: callWS as never }), VACUUM)).toEqual(examples.ok);
    expect(callWS.mock.calls).toEqual([[requests.clean_order]]);
    expect(errors.clean_order).toEqual([]);
    const features: LivePayload['control_features'] = liveActive.control_features;
    expect(features?.order).toBe(true);
    expect(liveIdle.control_features.order).toBe(false);
  });

  it('the settings of each room are asked for and answered as the integration builds them', async () => {
    const { codes, examples } = commands.answers.room_settings;
    const known: Record<RoomSettingsAnswer['code'], true> = {
      ok: true, unsupported: true, busy: true, timeout: true, failed: true, unavailable: true,
    };
    expect(Object.keys(known)).toEqual(codes);
    // Typed as the card reads it: `npm run typecheck` fails on another shape.
    const ok = roomSettings(examples.ok) as Required<RoomSettingsAnswer>;
    expect(ok.rooms.map(({ id, own }) => [id, own])).toEqual([[1, true], [2, false], [3, true]]);
    for (const { settings } of ok.modes) {
      expect(settings.map(({ key }) => key)).toEqual(['fan', 'water', 'route', 'passes']);
    }
    const others: Record<'failed' | 'unsupported' | 'unavailable', RoomSettingsAnswer> = {
      failed: roomSettings(examples.failed),
      unsupported: roomSettings(examples.unsupported),
      unavailable: roomSettings(examples.unavailable),
    };
    expect(others.failed.modes).toEqual(ok.modes);
    expect(others.failed.rooms).toBeUndefined();
    expect(others.unsupported.modes).toBeUndefined();
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(examples.ok));
    expect(await requestRoomSettings(fakeHass({ callWS: callWS as never }), VACUUM)).toEqual(examples.ok);
    expect(callWS.mock.calls).toEqual([[requests.room_settings]]);
    expect(errors.room_settings).toEqual([]);
    const features: LivePayload['control_features'] = liveActive.control_features;
    expect([features?.room_settings, features?.custom_start]).toEqual([true, true]);
  });

  it('the settings suggested for each room are asked for and answered as the integration builds them', async () => {
    const known: Record<RoomAdviceAnswer['code'], true> = { ok: true, unsupported: true, unavailable: true };
    expect(Object.keys(known)).toEqual(roomAdvice.codes);
    // Typed as the card reads it, but for the lists that JSON cannot type.
    const ok = roomAdvice.examples.ok as RoomAdviceAnswer;
    const answers = Object.values(roomAdvice.examples).filter(({ code }) => code === 'ok') as RoomAdviceAnswer[];
    expect(answers).toHaveLength(3);
    for (const { id, kind, floor, goals, seconds } of answers.flatMap(({ rooms }) => rooms!)) {
      expect(Object.keys(goals)).toEqual(GOALS);
      expect(Object.keys(seconds)).toEqual(['dry', 'wet']);
      for (const { reasons, ...values } of Object.values(goals)) {
        expect(Object.keys(values)).toEqual(['mode', 'fan', 'water', 'route', 'passes']);
        // Each one is a reason that the card has words for; what `own` names the room has stored.
        const now: RoomRow = { id, own: true, ...values };
        for (const reason of reasons) {
          expect(reasonText(reason, { kind, floor, values, now }, createTranslator('en'), 'en')).not.toBeNull();
        }
      }
    }
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(roomAdvice.examples.ok));
    expect(await requestOfMap(fakeHass({ callWS: callWS as never }), VACUUM, ROOM_ADVICE)).toEqual(ok);
    expect(callWS.mock.calls).toEqual([[requests.room_advice]]);
    expect(errors.room_advice).toEqual([]);
    expect(commands.answers.room_settings.examples.ok.free_rooms).toBe(13);
  });

  it('the rooms of a running room clean are a sorted list or null', () => {
    const active: LivePayload['task_rooms'] = liveActive.task_rooms;
    expect(active).toEqual([16, 17]);
    expect(liveIdle.task_rooms).toBeNull();
    const limits: MapLimits = liveActive.map_limits;
    expect([limits.no_go![0].length, limits.no_mop![0].length, limits.walls![0].length]).toEqual([4, 4, 2]);
    expect(liveIdle.map_limits).toBeNull();
    // One kind that is not known, beside those that are.
    const partly: MapLimits = liveModeUnknown.map_limits;
    expect([partly.no_go, partly.no_mop, partly.walls!.length]).toEqual([[], null, 1]);
    expect(liveModeUnknown.task_rooms).toBeNull();
  });

  it('the card renders the unknown-mode live fixture', () => {
    // The rows of Vac & Mop with no mode: typed as the card reads them, the passes without options.
    const live: Required<LivePayload> = { ...liveModeUnknown, events: [] };
    const { cleaning } = live;
    expect(cleaning?.mode).toBeNull();
    expect(cleaning?.modes).toEqual(liveActive.cleaning.modes);
    expect(cleaning?.settings.map(({ key }) => key)).toEqual(['fan', 'water', 'route', 'passes']);
    expect(cleaning?.settings.map(({ options }) => options.length > 0)).toEqual([true, true, true, false]);
    // The same rows as the example of a read.
    expect(commands.answers.read_cleaning.example_mode_unknown.cleaning).toEqual(cleaning);
  });

  it('the card reads applied and unconfirmed from commands.json', async () => {
    const { partial } = commands.answers.control.examples;
    const callWS = vi.fn<(message: object) => Promise<unknown>>(() => Promise.resolve(partial));
    const hass = fakeHass({ callWS: callWS as never });
    const answer = (await sendControl(hass, VACUUM, calls[1][0])) as ControlAnswer;
    expect(answer).toEqual({ code: 'partial', applied: ['fan'], unconfirmed: ['water', 'route'] });
    // `npm run typecheck` fails when ControlAnswer lacks either list.
    const named: (ControlSetting | DeviceSettingInParts)[] = [...(answer.applied ?? []), ...(answer.unconfirmed ?? [])];
    expect(named).toEqual(['fan', 'water', 'route']);
  });

  it('the card takes a setting of the vacuum that was changed in part', () => {
    const answer: Required<Pick<ControlAnswer, 'applied' | 'unconfirmed'>> = commands.answers.control.device_setting
      .partial as { applied: ControlSetting[]; unconfirmed: DeviceSettingInParts[] };
    expect(answer).toEqual({ code: 'partial', applied: [], unconfirmed: ['carpet_mode'] });
  });

  it('the rows of the carpets are typed as the integration builds them', () => {
    const rows = liveCarpetSettings.device_settings.carpet.rows as DeviceSettingRow[];
    expect(rows.map(({ key, value }) => [key, value])).toEqual([
      ['carpet_mode', 'vacuum'],
      ['carpet_first', '0'],
      ['carpet_boost', '1'],
      ['carpet_deep_clean', '0'],
      ['carpet_side_brush', '1'],
      ['carpet_wires', '0'],
    ]);
    // The card draws each of them, in this order.
    expect(keysOf('carpets', 'vacuuming')).toEqual(rows.map(({ key }) => key));
    // In the middle of a clean the integration takes none of them.
    expect(rows.map(({ blocked }) => blocked)).toEqual(rows.map((): DeviceBlock => 'task_running'));
  });

  it('the rows of the floors are typed as the integration builds them', () => {
    const rows = liveFloorSettings.device_settings.floor.rows as DeviceSettingRow[];
    // In the middle of a clean, on a robot whose obstacle recognition is off.
    expect(rows.map(({ key, value, blocked }) => [key, value, blocked])).toEqual([
      ['clean_direction', '2', null],
      ['remove_mop', '1', null],
      ['side_brush_reach', '1', null],
      ['mop_reach', '0', null],
      ['gap_clean', '0', 'task_running'],
      ['mop_again', '1', 'task_running'],
      ['heavy_dirt', '1', 'task_running'],
      ['pet_things', '0', 'task_running'],
      ['collision', '1', 'recognition_off'],
    ]);
    expect(keysOf('driving', 'thorough', 'avoiding')).toEqual(rows.map(({ key }) => key));
  });

  it('the options of the camera come as the integration builds them', () => {
    const rows = liveCameraSettings.device_settings.camera.rows as DeviceSettingRow[];
    expect(rows.map(({ key, value, blocked }) => [key, value, blocked])).toEqual([
      ['obstacle_recognition', '1', null],
      ['pet_care', '0', null],
      ['fill_light', '1', null],
      ['obstacle_photos', '1', null],
      ['pet_photos', '0', 'pet_care_off'],
    ]);
    expect(keysOf('recognition', 'camera_photos')).toEqual(rows.map(({ key }) => key));
  });

  it('the settings of the vacuum itself come as the integration builds them', () => {
    const { rows } = liveRobotSettings.device_settings.robot;
    expect(rows.map(({ key }) => key)).toEqual([
      'volume', 'voice_assistant', 'assistant_light', 'child_lock', 'button_light', 'status_light', 'off_peak',
      'offline_map', 'dnd', 'dnd_vol', 'dnd_led', 'dnd_dust', 'dnd_dry', 'dnd_resume',
    ]);
    // The voice assistant is off: turning it on stays in the app.
    expect(rows.filter(({ blocked }) => blocked).map(({ key, blocked }) => [key, blocked])).toEqual([['voice_assistant', 'app_only']]);
    expect(keysOf('sound', 'buttons', 'battery', 'quiet')).toEqual(rows.map(({ key }) => key));
    // A volume between two steps, and the two periods.
    expect(rows[0].value).toBe('33');
    expect(rows.filter(({ time }) => time).map(({ key, time }) => [key, time])).toEqual([['off_peak', '21:30-06:00'], ['dnd', '22:00-07:00']]);
  });

  it('the notes of Now come as the integration builds them', () => {
    const said = (liveRobotSettings as unknown as LivePayload).notes;
    expect(said).toEqual({
      pause_minutes: null,
      quiet_hours: ['22:00', '07:00'],
      map: 'dock_moved',
      off_peak: true,
      off_peak_from: '22:00',
    } satisfies LiveNotes);
    const none: LiveNotes = { pause_minutes: null, quiet_hours: null, map: null, off_peak: false, off_peak_from: null };
    expect([liveActive.notes, liveIdle.notes]).toEqual([none, none]);
  });

  it('the schedules come as the integration builds them', () => {
    const blocks: Record<ScheduleBlock, true> = {
      disable: true,
      rooms_gone: true,
      zone_unknown: true,
      time_passed: true,
      admins_only: true,
    };
    expect(Object.keys(blocks)).toEqual(commands.answers.schedules.blocks);
    const entries: ScheduleEntry[] = liveSchedules.schedules.entries.map(scheduleEntry);
    const schedules: SchedulesPayload = { ...liveSchedules.schedules, status: 'ready', entries };
    expect(liveSchedules.schedules.status).toBe('ready');
    expect(schedules.next).toEqual({ id: entries[0].id, date: '2026-12-07', time: '17:43', days_ahead: 0 });
    expect(schedules.uncounted).toBe(2);
    expect([schedules.can_change, schedules.can_turn_on_other]).toEqual([true, true]);
    // What is against turning one on, by its place: a room that is gone, a time that passed, an old map.
    expect(entries.flatMap(({ blocked }, at) => (blocked === null ? [] : [[at, blocked]]))).toEqual([
      [4, 'rooms_gone'],
      [5, 'time_passed'],
      [8, 'disable'],
    ]);
    expect(entries.map(({ state, kind, time, edit }) => [state, kind, time, edit])).toEqual([
      ['on', 'clean', '17:43', 'all'],
      ['on', 'clean', '09:00', 'time'],
      ['off', 'clean', '12:00', 'none'],
      ['on', 'clean', '08:00', 'none'],
      ['off', 'clean', '10:00', 'all'],
      ['off', 'clean', '15:00', 'all'],
      ['on', 'patrol', '20:00', 'none'],
      ['off', 'other', '22:00', 'none'],
      ['disable', 'clean', '11:00', 'all'],
      ['on', 'clean', null, 'none'],
      [null, 'other', null, 'none'],
    ]);
    // One that runs once has a date and no days.
    expect(entries.filter(({ date }) => date !== null).map(({ date, days }) => [date, days])).toEqual([['12-04', null]]);
    // The whole home is no room at all; what is not understood is null.
    expect(entries[1].rooms).toEqual([]);
    expect(entries[6].rooms).toBeNull();
    // A room of another map, and one that is gone.
    expect(entries[3].rooms).toEqual([{ id: 16, name: 'Office', on_map: null }]);
    expect(entries[4].rooms?.map(({ on_map: onMap }) => onMap)).toEqual([true, false]);
    // A vacuum without a list of its schedules.
    expect(liveIdle.schedules).toBeNull();
  });

  it('the answers of a read of the schedules are the ones the card knows', () => {
    const { schedules: read } = commands.answers;
    const codes: Record<ScheduleReadCode, true> = { ok: true, busy: true, not_offered: true, unavailable: true };
    expect(Object.keys(codes)).toEqual(read.codes);
    expect(Object.keys(read.examples)).toEqual(read.codes);
    expect(errors.schedules).toEqual([]);
    expect([requests.schedules.panel, requests.schedules_now.panel]).toEqual(['schedule', 'now']);
    // What one may be set to comes with it, in the form of the modes of a room.
    const { modes } = read.examples.ok;
    const ok: Required<ScheduleReadAnswer> = { ...read.examples.ok, code: 'ok', modes: modesOf(modes) };
    expect([ok.can_save, ok.takes_rooms]).toEqual([true, true]);
    expect(ok.modes.map(({ mode }) => mode)).toEqual(['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum']);
    // SmartPlan sets all by itself.
    expect(ok.modes[0].settings.map(({ options }) => options)).toEqual([[], [], [], []]);
    // A vacuum that keeps no passes: the form keeps those an entry has, but in vac then mop.
    const passes = (answer: Pick<Required<ScheduleReadAnswer>, 'modes'>) =>
      answer.modes.map(({ mode, settings }) => [mode, settings[3]]);
    const onePass: Required<ScheduleReadAnswer> = { ...read.one_pass, code: 'ok', modes: modesOf(read.one_pass.modes) };
    expect(passes(onePass)).toEqual(
      ['vac_and_mop', 'mop', 'vacuum'].map((mode) => [mode, { key: 'passes', options: [], default: 1 }]),
    );
    expect(passes(ok)[2]).toEqual(['vac_and_mop', { key: 'passes', options: [1, 2], default: 1 }]);
    const plain: Required<ScheduleReadAnswer> = { ...read.examples.busy, code: 'busy' };
    expect([plain.can_save, plain.takes_rooms, plain.modes]).toEqual([false, false, []]);
  });

  it('a save of a schedule is answered with its entry, as the integration builds it', () => {
    const { save_schedule: saves } = answers;
    const elsewhere: ControlAnswer = {
      code: 'saved_differently',
      differs: 'time_or_place',
      schedule: scheduleEntry(saves.saved_elsewhere.schedule),
    };
    expect(elsewhere).toEqual(saves.saved_elsewhere);
    const settings: ControlAnswer = {
      code: 'saved_differently',
      differs: 'settings',
      schedule: scheduleEntry(saves.other_settings.schedule),
    };
    expect(settings).toEqual(saves.other_settings);
    // One saved for another time or place is off, one with other settings stays on.
    expect([elsewhere.schedule?.state, settings.schedule?.state]).toEqual(['off', 'on']);
    const saved = [saves.saved, saves.saved_but_off].map(({ schedule }) => scheduleEntry(schedule).state);
    expect(saved).toEqual(['on', 'off']);
    // Null: the vacuum does not have it. Missing: nothing was read of it.
    const gone: ControlAnswer = { code: 'refused', reason: 'settings_changed', schedule: null };
    expect(gone).toEqual(saves.gone);
    expect(saves.not_read).toEqual({ code: 'timeout' });
  });

  it('a refusal for who the user is comes as the integration builds it, and has its words', async () => {
    const example = answers.device_setting.admins_only;
    const hass = fakeHass({ callWS: (() => Promise.resolve(example)) as never });
    const answer = await sendControl(hass, VACUUM, calls[1][0]);
    expect(answer).toEqual(example);
    expect(deviceNotice(answer, 'carpet_first', createTranslator('en'))).toEqual([
      'Couldn\'t change "Carpets first". Only a Home Assistant administrator can change these settings.',
      'refused admins_only',
    ]);
  });

  it('passes the answer of the integration on as it is', async () => {
    const hass = fakeHass({ callWS: (() => Promise.resolve(answers.examples.refused)) as never });
    expect(await sendControl(hass, VACUUM, calls[1][0])).toEqual(answers.examples.refused);
  });

  it('reports a control that Home Assistant rejected by its code only', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const hass = fakeHass({
      callWS: (() => Promise.reject({ code: 'invalid_format', message: 'extra keys not allowed' })) as never,
    });
    expect(await sendControl(hass, VACUUM, calls[1][0])).toEqual({ code: 'rejected', error: 'invalid_format' });
    const lost = fakeHass({ callWS: (() => Promise.reject(3)) as never });
    expect(await sendControl(lost, VACUUM, calls[1][0])).toEqual({ code: 'rejected', error: 'connection_lost' });
    // Neither the vacuum nor what was asked is logged.
    expect(debug.mock.calls).toEqual([
      ['roborock-dashboard-card: %s failed: %s', CONTROL, 'invalid_format'],
      ['roborock-dashboard-card: %s failed: %s', CONTROL, 'connection_lost'],
    ]);
  });
});

describe('the refusals of the map of a past clean', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  // What the card does with each: a line, and nothing asked again.
  it.each(errors.record_map)('are told by the card as a map that could not be loaded (%s)', async (code) => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const seen: PastMapView[] = [];
    const callWS = vi.fn(() => Promise.reject({ code, message: 'No map of this clean now' }));
    const hass = fakeHass({ callWS: callWS as never });
    function Probe() {
      seen.push(usePastMap(hass, VACUUM, RECORD_ID, { status: 'pending' }, true, new Set()).view);
      return null;
    }
    await mount(<Probe />);
    await settle();
    expect(callWS.mock.calls).toEqual([[requests.record_map]]);
    expect(seen.at(-1)).toEqual({
      kind: 'fallback',
      reason: code === pastMaps.busy.code ? 'busy' : 'refused',
    });
  });
});

describe('the refusals', () => {
  afterEach(() => document.body.replaceChildren());

  it.each(errors.record)('of a record with %s have a message of their own', async (code) => {
    const t = createTranslator('en');
    const root = await mount(<ErrorNotice code={code} record t={t} />);
    expect(root.textContent).not.toBe(t('notice.failed', { code }));
    expect(root.textContent).not.toContain(code);
  });
});
