import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import type { RoomGrid } from './map-rooms';
import { CLEAN_ORDER, numbers, toggled, useCleanOrder, type CleanOrder, type OrderInput } from './order';

const { requests, answers } = commands;
const ORDERED = answers.clean_order.examples.ok;
const NONE = answers.clean_order.examples.none;

const gridAt = (version: string, map = 0): RoomGrid => ({
  payload: { map, version, width: 1, height: 1, cells: 'a', labels: [], frame: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } },
  cells: new Uint8Array(1),
});
const GRID = gridAt('208732d03d5584ab');

describe('toggled', () => {
  it('takes a numbered room out, so that the later ones move up', () => {
    expect(toggled([5, 2, 1], 2)).toEqual([5, 1]);
  });

  it('puts a room without a number at the end', () => {
    expect(toggled([5, 1], 4)).toEqual([5, 1, 4]);
  });
});

describe('numbers', () => {
  it('numbers the chosen rooms by their places among the chosen', () => {
    expect(numbers([5, 2, 1, 4], [1, 5])).toEqual(new Map([[5, 1], [1, 2]]));
  });

  it('gives a chosen room without a place no number', () => {
    expect(numbers([5, 2], [2, 7])).toEqual(new Map([[2, 1]]));
  });

  it('numbers all of them without a choice', () => {
    expect(numbers([5, 2], null)).toEqual(new Map([[5, 1], [2, 2]]));
  });
});

describe('useCleanOrder', () => {
  let shown: CleanOrder;
  const root = () => document.body.firstElementChild as HTMLElement;
  beforeEach(() => vi.spyOn(console, 'debug').mockImplementation(() => {}));
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  async function start(over: Partial<OrderInput> & { entityId?: string } = {}) {
    const ws = pendingWS();
    const hass = fakeHass({ callWS: ws.callWS });
    let input: OrderInput & { entityId: string } = {
      entityId: VACUUM, wanted: false, supported: true, grid: GRID, epoch: 0,
      allowed: true, version: GRID.payload.version, onMapChanged: vi.fn(), ...over,
    };
    function Probe(props: { input: typeof input }) {
      shown = useCleanOrder(hass, props.input.entityId, props.input);
      return <div />;
    }
    await mount(<Probe input={input} />);
    const set = async (next: Partial<typeof input> = {}) => {
      input = { ...input, ...next };
      await act(() => render(<Probe input={input} />, root()));
    };
    const answer = (data: unknown, call = ws.calls.length - 1) => settle(() => ws.calls[call].resolve(data));
    return { ws, set, answer, input: () => input };
  }

  it('reads once when Rooms comes on screen, and not on a render or a reconnect', async () => {
    const { ws, set, answer } = await start();
    expect(ws.calls).toHaveLength(0);
    await set({ wanted: true });
    expect(ws.calls.map((call) => call.message)).toEqual([requests.clean_order]);
    expect(CLEAN_ORDER).toBe(requests.clean_order.type);
    await answer(ORDERED);
    expect([shown.status, shown.segments]).toEqual(['ready', [2, 1, 3]]);
    await set();
    await set({ grid: { ...GRID } });
    // A reconnect: the grid is read again and is the same.
    await set({ epoch: 1, grid: null });
    await set({ grid: GRID });
    expect(ws.calls).toHaveLength(1);
    // What was read on the lost connection is not shown.
    expect([shown.status, shown.segments]).toEqual(['unknown', []]);
  });

  it('reads once more when the version of the rooms changes while it shows', async () => {
    const { ws, set, answer } = await start({ wanted: true });
    await answer(ORDERED);
    const next = gridAt('ffffffffffffffff');
    await set({ grid: null, version: next.payload.version });
    expect(shown.segments).toEqual([]);
    await set({ grid: next });
    expect(ws.calls).toHaveLength(2);
    expect(shown.segments).toEqual([]);
  });

  it('asks nothing without the feature or a grid, and reads as the grid comes', async () => {
    const { ws, set } = await start({ wanted: true, supported: false });
    expect(ws.calls).toHaveLength(0);
    await set({ supported: true, grid: null });
    expect(ws.calls).toHaveLength(0);
    await set({ grid: GRID });
    expect(ws.calls).toHaveLength(1);
  });

  it('tells an order with no room from one that was not read', async () => {
    const { set, answer } = await start();
    await set({ wanted: true });
    await answer(NONE);
    expect([shown.status, shown.segments]).toEqual(['ready', []]);
  });

  it.each([
    ['busy', { code: 'busy' }, 'unknown'],
    ['unavailable', answers.clean_order.examples.unavailable, 'failed'],
    ['timeout', { code: 'timeout' }, 'failed'],
    ['failed', { code: 'failed' }, 'failed'],
    ['another map', { ...ORDERED, map: 1 }, 'unknown'],
  ])('%s is never an order, and the editor does not open on it', async (_, data, status) => {
    const { ws, answer } = await start();
    let opened: Promise<boolean>;
    await act(() => {
      opened = shown.open();
    });
    await answer(data);
    expect([shown.status, shown.segments, shown.draft]).toEqual([status, [], null]);
    expect(await opened!).toBe(false);
    // The next tap asks again.
    await act(() => {
      void shown.open();
    });
    expect(ws.calls).toHaveLength(2);
  });

  it('counts a command Home Assistant rejected as failed', async () => {
    const { ws } = await start({ wanted: true });
    await settle(() => ws.calls[0].reject({ code: 'unknown_command' }));
    expect(shown.status).toBe('failed');
  });

  it('opens the editor on the order read, once, for two taps of one read', async () => {
    const { ws, answer } = await start();
    await act(() => {
      void shown.open();
      void shown.open();
    });
    expect(ws.calls).toHaveLength(1);
    expect(shown.draft).toBeNull();
    await answer(ORDERED);
    expect(shown.draft).toEqual([2, 1, 3]);
    await act(() => shown.set([3]));
    expect(shown.draft).toEqual([3]);
    await act(() => shown.cancel());
    expect(shown.draft).toBeNull();
  });

  it('reads again on a tap, also of a known order, and opens on that answer', async () => {
    const { ws, set, answer } = await start({ wanted: true });
    await answer(ORDERED);
    await set({ wanted: false });
    await act(() => {
      void shown.open();
    });
    expect([ws.calls.length, shown.draft]).toEqual([2, null]);
    await answer({ ...ORDERED, segments: [3, 2] });
    expect(shown.draft).toEqual([3, 2]);
  });

  it.each([
    ['a clean started', { allowed: false }],
    ['another vacuum', { entityId: 'vacuum.other' }],
    ['another map', { grid: gridAt(GRID.payload.version, 1) }],
  ])('does not open when %s before the answer, and says nothing', async (_, change) => {
    const { set, answer } = await start();
    let opened: Promise<boolean>;
    await act(() => {
      opened = shown.open();
    });
    await set(change);
    await answer(ORDERED, 0);
    expect(shown.draft).toBeNull();
    expect(await opened!).toBe(true);
  });

  it('does not open after the editor was not allowed for a while, though it is again', async () => {
    const { set, answer } = await start();
    await act(() => {
      void shown.open();
    });
    await set({ allowed: false });
    expect(shown.opening).toBe(false);
    await set({ allowed: true });
    await answer(ORDERED, 0);
    expect(shown.draft).toBeNull();
  });

  it.each<[string, Partial<OrderInput>]>([
    ['while the editor is not allowed', { allowed: false }],
    ['without a grid', { grid: null }],
  ])('asks nothing on a tap %s, and has nothing to say', async (_, over) => {
    const { ws } = await start(over);
    let quiet: boolean | undefined;
    await settle(async () => {
      quiet = await shown.open();
    });
    expect(quiet).toBe(true);
    expect(ws.calls).toHaveLength(0);
    expect(shown.opening).toBe(false);
    expect(shown.draft).toBeNull();
  });

  it('says that it is opening until the answer', async () => {
    const { answer } = await start();
    expect(shown.opening).toBe(false);
    await act(() => {
      void shown.open();
    });
    expect(shown.opening).toBe(true);
    await answer(ORDERED);
    expect(shown.opening).toBe(false);
  });

  it.each([
    ['another area', { place: 'now rooms' }],
    ['another panel', { place: 'history whole' }],
  ])('does not open after a change to %s, also back, and says nothing', async (_, change) => {
    const { set, answer } = await start({ place: 'now whole' });
    let opened: Promise<boolean>;
    await act(() => {
      opened = shown.open();
    });
    await set(change);
    expect(shown.opening).toBe(false);
    await set({ place: 'now whole' });
    await answer(ORDERED, 0);
    expect(shown.draft).toBeNull();
    expect(await opened!).toBe(true);
  });

  it('lets go of a tap when the version of the rooms changes, and reads again on the next', async () => {
    const { ws, set, answer } = await start();
    await act(() => {
      void shown.open();
    });
    const next = gridAt('ffffffffffffffff');
    await set({ grid: null, version: next.payload.version });
    expect(shown.opening).toBe(false);
    await set({ grid: next });
    await answer(ORDERED, 0);
    expect([shown.opening, shown.draft]).toEqual([false, null]);
    await act(() => {
      void shown.open();
    });
    expect([ws.calls.length, shown.opening]).toEqual([2, true]);
    await answer({ ...ORDERED, map_rooms_version: next.payload.version });
    expect(shown.draft).toEqual([2, 1, 3]);
  });

  it('lets go of a tap on a reconnect, also with an answer that never comes, and the old one leaves the next tap be', async () => {
    const { ws, set, answer } = await start();
    let first: Promise<boolean>;
    await act(() => {
      first = shown.open();
    });
    await set({ epoch: 1, grid: null });
    expect(shown.opening).toBe(false);
    await set({ grid: GRID });
    await act(() => {
      void shown.open();
    });
    expect([ws.calls.length, shown.opening]).toEqual([2, true]);
    await answer(ORDERED, 0);
    expect([shown.opening, shown.draft]).toEqual([true, null]);
    expect(await first!).toBe(true);
    await answer(ORDERED);
    expect([shown.opening, shown.draft]).toEqual([false, [2, 1, 3]]);
  });

  it.each([
    ['the grid is gone', { grid: null }],
    ['the grid is of another map', { grid: gridAt(GRID.payload.version, 1) }],
  ])('lets go of a tap whose read ends while %s', async (_, change) => {
    const { set, answer } = await start();
    await act(() => {
      void shown.open();
    });
    await set(change);
    await answer(ORDERED, 0);
    expect([shown.opening, shown.draft]).toEqual([false, null]);
  });

  it('does not ask again by itself when the grid was away as the answer came', async () => {
    const { ws, set, answer } = await start({ wanted: true });
    await set({ grid: null });
    await answer(ORDERED);
    await set({ grid: GRID });
    expect(ws.calls).toHaveLength(1);
  });

  it('drops an order of another version of the rooms than the grid it was asked for', async () => {
    const { answer } = await start();
    let opened: Promise<boolean>;
    await act(() => {
      opened = shown.open();
    });
    await answer({ ...ORDERED, map_rooms_version: 'ffffffffffffffff' });
    expect([shown.status, shown.segments, shown.draft, shown.opening]).toEqual(['unknown', [], null, false]);
    expect(await opened!).toBe(false);
  });

  it('a save not confirmed for rooms no longer shown leaves what is read for those shown', async () => {
    const { set, answer } = await edited();
    const next = gridAt('ffffffffffffffff');
    await set({ wanted: true, grid: next, version: next.payload.version });
    await act(() => shown.forget(call([3, 1])));
    await answer({ ...ORDERED, map_rooms_version: next.payload.version, segments: [4] });
    expect([shown.status, shown.segments]).toEqual(['ready', [4]]);
    await act(() => shown.forget(call([3, 1])));
    expect([shown.status, shown.segments]).toEqual(['ready', [4]]);
  });

  it.each([
    ['busy', { code: 'busy' }, 'ready', [2, 1, 3]],
    ['failed', { code: 'failed' }, 'failed', []],
    ['another map', { ...ORDERED, map: 1 }, 'unknown', []],
  ])('a read again that is %s leaves the known order %s', async (_, data, status, segments) => {
    const { answer } = await start({ wanted: true });
    await answer(ORDERED);
    let opened: Promise<boolean>;
    await act(() => {
      opened = shown.open();
    });
    await answer(data);
    expect([shown.status, shown.segments, shown.draft, shown.opening]).toEqual([status, segments, null, false]);
    expect(await opened!).toBe(false);
  });

  async function edited() {
    const made = await start();
    await act(() => {
      void shown.open();
    });
    await made.answer(ORDERED);
    return made;
  }

  it.each([
    ['another vacuum', { entityId: 'vacuum.other' }, 0],
    ['a clean that starts', { allowed: false }, 0],
    ['a new version of the rooms', { version: 'ffffffffffffffff', grid: null }, 1],
    ['another map', { grid: gridAt(GRID.payload.version, 1) }, 1],
  ])('drops the draft for %s', async (_, change, said) => {
    const { set, input } = await edited();
    const before = input();
    await set(change);
    expect(shown.draft).toBeNull();
    expect(before.onMapChanged).toHaveBeenCalledTimes(said);
    // It does not come back with what it was made on.
    await set(before);
    expect(shown.draft).toBeNull();
  });

  it('keeps the draft while the grid is read again', async () => {
    const { set } = await edited();
    await set({ grid: null, epoch: 1 });
    expect(shown.draft).toEqual([2, 1, 3]);
  });

  const call = (segments: number[]) => ({
    action: 'order' as const, map: 0, map_rooms_version: GRID.payload.version, segments,
  });

  it('keeps a stored order as read, and closes the editor', async () => {
    const { ws } = await edited();
    await act(() => shown.stored(call([3, 1])));
    expect([shown.status, shown.segments, shown.draft]).toEqual(['ready', [3, 1], null]);
    expect(ws.calls).toHaveLength(1);
  });

  it('a read that answers after the save does not overwrite the stored order', async () => {
    const { ws, answer } = await start({ wanted: true });
    await act(() => shown.stored(call([3, 1])));
    await answer(ORDERED);
    expect([shown.status, shown.segments]).toEqual(['ready', [3, 1]]);
    expect(ws.calls).toHaveLength(1);
  });

  it('a save answered after the rooms changed keeps the order read for the new ones', async () => {
    const { set, answer } = await edited();
    const next = gridAt('ffffffffffffffff');
    await set({ wanted: true, grid: next, version: next.payload.version });
    // Also while that read is still out.
    await act(() => shown.stored(call([3, 1])));
    await answer({ ...ORDERED, map_rooms_version: next.payload.version, segments: [4] });
    expect([shown.status, shown.segments]).toEqual(['ready', [4]]);
    await act(() => shown.stored(call([3, 1])));
    expect([shown.status, shown.segments]).toEqual(['ready', [4]]);
  });

  it.each([
    ['stored', ['ready', [3, 1]]],
    ['forget', ['unknown', []]],
  ] as const)('a save that answers while the grid is away still leaves no old numbers (%s)', async (how, expected) => {
    const { set } = await edited();
    await set({ grid: null });
    await act(() => shown[how](call([3, 1])));
    await set({ grid: GRID });
    expect([shown.status, shown.segments]).toEqual(expected);
  });

  it('takes a confirmed save where a read dropped by a reconnect had cleared the order', async () => {
    const { set, answer } = await edited();
    await act(() => {
      void shown.read();
    });
    await set({ epoch: 1 });
    await answer(ORDERED);
    expect(shown.status).toBe('unknown');
    await act(() => shown.stored(call([3, 1])));
    expect([shown.status, shown.segments]).toEqual(['ready', [3, 1]]);
  });

  it('forgets the order and the draft, and drops a read in flight', async () => {
    const { set, answer } = await edited();
    await set({ wanted: true });
    await act(() => shown.forget(call([2])));
    await answer(ORDERED);
    expect([shown.status, shown.segments, shown.draft]).toEqual(['unknown', [], null]);
  });
});

describe('useCleanOrder, read by hand', () => {
  beforeEach(() => vi.spyOn(console, 'debug').mockImplementation(() => {}));
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it.each([
    ['without the feature', { supported: false, grid: GRID, calls: 0 }],
    ['without the grid', { supported: true, grid: null, calls: 0 }],
    ['with both', { supported: true, grid: GRID, calls: 1 }],
  ])('read() asks only where an order can be: %s', async (_, { supported, grid, calls }) => {
    const ws = pendingWS();
    const hass = fakeHass({ callWS: ws.callWS });
    let order!: CleanOrder;
    function Probe() {
      order = useCleanOrder(hass, VACUUM, {
        wanted: false, supported, grid, epoch: 0, allowed: true, version: GRID.payload.version,
      });
      return <div />;
    }
    await mount(<Probe />);
    let done!: Promise<void>;
    await act(() => {
      done = order.read();
    });
    expect(ws.calls).toHaveLength(calls);
    if (calls) {
      await settle(() => ws.calls[0].resolve(ORDERED));
    }
    await done;
    expect(order.status).toBe(calls ? 'ready' : 'unknown');
  });
});
