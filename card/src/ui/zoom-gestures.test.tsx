import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { MapPicture, type Picture, type ShapeMemory } from './map-picture';
import { WHOLE, type Zoom } from './zoom';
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
}: { url?: string; fixed?: boolean; picture?: Picture | 'held' } = {}) => (
  <MapPicture
    picture={picture ?? { url, name: 'Downstairs' }}
    failed={failed}
    shape={shape}
    entity="image.map"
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

  it('follows a pinch of a touchpad, which turns the wheel only a little', async () => {
    const root = await shown();
    await wheel(image(root), { ctrlKey: true, deltaY: -5 });
    expectZoomedAtTopLeft(Math.exp(0.05));
  });

  it('counts lines and pages as 16 pixels', async () => {
    for (const deltaMode of [1, 2]) {
      memory.places.clear();
      const root = await shown();
      await wheel(image(root), { ctrlKey: true, deltaY: -1, deltaMode });
      expectZoomedAtTopLeft(Math.exp(0.16));
    }
  });

  it('zooms out as far as the whole map', async () => {
    const root = await shown({ at: TWICE });
    await wheel(image(root), { ctrlKey: true, deltaY: 100 });
    expect(zoom().scale).toBeCloseTo(2 * Math.exp(-0.25));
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
    const root = await shown();
    // Else the browser would zoom the page.
    expect(await wheel(image(root), { ctrlKey: true, deltaY: 100 })).toBe(true);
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

  it('does not start with another button, a finger, a button of the card or on the whole map', async () => {
    const root = await shown({ at: TWICE });
    await pointer(image(root), 'pointerdown', { button: 2, buttons: 2 });
    await pointer(image(root), 'pointerdown', { pointerType: 'touch' });
    await pointer(root.querySelector('.map-controls button')!, 'pointerdown');
    await pointer(view(root), 'pointermove', { x: 100 });
    expect(zoom()).toEqual(TWICE);
    memory.places.set('image.map', WHOLE);
    await pointer(image(root), 'pointerdown');
    expect(capture).not.toHaveBeenCalled();
  });

  it('has the cursor of a map that can be dragged only while it is zoomed', async () => {
    const root = await shown();
    expect(view(root).classList.contains('zoomed')).toBe(false);
    await wheel(image(root), { ctrlKey: true, deltaY: -100 });
    expect(view(root).classList.contains('zoomed')).toBe(true);
    // The browser would drag the picture itself away.
    expect(image(root).getAttribute('draggable')).toBe('false');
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
