import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import recorded from '../../../tests/fixtures/websocket/live_active.json';
import type { Hass } from '../data/hass';
import type { MapDrawingPayload } from '../data/types';
import { createTranslator } from '../i18n';
import * as models from '../map/model';
import { button, fakeConnection, fakeHass, mount, settle, VACUUM } from '../testing/fake-hass';
import { payloadOf, rows } from '../testing/maps';
import { ROOM_ZONE } from '../testing/zones';
import type { DashboardData, PanelDef } from './panels';
import { newCardMemory, Shell } from './shell';

const ROOMS = commands.answers.map_rooms.example;
/** 40 x 20 cells: room 1, 10 cells of wall, room 2. */
const PLAN = rows(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]);
const LABELS = [{ id: 1, x: 0.18, y: 0.5 }, { id: 2, x: 0.8, y: 0.5 }];
const plan = (version: string, more: Partial<MapDrawingPayload> = {}) => payloadOf(PLAN, { version, labels: LABELS, ...more });
/** What the live payload says at rest, naming a drawing. */
const live = (version: string | null, rooms: string | null = 'r1', more: object = {}) => ({
  ...recorded, active: false, clean_open: false, state: 'charging', task_rooms: null, map_entity: 'image.map',
  map_drawing: version && { map: 0, version }, map_rooms_version: rooms, ...more,
});

let data: DashboardData;
/** Whether each drawing of the panel had the picture in its place. */
const fallbacks = new Set<boolean>();
/** The rooms chosen at each drawing of the panel. */
const chosen: string[] = [];
const Probe: PanelDef['component'] = (props) => {
  data = props.data;
  fallbacks.add(data.mapDrawing.fallback);
  chosen.push(`${data.controls?.rooms.chosen}`);
  return null;
};
const PANELS: PanelDef[] = (['now', 'schedule', 'photos'] as const).map((id) => ({ id, titleKey: `panel.${id}`, icon: id, component: Probe }));

/** The card with these answers to `map_drawing`, the last one again and again. */
async function show(answers: unknown[], { controls, state = 'docked', rooms = { code: 'not_found' } }: { controls?: boolean; state?: string; rooms?: object } = {}) {
  let fake = fakeConnection();
  const sent: string[] = [];
  const memory = newCardMemory();
  const callWS = <T,>(message: object) => {
    const type = (message as { type: string }).type.replace('roborock_dashboard/', '');
    sent.push(type);
    const answer = type === 'map_drawing' ? (answers.length > 1 ? answers.shift() : answers[0]) : type === 'map_rooms' ? rooms : { read: 'busy', cleaning: null };
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as T);
  };
  let hass: Hass = fakeHass({ connection: fake.connection, callWS });
  const element = (now: string) => (
    <Shell hass={hass} entityId={VACUUM} name="Robot" state={now} stateText={now} panels={PANELS} t={createTranslator('en')} memory={memory} controls={controls} />
  );
  const root = await mount(element(state));
  const asked = (type: string) => sent.filter((one) => one === type).length;
  return {
    root,
    asked,
    count: () => asked('map_drawing'),
    send: async (payload: object) => {
      await settle(() => fake.latest('live').send(payload));
      await settle();
    },
    /** Until this version is drawn. */
    drawn: (version: string) => vi.waitFor(() => expect(data.mapDrawing.model?.drawing.payload.version).toBe(version)),
    tab: (name: string) => settle(() => button(root, name)!.click()),
    reconnect: () => settle(() => fake.reconnect()),
    replace: async () => {
      fake = fakeConnection();
      hass = { ...hass, connection: fake.connection };
      await settle(() => render(element(state), root));
    },
  };
}

beforeEach(() => vi.spyOn(console, 'debug').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('the drawing of the map in the shell', () => {
  it('gives the map and its rooms, without a word to map_rooms', async () => {
    const { send, drawn, asked } = await show([plan('d1')]);
    await send(live('d1'));
    await drawn('d1');
    expect(data.mapDrawing).toMatchObject({ fallback: false, name: 'Robot' });
    expect(data.mapRooms.grid).toBe(data.mapDrawing.model!.drawing.grid);
    expect([asked('map_drawing'), asked('map_rooms')]).toEqual([1, 0]);
  });

  it('is waited for without a fallback, and none leaves the map to the picture and the rooms to map_rooms', async () => {
    const { send, asked } = await show([new Promise(() => {})]);
    await send(live('d1'));
    expect(data.mapDrawing).toMatchObject({ model: null, fallback: false });
    expect(asked('map_rooms')).toBe(0);
    const other = await show([{ code: 'none', reason: 'rotated' }]);
    await other.send(live(null));
    await vi.waitFor(() => expect(data.mapDrawing).toMatchObject({ model: null, fallback: true }));
    expect(other.asked('map_rooms')).toBe(1);
    // An integration from before it tells nothing of a drawing.
    const old = await show([plan('d1')]);
    await old.send({ ...live('d1'), map_drawing: undefined });
    expect([data.mapDrawing.fallback, old.count(), old.asked('map_rooms')]).toEqual([true, 0, 1]);
  });

  it.each([
    ['without controls', { controls: false }],
    ['in an error', { state: 'error' }],
    ['while core cannot reach the vacuum', { state: 'unavailable' }],
  ])('is asked for on Now also %s', async (_, given) => {
    const { send, drawn, count } = await show([plan('d1')], given);
    await send(live('d1'));
    await drawn('d1');
    expect(count()).toBe(1);
  });

  it('is asked for without controls on Now and Schedule, not in another tab', async () => {
    const { send, drawn, count, tab } = await show([plan('d1'), plan('d2')], { controls: false });
    await tab('Photos');
    await send(live('d1'));
    expect(count()).toBe(0);
    await tab('Schedule');
    await drawn('d1');
    await tab('Photos');
    await send(live('d2'));
    expect(count()).toBe(1);
    await tab('Now');
    await drawn('d2');
    expect(count()).toBe(2);
  });

  it('is not asked for while the card is out of sight, and once when it is back', async () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof seen) {
        seen = callback;
      }
      observe() {}
      disconnect() {}
    });
    const { send, drawn, count } = await show([plan('d1'), plan('d3')]);
    await send(live('d1'));
    expect(count()).toBe(0);
    await act(() => seen([{ isIntersecting: true }]));
    await drawn('d1');
    const { grid } = data.mapRooms;
    await act(() => seen([{ isIntersecting: false }]));
    await send(live('d2'));
    await send(live('d3'));
    // The drawing and the rooms of before stay.
    expect([count(), data.mapDrawing.model!.drawing.payload.version]).toEqual([1, 'd1']);
    expect(data.mapRooms.grid).toBe(grid);
    await act(() => seen([{ isIntersecting: true }]));
    await drawn('d3');
    expect(count()).toBe(2);
  });

  it('keeps what is chosen through another tab and a new way of the robot, not through other rooms', async () => {
    const { send, drawn, tab } = await show([plan('d1'), plan('d2'), plan('d3', { map_rooms_version: 'r2' })]);
    await send(live('d1'));
    await drawn('d1');
    const { grid } = data.mapRooms;
    await act(() => data.controls!.rooms.setZones([ROOM_ZONE]));
    await act(() => data.controls!.rooms.choose('rooms'));
    await act(() => data.controls!.rooms.toggle(2));
    const held = () => [data.controls!.rooms.chosen, data.controls!.rooms.zones];
    await tab('Photos');
    await tab('Now');
    await send(live('d2'));
    await drawn('d2');
    expect(held()).toEqual([[2], [ROOM_ZONE]]);
    expect(data.mapRooms.grid).toBe(grid);
    await send(live('d3', 'r2'));
    await drawn('d3');
    expect(held()).toEqual([[], []]);
    expect(data.mapRooms.grid).not.toBe(grid);
  });

  it('keeps the drawing on a new connection, but not what was chosen on it', async () => {
    const { send, drawn, reconnect, replace, count } = await show([plan('d1')]);
    await send(live('d1'));
    await drawn('d1');
    for (const again of [reconnect, replace]) {
      const asked = count();
      await act(() => data.controls!.rooms.choose('rooms'));
      await act(() => data.controls!.rooms.toggle(2));
      expect(data.controls!.rooms.chosen).toEqual([2]);
      await again();
      expect(data.mapDrawing).toMatchObject({ fallback: false, model: { drawing: { payload: { version: 'd1' } } } });
      await send(live('d1'));
      await vi.waitFor(() => expect(data.mapRooms.grid).not.toBeNull());
      expect([data.controls!.rooms.chosen, count()]).toEqual([[], asked + 1]);
    }
  });

  it('gives way to the picture where the integration went back to one that draws none', async () => {
    const { send, drawn } = await show([plan('d1')]);
    await send(live('d1'));
    await drawn('d1');
    await send({ ...live('d1'), map_drawing: undefined });
    expect(data.mapDrawing).toMatchObject({ model: null, fallback: true });
  });

  it('keeps the picture, its rooms and the choice while version after version fails, and shows the one that comes at last', async () => {
    const REFUSED = { code: 'none', reason: 'rotated' };
    const { send, drawn, asked } = await show([REFUSED, REFUSED, REFUSED, plan('d4')], { rooms: ROOMS });
    const now = (version: string) => live(version, ROOMS.version);
    await send(now('d1'));
    await vi.waitFor(() => expect(data.mapRooms.grid).not.toBeNull());
    await act(() => data.controls!.rooms.choose('rooms'));
    await act(() => data.controls!.rooms.toggle(1));
    fallbacks.clear();
    await send(now('d2'));
    await send(now('d3'));
    expect([...fallbacks]).toEqual([true]);
    expect([data.controls!.rooms.chosen, asked('map_drawing'), asked('map_rooms')]).toEqual([[1], 3, 1]);
    await send(now('d4'));
    await drawn('d4');
    expect(data.mapDrawing.fallback).toBe(false);
  });

  describe('after a damaged drawing', () => {
    /** Room 1 chosen on a drawing, and then an answer that cannot be unpacked. */
    const damaged = async () => {
      const card = await show([plan('d1'), plan('d2', { cells: 'x' })], { rooms: { code: 'not_found' } });
      await card.send(live('d1'));
      await card.drawn('d1');
      await act(() => data.controls!.rooms.choose('rooms'));
      await act(() => data.controls!.rooms.toggle(1));
      chosen.length = 0;
      return card;
    };

    it('keeps the choice all the way on the picture, as its rooms are the same', async () => {
      const { send, asked } = await damaged();
      await send(live('d2'));
      await vi.waitFor(() => expect(data.mapDrawing.fallback).toBe(true));
      await settle();
      expect(new Set(chosen)).toEqual(new Set(['1']));
      expect(asked('map_rooms')).toBe(0);
    });

    it.each([
      ['other rooms', live('d2', 'r2')],
      ['another map', { ...live('d2'), map_drawing: { map: 1, version: 'd2' } }],
    ])('asks for the rooms of %s, without the choice', async (_, payload) => {
      const { send, asked } = await damaged();
      await send(payload);
      await vi.waitFor(() => expect(asked('map_rooms')).toBe(1));
      expect(data.controls!.rooms.chosen).toEqual([]);
    });

    it('asks for the rooms again on a new connection, without the choice', async () => {
      const { send, asked, reconnect } = await damaged();
      await send(live('d2'));
      await vi.waitFor(() => expect(data.mapDrawing.fallback).toBe(true));
      await reconnect();
      await send(live('d2'));
      await vi.waitFor(() => expect(asked('map_rooms')).toBe(1));
      expect(data.controls!.rooms.chosen).toEqual([]);
    });
  });

  it('leaves a drawing that cannot be worked out to the picture, with its rooms, and tries the next', async () => {
    const work = vi.spyOn(models, 'modelOf').mockReturnValueOnce(null);
    work.mockImplementation((_, { payload }) => (payload.version === 'd1' ? null : ({ drawing: { payload } } as models.MapModel)));
    const { send, drawn, asked } = await show([plan('d1'), plan('d2')]);
    await send(live('d1'));
    await vi.waitFor(() => expect(data.mapDrawing.fallback).toBe(true));
    expect([data.mapDrawing.model, data.mapRooms.grid !== null, asked('map_rooms')]).toEqual([null, true, 0]);
    await send(live('d2'));
    await drawn('d2');
    expect(data.mapDrawing.fallback).toBe(false);
  });
});
