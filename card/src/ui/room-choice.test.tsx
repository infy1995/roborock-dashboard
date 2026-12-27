import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { gridOf, roomOutline, roomsCall, type MapRoomsState } from '../data/map-rooms';
import type { CleaningPayload, MapRoomsPayload } from '../data/types';
import type { RoomAge } from '../format/room-age';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { mount, texts } from '../testing/fake-hass';
import { EMPTY_ZONE, HOUSE, houseGrid, ROOM_ZONE, THIN_ZONE } from '../testing/zones';
import { nextModel, type MapModel } from '../map/model';
import { drawingOf, rows } from '../testing/maps';
import type { Area, OverlayPlace } from './map-picture';
import type { CleanTarget } from '../data/controls';
import {
  choiceTarget,
  asideNames,
  clearOfPins,
  nameWidths,
  wholeNames,
  RoomLayer,
  roomsLabel,
  RoomTabs,
  RoomTint,
  AGE_COLOURS,
  AGE_COVER,
  AGED_TEXT,
  AGED_TEXT_NARROW,
  nameBoxes,
  NO_AGE_COLOURS,
  tapRoom,
  TaskRoomLayer,
  STARTING_MS,
  useRoomChoice,
  useStartingRooms,
  type CleanSight,
  type RoomChoice,
  type StartingRooms,
} from './room-choice';

const t = createTranslator('en');
const example = commands.answers.map_rooms.example as MapRoomsPayload;
const ready = (payload: MapRoomsPayload = example): MapRoomsState => ({ status: 'ready', grid: gridOf(payload)! });
const NAMES = { '1': 'Bedroom', '2': 'Living room' };

const place = (more: Partial<OverlayPlace> = {}): OverlayPlace => ({
  natural: { width: 800, height: 600 },
  shown: { width: 400, height: 300 },
  whole: { width: 400, height: 300 },
  scale: 1,
  settled: 1,
  view: { x0: -0.1, y0: -0.1, x1: 1.1, y1: 1.1 },
  wholeView: { x0: -0.1, y0: -0.1, x1: 1.1, y1: 1.1 },
  seen: () => true,
  taken: [],
  frame: document.body,
  ...more,
});

let choice: RoomChoice;
let target: HTMLElement;
/** What Clean would send, as each drawing has it. */
let drawn: CleanTarget[] = [];

/**
 * The choice of one card: What to clean above the map's rooms, as Now draws
 * them. `version` is the live payload's `map_rooms_version`, by default the
 * one of the rooms given.
 */
function Probe({
  rooms,
  version = rooms.status === 'ready' ? rooms.grid.payload.version : example.version,
  disabled = false,
  at = place(),
  always = false,
  pins = [],
  lit,
  names = NAMES,
}: {
  rooms: MapRoomsState;
  version?: string;
  disabled?: boolean;
  at?: OverlayPlace;
  /** Draw the names in Whole home too, read only (as Now does with the rooms known). */
  always?: boolean;
  pins?: { x: number; y: number }[];
  lit?: number[];
  names?: Record<string, string>;
}) {
  choice = useRoomChoice(rooms, names, version);
  drawn.push(choiceTarget(choice, null));
  return (
    <>
      <RoomTabs choice={choice} disabled={disabled} t={t} />
      {(always || choice.area === 'rooms') && (
        <RoomLayer
          choice={choice}
          place={at}
          disabled={disabled}
          mode={choice.area === 'rooms' ? 'choose' : 'read'}
          pins={pins}
          lit={lit}
          t={t}
        />
      )}
    </>
  );
}

const show = async (props: Parameters<typeof Probe>[0]) => {
  if (target?.isConnected) {
    await act(() => render(<Probe {...props} />, target));
  } else {
    target = await mount(<Probe {...props} />);
  }
  return target;
};
const tab = (area: string) => target.querySelector<HTMLButtonElement>(`.clean-tab[data-area="${area}"]`)!;
const room = (id: number) => target.querySelector<HTMLButtonElement>(`.map-room[data-room="${id}"]`)!;
const click = (element: HTMLElement) => act(() => element.click());
/** Another version of the rooms of the same map. */
const RENEWED = ready({ ...example, version: 'v2' });
const said = () => vi.mocked(console.debug).mock.calls.map((call: unknown[]) => call.join(' '));

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  drawn = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('What to clean', () => {
  it('starts with the whole home, and Clean says so itself', async () => {
    await show({ rooms: ready() });
    expect(tab('whole').getAttribute('aria-checked')).toBe('true');
    expect(tab('rooms').getAttribute('aria-checked')).toBe('false');
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms', 'Zones']);
    expect(target.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('What to clean');
    expect(target.querySelector('.map-room')).toBeNull();
    expect(roomsLabel(choice, t)).toBeNull();
    expect(choiceTarget(choice, null)).toEqual({ action: 'whole_home' });
    // One stop for the group: the chosen one.
    expect([tab('whole').tabIndex, tab('rooms').tabIndex]).toEqual([0, -1]);
  });

  it('dims Rooms with a line while the rooms of the map are not known', async () => {
    for (const rooms of [{ status: 'none' }, { status: 'unknown' }, { status: 'error', code: 'x' }] as const) {
      await show({ rooms });
      expect(tab('rooms').getAttribute('aria-disabled')).toBe('true');
      expect(tab('whole').hasAttribute('aria-disabled')).toBe(false);
      expect(texts(target, '.clean-choice-line')).toEqual(['The rooms of the map are not known yet.']);
      await click(tab('rooms'));
      expect(choice.area).toBe('whole');
    }
    await show({ rooms: ready() });
    expect(target.querySelector('.clean-choice-line')).toBeNull();
  });

  it('chooses Rooms: the names stand on the map, none dimmed, and Clean asks for rooms', async () => {
    await show({ rooms: ready() });
    await click(tab('rooms'));
    expect(choice.area).toBe('rooms');
    expect(tab('rooms').getAttribute('aria-checked')).toBe('true');
    expect(texts(target, '.map-room')).toEqual(['Bedroom', 'Living room', 'Room 3']);
    expect(target.querySelectorAll('.map-room.dim, .map-room.chosen')).toHaveLength(0);
    expect(roomsLabel(choice, t)).toBe('Choose rooms');
    expect(choiceTarget(choice, null)).toBe('none');
    expect(said()).toContain('roborock-dashboard-card: what to clean: %s rooms');
    // Choosing it again changes nothing.
    await click(tab('rooms'));
    expect(said().filter((line) => line.includes('what to clean'))).toHaveLength(1);
  });

  it('goes to Rooms with exactly the rooms given, and to nothing without a grid', async () => {
    await show({ rooms: { status: 'unknown' } });
    await act(() => choice.select([1]));
    expect([choice.area, choice.chosen]).toEqual(['whole', []]);
    await show({ rooms: ready() });
    await act(() => choice.toggle(2));
    await act(() => choice.setZones([ROOM_ZONE]));
    await act(() => choice.select([3, 1]));
    expect([choice.area, choice.chosen]).toEqual(['rooms', [3, 1]]);
    // The drawn zones stay for whoever goes back to them.
    expect(choice.zones).toEqual([ROOM_ZONE]);
    expect(said()).toContain('roborock-dashboard-card: what to clean: rooms, %s chosen at once 2');
  });

  it('takes no room and no zone that was chosen on the rooms of before', async () => {
    await show({ rooms: ready() });
    const { toggle, select, setZones } = choice;
    await show({ rooms: RENEWED });
    await act(() => toggle(1));
    await act(() => setZones([ROOM_ZONE]));
    await act(() => select([1]));
    expect([choice.area, choice.chosen, choice.zones]).toEqual(['whole', [], []]);
    await act(() => choice.toggle(1));
    expect(choice.chosen).toEqual([1]);
  });

  it('moves between the two with the arrow keys, and not to one that cannot be chosen', async () => {
    await show({ rooms: ready() });
    const group = target.querySelector<HTMLElement>('[role="radiogroup"]')!;
    const key = (name: string) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      act(() => void group.dispatchEvent(event));
      return event.defaultPrevented;
    };
    tab('whole').focus();
    expect(key('ArrowRight')).toBe(true);
    await act(() => {});
    expect(choice.area).toBe('rooms');
    expect(document.activeElement).toBe(tab('rooms'));
    key('ArrowUp');
    await act(() => {});
    expect(choice.area).toBe('whole');
    expect(document.activeElement).toBe(tab('whole'));
    key('ArrowDown');
    await act(() => {});
    key('ArrowLeft');
    await act(() => {});
    expect(choice.area).toBe('whole');
    expect(key('Enter')).toBe(false);
    await show({ rooms: { status: 'unknown' } });
    expect(key('ArrowRight')).toBe(true);
    await act(() => {});
    expect(choice.area).toBe('whole');
  });

  it('takes no choice while the settings wait', async () => {
    await show({ rooms: ready(), disabled: true });
    expect([tab('whole'), tab('rooms')].map((one) => one.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    await click(tab('rooms'));
    expect(choice.area).toBe('whole');
  });
});

describe('the zones in What to clean', () => {
  const house = (more: Partial<MapRoomsPayload> = {}) => ready({ ...HOUSE, ...more });
  const inZones = async () => {
    await show({ rooms: house() });
    await click(tab('zones'));
  };

  it('offers Zones only where the grid has a frame to place a zone by: no frame no Zones', async () => {
    const plain: Partial<MapRoomsPayload> = { ...HOUSE };
    delete plain.frame;
    for (const rooms of [ready(plain as MapRoomsPayload), house({ frame: { ...HOUSE.frame!, a: 0, b: 0 } }), { status: 'unknown' } as const]) {
      await show({ rooms });
      expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms']);
      expect(choice.frame).toBeNull();
    }
    await show({ rooms: house() });
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms', 'Zones']);
  });

  it('chooses Zones: Clean asks for a zone, then cleans the zones drawn, sent through the frame', async () => {
    await inZones();
    expect(choice.area).toBe('zones');
    expect(tab('zones').getAttribute('aria-checked')).toBe('true');
    expect(roomsLabel(choice, t)).toBe('Draw a zone');
    expect(choiceTarget(choice, null)).toBe('none');
    await act(() => choice.setZones([ROOM_ZONE, [0.5, 0.6, 0.75, 0.9]]));
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms', 'Zones (2)']);
    expect(roomsLabel(choice, t)).toBe('Clean: 2 zones');
    const cleaning = {
      mode: 'vacuum',
      modes: ['vacuum'],
      settings: [{ key: 'passes', current: 2, options: [1, 2] }],
      passes_stored: true,
      editable: true,
      rooms_take_passes: true,
    } satisfies CleaningPayload;
    expect(choiceTarget(choice, cleaning)).toEqual({
      action: 'zones',
      map: 0,
      map_rooms_version: 'v1',
      zones: [ROOM_ZONE, [0.5, 0.6, 0.75, 0.9]],
      repeat: 2,
    });
    // The rooms chosen before stay theirs.
    await click(tab('rooms'));
    expect(choice.chosen).toEqual([]);
    expect(choiceTarget(choice, null)).toBe('none');
  });

  it('starts zones in Customize with their settings, also while those of the rooms are not known', async () => {
    await inZones();
    const settings = { mode: 'mop', fan: 105, water: 203, route: 300, passes: 2 };
    const custom = { version: null, zones: settings, order: [] };
    expect(choiceTarget(choice, null, custom)).toBe('none');
    await act(() => choice.setZones([ROOM_ZONE]));
    expect(choiceTarget(choice, null, custom)).toEqual({
      action: 'custom_zones', map: 0, map_rooms_version: 'v1', zones: [ROOM_ZONE], settings,
    });
    expect(choiceTarget(choice, null, { ...custom, zones: null })).toBe('none');
    await click(tab('whole'));
    expect(choiceTarget(choice, null, { ...custom, zones: null })).toEqual({ action: 'whole_home' });
  });

  it('disables Clean for a zone the integration would refuse, and says why', async () => {
    await inZones();
    await act(() => choice.setZones([ROOM_ZONE, THIN_ZONE]));
    expect(choiceTarget(choice, null)).toBe('none');
    expect(roomsLabel(choice, t)).toBe('A zone is too small');
    await act(() => choice.setZones([EMPTY_ZONE]));
    expect(choiceTarget(choice, null)).toBe('none');
    expect(roomsLabel(choice, t)).toBe('A zone covers no room');
  });

  it('keeps the rooms and the zones side by side on one grid', async () => {
    await show({ rooms: house() });
    await click(tab('rooms'));
    await act(() => void tapRoom(choice, 0.25, 0.25));
    await click(tab('zones'));
    await act(() => choice.setZones([ROOM_ZONE]));
    expect(choice.chosen).toEqual([1]);
    await act(() => choice.setZones([]));
    expect(choice.zones).toEqual([]);
    expect(choice.chosen).toEqual([1]);
  });

  it('clears the zones on another map, a new version of the grid and a reconnect, and stays in Zones', async () => {
    for (const next of [house({ map: 1 }), house({ version: 'v2' }), { status: 'loading' } as const]) {
      await inZones();
      await act(() => choice.setZones([ROOM_ZONE]));
      expect(drawn.at(-1)).toMatchObject({ action: 'zones' });
      // None of the old zones is what Clean sends, also in the first drawing after the change.
      drawn = [];
      await show({ rooms: next });
      expect(drawn).toEqual(drawn.map(() => 'none'));
      expect(choice.area).toBe('zones');
      expect(choice.zones).toEqual([]);
      await show({ rooms: house() });
      expect(choice.zones).toEqual([]);
      expect(choiceTarget(choice, null)).toBe('none');
    }
    expect(said()).toContain('roborock-dashboard-card: rooms: another map, new rooms or none; the choice and the zones are cleared');
  });

  it('keeps Zones chosen, dimmed, while the grid is away, and draws nothing without one', async () => {
    await inZones();
    await show({ rooms: { status: 'loading' } });
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms', 'Zones']);
    expect(tab('zones').getAttribute('aria-disabled')).toBe('true');
    expect(roomsLabel(choice, t)).toBe('Draw a zone');
    await act(() => choice.setZones([ROOM_ZONE]));
    expect(choice.zones).toEqual([]);
  });

  it('clears the zones when the vacuum says the map changed', async () => {
    await inZones();
    await act(() => choice.setZones([ROOM_ZONE]));
    await act(() => choice.clear('0000000000000000'));
    expect(choice.zones).toEqual([ROOM_ZONE]);
    await act(() => choice.clear('v1'));
    expect(choice.zones).toEqual([]);
    expect(choice.area).toBe('zones');
    expect(said()).toContain('roborock-dashboard-card: rooms: the map changed; the choice and the zones are cleared');
  });

  it('moves along the three with the arrow keys, not round', async () => {
    await show({ rooms: house() });
    const group = target.querySelector<HTMLElement>('[role="radiogroup"]')!;
    const key = async (name: string) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      await act(() => void group.dispatchEvent(event));
      await act(() => {});
      return event.defaultPrevented;
    };
    tab('whole').focus();
    await key('ArrowRight');
    await key('ArrowDown');
    expect(choice.area).toBe('zones');
    expect(document.activeElement).toBe(tab('zones'));
    expect(await key('ArrowRight')).toBe(true);
    expect(choice.area).toBe('zones');
    await key('ArrowLeft');
    expect(choice.area).toBe('rooms');
    // Zones chosen and the grid gone: past Rooms, which cannot be chosen, to Whole home.
    await key('ArrowRight');
    await show({ rooms: { status: 'unknown' } });
    expect(choice.area).toBe('zones');
    tab('zones').focus();
    expect(await key('ArrowLeft')).toBe(true);
    expect(choice.area).toBe('whole');
    expect(document.activeElement).toBe(tab('whole'));
    // None offered that way: the choice stays.
    expect(await key('ArrowLeft')).toBe(true);
    expect(choice.area).toBe('whole');
  });
});

describe('the rooms on the map', () => {
  const inRooms = async (rooms: MapRoomsState = ready(), more: Partial<Parameters<typeof Probe>[0]> = {}) => {
    await show({ rooms, ...more });
    await click(tab('rooms'));
  };

  it('adds a room with a tap and takes it away with another; a check, never a number', async () => {
    await inRooms();
    await click(room(2));
    expect(choice.chosen).toEqual([2]);
    expect(room(2).getAttribute('aria-pressed')).toBe('true');
    expect(room(2).classList.contains('chosen')).toBe(true);
    expect(room(2).querySelector('.map-room-check svg')).not.toBeNull();
    expect(room(2).textContent).toBe('Living room');
    expect([room(1), room(3)].map((one) => one.className)).toEqual(['map-spot map-room dim', 'map-spot map-room dim']);
    expect(roomsLabel(choice, t)).toBe('Clean: Living room');
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms (1)', 'Zones']);
    await click(room(1));
    expect(roomsLabel(choice, t)).toBe('Clean: Living room, Bedroom');
    await click(room(3));
    expect(roomsLabel(choice, t)).toBe('Clean: 3 rooms');
    await click(room(2));
    expect(choice.chosen).toEqual([1, 3]);
    expect(room(2).getAttribute('aria-pressed')).toBe('false');
    expect(roomsLabel(choice, t)).toBe('Clean: Bedroom, Room 3');
    expect(said()).toContain('roborock-dashboard-card: rooms: %s chosen 2');
    // No room name in the log.
    expect(said().join(' ')).not.toMatch(/Bedroom|Living/);
  });

  it('is a button for the keyboard: in the tab order, named by its room', async () => {
    await inRooms();
    const bedroom = room(1);
    expect(bedroom.tagName).toBe('BUTTON');
    expect(bedroom.tabIndex).toBe(0);
    expect(bedroom.textContent).toBe('Bedroom');
    bedroom.focus();
    // Enter and Space press a focused button.
    await click(bedroom);
    expect(choice.chosen).toEqual([1]);
    expect(document.activeElement).toBe(bedroom);
  });

  it('leaves out of the tab order a name that a zoomed map does not show', async () => {
    await inRooms(ready(), { at: place({ scale: 2, seen: (x) => x < 0.5 }) });
    expect([room(1).tabIndex, room(2).tabIndex, room(3).tabIndex]).toEqual([0, -1, -1]);
  });

  it('takes no tap while the settings wait', async () => {
    await inRooms();
    await show({ rooms: ready(), disabled: true });
    expect(room(1).getAttribute('aria-disabled')).toBe('true');
    await click(room(1));
    expect(choice.chosen).toEqual([]);
  });

  it('chooses the room under a tap of the map, and nothing outside the rooms', async () => {
    await inRooms();
    let hit = false;
    await act(() => {
      hit = tapRoom(choice, 0.3125, 0.5833);
    });
    expect(hit).toBe(true);
    expect(choice.chosen).toEqual([1]);
    await act(() => {
      hit = tapRoom(choice, 0.01, 0.01);
    });
    expect(hit).toBe(false);
    expect(choice.chosen).toEqual([1]);
  });

  it('sends the rooms with the passes of the cleaning settings', async () => {
    await inRooms();
    await click(room(3));
    await click(room(1));
    const cleaning = {
      mode: 'vacuum',
      modes: ['vacuum'],
      settings: [{ key: 'passes', current: 2, options: [1, 2] }],
      passes_stored: true,
      editable: true,
      rooms_take_passes: true,
    } satisfies CleaningPayload;
    expect(choiceTarget(choice, cleaning)).toEqual({
      action: 'rooms',
      map: 0,
      map_rooms_version: example.version,
      segments: [3, 1],
      repeat: 2,
    });
  });

  it('starts rooms in Customize with the version shown, those with a number of the order first, and none without it', async () => {
    await inRooms();
    await click(room(3));
    await click(room(1));
    await click(room(2));
    // Room 9 of the order is not chosen.
    const custom = { version: '124f0f3c4b17af30', zones: null, order: [9, 2, 1] };
    expect(choiceTarget(choice, null, custom)).toEqual({
      action: 'custom_rooms',
      map: 0,
      map_rooms_version: example.version,
      settings_version: '124f0f3c4b17af30',
      segments: [2, 1, 3],
    });
    expect(choiceTarget(choice, null, { ...custom, order: [] })).toMatchObject({ segments: [3, 1, 2] });
    expect(choiceTarget(choice, null, { ...custom, version: null })).toBe('none');
  });

  it('clears the choice when the map changes, and stays in Rooms', async () => {
    await inRooms();
    await click(room(1));
    await show({ rooms: ready({ ...example, map: 1, version: '1111111111111111' }) });
    expect(choice.area).toBe('rooms');
    expect(choice.chosen).toEqual([]);
    expect(roomsLabel(choice, t)).toBe('Choose rooms');
    expect(said()).toContain('roborock-dashboard-card: rooms: another map, new rooms or none; the choice and the zones are cleared');
  });

  it('clears the choice on a new version of the rooms of the same map, also one that keeps them', async () => {
    await inRooms();
    await click(room(1));
    await click(room(3));
    // Room 3 merged into room 2: room 1 is still there, but its id may mean another room.
    const merged = { ...example, version: '2222222222222222', cells: example.cells.replaceAll('d', 'c') };
    await show({ rooms: ready(merged) });
    expect(choice.chosen).toEqual([]);
    expect(choiceTarget(choice, null)).toBe('none');
    expect(room(1).getAttribute('aria-pressed')).toBe('false');
  });

  it('never has rooms of the old grid as what Clean sends, also in the first drawing after a change', async () => {
    await inRooms();
    // Another floor, then a new version of this one: each drawing has none, from the first.
    for (const next of [
      { ...example, map: 1, version: '1111111111111111' },
      { ...example, version: '2222222222222222' },
    ]) {
      await click(room(1));
      expect(drawn.at(-1)).toMatchObject({ segments: [1] });
      drawn = [];
      await show({ rooms: ready(next) });
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn).toEqual(drawn.map(() => 'none'));
    }
  });

  it('has no grid while the live version is not the one of the rooms read', async () => {
    await inRooms();
    await click(room(1));
    // The live payload moved on; the answer for the new version is not here yet.
    drawn = [];
    await show({ rooms: ready(), version: '9999999999999999' });
    expect(drawn).toEqual(drawn.map(() => 'none'));
    expect(choice.grid).toBeNull();
    expect(target.querySelector('.map-room')).toBeNull();
  });

  it('stays in Rooms with nothing to clean when the rooms are lost, and does not bring them back', async () => {
    await inRooms();
    await click(room(1));
    for (const rooms of [{ status: 'loading' }, { status: 'unknown' }, { status: 'error', code: 'x' }, { status: 'none' }] as const) {
      await show({ rooms });
      expect(choice.area).toBe('rooms');
      expect(tab('rooms').getAttribute('aria-checked')).toBe('true');
      expect(choice.chosen).toEqual([]);
      expect(choiceTarget(choice, null)).toBe('none');
      expect(roomsLabel(choice, t)).toBe('Choose rooms');
      expect(texts(target, '.clean-choice-line')).toEqual(['The rooms of the map are not known yet.']);
      // The same rooms come back, without the choice.
      await show({ rooms: ready() });
      expect(choice.area).toBe('rooms');
      expect(choice.chosen).toEqual([]);
      await click(room(1));
    }
  });

  it('clears the choice when the vacuum says the map changed', async () => {
    await inRooms();
    await click(room(2));
    // A late answer for rooms sent with an older version leaves this choice be.
    await act(() => choice.clear('0000000000000000'));
    expect(choice.chosen).toEqual([2]);
    await act(() => choice.clear(example.version));
    expect(choice.chosen).toEqual([]);
    expect(choice.area).toBe('rooms');
    expect(said()).toContain('roborock-dashboard-card: rooms: the map changed; the choice and the zones are cleared');
    // Nothing to clear: no log line.
    await act(() => choice.clear(example.version));
    expect(said().filter((line) => line.includes('the map changed'))).toHaveLength(1);
  });

  it('keeps a choice made on a newer version when the answer for the older one says the map changed', async () => {
    const v2 = { ...example, version: '2222222222222222' };
    await inRooms();
    await click(room(1));
    // The rooms change before the clean of version 1 is answered; room 2 is chosen on version 2.
    await show({ rooms: ready(v2) });
    await click(room(2));
    await act(() => choice.clear(example.version));
    expect(choice.chosen).toEqual([2]);
  });

  it('takes no tap of a room while the rooms are not known', async () => {
    await inRooms();
    await show({ rooms: { status: 'unknown' } });
    let hit = true;
    await act(() => {
      hit = tapRoom(choice, 0.3125, 0.5833);
    });
    expect(hit).toBe(false);
    await act(() => choice.toggle(1));
    expect(choice.chosen).toEqual([]);
  });

  it('names a room in full in its label and cuts the name before the next one on its line', async () => {
    await inRooms();
    expect(room(2).getAttribute('aria-label')).toBe('Living room');
    const widths = () => [1, 2, 3].map((id) => room(id).style.getPropertyValue('--name-width'));
    // Rooms 1 and 2 share a line, 150 px apart, enough for both; the most is a share of the map.
    // The names of 2 and 3 are wider than their rooms: they take two lines and no more than those need.
    expect(widths()).toEqual(['160px', '60px', '44px']);
    // 37.5 px apart, less 4 px of air; 3 is alone.
    await show({ rooms: ready(), at: place({ shown: { width: 100, height: 300 } }) });
    expect(widths()).toEqual(['33px', '33px', '40px']);
    // Zoomed, the names keep their size and get the room between them.
    await show({ rooms: ready(), at: place({ shown: { width: 100, height: 300 }, scale: 2 }) });
    expect(widths()[0]).toBe('80px');
    expect(room(1).style.getPropertyValue('--x')).toBe('0.3125');
    await show({ rooms: ready(), at: place({ shown: null }) });
    expect(room(1).style.getPropertyValue('--name-width')).toBe('');
  });

  it('moves the focus of a room that goes to Rooms, and leaves a focus elsewhere', async () => {
    await inRooms();
    room(1).focus();
    await show({ rooms: { status: 'unknown' } });
    await act(async () => {});
    expect(target.querySelector('.map-room')).toBeNull();
    expect(document.activeElement).toBe(tab('rooms'));
    expect(said()).toContain('roborock-dashboard-card: %s: the focused %s went; the focus goes to %s rooms room Rooms');
    // The names come back; the focus on Whole home stays when they go again.
    await show({ rooms: ready() });
    tab('whole').focus();
    await show({ rooms: { status: 'unknown' } });
    await act(async () => {});
    expect(document.activeElement).toBe(tab('whole'));
  });

  it('gives each name the gap to the nearest name on its line, never more', () => {
    const labels = [
      { id: 1, x: 0.2, y: 0.5 },
      { id: 2, x: 0.4, y: 0.52 },
      { id: 3, x: 0.41, y: 0.9 },
      { id: 4, x: 0.42, y: 0.505 },
    ];
    // 300 x 200: 1 and 2 are 60 px apart on one line, 2 and 4 only 6 px (cut to almost
    // nothing, never over each other); 3 is 76 px lower, alone (a share of 300 px).
    const widths = nameWidths(labels, 300, 200);
    expect(Object.fromEntries(widths)).toEqual({ 1: 56, 2: 1, 3: 120, 4: 1 });
    // Centred on their places, two names of one line never meet.
    for (const one of labels) {
      for (const other of labels) {
        if (one !== other && Math.abs(one.y - other.y) * 200 < 28) {
          expect((widths.get(one.id)! + widths.get(other.id)!) / 2).toBeLessThan(Math.abs(one.x - other.x) * 300);
        }
      }
    }
    // Names of other heights share a line sooner or later than the usual ones.
    expect(nameWidths(labels, 300, 200, () => 0).get(1)).toBe(120);
    // Two names on one spot get nothing.
    expect(Object.fromEntries(nameWidths([labels[0], { ...labels[0], id: 9 }], 300, 200))).toEqual({ 1: 0, 9: 0 });
  });

  it('dims the rooms not chosen on a picture of one pixel per cell', async () => {
    const putImageData = vi.fn();
    const createImageData = (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData,
      putImageData,
    } as unknown as CanvasRenderingContext2D);
    await inRooms();
    const canvas = target.querySelector('canvas.map-rooms-dim')!;
    expect([canvas.getAttribute('width'), canvas.getAttribute('height')]).toEqual(['8', '6']);
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    const dimmed = () => (putImageData.mock.lastCall![0] as { data: Uint8ClampedArray }).data.filter((_, i) => i % 4 === 3 && _ > 0).length;
    expect(dimmed()).toBe(0);
    await click(room(1));
    // The cells of rooms 2 and 3.
    expect(dimmed()).toBe(gridOf(example)!.cells.filter((cell) => cell === 2 || cell === 3).length);
  });
});

describe('the dimming of the rooms not chosen', () => {
  const grid = gridOf(example)!;

  it('is two canvases of one mask: one takes the colour out, one darkens lightly', async () => {
    const put = vi.fn();
    const create = vi.fn((width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: create,
      putImageData: put,
    } as unknown as CanvasRenderingContext2D);
    const root = await mount(<TaskRoomLayer grid={grid} rooms={[1]} ring={null} />);
    const [desaturate, shade] = [...root.querySelectorAll('canvas')];
    expect(desaturate.matches('.map.map-rooms-dim')).toBe(true);
    expect(shade.matches('.map.map-rooms-shade')).toBe(true);
    expect(root.querySelectorAll('canvas')).toHaveLength(2);
    expect(shade.getAttribute('aria-hidden')).toBe('true');
    expect([shade.getAttribute('width'), shade.getAttribute('height')]).toEqual(['8', '6']);
    // The same mask on both.
    expect(put).toHaveBeenCalledTimes(2);
    // Worked out once and drawn twice: the very same pixels.
    expect(put.mock.calls[0][0]).toBe(put.mock.calls[1][0]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('is a saturation blend and a light layer, and the layer over the map is not isolated', () => {
    expect(STYLES).toMatch(/\.map-rooms-dim \{[^}]*mix-blend-mode: saturation;/);
    expect(STYLES).toMatch(/\.map-rooms-shade \{[^}]*opacity: 0\.38;/);
    expect(STYLES).toMatch(/\.map-over \{(?:(?!isolation: isolate)[^}])*\}/);
    expect(STYLES).toMatch(/\.map-cut \{[^}]*overflow: clip;/);
    // The pins' ranks and the blend stay inside the zoom layer.
    expect(STYLES).toMatch(/\.map-zoom \{[^}]*isolation: isolate;/);
  });
});

describe('when the rooms were cleaned, on the map', () => {
  const grid = gridOf(example)!;
  const AGES = new Map<number, RoomAge | null>([
    [1, { days: 3, never: false }],
    [2, { days: 7, never: true, since: '2026-11-30' }],
    [3, null],
  ]);
  const layer = (more: Partial<Parameters<typeof RoomLayer>[0]> = {}, chosen: number[] = []) => {
    const rooms = { ...choice, grid, names: NAMES, chosen, toggle: vi.fn() };
    return mount(<RoomLayer choice={rooms} place={place()} disabled={false} ages={AGES} today="2026-12-07" t={t} {...more} />);
  };
  const label = (root: ParentNode, id: number) => root.querySelector<HTMLElement>(`.map-room[data-room="${id}"]`)!;

  it('draws what it is given between the dimmed rooms and the names', async () => {
    const root = await layer({ ages: null, under: <i class="under" /> }, [1]);
    expect([...root.children].map((one) => one.className.split(' ')[0]).slice(0, 3)).toEqual(['map-cut', 'under', 'map-spot']);
    const none = await layer({ choice: { ...choice, grid: null }, under: <i class="under" /> });
    expect(none.innerHTML).toBe('<i class="under"></i>');
  });

  it('gives each room the colour of its step and hatches one not known, over the picture without its colours', async () => {
    const put = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: put,
    } as unknown as CanvasRenderingContext2D);
    const root = await mount(<RoomTint grid={grid} ages={AGES} />);
    expect([...root.querySelectorAll('canvas')].map((canvas) => canvas.className)).toEqual(['map map-rooms-dim', 'map map-rooms-age']);
    const colours = (id: number, of = grid) => {
      const { data } = put.mock.lastCall![0] as { data: Uint8ClampedArray };
      return new Set([...of.cells].flatMap((cell, i) => (cell === id ? [[...data.slice(i * 4, i * 4 + 3)].join()] : [])));
    };
    expect([...colours(1)]).toEqual([AGE_COLOURS[1].join()]);
    expect([...colours(2)]).toEqual([AGE_COLOURS[3].join()]);
    expect(NO_AGE_COLOURS.map((one) => one.join())).toContain([...colours(3)][0]);
    expect(put.mock.lastCall![0].data.filter((alpha: number, i: number) => i % 4 === 3 && alpha > 0)).toHaveLength(
      grid.cells.filter((cell) => cell !== 0).length,
    );
    // Painted again only when a colour changes.
    await mount(<RoomTint grid={grid} ages={new Map(AGES).set(1, { days: 2, never: false })} />, root);
    expect(put).toHaveBeenCalledTimes(2);
    await mount(<RoomTint grid={grid} ages={new Map(AGES).set(1, { days: 0, never: false })} />, root);
    expect(put).toHaveBeenCalledTimes(3);
    await mount(<RoomTint grid={houseGrid} ages={new Map([[1, null]])} />);
    expect([...colours(1, houseGrid)].sort()).toEqual(NO_AGE_COLOURS.map((one) => one.join()).sort());
  });

  it('stands in words under the names, said with them, and a chosen room keeps its check while none is dimmed', async () => {
    // Of 380 px a name may have 152: not enough for the longest words on one line.
    const root = await layer({ numbers: new Map([[1, 2]]), place: place({ shown: { width: 380, height: 300 } }) }, [1]);
    expect(texts(root, '.map-room-words')).toEqual(['3 days', '7+ days', 'no data']);
    expect(['1', '2', '3'].map((id) => label(root, Number(id)).getAttribute('aria-label'))).toEqual([
      'Bedroom, number 2 in the order, 3 days',
      'Living room, 7+ days',
      'Room 3, no data',
    ]);
    expect(label(root, 1).querySelector('.map-room-check')!.textContent).toBe('2');
    expect(root.querySelector('.dim, canvas')).toBeNull();
    // Dark words on the light colours only.
    expect([1, 2, 3].map((id) => label(root, id).matches('.on-light'))).toEqual([false, true, false]);
    // As high as its lines: a name and words wider than the room take two each, and a room too low for them has the words alone.
    expect([1, 2, 3].map((id) => label(root, id).style.getPropertyValue('--name-height'))).toEqual(['40px', '68px', '36px']);
    // A chosen room's check and name are one line, cut together.
    expect(label(root, 1).querySelector('.map-room-head')!.children).toHaveLength(2);
    expect(label(root, 2).querySelector('.map-room-words')!.matches('.long')).toBe(true);
    expect(label(root, 1).querySelector('.map-room-words')!.matches('.long')).toBe(false);
  });

  it('has words that can be read on every colour, also over a white place of the picture', () => {
    const lightness = (colour: readonly number[]) => {
      const [red, green, blue] = colour.map((part) => (part <= 10 ? part / 3294.6 : ((part / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const contrast = (one: number, other: number) => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
    const over = (colour: readonly number[], under: number) =>
      lightness(colour.map((part) => (part * AGE_COVER + under * (255 - AGE_COVER)) / 255));
    const [white, black] = [1, lightness([11, 11, 11])];
    for (const colour of [AGE_COLOURS[0], AGE_COLOURS[1], ...NO_AGE_COLOURS]) {
      expect(contrast(over(colour, 255), white)).toBeGreaterThanOrEqual(4.5);
    }
    for (const colour of [AGE_COLOURS[2], AGE_COLOURS[3]]) {
      expect(contrast(over(colour, 0), black)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('gives the words a second line where one would cut them, never a third, and the box that height', () => {
    const at = (id: number, x: number, y: number, words: string, name: string | null = 'Bedroom') => ({ id, x, y, name, words });
    const long = 'not once since 30 Nov';
    // 21 letters of 7 px and 12 px of padding: more than 40 % of 300 px, less than that of 400 px.
    expect(nameBoxes([at(1, 0.5, 0.5, long)], 300, 300).get(1)).toMatchObject({ lines: 2, tall: 56, width: 106 });
    expect(nameBoxes([at(1, 0.5, 0.5, long)], 400, 300).get(1)).toMatchObject({ lines: 1, tall: 40, width: 160 });
    // Smaller letters without padding on a phone.
    expect(nameBoxes([at(1, 0.5, 0.5, long)], 350, 300).get(1)!.lines).toBe(2);
    expect(nameBoxes([at(1, 0.5, 0.5, long)], 350, 300, AGED_TEXT_NARROW).get(1)!.lines).toBe(1);
    // A single word has nowhere to break, and the names may be hidden.
    expect(nameBoxes([at(1, 0.5, 0.5, 'yesterday')], 100, 300).get(1)!.lines).toBe(1);
    expect(nameBoxes([at(1, 0.5, 0.5, 'no data', null)], 100, 300).get(1)).toMatchObject({ lines: 2, tall: 36, width: 40 });
  });

  it('stands beside the name in a room too low for two lines, and alone where that is too wide too, all of it still said', async () => {
    // Ten pixels for a cell: room 1 is 200 px high, room 2 is 30 px high and 300 px wide, room 3 is 30 px and 80 px.
    const plan = drawingOf(
      rows(['a'.repeat(30), 20], ['.'.repeat(30), 1], ['b'.repeat(30), 3], ['.'.repeat(30), 1], ['c'.repeat(8) + '.'.repeat(22), 3]),
      { labels: [{ id: 1, x: 0.5, y: 10 / 28 }, { id: 2, x: 0.5, y: 22.5 / 28 }, { id: 3, x: 4 / 30, y: 26.5 / 28 }] },
    ).grid!;
    const shown = { width: 300, height: 280 };
    const today = { days: 0, never: false } as const;
    const draw = (more: Partial<Parameters<typeof RoomLayer>[0]>, chosen: number[] = [], at: Partial<OverlayPlace> = {}) =>
      layer({ choice: { ...choice, grid: plan, names: { '1': 'Kitchen', '2': 'Hallway', '3': 'Pantry' }, chosen, toggle: vi.fn() },
        ages: new Map([[1, today], [2, today], [3, today]]), place: place({ natural: shown, shown, whole: shown, ...at }), ...more });
    const seen = (root: ParentNode, id: number) => {
      const words = label(root, id).querySelector('.map-room-words')!;
      return [label(root, id).querySelector('.map-room-name')?.textContent ?? null, words.textContent, words.closest('.map-room-head') !== null, label(root, id).style.getPropertyValue('--name-height')];
    };
    const read = await draw({ mode: 'read' });
    expect([1, 2, 3].map((id) => seen(read, id))).toEqual([
      ['Kitchen', 'today', false, '40px'], ['Hallway', '· today', true, '20px'], [null, 'today', false, '20px'],
    ]);
    expect(label(read, 3).querySelector('.visually-hidden')!.textContent).toBe('Pantry');
    // The check of a chosen room is on that one line too.
    const chosen = await draw({}, [1, 2, 3]);
    expect([1, 2, 3].map((id) => seen(chosen, id))).toEqual([
      ['Kitchen', 'today', false, '40px'], ['Hallway', '· today', true, '24px'], [null, 'today', true, '24px'],
    ]);
    expect(label(chosen, 3).getAttribute('aria-label')).toBe('Pantry, today');
    // Zoomed in there is room for both lines, and on a map smaller than whole for less.
    expect(seen(await draw({ mode: 'read' }, [], { scale: 2 }), 2)).toEqual(['Hallway', 'today', false, '40px']);
    expect(seen(await draw({ mode: 'read' }, [], { scale: 0.6 }), 2)).toEqual(['Hallway', '· today', true, '20px']);
    // Without the days a name has the line that it had.
    expect(label(await draw({ mode: 'read', ages: null }), 3).style.getPropertyValue('--name-height')).toBe('28px');
  });

  it('cuts a name that is cut inside its room, but never the days for it', async () => {
    // Ten pixels for a cell: three rooms side by side, 60 px, 90 px and 60 px wide.
    const plan = drawingOf(rows(['a'.repeat(6) + '#' + 'b'.repeat(9) + '#' + 'c'.repeat(6), 20]), {
      labels: [{ id: 1, x: 3 / 23, y: 0.5 }, { id: 2, x: 11.5 / 23, y: 0.5 }, { id: 3, x: 20 / 23, y: 0.5 }],
    }).grid!;
    const shown = { width: 230, height: 200 };
    const draw = async (ages: Map<number, RoomAge | null> | null, name = 'Schlafzimmer') => {
      const root = await layer({ choice: { ...choice, grid: plan, names: { '1': name, '2': name, '3': name }, chosen: [], toggle: vi.fn() }, ages, mode: 'read', place: place({ natural: shown, shown, whole: shown }) });
      return [1, 2, 3].map((id) => Number.parseInt(label(root, id).style.getPropertyValue('--name-width')));
    };
    // 12 letters of 7 px and 12 px of padding would be 96 px: not whole in any of them.
    const cut = await draw(new Map([[1, null], [2, null], [3, null]]));
    expect(cut[0]).toBeLessThanOrEqual(60);
    expect(cut[1]).toBeLessThanOrEqual(90);
    // Without the days it may go on over the walls, up to the next name.
    expect((await draw(null))[0]).toBeGreaterThan(60);
    // "yesterday" is 75 px with its padding, wider than the room: it is not cut to it.
    const words = await draw(new Map([[1, { days: 1, never: false }], [2, null], [3, null]]));
    expect(words[0]).toBeGreaterThan(60);
  });

  it('gives no second line that would take from a name the room it needs', () => {
    const long = 'not once since 30 Nov';
    const both = (dy: number) =>
      nameBoxes([{ id: 1, x: 0.5, y: 0.5, name: 'Bedroom', words: long }, { id: 2, x: 0.45, y: 0.5 + dy / 300, name: 'Hallway', words: 'today' }], 300, 300);
    // 56 px and 40 px high, they need 48 px between their middles.
    expect(both(48).get(1)).toMatchObject({ lines: 2, width: 106 });
    expect(both(47).get(1)).toMatchObject({ lines: 1, width: 120 });
    expect(both(47).get(2)!.width).toBe(120);
  });

  it('gives a name of two words a second line between them where one would cut it', () => {
    const two = (gap: number, name = 'Living room', text = AGED_TEXT) =>
      nameBoxes([{ id: 1, x: 0.5, y: 0.5, name }, { id: 2, x: 0.5 + gap / 1000, y: 0.5, name: 'Dining room' }], 1000, 300, text);
    // 11 letters of 7 px and 12 px of padding: 89 px each. They have a line both from 94 px on.
    expect(two(94).get(1)).toMatchObject({ nameLines: 1, tall: 28, needs: 89 });
    // One fold is enough: the other gets what it leaves (6 letters, 54 px, and a tenth).
    expect(two(92).get(1)).toEqual({ nameLines: 2, lines: 1, tall: 36, width: 60, needs: 54 });
    expect(two(92).get(2)).toMatchObject({ nameLines: 1, needs: 89 });
    // Both, and where even its longer word would be cut it stays on one line.
    expect([1, 2].map((id) => two(60).get(id)!.nameLines)).toEqual([2, 2]);
    expect(two(50).get(1)!.nameLines).toBe(1);
    // Also where it is wider than its room, as long as nothing else is cut by it.
    const inRoom = (room: number) => nameBoxes([{ id: 1, x: 0.5, y: 0.5, name: 'Living room' }], 1000, 300, AGED_TEXT, 28, () => room).get(1)!.nameLines;
    expect([inRoom(89), inRoom(88)]).toEqual([1, 2]);
    // A single word has nowhere to break.
    expect(two(60, 'Schlafzimmer').get(1)!.nameLines).toBe(1);
  });

  it('lets the box of a name of two lines and that of its neighbour never overlap', () => {
    const [one, other] = [1, 2].map((id) =>
      nameBoxes([{ id: 1, x: 0.4, y: 0.5, name: 'Kinderzimmer von Anna' }, { id: 2, x: 0.534, y: 0.5, name: 'Schlafzimmerschrankraum' }], 1000, 300).get(id)!);
    // 12 letters on its longer line and the padding are 96 px, drawn up to a tenth wider; 134 px apart less 4 px of air.
    expect([one.nameLines, one.width, one.needs]).toEqual([2, 106, 96]);
    expect(other.width).toBe(2 * 130 - 106);
  });

  it('gives a name the rest of the gap that a short neighbour does not need', () => {
    const labels = [{ id: 1, x: 0.5, y: 0.5 }, { id: 2, x: 0.56, y: 0.5 }];
    const widths = (short: number) => nameWidths(labels, 1000, 300, undefined, (id) => (id === 1 ? 90 : short));
    // 60 px apart, 56 px without the air: half each, and twice what the other leaves of it.
    expect([...widths(90).values()]).toEqual([56, 56]);
    expect([...widths(30).values()]).toEqual([82, 56]);
  });

  it('keeps clear of a pin with the real height and width of the words', async () => {
    // Room 1 stands at (125, 175) of 400 x 300. A tip 18 px above its middle is over a box of
    // 40 px, not over a name of 28 px; one 50 px to the side only over the longer words.
    const dy = (root: ParentNode) => label(root, 1).style.getPropertyValue('--spot-dy');
    const above = [{ x: 0.3125, y: (175 - 18) / 300 }];
    expect(dy(await layer({ pins: above }))).not.toBe('');
    expect(dy(await layer({ pins: above, ages: null }))).toBe('');
    const beside = [{ x: (125 + 50) / 400, y: 175 / 300 }];
    const yesterday = new Map(AGES).set(1, { days: 1, never: false });
    expect(dy(await layer({ pins: beside }))).toBe('');
    expect(dy(await layer({ pins: beside, ages: yesterday }))).not.toBe('');
  });

  it('stands without the names where those are hidden', async () => {
    const root = await layer({ mode: 'read', bare: true, lit: [1] });
    expect(texts(root, '.map-room')).toEqual(['3 days', '7+ days', 'no data']);
    expect(root.querySelector('.map-room-name, .dim')).toBeNull();
    expect(label(root, 1).style.getPropertyValue('--name-height')).toBe('20px');
  });
});

describe('the rooms of a running clean on the map', () => {
  const grid = gridOf(example)!;

  it('rings the room the robot is in along its outline, over the dimmed others, and nothing to tap', async () => {
    const root = await mount(<TaskRoomLayer grid={grid} rooms={[1, 3]} ring={3} />);
    // Both have the box of the picture, so they are cut to the map (.map-cut).
    const cut = root.firstElementChild!;
    expect(cut.matches('.map-cut')).toBe(true);
    expect(cut.querySelector('div > canvas.map-rooms-dim')).not.toBeNull();
    const svg = cut.querySelector('svg.map-room-ring')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 8 6');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect([...svg.querySelectorAll('path')].map((path) => [path.getAttribute('class'), path.getAttribute('d')])).toEqual([
      ['map-room-ring-halo', roomOutline(grid, 3)],
      ['map-room-ring-line', roomOutline(grid, 3)],
    ]);
    expect(root.querySelector('button, [tabindex]')).toBeNull();
  });

  it('only rings the room where another layer colours the rooms', async () => {
    const root = await mount(<TaskRoomLayer grid={grid} rooms={[1, 3]} ring={3} dimmed={false} />);
    expect(root.querySelector('canvas')).toBeNull();
    expect(root.querySelector('svg.map-room-ring')).not.toBeNull();
  });

  it('draws no ring without a room to ring', async () => {
    const root = await mount(<TaskRoomLayer grid={grid} rooms={[1, 3]} ring={null} />);
    expect(root.querySelector('canvas.map-rooms-dim')).not.toBeNull();
    expect(root.querySelector('svg')).toBeNull();
  });
});

describe('the names of the rooms outside Rooms', () => {
  const names = () => [...target.querySelectorAll<HTMLElement>('.map-room')];

  it('stand on the map in Whole home as plain text: no button, no focus, no tap, no dimming', async () => {
    await show({ rooms: ready(), always: true });
    expect(names().map((name) => [name.tagName, name.getAttribute('data-room'), name.textContent])).toEqual([
      ['SPAN', '1', 'Bedroom'],
      ['SPAN', '2', 'Living room'],
      ['SPAN', '3', 'Room 3'],
    ]);
    for (const name of names()) {
      expect(name.matches('.read:not(.dim)')).toBe(true);
      expect(name.hasAttribute('tabindex') || name.hasAttribute('aria-pressed') || name.hasAttribute('role')).toBe(false);
    }
    expect(target.querySelector('.map-rooms-dim, .map-room-check')).toBeNull();
    // Their places and widths are the buttons' (the same layer).
    expect(target.querySelector('button.map-room')).toBeNull();
    expect(names()[0].style.getPropertyValue('--x')).toBe('0.3125');
    // More than the 146 px of the gap to the next name, which needs less.
    expect(names()[0].style.getPropertyValue('--name-width')).toBe('160px');
    // A tap on one does nothing: it is not a button, and the stylesheet gives it no pointer.
    await click(names()[0]);
    expect(choice.chosen).toEqual([]);
    expect(choice.area).toBe('whole');
  });

  it('turn into buttons in Rooms, the same names at the same places', async () => {
    await show({ rooms: ready(), always: true });
    const before = names().map((name) => name.getAttribute('style'));
    await click(tab('rooms'));
    expect(names().map((name) => name.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON']);
    expect(names().map((name) => name.getAttribute('style'))).toEqual(before);
  });

  it('are grey on the rooms a running clean leaves dimmed (lit), white on its own', async () => {
    await show({ rooms: ready(), always: true, lit: [1, 3] });
    expect(names().map((name) => [name.getAttribute('data-room'), name.matches('.dim')])).toEqual([
      ['1', false],
      ['2', true],
      ['3', false],
    ]);
  });

  it('give way to a pin that would cover them', async () => {
    // 400 x 300 shown: room 1's name is centred at (125, 175); a pin's tip at its place covers it.
    await show({ rooms: ready(), always: true, pins: [{ x: 0.3125, y: 0.6 }] });
    expect(names()[0].style.getPropertyValue('--spot-dy')).toBe('28px');
    expect(names()[1].style.getPropertyValue('--spot-dy')).toBe('');
    // Zoomed, the layer is zoomed with the map: the step is in its pixels.
    await show({ rooms: ready(), always: true, pins: [{ x: 0.3125, y: 0.6 }], at: place({ scale: 2 }) });
    expect(names()[0].style.getPropertyValue('--spot-dy')).toBe('14px');
  });

  it('leave the box of two lines its room where a pin moves another name beside it', async () => {
    // Room 1 is 150 px wide, so its name takes two lines, drawn up to 106 px wide. The pin sends
    // the other name, 133 px to the right and until then on a line of its own, down beside it.
    const rooms = ready({
      ...example,
      cells: 'b3c5'.repeat(6),
      labels: [{ id: 1, x: 0.1875, y: 0.5 }, { id: 2, x: 0.52, y: 0.35 }],
    });
    const words = { '1': 'Kinderzimmer von Anna', '2': 'Arbeitszimmer' };
    const widths = () => names().map((name) => parseFloat(name.style.getPropertyValue('--name-width')));
    await show({ rooms, names: words, always: true });
    expect(widths()).toEqual([106, 160]);
    await show({ rooms, names: words, always: true, pins: [{ x: 0.52, y: 0.35 }] });
    expect(names()[1].style.getPropertyValue('--spot-dy')).toBe('28px');
    expect(widths()).toEqual([106, 2 * (133 - 4) - 106]);
  });

  it('are shorter, and step by their own height, on a narrow or split card', async () => {
    const pins = [{ x: 0.3125, y: 0.6 }];
    const wide = document.createElement('div');
    await show({ rooms: ready(), always: true, pins, at: place({ frame: wide }) });
    expect(names()[0].style.getPropertyValue('--name-height')).toBe('28px');
    expect(names()[0].style.getPropertyValue('--spot-dy')).toBe('28px');
    for (const form of ['narrow', 'split']) {
      const frame = document.createElement('div');
      frame.className = form;
      await show({ rooms: ready(), always: true, pins, at: place({ frame }) });
      expect(names()[0].style.getPropertyValue('--name-height')).toBe('24px');
      expect(names()[0].style.getPropertyValue('--spot-dy')).toBe('24px');
    }
  });
});

describe('asideNames', () => {
  // A 400 x 300 map with a name of 61 x 28 pixels in its middle, and a pin on every place above and below it.
  const one = [{ id: 1, x: 0.5, y: 0.5, name: 'Bedroom' }];
  const clearing = { width: 400, height: 300, pin: 32, nameHeight: 28 };
  const column = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1].map((y) => ({ x: 0.5, y }));
  const put = (pins: { x: number; y: number }[], more: object = {}, labels = one) => asideNames(labels, labels, pins, new Map(), { ...clearing, ...more });

  it('puts a name that no step up or down clears at the nearest free place beside', () => {
    const [{ x, y }] = put(column);
    expect(y).toBe(0.5);
    // Clear of the pins by half of the name and half of a pin, and no further than a step more.
    const far = Math.abs(x - 0.5) * 400;
    expect(far).toBeGreaterThanOrEqual(46);
    expect(far).toBeLessThan(54);
  });

  it('leaves the names that are free, and those that a step up or down clears', () => {
    expect(put([])).toBe(one);
    expect(put([{ x: 0.5, y: 0.5 }])).toBe(one);
  });

  it('stays in its room, and beside the other names', () => {
    // Its room ends right of the pins: only the left is free.
    expect(put(column, { inRoom: (_: number, x: number) => x < 0.6, cells: { width: 80, height: 60 } })[0].x).toBeLessThan(0.5);
    const other = { id: 2, x: 0.35, y: 0.5, name: 'Bedroom' };
    const [moved, stays] = put(column, {}, [one[0], other]);
    expect([moved.x > 0.5, stays]).toEqual([true, other]);
    // A room with no free place: it stays.
    expect(put(column, { inRoom: (_: number, x: number) => Math.abs(x - 0.5) < 0.1, cells: { width: 80, height: 60 } })).toBe(one);
  });

  it('gives two names two places', () => {
    // Beside the pins, free for both is one row, wide enough for the two of them.
    const two = [{ ...one[0], y: 0.45 }, { ...one[0], id: 2, y: 0.55 }];
    const row = { inRoom: (_: number, x: number, y: number) => Math.abs(x - 0.5) < 0.1 || (x > 0.5 && y > 0.43 && y < 0.57), cells: { width: 80, height: 60 } };
    const [a, b] = put(column, row, two);
    expect([a.x > 0.6, b.x > 0.6]).toEqual([true, true]);
    // With the air that keeps both whole.
    expect(Math.abs(a.x - b.x) * 400).toBeGreaterThanOrEqual(65);
  });

  it('takes one that pokes over a wall for no wider than its room', () => {
    // The wall is 28 px left of its middle, and the name reaches 30 px.
    const inRoom = (_: number, x: number) => x > 0.43;
    const [{ x, y }] = put(column, { inRoom, cells: { width: 400, height: 300 } });
    expect([x > 0.6, y]).toEqual([true, 0.5]);
  });

  it('keeps the air that two names on a line need', () => {
    // The nearest place on the left ends 1 px beside the other name, that on the right is free.
    const other = { id: 2, x: 0.5 - (48 + 62) / 400, y: 0.5, name: 'Bedroom' };
    expect(put(column, {}, [one[0], other])[0].x).toBeGreaterThan(0.5);
  });

  it('moves a name wider than its room up or down, also where a step aside would do', () => {
    const clear = [{ x0: 0.42, x1: 0.43, y0: 0.2, y1: 0.8 }];
    const [{ x, y }] = put([], { clear, inRoom: (_: number, across: number) => Math.abs(across - 0.5) < 0.05, cells: { width: 80, height: 60 } });
    expect([x, y !== 0.5]).toEqual([0.5, true]);
  });

  it('moves a name wider than its room up or down only', () => {
    // Above the lowest pin there is a gap, further than the steps of clearOfPins go.
    const pins = [0.4, 0.55, 0.7].map((y) => ({ x: 0.5, y }));
    const [{ x, y }] = put(pins, { inRoom: (_: number, across: number) => Math.abs(across - 0.5) < 0.05, cells: { width: 80, height: 60 } });
    expect([x, y !== 0.5]).toEqual([0.5, true]);
  });
});

describe('clearOfPins', () => {
  const one = [{ id: 1, x: 0.5, y: 0.5, name: 'Bedroom' }];
  // A 400 x 300 map, pins 32 px wide: a name is 28 px high, centred at (200, 150).
  const clearing = { width: 400, height: 300, pin: 32, nameHeight: 28 };
  const move = (pins: { x: number; y: number }[], labels = one, within = clearing) =>
    Object.fromEntries(clearOfPins(labels, pins, null, within));

  it('moves nothing where no pin covers a name', () => {
    expect(move([])).toEqual({});
    // Far to the side, and a pin whose head ends above the name or whose tip is below it.
    expect(move([{ x: 0.9, y: 0.5 }])).toEqual({});
    expect(move([{ x: 0.5, y: 0.3 }])).toEqual({});
    expect(move([{ x: 0.5, y: 0.85 }])).toEqual({});
  });

  it('moves a covered name a step down, else up, else two steps, else leaves it', () => {
    // The tip right at the name: down clears it.
    expect(move([{ x: 0.5, y: 0.5 }])).toEqual({ 1: 28 });
    // A second pin where it would go: up, but the first pin reaches there too: two steps up.
    expect(move([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.73 }])).toEqual({ 1: -56 });
    // Pins all round: nowhere to go, it stays.
    expect(move([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.73 }, { x: 0.5, y: 0.27 }])).toEqual({});
  });

  it('counts the width of the name, as far as its place allows', () => {
    // 40 px from the middle: under the name of 7 letters (61 px wide) but beside a short one,
    // or one cut to 20 px.
    const pins = [{ x: 0.5 + 40 / 400, y: 0.5 }];
    expect(move(pins)).toEqual({ 1: 28 });
    expect(Object.fromEntries(clearOfPins(one, pins, new Map([[1, 20]]), clearing))).toEqual({});
    expect(move(pins, [{ ...one[0], name: 'Hi' }])).toEqual({});
  });
});

describe('clearOfPins, of the buttons of the map and of a neighbour', () => {
  const clearing = { width: 400, height: 300, pin: 32, nameHeight: 28 };
  const name = (id: number, x: number, more = {}) => ({ id, x, y: 0.5, name: 'Bedroom', ...more });

  it('moves a name that a button covers, by the edge of its box', () => {
    // One wider than its room (180 to 220 px) keeps only its middle in it.
    const at = { ...clearing, taken: [{ x0: 215 / 400, x1: 1, y0: 160 / 300, y1: 1 }], cells: { width: 400, height: 300 } };
    const room = (bottom: number) => (_id: number, x: number, y: number) => Math.abs(x * 400 - 200) < 20 && y * 300 > bottom;
    expect(clearOfPins([name(1, 0.5)], [], null, { ...at, inRoom: room(80) }).size).toBe(1);
    expect(clearOfPins([name(1, 0.5)], [], null, { ...at, inRoom: room(149) }).size).toBe(0);
    // The name is 61 px wide and 28 px high, centred at (200, 150).
    const under = (x0: number) => clearOfPins([name(1, 0.5)], [], null, { ...clearing, taken: [{ x0: x0 / 400, x1: 1, y0: 160 / 300, y1: 1 }] });
    expect(under(230)).toEqual(new Map([[1, -28]]));
    expect(under(231)).toEqual(new Map());
  });

  it('moves one of two names that cut each other to where it is whole, and leaves the other', () => {
    const widths = new Map([[1, 40], [2, 40]]);
    const both = [name(1, 0.5, { cut: true }), name(2, 0.61, { cut: true })];
    expect(clearOfPins(both, [], widths, clearing)).toEqual(new Map([[1, 28]]));
    // Not where that would leave its room.
    const inRoom = (_id: number, _x: number, y: number) => y * 300 >= 135 && y * 300 <= 165;
    expect(clearOfPins(both, [], widths, { ...clearing, inRoom, cells: { width: 400, height: 300 } })).toEqual(new Map());
  });
});

describe('clearOfPins, bounded by the room and the other names', () => {
  const clearing = { width: 400, height: 300, pin: 32, nameHeight: 28 };
  const name = (id: number, x: number, y: number) => ({ id, x, y, name: 'Bedroom' });
  const covering = [{ x: 0.5, y: 0.5 }];

  it('moves only to a spot whose box is in its own room', () => {
    // The room is the band 135 px to 165 px high of 300: a step down (box 150-178) leaves it.
    const inRoom = (_id: number, _x: number, y: number) => y * 300 >= 135 && y * 300 <= 165;
    expect(clearOfPins([name(1, 0.5, 0.5)], covering, null, { ...clearing, inRoom, cells: { width: 400, height: 300 } })).toEqual(new Map());
    // A taller room lets it go down.
    const taller = (_id: number, _x: number, y: number) => y * 300 >= 135 && y * 300 <= 200;
    expect(clearOfPins([name(1, 0.5, 0.5)], covering, null, { ...clearing, inRoom: taller, cells: { width: 400, height: 300 } })).toEqual(
      new Map([[1, 28]]),
    );
    // Another room's cell anywhere under the box (here: its left edge) stops it too.
    const narrow = (id: number, x: number) => id === 1 && x * 400 >= 180;
    expect(clearOfPins([name(1, 0.5, 0.5)], covering, null, { ...clearing, inRoom: narrow, cells: { width: 400, height: 300 } })).toEqual(new Map());
  });

  it('never moves onto the box of another name', () => {
    // The pin's tip is at the name (150); a step down (box 164-192) would sit on
    // the name of room 2 (box 156-184 centred 170), so it goes up two steps.
    const labels = [name(1, 0.5, 0.5), name(2, 0.5, 170 / 300)];
    const away = [{ x: 0.5, y: 0.5 }];
    expect(clearOfPins(labels, away, null, clearing).get(1)).not.toBe(28);
    // With nothing there it takes the step down.
    expect(clearOfPins([name(1, 0.5, 0.5)], away, null, clearing).get(1)).toBe(28);
  });
});

describe('clearOfPins, as rendered and over every cell', () => {
  const base = { width: 400, height: 300, pin: 32, nameHeight: 28 };

  it('counts the check of a chosen room in its box', () => {
    // A pin 30 px to the side: beside a short name ("I", 19 px wide), under the
    // same name with a check (the 24 px before its text).
    const pins = [{ x: 0.5 + 30 / 400, y: 0.5 }];
    const label = { id: 1, x: 0.5, y: 0.5, name: 'I' };
    expect(clearOfPins([label], pins, null, base)).toEqual(new Map());
    expect(clearOfPins([{ ...label, check: true }], pins, null, base)).toEqual(new Map([[1, 28]]));
  });

  it('rejects a spot where any cell the box touches is outside the room', () => {
    // 100 x 30 cells over 400 x 120 px: a hole one cell wide, between the left
    // edge, the middle and the right edge of the box.
    const clearing = { width: 400, height: 120, pin: 32, nameHeight: 28, cells: { width: 100, height: 30 } };
    const label = { id: 1, x: 0.5, y: 0.5, name: 'Bedroom' };
    const pins = [{ x: 0.5, y: 0.5 }];
    const inRoom = (hole: number) => (_id: number, x: number) => Math.floor(x * 100) !== hole;
    expect(clearOfPins([label], pins, null, { ...clearing, inRoom: inRoom(-1) })).toEqual(new Map([[1, 28]]));
    expect(clearOfPins([label], pins, null, { ...clearing, inRoom: inRoom(55) })).toEqual(new Map());
  });
});

describe('the names of a map drawn smaller than whole', () => {
  const at = (id: number, x: number, name: string | null, words?: string, check = false) => ({ id, x, y: 0.5, name, words, check });
  const kept = (labels: ReturnType<typeof at>[], room: { width: number; height: number }, single = 28) =>
    wholeNames(labels, 1000, 300, AGED_TEXT, single, () => room).map(({ name, words }) => [name, words]);

  it('are drawn whole or not at all', () => {
    // 7 letters of 7 px and 12 px of padding; a line is 16 px high.
    expect(kept([at(1, 0.5, 'Bedroom')], { width: 61, height: 16 })).toEqual([['Bedroom', undefined]]);
    expect(kept([at(1, 0.5, 'Bedroom')], { width: 60, height: 16 })).toEqual([[null, undefined]]);
    expect(kept([at(1, 0.5, 'Bedroom')], { width: 61, height: 15 })).toEqual([[null, undefined]]);
    // On two lines where the room is high enough for them.
    expect(kept([at(1, 0.5, 'Living room')], { width: 60, height: 32 })).toEqual([['Living room', undefined]]);
    expect(kept([at(1, 0.5, 'Living room')], { width: 60, height: 31 })).toEqual([[null, undefined]]);
    // A check takes 24 px of it.
    expect(kept([at(1, 0.5, 'Bedroom', undefined, true)], { width: 84, height: 30 })).toEqual([[null, undefined]]);
    expect(kept([at(1, 0.5, 'Bedroom', undefined, true)], { width: 85, height: 30 })).toEqual([['Bedroom', undefined]]);
  });

  it('give way to the days since the clean, which give way to the name where only that fits', () => {
    const both = at(1, 0.5, 'Bedroom', '3 days');
    expect(kept([both], { width: 61, height: 36 })).toEqual([['Bedroom', '3 days']]);
    expect(kept([both], { width: 61, height: 35 })).toEqual([[null, '3 days']]);
    expect(kept([both], { width: 60, height: 36 })).toEqual([[null, '3 days']]);
    expect(kept([at(1, 0.5, 'Bad', 'yesterday')], { width: 60, height: 36 })).toEqual([['Bad', undefined]]);
    // Its longer word needs 40 px.
    expect(kept([both], { width: 39, height: 36 })).toEqual([[null, undefined]]);
  });

  it('may be wider than the share of the map that a name has on a whole one', () => {
    const one = (width: number) => wholeNames([at(1, 0.5, 'Bedroom')], 100, 100, AGED_TEXT, 28, () => ({ width, height: 30 }))[0].name;
    expect([one(61), one(60)]).toEqual(['Bedroom', null]);
  });

  it('give way, one of two, where they would meet', () => {
    // 61 px each, and 4 px of air between them.
    const two = (gap: number) => kept([at(1, 0.5, 'Bedroom'), at(2, 0.5 + gap / 1000, 'Kitchen')], { width: 200, height: 30 });
    expect(two(66)).toEqual([['Bedroom', undefined], ['Kitchen', undefined]]);
    expect(two(60)).toEqual([[null, undefined], ['Kitchen', undefined]]);
  });

  /** The rooms 34 px wide and high at most: no name fits. */
  const tiny = place({ scale: 0.5, shown: { width: 60, height: 60 } });

  it('leave the check of a chosen room its width, also beside another name', () => {
    const one = at(1, 0.5, null, undefined, true);
    const boxes = (gap: number) => nameBoxes([one, at(2, 0.5 + gap / 1000, 'Kitchen')], 1000, 300, AGED_TEXT, 28);
    // The badge of 20 px and the padding of the name.
    expect(boxes(100).get(1)!.needs).toBe(32);
    // 50 px to the middle of both, less 4 px of air: twice that, less what the check takes.
    expect(boxes(50).get(2)!.width).toBe(2 * 46 - 32);
  });

  it('stay the labels of their buttons, and a chosen room keeps its check', async () => {
    await show({ rooms: ready(), at: tiny });
    await click(tab('rooms'));
    await click(room(1));
    expect(target.querySelector('.map-room-name')).toBeNull();
    expect(room(1).getAttribute('aria-label')).toBe('Bedroom');
    expect(room(1).getAttribute('aria-pressed')).toBe('true');
    expect(room(1).querySelector('.map-room-check')).not.toBeNull();
    // As wide as the badge, also where its neighbours leave it less.
    expect(room(1).matches('.textless')).toBe(true);
    expect(STYLES).toMatch(/\.map-room\.textless \{[^}]*min-width: 24px;/);
    expect(room(2).getAttribute('aria-label')).toBe('Living room');
    expect(room(2).querySelector('.map-room-check')).toBeNull();
    expect(room(2).tabIndex).toBe(0);
    // Whole, and larger, the names are there as before, cut where they do not fit.
    for (const scale of [1, 1.5]) {
      await show({ rooms: ready(), at: { ...tiny, scale } });
      expect(target.querySelectorAll('.map-room-name')).toHaveLength(3);
    }
  });

  it('take no place from the others where they are hidden', () => {
    const rooms: Record<number, { width: number; height: number }> = { 1: { width: 70, height: 30 }, 2: { width: 200, height: 10 } };
    const [one, other] = wholeNames([at(1, 0.5, 'Bedroom'), at(2, 0.53, 'Hallway')], 1000, 300, AGED_TEXT, 28, (id) => rooms[id]!);
    expect([one.name, other.name]).toEqual(['Bedroom', null]);
  });

  it('are drawn as wide as they were judged', async () => {
    // One room, 70 px wide. 'Bad' needs 33 px: more than 40 % of 80 px.
    const one = ready({ ...example, cells: 'b48', labels: [{ id: 1, x: 0.4375, y: 0.5 }] });
    const at = place({ scale: 0.5, shown: { width: 80, height: 60 } });
    await show({ rooms: one, always: true, names: { '1': 'Bad' }, at });
    expect(target.querySelector('[data-room="1"] .map-room-name')!.textContent).toBe('Bad');
    expect(parseInt(room(1).style.getPropertyValue('--name-width'))).toBeGreaterThanOrEqual(33);
  });

  it('stay for a screen reader where they are only read', async () => {
    await show({ rooms: ready(), always: true, at: tiny });
    expect([...target.querySelectorAll('.map-room.read')].map((one) => one.textContent)).toEqual(['Bedroom', 'Living room', 'Room 3']);
    expect(target.querySelectorAll('.map-room.read > .visually-hidden')).toHaveLength(3);
  });
});

describe('the names of a zoomed map', () => {
  const pins = [{ x: 0.3125, y: 0.6 }];
  const button = () => target.querySelector<HTMLButtonElement>('.map-room[data-room="1"]')!;
  // Room 1's name is at y 0.583; a pin at 0.6 moves it down 28 px, at 2x (600 px high) to about 0.63.
  const inView = (from: number, to: number) => (_x: number, y: number) => y >= from && y <= to;

  it('count as reachable where they stand after moving aside, not where they were', async () => {
    await show({ rooms: ready(), always: true, pins, at: place({ scale: 2, seen: inView(0.6, 0.7) }) });
    await click(tab('rooms'));
    expect(button().style.getPropertyValue('--spot-dy')).not.toBe('');
    expect(button().tabIndex).toBe(0);
    // Without the pin it stays at 0.583, outside the view.
    await show({ rooms: ready(), always: true, pins: [], at: place({ scale: 2, seen: inView(0.6, 0.7) }) });
    expect(button().tabIndex).toBe(-1);
  });

  it('are not reachable once they move out of the view', async () => {
    await show({ rooms: ready(), always: true, pins: [], at: place({ scale: 2, seen: inView(0.5, 0.62) }) });
    await click(tab('rooms'));
    expect(button().tabIndex).toBe(0);
    // The pin moves it down to 0.63, past the view's edge.
    await show({ rooms: ready(), always: true, pins, at: place({ scale: 2, seen: inView(0.5, 0.62) }) });
    expect(button().style.getPropertyValue('--spot-dy')).not.toBe('');
    expect(button().tabIndex).toBe(-1);
  });
});

describe('a chosen room name that a pin is beside', () => {
  // 52 px from the middle of "Bedroom" (61 px wide): beside it, but under it with the check (24 px more).
  const pins = [{ x: 0.3125 + 52 / 400, y: 0.5833 }];
  const moved = () => target.querySelector<HTMLElement>('.map-room[data-room="1"]')!.style.getPropertyValue('--spot-dy');

  it('moves aside, as the same room not chosen does not', async () => {
    await show({ rooms: ready(), always: true, pins });
    await click(tab('rooms'));
    expect(moved()).toBe('');
    await click(room(1));
    expect(choice.chosen).toEqual([1]);
    expect(moved()).toBe('28px');
    await click(room(1));
    expect(moved()).toBe('');
  });
});

describe('clearOfPins, a box that ends on the border of a cell', () => {
  it('does not count the next cell', () => {
    // 40 x 30 cells over 400 x 300 px (10 px each): a name 20 px wide at the middle
    // spans 190 to 210, exactly the cells 19 and 20 and no more.
    const clearing = {
      width: 400,
      height: 300,
      pin: 32,
      nameHeight: 28,
      cells: { width: 40, height: 30 },
      inRoom: (_id: number, x: number) => [19, 20].includes(Math.floor(x * 40)),
    };
    const label = { id: 1, x: 0.5, y: 0.5, name: 'Bedroom' };
    expect(clearOfPins([label], [{ x: 0.5, y: 0.5 }], new Map([[1, 20]]), clearing)).toEqual(new Map([[1, 28]]));
  });
});

describe('the rooms sent, until the robot says its own', () => {
  let starting: StartingRooms;
  const docked: CleanSight = { entityId: 'vacuum.one', state: 'docked', active: false, taskRooms: [], epoch: 0 };
  function Probe({ grid = houseGrid, sight = docked }: { grid?: typeof houseGrid | null; sight?: Partial<CleanSight> }) {
    starting = useStartingRooms(grid, { ...docked, ...sight });
    return <i data-rooms={starting.rooms.join(',')} />;
  }
  const shown = (root: HTMLElement) => root.querySelector('i')!.getAttribute('data-rooms');
  const call = roomsCall(houseGrid, [1, 2], null);
  /** A tap on Clean sent rooms 1 and 2, answered as given. */
  async function sent(answer?: boolean) {
    const root = await mount(<Probe />);
    await act(() => starting.sent(call));
    if (answer !== undefined) {
      await act(() => starting.answered(call, answer));
    }
    return root;
  }
  const again = (root: HTMLElement, props: Parameters<typeof Probe>[0]) => mount(<Probe {...props} />, root);

  it('shows the rooms sent from the tap, also once the integration took them, while the clean starts', async () => {
    const root = await sent();
    expect(shown(root)).toBe('1,2');
    await act(() => starting.answered(call, true));
    expect(shown(root)).toBe('1,2');
    await again(root, { sight: { state: 'cleaning', active: true } });
    expect(shown(root)).toBe('1,2');
    expect(said()).toContain('roborock-dashboard-card: rooms sent: shown until the robot says its own (%s) 2');
  });

  it("gives way to the robot's rooms, which always win, and does not come back after them", async () => {
    const root = await sent(true);
    await again(root, { sight: { state: 'cleaning', active: true, taskRooms: [2] } });
    expect(shown(root)).toBe('');
    await again(root, { sight: { state: 'cleaning', active: true } });
    expect(shown(root)).toBe('');
    expect(said()).toContain("roborock-dashboard-card: rooms sent: no longer shown; %s the robot's rooms came");
  });

  it('goes at once when the call did not go through', async () => {
    const root = await sent(false);
    expect(shown(root)).toBe('');
    expect(said()).toContain('roborock-dashboard-card: rooms sent: no longer shown; the call did not go through');
  });

  it('goes with another map or rooms, another vacuum or a reconnect', async () => {
    const other = gridOf({ ...HOUSE, version: 'v2' })!;
    for (const [props, why] of [
      [{ grid: other }, 'another map or rooms'],
      [{ grid: null }, 'another map or rooms'],
      [{ sight: { entityId: 'vacuum.two' } }, 'another vacuum'],
      [{ sight: { epoch: 1 } }, 'a reconnect'],
    ] as const) {
      const root = await sent(true);
      await again(root, props);
      expect(shown(root)).toBe('');
      // Not back with the map, the vacuum or the connection it was sent on.
      await again(root, {});
      expect(shown(root)).toBe('');
      expect(said()).toContain(`roborock-dashboard-card: rooms sent: no longer shown; %s ${why}`);
      document.body.replaceChildren();
    }
  });

  it('goes when the clean that started ended without the robot saying its rooms', async () => {
    const root = await sent(true);
    await again(root, { sight: { state: 'cleaning', active: true } });
    await again(root, { sight: { state: 'docked', active: false } });
    expect(shown(root)).toBe('');
    expect(said()).toContain('roborock-dashboard-card: rooms sent: no longer shown; %s the clean ended');
  });

  it('goes a while after the integration took it with no clean started, and not before', async () => {
    vi.useFakeTimers();
    try {
      const root = await sent();
      // Not while the call is out, however long.
      await act(() => {
        vi.advanceTimersByTime(STARTING_MS * 2);
      });
      expect(shown(root)).toBe('1,2');
      await act(() => starting.answered(call, true));
      await act(() => {
        vi.advanceTimersByTime(STARTING_MS - 1);
      });
      expect(shown(root)).toBe('1,2');
      await act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(shown(root)).toBe('');
      expect(said()).toContain('roborock-dashboard-card: rooms sent: no longer shown; no clean started');
      // A clean that started is not timed.
      const started = await sent(true);
      await again(started, { sight: { state: 'cleaning', active: true } });
      await act(() => {
        vi.advanceTimersByTime(STARTING_MS * 2);
      });
      expect(shown(started)).toBe('1,2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes no clean as started from the state of the tap (on the way back, dock work)', async () => {
    const root = await mount(<Probe sight={{ state: 'returning' }} />);
    await act(() => starting.sent(call));
    await act(() => starting.answered(call, true));
    // Back on the dock: the clean had not started, so it did not end.
    await again(root, { sight: { state: 'docked' } });
    expect(shown(root)).toBe('1,2');
    // A state after the tap opens it.
    await again(root, { sight: { state: 'cleaning', active: true } });
    await again(root, { sight: { state: 'docked' } });
    expect(shown(root)).toBe('');
  });

  it('takes an answer only for its own call', async () => {
    const root = await mount(<Probe />);
    await act(() => starting.sent(call));
    // Another vacuum, and a tap there; then the first call's refusal comes.
    await again(root, { sight: { entityId: 'vacuum.two' } });
    const other = roomsCall(houseGrid, [2], null);
    await act(() => starting.sent(other));
    await act(() => starting.answered(call, false));
    expect(shown(root)).toBe('2');
    await act(() => starting.answered(other, false));
    expect(shown(root)).toBe('');
  });

  it('keeps nothing of rooms sent for another grid than the one shown', async () => {
    const root = await mount(<Probe />);
    await act(() => starting.sent(roomsCall(gridOf({ ...HOUSE, version: 'v2' })!, [1], null)));
    expect(shown(root)).toBe('');
    await mount(<Probe grid={null} />, root);
    await act(() => starting.sent(call));
    expect(shown(root)).toBe('');
  });
});

describe('the numbers of the cleaning order on the map', () => {
  const grid = gridOf(example)!;
  const choiceOf = (chosen: number[]): RoomChoice => ({
    area: 'rooms', grid, chosen, zones: [], frame: null, names: NAMES,
    choose: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
  });
  const spot = (root: ParentNode, id: number) => root.querySelector<HTMLElement>(`.map-room[data-room="${id}"]`)!;
  const disc = (root: ParentNode, id: number) => spot(root, id).querySelector('.map-room-check');
  afterEach(() => document.body.replaceChildren());

  it('in Rooms a chosen room has its number, one without a place keeps the check', async () => {
    const root = await mount(
      <RoomLayer choice={choiceOf([1, 2])} place={place()} disabled={false} numbers={new Map([[2, 1]])} t={t} />,
    );
    expect([disc(root, 2)!.textContent, spot(root, 2).getAttribute('aria-label')]).toEqual(['1', 'Living room, number 1 in the order']);
    expect(disc(root, 1)!.querySelector('.icon')).not.toBeNull();
    expect(spot(root, 1).getAttribute('aria-label')).toBe('Bedroom');
    expect(disc(root, 3)).toBeNull();
    expect(spot(root, 3).classList.contains('dim')).toBe(true);
  });

  it('in the order no room is dimmed, the numbered ones are pressed, and a tap toggles one', async () => {
    const choice = choiceOf([2]);
    const root = await mount(
      <RoomLayer choice={choice} place={place()} disabled={false} mode="order" numbers={new Map([[2, 1]])} t={t} />,
    );
    expect(root.querySelector('canvas')).toBeNull();
    expect(root.querySelector('.map-room.dim')).toBeNull();
    expect([...root.querySelectorAll('button.map-room')].map((one) => one.getAttribute('aria-pressed'))).toEqual([
      'false', 'true', 'false',
    ]);
    expect(disc(root, 2)!.textContent).toBe('1');
    await act(() => spot(root, 3).click());
    expect(choice.toggle).toHaveBeenCalledExactlyOnceWith(3);
  });
});

describe('the names of the map, measured in the font of the card', () => {
  /** The module anew, as it keeps its canvas, with one whose letters are `letter` px wide. */
  async function measuring() {
    const pen = { font: '', letter: 7, fonts: new Set<string>(), measureText: (text: string) => ({ width: text.length * pen.letter }) };
    const context = {
      set font(font: string) {
        pen.fonts.add(font);
      },
      measureText: pen.measureText,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    vi.resetModules();
    return { pen, fresh: await import('./room-choice') };
  }
  const frame = document.createElement('div');
  frame.style.fontFamily = 'Roboto';
  beforeEach(() => document.body.append(frame));
  afterEach(() => {
    frame.remove();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'fonts');
  });

  it('asks in the size, weight and family that the stylesheet draws, and folds a name by that width', async () => {
    const { pen, fresh } = await measuring();
    const lines = (letter: number, name: string) => {
      pen.letter = letter;
      return fresh.nameBoxes([{ id: 1, x: 0.5, y: 0.5, name }], 1000, 300, fresh.sizesOf(frame, false, false), 28, () => 100).get(1)!.nameLines;
    };
    // 100 px of room less the 12 px of the padding: 11 letters of 7 px have it, of 9 px not.
    expect(lines(7, 'Living room')).toBe(1);
    expect(lines(9, 'Dining room')).toBe(2);
    expect([...pen.fonts]).toEqual(['500 13px Roboto']);
    pen.fonts.clear();
    const aged = fresh.sizesOf(frame, true, true);
    aged.measure!('Hall', 'name');
    aged.measure!('today', 'words');
    expect([...pen.fonts]).toEqual(['400 12px Roboto', '700 12px Roboto']);
  });

  it('reads the family once for all names, and measures them again once a web font has loaded', async () => {
    const { pen, fresh } = await measuring();
    const fonts = new EventTarget();
    const removed = vi.spyOn(fonts, 'removeEventListener');
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    const styles = vi.spyOn(window, 'getComputedStyle');
    const map = document.createElement('div');
    const names = { '1': 'Living room', '2': 'Dining room' };
    const read = { area: 'whole', grid: gridOf(example)!, chosen: [], zones: [], frame: null, names } as unknown as RoomChoice;
    const at = place({ frame, shown: { width: 4000, height: 3000 } });
    await act(() => render(<fresh.RoomLayer choice={read} place={at} disabled={false} mode="read" t={t} />, map));
    expect(styles.mock.calls.filter(([element]) => element === frame)).toHaveLength(1);
    const long = () => map.querySelectorAll('.map-room-name.long').length;
    expect(long()).toBe(0);
    pen.letter = 200;
    await act(() => void fonts.dispatchEvent(new Event('loadingdone')));
    expect(long()).toBeGreaterThan(0);
    await act(() => render(null, map));
    expect(removed).toHaveBeenCalledOnce();
  });
});

describe('the names on a map that the card draws', () => {
  /** 80 x 40 cells, ten pixels each at 800 x 400: room 1, 4 cells of wall, room 2. */
  const PLAN = rows(['a'.repeat(38) + '#'.repeat(4) + 'b'.repeat(38), 40]);
  const LABELS = [{ id: 1, x: 0.25, y: 0.5 }, { id: 2, x: 0.75, y: 0.5 }];
  const shown = { width: 800, height: 400 };
  const at = (more: Partial<OverlayPlace> = {}) => place({ natural: { width: 320, height: 160 }, shown, whole: shown, ...more });
  const modelOf = (more: Parameters<typeof drawingOf>[1] = {}, route: Parameters<typeof drawingOf>[2] = null) => nextModel(null, drawingOf(PLAN, { labels: LABELS, ...more }, route));
  let root: HTMLElement;
  let below: Area[];
  type Look = { grey?: number[] | null; route?: boolean; clear?: Area[]; pins?: { x: number; y: number }[]; at?: OverlayPlace; mode?: 'choose' | 'read'; ages?: Map<number, null>; chosen?: number[]; names?: Record<string, string> };
  const draw = (model: MapModel, { grey = null, route = false, clear = [], pins = [], mode = 'read', ages, chosen = [], names = NAMES, ...more }: Look = {}) => {
    act(() =>
      render(
        <RoomLayer
          choice={{ grid: model.drawing.grid, names, chosen, toggle: () => {} } as unknown as RoomChoice}
          place={more.at ?? at()}
          disabled={false}
          mode={mode}
          ages={ages}
          pins={pins}
          drawn={{ model, shown: grey && new Set(grey), route, clear }}
          under={(names) => {
            below = names;
            return <i class="below" />;
          }}
          t={t}
        />,
        root,
      ),
    );
    return [1, 2].map((id) => root.querySelector<HTMLElement>(`.map-room[data-room="${id}"]`)!);
  };
  const spotOf = ({ style }: HTMLElement) => [Number(style.getPropertyValue('--x')), Number(style.getPropertyValue('--y')), Number.parseFloat(style.getPropertyValue('--spot-dy') || '0')];
  beforeEach(() => {
    root = document.body.appendChild(document.createElement('div'));
  });

  it('dims nothing itself, and gives each name the colours of its floor', () => {
    const model = modelOf();
    const [one, two] = draw(model, { grey: [1], mode: 'choose', chosen: [1] });
    expect(root.querySelector('.map-rooms-shade, canvas')).toBeNull();
    const hue = model.hues.get(1)!;
    expect([one, two].map(({ style }) => [style.getPropertyValue('--name'), style.getPropertyValue('--under')])).toEqual([
      ['var(--rr-map-name)', `var(--rr-map-floor-${hue})`],
      ['var(--rr-map-off-name)', 'var(--rr-map-off)'],
    ]);
    // With When cleaned the stylesheet has them.
    expect(draw(model, { ages: new Map([[1, null], [2, null]]) })[0].style.getPropertyValue('--name')).toBe('');
  });

  it('gives a name on the trail of the mop the colours for it, only while that is drawn', () => {
    const model = modelOf({}, { points: [[11000, 6000], [11100, 6000]], flags: [0, 1] });
    const under = (route: boolean) => draw(model, { route }).map(({ style }) => style.getPropertyValue('--under').includes('--rr-map-wet'));
    expect([under(true), under(false)]).toEqual([[true, false], [false, false]]);
  });

  it('tells what lies under them where the names stand', () => {
    const [one] = draw(modelOf());
    expect(below).toHaveLength(2);
    expect(root.querySelector('.below')!.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([(below[0].x0 + below[0].x1) / 2, (below[0].y0 + below[0].y1) / 2]).toEqual([0.25, 0.5]);
    draw(modelOf(), { at: at({ shown: null }) });
    expect(below).toEqual([]);
  });

  it('moves a name off what no name may cover, and leaves it there once that is gone', () => {
    const dock = { x0: 0.23, y0: 0.49, x1: 0.27, y1: 0.51 };
    expect(spotOf(draw(modelOf())[0])).toEqual([0.25, 0.5, 0]);
    const [x, y, dy] = spotOf(draw(modelOf(), { clear: [dock] })[0]);
    expect([x, y, dy !== 0]).toEqual([0.25, 0.5, true]);
    const stays = spotOf(draw(modelOf())[0]);
    expect([stays[0], Math.round(stays[1] * 400), stays[2]]).toEqual([0.25, 200 + dy, 0]);
  });

  it('moves a name to the side where no step up or down clears it', () => {
    const [x, y, dy] = spotOf(draw(modelOf(), { clear: [{ x0: 0.24, y0: 0, x1: 0.26, y1: 1 }] })[0]);
    expect([y, dy]).toEqual([0.5, 0]);
    // Its 61 px stand beside, no further than a step more.
    expect(Math.abs(x - 0.25) * 800).toBeGreaterThanOrEqual(8 + 30.5);
    expect(Math.abs(x - 0.25) * 800).toBeLessThan(8 + 30.5 + 6);
  });

  it('keeps clear of a pin as it is drawn on a phone, smaller than what takes the tap', () => {
    const frame = document.createElement('div');
    frame.className = 'narrow';
    // 14 px beside the name, whose own width is 53.5 px on a phone and 61 px elsewhere: half of a pin is 13 px there and 16 px here.
    const beside = (name: number) => [{ x: 0.25 + (name / 2 + 14) / 800, y: 0.5 }];
    expect(spotOf(draw(modelOf(), { pins: beside(53.5), at: at({ frame }) })[0])).toEqual([0.25, 0.5, 0]);
    act(() => render(null, root));
    expect(spotOf(draw(modelOf(), { pins: beside(61) })[0])).not.toEqual([0.25, 0.5, 0]);
  });

  it('leaves a name of two lines where one line would not fit at the free place', () => {
    // Room 1 is wide above and 65 px below; its neighbour on the line makes the name take two lines.
    const house = [...Array(20).fill('a'.repeat(40) + '##' + 'b'.repeat(38)), ...Array(20).fill('a'.repeat(13) + '#'.repeat(67))];
    const model = nextModel(null, drawingOf(house, { labels: [{ id: 1, x: 0.375, y: 0.25 }, { id: 2, x: 0.5375, y: 0.25 }] }));
    const phone = document.createElement('div');
    phone.className = 'narrow';
    const size = { width: 400, height: 200 };
    const look = (clear: Area[]) => draw(model, { clear, names: { 1: 'Living room', 2: 'Bedroom' }, at: at({ shown: size, whole: size, frame: phone }) })[0];
    expect(look([]).querySelector('.long')).not.toBeNull();
    expect(spotOf(look([{ x0: 0, y0: 0, x1: 0.5, y1: 0.5 }]))).toEqual([0.375, 0.25, 0]);
  });

  it('cuts no name for one that goes to the side', () => {
    // Six rooms, whose names share their lines.
    const row = (ids: string) => [...ids].map((id) => id.repeat(25)).join('##') + '#';
    const house = [...Array(20).fill(row('abc')), ...Array(20).fill(row('def'))];
    const across = house[0].length;
    const size = { width: 400, height: 200 };
    const names = Object.fromEntries([1, 2, 3, 4, 5, 6].map((id) => [id, id % 2 ? 'Living room' : 'Dining room']));
    const phone = document.createElement('div');
    phone.className = 'narrow';
    // The same made-up places every time.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const drawn = (model: MapModel, clear: Area[]) => {
      act(() => render(null, root));
      draw(model, { names, clear, at: at({ shown: size, whole: size, frame: phone }) });
      return [...root.querySelectorAll<HTMLElement>('.map-room')].map((one) => ({
        x: Number(one.style.getPropertyValue('--x')),
        width: Number.parseFloat(one.style.getPropertyValue('--name-width')),
        // One line of 11 letters, or its longer word.
        needs: one.querySelector('.long') ? 47 : 79,
      }));
    };
    let aside = 0;
    for (let round = 0; round < 100; round += 1) {
      const labels = [0, 1, 2, 3, 4, 5].map((at) => ({ id: at + 1, x: ((at % 3) * 27 + 5 + random() * 15) / across, y: (at < 3 ? 0.25 : 0.75) + (random() - 0.5) * 0.3 }));
      const model = nextModel(null, drawingOf(house, { labels }));
      const before = drawn(model, []);
      const after = drawn(model, labels.flatMap(({ id, x }): Area[] => (random() < 0.5 ? [] : [{ x0: x - 0.02, y0: id < 4 ? 0 : 0.5, x1: x + 0.02, y1: id < 4 ? 0.5 : 1 }])));
      aside += after.filter(({ x }, at) => Math.abs(x - before[at].x) > 0.005).length;
      after.forEach(({ width, needs }, at) => expect(width).toBeGreaterThanOrEqual(Math.min(before[at].width, needs)));
    }
    expect(aside).toBeGreaterThan(5);
  });

  it('keeps a name in its place of the home as its room gets another middle and the map grows', () => {
    draw(modelOf());
    const moved = modelOf({ labels: [{ id: 1, x: 0.2, y: 0.4 }, LABELS[1]] });
    expect(spotOf(draw(moved)[0])).toEqual([0.25, 0.5, 0]);
    // Ten columns more on the left: the same cells of the home.
    const grown = nextModel(null, drawingOf(PLAN.map((row) => '.'.repeat(10) + row), { left: 190, labels: [{ id: 1, x: 0.3, y: 0.4 }, { id: 2, x: 0.8, y: 0.5 }] }));
    expect(spotOf(draw(grown, { at: at({ shown: { width: 900, height: 400 } }) })[0]).map((one) => Math.round(one * 1000) / 1000)).toEqual([0.333, 0.5, 0]);
  });

  it('gives up a place that is covered now, and during a gesture keeps none', () => {
    draw(modelOf());
    const moved = modelOf({ labels: [{ id: 1, x: 0.2, y: 0.3 }, LABELS[1]] });
    expect(spotOf(draw(moved, { pins: [{ x: 0.25, y: 0.5 }] })[0])).toEqual([0.2, 0.3, 0]);
    // Where a pin moves it while a zoom has not settled is not kept, once it has settled it is.
    const pins = [{ x: 0.2, y: 0.32 }];
    const standing = (settled: number) => {
      draw(moved, { at: at({ scale: 1.5, settled }), pins });
      return spotOf(draw(moved)[0]);
    };
    expect(standing(1)).toEqual([0.2, 0.3, 0]);
    expect(standing(1.5)[1]).not.toBe(0.3);
  });
});

it('a tap beside a room chooses it on a drawn map, three cells away', () => {
  const plan = drawingOf(rows(['a'.repeat(10) + '#'.repeat(10), 10])).grid!;
  const toggle = vi.fn();
  const rooms = { grid: plan, toggle } as unknown as RoomChoice;
  const tap = (x: number, reach?: number) => tapRoom(rooms, x / 20, 0.5, reach);
  expect([tap(9.5), tap(11.5), tap(11.5, 3), tap(15.5, 3), tapRoom({ ...rooms, grid: null }, 0.1, 0.5, 3)]).toEqual([true, false, true, false, false]);
  expect(toggle.mock.calls).toEqual([[1], [1]]);
});
