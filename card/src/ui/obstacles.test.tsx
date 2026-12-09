import commands from '../../../tests/fixtures/websocket/commands.json';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { DashboardData } from '../card/panels';
import type { Loadable } from '../data/hooks';
import { PhotoChanges } from '../data/photo-changes';
import type { LivePayload, MapObstacle } from '../data/types';
import { createTranslator } from '../i18n';
import { button, mount, noFacts, settle, texts } from '../testing/fake-hass';
import type { ShapeMemory } from './map-picture';
import type { ZoomMemory } from './zoom-store';
import { NowPanel } from '../panels/now';
import { cluster } from './cluster';
import { colourOf, GLYPHS } from './kinds';
import { focusBack } from './obstacles';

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
        resized = report;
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
            starPhoto: () => Promise.resolve(null),
            deletePhoto: () => Promise.resolve(null),
            obstaclePhoto: photo,
            mapPicture: () => mapPictureOf,
            failedPictures: memory.failed,
            mapShape: memory.shape,
            mapZoom: memory.zoom,
            usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
            pastMapShape: {},
            pastMapZoom: { places: new Map(), volatile: true },
            entityId: 'vacuum.robot',
            photoChanges: new PhotoChanges(),
            facts: noFacts(),
          }}
          nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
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
const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>('dialog')!;
const message = (root: ParentNode) => root.querySelector('.obstacle-message')?.textContent;
const tap = (target: HTMLElement) => settle(() => target.click());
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
    expect(pet.className).toBe('map-pin');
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

  it('keeps every pin in the tab order while the map is larger than whole but cannot move', async () => {
    // 1.2 times: the view holds the map 1.25 times, so nothing cuts it off; the
    // head of a pin at the top edge stands out of it.
    size = { width: 400, height: 300 };
    memory.zoom.places.set('image.saros_10r_downstairs', { scale: 1.2, x: 0.5, y: 0.5 });
    const top = { ...WIRE, key: 'top', x: 0.5, y: 0 };
    const { root } = await shown(withItems([top]));
    expect(pins(root).map((one) => one.tabIndex)).toEqual([0]);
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
      expect(group.className).toBe('map-pin group');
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

describe('obstacle view', () => {
  it('opens as a modal dialog on a tap, with the name, the accuracy and the photo', async () => {
    const { root } = await shown();
    const before = dialog(root);
    expect(before.open).toBe(false);
    expect(before.textContent).toBe('');
    await tap(pin(root, 'Pet, accuracy 86%'));
    expect(dialog(root)).toBe(before);
    expect(before.open).toBe(true);
    expect(before.matches(':modal')).toBe(true);
    // Outside the map, in the panel.
    expect(before.parentElement!.className).toBe('panel');
    expect(document.activeElement).toBe(button(root, 'Back'));
    expect(root.querySelector('.obstacle-close')!.getAttribute('aria-label')).toBe('Close');
    const title = before.querySelector('h2')!;
    expect(title.textContent).toBe('Pet');
    expect(before.getAttribute('aria-labelledby')).toBe(title.id);
    expect(texts(before, '.obstacle-facts > .secondary')).toEqual(['Accuracy 86%']);
    expect(message(root)).toBe('Loading…');
    expect(photo.mock.calls).toEqual([[PET.id]]);
    await asked[0].answer({ url: '/photo?authSig=1' });
    const img = before.querySelector<HTMLImageElement>('.obstacle-frame img')!;
    expect(img.getAttribute('src')).toBe('/photo?authSig=1');
    expect(img.alt).toBe('Pet');
    expect(message(root)).toBeUndefined();
    expect(before.querySelector('.obstacle-steps')).toBeNull();
    expect(JSON.stringify(debug.mock.calls)).not.toContain(PET.id!);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('authSig');
    expect(lines()).toEqual(
      expect.arrayContaining([
        'roborock-dashboard-card: obstacle view opened, %s obstacles 1',
        'roborock-dashboard-card: asking for the photo of an obstacle',
        'roborock-dashboard-card: obstacle photo: shown',
      ]),
    );
  });

  it('says that an obstacle without a photo has none, without asking', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    expect(message(root)).toBe('No photo');
    expect(texts(dialog(root), '.obstacle-facts > .secondary')).toEqual([]);
    await settle();
    expect(message(root)).toBe('No photo');
    expect(photo).not.toHaveBeenCalled();
  });

  const refusals: [string, string][] = [
    ['busy', 'The vacuum is busy, try again'],
    ['no_photo', 'No photo'],
    ['not_found', 'No photo'],
    ['unavailable', 'The photo is not available now'],
  ];

  it('knows every code the integration refuses a photo with', () => {
    // A new code needs a decision of what it means to the user.
    expect(refusals.map(([code]) => code).sort()).toEqual([...commands.errors.obstacle_photo].sort());
  });

  it.each([...refusals, ['unknown_error', 'The photo is not available now']])(
    'tells what a refusal with %s means, and does not ask again',
    async (code, text) => {
      const { root, update } = await shown();
      await tap(pin(root, 'Pet, accuracy 86%'));
      await asked[0].answer({ code });
      expect(message(root)).toBe(text);
      expect(root.querySelector('.obstacle-message')!.getAttribute('role')).toBe('status');
      await update(ready({ ...active, battery: 10 }));
      expect(photo).toHaveBeenCalledTimes(1);
    },
  );

  it('says a picture that does not load is not available, and asks nothing', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await asked[0].answer({ url: '/photo?authSig=1' });
    await settle(() => {
      dialog(root).querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(message(root)).toBe('The photo is not available now');
    expect(photo).toHaveBeenCalledTimes(1);
  });

  it('closes with Back and gives the focus back to the pin', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await settle(() => button(root, 'Back')!.click());
    expect(dialog(root).open).toBe(false);
    expect(dialog(root).textContent).toBe('');
    expect(document.activeElement).toBe(pin(root, 'Pet, accuracy 86%'));
    expect(lines()).toContain(
      'roborock-dashboard-card: obstacle view closed; focus to %s its marker',
    );
  });

  it('closes with its X, also when closed by the browser, as with Escape', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    await settle(() => root.querySelector<HTMLButtonElement>('.obstacle-close')!.click());
    expect(dialog(root).open).toBe(false);
    await tap(pin(root, 'Wire'));
    await settle(() => dialog(root).close());
    expect(dialog(root).textContent).toBe('');
    expect(document.activeElement).toBe(pin(root, 'Wire'));
  });

  it('stays closed when the card is drawn again before the dialog tells it closed', async () => {
    const { root, update } = await shown();
    await tap(pin(root, 'Wire'));
    // Closed, as by Escape; the live data comes before its close event.
    dialog(root).close();
    await update(ready({ ...active, battery: 10 }));
    await update(ready({ ...active, battery: 9 }));
    await settle();
    expect(dialog(root).open).toBe(false);
    expect(dialog(root).textContent).toBe('');
    expect(document.activeElement).toBe(pin(root, 'Wire'));
    // Once, however often it is drawn meanwhile.
    expect(lines().filter((line) => line.includes('not shown again'))).toEqual([
      'roborock-dashboard-card: obstacle view was closed; not shown again before it says so',
    ]);
  });

  it('stays closed when its obstacle leaves and comes back before the dialog tells it closed', async () => {
    const { root, update } = await shown();
    await tap(pin(root, 'Wire'));
    dialog(root).close();
    await update(ready(withItems([PET])));
    await update(ready(withItems([PET, WIRE])));
    await settle();
    expect(dialog(root).open).toBe(false);
    expect(dialog(root).textContent).toBe('');
  });

  it('opens for a pin selected before the dialog told that the last view closed', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    // Closed, and another pin selected before its close event comes.
    await act(() => {
      dialog(root).close();
      pin(root, 'Pet, accuracy 86%').click();
    });
    await settle();
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).querySelector('h2')!.textContent).toBe('Pet');
  });

  it('keeps a pin selected before the dialog told that the last view closed, also one not shown yet', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    // Closed, another pin selected and its obstacle gone, all before the close
    // event: that event forgets the view it closed, not the newer one.
    await act(() => {
      dialog(root).close();
      pin(root, 'Pet, accuracy 86%').click();
      render(element(ready(withItems([WIRE]))), root);
    });
    await settle();
    expect(dialog(root).open).toBe(false);
    await mount(element(ready(active)), root);
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).querySelector('h2')!.textContent).toBe('Pet');
  });

  it('closes for a click beside it that began there, and not for a double click', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    const view = dialog(root);
    const press = (target: Element) =>
      settle(() => target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    const click = (target: Element, detail: number) =>
      settle(() => target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
    // A press inside that ends beside it, as when text is selected.
    await press(view.querySelector('h2')!);
    await click(view, 1);
    expect(view.open).toBe(true);
    // A click inside.
    await press(view.querySelector('h2')!);
    await click(view.querySelector('h2')!, 1);
    expect(view.open).toBe(true);
    await press(view);
    await click(view, 2);
    expect(view.open).toBe(true);
    // A press beside it that ends inside.
    await press(view);
    await click(view.querySelector('h2')!, 1);
    expect(view.open).toBe(true);
    await press(view);
    await click(view, 1);
    expect(view.open).toBe(false);
  });

  describe('a click on one of its buttons', () => {
    const near = { ...WIRE, key: 'near', x: PET.x + 0.05, y: PET.y };
    const nearer = { ...WIRE, key: 'nearer', x: PET.x + 0.02, y: PET.y + 0.02 };
    /** The time of the page, in milliseconds, which the test moves on. */
    let now: number;
    const later = (ms: number) => {
      now += ms;
    };
    const press = (target: Element) =>
      settle(() => target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    /** A click of the mouse; without a pointer, one of the keyboard or an assistive tool. */
    const click = (target: Element, detail: number, pointerType = 'mouse') =>
      settle(() =>
        target.dispatchEvent(new PointerEvent('click', { bubbles: true, detail, pointerType })),
      );
    /** A press and its click, as a mouse or a finger gives them. */
    const pressed = async (target: Element, detail = 1) => {
      await press(target);
      await click(target, detail);
    };
    const title = (root: ParentNode) => dialog(root).querySelector('h2')!.textContent;

    beforeEach(() => {
      size = { width: 400, height: 300 };
      now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
    });

    it('counts one pressed there a while after it opened, or one of the keyboard', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(600);
      await pressed(button(root, 'Next')!);
      expect(title(root)).toBe('Wire');
      // Enter or Space, at once.
      await settle(() => dialog(root).close());
      await tap(pin(root, '2 obstacles'));
      await click(button(root, 'Next')!, 0, '');
      expect(title(root)).toBe('Wire');
      // An assistive tool, which may count it as one click.
      await click(button(root, 'Previous')!, 1, '');
      expect(title(root)).toBe('Pet');
    });

    it('counts quick clicks one after another', async () => {
      const { root } = await shown(withItems([PET, nearer, near]));
      await tap(pin(root, '3 obstacles'));
      later(600);
      await pressed(button(root, 'Next')!, 1);
      later(150);
      await pressed(button(root, 'Next')!, 2);
      expect(dialog(root).querySelector('.obstacle-steps span')!.textContent).toBe('3 of 3');
      later(150);
      await pressed(button(root, 'Previous')!, 3);
      expect(dialog(root).querySelector('.obstacle-steps span')!.textContent).toBe('2 of 3');
    });

    it('is ignored right after it opened, as the second of a double click or tap', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(200);
      // A mouse counts it the second; a finger may count it the first.
      await pressed(button(root, 'Next')!, 2);
      await pressed(button(root, 'Next')!, 1);
      expect(title(root)).toBe('Pet');
      await pressed(button(root, 'Back')!);
      await pressed(root.querySelector('.obstacle-close')!);
      expect(dialog(root).open).toBe(true);
      expect(lines()).toContain(
        'roborock-dashboard-card: obstacle view: %s ignored a click right after it opened',
      );
    });

    it('is ignored when it was pressed before the view opened', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(600);
      // Pressed on the map, let go on the view.
      await click(button(root, 'Next')!, 1);
      expect(title(root)).toBe('Pet');
      await click(button(root, 'Back')!, 1);
      expect(dialog(root).open).toBe(true);
      expect(photo).toHaveBeenCalledTimes(1);
      expect(lines()).toContain(
        'roborock-dashboard-card: obstacle view: %s ignored a click that did not begin in it',
      );
    });

    it('is not taken for one that begins in it after the view opened again', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(600);
      // Pressed, and closed by Escape before it was let go.
      await press(button(root, 'Next')!);
      await settle(() => dialog(root).close());
      await tap(pin(root, '2 obstacles'));
      later(600);
      await click(button(root, 'Next')!, 1);
      expect(title(root)).toBe('Pet');
    });
  });

  it('shows a dialog that was not modal again as modal, and keeps it open', async () => {
    const { root } = await shown();
    dialog(root).setAttribute('open', '');
    await tap(pin(root, 'Wire'));
    expect(dialog(root).matches(':modal')).toBe(true);
    // The close of the dialog that was not modal is heard after it was shown again.
    await settle();
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).textContent).toContain('Wire');
    expect(lines()).toContain(
      'roborock-dashboard-card: obstacle view was not modal; shown again',
    );
  });

  describe('of several obstacles', () => {
    const near = { ...WIRE, key: 'near', x: PET.x + 0.05, y: PET.y };

    beforeEach(() => {
      size = { width: 400, height: 300 };
    });

    it('steps through them, asking for each photo as it is shown', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      const steps = dialog(root).querySelector('.obstacle-steps')!;
      expect(steps.querySelector('span')!.textContent).toBe('1 of 2');
      expect(button(root, 'Previous')!.getAttribute('aria-disabled')).toBe('true');
      expect(button(root, 'Next')!.hasAttribute('aria-disabled')).toBe(false);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Pet');
      // At the start, nothing before.
      await tap(button(root, 'Previous')!);
      expect(photo).toHaveBeenCalledTimes(1);
      await tap(button(root, 'Next')!);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Wire');
      expect(steps.querySelector('span')!.textContent).toBe('2 of 2');
      expect(message(root)).toBe('No photo');
      await tap(button(root, 'Next')!);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Wire');
      // The answer for the pet comes after it is no longer shown.
      await asked[0].answer({ url: '/photo?authSig=1' });
      expect(dialog(root).querySelector('img')).toBeNull();
      await tap(button(root, 'Previous')!);
      // Asked again, as a link is used only for the showing it was asked for.
      expect(photo).toHaveBeenCalledTimes(2);
      expect(message(root)).toBe('Loading…');
      expect(lines()).toContain(
        'roborock-dashboard-card: obstacle photo: answer dropped, another one is shown',
      );
    });

    it('forgets those that leave the map, and closes when its own leaves', async () => {
      const { root, update } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      await update(ready(withItems([PET])));
      expect(dialog(root).open).toBe(true);
      expect(dialog(root).querySelector('.obstacle-steps')).toBeNull();
      // Back on the map, it is not one of the view again.
      await update(ready(withItems([PET, near])));
      expect(dialog(root).querySelector('.obstacle-steps')).toBeNull();
      await update(ready(withItems([near])));
      // Once, also when more comes before the dialog says it closed.
      await update(ready({ ...withItems([near]), battery: 10 }));
      await settle();
      expect(dialog(root).open).toBe(false);
      expect(
        lines().filter((line) => line.includes('left the map')),
      ).toHaveLength(1);
      // Its pin is gone: the focus goes to the button that shows the whole map.
      expect(document.activeElement).toBe(root.querySelector('.map-reset'));
      expect(lines()).toContain(
        'roborock-dashboard-card: the obstacle of the view left the map; closing it',
      );
      // Not opened again by its return.
      await update(ready(withItems([PET, near])));
      expect(dialog(root).open).toBe(false);
    });
  });

  it('drops an answer that comes after it closed', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await settle(() => button(root, 'Back')!.click());
    await asked[0].answer({ url: '/photo?authSig=1' });
    expect(lines()).toContain(
      'roborock-dashboard-card: obstacle photo: answer dropped, another one is shown',
    );
    await tap(pin(root, 'Pet, accuracy 86%'));
    expect(message(root)).toBe('Loading…');
  });

  it('stays open when the clean ends, and the map with its zoom stays', async () => {
    memory.zoom.places.set('image.saros_10r_downstairs', { scale: 2, x: 0.5, y: 0.5 });
    const { root, update } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    const view = dialog(root);
    await update(ready({ ...idle, obstacles: active.obstacles }));
    await settle();
    expect(dialog(root)).toBe(view);
    expect(view.open).toBe(true);
    expect(view.querySelector('h2')!.textContent).toBe('Pet');
    expect(memory.zoom.places.get('image.saros_10r_downstairs')!.scale).toBe(2);
    expect(photo).toHaveBeenCalledTimes(1);
  });

  it('stays open when a clean starts and ends again', async () => {
    const { root, update } = await shown({ ...idle, obstacles: active.obstacles });
    await tap(pin(root, 'Pet, accuracy 86%'));
    const view = dialog(root);
    await update(ready(active));
    await settle();
    expect(dialog(root)).toBe(view);
    expect(view.open).toBe(true);
    await update(ready({ ...idle, obstacles: active.obstacles }));
    await settle();
    expect(dialog(root)).toBe(view);
    expect(view.open).toBe(true);
    expect(view.querySelector('h2')!.textContent).toBe('Pet');
    expect(photo).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['loads anew', { status: 'loading' } as const],
    ['fails', { status: 'error', code: 'unavailable' } as const],
  ])('closes when the live data %s, and gives the focus to the tab', async (_name, live) => {
    const { root, update } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await update(live);
    await settle();
    expect(dialog(root).open).toBe(false);
    expect(document.activeElement).toBe(button(root, 'Now'));
  });

  it('drops an answer when the panel goes', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await mount(<p>History</p>, root);
    await asked[0].answer({ url: '/photo?authSig=1' });
    expect(lines()).toContain(
      'roborock-dashboard-card: obstacle photo: answer dropped, another one is shown',
    );
  });
});

describe('the focus after the obstacle view', () => {
  /** A panel of these elements, with the dialog in it. */
  function panel(html: string) {
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'shell';
    shell.innerHTML = `<nav><button aria-current="page">Now</button></nav><div class="panel">${html}<dialog></dialog></div>`;
    return shell;
  }

  it('goes to the map where there is no button, without scrolling to it', () => {
    const shell = panel('<div class="map-view" tabindex="0"></div>');
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    focusBack(shell.querySelector('dialog')!, 'gone');
    expect(document.activeElement).toBe(shell.querySelector('.map-view'));
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('does not go to the pin of its obstacle where it is out of sight', () => {
    // Out of the tab order: cut off by a zoomed map.
    const shell = panel(
      '<button class="map-pin" data-keys="k" tabindex="-1"></button><button class="map-reset"></button>',
    );
    focusBack(shell.querySelector('dialog')!, 'k');
    expect(document.activeElement).toBe(shell.querySelector('.map-reset'));
  });

  it('goes to the tab where the map cannot take it', () => {
    const shell = panel('<div class="map-view"></div>');
    focusBack(shell.querySelector('dialog')!, null);
    expect(document.activeElement).toBe(shell.querySelector('nav button'));
  });

  it('goes nowhere without a tab', () => {
    const holder = document.body.appendChild(document.createElement('div'));
    holder.innerHTML = '<dialog></dialog>';
    focusBack(holder.querySelector('dialog')!, null);
    expect(document.activeElement).toBe(document.body);
    expect(lines()).toContain('roborock-dashboard-card: obstacle view closed; nothing to focus');
  });
});
