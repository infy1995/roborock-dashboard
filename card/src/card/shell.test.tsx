import { render } from 'preact';
import { act } from 'preact/test-utils';
import roomAdvice from '../../../tests/fixtures/websocket/room_advice.json';
import commands from '../../../tests/fixtures/websocket/commands.json';
import historyExample from '../../../tests/fixtures/websocket/history.json';
import recorded from '../../../tests/fixtures/websocket/live_active.json';
import liveCarpetSettings from '../../../tests/fixtures/websocket/live_carpet_settings.json';
import liveDockSettings from '../../../tests/fixtures/websocket/live_dock_settings.json';
import liveFloorSettings from '../../../tests/fixtures/websocket/live_floor_settings.json';
import recordedIdle from '../../../tests/fixtures/websocket/live_idle.json';
import liveSchedules from '../../../tests/fixtures/websocket/live_schedules.json';
import statisticsExample from '../../../tests/fixtures/websocket/statistics.json';
import type { Hass } from '../data/hass';
import { newDraft } from '../data/schedules';
import type { LivePayload, MapRoomsPayload, PastMapPayload, RecordPayload, RoomModeSettings } from '../data/types';
import { areaMm } from '../data/zones';
import { createTranslator } from '../i18n';
import {
  button,
  fakeConnection,
  fakeHass,
  MAP,
  mount,
  settle,
  stubWidth,
  texts,
  VACUUM,
} from '../testing/fake-hass';
import { finger } from '../testing/finger';
import { EMPTY_ZONE, HOUSE, HOUSE_FRAME, ROOM_ZONE } from '../testing/zones';
import type { PanelControls } from './panels';
import { PANELS, type DashboardData, type PanelDef, type PanelProps } from './panels';
import { MapPicture } from '../ui/map-picture';
import { QUICK } from '../ui/press';
import type { RoomChoice } from '../ui/room-choice';
import { CLEAN_OVER_MS } from '../data/clean-actions';
import { newCardMemory, Shell } from './shell';
import { STYLES } from '../styles/styles';
import { PastMap } from '../panels/history/past-map';
import record from '../../../tests/fixtures/websocket/record.json';

/** Without a drawing of the map, whose rooms come of `map_rooms` then; with one: shell-map.test.tsx. */
const liveActive = { ...recorded, map_drawing: undefined };
const liveIdle = { ...recordedIdle, map_drawing: undefined };

function History({ data, nav }: PanelProps) {
  const record = data.useRecord(7);
  return (
    <div>
      <p>
        history {String(nav.recordId)} {record.status}
      </p>
      <button onClick={data.loadMore}>more</button>
      <button onClick={() => nav.open('now')}>back</button>
      <button onClick={() => nav.open('history', null)}>close</button>
    </div>
  );
}

function Now({ nav }: PanelProps) {
  return (
    <div>
      <p>
        now {String(nav.available('history'))} {String(nav.recordId)}
      </p>
      <button onClick={() => nav.open('history', 7)}>details</button>
    </div>
  );
}

const both: PanelDef[] = [
  { id: 'now', titleKey: 'panel.now', icon: 'now', component: Now },
  { id: 'history', titleKey: 'panel.history', icon: 'history', component: History },
];

async function show(
  panels: readonly PanelDef[],
  more: Partial<Hass> = {},
  header: { state: string; stateText: string; controls?: boolean } = { state: 'cleaning', stateText: 'Cleaning' },
) {
  const fake = fakeConnection();
  const calls: object[] = [];
  const hass = fakeHass({
    ...more,
    connection: fake.connection,
    callWS: <T,>(message: object) => {
      calls.push(message);
      const { type } = message as { type: string };
      return Promise.resolve((type === 'roborock_dashboard/control' ? { code: 'timeout' } : {}) as T);
    },
  });
  const root = await mount(
    <Shell
      hass={hass}
      entityId={VACUUM}
      name="Robot"
      state={header.state}
      stateText={header.stateText}
      controls={header.controls}
      panels={panels}
      t={createTranslator('en')}
    />,
  );
  return { root, fake, calls };
}

describe('shell', () => {
  // The card says that the fake registry gives the vacuum no device.
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has the Now, Schedule, History, Photos and Settings panels', () => {
    expect(PANELS.map((p) => p.id)).toEqual(['now', 'schedule', 'history', 'photos', 'settings']);
  });

  it('every tab has its icon before its label', async () => {
    const { root } = await show(both);
    const tabs = [...root.querySelectorAll('nav button')];
    expect(tabs).toHaveLength(2);
    for (const tab of tabs) {
      // The icon is decoration: the label beside it names the tab.
      const first = tab.firstElementChild!;
      expect(first.matches('svg.icon[aria-hidden="true"]')).toBe(true);
      expect(tab.querySelector('.tab-label')?.textContent).toBe(tab.textContent);
    }
    expect(PANELS.map((p) => p.icon)).toEqual(['now', 'schedule', 'history', 'photos', 'settings']);
  });

  it('shows a tab per panel and switches between them', async () => {
    const { root, calls } = await show(both);
    expect(texts(root, 'nav button')).toEqual(['Now', 'History']);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Now');
    await settle(() => button(root, 'History')!.click());
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('History');
    expect(root.textContent).toContain('history null ready');
    expect(calls).toEqual([{ type: 'roborock_dashboard/record', entity_id: VACUUM, record_id: 7 }]);
    await settle(() => button(root, 'back')!.click());
    expect(root.textContent).toContain('now true null');
  });

  it('opens a record in another panel', async () => {
    const { root } = await show(both);
    await settle(() => button(root, 'details')!.click());
    expect(root.textContent).toContain('history 7');
  });

  it('keeps the opened record across tabs until it is closed', async () => {
    const { root } = await show(both);
    await settle(() => button(root, 'details')!.click());
    await settle(() => button(root, 'Now')!.click());
    expect(root.textContent).toContain('now true 7');
    await settle(() => button(root, 'History')!.click());
    expect(root.textContent).toContain('history 7');
    await settle(() => button(root, 'close')!.click());
    expect(root.textContent).toContain('history null');
  });

  it('stays when asked for a panel it does not have', async () => {
    const { root } = await show(both.slice(0, 1));
    await settle(() => button(root, 'details')!.click());
    expect(root.textContent).toContain('now false null');
  });

  it('asks for 20 more cleans at a time, up to the most the integration accepts', async () => {
    // Nothing confirms the subscriptions, which the card says as it ends them.
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { root, fake } = await show(both);
    // The first and the largest request, as the integration's tests send them.
    expect(fake.latest('history').message).toEqual(commands.requests.subscribe_history);
    await settle(() => button(root, 'History')!.click());
    await settle(() => button(root, 'more')!.click());
    expect(fake.latest('history').message.limit).toBe(40);
    for (let i = 0; i < 50; i += 1) {
      await settle(() => button(root, 'more')!.click());
    }
    expect(fake.latest('history').message).toEqual(commands.requests.subscribe_history_most);
    debug.mockRestore();
  });

  it("the header shows the state in a pill and the battery as a percent after a hidden Battery", async () => {
    const { root, fake } = await show(both);
    expect(root.querySelector('header .name')?.textContent).toBe('Robot');
    const pill = root.querySelector('header .state-pill')!;
    expect(pill.textContent).toBe('Cleaning');
    expect(pill.classList.contains('chip')).toBe(true);
    // The dot beside the words is decoration.
    expect(pill.querySelector('.chip-dot')!.getAttribute('aria-hidden')).toBe('true');
    await settle(() => fake.latest('live').send({ ...liveIdle, battery: 82 }));
    const battery = root.querySelector('header .battery')!;
    // The word is for assistive technology; what shows is the percent.
    expect(battery.querySelector('.visually-hidden')?.textContent).toBe('Battery ');
    expect(battery.textContent).toBe('Battery 82%');
    // The battery's icon comes first and is decoration.
    expect(battery.firstElementChild!.matches('svg[aria-hidden="true"]')).toBe(true);
    expect(root.querySelector('header h2')).toBeNull();
  });

  it.each([
    ['cleaning', 'chip-primary', ''],
    ['returning', 'chip-primary', ''],
    ['docked', 'chip-neutral', 'success'],
    ['error', 'chip-warning', ''],
    ['idle', 'chip-neutral', ''],
    ['something_new', 'chip-neutral', ''],
  ])("the pill's tone follows the vacuum's state (%s)", async (state, tone, dot) => {
    const { root } = await show(both, {}, { state, stateText: 'Words' });
    const pill = root.querySelector('header .state-pill')!;
    expect(pill.classList.contains(tone)).toBe(true);
    expect(pill.querySelector('.chip-dot')!.className.trim()).toBe(`chip-dot ${dot}`.trim());
  });

  it('a long state is kept whole in the pill', async () => {
    const long = 'Returning to the dock to empty the bin and wash the mop, then charging again '.repeat(3).trim();
    const { root } = await show(both, {}, { state: 'returning', stateText: long });
    // A phone cuts it on the screen only (the stylesheet; now-layout.spec): the text and the title are whole.
    const pill = root.querySelector('header .state-pill')!;
    expect(pill.textContent).toBe(long);
    expect(pill.getAttribute('title')).toBe(long);
  });

  describe('the room in the pill', () => {
    // The room the live data says the clean works in, as "This clean" names it.
    const pill = async (
      state: string,
      live: Partial<LivePayload> | null,
      text = 'Cleaning',
    ) => {
      const { root, fake } = await show(both, {}, { state, stateText: text });
      if (live !== null) {
        await settle(() => fake.latest('live').send({ ...liveActive, ...live }));
      }
      return root.querySelector('header .state-pill')!.textContent;
    };

    it('names the room of the clean while cleaning', async () => {
      expect(await pill('cleaning', {})).toBe('Cleaning · Kitchen');
    });

    it('starts the state with a capital letter before the room', async () => {
      expect(await pill('cleaning', {}, 'sprzątanie')).toBe('Sprzątanie · Kitchen');
    });

    it('names the room as the headline of "This clean" does, also by number', async () => {
      for (const live of [{ room_id: 17 }, { room_id: 40, rooms: {} }]) {
        const { root, fake } = await show(PANELS, {}, { state: 'cleaning', stateText: 'Cleaning' });
        await settle(() => fake.latest('live').send({ ...liveActive, ...live }));
        const room = root.querySelector('.this-clean-room')!.textContent;
        expect(root.querySelector('header .state-pill')!.textContent).toBe(`Cleaning · ${room}`);
      }
    });

    it('names the room of a paused clean too, as the headline does', async () => {
      expect(await pill('paused', {}, 'Paused')).toBe('Paused · Kitchen');
      const { root, fake } = await show(PANELS, {}, { state: 'paused', stateText: 'Paused' });
      await settle(() => fake.latest('live').send({ ...liveActive, room_id: 17 }));
      const room = root.querySelector('.this-clean-room')!.textContent;
      expect(root.querySelector('header .state-pill')!.textContent).toBe(`Paused · ${room}`);
    });

    it('names the room of a paused return while the clean is still open', async () => {
      // A return for low battery is a paused state with the clean open: the room it comes back to.
      expect(await pill('paused', { active: true, room_id: 16 }, 'Paused')).toBe('Paused · Kitchen');
    });

    it('says the plain state when the state reads cleaning but no clean is open, whatever room is left', async () => {
      // Core ended the clean and still says cleaning: the room is the ended clean's.
      expect(await pill('cleaning', { active: false, room_id: 16 })).toBe('Cleaning');
      expect(await pill('cleaning', { active: true, room_id: 16 })).toBe('Cleaning · Kitchen');
    });

    it('says the plain state in a paused return after the clean ended (no clean open)', async () => {
      // Core reports a paused return as paused too; the live data has no open clean then.
      expect(await pill('paused', { active: false }, 'Paused')).toBe('Paused');
      expect(await pill('paused', { active: false, room_id: 16 }, 'Paused')).toBe('Paused');
    });

    it('says the plain state in a paused zone clean and in a paused clean without a room', async () => {
      expect(await pill('paused', { room_id: 41, events: [] }, 'Paused')).toBe('Paused');
      expect(await pill('paused', { room_id: null }, 'Paused')).toBe('Paused');
      expect(await pill('paused', null, 'Paused')).toBe('Paused');
    });

    it('says the plain state in a zone clean, which the headline calls Zone cleaning', async () => {
      expect(await pill('cleaning', { room_id: 41, events: [] })).toBe('Cleaning');
    });

    it('says the plain state without a room, or before the live data came', async () => {
      expect(await pill('cleaning', { room_id: null })).toBe('Cleaning');
      expect(await pill('cleaning', null)).toBe('Cleaning');
    });

    it.each([
      ['returning', 'Returning'],
      ['docked', 'Docked'],
      ['idle', 'Idle'],
      ['error', 'Error'],
    ])('keeps the plain state while %s, though the live data names a room', async (state, text) => {
      expect(await pill(state, { clean_open: false }, text)).toBe(text);
    });

    it('keeps a long room name whole', async () => {
      const long = 'The room of the long name that goes on and on and on for a while '.repeat(3).trim();
      expect(await pill('cleaning', { rooms: { '16': long } })).toBe(`Cleaning · ${long}`);
    });
  });

  it('shows the battery the live data reports, and a dash without one', async () => {
    const { root, fake } = await show(both);
    expect(root.querySelector('.name')?.textContent).toBe('Robot');
    expect(root.querySelector('.battery')).toBeNull();
    await settle(() => fake.latest('live').send({ ...liveIdle, battery: 82 }));
    expect(root.querySelector('.battery')?.textContent).toBe('Battery 82%');
    // The icon beside it is decoration, filled to the level.
    expect(root.querySelector('.battery svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('.battery .battery-level')).not.toBeNull();
    expect(root.querySelector('.battery .battery-charging')).toBeNull();
    await settle(() => fake.latest('live').send({ ...liveIdle, battery: null }));
    expect(root.querySelector('.battery')?.textContent).toBe('Battery –');
    expect(root.querySelector('.battery .battery-level')).toBeNull();
  });

  describe('what the dock does in the pill and in the headline', () => {
    const SWITCH = 'switch.robot_mop_drying';
    const WORDS: Record<string, string> = { docked: 'Docked', returning: 'Returning to dock', cleaning: 'Cleaning', idle: 'Idle' };
    // A docked (or returning) vacuum with core's mop drying switch in the given state.
    async function dock(vacuum: string, code: string | null, drying: 'on' | 'off' | null, language = 'en', more: Partial<LivePayload> = { clean_open: false }) {
      const fake = fakeConnection();
      const hass = fakeHass({
        connection: fake.connection,
        callWS: <T,>() => Promise.resolve({} as T),
        entities: {
          [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
          ...(drying && {
            [SWITCH]: { entity_id: SWITCH, platform: 'roborock', device_id: 'dock', translation_key: 'mop_drying' },
          }),
        },
        devices: {
          robot: { identifiers: [['roborock', 'duid']] },
          dock: { identifiers: [['roborock', 'duid_dock']] },
        },
        states: {
          ...fakeHass().states,
          [VACUUM]: { entity_id: VACUUM, state: vacuum, attributes: { friendly_name: 'Robot' } },
          ...(drying && { [SWITCH]: { entity_id: SWITCH, state: drying, attributes: {} } }),
        },
      });
      const root = await mount(
        <Shell
          hass={hass}
          entityId={VACUUM}
          name="Robot"
          state={vacuum}
          stateText={WORDS[vacuum] ?? vacuum}
          panels={PANELS}
          t={createTranslator(language)}
        />,
      );
      if (code !== null) {
        await settle(() => fake.latest('live').send({ ...liveActive, state: code, room_id: null, ...more }));
      }
      const pill = root.querySelector('header .state-pill')!;
      return { root, pill, headline: root.querySelector('.this-clean-room')?.textContent };
    }

    it.each([
      ['washing_the_mop', 'Washing the mop'],
      ['washing_the_mop_2', 'Washing the mop'],
      ['emptying_the_bin', 'Emptying the bin'],
      ['docking', 'Docking'],
      ['going_to_wash_the_mop', 'Going to wash the mop'],
      ['back_to_dock_washing_duster', 'Going to wash the mop'],
      ['attaching_the_mop', 'Attaching the mop'],
      ['detaching_the_mop', 'Detaching the mop'],
    ])('says %s as "%s", in the tone of cleaning, in the pill and the headline', async (code, words) => {
      for (const vacuum of ['docked', 'returning']) {
        const { pill, headline } = await dock(vacuum, code, 'on');
        expect(pill.textContent).toBe(words);
        expect(headline).toBe(words);
        expect(pill.classList.contains('chip-primary')).toBe(true);
        expect(pill.querySelector('.chip-dot')!.className.trim()).toBe('chip-dot');
      }
    });

    it('says the words in Polish too', async () => {
      expect((await dock('docked', 'emptying_the_bin', null, 'pl')).pill.textContent).toBe('Opróżnia pojemnik');
      expect((await dock('docked', null, 'on', 'pl')).pill.textContent).toBe('W stacji · suszenie');
    });

    it("keeps Home Assistant's words for a code the card does not know, and before any live push", async () => {
      const unknown = await dock('docked', 'something_new', null);
      expect(unknown.pill.textContent).toBe('Docked');
      expect(unknown.headline).toBe('Docked');
      expect((await dock('returning', null, null)).pill.textContent).toBe('Returning to dock');
    });

    it('says in both places that the clean is unfinished, and in the pill that it charges, only while it does', async () => {
      const said = async (code: string, more: Partial<LivePayload>, language = 'en') => {
        const { pill, headline } = await dock('docked', code, 'on', language, { clean_open: true, ...more });
        // The pill says where it stands: the headline only that it is not done.
        expect(headline).toBe(language === 'pl' ? 'Niedokończone' : 'Unfinished');
        expect(pill.classList.contains('chip-neutral')).toBe(true);
        expect(pill.querySelector('.chip-dot')!.className.trim()).toBe('chip-dot success');
        return pill.textContent;
      };
      expect(await said('charging', { battery: 13 })).toBe('Charging · clean unfinished');
      expect(await said('charging', { battery: 100 })).toBe('Docked · clean unfinished');
      expect(await said('charging_complete', {})).toBe('Docked · clean unfinished');
      expect(await said('idle', {})).toBe('Docked · clean unfinished');
      expect(await said('charging', { battery: 13 }, 'pl')).toBe('Ładuje się · sprzątanie niedokończone');
      expect(await said('idle', {}, 'pl')).toBe('W stacji · sprzątanie niedokończone');
      // An integration without the field says nothing of it.
      expect((await dock('docked', 'charging', null, 'en', { clean_open: undefined })).pill.textContent).toBe('Docked');
    });

    it('says that the robot goes to empty the bin, in the pill and the headline', async () => {
      const events = [{ time: 1, type: 'return_to_self_clean', raw_type: 51, values: { '512': 4 } }];
      for (const [language, words] of [['en', 'Going to empty the bin'], ['pl', 'Jedzie opróżnić pojemnik']]) {
        const { pill, headline } = await dock('returning', 'going_to_wash_the_mop', null, language, {
          clean_open: false,
          events,
        });
        expect(pill.textContent).toBe(words);
        expect(headline).toBe(words);
      }
    });

    it('says a dock state only while core says docked or returning', async () => {
      expect((await dock('cleaning', 'washing_the_mop', null)).pill.textContent).toBe('Cleaning');
      expect((await dock('idle', 'emptying_the_bin', null)).pill.textContent).toBe('Idle');
    });

    it('says "Docked · drying" while docked with the drying switch on, in the quiet tone with the green dot', async () => {
      const { pill } = await dock('docked', null, 'on');
      expect(pill.textContent).toBe('Docked · drying');
      expect(pill.classList.contains('chip-neutral')).toBe(true);
      expect(pill.querySelector('.chip-dot')!.className.trim()).toBe('chip-dot success');
    });

    it('says drying by the switch alone, not with the switch off or missing, nor when not docked', async () => {
      expect((await dock('docked', null, 'off')).pill.textContent).toBe('Docked');
      expect((await dock('docked', null, null)).pill.textContent).toBe('Docked');
      expect((await dock('returning', null, 'on')).pill.textContent).toBe('Returning to dock');
    });

    it('lets the dock work win over drying, and the headline of a clean say it too', async () => {
      const { pill, headline } = await dock('docked', 'washing_the_mop', 'on');
      expect(pill.textContent).toBe('Washing the mop');
      expect(headline).toBe('Washing the mop');
    });

    it('heads a clean away from its room by the trip, not by the room', async () => {
      const open = { clean_open: true, active: true, room_id: 16 };
      const { pill, headline } = await dock('returning', 'going_to_wash_the_mop', null, 'en', open);
      expect([pill.textContent, headline]).toEqual(['Going to wash the mop', 'Going to wash the mop']);
    });

    it('names no room in the pill of a clean paused on its way to the dock', async () => {
      const open = { clean_open: true, active: true, room_id: 16, returning: true };
      const { pill, headline } = await dock('paused', 'returning_home', null, 'en', open);
      expect([pill.textContent, headline]).toEqual(['Paused', 'Paused']);
    });

    it('keeps naming the room while it cleans', async () => {
      const { root, fake } = await show(PANELS, {}, { state: 'cleaning', stateText: 'Cleaning' });
      await settle(() => fake.latest('live').send({ ...liveActive, state: 'washing_the_mop' }));
      expect(root.querySelector('header .state-pill')!.textContent).toBe('Cleaning · Kitchen');
      expect(root.querySelector('.this-clean-room')!.textContent).toBe('Kitchen');
    });
  });

  it('starts the state in the pill with a capital letter', async () => {
    const { root } = await show(both, {}, { state: 'docked', stateText: 'zadokowany' });
    expect(root.querySelector('header .state-pill')!.textContent).toBe('Docked');
  });

  it.each([
    [20, true],
    [21, false],
    [0, true],
    [null, false],
  ])('marks the battery as low at 20%% and below only (%s)', async (level, low) => {
    const { root, fake } = await show(both);
    await settle(() => fake.latest('live').send({ ...liveIdle, battery: level }));
    expect(root.querySelector('header .battery')!.classList.contains('low')).toBe(low);
  });

  it('has a bolt in the battery while core says it charges', async () => {
    const id = 'binary_sensor.robot_charging';
    const plain = fakeHass();
    const { root, fake } = await show(both, {
      entities: {
        [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
        [id]: { entity_id: id, platform: 'roborock', device_id: 'robot' },
      },
      states: {
        ...plain.states,
        [id]: { entity_id: id, state: 'on', attributes: { device_class: 'battery_charging' } },
      },
    });
    await settle(() => fake.latest('live').send({ ...liveIdle, battery: 82 }));
    expect(root.querySelector('.battery .battery-charging')).not.toBeNull();
  });
});

describe('shell and the last clean on Now', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the last clean without letting the robot be asked, also again after a push', async () => {
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(liveIdle));
    const records = [
      { ...historyExample.records[0], record_id: 7 },
      { ...historyExample.records[1], record_id: 6 },
    ];
    await settle(() => fake.latest('history').send({ records, total: 2, complete: true }));
    expect(root.textContent).toContain('Last clean');
    const read = { type: 'roborock_dashboard/record', entity_id: VACUUM, record_id: 7, fetch: false };
    // The settings on screen read the cleaning sequence; that is not the record.
    const recordReads = () => calls.filter((call) => (call as { type: string }).type === read.type);
    expect(recordReads()).toEqual([read]);
    // A new push that lists it, as after its timeline arrived.
    await settle(() =>
      fake.latest('history').send({ records: [...records], total: 2, complete: true }),
    );
    expect(recordReads()).toEqual([read, read]);
  });
});

describe('shell and the photos', () => {
  const UID = '00000000000000000001';

  // The card says when it ends a subscription that nothing confirmed.
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const subscribed = (fake: ReturnType<typeof fakeConnection>) =>
    fake.subscriptions.filter((s) => s.message.type === 'roborock_dashboard/subscribe_photos');

  const live = (fake: ReturnType<typeof fakeConnection>, has_photos_tab?: boolean) =>
    settle(() => fake.latest('live').send({ ...liveIdle, has_photos_tab }));

  it('has the Photos tab only while the live data says so', async () => {
    const { root, fake } = await show(PANELS);
    const tabs = () => texts(root, 'nav button');
    expect(tabs()).toEqual(['Now', 'History']);
    await live(fake, false);
    expect(tabs()).toEqual(['Now', 'History', 'Settings']);
    // An older integration does not send it.
    await live(fake);
    expect(tabs()).toEqual(['Now', 'History', 'Settings']);
    await live(fake, true);
    expect(tabs()).toEqual(['Now', 'History', 'Photos', 'Settings']);
    await live(fake, false);
    expect(tabs()).toEqual(['Now', 'History', 'Settings']);
  });

  it('never takes the open panel away', async () => {
    const { root, fake } = await show(PANELS);
    await live(fake, true);
    await settle(() => button(root, 'Photos')!.click());
    expect(root.querySelector('.battery')?.textContent).toBe('Battery 100%');
    // With a new battery level, which only a render of the new data can show.
    await settle(() =>
      fake.latest('live').send({ ...liveIdle, has_photos_tab: false, battery: 41 }),
    );
    expect(root.querySelector('.battery')?.textContent).toBe('Battery 41%');
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Photos', 'Settings']);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Photos');
    expect(subscribed(fake)).toHaveLength(1);
    await settle(() => button(root, 'Now')!.click());
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Settings']);
  });

  it('logs whether the Photos tab is there, once for each change', async () => {
    const said = () =>
      (debug.mock.calls as unknown[][])
        .filter(([text, id]) => text === 'roborock-dashboard-card: the %s tab is %s' && id === 'photos')
        .map(([, id, state]) => `${id} ${state}`);
    const { root, fake } = await show(PANELS);
    // Nothing is known before the live data.
    expect(said()).toEqual([]);
    await live(fake, false);
    await live(fake, false);
    expect(said()).toEqual(['photos hidden']);
    await live(fake, true);
    await live(fake, true);
    expect(said()).toEqual(['photos hidden', 'photos shown']);
    // The open tab stays, so it is hidden only once it is left.
    await settle(() => button(root, 'Photos')!.click());
    await live(fake, false);
    expect(said()).toHaveLength(2);
    await settle(() => button(root, 'Now')!.click());
    expect(said()).toEqual(['photos hidden', 'photos shown', 'photos hidden']);
  });

  it('logs the Photos tab hidden when the live data fails', async () => {
    const said = () =>
      (debug.mock.calls as unknown[][])
        .filter(([text, id]) => text === 'roborock-dashboard-card: the %s tab is %s' && id === 'photos')
        .map(([, id, state]) => `${id} ${state}`);
    const { root, fake } = await show(PANELS);
    await live(fake, true);
    expect(said()).toEqual(['photos shown']);
    // The connection returns and the live data is refused.
    await settle(fake.reconnect);
    await settle(() => fake.latest('live').reject({ code: 'unavailable' }));
    expect(texts(root, 'nav button')).toEqual(['Now', 'History']);
    expect(said()).toEqual(['photos shown', 'photos hidden']);
  });

  it('does not open a panel whose tab is not shown', async () => {
    const { root } = await show([
      {
        id: 'now',
        titleKey: 'panel.now',
        icon: 'now',
        component: ({ nav }) => (
          <button onClick={() => nav.open('photos')}>
            open {String(nav.available('photos'))}
          </button>
        ),
      },
      { id: 'photos', titleKey: 'panel.photos', icon: 'photos', component: () => null, shown: () => false },
    ]);
    await settle(() => button(root, 'open false')!.click());
    expect(button(root, 'open false')).toBeDefined();
    expect(texts(root, 'nav button')).toEqual(['Now']);
  });

  it('asks for the schedules while their tab is open, and keeps the tab when the app keeps them', async () => {
    const { root, fake, calls } = await show(PANELS, {}, { state: 'docked', stateText: 'Docked', controls: false });
    const asked = (type: string) => calls.filter((one) => (one as { type: string }).type === `roborock_dashboard/${type}`);
    await settle(() => fake.latest('live').send(liveSchedules));
    expect(texts(root, 'nav button').slice(0, 2)).toEqual(['Now', 'Schedule']);
    // Now asks for its next clean; without the controls nothing needs the rooms of the map yet.
    const ask = (panel: string) => ({ type: 'roborock_dashboard/schedules', entity_id: VACUUM, panel });
    expect([asked('schedules'), asked('map_rooms')]).toEqual([[ask('now')], []]);
    await settle(() => button(root, 'Schedule')!.click());
    expect(asked('schedules')).toEqual([ask('now'), ask('schedule')]);
    expect(asked('map_rooms')).toHaveLength(1);
    // What the user opened is there again after another tab.
    await settle(() => root.querySelector<HTMLElement>('[data-entry="1766570000007"] button')!.click());
    const opened = root.querySelector('.zone-details')?.textContent ?? root.textContent;
    expect(opened).toContain('A patrol set up');
    await settle(() => button(root, 'Now')!.click());
    await settle(() => root.querySelectorAll<HTMLElement>('nav button')[1].click());
    expect(root.textContent).toContain('A patrol set up');
    await settle(() =>
      fake.latest('live').send({ ...liveSchedules, schedules: { ...liveSchedules.schedules, status: 'app', next: null, entries: [] } }),
    );
    expect(root.textContent).toContain('This vacuum keeps its schedule in the Roborock app.');
    await settle(() => button(root, 'Now')!.click());
    expect(texts(root, 'nav button')).not.toContain('Schedule');
  });

  it('sends a switch of a schedule once; one not confirmed stays as told and has the list asked for once', async () => {
    const { root, fake, calls } = await show(PANELS, {}, { state: 'docked', stateText: 'Docked' });
    const send = fake.latest('live').send;
    const status = (status: string) => settle(() => send({ ...liveSchedules, schedules: { ...liveSchedules.schedules, status } }));
    await status('ready');
    await settle(() => root.querySelectorAll<HTMLElement>('nav button')[1].click());
    const of = (type: string) => calls.filter((one) => (one as { type: string }).type === `roborock_dashboard/${type}`);
    const flip = () => root.querySelector<HTMLElement>('[data-entry="1766570000001"] [role="switch"]')!;
    const asked = of('schedules').length;
    await settle(() => flip().click());
    expect(of('control')).toEqual([
      { type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'switch_schedule', schedule: '1766570000001', on: false, version: '74493407751456b8' },
    ]);
    const said = "The vacuum didn't confirm the change. Check the schedule before you try again.";
    expect(texts(root, '.tab-notices li')).toEqual([said]);
    await status('unasked');
    await status('unasked');
    expect(of('schedules')).toHaveLength(asked + 1);
    expect([flip().getAttribute('aria-checked'), flip().getAttribute('aria-busy')]).toEqual(['true', null]);
    expect(of('control')).toHaveLength(1);
    // It outlives a look at another tab.
    await settle(() => button(root, 'Now')!.click());
    await settle(() => root.querySelectorAll<HTMLElement>('nav button')[1].click());
    expect(texts(root, '.tab-notices li')).toEqual([said]);
  });

  it.each([
    [undefined, true],
    [false, false],
  ])('has the switches of the schedule with the controls only (controls: %s)', async (controls, switches) => {
    const { root, fake } = await show(PANELS, {}, { state: 'docked', stateText: 'Docked', controls });
    await settle(() => fake.latest('live').send(liveSchedules));
    await settle(() => root.querySelectorAll<HTMLElement>('nav button')[1].click());
    expect(root.querySelector('.entries li')).not.toBeNull();
    expect(root.querySelector('.entries [role="switch"]') !== null).toBe(switches);
  });

  it('asks for the schedules only while their tab is on screen', async () => {
    const { root, fake, calls } = await show(PANELS);
    const asked = () => calls.filter((one) => (one as { type: string }).type === 'roborock_dashboard/schedules').length;
    const status = (status: string) =>
      settle(() => fake.latest('live').send({ ...liveSchedules, schedules: { ...liveSchedules.schedules, status } }));
    await status('ready');
    await settle(() => button(root, 'Schedule')!.click());
    const before = asked();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const turned = () => settle(() => document.dispatchEvent(new Event('visibilitychange')));
    await turned();
    for (let edge = 0; edge < 3; edge++) {
      await status('ready');
      await status('unasked');
    }
    expect(asked()).toBe(before);
    state.mockReturnValue('visible');
    await turned();
    expect(asked()).toBe(before + 1);
    state.mockRestore();
  });

  it('subscribes to the statistics only while they are on screen, and once more on the return', async () => {
    const { root, fake } = await show(PANELS);
    const asked = () => fake.subscriptions.filter((s) => s.message.type === 'roborock_dashboard/subscribe_statistics');
    await settle(() => fake.latest('live').send(liveIdle));
    await settle(() => button(root, 'History')!.click());
    await settle(() =>
      fake.latest('history').send({ ...historyExample, patrols: { records: [], total: 0 } }),
    );
    expect(root.querySelector('[data-area="cleans"]')).not.toBeNull();
    expect(asked()).toHaveLength(0);
    await settle(() => root.querySelector<HTMLElement>('[data-area="statistics"]')!.click());
    expect(asked()).toHaveLength(1);
    await settle(() => {
      asked()[0].accept();
      asked()[0].send(statisticsExample);
    });
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const turned = () => settle(() => document.dispatchEvent(new Event('visibilitychange')));
    await turned();
    expect(asked()[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(asked()).toHaveLength(1);
    state.mockReturnValue('visible');
    await turned();
    expect(asked()).toHaveLength(2);
    // What was there stays until the answer.
    expect(root.querySelectorAll('.bar')).toHaveLength(statisticsExample.weeks.length);
    state.mockRestore();
  });

  it.each([
    ['the row it opens, on a wide card', 1200, liveSchedules.schedules.next, '.entry-row.selected button'],
    ['the way back, on a phone', 375, liveSchedules.schedules.next, '.back'],
    ['the list, where it opens no clean', 375, null, '.schedule-list'],
  ])('the link of the next clean gives its focus to %s', async (_name, width, next, place) => {
    // The cards of the tests before: a real one looks for a place in its own shadow root only.
    for (const before of [...document.body.children]) {
      render(null, before);
      before.remove();
    }
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const wide = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    onTestFinished(() => {
      vi.unstubAllGlobals();
      wide.mockRestore();
    });
    const { root, fake } = await show(PANELS);
    await settle(() => fake.latest('live').send({ ...liveSchedules, schedules: { ...liveSchedules.schedules, next } }));
    const link = root.querySelector<HTMLElement>('.next-clean .section-action')!;
    // Without a focus, as after a tap in Safari on an iPhone.
    await settle(() => link.click());
    expect(root.querySelector(place)).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector(place));
  });

  it('subscribes to the photos only while their tab is open, and again after ready', async () => {
    const { root, fake } = await show(PANELS);
    await live(fake, true);
    expect(subscribed(fake)).toHaveLength(0);
    await settle(() => button(root, 'Photos')!.click());
    expect(subscribed(fake).map((s) => s.message)).toStrictEqual([
      { type: 'roborock_dashboard/subscribe_photos', entity_id: VACUUM },
    ]);
    await settle(() => subscribed(fake)[0].accept());
    await settle(fake.reconnect);
    expect(subscribed(fake)).toHaveLength(2);
    await settle(() => subscribed(fake)[1].accept());
    await settle(() => button(root, 'Now')!.click());
    expect(subscribed(fake)[1].unsubscribe).toHaveBeenCalledTimes(1);
    await settle(fake.reconnect);
    expect(subscribed(fake)).toHaveLength(2);
    await settle(() => button(root, 'Photos')!.click());
    expect(subscribed(fake)).toHaveLength(3);
  });

  /** A card whose only panel hands out what the panels get. */
  async function data(answer: () => Promise<unknown>) {
    let held: DashboardData;
    const calls: object[] = [];
    const hass = fakeHass({
      callWS: <T,>(message: object) => {
        calls.push(message);
        return answer() as Promise<T>;
      },
    });
    await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={[
          {
            id: 'now',
            titleKey: 'panel.now',
            icon: 'now',
            component: (props) => {
              held = props.data;
              return null;
            },
          },
        ]}
        t={createTranslator('en')}
      />,
    );
    return { data: held!, calls };
  }

  it('stars and deletes a photo', async () => {
    const card = await data(() => Promise.resolve(null));
    expect(await card.data.starPhoto(UID, true)).toBeNull();
    expect(await card.data.starPhoto(UID, false)).toBeNull();
    expect(await card.data.deletePhoto(UID)).toBeNull();
    const update = { type: 'roborock_dashboard/photo_update', entity_id: VACUUM, uid: UID };
    expect(card.calls).toStrictEqual([
      { ...update, starred: true },
      { ...update, starred: false },
      { type: 'roborock_dashboard/photo_delete', entity_id: VACUUM, uid: UID },
    ]);
  });

  it('tells the panel whether the card is previewed', async () => {
    const seen: (boolean | undefined)[] = [];
    const panels = [
      {
        id: 'now' as const,
        titleKey: 'panel.now' as const,
        icon: 'now' as const,
        component: (props: { preview?: boolean }) => {
          seen.push(props.preview);
          return null;
        },
      },
    ];
    const shell = (preview?: boolean) => (
      <Shell
        hass={fakeHass()}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={panels}
        t={createTranslator('en')}
        preview={preview}
      />
    );
    const root = await mount(shell());
    await mount(shell(true), root);
    expect(seen.at(0)).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });

  it('asks for the photo of an obstacle on the map, and gives its link', async () => {
    const card = await data(() => Promise.resolve({ url: '/photo?authSig=a', extra: 1 }));
    expect(await card.data.obstaclePhoto(UID)).toStrictEqual({ url: '/photo?authSig=a' });
    expect(card.calls).toStrictEqual([
      { type: 'roborock_dashboard/obstacle_photo', entity_id: VACUUM, uid: UID },
    ]);
  });

  it('gives and logs the code of a refused obstacle photo, without the photo', async () => {
    const card = await data(() => Promise.reject({ code: 'busy', message: UID }));
    expect(await card.data.obstaclePhoto(UID)).toStrictEqual({ code: 'busy' });
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: %s failed: %s',
      'roborock_dashboard/obstacle_photo',
      'busy',
    );
    expect(JSON.stringify(debug.mock.calls)).not.toContain(UID);
  });

  it('asks for the photos of a patrol at one place, and gives their links or the code', async () => {
    const card = await data(() => Promise.resolve({ urls: ['/photo?authSig=a'], extra: 1 }));
    expect(await card.data.patrolPhotos(1700090000, 1)).toStrictEqual({ urls: ['/photo?authSig=a'] });
    expect(card.calls).toStrictEqual([
      { type: 'roborock_dashboard/patrol_photos', entity_id: VACUUM, record: 1700090000, point: 1 },
    ]);
  });

  it('returns and logs the code of a refused change, without the photo', async () => {
    const card = await data(() => Promise.reject({ code: 'unavailable', message: UID }));
    expect(await card.data.starPhoto(UID, true)).toBe('unavailable');
    expect(await card.data.deletePhoto(UID)).toBe('unavailable');
    const refused = (command: string) => [
      'roborock-dashboard-card: %s failed: %s',
      command,
      'unavailable',
    ];
    expect(debug.mock.calls).toEqual(
      expect.arrayContaining([
        refused('roborock_dashboard/photo_update'),
        refused('roborock_dashboard/photo_delete'),
      ]),
    );
    expect(JSON.stringify(debug.mock.calls)).not.toContain(UID);
  });

  it('gives the panels what core knows about the vacuum, anew with each hass', async () => {
    const seen: DashboardData['facts'][] = [];
    const hass = (progress: string) =>
      fakeHass({
        entities: {
          [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
          'sensor.progress': {
            entity_id: 'sensor.progress',
            platform: 'roborock',
            device_id: 'robot',
            translation_key: 'clean_percent',
          },
        },
        states: {
          'sensor.progress': { entity_id: 'sensor.progress', state: progress, attributes: {} },
        },
      });
    const card = (progress: string, root?: HTMLElement) =>
      mount(
        <Shell
          hass={hass(progress)}
          entityId={VACUUM}
          name="Robot"
          state="cleaning"
          stateText="Cleaning"
          panels={[
            {
              id: 'now',
              titleKey: 'panel.now',
              icon: 'now',
              component: ({ data }) => {
                seen.push(data.facts);
                return null;
              },
            },
          ]}
          t={createTranslator('en')}
        />,
        root,
      );
    const root = await card('45');
    expect(seen.at(-1)!.progress).toBe('45');
    await card('46', root);
    expect(seen.at(-1)!.progress).toBe('46');
  });

  it('keeps the photo changes of each vacuum apart, for as long as the card lives', async () => {
    const memory = newCardMemory();
    const seen: DashboardData['photoChanges'][] = [];
    const card = (entityId: string, root?: HTMLElement) =>
      mount(
        <Shell
          hass={fakeHass()}
          entityId={entityId}
          name="Robot"
          state="cleaning"
          stateText="Cleaning"
          memory={memory}
          panels={[
            {
              id: 'now',
              titleKey: 'panel.now',
              icon: 'now',
              component: ({ data }) => {
                seen.push(data.photoChanges);
                return null;
              },
            },
          ]}
          t={createTranslator('en')}
        />,
        root,
      );
    const root = await card(VACUUM);
    const first = seen.at(-1)!;
    await card('vacuum.other', root);
    const other = seen.at(-1)!;
    expect(other).not.toBe(first);
    // The same vacuum again, also in a new shell: its changes are those it had.
    await card(VACUUM, root);
    expect(seen.at(-1)).toBe(first);
    render(null, root);
    await card('vacuum.other');
    expect(seen.at(-1)).toBe(other);
  });
});

describe('the draft of a schedule', () => {
  it('leaves the rooms and the zones of Clean as they were', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const labels = [{ id: 16, x: 0.25, y: 0.25 }, { id: 17, x: 0.5, y: 0.75 }];
    const { ok } = commands.answers.schedules.examples;
    const fake = fakeConnection();
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        const { type } = message as { type: string };
        const answers: Record<string, unknown> = { 'roborock_dashboard/map_rooms': { ...HOUSE, labels }, 'roborock_dashboard/schedules': ok };
        return Promise.resolve((answers[type] ?? { read: 'busy', cleaning: null }) as T);
      },
    });
    let clean: RoomChoice;
    const Probe: PanelDef['component'] = ({ data }) => {
      clean = data.controls!.rooms;
      return null;
    };
    const root = await mount(
      <Shell
        hass={hass} entityId={VACUUM} name="Robot" state="docked" stateText="Docked" t={createTranslator('en')}
        panels={[{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe }, PANELS.find(({ id }) => id === 'schedule')!]}
      />,
    );
    const live = { ...liveSchedules, map_entity: MAP, map_rooms_version: HOUSE.version, rooms: { 16: 'Kitchen', 17: 'Living room' } };
    await settle(() => fake.latest('live').send(live));
    await vi.waitFor(() => expect(clean.grid).not.toBeNull());
    await act(() => clean.setZones([ROOM_ZONE]));
    await act(() => clean.choose('rooms'));
    await act(() => clean.toggle(16));
    const chosen = () => ({ area: clean.area, chosen: clean.chosen, zones: clean.zones });
    const before = chosen();
    expect(before).toEqual({ area: 'rooms', chosen: [16], zones: [ROOM_ZONE] });

    const press = (name: string) => settle(() => button(root, name)!.click());
    const tapRoom = (id: number) => settle(() => root.querySelector<HTMLElement>(`.map-room[data-room="${id}"]`)!.click());
    const inForm = () => root.querySelector('.schedule-what .clean-tab[aria-checked="true"]')!.textContent;
    const open = async () => {
      await settle(() => root.querySelector<HTMLElement>('[data-entry="1766570000001"] button')!.click());
      await settle(() => {
        const img = root.querySelector<HTMLImageElement>('img.map')!;
        Object.defineProperty(img, 'naturalWidth', { value: 400 });
        Object.defineProperty(img, 'naturalHeight', { value: 300 });
        img.dispatchEvent(new Event('load'));
      });
    };
    await press('Schedule');
    await open();
    expect(inForm()).toBe('Rooms (2)');
    await tapRoom(16);
    expect(inForm()).toBe('Rooms (1)');
    await press('Cancel');
    await open();
    await tapRoom(16);
    await press('Whole home');
    await press('Now');
    expect(chosen()).toEqual(before);
  });

  /** The card with a clean of rooms open in the form, whose Save gets this answer. */
  const opened = async (control: object) => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const labels = [{ id: 16, x: 0.25, y: 0.25 }, { id: 17, x: 0.5, y: 0.75 }];
    const { ok } = commands.answers.schedules.examples;
    const fake = fakeConnection();
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        const { type } = message as { type: string };
        const answers: Record<string, unknown> = {
          'roborock_dashboard/map_rooms': { ...HOUSE, labels }, 'roborock_dashboard/schedules': ok, 'roborock_dashboard/control': control,
        };
        return Promise.resolve((answers[type] ?? { read: 'busy', cleaning: null }) as T);
      },
    });
    const root = await mount(
      <Shell hass={hass} entityId={VACUUM} name="Robot" state="docked" stateText="Docked" t={createTranslator('en')} panels={PANELS} />,
    );
    const { schedules } = liveSchedules;
    const id = '1766570000001';
    const push = (more: object) =>
      settle(() => fake.latest('live').send({
        ...liveSchedules, map_entity: MAP, map_rooms_version: HOUSE.version, rooms: { 16: 'Kitchen', 17: 'Living room' },
        schedules: { ...schedules, entries: schedules.entries.map((one) => (one.id === id ? { ...one, ...more } : one)) },
      }));
    await push({});
    await settle(() => button(root, 'Schedule')!.click());
    await settle(() => root.querySelector<HTMLElement>(`[data-entry="${id}"] button`)!.click());
    const save = () => settle(() => root.querySelector<HTMLElement>('.schedule-save .control-main')!.click());
    return { root, push, save, entry: schedules.entries.find((one) => one.id === id)! };
  };

  it('takes what its Save had to say with it as the user goes back to the list', async () => {
    const { root, save } = await opened({ code: 'busy' });
    await save();
    expect(texts(root, '.tab-notices li').join()).toContain('The vacuum is busy now.');
    await settle(() => root.querySelector<HTMLElement>('.back')!.click());
    expect(root.querySelector('.schedule-list')).not.toBeNull();
    expect(texts(root, '.tab-notices li').join()).not.toContain('The vacuum is busy now.');
  });

  it('is done once the vacuum has its rooms so, though its Save was not confirmed', async () => {
    const { root, push, save, entry } = await opened({ code: 'timeout' });
    const tuesday = () => root.querySelector<HTMLElement>('.schedule-days [aria-label="Tuesday"]')!;
    const was = tuesday().getAttribute('aria-pressed');
    await settle(() => tuesday().click());
    await save();
    expect(texts(root, '.tab-notices li').join()).toContain("didn't confirm");
    expect(root.textContent).toContain('Save or cancel the changes first.');
    const { days } = entry;
    await push({ version: 'ffff', state: 'on', days: was === 'true' ? days!.filter((day) => day !== 2) : [...days!, 2] });
    expect(texts(root, '.tab-notices li').join()).not.toContain("didn't confirm");
    expect(root.textContent).not.toContain('Save or cancel the changes first.');
    expect(tuesday().getAttribute('aria-pressed')).not.toBe(was);
  });

  it('is kept by vacuum for as long as the card lives, and never shown for another', async () => {
    const memory = newCardMemory();
    let schedule: DashboardData['schedule'];
    const Probe: PanelDef['component'] = ({ data }) => {
      schedule = data.schedule;
      return null;
    };
    const card = (entityId: string, root?: HTMLElement) =>
      mount(
        <Shell
          hass={fakeHass()} entityId={entityId} name="Robot" state="docked" stateText="Docked" memory={memory}
          panels={[{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe }]} t={createTranslator('en')}
        />,
        root,
      );
    const root = await card(VACUUM);
    expect(schedule!.draft).toBeNull();
    const draft = newDraft(commands.answers.schedules.examples.ok.modes as RoomModeSettings[], 1766570000009);
    const held = { draft, from: draft };
    schedule!.draft = held;
    await card('vacuum.other', root);
    expect(schedule!.draft).toBeNull();
    render(null, root);
    await card(VACUUM);
    expect(schedule!.draft).toBe(held);
  });
});

describe('shell and the form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('names the form of its width on its wrapper and to the panel', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const width = stubWidth(600);
    const { root } = await show([
      { id: 'now', titleKey: 'panel.now', icon: 'now', component: ({ form }) => <p>form {form}</p> },
    ]);
    const shell = root.querySelector('.shell')!;
    expect(root.children).toHaveLength(1);
    expect([...shell.children].map((child) => child.tagName)).toEqual(['HEADER', 'NAV', 'DIV']);
    expect(shell.className).toBe('shell split');
    expect(shell.querySelector('.panel')?.textContent).toBe('form split');
    await width.set(1100);
    expect(shell.className).toBe('shell wide');
    expect(shell.querySelector('.panel')?.textContent).toBe('form wide');
  });

  // A new element would ask for the picture again.
  it.each([
    ['cleaning', liveActive],
    ['idle', liveIdle],
  ])('keeps the image of the map when the form changes (%s)', async (_name, live) => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const width = stubWidth(600);
    const { root, fake } = await show(PANELS);
    await settle(() => fake.latest('live').send({ ...live, map_entity: MAP }));
    const image = root.querySelector('img.map');
    expect(image).not.toBeNull();
    await width.set(1100);
    expect(root.querySelector('.shell')!.className).toBe('shell wide');
    expect(root.querySelector('img.map')).toBe(image);
  });
});

describe('shell and the map', () => {
  // The card logs why it shows no map.
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const imageState = (id: string, token: string) => ({
    entity_id: id,
    state: '2026-12-06',
    attributes: { entity_picture: `/api/image_proxy/${id}?token=${token}` },
  });

  /** A Now panel and a History panel that each show a map of an image entity. */
  const panels: PanelDef[] = [
    {
      id: 'now',
      titleKey: 'panel.now',
      icon: 'now',
      component: ({ data, t }) => (
        <MapPicture picture={data.mapPicture('image.now')} failed={data.failedPictures} shape={data.mapShape} t={t} entity="image.map" zoom={data.mapZoom} fixed={false} />
      ),
    },
    {
      id: 'history',
      titleKey: 'panel.history',
      icon: 'history',
      component: ({ data, t }) => (
        <MapPicture picture={data.mapPicture('image.history')} failed={data.failedPictures} shape={data.mapShape} t={t} entity="image.map" zoom={data.mapZoom} fixed={false} />
      ),
    },
  ];

  async function card(
    connected?: boolean,
    staleOf?: (hass: ReturnType<typeof fakeHass>) => ReturnType<typeof fakeHass>['states'],
  ) {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    hass.states['image.now'] = imageState('image.now', 'a');
    hass.states['image.history'] = imageState('image.history', 'b');
    hass.connected = connected;
    const memory = staleOf && { ...newCardMemory(), stale: staleOf(hass) };
    const element = (current: typeof hass) => (
      <Shell
        hass={current}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={panels}
        t={createTranslator('en')}
        memory={memory}
      />
    );
    const root = await mount(element(hass));
    return { root, hass, element, fake };
  }

  const sources = (root: ParentNode) =>
    [...root.querySelectorAll('img.map')].map((image) => image.getAttribute('src'));

  it('gives the panels the picture of the state in hass', async () => {
    const { root } = await card();
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
  });

  it('mounts only the open panel, so the map of another panel is not requested', async () => {
    const { root } = await card();
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
    await settle(() => button(root, 'History')!.click());
    expect(sources(root)).toEqual(['/api/image_proxy/image.history?token=b&_=2026-12-06']);
    await settle(() => button(root, 'Now')!.click());
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
  });

  it('keeps the zoom of the map over a look at another panel', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { root } = await card();
    await settle(() => {
      root.querySelector('img.map')!.dispatchEvent(new Event('load'));
    });
    await settle(() => root.querySelector<HTMLElement>('[aria-label="Zoom in"]')!.click());
    await settle(() => button(root, 'History')!.click());
    await settle(() => button(root, 'Now')!.click());
    expect(root.querySelector<HTMLElement>('.map-zoom')!.style.transform).toBe(
      'translate(-25%, -25%) scale(1.5)',
    );
    vi.restoreAllMocks();
  });

  it('keeps the layers of the map for each vacuum apart', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const memory = newCardMemory();
    const layers: PanelDef = {
      id: 'now', titleKey: 'panel.now', icon: 'now',
      component: ({ data: { mapView } }) => (
        <p>
          <button onClick={() => { mapView.setObstacles(false); mapView.setCleaned(true); }}>turn</button>
          <i>{`${mapView.obstacles} ${mapView.cleaned}`}</i>
        </p>
      ),
    };
    const hass = fakeHass({ connection: fakeConnection().connection });
    const of = (entityId: string) => (
      <Shell hass={hass} entityId={entityId} name="Robot" state="docked" stateText="Docked" panels={[layers]} t={createTranslator('en')} memory={memory} />
    );
    const root = await mount(of(VACUUM));
    await settle(() => button(root, 'turn')!.click());
    expect(texts(root, 'i')).toEqual(['false true']);
    await mount(of('vacuum.other'), root);
    expect(texts(root, 'i')).toEqual(['true false']);
    await mount(of(VACUUM), root);
    expect(texts(root, 'i')).toEqual(['false true']);
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps the frame of the map, with its proportions, while it may not be asked for', async () => {
    const { root, hass, element } = await card();
    const img = root.querySelector('img.map')!;
    Object.defineProperty(img, 'naturalWidth', { value: 600 });
    Object.defineProperty(img, 'naturalHeight', { value: 1000 });
    await settle(() => {
      img.dispatchEvent(new Event('load'));
    });
    const frame = root.querySelector<HTMLElement>('.map-frame')!;
    for (const connected of [false, true]) {
      // Lost, then back with the old states: both are temporary.
      await mount(element({ ...hass, connected }), root);
      expect(root.querySelector('.map-frame')).toBe(frame);
      expect(frame.querySelector('.map-placeholder')).not.toBeNull();
      const view = frame.querySelector<HTMLElement>('.map-view')!;
      expect(view.style.getPropertyValue('--map-w')).toBe('600');
      expect(view.style.getPropertyValue('--map-h')).toBe('1000');
      expect(sources(root)).toEqual([]);
    }
  });

  it('keeps no frame when no map is named', async () => {
    const hass = fakeHass({ connected: false });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={[
          {
            id: 'now',
            titleKey: 'panel.now',
            icon: 'now',
            component: ({ data, t }) => (
              <MapPicture
                picture={data.mapPicture(null)}
                failed={data.failedPictures}
                shape={data.mapShape}
                entity=""
                zoom={data.mapZoom}
                fixed={false}
                t={t}
              />
            ),
          },
        ]}
        t={createTranslator('en')}
      />,
    );
    expect(root.querySelector('.map-frame')).toBeNull();
  });

  it('shows no map with the old states, also before the card hears that it is back', async () => {
    const { root, hass, element, fake } = await card();
    expect(sources(root)).toHaveLength(1);
    await mount(element({ ...hass, connected: false }), root);
    expect(sources(root)).toEqual([]);
    // `connected` again with the old states, here before the card hears `ready`.
    await mount(element({ ...hass, connected: true }), root);
    expect(sources(root)).toEqual([]);
    // The card hears `ready`.
    await settle(() => fake.reconnect());
    expect(sources(root)).toEqual([]);
    const states = { ...hass.states, 'image.now': imageState('image.now', 'f') };
    await mount(element({ ...hass, states, connected: true }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=f&_=2026-12-06']);
  });

  it('does not ask again for a picture that failed, also after another panel', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { root, hass, element } = await card();
    await settle(() => {
      root.querySelector('img.map')!.dispatchEvent(new Event('error'));
    });
    expect(sources(root)).toEqual([]);
    await settle(() => button(root, 'History')!.click());
    expect(sources(root)).toHaveLength(1);
    await settle(() => button(root, 'Now')!.click());
    expect(sources(root)).toEqual([]);
    // A changed url is asked for.
    const states = { ...hass.states, 'image.now': imageState('image.now', 'g') };
    await mount(element({ ...hass, states }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=g&_=2026-12-06']);
    vi.restoreAllMocks();
  });

  it('logs why there is no map, once for each change of the reason', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const said = () =>
      debug.mock.calls
        .filter(([text]) => String(text).includes('no map'))
        .map(([text, reason]) => [text, reason]);
    const line = (reason: string) => ['roborock-dashboard-card: no map: %s', reason];
    const { root, hass, element } = await card();
    expect(said()).toEqual([]);
    await mount(element({ ...hass, connected: false }), root);
    await mount(element({ ...hass, connected: false }), root);
    expect(said()).toEqual([line('not connected')]);
    await mount(element({ ...hass, connected: true }), root);
    await mount(element({ ...hass, connected: true }), root);
    const waiting = 'waiting for a new state after a reconnect or a reattach';
    expect(said()).toEqual([line('not connected'), line(waiting)]);
    const fresh = { ...hass.states, 'image.now': imageState('image.now', 'h') };
    await mount(element({ ...hass, states: fresh }), root);
    expect(said()).toHaveLength(2);
    // The same reason after the map was shown is said again.
    await mount(element({ ...hass, states: fresh, connected: false }), root);
    expect(said()).toEqual([line('not connected'), line(waiting), line('not connected')]);
    // No address and no token in anything the card logged.
    expect(JSON.stringify(debug.mock.calls)).not.toMatch(/token|image_proxy/);
    vi.restoreAllMocks();
  });

  it('asks for no picture after a reconnect until the states are new', async () => {
    const { root, hass, element, fake } = await card();
    expect(sources(root)).toHaveLength(1);
    // The connection is back and `connected` is true, but the states are the old ones.
    await settle(() => fake.reconnect());
    expect(sources(root)).toEqual([]);
    await mount(element({ ...hass, connected: true }), root);
    expect(sources(root)).toEqual([]);
    // Home Assistant refreshed the states: the token may have changed.
    const states = { ...hass.states, 'image.now': imageState('image.now', 'd') };
    await mount(element({ ...hass, states, connected: true }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=d&_=2026-12-06']);
  });

  it('forgets the states of an earlier reconnect at the next one', async () => {
    const { root, hass, element, fake } = await card();
    await settle(() => fake.reconnect());
    const states = { ...hass.states, 'image.now': imageState('image.now', 'd') };
    await mount(element({ ...hass, states }), root);
    expect(sources(root)).toHaveLength(1);
    await settle(() => fake.reconnect());
    expect(sources(root)).toEqual([]);
  });

  it('stops listening for the connection when it ends', async () => {
    const { root, fake } = await card();
    expect(fake.readyListeners.size).toBeGreaterThan(0);
    await mount(null, root);
    expect(fake.readyListeners.size).toBe(0);
  });

  it('asks for no picture of states that are kept from before it was detached', async () => {
    const kept = await card(undefined, (hass) => hass.states);
    expect(sources(kept.root)).toEqual([]);
    // Home Assistant sends other objects for the entity: the picture is current.
    const states = { ...kept.hass.states, 'image.now': imageState('image.now', 'e') };
    await mount(kept.element({ ...kept.hass, states }), kept.root);
    expect(sources(kept.root)).toEqual(['/api/image_proxy/image.now?token=e&_=2026-12-06']);
    const other = await card(undefined, () => ({ 'image.now': imageState('image.now', 'a') }));
    expect(sources(other.root)).toHaveLength(1);
  });

  it('follows a rotated token and a new image', async () => {
    const { root, hass, element } = await card();
    const states = { ...hass.states, 'image.now': { ...imageState('image.now', 'c'), state: 'new' } };
    await mount(element({ ...hass, states }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=c&_=new']);
  });
});

describe('shell in the panel view', () => {
  const FIXED = ['roborock-dashboard-card: the columns of the panel view scroll on their own'];
  const SCROLLS = ['roborock-dashboard-card: the page scrolls'];
  let debug: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  /** The lines about what scrolls. */
  const logged = () =>
    (debug.mock.calls as unknown[][]).filter((call) => [FIXED[0], SCROLLS[0]].includes(call[0] as string));

  const probe: PanelDef[] = [
    { id: 'now', titleKey: 'panel.now', icon: 'now', component: ({ fixed }) => <p>fixed {String(fixed)}</p> },
  ];

  const shell = (panel: boolean) => (
    <Shell
      hass={fakeHass()}
      entityId={VACUUM}
      name="Robot"
      state="cleaning"
      stateText="Cleaning"
      panels={probe}
      t={createTranslator('en')}
      panel={panel}
    />
  );

  /** Stands in for the question whether the window is high enough. */
  function stubHeight(tall: boolean) {
    const listeners = new Set<() => void>();
    const query = {
      matches: tall,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    const matchMedia = vi.fn(() => query);
    vi.stubGlobal('matchMedia', matchMedia);
    return {
      matchMedia,
      listeners,
      set: (next: boolean) =>
        settle(() => {
          query.matches = next;
          listeners.forEach((listener) => listener());
        }),
    };
  }

  it('is fixed in a medium and a wide card, and says so on each change', async () => {
    const width = stubWidth(600);
    const root = await mount(shell(true));
    const wrapper = root.querySelector('.shell')!;
    const check = async (px: number, classes: string) => {
      await width.set(px);
      expect(wrapper.className).toBe(classes);
      expect(root.querySelector('.panel')?.textContent).toBe(
        `fixed ${classes.endsWith('fixed')}`,
      );
    };
    await check(600, 'shell split');
    expect(logged()).toEqual([]);
    await check(800, 'shell medium fixed');
    await check(1100, 'shell wide fixed');
    expect(logged()).toEqual([FIXED]);
    await check(400, 'shell narrow');
    expect(logged()).toEqual([FIXED, SCROLLS]);
  });

  it('is not fixed outside the panel view', async () => {
    stubWidth(1100);
    const root = await mount(shell(false));
    expect(root.querySelector('.shell')!.className).toBe('shell wide');
    expect(logged()).toEqual([]);
    await mount(shell(true), root);
    expect(root.querySelector('.shell')!.className).toBe('shell wide fixed');
    await mount(shell(false), root);
    expect(logged()).toEqual([FIXED, SCROLLS]);
  });

  it("the shell's classes are form, full, fixed in this order", async () => {
    stubWidth(1300);
    const root = await mount(shell(false));
    expect(root.querySelector('.shell')!.className).toBe('shell wide full');
    await mount(shell(true), root);
    expect(root.querySelector('.shell')!.className).toBe('shell wide full fixed');
  });

  it('is fixed only in a window high enough for the columns', async () => {
    stubWidth(1100);
    const height = stubHeight(false);
    const root = await mount(shell(true));
    await settle();
    const wrapper = root.querySelector('.shell')!;
    expect(height.matchMedia).toHaveBeenCalledWith('(min-height: 650px)');
    expect(wrapper.className).toBe('shell wide');
    expect(logged()).toEqual([]);
    await height.set(true);
    expect(wrapper.className).toBe('shell wide fixed');
    await height.set(false);
    expect(wrapper.className).toBe('shell wide');
    expect(logged()).toEqual([FIXED, SCROLLS]);
    await settle(() => render(null, root));
    expect(height.listeners.size).toBe(0);
  });

  it('has the styles of a fixed card inside the same height', () => {
    expect(STYLES).toContain('@media (min-height: 650px)');
  });
});

describe('shell and the map of a past clean', () => {
  it('asks for a failed picture again as a tap brings the same link', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const url = '/past?authSig=1';
    const kept: PastMapPayload = { status: 'ready', url, obstacles: null };
    // Only the map is answered: no drawing of it, so that its picture shows.
    const callWS = <T,>(message: object) =>
      (message as { type: string }).type === 'roborock_dashboard/record_map'
        ? Promise.resolve(kept as T)
        : Promise.reject({ code: 'not_found' });
    const hass = fakeHass({ callWS: callWS as Hass['callWS'] });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={[
          {
            id: 'now',
            titleKey: 'panel.now',
            icon: 'now',
            component: (props) => (
              <PastMap {...props} record={{ ...(record as unknown as RecordPayload), past_map: kept }} ask fixed={false} phone={false} />
            ),
          },
        ]}
        t={createTranslator('en')}
      />,
    );
    const image = () => root.querySelector<HTMLImageElement>('.past-map img.map');
    await settle();
    const first = image()!;
    await settle(() => {
      first.dispatchEvent(new Event('error'));
    });
    expect(image()).toBeNull();
    await settle(() => root.querySelector<HTMLElement>('.past-map .ask-pill')!.click());
    await settle();
    expect(image()?.getAttribute('src')).toBe(url);
    expect(image()).not.toBe(first);
  });

  const ready = { status: 'ready' as const, url: '/past?authSig=1', obstacles: null };

  /** A card whose only panel shows what the hook of the past map says. */
  async function card(answer: () => Promise<unknown>, ask: boolean, past: PastMapPayload | undefined) {
    const calls: object[] = [];
    const hass = fakeHass({
      callWS: <T,>(message: object) => {
        calls.push(message);
        return answer() as Promise<T>;
      },
    });
    const memories: DashboardData[] = [];
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="cleaning"
        stateText="Cleaning"
        panels={[
          {
            id: 'now',
            titleKey: 'panel.now',
            icon: 'now',
            component: ({ data }) => {
              memories.push(data);
              const { view } = data.usePastMap(7, past, ask);
              return <p>{view.kind === 'fallback' ? `${view.kind} ${view.reason}` : view.kind}</p>;
            },
          },
        ]}
        t={createTranslator('en')}
      />,
    );
    return { root, calls, memories };
  }

  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives the panels the hook, which asks record_map for the vacuum of the card', async () => {
    const { root, calls } = await card(() => Promise.resolve(ready), true, { status: 'pending' });
    await settle();
    expect(calls).toEqual([
      { type: 'roborock_dashboard/record_map', entity_id: VACUUM, record_id: 7 },
    ]);
    expect(texts(root, 'p')).toEqual(['ready']);
  });

  it('asks nothing for a clean that is not opened', async () => {
    const { root, calls } = await card(() => Promise.resolve(ready), false, { status: 'pending' });
    await settle();
    expect(calls).toEqual([]);
    expect(texts(root, 'p')).toEqual(['fallback not_asked']);
  });

  it('gives the history its own shape memory and zoom, in memory only, and the same each time', async () => {
    const { memories } = await card(() => Promise.resolve(ready), false, ready);
    const [data] = memories;
    expect(data.pastMapShape).not.toBe(data.mapShape);
    expect(data.pastMapZoom).not.toBe(data.mapZoom);
    expect(data.pastMapZoom.volatile).toBe(true);
    expect(data.mapZoom.volatile).toBeUndefined();
    const memory = newCardMemory();
    expect(memory.pastMapZoom).toEqual({ places: new Map(), volatile: true });
    expect(memory.pastMapShape).toEqual({ volatile: true });
    expect(memories.every((one) => one.pastMapShape === data.pastMapShape)).toBe(true);
  });
});

describe('the controls of the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function Probe({ data }: PanelProps) {
    return (
      <div>
        <p>{data.controls ? data.controls.cleanLabel : 'no controls'}</p>
        <i>{data.controls ? [...data.controls.pending].join() : ''}</i>
        <button onClick={() => data.controls?.press('pause')}>press</button>
      </div>
    );
  }
  const probe: PanelDef[] = [{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe }];

  async function mountWith(more: { controls?: boolean; state?: string; hass?: Partial<Hass> }) {
    const callService = vi.fn().mockResolvedValue(undefined);
    const fake = fakeConnection();
    const hass = fakeHass({ callService, connection: fake.connection, ...more.hass });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state={more.state ?? 'cleaning'}
        stateText="Cleaning"
        panels={probe}
        t={createTranslator('en')}
        {...(more.controls === undefined ? {} : { controls: more.controls })}
      />,
    );
    return { root, callService, fake };
  }

  it('gives the panels the controls, and calls nothing until a tap', async () => {
    const { root, callService } = await mountWith({});
    expect(texts(root, '.panel p')).toEqual(['Clean: whole home']);
    expect(callService).not.toHaveBeenCalled();
    await act(() => button(root, 'press')!.click());
    expect(callService).toHaveBeenCalledExactlyOnceWith('vacuum', 'pause', {}, { entity_id: VACUUM }, false);
  });

  it('ends a pending call when the connection is ready again', async () => {
    const { root, callService, fake } = await mountWith({});
    await act(() => button(root, 'press')!.click());
    expect(texts(root, '.panel i')).toEqual(['pause']);
    await settle(fake.reconnect);
    expect(texts(root, '.panel i')).toEqual(['']);
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it("gives the panels the buttons of core's dock switches, which turn on at a tap", async () => {
    const switchId = 'switch.robot_dust_emptying';
    const hass: Partial<Hass> = {
      entities: {
        [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
        [switchId]: { entity_id: switchId, platform: 'roborock', device_id: 'dock', translation_key: 'dust_emptying' },
      },
      devices: {
        robot: { identifiers: [['roborock', 'duid']] },
        dock: { identifiers: [['roborock', 'duid_dock']] },
      },
      states: {
        ...fakeHass().states,
        [VACUUM]: { entity_id: VACUUM, state: 'docked', attributes: { friendly_name: 'Robot' } },
        [switchId]: { entity_id: switchId, state: 'off', attributes: {} },
      },
    };
    function Dock({ data }: PanelProps) {
      return <button onClick={() => data.controls?.press('empty')}>{data.controls?.station.length ?? 0}</button>;
    }
    const fake = fakeConnection();
    const callService = vi.fn().mockResolvedValue(undefined);
    const root = await mount(
      <Shell
        hass={fakeHass({ ...hass, callService, connection: fake.connection })}
        entityId={VACUUM}
        name="Robot"
        state="docked"
        stateText="Docked"
        panels={[{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Dock }]}
        t={createTranslator('en')}
      />,
    );
    expect(root.querySelector('.panel button')!.textContent).toBe('1');
    expect(callService).not.toHaveBeenCalled();
    await act(() => button(root, '1')!.click());
    expect(callService).toHaveBeenCalledExactlyOnceWith('switch', 'turn_on', {}, { entity_id: switchId }, false);
  });

  it('gives none with the card option controls: false', async () => {
    const { root, callService } = await mountWith({ controls: false });
    expect(texts(root, '.panel p')).toEqual(['no controls']);
    await act(() => button(root, 'press')!.click());
    // A panel cannot press what it was not given.
    expect(callService).not.toHaveBeenCalled();
  });
});

describe('the rooms of the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const example = commands.answers.map_rooms.example;
  /** The choice as the panels get it, and a way to choose room 1 and press Clean. */
  function Probe({ data }: PanelProps) {
    const rooms = data.controls?.rooms;
    return (
      <div>
        <p>{rooms ? `${rooms.area} ${rooms.grid ? 'grid' : 'no grid'} [${rooms.chosen.join()}]` : 'none'}</p>
        <output class="starting">{data.controls?.starting.join() ?? ''}</output>
        <button onClick={() => rooms?.choose('rooms')}>rooms</button>
        <button onClick={() => rooms?.toggle(1)}>room 1</button>
        <button onClick={() => data.controls?.press('clean')}>clean</button>
      </div>
    );
  }

  /** `grids`: what `map_rooms` answers first; the example after them. */
  async function showRooms(answer: object, grids: (object | null)[] = []) {
    const fake = fakeConnection();
    const sent: { type: string; action?: string }[] = [];
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        const { type } = message as { type: string };
        sent.push(message as { type: string });
        const reply =
          type === 'roborock_dashboard/map_rooms'
            ? grids.length > 0 ? grids.shift() : example
            : type === 'roborock_dashboard/read_cleaning'
              ? { read: 'busy', cleaning: null }
              : answer;
        return Promise.resolve(reply as T);
      },
    });
    const shell = (state: string) => (
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state={state}
        stateText={state}
        panels={[{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe }]}
        t={createTranslator('en')}
      />
    );
    const root = await mount(shell('docked'));
    const live = (version: string) => ({ ...liveActive, active: false, clean_open: false, state: 'charging', task_rooms: null, map_rooms_version: version });
    await settle(() => fake.latest('live').send(live(example.version)));
    return {
      root,
      sent,
      fake,
      inState: (state: string) => settle(() => render(shell(state), root)),
      send: (version: string, more: object = {}) => settle(() => fake.latest('live').send({ ...live(version), ...more })),
    };
  }

  it('chooses rooms on the grid of the live version, and not on an older one', async () => {
    const { root, send } = await showRooms({ code: 'ok' });
    await act(() => button(root, 'rooms')!.click());
    await act(() => button(root, 'room 1')!.click());
    expect(texts(root, '.panel p')).toEqual(['rooms grid [1]']);
    // The live payload moved on: the grid read for the old version is not used.
    await send('ffffffffffffffff');
    expect(texts(root, '.panel p')).toEqual(['rooms no grid []']);
  });

  it('knows the rooms again after a reload of the integration that brings the same version', async () => {
    const grids: null[] = [];
    const { root, sent, send, inState } = await showRooms({ code: 'ok' }, grids);
    await act(() => button(root, 'rooms')!.click());
    expect(texts(root, '.panel p')).toEqual(['rooms grid []']);
    await inState('unavailable');
    // Core's vacuum is back before the integration has read the map.
    grids.push(null);
    await inState('docked');
    await settle();
    expect(texts(root, '.panel p')).toEqual(['rooms no grid []']);
    await send(example.version);
    await settle();
    expect(texts(root, '.panel p')).toEqual(['rooms grid []']);
    expect(sent.filter(({ type }) => type === 'roborock_dashboard/map_rooms')).toHaveLength(3);
  });

  describe('in an error with rooms or zones chosen', () => {
    it.each(['rooms', 'zones'] as const)('%s: Clean is the whole home, starts it once, and the choice comes back', async (area) => {
      const calls: { type: string }[] = [];
      const callService = vi.fn(() => Promise.resolve()) as unknown as Hass['callService'];
      const fake = fakeConnection();
      const hass = fakeHass({
        connection: fake.connection,
        callService,
        callWS: <T,>(message: object) => {
          calls.push(message as { type: string });
          const { type } = message as { type: string };
          return Promise.resolve((type === 'roborock_dashboard/map_rooms' ? example : { read: 'busy', cleaning: null }) as T);
        },
      });
      let rooms: RoomChoice | undefined;
      const now = PANELS[0].component;
      function Spy(props: PanelProps) {
        rooms = props.data.controls?.rooms;
        const Now = now;
        return <Now {...props} />;
      }
      const shell = (state: string) => (
        <Shell hass={hass} entityId={VACUUM} name="Robot" state={state} stateText={state}
          panels={[{ ...PANELS[0], component: Spy }]} t={createTranslator('en')} />
      );
      const root = await mount(shell('docked'));
      await settle(() => fake.latest('live').send({
        ...liveActive, active: false, clean_open: false, state: 'charging', task_rooms: null, map_rooms_version: example.version,
      }));
      const [first, second] = example.labels.map(({ id }: { id: number }) => id);
      await act(() => rooms!.choose(area));
      if (area === 'rooms') {
        await act(() => rooms!.toggle(first));
        await act(() => rooms!.toggle(second));
      } else {
        await act(() => rooms!.setZones([[0.05, 0.05, 0.95, 0.95]]));
      }
      const chosen = () => [rooms!.area, rooms!.chosen, rooms!.zones.length];
      const before = chosen();
      const checked = () => root.querySelector('.clean-tab[aria-checked="true"]')!;
      const main = () => root.querySelector<HTMLButtonElement>('.controls .control-main')!;
      const named = main().textContent;
      expect(checked().getAttribute('data-area')).toBe(area);
      expect(named).not.toContain('whole home');

      await act(() => { render(shell('error'), root); });
      expect(main().textContent).toBe('Clean: whole home');
      expect(checked().textContent).toBe('Whole home');
      expect([...root.querySelectorAll('.controls .clean-tab')].every((one) => one.getAttribute('aria-disabled') === 'true')).toBe(true);
      expect(root.querySelector('button.map-room')).toBeNull();
      await settle(() => main().click());
      expect(vi.mocked(callService).mock.calls).toEqual([['vacuum', 'start', {}, { entity_id: VACUUM }, false]]);
      expect(calls.filter((call) => call.type === 'roborock_dashboard/control')).toEqual([]);

      await act(() => { render(shell('docked'), root); });
      expect(chosen()).toEqual(before);
      expect(main().textContent).toBe(named);
    });
  });

  describe('the rooms a tap on Clean sent', () => {
    const starting = (root: HTMLElement) => root.querySelector('output.starting')!.textContent;
    async function tapped() {
      const shown = await showRooms({ code: 'ok' });
      await act(() => button(shown.root, 'rooms')!.click());
      await act(() => button(shown.root, 'room 1')!.click());
      await settle(() => button(shown.root, 'clean')!.click());
      expect(shown.sent.filter((one) => one.action === 'rooms')).toHaveLength(1);
      expect(starting(shown.root)).toBe('1');
      return shown;
    }

    it("stand as the clean's rooms until the robot's come", async () => {
      const { root, send } = await tapped();
      await send(example.version, { active: true, state: 'cleaning' });
      expect(starting(root)).toBe('1');
      await send(example.version, { active: true, state: 'cleaning', task_rooms: [1, 2] });
      expect(starting(root)).toBe('');
    });

    it('go with a reconnect', async () => {
      const { root, fake } = await tapped();
      await settle(() => fake.reconnect());
      expect(starting(root)).toBe('');
      expect(JSON.stringify(vi.mocked(console.debug).mock.calls)).toContain('rooms sent: no longer shown; %s","a reconnect');
    });

    it('go when the clean the live payload showed open ended', async () => {
      const { root, send } = await tapped();
      await send(example.version, { active: true, state: 'cleaning' });
      await send(example.version, { active: false, state: 'charging' });
      expect(starting(root)).toBe('');
    });
  });

  it('clears the choice when the integration says the map changed', async () => {
    const { root, sent } = await showRooms({ code: 'refused', reason: 'map_changed' });
    await act(() => button(root, 'rooms')!.click());
    await act(() => button(root, 'room 1')!.click());
    await settle(() => button(root, 'clean')!.click());
    expect(sent.filter((one) => one.action === 'rooms')).toHaveLength(1);
    expect(texts(root, '.panel p')).toEqual(['rooms grid []']);
  });
});

describe('the cleaning settings of the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const READ = 'roborock_dashboard/read_cleaning';
  async function showSettings(
    controls?: boolean,
    state = 'docked',
    panels: readonly PanelDef[] = PANELS,
    live: object = liveActive,
    callService?: Hass['callService'],
    more: Partial<LivePayload> = {},
  ) {
    const fake = fakeConnection();
    const calls: { type: string }[] = [];
    const hass = fakeHass({
      connection: fake.connection,
      ...(callService ? { callService } : {}),
      callWS: <T,>(message: object) => {
        calls.push(message as { type: string });
        return Promise.resolve((message as { type: string }).type === READ ? { read: 'busy', cleaning: null } : ({ code: 'ok' } as T)) as Promise<T>;
      },
    });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state={state}
        stateText="Docked"
        panels={panels}
        t={createTranslator('en')}
        {...(controls === undefined ? {} : { controls })}
      />,
    );
    // The live example has Vac followed by Mop: the card reads its mode while the rows show.
    await settle(() => fake.latest('live').send({ ...live, active: false, clean_open: false, state: 'charging', ...more }));
    return { root, calls, fake };
  }
  const reads = (calls: { type: string }[]) => calls.filter((call) => call.type === READ).length;
  // The live example with one setting moved: a change the card reads the mode on.
  const moved = (key: string, by: number) => {
    const cleaning = (liveActive as unknown as LivePayload).cleaning!;
    return {
      ...liveActive,
      active: false,
      clean_open: false,
      state: 'charging',
      cleaning: {
        ...cleaning,
        settings: cleaning.settings.map((row) => (row.key === key ? { ...row, current: Number(row.current) + by } : row)),
      },
    };
  };

  it('a change of the settings reads again, not while a call of either path is pending', async () => {
    const free = await showSettings();
    expect(reads(free.calls)).toBe(1);
    await settle(() => free.fake.latest('live').send(moved('water', 1)));
    expect(reads(free.calls)).toBe(2);
    document.body.replaceChildren();

    // A button's call that core has not answered.
    const service = vi.fn(() => new Promise<void>(() => {})) as unknown as Hass['callService'];
    const pressed = await showSettings(undefined, 'docked', PANELS, liveActive, service, { clean_open: true });
    await settle(() => pressed.root.querySelector<HTMLButtonElement>('.controls .control-resume')!.click());
    expect(service).toHaveBeenCalledTimes(1);
    await settle(() => pressed.fake.latest('live').send(moved('water', 1)));
    expect(reads(pressed.calls)).toBe(1);
    document.body.replaceChildren();

    // A setting that waits for its value.
    const chosen = await showSettings();
    const suction = [...chosen.root.querySelectorAll<HTMLButtonElement>('button.setting-row')].find(
      (one) => one.querySelector('.setting-label')?.textContent === 'Suction',
    )!;
    await settle(() => suction.click());
    const other = [...chosen.root.querySelectorAll<HTMLButtonElement>('.setting-option')].find(
      (one) => one.getAttribute('aria-pressed') === 'false',
    )!;
    await settle(() => other.click());
    expect(chosen.calls.filter((call) => call.type === 'roborock_dashboard/control')).toHaveLength(1);
    await settle(() => chosen.fake.latest('live').send(moved('water', 1)));
    expect(reads(chosen.calls)).toBe(1);
  });

  it.each([
    ['docked', { clean_open: true, active: true }, 'Resume', 'start'],
    ['error', { clean_open: true, active: true }, 'Resume', 'start'],
    ['error', {}, 'Clean: whole home', 'start'],
    ['error', { returning: true }, 'To the dock', 'return_to_base'],
  ] as const)("in %s with %j the button is what core does: %s", async (state, more, label, called) => {
    const service = vi.fn(() => Promise.resolve()) as unknown as Hass['callService'];
    const { root, calls } = await showSettings(undefined, state, PANELS, liveActive, service, more);
    const tapped = root.querySelector<HTMLButtonElement>('.controls .control')!;
    expect(tapped.textContent).toBe(label);
    await settle(() => tapped.click());
    expect(vi.mocked(service).mock.calls).toEqual([['vacuum', called, {}, { entity_id: VACUUM }, false]]);
    expect(calls.filter((call) => call.type === 'roborock_dashboard/control')).toEqual([]);
  });

  it('starts the whole home with the integration, never with core', async () => {
    const service = vi.fn(() => Promise.resolve()) as unknown as Hass['callService'];
    const { root, calls } = await showSettings(undefined, 'docked', PANELS, liveActive, service);
    await settle(() => root.querySelector<HTMLButtonElement>('.controls .control-clean')!.click());
    expect(calls.filter((call) => call.type === 'roborock_dashboard/control')).toEqual([
      { type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'whole_home' },
    ]);
    expect(service).not.toHaveBeenCalled();
  });

  it('says on the dock with a clean open that the vacuum may go on by itself while it charges', async () => {
    const more = { clean_open: true, active: true };
    const { root } = await showSettings(undefined, 'docked', PANELS, liveActive, undefined, more);
    expect(texts(root, '.controls .control-note')).toEqual([
      'Tap “Resume” to continue this clean. To end it, tap “Resume”, then “End and go to the dock”. The vacuum may also go on by itself once charged.',
    ]);
    // With the hours of do not disturb, of which the integration tells, both.
    const quiet = { ...more, notes: { ...(liveActive.notes as LivePayload['notes'])!, quiet_hours: ['22:00', '07:00'] as [string, string] } };
    expect(texts((await showSettings(undefined, 'docked', PANELS, liveActive, undefined, quiet)).root, '.controls .control-note')).toEqual([
      'Tap “Resume” to continue this clean. To end it, tap “Resume”, then “End and go to the dock”. The vacuum may also go on by itself once charged, but during Do not disturb (22:00–07:00) it may not.',
    ]);
  });

  it("gives the advice of core's errors, and the missing cleaning solution of its dock sensor", async () => {
    const fake = fakeConnection();
    const entry = (id: string, key: string, device: string) => ({ entity_id: id, platform: 'roborock', device_id: device, translation_key: key });
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>() => Promise.resolve({} as T),
      entities: {
        [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
        'sensor.error': entry('sensor.error', 'vacuum_error', 'robot'),
        'binary_sensor.fluid': entry('binary_sensor.fluid', 'clean_fluid_empty', 'dock'),
      },
      devices: {
        robot: { identifiers: [['roborock', 'duid']] },
        dock: { identifiers: [['roborock', 'duid_dock']] },
      },
      states: {
        ...fakeHass().states,
        'sensor.error': { entity_id: 'sensor.error', state: 'lidar_blocked', attributes: {} },
        'binary_sensor.fluid': { entity_id: 'binary_sensor.fluid', state: 'on', attributes: {} },
      },
      formatEntityState: ({ state }) => state,
    });
    const root = await mount(
      <Shell hass={hass} entityId={VACUUM} name="Robot" state="docked" stateText="Docked" panels={PANELS} t={createTranslator('en')} />,
    );
    await settle(() => fake.latest('live').send({ ...liveActive, active: false, clean_open: false, state: 'charging' }));
    expect(texts(root, '.now-warnings li')).toEqual(['Vacuum: LiDAR blockedCheck that nothing blocks the laser turret on top of the vacuum.']);
    expect(texts(root, '.station dt')).toEqual(['Floor cleaning solution']);
    expect(texts(root, '.station dd')).toEqual(['empty or removed']);
  });

  it('warns of an unknown error the live data names, not of one still held while offline', async () => {
    const more = { unknown_errors: ['vacuum' as const] };
    const warned = async (state: string) =>
      texts((await showSettings(undefined, state, PANELS, liveActive, undefined, more)).root, '.now-warnings li');
    expect(await warned('error')).toEqual(['Unknown error. Check it in the Roborock app.']);
    expect(await warned('unavailable')).toEqual([]);
  });

  it('offline the section only says so, and with controls false not even that', async () => {
    const { root } = await showSettings(undefined, 'unavailable');
    expect(texts(root, '.controls .control-note')).toEqual(['The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date.']);
    expect(root.querySelector('.controls .control')).toBeNull();
    // The robot's own offline state, which core reports as an error.
    const own = await showSettings(undefined, 'error', PANELS, liveActive, undefined, { state: 'device_offline' });
    expect(texts(own.root, '.controls .control-note')).toEqual(['The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date.']);
    expect(own.root.querySelector('.controls .control, .controls .setting-rows, .controls .settings-line')).toBeNull();
    expect((await showSettings(false, 'unavailable')).root.querySelector('.controls')).toBeNull();
    expect((await showSettings(false, 'error')).root.querySelector('.controls')).toBeNull();
  });

  it('reads nothing while the vacuum is in error', async () => {
    const { root, calls } = await showSettings(undefined, 'error');
    expect(root.querySelector('.setting-rows')).not.toBeNull();
    expect(reads(calls)).toBe(0);
  });

  it('on patrol shows the settings, dimmed, under the sentence, asks for nothing, and finds the robot', async () => {
    // Core has no word for a patrol: its vacuum is unknown.
    const { root, calls } = await showSettings(undefined, 'unknown', PANELS, liveActive, undefined, {
      state: 'patrol', map_rooms_version: null, obstacles: null, rooms: {},
    });
    const pill = root.querySelector('.state-pill')!;
    expect([pill.textContent, pill.className]).toEqual(['Patrol', expect.stringContaining('primary')]);
    expect(texts(root, '.controls .info-line')).toEqual(['The vacuum is on patrol, not cleaning. You can stop it in the Roborock app.']);
    expect(root.querySelector('.setting-rows')).not.toBeNull();
    expect(root.querySelector('.settings-line')!.getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('.control, .clean-tabs, .routines')).toBeNull();
    expect(root.querySelector('.find-robot')).not.toBeNull();
    expect(calls.filter(({ type }) => type === READ || type.includes('room'))).toEqual([]);
  });

  describe('the advice to vacuum before mopping', () => {
    const DAY = 86_400_000;
    const { cleaning } = liveActive as unknown as LivePayload;
    async function advice(state: string, mode: string, days: number | null, more: Partial<LivePayload> = {}) {
      const { root, fake } = await showSettings(undefined, state, PANELS, liveActive, undefined, {
        cleaning: { ...cleaning!, mode }, ...more,
      });
      const [newest] = historyExample.records;
      const at = (ago: number) => new Date(Date.now() - ago).toISOString();
      const records = days === null ? [] : [{ ...newest, begin: at(days * DAY + 3_600_000), end: at(days * DAY) }];
      // A patrol of today is no clean.
      const patrols = { records: [{ ...newest, begin: at(7_200_000), end: at(3_600_000) }], total: 1 };
      await settle(() => fake.latest('history').send({ ...historyExample, records, total: records.length, patrols }));
      return texts(root, '.control-advice');
    }

    it('stands where the vacuum could start to mop, days after the last clean', async () => {
      expect(await advice('docked', 'mop', 4.2)).toEqual(['The last clean was 4 days ago. It is worth vacuuming before mopping.']);
      expect(await advice('idle', 'mop', 4.2, { state: 'idle' })).toHaveLength(1);
    });

    it('goes by the end in the live timeline while the record of that clean is not read yet', async () => {
      const ended = (days: number) => ({
        events: [{ type: 'task_end', time: Math.round((Date.now() - days * DAY) / 1000), raw_type: 0, values: {} }],
      });
      expect(await advice('docked', 'mop', 4.2, ended(0.1))).toEqual([]);
      // That of the clean the history has changes nothing.
      expect(await advice('docked', 'mop', 4.2, ended(4.2))).toHaveLength(1);
    });

    it.each([
      ['another mode', 'docked', 'vac_and_mop', 4.2, {}],
      ['a clean of yesterday', 'docked', 'mop', 1, {}],
      ['no history', 'docked', 'mop', null, {}],
      ['a clean that runs', 'cleaning', 'mop', 4.2, { active: true, clean_open: true, state: 'cleaning' }],
      ['an unfinished clean', 'docked', 'mop', 4.2, { active: true, clean_open: true }],
      ['the work of the dock', 'docked', 'mop', 4.2, { state: 'emptying_the_bin' }],
      ['an error', 'error', 'mop', 4.2, { state: 'error' }],
    ] as const)('is not there with %s', async (_, state, mode, days, more) => {
      expect(await advice(state, mode, days, more)).toEqual([]);
    });
  });

  it('controls false reads nothing and shows no rows', async () => {
    const { root, calls } = await showSettings(false);
    expect(root.querySelector('.setting-rows')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('shows the rows and reads the mode once they are on screen', async () => {
    const { root, calls } = await showSettings();
    expect(root.querySelector('.setting-rows')).not.toBeNull();
    expect(calls.filter((call) => call.type === READ)).toHaveLength(1);
  });

  it('shows no rows and reads nothing while the vacuum is unavailable', async () => {
    const { root, calls } = await showSettings(undefined, 'unavailable');
    expect(root.querySelector('.setting-rows')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('gives the panels no settings while the vacuum is unavailable or has no state', async () => {
    function Probe({ data }: PanelProps) {
      return <p>{data.controls ? String(data.controls.cleaning?.mode ?? 'no settings') : 'no controls'}</p>;
    }
    const probe: PanelDef[] = [{ id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe }];
    const shown = async (state: string, more: Partial<LivePayload> = {}) =>
      texts((await showSettings(undefined, state, probe, liveActive, undefined, more)).root, '.panel p');
    expect(await shown('docked')).toEqual(['vac_then_mop']);
    expect(await shown('unavailable')).toEqual(['no settings']);
    expect(await shown('unknown')).toEqual(['no settings']);
    // A patrol is told by the live data alone, which may be older than the loss of the vacuum.
    expect(await shown('unknown', { state: 'patrol' })).toEqual(['vac_then_mop']);
    expect(await shown('unavailable', { state: 'patrol' })).toEqual(['no settings']);
  });

  it('a tap on the dimmed Mode row reads once', async () => {
    const active = liveActive as unknown as LivePayload;
    const unknown = { ...active, cleaning: { ...active.cleaning!, mode: null } };
    const { root, calls } = await showSettings(undefined, 'docked', PANELS, unknown);
    const reads = () => calls.filter((call) => call.type === READ).length;
    // Once as the rows came on screen; its answer was busy, so the mode stays unread.
    expect(reads()).toBe(1);
    expect(texts(root, '.setting-line')).toEqual(["The vacuum hasn't told the mode yet."]);
    await settle(() => root.querySelector<HTMLButtonElement>('button.setting-row')!.click());
    expect(reads()).toBe(2);
  });

  describe('on a phone, where the rows are not drawn', () => {
    // The rows are hidden (nothing of them is on screen); the Settings line is drawn.
    class RowsHidden {
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe() {
        const entry = { isIntersecting: false, boundingClientRect: { width: 10, height: 10 } };
        this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect() {}
    }
    beforeEach(() => {
      vi.stubGlobal('IntersectionObserver', RowsHidden);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('opening the settings sheet reads the mode once, and the closed sheet reads nothing', async () => {
      const { root, calls } = await showSettings();
      expect(reads(calls)).toBe(0);
      await settle(() => root.querySelector<HTMLButtonElement>('button.settings-line')!.click());
      expect(root.querySelector<HTMLDialogElement>('dialog.settings-sheet')!.open).toBe(true);
      expect(reads(calls)).toBe(1);
    });

    it('reads nothing in an error: the line waits and opens nothing', async () => {
      const { root, calls } = await showSettings(undefined, 'error');
      await settle(() => root.querySelector<HTMLButtonElement>('button.settings-line')!.click());
      expect(root.querySelector<HTMLDialogElement>('dialog.settings-sheet')!.open).toBe(false);
      expect(reads(calls)).toBe(0);
    });

    it('controls false has no line and reads nothing', async () => {
      const { root, calls } = await showSettings(false);
      expect(root.querySelector('.settings-line')).toBeNull();
      expect(calls).toEqual([]);
    });
  });

  it('a mode button sends the values of the last regular mode', async () => {
    const { root, calls } = await showSettings();
    const cleaning = (liveActive as unknown as LivePayload).cleaning!;
    const current = (key: string) => cleaning.settings.find((row) => row.key === key)!.current;
    const row = [...root.querySelectorAll<HTMLButtonElement>('button.setting-row')].find(
      (one) => one.querySelector('.setting-label')?.textContent === 'Mode',
    )!;
    await settle(() => row.click());
    const vacuum = [...root.querySelectorAll<HTMLButtonElement>('.setting-option')].find(
      (one) => one.textContent === 'Vacuum',
    )!;
    await settle(() => vacuum.click());
    expect(calls.filter((call) => call.type === 'roborock_dashboard/control')).toEqual([
      {
        type: 'roborock_dashboard/control',
        entity_id: VACUUM,
        action: 'set_setting',
        setting: 'mode',
        option: 'vacuum',
        last: { fan: current('fan'), water: current('water'), route: current('route') },
      },
    ]);
  });
});

it("the reset of a part's counter goes from its row to the integration, once", async () => {
  const id = 'sensor.robot_main_brush_time_left';
  const fake = fakeConnection();
  const calls: object[] = [];
  const base = fakeHass();
  const hass = fakeHass({
    connection: fake.connection,
    states: { ...base.states, [id]: { entity_id: id, state: '54', attributes: { unit_of_measurement: 'h' } } },
    entities: {
      [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
      [id]: { entity_id: id, platform: 'roborock', device_id: 'robot', translation_key: 'main_brush_time_left' },
    },
    callWS: <T,>(message: object) => {
      calls.push(message);
      return new Promise<T>(() => {});
    },
  });
  const root = await mount(
    <Shell
      hass={hass}
      entityId={VACUUM}
      name="Robot"
      state="docked"
      stateText="Docked"
      panels={PANELS}
      t={createTranslator('en')}
    />,
  );
  await settle(() => fake.latest('live').send(liveIdle));
  await settle(() => root.querySelector<HTMLButtonElement>('.maintenance')!.click());
  await settle(() => root.querySelector<HTMLButtonElement>('button.part')!.click());
  await settle(() => button(root, 'Reset the counter')!.click());
  const sent = () => calls.filter((call) => (call as { action?: string }).action === 'reset_part');
  expect(sent()).toEqual([
    { type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'reset_part', part: 'main_brush' },
  ]);
  expect(root.querySelector('.part-question [aria-busy="true"]')).not.toBeNull();
  await settle(() => button(root, 'Reset the counter')!.click());
  expect(sent()).toHaveLength(1);
});

describe('shell: find the robot', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const three: PanelDef[] = [...both, { id: 'photos', titleKey: 'panel.photos', icon: 'photos', component: History }];
  const UNCONFIRMED = "The vacuum didn't confirm; it may have made a sound.";
  const find = (root: ParentNode) => root.querySelector<HTMLButtonElement>('button.find-robot');
  const notice = (root: ParentNode) => root.querySelector('.find-notice');

  async function mountShell(
    callService: Hass['callService'],
    state = 'cleaning',
    more: { controls?: boolean; live?: LivePayload; state?: string } = {},
  ) {
    const fake = fakeConnection();
    const calls: { type?: string }[] = [];
    const hass = fakeHass({
      connection: fake.connection,
      callService,
      callWS: <T,>(message: object) => {
        calls.push(message);
        return Promise.resolve({} as T);
      },
    });
    const element = () => (
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state={more.state ?? state}
        stateText={state}
        panels={three}
        controls={more.controls}
        t={createTranslator('en')}
      />
    );
    const root = await mount(element());
    await settle(() => fake.latest('live').send(more.live ?? (liveActive as unknown as LivePayload)));
    return { root, fake, calls, again: () => act(() => render(element(), root)) };
  }

  it('takes no second tap of a double tap on a tab, whose shorter page may bring it under the finger', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
    const send = vi.fn(() => Promise.resolve());
    const { root } = await mountShell(send);
    await finger(button(root, 'Photos')!);
    await finger(find(root)!);
    expect(send).not.toHaveBeenCalled();
    now.mockReturnValue(1_000_000 + QUICK);
    await finger(find(root)!);
    expect(send).toHaveBeenCalledOnce();
    await act(() => render(null, root));
  });

  it('is in the header on every tab, a round button before the battery', async () => {
    const { root } = await mountShell(vi.fn(() => Promise.resolve()));
    for (const tab of ['Now', 'History', 'Photos']) {
      await settle(() => button(root, tab)?.click());
      const found = find(root)!;
      expect([found.getAttribute('aria-label'), found.title]).toEqual(['Find the vacuum', 'Find the vacuum']);
      expect(found.classList.contains('icon-button')).toBe(true);
      expect(found.closest('header .header-end')).not.toBeNull();
      expect(found.nextElementSibling?.classList.contains('battery')).toBe(true);
    }
    expect(STYLES).toMatch(/\.icon-button \{[^}]*width: 40px;[^}]*height: 40px;[^}]*border-radius: 50%/);
  });

  it('is not there with the controls off, nor for a vacuum that cannot be reached', async () => {
    const send = vi.fn(() => Promise.resolve());
    expect(find((await mountShell(send, 'cleaning', { controls: false })).root)).toBeNull();
    expect(find((await mountShell(send, 'unavailable')).root)).toBeNull();
    const offline = { ...(liveIdle as unknown as LivePayload), state: 'device_offline' };
    expect(find((await mountShell(send, 'error', { live: offline })).root)).toBeNull();
    // Another error is not offline.
    expect(find((await mountShell(send, 'error')).root)).not.toBeNull();
  });

  it.each(['the vacuum is unavailable', 'the vacuum is offline', 'the controls go off'])(
    'gives the focus its button held to the current tab when %s',
    async (when) => {
      const debug = vi.mocked(console.debug);
      for (const held of [true, false]) {
        const more: { controls?: boolean; state?: string } = {};
        const { root, fake, again } = await mountShell(vi.fn(() => Promise.resolve()), 'cleaning', more);
        await settle(() => button(root, 'History')?.click());
        const history = button(root, 'History')!;
        const elsewhere = button(root, 'Photos')!;
        (held ? find(root)! : elsewhere).focus();
        debug.mockClear();
        if (when === 'the vacuum is offline') {
          more.state = 'error';
          await again();
          await settle(() => fake.latest('live').send({ ...liveIdle, state: 'device_offline' }));
        } else {
          Object.assign(more, when === 'the controls go off' ? { controls: false } : { state: 'unavailable' });
          await settle(again);
        }
        expect(find(root)).toBeNull();
        expect(document.activeElement).toBe(held ? history : elsewhere);
        const said = debug.mock.calls.filter(([format]) => String(format).includes(': find: the focused'));
        expect(said).toEqual(
          held ? [['roborock-dashboard-card: find: the focused button went; the focus goes to %s', 'the current tab']] : [],
        );
        document.body.replaceChildren();
      }
    },
  );

  it('calls core once on a tap, shows the ring until it settles, and adds nothing after a success', async () => {
    let done = () => {};
    const callService = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    const { root, calls } = await mountShell(callService);
    await settle(() => find(root)!.click());
    await settle(() => find(root)!.click());
    expect(callService.mock.calls).toEqual([['vacuum', 'locate', {}, { entity_id: VACUUM }, false]]);
    expect([find(root)!.getAttribute('aria-busy'), find(root)!.getAttribute('aria-disabled')]).toEqual(['true', 'true']);
    expect(find(root)!.querySelector('.control-spinner')).not.toBeNull();
    await settle(() => done());
    expect(find(root)!.hasAttribute('aria-busy')).toBe(false);
    expect(notice(root)).toBeNull();
    expect(calls.map((call) => call.type)).not.toContain('roborock_dashboard/refresh');
  });

  it('says a rejection under the tabs, on the open tab, until another tab', async () => {
    const callService = vi.fn(() => Promise.reject(new Error('no')));
    const { root, fake, again } = await mountShell(callService);
    for (const tab of ['Now', 'History', 'Photos']) {
      await settle(() => button(root, tab)?.click());
      await settle(() => find(root)!.click());
      expect(texts(notice(root)!, 'li')).toEqual([UNCONFIRMED]);
      // Its own name, beside the group of the warnings.
      expect([notice(root)!.getAttribute('role'), notice(root)!.getAttribute('aria-label')]).toEqual([
        'group',
        'Find the vacuum',
      ]);
      expect(notice(root)!.previousElementSibling?.tagName).toBe('NAV');
      expect(notice(root)!.nextElementSibling?.classList.contains('panel')).toBe(true);
    }
    // A re-render, a push and a tap on the open tab leave it.
    await again();
    await settle(() => fake.latest('live').send(liveIdle as unknown as LivePayload));
    await settle(() => button(root, 'Photos')?.click());
    expect(notice(root)).not.toBeNull();
    await settle(() => button(root, 'Now')?.click());
    expect(notice(root)).toBeNull();
    expect(callService).toHaveBeenCalledTimes(3);
  });
});

describe('shell: the routines', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows them on Now and presses the tapped one once; none with the controls off', async () => {
    const entry = (id: string) => ({ entity_id: id, platform: 'roborock', device_id: 'dev' });
    const callService = vi.fn(() => new Promise<void>(() => {}));
    for (const controls of [true, false]) {
      const fake = fakeConnection();
      const hass = fakeHass({
        connection: fake.connection,
        callService: callService as unknown as Hass['callService'],
        entities: { [VACUUM]: entry(VACUUM), 'button.a': { ...entry('button.a'), name: 'After dinner' } },
        states: {
          [VACUUM]: { entity_id: VACUUM, state: 'docked', attributes: { friendly_name: 'Robot' } },
          'button.a': { entity_id: 'button.a', state: 'unknown', attributes: {} },
        },
      });
      const root = await mount(
        <Shell
          hass={hass}
          entityId={VACUUM}
          name="Robot"
          state="docked"
          stateText="Docked"
          panels={PANELS}
          controls={controls}
          t={createTranslator('en')}
        />,
      );
      await settle(() => fake.latest('live').send(liveIdle as unknown as LivePayload));
      if (!controls) {
        expect(root.querySelector('.part-routines')).toBeNull();
        continue;
      }
      // Under Clean, in List.
      const section = root.querySelector('.zone-list > .part-routines')!;
      expect(section.previousElementSibling?.classList.contains('part-settings') ||
        section.previousElementSibling?.classList.contains('part-controls')).toBe(true);
      const pill = () => root.querySelector<HTMLButtonElement>('button.routine')!;
      await settle(() => pill().click());
      await settle(() => pill().click());
      expect(callService.mock.calls).toEqual([['button', 'press', {}, { entity_id: 'button.a' }, false]]);
      expect(pill().getAttribute('aria-busy')).toBe('true');
    }
  });
});

describe('the cleaning order in the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const example = commands.answers.map_rooms.example;
  let controls: PanelControls;
  function Probe({ data }: PanelProps) {
    controls = data.controls!;
    return <div />;
  }
  const panels: PanelDef[] = [
    { id: 'now', titleKey: 'panel.now', icon: 'now', component: Probe },
    { id: 'history', titleKey: 'panel.history', icon: 'history', component: Probe },
  ];

  async function showOrder() {
    const fake = fakeConnection();
    const sent: { type: string; action?: string }[] = [];
    let stored = [2, 1];
    let grid = example;
    let late: (() => void)[] | null = null;
    /** From here the order is answered only when the test says so. */
    const holdOrder = () => {
      const held: (() => void)[] = (late = []);
      return () => settle(() => held.splice(0).forEach((answer) => answer()));
    };
    const serveVersion = (version: string) => {
      grid = { ...example, version };
    };
    const answerOrder = (segments: number[]) => {
      stored = segments;
    };
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        sent.push(message as { type: string });
        const { type } = message as { type: string };
        const reply =
          type === 'roborock_dashboard/map_rooms'
            ? grid
            : type === 'roborock_dashboard/clean_order'
              ? { code: 'ok', map: example.map, map_rooms_version: grid.version, segments: stored }
              : type === 'roborock_dashboard/control'
                ? { code: 'ok' }
                : { read: 'busy', cleaning: null };
        if (late && type === 'roborock_dashboard/clean_order') {
          return new Promise<T>((resolve) => late!.push(() => resolve(reply as T)));
        }
        return Promise.resolve(reply as T);
      },
    });
    const shell = (state: string) => (
      <Shell hass={hass} entityId={VACUUM} name="Robot" state={state} stateText={state} panels={panels} t={createTranslator('en')} />
    );
    const root = await mount(shell('docked'));
    const live = {
      ...liveActive, active: false, clean_open: false, state: 'charging', task_rooms: null,
      map_rooms_version: example.version, control_features: { order: true, skip: false, add_area: false },
    };
    const send = (more: object = {}) => settle(() => fake.latest('live').send({ ...live, ...more }));
    await send();
    const reads = () => sent.filter((one) => one.type === 'roborock_dashboard/clean_order').length;
    const state = (next: string) => act(() => { render(shell(next), root); });
    const open = async () => {
      await settle(() => void controls.order.open());
      await settle();
    };
    const tab = (name: string) => act(() => button(root, name)!.click());
    return { root, sent, fake, send, reads, state, open, tab, answerOrder, serveVersion, holdOrder };
  }

  it('offers the order only to a free robot that keeps one', async () => {
    const { send, state } = await showOrder();
    expect(controls.order.offered).toBe(true);
    await state('idle');
    expect(controls.order.offered).toBe(true);
    for (const next of ['cleaning', 'returning', 'error', 'unavailable']) {
      await state(next);
      expect([next, controls.order.offered]).toEqual([next, false]);
    }
    await state('docked');
    await send({ clean_open: true });
    expect(controls.order.offered).toBe(false);
    await send({ active: true });
    expect(controls.order.offered).toBe(false);
    await send({ control_features: { order: false, skip: false, add_area: false } });
    expect(controls.order.offered).toBe(false);
  });

  it('reads once as Rooms opens, and not on a push, a re-render or a reconnect', async () => {
    const { send, reads, state, fake } = await showOrder();
    expect(reads()).toBe(0);
    await settle(() => controls.rooms.choose('rooms'));
    await settle();
    expect(reads()).toBe(1);
    expect(controls.order.segments).toEqual([2, 1]);
    await send({ battery: 50 });
    await state('docked');
    await settle(() => fake.reconnect());
    await send();
    expect(reads()).toBe(1);
  });

  it('does not read while another panel shows', async () => {
    const { send, tab, reads, serveVersion } = await showOrder();
    await settle(() => controls.rooms.choose('rooms'));
    await settle();
    await tab('History');
    serveVersion('ffffffffffffffff');
    await send({ map_rooms_version: 'ffffffffffffffff' });
    await settle();
    expect(reads()).toBe(1);
    await tab('Now');
    await settle();
    expect(reads()).toBe(2);
  });

  it('neither offers nor reads the order while the rooms of a clean stand on the map', async () => {
    const { send, reads } = await showOrder();
    await send({ task_rooms: [1] });
    await settle(() => controls.rooms.choose('rooms'));
    expect([controls.order.offered, reads()]).toEqual([false, 0]);
  });

  it('neither offers nor reads the order after rooms were sent to be cleaned', async () => {
    const { reads, tab } = await showOrder();
    await settle(() => controls.rooms.choose('rooms'));
    await settle(() => controls.rooms.toggle(1));
    await settle(() => controls.press('clean'));
    expect(controls.starting).toEqual([1]);
    expect(controls.order.offered).toBe(false);
    const before = reads();
    await tab('History');
    await tab('Now');
    expect(reads()).toBe(before);
  });

  it('keeps the draft over a tab switch, and stores what was saved', async () => {
    const { open, tab, sent, reads } = await showOrder();
    await open();
    await act(() => controls.order.set([1, 3]));
    await tab('History');
    await tab('Now');
    expect(controls.order.draft).toEqual([1, 3]);
    await settle(() => controls.saveOrder([1, 3]));
    expect(sent.filter((one) => one.action === 'order')).toEqual([
      { type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'order', map: example.map,
        map_rooms_version: example.version, segments: [1, 3] },
    ]);
    expect([controls.order.draft, controls.order.segments, reads()]).toEqual([null, [1, 3], 1]);
  });

  it('opens no editor for a tap whose answer comes after a tab switch', async () => {
    const { tab, holdOrder } = await showOrder();
    const answer = holdOrder();
    await settle(() => void controls.order.open());
    expect(controls.order.opening).toBe(true);
    await tab('History');
    await tab('Now');
    await answer();
    expect([controls.order.opening, controls.order.draft]).toEqual([false, null]);
  });

  it('reads again on a tap on Order and opens on the newer order', async () => {
    const { open, reads, answerOrder } = await showOrder();
    await settle(() => controls.rooms.choose('rooms'));
    await settle(() => controls.rooms.choose('whole'));
    answerOrder([3, 2]);
    await open();
    expect([reads(), controls.order.draft]).toEqual([2, [3, 2]]);
  });

  it('closes the editor, with a word, when the rooms change, and silently when a clean starts', async () => {
    const { open, send, state } = await showOrder();
    await open();
    await send({ map_rooms_version: 'ffffffffffffffff' });
    expect(controls.order.draft).toBeNull();
    expect(controls.notices).toEqual(['The map changed. Choose the rooms again.']);
    await send();
    await open();
    await state('cleaning');
    expect(controls.order.draft).toBeNull();
    expect(controls.notices).toEqual([]);
  });
});

describe('a clean that is over though core still reports it open', () => {
  const step = (type: string, time: number) => ({ time, type, raw_type: 0, values: {} });
  const running = {
    ...liveActive,
    state: 'segment_cleaning',
    clean_open: true,
    returning: false,
    events: [step('clean_start', 1)],
  };
  const way = { ...running, state: 'returning_home', returning: true, room_id: null };

  async function follow() {
    const callService = vi.fn(() => Promise.resolve()) as unknown as Hass['callService'];
    const fake = fakeConnection();
    const hass = fakeHass({
      connection: fake.connection,
      callService,
      callWS: <T,>() => Promise.resolve({ code: 'ok' } as T),
    });
    let seen: PanelControls;
    function Spy(props: PanelProps) {
      seen = props.data.controls!;
      return <p />;
    }
    const spied: PanelDef[] = [{ ...PANELS[0], component: Spy }, both[1]];
    const shell = (state: string) => (
      <Shell hass={hass} entityId={VACUUM} name="Robot" state={state} stateText={state}
        panels={spied} t={createTranslator('en')} />
    );
    const root = await mount(shell('cleaning'));
    const push = (state: string, live: object) =>
      settle(async () => {
        render(shell(state), root);
        await fake.latest('live').send(live);
      });
    const offered = () => ({
      main: seen.buttons.main && `${seen.buttons.main.kind}${seen.buttons.main.disabled ? ' (off)' : ''}`,
      back: seen.cleanActions.some((one) => one.kind === 'back'),
    });
    await push('cleaning', running);
    /** The card drawn again with no push of the live data. */
    const redraw = (state: string) => settle(() => render(shell(state), root));
    return { root, shell, push, redraw, offered, callService,
      /** Presses End; `then`: the state the card is drawn with at once after it. */
      press: (then?: string) => settle(async () => {
        seen.press('end');
        if (then) {
          render(shell(then), root);
        }
      }),
    };
  }

  it('offers the way back on a trip of an open clean, and as the main button paused on it', async () => {
    const { push, offered } = await follow();
    await push('returning', way);
    expect(offered()).toEqual({ main: 'pause', back: true });
    await push('paused', { ...way, state: 'paused' });
    expect(offered()).toEqual({ main: 'back', back: false });
  });

  it.each([
    ['its normal end', [step('clean_start', 1), step('task_end', 14)]],
    ['an End in the app', [step('clean_start', 1), step('task_end', 123)]],
  ])('offers no way back after %s', async (_, events) => {
    const { push, offered } = await follow();
    await push('returning', { ...way, events });
    expect(offered()).toEqual({ main: 'pause', back: false });
    await push('paused', { ...way, state: 'paused', events });
    expect(offered()).toEqual({ main: 'resume (off)', back: false });
  });

  it('offers none after an End of the card, through a push that still says cleaning and a tab switch', async () => {
    const { root, push, offered, press } = await follow();
    await press();
    await push('cleaning', { ...running, battery: 41 });
    await push('returning', way);
    expect(offered()).toEqual({ main: 'pause', back: false });
    await settle(() => button(root, 'History')!.click());
    await settle(() => button(root, 'Now')!.click());
    expect(offered().back).toBe(false);
    await push('paused', { ...way, state: 'paused' });
    expect(offered()).toEqual({ main: 'resume (off)', back: false });
  });

  it.each([
    ['a push with no clean open', 'returning', { ...way, clean_open: false }],
    ['a clean that runs again', 'cleaning', running],
  ])('offers it again after %s', async (_, state, live) => {
    const { push, offered, press } = await follow();
    await press();
    await push('returning', way);
    await push(state, live);
    await push('returning', way);
    expect(offered().back).toBe(true);
  });

  // What says a clean is over counts for CLEAN_OVER_MS, then until a push still says it is open.
  const home = { ...running, state: 'charging' };
  const clock = () => vi.spyOn(Date, 'now').mockReturnValue(1000);
  const unconfirmed = { message: 'Error while calling return_to_base' };
  const forgotten = 'roborock-dashboard-card: controls: the clean is still open long after %s, which no longer says it is over';
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps Resume off while core is old after an End that was not confirmed and was carried out', async () => {
    const now = clock();
    const { push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValue(unconfirmed);
    await press();
    now.mockReturnValue(1000 + 12_000);
    await push('docked', home);
    expect(offered().main).toBe('resume (off)');
    now.mockReturnValue(1000 + CLEAN_OVER_MS - 1);
    await push('idle', { ...home, battery: 40 });
    expect(offered().main).toBe('resume (off)');
    now.mockRestore();
  });

  it.each([
    ['idle, not confirmed', 'idle', true],
    ['docked after a wash, not confirmed', 'docked', true],
    ['idle, confirmed', 'idle', false],
    ['paused, confirmed', 'paused', false],
  ])('gives Resume back after an End that did nothing: %s', async (_, state, lost) => {
    const now = clock();
    const { push, offered, press, callService } = await follow();
    if (lost) {
      vi.mocked(callService).mockRejectedValue(unconfirmed);
    }
    await press();
    await push(state, home);
    now.mockReturnValue(1000 + CLEAN_OVER_MS - 1);
    await push(state, { ...home, battery: 41 });
    expect(offered().main).toBe('resume (off)');
    now.mockReturnValue(1000 + CLEAN_OVER_MS);
    await push(state, { ...home, battery: 42 });
    expect(offered().main).toBe('resume');
    expect(console.debug).toHaveBeenCalledWith(forgotten, 'the End of the card');
    now.mockRestore();
  });

  it.each(['docked', 'idle', 'paused', 'error'])(
    'does not let a task end of the timeline hold Resume for good, %s with the clean still open',
    async (state) => {
      const now = clock();
      const { push, offered } = await follow();
      const over = { ...home, events: [step('clean_start', 1), step('task_end', 14)] };
      await push(state, over);
      now.mockReturnValue(1000 + CLEAN_OVER_MS - 1);
      await push(state, { ...over, battery: 41 });
      expect(offered().main).toBe('resume (off)');
      now.mockReturnValue(1000 + CLEAN_OVER_MS);
      await push(state, { ...over, battery: 42 });
      await push(state, { ...over, battery: 43 });
      expect(offered().main).toBe('resume');
      expect(vi.mocked(console.debug).mock.calls.filter(([format]) => format === forgotten)).toEqual([
        [forgotten, 'the task end'],
      ]);
      now.mockRestore();
    },
  );

  it('offers the way back again once a task end is that old, and counts a newer one anew', async () => {
    const now = clock();
    const { push, offered } = await follow();
    const events = [step('clean_start', 1), step('task_end', 14)];
    await push('returning', { ...way, events });
    now.mockReturnValue(1000 + CLEAN_OVER_MS);
    await push('returning', { ...way, events, battery: 41 });
    expect(offered().back).toBe(true);
    await push('returning', { ...way, events: [...events, step('task_end', 30)] });
    expect(offered().back).toBe(false);
    now.mockRestore();
  });

  const over = { ...home, events: [step('clean_start', 1), step('task_end', 14)] };

  it('does not count a redraw without a new push, however late', async () => {
    const now = clock();
    const { push, redraw, offered } = await follow();
    await push('docked', over);
    now.mockReturnValue(1000 + CLEAN_OVER_MS);
    await redraw('docked');
    expect(offered().main).toBe('resume (off)');
    now.mockRestore();
  });

  it('does not count a late push that no longer says the clean is open', async () => {
    const now = clock();
    const { push, press } = await follow();
    await press();
    now.mockReturnValue(1000 + CLEAN_OVER_MS);
    await push('docked', { ...home, clean_open: false });
    expect(console.debug).not.toHaveBeenCalledWith(forgotten, expect.anything());
    now.mockRestore();
  });

  it('counts a task end anew after the clean closed', async () => {
    const now = clock();
    const { push, offered } = await follow();
    await push('docked', over);
    await push('docked', { ...over, clean_open: false });
    now.mockReturnValue(1000 + CLEAN_OVER_MS);
    await push('docked', over);
    expect(offered().main).toBe('resume (off)');
    now.mockRestore();
  });

  it('keeps the mark of a newer End when an older one is refused late', async () => {
    const { push, offered, press, callService } = await follow();
    let refuse!: (error: unknown) => void;
    vi.mocked(callService).mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    await press();
    await push('paused', { ...running, state: 'paused' });
    await press();
    await settle(() => refuse({ message: 'Not allowed' }));
    await push('returning', way);
    expect(offered().back).toBe(false);
  });

  it('keeps the mark of an End that was lost when a second one is refused', async () => {
    const { push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValueOnce(unconfirmed);
    await press();
    vi.mocked(callService).mockRejectedValueOnce({ message: 'Not allowed' });
    await press();
    await push('returning', way);
    expect(offered().back).toBe(false);
  });

  it('drops the mark of a lost End once the vacuum cleans again, also when it left cleaning under a second, refused one', async () => {
    const { root, shell, push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValueOnce(unconfirmed);
    await press();
    let refuse!: (error: unknown) => void;
    vi.mocked(callService).mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    await press();
    await push('returning', way);
    // The vacuum cleans again before the card was drawn with the refusal, so that
    // only what the refused End saw tells that it had left.
    await settle(async () => {
      refuse({ message: 'Not allowed' });
      await new Promise((done) => setTimeout(done));
      render(shell('cleaning'), root);
    });
    await push('returning', way);
    expect(offered().back).toBe(true);
  });

  it.each([2, 3])('keeps the mark of a lost End when %i after it are refused, the oldest first', async (count) => {
    const { push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValueOnce(unconfirmed);
    await press();
    const refuse: ((error: unknown) => void)[] = [];
    vi.mocked(callService).mockImplementation(() => new Promise((_, reject) => refuse.push(reject)));
    await press();
    // Another End can be sent once the state changed.
    for (const state of ['paused', 'idle'].slice(0, count - 1)) {
      await push(state, { ...running, state });
      await press();
    }
    expect(refuse).toHaveLength(count);
    for (const one of refuse) {
      await settle(() => one({ message: 'Not allowed' }));
    }
    await push('returning', way);
    expect(offered().back).toBe(false);
  });

  it('drops the mark of a lost End once the vacuum cleans again, with two refused ones after it', async () => {
    const { push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValueOnce(unconfirmed);
    await press();
    const refuse: ((error: unknown) => void)[] = [];
    vi.mocked(callService).mockImplementation(() => new Promise((_, reject) => refuse.push(reject)));
    await press();
    await push('paused', { ...running, state: 'paused' });
    // The third is sent while paused, and the next thing drawn is a clean that runs.
    await press('cleaning');
    expect(refuse).toHaveLength(2);
    await settle(() => refuse[0]({ message: 'Not allowed' }));
    await settle(() => refuse[1]({ message: 'Not allowed' }));
    await push('returning', way);
    expect(offered().back).toBe(true);
  });

  it('drops the marks of two Ends that were both refused, the older one last', async () => {
    const { push, offered, press, callService } = await follow();
    const refuse: ((error: unknown) => void)[] = [];
    vi.mocked(callService).mockImplementation(() => new Promise((_, reject) => refuse.push(reject)));
    await press();
    await push('paused', { ...running, state: 'paused' });
    await press();
    await settle(() => refuse[0]({ message: 'Not allowed' }));
    await settle(() => refuse[1]({ message: 'Not allowed' }));
    await push('returning', way);
    expect(offered().back).toBe(true);
  });

  it('offers it after a later start or resume in the timeline', async () => {
    const { push, offered } = await follow();
    const over = [step('clean_start', 1), step('task_end', 14)];
    await push('returning', { ...way, events: over });
    await push('returning', { ...way, events: [...over, step('clean_resume', 20)] });
    expect(offered().back).toBe(true);
  });

  it('offers it after an End that was refused', async () => {
    const { push, offered, press, callService } = await follow();
    vi.mocked(callService).mockRejectedValue({ message: 'Not allowed' });
    await press();
    await push('returning', way);
    expect(offered().back).toBe(true);
  });
});

describe('core’s start where it must not go', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const ended = [{ time: 1, type: 'task_end', raw_type: 0, values: {} }];
  const open = { ...liveActive, clean_open: true, returning: false, events: [] };

  async function card(state: string) {
    const callService = vi.fn(() => Promise.resolve()) as unknown as Hass['callService'];
    const callWS = vi.fn(() => Promise.resolve({ code: 'ok' }));
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection, callService, callWS: callWS as Hass['callWS'] });
    const root = await mount(
      <Shell hass={hass} entityId={VACUUM} name="Robot" state={state} stateText={state}
        panels={PANELS} t={createTranslator('en')} />,
    );
    const main = () => root.querySelector<HTMLButtonElement>('.control-main')!;
    const sent = () =>
      vi.mocked(callService).mock.calls.length +
      callWS.mock.calls.filter((call) => (call as unknown[])[0] && JSON.stringify(call).includes('/control')).length;
    const push = (live: object) => settle(() => fake.latest('live').send(live));
    const tap = () => settle(() => main().click());
    return { main, sent, push, tap };
  }

  // The Now tab shows no button at all until then; `controlState` holds its own back too.
  it.each(['paused', 'error'])('offers nothing to tap when %s, before the live data', async (state) => {
    const { main, sent } = await card(state);
    expect(main()).toBeNull();
    expect(sent()).toBe(0);
  });

  it.each([
    ['docked and at work, on its way there by the robot', 'docked', { ...open, state: 'emptying_the_bin', returning: true }],
    ['docked after the clean ended, on its way there', 'docked', { ...open, state: 'charging', returning: true, events: ended }],
    ['idle, on its way there by the robot', 'idle', { ...open, state: 'idle', returning: true }],
    ['docked after the clean ended', 'docked', { ...open, state: 'charging', events: ended }],
    ['idle after the clean ended', 'idle', { ...open, state: 'idle', events: ended }],
    ['paused after the clean ended', 'paused', { ...open, state: 'paused', events: ended }],
    ['in an error after the clean ended', 'error', { ...open, state: 'error', events: ended }],
  ])('sends nothing on a tap %s', async (_, state, live) => {
    const { main, sent, push, tap } = await card(state);
    if (live) {
      await push(live);
    }
    expect(main().getAttribute('aria-disabled')).toBe('true');
    await tap();
    expect(sent()).toBe(0);
  });

  it('gives Back to cleaning the look of the main button, where the focus of a pill can go', async () => {
    const { main, push } = await card('paused');
    await push({ ...open, state: 'returning_home', returning: true });
    expect(main().textContent).toBe('Back to cleaning');
    expect(main().classList.contains('control-secondary')).toBe(false);
  });

  it.each([
    ['the live data arrives', 'paused', null, { ...open, state: 'paused' }],
    ['the robot says the way is over', 'idle', { ...open, state: 'idle', returning: true }, { ...open, state: 'idle' }],
    ['the dock is done with the bin', 'docked', { ...open, state: 'emptying_the_bin', returning: true }, { ...open, state: 'charging', returning: true }],
    ['core shows the clean closed', 'docked', { ...open, state: 'charging', events: ended }, { ...open, clean_open: false, state: 'charging' }],
  ])('offers its button again once %s', async (_, state, before, after) => {
    const { main, push } = await card(state);
    if (before) {
      await push(before);
    }
    await push(after);
    expect(main().getAttribute('aria-disabled')).toBeNull();
  });
});

describe('an area added to a clean, in the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  /** The house grown by 1 m to the left: the same cells, another version and frame. */
  const GROWN: MapRoomsPayload = {
    ...HOUSE, version: 'v2', width: 180, cells: 'a20b80a80'.repeat(60) + 'a20c160'.repeat(60),
    frame: { ...HOUSE_FRAME, a: 9000, c: 19000 },
  };
  const MM = [20800, 23100, 22800, 25500];

  async function drawing() {
    let controls: PanelControls;
    function Probe({ data }: PanelProps) {
      controls = data.controls!;
      return <div />;
    }
    const panels: PanelDef[] = both.map((panel) => ({ ...panel, component: Probe }));
    const fake = fakeConnection();
    let grid: MapRoomsPayload | null = HOUSE;
    let answer: () => Promise<unknown> = () => Promise.resolve({ code: 'ok' });
    const sent: unknown[] = [];
    const hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        const { type } = message as { type: string };
        if (type === 'roborock_dashboard/control') {
          sent.push(message);
          return answer() as Promise<T>;
        }
        return type === 'roborock_dashboard/map_rooms'
          ? grid ? Promise.resolve(grid as T) : new Promise<T>(() => {})
          : Promise.resolve({ code: 'ok', read: 'busy', cleaning: null } as T);
      },
    });
    const shell = (state: string) => (
      <Shell hass={hass} entityId={VACUUM} name="Robot" state={state} stateText={state} panels={panels} t={createTranslator('en')} />
    );
    const root = await mount(shell('cleaning'));
    let live = {
      ...liveActive, state: 'segment_cleaning', clean_open: true, returning: false, map_rooms_version: 'v1',
      control_features: { order: true, skip: true, add_area: true },
    };
    const push = (state: string, more: Partial<typeof live> = {}) =>
      settle(() => {
        live = { ...live, ...more };
        render(shell(state), root);
        fake.latest('live').send(live);
      });
    await push('cleaning');
    await settle();
    await act(() => controls.area.start());
    await act(() => controls.area.set(ROOM_ZONE));
    return {
      fake, push, sent,
      now: () => controls,
      tab: (name: string) => act(() => button(root, name)!.click()),
      serve: (next: MapRoomsPayload | null) => { grid = next; },
      answers: (next: () => Promise<unknown>) => { answer = next; },
    };
  }

  it('is kept over a tab switch and a reconnect, and sends nothing by itself', async () => {
    const { now, tab, fake, push, sent } = await drawing();
    await tab('History');
    await tab('Now');
    await settle(() => fake.reconnect());
    await push('cleaning', { battery: 40 });
    await settle();
    expect([now().area.drawing, now().area.ready, now().area.zone]).toEqual([true, true, expect.any(Array)]);
    expect(sent).toEqual([]);
  });

  it('is kept while the live data fails, and is there again once it is back', async () => {
    const { now, push, fake } = await drawing();
    await settle(() => fake.reconnect());
    await settle(() => fake.latest('live').reject({ code: 'unavailable' }));
    expect(now()?.area.closed ?? null).toBeNull();
    await settle(() => fake.reconnect());
    await push('cleaning', { battery: 40 });
    await settle();
    expect([now().area.drawing, now().area.zone === null, now().notices]).toEqual([true, false, []]);
  });

  it('sends once the mm of what is shown, on the newest grid, and closes once the vacuum took it', async () => {
    const { now, push, serve, sent } = await drawing();
    serve(null);
    await push('cleaning', { map_rooms_version: 'v2' });
    await settle(() => now().area.send());
    expect([now().area.drawing, now().area.zone, sent]).toEqual([true, null, []]);
    serve(GROWN);
    await push('cleaning', { map_rooms_version: 'v1' });
    await push('cleaning', { map_rooms_version: 'v2' });
    await settle();
    expect(areaMm(GROWN.frame!, now().area.zone!)).toEqual(MM);
    await settle(() => {
      now().area.send();
      now().area.send();
    });
    expect(sent).toEqual([
      { type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'add_area', map: 0, area: MM },
    ]);
    expect([now().area.drawing, now().notices]).toEqual([false, []]);
  });

  it.each([
    ['a refusal', () => Promise.resolve({ code: 'refused', reason: 'robot_busy' }), "The vacuum is busy now. Try again when it's free."],
    ['no answer', () => Promise.resolve({ code: 'timeout' }), "The vacuum didn't confirm the area. It may have taken it anyway."],
  ])('stays for another tap after %s, which is told', async (_, how, text) => {
    const { now, answers } = await drawing();
    answers(how);
    await settle(() => now().area.send());
    expect([now().area.drawing, now().area.zone === null, now().notices]).toEqual([true, false, [text]]);
  });

  it('sends no area that the integration would refuse', async () => {
    const { now, sent } = await drawing();
    await act(() => now().area.set(EMPTY_ZONE));
    await settle(() => now().area.send());
    expect(sent).toEqual([]);
  });

  it('stays while the clean is paused or on its way to the dock', async () => {
    const { now, push } = await drawing();
    await push('paused', { state: 'paused' });
    await push('returning', { state: 'going_to_wash_the_mop', returning: true });
    await push('docked', { state: 'washing_the_mop' });
    expect(now().area.drawing).toBe(true);
  });

  it.each([
    ['core closed it', { state: 'charging', clean_open: false }],
    ['its timeline ended', { state: 'returning_home', returning: true, events: [{ time: 1, type: 'task_end', raw_type: 14, values: {} }] }],
  ])('closes as the clean ends (%s), and says so until the vacuum is on its dock', async (_, more) => {
    const { now, push } = await drawing();
    await push('returning', more as object);
    expect(now().area.drawing).toBe(false);
    const said = ['The clean has ended, so the area was not added.'];
    expect(now().notices).toEqual(said);
    await push('docked', { state: 'charging', clean_open: false, returning: false });
    expect(now().notices).toEqual(said);
    await push('cleaning', { state: 'segment_cleaning', clean_open: true, events: [] });
    expect(now().notices).toEqual([]);
  });

  it('stays through a task end in the timeline while an area can still be added', async () => {
    const { now, push } = await drawing();
    await push('cleaning', { events: [{ time: 1, type: 'task_end', raw_type: 14, values: {} }] } as object);
    expect(now().area.drawing).toBe(true);
  });

  it('closes on another map, and says so', async () => {
    const { now, push, serve } = await drawing();
    serve({ ...HOUSE, map: 1, version: 'v9' });
    await push('cleaning', { map_rooms_version: 'v9' });
    await settle();
    expect([now().area.drawing, now().notices]).toEqual([false, ['The map has changed, so the area was not added.']]);
  });
});

describe('shell and the settings of the vacuum', () => {
  const DOCK = liveDockSettings as unknown as LivePayload;
  const ASK = { type: 'roborock_dashboard/device_settings', entity_id: VACUUM, group: 'dock' };
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });
  const asked = (calls: object[]) => calls.filter((call) => (call as { type: string }).type === ASK.type);

  it('has the Settings tab, the last one, on every vacuum once its data is there', async () => {
    const { root, fake, calls } = await show(PANELS);
    const live = (payload: object) => settle(() => fake.latest('live').send(payload));
    expect(texts(root, 'nav button')).not.toContain('Settings');
    await live(liveIdle);
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Settings']);
    // An older integration sends none of the settings: the parts are core's.
    const older: Partial<LivePayload> = { ...(liveIdle as unknown as LivePayload) };
    delete older.device_settings;
    await live(older);
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Settings']);
    await live({ ...DOCK, has_photos_tab: true });
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Photos', 'Settings']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: the %s tab is %s', 'settings', 'shown');
    // A closed tab has nothing read.
    expect(asked(calls)).toEqual([]);
  });

  it('has the values read as the tab opens and as the connection is back, and stays open without rows', async () => {
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    expect(asked(calls)).toEqual([ASK]);
    await settle(() => fake.latest('live').send({ ...DOCK, battery: 41 }));
    expect(asked(calls)).toHaveLength(1);
    await settle(fake.reconnect);
    expect(asked(calls)).toHaveLength(2);
    await settle(() => fake.latest('live').send(liveIdle));
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Settings']);
    expect(texts(root, '.settings-body h3')).toEqual(['Parts']);
    // Opened again it asks again.
    await settle(() => button(root, 'Now')!.click());
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    expect(asked(calls)).toHaveLength(3);
  });

  it('has the values asked for again when the tab was opened before the integration was back', async () => {
    // The fake connection answers without an ok.
    const rows = DOCK.device_settings!.dock!.rows.map((row) => (row.key === 'dry_status' ? { ...row, status: 'unasked' as const, value: null } : row));
    const forgotten = () => ({ ...DOCK, device_settings: { dock: { ...DOCK.device_settings!.dock!, rows } } });
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(forgotten()));
    await settle(() => button(root, 'Settings')!.click());
    expect(asked(calls)).toHaveLength(1);
    await settle(() => fake.latest('live').send(forgotten()));
    expect(asked(calls)).toHaveLength(2);
  });

  it('has nothing read while the page is hidden, and the values once more on each return', async () => {
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(DOCK));
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const turn = async (to: DocumentVisibilityState) => {
      state.mockReturnValue(to);
      await settle(() => document.dispatchEvent(new Event('visibilitychange')));
    };
    await settle(() => button(root, 'Settings')!.click());
    expect(asked(calls)).toEqual([]);
    await turn('visible');
    expect(asked(calls)).toEqual([ASK]);
    await turn('hidden');
    await settle(fake.reconnect);
    expect(asked(calls)).toHaveLength(1);
    await turn('visible');
    expect(asked(calls)).toHaveLength(2);
    state.mockRestore();
  });

  it('has only the open group read: on a tap, not on a push, again on a new connection', async () => {
    const { root, fake, calls } = await show(PANELS);
    const live = {
      ...DOCK,
      device_settings: { ...DOCK.device_settings, ...liveCarpetSettings.device_settings, ...liveFloorSettings.device_settings },
    };
    const groups = () => asked(calls).map((call) => (call as { group: string }).group);
    await settle(() => fake.latest('live').send(live));
    await settle(() => button(root, 'Settings')!.click());
    const tapGroup = (name: string) =>
      settle(() => [...root.querySelectorAll<HTMLElement>('.group-button')].find((one) => one.textContent === name)!.click());
    await tapGroup('Floors');
    await tapGroup('Floors');
    await settle(() => fake.latest('live').send({ ...live, battery: 41 }));
    expect(groups()).toEqual(['dock', 'floor']);
    await settle(fake.reconnect);
    expect(groups()).toEqual(['dock', 'floor', 'floor']);
    // Another tab and back: the group chosen last, asked for once more.
    await settle(() => button(root, 'Now')!.click());
    await settle(() => button(root, 'Settings')!.click());
    expect(root.querySelector('.group-button[aria-current]')!.textContent).toBe('Floors');
    // Back to the first one: the integration answers from memory if it was read just now.
    await tapGroup('Dock');
    expect(groups()).toEqual(['dock', 'floor', 'floor', 'floor', 'dock']);
  });

  it('has the values read also with the card option controls: false', async () => {
    const { root, fake, calls } = await show(PANELS, {}, { state: 'docked', stateText: 'Docked', controls: false });
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    expect(root.querySelector('.setting-list.plain')).not.toBeNull();
    expect(asked(calls)).toEqual([ASK]);
  });

  it('gives the focus of a row to the open tab when no setting is left', async () => {
    const { root, fake } = await show(PANELS);
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    root.querySelector<HTMLElement>('.settings-drying .setting-row')!.focus();
    await settle(() => fake.latest('live').send(liveIdle));
    expect(document.activeElement).toBe(button(root, 'Settings'));
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused row %s went; the focus goes to %s', 'dry_status', 'the current tab',
    );
  });

  // Safari on an iPhone gives a tapped button no focus.
  it.each([['with the keyboard', true], ['by a tap that gave it no focus', false]])('the row Maintenance of Now opens its group with the focus, %s, and asks the vacuum for nothing', async (_how, focused) => {
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(DOCK));
    const row = root.querySelector<HTMLElement>('.maintenance')!;
    if (focused) row.focus();
    await settle(() => row.click());
    expect(root.querySelector('nav [aria-current]')!.textContent).toBe('Settings');
    const group = root.querySelector('.group-button[aria-current]')!;
    expect(group.textContent).toBe('Maintenance');
    expect(document.activeElement).toBe(group);
    expect(asked(calls)).toEqual([]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: maintenance: the row went with the focus; the focus goes to %s', 'the current group');
  });

  it('the focus goes to the open tab where Maintenance is the only group', async () => {
    const { root, fake } = await show(PANELS);
    await settle(() => fake.latest('live').send(liveIdle));
    const row = root.querySelector<HTMLElement>('.maintenance')!;
    row.focus();
    await settle(() => row.click());
    expect(document.activeElement).toBe(button(root, 'Settings'));
  });

  it('has the values read again after a reload of the integration, which forgets them', async () => {
    const { root, fake, calls } = await show(PANELS);
    const asked = () => calls.filter((call) => (call as { type: string }).type === 'roborock_dashboard/device_settings');
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    expect(asked()).toHaveLength(1);
    await settle(() => fake.latest('live').send({ ...DOCK }));
    expect(asked()).toHaveLength(1);
    const { dock } = DOCK.device_settings!;
    const rows = dock!.rows.map((row) => (row.key === 'dry_status' ? { ...row, status: 'unasked' as const, value: null } : row));
    await settle(() => fake.latest('live').send({ ...DOCK, device_settings: { dock: { ...dock!, rows } } }));
    expect(asked()).toHaveLength(2);
  });

  it('starts a job of the dock on a tap, and names it in the header once the dock does it', async () => {
    const { root, fake, calls } = await show(PANELS, {}, { state: 'docked', stateText: 'Docked' });
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    await settle(() => [...root.querySelectorAll<HTMLElement>('.group-button')].at(-1)!.click());
    // The fixture has a bad tank: only the tray can be cleaned.
    root.querySelector<HTMLElement>('.action-drain_tank')!.click();
    await settle(() => root.querySelector<HTMLElement>('.action-clean_tray')!.click());
    const controls = calls.filter((call) => (call as { type: string }).type === 'roborock_dashboard/control');
    expect(controls).toEqual([{ type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'clean_tray' }]);
    await settle(() => fake.latest('live').send({ ...DOCK, state: 'washing_the_mop', dock_task: 'clean_tray' }));
    expect(root.querySelector('.state-pill')?.textContent).toBe('Cleaning the tray');
    expect(root.querySelector('.action-clean_tray')?.textContent).toBe('Stop');
  });

  it('a tap on a value sends it', async () => {
    const { root, fake, calls } = await show(PANELS);
    await settle(() => fake.latest('live').send(DOCK));
    await settle(() => button(root, 'Settings')!.click());
    await settle(() => root.querySelector<HTMLElement>('.settings-washing .setting-row')!.click());
    await settle(() => root.querySelectorAll<HTMLElement>('.setting-list-option')[1].click());
    expect(calls.at(-1)).toEqual({
      type: 'roborock_dashboard/control',
      entity_id: VACUUM,
      action: 'set_device_setting',
      group: 'dock',
      setting: 'smart_wash',
      option: '600',
    });
  });
});

describe('the settings of the rooms in the shell', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    control = null;
    others = false;
  });

  const example = commands.answers.map_rooms.example;
  let data: PanelProps['data'];
  /** What `room_advice` answers. */
  let advice: object = {};
  /** What `room_settings` answers beside the example, and `control` in its place. */
  let table: object = {};
  let control: Promise<object> | null = null;
  /** Whether the panel has the schedules and the settings of the dock read too. */
  let others = false;
  const panels: PanelDef[] = [
    {
      id: 'now', titleKey: 'panel.now', icon: 'now',
      component: (props: PanelProps) => {
        data = props.data;
        if (others) {
          data.useSchedules('now');
          data.useDeviceSettings('dock', true);
        }
        return <div />;
      },
    },
    { id: 'history', titleKey: 'panel.history', icon: 'history', component: () => <div /> },
  ];

  async function showRooms(options: { mode?: string; controls?: boolean; features?: object; grid?: null | object; order?: number[]; modes?: object[]; cleaningModes?: string[]; editable?: boolean; live?: object } = {}) {
    let fake = fakeConnection();
    const sent: { type: string; action?: string }[] = [];
    let held: Promise<void> | null = null;
    let hass = fakeHass({
      connection: fake.connection,
      callWS: <T,>(message: object) => {
        const { type } = message as { type: string };
        sent.push(message as { type: string });
        if (held && type === 'roborock_dashboard/map_rooms') {
          return held.then(() => example as T);
        }
        const { ok } = commands.answers.room_settings.examples;
        const settings = { ...ok, modes: options.modes ?? ok.modes, map: example.map, map_rooms_version: example.version, ...table };
        return Promise.resolve(
          (type === 'roborock_dashboard/map_rooms'
            ? options.grid === undefined ? example : options.grid
            : type === 'roborock_dashboard/room_settings'
              ? settings
              : type === 'roborock_dashboard/clean_order' && options.order
                ? { code: 'ok', map: example.map, map_rooms_version: example.version, segments: options.order }
                : type === 'roborock_dashboard/room_advice'
                  ? advice
                  : type === 'roborock_dashboard/control'
                  ? control ?? { code: 'ok', room_settings: { ...settings, version: 'ffffffffffffffff' } }
                  : { read: 'busy', cleaning: null }) as T,
        );
      },
    });
    const shell = (state: string, entityId = VACUUM) => (
      <Shell hass={hass} entityId={entityId} name="Robot" state={state} stateText={state} panels={panels}
        t={createTranslator('en')} controls={options.controls} />
    );
    const root = await mount(shell('docked'));
    const inState = (state: string) => settle(() => render(shell(state), root));
    const vacuum = async (entityId: string) => {
      await settle(() => render(shell('docked', entityId), root));
      await send();
      await settle();
    };
    /** The grid of new rooms of the map, which is there once this is called. */
    const newRooms = async () => {
      let there!: () => void;
      held = new Promise((resolve) => (there = resolve));
      await send(undefined, 'ffffffffffffffff');
      return () => settle(there);
    };
    const send = (mode = options.mode ?? 'custom', version = example.version, clean_open = false) =>
      settle(() =>
        fake.latest('live').send({
          ...liveActive, active: false, clean_open, state: 'charging', task_rooms: null,
          map_rooms_version: version,
          cleaning: { ...liveActive.cleaning, mode, settings: [], ...(options.cleaningModes && { modes: options.cleaningModes }), editable: options.editable ?? true },
          control_features: { order: false, skip: false, add_area: false, room_settings: true, custom_start: true, ...options.features },
          ...options.live,
        }),
      );
    await send();
    await settle();
    /** Home Assistant hands over another `hass`, with another connection that is ready already or with the same one. */
    const swap = async (another: boolean) => {
      if (another) {
        fake = fakeConnection();
      }
      hass = { ...hass, connection: fake.connection };
      await inState('docked');
      if (another) {
        await send();
        await settle();
      }
    };
    const reconnect = async () => {
      await settle(() => fake.reconnect());
      await send();
      await settle();
    };
    const count = (type: string) => sent.filter((one) => one.type === `roborock_dashboard/${type}`).length;
    const tab = (name: string) => act(() => button(root, name)!.click());
    return { fake, sent, send, tab, inState, vacuum, newRooms, swap, reconnect, reads: () => count('room_settings'), grids: () => count('map_rooms'), orders: () => count('clean_order'), count };
  }
  /** As the rows of the settings, or the open sheet, do. */
  const rowsShown = async () => {
    await settle(() => data.controls!.settingsShown(true));
    await settle();
  };

  it('reads them as the settings come on screen in Customize, and again on a new connection', async () => {
    const { reads, send, fake } = await showRooms();
    expect(reads()).toBe(0);
    await rowsShown();
    expect(reads()).toBe(1);
    await send();
    expect(reads()).toBe(1);
    await settle(() => fake.reconnect());
    await send();
    await settle();
    expect(reads()).toBe(2);
  });

  it('counts a connection that replaces the one before once, also without a word from it: what was of that one goes and each read is asked once', async () => {
    others = true;
    const { swap, reconnect, reads, grids, orders, count } = await showRooms({ features: { order: true }, order: [2, 1] });
    await settle(() => data.controls!.rooms.choose('rooms'));
    await settle();
    await act(() => data.controls!.rooms.toggle(1));
    // A change that the connection before never answers.
    control = new Promise(() => {});
    await settle(() => data.controls!.chooseRoom(3, 'fan', '104'));
    const seen = () => [grids(), reads(), orders(), count('schedules'), count('device_settings')];
    const held = () => [data.controls!.rooms.chosen, data.controls!.roomPending(3, 'fan')];
    const [chosen, pending] = held();
    expect([seen(), chosen]).toEqual([[1, 1, 1, 1, 1], [1]]);
    expect(pending).not.toBeNull();
    await swap(false);
    expect([seen(), held()]).toEqual([[1, 1, 1, 1, 1], [chosen, pending]]);
    await swap(true);
    expect([seen(), held()]).toEqual([[2, 2, 2, 2, 2], [[], null]]);
    await swap(false);
    expect(seen()).toEqual([2, 2, 2, 2, 2]);
    // The order is read anew on a tap only.
    await reconnect();
    expect(seen()).toEqual([3, 3, 2, 3, 3]);
  });

  it('reads none in another mode, until it changes, nor on a robot without them', async () => {
    const { reads, send } = await showRooms({ mode: 'vacuum' });
    await rowsShown();
    expect(reads()).toBe(0);
    await send('custom');
    expect(reads()).toBe(1);
    const other = await showRooms({ features: { room_settings: false } });
    await rowsShown();
    expect(other.reads()).toBe(0);
  });

  it('reads them for Rooms, whose start needs them, only on a robot that takes one and while Now is open', async () => {
    const { reads, tab } = await showRooms();
    await settle(() => data.controls!.rooms.choose('rooms'));
    expect(reads()).toBe(1);
    await tab('History');
    expect(reads()).toBe(1);
    await tab('Now');
    await settle();
    expect(reads()).toBe(2);
    const other = await showRooms({ features: { custom_start: false } });
    await settle(() => data.controls!.rooms.choose('rooms'));
    expect(other.reads()).toBe(0);
  });

  it('gives them to Now in Customize only, with the names of the rooms, and neither reads nor shows them for Zones that take none', async () => {
    const { reads, send } = await showRooms({ features: { custom_start: false } });
    await settle(() => data.controls!.rooms.choose('zones'));
    await rowsShown();
    expect([reads(), data.controls!.roomSettings, data.controls!.zoneSettings]).toEqual([0, null, null]);
    await settle(() => data.controls!.rooms.choose('whole'));
    await settle();
    expect(reads()).toBe(1);
    expect(data.controls!.roomSettings).toMatchObject({
      status: 'ready', rooms: commands.answers.room_settings.examples.ok.rooms, names: data.controls!.rooms.names, language: 'en',
    });
    await send('vacuum');
    expect(data.controls!.roomSettings).toBeNull();
  });

  it('opens a suggestion for the rooms, keeps its draft while another tab is shown, saves it once and closes', async () => {
    const { sent, tab } = await showRooms();
    await rowsShown();
    advice = { ...roomAdvice.examples.ok, map: example.map, map_rooms_version: example.version };
    expect(data.controls!.suggestion).toBeNull();
    await settle(() => data.controls!.roomSettings!.suggest!.open());
    await settle();
    await act(() => data.controls!.suggestion!.keep(1, true));
    await tab('History');
    await tab('Now');
    await rowsShown();
    expect(data.controls!.suggestion).toMatchObject({ known: true, saving: false, blocked: false });
    await settle(() => data.controls!.suggestion!.save());
    await settle();
    const writes = sent.filter((one) => one.action !== undefined) as unknown as { action: string; rooms: { id: number }[] }[];
    expect(writes.map(({ action, rooms }) => [action, rooms.map(({ id }) => id)])).toEqual([['set_room_settings', [2, 3]]]);
    expect(data.controls!.suggestion).toBeNull();
  });

  describe('an open suggestion', () => {
    const NEXT = 'eeeeeeeeeeeeeeee';
    afterEach(() => {
      table = {};
      control = null;
    });
    const opened = async () => {
      const shown = await showRooms();
      await rowsShown();
      advice = { ...roomAdvice.examples.ok, map: example.map, map_rooms_version: example.version };
      await settle(() => data.controls!.roomSettings!.suggest!.open());
      await settle();
      const writes = () => shown.sent.filter((one) => one.action !== undefined).length;
      return { ...shown, writes };
    };
    const suggestion = () => data.controls!.suggestion!;
    const readAgain = async () => {
      await settle(() => suggestion().read());
      await settle();
    };

    it('that did not come is told to the list', async () => {
      await showRooms();
      await rowsShown();
      advice = { code: 'unavailable' };
      expect(data.controls!.roomSettings!.suggest!.failed).toBe(false);
      await settle(() => data.controls!.roomSettings!.suggest!.open());
      await settle();
      expect([data.controls!.roomSettings!.suggest!.failed, data.controls!.suggestion]).toEqual([true, null]);
    });

    it('waits while it saves, while the vacuum is not free and while the settings are not known', async () => {
      const { inState, writes } = await opened();
      const state = () => [suggestion().known, suggestion().saving, suggestion().blocked];
      expect(state()).toEqual([true, false, false]);
      await inState('returning');
      expect(state()).toEqual([true, false, true]);
      await inState('docked');
      let answer!: (value: object) => void;
      control = new Promise((resolve) => (answer = resolve));
      await settle(() => suggestion().save());
      expect([state(), writes()]).toEqual([[true, true, false], 1]);
      await settle(() => answer({ code: 'timeout' }));
      expect(state()[1]).toBe(false);
      const { fake, send } = await opened();
      table = { code: 'unavailable' };
      await settle(() => fake.reconnect());
      await send();
      await settle();
      expect(suggestion().known).toBe(false);
    });

    it('says that the settings changed elsewhere, and saves only by those it shows', async () => {
      const { writes } = await opened();
      const { rooms } = commands.answers.room_settings.examples.ok;
      table = { version: NEXT, rooms: rooms.map((room) => (room.id === 3 ? { ...room, fan: 101 } : room)) };
      const old = suggestion().save;
      await readAgain();
      expect(data.controls!.notices).toEqual(['The room settings changed meanwhile. Check the suggestion and save again.']);
      // A tap on what was drawn before the new settings came.
      await settle(old);
      expect(writes()).toBe(0);
      await settle(() => suggestion().save());
      expect(writes()).toBe(1);
    });

    it('sends nothing for more rooms than the vacuum has a place for', async () => {
      table = { free_rooms: 0 };
      const { writes } = await opened();
      expect(suggestion().tooMany).toBe(1);
      await settle(() => suggestion().save());
      expect(writes()).toBe(0);
    });

    it('does not take its own save, read later, for a change elsewhere', async () => {
      await opened();
      control = Promise.resolve({ code: 'timeout' });
      const saved = new Map(suggestion().changes);
      await settle(() => suggestion().save());
      await settle();
      const said = data.controls!.notices;
      expect(said).toHaveLength(1);
      await act(() => suggestion().setGoal('thorough'));
      const { rooms } = commands.answers.room_settings.examples.ok;
      table = { version: NEXT, rooms: rooms.map((room) => ({ ...room, ...saved.get(room.id), own: true })) };
      await readAgain();
      expect(data.controls!.notices).toEqual(said);
    });
  });

  it('deletes the settings of all rooms in two steps from a page that stays until both are over', async () => {
    const { sent, send } = await showRooms();
    await rowsShown();
    const actions = () => sent.filter((one) => one.action !== undefined).map(({ action }) => action);
    expect(data.controls!.reset).toBeNull();
    await act(() => data.controls!.roomSettings!.reset!.open());
    await act(() => data.controls!.reset!.agree(true));
    expect(data.controls!.reset).toMatchObject({ agreed: true, sending: false, blocked: false, busy: false });
    expect(actions()).toEqual([]);
    await act(() => {
      data.controls!.reset!.confirm();
    });
    await send('vacuum');
    await settle();
    expect(actions()).toEqual(['set_setting', 'reset_room_settings']);
    expect([data.controls!.reset, data.controls!.roomSettings]).toEqual([null, null]);
  });

  it('reads them once as the integration tells them again, with no start of rooms before', async () => {
    const options: { live?: object } = {};
    const { reads, send } = await showRooms(options);
    await rowsShown();
    expect(reads()).toBe(1);
    const cleaning = { ...liveActive.cleaning, mode: 'custom', settings: [], room_settings_withheld: true };
    options.live = { cleaning };
    await send();
    expect(reads()).toBe(1);
    expect(data.controls!.roomSettings).toMatchObject({ status: 'unknown', version: null, rooms: [] });
    await act(() => data.controls!.rooms.choose('rooms'));
    await act(() => data.controls!.rooms.toggle(1));
    expect(data.controls!.buttons.main).toMatchObject({ kind: 'clean', disabled: true });
    options.live = { cleaning: { ...cleaning, room_settings_withheld: false } };
    await send();
    await settle();
    await send();
    expect(reads()).toBe(2);
    expect(data.controls!.roomSettings!.status).toBe('ready');
    expect(data.controls!.buttons.main).toMatchObject({ kind: 'clean', disabled: false });
  });

  it('deletes nothing, and leaves the mode, for a user who may not', async () => {
    const options: { live?: object } = {};
    const { sent, send } = await showRooms(options);
    await rowsShown();
    // The page is open as the right goes, and a tap on what was drawn before comes after it.
    await act(() => data.controls!.roomSettings!.reset!.open());
    await act(() => data.controls!.reset!.agree(true));
    const old = data.controls!.reset!;
    options.live = { can_reset_rooms: false };
    await send();
    await act(() => {
      old.confirm();
    });
    await settle();
    expect(sent.filter(({ action }) => action !== undefined)).toEqual([]);
    expect(data.controls!.reset).toBeNull();
    expect(data.controls!.roomSettings!.reset!.denied).toBe(true);
  });

  it.each([
    ['has no Vacuum to switch to', { cleaningModes: ['vac_and_mop', 'custom'] }],
    ['takes no settings from the card', { editable: false }],
  ])('does not offer that where the vacuum %s', async (_, options) => {
    await showRooms(options);
    await rowsShown();
    expect(data.controls!.roomSettings!.rooms.some(({ own }) => own)).toBe(true);
    expect(data.controls!.roomSettings!.reset).toBeUndefined();
  });

  it('closes a suggestion as a clean begins, in another mode and as Zones is chosen', async () => {
    const { send, inState } = await showRooms();
    await rowsShown();
    advice = { ...roomAdvice.examples.ok, map: example.map, map_rooms_version: example.version };
    const open = async () => {
      await settle(() => data.controls!.roomSettings!.suggest!.open());
      await settle();
      expect(data.controls!.suggestion).not.toBeNull();
    };
    await open();
    await send('vacuum');
    expect(data.controls!.suggestion).toBeNull();
    await send('custom');
    await settle();
    await open();
    await settle(() => data.controls!.rooms.choose('zones'));
    expect(data.controls!.suggestion).toBeNull();
    await settle(() => data.controls!.rooms.choose('whole'));
    await settle();
    await open();
    // Unavailable for a moment, as Home Assistant restarts.
    await inState('unavailable');
    await inState('docked');
    expect(data.controls!.suggestion).not.toBeNull();
    await send('custom', undefined, true);
    expect(data.controls!.suggestion).toBeNull();
  });

  it('keeps one set for the zones in the card, from the defaults, sends nothing for it, and forgets it with no tab', async () => {
    const { reads, sent, send, tab } = await showRooms();
    expect(data.controls!.zoneSettings).toBeNull();
    await settle(() => data.controls!.rooms.choose('zones'));
    await settle();
    expect([reads(), data.controls!.roomSettings]).toEqual([1, null]);
    const values = () => data.controls!.zoneSettings!.values;
    expect(values()).toEqual({ mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 });
    await act(() => data.controls!.zoneSettings!.choose('passes', '2'));
    await act(() => data.controls!.zoneSettings!.choose('mode', 'mop'));
    expect(values()).toEqual({ mode: 'mop', fan: 105, water: 202, route: 300, passes: 2 });
    // What is not offered changes nothing.
    await act(() => data.controls!.zoneSettings!.choose('fan', '104'));
    expect(values()!.fan).toBe(105);
    await tab('History');
    await tab('Now');
    await send();
    expect(values()).toMatchObject({ mode: 'mop', passes: 2 });
    expect(sent.some((one) => one.action !== undefined)).toBe(false);
    await settle(() => data.controls!.rooms.choose('rooms'));
    expect(data.controls!.zoneSettings).toBeNull();
    expect(data.controls!.roomSettings).toMatchObject({ starts: true });
  });

  it('neither reads nor shows them on a vacuum without them', async () => {
    const { reads } = await showRooms({ features: { room_settings: false, custom_start: false } });
    await rowsShown();
    expect([reads(), data.controls!.roomSettings]).toEqual([0, null]);
  });

  it('shows none where the map has no grid of its rooms, which they could not be read for', async () => {
    const { reads } = await showRooms({ grid: null });
    await rowsShown();
    expect([reads(), data.controls!.roomSettings]).toEqual([0, null]);
    await settle(() => data.controls!.rooms.choose('zones'));
    expect(data.controls!.zoneSettings).toBeNull();
  });

  it('shows them again with Zones chosen once no clean can start', async () => {
    const { inState } = await showRooms();
    await rowsShown();
    await settle(() => data.controls!.rooms.choose('zones'));
    expect(data.controls!.roomSettings).toBeNull();
    await inState('cleaning');
    expect(data.controls!.roomSettings).not.toBeNull();
    expect(data.controls!.zoneSettings).toBeNull();
  });

  it('keeps the row while the grid of new rooms is on its way', async () => {
    const { newRooms } = await showRooms();
    await rowsShown();
    const arrive = await newRooms();
    expect(data.controls!.rooms.grid).toBeNull();
    expect(data.controls!.roomSettings).toMatchObject({ rooms: [], map: null });
    // What came is of other rooms than the live version: none that could still come.
    await arrive();
    expect(data.controls!.roomSettings).toBeNull();
  });

  it('starts chosen rooms in the stored order', async () => {
    const { sent } = await showRooms({ order: [2, 3], features: { order: true } });
    await settle(() => data.controls!.rooms.choose('rooms'));
    await settle();
    for (const id of [1, 3, 2]) {
      await act(() => data.controls!.rooms.toggle(id));
    }
    await settle(() => data.controls!.press('clean'));
    expect(sent.at(-1)).toMatchObject({ action: 'custom_rooms', segments: [2, 3, 1] });
  });

  it('starts zones with the settings chosen for them, which each vacuum has of its own', async () => {
    // The example's rooms on a picture of 4 by 3 m, as a zone has a least size.
    const { sent, vacuum } = await showRooms({ grid: { ...example, frame: { ...example.frame, a: 4000, e: -3000 } } });
    const zones = async () => {
      await settle(() => data.controls!.rooms.choose('zones'));
      await settle();
    };
    await zones();
    await act(() => data.controls!.zoneSettings!.choose('mode', 'mop'));
    await vacuum('vacuum.other');
    await zones();
    expect(data.controls!.zoneSettings!.values!.mode).toBe('vac_and_mop');
    await act(() => data.controls!.zoneSettings!.choose('mode', 'vacuum'));
    await vacuum(VACUUM);
    await zones();
    await act(() => data.controls!.zoneSettings!.choose('passes', '2'));
    await act(() => data.controls!.rooms.setZones([[0, 0, 1, 1]]));
    await settle(() => data.controls!.press('clean'));
    expect(sent.at(-1)).toEqual({
      type: 'roborock_dashboard/control', entity_id: VACUUM, action: 'custom_zones',
      map: example.map, map_rooms_version: example.version, zones: [[0, 0, 1, 1]],
      settings: { mode: 'mop', fan: 105, water: 202, route: 300, passes: 2 },
    });
  });

  it('gives the zones the mode that a choice of the water makes, on a robot without Mop', async () => {
    const modes = commands.answers.room_settings.examples.ok.modes
      .filter(({ mode }) => mode !== 'mop')
      .map((one) => ({
        ...one,
        settings: one.settings.map((row) => (row.key === 'water' ? { ...row, options: [200, 201, 202, 203] } : row)),
      }));
    await showRooms({ modes });
    await settle(() => data.controls!.rooms.choose('zones'));
    await settle();
    const { choose } = data.controls!.zoneSettings!;
    await act(() => choose('mode', 'vacuum'));
    expect(data.controls!.zoneSettings!.values).toMatchObject({ mode: 'vacuum', water: 200 });
    await act(() => data.controls!.zoneSettings!.choose('water', '203'));
    expect(data.controls!.zoneSettings!.values).toMatchObject({ mode: 'vac_and_mop', water: 203 });
  });

  it('starts chosen rooms without them on a robot that takes no start with them, and says so', async () => {
    const { sent } = await showRooms({ features: { custom_start: false } });
    await rowsShown();
    await settle(() => data.controls!.rooms.choose('rooms'));
    expect(data.controls!.roomSettings).toMatchObject({ starts: false });
    await act(() => data.controls!.rooms.toggle(3));
    await settle(() => data.controls!.press('clean'));
    expect(sent.at(-1)).toMatchObject({ action: 'rooms', segments: [3] });
  });

  it('starts chosen rooms with them', async () => {
    const { sent } = await showRooms();
    await settle(() => data.controls!.rooms.choose('rooms'));
    await settle();
    await act(() => data.controls!.rooms.toggle(3));
    await settle(() => data.controls!.press('clean'));
    expect(sent.at(-1)).toMatchObject({
      action: 'custom_rooms', segments: [3], settings_version: commands.answers.room_settings.examples.ok.version,
    });
    expect(data.controls!.starting).toEqual([3]);
  });

  it('reads nothing with the card option controls: false', async () => {
    const { reads, grids, fake, send } = await showRooms({ controls: false });
    expect(data.controls).toBeNull();
    await settle(() => fake.reconnect());
    await send();
    expect([reads(), grids()]).toEqual([0, 0]);
  });

  it('sends a choice with the version that was read, and the next one with the one after it', async () => {
    const { sent } = await showRooms();
    await rowsShown();
    await settle(() => data.controls!.chooseRoom(3, 'fan', '104'));
    await settle(() => data.controls!.chooseRoom(3, 'fan', '101'));
    expect(sent.filter((one) => one.action === 'set_room_settings')).toEqual([
      expect.objectContaining({ map: example.map, map_rooms_version: example.version, settings_version: commands.answers.room_settings.examples.ok.version }),
      expect.objectContaining({ settings_version: 'ffffffffffffffff' }),
    ]);
  });
});
