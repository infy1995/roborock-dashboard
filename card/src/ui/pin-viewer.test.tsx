import commands from '../../../tests/fixtures/websocket/commands.json';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import type { DashboardData } from '../card/panels';
import type { Loadable } from '../data/hooks';
import { PhotoChanges } from '../data/photo-changes';
import type { LivePayload, MapObstacle, PastMapObstacle, Photo, PhotosPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { button, mount, noFacts, noSchedules, settle, texts, pastMapOf } from '../testing/fake-hass';
import type { ShapeMemory } from './map-picture';
import type { ZoomMemory } from './zoom-store';
import { NowPanel } from '../panels/now';
import { focusBack } from './obstacles';
import { type PinData, PinViewer } from './pin-viewer';
import { mapViewOf } from '../testing/map-view';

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

/** The saved photo of an obstacle of "Now", whose id is its uid. */
const savedOf = (obstacle: MapObstacle, more: Partial<Photo> = {}): Photo => ({
  uid: obstacle.id!,
  type: obstacle.type,
  code: obstacle.code,
  seen: 1_800_000_000,
  accuracy: obstacle.accuracy,
  starred: false,
  url: `/api/roborock_dashboard/photos/${obstacle.id}?authSig=s`,
  ...more,
});

/** The list of saved photos with these. */
const list = (photos: Photo[], more: Partial<PhotosPayload> = {}): Loadable<PhotosPayload> =>
  ready({
    supported: true,
    saving: true,
    capture_off: false,
    readable: true,
    keep_days: 7,
    max_unstarred: 500,
    photos,
    ...more,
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
/** The saved photos the subscription has, and how many hold it now. */
let saved: Loadable<PhotosPayload>;
let subscribed: number;
let changes: PhotoChanges;
let starPhoto: ReturnType<typeof vi.fn<DashboardData['starPhoto']>>;
let deletePhoto: ReturnType<typeof vi.fn<DashboardData['deletePhoto']>>;

beforeEach(() => {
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
  saved = { status: 'loading' };
  subscribed = 0;
  changes = new PhotoChanges();
  starPhoto = vi.fn<DashboardData['starPhoto']>(() => Promise.resolve(null));
  deletePhoto = vi.fn<DashboardData['deletePhoto']>(() => Promise.resolve(null));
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

afterEach(async () => {
  // Unmounted first, so that no card of this test listens in the next one.
  await act(() => {
    for (const child of document.body.children) {
      render(null, child as HTMLElement);
    }
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** The subscription of the saved photos: counted while a component holds it. */
function useSaved(): Loadable<PhotosPayload> {
  useEffect(() => {
    subscribed += 1;
    return () => {
      subscribed -= 1;
    };
  }, []);
  return saved;
}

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
            usePhotos: useSaved,
            useStatistics: () => ({ status: 'loading' }),
            useDeviceSettings: () => ({ retry: () => {}, opening: false, retrying: new Set() }),
            settingsGroups: new Map(),
            legendMemory: new Map(),
            ...noSchedules(),
            starPhoto,
            deletePhoto,
            obstaclePhoto: photo,
            patrolPhotos: () => Promise.resolve({ code: 'not_found' }),
            mapPicture: () => picture,
            failedPictures: memory.failed,
            mapShape: memory.shape,
            mapZoom: memory.zoom,
            mapView: mapViewOf(),
            usePastMap: () => pastMapOf({ kind: 'fallback', reason: 'missing' }),
            useRecordDrawing: () => ({ status: 'none' }),
            pastMapShape: {},
            pastMapZoom: { places: new Map(), volatile: true },
            entityId: 'vacuum.robot',
            photoChanges: changes,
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
const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>('dialog')!;
const message = (root: ParentNode) => root.querySelector('.viewer-message')?.textContent;
const tap = (target: HTMLElement) => settle(() => target.click());
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
/** The button of this name (an icon button has no text). */
const named = (root: ParentNode, name: string) =>
  root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`) ?? undefined;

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
    expect(document.activeElement).toBe(named(root, 'Back to the map'));
    expect(root.querySelector('.viewer-close')!.getAttribute('aria-label')).toBe('Close');
    const title = before.querySelector('h2')!;
    expect(title.textContent).toBe('Pet');
    expect(before.getAttribute('aria-labelledby')).toBe(title.id);
    expect(texts(before, '.viewer-line')).toEqual(['Accuracy 86%']);
    expect(message(root)).toBe('Loading…');
    expect(photo.mock.calls).toEqual([[PET.id]]);
    await asked[0].answer({ url: '/photo?authSig=1' });
    const img = before.querySelector<HTMLImageElement>('.viewer-picture img')!;
    expect(img.getAttribute('src')).toBe('/photo?authSig=1');
    expect(img.alt).toBe('Pet');
    expect(message(root)).toBeUndefined();
    expect(before.querySelector('.viewer-position')).toBeNull();
    expect(JSON.stringify(debug.mock.calls)).not.toContain(PET.id!);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('authSig');
    expect(lines()).toEqual(
      expect.arrayContaining([
        'roborock-dashboard-card: viewer: opened from %s, %s items pin 1',
        'roborock-dashboard-card: asking for the photo of an obstacle',
        'roborock-dashboard-card: obstacle photo: shown',
      ]),
    );
  });

  it('says that an obstacle without a photo has none, without asking', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    expect(message(root)).toBe('No photo');
    expect(texts(dialog(root), '.viewer-line')).toEqual([]);
    await settle();
    expect(message(root)).toBe('No photo');
    expect(photo).not.toHaveBeenCalled();
  });

  const refusals: [string, string][] = [
    ['busy', 'The vacuum is busy. Try again in a moment.'],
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
      expect(root.querySelector('.viewer-message')!.getAttribute('role')).toBe('status');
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
    await settle(() => named(root, 'Back to the map')!.click());
    expect(dialog(root).open).toBe(false);
    expect(dialog(root).textContent).toBe('');
    expect(document.activeElement).toBe(pin(root, 'Pet, accuracy 86%'));
    expect(lines()).toContain(
      'roborock-dashboard-card: viewer closed; focus to %s its marker',
    );
  });

  it('closes with its X, also when closed by the browser, as with Escape', async () => {
    const { root } = await shown();
    await tap(pin(root, 'Wire'));
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-close')!.click());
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
      'roborock-dashboard-card: viewer was closed; not shown again before it says so',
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
      await pressed(named(root, 'Next photo')!);
      expect(title(root)).toBe('Wire');
      // Enter or Space, at once.
      await settle(() => dialog(root).close());
      await tap(pin(root, '2 obstacles'));
      await click(named(root, 'Next photo')!, 0, '');
      expect(title(root)).toBe('Wire');
      // An assistive tool, which may count it as one click.
      await click(named(root, 'Previous photo')!, 1, '');
      expect(title(root)).toBe('Pet');
    });

    it('counts quick clicks one after another', async () => {
      const { root } = await shown(withItems([PET, nearer, near]));
      await tap(pin(root, '3 obstacles'));
      later(600);
      await pressed(named(root, 'Next photo')!, 1);
      later(150);
      await pressed(named(root, 'Next photo')!, 2);
      expect(dialog(root).querySelector('.viewer-position')!.textContent).toBe('3 of 3');
      later(150);
      await pressed(named(root, 'Previous photo')!, 3);
      expect(dialog(root).querySelector('.viewer-position')!.textContent).toBe('2 of 3');
    });

    it('is ignored right after it opened, as the second of a double click or tap', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(200);
      // A mouse counts it the second; a finger may count it the first.
      await pressed(named(root, 'Next photo')!, 2);
      await pressed(named(root, 'Next photo')!, 1);
      expect(title(root)).toBe('Pet');
      await pressed(named(root, 'Back to the map')!);
      await pressed(root.querySelector('.viewer-close')!);
      expect(dialog(root).open).toBe(true);
      expect(lines()).toContain(
        'roborock-dashboard-card: viewer: %s ignored a click right after it opened',
      );
    });

    it('is ignored when it was pressed before the view opened', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(600);
      // Pressed on the map, let go on the view.
      await click(named(root, 'Next photo')!, 1);
      expect(title(root)).toBe('Pet');
      await click(named(root, 'Back to the map')!, 1);
      expect(dialog(root).open).toBe(true);
      expect(photo).toHaveBeenCalledTimes(1);
      expect(lines()).toContain(
        'roborock-dashboard-card: viewer: %s ignored a click that did not begin in it',
      );
    });

    it('is not taken for one that begins in it after the view opened again', async () => {
      const { root } = await shown(withItems([PET, near]));
      await tap(pin(root, '2 obstacles'));
      later(600);
      // Pressed, and closed by Escape before it was let go.
      await press(named(root, 'Next photo')!);
      await settle(() => dialog(root).close());
      await tap(pin(root, '2 obstacles'));
      later(600);
      await click(named(root, 'Next photo')!, 1);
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
      'roborock-dashboard-card: viewer was not modal; shown again',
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
      const position = () => dialog(root).querySelector('.viewer-position')!.textContent;
      expect(position()).toBe('1 of 2');
      expect(named(root, 'Previous photo')!.getAttribute('aria-disabled')).toBe('true');
      expect(named(root, 'Next photo')!.hasAttribute('aria-disabled')).toBe(false);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Pet');
      // At the start, nothing before.
      await tap(named(root, 'Previous photo')!);
      expect(photo).toHaveBeenCalledTimes(1);
      await tap(named(root, 'Next photo')!);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Wire');
      expect(position()).toBe('2 of 2');
      expect(message(root)).toBe('No photo');
      await tap(named(root, 'Next photo')!);
      expect(dialog(root).querySelector('h2')!.textContent).toBe('Wire');
      // The answer for the pet comes after it is no longer shown.
      await asked[0].answer({ url: '/photo?authSig=1' });
      expect(dialog(root).querySelector('img')).toBeNull();
      await tap(named(root, 'Previous photo')!);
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
      expect(dialog(root).querySelector('.viewer-position')).toBeNull();
      // Back on the map, it is not one of the view again.
      await update(ready(withItems([PET, near])));
      expect(dialog(root).querySelector('.viewer-position')).toBeNull();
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
    await settle(() => named(root, 'Back to the map')!.click());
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
  function panel(html: string, tab = 'Now') {
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'shell';
    const tabs = ['Now', 'History']
      .map((name) => `<button${name === tab ? ' aria-current="page"' : ''}>${name}</button>`)
      .join('');
    shell.innerHTML = `<nav>${tabs}</nav><div class="panel">${html}<dialog></dialog></div>`;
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

  it('goes to the current tab where the map cannot take it', () => {
    // A pin of a past clean: the current tab is History, not "Now".
    const shell = panel('<div class="map-view"></div>', 'History');
    focusBack(shell.querySelector('dialog')!, null);
    expect(document.activeElement?.textContent).toBe('History');
    expect(lines()).toContain('roborock-dashboard-card: viewer closed; focus to %s the current tab');
  });

  it('goes nowhere without a tab', () => {
    const holder = document.body.appendChild(document.createElement('div'));
    holder.innerHTML = '<dialog></dialog>';
    focusBack(holder.querySelector('dialog')!, null);
    expect(document.activeElement).toBe(document.body);
    expect(lines()).toContain('roborock-dashboard-card: viewer closed; nothing to focus');
  });
});

describe('the saved photo of a pin of "Now"', () => {
  const pills = (root: ParentNode) => texts(root, '.viewer-actions button');
  const notSaved = (root: ParentNode) => root.querySelector('.viewer-not-saved')?.textContent;
  const byText = (root: ParentNode, text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((one) => one.textContent === text)!;

  it('is found by its id while the view is open, and the list is held only then', async () => {
    saved = list([savedOf(PET)]);
    const { root } = await shown();
    expect(subscribed).toBe(0);
    await tap(pin(root, 'Pet, accuracy 86%'));
    expect(subscribed).toBe(1);
    await asked[0].answer({ url: '/photo?authSig=1' });
    expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
    expect(notSaved(root)).toBeUndefined();
    expect(texts(root, '.viewer-line')[0]).toMatch(/, accuracy 86%$/);
    // The robot is asked as before: the saved photo is the one it answers with.
    expect(photo).toHaveBeenCalledTimes(1);
    await settle(() => dialog(root).close());
    expect(subscribed).toBe(0);
    expect(lines()).toContain("roborock-dashboard-card: viewer: a pin's photo is %s saved");
  });

  it('says that a photo that is not saved is not, and offers nothing', async () => {
    saved = list([]);
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await asked[0].answer({ url: '/photo?authSig=1' });
    expect(notSaved(root)).toBe('This photo is not saved');
    expect(pills(root)).toEqual([]);
    expect(lines()).toContain("roborock-dashboard-card: viewer: a pin's photo is %s not saved");
  });

  it.each([
    ['loads', { status: 'loading' } as const],
    ['failed', { status: 'error', code: 'unavailable' } as const],
    ['cannot be read', list([], { readable: false })],
  ])('says nothing of it while the list %s', async (_name, list) => {
    saved = list;
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await asked[0].answer({ url: '/photo?authSig=1' });
    expect(notSaved(root)).toBeUndefined();
    expect(pills(root)).toEqual([]);
    expect(lines()).toContain("roborock-dashboard-card: viewer: a pin's photo is %s unknown");
  });

  it('turns saved while it is open, and the focus stays', async () => {
    saved = list([]);
    const { root, update } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await asked[0].answer({ url: '/photo?authSig=1' });
    const close = root.querySelector<HTMLButtonElement>('.viewer-close')!;
    close.focus();
    saved = list([savedOf(PET)]);
    await update(ready({ ...active, battery: 10 }));
    expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
    expect(document.activeElement).toBe(close);
  });

  it('is not deleted by a user who may not, which the viewer says', async () => {
    saved = list([savedOf(PET)]);
    const { root } = await shown({ ...active, can_delete_photos: false });
    await tap(pin(root, 'Pet, accuracy 86%'));
    expect(texts(root, '.viewer-denied')).toEqual(['Only a Home Assistant administrator can delete photos.']);
    expect(byText(root, 'Delete').ariaDisabled).toBe('true');
  });

  it('can be starred', async () => {
    saved = list([savedOf(PET)]);
    const { root } = await shown();
    await tap(pin(root, 'Pet, accuracy 86%'));
    await settle(() => byText(root, 'Add to favorites').click());
    expect(starPhoto.mock.calls).toEqual([[PET.id, true]]);
  });

  describe('deleted', () => {
    const near = { ...WIRE, key: 'near', x: PET.x + 0.05, y: PET.y };

    beforeEach(() => {
      size = { width: 400, height: 300 };
      saved = list([savedOf(PET)]);
    });

    /** Opens the shared pin and deletes the pet's photo, which the test answers. */
    async function deleting() {
      let answer: (code: string | null) => Promise<void> = () => Promise.resolve();
      deletePhoto.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = (code) => settle(() => resolve(code));
          }),
      );
      const view = await shown(withItems([PET, near]));
      await tap(pin(view.root, '2 obstacles'));
      await asked[0].answer({ url: '/photo?authSig=1' });
      await settle(() => byText(view.root, 'Delete').click());
      await settle(() => view.root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
      return { ...view, answer: (code: string | null) => answer(code) };
    }

    it('shows No photo once the delete is answered, the focus on Close, and a step back asks nothing', async () => {
      const { root, answer } = await deleting();
      expect(deletePhoto.mock.calls).toEqual([[PET.id]]);
      // Not on the click: it is still saved.
      expect(root.querySelector('.viewer-picture img')).not.toBeNull();
      await answer(null);
      expect(message(root)).toBe('No photo');
      expect(pills(root)).toEqual([]);
      expect(notSaved(root)).toBeUndefined();
      expect(document.activeElement).toBe(root.querySelector('.viewer-close'));
      await tap(named(root, 'Next photo')!);
      await tap(named(root, 'Previous photo')!);
      expect(message(root)).toBe('No photo');
      expect(photo).toHaveBeenCalledTimes(1);
    });

    it('shows No photo when the list drops it before the answer', async () => {
      const { root, update } = await deleting();
      saved = list([]);
      await update(ready({ ...withItems([PET, near]), battery: 10 }));
      expect(message(root)).toBe('No photo');
    });

    it('shows the photo again when the list drops it before a delete that is then refused', async () => {
      const { root, update, answer } = await deleting();
      saved = list([]);
      await update(ready({ ...withItems([PET, near]), battery: 10 }));
      expect(message(root)).toBe('No photo');
      // The integration could not write its index: the photo is back, then the refusal.
      saved = list([savedOf(PET)]);
      await update(ready({ ...withItems([PET, near]), battery: 20 }));
      await answer('unavailable');
      expect(root.querySelector('.viewer-picture img')).not.toBeNull();
      expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
      expect(root.querySelector('dialog .notice')!.textContent).toBe(
        'The change could not be saved. Try again.',
      );
    });

    it('keeps for the photos a refusal that came after a step to another obstacle', async () => {
      const { root, answer } = await deleting();
      await tap(named(root, 'Next photo')!);
      await answer('unavailable');
      await settle(() => dialog(root).close());
      expect(changes.refused.get(PET.id!)).toBe('unavailable');
    });

    it('says that the photo was already deleted when the list drops a saved photo deleted elsewhere', async () => {
      const { root, update } = await shown(withItems([PET]));
      await tap(pin(root, 'Pet, accuracy 86%'));
      await asked[0].answer({ url: '/api/roborock_dashboard/photos/pet?authSig=1' });
      expect(root.querySelector('.viewer-picture img')).not.toBeNull();
      expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
      saved = list([]);
      await update(ready({ ...withItems([PET]), battery: 10 }));
      expect(message(root)).toBe('No photo');
      expect(root.querySelector('dialog .notice')!.textContent).toBe('This photo was already deleted.');
      expect(pills(root)).toEqual([]);
      expect(notSaved(root)).toBeUndefined();
      expect(photo).toHaveBeenCalledTimes(1);
      expect(lines()).toContain("roborock-dashboard-card: viewer: a pin's photo is %s deleted elsewhere");
    });

    it('says nothing of a deletion for a photo that was never saved', async () => {
      saved = list([]);
      const { root } = await shown(withItems([PET]));
      await tap(pin(root, 'Pet, accuracy 86%'));
      await asked[0].answer({ url: '/api/roborock_dashboard/photos/pet?authSig=1' });
      expect(root.querySelector('dialog .notice')).toBeNull();
      expect(notSaved(root)).toBeDefined();
    });

    it.each([
      ['unavailable', 'The change could not be saved. Try again.'],
      ['unknown', 'The change could not be saved. Try again.'],
      ['not_found', 'This photo was already deleted.'],
    ])('stays saved with the notice when it is refused with %s', async (code, text) => {
      const { root, answer } = await deleting();
      await answer(code);
      expect(root.querySelector('dialog .notice')!.textContent).toBe(text);
      expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
      expect(root.querySelector('.viewer-picture img')).not.toBeNull();
      // Closing takes the refusal with it: it does not show over the photos.
      await settle(() => dialog(root).close());
      expect(changes.refused.size).toBe(0);
    });
  });
});

describe('the photo of a pin of a kept map', () => {
  const pills = (root: ParentNode) => texts(root, '.viewer-actions button');
  const PAST: PastMapObstacle = {
    key: 'p',
    id: null,
    type: 'pet',
    code: 49,
    accuracy: 86,
    x: 0.5,
    y: 0.5,
    photo_url: '/old?authSig=o',
    photo_uid: 'u1',
  };
  const kept = (more: Partial<Photo> = {}): Photo => ({
    uid: 'u1',
    type: 'pet',
    code: 49,
    seen: 1_800_000_000,
    accuracy: 86,
    starred: false,
    url: '/saved?authSig=s',
    ...more,
  });
  let live: Loadable<LivePayload> = { status: 'loading' };
  const data = (): PinData => ({
    live,
    obstaclePhoto: photo,
    usePhotos: useSaved,
    starPhoto,
    deletePhoto,
    photoChanges: changes,
  });

  /** The viewer of these pins of a kept map, the first one shown. */
  async function open(obstacles: PastMapObstacle[]) {
    function Holder() {
      const [shown, setShown] = useState<string | null>(obstacles[0].key);
      const [showing, setShowing] = useState(1);
      return (
        <div class="panel">
          <PinViewer
            obstacles={obstacles}
            shown={shown}
            showing={showing}
            onStep={(key) => {
              setShown(key);
              setShowing((count) => count + 1);
            }}
            onClosed={() => setShown(null)}
            data={data()}
            t={t}
            language="en"
          />
        </div>
      );
    }
    return mount(<Holder />);
  }
  const src = (root: ParentNode) => root.querySelector('.viewer-picture img')?.getAttribute('src');

  it('finds its saved photo by its uid, which can be starred and deleted, and asks the robot nothing', async () => {
    saved = list([kept()]);
    const root = await open([PAST]);
    expect(src(root)).toBe('/saved?authSig=s');
    expect(pills(root)).toEqual(['Add to favorites', 'Delete']);
    expect(photo).not.toHaveBeenCalled();
    expect(lines()).toContain('roborock-dashboard-card: obstacle photo: of a kept map, nothing is asked');
  });

  it('is not deleted by a user who may not, which the viewer says', async () => {
    saved = list([kept()]);
    live = ready({ ...active, can_delete_photos: false });
    const root = await open([PAST]);
    live = { status: 'loading' };
    expect(texts(root, '.viewer-denied')).toEqual(['Only a Home Assistant administrator can delete photos.']);
    expect([...root.querySelectorAll('.viewer-actions button')].map((one) => one.ariaDisabled)).toEqual([null, 'true']);
  });

  it('shows a photo saved after the record was read', async () => {
    saved = list([kept()]);
    const root = await open([{ ...PAST, photo_url: null }]);
    expect(src(root)).toBe('/saved?authSig=s');
  });

  it('shows No photo, not its old link, when its photo left the list', async () => {
    saved = list([]);
    const root = await open([PAST]);
    expect(src(root)).toBeUndefined();
    expect(message(root)).toBe('No photo');
  });

  it.each([
    ['while the list loads', { status: 'loading' } as const],
    ['while the list cannot be read', list([], { readable: false })],
  ])('shows its link %s, and nothing else', async (_name, list) => {
    saved = list;
    const root = await open([PAST]);
    expect(src(root)).toBe('/old?authSig=o');
    expect(pills(root)).toEqual([]);
    expect(root.querySelector('.viewer-not-saved')).toBeNull();
  });

  it('is unknown, not unsaved, with a link and no uid (an older integration)', async () => {
    saved = list([kept()]);
    const older: PastMapObstacle = { ...PAST };
    delete older.photo_uid;
    const root = await open([older]);
    expect(src(root)).toBe('/old?authSig=o');
    expect(root.querySelector('.viewer-not-saved')).toBeNull();
    expect(pills(root)).toEqual([]);
  });

  it('has no photo without a link and a uid', async () => {
    saved = list([kept()]);
    const root = await open([{ ...PAST, photo_url: null, photo_uid: null }]);
    expect(message(root)).toBe('No photo');
  });

  it('says that a picture that does not load is not available, and asks nothing', async () => {
    saved = list([kept()]);
    const root = await open([PAST]);
    await settle(() => root.querySelector('.viewer-picture img')!.dispatchEvent(new Event('error')));
    expect(message(root)).toBe('The photo is not available now');
    expect(photo).not.toHaveBeenCalled();
  });

  it('tries the link of the list once the stored one failed, and asks nothing', async () => {
    saved = { status: 'loading' };
    const root = await open([PAST]);
    expect(src(root)).toBe('/old?authSig=o');
    await settle(() => root.querySelector('.viewer-picture img')!.dispatchEvent(new Event('error')));
    expect(message(root)).toBe('The photo is not available now');
    // The list comes, with a fresh link of the same photo.
    saved = list([kept()]);
    await act(() => changes.refuse('another', null));
    expect(src(root)).toBe('/saved?authSig=s');
    expect(photo).not.toHaveBeenCalled();
  });

  it('shows the saved ones in the strip and the kind of the others, and asks nothing for them', async () => {
    saved = list([kept()]);
    const root = await open([PAST, { ...PAST, key: 'q', type: 'pet_waste', photo_url: null, photo_uid: 'u2' }]);
    const strip = [...root.querySelectorAll('.viewer-strip-item')];
    expect(strip[0].querySelector('img')!.getAttribute('src')).toBe('/saved?authSig=s');
    expect(strip[1].querySelector('img')).toBeNull();
    expect(strip[1].querySelector('.viewer-kind')).not.toBeNull();
    // A step to it asks nothing either.
    await tap(strip[1] as HTMLElement);
    expect(message(root)).toBe('No photo');
    expect(photo).not.toHaveBeenCalled();
  });

  it('logs no uid, record id or link', async () => {
    saved = list([kept()]);
    const root = await open([PAST]);
    await settle(() => [...root.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent === 'Add to favorites')!.click());
    const said = JSON.stringify(debug.mock.calls);
    expect(said).not.toContain('u1');
    expect(said).not.toContain('authSig');
  });
});
