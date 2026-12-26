import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import commands from '../../../tests/fixtures/websocket/commands.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import type { RoomGrid } from './map-rooms';
import {
  asCleaning,
  mayResetRooms,
  ROOM_SETTINGS,
  useRoomSettings,
  unsetRooms,
  withMode,
  withValue,
  zoneChoice,
  zoneValues,
  type RoomSettingsInput,
  type RoomSettingsView,
} from './room-settings';
import { choosable, settingRows, settingsSummary } from './settings';
import type { RoomModeSettings, RoomSettingsAnswer, RoomValues } from './types';

const { requests, answers } = commands;
const OK = answers.room_settings.examples.ok as RoomSettingsAnswer;
const FAILED = answers.room_settings.examples.failed as RoomSettingsAnswer;
const MODES = OK.modes!;
const NEXT = 'ffffffffffffffff';

const gridAt = (version = OK.map_rooms_version!, map = 0): RoomGrid => ({
  payload: { map, version, width: 1, height: 1, cells: 'a', labels: [], frame: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } },
  cells: new Uint8Array(1),
});
const GRID = gridAt();
/** The same rooms after a change: another version of their settings. */
const CHANGED: RoomSettingsAnswer = { ...OK, version: '0f3c4b17af30124f', rooms: OK.rooms!.slice(0, 1) };

describe('useRoomSettings', () => {
  let shown: RoomSettingsView;
  let debug: ReturnType<typeof vi.spyOn>;
  const root = () => document.body.firstElementChild as HTMLElement;
  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  async function start(over: Partial<RoomSettingsInput> & { entityId?: string } = {}) {
    const ws = pendingWS();
    const hass = fakeHass({ callWS: ws.callWS });
    let input = { entityId: VACUUM, wanted: true, supported: true, grid: GRID as RoomGrid | null, epoch: 0, ...over };
    function Probe(props: { input: typeof input }) {
      const { entityId, ...rest } = props.input;
      shown = useRoomSettings(hass, entityId, rest);
      return <div />;
    }
    await mount(<Probe input={input} />);
    const set = async (next: Partial<typeof input> = {}) => {
      input = { ...input, ...next };
      await act(() => render(<Probe input={input} />, root()));
    };
    const answer = (data: unknown, call = ws.calls.length - 1) => settle(() => ws.calls[call].resolve(data));
    return { ws, set, answer };
  }
  const state = () => [shown.status, shown.version, shown.rooms.length];
  const KNOWN = ['ready', OK.version, 3];

  it('is neither read nor told while it is withheld, and read once as that ends', async () => {
    const { ws, set, answer } = await start();
    await answer(OK);
    expect(state()).toEqual(KNOWN);
    await set({ withheld: true });
    expect(state()).toEqual(['unknown', null, 0]);
    expect([shown.now(), shown.freeRooms]).toEqual([null, null]);
    // The zones still have theirs to choose from.
    expect(shown.modes).toEqual(MODES);
    await set({ epoch: 1 });
    expect(ws.calls).toHaveLength(1);
    await set({ withheld: false });
    await set({});
    expect(ws.calls).toHaveLength(2);
    await answer(OK);
    expect(state()).toEqual(KNOWN);
    expect(ws.calls).toHaveLength(2);
  });

  it('is not told as failed where an answer without it came before', async () => {
    const { ws, set, answer } = await start();
    await answer({ code: 'unavailable', modes: MODES });
    expect(shown.status).toBe('failed');
    await set({ withheld: true });
    expect(shown.status).toBe('unknown');
    await set({ withheld: false });
    expect(ws.calls).toHaveLength(2);
  });

  it('reads once for each showing, and not on a render', async () => {
    const { ws, set, answer } = await start({ wanted: false });
    expect(ws.calls).toHaveLength(0);
    await set({ wanted: true });
    expect(ws.calls.map((call) => call.message)).toEqual([requests.room_settings]);
    expect(ROOM_SETTINGS).toBe(requests.room_settings.type);
    expect(shown.status).toBe('reading');
    await answer(OK);
    expect(state()).toEqual(KNOWN);
    expect(shown.modes).toEqual(MODES);
    await set();
    await set({ grid: gridAt() });
    expect(ws.calls).toHaveLength(1);
    await set({ wanted: false });
    await set({ wanted: true });
    expect(ws.calls).toHaveLength(2);
    // The known ones stay while they are read again.
    expect(state()).toEqual(['reading', OK.version, 3]);
  });

  // As with `controls: false`: nothing is on screen, and the card has no grid.
  it.each([
    ['nothing shows them', { wanted: false }],
    ['the robot keeps none', { supported: false }],
    ['the rooms of the map are not known', { grid: null }],
  ])('reads nothing by itself where %s', async (_, over) => {
    const { ws, set } = await start(over);
    await set({ epoch: 1 });
    expect(ws.calls).toHaveLength(0);
    expect(state()).toEqual(['unknown', null, 0]);
  });

  it('reads once more on a new connection, as its grid comes', async () => {
    const { ws, set, answer } = await start();
    await answer(OK);
    await set({ epoch: 1, grid: null });
    expect([ws.calls.length, ...state()]).toEqual([1, 'unknown', null, 0]);
    await set({ grid: GRID });
    expect(ws.calls).toHaveLength(2);
    await answer(CHANGED);
    expect(state()).toEqual(['ready', CHANGED.version, 1]);
    await set();
    expect(ws.calls).toHaveLength(2);
  });

  it.each([
    ['map', { grid: gridAt(OK.map_rooms_version, 1) }],
    ['version of the rooms', { grid: gridAt(NEXT) }],
    ['vacuum', { entityId: 'vacuum.other' }],
    ['connection', { epoch: 1 }],
  ])('drops a late answer of another %s, and reads for the new one', async (_, change) => {
    const { ws, set, answer } = await start();
    await set(change);
    expect(ws.calls).toHaveLength(2);
    await answer(OK, 0);
    expect(state()).toEqual(['reading', null, 0]);
  });

  it('reads again as the grid comes back, where the answer came while it was away', async () => {
    const { ws, set, answer } = await start();
    await set({ grid: null });
    await answer(OK);
    await set({ grid: GRID });
    expect([ws.calls.length, shown.status]).toEqual([2, 'reading']);
    await answer(OK);
    expect(state()).toEqual(KNOWN);
  });

  it.each([
    ['busy', { code: 'busy' }],
    ['failed', FAILED],
    ['timeout', { code: 'timeout' }],
    ['unavailable', { code: 'unavailable' }],
    ['of another map', { ...OK, map: 1 }],
    ['of other rooms', { ...OK, map_rooms_version: NEXT }],
    ['without a table', { ...OK, version: undefined }],
  ])('a first read that is %s says so, and a tap reads again', async (_, data) => {
    const { ws, answer } = await start();
    await answer(data);
    expect(state()).toEqual(['failed', null, 0]);
    expect(shown.now()).toBeNull();
    await act(() => shown.read());
    expect([ws.calls.length, shown.status]).toEqual([2, 'reading']);
    await answer(OK);
    expect(state()).toEqual(KNOWN);
  });

  it('counts a command Home Assistant rejected as failed', async () => {
    const { ws } = await start();
    await settle(() => ws.calls[0].reject({ code: 'unknown_command' }));
    expect(state()).toEqual(['failed', null, 0]);
  });

  it('busy keeps what was known, any other failure does not', async () => {
    const { answer } = await start();
    await answer(OK);
    await act(() => shown.read());
    await answer({ code: 'busy' });
    expect(state()).toEqual(KNOWN);
    await act(() => shown.read());
    await answer({ code: 'timeout' });
    expect(state()).toEqual(['failed', null, 0]);
  });

  it('keeps the modes of the last answer that had them, of this vacuum only', async () => {
    const { set, answer } = await start();
    await answer(FAILED);
    expect(shown.modes).toEqual(MODES);
    await act(() => shown.read());
    await answer({ code: 'busy' });
    expect(shown.modes).toEqual(MODES);
    await act(() => shown.read());
    await set({ entityId: 'vacuum.other' });
    expect(shown.modes).toEqual([]);
    const others = MODES.slice(0, 1);
    await answer({ ...FAILED, modes: others });
    // The late answer of the first vacuum says nothing of the other.
    await answer(FAILED, 2);
    expect(shown.modes).toEqual(others);
  });

  it('takes the settings of a control over a read in flight, at once', async () => {
    const { ws, answer } = await start();
    let at: ReturnType<RoomSettingsView['now']> = null;
    await act(() => {
      const before = shown;
      before.take(CHANGED);
      // Before any render, for what is sent next in the same turn.
      at = before.now();
    });
    expect(at).toEqual({
      version: CHANGED.version, rooms: CHANGED.rooms, freeRooms: 13, map: 0, map_rooms_version: OK.map_rooms_version,
    });
    expect(state()).toEqual(['ready', CHANGED.version, 1]);
    expect(shown.modes).toEqual(MODES);
    await answer(OK);
    expect(state()).toEqual(['ready', CHANGED.version, 1]);
    expect(ws.calls).toHaveLength(1);
  });

  it.each([
    ['another map', { map: 1 }],
    ['other rooms', { map_rooms_version: NEXT }],
    ['no table', { rooms: undefined }],
    ['no map', { map: undefined }],
    ['no version of the rooms', { map_rooms_version: undefined }],
  ])('leaves the settings of a control with %s', async (_, over) => {
    const { answer } = await start();
    await act(() => void shown.take({ ...CHANGED, ...over }));
    expect(shown.status).toBe('reading');
    // The read in flight still counts.
    await answer(OK);
    expect(state()).toEqual(KNOWN);
  });

  it('knows nothing now while the map shown is another', async () => {
    const { set, answer } = await start();
    await answer(OK);
    expect(shown.now()?.version).toBe(OK.version);
    await set({ grid: null });
    expect(shown.now()).toBeNull();
    await set({ grid: GRID });
    expect(shown.now()?.version).toBe(OK.version);
  });

  it.each([
    ['another map', { grid: gridAt(OK.map_rooms_version!, 1) }],
    ['another version of the rooms', { grid: gridAt(NEXT) }],
    ['a new connection', { epoch: 1 }],
  ])('knows nothing now of what was read before %s', async (_, next) => {
    const { set, answer } = await start();
    await answer(OK);
    // Not wanted, so that no new read takes its place.
    await set({ wanted: false, ...next });
    expect(shown.now()).toBeNull();
  });

  it('forgets the settings of the rooms shown, with a read in flight, and a tap reads again', async () => {
    const { ws, answer } = await start();
    const of = { map: 0, map_rooms_version: OK.map_rooms_version! };
    await answer(OK);
    await act(() => shown.forget({ ...of, map: 1 }));
    expect(state()).toEqual(KNOWN);
    await act(() => shown.read());
    await act(() => shown.forget(of));
    expect([shown.now(), ...state()]).toEqual([null, 'failed', null, 0]);
    await answer(OK);
    expect(shown.status).toBe('failed');
    await act(() => shown.read());
    await answer(CHANGED);
    expect([ws.calls.length, ...state()]).toEqual([3, 'ready', CHANGED.version, 1]);
  });

  it('logs counts and reasons only', async () => {
    const { answer } = await start();
    await answer(OK);
    await act(() => void shown.take(CHANGED));
    await act(() => void shown.take({ ...CHANGED, map: 1 }));
    expect(debug.mock.calls).toEqual([
      ['roborock-dashboard-card: asking for the room settings'],
      ['roborock-dashboard-card: the room settings: read (%s room(s))', 3],
      ['roborock-dashboard-card: the room settings: %s', 'taken from the answer of a control'],
      ['roborock-dashboard-card: the room settings: %s', 'those of a control are of another map or rooms; left'],
    ]);
  });
});

/** The modes of the example with a robot's water slider. */
const SLIDER: RoomModeSettings[] = MODES.map((one) => ({
  ...one,
  settings: one.settings.map((row) =>
    row.key === 'water' && row.options.length > 0
      ? { ...row, options: Array.from({ length: 30 }, (_, index) => 221 + index), default: 235 }
      : row,
  ),
}));
/** The modes with one kind of setting without a choice, as on a robot that does not have it. */
const without = (key: string, other: number | null): RoomModeSettings[] =>
  MODES.map((one) => ({
    ...one,
    settings: one.settings.map((row) => (row.key === key ? { ...row, options: [], default: other } : row)),
  }));
const VACUUMED: RoomValues = { mode: 'vacuum', fan: 108, water: 200, route: 304, passes: 2 };
const MOPPED: RoomValues = { mode: 'mop', fan: 105, water: 245, route: 303, passes: 2 };

describe('withMode', () => {
  it('keeps what the new mode offers, and takes its default for the rest', () => {
    expect(withMode(VACUUMED, 'vac_and_mop', SLIDER)).toEqual({
      mode: 'vac_and_mop', fan: 102, water: 235, route: 304, passes: 2,
    });
    expect(withMode(MOPPED, 'vac_and_mop', SLIDER)).toEqual({
      mode: 'vac_and_mop', fan: 102, water: 245, route: 300, passes: 2,
    });
    expect(withMode(MOPPED, 'vac_then_mop', SLIDER).passes).toBe(1);
  });

  it('takes the value of a mode that offers no choice', () => {
    expect(withMode({ ...VACUUMED, fan: 103 }, 'mop', SLIDER)).toMatchObject({ fan: 105, water: 235 });
    expect(withMode(MOPPED, 'vacuum', SLIDER)).toMatchObject({ fan: 102, water: 200 });
  });

  it('takes no water and no suction off into a mode that they would undo, also where it offers them', () => {
    // A robot without Mop offers every level of water in each mode, one with a gentle suction 105 beside Mop.
    const all = MODES.map((one) => ({
      ...one,
      settings: one.settings.map((row) =>
        row.key === 'water'
          ? { ...row, options: [200, 201, 202, 203] }
          : row.key === 'fan' && row.options.length > 0
            ? { ...row, options: [105, ...row.options] }
            : row,
      ),
    }));
    const wet = { ...VACUUMED, mode: 'vac_and_mop', water: 203 };
    expect(withMode(wet, 'vacuum', all)).toEqual({ ...VACUUMED, water: 200 });
    expect(withMode(VACUUMED, 'vac_and_mop', all)).toMatchObject({ water: 202 });
    expect(withMode(VACUUMED, 'vac_then_mop', all)).toMatchObject({ water: 202 });
    expect(withMode({ ...MOPPED, water: 203 }, 'vac_and_mop', all)).toMatchObject({ fan: 102, water: 203 });
    expect(withMode({ ...MOPPED, water: 203 }, 'vacuum', all)).toMatchObject({ fan: 102, water: 200 });
    // What makes no mode stays.
    expect(withMode({ ...wet, fan: 103 }, 'vac_then_mop', all)).toMatchObject({ fan: 103, water: 203 });
  });

  it('leaves a room without routes without one', () => {
    expect(withMode({ ...VACUUMED, route: null }, 'mop', without('route', null)).route).toBeNull();
  });

  it('gives a room of no known mode the values it may have', () => {
    expect(withMode({ ...VACUUMED, mode: null, fan: 103 }, 'vac_and_mop', MODES)).toEqual({
      mode: 'vac_and_mop', fan: 103, water: 202, route: 304, passes: 2,
    });
  });

  it('changes nothing for the mode it is in, nor for one no room may have', () => {
    // A number of passes that the robot does not offer stays in the same mode.
    expect(withMode({ ...VACUUMED, passes: 3 }, 'vacuum', MODES)).toEqual({ ...VACUUMED, passes: 3 });
    expect(withMode(VACUUMED, 'smart_mode', MODES)).toBe(VACUUMED);
  });
});

describe('zoneValues', () => {
  it('begin with the defaults of Vac & Mop, else of the first mode, and are not known without modes', () => {
    expect(zoneValues(undefined, SLIDER)).toEqual({ mode: 'vac_and_mop', fan: 102, water: 235, route: 300, passes: 1 });
    const vacuums = SLIDER.filter(({ mode }) => mode === 'vacuum');
    expect(zoneValues(undefined, vacuums)).toMatchObject({ mode: 'vacuum', fan: 102, water: 200, passes: 1 });
    expect(zoneValues(undefined, [])).toBeNull();
  });

  it('keep what was chosen, but for what the robot offers no more', () => {
    const chosen = { mode: 'mop', fan: 105, water: 240, route: 303, passes: 2 };
    expect(zoneValues(chosen, SLIDER)).toEqual(chosen);
    const less = SLIDER.map((one) => ({
      ...one,
      settings: one.settings.map((row) => (row.key === 'route' ? { ...row, options: [300] } : row.key === 'passes' ? { ...row, options: [] } : row)),
    }));
    expect(zoneValues(chosen, less)).toEqual({ ...chosen, route: 300, passes: 1 });
    expect(zoneValues(chosen, SLIDER.filter(({ mode }) => mode !== 'mop'))).toMatchObject({ mode: 'vac_and_mop', fan: 102, water: 240 });
  });
});

describe('zoneChoice', () => {
  /** Every level of water in each mode but Mop, and suction 105 where the suction can be chosen. */
  const ALL = MODES.map((one) => ({
    ...one,
    settings: one.settings.map((row) =>
      row.key === 'water' && one.mode !== 'mop'
        ? { ...row, options: [200, 201, 202, 203] }
        : row.key === 'fan' && row.options.length > 0
          ? { ...row, options: [105, ...row.options] }
          : row,
    ),
  }));
  const NO_MOP = ALL.filter(({ mode }) => mode !== 'mop');
  const DRY: RoomValues = { mode: 'vacuum', fan: 104, water: 200, route: 300, passes: 2 };
  const WET: RoomValues = { ...DRY, mode: 'vac_and_mop', water: 203 };

  it.each([
    ['Vacuum with water is Vac & Mop', NO_MOP, DRY, 'water', '203', WET],
    ['which gives up what only Vacuum offers', NO_MOP, { ...DRY, fan: 108 }, 'water', '203', { ...WET, fan: 102 }],
    ['but not a gentle suction', NO_MOP, { ...DRY, fan: 105 }, 'water', '203', { ...WET, fan: 105 }],
    ['Vac & Mop without water is Vacuum', NO_MOP, WET, 'water', '200', DRY],
    ['suction off is Mop where there is one', ALL, WET, 'fan', '105', { ...WET, mode: 'mop', fan: 105 }],
    ['and a gentle suction where there is none', NO_MOP, WET, 'fan', '105', { ...WET, fan: 105 }],
    ['without water it stays Vacuum', ALL, DRY, 'fan', '105', { ...DRY, fan: 105 }],
    ['Vac followed by Mop is a sequence', ALL, { ...WET, mode: 'vac_then_mop', passes: 1 }, 'water', '200',
      { ...WET, mode: 'vac_then_mop', passes: 1, water: 200 }],
    ['a mode that is not offered is not taken', ALL.filter(({ mode }) => mode !== 'vac_and_mop'), DRY, 'water', '203',
      { ...DRY, water: 203 }],
  ] as const)('%s', (_name, modes, values, key, option, result) => {
    const chosen = zoneChoice(values, key, option, modes);
    expect(chosen).toEqual(result);
    // Shown and sent as chosen: another render changes nothing.
    expect(zoneValues(chosen, modes)).toEqual(chosen);
  });

  it('is an ordinary choice elsewhere, also of the mode', () => {
    const wet = { ...WET, water: 202 };
    expect(zoneChoice(wet, 'water', '203', MODES)).toEqual(WET);
    expect(zoneChoice(wet, 'fan', '101', MODES)).toEqual({ ...wet, fan: 101 });
    expect(zoneChoice(DRY, 'water', '202', MODES)).toEqual(DRY);
    expect(zoneChoice(MOPPED, 'water', '221', SLIDER)).toEqual({ ...MOPPED, water: 221 });
    for (const mode of ['vacuum', 'mop', 'vac_then_mop']) {
      expect(zoneChoice(wet, 'mode', mode, MODES)).toEqual(withMode(wet, mode, MODES));
    }
    // The resets of a new mode are those of a room.
    expect(zoneChoice(WET, 'mode', 'vacuum', NO_MOP)).toEqual(DRY);
  });
});

describe('unsetRooms', () => {
  it('are those without settings of their own and without a change on its way', () => {
    const row = (id: number, own: boolean) => ({ id, own, ...MOPPED });
    const rows = [row(1, true), row(2, false), row(3, false)];
    expect(unsetRooms(rows, new Map([[3, MOPPED]])).map(({ id }) => id)).toEqual([2]);
  });
});

describe('withValue', () => {
  it('sets an option that the mode offers, and leaves the rest', () => {
    expect(withValue(VACUUMED, 'fan', '101', MODES)).toEqual({ ...VACUUMED, fan: 101 });
    expect(withValue(VACUUMED, 'route', '300', MODES)).toEqual({ ...VACUUMED, route: 300 });
    expect(withValue(MOPPED, 'water', '221', SLIDER)).toEqual({ ...MOPPED, water: 221 });
    expect(withValue(VACUUMED, 'mode', 'mop', MODES)).toEqual(withMode(VACUUMED, 'mop', MODES));
  });

  it('changes nothing for an option that the mode does not offer', () => {
    expect(withValue(VACUUMED, 'water', '202', MODES)).toBe(VACUUMED);
    expect(withValue({ ...VACUUMED, mode: null }, 'fan', '102', MODES)).toEqual({ ...VACUUMED, mode: null });
    expect(withValue(VACUUMED, 'passes', '1', without('passes', 1))).toBe(VACUUMED);
  });
});

describe('asCleaning', () => {
  const t = createTranslator('en');

  it('gives a room the rows, the summary and the choices of the settings', () => {
    const cleaning = asCleaning({ ...VACUUMED, fan: 104 }, MODES);
    expect(cleaning.modes).toEqual(['vac_then_mop', 'vac_and_mop', 'mop', 'vacuum']);
    const { rows, line } = settingRows(cleaning, t);
    // No water: vacuuming offers no choice of it, as in the settings of the vacuum.
    expect(rows.map(({ id }) => id)).toEqual(['mode', 'fan', 'passes_route']);
    expect(line).toBeNull();
    expect(settingsSummary(cleaning, t)).toBe('Vacuum, suction: max, ×2');
    expect(choosable(cleaning, 'fan', '101')).toBe(true);
    expect(choosable(cleaning, 'water', '202')).toBe(false);
  });

  it('shows no passes on a robot that keeps none for a room', () => {
    const cleaning = asCleaning(VACUUMED, without('passes', 1));
    expect(cleaning.passes_stored).toBe(false);
    expect(settingRows(cleaning, t).rows.map(({ id }) => id)).toEqual(['mode', 'fan', 'passes_route']);
    expect(settingsSummary(cleaning, t)).not.toContain('×');
  });

  it('leaves a room of no known mode the mode to choose, and a dash', () => {
    const cleaning = asCleaning({ ...VACUUMED, mode: null }, MODES);
    const { rows, line, mode } = settingRows(cleaning, t);
    expect([mode, line, rows.map(({ id, value, waiting }) => [id, value, waiting])]).toEqual([
      'none', null, [['mode', '–', false]],
    ]);
    expect(choosable(cleaning, 'mode', 'mop')).toBe(true);
    expect(settingsSummary(cleaning, t)).toBe('–');
  });
});

describe('whether the user may delete the settings of all rooms', () => {
  it('goes by the integration, and an older one lets everybody', () => {
    expect([mayResetRooms(liveIdle), mayResetRooms({})]).toEqual([true, true]);
    expect([mayResetRooms(null), mayResetRooms({ can_reset_rooms: false })]).toEqual([true, false]);
  });
});
