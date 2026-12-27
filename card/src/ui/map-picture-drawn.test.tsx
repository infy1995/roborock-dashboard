import type { ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { MapPicture, type DrawnPicture, type OverlayPlace, type Picture, type ShapeMemory } from './map-picture';
import { WHOLE } from './zoom';
import { WHEEL_REST } from './zoom-gestures';
import type { ZoomMemory } from './zoom-store';

const t = createTranslator('en');
const PICTURE: Picture = { url: '/a?_=1', name: 'Downstairs' };

/** How often each floor was drawn. */
let floors: string[];
const Floor = ({ name }: { name: string }) => {
  floors.push(name);
  return <svg class="map map-drawing" data-name={name} />;
};
/** A drawing of 100 x 60 cells, whose map takes 80 x 40 of them. */
const drawing = (name: string, more: Partial<DrawnPicture> = {}): DrawnPicture => ({
  width: 100, height: 60, box: { x0: 10, y0: 15, x1: 90, y1: 55 }, floor: <Floor name={name} />, ...more,
});

let shape: ShapeMemory;
let zoom: ZoomMemory;
let failed: Set<string>;
let places: OverlayPlace[];
let taps: [number, number][];
let hidden: number;
/** Which overlay the button on the map was of, as it was pressed. */
let pressed: string[];

beforeEach(() => {
  localStorage.clear();
  floors = [];
  shape = {};
  zoom = { places: new Map() };
  failed = new Set();
  places = [];
  taps = [];
  hidden = 0;
  pressed = [];
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  // The view is 200 x 100.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100));
  Object.defineProperty(Element.prototype, 'setPointerCapture', { value: () => {}, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).setPointerCapture;
  document.body.replaceChildren();
});

interface Shown {
  drawn?: DrawnPicture | null;
  picture?: Picture | 'held' | null;
  over?: string;
  entity?: string;
  hint?: string;
  layers?: ComponentChildren;
  tools?: ComponentChildren;
}
const frame = ({ drawn = null, picture = PICTURE, over = 'one', entity = 'image.map', ...more }: Shown) => (
  <MapPicture
    picture={picture}
    drawn={drawn}
    failed={failed}
    shape={shape}
    entity={entity}
    zoom={zoom}
    fixed={false}
    overlay={(place) => {
      places.push(place);
      return (
        <>
          <i class="over">{over}</i>
          <button class="map-room" onClick={() => void pressed.push(over)} />
        </>
      );
    }}
    onHidden={() => (hidden += 1)}
    onTap={(x, y) => void taps.push([x, y])}
    {...more}
    t={t}
  />
);
const find = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const nameOf = (root: ParentNode) => find(root, 'svg.map')?.dataset.name;
const fire = (target: Element, event: Event) => act(() => void target.dispatchEvent(event));
const pointer = (target: Element, type: string, x: number, buttons = 1) => {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, buttons });
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
  return fire(target, event);
};
const touches = (target: Element, type: string, ...xs: number[]) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const fingers = xs.map((x, identifier) => ({ identifier, clientX: x, clientY: 50, target }));
  Object.defineProperties(event, { touches: { value: type === 'touchend' ? [] : fingers }, changedTouches: { value: fingers } });
  return fire(target, event);
};

describe('a map that the card draws', () => {
  it('takes the place of the picture, which is not asked for, with all that lies over it and its buttons at once', async () => {
    const root = await mount(frame({ drawn: drawing('one'), hint: 'Tap a room', layers: <b class="layers" />, tools: <b class="tools" /> }));
    expect([root.querySelector('img'), nameOf(root), root.querySelector('.map-clip > .map') !== null]).toEqual([null, 'one', true]);
    expect(['.over', '.map-controls', '.map-hint', '.layers', '.tools'].filter((one) => !root.querySelector(one))).toEqual([]);
    expect(places.at(-1)!.frame).toBe(find(root, '.map-frame'));
  });

  it('needs no picture, also where one failed or there is none', async () => {
    failed.add(PICTURE.url);
    const root = await mount(frame({ drawn: drawing('one') }));
    expect(nameOf(root)).toBe('one');
    await mount(frame({ drawn: drawing('one'), picture: null }), root);
    expect(nameOf(root)).toBe('one');
  });

  it("is as large as core's picture of the same map, four pixels for a cell, in the same part of its frame", async () => {
    const root = await mount(frame({ drawn: drawing('one') }));
    expect(places.at(-1)!.natural).toEqual({ width: 400, height: 240 });
    const { style } = find(root, '.map-view')!;
    expect(['--map-w', '--map-h', '--img-width', '--img-height', '--img-left', '--img-top'].map((name) => style.getPropertyValue(name))).toEqual([
      '320', '160', '125%', '150%', '-12.5%', '-37.5%',
    ]);
    expect(shape).toMatchObject({ entity: 'image.map', url: undefined });
    // Kept for the next time, as those of a picture.
    expect(shape.stored!.get('image.map')).toEqual({ w: 320, h: 160 });
  });

  it('keeps its buttons and their focus through a new drawing, and as the picture takes its place', async () => {
    const root = await mount(frame({ drawn: drawing('one') }));
    const button = find(root, '.map-reset')!;
    button.focus();
    await mount(frame({ drawn: drawing('two') }), root);
    expect([nameOf(root), document.activeElement === button]).toEqual(['two', true]);
    await mount(frame({}), root);
    expect([root.querySelector('svg.map'), find(root, 'img.map') !== null, document.activeElement === button]).toEqual([null, true, true]);
    // The picture is not loaded yet: nothing lies over it.
    expect(root.querySelector('.over')).toBeNull();
  });

  it('comes into a frame that was held for it, and holds it again', async () => {
    const root = await mount(frame({ picture: 'held' }));
    expect([find(root, '.map-placeholder') !== null, root.querySelector('.map-controls')]).toEqual([true, null]);
    await mount(frame({ picture: 'held', drawn: drawing('one') }), root);
    expect([nameOf(root), find(root, '.map-controls') !== null, find(root, '.over') !== null]).toEqual(['one', true, true]);
    expect(hidden).toBe(0);
    await mount(frame({ picture: 'held' }), root);
    expect([find(root, '.map-placeholder') !== null, hidden]).toEqual([true, 1]);
  });

  it('stays in the page while the card is out of sight', async () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof seen) { seen = callback; }
      observe() {}
      disconnect() {}
    });
    const root = await mount(frame({ drawn: drawing('one') }));
    await act(() => seen([{ isIntersecting: true }]));
    await act(() => seen([{ isIntersecting: false }]));
    expect([nameOf(root), find(root, '.over') !== null, hidden]).toEqual(['one', true, 0]);
  });

  it('takes a tap by its own box, and the keyboard once it is zoomed', async () => {
    const root = await mount(frame({ drawn: drawing('one') }));
    await fire(find(root, '.map-view')!, new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }));
    expect(taps).toEqual([[0.25, 0.5]]);
    expect(find(root, '.map-view')!.getAttribute('role')).toBeNull();
    zoom.places.set('image.map', { scale: 2, x: 0.5, y: 0.5 });
    await mount(frame({ drawn: drawing('one') }), root);
    expect([find(root, '.map-view')!.getAttribute('role'), find(root, '.map-view')!.className]).toEqual(['group', 'map-view zoomed enlarged']);
  });

  it('has the zoom that was kept with the picture of the same map', async () => {
    zoom.places.set('image.map', { scale: 2, x: 0.5, y: 0.5 });
    const root = await mount(frame({ drawn: drawing('one') }));
    expect(find(root, '.map-zoom')!.style.transform).toContain('scale(2)');
    expect(places.at(-1)).toMatchObject({ scale: 2, settled: 2 });
  });
});

describe('a drawing that comes while the map moves', () => {
  const started = async () => {
    zoom.places.set('image.map', { scale: 2, x: 0.5, y: 0.5 });
    return mount(frame({ drawn: drawing('one') }));
  };
  const look = (root: ParentNode) => [nameOf(root), find(root, '.over')!.textContent];
  /** Two new ones, of another size. */
  const more = async (root: HTMLElement) => {
    await mount(frame({ drawn: drawing('two', { width: 200 }), over: 'two' }), root);
    await mount(frame({ drawn: drawing('three', { width: 300 }), over: 'three' }), root);
  };

  it.each([
    ['a drag', async (view: Element) => {
      await pointer(view, 'pointerdown', 100);
      await pointer(view, 'pointermove', 60);
      return () => pointer(view, 'pointerup', 60, 0);
    }],
    ['a pinch', async (view: Element) => {
      await touches(view, 'touchstart', 50, 100);
      await touches(view, 'touchmove', 40, 120);
      return () => touches(view, 'touchend', 40, 120);
    }],
    ['the wheel', async (view: Element) => {
      vi.useFakeTimers();
      await fire(view, new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true }));
      return () => act(() => void vi.advanceTimersByTime(WHEEL_REST + 1));
    }],
  ])('waits with all that lies over it for the end of %s, and then only the newest is drawn, once', async (_, begin) => {
    const root = await started();
    const end = await begin(find(root, '.map-view')!);
    const { scale, natural } = places.at(-1)!;
    const node = find(root, 'svg.map');
    await more(root);
    expect([...look(root), find(root, 'svg.map') === node, floors]).toEqual(['one', 'one', true, ['one']]);
    expect(places.at(-1)).toMatchObject({ natural, scale, settled: 2 });
    await end();
    expect([...look(root), floors]).toEqual(['three', 'three', ['one', 'three']]);
    expect(places.at(-1)).toMatchObject({ natural: { width: 1200 }, scale, settled: scale });
  });

  describe('takes no tap', () => {
    const tap = async (root: ParentNode, detail = 1) => {
      for (const target of [find(root, '.map-room')!, find(root, '.map-view')!]) {
        await fire(target, new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 50, detail }));
      }
    };
    const wheel = (root: ParentNode) => fire(find(root, '.map-view')!, new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true }));
    const rest = () => act(() => void vi.advanceTimersByTime(WHEEL_REST + 1));
    beforeEach(() => void vi.useFakeTimers());

    it('until what it would mean is on the screen, also of a tool of the map, but the buttons of the zoom and the layers work', async () => {
      const tool = vi.fn();
      const zoomed = () => zoom.places.get('image.map')!.scale;
      const tools = <button class="tool" onClick={tool} />;
      zoom.places.set('image.map', { scale: 2, x: 0.5, y: 0.5 });
      const layer = vi.fn();
      const layers = <div class="map-layers"><button class="layer" onClick={layer} /></div>;
      const root = await mount(frame({ drawn: drawing('one'), tools, layers }));
      await wheel(root);
      await mount(frame({ drawn: drawing('two'), over: 'two', tools, layers }), root);
      await tap(root);
      // Nor by the keyboard.
      await tap(root, 0);
      await act(() => find(root, '.tool')!.click());
      expect([pressed, taps, tool.mock.calls]).toEqual([[], [], []]);
      await act(() => find(root, '.layer')!.click());
      expect(layer).toHaveBeenCalledTimes(1);
      const before = zoomed();
      await act(() => find(root, '.map-controls button')!.click());
      expect(zoomed()).toBeGreaterThan(before);
      await rest();
      await tap(root);
      await act(() => find(root, '.tool')!.click());
      expect([pressed, taps.length, tool.mock.calls.length]).toEqual([['two'], 1, 1]);
    });

    it('that began on the map of before, but the next one', async () => {
      const root = await started();
      await wheel(root);
      await mount(frame({ drawn: drawing('two'), over: 'two' }), root);
      await pointer(find(root, '.map-room')!, 'pointerdown', 100);
      await rest();
      await fire(find(root, '.map-room')!, new MouseEvent('click', { bubbles: true, detail: 1 }));
      expect(pressed).toEqual([]);
      // One without a press of its own, as of a screen reader, and one of a key.
      await tap(root);
      await tap(root, 0);
      expect(pressed).toEqual(['two', 'two']);
      await pointer(find(root, '.map-room')!, 'pointerdown', 100);
      await tap(root);
      expect(pressed).toEqual(['two', 'two', 'two']);
    });

    it('that began too early, but a key right after it, as after a press that brought no click', async () => {
      const root = await started();
      await wheel(root);
      await mount(frame({ drawn: drawing('two'), over: 'two' }), root);
      await pointer(find(root, '.map-room')!, 'pointerdown', 100);
      await rest();
      await fire(find(root, '.map-room')!, new MouseEvent('click', { bubbles: true, detail: 0 }));
      expect(pressed).toEqual(['two']);
    });
  });

  it('is there at once for another map, whose frame no finger is on', async () => {
    const root = await started();
    await pointer(find(root, '.map-view')!, 'pointerdown', 100);
    await pointer(find(root, '.map-view')!, 'pointermove', 60);
    await mount(frame({ drawn: drawing('two'), entity: 'image.upstairs', over: 'two' }), root);
    expect(look(root)).toEqual(['two', 'two']);
    expect(zoom.places.get('image.upstairs') ?? WHOLE).toEqual(WHOLE);
  });
});
