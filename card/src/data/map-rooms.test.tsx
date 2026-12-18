import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import type { Hass } from './hass';
import {
  decodeCells,
  dimMask,
  gridOf,
  MAP_ROOMS,
  roomAt,
  roomsCall,
  roomsOf,
  useMapRooms,
  type MapRoomsState,
  type RoomGrid,
} from './map-rooms';
import type { CleaningPayload, MapRoomsPayload } from './types';

const example = commands.answers.map_rooms.example as MapRoomsPayload;
const grid = gridOf(example)!;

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
      map_rooms_version: '32b07b7266444e80',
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

  function Probe(props: { version?: string | null; on?: boolean; epoch?: number; entityId?: string }) {
    seen = useMapRooms(hass, props.entityId ?? VACUUM, props.version, props.on ?? true, props.epoch);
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
});
