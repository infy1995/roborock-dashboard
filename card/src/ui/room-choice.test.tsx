import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { gridOf, type MapRoomsState } from '../data/map-rooms';
import type { CleaningPayload, MapRoomsPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import type { OverlayPlace } from './map-picture';
import {
  choiceTarget,
  RoomLayer,
  roomsLabel,
  RoomTabs,
  tapRoom,
  useRoomChoice,
  type RoomChoice,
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
  seen: () => true,
  frame: document.body,
  ...more,
});

let choice: RoomChoice;
let target: HTMLElement;

/** The choice of one card: What to clean above the map's rooms, as Now draws them. */
function Probe({
  rooms,
  disabled = false,
  at = place(),
}: {
  rooms: MapRoomsState;
  disabled?: boolean;
  at?: OverlayPlace;
}) {
  choice = useRoomChoice(rooms, NAMES);
  return (
    <>
      <RoomTabs choice={choice} disabled={disabled} t={t} />
      {choice.area === 'rooms' && <RoomLayer choice={choice} place={at} disabled={disabled} t={t} />}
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
const said = () => vi.mocked(console.debug).mock.calls.map((call: unknown[]) => call.join(' '));

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('What to clean', () => {
  it('starts with the whole home, the map without names, and Clean says so itself', async () => {
    await show({ rooms: ready() });
    expect(tab('whole').getAttribute('aria-checked')).toBe('true');
    expect(tab('rooms').getAttribute('aria-checked')).toBe('false');
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms']);
    expect(target.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('What to clean');
    expect(target.querySelector('.map-room')).toBeNull();
    expect(roomsLabel(choice, t)).toBeNull();
    expect(choiceTarget(choice, null)).toBeNull();
    // One stop for the group: the chosen one.
    expect([tab('whole').tabIndex, tab('rooms').tabIndex]).toEqual([0, -1]);
  });

  it('dims Rooms with a line while the rooms of the map are not known', async () => {
    for (const rooms of [{ status: 'none' }, { status: 'unknown' }, { status: 'error', code: 'x' }] as const) {
      await show({ rooms });
      expect(tab('rooms').getAttribute('aria-disabled')).toBe('true');
      expect(tab('whole').hasAttribute('aria-disabled')).toBe(false);
      expect(texts(target, '.clean-choice-line')).toEqual(['The rooms of the map are not known yet']);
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
    expect([room(1), room(3)].map((one) => one.className)).toEqual(['map-room dim', 'map-room dim']);
    expect(roomsLabel(choice, t)).toBe('Clean: Living room');
    expect(texts(target, '.clean-tab')).toEqual(['Whole home', 'Rooms (1)']);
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

  it('clears the choice when the map changes, and stays in Rooms', async () => {
    await inRooms();
    await click(room(1));
    await show({ rooms: ready({ ...example, map: 1, version: '1111111111111111' }) });
    expect(choice.area).toBe('rooms');
    expect(choice.chosen).toEqual([]);
    expect(roomsLabel(choice, t)).toBe('Choose rooms');
    expect(said()).toContain('roborock-dashboard-card: rooms: another map; the choice is cleared');
  });

  it('keeps the rooms a new version of the same map still has', async () => {
    await inRooms();
    await click(room(1));
    await click(room(3));
    // Room 3 merged into room 2.
    const merged = { ...example, version: '2222222222222222', cells: example.cells.replaceAll('d', 'c') };
    await show({ rooms: ready(merged) });
    expect(choice.chosen).toEqual([1]);
    expect(said()).toContain('roborock-dashboard-card: rooms: %s chosen, the others left the map 1');
    await show({ rooms: ready({ ...merged, version: '3333333333333333' }) });
    expect(choice.chosen).toEqual([1]);
  });

  it('keeps the last rooms while a new version is read, and drops them when there are none', async () => {
    await inRooms();
    await click(room(1));
    await show({ rooms: { status: 'loading' } });
    expect(choice.area).toBe('rooms');
    expect(choice.chosen).toEqual([1]);
    await show({ rooms: { status: 'unknown' } });
    expect(choice.area).toBe('whole');
    expect(choice.chosen).toEqual([]);
    expect(choiceTarget(choice, null)).toBeNull();
    // The wish for Rooms is kept: the rooms come back with it.
    await show({ rooms: ready() });
    expect(choice.area).toBe('rooms');
    expect(choice.chosen).toEqual([1]);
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
