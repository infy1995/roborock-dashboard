import type { ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { mapPicture } from '../data/hass';
import { createTranslator } from '../i18n';
import { STYLES } from '../styles/styles';
import { fakeHass, mount } from '../testing/fake-hass';
import { ICONS } from './icons';
import { MapPicture, type OverlayPlace, type ShapeMemory } from './map-picture';
import type { ZoomMemory } from './zoom-store';

const t = createTranslator('en');
const picture = (url = '/api/image_proxy/image.map?token=a&_=1') => ({ url, name: 'Downstairs' });

/** The urls that were ever given to an image. */
let requested: string[];
/** The urls that failed, as the card keeps them. */
let failed: Set<string>;
let shapeMemory: ShapeMemory;
let zoomMemory: ZoomMemory;
/** The properties of the zoom, for the map of these tests. */
const zoomProps = () => ({ entity: 'image.map', zoom: zoomMemory, fixed: false });
const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;

class FakeObserver {
  static all: FakeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(readonly callback: (entries: { isIntersecting: boolean }[]) => void) {
    FakeObserver.all.push(this);
  }
  observe(element: Element) {
    this.observed.push(element);
  }
  disconnect() {
    this.disconnected = true;
  }
}

/** The browser reports whether the card is in the viewport. */
const intersect = (isIntersecting: boolean) =>
  act(() => FakeObserver.all.forEach((o) => o.callback([{ isIntersecting }])));

/** The tab is shown or hidden. */
const setVisibility = (state: 'visible' | 'hidden') =>
  act(() => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

const image = (root: ParentNode) => root.querySelector<HTMLImageElement>('img.map');

beforeEach(() => {
  requested = [];
  failed = new Set();
  shapeMemory = {};
  zoomMemory = { places: new Map() };
  FakeObserver.all = [];
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    get: srcDescriptor.get,
    set(this: HTMLImageElement, value: string) {
      requested.push(value);
      srcDescriptor.set!.call(this, value);
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(HTMLImageElement.prototype, 'src', srcDescriptor);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('map picture', () => {
  it('shows the picture with the name of the map as its text', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(image(root)?.getAttribute('src')).toBe('/api/image_proxy/image.map?token=a&_=1');
    expect(image(root)?.alt).toBe('Map: Downstairs');
  });

  it('shows nothing without a picture', async () => {
    const root = await mount(<MapPicture picture={null} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(root.innerHTML).toBe('');
  });

  it('hides a picture that fails to load and does not try again by itself', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame')?.innerHTML).toBe('');
    // The same picture again, as when the state changes in another way.
    await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(image(root)).toBeNull();
    expect(requested).toHaveLength(1);
    // Said once, and without the address, which holds the access token.
    expect(debug.mock.calls).toEqual([
      ['roborock-dashboard-card: the map picture could not be loaded'],
    ]);
    debug.mockRestore();
  });

  it('tries a refreshed picture again after a failure', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    await mount(<MapPicture picture={picture('/new?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/new?_=2');
  });

  it('follows the picture while it is visible', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
  });
});

describe('map picture, only while it can be seen', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });

  it('requests nothing until the browser says the card is in view', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-placeholder')).not.toBeNull();
    expect(requested).toEqual([]);
    await intersect(true);
    expect(requested).toEqual([picture().url]);
    expect(root.querySelector('.map-placeholder')).toBeNull();
  });

  it('watches the card with one observer and stops with it', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(FakeObserver.all).toHaveLength(1);
    expect(FakeObserver.all[0].observed).toHaveLength(1);
    await mount(null, root);
    expect(FakeObserver.all[0].disconnected).toBe(true);
    // A tab change after the card is gone starts nothing.
    await setVisibility('hidden');
    await setVisibility('visible');
    expect(requested).toEqual([]);
  });

  it('removes the picture when the card leaves the view', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await intersect(true);
    await intersect(false);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-placeholder')).not.toBeNull();
  });

  it('requests only the current url after it was hidden while the state changed', async () => {
    const root = await mount(<MapPicture picture={picture('/a?token=old&_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await intersect(true);
    await intersect(false);
    // The token rotates and the map is redrawn while the card is out of view.
    await mount(<MapPicture picture={picture('/a?token=mid&_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    await mount(<MapPicture picture={picture('/a?token=new&_=3')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(requested).toEqual(['/a?token=old&_=1']);
    await intersect(true);
    expect(requested).toEqual(['/a?token=old&_=1', '/a?token=new&_=3']);
    expect(image(root)?.getAttribute('src')).toBe('/a?token=new&_=3');
  });

  it('removes the picture while the tab is hidden and brings it back when shown', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await intersect(true);
    await setVisibility('hidden');
    expect(image(root)).toBeNull();
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(requested).toEqual(['/a?_=1']);
    await setVisibility('visible');
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
  });

  it('requests nothing while the card is detached from the page, and again once it is attached', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await intersect(true);
    expect(requested).toEqual(['/a?_=1']);
    root.remove();
    // Detached, it gets the news of the observer, or a new state.
    await intersect(false);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(image(root)).toBeNull();
    // Attached, the browser says it is in view; the card already holds the current state.
    document.body.append(root);
    await intersect(true);
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
    expect(requested).toEqual(['/a?_=1', '/a?_=2']);
  });

  it('does not take the browser report for the card being attached', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    root.remove();
    // A report that the card is in view, though it is detached.
    await intersect(true);
    expect(image(root)).toBeNull();
    expect(requested).toEqual([]);
  });
});

describe('map picture proportions', () => {
  /** The picture loads with the size it has. */
  const loaded = (root: ParentNode, width: number, height: number) =>
    act(() => {
      const img = image(root)!;
      Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
      img.dispatchEvent(new Event('load'));
    });
  const view = (root: ParentNode) => root.querySelector<HTMLElement>('.map-frame > .map-view')!;
  const property = (root: ParentNode, name: string) => view(root).style.getPropertyValue(name);
  /** The proportions of the shown area, or '' before there are any. */
  const ratio = (root: ParentNode) =>
    view(root).getAttribute('style')
      ? `${property(root, '--map-w')} / ${property(root, '--map-h')}`
      : '';
  /** The pixels of a picture are readable and opaque in this area only. */
  const readable = (box: { x: number; y: number; width: number; height: number }) =>
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let y = box.y; y < box.y + box.height; y++)
          for (let x = box.x; x < box.x + box.width; x++) data[(y * width + x) * 4 + 3] = 255;
        return { data };
      },
    } as unknown as CanvasRenderingContext2D);
  /** What was logged about showing the map whole. */
  const wholeLines = (debug: { mock: { calls: unknown[][] } }) =>
    debug.mock.calls.filter(([text]) => String(text).includes('shown whole'));

  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });

  it('shows the area with the map: its size, and where the picture lies in it', async () => {
    readable({ x: 64, y: 40, width: 392, height: 400 });
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await loaded(root, 520, 480);
    expect(view(root).querySelector('img.map')).not.toBeNull();
    expect(property(root, '--map-w')).toBe('408');
    expect(property(root, '--map-h')).toBe('416');
    expect(property(root, '--img-width')).toBe(`${(520 / 408) * 100}%`);
    expect(property(root, '--img-height')).toBe(`${(480 / 416) * 100}%`);
    expect(property(root, '--img-left')).toBe(`${(-56 / 408) * 100}%`);
    expect(property(root, '--img-top')).toBe(`${(-32 / 416) * 100}%`);
    // Only custom properties, so that the stylesheet decides the size.
    expect([...view(root).style].every((name) => name.startsWith('--'))).toBe(true);
    expect(wholeLines(vi.mocked(console.debug))).toEqual([]);
  });

  it('says once why the map is shown whole, and again for another reason', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await loaded(root, 600, 1000);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    await loaded(root, 600, 1000);
    const line = (reason: string) => ['roborock-dashboard-card: the map is shown whole: %s', reason];
    expect(wholeLines(vi.mocked(console.debug))).toEqual([line('it cannot be read')]);
    readable({ x: 0, y: 0, width: 600, height: 1000 });
    await loaded(root, 600, 1000);
    expect(wholeLines(vi.mocked(console.debug))).toEqual([
      line('it cannot be read'),
      line('it has no transparent margins'),
    ]);
  });

  it('says the same reason again after a picture that was cropped', async () => {
    const empty = { x: 0, y: 0, width: 0, height: 0 };
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    readable(empty);
    await loaded(root, 600, 1000);
    readable({ x: 100, y: 100, width: 200, height: 200 });
    await loaded(root, 600, 1000);
    readable(empty);
    await loaded(root, 600, 1000);
    const line = ['roborock-dashboard-card: the map is shown whole: %s', 'it is empty'];
    expect(wholeLines(vi.mocked(console.debug))).toEqual([line, line]);
  });

  it('leaves the frame at its default proportions before a picture loaded', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(ratio(root)).toBe('');
  });

  it('gives the frame the proportions of the loaded picture', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await loaded(root, 600, 1000);
    expect(ratio(root)).toBe('600 / 1000');
  });

  it('ignores a picture that reports no size', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await loaded(root, 0, 0);
    expect(ratio(root)).toBe('');
    await loaded(root, 600, 0);
    expect(ratio(root)).toBe('');
  });

  it('keeps the proportions for a new picture and for the placeholder', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await intersect(true);
    await loaded(root, 600, 1000);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(ratio(root)).toBe('600 / 1000');
    // Out of view: the placeholder sits in a frame of the same proportions.
    await intersect(false);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame > .map-view > .map-placeholder')).not.toBeNull();
    expect(ratio(root)).toBe('600 / 1000');
  });

  describe('that the browser remembers', () => {
    const KEY = 'roborock-dashboard-card:map-shape:image.map';
    const remember = (key = KEY) => localStorage.setItem(key, '{"w":736,"h":496}');
    const shown = (entity = 'image.map', more: { overlay?: () => string; onTap?: () => void } = {}) => (
      <MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} entity={entity} {...more} t={t} />
    );

    it('are there from the first draw, and stand for no loaded picture', async () => {
      remember();
      const overlay = vi.fn(() => 'over');
      const onTap = vi.fn();
      const root = await mount(shown('image.map', { overlay, onTap }));
      expect(ratio(root)).toBe('736 / 496');
      const frame = root.querySelector<HTMLElement>('.map-frame')!;
      expect([...frame.style]).toEqual(['--map-w', '--map-h']);
      expect([...view(root).style]).toEqual(['--map-w', '--map-h']);
      await act(() => image(root)!.click());
      expect(shapeMemory.current).toBeUndefined();
      expect(overlay).not.toHaveBeenCalled();
      expect(onTap).not.toHaveBeenCalled();
      expect(root.querySelector('.map-controls')).toBeNull();
    });

    it('draw nothing and take no tap for the next floor before its picture loaded, also one of the same size', async () => {
      const overlay = vi.fn(() => 'over');
      const onTap = vi.fn();
      const root = await mount(shown('image.map', { overlay }));
      await loaded(root, 600, 1000);
      expect(overlay).toHaveBeenCalled();
      overlay.mockClear();
      await mount(shown('image.upstairs', { overlay, onTap }), root);
      // Its size is known before the rest of it loaded, and the card is drawn anew.
      Object.defineProperties(image(root)!, { naturalWidth: { value: 600, configurable: true }, naturalHeight: { value: 1000, configurable: true } });
      await mount(shown('image.upstairs', { overlay, onTap }), root);
      vi.spyOn(image(root)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 60, 100));
      await act(() => image(root)!.click());
      expect(overlay).not.toHaveBeenCalled();
      expect(onTap).not.toHaveBeenCalled();
      await loaded(root, 600, 1000);
      await act(() => image(root)!.click());
      expect(overlay).toHaveBeenCalled();
      expect(onTap).toHaveBeenCalledOnce();
    });

    it('hold the place of the placeholder', async () => {
      vi.stubGlobal('IntersectionObserver', FakeObserver);
      remember();
      const root = await mount(shown());
      expect(root.querySelector('.map-placeholder')).not.toBeNull();
      expect(ratio(root)).toBe('736 / 496');
    });

    it('are those of this map only', async () => {
      remember('roborock-dashboard-card:map-shape:image.other');
      const root = await mount(shown());
      expect(ratio(root)).toBe('');
    });

    it('go before those of the floor shown until now, which go before 4:3', async () => {
      remember('roborock-dashboard-card:map-shape:image.upstairs');
      const root = await mount(shown());
      await loaded(root, 600, 1000);
      await mount(shown('image.upstairs'), root);
      expect(ratio(root)).toBe('736 / 496');
      expect(property(root, '--img-width')).toBe('');
      await mount(shown('image.cellar'), root);
      expect(ratio(root)).toBe('600 / 1000');
      await mount(shown('image.upstairs'), root);
      await loaded(root, 500, 500);
      expect(ratio(root)).toBe('500 / 500');
      expect(localStorage.getItem('roborock-dashboard-card:map-shape:image.upstairs')).toBe('{"w":500,"h":500}');
      expect(localStorage.getItem('roborock-dashboard-card:map-shape:image.cellar')).toBeNull();
    });

    it('are stored as the picture loads, the shown area of it', async () => {
      readable({ x: 64, y: 40, width: 392, height: 400 });
      const root = await mount(shown());
      expect(localStorage).toHaveLength(0);
      await loaded(root, 520, 480);
      expect(localStorage.getItem(KEY)).toBe('{"w":408,"h":416}');
    });
  });

  it('keeps the frame empty after a failed load, whatever it held', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    await loaded(root, 600, 1000);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(root.querySelector('.map-frame')?.innerHTML).toBe('');
  });
});

describe('map picture sizes in container units', () => {
  it('rounds the corners of a map that is not enlarged, by 8 px on the screen', async () => {
    expect(STYLES).toMatch(/\.map-view:not\(\.enlarged\) \.map-clip \{\s*border-radius: calc\(8px \* var\(--unzoom, 1\)\);/);
    for (const [scale, x, enlarged] of [[1, 0.5, false], [1, 0.3, false], [0.5, 0.5, false], [2, 0.5, true]] as const) {
      const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={{}} t={t} {...zoomProps()} zoom={{ places: new Map([['image.map', { scale, x, y: 0.5 }]]) }} entity="image.map" />);
      expect(root.querySelector('.map-view')!.matches('.enlarged'), `${scale} at ${x}`).toBe(enlarged);
      expect(root.querySelector<HTMLElement>('.map-clip')!.style.getPropertyValue('--unzoom')).toBe(String(1 / scale));
    }
  });

  it('draws the whole map at 0.8 of the box the view holds it in, and keeps that box for the buttons', () => {
    const rule = (selector: string) => {
      const start = STYLES.indexOf(`\n${selector} {`);
      return STYLES.slice(start, STYLES.indexOf('\n}', start));
    };
    const fit = (axis: 'width' | 'height') =>
      axis === 'width'
        ? 'min(100cqw, 100cqh * var(--map-w, 4) / var(--map-h, 3))'
        : 'min(100cqh, 100cqw * var(--map-h, 3) / var(--map-w, 4))';
    expect(rule('.map-zoom, .map-placeholder')).toContain(`width: calc(0.8 * ${fit('width')});`);
    expect(rule('.map-zoom, .map-placeholder')).toContain(`height: calc(0.8 * ${fit('height')});`);
    expect(rule('.map-whole')).toContain(`width: ${fit('width')};`);
    expect(rule('.map-whole')).toContain(`height: ${fit('height')};`);
  });

  it('has a view high enough for the buttons in the corner of the full box, whatever the map', () => {
    const rule = (selector: string) => {
      const start = STYLES.indexOf(`\n${selector} {`);
      return STYLES.slice(start, STYLES.indexOf('\n}', start));
    };
    expect(rule('.map-view')).toContain('min-height: calc(44px + 2 * 8px);');
    // The layer of the buttons has the same minimum, and the box of the map.
    expect(rule('.map-whole')).toContain('min-height: calc(44px + 2 * 8px);');
    expect(rule('.map-whole')).toContain('pointer-events: none;');
    expect(rule('.map-controls')).toContain('pointer-events: auto;');
  });
});

describe('map picture held back for now', () => {
  it('keeps the placeholder and never an image, in view or not', async () => {
    const root = await mount(
      <MapPicture picture="held" failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />,
    );
    expect(root.querySelector('.map-frame > .map-view > .map-placeholder')).not.toBeNull();
    expect(image(root)).toBeNull();
    expect(requested).toEqual([]);
  });
});

describe('map picture and the connection', () => {
  const MAP = 'image.map';
  const states = (hass: ReturnType<typeof fakeHass>) => ({
    ...hass.states,
    [MAP]: {
      entity_id: MAP,
      state: '2026-12-06',
      attributes: { entity_picture: '/api/image_proxy/image.map?token=a' },
    },
  });

  it('has no picture to show while Home Assistant is disconnected, and has it back after', async () => {
    const base = fakeHass();
    const lost = fakeHass({ states: states(base), connected: false });
    const root = await mount(<MapPicture picture={mapPicture(lost, MAP)} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />);
    expect(image(root)).toBeNull();
    expect(requested).toEqual([]);
    const back = fakeHass({ states: states(base), connected: true });
    await mount(<MapPicture picture={mapPicture(back, MAP)} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/api/image_proxy/image.map?token=a&_=2026-12-06');
  });

  it('removes a shown picture when the connection is lost', async () => {
    const base = fakeHass();
    const root = await mount(
      <MapPicture picture={mapPicture(fakeHass({ states: states(base) }), MAP)} failed={failed} shape={shapeMemory} {...zoomProps()} t={t} />,
    );
    expect(image(root)).not.toBeNull();
    await mount(
      <MapPicture
        picture={mapPicture(fakeHass({ states: states(base), connected: false }), MAP)}
        failed={failed}
        shape={shapeMemory} {...zoomProps()}
        t={t}
      />,
      root,
    );
    expect(image(root)).toBeNull();
  });
});

describe('map picture zoom', () => {
  const ZOOMED = ['roborock-dashboard-card: the map is zoomed or moved'];
  const AGAIN = ['roborock-dashboard-card: the map is whole again'];
  /** What was logged about the zoom. */
  let logged: unknown[][];

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, 'debug').mockImplementation((...line: unknown[]) => {
      if (/is zoomed|whole again/.test(String(line[0]))) {
        logged.push(line);
      }
    });
  });

  const element = (url = '/a?_=1', entity = 'image.map') => (
    <MapPicture
      picture={picture(url)}
      failed={failed}
      shape={shapeMemory}
      t={t}
      {...zoomProps()}
      entity={entity}
    />
  );
  const load = (root: ParentNode) =>
    act(() => {
      image(root)!.dispatchEvent(new Event('load'));
    });
  async function shown() {
    const root = await mount(element());
    await load(root);
    return root;
  }
  const view = (root: ParentNode) => root.querySelector<HTMLElement>('.map-view')!;
  const control = (root: ParentNode, name: string) =>
    root.querySelector<HTMLButtonElement>(`.map-controls button[aria-label="${name}"]`)!;
  const labels = (root: ParentNode) =>
    [...root.querySelectorAll('button')].map((node) => node.getAttribute('aria-label'));
  const press = (root: ParentNode, name: string) =>
    act(() => {
      control(root, name).click();
    });
  const transformOf = (root: ParentNode) =>
    root.querySelector<HTMLElement>('.map-zoom')!.style.transform;
  const disabled = (root: ParentNode) =>
    ['Zoom in', 'Zoom out', 'Show the whole map'].filter(
      (name) => control(root, name).getAttribute('aria-disabled') === 'true',
    );
  /** The attributes the keyboard needs of the view. */
  const keyboard = (root: ParentNode) =>
    ['tabindex', 'role', 'aria-label'].map((name) => view(root).getAttribute(name));
  /** Presses a key and says whether the card took it. */
  async function key(target: Element, name: string, more: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...more,
    });
    await act(() => {
      target.dispatchEvent(event);
    });
    return event.defaultPrevented;
  }

  it('has its three buttons once the picture is loaded', async () => {
    const root = await mount(element());
    expect(labels(root)).toEqual([]);
    await load(root);
    expect(labels(root)).toEqual(['Zoom in', 'Zoom out', 'Show the whole map']);
    expect(root.querySelector('.map-view > .map-zoom > .map-clip > img.map')).not.toBeNull();
    // On the layer that has the box of the whole map, after the zoomed one.
    expect(root.querySelectorAll('.map-view > .map-whole > .map-controls button')).toHaveLength(3);
    expect(root.querySelector('.map-view > .map-zoom + .map-whole')).not.toBeNull();
    expect(root.querySelector('.map-zoom .map-controls')).toBeNull();
    expect(transformOf(root)).toBe('');
    // A new picture in the same image keeps them, and a focus on one of them.
    control(root, 'Zoom in').focus();
    await mount(element('/a?_=2'), root);
    expect(document.activeElement).toBe(control(root, 'Zoom in'));
  });

  it('draws its buttons with the icons of zooming in, out and to fit', async () => {
    const root = await shown();
    const drawn = (name: string) =>
      control(root, name).querySelector('svg.icon path')?.getAttribute('d');
    expect(drawn('Zoom in')).toBe(ICONS.zoomIn);
    expect(drawn('Zoom out')).toBe(ICONS.zoomOut);
    expect(drawn('Show the whole map')).toBe(ICONS.zoomFit);
    expect(control(root, 'Zoom in').querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no buttons on a placeholder, nor before the picture that comes back loaded', async () => {
    const root = await shown();
    await setVisibility('hidden');
    expect(labels(root)).toEqual([]);
    await setVisibility('visible');
    expect(labels(root)).toEqual([]);
    await load(root);
    expect(labels(root)).toHaveLength(3);
  });

  it('has no buttons on a picture that failed', async () => {
    const root = await shown();
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(labels(root)).toEqual([]);
  });

  it('only transforms the loaded picture', async () => {
    const root = await shown();
    const before = image(root);
    await press(root, 'Zoom in');
    expect(transformOf(root)).toBe('translate(-25%, -25%) scale(1.5)');
    expect(image(root)).toBe(before);
    expect(requested).toHaveLength(1);
    await press(root, 'Zoom out');
    expect(transformOf(root)).toBe('');
    await press(root, 'Zoom in');
    await press(root, 'Zoom in');
    await press(root, 'Show the whole map');
    expect(transformOf(root)).toBe('');
  });

  it('marks the buttons that would change nothing, which then change nothing', async () => {
    const root = await shown();
    expect(disabled(root)).toEqual(['Show the whole map']);
    await press(root, 'Show the whole map');
    expect(transformOf(root)).toBe('');
    // Half the whole map takes two presses, the second a shorter one.
    await press(root, 'Zoom out');
    expect(disabled(root)).toEqual([]);
    await press(root, 'Zoom out');
    expect(disabled(root)).toEqual(['Zoom out']);
    const least = transformOf(root);
    expect(least).toBe('translate(25%, 25%) scale(0.5)');
    await press(root, 'Zoom out');
    expect(transformOf(root)).toBe(least);
    // Back through the whole map, which a press does not pass.
    await press(root, 'Zoom in');
    await press(root, 'Zoom in');
    expect(disabled(root)).toEqual(['Show the whole map']);
    // Not `disabled`, which would lose the focus.
    expect(root.querySelector('button[disabled]')).toBeNull();
    // 6.25 times the map (5 times the box it is fitted in) takes five presses.
    for (let count = 0; count < 4; count += 1) {
      await press(root, 'Zoom in');
    }
    expect(disabled(root)).toEqual([]);
    await press(root, 'Zoom in');
    expect(disabled(root)).toEqual(['Zoom in']);
    const most = transformOf(root);
    expect(most).toContain('scale(6.25)');
    await press(root, 'Zoom in');
    expect(transformOf(root)).toBe(most);
  });

  it('offers the whole map also where it is only moved, and brings it back to the middle', async () => {
    zoomMemory.places.set('image.map', { scale: 1, x: 0.3, y: 0.5 });
    const root = await shown();
    expect(disabled(root)).toEqual([]);
    expect(transformOf(root)).toBe('translate(20%, 0%) scale(1)');
    expect(keyboard(root)[0]).toBe('0');
    await press(root, 'Show the whole map');
    expect(transformOf(root)).toBe('');
    expect(disabled(root)).toEqual(['Show the whole map']);
    expect(zoomMemory.places.get('image.map')).toEqual({ scale: 1, x: 0.5, y: 0.5 });
  });

  it('is a group the keyboard reaches only while it is zoomed', async () => {
    const root = await shown();
    expect(keyboard(root)).toEqual([null, null, null]);
    expect(await key(view(root), 'ArrowLeft')).toBe(false);
    await press(root, 'Zoom in');
    expect(keyboard(root)).toEqual(['0', 'group', 'Map, view changed']);
    await press(root, 'Show the whole map');
    expect(keyboard(root)).toEqual([null, null, null]);
  });

  it('moves what is seen by a tenth of the view with the arrow keys', async () => {
    zoomMemory.places.set('image.map', { scale: 2, x: 0.5, y: 0.5 });
    const root = await shown();
    // The map moves against the arrow, by 10% of the view.
    for (const [name, expected] of [
      ['ArrowLeft', 'translate(-40%, -50%) scale(2)'],
      ['ArrowRight', 'translate(-50%, -50%) scale(2)'],
      ['ArrowRight', 'translate(-60%, -50%) scale(2)'],
      ['ArrowUp', 'translate(-60%, -40%) scale(2)'],
      ['ArrowDown', 'translate(-60%, -50%) scale(2)'],
    ]) {
      expect(await key(view(root), name)).toBe(true);
      expect(transformOf(root)).toBe(expected);
    }
  });

  it('leaves other keys, keys with a modifier and those of the buttons alone', async () => {
    const root = await shown();
    await press(root, 'Zoom in');
    const before = transformOf(root);
    expect(await key(view(root), 'PageDown')).toBe(false);
    // Alt and an arrow go back and forth in the history of the browser.
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
      expect(await key(view(root), 'ArrowLeft', { [modifier]: true })).toBe(false);
    }
    expect(await key(control(root, 'Zoom in'), 'ArrowLeft')).toBe(false);
    expect(transformOf(root)).toBe(before);
  });

  it('keeps the focus on the "whole map" button when the view loses its own', async () => {
    const root = await shown();
    for (const name of ['Show the whole map', 'Zoom out']) {
      await press(root, 'Zoom in');
      view(root).focus();
      expect(document.activeElement).toBe(view(root));
      await press(root, name);
      expect(document.activeElement).toBe(control(root, 'Show the whole map'));
    }
  });

  it('moves that focus without scrolling the page to the button', async () => {
    const root = await shown();
    await press(root, 'Zoom in');
    view(root).focus();
    const focus = vi.spyOn(control(root, 'Show the whole map'), 'focus');
    await press(root, 'Zoom out');
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('moves no focus that was not on the view at a reset', async () => {
    const root = await shown();
    await press(root, 'Zoom in');
    control(root, 'Zoom out').focus();
    await press(root, 'Zoom out');
    expect(document.activeElement).toBe(control(root, 'Zoom out'));
  });

  it('keeps the zoom while the tab is hidden and for a new picture', async () => {
    const root = await shown();
    await press(root, 'Zoom in');
    const zoomed = transformOf(root);
    await setVisibility('hidden');
    // Nothing to move or to reach while there is no picture.
    expect(keyboard(root)).toEqual([null, null, null]);
    await setVisibility('visible');
    expect(transformOf(root)).toBe(zoomed);
    await mount(element('/a?_=2'), root);
    await load(root);
    expect(transformOf(root)).toBe(zoomed);
  });

  it('keeps the zoom of each map apart', async () => {
    const root = await shown();
    await press(root, 'Zoom in');
    await mount(element('/b?_=1', 'image.other'), root);
    expect(transformOf(root)).toBe('');
    await mount(element('/a?_=1'), root);
    expect(transformOf(root)).toBe('translate(-25%, -25%) scale(1.5)');
  });

  describe('in a view with room to spare', () => {
    /** The size of every element, as the stand-in for `ResizeObserver` reports it. */
    let size: { width: number; height: number };
    const observing = new Set<() => void>();
    /** Further from the middle than a view of the shape of the map lets it go. */
    const AT = { scale: 0.5, x: 3, y: 0.5 };

    beforeEach(() => {
      // Four times as wide as high, so three times as wide as a map of 4:3.
      size = { width: 400, height: 100 };
      observing.clear();
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size.width);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size.height);
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private readonly report: () => void) {}
          observe() {
            observing.add(this.report);
          }
          disconnect() {
            observing.delete(this.report);
          }
        },
      );
    });

    const resize = (width: number, height: number) =>
      act(() => {
        size = { width, height };
        observing.forEach((report) => report());
      });

    async function shownAt(at: { scale: number; x: number; y: number }) {
      zoomMemory.places.set('image.map', at);
      return shown();
    }

    it('follows a new size of the view, and keeps the place it was given', async () => {
      const written = vi.spyOn(Storage.prototype, 'setItem');
      const root = await shownAt(AT);
      // The view is 3.75 times as wide as the map drawn at 0.8: it holds the place.
      expect(transformOf(root)).toBe('translate(-100%, 25%) scale(0.5)');
      // Of the shape of the map: 1.25 times it, so its middle goes to the edge of the view.
      await resize(400, 300);
      expect(transformOf(root)).toBe('translate(-37.5%, 25%) scale(0.5)');
      // The same size again, and one that is only higher.
      await resize(400, 300);
      await resize(400, 600);
      expect(transformOf(root)).toBe('translate(-37.5%, 25%) scale(0.5)');
      // No size, as in a hidden tab: the last one stays.
      await resize(0, 0);
      expect(transformOf(root)).toBe('translate(-37.5%, 25%) scale(0.5)');
      await resize(400, 100);
      expect(transformOf(root)).toBe('translate(-100%, 25%) scale(0.5)');
      expect(zoomMemory.places.get('image.map')).toEqual(AT);
      expect(written).not.toHaveBeenCalled();
    });

    it('measures nothing in a view without a size', async () => {
      size = { width: 0, height: 0 };
      const root = await shownAt({ scale: 2, x: 0.25, y: 0.25 });
      expect(transformOf(root)).toBe('translate(0%, 0%) scale(2)');
      // A view with the shape of the map: a tenth of it is a twentieth of the map.
      await key(view(root), 'ArrowRight');
      const moved = zoomMemory.places.get('image.map')!;
      expect(moved.scale).toBe(2);
      expect(moved.x).toBeCloseTo(0.3);
      expect(moved.y).toBe(0.25);
    });

    it('goes by the shape of the loaded picture', async () => {
      zoomMemory.places.set('image.map', { scale: 0.5, x: 9, y: 0.5 });
      const root = await mount(element());
      // Not loaded yet: a map of 4:3, of which the view is 3.75 times as wide.
      expect(transformOf(root)).toBe('translate(-162.5%, 25%) scale(0.5)');
      await act(() => {
        const img = image(root)!;
        Object.defineProperty(img, 'naturalWidth', { value: 600, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 1000, configurable: true });
        img.dispatchEvent(new Event('load'));
      });
      // A map of 3:5, of which it is 8.33 times as wide.
      expect(transformOf(root)).toBe('translate(-391.667%, 25%) scale(0.5)');
    });

    it('moves by a tenth of the view with the arrow keys', async () => {
      const root = await shownAt({ scale: 5, x: 0.5, y: 0.5 });
      await key(view(root), 'ArrowLeft');
      await key(view(root), 'ArrowUp');
      expect(transformOf(root)).toBe('translate(-162.5%, -187.5%) scale(5)');
    });

    it('stores where a change leaves the map, within the view', async () => {
      // Kept further than this view lets the map go: 1.25 from its middle at 1.5 times.
      const root = await shownAt({ scale: 1.5, x: 9, y: 0.5 });
      await key(view(root), 'ArrowLeft');
      const at = { scale: 1.5, x: 1.5, y: 0.5 };
      expect(zoomMemory.places.get('image.map')).toEqual(at);
      expect(JSON.parse(localStorage.getItem('roborock-dashboard-card:map-zoom:image.map')!)).toEqual(at);
    });

    it('zooms by the buttons within the view, which is larger than the map', async () => {
      const root = await shownAt({ scale: 2, x: 1.3, y: 0.5 });
      await press(root, 'Zoom in');
      expect(zoomMemory.places.get('image.map')).toEqual({ scale: 3, x: 1.125, y: 0.5 });
      // Out, in a view where a smaller map has more room than its own size.
      await press(root, 'Show the whole map');
      zoomMemory.places.set('image.map', { scale: 0.75, x: 2.5, y: 0.5 });
      await press(root, 'Zoom out');
      expect(zoomMemory.places.get('image.map')).toEqual({ scale: 0.5, x: 2.5, y: 0.5 });
    });

    it('keeps the middle of a small map above its buttons', async () => {
      size = { width: 400, height: 300 };
      const root = await shownAt({ scale: 0.5, x: 0.5, y: -9 });
      // 240 px high as whole: 98 px below the middle, and 52 px of the pill and its edge below that.
      expect(transformOf(root)).toBe('translate(25%, 65.8333%) scale(0.5)');
      // The pill does not follow the bottom of a view that is higher.
      await resize(400, 500);
      expect(transformOf(root)).toBe('translate(25%, 65.8333%) scale(0.5)');
    });

    it('measures the view that a new picture brings after one that failed', async () => {
      const root = await shownAt(AT);
      await act(() => {
        image(root)!.dispatchEvent(new Event('error'));
      });
      expect(observing.size).toBe(0);
      await mount(element('/b?_=2'), root);
      await load(root);
      expect(observing.size).toBe(1);
      await resize(400, 300);
      expect(transformOf(root)).toBe('translate(-37.5%, 25%) scale(0.5)');
    });
  });

  it('says when it leaves the whole map and when it is back, not at each step', async () => {
    const root = await shown();
    await press(root, 'Show the whole map');
    expect(logged).toEqual([]);
    await press(root, 'Zoom in');
    await press(root, 'Zoom in');
    await key(view(root), 'ArrowLeft');
    await press(root, 'Zoom out');
    expect(logged).toEqual([ZOOMED]);
    await press(root, 'Zoom out');
    expect(logged).toEqual([ZOOMED, AGAIN]);
  });
});

describe('map picture overlay', () => {
  /** What the overlay was told, each time it was drawn. */
  let places: OverlayPlace[];
  let size: { width: number; height: number } | null;
  const overlay = (place: OverlayPlace) => {
    places.push(place);
    return <span class="drawn" />;
  };

  beforeEach(() => {
    places = [];
    size = null;
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size?.width ?? 0);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size?.height ?? 0);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  const element = (layers?: ComponentChildren) => (
    <MapPicture
      picture={picture()}
      failed={failed}
      shape={shapeMemory}
      {...zoomProps()}
      overlay={overlay}
      layers={layers}
      t={t}
    />
  );
  /** The picture loads with the size it has. */
  const loaded = (root: ParentNode, width: number, height: number) =>
    act(() => {
      const img = image(root)!;
      Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
      img.dispatchEvent(new Event('load'));
    });
  const layer = (root: ParentNode) => root.querySelector<HTMLElement>('.map-zoom > .map-over');

  it('draws nothing over a picture that has not loaded, or that has no size', async () => {
    const root = await mount(element());
    expect(layer(root)).toBeNull();
    await loaded(root, 0, 0);
    expect(layer(root)).toBeNull();
    expect(places).toEqual([]);
  });

  it('draws over the loaded picture, in a layer beside the one that cuts it off', async () => {
    const root = await mount(element());
    await loaded(root, 400, 300);
    expect(layer(root)!.querySelector('.drawn')).not.toBeNull();
    expect(layer(root)!.style.getPropertyValue('--unzoom')).toBe('1');
    expect(root.querySelector('.map-clip .drawn')).toBeNull();
    const place = places.at(-1)!;
    expect(place.natural).toEqual({ width: 400, height: 300 });
    // Not measured.
    expect(place.shown).toBeNull();
    expect(place.whole).toBeNull();
    expect(place.scale).toBe(1);
    expect([place.seen(0, 0), place.seen(1, 1), place.seen(0.5, 0.5)]).toEqual([true, true, true]);
    expect(place.view).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 });
    expect(place.frame).toBe(root.querySelector('.map-frame'));
  });

  it('tells the size shown and what is seen of a zoomed map', async () => {
    size = { width: 400, height: 300 };
    zoomMemory.places.set('image.map', { scale: 2, x: 0.25, y: 0.25 });
    const root = await mount(element());
    await loaded(root, 400, 300);
    expect(layer(root)!.style.getPropertyValue('--unzoom')).toBe('0.5');
    const place = places.at(-1)!;
    // The map is drawn at 0.8 of the view that fits it.
    expect(place.shown).toEqual({ width: 320, height: 240 });
    expect(place.whole).toEqual({ width: 320, height: 240 });
    expect(place.scale).toBe(2);
    // The view is 1.25 times the map: at 2 times, 0.3125 of the map is seen to
    // each side of the centre at 0.25: the left upper 0.5625 of it.
    expect([place.seen(0, 0), place.seen(0.5, 0.5), place.seen(0.57, 0.2)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(place.seen(0.2, 0.57)).toBe(false);
    expect(place.view).toEqual({ x0: -0.0625, y0: -0.0625, x1: 0.5625, y1: 0.5625 });
    // The whole map has a margin of an eighth of it.
    expect(place.wholeView).toEqual({ x0: -0.125, y0: -0.125, x1: 1.125, y1: 1.125 });
  });

  it.each([
    [1, 1.1, 0.4, 0.5],
    [0.5, 1.6, 0.3, 0.4],
  ])('tells what the view cuts off a map at %s that was moved', async (scale, x, cut, seen) => {
    size = { width: 400, height: 300 };
    zoomMemory.places.set('image.map', { scale, x, y: 0.5 });
    const root = await mount(element());
    await loaded(root, 400, 300);
    const place = places.at(-1)!;
    expect(place.seen(cut, 0.5)).toBe(false);
    expect(place.seen(seen, 0.5)).toBe(true);
    // The buttons are not in the way of a map that can be moved from under them.
    expect(place.taken).toEqual([]);
  });

  it('counts in the area of the picture that holds the map', async () => {
    // Opaque from 100 to 300 across and 50 to 250 down: with its margin the
    // area is 208 px square from 96, 46.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let y = 50; y < 250; y++)
          for (let x = 100; x < 300; x++) data[(y * width + x) * 4 + 3] = 255;
        return { data };
      },
    } as unknown as CanvasRenderingContext2D);
    size = { width: 208, height: 208 };
    const root = await mount(element());
    await loaded(root, 400, 300);
    const place = places.at(-1)!;
    // The whole picture is larger than the map it shows.
    expect(place.shown!.width).toBeCloseTo(320);
    expect(place.shown!.height).toBeCloseTo(240);
    expect(place.whole!.width).toBeCloseTo(166.4);
    expect(place.whole!.height).toBeCloseTo(166.4);
    expect(place.seen(0.5, 0.5)).toBe(true);
    // Nothing cuts off the whole map, whatever is left of the area.
    expect(place.seen(0.1, 0.5)).toBe(true);
    expect(place.seen(0.5, 0.95)).toBe(true);
    // The view in fractions of the picture: the area and an eighth of it more on every side.
    expect([place.view.x0, place.view.y0, place.view.x1, place.view.y1].map((edge) => Number(edge.toFixed(3)))).toEqual([
      Number(((96 - 26) / 400).toFixed(3)),
      Number(((46 - 26) / 300).toFixed(3)),
      Number(((304 + 26) / 400).toFixed(3)),
      Number(((254 + 26) / 300).toFixed(3)),
    ]);
  });

  it('tells where the buttons of the zoom and of the layers stand over the whole map', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    size = { width: 500, height: 375 };
    const root = await mount(element(<button type="button" />));
    await loaded(root, 400, 300);
    const boxes = () => places.at(-1)!.taken.map((box) => [box.x0, box.x1, box.y0, box.y1].map((at) => Number(at.toFixed(3))));
    // The picture has 400 x 300 px in the middle of the view, 50 and 37.5 px from its edges;
    // the pill of the zoom is 124 x 44 px, the other button 44 x 44 px, each 8 px from its corner.
    expect(boxes()).toEqual([
      [318 / 400, 442 / 400, 285.5 / 300, 329.5 / 300],
      [398 / 400, 442 / 400, -29.5 / 300, 14.5 / 300],
    ].map((box) => box.map((at) => Number(at.toFixed(3)))));
    // Zoomed, the map can be moved from under them.
    await act(() => root.querySelector<HTMLElement>('.map-controls button')!.click());
    expect(places.at(-1)!.scale).toBeGreaterThan(1);
    expect(boxes()).toEqual([]);
  });

  it('draws nothing while the picture has another size than the shape it knows', async () => {
    const root = await mount(element());
    await loaded(root, 400, 300);
    expect(layer(root)).not.toBeNull();
    // A picture of another size is in the image before its load is heard of.
    Object.defineProperty(image(root)!, 'naturalWidth', { value: 500, configurable: true });
    await mount(element(), root);
    expect(layer(root)).toBeNull();
    Object.defineProperty(image(root)!, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(image(root)!, 'naturalHeight', { value: 200, configurable: true });
    await mount(element(), root);
    expect(layer(root)).toBeNull();
  });
});

describe('map picture taps', () => {
  let taps: number[][];
  beforeEach(() => {
    taps = [];
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  const element = (onTap?: (x: number, y: number) => void, hint?: string) => (
    <MapPicture
      picture={picture()}
      failed={failed}
      shape={shapeMemory}
      {...zoomProps()}
      overlay={() => (
        <>
          <button type="button" class="map-room" />
          <button type="button" class="map-pin" />
        </>
      )}
      onTap={onTap}
      hint={hint}
      layers={<div class="map-layers"><button type="button" /></div>}
      t={t}
    />
  );
  const loaded = async (root: ParentNode) => {
    await act(() => {
      const img = image(root)!;
      Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
      // The picture as drawn: 400 x 300 at (100, 50).
      vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 300));
      img.dispatchEvent(new Event('load'));
    });
  };
  /** A press and its release at one spot, or a drag from `from`. */
  const tap = (target: Element, x: number, y: number, from = { x, y }) =>
    act(() => {
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: from.x, clientY: from.y }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    });
  const view = (root: ParentNode) => root.querySelector<HTMLElement>('.map-view')!;

  it('tells a tap on the map where on the picture it was', async () => {
    const root = await mount(element((x, y) => taps.push([x, y])));
    await loaded(root);
    await tap(image(root)!, 200, 125);
    expect(taps).toEqual([[0.25, 0.25]]);
  });

  it('leaves a tap on a pin, a room name or a button of the map to them', async () => {
    const root = await mount(element((x, y) => taps.push([x, y])));
    await loaded(root);
    for (const selector of ['.map-pin', '.map-room', '.map-controls button', '.map-layers button']) {
      await tap(root.querySelector(selector)!, 200, 125);
    }
    expect(taps).toEqual([]);
  });

  it('takes a drag for no tap, a press that strayed a little for one', async () => {
    const root = await mount(element((x, y) => taps.push([x, y])));
    await loaded(root);
    await tap(view(root), 300, 200, { x: 290, y: 200 });
    expect(taps).toEqual([]);
    await tap(view(root), 300, 200, { x: 297, y: 200 });
    expect(taps).toEqual([[0.5, 0.5]]);
  });

  it('tells nothing without a listener or before the picture loaded', async () => {
    const quiet = await mount(element());
    await loaded(quiet);
    await tap(image(quiet)!, 200, 125);
    const root = await mount(element((x, y) => taps.push([x, y])));
    // Drawn with a box already, but not loaded: no tap yet.
    vi.spyOn(image(root)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 300));
    await tap(view(root), 200, 125);
    expect(taps).toEqual([]);
  });

  it('takes a drag that came back to where it began for no tap', async () => {
    const root = await mount(element((x, y) => taps.push([x, y])));
    await loaded(root);
    await act(() => {
      const target = view(root);
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 200 }));
      target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 360, clientY: 200 }));
      target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300, clientY: 200 }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 300, clientY: 200 }));
    });
    expect(taps).toEqual([]);
    // A press that moves a little is still a tap.
    await act(() => {
      const target = view(root);
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 200 }));
      target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 303, clientY: 200 }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 300, clientY: 200 }));
    });
    expect(taps).toEqual([[0.5, 0.5]]);
  });

  it('shows a hint over the corner of the loaded map', async () => {
    const root = await mount(element(undefined, 'Tap rooms to choose them'));
    expect(root.querySelector('.map-hint')).toBeNull();
    await loaded(root);
    expect(root.querySelector('.map-whole > .map-head > .map-hint')!.textContent).toBe('Tap rooms to choose them');
    const plain = await mount(element());
    await loaded(plain);
    expect(plain.querySelector('.map-hint')).toBeNull();
  });
});
