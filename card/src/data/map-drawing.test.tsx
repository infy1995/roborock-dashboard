import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { drawingOf, packed, packedRoute, payloadOf } from '../testing/maps';
import type { Hass } from './hass';
import { cellOf, decodeDrawing, MAP_DRAWING, mapRoomsOf, useMapDrawing, type DrawingState } from './map-drawing';
import { gridOf } from './map-rooms';
import type { MapDrawingPayload, MapRoomsPayload, NamedDrawing } from './types';

const examples = commands.answers.map_drawing.examples as Record<string, unknown>;
const example = examples.ok as MapDrawingPayload;
/** How many of its cells have a carpet. */
const CARPET_CELLS = 60;
const PLAN = ['aab', 'a#b', 'aAb'];

describe('the drawing of an answer', () => {
  it('has the cells, the rooms, the route and its flags of the integration', async () => {
    const drawing = (await decodeDrawing(example))!;
    expect([drawing.kinds.length, drawing.rooms.length]).toEqual([60, 60]);
    // The walls around, and room 1 left of room 2.
    expect([...drawing.kinds.slice(0, 10)]).toEqual(new Array(10).fill(1));
    expect([...drawing.rooms.slice(10, 20)]).toEqual([0, 1, 1, 1, 1, 0, 2, 2, 2, 0]);
    // As tests/map_drawings.py draws it: four points in each of two rows.
    expect([...drawing.route!]).toEqual([
      10075, 5075, 10125, 5075, 10175, 5075, 10225, 5075, 10075, 5125, 10125, 5125, 10175, 5125, 10225, 5125,
    ]);
    expect([...drawing.flags!]).toEqual([0, 1, 8, 9, 10, 11, 12, 14]);
    expect(drawing.payload).toBe(example);
  });

  it('has the rooms by their floor alone, as map_rooms gives them', async () => {
    const drawing = (await decodeDrawing(payloadOf(PLAN)))!;
    expect([...drawing.rooms]).toEqual([1, 1, 2, 1, 0, 2, 1, 1, 2]);
    expect([...drawing.grid!.cells]).toEqual([1, 1, 2, 1, 0, 2, 1, 0, 2]);
    // The two commands agree on one map, cell by cell.
    const map = { ...example, version: 'v' };
    const cells = 'a11b4ac3a2b4ac3a2b5c3a2b4ac3a11';
    expect((await decodeDrawing(example))!.grid!.cells).toEqual(gridOf({ ...map, cells } as MapRoomsPayload)!.cells);
    expect(drawing.grid!.payload).toEqual({
      map: 0, version: 'r1', width: 3, height: 3, labels: [], frame: payloadOf(PLAN).frame,
    });
    expect((await decodeDrawing(payloadOf(PLAN, { map_rooms_version: null })))!.grid).toBeNull();
  });

  it('has no route, flags or limits where the map tells none', async () => {
    const held = (await decodeDrawing(examples.held as MapDrawingPayload))!;
    expect([held.route, held.flags, held.grid]).toEqual([null, null, null]);
    const bare = (await decodeDrawing(examples.bare as MapDrawingPayload))!;
    expect([bare.route!.length, bare.flags]).toEqual([16, null]);
  });

  it('goes back and far along the route', async () => {
    const points = [[25_500, 0], [25_499, 70_000], [300_000_000, 0], [3, 1], [3, 1]] as const;
    const drawing = (await decodeDrawing(payloadOf(PLAN, { route: { points: packedRoute(points), flags: null } })))!;
    expect([...drawing.route!]).toEqual(points.flat());
  });

  const route = (points: string, flags: string | null = null) => ({ route: { points, flags } });
  it.each<[string, Partial<MapDrawingPayload>]>([
    ['another size than its cells', { width: 4 }],
    ['no size', { width: 0, height: 0, cells: packed([]) }],
    ['no base64', { cells: '%%%' }],
    ['bytes that are not packed', { cells: btoa('abc') }],
    ['a cut text', { cells: payloadOf(PLAN).cells.slice(0, 12) }],
    ['a step cut in the middle', route(packed([2, 2, 130]))],
    ['a step without its other half', route(packed([2, 2, 2]))],
    ['a step that never ends', route(packed([...new Array<number>(6).fill(128), 0, 2]))],
    ['a step out of all bounds', route(packed([254, 255, 255, 255, 31, 2]))],
    ['points that go out of all bounds', route(packed([254, 255, 255, 255, 15, 2, 2, 2]))],
    ['a flag too few', route(packed([2, 2, 2, 2]), packed([1]))],
    ['a cell of the carpets too few', { carpets: { areas: null, cells: packed([1, 0, 1, 0, 0, 0, 0, 0]), cells_known: true } }],
    ['carpets that are not packed', { carpets: { areas: null, cells: btoa('abc'), cells_known: true } }],
  ])('is none with %s', async (_, more) => {
    expect(await decodeDrawing({ ...payloadOf(PLAN), ...more })).toBeNull();
  });

  it('keeps what did not change since the last one, and only that', async () => {
    const ways = [packedRoute([[1, 1], [2, 2]]), packedRoute([[1, 1], [2, 2], [3, 3]])];
    const flags = [packed([1, 1]), packed([1, 1, 1])];
    const first = (await decodeDrawing(payloadOf(PLAN, { route: { points: ways[0], flags: flags[0] } })))!;
    // Only a pin changed: another version, nothing unpacked.
    const unpacking = vi.spyOn(globalThis, 'DecompressionStream');
    const same = (await decodeDrawing(payloadOf(PLAN, { version: 'd2', route: { points: ways[0], flags: flags[0] } }), first))!;
    expect(unpacking).not.toHaveBeenCalled();
    expect(same.payload.version).toBe('d2');
    for (const part of ['kinds', 'rooms', 'route', 'flags', 'grid'] as const) {
      expect(same[part], part).toBe(first[part]);
    }
    // The route grew: the cells and the rooms are those of before.
    const grown = (await decodeDrawing(payloadOf(PLAN, { version: 'd3', route: { points: ways[1], flags: flags[1] } }), same))!;
    expect(unpacking).toHaveBeenCalledTimes(2);
    expect([grown.kinds, grown.rooms, grown.grid]).toEqual([first.kinds, first.rooms, first.grid]);
    expect(grown.kinds).toBe(first.kinds);
    expect(grown.grid).toBe(first.grid);
    expect(grown.route!.length).toBe(6);
    // The rooms got another version, or it is another map of the same plan.
    for (const more of [{ map_rooms_version: 'r2' }, { map: 1 }]) {
      const next = (await decodeDrawing(payloadOf(PLAN, more), grown))!;
      expect(next.kinds).toBe(first.kinds);
      expect(next.grid).not.toBe(first.grid);
      expect(next.grid!.payload).toMatchObject(next.payload.map === 1 ? { map: 1 } : { version: 'r2' });
    }
    // The same cells do not make up for a size that they have not.
    expect(await decodeDrawing(payloadOf(PLAN, { width: 4 }), grown)).toBeNull();
    vi.restoreAllMocks();
  });

  it('has the cells of the carpets, and none where the map tells none by its cells', async () => {
    expect([...(await decodeDrawing(example))!.carpetCells!].filter(Boolean)).toHaveLength(CARPET_CELLS);
    for (const carpets of [null, { areas: [], cells: null, cells_known: false }]) {
      expect((await decodeDrawing(payloadOf(PLAN, { carpets })))!.carpetCells).toBeNull();
    }
  });

  it('keeps the floors, the carpets, the furniture and the dirty places that are equal to the last ones', async () => {
    const box = (x: number) => [[x, 0], [x + 50, 0], [x + 50, 50], [x, 50]];
    const cells = (one: number) => packed([one, 0, 0, 0, 0, 0, 0, 0, 0]);
    // As they come over the websocket: new objects each time.
    const parts = (): Partial<MapDrawingPayload> => ({
      floors: { 1: { kind: 'wood', angle: 0 }, 2: { kind: 'tile', angle: 0 } },
      carpets: { areas: [box(0)], cells: cells(1), cells_known: true },
      furniture: [{ kind: 45, points: box(100) }],
      dirty: [{ kind: 'dry', points: box(200) }],
    });
    const first = (await decodeDrawing(payloadOf(PLAN, parts())))!;
    const unpacking = vi.spyOn(globalThis, 'DecompressionStream');
    const same = (await decodeDrawing(payloadOf(PLAN, { ...parts(), version: 'd2' }), first))!;
    expect(unpacking).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(same.payload.version).toBe('d2');
    const kept = ['floors', 'carpets', 'furniture', 'dirty'] as const;
    kept.forEach((part) => expect(same.payload[part], part).toBe(first.payload[part]));
    expect(same.carpetCells).toBe(first.carpetCells);
    // Each of them alone, as it is told now; the others stay.
    const changes: Partial<MapDrawingPayload>[] = [
      { floors: { 1: { kind: 'wood', angle: 90 } } },
      { carpets: { areas: [box(50)], cells: cells(0), cells_known: true } },
      { furniture: null },
      { dirty: [] },
    ];
    for (const [at, change] of changes.entries()) {
      const next = (await decodeDrawing(payloadOf(PLAN, { ...parts(), ...change }), same))!;
      expect(next.payload).toMatchObject(change);
      kept.forEach((part, index) => expect(next.payload[part] === first.payload[part], `${kept[at]}: ${part}`).toBe(index !== at));
      expect(next.carpetCells![0]).toBe(at === 1 ? 0 : 1);
    }
  });
});

describe('the place of a point', () => {
  it('is in cells from the top left, one row under where the picture of core has it', () => {
    const { x, y } = example.dock!;
    // The dock stands one cell right of the grid's edge and four above its lowest row.
    expect(cellOf(example, x, y)).toEqual([1, 2]);
    // Back through the frame, in fractions of the picture.
    const { a, c, e, f } = example.frame;
    expect([((x - c) / a) * example.width, ((y - f) / e) * example.height]).toEqual([1, 1]);
    // The middle of a cell of the integration's map is the middle of that cell here.
    expect(cellOf(example, 10_325, 5_025)).toEqual([6.5, 5.5]);
  });
});

describe('the rooms by the drawing', () => {
  const drawing = drawingOf(PLAN);
  it('are ready for the live version, also of a drawing that is off or waits', () => {
    const states: DrawingState[] = [{ status: 'ready', drawing }, { status: 'off', last: drawing }, { status: 'waiting', last: drawing }];
    for (const state of states) {
      expect(mapRoomsOf(state, 'r1')).toEqual({ status: 'ready', grid: drawing.grid });
      expect(mapRoomsOf(state, 'r2')).toEqual({ status: 'loading' });
      expect(mapRoomsOf(state, null)).toEqual({ status: 'none' });
    }
  });
  it('are being read without a drawing or its rooms, and asked for elsewhere where none can come', () => {
    expect(mapRoomsOf({ status: 'waiting', last: null }, 'r1')).toEqual({ status: 'loading' });
    expect(mapRoomsOf({ status: 'ready', drawing: { ...drawing, grid: null } }, 'r1')).toEqual({ status: 'loading' });
    expect(mapRoomsOf({ status: 'none', reason: 'rotated' }, 'r1')).toBeNull();
  });
});

describe('useMapDrawing', () => {
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let seen: DrawingState;
  let debug: ReturnType<typeof vi.spyOn>;
  let target: HTMLElement;

  interface Props {
    named?: NamedDrawing | null;
    on?: boolean;
    epoch?: number;
    entityId?: string;
    live?: object | null;
  }
  const LIVE = {};
  function Probe({ named, on = true, epoch = 0, entityId = VACUUM, live = LIVE }: Props) {
    seen = useMapDrawing(hass, entityId, named, on, epoch, live);
    return null;
  }
  const show = async (props: Props) => {
    if (target) {
      await act(() => render(<Probe {...props} />, target));
    } else {
      target = await mount(<Probe {...props} />);
    }
  };
  const v = (version: string, map = 0): NamedDrawing => ({ version, map });
  /** How many streams are being read. */
  let reading: number;
  const { arrayBuffer } = Response.prototype;
  /** Waits until all that came is unpacked: what follows a stream begins in the same turn of the loop as that ends. */
  const unpacked = async () => {
    do {
      await settle();
    } while (reading > 0);
  };
  const answer = async (index: number, data: unknown) => {
    ws.calls[index].resolve(data);
    await unpacked();
  };
  const refuse = async (index: number, error: unknown) => {
    ws.calls[index].reject(error);
    await settle();
  };
  const plan = (version: string, more: Partial<MapDrawingPayload> = {}) => payloadOf(PLAN, { version, ...more });
  const none = (reason: string) => ({ code: 'none', reason });
  const last = () => (seen.status === 'ready' ? seen.drawing : seen.status === 'none' ? null : seen.last)?.payload.version ?? null;
  const said = () => debug.mock.calls.map((call: unknown[]) => call.join(' '));

  beforeEach(() => {
    reading = 0;
    vi.spyOn(Response.prototype, 'arrayBuffer').mockImplementation(async function (this: Response) {
      reading += 1;
      try {
        return await arrayBuffer.call(this);
      } finally {
        reading -= 1;
      }
    });
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    target = undefined as unknown as HTMLElement;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('asks nothing of an older integration, and says so at once', async () => {
    await show({});
    expect(seen).toEqual({ status: 'none', reason: 'not_offered' });
    expect(ws.calls).toHaveLength(0);
    // Before the first live payload nothing is known yet.
    await show({ live: null });
    expect(seen).toEqual({ status: 'waiting', last: null });
    expect(ws.calls).toHaveLength(0);
  });

  it('asks nothing in a browser that cannot unpack an answer', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    await show({ named: v('d1') });
    expect(seen).toEqual({ status: 'none', reason: 'old_browser' });
    expect(ws.calls).toHaveLength(0);
  });

  it('asks nothing in a browser without `:has()`, which the names on the drawing need', async () => {
    const supports = vi.fn(() => false);
    vi.stubGlobal('CSS', { supports });
    await show({ named: v('d1') });
    expect(seen).toEqual({ status: 'none', reason: 'old_browser' });
    expect(ws.calls).toHaveLength(0);
    expect(supports).toHaveBeenCalledWith('selector(:has(*))');
    supports.mockReturnValue(true);
    await show({ named: v('d1'), live: {} });
    expect(ws.calls).toHaveLength(1);
  });

  it('asks once for a version, and keeps the last drawing until the next one is there', async () => {
    await show({ named: v('d1') });
    expect(seen).toEqual({ status: 'waiting', last: null });
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: MAP_DRAWING, entity_id: VACUUM }]);
    expect(MAP_DRAWING).toBe(commands.requests.map_drawing.type);
    await answer(0, plan('d1'));
    expect([seen.status, last()]).toEqual(['ready', 'd1']);
    expect(said()).toContain('roborock-dashboard-card: the drawing of the map: %s cells, %s points 9 0');
    await show({ named: v('d1'), live: {} });
    expect(ws.calls).toHaveLength(1);
    await show({ named: v('d2') });
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    await answer(1, plan('d2'));
    expect([seen.status, last()]).toEqual(['ready', 'd2']);
  });

  it('unpacks a version once, also when it is told again', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    const drawing = (seen as { drawing: unknown }).drawing;
    const unpacking = vi.spyOn(globalThis, 'DecompressionStream');
    await show({ named: v('d1'), epoch: 1 });
    await answer(1, plan('d1'));
    expect((seen as { drawing: unknown }).drawing).toBe(drawing);
    expect(unpacking).not.toHaveBeenCalled();
  });

  it('keeps the last drawing while the live payload names none, until the answer says why', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: null });
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    expect(ws.calls).toHaveLength(2);
    await answer(1, none('no_map'));
    expect(seen).toEqual({ status: 'none', reason: 'no_map' });
    // The one it still holds is named again: nothing to ask.
    await show({ named: v('d1') });
    expect([seen.status, last()]).toEqual(['ready', 'd1']);
    expect(ws.calls).toHaveLength(2);
  });

  it('asks again when the live payload names none once more, and does not take the answer of before', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: null });
    await answer(1, none('no_map'));
    await show({ named: v('d1') });
    await show({ named: null });
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd1', 3]);
    await answer(2, none('rotated'));
    expect(seen).toEqual({ status: 'none', reason: 'rotated' });
  });

  it.each(['rotated', 'no_grid', 'unreadable', 'no_map'])('says %s at once, until a drawing comes, also once the live payload names one', async (reason) => {
    await show({ named: null });
    expect(ws.calls).toHaveLength(1);
    await answer(0, none(reason));
    expect(seen).toEqual({ status: 'none', reason });
    for (let push = 0; push < 3; push += 1) {
      await show({ named: null, live: {} });
    }
    expect(ws.calls).toHaveLength(1);
    await show({ named: v('d1') });
    expect(seen).toEqual({ status: 'none', reason });
    expect(ws.calls).toHaveLength(2);
    await answer(1, plan('d1'));
    expect(seen.status).toBe('ready');
  });

  it('takes a map also where the live payload named none yet', async () => {
    await show({ named: null });
    await answer(0, plan('d1'));
    expect([seen.status, last()]).toEqual(['ready', 'd1']);
  });

  it('asks again when the live payload names none after a map that came without a name', async () => {
    await show({ named: null });
    await answer(0, plan('d1'));
    await show({ named: v('d1') });
    expect([seen.status, ws.calls.length]).toEqual(['ready', 1]);
    await show({ named: null });
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd1', 2]);
  });

  // As the integration comes up after a reload, with the version of before it still named.
  it.each([
    ['no such vacuum', (index: number) => refuse(index, { code: 'not_found' }), 'not_found'],
    ['no map', (index: number) => answer(index, none('no_map')), 'no_map'],
  ])('asks three times in all after %s, each time with a later live payload', async (_, reply, reason) => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: v('d2') });
    await reply(1);
    // The same payload is no later one.
    await show({ named: v('d2') });
    expect(ws.calls).toHaveLength(2);
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    await show({ named: v('d2'), live: {} });
    expect(ws.calls).toHaveLength(3);
    // Not before that one is answered.
    await show({ named: v('d2'), live: {} });
    expect(ws.calls).toHaveLength(3);
    await reply(2);
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    expect(ws.calls).toHaveLength(4);
    await reply(3);
    expect(seen).toMatchObject({ status: 'none', reason });
    await show({ named: v('d2'), live: {} });
    expect(ws.calls).toHaveLength(4);
  });

  it('gives a vacuum that rests its picture after the first answer, and the drawing when it comes after all', async () => {
    await show({ named: v('d1') });
    await refuse(0, { code: 'not_found' });
    expect(seen).toMatchObject({ status: 'none', reason: 'not_found' });
    await show({ named: v('d1'), live: {} });
    // The picture stays while it is asked again.
    expect(seen).toMatchObject({ status: 'none', reason: 'not_found' });
    await answer(1, plan('d1'));
    expect(last()).toBe('d1');
  });

  it.each([
    ['an integration without the command', { code: 'unknown_command' }, 'unknown_command'],
    ['another refusal', { code: 'unauthorized' }, 'unauthorized'],
  ])('does not ask %s again', async (_, error, reason) => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: v('d2') });
    await refuse(1, error);
    expect(seen).toMatchObject({ status: 'none', reason });
    await show({ named: v('d2'), live: {} });
    expect(ws.calls).toHaveLength(2);
  });

  it('does not ask again for a damaged answer', async () => {
    await show({ named: v('d1') });
    await answer(0, { ...plan('d1'), cells: 'x' });
    expect(seen).toEqual({ status: 'none', reason: 'damaged' });
    await show({ named: v('d1'), live: {} });
    expect(ws.calls).toHaveLength(1);
  });

  it.each([['nothing', null], ['something else', {}]])('says damaged for an answer that is %s', async (_, data) => {
    await show({ named: v('d1') });
    await answer(0, data);
    expect(seen).toEqual({ status: 'none', reason: 'damaged' });
    await show({ named: v('d1'), live: {} });
    expect(ws.calls).toHaveLength(1);
  });

  it('asks one at a time, and after it once for what is named by then', async () => {
    for (let version = 1; version <= 30; version += 1) {
      await show({ named: v(`d${version}`) });
    }
    expect(ws.calls).toHaveLength(1);
    await answer(0, plan('d1'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd1', 2]);
    await answer(1, plan('d30'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['ready', 'd30', 2]);
  });

  it('asks no more after an answer that is what is named by then, nor while it is off or gone', async () => {
    await show({ named: v('d1') });
    await show({ named: v('d2') });
    await answer(0, plan('d2'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['ready', 'd2', 1]);
    await show({ named: v('d3') });
    await show({ named: v('d4'), on: false });
    await answer(1, plan('d3'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['off', 'd3', 2]);
    await show({ named: v('d4') });
    expect(ws.calls).toHaveLength(3);
    await show({ named: v('d5') });
    await act(() => render(null, target));
    await answer(2, plan('d4'));
    expect(ws.calls).toHaveLength(3);
  });

  it('goes on after a refusal for a version that is not named any more', async () => {
    await show({ named: v('d1') });
    await show({ named: v('d2') });
    await refuse(0, { code: 'unauthorized' });
    expect([seen.status, ws.calls.length]).toEqual(['waiting', 2]);
    await answer(1, plan('d2'));
    expect([seen.status, last()]).toEqual(['ready', 'd2']);
  });

  it('does not wait on the next connection for what the last one was asked, whose answer counts as of then', async () => {
    await show({ named: v('d1') });
    await show({ named: v('d1'), epoch: 1 });
    expect(ws.calls).toHaveLength(2);
    await answer(0, plan('d1'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd1', 2]);
    expect(mapRoomsOf(seen, 'r1')).toEqual({ status: 'loading' });
    // The one of this connection is still to come: no other goes before it.
    await show({ named: v('d2'), epoch: 1 });
    expect(ws.calls).toHaveLength(2);
    await answer(1, plan('d2'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['ready', 'd2', 2]);
  });

  it('waits on a lost connection, and asks on the next one', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: v('d2') });
    await refuse(1, 3);
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    await show({ named: v('d2'), live: {} });
    expect(ws.calls).toHaveLength(2);
    await show({ named: v('d2'), epoch: 1 });
    expect(ws.calls).toHaveLength(3);
    // The plan stays on screen, but its rooms are not to be chosen from until the new connection told them.
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    expect(mapRoomsOf(seen, 'r1')).toEqual({ status: 'loading' });
    const drawing = (seen as { last: unknown }).last;
    await show({ named: v('d2'), epoch: 1, live: {} });
    expect((seen as { last: unknown }).last).toBe(drawing);
    await answer(2, plan('d2'));
    expect(mapRoomsOf(seen, 'r1')).toMatchObject({ status: 'ready' });
    await show({ named: v('d3'), epoch: 1 });
    expect(mapRoomsOf(seen, 'r1')).toMatchObject({ status: 'ready' });
    await show({ named: v('d2'), epoch: 2 });
    expect([seen.status, last()]).toEqual(['waiting', 'd2']);
  });

  it('uses an answer for an older version until a newer one came, then drops it', async () => {
    // Of earlier connections, as there is one at a time on each.
    await show({ named: v('d1') });
    await show({ named: v('d2'), epoch: 1 });
    await show({ named: v('d3'), epoch: 2 });
    await answer(0, plan('d1'));
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
    await answer(2, plan('d3'));
    await answer(1, plan('d2'));
    expect([seen.status, last()]).toEqual(['ready', 'd3']);
    expect(said()).toContain('roborock-dashboard-card: the drawing of the map: an older one came late; dropped');
  });

  it('takes no word of none for an older version', async () => {
    await show({ named: null });
    await show({ named: v('d2') });
    await answer(0, none('rotated'));
    expect(seen).toEqual({ status: 'waiting', last: null });
    await answer(1, plan('d2'));
    expect(last()).toBe('d2');
  });

  it('asks again where a late answer took the place of the named version', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: v('d2') });
    await show({ named: v('d1') });
    expect([seen.status, ws.calls.length]).toEqual(['ready', 2]);
    await answer(1, plan('d2'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd2', 3]);
  });

  it('shows an answer newer than the live payload, which needs no request once it is named', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d2', { map: 1 }));
    expect([seen.status, last()]).toEqual(['ready', 'd2']);
    await show({ named: v('d2', 1), live: {} });
    expect([seen.status, last(), ws.calls.length]).toEqual(['ready', 'd2', 1]);
  });

  it('never shows the last drawing of another vacuum or another map', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: v('d2', 1) });
    expect(seen).toEqual({ status: 'waiting', last: null });
    await show({ named: v('x1'), entityId: 'vacuum.other' });
    expect(seen).toEqual({ status: 'waiting', last: null });
    expect(ws.calls.at(-1)!.message.entity_id).toBe('vacuum.other');
    // An answer for the first one is not for this one.
    await answer(1, plan('d2', { map: 1 }));
    expect(seen).toEqual({ status: 'waiting', last: null });
    // Back at the first one, which holds its own.
    await show({ named: v('d2', 1) });
    expect([seen.status, last(), ws.calls.length]).toEqual(['ready', 'd2', 3]);
  });

  it('asks nothing while it is off, keeps the drawing and its rooms, and asks once when it is on again', async () => {
    await show({ named: v('d1'), on: false });
    expect(seen).toEqual({ status: 'off', last: null });
    expect(ws.calls).toHaveLength(0);
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    const rooms = mapRoomsOf(seen, 'r1');
    await show({ named: v('d1'), on: false });
    expect([seen.status, last()]).toEqual(['off', 'd1']);
    expect(mapRoomsOf(seen, 'r1')).toEqual(rooms);
    await show({ named: v('d2'), on: false });
    await show({ named: v('d3'), on: false });
    expect(ws.calls).toHaveLength(1);
    await show({ named: v('d3') });
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd1', 2]);
    // Off and on again while it is asked.
    await show({ named: v('d3'), on: false });
    await show({ named: v('d3') });
    expect(ws.calls).toHaveLength(2);
    await answer(1, plan('d3'));
    expect([seen.status, last()]).toEqual(['ready', 'd3']);
  });

  it('still says that there is none while it is off, so that the fallback keeps its rooms', async () => {
    await show({ named: null });
    await answer(0, none('rotated'));
    await show({ named: null, on: false });
    expect(seen).toMatchObject({ status: 'none', reason: 'rotated' });
  });

  it('says so while it is off also where it still holds a drawing, but not once that one is named again', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: null });
    // Not before the answer.
    await show({ named: null, on: false });
    expect([seen.status, last()]).toEqual(['off', 'd1']);
    await answer(1, none('rotated'));
    expect(seen).toMatchObject({ status: 'none', reason: 'rotated' });
    expect(mapRoomsOf(seen, 'r1')).toBeNull();
    await show({ named: v('d1'), on: false });
    expect([seen.status, last()]).toEqual(['off', 'd1']);
  });

  it('stays without one through versions that fail, each asked for once, until a drawing comes', async () => {
    await show({ named: v('d1') });
    await answer(0, none('rotated'));
    for (const [index, version] of ['d2', 'd3'].entries()) {
      await show({ named: v(version) });
      expect(seen).toMatchObject({ status: 'none', reason: 'rotated' });
      expect(ws.calls).toHaveLength(index + 2);
      await answer(index + 1, none('rotated'));
      expect(seen.status).toBe('none');
    }
    await show({ named: v('d4') });
    await answer(3, plan('d4'));
    expect([seen.status, last()]).toEqual(['ready', 'd4']);
    // Then a version is waited for with that one, as ever.
    await show({ named: v('d5') });
    expect([seen.status, last()]).toEqual(['waiting', 'd4']);
  });

  it('ends with a drawing also where a newer version is named by the time it comes', async () => {
    await show({ named: v('d1') });
    await answer(0, none('rotated'));
    await show({ named: v('d2') });
    await show({ named: v('d3') });
    await answer(1, plan('d2'));
    expect([seen.status, last(), ws.calls.length]).toEqual(['waiting', 'd2', 3]);
  });

  it('does not alternate between an old drawing and none, and waits anew on another connection', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    for (const index of [1, 2, 3]) {
      await show({ named: v('d2'), live: {} });
      expect([seen.status, last()]).toEqual(['waiting', 'd1']);
      await answer(index, none('rotated'));
    }
    expect(seen).toMatchObject({ status: 'none', reason: 'rotated' });
    await show({ named: v('d3') });
    expect(seen).toMatchObject({ status: 'none', reason: 'rotated' });
    // One that may come with a later payload does not bring the last drawing back meanwhile either.
    await refuse(4, { code: 'not_found' });
    expect(seen.status).toBe('none');
    await show({ named: v('d3'), on: false });
    expect(seen.status).toBe('none');
    await show({ named: v('d3'), epoch: 1 });
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
  });

  it('forgets the refusal once the drawing that it holds is the named one again', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    await show({ named: null });
    await answer(1, none('no_map'));
    await show({ named: v('d1') });
    expect(seen.status).toBe('ready');
    await show({ named: v('d2') });
    expect([seen.status, last()]).toEqual(['waiting', 'd1']);
  });

  it('gives the same rooms while the route grows, and none of a version that is not the live one', async () => {
    await show({ named: v('d1') });
    await answer(0, plan('d1'));
    const rooms = mapRoomsOf(seen, 'r1');
    await show({ named: v('d2') });
    expect(mapRoomsOf(seen, 'r1')).toEqual(rooms);
    await answer(1, plan('d2', { route: { points: packedRoute([[1, 1]]), flags: null } }));
    expect((mapRoomsOf(seen, 'r1') as { grid: unknown }).grid).toBe((rooms as { grid: unknown }).grid);
    expect(mapRoomsOf(seen, 'r2')).toEqual({ status: 'loading' });
  });

  it('unpacks nothing twice when an answer comes while the one before it is unpacked', async () => {
    await show({ named: v('d1') });
    await show({ named: v('d2'), epoch: 1 });
    const unpacking = vi.spyOn(globalThis, 'DecompressionStream');
    await act(async () => {
      ws.calls[0].resolve(plan('d1'));
      for (let turn = 0; turn < 4; turn += 1) {
        await Promise.resolve();
      }
      ws.calls[1].resolve(plan('d2'));
    });
    await unpacked();
    expect([seen.status, last()]).toEqual(['ready', 'd2']);
    expect(unpacking).toHaveBeenCalledTimes(1);
  });
});

describe('two cards of one vacuum', () => {
  it('ask once each', async () => {
    const ws = pendingWS();
    const hass = fakeHass({ callWS: ws.callWS });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const Card = () => {
      useMapDrawing(hass, VACUUM, { version: 'd1', map: 0 }, true, 0, null);
      return null;
    };
    await mount(<Card />);
    await mount(<Card />);
    expect(ws.calls).toHaveLength(2);
    vi.restoreAllMocks();
  });
});
