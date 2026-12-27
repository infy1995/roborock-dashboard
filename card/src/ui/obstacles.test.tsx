import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { DashboardData } from '../card/panels';
import type { Loadable } from '../data/hooks';
import { PhotoChanges } from '../data/photo-changes';
import type { LivePayload, MapObstacle, MapObstacles } from '../data/types';
import { createTranslator } from '../i18n';
import { button, mount, noFacts, noSchedules, settle, pastMapOf } from '../testing/fake-hass';
import type { ShapeMemory } from './map-picture';
import type { ZoomMemory } from './zoom-store';
import { NowPanel } from '../panels/now';
import { cluster } from './cluster';
import { colourOf, GLYPHS } from './kinds';
import { shownPins } from './obstacles';
import type { OverlayPlace } from './map-picture';
import { mapViewOf } from '../testing/map-view';

// The real one, counted.
vi.mock('./cluster', async (original) => {
  const actual = await original<typeof import('./cluster')>();
  return { ...actual, cluster: vi.fn(actual.cluster) };
});

const t = createTranslator('en');
const active = liveActive as unknown as LivePayload;
const idle = liveIdle as unknown as LivePayload;
const [PET, WIRE] = active.obstacles!.items;
const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const picture = { url: '/api/image_proxy/image.map?token=a&_=1', name: 'Downstairs' };

/** The live data with these obstacles, on a picture of 1024 x 768. */
const withItems = (items: MapObstacle[], base: LivePayload = active): LivePayload => ({
  ...base,
  obstacles: { width: 1024, height: 768, items },
});

/** A pending answer of the photo command, which the test gives. */
interface Asked {
  uid: string;
  answer(result: { url: string } | { code: string }): Promise<void>;
}

let asked: Asked[];
let photo: ReturnType<typeof vi.fn<DashboardData['obstaclePhoto']>>;
let memory: { failed: Set<string>; shape: ShapeMemory; zoom: ZoomMemory };
let debug: ReturnType<typeof vi.spyOn>;
let size: { width: number; height: number } | null;
let resized: () => void;
/** What the card has of the map: its picture, or `held` while it waits for one. */
let mapPictureOf: typeof picture | 'held';

/** The tab is shown or hidden. */
const setVisibility = (state: 'visible' | 'hidden') =>
  act(() => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

beforeEach(() => {
  mapPictureOf = picture;
  asked = [];
  photo = vi.fn<DashboardData['obstaclePhoto']>(
    (uid) =>
      new Promise((resolve) => {
        asked.push({ uid, answer: (result) => settle(() => resolve(result)) });
      }),
  );
  memory = { failed: new Set(), shape: {}, zoom: { places: new Map() } };
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  size = null;
  resized = () => {};
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size?.width ?? 0);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size?.height ?? 0);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(report: () => void) {
        const before = resized;
        resized = () => {
          before();
          report();
        };
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(async () => {
  // Unmounted first, so that no card of this test listens in the next one.
  await act(() => {
    for (const child of document.body.children) {
      render(null, child as HTMLElement);
    }
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.body.replaceChildren();
});

/** The panel as the card holds it, below its tabs. */
function element(live: Loadable<LivePayload>, preview = false) {
  return (
    <div class="shell">
      <nav>
        <button type="button" aria-current="page">
          Now
        </button>
      </nav>
      <div class="panel">
        <NowPanel
          data={{
            live,
            history: { status: 'loading' },
            stateText: 'Cleaning',
            loadMore: () => {},
            retryMore: () => {},
            useRecord: () => ({ status: 'loading' }),
            usePhotos: () => ({ status: 'loading' }),
            useStatistics: () => ({ status: 'loading' }),
            useDeviceSettings: () => ({ retry: () => {}, opening: false, retrying: new Set() }),
            settingsGroups: new Map(),
            legendMemory: new Map(),
            ...noSchedules(),
            starPhoto: () => Promise.resolve(null),
            deletePhoto: () => Promise.resolve(null),
            obstaclePhoto: photo,
            patrolPhotos: () => Promise.resolve({ code: 'not_found' }),
            mapPicture: () => mapPictureOf,
            failedPictures: memory.failed,
            mapShape: memory.shape,
            mapZoom: memory.zoom,
            mapView: mapViewOf(),
            usePastMap: () => pastMapOf({ kind: 'fallback', reason: 'missing' }),
            useRecordDrawing: () => ({ status: 'none' }),
            pastMapShape: {},
            pastMapZoom: { places: new Map(), volatile: true },
            entityId: 'vacuum.robot',
            photoChanges: new PhotoChanges(),
            facts: noFacts(),
          }}
          nav={{ panel: 'now', recordId: null, view: 'cleans', available: () => true, open: () => {} }}
          t={t}
          form="narrow"
          language="en"
          preview={preview}
        />
      </div>
    </div>
  );
}

/** The picture of the map loads with this size. */
const load = (root: ParentNode, width = 1024, height = 768) =>
  act(() => {
    const img = root.querySelector<HTMLImageElement>('img.map')!;
    Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
    img.dispatchEvent(new Event('load'));
  });

/** The card on "Now" with these live data and its map loaded. */
async function shown(live: LivePayload = active, preview = false) {
  const root = await mount(element(ready(live), preview));
  await load(root);
  /** The same card with other live data. */
  const update = (next: Loadable<LivePayload>) => mount(element(next, preview), root);
  return { root, update };
}

const pins = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.map-pin')];
const pin = (root: ParentNode, label: string) =>
  pins(root).find((one) => one.getAttribute('aria-label') === label)!;
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
const markerLines = () => lines().filter((line) => line.includes('obstacle markers'));

describe('obstacle pins', () => {
  it('draws a pin for each obstacle, its tip where it lies, named and coloured by its kind', async () => {
    const { root } = await shown();
    expect(pins(root).map((one) => one.getAttribute('aria-label'))).toEqual([
      'Pet, accuracy 86%',
      'Wire',
    ]);
    const pet = pin(root, 'Pet, accuracy 86%');
    expect(pet.style.getPropertyValue('--x')).toBe('0.25');
    expect(pet.style.getPropertyValue('--y')).toBe('0.78');
    // Filled with the colour of its kind, which the stylesheet takes.
    expect(pet.style.color).toBe('rgb(232, 89, 12)');
    expect(colourOf('pet')).toBe('#e8590c');
    expect(pet.className).toBe('map-spot map-pin');
    expect(pet.dataset.keys).toBe(PET.key);
    expect(pet.tabIndex).toBe(0);
    expect(pet.querySelector('.pin-glyph path')!.getAttribute('d')).toBe(GLYPHS.pet);
    expect(pet.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    // One teardrop, whose tip is the middle of the lower edge.
    expect(pet.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 32 42');
    expect(pet.querySelectorAll('.pin-shape')).toHaveLength(1);
    expect(pet.querySelector('.pin-shape')!.getAttribute('d')).toMatch(/^M16 40\.75L/);
    expect(pet.querySelector('circle')).toBeNull();
    expect(pin(root, 'Wire').querySelector('.pin-glyph path')!.getAttribute('d')).toBe(
      GLYPHS.wire,
    );
    // In the layer over the picture, not in the one that cuts it off.
    expect(pet.parentElement!.className).toBe('map-over');
    expect(markerLines()).toEqual(['roborock-dashboard-card: obstacle markers: %s 2 shown']);
  });

  it.each([
    ['an older integration', undefined, 'the integration does not send them'],
    ['no obstacles', null, 'there are none on the map'],
    ['an empty list', { width: 1024, height: 768, items: [] }, 'there are none on the map'],
    [
      'another size of the picture',
      { width: 1000, height: 768, items: [PET] },
      'the picture has another size than they were placed on',
    ],
    [
      'another height of the picture',
      { width: 1024, height: 700, items: [PET] },
      'the picture has another size than they were placed on',
    ],
  ])('draws none for %s, and says why once', async (_name, obstacles, reason) => {
    const live = { ...active, obstacles };
    const { root, update } = await shown(live);
    await update(ready({ ...live, battery: 50 }));
    expect(pins(root)).toEqual([]);
    expect(markerLines()).toEqual([`roborock-dashboard-card: obstacle markers: %s hidden: ${reason}`]);
  });

  it('draws none in the card editor', async () => {
    const { root } = await shown(active, true);
    expect(pins(root)).toEqual([]);
    expect(markerLines()).toEqual([
      'roborock-dashboard-card: obstacle markers: %s hidden: the card is shown in the card editor',
    ]);
  });

  it('says again when the count changes', async () => {
    const { update } = await shown();
    await update(ready(withItems([PET])));
    expect(markerLines()).toEqual([
      'roborock-dashboard-card: obstacle markers: %s 2 shown',
      'roborock-dashboard-card: obstacle markers: %s 1 shown',
    ]);
  });

  it('does not say it again for the map of a clean that ended', async () => {
    const { root, update } = await shown();
    await update(ready({ ...idle, obstacles: active.obstacles }));
    await load(root);
    expect(pins(root)).toHaveLength(2);
    expect(markerLines()).toHaveLength(1);
  });

  it('draws the lower ones over those above them, in the order the obstacles came', async () => {
    const high = { ...WIRE, key: 'high', y: 0.1 };
    const { root } = await shown(withItems([PET, WIRE, high]));
    // The order of the page stays as it is, so that a pin keeps its focus.
    expect(
      pins(root).map((one) => [one.dataset.keys, one.style.getPropertyValue('--rank')]),
    ).toEqual([
      [PET.key, '3'],
      [WIRE.key, '2'],
      ['high', '1'],
    ]);
  });

  it.each([
    ['not measured', null, '32px'],
    ['small', { width: 400, height: 300 }, '32px'],
    ['larger', { width: 800, height: 600 }, '40px'],
    ['large', { width: 2000, height: 1500 }, '56px'],
  ])('is a twentieth of the width of a %s map, from 32 to 56 px', async (_name, shownAs, width) => {
    size = shownAs;
    const { root } = await shown();
    expect(pins(root).map((one) => one.style.getPropertyValue('--pin'))).toEqual([width, width]);
  });

  it('keeps its size when the map is zoomed in', async () => {
    size = { width: 800, height: 600 };
    const { root } = await shown();
    await settle(() => root.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click());
    expect(pin(root, 'Wire').style.getPropertyValue('--pin')).toBe('40px');
  });

  it('joins pins that a larger pin would cover', async () => {
    // 36 px apart on a map 800 px wide, whose pins are 40 px wide.
    const near = { ...WIRE, key: 'near', x: PET.x + 0.045, y: PET.y };
    size = { width: 800, height: 600 };
    const { root } = await shown(withItems([PET, near]));
    expect(pins(root)).toHaveLength(1);
  });

  it('takes a pin into the tab order by its head, not its tip', async () => {
    size = { width: 400, height: 300 };
    memory.zoom.places.set('image.saros_10r_downstairs', { scale: 3.375, x: 0.5, y: 0.5 });
    // What is seen reaches from 0.315 to 0.685 down (the map is drawn at 0.8 of
    // the view, which holds it 1.25 times); a head stands 26 px, here
    // 0.032 of the picture, above its tip. One tip is outside what is seen and its
    // head inside, the other the way round.
    const below = { ...WIRE, key: 'below', x: 0.5, y: 0.7 };
    const above = { ...PET, key: 'above', x: 0.5, y: 0.33 };
    const { root } = await shown(withItems([below, above]));
    expect(pins(root).map((one) => [one.dataset.keys, one.tabIndex])).toEqual([
      ['below', 0],
      ['above', -1],
    ]);
  });

  it('keeps a pin whose head stands out of the whole map in the tab order', async () => {
    // Nothing cuts off a pin of the whole map: its head, above the top edge,
    // is there to be tapped.
    size = { width: 400, height: 300 };
    const top = { ...WIRE, key: 'top', x: 0.5, y: 0.015 };
    const { root } = await shown(withItems([top]));
    expect(pins(root).map((one) => one.tabIndex)).toEqual([0]);
  });

  it('takes a pin out of the tab order that a whole or smaller map was moved out of view with', async () => {
    size = { width: 400, height: 300 };
    const left = { ...WIRE, key: 'left', x: 0.1, y: 0.5 };
    const right = { ...PET, key: 'right', x: 0.9, y: 0.5 };
    // Moved to the left until its middle is at the edge of the view.
    for (const [scale, x] of [[1, 1.125], [0.5, 1.75]]) {
      memory.zoom.places.set('image.saros_10r_downstairs', { scale, x, y: 0.5 });
      const { root } = await shown(withItems([left, right]));
      expect(pins(root).map((one) => [one.dataset.keys, one.tabIndex])).toEqual([
        ['left', -1],
        ['right', 0],
      ]);
    }
  });

  it('groups them again only when what they depend on changes', async () => {
    size = { width: 400, height: 300 };
    const { update } = await shown();
    vi.mocked(cluster).mockClear();
    await update(ready({ ...active, battery: 50 }));
    expect(cluster).not.toHaveBeenCalled();
    await update(ready(withItems([PET])));
    expect(cluster).toHaveBeenCalledTimes(1);
  });

  describe('with the focus', () => {
    beforeEach(() => {
      size = { width: 400, height: 300 };
    });

    it('keeps it when its obstacle stays first of its pin', async () => {
      const after = { ...WIRE, key: 'after', id: null, x: WIRE.x + 0.01, y: WIRE.y };
      const { root, update } = await shown();
      const wire = pin(root, 'Wire');
      wire.focus();
      await update(ready(withItems([PET, WIRE, after])));
      expect(wire.isConnected).toBe(true);
      expect(wire.dataset.keys).toBe(`${WIRE.key} after`);
      expect(document.activeElement).toBe(wire);
    });

    it('gives it to the pin that takes in its obstacle', async () => {
      const before = { ...WIRE, key: 'before', id: null, x: WIRE.x + 0.01, y: WIRE.y };
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      await update(ready(withItems([before, PET, WIRE])));
      expect(document.activeElement).toBe(pin(root, '2 obstacles'));
      expect(lines()).toContain(
        'roborock-dashboard-card: the obstacle marker with the focus went; focus to %s its marker',
      );
    });

    it('gives it to the button that shows the whole map when the pins go', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      await update(ready({ ...active, obstacles: { ...active.obstacles!, width: 1000 } }));
      expect(pins(root)).toEqual([]);
      expect(document.activeElement).toBe(root.querySelector('.map-reset'));
    });

    it('keeps it when its pin moves below another', async () => {
      const { root, update } = await shown();
      const wire = pin(root, 'Wire');
      wire.focus();
      await update(ready(withItems([PET, { ...WIRE, y: 0.95 }])));
      expect(pin(root, 'Wire')).toBe(wire);
      expect(document.activeElement).toBe(wire);
    });

    it('does not take it back for a pin the user left', async () => {
      const { root, update } = await shown();
      const wire = pin(root, 'Wire');
      wire.focus();
      wire.blur();
      await settle();
      expect(document.activeElement).toBe(document.body);
      await update(ready(withItems([PET])));
      expect(document.activeElement).toBe(document.body);
    });

    it('follows it from one pin to another', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      pin(root, 'Pet, accuracy 86%').focus();
      await settle();
      await update(ready(withItems([WIRE])));
      expect(document.activeElement).toBe(root.querySelector('.map-reset'));
    });

    it('is moved also where its pin loses it as it goes', async () => {
      // As some browsers tell it: the pin is left as it is taken out.
      const { root, update } = await shown();
      const wire = pin(root, 'Wire');
      wire.focus();
      await settle(() => {
        wire.remove();
        wire.dispatchEvent(new FocusEvent('blur'));
      });
      await update(ready(withItems([PET])));
      expect(document.activeElement).toBe(root.querySelector('.map-reset'));
    });

    it('keeps it on the pin of its obstacle when a clean ends, as the map stays', async () => {
      const { root, update } = await shown();
      const wire = pin(root, 'Wire');
      wire.focus();
      await update(ready({ ...idle, obstacles: active.obstacles }));
      expect(pin(root, 'Wire')).toBe(wire);
      expect(document.activeElement).toBe(wire);
    });

    it('gives it back to the pin of its obstacle when its layer is drawn again', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      const img = root.querySelector<HTMLImageElement>('img.map')!;
      Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
      await update(ready({ ...idle, obstacles: active.obstacles }));
      expect(pins(root)).toEqual([]);
      await load(root);
      expect(document.activeElement).toBe(pin(root, 'Wire'));
      expect(lines()).toContain(
        'roborock-dashboard-card: the obstacle marker with the focus went; focus to %s its marker',
      );
    });

    it('gives it back to the pin of its obstacle when a clean starts', async () => {
      const { root, update } = await shown({ ...idle, obstacles: active.obstacles });
      pin(root, 'Wire').focus();
      await update(ready(active));
      await load(root);
      expect(document.activeElement).toBe(pin(root, 'Wire'));
      // And back again when it ends.
      await update(ready({ ...idle, obstacles: active.obstacles }));
      await load(root);
      expect(document.activeElement).toBe(pin(root, 'Wire'));
    });

    it('gives it to the button that shows the whole map when a clean ends without its obstacle', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      await update(ready(withItems([PET], idle)));
      await load(root);
      expect(document.activeElement).toBe(root.querySelector('.map-reset'));
    });

    it('gives it back to its pin after the picture changed its size and back', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      // A picture of another size loaded before the map was drawn again.
      const img = root.querySelector<HTMLImageElement>('img.map')!;
      Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
      await update(ready({ ...active, battery: 50 }));
      expect(root.querySelector('.map-over')).toBeNull();
      await load(root);
      expect(document.activeElement).toBe(pin(root, 'Wire'));
    });

    it('leaves it where the user moved it while the pins were away', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      await update(ready({ ...idle, obstacles: active.obstacles }));
      const tab = button(root, 'Now')!;
      tab.focus();
      await load(root);
      expect(document.activeElement).toBe(tab);
      // Nor later.
      tab.blur();
      await update(ready({ ...idle, obstacles: active.obstacles, battery: 50 }));
      expect(document.activeElement).toBe(document.body);
    });

    it.each([
      [
        'focused elsewhere and left again',
        (root: ParentNode) => {
          const tab = button(root, 'Now')!;
          tab.focus();
          tab.blur();
        },
      ],
      [
        'pressed a pointer',
        () => {
          document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        },
      ],
    ])('forgets it when the user %s while the pins were away', async (_name, leave) => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      const img = root.querySelector<HTMLImageElement>('img.map')!;
      Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
      await update(ready({ ...idle, obstacles: active.obstacles }));
      leave(root);
      await load(root);
      expect(document.activeElement).toBe(document.body);
      expect(lines()).toContain(
        'roborock-dashboard-card: the obstacle marker with the focus is forgotten: %s the user went elsewhere',
      );
    });

    it('forgets it when the card leaves the view, and does not take it when it is back', async () => {
      const reports: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
            reports.push(report);
          }
          observe() {}
          disconnect() {}
        },
      );
      const intersect = (isIntersecting: boolean) =>
        act(() => reports.forEach((report) => report([{ isIntersecting }])));
      const root = await mount(element(ready(active)));
      await intersect(true);
      await load(root);
      pin(root, 'Wire').focus();
      await intersect(false);
      expect(pins(root)).toEqual([]);
      await intersect(true);
      await load(root);
      expect(pins(root)).toHaveLength(2);
      expect(document.activeElement).toBe(document.body);
      expect(lines()).toContain(
        'roborock-dashboard-card: the obstacle marker with the focus is forgotten: %s the map is not shown',
      );
    });

    it('forgets it when the tab is hidden, and does not take it when it is shown', async () => {
      const { root } = await shown();
      pin(root, 'Wire').focus();
      await setVisibility('hidden');
      expect(pins(root)).toEqual([]);
      await setVisibility('visible');
      await load(root);
      expect(pins(root)).toHaveLength(2);
      expect(document.activeElement).toBe(document.body);
    });

    it('forgets it while the picture is held, and does not take it when it is back', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      mapPictureOf = 'held';
      await update(ready({ ...active, battery: 50 }));
      expect(pins(root)).toEqual([]);
      mapPictureOf = picture;
      await update(ready(active));
      await load(root);
      expect(pins(root)).toHaveLength(2);
      expect(document.activeElement).toBe(document.body);
    });

    it('leaves it where it went before its pin went', async () => {
      const { root, update } = await shown();
      pin(root, 'Wire').focus();
      const zoomIn = root.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;
      zoomIn.focus();
      await update(ready(withItems([PET])));
      expect(document.activeElement).toBe(zoomIn);
    });
  });

  describe('that would cover each other', () => {
    // 20 px apart on a picture shown 400 px wide.
    const near = { ...WIRE, key: 'near', x: PET.x + 0.05, y: PET.y };

    beforeEach(() => {
      size = { width: 400, height: 300 };
    });

    it('become one, filled and counted, at their mean place', async () => {
      const { root } = await shown(withItems([PET, near, WIRE]));
      const group = pin(root, '2 obstacles');
      expect(group.className).toBe('map-spot map-pin group');
      expect(group.dataset.keys).toBe(`${PET.key} near`);
      expect(group.style.getPropertyValue('--x')).toBe('0.275');
      expect(group.style.color).toBe('');
      expect(group.querySelector('.pin-count')!.textContent).toBe('2');
      expect(group.querySelector('.pin-count')!.getAttribute('class')).toBe('pin-count');
      expect(group.querySelector('.pin-glyph')).toBeNull();
      expect(pins(root)).toHaveLength(2);
    });

    it('are counted up to 99', async () => {
      const many = (count: number) =>
        Array.from({ length: count }, (_, index) => ({ ...PET, key: `k${index}` }));
      const { root, update } = await shown(withItems(many(12)));
      const count = () => root.querySelector('.pin-count')!;
      expect(count().textContent).toBe('12');
      expect(count().getAttribute('class')).toBe('pin-count small');
      await update(ready(withItems(many(100))));
      expect(count().textContent).toBe('99+');
    });

    it('come apart when the map is zoomed in, and those out of sight leave the tab order', async () => {
      const { root } = await shown(withItems([PET, near, WIRE]));
      for (let press = 0; press < 3; press += 1) {
        await settle(() => root.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click());
      }
      expect(pins(root).map((one) => one.dataset.keys)).toEqual([PET.key, 'near', WIRE.key]);
      // 3.375 times, in the middle: the wire is seen, the others below are not.
      expect(pins(root).map((one) => one.tabIndex)).toEqual([-1, -1, 0]);
      // Each keeps its size and stands on its place.
      const over = root.querySelector<HTMLElement>('.map-over')!;
      expect(Number(over.style.getPropertyValue('--unzoom'))).toBeCloseTo(1 / 3.375);
    });

    it('stand apart where the map is not measured', async () => {
      size = null;
      const { root } = await shown(withItems([PET, near]));
      expect(pins(root)).toHaveLength(2);
      size = { width: 400, height: 300 };
      await act(() => resized());
      expect(pins(root)).toHaveLength(1);
    });
  });
});

describe('shownPins', () => {
  // A picture of 1000 x 1000 shown 320 px wide: two obstacles 10 px apart merge.
  const place = (natural = { width: 1000, height: 1000 }) =>
    ({
      natural,
      whole: { width: 320, height: 320 },
      shown: { width: 320, height: 320 },
      scale: 1,
    }) as unknown as OverlayPlace;
  const items = [
    { ...PET, key: 'a', x: 0.5, y: 0.5 },
    { ...PET, key: 'b', x: 0.51, y: 0.5 },
    { ...PET, key: 'c', x: 0.9, y: 0.9 },
  ];
  const on = (width = 1000, height = 1000) => ({ width, height, items }) as unknown as MapObstacles;

  it('gives the markers as drawn: the close ones as one at their mean', () => {
    const { pins, width } = shownPins(on(), place(), false);
    expect(pins.map((pin) => pin.keys)).toEqual([['a', 'b'], ['c']]);
    expect(pins[0].x).toBeCloseTo(0.505);
    expect(width).toBeGreaterThanOrEqual(32);
  });

  it('gives none where none are drawn: the card editor, another size, none sent', () => {
    expect(shownPins(on(), place(), true).pins).toEqual([]);
    expect(shownPins(on(500, 500), place(), false).pins).toEqual([]);
    expect(shownPins(undefined, place(), false).pins).toEqual([]);
    expect(shownPins(null, place(), false).pins).toEqual([]);
  });
});
