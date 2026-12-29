// The loader of the recorded scenarios, and the card mounted on every state of
// the demo: an error of a render or of the console fails it.
import { options } from 'preact';
import '../src/main';
import { CARD_TYPE, type RoborockDashboardCard } from '../src/card/element';
import { PATROL_PHOTOS, PHOTO_DELETE, PHOTO_UPDATE, SUBSCRIBE_HISTORY, SUBSCRIBE_LIVE, SUBSCRIBE_PHOTOS, RECORD } from '../src/data/client';
import type { ControlAnswer } from '../src/data/controls';
import { stubWidth } from '../src/testing/fake-hass';
import type {
  HistoryPayload,
  LivePayload,
  MapRoomsPayload,
  PhotosPayload,
  RecordPayload,
  RoomAdviceAnswer, RoomSettingsAnswer,
  ScheduleReadAnswer,
} from '../src/data/types';
import { createFakeHass, SCENARIOS, type Scenario } from './fake-hass';
import { DAY_FIELDS, FULL_DATE, ID_FIELDS, laterDay, loadScenario, RECORDED_SCENARIOS, TIME_FIELDS } from './scenarios';

interface RawFrame {
  states: Record<string, unknown>;
  events?: { request: object }[];
  replies?: { request: object }[];
}
const RAW = import.meta.glob<{ instant: string; frames: RawFrame[] }>(['./scenarios/*/frames.json', '!./scenarios/wet-dry-*/frames.json'], {
  eager: true,
  import: 'default',
});
const raw = (folder: string) => RAW[`./scenarios/${folder}/frames.json`];

const INSTANT = Date.parse(raw('past-map').instant);
const DAY_MS = 86_400_000;
/** Far enough that no shifted time is near the instant of the recordings. */
const LATER = new Date(INSTANT + 400 * DAY_MS);

const VACUUM = 'vacuum.demo_robot';
const MAP = 'image.demo_robot_downstairs';
const ask = (type: string, more: object = {}) => ({ type, entity_id: VACUUM, ...more });

/** Every value in a payload with the name of the field that holds it. */
function values(of: unknown, name = ''): [string, unknown][] {
  if (Array.isArray(of)) {
    return of.flatMap((item) => values(item, name));
  }
  if (of && typeof of === 'object') {
    return Object.entries(of).flatMap(([key, value]) => values(value, key));
  }
  return [[name, of]];
}

/** Whether a value reads as a time within forty days of the recordings. */
function nearInstant(value: unknown): boolean {
  if (typeof value === 'number') {
    return Math.abs(value * 1000 - INSTANT) < 40 * DAY_MS;
  }
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d(T|$)/.test(value) &&
    Math.abs(Date.parse(value) - INSTANT) < 40 * DAY_MS
  );
}

/** A day of the statistics, which stays as recorded. */
const isDay = (field: string, value: unknown): boolean =>
  (DAY_FIELDS as readonly string[]).includes(field) && FULL_DATE.test(String(value));

/** What the loader answers for every request of a source scenario, frame by frame. */
function everything(name: (typeof RECORDED_SCENARIOS)[number], now: Date): unknown[] {
  const data = loadScenario(name, now);
  return Array.from({ length: data.frames }, (_, index) => {
    const frame = data.frame(index);
    const recorded = raw(data.folder).frames;
    const events = recorded.flatMap((one) => one.events ?? []);
    const replies = recorded.flatMap((one) => one.replies ?? []);
    const asked = (list: { request: object }[], answer: (request: object) => unknown) =>
      list.flatMap(({ request }) => {
        try {
          return [answer(request)];
        } catch {
          // A request that only a later frame of the recording answers.
          return [];
        }
      });
    return [frame.states, asked(events, frame.event), asked(replies, frame.reply)];
  });
}

describe('the loader of the recorded scenarios', () => {
  const past = () => loadScenario('past-map', new Date(INSTANT)).frame(0);

  it('finds a reply by the value of the request, without its id and fetch', () => {
    const frame = past();
    const record = frame.reply({
      record_id: 1796551202,
      fetch: false,
      entity_id: VACUUM,
      id: 7,
      type: RECORD,
    }) as RecordPayload;
    expect(record.record_id).toBe(1796551202);
    expect(record.events!.length).toBeGreaterThan(20);
  });

  it('names a request that the recording lacks', () => {
    expect(() => past().reply(ask(RECORD, { record_id: 5 }))).toThrow(
      /past-map.*no reply.*"record_id":5/,
    );
    expect(() => past().event(ask('roborock_dashboard/subscribe_nothing'))).toThrow(/subscribe_nothing/);
  });

  it('cuts the history to the limit asked for, and keeps the total', () => {
    const history = past().event(ask(SUBSCRIBE_HISTORY, { limit: 3 })) as HistoryPayload;
    expect(history.records).toHaveLength(3);
    expect(history.total).toBe(10);
    expect(history.complete).toBe(true);
    const all = past().event(ask(SUBSCRIBE_HISTORY, { limit: 20 })) as HistoryPayload;
    expect(all.records).toHaveLength(10);
  });

  it('cuts the patrols to the same limit, and keeps their total', () => {
    const { patrols } = loadScenario('patrols', new Date(INSTANT))
      .frame(0)
      .event(ask(SUBSCRIBE_HISTORY, { limit: 2 })) as HistoryPayload;
    expect(patrols!.records.map((record) => record.clean_type)).toEqual(['video_patrol', 'pet_patrol']);
    expect(patrols!.total).toBe(4);
  });

  it('gives the photos of a patrol, and the refusal of those that are gone', () => {
    const frame = loadScenario('patrols', new Date(INSTANT)).frame(0);
    const { patrols } = frame.event(ask(SUBSCRIBE_HISTORY, { limit: 20 })) as HistoryPayload;
    const [video, pet] = patrols!.records.map(({ record_id }) => record_id);
    const photos = (record: number, point: number) => frame.reply(ask(PATROL_PHOTOS, { record, point })) as { urls: string[] };
    expect((frame.reply(ask(RECORD, { record_id: video })) as RecordPayload).past_map).toMatchObject({ photos: [1, 1] });
    expect(photos(video, 1).urls).toHaveLength(1);
    expect(photos(video, 1).urls).not.toEqual(photos(video, 0).urls);
    let refusal: unknown;
    try {
      photos(pet, 0);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toEqual({ code: 'no_photo' });
  });

  it('shifts the times, so that the newest clean is today', () => {
    const history = loadScenario('past-map', LATER)
      .frame(0)
      .event(ask(SUBSCRIBE_HISTORY, { limit: 20 })) as HistoryPayload;
    expect(history.records[0].end!.slice(0, 10)).toBe(LATER.toISOString().slice(0, 10));
    const cleaning = loadScenario('cleaning', LATER)
      .frame(0)
      .event(ask(SUBSCRIBE_LIVE)) as LivePayload;
    // Under way since an hour ago or so.
    expect(LATER.getTime() / 1000 - cleaning.begin!).toBeGreaterThan(0);
    expect(LATER.getTime() / 1000 - cleaning.begin!).toBeLessThan(2 * 3600);
  });

  it.each(RECORDED_SCENARIOS)(
    'leaves no time unshifted in "%s", and no id shifted',
    (name) => {
      const answers = everything(name, LATER);
      const unshifted = values(answers).filter(
        ([field, value]) =>
          !(ID_FIELDS as readonly string[]).includes(field) && !isDay(field, value) && nearInstant(value),
      );
      expect(unshifted).toEqual([]);
      const ids = (of: unknown) =>
        values(of).filter(([field]) => (ID_FIELDS as readonly string[]).includes(field));
      expect(ids(answers)).toEqual(ids(everything(name, new Date(INSTANT))));
      // Something was shifted at all.
      expect(values(answers).some(([field]) => (TIME_FIELDS as readonly string[]).includes(field))).toBe(
        true,
      );
    },
  );

  it('leaves the time of day of a setting as it is', () => {
    const live = loadScenario('dock-settings', LATER).frame(0).event(ask(SUBSCRIBE_LIVE)) as LivePayload;
    expect(live.device_settings!.dock!.rows.find((row) => row.key === 'dry_status')!.time).toBe('13:33');
  });

  it('moves the days of the schedules with the calendar of the vacuum, and no time of one', () => {
    const at = (now: string) =>
      (loadScenario('schedules', new Date(now)).frame(0).event(ask(SUBSCRIBE_LIVE)) as LivePayload).schedules!;
    expect(at('2026-12-07T19:30:00Z').next).toMatchObject({ date: '2026-12-08', time: '17:30', days_ahead: 1 });
    // Tomorrow for the vacuum on both sides of its midnight, which is 23:00 UTC.
    expect(at('2027-02-27T22:50:00Z').next).toMatchObject({ date: '2027-02-28', time: '17:30' });
    expect(at('2027-02-27T23:10:00Z').next).toMatchObject({ date: '2027-03-01', time: '17:30' });
    // The weekdays move too: the next clean stays on a day of its schedule, and a week later all is as recorded.
    const whenOf = ({ entries }: NonNullable<LivePayload['schedules']>) => entries.map(({ time, days }) => [time, days]);
    for (let day = 7; day <= 14; day++) {
      const { next, entries } = at(`2026-12-${`${day}`.padStart(2, '0')}T19:30:00Z`);
      const its = entries.find(({ id }) => id === next!.id)!;
      expect(its.days, next!.date).toContain(new Date(`${next!.date}T00:00:00Z`).getUTCDay());
    }
    expect(whenOf(at('2026-12-08T19:30:00Z')).slice(0, 4)).toEqual([
      ['17:30', [3, 5]], ['12:00', [0, 1, 2, 3, 4, 5, 6]], ['09:00', [0, 1]], ['08:00', [0]],
    ]);
    expect(at('2026-12-14T19:30:00Z').entries).toEqual(at('2026-12-07T19:30:00Z').entries);
  });

  it('moves a day without a year too', () => {
    expect([laterDay('12-24', 8, '2026'), laterDay('12-08', -8, '2026'), laterDay('2026-12-31', 1, '2026')]).toEqual([
      '01-01', '11-30', '2027-01-01',
    ]);
  });

  it('gives the pictures of its own scenario for the names in the recording', () => {
    const data = loadScenario('obstacles', new Date(INSTANT));
    const frame = data.frame(0);
    expect(frame.pictureUrl(MAP)).toMatch(/scenarios\/obstacles\/map-0\.png$/);
    expect(frame.states[MAP]!.attributes.entity_picture).toBe(frame.pictureUrl(MAP));
    const photos = frame.event(ask(SUBSCRIBE_PHOTOS)) as PhotosPayload;
    expect(photos.photos[0].url).toMatch(/scenarios\/obstacles\/photo-[0-9a-f]+\.jpg$/);
    const record = frame.reply(ask(RECORD, { record_id: 1796551202 })) as RecordPayload;
    expect(record.past_map).toMatchObject({
      url: expect.stringMatching(/scenarios\/obstacles\/past-map-1796551202\.png$/),
    });
  });

  it('builds the registries of the vacuum, its map and its dock', () => {
    const { entities, devices, vacuum } = loadScenario('long-clean', new Date(INSTANT));
    expect(vacuum).toBe(VACUUM);
    expect(entities[VACUUM]).toMatchObject({ platform: 'roborock', device_id: 'demo' });
    expect(entities[MAP]).toMatchObject({ platform: 'roborock', device_id: 'demo' });
    expect(entities['sensor.demo_robot_dock_strainer_time_left']).toMatchObject({
      device_id: 'demo-dock',
      translation_key: 'strainer_time_left',
    });
    expect(devices['demo-dock']!.identifiers).toEqual([['roborock', 'demo-robot_dock']]);
  });

  it('steps through the frames it names, and stays at the last one', () => {
    const live = (name: (typeof RECORDED_SCENARIOS)[number], index: number) =>
      loadScenario(name, new Date(INSTANT)).frame(index).event(ask(SUBSCRIBE_LIVE)) as LivePayload;
    // "Next update" of a clean in progress is its end; of "more-steps" one step more.
    expect(live('cleaning', 1).active).toBe(false);
    expect(live('cleaning', 9).active).toBe(false);
    expect(live('more-steps', 1).events).toHaveLength(live('more-steps', 0).events.length + 1);
    expect(live('obstacles', 2).obstacles!.items.find((item) => item.type === 'wire')!.y).toBeLessThan(
      0.2,
    );
    // A request that no later frame says anything about is answered as before.
    const added = loadScenario('new-clean', new Date(INSTANT));
    const count = (index: number) =>
      (added.frame(index).event(ask(SUBSCRIBE_HISTORY, { limit: 20 })) as HistoryPayload).records.length;
    expect([count(0), count(1)]).toEqual([10, 11]);
    expect(added.frame(1).reply(ask(RECORD, { record_id: 1796551202 }))).toBeTruthy();
  });
});

describe('the made states of the demo once Clean or Resume went through', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['unfinished', true],
    ['error-open', true],
    ['error', false],
    ['error-unknown', false],
  ] as const)('"%s" turns into a clean that runs', async (scenario, open) => {
    const fake = createFakeHass(scenario, () => {});
    const pushes: LivePayload[] = [];
    void fake
      .hass('en')
      .connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    await vi.advanceTimersByTimeAsync(500);
    expect(pushes.at(-1)).toMatchObject({ active: open, clean_open: open });
    const error = 'sensor.demo_robot_vacuum_error';
    const fails = scenario !== 'unfinished';
    expect(fake.hass('en').states[error]!.state === 'none').toBe(!fails);

    void fake.hass('en').callService('vacuum', 'start', {}, { entity_id: VACUUM }, false);
    await vi.advanceTimersByTimeAsync(500);
    // At once, without a "Next update".
    expect(pushes.at(-1)).toMatchObject({
      active: true,
      clean_open: true,
      state: 'cleaning',
      unknown_errors: [],
    });
    expect(fake.hass('en').states[error]!.state).toBe('none');
    // A later update keeps it.
    fake.next();
    await vi.advanceTimersByTimeAsync(500);
    expect(pushes.at(-1)).toMatchObject({ active: true, clean_open: true, unknown_errors: [] });
  });
});

describe('the card on every state of the demo', () => {
  const errors: unknown[] = [];
  const internal = options as unknown as {
    __e(error: unknown, ...rest: unknown[]): void;
  };
  const caught = internal.__e;
  const onError = (event: ErrorEvent) => errors.push(event.error);

  beforeEach(() => {
    errors.length = 0;
    vi.useFakeTimers({ shouldAdvanceTime: false });
    // Preact reports what a render or an effect throws here, also where nothing
    // else would tell of it.
    internal.__e = (error, ...rest) => {
      errors.push(error);
      caught(error, ...rest);
    };
    window.addEventListener('error', onError);
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    // Wide, so that History opens its newest clean by itself.
    stubWidth(1200);
  });
  afterEach(async () => {
    document.body.replaceChildren();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    internal.__e = caught;
    window.removeEventListener('error', onError);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const settle = () => vi.advanceTimersByTimeAsync(1000);

  it.each(Object.keys(SCENARIOS) as Scenario[])(
    '"%s" mounts, opens every tab and takes the next update',
    async (scenario) => {
      const fake = createFakeHass(scenario, () => {});
      const card = document.createElement(CARD_TYPE) as RoborockDashboardCard;
      card.setConfig({ type: `custom:${CARD_TYPE}`, entity: fake.entityId });
      card.hass = fake.hass('en');
      document.body.append(card);
      await settle();
      const root = card.shadowRoot!;
      const tabs = async () => {
        const names = [...root.querySelectorAll('nav button')].map((button) => button.textContent);
        for (const name of names) {
          [...root.querySelectorAll<HTMLButtonElement>('nav button')]
            .find((button) => button.textContent === name)
            ?.click();
          await settle();
          // Opening a clean of the list lets the integration be asked for it.
          root.querySelectorAll<HTMLButtonElement>('.record')[1]?.click();
          await settle();
        }
      };
      await tabs();
      fake.next();
      card.hass = fake.hass('en');
      await settle();
      await tabs();
      expect(root.querySelector('ha-card')).not.toBeNull();
      expect(errors).toEqual([]);
    },
  );
});

describe('the demo where a call of the vacuum is not confirmed', () => {
  it.each(['whole_home', 'back_to_clean'])('does not confirm %s either', async (action) => {
    const fake = createFakeHass('control-fails', () => {});
    const answer = await fake.hass('en').callWS(ask('roborock_dashboard/control', { action }));
    expect(answer).toEqual({ code: 'timeout' });
  });
});

describe('the demo of the settings of each room', () => {
  it('answers them for every room of the recorded map', async () => {
    const hass = createFakeHass('dock-settings', () => {}).hass('en');
    const rooms = await hass.callWS<MapRoomsPayload>(ask('roborock_dashboard/map_rooms'));
    const answer = await hass.callWS<RoomSettingsAnswer>(ask('roborock_dashboard/room_settings'));
    expect([answer.code, answer.map, answer.map_rooms_version]).toEqual(['ok', rooms.map, rooms.version]);
    expect(answer.rooms!.map(({ id }) => id)).toEqual(rooms.labels.map(({ id }) => id).sort((a, b) => a - b));
    expect(answer.rooms!.filter(({ own }) => !own)).toHaveLength(1);
    // Each room has values that its mode offers, or the mode's own.
    for (const { mode, ...values } of answer.rooms!) {
      for (const { key, options, default: other } of answer.modes!.find((one) => one.mode === mode)!.settings) {
        expect(options.length > 0 ? options : [other]).toContain(values[key]);
      }
    }
  });

  it('suggests settings for every room that its mode offers, and without past cleans only basic ones', async () => {
    for (const [scenario, basic] of [['room-settings', false], ['room-advice-basic', true]] as const) {
      const hass = createFakeHass(scenario, () => {}).hass('en');
      const { rooms, modes, version } = await hass.callWS<RoomSettingsAnswer>(ask('roborock_dashboard/room_settings'));
      const answer = await hass.callWS<RoomAdviceAnswer>(ask('roborock_dashboard/room_advice'));
      expect([answer.code, answer.settings_version, Object.keys(answer.usual!).length === 0]).toEqual(['ok', version, basic]);
      expect(answer.rooms!.map(({ id }) => id)).toEqual(rooms!.map(({ id }) => id));
      for (const { goals, seconds } of answer.rooms!) {
        expect(seconds.wet === null).toBe(basic);
        for (const { mode, ...values } of Object.values(goals)) {
          for (const { key, options, default: other } of modes!.find((one) => one.mode === mode)!.settings) {
            expect(options.length > 0 ? options : [other]).toContain(values[key]);
          }
        }
      }
    }
  });

  it('takes a change on the settings that were shown, and refuses one on older ones', async () => {
    const hass = createFakeHass('dock-settings', () => {}).hass('en');
    const before = await hass.callWS<RoomSettingsAnswer>(ask('roborock_dashboard/room_settings'));
    const { own, ...room } = before.rooms!.at(-1)!;
    expect(own).toBe(false);
    const change = ask('roborock_dashboard/control', {
      action: 'set_room_settings', map: before.map, map_rooms_version: before.map_rooms_version,
      settings_version: before.version, rooms: [{ ...room, fan: 104 }],
    });
    const taken = await hass.callWS<ControlAnswer>(change);
    expect(taken.code).toBe('ok');
    expect(taken.room_settings!.version).not.toBe(before.version);
    expect(taken.room_settings!.rooms).toEqual([...before.rooms!.slice(0, -1), { ...room, own: true, fan: 104 }]);
    expect(await hass.callWS(change)).toEqual({ ...taken, code: 'refused', reason: 'settings_changed' });
    expect(await hass.callWS(ask('roborock_dashboard/room_settings'))).toEqual(taken.room_settings);
  });
});

describe('the demo that starts rooms and zones with settings of their own', () => {
  it('is in Customize, says so, and cleans once it took a start', async () => {
    const fake = createFakeHass('room-settings', () => {});
    const pushes: LivePayload[] = [];
    void fake.hass('en').connection.subscribeMessage((payload) => pushes.push(payload as LivePayload), ask(SUBSCRIBE_LIVE));
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect([pushes[0].cleaning!.mode, pushes[0].control_features!.custom_start]).toEqual(['custom', true]);
    const answer = await fake.hass('en').callWS(ask('roborock_dashboard/control', { action: 'custom_rooms', segments: [16] }));
    expect(answer).toEqual({ code: 'ok' });
    expect(fake.hass('en').states['vacuum.robot'] ?? Object.values(fake.hass('en').states).find((one) => one?.entity_id.startsWith('vacuum.'))).toMatchObject({ state: 'cleaning' });
  });

  it('lets a user who is no administrator not delete them all', async () => {
    const hass = createFakeHass('room-settings-admins', () => {}).hass('en');
    const pushes: LivePayload[] = [];
    void hass.connection.subscribeMessage((payload) => pushes.push(payload as LivePayload), ask(SUBSCRIBE_LIVE));
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect([pushes[0].cleaning!.mode, pushes[0].can_reset_rooms]).toEqual(['custom', false]);
    const answer = await hass.callWS(ask('roborock_dashboard/control', { action: 'reset_room_settings' }));
    expect(answer).toEqual({ code: 'refused', reason: 'admins_only' });
  });

  it('tells the modes also where the settings of the rooms are not read', async () => {
    const answer = await createFakeHass('room-settings-unread', () => {}).hass('en').callWS<RoomSettingsAnswer>(ask('roborock_dashboard/room_settings'));
    expect(answer.code).toBe('unavailable');
    expect(answer.modes!.length).toBeGreaterThan(0);
    expect(answer.rooms).toBeUndefined();
  });
});

describe('the demo of the schedules', () => {
  it.each(['schedules', 'idle', 'cleaning'] as const)('answers the ask in "%s"', async (scenario) => {
    const hass = createFakeHass(scenario, () => {}).hass('en');
    const { modes, ...rest } = await hass.callWS<ScheduleReadAnswer>(ask('roborock_dashboard/schedules', { panel: 'schedule' }));
    expect(rest).toEqual({ code: 'ok', can_save: true, takes_rooms: true });
    expect(modes!.map(({ mode }) => mode)).toEqual(['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum']);
  });
});

describe('the demo of a change of a schedule', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('works out the next clean anew, by the clock of the vacuum', async () => {
    // A Monday evening for the vacuum.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T19:30:00Z') });
    // The demo moves its recording to the time it is loaded at.
    vi.resetModules();
    const demo = await import('./fake-hass');
    const { connection, callWS } = demo.createFakeHass('schedules', () => {}).hass('en');
    const pushed: LivePayload[] = [];
    await connection.subscribeMessage<LivePayload>((live) => pushed.push(live), ask(SUBSCRIBE_LIVE));
    await vi.waitFor(() => expect(pushed).toHaveLength(1));
    const { next, entries } = pushed[0].schedules!;
    expect(next).toMatchObject({ date: '2026-12-08', time: '17:30' });
    const { id, version, values } = entries.find((one) => one.id === next!.id)!;
    const save = async (time: string, days?: number[], date?: string) => {
      await callWS(ask('roborock_dashboard/control', {
        action: 'save_schedule', schedule: id, version, time, ...(days ? { days } : { date }), values, place: { kind: 'whole_home' },
      }));
      return pushed.at(-1)!.schedules!.next;
    };
    expect(await save('06:10', [2])).toEqual({ id, date: '2026-12-08', time: '06:10', days_ahead: 1 });
    expect(await save('23:50', [1])).toEqual({ id, date: '2026-12-07', time: '23:50', days_ahead: 0 });
    expect(await save('06:10', undefined, '2026-12-08')).toEqual({ id, date: '2026-12-08', time: '06:10', days_ahead: 1 });
    expect(pushed.at(-1)!.schedules!.entries.find((one) => one.id === id)).toMatchObject({ days: null, date: '12-08' });
    // One that is stored stays the next one until its time, also when it could not be saved any more.
    await save('20:33', undefined, '2026-12-07');
    vi.setSystemTime(new Date('2026-12-07T19:32:00Z'));
    const [other] = entries.filter((one) => one.id !== id && one.state === 'on' && one.kind === 'clean');
    await callWS(ask('roborock_dashboard/control', { action: 'switch_schedule', schedule: other.id, on: false, version: other.version }));
    expect(pushed.at(-1)!.schedules!.next).toEqual({ id, date: '2026-12-07', time: '20:33', days_ahead: 0 });
    // Another clean is sooner than one of the next Monday.
    const later = await save('00:01', [1]);
    expect(later!.id).not.toBe(id);
    expect(later!.date < '2026-12-14').toBe(true);
  });

  it('pushes it before the answer, and takes the next clean with it', async () => {
    const { connection, callWS } = createFakeHass('schedules', () => {}).hass('en');
    const pushed: LivePayload[] = [];
    await connection.subscribeMessage<LivePayload>((live) => pushed.push(live), ask(SUBSCRIBE_LIVE));
    await vi.waitFor(() => expect(pushed).toHaveLength(1));
    const { next, entries } = pushed[0].schedules!;
    const change = (action: string, more: object = {}) =>
      callWS(ask('roborock_dashboard/control', { action, schedule: next!.id, ...more }));
    expect(await change('switch_schedule', { on: false, version: '' })).toEqual({ code: 'ok' });
    const off = pushed.at(-1)!.schedules!;
    expect(off.entries.find(({ id }) => id === next!.id)!.state).toBe('off');
    expect(off.next!.id).not.toBe(next!.id);
    expect(off.entries).toHaveLength(entries.length);
    const save = { action: 'save_schedule', time: '06:10', days: [2], values: entries.find(({ id }) => id === next!.id)!.values };
    const added = { ...save, schedule: '1766570000099', version: null, place: { kind: 'rooms', map: 0, map_rooms_version: '', segments: [17] } };
    const answer = await callWS<ControlAnswer>(ask('roborock_dashboard/control', added));
    expect([answer.code, answer.schedule]).toMatchObject(['ok', { id: '1766570000099', state: 'on' }]);
    const saved = pushed.at(-1)!.schedules!;
    expect(saved.entries).toHaveLength(entries.length + 1);
    expect(saved.entries.at(-1)).toMatchObject({ time: '06:10', days: [2], state: 'on', edit: 'all', rooms: [{ id: 17, name: 'Living room', on_map: true }] });
    expect(await callWS(ask('roborock_dashboard/control', { action: 'delete_schedule', schedule: '1766570000099' }))).toEqual({ code: 'ok' });
    expect(await change('delete_schedule')).toEqual({ code: 'ok' });
    expect(pushed.at(-1)!.schedules!.entries.map(({ id }) => id)).toEqual(entries.map(({ id }) => id).filter((id) => id !== next!.id));
  });
});

describe('the demo of a Save that does not go as asked', () => {
  const saveRooms = async (scenario: Scenario) => {
    const { connection, callWS } = createFakeHass(scenario, () => {}).hass('en');
    const pushed: LivePayload[] = [];
    await connection.subscribeMessage<LivePayload>((live) => pushed.push(live), ask(SUBSCRIBE_LIVE));
    await vi.waitFor(() => expect(pushed).toHaveLength(1));
    const [first] = pushed[0].schedules!.entries;
    const answer = await callWS<ControlAnswer>(ask('roborock_dashboard/control', {
      action: 'save_schedule', schedule: first.id, version: first.version, time: '06:10', days: [2], values: first.values,
      place: { kind: 'rooms', map: 0, map_rooms_version: '', segments: [17] },
    }));
    return { answer, first, now: pushed.at(-1)!.schedules!.entries.find(({ id }) => id === first.id)! };
  };

  it('is not confirmed, and the schedule stays as it was', async () => {
    const { answer, first, now } = await saveRooms('schedules-silent');
    expect(answer).toEqual({ code: 'timeout' });
    expect(now).toEqual(first);
  });

  it('is stored as the whole home and turned off, which the list and the answer say', async () => {
    const { answer, now } = await saveRooms('schedules-elsewhere');
    expect(answer).toMatchObject({ code: 'saved_differently', differs: 'time_or_place', schedule: { version: now.version, state: 'off' } });
    expect(now).toMatchObject({ state: 'off', rooms: [], time: '06:10' });
  });
});

describe('the demo of the settings of the dock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers the read, and pushes what a choice set', async () => {
    const fake = createFakeHass('dock-settings', () => {});
    const pushes: LivePayload[] = [];
    void fake
      .hass('en')
      .connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    await vi.advanceTimersByTimeAsync(500);
    const row = (key: string) => pushes.at(-1)!.device_settings!.dock!.rows.find((one) => one.key === key);
    expect(row('dry_status')).toMatchObject({ status: 'ready', value: '1', time: '13:33' });
    const call = async (type: string, more: object) => {
      const answered = fake.hass('en').callWS(ask(type, { group: 'dock', ...more }));
      await vi.advanceTimersByTimeAsync(500);
      return answered;
    };
    expect(await call('roborock_dashboard/device_settings', {})).toEqual({ code: 'ok' });
    const change = { action: 'set_device_setting', setting: 'dry_status', option: '2', time: '06:30' };
    expect(await call('roborock_dashboard/control', change)).toEqual({ code: 'ok' });
    expect(row('dry_status')).toMatchObject({ value: '2', time: '06:30' });
    expect(row('dry_time')).toMatchObject({ value: '10800' });
    // Another choice leaves the time that was set.
    await call('roborock_dashboard/control', { ...change, option: '1', time: undefined });
    expect(row('dry_status')).toMatchObject({ value: '1', time: '06:30' });
  });

  /** The rows of carpets, floors and the camera that a made state shows, by what is said of each. */
  const madeRows = async (scenario: Scenario, change?: object) => {
    const fake = createFakeHass(scenario, () => {});
    const pushes: LivePayload[] = [];
    void fake
      .hass('en')
      .connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    await vi.advanceTimersByTimeAsync(500);
    if (change) {
      void fake.hass('en').callWS(ask('roborock_dashboard/control', { action: 'set_device_setting', ...change }));
      await vi.advanceTimersByTimeAsync(500);
    }
    const { carpet, floor, camera } = pushes.at(-1)!.device_settings!;
    return [...carpet!.rows, ...floor!.rows, ...camera!.rows];
  };
  const VACUUMING = ['carpet_first', 'carpet_boost', 'carpet_deep_clean', 'carpet_side_brush', 'carpet_wires'];
  const IN_CLEAN = ['obstacle_recognition', 'pet_care', 'obstacle_photos', 'pet_photos'];

  it.each<[Scenario, string, string[]]>([
    ['settings-clean', 'task_running', ['carpet_mode', ...VACUUMING, 'gap_clean', 'mop_again', 'heavy_dirt', 'pet_things', ...IN_CLEAN]],
    ['settings-no-map', 'map_not_saved', ['carpet_mode', ...VACUUMING]],
    ['settings-no-recognition', 'recognition_off', ['collision', 'pet_care', 'obstacle_photos', 'pet_photos']],
    ['settings-camera-no-photos', 'photos_off', ['pet_photos']],
    ['settings-camera-busy', 'camera_busy', ['obstacle_recognition', 'pet_care', 'fill_light', 'obstacle_photos', 'pet_photos']],
  ])('holds the rows back in "%s" (%s)', async (scenario, reason, keys) => {
    const rows = await madeRows(scenario);
    const blocked = rows.filter((row) => row.blocked);
    expect(blocked.map(({ key }) => key)).toEqual(keys);
    expect(new Set(blocked.map((row) => row.blocked))).toEqual(new Set([reason]));
    // Each keeps its value.
    expect(blocked.every(({ value }) => value !== null)).toBe(true);
  });

  it('judges the options of the camera as the integration does, also after a change', async () => {
    const camera = async (scenario: Scenario, change?: { setting: string; option: string }) =>
      Object.fromEntries((await madeRows(scenario, change && { group: 'camera', ...change }))
        .filter(({ key }) => ['pet_care', 'obstacle_photos', 'pet_photos'].includes(key))
        .map(({ key, value, blocked }) => [key, blocked ?? value]));
    expect(await camera('settings-camera-no-consent')).toEqual({ pet_care: '1', obstacle_photos: 'app_only', pet_photos: 'photos_off' });
    // Off takes along what cannot be without it.
    expect(await camera('device-settings', { setting: 'obstacle_recognition', option: '0' })).toEqual({ pet_care: '1', obstacle_photos: 'recognition_off', pet_photos: 'recognition_off' });
    expect(await camera('device-settings', { setting: 'pet_care', option: '0' })).toEqual({ pet_care: '0', obstacle_photos: '1', pet_photos: 'pet_care_off' });
    expect(await camera('device-settings', { setting: 'obstacle_photos', option: '0' })).toEqual({ pet_care: '1', obstacle_photos: '0', pet_photos: 'photos_off' });
    // On again brings none of them back.
    expect(await camera('settings-no-recognition', { setting: 'obstacle_recognition', option: '1' })).toEqual({ pet_care: '0', obstacle_photos: '0', pet_photos: 'pet_care_off' });
  });

  it('fewer collisions follows recognition, both ways', async () => {
    const collision = async (scenario: Scenario, option: string) =>
      (await madeRows(scenario, { group: 'camera', setting: 'obstacle_recognition', option })).find(({ key }) => key === 'collision')!.blocked;
    expect(await collision('device-settings', '0')).toBe('recognition_off');
    expect(await collision('settings-no-recognition', '1')).toBeNull();
  });

  it('refuses a delete, not a star, in "photos-admins", and says so in the live data', async () => {
    const fake = createFakeHass('photos-admins', () => {});
    const hass = fake.hass('en');
    const lives: LivePayload[] = [];
    const lists: PhotosPayload[] = [];
    void hass.connection!.subscribeMessage<LivePayload>((payload) => lives.push(payload), ask(SUBSCRIBE_LIVE));
    void hass.connection!.subscribeMessage<PhotosPayload>((payload) => lists.push(payload), ask(SUBSCRIBE_PHOTOS));
    await vi.advanceTimersByTimeAsync(500);
    expect(lives.at(-1)!.can_delete_photos).toBe(false);
    const { photos } = lists.at(-1)!;
    const { uid } = photos[0];
    const refused = expect(hass.callWS({ ...ask(PHOTO_DELETE), uid })).rejects.toEqual({ code: 'admins_only' });
    await vi.advanceTimersByTimeAsync(500);
    await refused;
    const starred = hass.callWS({ ...ask(PHOTO_UPDATE), uid, starred: true });
    await vi.advanceTimersByTimeAsync(500);
    await starred;
    expect(lists.at(-1)!.photos).toHaveLength(photos.length);
  });

  it('holds every row back, also those of the dock, in "settings-admins"', async () => {
    const fake = createFakeHass('settings-admins', () => {});
    const pushes: LivePayload[] = [];
    void fake.hass('en').connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    await vi.advanceTimersByTimeAsync(500);
    const groups = Object.values(pushes.at(-1)!.device_settings!);
    expect(groups).toHaveLength(5);
    expect(new Set(groups.flatMap(({ rows }) => rows.map(({ blocked }) => blocked)))).toEqual(new Set(['admins_only']));
  });

  it('leaves out the rows of vacuuming carpets with another choice than Vacuum only', async () => {
    const keys = (await madeRows('device-settings')).map(({ key }) => key);
    expect(keys).toEqual(expect.arrayContaining(VACUUMING));
    const avoid = await madeRows('device-settings', { group: 'carpet', setting: 'carpet_mode', option: 'avoid' });
    expect(avoid.map(({ key }) => key)).toEqual(keys.filter((key) => !VACUUMING.includes(key)));
  });

  it('shows the settings of the vacuum itself as the integration does, also after a change', async () => {
    const own = async (scenario: Scenario, ...changes: object[]) => {
      const fake = createFakeHass(scenario, () => {});
      const pushes: LivePayload[] = [];
      void fake.hass('en').connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
      await vi.advanceTimersByTimeAsync(500);
      for (const change of changes) {
        void fake.hass('en').callWS(ask('roborock_dashboard/control', { action: 'set_device_setting', group: 'robot', ...change }));
        await vi.advanceTimersByTimeAsync(500);
      }
      const { rows } = pushes.at(-1)!.device_settings!.robot!;
      return { keys: rows.map(({ key }) => key), row: (key: string) => rows.find((one) => one.key === key) };
    };
    const all = await own('device-settings');
    const silenced = ['dnd_vol', 'dnd_led', 'dnd_dust', 'dnd_dry', 'dnd_resume'];
    expect(all.keys).toEqual(expect.arrayContaining(silenced));
    expect((await own('settings-volume-odd')).row('volume')!.value).toBe('33');
    // What it silences goes with do not disturb, whose hours stay; those of off-peak charging go.
    const off = await own('settings-dnd-off');
    expect(off.keys).toEqual(all.keys.filter((key) => !silenced.includes(key)));
    expect(off.row('dnd')).toMatchObject({ value: '0', time: '22:00-07:00' });
    const on = await own('settings-dnd-off', { setting: 'dnd', option: '1', time: '23:00-06:00' });
    expect(on.keys).toEqual(all.keys);
    expect(on.row('dnd')).toMatchObject({ value: '1', time: '23:00-06:00' });
    const peak = { setting: 'off_peak', option: '1', time: '22:00-06:00' };
    expect((await own('device-settings', peak)).row('off_peak')).toMatchObject({ value: '1', time: '22:00-06:00' });
    expect((await own('device-settings', peak, { setting: 'off_peak', option: '0' })).row('off_peak')).toMatchObject({ value: '0', time: null });
    // It can be turned off only.
    expect(all.row('voice_assistant')).toMatchObject({ value: '1', blocked: null });
    expect((await own('device-settings', { setting: 'voice_assistant', option: '0' })).row('voice_assistant')).toMatchObject({ value: '0', blocked: 'app_only' });
    const fake = createFakeHass('device-settings', () => {});
    const turn = fake.hass('en').callWS(ask('roborock_dashboard/control', { action: 'set_device_setting', group: 'robot', setting: 'voice_assistant', option: '1' }));
    await vi.advanceTimersByTimeAsync(500);
    expect(await turn).toEqual({ code: 'refused', reason: 'app_only' });
  });

  it('keeps all the groups as a choice changes one row', async () => {
    const fake = createFakeHass('device-settings', () => {});
    const pushes: LivePayload[] = [];
    void fake
      .hass('en')
      .connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    await vi.advanceTimersByTimeAsync(500);
    const before = pushes.at(-1)!.device_settings!;
    expect(Object.keys(before)).toEqual(['dock', 'carpet', 'floor', 'robot', 'camera']);
    const change = { action: 'set_device_setting', group: 'floor', setting: 'clean_direction', option: '1' };
    void fake.hass('en').callWS(ask('roborock_dashboard/control', change));
    await vi.advanceTimersByTimeAsync(500);
    const after = pushes.at(-1)!.device_settings!;
    expect(after.floor!.rows[0]).toMatchObject({ key: 'clean_direction', value: '1', time: null });
    expect([after.dock, after.carpet, after.floor!.rows.slice(1)]).toEqual([before.dock, before.carpet, before.floor!.rows.slice(1)]);
  });

  it.each(['dock-settings', 'dock-task'] as const)('does a job of the dock until its Stop (%s)', async (scenario) => {
    const fake = createFakeHass(scenario, () => {});
    const pushes: LivePayload[] = [];
    void fake
      .hass('en')
      .connection!.subscribeMessage<LivePayload>((payload) => pushes.push(payload), ask(SUBSCRIBE_LIVE));
    const washing = () => {
      const { states, entities } = fake.hass('en');
      const id = Object.keys(entities).find((one) => entities[one].translation_key === 'mop_washing')!;
      return { id, on: states[id]!.state };
    };
    const shown = async () => {
      await vi.advanceTimersByTimeAsync(500);
      const { state, dock_task, device_settings } = pushes.at(-1)!;
      return [state, dock_task, device_settings!.dock!.actions.map((one) => one.blocked), washing().on];
    };
    const idle = ['charging', null, [null, null], 'off'];
    if (scenario === 'dock-settings') {
      expect(await shown()).toEqual(idle);
      void fake.hass('en').callWS(ask('roborock_dashboard/control', { action: 'clean_tray' }));
    }
    expect(await shown()).toEqual(['washing_the_mop', 'clean_tray', ['dock_busy', 'dock_busy'], 'on']);
    void fake.hass('en').callService('switch', 'turn_off', {}, { entity_id: washing().id });
    expect(await shown()).toEqual(idle);
  });
});
