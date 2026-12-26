// The draft of the settings suggested for each room, with the reads and the one write it
// goes by: the real settings of the rooms and the real controls, as the shell wires them.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import adviceExamples from '../../../tests/fixtures/websocket/room_advice.json';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import { CONTROL, useControls, type ControlAnswer, type Controls, type LiveState, type SettingKey } from './controls';
import type { Hass } from './hass';
import type { RoomGrid } from './map-rooms';
import { adviceMinutes, ROOM_ADVICE, useRoomAdvice, type RoomAdvice } from './room-advice';
import { useRoomSettings, type RoomSettingsView } from './room-settings';
import type { AdvisedRoom, AdviceReason, CleaningPayload, RoomAdviceAnswer, RoomRow, RoomSettingsAnswer } from './types';

const t = createTranslator('en');
/** Room 1 is only vacuumed, room 2 has no settings of its own, room 3 is mopped too. */
const TABLE = commands.answers.room_settings.examples.ok as RoomSettingsAnswer;
const [ROOM_1, , ROOM_3] = TABLE.rooms!;
const ADVICE = adviceExamples.examples.ok as RoomAdviceAnswer;
/** Every room with the times of its passes. */
const TIMED: RoomAdviceAnswer = {
  ...ADVICE,
  rooms: ADVICE.rooms!.map((room) => ({ ...room, seconds: { ...room.seconds, dry: [164, 263] } })),
};
const NEXT = 'ffffffffffffffff';
const CHANGED = 'The room settings changed meanwhile. Check the suggestion and save again.';
const CUSTOM: CleaningPayload = {
  mode: 'custom', modes: ['vac_and_mop', 'custom'], settings: [], passes_stored: true, editable: true, rooms_take_passes: true,
};
const FREE: LiveState = { state: 'charging', active: false };
const gridAt = (version = TABLE.map_rooms_version!, map = 0): RoomGrid => ({
  payload: { map, version, width: 1, height: 1, cells: 'a', labels: [], frame: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } },
  cells: new Uint8Array(1),
});
const GRID = gridAt();

interface Props {
  grid?: RoomGrid | null;
  version?: string | null;
  epoch?: number;
  allowed?: boolean | null;
  entityId?: string;
  live?: LiveState;
}
let advice: RoomAdvice;
let controls: Controls;
let table: RoomSettingsView;
let ws: ReturnType<typeof pendingWS>;
let hass: Hass;
let root: HTMLElement;
let debug: ReturnType<typeof vi.spyOn>;

function Probe({ grid = GRID, version = TABLE.map_rooms_version, epoch = 0, allowed = true, entityId = VACUUM, live = FREE }: Props) {
  table = useRoomSettings(hass, entityId, { wanted: true, supported: true, grid, epoch });
  advice = useRoomAdvice(hass, entityId, table, { grid, version, epoch, allowed, onChanged: () => controls.tell(t('suggest.changed')) });
  controls = useControls(hass, entityId, 'docked', live, t, epoch, [], {
    cleaning: CUSTOM, rooms: table, suggestionSaved: advice.close, target: () => null,
  }, []);
  return null;
}
const again = (props: Props = {}) => act(() => render(<Probe {...props} />, root));
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const asked = (type: string) => ws.calls.filter(({ message }) => message.type === type);
const reads = () => asked('roborock_dashboard/room_settings');
const writes = () => asked(CONTROL);
const answer = async (call: { resolve(data: unknown): void }, data: unknown) => {
  call.resolve(data);
  await flush();
};
const settle = (index: number, data: ControlAnswer) => answer(writes()[index], data);
const lines = () => debug.mock.calls.map((call: unknown[]) => call.join(' ')).filter((line: string) => line.includes('suggestion'));
/** The table after a change: these rooms are others, under another version. */
const after = (...changed: RoomRow[]): RoomSettingsAnswer => ({
  ...TABLE,
  version: NEXT,
  rooms: TABLE.rooms!.map((room) => changed.find(({ id }) => id === room.id) ?? room),
});
const start = async (props: Props = {}) => {
  root = await mount(<Probe {...props} />);
  await answer(reads()[0], TABLE);
};
const open = async (given: RoomAdviceAnswer = ADVICE, read: RoomSettingsAnswer = TABLE) => {
  act(() => advice.open());
  await answer(reads().at(-1)!, read);
  if (asked(ROOM_ADVICE).length > 0) {
    await answer(asked(ROOM_ADVICE).at(-1)!, given);
  }
};
const save = () => {
  let sent = false;
  act(() => {
    sent = controls.chooseRooms(advice.changes);
  });
  return sent;
};
const room = (id: number) => advice.rooms.find((one) => one.id === id)!;
const valuesOf = (id: number) => {
  const { mode, fan, water, route, passes } = room(id).values;
  return [mode, fan, water, route, passes];
};

beforeEach(() => {
  vi.useFakeTimers();
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  ws = pendingWS();
  hass = fakeHass({ callWS: ws.callWS });
});
afterEach(() => {
  act(() => render(null, root));
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('opening a suggestion', () => {
  it('asks nothing by itself, and on a tap reads the settings of the rooms before the suggestion, once', async () => {
    await start();
    expect([reads().length, asked(ROOM_ADVICE).length, advice.state]).toEqual([1, 0, 'closed']);
    act(() => {
      advice.open();
      advice.open();
    });
    expect([reads().length, asked(ROOM_ADVICE).length, advice.state]).toEqual([2, 0, 'asking']);
    await answer(reads()[1], TABLE);
    expect(asked(ROOM_ADVICE).map(({ message }) => message)).toEqual([{ type: ROOM_ADVICE, entity_id: VACUUM }]);
    expect(advice.rooms).toEqual([]);
    await answer(asked(ROOM_ADVICE)[0], ADVICE);
    expect([advice.state, advice.goal, advice.rooms.map(({ id, by }) => [id, by])]).toEqual([
      'open', 'usual', [[1, 'advice'], [2, 'advice'], [3, 'advice']],
    ]);
    expect(writes()).toEqual([]);
  });

  it.each([
    ['unavailable', { code: 'unavailable' }],
    ['another map or rooms', { ...ADVICE, map_rooms_version: NEXT }],
    ['another map or rooms', { ...ADVICE, map: 1 }],
  ])('that brings none (%s) says so, and the next tap asks again', async (why, given) => {
    await start();
    await open(given as RoomAdviceAnswer);
    expect(advice.state).toBe('failed');
    expect(lines().at(-1)).toContain(`none (%s) ${why}`);
    await open();
    expect(advice.state).toBe('open');
  });

  it('asks both once more when the settings changed between the two reads, and gives up after that', async () => {
    await start();
    const other = { ...ADVICE, settings_version: NEXT };
    await open(other);
    expect([advice.state, reads().length, asked(ROOM_ADVICE).length]).toEqual(['asking', 3, 1]);
    await answer(reads()[2], TABLE);
    await answer(asked(ROOM_ADVICE)[1], ADVICE);
    expect(advice.state).toBe('open');
    act(() => advice.close());
    await open(other);
    await answer(reads().at(-1)!, TABLE);
    await answer(asked(ROOM_ADVICE).at(-1)!, other);
    expect([advice.state, reads().length, asked(ROOM_ADVICE).length]).toEqual(['failed', 5, 4]);
    expect(lines().at(-1)).toContain('none (%s) other settings of the rooms');
  });

  it('is dropped when the rooms, the connection or what allows it changed before its answer', async () => {
    await start();
    for (const props of [{ epoch: 1 }, { epoch: 1, version: NEXT }, { epoch: 1, version: NEXT, allowed: false }]) {
      act(() => advice.open());
      expect(advice.state).toBe('asking');
      await again(props);
      expect(advice.state).toBe('closed');
      for (const { resolve } of reads()) {
        resolve(TABLE);
      }
      await flush();
      expect([advice.state, asked(ROOM_ADVICE).length]).toEqual(['closed', 0]);
    }
    // Not allowed: a tap asks nothing.
    const before = ws.calls.length;
    act(() => advice.open());
    expect([ws.calls.length, advice.state]).toEqual([before, 'closed']);
  });

  it('leaves an answer that comes once the draft may not open any more', async () => {
    await start();
    act(() => advice.open());
    await answer(reads().at(-1)!, TABLE);
    await again({ allowed: false });
    await answer(asked(ROOM_ADVICE)[0], ADVICE);
    expect(advice.state).toBe('closed');
    expect(lines().at(-1)).toContain('dropped');
  });

  it('says that the settings are basic only where the past cleans told nothing and all rooms get such ones', async () => {
    await start();
    await open();
    expect(advice.basic).toBe(false);
    act(() => advice.close());
    const none = { ...ADVICE, rooms: ADVICE.rooms!.map((one) => ({ ...one, seconds: { dry: null, wet: null } })) } satisfies RoomAdviceAnswer;
    await open(none);
    expect(advice.basic).toBe(false);
    act(() => advice.close());
    // Room 2, without settings of its own, always gets basic ones; the others, which have some, as given.
    const because = (...reasons: AdviceReason[]): RoomAdviceAnswer => ({
      ...none,
      usual: {},
      rooms: none.rooms.map((one) => ({
        ...one,
        goals: { ...one.goals, usual: { ...one.goals.usual, reasons: one.id === 2 ? [{ code: 'basic' }] : reasons } },
      })),
    });
    for (const [reasons, basic] of [
      [[{ code: 'basic' }], true],
      [[{ code: 'own', passes: 2 }, { code: 'basic' }], true],
      [[{ code: 'kind', fan: 104 }], true],
      [[{ code: 'floor', water: 202 }], true],
      // Without a reason it gets what other rooms have, also beside passes of its own.
      [[], false],
      [[{ code: 'own', passes: 2 }], false],
      // What a room keeps, dry or not, is no basic setting.
      [[{ code: 'own', fan: 101 }, { code: 'basic' }], false],
      [[{ code: 'own', water: 201 }, { code: 'basic' }], false],
      [[{ code: 'own', route: 304 }, { code: 'basic' }], false],
      [[{ code: 'dry' }], false],
      [[{ code: 'often', passes: 2, days: 7 }], false],
    ] as [AdviceReason[], boolean][]) {
      await open(because(...reasons));
      expect([reasons, advice.basic]).toEqual([reasons, basic]);
      act(() => advice.close());
    }
    // No room gets one: each has its settings already, or is moved for its kind.
    const { rooms } = because({ code: 'basic' });
    const [first, second, third] = rooms!;
    await open(because({ code: 'basic' }), after({ ...ROOM_1, fan: 104 }));
    expect(advice.basic).toBe(false);
    act(() => advice.close());
    await open({ ...because({ code: 'kind', fan: 104 }), rooms: because({ code: 'kind', fan: 104 }).rooms!.filter(({ id }) => id !== 2) });
    expect(advice.basic).toBe(false);
    // Only one of the two times, of one room.
    for (const seconds of [{ dry: [60, 90], wet: null }, { dry: null, wet: [60, 90] }] as AdvisedRoom['seconds'][]) {
      act(() => advice.close());
      await open({ ...because(), rooms: [{ ...first, seconds }, second, third] });
      expect(advice.basic).toBe(false);
    }
  });

  it('finds no goal like Usual before the past cleans told something, also where the settings are no basic ones', async () => {
    await start();
    const alike = (seconds: AdvisedRoom['seconds']) =>
      ADVICE.rooms!.map((one) => {
        const same = { ...one.goals.usual, reasons: [{ code: 'own', fan: one.goals.usual.fan }, { code: 'basic' }] };
        return { ...one, seconds, goals: { quick: same, usual: same, thorough: same } };
      });
    for (const [usual, seconds, goals] of [
      [{}, { dry: null, wet: null }, []],
      [{ fan: 104 }, { dry: null, wet: null }, ['quick', 'thorough']],
      [{}, { dry: null, wet: [60, 90] }, ['quick', 'thorough']],
    ] as [RoomAdviceAnswer['usual'], AdvisedRoom['seconds'], string[]][]) {
      await open({ ...ADVICE, usual, rooms: alike(seconds) });
      expect([advice.basic, advice.sameAsUsual]).toEqual([false, goals]);
      act(() => advice.close());
    }
  });
});

describe('the draft', () => {
  it('holds what each room gets, and what differs from now of the settings its mode has', async () => {
    await start();
    await open();
    expect(valuesOf(2)).toEqual(['vac_and_mop', 103, 201, 300, 2]);
    expect([...room(2).differs]).toEqual(['fan', 'water', 'passes']);
    expect(valuesOf(1)).toEqual(['vacuum', 104, 200, 300, 1]);
    expect([...room(1).differs]).toEqual(['fan']);
    // Vacuuming has no water to tell of.
    act(() => advice.change(3, 'mode', 'vacuum'));
    expect([valuesOf(3)[2], [...room(3).differs]]).toEqual([200, ['mode', 'fan']]);
    expect(room(2).reasons.map(({ code }) => code)).toEqual(['kind', 'often']);
  });

  it('changes only the passes with the goal, and not of rooms that the user changed or left as they are', async () => {
    await start();
    await open();
    act(() => advice.keep(3, true));
    act(() => advice.change(2, 'fan', '104'));
    act(() => advice.setGoal('thorough'));
    expect([room(3).by, valuesOf(3)]).toEqual(['kept', ['vac_and_mop', 103, 203, 300, 2]]);
    expect([room(2).by, valuesOf(2)]).toEqual(['user', ['vac_and_mop', 104, 201, 300, 2]]);
    expect([room(1).by, valuesOf(1)]).toEqual(['advice', ['vacuum', 104, 200, 300, 2]]);
    act(() => advice.setGoal('quick'));
    expect(room(2).values.passes).toBe(2);
    expect([room(1).values.passes, room(3).values.passes]).toEqual([1, 2]);
  });

  it('gives a room the settings of another mode as its choices do, and nothing where the choice is the same', async () => {
    await start();
    await open();
    act(() => advice.change(1, 'fan', '104'));
    expect(room(1).by).toBe('advice');
    act(() => advice.change(1, 'mode', 'mop'));
    expect([room(1).by, valuesOf(1)]).toEqual(['user', ['mop', 105, 202, 300, 1]]);
    act(() => advice.change(9, 'fan', '104'));
    expect(advice.rooms).toHaveLength(3);
  });

  it('leaves a room as it is and takes it back, to the suggestion or to what the user chose', async () => {
    await start();
    await open();
    act(() => advice.keep(1, true));
    expect([room(1).differs.size, advice.changes.has(1)]).toEqual([0, false]);
    act(() => advice.keep(1, false));
    expect([room(1).by, valuesOf(1)[1]]).toEqual(['advice', 104]);
    act(() => advice.change(1, 'fan', '101'));
    act(() => advice.keep(1, true));
    act(() => advice.keep(1, false));
    expect([room(1).by, valuesOf(1)[1]]).toEqual(['user', 101]);
    // A choice in a room left as it is starts from what it has.
    act(() => advice.keep(1, true));
    act(() => advice.change(1, 'fan', '103'));
    expect([room(1).by, valuesOf(1)]).toEqual(['user', ['vacuum', 103, 200, 300, 1]]);
  });

  it('tells how long each goal takes, and which goals change nothing against Usual', async () => {
    await start();
    await open(TIMED);
    expect(advice.minutes).toEqual({ quick: 10, usual: 15, thorough: 15 });
    expect(advice.sameAsUsual).toEqual([]);
    // Room 2 as it is now: one pass, whatever the goal.
    act(() => advice.keep(2, true));
    expect(advice.minutes.usual).toBe(10);
    act(() => advice.close());
    await open({ ...TIMED, rooms: TIMED.rooms!.filter(({ id }) => id === 1) });
    expect(advice.sameAsUsual).toEqual(['quick']);
    // The one it does not name stays as it is, and no time of it is known.
    expect([room(2).by, advice.changes.has(2), advice.minutes.usual]).toEqual(['kept', false, null]);
  });

  it('tells no time of only some rooms, where each has only that of dry or of wet cleaning', async () => {
    await start();
    // Room 1 is vacuumed only, room 3 is mopped too.
    const [dry, , wet] = ADVICE.rooms!;
    const two = (more: Partial<AdvisedRoom> = {}): RoomAdviceAnswer => ({
      ...ADVICE,
      rooms: [{ ...dry, seconds: { dry: [600, 960], wet: null } }, { ...wet, seconds: { dry: null, wet: [1200, 1920] }, ...more }],
    });
    const table = { ...TABLE, rooms: [ROOM_1, ROOM_3] };
    await open(two(), table);
    expect(advice.minutes).toEqual({ quick: 30, usual: 40, thorough: 50 });
    // As it is cleaned then, it has no time: that of the other room alone is not the time of all.
    act(() => advice.change(3, 'mode', 'vacuum'));
    expect(advice.minutes).toEqual({ quick: null, usual: null, thorough: null });
    act(() => advice.close());
    await open(two({ seconds: { dry: null, wet: null } }), table);
    expect(advice.minutes).toEqual({ quick: null, usual: null, thorough: null });
  });

  it('sums the dry time of a room that is vacuumed only and the wet one of the others', async () => {
    const given = adviceExamples.examples.ok_dry_and_floor as RoomAdviceAnswer;
    const unset = { own: false, mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 };
    await start();
    await open(given, {
      ...TABLE,
      version: given.settings_version,
      rooms: [{ id: 1, ...unset }, { id: 2, ...unset }, { id: 3, ...unset, own: true, fan: 104, water: 203 }],
    });
    expect(given.rooms!.map(({ seconds: { dry, wet } }) => [dry !== null, wet !== null])).toEqual([[true, false], [false, true], [false, true]]);
    // 188 + 250 + 125 seconds, 300 + 400 + 125 and 300 + 400 + 200.
    expect(advice.minutes).toEqual({ quick: 10, usual: 15, thorough: 15 });
    // Room 1 left as it is would be mopped, for which it has no time.
    act(() => advice.keep(1, true));
    expect(advice.minutes).toEqual({ quick: null, usual: null, thorough: null });
  });

  it('knows no time where a room has none', () => {
    const [, , room3] = TIMED.rooms! as AdvisedRoom[];
    const at = (values: object, seconds: AdvisedRoom['seconds'] = { dry: [60, 90], wet: [600, 900] }) =>
      adviceMinutes([{ id: 1, values: { ...room3.goals.quick, ...values } }], [{ ...room3, id: 1, seconds }]);
    expect(at({})).toBe(10);
    // Never 0.
    expect(at({ mode: 'vacuum', water: 200 })).toBe(5);
    // Vacuuming only is dry, whatever water is kept beside it.
    expect(at({ mode: 'vacuum', water: 203 })).toBe(5);
    expect(at({ mode: 'vac_then_mop' })).toBeNull();
    expect(at({ mode: null })).toBeNull();
    expect(at({ passes: 3 })).toBeNull();
    expect(at({}, { dry: [60, 90], wet: null })).toBeNull();
  });

  it('closes with another map or rooms, another vacuum, and as a clean begins; not while the map is away for a moment', async () => {
    await start();
    for (const [props, why] of [
      [{ grid: gridAt(TABLE.map_rooms_version, 1) }, 'another map or rooms'],
      [{ version: NEXT }, 'another map or rooms'],
      [{ allowed: false }, 'another mode or a clean'],
      [{ entityId: 'vacuum.other' }, 'another vacuum'],
    ] as const) {
      await again();
      if (table.status !== 'ready') {
        await answer(reads().at(-1)!, TABLE);
      }
      await open();
      await again({ grid: null, version: undefined, allowed: null });
      expect(advice.state).toBe('open');
      await again(props);
      expect(advice.state).toBe('closed');
      expect(lines().at(-1)).toContain(`closed; %s ${why}`);
    }
  });
});

describe('saving a draft', () => {
  it('sends one request with the rooms that change, in the version last read, and closes on ok', async () => {
    await start();
    await open();
    act(() => advice.keep(1, true));
    expect(save()).toBe(true);
    expect(writes().map(({ message }) => message)).toEqual([
      {
        type: CONTROL, entity_id: VACUUM, action: 'set_room_settings', map: 0,
        map_rooms_version: TABLE.map_rooms_version, settings_version: TABLE.version,
        rooms: [
          { id: 2, mode: 'vac_and_mop', fan: 103, water: 201, route: 300, passes: 2 },
          { id: 3, mode: 'vac_and_mop', fan: 104, water: 203, route: 300, passes: 2 },
        ],
      },
    ]);
    expect([advice.state, controls.roomValues.size]).toEqual(['open', 2]);
    const saved = after(...[...advice.changes].map(([id, values]) => ({ id, own: true, ...values })));
    await settle(0, { code: 'ok', room_settings: saved });
    expect([advice.state, controls.notices]).toEqual(['closed', []]);
    expect(table.version).toBe(NEXT);
  });

  it.each(['quick', 'usual', 'thorough'] as const)('keeps a room dry that is suggested dry: %s', async (goal) => {
    await start();
    await open();
    act(() => advice.setGoal(goal));
    expect([advice.changes.get(1)!.mode, advice.changes.get(1)!.water]).toEqual(['vacuum', 200]);
  });

  it('saves a room without settings of its own also where the suggestion is what it would get', async () => {
    const same = { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1, reasons: [] };
    await start();
    await open({ ...ADVICE, rooms: [{ ...ADVICE.rooms![1], goals: { quick: same, usual: same, thorough: same } }] });
    expect([...advice.changes.keys()]).toEqual([2]);
    expect(save()).toBe(true);
    expect((writes()[0].message.rooms as RoomRow[]).map(({ id }) => id)).toEqual([2]);
  });

  it('has nothing to send where all is as suggested', async () => {
    await start();
    await open();
    for (const { id } of advice.rooms) {
      act(() => advice.keep(id, true));
    }
    expect(advice.changes.size).toBe(0);
    expect(save()).toBe(false);
    expect(writes()).toEqual([]);
  });

  it.each([
    [{ code: 'timeout' }, 'didn\'t confirm'],
    [{ code: 'refused', reason: 'robot_busy' }, 'busy'],
    [{ code: 'refused', reason: 'settings_changed' }, CHANGED],
  ])('stays open with what the vacuum said when it was not taken: %o', async (given, said) => {
    await start();
    await open();
    act(() => advice.setGoal('thorough'));
    save();
    await settle(0, given as ControlAnswer);
    expect([advice.state, advice.goal]).toEqual(['open', 'thorough']);
    expect(controls.notices.join()).toContain(said);
  });

  it('compares with the settings changed elsewhere, says so, and sends the next save in their version', async () => {
    await start();
    await open();
    act(() => advice.change(2, 'fan', '104'));
    const elsewhere: RoomRow = { ...ROOM_3, fan: 101, passes: 1 };
    act(() => table.read());
    await answer(reads().at(-1)!, after(elsewhere));
    expect([advice.state, valuesOf(2)[1], [...room(3).differs]]).toEqual(['open', 104, ['fan', 'passes']]);
    expect(controls.notices).toEqual([CHANGED]);
    save();
    expect(writes()[0].message.settings_version).toBe(NEXT);
  });

  it.each([
    ['vacuum', 200],
    ['mop', 200],
  ])('leaves a room as it is that became dry elsewhere (%s), and gives it water only by the user', async (mode, water) => {
    await start();
    await open();
    expect([advice.changes.get(3)!.water, room(3).fixed]).toEqual([203, false]);
    act(() => table.read());
    await answer(reads().at(-1)!, after({ ...ROOM_3, mode, water }));
    expect(controls.notices).toEqual([CHANGED]);
    for (const goal of ['quick', 'usual', 'thorough'] as const) {
      act(() => advice.setGoal(goal));
      expect([room(3).by, room(3).fixed, room(3).values.water, advice.changes.has(3)]).toEqual(['kept', true, 200, false]);
    }
    save();
    expect((writes()[0].message.rooms as RoomRow[]).map(({ id }) => id)).toEqual([1, 2]);
    act(() => advice.change(3, 'mode', 'vac_and_mop'));
    expect([room(3).by, room(3).fixed, advice.changes.has(3)]).toEqual(['user', false, true]);
    expect(advice.changes.get(3)!.water).not.toBe(200);
    // Now there is something to go back to.
    act(() => advice.keep(3, true));
    expect([room(3).by, room(3).fixed]).toEqual(['kept', false]);
    act(() => advice.keep(3, false));
    expect(room(3).by).toBe('user');
  });

  it.each<[string, [SettingKey, string][], 'kept' | 'user']>([
    ['only the suction', [['fan', '101']], 'kept'],
    ['the suction and the passes', [['fan', '101'], ['passes', '1']], 'kept'],
    ['the water', [['water', '202']], 'user'],
    ['the water, then the suction', [['water', '202'], ['fan', '101']], 'user'],
    ['the mode', [['mode', 'mop']], 'user'],
  ])('a room that became dry elsewhere after the user chose %s', async (_, chosen, by) => {
    await start();
    await open();
    for (const [key, option] of chosen) {
      act(() => advice.change(3, key, option));
    }
    expect(room(3).by).toBe('user');
    act(() => table.read());
    await answer(reads().at(-1)!, after({ ...ROOM_3, mode: 'vacuum', water: 200 }));
    expect(controls.notices).toEqual([CHANGED]);
    expect([room(3).by, room(3).fixed, (advice.changes.get(3)?.water ?? 200) !== 200]).toEqual([by, by === 'kept', by === 'user']);
    // What the user changes from there on begins at what the room has.
    act(() => advice.change(3, 'fan', '102'));
    expect([room(3).by, room(3).values.water !== 200]).toEqual(['user', by === 'user']);
  });

  it('keeps by itself a room that the suggestion does not name', async () => {
    await start();
    await open({ ...ADVICE, rooms: ADVICE.rooms!.slice(1) });
    expect([room(1).by, room(1).fixed, room(2).fixed]).toEqual(['kept', true, false]);
    act(() => advice.keep(2, true));
    expect([room(2).by, room(2).fixed]).toEqual(['kept', false]);
  });

  it('loses no tap that comes between the settings read again and what they set off', async () => {
    await start();
    await open();
    act(() => table.read());
    // As in the browser: the new rows are drawn, their effect waits for the next frame, and the tap comes first.
    reads().at(-1)!.resolve(after({ ...ROOM_1, fan: 101 }));
    for (let turn = 0; turn < 10; turn++) {
      await Promise.resolve();
    }
    expect([table.version, controls.notices]).toEqual([NEXT, []]);
    advice.setGoal('thorough');
    await flush();
    expect([advice.goal, controls.notices]).toEqual(['thorough', [CHANGED]]);
  });

  it('tells of a room left as it is that changed elsewhere', async () => {
    await start();
    await open();
    act(() => advice.keep(1, true));
    act(() => table.read());
    await answer(reads().at(-1)!, after({ ...ROOM_1, fan: 101 }));
    expect([controls.notices, valuesOf(1)[1]]).toEqual([[CHANGED], 101]);
  });

  it('says nothing more where the settings read later are those of its own save, also after another goal', async () => {
    await start();
    await open();
    act(() => {
      controls.chooseRooms(advice.changes);
      advice.sent();
    });
    const saved = after(...[...advice.changes].map(([id, values]) => ({ id, own: true, ...values })));
    await settle(0, { code: 'timeout' });
    const said = controls.notices;
    expect(said.join()).toContain('didn\'t confirm');
    act(() => advice.setGoal('thorough'));
    act(() => table.read());
    await answer(reads().at(-1)!, saved);
    expect(controls.notices).toEqual(said);
    expect([...advice.changes.keys()]).toEqual([1]);
  });

  it('keeps the rooms as last read while they are read again', async () => {
    await start();
    await open();
    await again({ epoch: 1 });
    expect([table.rooms.length, advice.state, advice.rooms.length, advice.changes.size]).toEqual([0, 'open', 3, 3]);
    await answer(reads().at(-1)!, TABLE);
    expect([table.rooms.length, controls.notices]).toEqual([3, []]);
  });

  it('says nothing of settings that became what the draft wants', async () => {
    await start();
    await open();
    act(() => table.read());
    await answer(reads().at(-1)!, after({ ...ROOM_1, fan: 104 }));
    expect([controls.notices, advice.changes.has(1)]).toEqual([[], false]);
  });

  it('counts the rooms that the vacuum has no place for, and not those that are left as they are', async () => {
    await start();
    await open(ADVICE, { ...TABLE, free_rooms: 0 });
    expect(advice.tooMany).toBe(1);
    act(() => advice.keep(2, true));
    expect(advice.tooMany).toBe(0);
    act(() => advice.close());
    await open(ADVICE, { ...TABLE, free_rooms: null });
    expect(advice.tooMany).toBe(0);
  });

  it('that waited is not sent where the settings changed meanwhile, and says so of the suggestion', async () => {
    await start();
    act(() => void controls.chooseRoom(1, 'fan', '101'));
    await open();
    expect(save()).toBe(true);
    await answer(writes()[0], { code: 'ok', room_settings: after({ ...ROOM_1, fan: 101 }, { ...ROOM_3, fan: 101 }) });
    expect(writes()).toHaveLength(1);
    expect([advice.state, controls.notices]).toEqual(['open', [CHANGED]]);
  });

  it('waits behind another control for its turn, at most 60 s, and stays open then', async () => {
    await start();
    act(() => void controls.chooseRoom(1, 'fan', '101'));
    const [first] = writes();
    expect(first.message.rooms).toHaveLength(1);
    await open();
    expect(save()).toBe(true);
    expect(writes()).toHaveLength(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    await answer(first, { code: 'ok', room_settings: TABLE });
    expect(writes()).toHaveLength(1);
    expect(advice.state).toBe('open');
    expect(controls.notices.join()).toContain('was not sent');
  });
});
