import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { gridOf } from '../data/map-rooms';
import type { CleaningPayload, MapFrame, MapRoomsPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { mount, texts } from '../testing/fake-hass';
import { EMPTY_ZONE, HOUSE, HOUSE_FRAME, houseGrid, ROOM_ZONE, THIN_ZONE } from '../testing/zones';
import {
  between,
  MAX_ZONES,
  onCells,
  placeZone,
  zoneCells,
  zoneFrame,
  zoneProblem,
  zonesCall,
  zonesLabel,
  zoneSize,
  type Zone,
} from '../data/zones';
import { addZone, keyed, sizeText, visiblePart, ZoneLayer, ZonesDialog, ZoneTool } from './zone-editor';

const t = createTranslator('en');

const FRAME = HOUSE_FRAME;
const PAYLOAD = HOUSE;
const grid = houseGrid;

const cleaning = (mode: string, passes: number | null): CleaningPayload =>
  ({
    mode,
    settings: passes === null ? [] : [{ key: 'passes', current: passes }],
  }) as unknown as CleaningPayload;

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  Object.defineProperty(Element.prototype, 'setPointerCapture', { value: vi.fn(), configurable: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).setPointerCapture;
  document.body.replaceChildren();
});

const said = () => vi.mocked(console.debug).mock.calls.map((call: unknown[]) => call.join(' '));

describe('the zones in the robot’s measure', () => {
  it('sizes a zone by the frame, in the cells the robot gets, in metres of the language', () => {
    expect(zoneSize(FRAME, ROOM_ZONE)).toEqual({ width: 2000, height: 2400 });
    expect(sizeText(FRAME, ROOM_ZONE, 'en', t)).toBe('2.0 × 2.4 m');
    expect(sizeText(FRAME, ROOM_ZONE, 'pl', createTranslator('pl'))).toBe('2,0 × 2,4 m');
    // 1.23 m rounds to the robot's cells of 50 mm: 1.25 m, shown to one decimal.
    expect(zoneSize(FRAME, [0, 0, 1.23 / 8, 0.5])).toEqual({ width: 1250, height: 3000 });
  });

  it('tells a zone the integration would refuse: too small, or over no room', () => {
    expect(zoneProblem(grid, FRAME, ROOM_ZONE)).toBeNull();
    expect(zoneProblem(grid, FRAME, THIN_ZONE)).toBe('too_small');
    expect(zoneProblem(grid, FRAME, EMPTY_ZONE)).toBe('outside_map');
    // Half a metre after the rounding is enough.
    expect(zoneProblem(grid, FRAME, [0.1, 0.1, 0.1 + 0.5 / 8, 0.5])).toBeNull();
    // A map without rooms takes a zone anywhere.
    const bare = gridOf({ ...PAYLOAD, labels: [] })!;
    expect(zoneProblem(bare, FRAME, EMPTY_ZONE)).toBeNull();
  });

  it('has a frame only where it places a zone', () => {
    expect(zoneFrame(grid)).toBe(FRAME);
    expect(zoneFrame(null)).toBeNull();
    expect(zoneFrame(gridOf({ ...PAYLOAD, frame: undefined } as unknown as MapRoomsPayload))).toBeNull();
    expect(zoneFrame(gridOf({ ...PAYLOAD, frame: { ...FRAME, a: 0 } }))).toBeNull();
    expect(zoneFrame(gridOf({ ...PAYLOAD, frame: { ...FRAME, c: Number.NaN } }))).toBeNull();
  });

  it('is sent through the frame: in fractions of the picture, with the map, the version and the passes', () => {
    const zones: Zone[] = [ROOM_ZONE, [1 / 3, 0.5, 2 / 3, 0.75]];
    expect(zonesCall(grid, zones, cleaning('vacuum', 2))).toEqual({
      action: 'zones',
      map: 0,
      map_rooms_version: 'v1',
      zones: [ROOM_ZONE, [0.333333, 0.5, 0.666667, 0.75]],
      repeat: 2,
    });
    // One pass in vac then mop, and without the settings read.
    expect(zonesCall(grid, zones, cleaning('vac_then_mop', 2)).repeat).toBe(1);
    expect(zonesCall(grid, zones, cleaning('vacuum', null)).repeat).toBe(1);
    expect(zonesCall(grid, zones, null).repeat).toBe(1);
  });

  it('labels Clean by the zones', () => {
    expect(zonesLabel([], null, t)).toBe('Draw a zone');
    expect(zonesLabel([ROOM_ZONE], null, t)).toBe('Clean: 1 zone');
    expect(zonesLabel([ROOM_ZONE, ROOM_ZONE], null, t)).toBe('Clean: 2 zones');
    expect(zonesLabel([THIN_ZONE], 'too_small', t)).toBe('A zone is too small');
    expect(zonesLabel([EMPTY_ZONE], 'outside_map', t)).toBe('A zone covers no room');
  });

  it('turns a zone into the cells of the robot as docs/websocket.md shows it', () => {
    // The example of `zones`: the robot's y one cell (+50 mm) above the frame's place.
    const example: MapFrame = { a: 8000, b: 0, c: 20000, d: 0, e: -6000, f: 28450 };
    const mm = (zone: Zone) => zoneCells(example, zone).map((cells) => cells * 50);
    expect(mm([0.1, 0.2, 0.4, 0.5])).toEqual([20800, 25500, 23200, 27300]);
    expect(mm([0.5, 0.5, 1, 1])).toEqual([24000, 22500, 28000, 25500]);
  });

  it('tells a zone that is wide enough but too short', () => {
    // 2.0 m across, 0.4 m down.
    expect(zoneSize(FRAME, [0.1, 0.1, 0.35, 0.1 + 400 / 6000])).toEqual({ width: 2000, height: 400 });
    expect(zoneProblem(grid, FRAME, [0.1, 0.1, 0.35, 0.1 + 400 / 6000])).toBe('too_small');
  });

  it('computes the cells from the places as they are sent, to six decimals', () => {
    // 24 025 mm less 1 µm: 480 cells by the kept place, 481 by the one sent (0.5).
    const odd: MapFrame = { a: 8050, b: 0, c: 20000, d: 0, e: -6050, f: 26050 };
    const x = (4025 - 0.001) / 8050;
    expect(zonesCall(gridOf({ ...PAYLOAD, frame: odd })!, [[x, 0.1, 0.9, 0.9]], null).zones[0][0]).toBe(0.5);
    expect(zoneCells(odd, [x, 0.1, 0.9, 0.9])[0]).toBe(481);
  });

  it('keeps a zone on the edges of the robot’s cells, inside the picture', () => {
    const [x1, y1, x2, y2] = onCells(FRAME, [0.1003, 0.1004, 0.3502, 0.4996]);
    // 50 mm is 1/160 of the width and 1/120 of the height.
    expect([x1 * 160, y1 * 120, x2 * 160, y2 * 120].map((cells) => Math.abs(cells - Math.round(cells)) < 1e-9)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(zoneCells(FRAME, [x1, y1, x2, y2])).toEqual(zoneCells(FRAME, [0.1003, 0.1004, 0.3502, 0.4996]));
    // An edge rounded past the picture goes to the cell inside it.
    const shifted: MapFrame = { ...FRAME, c: 20030 };
    const [left, , right] = onCells(shifted, [0, 0.1, 1, 0.5]);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(1);
    expect(zoneSize(shifted, onCells(shifted, [0, 0.1, 1, 0.5])).width).toBe(7950);
  });

  it('shows of a zone what the integration computes from what is sent, on a map an odd number of cells wide', () => {
    // 161 x 121 cells: the middle of the picture is the middle of a cell.
    const odd: MapFrame = { a: 8050, b: 0, c: 20000, d: 0, e: -6050, f: 26050 };
    const oddGrid = gridOf({ ...PAYLOAD, width: 161, height: 121, cells: 'b19481', frame: odd })!;
    /** The sides in mm as control.py computes them from the places sent. */
    const computed = (zone: Zone) => {
      const [sent] = zonesCall(oddGrid, [zone], null).zones;
      const cells = (mm: number) => Math.sign(mm / 50) * Math.floor(Math.abs(mm / 50) + 0.5);
      const xs = [cells(8050 * sent[0] + 20000), cells(8050 * sent[2] + 20000)];
      const ys = [cells(-6050 * sent[1] + 26050 + 50), cells(-6050 * sent[3] + 26050 + 50)];
      return { width: Math.abs(xs[1] - xs[0]) * 50, height: Math.abs(ys[1] - ys[0]) * 50 };
    };
    let [zone] = addZone(oddGrid, odd, [])!;
    expect(zoneSize(odd, zone)).toEqual({ width: 2000, height: 2000 });
    // Shift+Left as the layer keeps it (on the cells), down to half a metre.
    for (let step = 0; step < 15; step += 1) {
      zone = onCells(odd, keyed(odd, zone, 'ArrowLeft', true)!);
      expect(zoneSize(odd, zone)).toEqual(computed(zone));
    }
    expect(sizeText(odd, zone, 'en', t)).toBe('0.5 × 2.0 m');
    expect(zoneProblem(oddGrid, odd, zone)).toBeNull();
  });

  it('adds a zone of 2 m in the middle of the map on the screen, clear of the others, and none past five', () => {
    expect(placeZone(grid, FRAME, []).map((place) => Number(place.toFixed(9)))).toEqual([0.375, 0.333333333, 0.625, 0.666666667]);
    // Clear of the first, beside it with a gap, still over a room.
    const first = placeZone(grid, FRAME, []);
    const second = placeZone(grid, FRAME, [first]);
    // Apart, so that their handles and × do not meet.
    expect(second[2] < first[0] || second[0] > first[2] || second[3] < first[1] || second[1] > first[3]).toBe(true);
    expect(zoneSize(FRAME, second)).toEqual({ width: 2000, height: 2000 });
    expect(zoneProblem(grid, FRAME, second)).toBeNull();
    // A zoomed map: in the part on the screen, no larger than it.
    const zoomed = placeZone(grid, FRAME, [], [0.5, 0.5, 1, 1]);
    expect(zoomed[0]).toBeGreaterThanOrEqual(0.5);
    expect(zoomed[1]).toBeGreaterThanOrEqual(0.5);
    // In the middle of that part.
    expect(zoomed.map((place) => Number(place.toFixed(6)))).toEqual([0.625, 0.583333, 0.875, 0.916667]);
    const close = placeZone(grid, FRAME, [], [0.6, 0.6, 0.7, 0.7]);
    expect(close[0]).toBeGreaterThanOrEqual(0.6);
    expect(close[2]).toBeLessThanOrEqual(0.7);
    // A room before no room: the middle of this part is over none (the upper right quarter).
    const roomy = placeZone(grid, FRAME, [], [0.4, 0, 1, 0.5]);
    expect(zoneProblem(grid, FRAME, roomy)).toBeNull();
    expect(roomy[0]).toBeGreaterThanOrEqual(0.4);
    // Not against another zone, where its handles and × would meet: a gap.
    const above: Zone = [0.375, 0, 0.625, 1 / 3];
    const below = placeZone(grid, FRAME, [above]);
    expect(below[1] > above[3] + 0.01 || below[2] < above[0] - 0.01 || below[0] > above[2] + 0.01).toBe(true);
    // No free place: the middle anyway.
    expect(placeZone(grid, FRAME, [[0, 0, 1, 1]])).toEqual(first);
    let zones: Zone[] = [];
    for (let i = 0; i < MAX_ZONES; i += 1) {
      zones = addZone(grid, FRAME, zones)!;
    }
    expect(zones).toHaveLength(5);
    expect(addZone(grid, FRAME, zones)).toBeNull();
  });

  it('moves a zone a step of 10 cm by a key, and with Shift its lower right corner, kept on the picture', () => {
    const [x1, y1, x2, y2] = ROOM_ZONE;
    expect(keyed(FRAME, ROOM_ZONE, 'ArrowRight', false)).toEqual([x1 + 0.0125, y1, x2 + 0.0125, y2]);
    expect(keyed(FRAME, ROOM_ZONE, 'ArrowUp', false)![1]).toBeCloseTo(y1 - 100 / 6000);
    expect(keyed(FRAME, ROOM_ZONE, 'ArrowDown', true)).toEqual([x1, y1, x2, y2 + 100 / 6000]);
    expect(keyed(FRAME, ROOM_ZONE, 'Enter', false)).toBeNull();
    // Never off the picture, never past its other corner.
    expect(keyed(FRAME, [0.9, 0, 1, 0.5], 'ArrowRight', false)).toEqual([0.9, 0, 1, 0.5]);
    expect(keyed(FRAME, [0.1, 0.1, 0.105, 0.5], 'ArrowLeft', true)).toEqual([0.1, 0.1, 0.1 + 50 / 8000, 0.5]);
    expect(between(0.5, 0.6, -1, 0.2)).toEqual([0, 0.2, 0.5, 0.6]);
  });
});

/** The picture's box on the screen: 400 x 300 at (0, 0), unless zoomed. */
let box = new DOMRect(0, 0, 400, 300);
let changes: [Zone[], string][] = [];
/** What the layer said last of a drag under way. */
let dragging = false;

/** The zones over a map, as Now draws them, kept as they change. */
function Field({
  start = [],
  editable = true,
  disabled = false,
  on = grid,
  single = false,
  language = 'en',
  drawing = false,
}: {
  start?: Zone[];
  editable?: boolean;
  disabled?: boolean;
  on?: typeof grid;
  single?: boolean;
  language?: string;
  /** An <svg class="map"> where the picture stands. */
  drawing?: boolean;
}) {
  const [zones, setZones] = useState<Zone[]>(start);
  return (
    <div class="map-view">
      <div class="map-zoom">
        {drawing ? <svg class="map" /> : <img class="map" />}
        <ZoneLayer
          zones={zones}
          grid={on}
          frame={FRAME}
          editable={editable}
          disabled={disabled}
          single={single}
          onDragging={(on) => (dragging = on)}
          onChange={(next, why) => {
            changes.push([next, why]);
            setZones(next);
          }}
          language={language}
          t={createTranslator(language)}
        />
      </div>
      <ZoneTool kind="add" disabled={disabled || zones.length >= MAX_ZONES} onPress={(view) => setZones(addZone(grid, FRAME, zones, view)!)} t={t} />
    </div>
  );
}

async function field(props: Parameters<typeof Field>[0] = {}) {
  changes = [];
  box = new DOMRect(0, 0, 400, 300);
  const root = await mount(<Field {...props} />);
  vi.spyOn(root.querySelector('.map')!, 'getBoundingClientRect').mockImplementation(() => box);
  return root;
}

const layer = (root: ParentNode) => root.querySelector<HTMLElement>('.zone-layer')!;
const zone = (root: ParentNode, index: number) => root.querySelector<HTMLElement>(`.map-zone[data-zone="${index}"]`)!;
const handle = (root: ParentNode, index: number, corner: string) =>
  zone(root, index).querySelector<HTMLElement>(`.zone-handle[data-corner="${corner}"]`)!;
const shownZones = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.map-zone')].map((one) =>
    ['--x1', '--y1', '--x2', '--y2'].map((name) => Number(one.style.getPropertyValue(name))),
  );

it('is cut a little beyond the map, but not once the map is zoomed or moved, which the view cuts', async () => {
  const root = await field();
  expect(layer(root).closest('.map-zoom > .map-cut.zones-cut')).not.toBeNull();
  expect(STYLES).toContain('.map-view.zoomed .zones-cut {\n  overflow: visible;');
});

it('writes the size of a zone in the right half of the map from its right corner, also while it is dragged', async () => {
  const atRight = (root: ParentNode) => [...root.querySelectorAll('.map-zone')].map((one) => one.classList.contains('at-right'));
  const root = await field({ start: [ROOM_ZONE, EMPTY_ZONE] });
  expect(atRight(root)).toEqual([false, true]);
  await pointer(zone(root, 0), 'pointerdown', 80, 80);
  await pointer(zone(root, 0), 'pointermove', 280, 80);
  expect(atRight(root)).toEqual([true, true]);
  // The half of the map, not of its picture: here its rooms are in the left half of it.
  const narrow = gridOf({ ...PAYLOAD, cells: 'b80a80'.repeat(120) })!;
  expect(atRight(await field({ start: [ROOM_ZONE, [0.3, 0.1, 0.4, 0.5]], on: narrow }))).toEqual([false, true]);
});

const fire = (target: Element, event: Event) =>
  act(() => {
    target.dispatchEvent(event);
  });

const pointer = (target: Element, type: string, x: number, y: number, { pointerType = 'mouse', button = 0 } = {}) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: 1 } });
  return fire(target, event);
};

/** A drag of the mouse from a place on `target` to others, let go at the last. */
async function drag(target: Element, from: [number, number], ...to: [number, number][]) {
  await pointer(target, 'pointerdown', ...from);
  for (const at of to) {
    await pointer(target, 'pointermove', ...at);
  }
  await pointer(target, 'pointerup', ...to[to.length - 1]);
}

type Finger = [id: number, x: number, y: number];
function touch(target: Element, type: string, touches: Finger[], cancelable = true) {
  const event = new Event(type, { bubbles: true, cancelable });
  const list = touches.map(([identifier, clientX, clientY]) => ({ identifier, clientX, clientY }));
  Object.defineProperties(event, { touches: { value: list }, changedTouches: { value: list } });
  return fire(target, event).then(() => event);
}

describe('drawing the zones on the map', () => {
  it('draws a zone with a drag of the mouse, in fractions of the picture, with its number and size', async () => {
    const root = await field();
    await drag(layer(root), [40, 30], [100, 100], [140, 150]);
    expect(changes).toEqual([[[ROOM_ZONE], 'drawn']]);
    expect(shownZones(root)).toEqual([[...ROOM_ZONE]]);
    expect(texts(root, '.zone-number')).toEqual(['1']);
    expect(texts(root, '.zone-size')).toEqual(['2.0 × 2.4 m']);
    expect(zone(root, 0).getAttribute('aria-label')).toBe('Zone 1, 2.0 × 2.4 m');
    expect(said()).toContain('roborock-dashboard-card: zones: %s; %s drawn drawn 1');
  });

  it('draws in fractions of the picture whatever the zoom', async () => {
    const root = await field();
    // Zoomed twice, the picture's middle at the top left of the view.
    box = new DOMRect(-400, -300, 800, 600);
    await drag(layer(root), [0, 0], [100, 150]);
    expect(changes[0][0]).toEqual([[0.5, 0.5, 0.625, 0.75]]);
    expect(texts(root, '.zone-size')).toEqual(['1.0 × 1.5 m']);
  });

  it('shows the zone while it is drawn, and changes nothing for a press that does not stray', async () => {
    const root = await field();
    await pointer(layer(root), 'pointerdown', 40, 30);
    await pointer(layer(root), 'pointermove', 140, 150);
    expect(shownZones(root)).toEqual([[...ROOM_ZONE]]);
    expect(changes).toEqual([]);
    await pointer(layer(root), 'pointerup', 140, 150);
    await drag(layer(root), [200, 200], [203, 202]);
    expect(changes).toHaveLength(1);
    // A finger's pointer events and another button are not the mouse's.
    await pointer(layer(root), 'pointerdown', 10, 10, { pointerType: 'touch' });
    await pointer(layer(root), 'pointerdown', 10, 10, { button: 2 });
    await pointer(layer(root), 'pointermove', 200, 200);
    await pointer(layer(root), 'pointerup', 200, 200);
    expect(changes).toHaveLength(1);
  });

  it('keeps nothing of a drag that was cancelled', async () => {
    const root = await field();
    await pointer(layer(root), 'pointerdown', 40, 30);
    await pointer(layer(root), 'pointermove', 140, 150);
    await pointer(layer(root), 'pointercancel', 140, 150);
    expect(changes).toEqual([]);
    expect(shownZones(root)).toEqual([]);
    expect(said()).toContain('roborock-dashboard-card: zones: a drag was cut off; nothing changed');
  });

  it('resizes a zone from a corner, the opposite corner kept', async () => {
    const root = await field({ start: [ROOM_ZONE] });
    await drag(handle(root, 0, 'se'), [140, 150], [200, 210]);
    expect(changes.at(-1)).toEqual([[[0.1, 0.1, 0.5, 0.7]], 'resized']);
    await drag(handle(root, 0, 'nw'), [40, 30], [20, 15]);
    expect(changes.at(-1)![0]).toEqual([[0.05, 0.05, 0.5, 0.7]]);
    // Past the other corner it turns over.
    await drag(handle(root, 0, 'ne'), [200, 15], [0, 300]);
    expect(changes.at(-1)![0]).toEqual([[0, 0.7, 0.05, 1]]);
  });

  it('moves a zone from inside, kept whole on the picture', async () => {
    const root = await field({ start: [ROOM_ZONE, EMPTY_ZONE] });
    await drag(zone(root, 0), [80, 90], [120, 120]);
    const [moved] = changes.at(-1)!;
    expect(moved[0].map((v) => Number(v.toFixed(6)))).toEqual([0.2, 0.2, 0.45, 0.6]);
    expect(moved[1]).toEqual(EMPTY_ZONE);
    expect(changes.at(-1)![1]).toBe('moved');
    await drag(zone(root, 0), [100, 100], [1000, 100]);
    expect(changes.at(-1)![0][0].map((v) => Number(v.toFixed(6)))).toEqual([0.75, 0.2, 1, 0.6]);
  });

  it('removes a zone with its ×, and the focus goes to the next zone, then to Add zone', async () => {
    const root = await field({ start: [ROOM_ZONE, EMPTY_ZONE] });
    await act(() => root.querySelector<HTMLElement>('.map-zone[data-zone="0"] .zone-remove')!.click());
    expect(changes).toEqual([[[EMPTY_ZONE], 'removed']]);
    expect(root.querySelectorAll('.map-zone')).toHaveLength(1);
    zone(root, 0).focus();
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    expect(changes.at(-1)).toEqual([[], 'removed']);
    expect(document.activeElement).toBe(root.querySelector('.map-tool-add'));
    expect(root.querySelector('.zone-remove')).toBeNull();
  });

  it('gives the focus of a removed zone to the one now in its place', async () => {
    const root = await field({ start: [ROOM_ZONE, EMPTY_ZONE, THIN_ZONE] });
    zone(root, 1).focus();
    await fire(zone(root, 1), new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    expect(changes.at(-1)![0]).toEqual([ROOM_ZONE, THIN_ZONE]);
    expect(document.activeElement).toBe(zone(root, 1));
    // The last one: the one before.
    await fire(zone(root, 1), new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(zone(root, 0));
  });

  it('draws at most five zones; Add zone is disabled then', async () => {
    const five: Zone[] = Array.from({ length: 5 }, (_, i) => [0.05 + i * 0.15, 0.55, 0.15 + i * 0.15, 0.95]);
    const root = await field({ start: five.slice(0, 4) });
    await drag(layer(root), [10, 10], [100, 100]);
    expect(changes.at(-1)![0]).toHaveLength(5);
    expect(root.querySelector('.map-tool-add')!.getAttribute('aria-disabled')).toBe('true');
    await drag(layer(root), [10, 10], [100, 100]);
    expect(changes).toHaveLength(1);
    expect(root.querySelectorAll('.map-zone')).toHaveLength(5);
    expect(said()).toContain('roborock-dashboard-card: zones: %s drawn already; no more 5');
    // Moving one is still a drag of its own.
    await drag(zone(root, 0), [40, 200], [60, 200]);
    expect(changes).toHaveLength(2);
  });

  it('marks a zone too small or over no room, and says so', async () => {
    const root = await field({ start: [ROOM_ZONE, THIN_ZONE, EMPTY_ZONE] });
    expect([...root.querySelectorAll('.map-zone')].map((one) => one.classList.contains('invalid'))).toEqual([false, true, true]);
    expect(texts(root, '.zone-size')).toEqual(['2.0 × 2.4 m', '0.4 × 2.4 m, too small', '2.4 × 2.1 m, no room']);
  });

  it('moves and resizes the focused zone by the arrow keys, which do not reach the map', async () => {
    const root = await field({ start: [ROOM_ZONE] });
    const outside = vi.fn();
    root.addEventListener('keydown', outside);
    zone(root, 0).focus();
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(changes.at(-1)).toEqual([[[0.1125, 0.1, 0.3625, 0.5]], 'moved by a key']);
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
    expect(changes.at(-1)).toEqual([[[0.1125, 0.1, 0.35, 0.5]], 'resized by a key']);
    expect(outside).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(zone(root, 0));
    // Not with Ctrl, nor another key.
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true, cancelable: true }));
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    expect(changes).toHaveLength(2);
    expect(outside).toHaveBeenCalledTimes(2);
  });

  it('keeps the zones it changes on the edges of the robot’s cells', async () => {
    const root = await field();
    // 41 px of 400 is no edge of a cell (1/160): kept on the nearest one.
    await drag(layer(root), [41, 31], [141, 151]);
    const [[kept]] = changes.at(-1)!;
    expect(kept.map((place, at) => Math.abs(place * (at % 2 ? 120 : 160) - Math.round(place * (at % 2 ? 120 : 160))) < 1e-9)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(kept).toEqual(onCells(FRAME, [41 / 400, 31 / 300, 141 / 400, 151 / 300]));
  });

  it('puts the zone of Add zone in the part of the map on the screen', async () => {
    const root = await field();
    // Zoomed twice on the lower right quarter of the picture.
    box = new DOMRect(-400, -300, 800, 600);
    vi.spyOn(root.querySelector('.map-view')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
    expect(visiblePart(root.querySelector('.map-tool-add'))).toEqual([0.5, 0.5, 1, 1]);
    await act(() => root.querySelector<HTMLElement>('.map-tool-add')!.click());
    expect(shownZones(root)).toEqual([[...placeZone(grid, FRAME, [], [0.5, 0.5, 1, 1])]]);
    expect(shownZones(root)[0][0]).toBeGreaterThanOrEqual(0.5);
    // Not laid out: the whole picture.
    expect(visiblePart(null)).toEqual([0, 0, 1, 1]);
  });

  it('moves the focus of a zone or its button that goes to Zones, then the Clean section, then the map', async () => {
    function Choice({ zones, tool, tab }: { zones: Zone[]; tool: boolean; tab: boolean }) {
      return (
        <div class="map-view">
          {tab && <button class="clean-tab" data-area="zones" />}
          <div class="part-controls" />
          <div class="map-zoom">
            <img class="map" />
            <ZoneLayer zones={zones} grid={grid} frame={FRAME} editable language="en" t={t} />
          </div>
          {tool && <ZoneTool kind="add" disabled={false} onPress={() => {}} t={t} />}
        </div>
      );
    }
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const root = await mount(<Choice zones={[ROOM_ZONE]} tool tab />);
    // The map or its rooms changed: the zones go, the focus goes to Zones.
    zone(root, 0).focus();
    await mount(<Choice zones={[]} tool tab />, root);
    await settle();
    expect(document.activeElement).toBe(root.querySelector('.clean-tab'));
    expect(said()).toContain('roborock-dashboard-card: %s: the focused %s went; the focus goes to %s zones zone Zones');
    // The × of a zone has the focus when the zones go: the same.
    await mount(<Choice zones={[ROOM_ZONE]} tool tab />, root);
    root.querySelector<HTMLElement>('.zone-remove')!.focus();
    await mount(<Choice zones={[]} tool tab />, root);
    await settle();
    expect(document.activeElement).toBe(root.querySelector('.clean-tab'));
    // Add zone goes (Zones left): without the tab, to the Clean section.
    root.querySelector<HTMLElement>('.map-tool-add')!.focus();
    await mount(<Choice zones={[]} tool={false} tab={false} />, root);
    await settle();
    expect(document.activeElement).toBe(root.querySelector('.part-controls'));
    expect(said()).toContain('roborock-dashboard-card: %s: the focused %s went; the focus goes to %s zones Add zone the Clean section');
    // A focus elsewhere stays.
    await mount(<Choice zones={[ROOM_ZONE]} tool tab={false} />, root);
    root.querySelector<HTMLElement>('.map-tool-add')!.focus();
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    await mount(<Choice zones={[]} tool={false} tab={false} />, root);
    await settle();
    expect(document.activeElement).toBe(outside);
  });

  it('gives the focus to a zone that Add zone put on the map', async () => {
    const root = await field({ start: [ROOM_ZONE] });
    const add = root.querySelector<HTMLElement>('.map-tool-add')!;
    add.focus();
    await act(() => add.click());
    expect(root.querySelectorAll('.map-zone')).toHaveLength(2);
    expect(document.activeElement).toBe(zone(root, 1));
  });

  it('draws with one finger, and a second finger leaves the drawing to the map', async () => {
    const root = await field();
    await touch(layer(root), 'touchstart', [[1, 40, 30]]);
    const move = await touch(layer(root), 'touchmove', [[1, 140, 150]]);
    expect(move.defaultPrevented).toBe(true);
    await touch(layer(root), 'touchend', []);
    expect(changes).toEqual([[[ROOM_ZONE], 'drawn']]);
    // A second finger: nothing kept of that drag.
    await touch(layer(root), 'touchstart', [[2, 200, 200]]);
    await touch(layer(root), 'touchmove', [[2, 300, 250]]);
    await touch(layer(root), 'touchstart', [[2, 300, 250], [3, 100, 100]]);
    await touch(layer(root), 'touchmove', [[2, 310, 260], [3, 90, 90]]);
    await touch(layer(root), 'touchend', []);
    expect(changes).toHaveLength(1);
    expect(shownZones(root)).toEqual([[...ROOM_ZONE]]);
    // Also when the fingers are lifted before they move.
    await touch(layer(root), 'touchstart', [[7, 200, 200]]);
    await touch(layer(root), 'touchmove', [[7, 300, 250]]);
    await touch(layer(root), 'touchstart', [[7, 300, 250], [8, 100, 100]]);
    await touch(layer(root), 'touchend', []);
    expect(changes).toHaveLength(1);
    // A cancel keeps nothing either; another finger's move is not this one's.
    await touch(layer(root), 'touchstart', [[4, 200, 200]]);
    await touch(layer(root), 'touchmove', [[5, 300, 250]]);
    await touch(layer(root), 'touchstart', [[6, 200, 200]]);
    await touch(layer(root), 'touchmove', [[6, 300, 250]], false);
    await touch(layer(root), 'touchcancel', []);
    expect(changes).toHaveLength(1);
  });

  it('ends a drag without a change when the settings start to wait or editing ends under it', async () => {
    for (const props of [{ disabled: true }, { editable: false }]) {
      const root = await field();
      await pointer(layer(root), 'pointerdown', 40, 30);
      await pointer(layer(root), 'pointermove', 140, 150);
      expect(shownZones(root)).toHaveLength(1);
      await mount(<Field {...props} />, root);
      expect(shownZones(root)).toEqual([]);
      await pointer(layer(root), 'pointerup', 140, 150);
      expect(changes).toEqual([]);
      expect(said()).toContain('roborock-dashboard-card: zones: a drag was cut off; nothing changed');
      document.body.replaceChildren();
    }
  });

  it('ends a drag of one finger when a second one touches the map outside the zones', async () => {
    const root = await field();
    await touch(layer(root), 'touchstart', [[1, 40, 30]]);
    await touch(layer(root), 'touchmove', [[1, 140, 150]]);
    // The second finger on the map's margin, not on this layer.
    await touch(root.querySelector('.map-view')!, 'touchstart', [[1, 140, 150], [2, 390, 290]]);
    expect(shownZones(root)).toEqual([]);
    await touch(layer(root), 'touchend', []);
    expect(changes).toEqual([]);
  });

  it('resizes from a handle with a finger', async () => {
    const root = await field({ start: [ROOM_ZONE] });
    await touch(handle(root, 0, 'se'), 'touchstart', [[1, 140, 150]]);
    await touch(handle(root, 0, 'se'), 'touchmove', [[1, 200, 210]]);
    await touch(handle(root, 0, 'se'), 'touchend', []);
    expect(changes).toEqual([[[[0.1, 0.1, 0.5, 0.7]], 'resized']]);
  });

  it('takes nothing read-only, nor while the settings wait', async () => {
    const still = await field({ start: [ROOM_ZONE], editable: false });
    expect(layer(still).classList.contains('editing')).toBe(false);
    expect(still.querySelector('.zone-handle, .zone-remove, .map-zone[tabindex]')).toBeNull();
    expect(zone(still, 0).getAttribute('aria-hidden')).toBe('true');
    await drag(layer(still), [10, 10], [100, 100]);
    document.body.replaceChildren();
    const waiting = await field({ start: [ROOM_ZONE], disabled: true });
    await drag(layer(waiting), [200, 10], [300, 100]);
    await drag(handle(waiting, 0, 'se'), [140, 150], [200, 210]);
    zone(waiting, 0).focus();
    await fire(zone(waiting, 0), new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await act(() => waiting.querySelector<HTMLElement>('.zone-remove')!.click());
    expect(changes).toEqual([]);
  });

  it('ends a drag without a change when the map changes under it', async () => {
    const root = await field();
    await pointer(layer(root), 'pointerdown', 40, 30);
    await pointer(layer(root), 'pointermove', 140, 150);
    const other = gridOf({ ...PAYLOAD, version: 'v2' })!;
    await act(() => render(<Field on={other} />, root));
    expect(shownZones(root)).toEqual([]);
    await pointer(layer(root), 'pointerup', 140, 150);
    expect(changes).toEqual([]);
  });

  it('draws nothing before the picture is laid out', async () => {
    const root = await field();
    box = new DOMRect(0, 0, 0, 0);
    await drag(layer(root), [40, 30], [140, 150]);
    expect(changes).toEqual([]);
  });
});

describe('the zones on a drawing in place of the picture', () => {
  it('draws a zone with a drag of the mouse, in fractions of the drawing', async () => {
    const root = await field({ drawing: true });
    await drag(layer(root), [40, 30], [100, 100], [140, 150]);
    expect(changes).toEqual([[[ROOM_ZONE], 'drawn']]);
  });

  it('puts the zone of Add zone in the part of the drawing on the screen', async () => {
    const root = await field({ drawing: true });
    // Zoomed twice: the view shows the lower right quarter of the drawing.
    box = new DOMRect(-400, -300, 800, 600);
    vi.spyOn(root.querySelector('.map-view')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
    await act(() => root.querySelector<HTMLElement>('.map-tool-add')!.click());
    expect(shownZones(root)).toEqual([[...placeZone(grid, FRAME, [], [0.5, 0.5, 1, 1])]]);
  });
});

describe('the one area added to a clean', () => {
  it('is drawn without a number and without its ×, and a new drag replaces it', async () => {
    const root = await field({ single: true, start: [ROOM_ZONE] });
    expect(root.querySelector('.zone-number, .zone-remove')).toBeNull();
    expect(zone(root, 0).getAttribute('aria-label')).toBe('Added area, 2.0 × 2.4 m');
    await pointer(layer(root), 'pointerdown', 240, 180);
    expect(dragging).toBe(false);
    await pointer(layer(root), 'pointermove', 340, 240);
    // Only the new one shows while it is drawn.
    expect(shownZones(root)).toEqual([[0.6, 0.6, 0.85, 0.8]]);
    expect(dragging).toBe(true);
    await pointer(layer(root), 'pointerup', 340, 240);
    expect(shownZones(root)).toEqual([[0.6, 0.6, 0.85, 0.8]]);
    expect([changes.length, changes[0][1], dragging]).toEqual([1, 'drawn', false]);
  });

  it('stays as it was before a drag that a new grid cut off', async () => {
    const root = await field({ single: true, start: [ROOM_ZONE] });
    await pointer(layer(root), 'pointerdown', 240, 180);
    await pointer(layer(root), 'pointermove', 340, 240);
    await act(() => render(<Field single on={gridOf({ ...PAYLOAD, version: 'v2' })!} />, root));
    expect([shownZones(root), dragging]).toEqual([[[...ROOM_ZONE]], false]);
    await pointer(layer(root), 'pointerup', 340, 240);
    expect(changes).toEqual([]);
  });

  it('speaks of an area, not of a zone', async () => {
    const root = await field({ single: true, start: [ROOM_ZONE], language: 'pl' });
    expect(zone(root, 0).getAttribute('aria-description')).toBe(
      'Strzałki go przesuwają, Shift ze strzałkami zmienia jego rozmiar, Delete go usuwa',
    );
    await drag(handle(root, 0, 'se'), [140, 150], [60, 60]);
    expect(root.querySelector('.zone-label')!.textContent).toBe('0,4 × 0,6 m, za mały');
  });

  it('is resized, moved and removed as a zone is', async () => {
    const root = await field({ single: true, start: [ROOM_ZONE] });
    await drag(handle(root, 0, 'se'), [140, 150], [180, 180]);
    expect(shownZones(root)).toEqual([[0.1, 0.1, 0.45, 0.6]]);
    await fire(zone(root, 0), new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(shownZones(root)).toEqual([]);
  });
});

describe('the zones full screen', () => {
  let kept: Zone[][] = [];
  let closed = 0;

  function Phone({ zones = [ROOM_ZONE], showing = 1, wanted = true }: { zones?: Zone[]; showing?: number; wanted?: boolean }) {
    const dialog = useRef<HTMLDialogElement>(null);
    return (
      <ZonesDialog
        dialogRef={dialog}
        wanted={wanted}
        showing={showing}
        zones={zones}
        grid={grid}
        frame={FRAME}
        disabled={false}
        onDone={(next) => kept.push(next)}
        onClose={() => (closed += 1)}
        map={(zoneLayer, hint, tools) => (
          <div class="map-view">
            <div class="map-zoom">
              <img class="map" />
              {zoneLayer}
            </div>
            <span class="map-hint">{hint}</span>
            <div class="map-tools">{tools}</div>
          </div>
        )}
        language="en"
        t={t}
      />
    );
  }

  beforeEach(() => {
    kept = [];
    closed = 0;
  });

  it('opens over the window with Close, the count and Done, and keeps what Done keeps', async () => {
    const root = await mount(<Phone />);
    const dialog = root.querySelector<HTMLDialogElement>('dialog.zones-dialog')!;
    expect(dialog.open).toBe(true);
    expect(texts(root, '.zones-head h2')).toEqual(['Zones (1)']);
    expect(texts(root, '.map-hint')).toEqual(['Drag a finger to draw a zone']);
    expect(texts(root, '.zones-note')).toEqual(['Up to 5 zones. Two fingers move and zoom the map.']);
    expect(root.querySelector('.map-zone')!.matches('[tabindex]')).toBe(true);
    await act(() => root.querySelector<HTMLElement>('.map-tool-add')!.click());
    expect(texts(root, '.zones-head h2')).toEqual(['Zones (2)']);
    await act(() => root.querySelector<HTMLElement>('.zones-done')!.click());
    // The dialog says it closed a task later.
    await act(() => new Promise((done) => setTimeout(done)));
    expect(kept).toEqual([[ROOM_ZONE, placeZone(grid, FRAME, [ROOM_ZONE])]]);
    expect(dialog.open).toBe(false);
    expect(closed).toBe(1);
    expect(said()).toContain('roborock-dashboard-card: zones: done; %s kept 2');
  });

  it('drops the changes on Close, and opens again from the zones kept', async () => {
    const root = await mount(<Phone />);
    await act(() => root.querySelector<HTMLElement>('.zone-remove')!.click());
    expect(texts(root, '.zones-head h2')).toEqual(['Zones']);
    await act(() => root.querySelector<HTMLElement>('.zones-head .icon-button')!.click());
    await act(() => new Promise((done) => setTimeout(done)));
    expect(kept).toEqual([]);
    expect(closed).toBe(1);
    await act(() => render(<Phone showing={2} />, root));
    expect(root.querySelectorAll('.map-zone')).toHaveLength(1);
  });

  it('gives the focus to Zones when it goes or closes while it holds it', async () => {
    const settle = () => act(() => new Promise((done) => setTimeout(done)));
    const host = await mount(
      <div>
        <button class="clean-tab" data-area="zones" />
        <Phone />
      </div>,
    );
    // The card widened: the full screen goes with the focus in it.
    zone(host, 0).focus();
    await mount(
      <div>
        <button class="clean-tab" data-area="zones" />
      </div>,
      host,
    );
    await settle();
    expect(document.activeElement).toBe(host.querySelector('.clean-tab'));
    expect(said()).toContain('roborock-dashboard-card: %s: the focused %s went; the focus goes to %s zones full screen Zones');
    document.body.replaceChildren();
    // Closed with nothing to give the focus back to.
    const again = await mount(
      <div>
        <button class="clean-tab" data-area="zones" />
        <Phone />
      </div>,
    );
    await act(() => again.querySelector<HTMLElement>('.zones-head .icon-button')!.click());
    (document.activeElement as HTMLElement).blur();
    await settle();
    expect(document.activeElement).toBe(again.querySelector('.clean-tab'));
  });

  it('says when no more zones go, and Add zone is disabled', async () => {
    const five: Zone[] = Array.from({ length: 5 }, () => ROOM_ZONE);
    const root = await mount(<Phone zones={five} />);
    expect(texts(root, '.map-hint')).toEqual(['Up to 5 zones; remove one to draw another']);
    expect(root.querySelector('.map-tool-add')!.getAttribute('aria-disabled')).toBe('true');
  });
});
