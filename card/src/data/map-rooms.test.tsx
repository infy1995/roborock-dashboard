import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { HOUSE, houseGrid } from '../testing/zones';
import type { Hass } from './hass';
import {
  decodeCells,
  cellsOf,
  dimMask,
  greyMask,
  paintRooms,
  gridOf,
  MAP_ROOMS,
  middleAcross,
  ringRoom,
  roomAt,
  roomOutline,
  roomsCall,
  roomsOf,
  useMapRooms,
  type MapRoomsState,
  type RoomGrid,
} from './map-rooms';
import type { CleaningPayload, MapRoomsPayload } from './types';

const example = commands.answers.map_rooms.example as MapRoomsPayload;
const grid = gridOf(example)!;

describe('the rooms of a running clean', () => {
  /** A grid of `cells` (top row first), `width` cells wide. */
  const of = (width: number, cells: number[]): RoomGrid => ({
    payload: { ...example, width, height: cells.length / width },
    cells: Uint8Array.from(cells),
  });

  it('outlines a room along the edges of its cells, each row and column of edges joined', () => {
    // Room 1 is an L: two cells on top, one below the first.
    const outline = roomOutline(of(3, [1, 1, 2, 1, 0, 2]), 1);
    expect(outline).toBe('M0 0H2' + 'M1 1H2' + 'M0 2H1' + 'M0 0V2' + 'M1 1V2' + 'M2 0V1');
    // A room the grid does not have has no outline.
    expect(roomOutline(of(3, [1, 1, 2, 1, 0, 2]), 5)).toBe('');
    // The grid's edge closes a room that reaches it.
    expect(roomOutline(of(1, [3]), 3)).toBe('M0 0H1M0 1H1M0 0V1M1 0V1');
  });

  it('outlines only the outside of a room: a hole in it (furniture, no room) has no ring', () => {
    // Room 1 is a 3 x 3 square with one cell of no room in its middle, and one of room 2.
    const square = 'M0 0H3M0 3H3M0 0V3M3 0V3';
    expect(roomOutline(of(3, [1, 1, 1, 1, 0, 1, 1, 1, 1]), 1)).toBe(square);
    expect(roomOutline(of(3, [1, 1, 1, 1, 2, 1, 1, 1, 1]), 1)).toBe(square);
    // A hole of two cells, in a room that reaches the grid's lower edge: inside the room still.
    expect(roomOutline(of(5, [0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 1, 0]), 1)).toBe(
      'M1 1H4M1 5H4M1 1V5M4 1V5',
    );
    // Room cells that touch only at their corners around a hole: the outside does
    // not get in through a corner, so the hole is the room's, as a filled plus.
    expect(roomOutline(of(3, [0, 1, 0, 1, 0, 1, 0, 1, 0]), 1)).toBe(roomOutline(of(3, [0, 1, 0, 1, 1, 1, 0, 1, 0]), 1));
  });

  it('keeps a gap open to the outside as the outside, and a room of two parts in two outlines', () => {
    // A U: the notch on top reaches the outside, so its edges are outlined.
    expect(roomOutline(of(3, [1, 0, 1, 1, 0, 1, 1, 1, 1]), 1)).toBe(
      'M0 0H1M2 0H3M1 2H2M0 3H3' + 'M0 0V3M1 0V2M2 0V2M3 0V3',
    );
    // Two cells of room 1 apart, at the grid's edges: two squares.
    expect(roomOutline(of(3, [1, 0, 1]), 1)).toBe('M0 0H1M2 0H3M0 1H1M2 1H3' + 'M0 0V1M1 0V1M2 0V1M3 0V1');
  });

  const NAMES = { '1': 'Bedroom', '2': 'Living room', '3': 'Hallway' };

  it("rings the room of the clean whose name is the one of core's sensor", () => {
    expect(ringRoom([1, 3], NAMES, 'Hallway')).toEqual({ room: 3 });
  });

  it.each([
    ['no name', null, NAMES, 'no room'],
    ['an empty name', '', NAMES, 'no room'],
    ['a name no room has (renamed)', 'Office', NAMES, 'not one room of the name'],
    ['a name two rooms have', 'Hallway', { ...NAMES, '2': 'Hallway' }, 'not one room of the name'],
    ['a room that is not of the clean', 'Living room', NAMES, 'not of the clean'],
  ])('rings none for %s', (_, current, names, why) => {
    expect(ringRoom([1, 3], names, current)).toEqual({ room: null, why });
  });
});

describe('the cells of the grid', () => {
  it('reads runs of a letter and its count, across the end of a line', () => {
    expect([...decodeCells('a3bc2', 3, 2)!]).toEqual([0, 0, 0, 1, 2, 2]);
    expect([...decodeCells('Fa', 2, 1)!]).toEqual([31, 0]);
  });

  it.each([
    ['an unknown letter', 'a2G'],
    ['too few cells', 'a2'],
    ['too many cells', 'a4'],
    ['a count of none', 'a0a3'],
    ['a count first', '3a'],
  ])('is no grid with %s', (_, cells) => {
    expect(decodeCells(cells, 3, 1)).toBeNull();
  });

  it('places each room of the example where its name stands', () => {
    for (const { id, x, y } of example.labels) {
      expect(roomAt(grid, x, y), String(id)).toBe(id);
    }
    expect([...roomsOf(grid)].sort()).toEqual([1, 2, 3]);
  });

  it('finds no room outside the picture or in a cell of none', () => {
    for (const [x, y] of [
      [0, 0],
      [1, 0.5],
      [0.5, 1],
      [-0.01, 0.5],
      [Number.NaN, 0.5],
    ]) {
      expect(roomAt(grid, x, y), `${x} ${y}`).toBeNull();
    }
  });

  it('makes no grid of null, an empty size or cells that do not add up', () => {
    expect(gridOf(null)).toBeNull();
    expect(gridOf({ ...example, width: 0 })).toBeNull();
    expect(gridOf({ ...example, cells: 'a47' })).toBeNull();
  });
});

describe('the rooms not chosen are dimmed', () => {
  const cells = new Uint8Array([0, 1, 2, 2]);
  const into = new Uint8ClampedArray(16).fill(9);

  it('dims nothing while none is chosen', () => {
    dimMask(cells, new Set(), into);
    expect([...into]).toEqual(new Array(16).fill(0));
  });

  it('dims the cells of the other rooms only, not those of no room', () => {
    dimMask(cells, new Set([1]), into);
    expect([...into]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 48, 48, 48, 210, 48, 48, 48, 210]);
  });
});

describe('the rooms painted', () => {
  it('have the colour given for the room and the cell, and none where there is no room', () => {
    const into = new Uint8ClampedArray(16).fill(9);
    paintRooms(new Uint8Array([0, 1, 2, 2]), (room, index) => (room === 1 ? null : [room, index, 7, 255]), into);
    expect([...into]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 7, 255, 2, 3, 7, 255]);
  });

  it('lose the colours of the picture in every room, and are counted by cells', () => {
    const into = new Uint8ClampedArray(16);
    greyMask(new Uint8Array([0, 1, 2, 2]), into);
    expect([3, 7, 11, 15].map((alpha) => into[alpha])).toEqual([0, 210, 210, 210]);
    expect([...cellsOf(houseGrid)]).toEqual([[1, 4800], [2, 9600]]);
  });
});

describe('the middle of the rooms', () => {
  it('is that of their cells across the picture, or of the picture without rooms', () => {
    expect(middleAcross(houseGrid)).toBe(0.5);
    expect(middleAcross(gridOf({ ...HOUSE, cells: 'a120b40'.repeat(120) })!)).toBe(0.875);
    expect(middleAcross(gridOf({ ...HOUSE, cells: 'a19200' })!)).toBe(0.5);
  });
});

describe('the control of a clean of rooms', () => {
  const cleaning = (more: Partial<CleaningPayload> = {}): CleaningPayload => ({
    mode: 'vac_and_mop',
    modes: ['vac_and_mop', 'vac_then_mop'],
    settings: [{ key: 'passes', current: 2, options: [1, 2] }],
    passes_stored: true,
    editable: true,
    rooms_take_passes: true,
    ...more,
  });

  it('sends the map, the version, the rooms as chosen and the live passes', () => {
    expect(roomsCall(grid, [3, 1], cleaning())).toEqual({
      action: 'rooms',
      map: 0,
      map_rooms_version: '208732d03d5584ab',
      segments: [3, 1],
      repeat: 2,
    });
  });

  it.each([
    ['a room clean that takes no passes', cleaning({ rooms_take_passes: false })],
    ['vac then mop', cleaning({ mode: 'vac_then_mop' })],
    ['no passes kept', cleaning({ settings: [{ key: 'passes', current: null, options: [] }] })],
    ['no passes row', cleaning({ settings: [] })],
    ['no settings', null],
  ])('sends one pass with %s', (_, settings) => {
    expect(roomsCall(grid, [1], settings).repeat).toBe(1);
  });
});

describe('useMapRooms', () => {
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let seen: MapRoomsState;
  let debug: ReturnType<typeof vi.spyOn>;

  function Probe(props: { version?: string | null; on?: boolean; epoch?: number; entityId?: string; live?: object }) {
    seen = useMapRooms(hass, props.entityId ?? VACUUM, props.version, props.on ?? true, props.epoch, props.live);
    return null;
  }
  let target: HTMLElement;
  const show = async (props: Parameters<typeof Probe>[0]) => {
    if (target) {
      await act(() => render(<Probe {...props} />, target));
    } else {
      target = await mount(<Probe {...props} />);
    }
  };
  const answer = async (index: number, data: unknown) => {
    await act(async () => ws.calls[index].resolve(data));
  };
  const said = () => debug.mock.calls.map((call: unknown[]) => call.join(' '));

  beforeEach(() => {
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    target = undefined as unknown as HTMLElement;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks nothing without a version, or with the controls off', async () => {
    await show({ version: null });
    await show({ version: undefined });
    await show({ version: 'aaaa', on: false });
    expect(ws.calls).toHaveLength(0);
    expect(seen).toEqual({ status: 'none' });
  });

  it('asks once for a version, and again only when it changes', async () => {
    await show({ version: 'v1' });
    expect(seen).toEqual({ status: 'loading' });
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: MAP_ROOMS, entity_id: VACUUM }]);
    expect(MAP_ROOMS).toBe(commands.requests.map_rooms.type);
    await answer(0, example);
    expect(seen.status).toBe('ready');
    expect((seen as { grid: RoomGrid }).grid.payload).toBe(example);
    expect(said()).toContain('roborock-dashboard-card: the rooms of the map: %s 3 rooms');
    await show({ version: 'v1' });
    expect(ws.calls).toHaveLength(1);
    await show({ version: 'v2' });
    expect(seen).toEqual({ status: 'loading' });
    expect(ws.calls).toHaveLength(2);
  });

  it('drops an answer for a version that is no longer the current one', async () => {
    await show({ version: 'v1' });
    await show({ version: 'v2' });
    await answer(0, example);
    expect(seen).toEqual({ status: 'loading' });
    expect(said()).toContain('roborock-dashboard-card: the rooms of the map came for an older map; dropped');
    await answer(1, null);
    expect(seen).toEqual({ status: 'unknown' });
    expect(said()).toContain('roborock-dashboard-card: the rooms of the map: %s none');
  });

  it('knows no rooms of an answer that is no grid', async () => {
    await show({ version: 'v1' });
    await answer(0, { ...example, cells: 'a' });
    expect(seen).toEqual({ status: 'unknown' });
    expect(said()).toContain('roborock-dashboard-card: the rooms of the map: %s not a grid');
  });

  it('keeps a refusal until the version, the vacuum or the connection changes', async () => {
    await show({ version: 'v1' });
    await act(async () => ws.calls[0].reject({ code: 'not_found' }));
    await settle();
    expect(seen).toEqual({ status: 'error', code: 'not_found' });
    await show({ version: 'v1' });
    expect(ws.calls).toHaveLength(1);
    await show({ version: 'v1', epoch: 1 });
    expect(ws.calls).toHaveLength(2);
    await show({ version: 'v1', epoch: 1, entityId: 'vacuum.other' });
    expect(ws.calls.at(-1)!.message).toEqual({ type: MAP_ROOMS, entity_id: 'vacuum.other' });
  });

  // As the integration comes up after a reload, with the version of before it still held.
  const NOT_THERE = { reject: { code: 'not_found' } };
  const reply = (index: number, data: unknown) =>
    data === NOT_THERE
      ? act(async () => {
          ws.calls[index].reject(NOT_THERE.reject);
          await Promise.resolve();
        })
      : answer(index, data);
  it.each([
    ['no rooms', null, { status: 'unknown' }],
    ['no such vacuum', NOT_THERE, { status: 'error', code: 'not_found' }],
  ])('asks once more after %s, when a later live payload still names the version', async (_, first, shown) => {
    const before = {};
    await show({ version: 'v1', live: before });
    await reply(0, first);
    await settle();
    expect(seen).toEqual(shown);
    // The payload it had already is no later one.
    await show({ version: 'v1', live: before });
    expect(ws.calls).toHaveLength(1);
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(2);
    expect(said()).toContain('roborock-dashboard-card: the rooms of the map: asked once more, the live data still names them');
    await answer(1, example);
    expect(seen.status).toBe('ready');
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(2);
  });

  it('asks again also when the push came before the answer, drawn already or in the same turn', async () => {
    await show({ version: 'v1', live: {} });
    // Drawn before the answer is there.
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(1);
    await settle(() => ws.calls[0].resolve(null));
    expect(ws.calls).toHaveLength(2);
    // The answer and the push in one turn.
    await settle(() => {
      ws.calls[1].resolve(null);
      render(<Probe version="v1" live={{}} />, target);
    });
    expect(ws.calls).toHaveLength(3);
    await settle(() => ws.calls[2].resolve(example));
    expect(seen.status).toBe('ready');
  });

  it('gets the rooms after no such vacuum, a push of before, no rooms and the push of the new map', async () => {
    await show({ version: 'v1', live: {} });
    await settle(() => ws.calls[0].reject(NOT_THERE.reject));
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(2);
    // A push while that one is out asks nothing.
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(2);
    await settle(() => ws.calls[1].resolve(null));
    expect(ws.calls).toHaveLength(3);
    await settle(() => ws.calls[2].resolve(example));
    expect(seen.status).toBe('ready');
  });

  it('asks three times at most, not at every push, until the controls or the version ask anew', async () => {
    await show({ version: 'v1', live: {} });
    await answer(0, null);
    await show({ version: 'v1', live: {} });
    await answer(1, null);
    await show({ version: 'v1', live: {} });
    await answer(2, null);
    for (let push = 0; push < 3; push += 1) {
      await show({ version: 'v1', live: {} });
    }
    expect(ws.calls).toHaveLength(3);
    // The next reload: the vacuum was away meanwhile.
    await show({ version: 'v1', on: false, live: {} });
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(4);
    await answer(3, null);
    expect(ws.calls).toHaveLength(4);
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(5);
  });

  it.each([
    ['an answer that is no grid', { ...example, cells: 'a' }],
    ['another refusal', { reject: { code: 'unknown_command' } }],
  ])('does not ask again after %s', async (_, first) => {
    await show({ version: 'v1', live: {} });
    if ('reject' in first) {
      await act(async () => ws.calls[0].reject(first.reject));
      await settle();
    } else {
      await answer(0, first);
    }
    expect(['unknown', 'error']).toContain(seen.status);
    await show({ version: 'v1', live: {} });
    expect(ws.calls).toHaveLength(1);
  });
});
