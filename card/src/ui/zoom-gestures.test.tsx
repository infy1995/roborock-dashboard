import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { mount } from '../testing/fake-hass';
import { MapPicture, type Picture, type ShapeMemory } from './map-picture';
import { MAX_SCALE, WHOLE, type Zoom } from './zoom';
import { useZoomGestures, WHEEL_REST } from './zoom-gestures';
import type { ZoomMemory } from './zoom-store';

const t = createTranslator('en');
const TWICE: Zoom = { scale: 2, x: 0.5, y: 0.5 };

let failed: Set<string>;
let shape: ShapeMemory;
let memory: ZoomMemory;
let capture: ReturnType<typeof vi.fn>;

beforeEach(() => {
  failed = new Set();
  shape = {};
  memory = { places: new Map() };
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  // jsdom lays nothing out and captures no pointer. The view is 200 x 100.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100));
  capture = vi.fn();
  Object.defineProperty(Element.prototype, 'setPointerCapture', {
    value: capture,
    configurable: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).setPointerCapture;
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.body.replaceChildren();
});

const element = ({
  url = '/a?_=1',
  fixed = false,
  picture,
  entity = 'image.map',
}: { url?: string; fixed?: boolean; picture?: Picture | 'held'; entity?: string } = {}) => (
  <MapPicture
    picture={picture ?? { url, name: 'Downstairs' }}
    failed={failed}
    shape={shape}
    entity={entity}
    zoom={memory}
    fixed={fixed}
    t={t}
  />
);

const view = (root: ParentNode) => root.querySelector<HTMLElement>('.map-view')!;
const image = (root: ParentNode) => root.querySelector<HTMLImageElement>('img.map')!;
const zoom = () => memory.places.get('image.map') ?? WHOLE;

const fire = async (target: Element, event: Event) => {
  await act(() => {
    target.dispatchEvent(event);
  });
  return event;
};

/** The card with its picture loaded, zoomed as given. */
async function shown({ at, fixed }: { at?: Zoom; fixed?: boolean } = {}) {
  if (at) {
    memory.places.set('image.map', at);
  }
  const root = await mount(element({ fixed }));
  await fire(image(root), new Event('load'));
  return root;
}

/** A wheel event over the top left corner, and whether the card took it. */
async function wheel(target: Element, init: WheelEventInit) {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  return (await fire(target, event)).defaultPrevented;
}

/** A pointer event of the primary button of a mouse, unless told otherwise. */
const pointer = (
  target: Element,
  type: string,
  {
    x = 0,
    y = 0,
    button = 0,
    buttons = 1,
    pointerType = 'mouse',
    pointerId = 1,
  }: Partial<Record<'x' | 'y' | 'button' | 'buttons' | 'pointerId', number>> & {
    pointerType?: string;
  } = {},
) => {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button, buttons });
  Object.defineProperties(event, {
    pointerType: { value: pointerType },
    pointerId: { value: pointerId },
  });
  return fire(target, event);
};

const doubleClick = (target: Element) => fire(target, new MouseEvent('dblclick', { bubbles: true }));

/** The scale, and that the top left of the view still shows the top left of the map. */
function expectZoomedAtTopLeft(scale: number) {
  expect(zoom().scale).toBeCloseTo(scale);
  expect(zoom().x).toBeCloseTo(0.5 / scale);
  expect(zoom().y).toBeCloseTo(0.5 / scale);
}

describe('map zoom with the wheel', () => {
  it('zooms by Ctrl and the wheel, around the pointer', async () => {
    const root = await shown();
    expect(await wheel(image(root), { ctrlKey: true, deltaY: -100 })).toBe(true);
    expectZoomedAtTopLeft(Math.exp(0.25));
  });

  it('keeps the point under the pointer, wherever the view is', async () => {
    const root = await shown();
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(
      new DOMRect(50, 20, 200, 100),
    );
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 50, clientY: 20 });
    expectZoomedAtTopLeft(Math.exp(0.25));
  });

  it('leaves out a border under the view, where the legend of a past map stands', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(125);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 200, 125));
    const root = await shown();
    // The lower left corner of the map, not of the border.
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 0, clientY: 100 });
    const scale = Math.exp(0.25);
    const place = zoom();
    expect(place.scale).toBeCloseTo(scale);
    expect(place.x).toBeCloseTo(0.5 / scale);
    expect(place.y).toBeCloseTo(1 - 0.5 / scale);
  });

  it('follows a pinch of a touchpad, which turns the wheel only a little', async () => {
    const root = await shown();
    await wheel(image(root), { ctrlKey: true, deltaY: -5 });
    expectZoomedAtTopLeft(Math.exp(0.05));
  });

  it('counts lines and pages as 16 pixels', async () => {
    for (const deltaMode of [1, 2]) {
      memory.places.clear();
      localStorage.clear();
      const root = await shown();
      await wheel(image(root), { ctrlKey: true, deltaY: -1, deltaMode });
      expectZoomedAtTopLeft(Math.exp(0.16));
    }
  });

  it('stops at the whole map in the middle on the way out, until the wheel rested', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const root = await shown({ at: { scale: 1.1, x: 0.3, y: 0.5 } });
    const out = () => wheel(image(root), { ctrlKey: true, deltaY: 100, clientX: 100, clientY: 50 });
    await out();
    expect(zoom()).toEqual(WHOLE);
    // The same turn goes on, for longer than the rest, and is still not the page's.
    for (const at of [1200, 1400]) {
      clock.mockReturnValue(at);
      expect(await out()).toBe(true);
      expect(zoom()).toEqual(WHOLE);
    }
    clock.mockReturnValue(1400 + WHEEL_REST);
    await out();
    expect(zoom().scale).toBeCloseTo(Math.exp(-0.25));
    // It stops there only on the way out, and a turn back in does not wait.
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 50 });
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 50 });
    expect(zoom().scale).toBeCloseTo(Math.exp(0.25));
    await out();
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 50 });
    expect(zoom().scale).toBeCloseTo(Math.exp(0.25));
  });

  it('zooms out past the whole map, as far as half of it', async () => {
    const root = await shown();
    for (let count = 0; count < 4; count += 1) {
      await wheel(image(root), { ctrlKey: true, deltaY: 100, clientX: 100, clientY: 50 });
    }
    expect(zoom()).toEqual({ scale: 0.5, x: 0.5, y: 0.5 });
  });

  it('leaves a wheel without Ctrl to the page', async () => {
    const root = await shown();
    expect(await wheel(image(root), { deltaY: -100 })).toBe(false);
    expect(zoom()).toEqual(WHOLE);
  });

  it('zooms by the wheel alone where the columns scroll on their own', async () => {
    const root = await shown({ fixed: true });
    expect(await wheel(image(root), { deltaY: -100 })).toBe(true);
    expectZoomedAtTopLeft(Math.exp(0.25));
    // As soon as the page scrolls again, the wheel is the page's.
    await mount(element(), root);
    expect(await wheel(image(root), { deltaY: -100 })).toBe(false);
    expectZoomedAtTopLeft(Math.exp(0.25));
  });

  it('takes Ctrl and the wheel also where they change nothing', async () => {
    const least = { scale: 0.5, x: 0.5, y: 0.5 };
    const root = await shown({ at: least });
    // Else the browser would zoom the page.
    expect(await wheel(image(root), { ctrlKey: true, deltaY: 100 })).toBe(true);
    expect(zoom()).toEqual(least);
  });

  it.each<[string, WheelEventInit]>([
    ['only sideways', { deltaX: 100 }],
    ['mostly sideways', { deltaX: -100, deltaY: -10 }],
  ])('leaves a wheel turned %s to the page, also where it zooms alone', async (_, init) => {
    const root = await shown({ fixed: true });
    expect(await wheel(image(root), init)).toBe(false);
    expect(zoom()).toEqual(WHOLE);
  });

  it('zooms by a wheel turned mostly up, if a little sideways too', async () => {
    const root = await shown({ fixed: true });
    expect(await wheel(image(root), { deltaX: 10, deltaY: -100 })).toBe(true);
    expectZoomedAtTopLeft(Math.exp(0.25));
  });

  it('takes Ctrl and a sideways wheel, as any Ctrl and wheel', async () => {
    const root = await shown({ fixed: true });
    expect(await wheel(image(root), { ctrlKey: true, deltaX: 100 })).toBe(true);
    expect(zoom()).toEqual(WHOLE);
  });

  it('zooms with the pointer over the buttons too', async () => {
    const root = await shown();
    const button = root.querySelector('.map-controls button')!;
    expect(await wheel(button, { ctrlKey: true, deltaY: -100 })).toBe(true);
    expect(zoom().scale).toBeCloseTo(Math.exp(0.25));
  });
});

describe('map zoom by dragging with the mouse', () => {
  it('moves the map with the pointer', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown', { x: 10, y: 10, pointerId: 7 });
    expect(capture.mock.calls).toEqual([[7]]);
    expect(capture.mock.contexts).toEqual([view(root)]);
    await pointer(view(root), 'pointermove', { x: 60, y: 10, pointerId: 7 });
    await pointer(view(root), 'pointermove', { x: 110, y: 10, pointerId: 7 });
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
    await pointer(view(root), 'pointermove', { x: 110, y: -15, pointerId: 7 });
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.625 });
  });

  it('ignores another pointer', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 100, pointerId: 2 });
    expect(zoom()).toEqual(TWICE);
  });

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])('ends with %s', async (type) => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), type);
    await pointer(view(root), 'pointermove', { x: 100 });
    expect(zoom()).toEqual(TWICE);
  });

  it('ends with a move without the button, as after a release it did not hear of', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 100, buttons: 0 });
    await pointer(view(root), 'pointermove', { x: 100 });
    expect(zoom()).toEqual(TWICE);
  });

  it('does not start with another button, a finger, or on a button of the card', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown', { button: 2, buttons: 2 });
    await pointer(image(root), 'pointerdown', { pointerType: 'touch' });
    await pointer(root.querySelector('.map-controls button')!, 'pointerdown');
    // The gap between the buttons is the group itself.
    await pointer(root.querySelector('.map-controls')!, 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 100 });
    expect(zoom()).toEqual(TWICE);
    expect(capture).not.toHaveBeenCalled();
  });

  it('drags the whole map too, once the press strays', async () => {
    const root = await shown();
    await pointer(image(root), 'pointerdown', { x: 100, y: 50, pointerId: 7 });
    // A click that shakes shifts nothing.
    await pointer(view(root), 'pointermove', { x: 103, y: 52, pointerId: 7 });
    expect(capture).not.toHaveBeenCalled();
    expect(zoom()).toEqual(WHOLE);
    await pointer(view(root), 'pointermove', { x: 150, y: 50, pointerId: 7 });
    expect(capture.mock.calls).toEqual([[7]]);
    expect(zoom()).toEqual({ scale: 1, x: 0.25, y: 0.5 });
    // Back through the middle and on: still the same drag.
    await pointer(view(root), 'pointermove', { x: 100, y: 50, pointerId: 7 });
    expect(zoom()).toEqual(WHOLE);
    await pointer(view(root), 'pointermove', { x: 60, y: 50, pointerId: 7 });
    expect(zoom().x).toBeCloseTo(0.7);
    await pointer(view(root), 'pointerup', { pointerId: 7 });
    const kept = JSON.parse(localStorage.getItem('roborock-dashboard-card:map-zoom:image.map')!) as Zoom;
    expect(kept).toEqual(zoom());
  });

  it('is marked as zoomed, for one finger and the keyboard, only while it is not whole', async () => {
    const root = await shown();
    expect(view(root).classList.contains('zoomed')).toBe(false);
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    expect(view(root).classList.contains('zoomed')).toBe(true);
    // The browser would drag the picture itself away.
    expect(image(root).getAttribute('draggable')).toBe('false');
  });
});

describe('map zoom and the end of a drag', () => {
  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'goes on after %s of another pointer',
    async (type) => {
      const root = await shown({ at: TWICE });
      await pointer(image(root), 'pointerdown', { pointerId: 7 });
      await pointer(view(root), type, { pointerId: 8 });
      await pointer(view(root), 'pointermove', { x: 100, pointerId: 7 });
      expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
    },
  );
});

/** One finger: its identifier and where it is. */
type Finger = [id: number, x: number, y: number];

/** Where each finger started, which is the target of its events from then on. */
const starts = new Map<number, Element>();

/**
 * A touch event of the fingers `changed`, while those of `rest` stay as they are.
 * jsdom has no `Touch`, so the lists are plain arrays.
 */
async function touch(
  target: Element,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  changed: Finger[],
  { rest = [], cancelable = type !== 'touchcancel' }: { rest?: Finger[]; cancelable?: boolean } = {},
) {
  if (type === 'touchstart') {
    for (const [id] of changed) {
      starts.set(id, target);
    }
  }
  const list = (fingers: Finger[]) =>
    fingers.map(([identifier, clientX, clientY]) => ({
      identifier,
      clientX,
      clientY,
      target: starts.get(identifier),
    }));
  const lifted = type === 'touchend' || type === 'touchcancel';
  const event = new Event(type, { bubbles: true, cancelable });
  Object.defineProperties(event, {
    changedTouches: { value: list(changed) },
    touches: { value: list(lifted ? rest : [...rest, ...changed]) },
  });
  return fire(target, event);
}

/** The types of the touch events that reach a listener above the card. */
function heardAbove() {
  const heard: string[] = [];
  const listening = new AbortController();
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    document.addEventListener(type, () => heard.push(type), { signal: listening.signal });
  }
  onTestFinished(() => listening.abort());
  return heard;
}

describe('map zoom and the menu of the layers', () => {
  beforeEach(() => starts.clear());

  it('leaves a press, a finger, a double click and the wheel on the menu to it', async () => {
    memory.places.set('image.map', TWICE);
    const root = await mount(
      <MapPicture
        picture={{ url: '/a?_=1', name: 'Downstairs' }}
        failed={failed}
        shape={shape}
        entity="image.map"
        zoom={memory}
        fixed
        layers={<div class="map-layers"><button /><div class="map-layers-menu" /></div>}
        t={t}
      />,
    );
    await fire(image(root), new Event('load'));
    const button = root.querySelector('.map-layers button')!;
    await pointer(button, 'pointerdown', { x: 10, y: 10 });
    await pointer(view(root), 'pointermove', { x: 110, y: 10 });
    expect(capture).not.toHaveBeenCalled();
    await doubleClick(button);
    // One finger: prevented, the tap would not click.
    expect((await touch(button, 'touchstart', [[1, 10, 10]])).defaultPrevented).toBe(false);
    await touch(button, 'touchmove', [[1, 110, 10]]);
    // The menu scrolls by its own wheel; over the button the wheel zooms as over the map.
    expect(await wheel(root.querySelector('.map-layers-menu')!, { deltaY: -100 })).toBe(false);
    expect(zoom()).toEqual(TWICE);
    expect(await wheel(button, { deltaY: -100 })).toBe(true);
    expect(zoom().scale).toBeGreaterThan(2);
  });
});

describe('map zoom and the zones being edited', () => {
  beforeEach(() => starts.clear());

  /** The map zoomed twice, with zones on it (editable or not) and a tool in its corner. */
  async function withZones(editing = true) {
    memory.places.set('image.map', TWICE);
    const onTap = vi.fn();
    const root = await mount(
      <MapPicture
        picture={{ url: '/a?_=1', name: 'Downstairs' }}
        failed={failed}
        shape={shape}
        entity="image.map"
        zoom={memory}
        fixed={false}
        overlay={() => (
          <div class={`zone-layer${editing ? ' editing' : ''}`}>
            <div class="map-zone" />
          </div>
        )}
        tools={<button class="tool">Add zone</button>}
        onTap={onTap}
        t={t}
      />,
    );
    Object.defineProperty(image(root), 'naturalWidth', { value: 200, configurable: true });
    Object.defineProperty(image(root), 'naturalHeight', { value: 100, configurable: true });
    await fire(image(root), new Event('load'));
    return { root, onTap, zones: root.querySelector('.zone-layer')!, zone: root.querySelector('.map-zone')!, tool: root.querySelector('.map-tools .tool')! };
  }

  it('leaves a drag of the mouse to the zones: it draws, never moves the map', async () => {
    const { root, zones, zone } = await withZones();
    for (const target of [zones, zone]) {
      await pointer(target, 'pointerdown', { x: 10, y: 10 });
      await pointer(view(root), 'pointermove', { x: 110, y: 10 });
      await pointer(view(root), 'pointerup', { x: 110, y: 10 });
    }
    expect(zoom()).toEqual(TWICE);
    expect(capture).not.toHaveBeenCalled();
    // Nor a double click, nor a tap of the map.
    await doubleClick(zone);
    expect(zoom()).toEqual(TWICE);
  });

  it('moves nothing with the mouse beside the map either, whole or not', async () => {
    // Nor does the pointer promise it.
    expect(STYLES).toContain('.map-view:has(.map-zoom):not(:has(.zone-layer.editing)) {\n  cursor: grab;');
    expect(STYLES).toContain('.map-view:has(.map-zoom):not(:has(.zone-layer.editing)):active {\n  cursor: grabbing;');
    const { root } = await withZones();
    for (const at of [WHOLE, TWICE]) {
      memory.places.set('image.map', at);
      await pointer(view(root), 'pointerdown', { x: 10, y: 10 });
      await pointer(view(root), 'pointermove', { x: 110, y: 10 });
      await pointer(view(root), 'pointerup', { x: 110, y: 10 });
      expect(zoom()).toEqual(at);
    }
  });

  it('leaves one finger to the zones and two to the map', async () => {
    const { root, zones } = await withZones();
    const start = await touch(zones, 'touchstart', [[1, 10, 10]]);
    await touch(zones, 'touchmove', [[1, 110, 10]]);
    await touch(zones, 'touchend', [[1, 110, 10]]);
    expect(start.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
    // Two fingers move the map, also on the zones.
    await touch(zones, 'touchstart', [
      [2, 50, 50],
      [3, 150, 50],
    ]);
    await touch(view(root), 'touchmove', [
      [2, 150, 25],
      [3, 250, 25],
    ]);
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.625 });
  });

  it('takes no tap on the zones being edited or on a tool, and pans read-only zones as the map', async () => {
    const { zones, tool, onTap } = await withZones();
    await act(() => void zones.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 })));
    await act(() => void tool.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 95 })));
    expect(onTap).not.toHaveBeenCalled();
    await pointer(tool, 'pointerdown', { x: 5, y: 95 });
    expect(capture).not.toHaveBeenCalled();
    document.body.replaceChildren();
    const still = await withZones(false);
    await pointer(still.zone, 'pointerdown', { x: 10, y: 10, pointerId: 7 });
    await pointer(view(still.root), 'pointermove', { x: 110, y: 10, pointerId: 7 });
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
  });
});

describe('map zoom by touch', () => {
  beforeEach(() => starts.clear());

  it('zooms by a pinch, around the middle of the two fingers', async () => {
    const root = await shown();
    const first = await touch(image(root), 'touchstart', [[1, 0, 25]]);
    expect(first.defaultPrevented).toBe(false);
    const second = await touch(image(root), 'touchstart', [[2, 100, 25]], { rest: [[1, 0, 25]] });
    expect(second.defaultPrevented).toBe(true);
    const move = await touch(view(root), 'touchmove', [
      [1, -50, 25],
      [2, 150, 25],
    ]);
    expect(move.defaultPrevented).toBe(true);
    // The point of the map under (50, 25) is still there.
    expect(zoom()).toEqual({ scale: 2, x: 0.375, y: 0.375 });
  });

  it('moves the map with two fingers that move together', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, 150, 25],
      [2, 250, 25],
    ]);
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.625 });
  });

  it('keeps the point the fingers held under them, also where a zoom alone would stop at an edge', async () => {
    // At the left edge of the map, the fingers pinch it to half from the right
    // edge of the view to its left edge: the point they held, a quarter in, is
    // then in the middle of what is seen.
    const root = await shown({ at: { scale: 4, x: 0.125, y: 0.5 } });
    await touch(image(root), 'touchstart', [
      [1, 150, 50],
      [2, 250, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, -25, 50],
      [2, 25, 50],
    ]);
    expect(zoom()).toEqual({ scale: 2, x: 0.5, y: 0.5 });
  });

  it('moves the map with fingers that move apart at the largest zoom, by their movement only', async () => {
    const root = await shown({ at: { scale: MAX_SCALE, x: 0.5, y: 0.5 } });
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, 20, 50],
      [2, 220, 50],
    ]);
    // The point between them moved by 20 px, a tenth of the map: a sixty-fourth at 6.25 times.
    expect(zoom().scale).toBe(MAX_SCALE);
    expect(zoom().x).toBeCloseTo(0.484);
    expect(zoom().y).toBe(0.5);
  });

  it('only moves it while the two fingers started at one point', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 50, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, 100, 50],
      [2, 200, 50],
    ]);
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
  });

  it('leaves one finger on the whole map to the page', async () => {
    const root = await shown();
    const heard = heardAbove();
    const start = await touch(image(root), 'touchstart', [[1, 100, 50]]);
    const move = await touch(image(root), 'touchmove', [[1, 100, 10]]);
    await touch(image(root), 'touchend', [[1, 100, 10]]);
    expect(start.defaultPrevented).toBe(false);
    expect(move.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(WHOLE);
    expect(heard).toEqual(['touchstart', 'touchmove', 'touchend']);
  });

  it('moves a zoomed map with one finger, which nothing above hears of', async () => {
    const root = await shown({ at: TWICE });
    const heard = heardAbove();
    const start = await touch(image(root), 'touchstart', [[1, 10, 10]]);
    const move = await touch(image(root), 'touchmove', [[1, 110, 10]]);
    await touch(image(root), 'touchend', [[1, 110, 10]]);
    expect(start.defaultPrevented).toBe(true);
    expect(move.defaultPrevented).toBe(true);
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
    expect(heard).toEqual([]);
  });

  it('goes on with the finger that stays, without a jump', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    await touch(image(root), 'touchend', [[1, 50, 50]], { rest: [[2, 150, 50]] });
    await touch(image(root), 'touchmove', [[2, 150, 50]]);
    expect(zoom()).toEqual(TWICE);
    await touch(image(root), 'touchmove', [[2, 250, 50]]);
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
  });

  it('leaves the finger that stays to the page once the pinch showed the whole map', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [
      [1, 0, 50],
      [2, 200, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    expect(zoom()).toEqual(WHOLE);
    await touch(image(root), 'touchend', [[1, 50, 50]], { rest: [[2, 150, 50]] });
    const move = await touch(image(root), 'touchmove', [[2, 150, 10]]);
    expect(move.defaultPrevented).toBe(false);
  });

  it('does not count a finger that is not on the map', async () => {
    const root = await shown();
    starts.set(9, document.body);
    const start = await touch(image(root), 'touchstart', [[1, 50, 50]], { rest: [[9, 500, 500]] });
    expect(start.defaultPrevented).toBe(false);
  });

  it('ends with touchcancel', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    await touch(image(root), 'touchcancel', [[1, 10, 10]]);
    const move = await touch(image(root), 'touchmove', [[1, 110, 10]]);
    expect(move.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
  });

  it('does not jump to a new finger after a release it did not hear of', async () => {
    const root = await shown({ at: TWICE });
    // As when the image left the page while it was touched.
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    await touch(image(root), 'touchstart', [[1, 60, 10]]);
    expect(zoom()).toEqual(TWICE);
  });

  /** Two fingers 100 px apart that spread to `apart`, on the whole map. */
  async function spread(root: HTMLElement, apart: number) {
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    await touch(image(root), 'touchmove', [
      [1, 100 - apart / 2, 50],
      [2, 100 + apart / 2, 50],
    ]);
  }

  const both: Finger[] = [
    [1, 49, 50],
    [2, 151, 50],
  ];

  it.each<[string, (root: HTMLElement) => Promise<unknown>]>([
    ['the last finger is lifted', (root) => touch(image(root), 'touchend', both)],
    ['the touch is cancelled', (root) => touch(image(root), 'touchcancel', both)],
    [
      'the page scrolls',
      (root) => touch(image(root), 'touchmove', both, { cancelable: false }),
    ],
    ['the image leaves the page', (root) => mount(element({ picture: 'held' }), root)],
    ['the picture fails', (root) => fire(image(root), new Event('error'))],
    ['the card leaves the page', (root) => act(() => render(null, root))],
  ])('shows the whole map when it is nearly whole as %s', async (_, end) => {
    const root = await shown();
    await spread(root, 102);
    expect(zoom().scale).toBeCloseTo(1.02);
    await end(root);
    expect(zoom()).toEqual(WHOLE);
  });

  it('does so with the first finger that is lifted, and then the other moves nothing', async () => {
    const root = await shown();
    await spread(root, 102);
    await touch(image(root), 'touchend', [[1, 49, 50]], { rest: [[2, 151, 50]] });
    expect(zoom()).toEqual(WHOLE);
    await touch(image(root), 'touchmove', [[2, 100, 50]]);
    expect(zoom()).toEqual(WHOLE);
  });

  it('keeps a pinch that makes the map smaller than whole', async () => {
    const root = await shown();
    await spread(root, 60);
    await touch(image(root), 'touchend', both);
    expect(zoom().scale).toBeCloseTo(0.6);
    expect(zoom().x).toBeCloseTo(0.5);
  });

  it('moves the whole map with two fingers, and leaves it whole where they left it', async () => {
    const root = await shown();
    await touch(image(root), 'touchstart', [
      [1, 50, 50],
      [2, 150, 50],
    ]);
    const moved: Finger[] = [
      [1, 99, 50],
      [2, 201, 50],
    ];
    await touch(image(root), 'touchmove', moved);
    await touch(image(root), 'touchend', moved);
    expect(zoom().scale).toBe(1);
    expect(zoom().x).toBeCloseTo(0.255);
    // Then one finger moves it, and is not the page's.
    const start = await touch(image(root), 'touchstart', [[3, 100, 50]]);
    expect(start.defaultPrevented).toBe(true);
    await touch(image(root), 'touchmove', [[3, 80, 50]]);
    expect(zoom().x).toBeCloseTo(0.355);
  });

  it('goes on with one finger through the exact middle', async () => {
    const root = await shown({ at: { scale: 1, x: 0.25, y: 0.5 } });
    await touch(image(root), 'touchstart', [[1, 100, 50]]);
    await touch(image(root), 'touchmove', [[1, 50, 50]]);
    expect(zoom()).toEqual(WHOLE);
    const move = await touch(image(root), 'touchmove', [[1, 20, 50]]);
    expect(move.defaultPrevented).toBe(true);
    expect(zoom().x).toBeCloseTo(0.65);
  });

  it('shows the whole map after a pinch out and back in one go, wherever it ended', async () => {
    const root = await shown();
    await spread(root, 200);
    const back: Finger[] = [
      [1, 90, 50],
      [2, 190, 50],
    ];
    await touch(image(root), 'touchmove', back);
    expect(zoom().x).not.toBeCloseTo(0.5);
    await touch(image(root), 'touchend', back);
    expect(zoom()).toEqual(WHOLE);
  });

  it('shows the whole map after a pinch back to about its size, wherever the fingers ended', async () => {
    const root = await shown({ at: { scale: 2, x: 0.2, y: 0.2 } });
    await touch(image(root), 'touchstart', [
      [1, 0, 50],
      [2, 200, 50],
    ]);
    const back: Finger[] = [
      [1, 80, 50],
      [2, 180, 50],
    ];
    await touch(image(root), 'touchmove', back);
    expect(zoom().x).not.toBeCloseTo(0.5);
    await touch(image(root), 'touchend', back);
    expect(zoom()).toEqual(WHOLE);
  });

  it('leaves the little zoom of a wheel alone at a tap', async () => {
    const at = { scale: 1.02, x: 0.5, y: 0.5 };
    const root = await shown({ at });
    await touch(image(root), 'touchstart', [[1, 50, 50]]);
    await touch(image(root), 'touchend', [[1, 50, 50]]);
    expect(zoom()).toEqual(at);
  });

  it('keeps a zoom that can be seen', async () => {
    const root = await shown();
    await spread(root, 106);
    await touch(image(root), 'touchend', both);
    expect(zoom().scale).toBeCloseTo(1.06);
  });

  it('keeps the little zoom of a wheel, which no touch made', async () => {
    const root = await shown();
    await wheel(image(root), { ctrlKey: true, deltaY: -2 });
    await mount(element({ picture: 'held' }), root);
    expect(zoom().scale).toBeCloseTo(Math.exp(0.02));
  });

  it('leaves a touch on a button alone, else the tap would not click', async () => {
    const root = await shown({ at: TWICE });
    const button = root.querySelector('.map-controls button')!;
    const heard = heardAbove();
    const events = [
      await touch(button, 'touchstart', [[1, 10, 10]]),
      await touch(button, 'touchmove', [[1, 110, 10]]),
      await touch(button, 'touchend', [[1, 110, 10]]),
    ];
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, false]);
    expect(heard).toEqual(['touchstart', 'touchmove', 'touchend']);
    expect(zoom()).toEqual(TWICE);
  });

  it('neither zooms nor moves once the page scrolls, and logs it once', async () => {
    const root = await shown({ at: TWICE });
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    const heard = heardAbove();
    const move = await touch(image(root), 'touchmove', [[1, 60, 10]], { cancelable: false });
    await touch(image(root), 'touchmove', [[1, 110, 10]], { cancelable: false });
    // Not even if the browser handed the touch back, which would make it jump.
    await touch(image(root), 'touchmove', [[1, 160, 10]]);
    expect(move.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
    expect(heard).toEqual(['touchmove', 'touchmove', 'touchmove']);
    expect(vi.mocked(console.debug).mock.calls).toEqual([
      ['roborock-dashboard-card: the page is scrolling, so the touch does not move the map'],
    ]);
  });

  it('takes no second finger that lands while the page scrolls', async () => {
    const root = await shown();
    await touch(image(root), 'touchstart', [[1, 0, 25]]);
    const heard = heardAbove();
    const second = await touch(image(root), 'touchstart', [[2, 100, 25]], {
      rest: [[1, 0, 25]],
      cancelable: false,
    });
    const both: Finger[] = [
      [1, -50, 25],
      [2, 150, 25],
    ];
    await touch(image(root), 'touchmove', both, { cancelable: false });
    expect(second.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(WHOLE);
    expect(heard).toEqual(['touchstart', 'touchmove']);
  });

  it('moves a map that a pen drags only once', async () => {
    const root = await shown({ at: TWICE });
    // A pen sends both, the pointer event first.
    await pointer(image(root), 'pointerdown', { x: 10, y: 10, pointerType: 'pen' });
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    // Not so far that twice would end at the edge as once does.
    await pointer(view(root), 'pointermove', { x: 60, y: 10, pointerType: 'pen' });
    await touch(image(root), 'touchmove', [[1, 60, 10]]);
    expect(zoom()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
  });

  it('does not reset by a double tap, only by a double click', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown', { pointerType: 'touch' });
    await doubleClick(image(root));
    expect(zoom()).toEqual(TWICE);
    await pointer(image(root), 'pointerdown');
    await doubleClick(image(root));
    expect(zoom()).toEqual(WHOLE);
  });
});

describe('map zoom and a double click', () => {
  it('shows the whole map', async () => {
    const root = await shown({ at: TWICE });
    await doubleClick(image(root));
    expect(zoom()).toEqual(WHOLE);
  });

  it('shows it before the picture loaded too, when there is no button yet', async () => {
    memory.places.set('image.map', TWICE);
    const root = await mount(element());
    expect(root.querySelector('button')).toBeNull();
    // Zoomed, the view has the focus; no button can take it over.
    view(root).focus();
    const errors: string[] = [];
    const hear = (event: ErrorEvent) => {
      errors.push(event.message);
      event.preventDefault();
    };
    window.addEventListener('error', hear);
    await doubleClick(image(root));
    window.removeEventListener('error', hear);
    expect(errors).toEqual([]);
    expect(zoom()).toEqual(WHOLE);
    expect(root.querySelector<HTMLElement>('.map-zoom')!.style.transform).toBe('');
  });

  it('does nothing on a button', async () => {
    const root = await shown({ at: TWICE });
    await doubleClick(root.querySelector('.map-controls button')!);
    expect(zoom()).toEqual(TWICE);
  });

  /** A press at (10, 10) that goes through `path`, and the double click it ends in. */
  async function pressed(root: HTMLElement, ...path: [x: number, y: number][]) {
    await pointer(image(root), 'pointerdown', { x: 10, y: 10 });
    for (const [x, y] of path) {
      await pointer(view(root), 'pointermove', { x, y });
    }
    await pointer(view(root), 'pointerup');
    await doubleClick(view(root));
  }

  it.each<[string, [number, number][]]>([
    ['moved the map', [[40, 10]]],
    ['moved the map and came back', [[10, 40], [10, 10]]],
  ])('does nothing when the press that ended in it %s', async (_, path) => {
    const root = await shown({ at: TWICE });
    await pressed(root, ...path);
    expect(zoom().scale).toBe(2);
    expect(vi.mocked(console.debug).mock.calls).toEqual([
      ['roborock-dashboard-card: the double click ended a drag, so the map stays zoomed'],
    ]);
  });

  it('shows the whole map although the pointer shook a little', async () => {
    const root = await shown({ at: TWICE });
    await pressed(root, [12, 11]);
    expect(zoom()).toEqual(WHOLE);
  });

  it('shows the whole map again with a press after a drag', async () => {
    const root = await shown({ at: TWICE });
    await pressed(root, [40, 10]);
    await pressed(root);
    expect(zoom()).toEqual(WHOLE);
  });
});

describe('map zoom gestures and the picture', () => {
  it('has none while there is no image', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    await mount(element({ picture: 'held' }), root);
    const placeholder = root.querySelector('.map-placeholder')!;
    // A drag that was going on ends with the image.
    await pointer(view(root), 'pointermove', { x: 100 });
    expect(await wheel(placeholder, { ctrlKey: true, deltaY: -100 })).toBe(false);
    await pointer(placeholder, 'pointerdown');
    await doubleClick(placeholder);
    expect(zoom()).toEqual(TWICE);
    expect(capture).toHaveBeenCalledTimes(1);
    const start = await touch(placeholder, 'touchstart', [[1, 10, 10]]);
    expect(start.defaultPrevented).toBe(false);
    expect(view(root).classList.contains('zoomed')).toBe(false);
  });

  it('works on the view that a new picture brings after one that failed', async () => {
    const root = await shown();
    const old = view(root);
    await fire(image(root), new Event('error'));
    expect(root.querySelector('.map-view')).toBeNull();
    await mount(element({ url: '/b?_=2' }), root);
    expect(view(root)).not.toBe(old);
    expect(await wheel(image(root), { ctrlKey: true, deltaY: -100 })).toBe(true);
    expectZoomedAtTopLeft(Math.exp(0.25));
  });
});

describe('map zoom gestures and what is stored', () => {
  const KEY = 'roborock-dashboard-card:map-zoom:image.map';
  const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Zoom | null;
  const writes = () => vi.spyOn(Storage.prototype, 'setItem');

  /** The card, zoomed twice, with a pointer that has moved the map twice. */
  async function dragged() {
    const root = await shown({ at: TWICE });
    const written = writes();
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    await pointer(view(root), 'pointermove', { x: 40 });
    expect(zoom().x).toBeCloseTo(0.4);
    expect(written).not.toHaveBeenCalled();
    return { root, written };
  }

  it.each<[string, (root: HTMLElement) => Promise<unknown>]>([
    [
      'the button is released',
      async (root) => {
        await pointer(view(root), 'pointerup');
        await pointer(view(root), 'lostpointercapture');
      },
    ],
    ['the pointer is cancelled', (root) => pointer(view(root), 'pointercancel')],
    ['the capture is lost', (root) => pointer(view(root), 'lostpointercapture')],
    [
      'a move comes without the button',
      (root) => pointer(view(root), 'pointermove', { x: 60, buttons: 0 }),
    ],
    [
      'a move finds no image',
      async (root) => {
        const target = view(root);
        image(root).remove();
        await pointer(target, 'pointermove', { x: 60 });
      },
    ],
    ['the image leaves the page', (root) => mount(element({ picture: 'held' }), root)],
    ['the picture fails', (root) => fire(image(root), new Event('error'))],
    ['the card leaves the page', (root) => act(() => render(null, root))],
    ['a finger takes over', (root) => touch(image(root), 'touchstart', [[1, 10, 10]])],
  ])('stores a drag once, when %s', async (_, end) => {
    const { root, written } = await dragged();
    await end(root);
    expect(written).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual(zoom());
  });

  /** Two fingers that touch the map and leave it again. */
  async function twoFingerTap(root: HTMLElement) {
    const fingers: Finger[] = [
      [1, 50, 50],
      [2, 150, 50],
    ];
    await touch(image(root), 'touchstart', fingers);
    await touch(image(root), 'touchend', fingers);
  }

  const press = (root: HTMLElement, name: string) =>
    act(() => root.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click());

  const key = (root: HTMLElement, name: string) =>
    fire(view(root), new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name }));

  it.each<[string, Zoom, (root: HTMLElement) => Promise<unknown>]>([
    ['"Zoom out" at the least', { scale: 0.5, x: 0.5, y: 0.5 }, (root) => press(root, 'Zoom out')],
    ['"Show the whole map" on the whole map', WHOLE, (root) => press(root, 'Show the whole map')],
    [
      'Ctrl and the wheel down at the least',
      { scale: 0.5, x: 0.5, y: 0.5 },
      (root) => wheel(image(root), { ctrlKey: true, deltaY: 100 }),
    ],
    ['a double click on it', WHOLE, (root) => doubleClick(image(root))],
    ['a two-finger tap on it', WHOLE, twoFingerTap],
    ['"Zoom in" at the most', { scale: MAX_SCALE, x: 0.5, y: 0.5 }, (root) => press(root, 'Zoom in')],
    ['an arrow key where the map goes no further', { scale: 2, x: 0, y: 0.5 }, (root) => key(root, 'ArrowLeft')],
  ])('leaves what another card stored alone with %s', async (_, at, change) => {
    const root = await shown({ at });
    // As stored since by a second card or tab of the same map.
    const other = JSON.stringify({ scale: 3, x: 0.5, y: 0.5 });
    localStorage.setItem(KEY, other);
    const written = writes();
    const removed = vi.spyOn(Storage.prototype, 'removeItem');
    await change(root);
    expect(written).not.toHaveBeenCalled();
    expect(removed).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe(other);
  });

  // In floating point, a way there and back from where the fingers are would not
  // end exactly where it began.
  it.each<[string, Zoom, Finger[], Finger[]]>([
    ['a finger that rests', { scale: 2, x: 0.41, y: 0.5 }, [[1, 40, 50]], [[1, 40, 50]]],
    [
      'fingers that spread at the most, around a point that stays',
      { scale: MAX_SCALE, x: 0.57, y: 0.5 },
      [
        [1, 30, 50],
        [2, 50, 50],
      ],
      [
        [1, 20, 50],
        [2, 60, 50],
      ],
    ],
  ])('neither moves nor stores the map with %s', async (_, at, down, moved) => {
    const root = await shown({ at });
    const written = writes();
    await touch(image(root), 'touchstart', down);
    const move = await touch(image(root), 'touchmove', moved);
    await touch(image(root), 'touchend', moved);
    expect(move.defaultPrevented).toBe(true);
    expect(zoom()).toEqual(at);
    expect(written).not.toHaveBeenCalled();
  });

  it('forgets the zoom once when a pinch ends exactly whole', async () => {
    localStorage.setItem(KEY, JSON.stringify(TWICE));
    const root = await shown({ at: TWICE });
    const removed = vi.spyOn(Storage.prototype, 'removeItem');
    await touch(image(root), 'touchstart', [
      [1, 0, 50],
      [2, 200, 50],
    ]);
    const near: Finger[] = [
      [1, 50, 50],
      [2, 150, 50],
    ];
    await touch(image(root), 'touchmove', near);
    expect(zoom()).toEqual(WHOLE);
    expect(removed).not.toHaveBeenCalled();
    await touch(image(root), 'touchend', near);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  });

  describe('when the map changes in the middle of a gesture', () => {
    const OTHER: Zoom = { scale: 2, x: 0.3, y: 0.5 };
    const otherMap = () => element({ url: '/b?_=1', entity: 'image.other' });

    it('stores the drag under the map it moved, and does not move the new one', async () => {
      memory.places.set('image.other', OTHER);
      const { root, written } = await dragged();
      const left = zoom();
      await mount(otherMap(), root);
      expect(written).toHaveBeenCalledTimes(1);
      expect(stored()).toEqual(left);
      expect(console.debug).toHaveBeenCalledWith(
        'roborock-dashboard-card: a drag or a pinch of the map was cut off',
      );
      await pointer(view(root), 'pointermove', { x: 100 });
      await pointer(view(root), 'pointerup');
      expect(memory.places.get('image.other')).toEqual(OTHER);
      expect(zoom()).toEqual(left);
      expect(written).toHaveBeenCalledTimes(1);
    });

    it('stores a touch under the map it moved, and does not move the new one', async () => {
      memory.places.set('image.other', OTHER);
      const root = await shown({ at: TWICE });
      const written = writes();
      await touch(image(root), 'touchstart', [[1, 10, 10]]);
      await touch(image(root), 'touchmove', [[1, 60, 10]]);
      await mount(otherMap(), root);
      expect(written).toHaveBeenCalledTimes(1);
      expect(stored()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
      const move = await touch(view(root), 'touchmove', [[1, 110, 10]]);
      expect(move.defaultPrevented).toBe(false);
      expect(memory.places.get('image.other')).toEqual(OTHER);
    });

    it('goes on with a new picture of the same map, in the same image', async () => {
      const { root, written } = await dragged();
      const before = image(root);
      await mount(element({ url: '/a?_=2' }), root);
      expect(image(root)).toBe(before);
      await pointer(view(root), 'pointermove', { x: 60 });
      expect(zoom().x).toBeCloseTo(0.35);
      expect(written).not.toHaveBeenCalled();
      await pointer(view(root), 'pointerup');
      expect(written).toHaveBeenCalledTimes(1);
      expect(console.debug).not.toHaveBeenCalledWith(
        'roborock-dashboard-card: a drag or a pinch of the map was cut off',
      );
    });
  });

  it('says nothing of a gesture cut off when the card leaves the page without one', async () => {
    const root = await shown({ at: TWICE });
    await act(() => render(null, root));
    expect(console.debug).not.toHaveBeenCalledWith(
      'roborock-dashboard-card: a drag or a pinch of the map was cut off',
    );
  });

  it('shows what a drag left after the card is made anew in the middle of it', async () => {
    const { root, written } = await dragged();
    await act(() => render(null, root));
    expect(written).toHaveBeenCalledTimes(1);
    const left = zoom();
    // The new card has only the storage.
    memory = { places: new Map() };
    const anew = await shown();
    expect(anew.querySelector<HTMLElement>('.map-zoom')!.style.transform).not.toBe('');
    expect(stored()).toEqual(left);
  });

  it('writes nothing for a press that moves nothing', async () => {
    const root = await shown({ at: TWICE });
    const written = writes();
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointerup');
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    await touch(image(root), 'touchend', [[1, 10, 10]]);
    expect(written).not.toHaveBeenCalled();
  });

  it('stores a pinch once, when the last finger is lifted', async () => {
    const root = await shown();
    const written = writes();
    await touch(image(root), 'touchstart', [[1, 50, 50]]);
    await touch(image(root), 'touchstart', [[2, 150, 50]], { rest: [[1, 50, 50]] });
    for (const x of [30, 0]) {
      await touch(image(root), 'touchmove', [
        [1, x, 50],
        [2, 200 - x, 50],
      ]);
    }
    await touch(image(root), 'touchend', [[1, 0, 50]], { rest: [[2, 200, 50]] });
    await touch(image(root), 'touchmove', [[2, 180, 50]]);
    expect(written).not.toHaveBeenCalled();
    await touch(image(root), 'touchend', [[2, 180, 50]]);
    expect(written).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual(zoom());
  });

  it('does not write when a second finger joins one that moved the map', async () => {
    const root = await shown({ at: TWICE });
    const written = writes();
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    await touch(image(root), 'touchmove', [[1, 60, 10]]);
    await touch(image(root), 'touchstart', [[2, 100, 10]], { rest: [[1, 60, 10]] });
    expect(written).not.toHaveBeenCalled();
  });

  it.each<[string, (root: HTMLElement) => Promise<unknown>]>([
    ['the card leaves the page', (root) => act(() => render(null, root))],
    ['the image leaves the page', (root) => mount(element({ picture: 'held' }), root)],
  ])('stores a touch that is cut off as %s', async (_, end) => {
    const root = await shown({ at: TWICE });
    const written = writes();
    await touch(image(root), 'touchstart', [[1, 10, 10]]);
    await touch(image(root), 'touchmove', [[1, 60, 10]]);
    await end(root);
    expect(written).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
  });

  it('forgets the zoom when a pinch ends nearly whole', async () => {
    localStorage.setItem(KEY, JSON.stringify(TWICE));
    const root = await shown({ at: TWICE });
    const written = writes();
    const near: Finger[] = [
      [1, 49, 50],
      [2, 151, 50],
    ];
    await touch(image(root), 'touchstart', [
      [1, 0, 50],
      [2, 200, 50],
    ]);
    await touch(image(root), 'touchmove', near);
    await touch(image(root), 'touchend', near);
    expect(stored()).toBeNull();
    expect(written).not.toHaveBeenCalled();
  });

  it('stores a turn of the wheel at once, and a double click forgets it', async () => {
    const root = await shown();
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    expect(stored()).toEqual(zoom());
    await doubleClick(image(root));
    expect(stored()).toBeNull();
  });
});

describe('map zoom gestures in a view with room to spare', () => {
  // A square map in a view of 300 x 100: the map, drawn at 0.8 of the 100 x 100 the
  // view fits it in, is 80 x 80 in its middle (from 110, 10).
  beforeEach(() => {
    starts.clear();
    shape = { current: { width: 100, height: 100, box: { x: 0, y: 0, width: 100, height: 100 } } };
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(
      new DOMRect(0, 0, 300, 100),
    );
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The point of the map at `x`, `y` of the view, in fractions of the map. */
  const under = (x: number, y: number) => ({
    x: zoom().x + ((x - 110) / 80 - 0.5) / zoom().scale,
    y: zoom().y + ((y - 10) / 80 - 0.5) / zoom().scale,
  });

  it('hands the focus to the button when the map is whole again', async () => {
    const root = await shown({ at: { scale: 1.2, x: 0.5, y: 0.5 } });
    expect(view(root).getAttribute('tabindex')).toBe('0');
    view(root).focus();
    expect(view(root).matches(':focus')).toBe(true);
    await doubleClick(image(root));
    expect(view(root).hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('button.map-reset'));
  });

  it('zooms around the pointer, in fractions of the map', async () => {
    const root = await shown({ at: { scale: 3.5, x: 0.5, y: 0.5 } });
    const before = under(100, 0);
    await wheel(image(root), { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 0 });
    expect(zoom().scale).toBeCloseTo(3.5 * Math.exp(0.25));
    expect(under(100, 0).x).toBeCloseTo(before.x);
    expect(under(100, 0).y).toBeCloseTo(before.y);
  });

  it('zooms with the pointer beside the map, around it', async () => {
    const root = await shown();
    // Below: in so low a view the buttons bound how far down the map goes.
    const before = under(10, 100);
    const taken = await wheel(view(root), { ctrlKey: true, deltaY: -100, clientX: 10, clientY: 100 });
    expect(taken).toBe(true);
    expect(zoom().scale).toBeCloseTo(Math.exp(0.25));
    expect(under(10, 100).x).toBeCloseTo(before.x);
    expect(under(10, 100).y).toBeCloseTo(before.y);
  });

  it('drags the map by as much as the pointer, until its edge is in the middle of the view', async () => {
    const root = await shown({ at: { scale: 4, x: 0.5, y: 0.5 } });
    await pointer(image(root), 'pointerdown', { x: 150, y: 50 });
    // An eighth of the map (10 px of 80), which is a thirty-second of it at 4 times.
    await pointer(view(root), 'pointermove', { x: 160, y: 50 });
    expect(zoom().x).toBeCloseTo(0.46875);
    await pointer(view(root), 'pointermove', { x: 900, y: 50 });
    expect(zoom()).toEqual({ scale: 4, x: 0, y: 0.5 });
  });

  it('keeps a place the view cannot show after a drag that moves nothing', async () => {
    // Further than this view lets the map go.
    const at = { scale: 4, x: -0.2, y: 0.5 };
    const root = await shown({ at });
    const written = vi.spyOn(Storage.prototype, 'setItem');
    await pointer(image(root), 'pointerdown', { x: 150, y: 50 });
    await pointer(view(root), 'pointermove', { x: 150, y: 50 });
    await pointer(view(root), 'pointerup');
    expect(written).not.toHaveBeenCalled();
    expect(zoom()).toEqual(at);
  });

  it('stores where the last move of a drag left the map, whatever size the view has since', async () => {
    let resized = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(report: () => void) {
          resized = report;
        }
        observe() {}
        disconnect() {}
      },
    );
    const root = await shown({ at: { scale: 0.5, x: 0.5, y: 0.5 } });
    await pointer(image(root), 'pointerdown', { x: 150, y: 50 });
    // In a wide view a small map goes further from the middle than in a narrow one.
    await pointer(view(root), 'pointermove', { x: 20, y: 50 });
    const moved = { scale: 0.5, x: 3.75, y: 0.5 };
    expect(zoom().x).toBeCloseTo(moved.x);
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(
      new DOMRect(0, 0, 100, 100),
    );
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(100);
    await act(() => resized());
    // Its middle at the edge of the view: 1.75 from the middle of the map, half of it on the screen.
    expect(root.querySelector<HTMLElement>('.map-zoom')!.style.transform).toBe(
      'translate(-37.5%, 25%) scale(0.5)',
    );
    await pointer(view(root), 'pointerup');
    const kept = JSON.parse(localStorage.getItem('roborock-dashboard-card:map-zoom:image.map')!) as Zoom;
    expect(kept.scale).toBe(0.5);
    expect(kept.x).toBeCloseTo(moved.x);
    expect(kept.y).toBe(0.5);
  });

  it('zooms by a pinch beside the map, around the middle of the fingers', async () => {
    const root = await shown({ at: { scale: 4, x: 0.5, y: 0.5 } });
    await touch(view(root), 'touchstart', [
      [1, 0, 50],
      [2, 100, 50],
    ]);
    const before = under(50, 50);
    await touch(view(root), 'touchmove', [
      [1, -12.5, 50],
      [2, 112.5, 50],
    ]);
    expect(zoom().scale).toBeCloseTo(5);
    expect(under(50, 50).x).toBeCloseTo(before.x);
    expect(zoom().y).toBe(0.5);
  });
});

describe('map zoom and a marker on the map', () => {
  beforeEach(() => starts.clear());

  /** The card with a marker over its loaded picture, zoomed as given. */
  async function withMarker(at?: Zoom) {
    if (at) {
      memory.places.set('image.map', at);
    }
    const root = await mount(
      <MapPicture
        picture={{ url: '/a?_=1', name: 'Downstairs' }}
        failed={failed}
        shape={shape}
        entity="image.map"
        zoom={memory}
        fixed={false}
        overlay={() => <button type="button" class="map-pin" />}
        t={t}
      />,
    );
    const img = image(root);
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 200, configurable: true });
    await fire(img, new Event('load'));
    return { root, pin: root.querySelector<HTMLElement>('.map-pin')! };
  }

  it('lets a mouse click a marker, and drags the map only once the press strays', async () => {
    const { root, pin } = await withMarker(TWICE);
    await pointer(pin, 'pointerdown', { x: 10, y: 10, pointerId: 3 });
    // Taken now, the click would go to the map.
    expect(capture).not.toHaveBeenCalled();
    await pointer(pin, 'pointermove', { x: 13, y: 12, pointerId: 3 });
    expect(capture).not.toHaveBeenCalled();
    expect(zoom()).toEqual(TWICE);
    await pointer(pin, 'pointermove', { x: 60, y: 10, pointerId: 3 });
    expect(capture.mock.calls).toEqual([[3]]);
    expect(capture.mock.contexts).toEqual([view(root)]);
    // From where it was pressed.
    expect(zoom()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
    await pointer(view(root), 'pointermove', { x: 110, y: 10, pointerId: 3 });
    expect(zoom()).toEqual({ scale: 2, x: 0.25, y: 0.5 });
  });

  it('does not show the whole map for a double click on a marker', async () => {
    const { pin } = await withMarker(TWICE);
    await doubleClick(pin);
    expect(zoom()).toEqual(TWICE);
  });

  it('leaves a tap on a marker to the marker, and moves the map once the finger strays', async () => {
    const { root, pin } = await withMarker(TWICE);
    const press = await touch(pin, 'touchstart', [[1, 10, 10]]);
    expect(press.defaultPrevented).toBe(false);
    const still = await touch(pin, 'touchmove', [[1, 12, 13]]);
    expect(still.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
    const away = await touch(pin, 'touchmove', [[1, 60, 10]]);
    expect(away.defaultPrevented).toBe(true);
    expect(zoom()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
    await touch(view(root), 'touchmove', [[1, 110, 10]]);
    expect(zoom().x).toBeCloseTo(0.25);
    await touch(pin, 'touchend', [[1, 110, 10]]);
    // The next touch on the map moves it at once.
    const next = await touch(image(root), 'touchstart', [[2, 10, 10]]);
    expect(next.defaultPrevented).toBe(true);
  });

  it('zooms by a pinch that starts on a marker', async () => {
    const { pin } = await withMarker(TWICE);
    await touch(pin, 'touchstart', [[1, 50, 50]]);
    const second = await touch(pin, 'touchstart', [[2, 150, 50]], { rest: [[1, 50, 50]] });
    expect(second.defaultPrevented).toBe(true);
    await touch(pin, 'touchmove', [
      [1, 0, 50],
      [2, 200, 50],
    ]);
    expect(zoom().scale).toBe(4);
  });

  it('leaves one finger on a marker of the whole map to the page', async () => {
    const { pin } = await withMarker();
    const press = await touch(pin, 'touchstart', [[1, 10, 10]]);
    expect(press.defaultPrevented).toBe(false);
    const move = await touch(pin, 'touchmove', [[1, 60, 10]]);
    expect(move.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(WHOLE);
  });
});

describe('map zoom where a tap chooses a room', () => {
  async function withRooms(at?: Zoom) {
    if (at) {
      memory.places.set('image.map', at);
    }
    const root = await mount(
      <MapPicture
        picture={{ url: '/a?_=1', name: 'Downstairs' }}
        failed={failed}
        shape={shape}
        entity="image.map"
        zoom={memory}
        fixed={false}
        overlay={() => <button type="button" class="map-room" />}
        onTap={() => {}}
        t={t}
      />,
    );
    const img = image(root);
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 200, configurable: true });
    await fire(img, new Event('load'));
    return { root, name: root.querySelector<HTMLElement>('.map-room')! };
  }

  it('leaves one finger on a zoomed map to the tap, and moves the map once it strays', async () => {
    const { root } = await withRooms(TWICE);
    const press = await touch(image(root), 'touchstart', [[1, 10, 10]]);
    expect(press.defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
    const away = await touch(image(root), 'touchmove', [[1, 60, 10]]);
    expect(away.defaultPrevented).toBe(true);
    expect(zoom()).toEqual({ scale: 2, x: 0.375, y: 0.5 });
  });

  it('leaves a shaky click on a name of the whole map a click, and the map in the middle', async () => {
    const { root, name } = await withRooms();
    await pointer(name, 'pointerdown', { x: 100, y: 50, pointerId: 3 });
    await pointer(name, 'pointermove', { x: 106, y: 50, pointerId: 3 });
    // Captured, the click would go to the map instead of the name; moved, the map would be
    // cut off at the view, and with it a pin that stands out of it.
    expect(capture).not.toHaveBeenCalled();
    expect(zoom()).toEqual(WHOLE);
    expect(view(root).matches('.zoomed')).toBe(false);
    await pointer(name, 'pointerup', { x: 106, y: 50, pointerId: 3 });
    expect(zoom()).toEqual(WHOLE);
    expect(localStorage.getItem('roborock-dashboard-card:map-zoom:image.map')).toBeNull();
    // Further it is a drag, which is heard outside the map too.
    await pointer(name, 'pointerdown', { x: 100, y: 50, pointerId: 3 });
    await pointer(name, 'pointermove', { x: 106, y: 50, pointerId: 3 });
    await pointer(name, 'pointermove', { x: 124, y: 50, pointerId: 3 });
    expect(capture.mock.calls).toEqual([[3]]);
    // It starts from there, without a jump.
    expect(zoom()).toEqual(WHOLE);
    await pointer(view(root), 'pointermove', { x: 164, y: 50, pointerId: 3 });
    await pointer(view(root), 'pointerup', { x: 164, y: 50, pointerId: 3 });
    expect(zoom().x).toBeCloseTo(0.3);
  });

  it('lets a mouse click a room name of a zoomed map, as a marker', async () => {
    const { name } = await withRooms(TWICE);
    await pointer(name, 'pointerdown', { x: 10, y: 10, pointerId: 3 });
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('map zoom gestures and a drawing in place of the picture', () => {
  /** The card with a drawing of 50 x 25 cells, as large as the picture of the other tests. */
  async function drawn({ at }: { at?: Zoom } = {}) {
    if (at) {
      memory.places.set('image.map', at);
    }
    const onTap = vi.fn();
    const drawing = { width: 50, height: 25, box: { x0: 0, y0: 0, x1: 50, y1: 25 }, floor: <svg class="map" /> };
    const card = () => (
      <MapPicture picture={null} drawn={drawing} failed={failed} shape={shape} entity="image.map" zoom={memory} fixed={false} onTap={onTap} t={t} />
    );
    const root = await mount(card());
    return { root, map: root.querySelector('svg.map')!, onTap, redraw: () => mount(card(), root) };
  }

  it('zooms by the wheel', async () => {
    const { map } = await drawn();
    expect(await wheel(map, { ctrlKey: true, deltaY: -100 })).toBe(true);
    expectZoomedAtTopLeft(Math.exp(0.25));
  });

  it('moves by a drag, and a double click shows it whole', async () => {
    const { root, map } = await drawn({ at: TWICE });
    await pointer(map, 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    await pointer(view(root), 'pointerup');
    expect(zoom().x).toBeCloseTo(0.45);
    await pointer(map, 'pointerdown');
    await doubleClick(map);
    expect(zoom()).toEqual(WHOLE);
  });

  it('zooms by a pinch', async () => {
    const { map } = await drawn();
    await touch(map, 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    await touch(map, 'touchmove', [[1, 60, 50], [2, 140, 50]]);
    await touch(map, 'touchend', [[1, 60, 50], [2, 140, 50]]);
    expect(zoom().scale).toBeCloseTo(2);
  });

  it('takes a tap, at the spot of the map', async () => {
    const { map, onTap } = await drawn();
    await fire(map, new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 25 }));
    expect(onTap).toHaveBeenCalledWith(0.25, 0.25);
  });

  it('hears the release of a drag as the drawing leaves the page', async () => {
    const { root, map, redraw } = await drawn({ at: TWICE });
    await pointer(map, 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    const written = vi.spyOn(Storage.prototype, 'setItem');
    map.remove();
    await redraw();
    expect(written).toHaveBeenCalledOnce();
  });

  it('has none without a map in the view', async () => {
    const { root, map } = await drawn({ at: TWICE });
    map.remove();
    const beside = root.querySelector('.map-zoom')!;
    expect(await wheel(beside, { ctrlKey: true, deltaY: -100 })).toBe(false);
    await pointer(beside, 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    await doubleClick(beside);
    expect((await touch(beside, 'touchstart', [[1, 10, 10]])).defaultPrevented).toBe(false);
    expect(zoom()).toEqual(TWICE);
  });
});

describe('map zoom gestures tell when one runs', () => {
  const moving = (root: ParentNode) => root.querySelector('.map-zoom')!.classList.contains('moving');
  const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, (root: HTMLElement) => Promise<unknown>]>([
    ['the button is released', (root) => pointer(view(root), 'pointerup')],
    ['the pointer is cancelled', (root) => pointer(view(root), 'pointercancel')],
    ['the window loses the focus', () => act(() => void window.dispatchEvent(new Event('blur')))],
  ])('a drag from its first move until %s', async (_, end) => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    expect(moving(root)).toBe(false);
    await pointer(view(root), 'pointermove', { x: 20 });
    expect(moving(root)).toBe(true);
    await end(root);
    expect(moving(root)).toBe(false);
  });

  it.each(['touchend', 'touchcancel'] as const)('a pinch from its first move until %s', async (type) => {
    const root = await shown();
    await touch(image(root), 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    expect(moving(root)).toBe(false);
    await touch(image(root), 'touchmove', [[1, 60, 50], [2, 140, 50]]);
    expect(moving(root)).toBe(true);
    await touch(image(root), type, [[1, 60, 50], [2, 140, 50]]);
    expect(moving(root)).toBe(false);
  });

  it('keeps one gesture as two fingers become one', async () => {
    const root = await shown();
    await touch(image(root), 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    await touch(image(root), 'touchmove', [[1, 60, 50], [2, 140, 50]]);
    await touch(image(root), 'touchend', [[2, 140, 50]], { rest: [[1, 60, 50]] });
    expect(moving(root)).toBe(true);
    await touch(image(root), 'touchend', [[1, 60, 50]]);
    expect(moving(root)).toBe(false);
  });

  it('runs none for a press or a tap', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointerup');
    expect(moving(root)).toBe(false);
    await touch(image(root), 'touchstart', [[1, 100, 50]]);
    expect(moving(root)).toBe(false);
    await touch(image(root), 'touchend', [[1, 100, 50]]);
    expect(moving(root)).toBe(false);
  });

  it('runs one for the wheel, until it rested for 200 ms', async () => {
    const root = await shown();
    vi.useFakeTimers();
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    expect(moving(root)).toBe(true);
    await later(150);
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    await later(199);
    expect(moving(root)).toBe(true);
    await later(1);
    expect(moving(root)).toBe(false);
  });

  it.each<[string, Zoom, number]>([
    ['out to the whole map', { scale: 1.1, x: 0.5, y: 0.5 }, 100],
    ['in at the largest scale', { scale: MAX_SCALE - 0.1, x: 0.5, y: 0.5 }, -100],
  ])('keeps one for the wheel %s, while it goes on turning there', async (_, at, deltaY) => {
    const root = await shown({ at });
    vi.useFakeTimers();
    await wheel(image(root), { ctrlKey: true, deltaY });
    expect(moving(root)).toBe(true);
    const reached = zoom();
    await later(150);
    await wheel(image(root), { ctrlKey: true, deltaY });
    expect(zoom()).toEqual(reached);
    await later(199);
    expect(moving(root)).toBe(true);
    await later(1);
    expect(moving(root)).toBe(false);
  });

  it.each([
    ['both lifted after it left', false],
    ['one lifted before it left', true],
  ])('hears the end of fingers whose target left the page, %s', async (_, early) => {
    const root = await shown();
    const mark = document.createElement('span');
    root.querySelector('.map-zoom')!.append(mark);
    const written = vi.spyOn(Storage.prototype, 'setItem');
    const [first, second]: Finger[] = [[1, 60, 50], [2, 140, 50]];
    await touch(mark, 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    await touch(mark, 'touchmove', [first, second]);
    if (early) {
      await touch(mark, 'touchend', [second], { rest: [first] });
    }
    mark.remove();
    expect(moving(root)).toBe(true);
    await touch(mark, 'touchend', early ? [first] : [first, second]);
    expect(moving(root)).toBe(false);
    expect(written).toHaveBeenCalledOnce();
  });

  it('keeps the gesture of a drag although a wheel before it rested', async () => {
    const root = await shown({ at: TWICE });
    vi.useFakeTimers();
    await wheel(image(root), { ctrlKey: true, deltaY: -10 });
    await pointer(image(root), 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    await later(300);
    expect(moving(root)).toBe(true);
    // Nor does one turned while the drag goes on.
    await wheel(image(root), { ctrlKey: true, deltaY: -10 });
    await later(300);
    expect(moving(root)).toBe(true);
    await pointer(view(root), 'pointerup');
    expect(moving(root)).toBe(false);
  });

  it('runs none for an arrow key or the buttons', async () => {
    const root = await shown({ at: TWICE });
    await fire(view(root), new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    expect(moving(root)).toBe(false);
    await fire(root.querySelector('.map-controls button')!, new MouseEvent('click', { bubbles: true }));
    expect(zoom().scale).toBeGreaterThan(2);
    expect(moving(root)).toBe(false);
  });

  /** The hook alone, on a view that only records what it is told. */
  async function gestured() {
    const told = vi.fn();
    function Gestured() {
      const box = useRef<HTMLDivElement>(null);
      const at = useRef<Zoom>(TWICE);
      useZoomGestures(box, () => at.current, (next) => (at.current = next), () => {}, true, { x: 1, y: 1 }, false, told);
      return (
        <div class="map-view" ref={box}>
          <svg class="map" />
        </div>
      );
    }
    return { root: await mount(<Gestured />), told };
  }

  it('ends a gesture as the map leaves the page', async () => {
    const { root, told } = await gestured();
    await pointer(view(root), 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 20 });
    await act(() => render(null, root));
    expect(told.mock.calls).toEqual([[true], [false]]);
  });

  it('ends the gesture of a wheel as the map leaves the page, and tells nothing after', async () => {
    const { root, told } = await gestured();
    vi.useFakeTimers();
    await wheel(view(root), { deltaY: -100 });
    await act(() => render(null, root));
    expect(told.mock.calls).toEqual([[true], [false]]);
    await later(300);
    expect(told.mock.calls).toEqual([[true], [false]]);
  });

  it('ends the gesture of a wheel although a press that never became a drag is pending', async () => {
    const root = await shown();
    vi.useFakeTimers();
    // Its release, outside the view, is not heard of.
    await pointer(image(root), 'pointerdown');
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    expect(moving(root)).toBe(true);
    await later(200);
    expect(moving(root)).toBe(false);
  });

  it('keeps the gesture of a pinch through a wheel turned during it', async () => {
    const root = await shown();
    vi.useFakeTimers();
    await touch(image(root), 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    await touch(image(root), 'touchmove', [[1, 60, 50], [2, 140, 50]]);
    await wheel(image(root), { ctrlKey: true, deltaY: -10 });
    await later(300);
    expect(moving(root)).toBe(true);
    await touch(image(root), 'touchend', [[1, 60, 50], [2, 140, 50]]);
    expect(moving(root)).toBe(false);
  });

  it('ends a pinch whose end is heard only outside the view, once no finger of it is left', async () => {
    const root = await shown();
    await touch(image(root), 'touchstart', [[1, 80, 50], [2, 120, 50]]);
    await touch(image(root), 'touchmove', [[1, 60, 50], [2, 140, 50]]);
    // As a browser does for a node that left a shadow root.
    await touch(document.body, 'touchend', [[2, 140, 50]], { rest: [[1, 60, 50]] });
    expect(moving(root)).toBe(true);
    await touch(document.body, 'touchcancel', [[1, 60, 50]]);
    expect(moving(root)).toBe(false);
  });

  it('is what the browser is told to move as a layer of its own', () => {
    expect(STYLES).toMatch(/\.map-zoom\.moving \{\s*will-change: transform;\s*\}/);
  });
});
