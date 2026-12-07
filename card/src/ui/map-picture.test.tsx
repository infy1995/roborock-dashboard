import { act } from 'preact/test-utils';
import { mapPicture } from '../data/hass';
import { createTranslator } from '../i18n';
import { fakeHass, mount } from '../testing/fake-hass';
import { MapPicture, type ShapeMemory } from './map-picture';

const t = createTranslator('en');
const picture = (url = '/api/image_proxy/image.map?token=a&_=1') => ({ url, name: 'Downstairs' });

/** The urls that were ever given to an image. */
let requested: string[];
/** The urls that failed, as the card keeps them. */
let failed: Set<string>;
let shapeMemory: ShapeMemory;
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    expect(image(root)?.getAttribute('src')).toBe('/api/image_proxy/image.map?token=a&_=1');
    expect(image(root)?.alt).toBe('Map: Downstairs');
  });

  it('shows nothing without a picture', async () => {
    const root = await mount(<MapPicture picture={null} failed={failed} shape={shapeMemory} t={t} />);
    expect(root.innerHTML).toBe('');
  });

  it('hides a picture that fails to load and does not try again by itself', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame')?.innerHTML).toBe('');
    // The same picture again, as when the state changes in another way.
    await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />, root);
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    await mount(<MapPicture picture={picture('/new?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/new?_=2');
  });

  it('follows the picture while it is visible', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
  });
});

describe('map picture, only while it can be seen', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });

  it('requests nothing until the browser says the card is in view', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-placeholder')).not.toBeNull();
    expect(requested).toEqual([]);
    await intersect(true);
    expect(requested).toEqual([picture().url]);
    expect(root.querySelector('.map-placeholder')).toBeNull();
  });

  it('watches the card with one observer and stops with it', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await intersect(true);
    await intersect(false);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-placeholder')).not.toBeNull();
  });

  it('requests only the current url after it was hidden while the state changed', async () => {
    const root = await mount(<MapPicture picture={picture('/a?token=old&_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await intersect(true);
    await intersect(false);
    // The token rotates and the map is redrawn while the card is out of view.
    await mount(<MapPicture picture={picture('/a?token=mid&_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    await mount(<MapPicture picture={picture('/a?token=new&_=3')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(requested).toEqual(['/a?token=old&_=1']);
    await intersect(true);
    expect(requested).toEqual(['/a?token=old&_=1', '/a?token=new&_=3']);
    expect(image(root)?.getAttribute('src')).toBe('/a?token=new&_=3');
  });

  it('removes the picture while the tab is hidden and brings it back when shown', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await intersect(true);
    await setVisibility('hidden');
    expect(image(root)).toBeNull();
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(requested).toEqual(['/a?_=1']);
    await setVisibility('visible');
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
  });

  it('requests nothing while the card is detached from the page, and again once it is attached', async () => {
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await intersect(true);
    expect(requested).toEqual(['/a?_=1']);
    root.remove();
    // Detached, it gets the news of the observer, or a new state.
    await intersect(false);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(image(root)).toBeNull();
    // Attached, the browser says it is in view; the card already holds the current state.
    document.body.append(root);
    await intersect(true);
    expect(image(root)?.getAttribute('src')).toBe('/a?_=2');
    expect(requested).toEqual(['/a?_=1', '/a?_=2']);
  });

  it('does not take the browser report for the card being attached', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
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
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await loaded(root, 600, 1000);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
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
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    expect(ratio(root)).toBe('');
  });

  it('gives the frame the proportions of the loaded picture', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await loaded(root, 600, 1000);
    expect(ratio(root)).toBe('600 / 1000');
  });

  it('ignores a picture that reports no size', async () => {
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await loaded(root, 0, 0);
    expect(ratio(root)).toBe('');
    await loaded(root, 600, 0);
    expect(ratio(root)).toBe('');
  });

  it('keeps the proportions for a new picture and for the placeholder', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const root = await mount(<MapPicture picture={picture('/a?_=1')} failed={failed} shape={shapeMemory} t={t} />);
    await intersect(true);
    await loaded(root, 600, 1000);
    await mount(<MapPicture picture={picture('/a?_=2')} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(ratio(root)).toBe('600 / 1000');
    // Out of view: the placeholder sits in a frame of the same proportions.
    await intersect(false);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame > .map-view > .map-placeholder')).not.toBeNull();
    expect(ratio(root)).toBe('600 / 1000');
  });

  it('keeps the frame empty after a failed load, whatever it held', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const root = await mount(<MapPicture picture={picture()} failed={failed} shape={shapeMemory} t={t} />);
    await loaded(root, 600, 1000);
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(root.querySelector('.map-frame')?.innerHTML).toBe('');
  });
});

describe('map picture held back for now', () => {
  it('keeps the placeholder and never an image, in view or not', async () => {
    const root = await mount(
      <MapPicture picture="held" failed={failed} shape={shapeMemory} t={t} />,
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
    const root = await mount(<MapPicture picture={mapPicture(lost, MAP)} failed={failed} shape={shapeMemory} t={t} />);
    expect(image(root)).toBeNull();
    expect(requested).toEqual([]);
    const back = fakeHass({ states: states(base), connected: true });
    await mount(<MapPicture picture={mapPicture(back, MAP)} failed={failed} shape={shapeMemory} t={t} />, root);
    expect(image(root)?.getAttribute('src')).toBe('/api/image_proxy/image.map?token=a&_=2026-12-06');
  });

  it('removes a shown picture when the connection is lost', async () => {
    const base = fakeHass();
    const root = await mount(
      <MapPicture picture={mapPicture(fakeHass({ states: states(base) }), MAP)} failed={failed} shape={shapeMemory} t={t} />,
    );
    expect(image(root)).not.toBeNull();
    await mount(
      <MapPicture
        picture={mapPicture(fakeHass({ states: states(base), connected: false }), MAP)}
        failed={failed}
        shape={shapeMemory}
        t={t}
      />,
      root,
    );
    expect(image(root)).toBeNull();
  });
});
