// The changes of the settings of the rooms: how taps become writes, by which
// version they go, and what each answer leaves of those that wait.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import { choiceTarget, type RoomChoice } from '../ui/room-choice';
import { CONTROL, useControls, type ControlAnswer, type Controls, type LiveState } from './controls';
import type { Hass } from './hass';
import type { RoomGrid } from './map-rooms';
import { roomSettingsNotice, useRoomSettings, type RoomSettingsView } from './room-settings';
import type { CleaningPayload, DeviceSettingRow, RoomRow, RoomSettingsAnswer } from './types';

const t = createTranslator('en');
const OK = commands.answers.room_settings.examples.ok as RoomSettingsAnswer;
const NEXT = 'ffffffffffffffff';
const CUSTOM: CleaningPayload = {
  mode: 'custom', modes: ['vac_and_mop', 'custom'], settings: [], passes_stored: true, editable: true, rooms_take_passes: true,
};
/** The same on a robot that has Vacuum. */
const MODES: CleaningPayload = { ...CUSTOM, modes: ['vacuum', 'vac_and_mop', 'custom'] };
const FREE: LiveState = { state: 'charging', active: false };
const gridAt = (version = OK.map_rooms_version!): RoomGrid => ({
  payload: { map: 0, version, width: 1, height: 1, cells: 'a', labels: [], frame: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } },
  cells: new Uint8Array(1),
});
const GRID = gridAt();
const TRAY: DeviceSettingRow = { key: 'wash_towel_mode', status: 'ready', value: '1', options: ['0', '1'], time: null, blocked: null };

/** The settings after a write: these rooms changed, under another version. */
const after = (version: string, ...changed: RoomRow[]): RoomSettingsAnswer => ({
  ...OK,
  version,
  rooms: OK.rooms!.map((room) => changed.find(({ id }) => id === room.id) ?? room),
});
const KITCHEN: RoomRow = { id: 3, own: true, mode: 'vac_and_mop', fan: 103, water: 203, route: 300, passes: 2 };
const BEDROOM: RoomRow = { id: 2, own: false, mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 };
const wire = ({ id, mode, fan, water, route, passes }: RoomRow) => ({ id, mode, fan, water, route, passes });

const TEXT = {
  changed: 'The room settings changed meanwhile. Check them and set them again.',
  unconfirmed: "The vacuum didn't confirm the new room settings. The card shows what it read.",
  failed: "The vacuum didn't take the room settings. Try again in a moment.",
  notSent: 'The change of "Room settings" was not sent. Try again.',
  busy: "The vacuum is busy now. Try again when it's free.",
};

interface Props {
  state?: string;
  live?: LiveState;
  epoch?: number;
  entityId?: string;
  cleaning?: CleaningPayload | null;
  grid?: RoomGrid | null;
  /** The rooms chosen for Clean; none is the whole home. */
  chosen?: number[];
  /** Whether the user may delete the settings of all rooms. */
  mayReset?: boolean;
  /** The card's read of the cleaning settings in flight. */
  reading?: Promise<unknown>;
}

let latest: Controls;
let rooms: RoomSettingsView;
let ws: ReturnType<typeof pendingWS>;
let hass: Hass;
let root: HTMLElement;
let debug: ReturnType<typeof vi.spyOn>;
let clock: number;
const mapChanged = vi.fn();
const roomsSent = vi.fn();

function Probe({ state = 'docked', live = FREE, epoch = 0, entityId = VACUUM, cleaning = CUSTOM, grid = GRID, chosen, mayReset, reading }: Props) {
  rooms = useRoomSettings(hass, entityId, { wanted: true, supported: true, grid, epoch });
  latest = useControls(hass, entityId, state, live, t, epoch, [], {
    cleaning,
    rooms,
    mayReset,
    device: { dock: { rows: [TRAY], actions: [] } },
    target: () =>
      choiceTarget(
        { area: chosen ? 'rooms' : 'whole', chosen: chosen ?? [], grid, zones: [], frame: null } as unknown as RoomChoice,
        cleaning,
        cleaning?.mode === 'custom' ? { version: rooms.version, zones: null, order: [3] } : null,
      ),
    mapChanged,
    roomsSent,
    reading: () => reading ?? null,
  }, []);
  return null;
}
const show = async (props: Props = {}) => {
  root = await mount(<Probe {...props} />);
};
const again = (props: Props = {}) => act(() => render(<Probe {...props} />, root));
const writes = () => ws.calls.filter(({ message }) => message.type === CONTROL);
const reads = () => ws.calls.filter(({ message }) => message.type !== CONTROL);
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const read = async (data: RoomSettingsAnswer = OK) => {
  reads().at(-1)!.resolve(data);
  await flush();
};
const answer = async (index: number, data: ControlAnswer) => {
  writes()[index].resolve(data);
  await flush();
};
const tap = (...args: Parameters<Controls['chooseRoom']>) => act(() => latest.chooseRoom(...args));
const write = (version: string, ...changed: RoomRow[]) => ({
  type: CONTROL,
  entity_id: VACUUM,
  action: 'set_room_settings',
  map: 0,
  map_rooms_version: OK.map_rooms_version,
  settings_version: version,
  rooms: changed.map(wire),
});
const sent = () => writes().map(({ message }) => message);
const start = async (props: Props = {}) => {
  await show(props);
  await read();
};
/** The kitchen on its way, the bedroom waiting. */
const both = async () => {
  await start();
  await tap(3, 'fan', '104');
  await tap(2, 'fan', '101');
  expect(sent()).toHaveLength(1);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  ws = pendingWS();
  hass = fakeHass({ callWS: ws.callWS });
  mapChanged.mockClear();
  roomsSent.mockClear();
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('useControls: the settings of the rooms', () => {
  it('sends a choice at once with all settings of the room, and shows it until the answer', async () => {
    await start();
    await tap(3, 'fan', '104');
    const changed = { ...KITCHEN, fan: 104 };
    expect(sent()).toEqual([write(OK.version!, changed)]);
    expect([...latest.roomValues]).toEqual([[3, { mode: 'vac_and_mop', fan: 104, water: 203, route: 300, passes: 2 }]]);
    expect(latest.roomPending(3, 'fan')).toEqual({ option: '104', sending: true });
    expect([latest.roomPending(3, 'water'), latest.roomPending(2, 'fan')]).toEqual([null, null]);
    // Clean waits for it.
    expect([latest.busy, latest.buttons.main?.disabled]).toEqual([true, true]);
    await answer(0, { code: 'ok', room_settings: after('b', changed) });
    expect([latest.busy, latest.buttons.main?.disabled, latest.roomValues.size, latest.roomPending(3, 'fan')]).toEqual([
      false, false, 0, null,
    ]);
    expect([rooms.version, rooms.rooms[2].fan, latest.notices]).toEqual(['b', 104, []]);
    // No id, name or value in the log.
    expect(debug.mock.calls.filter((call: unknown[]) => String(call[0]).includes('control %s'))).toEqual([
      ['roborock-dashboard-card: control %s: sending (%s room(s))', 'room_settings', 1],
      ['roborock-dashboard-card: control %s: answered %s', 'room_settings', 'ok'],
    ]);
  });

  it('makes one write of all taps while another is on its way, by the version that one left', async () => {
    await start();
    await tap(3, 'fan', '104');
    // Before any render between them.
    await act(() => {
      latest.chooseRoom(3, 'water', '201');
      latest.chooseRoom(2, 'mode', 'vacuum');
      latest.chooseRoom(2, 'fan', '108');
      latest.chooseRoom(3, 'passes', '1');
    });
    expect(sent()).toHaveLength(1);
    expect(latest.roomPending(3, 'fan')).toEqual({ option: '104', sending: true });
    expect(latest.roomPending(3, 'water')).toEqual({ option: '201', sending: false });
    expect(latest.roomPending(2, 'mode')).toEqual({ option: 'vacuum', sending: false });
    expect(latest.pendingSettings.size).toBe(0);
    await answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });
    expect(sent().slice(1)).toEqual([
      write('b', { ...BEDROOM, mode: 'vacuum', fan: 108, water: 200 }, { ...KITCHEN, fan: 104, water: 201, passes: 1 }),
    ]);
  });

  it('writes nothing for a room that will be at its settings anyway', async () => {
    await both();
    // Back to what it is.
    await tap(2, 'fan', '102');
    expect([...latest.roomValues.keys()]).toEqual([3]);
    // What is on its way already, also after a change of mind.
    await tap(3, 'fan', '104');
    await tap(3, 'fan', '101');
    await tap(3, 'fan', '104');
    await answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });
    expect(sent()).toHaveLength(1);
  });

  it('sends the old value again for one whose change is on its way', async () => {
    await start();
    await tap(3, 'fan', '104');
    await tap(3, 'fan', '103');
    expect(latest.roomPending(3, 'fan')).toEqual({ option: '103', sending: false });
    await answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });
    expect(sent()[1]).toEqual(write('b', KITCHEN));
  });

  it.each([
    ['another mode', { cleaning: { ...CUSTOM, mode: 'vac_and_mop' } }],
    ['no settings', { cleaning: null }],
    ['a clean', { state: 'cleaning', live: { ...FREE, active: true } }],
    ['a clean that core does not show yet', { live: { ...FREE, active: true } }],
    ['a clean left open', { live: { ...FREE, open: true } }],
    ['the way to the dock', { state: 'returning' }],
    ['an error', { state: 'error' }],
    ['the work of the dock', { live: { ...FREE, state: 'washing_the_mop' } }],
    ['live data that has not come', { live: { ...FREE, unread: true } }],
  ] satisfies [string, Props][])('takes no tap with %s', async (_, props) => {
    await start();
    await again(props);
    await tap(3, 'fan', '104');
    expect(sent()).toEqual([]);
    expect([latest.roomValues.size, latest.notices]).toEqual([0, []]);
  });

  it('takes no tap for a room or an option that is not there, nor before the table is read', async () => {
    await show();
    await tap(3, 'fan', '104');
    await read();
    await tap(9, 'fan', '104');
    await tap(3, 'fan', '108');
    await tap(3, 'fan', '103');
    expect(sent()).toEqual([]);
  });

  it('takes no tap while a change of the mode is on its way', async () => {
    await start();
    await act(() => latest.choose('mode', 'vac_and_mop'));
    await tap(3, 'fan', '104');
    await answer(0, { code: 'ok' });
    expect(sent().map(({ action }) => action)).toEqual(['set_setting']);
  });

  it('goes in one queue with the other settings', async () => {
    await start();
    await tap(3, 'fan', '104');
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });
    expect(sent()[1]).toMatchObject({ action: 'set_device_setting', option: '0' });
  });
});

describe('useControls: what still waits as a change of the rooms is answered', () => {
  const done = () => answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });

  it('goes with others refused as changed: nothing else is sent, one notice, the new values', async () => {
    await both();
    await answer(0, { code: 'refused', reason: 'settings_changed', room_settings: after('c', { ...KITCHEN, water: 201 }) });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.changed]);
    expect([rooms.version, rooms.rooms[2].water, latest.roomValues.size, latest.busy]).toEqual(['c', 201, 0, false]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'room_settings', 'settings_changed');
  });

  it('goes with a map that changed, and the choice of rooms on it', async () => {
    await both();
    await answer(0, { code: 'refused', reason: 'map_changed', room_settings: OK });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual(['Couldn\'t change "Room settings".']);
    expect(mapChanged).toHaveBeenCalledWith(OK.map_rooms_version);
  });

  it.each([
    ['timeout', TEXT.unconfirmed],
    ['failed', TEXT.failed],
  ] as const)('goes on after %s by the settings that came', async (code, text) => {
    await both();
    await answer(0, { code, room_settings: after('b') });
    expect(sent()[1]).toEqual(write('b', { ...BEDROOM, fan: 101 }));
    expect(latest.notices).toEqual([text]);
  });

  it.each([
    ['timeout', TEXT.unconfirmed, {}],
    ['failed', TEXT.failed, {}],
    ['refused', TEXT.changed, { reason: 'settings_changed' }],
  ] as const)('does not go after %s without the settings, which are not known then', async (code, text, more) => {
    await both();
    await answer(0, { code, ...more });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([text]);
    expect([rooms.status, latest.roomValues.size]).toEqual(['failed', 0]);
  });

  it('is dropped under the notice also with a change of another setting before it', async () => {
    await start();
    await tap(3, 'fan', '104');
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
    await tap(2, 'fan', '101');
    await answer(0, { code: 'timeout' });
    expect(sent()[1]).toMatchObject({ action: 'set_device_setting' });
    expect([latest.roomValues.size, latest.notices]).toEqual([0, [TEXT.unconfirmed]]);
    await answer(1, { code: 'ok' });
    expect([sent().length, latest.notices]).toEqual([2, [TEXT.unconfirmed]]);
  });

  it('does not go for a room that is not among the settings any more', async () => {
    await both();
    const left = after('b', { ...KITCHEN, fan: 104 });
    await answer(0, { code: 'ok', room_settings: { ...left, rooms: left.rooms!.filter(({ id }) => id !== 2) } });
    expect([sent().length, latest.notices]).toEqual([1, [TEXT.notSent]]);
  });

  it('leaves the settings of another vacuum alone, also before its effects ran', async () => {
    await both();
    await act(async () => {
      render(<Probe entityId="vacuum.other" />, root);
      writes()[0].resolve({ code: 'ok', room_settings: after('b') });
      for (let turn = 0; turn < 5; turn += 1) {
        await Promise.resolve();
      }
    });
    expect([rooms.version, sent().length]).toEqual([null, 1]);
  });

  it('is told as not sent after an ok without the settings', async () => {
    await both();
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect([rooms.status, latest.notices]).toEqual(['failed', [TEXT.notSent]]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'room_settings', 'blocked');
  });

  it('keeps the settings where nothing was sent', async () => {
    await start();
    await tap(3, 'fan', '104');
    await answer(0, { code: 'refused', reason: 'robot_busy' });
    expect([rooms.status, rooms.version, latest.notices]).toEqual(['ready', OK.version, [TEXT.busy]]);
  });

  it('does not take the settings of other rooms than shown', async () => {
    await start();
    await tap(3, 'fan', '104');
    await answer(0, { code: 'ok', room_settings: { ...after('b'), map_rooms_version: NEXT } });
    expect([rooms.status, rooms.version]).toEqual(['failed', null]);
  });

  it('is dropped as too old behind a slow write, by the oldest of its taps', async () => {
    await start();
    await tap(3, 'fan', '104');
    clock += 1_000;
    await tap(2, 'fan', '101');
    clock += 50_000;
    await tap(1, 'route', '304');
    clock += 10_001;
    await done();
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.notSent]);
  });

  it('says nothing of it over the notice of the answer', async () => {
    await both();
    clock += 60_001;
    await answer(0, { code: 'timeout', room_settings: after('b') });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.unconfirmed]);
  });

  it('is dropped with a lost connection, under the notice of the write', async () => {
    await both();
    writes()[0].reject({ code: 3, message: 'Connection lost' });
    await flush();
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.unconfirmed]);
  });

  it.each([
    ['a new connection', { epoch: 1 }],
    ['another vacuum', { entityId: 'vacuum.other' }],
  ])('does not go after %s, and the late answer changes nothing', async (_, props) => {
    await both();
    await again(props);
    await read(after('d'));
    await done();
    expect(sent()).toHaveLength(1);
    expect([rooms.version, latest.roomValues.size]).toEqual(['d', 0]);
  });

  it.each([
    ['another mode', { cleaning: { ...CUSTOM, mode: 'vac_and_mop' } }],
    ['a clean that started', { state: 'cleaning', live: { ...FREE, active: true } }],
    ['other rooms of the map', { grid: gridAt(NEXT) }],
  ] satisfies [string, Props][])('does not go with %s, and says so', async (_, props: Props) => {
    await both();
    await again(props);
    if (props.grid) {
      // Their settings are read, with rooms of the same numbers.
      await read({ ...after('d'), map_rooms_version: NEXT });
      expect(latest.roomValues.size).toBe(0);
    }
    await done();
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.notSent]);
  });

  it.each(['pause', 'end'] as const)('goes without a word with %s', async (kind) => {
    await both();
    await again({ state: 'cleaning', live: { ...FREE, state: 'segment_cleaning', active: true } });
    await act(() => latest.press(kind));
    await done();
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([]);
  });

  it('leaves the answer to be told whatever was tapped and happened since', async () => {
    await both();
    await again({ live: { ...FREE, state: 'charging_complete' } });
    await answer(0, { code: 'refused', reason: 'settings_changed', room_settings: after('c') });
    expect(latest.notices).toEqual([TEXT.changed]);
    // The next tap takes it away.
    await tap(2, 'fan', '101');
    expect(latest.notices).toEqual([]);
    expect(sent()[1]).toEqual(write('c', { ...BEDROOM, fan: 101 }));
  });
});

describe('useControls: a waiting change of the rooms and changes made elsewhere', () => {
  const dockFirst = async () => {
    await start();
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
  };
  const reread = async (data: RoomSettingsAnswer) => {
    await act(() => rooms.read());
    await read(data);
  };
  const LOG = ['roborock-dashboard-card: control %s: dropped (%s)', 'room_settings', 'settings_changed'];

  it('does not undo one that the answer to the write before it brings', async () => {
    await both();
    await answer(0, { code: 'busy', room_settings: after('b', { ...BEDROOM, water: 201 }) });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual(['The vacuum is busy. Try again in a moment.']);
    expect(debug).toHaveBeenCalledWith(...LOG);
  });

  it('does not undo one that a new read brings while it waits behind another setting', async () => {
    await dockFirst();
    await tap(3, 'fan', '104');
    await reread(after('b', { ...KITCHEN, water: 201 }));
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.changed]);
    expect(debug).toHaveBeenCalledWith(...LOG);
  });

  it.each([
    ['the same room', 3, 'passes', '1'],
    ['another room', 2, 'fan', '101'],
  ] as const)('does not undo it either after one more tap on %s', async (_, id, key, option) => {
    await dockFirst();
    await tap(3, 'fan', '104');
    await reread(after('b', { ...KITCHEN, water: 201 }));
    await tap(id, key, option);
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.changed]);
  });

  it.each([
    ['its room', 2, after('b', { ...KITCHEN, fan: 104 }, { ...BEDROOM, water: 201 })],
    ['the room just written', 3, after('b', { ...KITCHEN, fan: 104, passes: 1 })],
  ] as const)('does not undo one of %s that the read back of our own write shows', async (_, id, table) => {
    await start();
    await tap(3, 'fan', '104');
    await tap(id, 'route', '304');
    await answer(0, { code: 'ok', room_settings: table });
    expect(sent()).toHaveLength(1);
    expect(latest.notices).toEqual([TEXT.changed]);
  });

  it('goes by the new version where only other rooms changed', async () => {
    await both();
    const first = OK.rooms![0];
    await answer(0, { code: 'busy', room_settings: after('b', { ...first, passes: 2 }) });
    expect(sent()[1]).toEqual(write('b', { ...BEDROOM, fan: 101 }));
  });

  it('goes for the room whose own write before it was not taken', async () => {
    await start();
    await tap(3, 'fan', '104');
    await tap(3, 'water', '201');
    await answer(0, { code: 'failed', room_settings: OK });
    expect(sent()[1]).toEqual(write(OK.version!, { ...KITCHEN, fan: 104, water: 201 }));
  });

  it('does not undo one that puts back what our own write, taken before, had changed', async () => {
    await start();
    await tap(3, 'fan', '104');
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
    await tap(3, 'water', '201');
    await answer(0, { code: 'ok', room_settings: after('b', { ...KITCHEN, fan: 104 }) });
    expect(sent()[1]).toMatchObject({ action: 'set_device_setting' });
    await reread(after('c'));
    await answer(1, { code: 'ok' });
    expect(sent()).toHaveLength(2);
    expect(latest.notices).toEqual([TEXT.changed]);
  });

  it('goes for a room whose own number of passes stays, on a robot that offers none', async () => {
    const modes = OK.modes!.map((one) => ({
      ...one,
      settings: one.settings.map((row) => (row.key === 'passes' ? { ...row, options: [], default: 1 } : row)),
    }));
    const table = (version: string, ...changed: RoomRow[]) => ({ ...after(version, ...changed), modes });
    await show();
    await read(table(OK.version!));
    await tap(3, 'mode', 'vacuum');
    await tap(3, 'fan', '104');
    const vacuumed = { ...KITCHEN, mode: 'vacuum', water: 200 };
    expect(sent()).toEqual([write(OK.version!, { ...vacuumed, passes: 1 })]);
    await answer(0, { code: 'ok', room_settings: table('b', vacuumed) });
    expect(sent()[1]).toEqual(write('b', { ...vacuumed, fan: 104, passes: 1 }));
    expect(latest.notices).toEqual([]);
  });

  it('counts from the new tap for a room that was put back', async () => {
    await dockFirst();
    await tap(2, 'fan', '101');
    await tap(3, 'fan', '104');
    await tap(3, 'fan', '103');
    const kitchen = { ...KITCHEN, water: 201 };
    await reread(after('b', kitchen));
    await tap(3, 'fan', '104');
    await answer(0, { code: 'ok' });
    expect(sent()[1]).toEqual(write('b', { ...BEDROOM, fan: 101 }, { ...kitchen, fan: 104 }));
  });

  it('is dropped under the notice of the write also with another setting before it', async () => {
    await start();
    await tap(3, 'fan', '104');
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
    await tap(2, 'fan', '101');
    await answer(0, { code: 'busy', room_settings: after('b', { ...BEDROOM, water: 201 }) });
    expect(latest.roomValues.size).toBe(0);
    await answer(1, { code: 'ok' });
    expect([sent().length, latest.notices]).toEqual([2, ['The vacuum is busy. Try again in a moment.']]);
  });

  it('tells one for the rooms before when the first tap on newer rooms takes its place, which goes', async () => {
    await both();
    await again({ grid: gridAt(NEXT) });
    await read({ ...after('d'), map_rooms_version: NEXT });
    await tap(2, 'water', '201');
    expect(latest.notices).toEqual([TEXT.notSent]);
    expect([...latest.roomValues.keys()]).toEqual([2]);
    // The write for the rooms before does not take the new tap along.
    await answer(0, { code: 'refused', reason: 'map_changed' });
    expect(sent()[1]).toEqual({ ...write('d', { ...BEDROOM, water: 201 }), map_rooms_version: NEXT });
  });

  it('takes no tap while a new mode is taken but not shown yet', async () => {
    await start();
    await act(() => latest.choose('mode', 'vac_and_mop'));
    await answer(0, { code: 'ok' });
    await tap(3, 'fan', '104');
    expect([sent().length, latest.roomValues.size, latest.notices]).toEqual([1, 0, []]);
  });

  it('takes a tap as soon as Customize, just chosen, shows', async () => {
    await start({ cleaning: { ...CUSTOM, mode: 'vac_and_mop' } });
    await act(() => latest.choose('mode', 'custom'));
    await answer(0, { code: 'ok' });
    await again();
    await tap(3, 'fan', '104');
    expect(sent()[1]).toEqual(write(OK.version!, { ...KITCHEN, fan: 104 }));
  });
});

describe('useControls: the settings of all rooms deleted', () => {
  const HALF = 'The mode has changed, but the room settings are still there. To delete them, turn on Customize and try again.';
  const UNSURE = "The vacuum didn't confirm that the room settings were deleted. Turn on Customize to see whether they are still there.";
  const VACUUM_MODE: CleaningPayload = { ...CUSTOM, mode: 'vacuum', modes: MODES.modes };
  const NONE: RoomSettingsAnswer = { ...OK, version: 'none', rooms: OK.rooms!.map((room) => ({ ...room, own: false })) };
  /** What the integration answers after a read without an answer. */
  const FAILED = commands.answers.room_settings.examples.failed as unknown as RoomSettingsAnswer;
  const DELETE = {
    type: CONTROL, entity_id: VACUUM, action: 'reset_room_settings',
    map: 0, map_rooms_version: OK.map_rooms_version, settings_version: OK.version,
  };
  const actions = () => sent().map((one) => one.action);
  const begin = async (props: Props = {}) => {
    await start({ cleaning: MODES, ...props });
    await act(() => latest.resetRooms(OK.version!));
  };
  /** The mode went through, and shows. */
  const second = async () => {
    await begin();
    await answer(0, { code: 'ok' });
    await again({ cleaning: VACUUM_MODE });
    expect(sent()).toHaveLength(2);
  };
  const lost = async (index: number) => {
    writes()[index].reject({ code: 3, message: 'Connection lost' });
    await flush();
  };

  it('changes the mode first, and deletes them only once that went through, by the version that was seen', async () => {
    await begin();
    expect(sent()).toEqual([{ type: CONTROL, entity_id: VACUUM, action: 'set_setting', setting: 'mode', option: 'vacuum' }]);
    expect([latest.resettingRooms, latest.busy, latest.choiceDisabled]).toEqual([true, true, true]);
    await answer(0, { code: 'ok' });
    expect(sent()[1]).toEqual(DELETE);
    // Room settings go with the mode; the second step does not.
    await again({ cleaning: VACUUM_MODE });
    expect(latest.resettingRooms).toBe(true);
    await answer(1, { code: 'ok', room_settings: NONE });
    expect([latest.resettingRooms, latest.busy, latest.notices, rooms.version]).toEqual([false, false, [], 'none']);
    expect([sent().length, reads().length]).toEqual([2, 1]);
  });

  it.each<[string, ControlAnswer, string]>([
    ['refused', { code: 'refused', reason: 'robot_busy' }, 'Couldn\'t change "Mode".'],
    ['partial', { code: 'partial', applied: [], unconfirmed: ['fan'] }, "The vacuum didn't confirm the new mode. Check what is set now."],
    ['timed out', { code: 'timeout' }, "The vacuum didn't confirm the new mode. Check what is set now."],
    ['busy', { code: 'busy' }, 'The vacuum is busy. Try again in a moment.'],
  ])('sends no deletion after a change of the mode that was %s, and says what every such change says', async (_, data, text) => {
    await begin();
    await answer(0, data);
    expect([actions(), latest.notices, latest.resettingRooms]).toEqual([['set_setting'], [text], false]);
  });

  it.each<[string, ControlAnswer]>([
    ['refused', { code: 'refused', reason: 'settings_changed', room_settings: after('b', KITCHEN) }],
    ['refused, as another map', { code: 'refused', reason: 'map_changed' }],
    ['busy', { code: 'busy' }],
    ['unavailable', { code: 'unavailable' }],
    ['timed out with the settings still there', { code: 'timeout', room_settings: OK }],
    ['failed with the settings still there', { code: 'failed', room_settings: OK }],
  ])('says that they are still there after a deletion that was %s, also as the state changes', async (_, data) => {
    await second();
    await answer(1, data);
    await again({ cleaning: VACUUM_MODE, state: 'idle', live: { ...FREE, state: 'idle' } });
    expect([sent().length, reads().length, latest.notices, latest.resettingRooms]).toEqual([2, 1, [HALF], false]);
    expect(mapChanged.mock.calls).toEqual(data.reason === 'map_changed' ? [[OK.map_rooms_version]] : []);
  });

  it.each<[string, ControlAnswer]>([
    ['timed out, as they are gone', { code: 'timeout', room_settings: NONE }],
    ['refused, as a clean began, though none is left', { code: 'refused', reason: 'robot_busy', room_settings: NONE }],
  ])('does not say that they are still there after a deletion that %s', async (_, data) => {
    await second();
    await answer(1, data);
    expect([reads().length, latest.notices, latest.resettingRooms]).toEqual([1, [], false]);
  });

  it('goes by the settings known, not by those an answer did not bring', async () => {
    await second();
    await act(() => void rooms.take(NONE));
    await answer(1, { code: 'refused', reason: 'robot_busy' });
    expect(latest.notices).toEqual([]);
  });

  it.each<[string, ControlAnswer]>([
    ['with none of another map', { code: 'timeout', room_settings: { ...NONE, map_rooms_version: NEXT } }],
    ['as others that it did not bring', { code: 'refused', reason: 'settings_changed' }],
  ])('says that it is not known after an answer %s', async (_, data) => {
    await second();
    await answer(1, data);
    expect([sent().length, latest.notices]).toEqual([2, [UNSURE]]);
  });

  it('says nothing where Customize was chosen again, but does where it only still shows', async () => {
    await second();
    await again({ cleaning: MODES });
    await answer(1, { code: 'refused', reason: 'not_offered' });
    expect(latest.notices).toEqual([]);
    await act(() => latest.resetRooms(OK.version!));
    await answer(2, { code: 'ok' });
    await answer(3, { code: 'refused', reason: 'robot_busy' });
    expect(latest.notices).toEqual([HALF]);
  });

  it('takes no change of a room beside it', async () => {
    await begin();
    await tap(3, 'fan', '104');
    await answer(0, { code: 'busy' });
    expect([actions(), latest.roomValues.size]).toEqual([['set_setting'], 0]);
  });

  it.each<[string, RoomSettingsAnswer, string[]]>([
    ['are still there', OK, [HALF]],
    ['are gone', NONE, []],
    ['could not be read', FAILED, [UNSURE]],
  ])('reads them once after a deletion without an answer, and tells that they %s', async (_, data, said) => {
    await second();
    await answer(1, { code: 'timeout' });
    expect([reads().length, latest.notices, latest.resettingRooms]).toEqual([2, [], true]);
    await read(data);
    expect([sent().length, reads().length, latest.notices, latest.resettingRooms]).toEqual([2, 2, said, false]);
  });

  it.each<[string, number, string[], RoomSettingsAnswer]>([
    ['the change of the mode, which went through', 0, [HALF], OK],
    ['the deletion, which did not go through', 1, [HALF], OK],
    ['the deletion, which did', 1, [], NONE],
    ['the deletion, with no read after it', 1, [UNSURE], FAILED],
  ])('says on the next connection what is left after one was lost during %s, and sends nothing more', async (_, step, said, data) => {
    await (step === 0 ? begin() : second());
    await lost(step);
    expect(latest.notices).not.toContain(HALF);
    await again({ epoch: 1, cleaning: VACUUM_MODE });
    await read(data);
    expect([sent().length, latest.notices, latest.resettingRooms]).toEqual([step + 1, said, false]);
    // Told once.
    await again({ epoch: 2, cleaning: VACUUM_MODE });
    await read(data);
    expect([sent().length, latest.notices]).toEqual([step + 1, []]);
  });

  it('says nothing on the next connection where the mode is still Customize', async () => {
    await begin();
    await lost(0);
    await again({ epoch: 1, cleaning: MODES });
    await read();
    expect([actions(), latest.notices]).toEqual([['set_setting'], []]);
  });

  it('says nothing on the next connection where it is Customize again after the deletion was lost', async () => {
    await begin();
    await answer(0, { code: 'ok' });
    // Only the new connection tells the mode anew: until then Customize still showed.
    await lost(1);
    await again({ epoch: 1, cleaning: MODES });
    await read();
    expect([actions(), latest.notices]).toEqual([['set_setting', 'reset_room_settings'], []]);
  });

  it('says nothing of the mode where neither its change nor the mode is known', async () => {
    await begin();
    await lost(0);
    await again({ epoch: 1, cleaning: null });
    await read();
    expect([actions(), latest.notices]).toEqual([['set_setting'], []]);
  });

  it('never deletes on another connection than the one it was confirmed on', async () => {
    await begin();
    await again({ epoch: 1, cleaning: VACUUM_MODE });
    await read();
    await answer(0, { code: 'ok' });
    await read();
    expect([actions(), latest.notices]).toEqual([['set_setting'], [HALF]]);
  });

  it.each<[string, Props, string[]]>([
    ['another vacuum', { entityId: 'vacuum.other', cleaning: VACUUM_MODE }, []],
    ['other rooms of the map', { grid: gridAt('other'), cleaning: VACUUM_MODE }, [HALF]],
    ['no map', { grid: null, cleaning: VACUUM_MODE }, [HALF]],
  ])('never deletes once the card shows %s', async (_, props, said) => {
    await begin();
    await again(props);
    await answer(0, { code: 'ok' });
    await flush();
    expect([actions(), latest.notices]).toEqual([['set_setting'], said]);
  });

  it.each<[string, Props, string[]]>([
    ['other rooms of the map', { grid: gridAt(NEXT) }, [HALF]],
    ['another vacuum', { entityId: 'vacuum.other' }, []],
  ])('never deletes the settings of %s, also once they were read', async (_, props, said) => {
    await begin();
    await again(props);
    await read({ ...OK, map_rooms_version: props.grid ? NEXT : OK.map_rooms_version });
    expect(rooms.version).toBe(OK.version);
    await answer(0, { code: 'ok' });
    expect([actions(), latest.notices]).toEqual([['set_setting'], said]);
  });

  it.each([0, 1])('tells nothing on another vacuum of what a lost connection cut off (step %s)', async (step) => {
    await (step === 0 ? begin() : second());
    await lost(step);
    await again({ epoch: 1, entityId: 'vacuum.other', cleaning: VACUUM_MODE });
    await read();
    expect([sent().length, latest.notices]).toEqual([step + 1, []]);
  });

  it('leaves the answer to a deletion alone on another vacuum', async () => {
    await second();
    await again({ entityId: 'vacuum.other', cleaning: VACUUM_MODE });
    await read(after('d'));
    await answer(1, { code: 'refused', reason: 'settings_changed', room_settings: NONE });
    expect([rooms.version, latest.notices]).toEqual(['d', []]);
  });

  it('never deletes, and reads nothing, once the card is gone', async () => {
    await begin();
    await act(() => render(null, root));
    await answer(0, { code: 'ok' });
    expect([actions(), reads().length]).toEqual([['set_setting'], 1]);
  });

  it('reads nothing more once the card is gone after a deletion without an answer', async () => {
    await second();
    await answer(1, { code: 'timeout' });
    await act(() => render(null, root));
    await read();
    expect([sent().length, reads().length]).toEqual([2, 2]);
  });

  it('holds the other settings until both are over', async () => {
    await begin();
    await act(() => latest.chooseDevice('dock', 'wash_towel_mode', '0'));
    await tap(3, 'fan', '104');
    await answer(0, { code: 'ok' });
    await again({ cleaning: VACUUM_MODE });
    expect(actions()).toEqual(['set_setting', 'reset_room_settings']);
    await answer(1, { code: 'ok', room_settings: NONE });
    expect(actions()).toEqual(['set_setting', 'reset_room_settings', 'set_device_setting']);
  });

  it.each<[string, Props, string]>([
    ['other settings than were seen', {}, 'older'],
    ['another mode', { cleaning: VACUUM_MODE }, OK.version!],
    ['a robot without Vacuum', { cleaning: CUSTOM }, OK.version!],
    ['a clean', { state: 'cleaning', live: { ...FREE, active: true } }, OK.version!],
    ['an error', { state: 'error' }, OK.version!],
  ])('sends nothing for %s', async (_, props, version) => {
    await start({ cleaning: MODES, ...props });
    await act(() => latest.resetRooms(version));
    expect(sent()).toEqual([]);
  });

  it('sends nothing for a user who may not, not even the change of the mode', async () => {
    await begin({ mayReset: false });
    expect([sent(), latest.notices, latest.resettingRooms]).toEqual([[], [], false]);
  });

  it('sends nothing before they were read, beside another control, or a second time', async () => {
    await show({ cleaning: MODES });
    await act(() => latest.resetRooms(OK.version!));
    await read();
    await tap(3, 'fan', '104');
    await act(() => latest.resetRooms(OK.version!));
    expect(actions()).toEqual(['set_room_settings']);
    await answer(0, { code: 'ok', room_settings: OK });
    await act(() => {
      latest.resetRooms(OK.version!);
      latest.resetRooms(OK.version!);
    });
    expect(actions()).toEqual(['set_room_settings', 'set_setting']);
  });
});

describe('roomSettingsNotice', () => {
  const [en, pl] = [createTranslator('en'), createTranslator('pl')];
  const UNCONFIRMED_PL = 'Robot nie potwierdził zmiany ustawień pokoi. Karta pokazuje to, co z niego odczytała.';
  it.each([
    [{ code: 'refused', reason: 'settings_changed' }, TEXT.changed,
      'Ustawienia pokoi zmieniły się w międzyczasie. Sprawdź je i ustaw ponownie.', 'refused settings_changed'],
    [commands.answers.control.room_settings.not_custom as ControlAnswer, "The vacuum may not be in Customize now, so the room settings weren't changed. Try again in a moment.",
      'Robot może nie być teraz w trybie „Własne ustawienia”, więc ustawienia pokoi zostały bez zmian. Spróbuj za chwilę.', 'refused not_custom'],
    [{ code: 'timeout' }, TEXT.unconfirmed, UNCONFIRMED_PL, 'timeout'],
    [{ code: 'rejected', error: 'connection_lost' }, TEXT.unconfirmed, UNCONFIRMED_PL, 'rejected connection_lost'],
    [{ code: 'failed' }, TEXT.failed, 'Robot nie przyjął ustawień pokoi. Spróbuj za chwilę.', 'failed'],
    [{ code: 'busy' }, 'The vacuum is busy. Try again in a moment.', 'Robot jest zajęty. Spróbuj za chwilę.', 'busy'],
    [{ code: 'refused', reason: 'robot_busy' }, TEXT.busy, 'Robot jest teraz zajęty. Spróbuj, gdy będzie wolny.', 'refused robot_busy'],
    [{ code: 'refused' }, 'Couldn\'t change "Room settings".', 'Nie udało się zmienić „Ustawienia pokoi”.', 'refused'],
    [{ code: 'unavailable' }, TEXT.notSent, 'Nie wysłano zmiany „Ustawienia pokoi”. Spróbuj ponownie.', 'unavailable'],
    [{ code: 'rejected', error: 'invalid_format' }, "The command did not work. Try again.", 'Nie udało się wykonać polecenia. Spróbuj ponownie.', 'rejected invalid_format'],
    [{ code: 'not_allowed' }, "The command did not work. Try again.", 'Nie udało się wykonać polecenia. Spróbuj ponownie.', 'not_allowed'],
  ] as const)('words %j', (data, english, polish, log) => {
    expect(roomSettingsNotice(data, en)).toEqual([english, log]);
    expect(roomSettingsNotice(data, pl)).toEqual([polish, log]);
  });
});

describe('Clean of rooms with their own settings', () => {
  const chosen = [2, 3];
  const custom = (version = OK.version) => ({
    type: CONTROL, entity_id: VACUUM, action: 'custom_rooms', map: 0,
    map_rooms_version: OK.map_rooms_version, settings_version: version, segments: [3, 2],
  });
  const clean = () => act(() => latest.press('clean'));
  const off = () => latest.buttons.main!.disabled;

  it('is off until the settings were read, also after a read that failed', async () => {
    await show({ chosen });
    expect(off()).toBe(true);
    await clean();
    await read({ code: 'busy' });
    expect(off()).toBe(true);
    await clean();
    expect(sent()).toEqual([]);
    await act(() => rooms.read());
    await read();
    expect(off()).toBe(false);
  });

  it('goes once, with the settings that were shown, the room of the order first', async () => {
    await start({ chosen });
    await clean();
    await clean();
    expect(sent()).toEqual([custom()]);
    expect(roomsSent).toHaveBeenCalledWith(expect.objectContaining({ action: 'custom_rooms', segments: [3, 2] }));
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control clean: sending custom_rooms (%s room(s))', 2);
    await answer(0, { code: 'ok', room_settings: OK });
    expect(roomsSent).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'custom_rooms' }), true);
    expect(latest.notices).toEqual([]);
    expect(off()).toBe(true);
  });

  it('waits for a change of a room on its way, and goes with the version after it', async () => {
    await start({ chosen });
    await tap(3, 'fan', '104');
    expect(off()).toBe(true);
    await clean();
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'ok', room_settings: after(NEXT, { ...KITCHEN, fan: 104 }) });
    expect(off()).toBe(false);
    await clean();
    expect(sent().slice(1)).toEqual([custom(NEXT)]);
  });

  it('that waits for a read goes with the settings that were shown at the tap, not with newer ones', async () => {
    let settle!: () => void;
    const reading = new Promise<void>((resolve) => (settle = resolve));
    await start({ chosen, reading });
    await clean();
    await act(() => void rooms.take(after(NEXT, { ...KITCHEN, fan: 101 })));
    expect(rooms.version).toBe(NEXT);
    await act(async () => settle());
    await flush();
    expect(sent()).toEqual([custom()]);
  });

  it.each([
    ['out of Customize', CUSTOM, 'vac_and_mop', true, 'The mode changed before the start. Check it and start again.'],
    ['into Customize, whose settings are not read yet', { ...CUSTOM, mode: 'vac_and_mop' }, 'custom', false,
      'The mode changed to Customize before the start. Check the settings and start again.'],
  ] as const)('that waits for a read which shows a change %s sends nothing and says so', async (_name, cleaning, mode, known, notice) => {
    let settle!: () => void;
    const reading = new Promise<void>((resolve) => (settle = resolve));
    await show({ chosen, reading, cleaning });
    if (known) {
      await read();
    }
    await clean();
    expect([...latest.pending]).toEqual(['clean']);
    await again({ chosen, reading, cleaning: { ...CUSTOM, mode } });
    await act(async () => settle());
    await flush();
    expect([sent(), [...latest.pending], latest.notices]).toEqual([[], [], [notice]]);
  });

  it('that waits for a read says nothing of the mode when the vacuum left its state, or without another mode', async () => {
    let settle!: () => void;
    const reading = new Promise<void>((resolve) => (settle = resolve));
    await start({ chosen, reading });
    await clean();
    await again({ chosen, reading, state: 'cleaning', cleaning: { ...CUSTOM, mode: 'vac_and_mop' } });
    await again({ chosen, reading, cleaning: { ...CUSTOM, mode: 'vac_and_mop' } });
    await act(async () => settle());
    await flush();
    expect([sent(), latest.notices]).toEqual([[], []]);
    const next = new Promise<void>((resolve) => (settle = resolve));
    await again({ chosen, reading: next });
    await clean();
    expect([...latest.pending]).toEqual(['clean']);
    await again({ chosen: [], reading: next });
    await act(async () => settle());
    await flush();
    expect([sent(), latest.notices]).toEqual([[], []]);
  });

  it('holds back neither the rooms nor Clean of another vacuum, where its late answer says nothing', async () => {
    await start({ chosen });
    await clean();
    await again({ chosen, entityId: 'vacuum.other' });
    await read();
    expect([latest.settingsBlocked('rooms'), off(), [...latest.pending]]).toEqual([false, false, []]);
    await answer(0, { code: 'refused', reason: 'robot_busy' });
    expect(latest.notices).toEqual([]);
    // Answered, it holds its own vacuum no more either.
    await again({ chosen });
    await read();
    expect([latest.settingsBlocked('rooms'), off()]).toEqual([false, false]);
    await clean();
    expect(sent()).toEqual([custom(), custom()]);
  });

  it('lets no change of a room go beside it, also while it waits for a read', async () => {
    let settle!: () => void;
    const reading = new Promise<void>((resolve) => (settle = resolve));
    await start({ chosen, reading });
    expect(latest.settingsBlocked('rooms')).toBe(false);
    // Both before a render, then after it.
    await act(() => {
      latest.press('clean');
      latest.chooseRoom(3, 'fan', '104');
    });
    expect(latest.settingsBlocked('rooms')).toBe(true);
    await tap(3, 'fan', '104');
    await act(async () => settle());
    await flush();
    expect(sent()).toEqual([custom()]);
    // Refused, it leaves the rooms free again.
    await answer(0, { code: 'refused', reason: 'not_custom' });
    expect(latest.settingsBlocked('rooms')).toBe(false);
    await tap(3, 'fan', '104');
    expect(sent()).toHaveLength(2);
  });

  it('refused as the settings changed shows the new ones, says so, and sends nothing until the next tap', async () => {
    await start({ chosen });
    await clean();
    await answer(0, { code: 'refused', reason: 'settings_changed', room_settings: after(NEXT, { ...KITCHEN, fan: 101 }) });
    expect(latest.notices).toEqual(['The room settings changed meanwhile. Check them and start again.']);
    expect([rooms.version, rooms.rooms.find(({ id }) => id === 3)!.fan]).toEqual([NEXT, 101]);
    expect(sent()).toHaveLength(1);
    await clean();
    expect(sent()[1]).toEqual(custom(NEXT));
  });

  it('refused so without the new ones leaves none shown', async () => {
    await start({ chosen });
    await clean();
    await answer(0, { code: 'refused', reason: 'settings_changed' });
    expect([rooms.status, rooms.version, off()]).toEqual(['failed', null, true]);
  });

  it('refused as the mode changed says so and keeps the settings', async () => {
    await start({ chosen });
    await clean();
    await answer(0, { code: 'refused', reason: 'not_custom' });
    expect(latest.notices).toEqual(['The mode changed before the start. Check it and start again.']);
    expect(rooms.version).toBe(OK.version);
  });

  it('takes no settings from an answer of a vacuum that is no longer shown', async () => {
    await start({ chosen });
    await clean();
    await again({ chosen, entityId: 'vacuum.other' });
    await read();
    await answer(0, { code: 'refused', reason: 'settings_changed', room_settings: after(NEXT, { ...KITCHEN, fan: 101 }) });
    expect(rooms.version).toBe(OK.version);
  });
});
