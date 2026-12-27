import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import example from '../../../../tests/fixtures/websocket/photos.json';
import { PANELS, type DashboardData, type Nav } from '../../card/panels';
import { Shell } from '../../card/shell';
import type { Loadable } from '../../data/hooks';
import { PhotoChanges } from '../../data/photo-changes';
import type { Photo, PhotosPayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import {
  button,
  fakeConnection,
  fakeHass,
  mount,
  noFacts,
  noSchedules,
  settle,
  texts,
  VACUUM,
  pastMapOf,
} from '../../testing/fake-hass';
import type { Form } from '../../ui/form';
import { ICONS } from '../../ui/icons';
import { PhotosPanel } from '.';
import { mapViewOf } from '../../testing/map-view';

const t = createTranslator('en');
const DAY = 86_400;
/**
 * The example moved so that the card's clock, an hour after its newest photo,
 * is at local noon: its days are then the same in every time zone. Two photos
 * are of today, at 11:00 and 10:00, and one of yesterday, at 09:00.
 */
const NOON = new Date(2027, 0, 15, 12).getTime() / 1000;
const shift = NOON - 3600 - (example as PhotosPayload).photos[0].seen;
const fixture: PhotosPayload = {
  ...(example as PhotosPayload),
  photos: (example as PhotosPayload).photos.map((one) => ({ ...one, seen: one.seen + shift })),
};
const [pet, bag, plain] = fixture.photos;

const ready = (data: PhotosPayload): Loadable<PhotosPayload> => ({ status: 'ready', data });
const payload = (photos: Photo[], more: Partial<PhotosPayload> = {}) =>
  ready({ ...fixture, photos, ...more });

/** A photo `n`, seen `n` hours before the newest of the example. */
function photo(n: number, more: Partial<Photo> = {}): Photo {
  const uid = String(n).padStart(20, 'a');
  return {
    ...plain,
    uid,
    seen: pet.seen - n * 3600,
    url: `data:image/svg+xml,${uid}`,
    ...more,
  };
}

interface Changes {
  starPhoto: ReturnType<typeof vi.fn<(uid: string, starred: boolean) => Promise<string | null>>>;
  deletePhoto: ReturnType<typeof vi.fn<(uid: string) => Promise<string | null>>>;
}

function changes(answer: string | null = null): Changes {
  return {
    starPhoto: vi.fn(() => Promise.resolve(answer)),
    deletePhoto: vi.fn(() => Promise.resolve(answer)),
  };
}

/** The columns of the card: one on a phone, three (`full`) on a wide screen. */
interface Layout {
  form: Form;
  full?: boolean;
}
const PHONE: Layout = { form: 'narrow' };
const THREE: Layout = { form: 'wide', full: true };
const SIDE: Layout = { form: 'wide', full: false };

function element(
  photos: Loadable<PhotosPayload>,
  more: Partial<DashboardData> = {},
  language = 'en',
  { form, full }: Layout = PHONE,
) {
  const nav: Nav = {
    panel: 'photos',
    recordId: null,
    view: 'cleans',
    available: () => true,
    open: () => {},
  };
  return (
    <PhotosPanel
      data={{
        live: { status: 'loading' },
        history: { status: 'loading' },
        stateText: 'Docked',
        loadMore: () => {},
        retryMore: () => {},
        useRecord: () => ({ status: 'loading' }),
        usePhotos: () => photos,
        useStatistics: () => ({ status: 'loading' }),
        useDeviceSettings: () => ({ retry: () => {}, opening: false, retrying: new Set() }),
        settingsGroups: new Map(),
        legendMemory: new Map(),
        ...noSchedules(),
        starPhoto: () => Promise.resolve(null),
        deletePhoto: () => Promise.resolve(null),
        obstaclePhoto: () => Promise.resolve({ code: 'not_found' }),
        patrolPhotos: () => Promise.resolve({ code: 'not_found' }),
        mapPicture: () => null,
        failedPictures: new Set(),
        mapShape: {},
        mapZoom: { places: new Map() },
        mapView: mapViewOf(),
        usePastMap: () => pastMapOf({ kind: 'fallback', reason: 'missing' }),
        useRecordDrawing: () => ({ status: 'none' }),
        pastMapShape: {},
        pastMapZoom: { places: new Map(), volatile: true },
        entityId: 'vacuum.robot',
        photoChanges: new PhotoChanges(),
        facts: noFacts(),
        ...more,
      }}
      nav={nav}
      t={createTranslator(language)}
      form={form}
      full={full}
      language={language}
    />
  );
}

async function show(
  photos: Loadable<PhotosPayload> = ready(fixture),
  more: Partial<DashboardData> = {},
  language = 'en',
  layout: Layout = PHONE,
) {
  // One for the card, which outlives the panel.
  const kept = { photoChanges: new PhotoChanges(), ...more };
  let now = { photos, layout };
  const root = await mount(element(photos, kept, language, layout));
  /** Shows another answer of the subscription in the same panel. */
  const update = (next: Loadable<PhotosPayload>) => {
    now = { ...now, photos: next };
    return mount(element(next, kept, language, now.layout), root);
  };
  /** The card gets another width. */
  const resize = (next: Layout) => {
    now = { ...now, layout: next };
    return mount(element(now.photos, kept, language, next), root);
  };
  /** Another tab is chosen, and then Photos again. */
  const leave = () => mount(<p>Now</p>, root);
  return { root, update, resize, leave };
}

const tiles = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.photo-tile')];
const labels = (root: ParentNode) => tiles(root).map((tile) => tile.getAttribute('aria-label'));
/** A filter by the name it shows; its count follows in its accessible name ("Wire, 5"). */
const filter = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('.photo-filter')].find(
    (node) => node.querySelector('.photo-filter-name')!.textContent === name,
  )!;
/** The filters as their names say them: the shown name and the count. */
const filterNames = (root: ParentNode) =>
  [...root.querySelectorAll('.photo-filter')].map((node) => node.getAttribute('aria-label'));
const grid = (root: ParentNode) => root.querySelector<HTMLElement>('.photo-grid')!;
const viewer = (root: ParentNode) => root.querySelector<HTMLElement>('dialog[open] .viewer');
/** The way back of the viewer, an icon button. */
const back = (root: ParentNode) =>
  root.querySelector<HTMLButtonElement>('button[aria-label="Back to photos"]') ?? undefined;
/** A button of the viewer by its name. */
const named = (root: ParentNode, name: string) =>
  root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const open = (root: ParentNode, index: number) => settle(() => tiles(root)[index].click());
const active = () => document.activeElement;

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // An hour after the newest photo of the example.
  vi.setSystemTime(new Date((pet.seen + 3600) * 1000));
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const GONE = 'roborock-dashboard-card: the open photo is no longer listed; back to the photos';
const LEFT =
  'roborock-dashboard-card: a photo closed with its change on its way is no longer shown; focus to its neighbour';
/** What the list says of a refusal for a photo that is still listed. */
const refusalOf = (name: string, one: Photo) =>
  `The change to the photo “${name}, ${formatTime(one.seen)}” could not be saved. Try again.`;

/** What the card logged, with the arguments in their places. */
const logged = () =>
  (debug.mock.calls as unknown[][]).map(([text, ...args]) =>
    args.reduce<string>((line, arg) => line.replace('%s', String(arg)), String(text)),
  );

describe('photo grid', () => {
  it('shows the photos by day, newest first, named with accuracy and time', async () => {
    const { root } = await show();
    expect(texts(root, '.day-label')).toEqual(['Today', 'Yesterday']);
    expect(labels(root)).toEqual([
      `Pet, 86%, ${formatTime(pet.seen)}`,
      `Plastic bag, 79%, ${formatTime(bag.seen)}, favorite`,
      `Obstacle, ${formatTime(plain.seen)}`,
    ]);
    const images = [...root.querySelectorAll('.photo-tile img')];
    expect(images.map((image) => image.getAttribute('src'))).toEqual(
      fixture.photos.map((one) => one.url),
    );
    expect(images.map((image) => image.getAttribute('loading'))).toEqual(['lazy', 'lazy', 'lazy']);
    expect(images.map((image) => image.getAttribute('alt'))).toEqual(['', '', '']);
    expect(tiles(root).map((tile) => tile.querySelector('.photo-star') !== null)).toEqual([
      false,
      true,
      false,
    ]);
    expect(texts(root, '.photo-caption')).toEqual([
      `Pet${formatTime(pet.seen)}`,
      `Plastic bag${formatTime(bag.seen)}`,
      `Obstacle${formatTime(plain.seen)}`,
    ]);
  });

  it('sorts the photos newest first, whatever the order of the list', async () => {
    const { root } = await show(payload([plain, pet, bag]));
    expect(tiles(root).map((tile) => tile.dataset.photo)).toEqual([pet.uid, bag.uid, plain.uid]);
  });

  it('names an obstacle the card has no text for', async () => {
    const { root } = await show(
      payload([
        photo(1, { type: 'unknown', code: 99, accuracy: 40 }),
        photo(2, { type: 'unknown', code: null }),
        photo(3, { type: 'robot_arm' }),
      ]),
    );
    expect(texts(root, '.photo-name')).toEqual(['Unknown (99)', 'Unknown (–)', 'Robot arm']);
  });

  it('keeps the tile of a photo seen beyond the dates of the browser, without its time', async () => {
    // A store changed by hand: no date can hold it.
    const { root } = await show(payload([pet, photo(1, { seen: 9e12 })]));
    expect(tiles(root)).toHaveLength(2);
    expect(labels(root)[0]).toBe('Obstacle, –');
    expect(tiles(root)[0].querySelector('time')).toBeNull();
    expect(tiles(root)[1].querySelector('time')).not.toBeNull();
    expect(texts(root, '.day-label')).toEqual(['–', 'Today']);
  });

  it('names the photos in Polish', async () => {
    const { root } = await show(ready(fixture), {}, 'pl');
    expect(filterNames(root)).toEqual([
      'Wszystkie, 3',
      'Ulubione, 1',
      'Torba foliowa, 1',
      'Zwierzę, 1',
      'Inne, 1',
    ]);
    expect(texts(root, '.photo-filter-kinds')).toEqual(['Rodzaj przeszkody']);
    expect(labels(root)[0]).toBe(`Zwierzę, 86%, ${formatTime(pet.seen)}`);
    expect(labels(root)[1]).toBe(`Torba foliowa, 79%, ${formatTime(bag.seen)}, ulubione`);
  });

  it('lets a name break after its slash in a narrow chip, and reads it the same', async () => {
    const { root } = await show(payload([photo(1, { type: 'curled_fabric' })]));
    expect(filter(root, 'Fabric/paper balls').querySelector('.photo-filter-name')!.innerHTML).toBe('Fabric/<wbr>paper balls');
  });

  it('has All and Favorites always, then a filter per kind with photos, by name, Other last, each with its count', async () => {
    const { root, update } = await show(
      payload([
        photo(1, { type: 'wire' }),
        photo(2, { type: 'unknown', code: 99 }),
        photo(3, { type: 'shoe', starred: true }),
        photo(4, { type: 'cords' }),
        photo(5, { type: 'obstacle' }),
        photo(6, { type: 'wire' }),
        // A type the card has no name for: a filter of its own, by its name.
        photo(7, { type: 'robot_arm' }),
      ]),
    );
    expect(filterNames(root)).toEqual([
      'All, 7',
      'Favorites, 1',
      // One for a cable and for several.
      'Cables, 3',
      'Footwear, 1',
      'Robot arm, 1',
      'Other, 2',
    ]);
    expect(texts(root, '.photo-filter-kinds')).toEqual(['Obstacle type']);
    // The name and the count apart; Favorites with its star.
    expect(texts(root, '.photo-filter-name')[0]).toBe('All');
    expect(texts(root, '.photo-filter-count')[0]).toBe('7');
    expect(filter(root, 'Favorites').querySelector('path')!.getAttribute('d')).toBe(ICONS.favorite);
    expect(filter(root, 'Cables').querySelector('svg')).toBeNull();
    // Without photos only All and Favorites, and no label of the kinds.
    await update(payload([]));
    expect(filterNames(root)).toEqual(['All, 0', 'Favorites, 0']);
    expect(root.querySelector('.photo-filter-kinds')).toBeNull();
  });

  it('filters by a kind and by the stars', async () => {
    const { root } = await show();
    const pressed = () =>
      [...root.querySelectorAll('.photo-filter')].map((node) => node.getAttribute('aria-pressed'));
    expect(pressed()).toEqual(['true', 'false', 'false', 'false', 'false']);
    await settle(() => filter(root, 'Pet').click());
    expect(pressed()).toEqual(['false', 'false', 'true', 'false', 'false']);
    expect(tiles(root).map((tile) => tile.dataset.photo)).toEqual([pet.uid]);
    expect(texts(root, '.day-label')).toEqual(['Today']);
    await settle(() => filter(root, 'Other').click());
    expect(tiles(root).map((tile) => tile.dataset.photo)).toEqual([plain.uid]);
    await settle(() => filter(root, 'Favorites').click());
    expect(tiles(root).map((tile) => tile.dataset.photo)).toEqual([bag.uid]);
    await settle(() => filter(root, 'All').click());
    expect(tiles(root)).toHaveLength(3);
  });

  it('groups the days under labels that name them', async () => {
    const { root } = await show();
    const days = [...root.querySelectorAll<HTMLElement>('.photo-grid .day')];
    expect(days.map((day) => day.getAttribute('role'))).toEqual(['group', 'group']);
    expect(days.map((day) => document.getElementById(day.getAttribute('aria-labelledby')!)!.textContent)).toEqual([
      'Today',
      'Yesterday',
    ]);
    expect(days.map((day) => day.querySelectorAll('li > .photo-tile').length)).toEqual([2, 1]);
  });

  it('says when Favorites has nothing', async () => {
    const { root } = await show(payload([plain]));
    await settle(() => filter(root, 'Favorites').click());
    expect(tiles(root)).toHaveLength(0);
    expect(root.querySelector('[role="status"]')?.textContent).toBe('No photos in this filter.');
  });

  it('falls back to All when a chosen kind loses its last photo, with the focus', async () => {
    const { root, update } = await show();
    await settle(() => filter(root, 'Pet').click());
    filter(root, 'Pet').focus();
    await update(payload([bag, plain]));
    await settle();
    expect(filterNames(root)).toEqual(['All, 2', 'Favorites, 1', 'Plastic bag, 1', 'Other, 1']);
    expect(filter(root, 'All').getAttribute('aria-pressed')).toBe('true');
    expect(tiles(root)).toHaveLength(2);
    expect(active()).toBe(filter(root, 'All'));
    expect(logged()).toContain(
      "roborock-dashboard-card: photos: the filter's kind has no photo left; showing all",
    );
    // A pet that comes back has its filter again, not chosen.
    await update(payload([pet, bag, plain]));
    expect(filter(root, 'Pet').getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps a chosen kind while the photos load again', async () => {
    const { root, update } = await show();
    await settle(() => filter(root, 'Pet').click());
    await update({ status: 'loading' });
    await update(ready(fixture));
    expect(filter(root, 'Pet').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('photo panel states', () => {
  it('says that it is loading', async () => {
    const { root } = await show({ status: 'loading' });
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Loading…');
  });

  it('says why the photos could not be loaded', async () => {
    const { root } = await show({ status: 'error', code: 'unavailable' });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The data is not available right now. The card shows it once it is back.',
    );
  });

  it('tells how to turn saving on when it is off and nothing is saved', async () => {
    const { root } = await show(payload([], { saving: false }));
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Saving is off. Turn on “Save obstacle photos” in the options of the Roborock ' +
        'Dashboard integration.',
    );
    // The filters stay, so that the focus has a place.
    expect(filterNames(root)).toEqual(['All, 0', 'Favorites, 0']);
  });

  it('shows what is saved, also with saving off', async () => {
    const { root } = await show(payload([pet], { saving: false }));
    expect(tiles(root)).toHaveLength(1);
    expect(root.querySelector('[role="status"]')).toBeNull();
  });

  it('says when nothing is saved yet', async () => {
    const { root } = await show(payload([]));
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'No photos yet. They appear after a clean in which the vacuum saw an obstacle.',
    );
  });

  it('promises no photos on a vacuum that sends none', async () => {
    // As after the last photo is deleted with the tab open.
    for (const saving of [true, false]) {
      const { root } = await show(payload([], { supported: false, saving }));
      expect(root.querySelector('[role="status"]')?.textContent).toBe(
        'No photos are saved. This vacuum does not send obstacle photos.',
      );
    }
  });

  it('says that the photos are off on the vacuum when the robot said so', async () => {
    // As after the last photo is deleted with the tab open.
    const { root } = await show(payload([], { capture_off: true }));
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'No photos are saved. Obstacle photos are off on the vacuum.',
    );
    const pl = await show(payload([], { capture_off: true }), {}, 'pl');
    expect(pl.root.querySelector('[role="status"]')?.textContent).toBe(
      'Nie ma zapisanych zdjęć. Robot ma wyłączone zdjęcia przeszkód.',
    );
  });

  it('names the first reason there are no photos', async () => {
    const status = async (more: Partial<PhotosPayload>) =>
      (await show(payload([], { capture_off: true, ...more }))).root.querySelector(
        '[role="status"]',
      )?.textContent;
    expect(await status({ supported: false })).toBe(
      'No photos are saved. This vacuum does not send obstacle photos.',
    );
    expect(await status({ saving: false })).toBe(
      'Saving is off. Turn on “Save obstacle photos” in the options of the Roborock ' +
        'Dashboard integration.',
    );
  });

  it('says when the photos cannot be read', async () => {
    const { root } = await show(payload([], { readable: false }));
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The photos cannot be read. See the log of Home Assistant.',
    );
    expect(root.querySelector('.photo-filters')).toBeNull();
  });
});

describe('photo viewer', () => {
  it('opens a photo over the grid, which stays as it is', async () => {
    const { root } = await show();
    const image = root.querySelector('.photo-tile img');
    await open(root, 0);
    const shown = viewer(root)!;
    expect(shown.querySelector('h2')?.textContent).toBe('Pet');
    expect(texts(shown, '.viewer-line')).toEqual(['Today, 11:00, accuracy 86%']);
    const picture = shown.querySelector('.viewer-picture img')!;
    expect(picture.getAttribute('src')).toBe(pet.url);
    expect(picture.getAttribute('alt')).toBe('Pet');
    expect(picture.getAttribute('loading')).toBeNull();
    expect(texts(shown, '.viewer-actions button')).toEqual(['Add to favorites', 'Delete']);
    expect(active()).toBe(back(root));
    // The photos of the filter, in the strip and the steps.
    expect(texts(shown, '.viewer-position')).toEqual(['1 of 3']);
    expect(shown.querySelectorAll('.viewer-strip-item')).toHaveLength(3);
    // Not hidden: its pictures and its scroll stay.
    expect(grid(root).hidden).toBe(false);
    expect(root.querySelector('.photo-tile img')).toBe(image);
    expect(logged()).toContain('roborock-dashboard-card: viewer: opened from photos, 3 items');
  });

  it('leaves out an accuracy the robot did not report', async () => {
    const { root } = await show();
    await open(root, 2);
    expect(texts(viewer(root)!, '.viewer-line')).toEqual(['Yesterday, 09:00']);
  });

  it('steps through the photos of the filter, and closing focuses the tile of the photo shown last', async () => {
    const { root } = await show();
    await open(root, 0);
    await settle(() => named(root, 'Next photo').click());
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(texts(root, '.viewer-position')).toEqual(['2 of 3']);
    // The browser gave the focus back to the tile that opened it; it moves on.
    tiles(root)[0].focus();
    await settle(() => back(root)!.click());
    expect(viewer(root)).toBeNull();
    expect(active()).toBe(tiles(root)[1]);
    expect(logged()).toContain('roborock-dashboard-card: viewer closed; focus to a tile');
  });

  it('keeps a photo whose star was removed in Favorites counted until a step from it', async () => {
    const list = [1, 2, 3].map((n) => photo(n, { starred: true }));
    const { root, update } = await show(payload(list));
    await settle(() => filter(root, 'Favorites').click());
    await open(root, 1);
    await update(payload([list[0], { ...list[1], starred: false }, list[2]]));
    expect(texts(root, '.viewer-position')).toEqual(['2 of 3']);
    expect(button(root, 'Add to favorites')).toBeDefined();
    await settle(() => named(root, 'Next photo').click());
    expect(texts(root, '.viewer-position')).toEqual(['2 of 2']);
  });

  it('gives the focus to the next tile when the photo shown left Favorites with its star', async () => {
    const list = [1, 2, 3].map((n) => photo(n, { starred: true }));
    const { root, update } = await show(payload(list));
    await settle(() => filter(root, 'Favorites').click());
    await open(root, 1);
    await update(payload([list[0], { ...list[1], starred: false }, list[2]]));
    await settle(() => back(root)!.click());
    expect(viewer(root)).toBeNull();
    // Its tile went: the next one of the grid as it was with it, not the first.
    expect(tiles(root)).toHaveLength(2);
    expect(active()).toBe(tiles(root)[1]);
  });

  it('adds no photo that comes while it is open, and drops one that leaves', async () => {
    const { root, update } = await show(payload([photo(1), photo(2), photo(3)]));
    await open(root, 0);
    await update(payload([photo(0), photo(1), photo(3)]));
    expect(texts(root, '.viewer-position')).toEqual(['1 of 2']);
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Obstacle');
  });

  it('opens a photo chosen before the viewer told that the last one closed', async () => {
    const { root } = await show();
    await open(root, 0);
    await settle(() => {
      root.querySelector('dialog')!.close();
      tiles(root)[1].click();
    });
    await settle();
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
  });

  it('goes back to the tile of the photo', async () => {
    const { root } = await show();
    await open(root, 1);
    await settle(() => back(root)!.click());
    expect(viewer(root)).toBeNull();
    expect(grid(root).hidden).toBe(false);
    expect(active()).toBe(tiles(root)[1]);
  });

  it('stays open when its photo leaves the filter, and closes when it leaves the list', async () => {
    const { root, update } = await show();
    await settle(() => filter(root, 'Favorites').click());
    await open(root, 0);
    expect(viewer(root)?.querySelector('h2')?.textContent).toBe('Plastic bag');
    await update(payload([pet, { ...bag, starred: false }, plain]));
    expect(viewer(root)?.querySelector('h2')?.textContent).toBe('Plastic bag');
    expect(button(root, 'Add to favorites')).toBeDefined();
    await update(payload([pet, plain]));
    await settle();
    expect(viewer(root)).toBeNull();
    // Nothing is left in the filter: the focus goes to its first button.
    expect(active()).toBe(filter(root, 'All'));
    expect(logged()).toContain(GONE);
  });

  it('says that a photo deleted elsewhere left, also after a delete here was refused', async () => {
    const deletePhoto = vi.fn(() => Promise.resolve('unavailable'));
    const { root, update } = await show(ready(fixture), { deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(viewer(root)).not.toBeNull();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    await update(payload([bag, plain]));
    await settle();
    expect(viewer(root)).toBeNull();
    expect(logged()).toContain(GONE);
    expect(logged().join('\n')).not.toContain('the deleted photo');
    // The refusal went with the photo it was about.
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the next photo when the list drops the one deleted here, and its refusal over the grid once closed', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root, update } = await show(ready(fixture), { deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await update(payload([bag, plain]));
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(texts(root, '.viewer-position')).toEqual(['1 of 2']);
    await settle(() => answer('unavailable'));
    // Not that of the photo shown.
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await settle(() => back(root)!.click());
    expect(root.querySelector('.photo-notices [role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    await open(root, 0);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows a refusal that comes after Back over the grid, until the filter changes', async () => {
    let answer!: (code: string | null) => void;
    const starPhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root } = await show(ready(fixture), { starPhoto });
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    await settle(() => back(root)!.click());
    await settle(() => answer('unavailable'));
    expect(root.querySelector('.photo-notices [role="alert"]')?.textContent).toBe(
      refusalOf('Pet', pet),
    );
    await settle(() => filter(root, 'Pet').click());
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('goes back to the photo’s own tile while its delete is on its way', async () => {
    const deletePhoto = vi.fn(() => new Promise<string | null>(() => {}));
    const { root } = await show(ready(fixture), { deletePhoto });
    await open(root, 1);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => back(root)!.click());
    expect(active()).toBe(tiles(root)[1]);
    expect(tiles(root)[1].dataset.photo).toBe(bag.uid);
  });

  it('moves the focus on, without scrolling, when a photo left with Back goes after its delete', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const { root, update } = await show(ready(fixture), { deletePhoto });
    await open(root, 1);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => back(root)!.click());
    expect(active()).toBe(tiles(root)[1]);
    // The next tile is lower than the deleted one was: it is not scrolled to its place.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return { top: this.dataset.photo ? 300 : 0, height: 0 } as DOMRect;
    });
    // Home Assistant tells the list without it before it answers.
    await update(payload([pet, plain]));
    expect(active()).toBe(tiles(root)[1]);
    expect(tiles(root)[1].dataset.photo).toBe(plain.uid);
    expect(scrollBy).not.toHaveBeenCalled();
    expect(logged()).toContain(LEFT);
    await settle(() => answer(null));
    expect(logged().filter((line) => line === LEFT)).toHaveLength(1);
  });

  it('moves the focus on when a photo left with Back leaves the filter after its star', async () => {
    let answer!: (code: string | null) => void;
    const starPhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const list = [1, 2, 3].map((n) => photo(n, { starred: true }));
    const { root, update } = await show(payload(list), { starPhoto });
    await settle(() => filter(root, 'Favorites').click());
    await open(root, 1);
    await settle(() => button(root, 'Remove from favorites')!.click());
    await settle(() => back(root)!.click());
    await update(payload([list[0], { ...list[1], starred: false }, list[2]]));
    expect(active()).toBe(tiles(root)[1]);
    expect(tiles(root)[1].dataset.photo).toBe(list[2].uid);
    await settle(() => answer(null));
  });

  it('moves the focus to the filters when the last photo left with Back goes', async () => {
    const deletePhoto = vi.fn(() => new Promise<string | null>(() => {}));
    const { root, update } = await show(payload([pet]), { deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => back(root)!.click());
    await update(payload([]));
    expect(active()).toBe(filter(root, 'All'));
  });

  it('forgets a photo left with Back once its change is answered, or another opens', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root, update } = await show(ready(fixture), { deletePhoto });
    const leaveDeleting = async (index: number) => {
      await open(root, index);
      await settle(() => button(root, 'Delete')!.click());
      await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
      await settle(() => back(root)!.click());
    };
    await leaveDeleting(0);
    await settle(() => answer('unavailable'));
    // Deleted elsewhere later: not this card's doing.
    await update(payload([bag, plain]));
    await leaveDeleting(0);
    // A list that fails says nothing of the photo.
    await update({ status: 'error', code: 'unavailable' });
    await update(payload([bag, plain]));
    await open(root, 1);
    await update(payload([plain]));
    // A filter the user chose takes it out of view, which is not the change.
    await update(payload([pet, plain]));
    await leaveDeleting(0);
    await settle(() => filter(root, 'Other').click());
    expect(logged()).not.toContain(LEFT);
  });

  it('keeps the buttons blocked for a photo opened again while its change is on its way', async () => {
    let answer!: (code: string | null) => void;
    const starPhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root } = await show(ready(fixture), { starPhoto });
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    await settle(() => back(root)!.click());
    await open(root, 0);
    expect(button(root, 'Add to favorites')!.getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 'Delete')!.getAttribute('aria-disabled')).toBe('true');
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(starPhoto).toHaveBeenCalledTimes(1);
    // Another photo is free meanwhile.
    await settle(() => back(root)!.click());
    await open(root, 1);
    expect(button(root, 'Delete')!.getAttribute('aria-disabled')).toBeNull();
    await settle(() => back(root)!.click());
    await settle(() => answer(null));
    await open(root, 0);
    expect(button(root, 'Add to favorites')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('does not show over the photos a refusal the viewer already showed, also after a step', async () => {
    const starPhoto = vi.fn(() => Promise.resolve('unavailable'));
    const { root } = await show(ready(fixture), { starPhoto });
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    await settle(() => named(root, 'Next photo').click());
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await settle(() => back(root)!.click());
    expect(root.querySelector('[role="alert"]')).toBeNull();
    // Opened again, it is clean too.
    await open(root, 0);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows a refusal for another photo over the list once the open one closes', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const starPhoto = vi.fn(() => Promise.resolve('unavailable'));
    const { root } = await show(ready(fixture), { deletePhoto, starPhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => back(root)!.click());
    await open(root, 2);
    await settle(() => button(root, 'Add to favorites')!.click());
    // The first photo's refusal comes while the second one shows its own.
    await settle(() => answer('busy'));
    expect(texts(root, '[role="alert"]')).toEqual(['The change could not be saved. Try again.']);
    await settle(() => back(root)!.click());
    expect(texts(root, '[role="alert"]')).toEqual([refusalOf('Pet', pet)]);
  });

  it('shows every refusal over the list, each named by its photo', async () => {
    const answers = new Map<string, (code: string | null) => void>();
    const starPhoto = vi.fn(
      (uid: string) => new Promise<string | null>((resolve) => answers.set(uid, resolve)),
    );
    const { root } = await show(ready(fixture), { starPhoto });
    for (const index of [0, 2]) {
      await open(root, index);
      await settle(() => button(root, 'Add to favorites')!.click());
      await settle(() => back(root)!.click());
    }
    await settle(() => answers.get(pet.uid)!('busy'));
    await settle(() => answers.get(plain.uid)!('unavailable'));
    expect(texts(root, '.photo-notices [role="alert"]')).toEqual([
      refusalOf('Pet', pet),
      refusalOf('Obstacle', plain),
    ]);
  });

  it('says over the list who may delete, when that refused a delete left on its way', async () => {
    let answer: (code: string) => void = () => {};
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root } = await show(ready(fixture), { deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => back(root)!.click());
    await settle(() => answer('admins_only'));
    expect(texts(root, '.photo-notices [role="alert"]')).toEqual(['Only a Home Assistant administrator can delete photos.']);
  });

  it('says it once for several photos, beside a refusal for another reason', async () => {
    const answers = new Map<string, (code: string | null) => void>();
    const starPhoto = vi.fn(
      (uid: string) => new Promise<string | null>((resolve) => answers.set(uid, resolve)),
    );
    const { root } = await show(ready(fixture), { starPhoto });
    for (const index of [0, 1, 2]) {
      await open(root, index);
      await settle(() => (button(root, 'Add to favorites') ?? button(root, 'Remove from favorites'))!.click());
      await settle(() => back(root)!.click());
    }
    const [first, second, third] = [...answers.values()];
    await settle(() => first('admins_only'));
    await settle(() => second('busy'));
    await settle(() => third('admins_only'));
    const said = texts(root, '.photo-notices [role="alert"]');
    expect(said).toHaveLength(2);
    expect(said.filter((text) => text === 'Only a Home Assistant administrator can delete photos.')).toHaveLength(1);
  });

  it.each([PHONE, THREE])('dims Delete for a user who may not, over the grid and beside it (%o)', async (layout) => {
    const live = { status: 'ready', data: { ...liveIdle, can_delete_photos: false } } as unknown as DashboardData['live'];
    const { root } = await show(ready(fixture), { live }, 'pl', layout);
    if (!layout.full) {
      await open(root, 0);
    }
    expect(texts(root, '.viewer-denied')).toEqual(['Zdjęcia może usuwać tylko administrator Home Assistanta.']);
    expect(button(root, 'Usuń')!.ariaDisabled).toBe('true');
  });

  it('keeps a change on its way and its refusal while another tab is open', async () => {
    let answer!: (code: string | null) => void;
    const starPhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root, update, leave } = await show(ready(fixture), { starPhoto });
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    await leave();
    await update(ready(fixture));
    await open(root, 0);
    expect(button(root, 'Add to favorites')!.getAttribute('aria-disabled')).toBe('true');
    await settle(() => back(root)!.click());
    await leave();
    await settle(() => answer('unavailable'));
    await update(ready(fixture));
    expect(texts(root, '.photo-notices [role="alert"]')).toEqual([
      refusalOf('Pet', pet),
    ]);
  });

  it('keeps the delete mark of an open photo when another photo’s delete is refused', async () => {
    const answers: ((code: string | null) => void)[] = [];
    const deletePhoto = vi.fn(
      () => new Promise<string | null>((resolve) => answers.push(resolve)),
    );
    const { root, update } = await show(ready(fixture), { deletePhoto });
    const remove = async () => {
      await settle(() => button(root, 'Delete')!.click());
      await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    };
    await open(root, 0);
    await remove();
    await settle(() => back(root)!.click());
    await open(root, 1);
    await remove();
    // The first photo's refusal comes while the second one's delete is on its way.
    await settle(() => answers[0]('unavailable'));
    expect(viewer(root)?.querySelector('[role="alert"]')).toBeNull();
    await update(payload([pet, plain]));
    expect(logged()).toContain(
      'roborock-dashboard-card: the deleted photo is no longer listed; the next one shown',
    );
    expect(logged()).not.toContain(GONE);
  });

  it('takes the answer to a delete calmly when the list without the photo came first', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root, update } = await show(ready(fixture), { deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await update(payload([bag, plain]));
    // The user's own delete, which Home Assistant tells before it answers.
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(active()).toBe(named(root, 'Close'));
    expect(logged()).toContain(
      'roborock-dashboard-card: the deleted photo is no longer listed; the next one shown',
    );
    expect(logged()).not.toContain(GONE);
    await settle(() => answer(null));
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(texts(root, '.viewer-position')).toEqual(['1 of 2']);
  });

  it('closes after deleting its last photo, the focus on the first filter', async () => {
    const { root, update } = await show(payload([pet]));
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle();
    expect(viewer(root)).toBeNull();
    expect(active()).toBe(filter(root, 'All'));
    await update(payload([]));
    expect(logged()).toContain(
      'roborock-dashboard-card: the deleted photo is no longer listed; back to the photos',
    );
  });

  it('gives the focus to the next tile, else the one before, when the photo is gone', async () => {
    const { root, update } = await show(payload([photo(1), photo(2), photo(3)]));
    await open(root, 1);
    await update(payload([photo(1), photo(3)]));
    await settle();
    expect(active()).toBe(tiles(root)[1]);
    expect(tiles(root)[1].dataset.photo).toBe(photo(3).uid);
    await open(root, 1);
    await update(payload([photo(1)]));
    await settle();
    expect(active()).toBe(tiles(root)[0]);
  });

  it('says that the list cannot be read when it closes the viewer', async () => {
    const { root, update } = await show();
    await open(root, 0);
    await update(ready({ ...fixture, readable: false, photos: [] }));
    await settle();
    expect(viewer(root)).toBeNull();
    expect(logged()).toContain('roborock-dashboard-card: the photo list cannot be read; back to the photos');
    expect(logged()).not.toContain(GONE);
  });

  it('closes when the list cannot be had any more', async () => {
    const { root, update } = await show();
    await open(root, 0);
    await update({ status: 'error', code: 'unavailable' });
    await settle();
    expect(viewer(root)).toBeNull();
    expect(logged()).toContain('roborock-dashboard-card: the photo list failed; back to the photos');
    // Neither a tile nor a filter is left to take the focus.
    expect(logged()).toContain('roborock-dashboard-card: viewer closed; focus to nothing');
    expect(logged()).not.toContain(GONE);
    await update(ready(fixture));
    expect(viewer(root)).toBeNull();
    expect(grid(root).hidden).toBe(false);
  });
});

/** The question is a group named by its text, which a screen reader says on entering. */
function expectAnnounced(root: ParentNode, text: string) {
  const group = root.querySelector('.viewer-question > [role="group"]')!;
  expect(group.getAttribute('aria-label')).toBe(text);
  expect(group.querySelector('p')!.textContent).toBe(text);
  expect(group.contains(active())).toBe(true);
}

describe('star and delete', () => {
  it('takes no second change while one is on its way', async () => {
    let answer!: (code: string | null) => void;
    const starPhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const deletePhoto = vi.fn(() => Promise.resolve(null));
    const { root } = await show(ready(fixture), { starPhoto, deletePhoto });
    await open(root, 0);
    const star = button(root, 'Add to favorites')!;
    const remove = button(root, 'Delete')!;
    await settle(() => star.click());
    expect(star.getAttribute('aria-disabled')).toBe('true');
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    // A double click would take back what the first one did.
    await settle(() => star.click());
    await settle(() => remove.click());
    expect(starPhoto).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(
      logged().filter(
        (line) => line === 'roborock-dashboard-card: a photo change is on its way; click ignored',
      ),
    ).toHaveLength(2);
    await settle(() => answer(null));
    expect(star.getAttribute('aria-disabled')).toBeNull();
    expect(remove.getAttribute('aria-disabled')).toBeNull();
    await settle(() => star.click());
    expect(starPhoto).toHaveBeenCalledTimes(2);
  });

  it('blocks the buttons while a delete is on its way, and frees them when it is refused', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const starPhoto = vi.fn(() => Promise.resolve(null));
    const { root } = await show(ready(fixture), { starPhoto, deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await settle(() => button(root, 'Add to favorites')!.click());
    await settle(() => button(root, 'Delete')!.click());
    expect(starPhoto).not.toHaveBeenCalled();
    expect(root.querySelector('.viewer-question')).toBeNull();
    await settle(() => answer('unavailable'));
    expect(button(root, 'Delete')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('stars and unstars a photo', async () => {
    const card = changes();
    const { root, update } = await show(ready(fixture), card);
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(card.starPhoto).toHaveBeenCalledWith(pet.uid, true);
    // The list tells what is saved.
    await update(payload([{ ...pet, starred: true }, bag, plain]));
    expect(button(root, 'Add to favorites')).toBeUndefined();
    // A new photo loses its star without a question.
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(card.starPhoto).toHaveBeenLastCalledWith(pet.uid, false);
    expect(root.textContent).not.toContain('Outside favorites');
  });

  it('asks before removing the star of a photo older than the keeping time', async () => {
    const card = changes();
    const old = photo(8 * 24, { starred: true });
    const { root } = await show(payload([pet, old], { keep_days: 7 }), card);
    await open(root, 1);
    const star = button(root, 'Remove from favorites')!;
    await settle(() => star.click());
    expect(card.starPhoto).not.toHaveBeenCalled();
    expect(root.querySelector('.viewer-question p')?.textContent).toBe(
      'Outside favorites, this photo will be deleted. Remove it from favorites?',
    );
    expect(texts(root, '.viewer-question button')).toEqual(['Remove from favorites', 'Cancel']);
    expect(active()).toBe(button(root, 'Cancel'));
    expectAnnounced(root, 'Outside favorites, this photo will be deleted. Remove it from favorites?');
    await settle(() => button(root, 'Cancel')!.click());
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(card.starPhoto).not.toHaveBeenCalled();
    expect(active()).toBe(button(root, 'Remove from favorites'));
    await settle(() => button(root, 'Remove from favorites')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(card.starPhoto).toHaveBeenCalledWith(old.uid, false);
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(active()).toBe(button(root, 'Remove from favorites'));
  });

  it('does not ask for a photo with more than a day of the keeping time left', async () => {
    const card = changes();
    const recent = { ...photo(0, { starred: true }), seen: Date.now() / 1000 - 6 * DAY + 60 };
    const { root } = await show(payload([recent], { keep_days: 7 }), card);
    await open(root, 0);
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(card.starPhoto).toHaveBeenCalledWith(recent.uid, false);
  });

  it('asks for a photo that the keeping time lets go within a day', async () => {
    // So that a browser clock a little behind cannot skip the question.
    const card = changes();
    const recent = { ...photo(0, { starred: true }), seen: Date.now() / 1000 - 6 * DAY - 60 };
    const { root } = await show(payload([recent], { keep_days: 7 }), card);
    await open(root, 0);
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(card.starPhoto).not.toHaveBeenCalled();
    expect(root.querySelector('.viewer-question')).not.toBeNull();
  });

  it('asks when as many newer unstarred photos are kept as may be', async () => {
    const card = changes();
    const starred = photo(3, { starred: true });
    const list = [photo(1), photo(2, { starred: true }), starred, photo(4)];
    const { root } = await show(payload(list, { max_unstarred: 2 }), card);
    await open(root, 2);
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(card.starPhoto).toHaveBeenCalledTimes(1);
    const { root: other } = await show(
      payload([photo(0), ...list], { max_unstarred: 2 }),
      card,
    );
    await open(other, 3);
    await settle(() => button(other, 'Remove from favorites')!.click());
    expect(other.querySelector('.viewer-question')).not.toBeNull();
    expect(card.starPhoto).toHaveBeenCalledTimes(1);
  });

  it('counts the photos listed before as newer, also those seen at the same time', async () => {
    // The list is in the order the cleanup keeps them.
    const card = changes();
    const tie = photo(1, { uid: 'b'.repeat(20), starred: true });
    const { root } = await show(payload([photo(1), tie], { max_unstarred: 1 }), card);
    await open(root, 1);
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(root.querySelector('.viewer-question')).not.toBeNull();
    expect(card.starPhoto).not.toHaveBeenCalled();
  });

  it('does not count a photo listed after it as newer, also one seen at the same time', async () => {
    const card = changes();
    const tie = photo(1, { uid: 'b'.repeat(20), starred: true });
    const { root } = await show(payload([tie, photo(1)], { max_unstarred: 1 }), card);
    await open(root, 0);
    await settle(() => button(root, 'Remove from favorites')!.click());
    expect(root.querySelector('.viewer-question')).toBeNull();
    expect(card.starPhoto).toHaveBeenCalledWith(tie.uid, false);
  });

  it('asks before it deletes, then shows the next photo', async () => {
    const card = changes();
    const { root } = await show(ready(fixture), card);
    await open(root, 1);
    await settle(() => button(root, 'Delete')!.click());
    expect(root.querySelector('.viewer-question p')?.textContent).toBe('Delete this photo?');
    expect(texts(root, '.viewer-question button')).toEqual(['Delete', 'Cancel']);
    expect(active()).toBe(button(root, 'Cancel'));
    expectAnnounced(root, 'Delete this photo?');
    await settle(() => button(root, 'Cancel')!.click());
    expect(card.deletePhoto).not.toHaveBeenCalled();
    expect(active()?.textContent).toBe('Delete');
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(card.deletePhoto).toHaveBeenCalledWith(bag.uid);
    // The next photo is shown at once, the focus on Close; the list that lacks it comes later.
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Obstacle');
    expect(texts(root, '.viewer-position')).toEqual(['2 of 2']);
    expect(active()).toBe(named(root, 'Close'));
    // Answered, it left the grid too, also before the list without it comes.
    expect(tiles(root).map((tile) => tile.dataset.photo)).toEqual([pet.uid, plain.uid]);
    await settle(() => back(root)!.click());
    expect(active()).toBe(tiles(root)[1]);
  });

  it('says that a photo was already deleted when it was not found, and stays usable', async () => {
    // Only while the vacuum is not loaded: a photo deleted elsewhere closes first.
    const card = changes('not_found');
    const { root } = await show(ready(fixture), card);
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('This photo was already deleted.');
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(viewer(root)).not.toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('This photo was already deleted.');
    expect(logged().join('\n')).not.toContain('taken as done');
  });

  it('frees the buttons when sending a change fails in the card', async () => {
    const starPhoto = vi.fn(() => Promise.reject(new Error('boom')));
    const deletePhoto = vi.fn(() => Promise.reject(new Error('boom')));
    const { root, update } = await show(ready(fixture), { starPhoto, deletePhoto });
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(button(root, 'Add to favorites')!.getAttribute('aria-disabled')).toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(button(root, 'Delete')!.getAttribute('aria-disabled')).toBeNull();
    expect(viewer(root)).not.toBeNull();
    expect(logged()).toContain(
      'roborock-dashboard-card: a photo change failed without an answer',
    );
    // The delete mark went with it: a later removal is someone else's.
    await update(payload([bag, plain]));
    expect(logged()).toContain(GONE);
    expect(logged().join('\n')).not.toContain('the deleted photo');
  });

  it('says that a change could not be saved, and keeps what is shown', async () => {
    const card = changes('unavailable');
    const { root } = await show(ready(fixture), card);
    await open(root, 0);
    await settle(() => button(root, 'Add to favorites')!.click());
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    expect(button(root, 'Add to favorites')).toBeDefined();
    await settle(() => button(root, 'Delete')!.click());
    // The next action clears it.
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(viewer(root)).not.toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    expect(active()?.textContent).toBe('Delete');
    // Back leaves a refusal that was shown with the photo.
    await settle(() => back(root)!.click());
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('logs no photo in what it says', async () => {
    const { root } = await show(ready(fixture), changes('not_found'));
    await open(root, 0);
    await settle(() => button(root, 'Delete')!.click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    const said = JSON.stringify(debug.mock.calls);
    for (const one of fixture.photos) {
      expect(said).not.toContain(one.uid);
    }
    expect(said).not.toContain('authSig');
  });
});

describe('photos that do not load', () => {
  const NEW = 'roborock-dashboard-card: a photo did not load: asking for new links';
  const AGAIN = 'roborock-dashboard-card: a photo did not load: already asked for this list';
  const STOP =
    'roborock-dashboard-card: a photo did not load: the new links failed too, not asking again';

  /** The card with its real panels and the Photos tab open. */
  async function card() {
    const fake = fakeConnection();
    const root = await mount(
      <Shell
        hass={fakeHass({ connection: fake.connection })}
        entityId={VACUUM}
        name="Robot"
        state="docked"
        stateText="Docked"
        panels={PANELS}
        t={t}
      />,
    );
    await settle(() => fake.latest('live').send({ ...liveIdle, has_photos_tab: true }));
    await settle(() => button(root, 'Photos')!.click());
    const subscriptions = () =>
      fake.subscriptions.filter((s) => s.message.type === 'roborock_dashboard/subscribe_photos');
    /** Sends a list whose links are those of the `round`-th subscription. */
    const send = (round: number, photos: Photo[] = fixture.photos) =>
      settle(() =>
        fake
          .latest('photos')
          .send({ ...fixture, photos: photos.map((one) => ({ ...one, url: `${one.url}&r=${round}` })) }),
      );
    const fail = (index: number) =>
      settle(() => {
        root.querySelectorAll('.photo-tile img')[index].dispatchEvent(new Event('error'));
      });
    return { root, fake, subscriptions, send, fail };
  }

  const said = () => logged().filter((line) => line.includes('a photo did not load'));

  it('leaves an empty frame and subscribes anew, once for a list', async () => {
    const { root, subscriptions, send, fail } = await card();
    await send(1);
    expect(subscriptions()).toHaveLength(1);
    await fail(1);
    expect(subscriptions()).toHaveLength(2);
    expect(subscriptions()[0].unsubscribe).toHaveBeenCalledTimes(1);
    // An empty frame keeps the place of the picture while new links are asked for.
    expect(tiles(root)[1].querySelector('.photo-frame img')).toBeNull();
    expect(texts(tiles(root)[1], '.photo-frame')).toEqual(['']);
    expect(tiles(root)[1].getAttribute('aria-label')).not.toMatch(/not loaded/);
    // Other pictures of the same list ask nothing more, and say so once.
    await fail(0);
    await fail(0);
    expect(root.querySelectorAll('.photo-tile img')).toHaveLength(0);
    expect(subscriptions()).toHaveLength(2);
    expect(said()).toEqual([NEW, AGAIN]);
    expect(logged()).toContain(
      'roborock-dashboard-card: asking again for roborock_dashboard/subscribe_photos: the panel asked',
    );
    // The new links show the pictures again.
    await send(2);
    expect(root.querySelectorAll('.photo-tile img')).toHaveLength(3);
  });

  it('does not ask again when the new links fail too, but does for a later list', async () => {
    const { root, subscriptions, send, fail } = await card();
    await send(1);
    await fail(0);
    await send(2);
    await fail(0);
    expect(subscriptions()).toHaveLength(2);
    expect(said()).toEqual([NEW, STOP]);
    // Given up: the frame and the name say so.
    expect(texts(tiles(root)[0], '.photo-frame')).toEqual(['The picture could not be loaded']);
    expect(tiles(root)[0].getAttribute('aria-label')).toMatch(/, picture not loaded$/);
    expect(tiles(root)[1].getAttribute('aria-label')).not.toMatch(/not loaded/);
    // A later list of the same subscription, with a photo that fails.
    await send(2, [photo(0), ...fixture.photos]);
    await fail(0);
    expect(subscriptions()).toHaveLength(3);
    expect(said()).toEqual([NEW, STOP, NEW]);
  });

  it('tries the picture again when the new links are the same', async () => {
    // Links signed again within the same second do not change.
    const { root, subscriptions, send, fail } = await card();
    await send(1);
    await fail(0);
    await send(1);
    expect(subscriptions()).toHaveLength(2);
    expect(root.querySelectorAll('.photo-tile img')).toHaveLength(3);
    // A later list with them, as after a star, shows them too.
    await send(1);
    expect(root.querySelectorAll('.photo-tile img')).toHaveLength(3);
    await fail(0);
    expect(said()).toEqual([NEW, NEW]);
    // Its own new links are the same too, and fail again.
    await send(1);
    await fail(0);
    expect(subscriptions()).toHaveLength(3);
    expect(said()).toEqual([NEW, NEW, STOP]);
    expect(texts(tiles(root)[0], '.photo-frame')).toEqual(['The picture could not be loaded']);
    expect(root.querySelectorAll('.photo-tile img')).toHaveLength(2);
  });

  it('asks for new links when the picture of an open photo fails', async () => {
    const { root, subscriptions, send } = await card();
    await send(1);
    await open(root, 0);
    await settle(() => {
      viewer(root)!.querySelector('.viewer-picture img')!.dispatchEvent(new Event('error'));
    });
    expect(subscriptions()).toHaveLength(2);
    // It stays on the photo, an empty frame until the new links come.
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Pet');
    expect(viewer(root)!.querySelector('.viewer-picture img')).toBeNull();
    expect(texts(viewer(root)!, '.viewer-picture .photo-frame')).toEqual(['']);
    await send(2);
    await settle(() => {
      viewer(root)!.querySelector('.viewer-picture img')!.dispatchEvent(new Event('error'));
    });
    expect(texts(viewer(root)!, '.viewer-picture .photo-frame')).toEqual([
      'The picture could not be loaded',
    ]);
  });
});

describe('Photos on the zones', () => {
  const zone = (root: ParentNode, which: 'list' | 'stage' | 'details') =>
    root.querySelector<HTMLElement>(`.zones-photos > .zone-${which}`)!;
  /** The photo shown beside the grid: its title, or null for none. */
  const inline = (root: ParentNode) =>
    zone(root, 'details').querySelector('.media-viewer.inline h2')?.textContent ?? null;
  const ringed = (root: ParentNode) =>
    tiles(root)
      .filter((tile) => tile.getAttribute('aria-current') === 'true')
      .map((tile) => tile.dataset.photo);
  /** A button of the photo beside the grid, by its text. */
  const besides = (root: ParentNode, text: string) => button(zone(root, 'details'), text)!;
  const dialog = (root: ParentNode) => root.querySelector('dialog')!;
  const key = (target: Element, name: string) =>
    settle(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));

  it('stands the filters, the grid and the photo in List, Stage and Details', async () => {
    const { root, resize } = await show(ready(fixture), {}, 'en', THREE);
    expect(zone(root, 'list').querySelector('.photo-filters')).not.toBeNull();
    expect(zone(root, 'stage').querySelectorAll('.photo-tile')).toHaveLength(3);
    // The newest photo of the filter, by itself, its tile ringed.
    expect(inline(root)).toBe('Pet');
    expect(ringed(root)).toEqual([pet.uid]);
    // Each zone named for the time it scrolls.
    expect(['list', 'stage', 'details'].map((which) => zone(root, which as 'list').dataset.scrollName)).toEqual([
      'Show',
      'Photos',
      'Photo',
    ]);
    expect(logged()).toContain('roborock-dashboard-card: photos zones: three columns');
    expect(logged()).toContain(
      'roborock-dashboard-card: photos: the newest photo of the filter shown beside the grid',
    );
    // The side column: no photo beside the grid, and no ring.
    await resize(SIDE);
    expect(zone(root, 'details').childElementCount).toBe(0);
    expect(ringed(root)).toEqual([]);
    expect(logged()).toContain('roborock-dashboard-card: photos zones: side column');
  });

  it('stands the notice alone while the photos load, failed or cannot be read; with none saved the filters stay', async () => {
    for (const photos of [
      { status: 'loading' } as const,
      { status: 'error', code: 'unavailable' } as const,
      payload([pet], { readable: false }),
    ]) {
      const { root } = await show(photos, {}, 'en', THREE);
      expect(root.querySelector('.zones')).toBeNull();
      expect(root.querySelector('.notice')).not.toBeNull();
    }
    const { root } = await show(payload([]), {}, 'en', THREE);
    expect(filterNames(zone(root, 'list'))).toEqual(['All, 0', 'Favorites, 0']);
    expect(zone(root, 'stage').querySelector('[role="status"]')?.textContent).toBe(
      'No photos yet. They appear after a clean in which the vacuum saw an obstacle.',
    );
    expect(inline(root)).toBeNull();
  });

  it('says under the filters why no new photos come, while photos are listed', async () => {
    const line = async (more: Partial<PhotosPayload>) =>
      texts((await show(payload([pet], more), {}, 'en', THREE)).root, '.photo-filters .photo-line');
    expect(await line({ saving: false })).toEqual([
      'Saving is off. Turn on “Save obstacle photos” in the options of the Roborock Dashboard integration.',
    ]);
    expect(await line({ capture_off: true })).toEqual([
      'Obstacle photos are off on the vacuum, so no new ones come.',
    ]);
    expect(texts((await show(payload([pet], { capture_off: true }), {}, 'pl', THREE)).root, '.photo-filters .photo-line')).toEqual([
      'Robot ma wyłączone zdjęcia przeszkód, więc nowych nie będzie.',
    ]);
    expect(await line({})).toEqual([]);
    // With none listed, Stage says why; the line does not say it twice.
    const empty = await show(payload([], { saving: false }), {}, 'en', THREE);
    expect(texts(empty.root, '.photo-line')).toEqual([]);
  });

  it('shows another photo beside the grid on a tap, without moving the focus, and keeps it as newer ones come', async () => {
    const { root, update } = await show(ready(fixture), {}, 'en', THREE);
    tiles(root)[2].focus();
    await settle(() => tiles(root)[2].click());
    expect(inline(root)).toBe('Obstacle');
    expect(ringed(root)).toEqual([plain.uid]);
    expect(dialog(root).open).toBe(false);
    expect(active()).toBe(tiles(root)[2]);
    await update(payload([photo(-1), pet, bag, plain]));
    expect(inline(root)).toBe('Obstacle');
    // Another filter shows its newest.
    await settle(() => filter(root, 'Favorites').click());
    expect(inline(root)).toBe('Plastic bag');
  });

  it('opens the photo over the card on a tap below three columns', async () => {
    const { root } = await show(ready(fixture), {}, 'en', SIDE);
    await open(root, 1);
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(inline(root)).toBeNull();
  });

  it('steps beside the grid with the arrow keys only from inside Details', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await key(tiles(root)[0], 'ArrowRight');
    expect(inline(root)).toBe('Pet');
    await key(besides(root, 'Delete'), 'ArrowRight');
    expect(inline(root)).toBe('Plastic bag');
    expect(ringed(root)).toEqual([bag.uid]);
    await key(besides(root, 'Delete'), 'ArrowLeft');
    expect(inline(root)).toBe('Pet');
  });

  it('hides the photo below three columns, drops its question and gives its tile the focus', async () => {
    const { root, resize } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => tiles(root)[1].click());
    await settle(() => besides(root, 'Delete').click());
    expect(active()).toBe(besides(root, 'Cancel'));
    await resize(SIDE);
    expect(inline(root)).toBeNull();
    expect(dialog(root).open).toBe(false);
    expect(active()).toBe(tiles(root)[1]);
    expect(logged()).toContain('roborock-dashboard-card: photos: the inline photo hides below three columns');
    // Wider again: the same photo, without its question, and the focus stays.
    await resize(THREE);
    expect(inline(root)).toBe('Plastic bag');
    expect(zone(root, 'details').querySelector('.viewer-question')).toBeNull();
    expect(active()).toBe(tiles(root)[1]);
  });

  it('keeps a focus elsewhere when the photo hides below three columns', async () => {
    const { root, resize } = await show(ready(fixture), {}, 'en', THREE);
    filter(root, 'Favorites').focus();
    await resize(SIDE);
    expect(active()).toBe(filter(root, 'Favorites'));
  });

  it('shows the next photo after a delete beside the grid and focuses its tile; the last of Favorites leaves Details empty', async () => {
    const card = changes();
    const { root } = await show(ready(fixture), card, 'en', THREE);
    await settle(() => besides(root, 'Delete').click());
    await settle(() => zone(root, 'details').querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(card.deletePhoto).toHaveBeenCalledWith(pet.uid);
    expect(inline(root)).toBe('Plastic bag');
    expect(active()).toBe(tiles(root)[0]);
    expect(tiles(root)[0].dataset.photo).toBe(bag.uid);
    expect(logged()).toContain(
      'roborock-dashboard-card: photos: the photo shown beside the grid left; another one shown',
    );
    // The one starred photo, deleted in Favorites.
    await settle(() => filter(root, 'Favorites').click());
    expect(inline(root)).toBe('Plastic bag');
    await settle(() => besides(root, 'Delete').click());
    await settle(() => zone(root, 'details').querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    expect(inline(root)).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toBe('No photos in this filter.');
    expect(active()).toBe(filter(root, 'All'));
    expect(logged()).toContain('roborock-dashboard-card: photos: the photo shown beside the grid left; none left');
  });

  it('shows the next photo of the filter after a delete beside the grid, not the newest, else the one before', async () => {
    const card = changes();
    const { root } = await show(ready(fixture), card, 'en', THREE);
    const remove = async () => {
      await settle(() => besides(root, 'Delete').click());
      await settle(() => zone(root, 'details').querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    };
    await settle(() => tiles(root)[1].click());
    await remove();
    expect(inline(root)).toBe('Obstacle');
    // The last one: the one before it.
    await remove();
    expect(inline(root)).toBe('Pet');
  });

  it('shows the newest of All when the last photo of a kind is deleted beside the grid, its tile focused', async () => {
    let answer!: (code: string | null) => void;
    const deletePhoto = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    const { root, update } = await show(ready(fixture), { deletePhoto }, 'en', THREE);
    await settle(() => filter(root, 'Pet').click());
    await settle(() => besides(root, 'Delete').click());
    await settle(() => zone(root, 'details').querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    // Home Assistant tells the list without it before it answers.
    await update(payload([bag, plain]));
    await settle();
    expect(filter(root, 'All').getAttribute('aria-pressed')).toBe('true');
    expect(inline(root)).toBe('Plastic bag');
    expect(active()).toBe(tiles(root)[0]);
    await settle(() => answer(null));
    expect(inline(root)).toBe('Plastic bag');
  });

  it('shows the next photo of All in the overlay when the last of a kind is deleted there, or closes when none is left', async () => {
    const card = changes();
    const { root, update } = await show(ready(fixture), card, 'en', SIDE);
    await settle(() => filter(root, 'Pet').click());
    await open(root, 0);
    await settle(() => button(dialog(root), 'Delete')!.click());
    await settle(() => dialog(root).querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await update(payload([bag, plain]));
    await settle();
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(texts(root, '.viewer-position')).toEqual(['1 of 2']);
    expect(filter(root, 'All').getAttribute('aria-pressed')).toBe('true');
    // The only photo, of its own kind.
    const last = await show(payload([pet]), changes(), 'en', SIDE);
    await settle(() => filter(last.root, 'Pet').click());
    await open(last.root, 0);
    await settle(() => button(dialog(last.root), 'Delete')!.click());
    await settle(() => dialog(last.root).querySelector<HTMLButtonElement>('.viewer-question .danger')!.click());
    await last.update(payload([]));
    await settle();
    expect(viewer(last.root)).toBeNull();
    expect(active()).toBe(filter(last.root, 'All'));
  });

  it('leaves the last photo of Open full view selected and gives the focus back to Open full view', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => named(root, 'Open full view').click());
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Pet');
    await settle(() => named(dialog(root), 'Next photo').click());
    // One selection: the photo beside the grid follows under it.
    expect(inline(root)).toBe('Plastic bag');
    await settle(() => dialog(root).close());
    expect(viewer(root)).toBeNull();
    expect(inline(root)).toBe('Plastic bag');
    expect(ringed(root)).toEqual([bag.uid]);
    expect(active()).toBe(named(root, 'Open full view'));
    expect(logged()).toContain('roborock-dashboard-card: viewer closed; focus to Open full view');
  });

  it('keeps the overlay of Open full view open when the card narrows, and closing it focuses the tile', async () => {
    const { root, resize } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => named(root, 'Open full view').click());
    await resize(SIDE);
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Pet');
    expect(inline(root)).toBeNull();
    await settle(() => dialog(root).close());
    expect(active()).toBe(tiles(root)[0]);
  });

  it('keeps an overlay opened by a tap when the card widens, and shows its photo beside the grid without the focus', async () => {
    const { root, resize } = await show(ready(fixture), {}, 'en', SIDE);
    await open(root, 1);
    const focused = active();
    await resize(THREE);
    expect(viewer(root)!.querySelector('h2')!.textContent).toBe('Plastic bag');
    expect(inline(root)).toBe('Plastic bag');
    expect(active()).toBe(focused);
    await settle(() => dialog(root).close());
    expect(active()).toBe(tiles(root)[1]);
  });

  it('shows a refusal of the photo beside the grid there, not over the grid, and takes it away with another photo', async () => {
    const card = changes('unavailable');
    const { root } = await show(ready(fixture), card, 'en', THREE);
    await settle(() => besides(root, 'Add to favorites').click());
    expect(zone(root, 'details').querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    expect(root.querySelector('.photo-notices')).toBeNull();
    await settle(() => tiles(root)[1].click());
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks for new links when the picture beside the grid fails, and keeps its frame', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() =>
      zone(root, 'details').querySelector('.viewer-picture img')!.dispatchEvent(new Event('error')),
    );
    expect(logged()).toContain('roborock-dashboard-card: a photo did not load: asking for new links');
    expect(zone(root, 'details').querySelector('.viewer-picture img')).toBeNull();
    expect(inline(root)).toBe('Pet');
  });

  it('keeps a refusal of the overlay of Open full view after a step away and back, as below three columns', async () => {
    const card = changes('unavailable');
    const { root } = await show(ready(fixture), card, 'en', THREE);
    await settle(() => named(root, 'Open full view').click());
    await settle(() => button(dialog(root), 'Add to favorites')!.click());
    expect(dialog(root).querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    await settle(() => named(dialog(root), 'Next photo').click());
    await settle(() => named(dialog(root), 'Previous photo').click());
    expect(dialog(root).querySelector('[role="alert"]')?.textContent).toBe(
      'The change could not be saved. Try again.',
    );
    // Closed, it goes with the overlay, and not over the grid.
    await settle(() => dialog(root).close());
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('drops a question beside the grid when a tap shows another photo, so that coming back asks nothing', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => besides(root, 'Delete').click());
    expect(active()).toBe(besides(root, 'Cancel'));
    tiles(root)[1].focus();
    await settle(() => tiles(root)[1].click());
    tiles(root)[0].focus();
    await settle(() => tiles(root)[0].click());
    expect(inline(root)).toBe('Pet');
    expect(zone(root, 'details').querySelector('.viewer-question')).toBeNull();
    expect(active()).toBe(tiles(root)[0]);
  });

  it('drops a question beside the grid when a filter shows another photo, so that coming back asks nothing', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => besides(root, 'Delete').click());
    filter(root, 'Favorites').focus();
    await settle(() => filter(root, 'Favorites').click());
    expect(inline(root)).toBe('Plastic bag');
    filter(root, 'All').focus();
    await settle(() => filter(root, 'All').click());
    expect(inline(root)).toBe('Pet');
    expect(zone(root, 'details').querySelector('.viewer-question')).toBeNull();
    expect(active()).toBe(filter(root, 'All'));
  });

  it('shows the newest photo of another filter, not the one chosen before that it holds too', async () => {
    const list = [photo(1, { starred: true }), photo(2, { starred: true }), photo(3, { starred: true }), photo(4)];
    const { root } = await show(payload(list), {}, 'en', THREE);
    await settle(() => tiles(root)[2].click());
    expect(ringed(root)).toEqual([list[2].uid]);
    await settle(() => filter(root, 'Favorites').click());
    expect(ringed(root)).toEqual([list[0].uid]);
  });

  it('after Open full view, a star removed in Favorites gives the ring, the photo and the focus to the next photo', async () => {
    const list = [photo(1, { starred: true }), photo(2, { starred: true }), photo(3, { starred: true })];
    const { root, update } = await show(payload(list), changes(), 'en', THREE);
    /** The photo beside the grid, by the link of its picture. */
    const picture = () => zone(root, 'details').querySelector('.viewer-picture img')?.getAttribute('src') ?? null;
    await settle(() => filter(root, 'Favorites').click());
    await settle(() => tiles(root)[1].click());
    await settle(() => named(root, 'Open full view').click());
    await settle(() => button(dialog(root), 'Remove from favorites')!.click());
    const confirm = dialog(root).querySelector<HTMLButtonElement>('.viewer-question .danger');
    if (confirm) {
      await settle(() => confirm.click());
    }
    await update(payload([list[0], { ...list[1], starred: false }, list[2]]));
    await settle();
    // The overlay keeps it until a step, and so does the photo beside the grid under it.
    expect(viewer(root)!.querySelector('.viewer-picture img')!.getAttribute('src')).toBe(list[1].url);
    expect(picture()).toBe(list[1].url);
    await settle(() => dialog(root).close());
    expect(ringed(root)).toEqual([list[2].uid]);
    expect(picture()).toBe(list[2].url);
    expect(active()).toBe(tiles(root)[1]);
    expect(tiles(root)[1].dataset.photo).toBe(list[2].uid);
    // Straight to the tile: "Open full view" acts on another photo now.
    expect(logged()).toContain('roborock-dashboard-card: viewer closed; focus to a tile');
    expect(logged()).not.toContain('roborock-dashboard-card: viewer closed; focus to Open full view');
  });

  it('drops a question beside the grid when the overlay of Open full view steps away and back', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    await settle(() => besides(root, 'Delete').click());
    await settle(() => named(root, 'Open full view').click());
    await settle(() => named(dialog(root), 'Next photo').click());
    await settle(() => named(dialog(root), 'Previous photo').click());
    await settle(() => dialog(root).close());
    expect(inline(root)).toBe('Pet');
    expect(zone(root, 'details').querySelector('.viewer-question')).toBeNull();
  });

  it('steps through the photos in the order of the grid, also for times beyond the dates at both ends', async () => {
    const far = photo(1, { seen: 1e15, type: 'wire' });
    const old = photo(2, { seen: -1e15, type: 'scale' });
    const { root } = await show(payload([far, pet, old]), {}, 'en', THREE);
    const screen = tiles(root).map((tile) => tile.dataset.photo);
    expect(screen).toEqual([far.uid, old.uid, pet.uid]);
    /** The photo beside the grid, by the link of its picture. */
    const picture = () => zone(root, 'details').querySelector('.viewer-picture img')!.getAttribute('src');
    const stepped = [picture()];
    for (let step = 0; step < 2; step += 1) {
      await key(besides(root, 'Delete'), 'ArrowRight');
      stepped.push(picture());
    }
    expect(stepped).toEqual([far.url, old.url, pet.url]);
    // And the overlay of Open full view.
    await settle(() => named(root, 'Open full view').click());
    await settle(() => named(dialog(root), 'Previous photo').click());
    expect(viewer(root)!.querySelector('.viewer-picture img')!.getAttribute('src')).toBe(old.url);
  });

  it('marks a starred tile with the favourite star, named in the name of the tile', async () => {
    const { root } = await show(ready(fixture), {}, 'en', THREE);
    const star = tiles(root)[1].querySelector('.photo-star')!;
    expect(star.querySelector('path')!.getAttribute('d')).toBe(ICONS.favorite);
    expect(labels(root)[1]).toMatch(/, favorite$/);
  });
});
