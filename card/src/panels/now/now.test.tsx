import history from '../../../../tests/fixtures/websocket/history.json';
import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import type { DashboardData, Nav } from '../../card/panels';
import { PhotoChanges } from '../../data/photo-changes';
import type { HistoryPayload, LivePayload, RecordSummary, TimelineEvent } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { groupSteps } from '../../format/steps';
import { createTranslator } from '../../i18n';
import { button, mount, settle, texts } from '../../testing/fake-hass';
import { NowPanel } from '.';

// Watched, not replaced.
vi.mock('../../format/steps', { spy: true });

const t = createTranslator('en');
const records = (history as HistoryPayload).records;
const begin = new Date(2026, 11, 5, 17, 31).getTime() / 1000;
const active: LivePayload = { ...(liveActive as unknown as LivePayload), begin };
const idle = liveIdle as unknown as LivePayload;

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
/** What the panels get of the photos, which this one does not use. */
const noPhotos: Pick<
  DashboardData,
  'usePhotos' | 'starPhoto' | 'deletePhoto' | 'obstaclePhoto'
> = {
  usePhotos: () => ({ status: 'loading' }),
  starPhoto: () => Promise.resolve(null),
  deletePhoto: () => Promise.resolve(null),
  obstaclePhoto: () => Promise.resolve({ code: 'not_found' }),
};
const list = (items: RecordSummary[], complete = true) =>
  ready<HistoryPayload>({ records: items, total: items.length, complete });

async function show(data: Partial<DashboardData>, nav: Partial<Nav> = {}, language = 'en') {
  const open = vi.fn();
  const root = await mount(
    <NowPanel
      data={{
        live: ready(active),
        history: list(records),
        stateText: 'Cleaning',
        loadMore: () => {},
        retryMore: () => {},
        useRecord: () => ({ status: 'loading' }),
        ...noPhotos,
        mapPicture: () => null,
        failedPictures: new Set(),
        mapShape: {},
        mapZoom: { places: new Map() },
        photoChanges: new PhotoChanges(),
        ...data,
      }}
      nav={{ panel: 'now', recordId: null, available: () => true, open, ...nav }}
      t={createTranslator(language)}
      form="narrow"
      language={language}
    />,
  );
  return { root, open };
}

const headline = (root: ParentNode) => root.querySelector('h2')?.textContent;
const labels = (root: ParentNode) => texts(root, '.step-label');

describe('now panel while cleaning', () => {
  it('names the room and sums the clean up in one line', async () => {
    const { root } = await show({});
    expect(headline(root)).toBe('Kitchen');
    expect(root.querySelector('.summary')?.textContent).toBe(
      'Cleaning, 14 m² in 18 min, started at 17:31',
    );
    expect(labels(root)).toEqual(['Kitchen, in progress', 'Unknown step (99)']);
  });

  it('groups the steps only when they change', async () => {
    const element = (live: LivePayload) => (
      <NowPanel
        data={{
          live: ready(live),
          history: list(records),
          stateText: 'Cleaning',
          loadMore: () => {},
          retryMore: () => {},
          useRecord: () => ({ status: 'loading' }),
          ...noPhotos,
          mapPicture: () => null,
          failedPictures: new Set(),
          mapShape: {},
          mapZoom: { places: new Map() },
          photoChanges: new PhotoChanges(),
        }}
        nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
        t={t}
        form="narrow"
        language="en"
      />
    );
    vi.mocked(groupSteps).mockClear();
    const root = await mount(element(active));
    await mount(element({ ...active, area_m2: 15 }), root);
    expect(groupSteps).toHaveBeenCalledTimes(1);
    await mount(element({ ...active, events: [...active.events] }), root);
    expect(groupSteps).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['en', 'Show earlier', 'Hide earlier'],
    ['pl', 'Pokaż wcześniejsze', 'Ukryj wcześniejsze'],
  ])('reveals the earlier steps and hides them again (%s)', async (language, more, less) => {
    const { root } = await show({}, {}, language);
    await settle(() => button(root, more)!.click());
    expect(root.querySelectorAll('.step')).toHaveLength(3);
    await settle(() => button(root, less)!.click());
    expect(root.querySelectorAll('.step')).toHaveLength(2);
    expect(button(root, more)).toBeDefined();
  });

  it('shows the four newest small steps of the current room, oldest of them first', async () => {
    const small: TimelineEvent[] = [1, 2, 3, 4, 5].map((n) => ({
      time: begin + 1000 + n,
      type: 'unknown',
      raw_type: 100 + n,
      values: {},
    }));
    const { root } = await show({ live: ready({ ...active, events: [...active.events, ...small] }) });
    expect(labels(root)).toEqual([
      'Kitchen, in progress',
      'Unknown step (102)',
      'Unknown step (103)',
      'Unknown step (104)',
      'Unknown step (105)',
    ]);
  });

  it.each([
    ['en', [41], 'Zone cleaning', ['Area, in progress']],
    ['pl', [41], 'Sprzątanie strefowe', ['Obszar, w trakcie']],
    ['en', [41, 42], 'Zone cleaning', ['Start: Area 1', 'Area 2, in progress']],
    ['pl', [41, 42], 'Sprzątanie strefowe', ['Początek: Obszar 1', 'Obszar 2, w trakcie']],
  ])('heads a zone clean and names its areas (%s, %j)', async (language, ids, title, steps) => {
    const events: TimelineEvent[] = ids.map((id, index) => ({
      time: begin + index,
      type: 'segment_clean_start',
      raw_type: 0,
      values: { '2': id },
    }));
    const { root } = await show(
      { live: ready({ ...active, room_id: ids.at(-1)!, events }) },
      {},
      language,
    );
    expect(headline(root)).toBe(title);
    const all = button(root, createTranslator(language)('now.show_earlier'));
    if (all) await settle(() => all.click());
    expect(labels(root)).toEqual(steps);
  });

  it('heads a zone clean before any step of its area', async () => {
    const { root } = await show({ live: ready({ ...active, room_id: 41, events: [] }) });
    expect(headline(root)).toBe('Zone cleaning');
  });

  it('keeps the name of a room of the map as headline, whatever its id', async () => {
    const { root } = await show({
      live: ready({ ...active, room_id: 41, rooms: { '41': 'Hall' } }),
    });
    expect(headline(root)).toBe('Hall');
  });

  it('keeps the number of a room without a name as headline', async () => {
    const { root } = await show({ live: ready({ ...active, room_id: 40 }) });
    expect(headline(root)).toBe('Room 40');
  });

  it('takes the state as headline without a room', async () => {
    const { root } = await show({ live: ready({ ...active, room_id: null }) });
    expect(headline(root)).toBe('Cleaning');
  });

  it('starts the headline and the summary with a capital letter', async () => {
    const { root } = await show(
      { live: ready({ ...active, room_id: null, begin: null }), stateText: 'sprzątanie' },
      {},
      'pl',
    );
    expect(headline(root)).toBe('Sprzątanie');
    expect(root.querySelector('.summary')?.textContent).toBe('Sprzątanie, 14 m² w 18 min');
  });

  it('starts the headline of an idle vacuum with a capital letter', async () => {
    const { root } = await show({ live: ready(idle), stateText: 'zadokowany' }, {}, 'pl');
    expect(headline(root)).toBe('Zadokowany');
  });

  it.each([
    [{ area_m2: null }, '–, – in 18 min'],
    [{ duration_s: null }, '–, 14 m² in –'],
  ])('shows a dash for what the robot did not report (%j)', async (missing, summary) => {
    const { root } = await show({
      live: ready({ ...active, room_id: null, begin: null, ...missing }),
      stateText: null,
    });
    expect(headline(root)).toBe('–');
    expect(root.querySelector('.summary')?.textContent).toBe(summary);
  });

  it.each([
    ['en', 'Cleaning'],
    ['pl', 'Sprzątanie'],
  ])('does not repeat the headline in the summary (%s)', async (language, stateText) => {
    const live = { ...active, room_id: null, area_m2: null, duration_s: null, begin: null };
    const { root } = await show({ live: ready(live), stateText }, {}, language);
    expect(headline(root)).toBe(stateText);
    expect(root.querySelector('.summary')).toBeNull();
  });

  it.each([
    ['en', 'Cleaning', 'Cleaning, started at 17:31'],
    ['pl', 'Sprzątanie', 'Sprzątanie, start o 17:31'],
  ])('sums up under the same headline what it adds (%s)', async (language, stateText, text) => {
    const live = { ...active, room_id: null, area_m2: null, duration_s: null };
    const { root } = await show({ live: ready(live), stateText }, {}, language);
    expect(headline(root)).toBe(stateText);
    expect(root.querySelector('.summary')?.textContent).toBe(text);
  });

  it.each([
    ['en', 'zone cleaning', begin, 'Zone cleaning, started at 17:31'],
    ['pl', 'sprzątanie strefowe', begin, 'Sprzątanie strefowe, start o 17:31'],
    ['en', 'zone cleaning', null, 'Zone cleaning'],
    ['pl', 'sprzątanie strefowe', null, 'Sprzątanie strefowe'],
  ])('leaves out numbers not there yet (%s, %s, %s)', async (language, stateText, start, text) => {
    const { root } = await show(
      { live: ready({ ...active, area_m2: null, duration_s: null, begin: start }), stateText },
      {},
      language,
    );
    expect(root.querySelector('.summary')?.textContent).toBe(text);
  });

  it.each([
    ['en', 'Cleaning', 'Cleaning, 14 m² in 18 min'],
    ['pl', 'Sprzątanie', 'Sprzątanie, 14 m² w 18 min'],
  ])('leaves out an unknown start time (%s)', async (language, stateText, summary) => {
    const { root } = await show({ live: ready({ ...active, begin: null }), stateText }, {}, language);
    expect(root.querySelector('.summary')?.textContent).toBe(summary);
  });

  it('says that a model without a live timeline reports no steps', async () => {
    const { root } = await show({ live: ready({ ...active, supports_live: false, events: [] }) });
    expect(headline(root)).toBe('Kitchen');
    expect(root.querySelector('.summary')).not.toBeNull();
    expect(root.textContent).toContain(t('now.no_live_timeline'));
    expect(root.querySelector('ol')).toBeNull();
  });

  it('says that no steps came yet', async () => {
    const { root } = await show({ live: ready({ ...active, events: [] }) });
    expect(root.textContent).toContain(t('now.no_steps'));
    expect(root.querySelector('ol')).toBeNull();
  });

  it('speaks Polish', async () => {
    const { root } = await show({ stateText: 'Sprzątanie' }, {}, 'pl');
    expect(root.querySelector('.summary')?.textContent).toBe(
      'Sprzątanie, 14 m² w 18 min, start o 17:31',
    );
    expect(labels(root)[0]).toBe('Kitchen, w trakcie');
  });
});

describe('now panel between cleans', () => {
  const between = { live: ready(idle), stateText: 'Charging' };
  // The newest by begin, wherever it stands in the list.
  const shuffled = [records[2], records[1], records[0]];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(records[0].end!));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the state and the last clean', async () => {
    const { root, open } = await show({ ...between, history: list(shuffled) });
    expect(headline(root)).toBe('Charging');
    expect(root.querySelector('h3')?.textContent).toBe('Last clean');
    expect(texts(root, 'p')).toEqual([
      '25 m² in 15 min',
      `Today, ended at ${formatTime(records[0].end)}`,
    ]);
    expect(root.querySelector('ol')).toBeNull();
    await settle(() => button(root, 'Details')!.click());
    expect(open).toHaveBeenCalledWith('history', records[0].record_id);
  });

  it('shows a dash as headline without a state', async () => {
    const { root } = await show({ ...between, stateText: null });
    expect(headline(root)).toBe('–');
  });

  it('takes the area with repeats, and the day of the begin without an end', async () => {
    const record = { ...records[0], area_m2: 10, cleaned_area_m2: 31, end: null };
    const { root } = await show({ ...between, history: list([record]) });
    expect(texts(root, 'p')).toEqual([
      '31 m² in 15 min',
      `${dayLabel(record.begin, new Date(), t, 'en')}, ended at –`,
    ]);
  });

  it('puts a clean without a begin behind the others', async () => {
    const unknown = { ...records[2], record_id: 1, begin: null };
    for (const items of [
      [unknown, records[1]],
      [records[1], unknown],
    ]) {
      const { root, open } = await show({ ...between, history: list(items) });
      await settle(() => button(root, 'Details')!.click());
      expect(open).toHaveBeenCalledWith('history', records[1].record_id);
    }
  });

  it('renders a record with nothing reported', async () => {
    const { root } = await show({ ...between, history: list([{ ...records[2], begin: null }]) });
    expect(texts(root, 'p')).toEqual(['– in –', '–, ended at –']);
  });

  it('offers no details without a history panel', async () => {
    const { root } = await show(between, { available: (panel) => panel === 'now' });
    expect(root.textContent).toContain('Last clean');
    expect(button(root, 'Details')).toBeUndefined();
  });

  it.each([
    ['loading', { status: 'loading' as const }, t('notice.loading')],
    ['unavailable', { status: 'error' as const, code: 'unavailable' }, t('notice.unavailable')],
    ['empty', list([]), t('history.empty')],
    ['still being filled', list([], false), t('history.loading_older')],
  ])('says that the history is %s', async (_name, state, text) => {
    const { root } = await show({ ...between, history: state });
    expect(headline(root)).toBe('Charging');
    expect(texts(root, '[role]')).toEqual([text]);
    expect(button(root, 'Details')).toBeUndefined();
  });
});

describe('now panel map', () => {
  const picture = { url: '/api/image_proxy/image.map?token=a&_=1', name: 'Downstairs' };
  const mapPicture = () => vi.fn<DashboardData['mapPicture']>(() => picture);
  const image = (root: ParentNode) => root.querySelector<HTMLImageElement>('img.map');

  it('asks for the picture of the entity the live data names', async () => {
    const asked = mapPicture();
    await show({ mapPicture: asked, live: ready({ ...active, map_entity: 'image.map' }) });
    expect(asked).toHaveBeenCalledWith('image.map');
  });

  it('shows the map while cleaning, below the summary and above the steps', async () => {
    const { root } = await show({ mapPicture: mapPicture() });
    expect(image(root)?.getAttribute('src')).toBe(picture.url);
    expect(image(root)?.alt).toBe('Map: Downstairs');
    const wrapper = root.querySelector('.now-columns')!;
    expect(wrapper.firstElementChild).toBe(root.querySelector('.map-frame'));
    expect(wrapper.querySelector('.timeline')).not.toBeNull();
    expect(root.querySelector('.summary')!.nextElementSibling).toBe(wrapper);
  });

  it('keeps the map and the steps as two items, also with the button for earlier steps', async () => {
    const small: TimelineEvent[] = [1, 2, 3, 4, 5].map((n) => ({
      time: begin + 1000 + n,
      type: 'unknown',
      raw_type: 100 + n,
      values: {},
    }));
    const { root } = await show({
      mapPicture: mapPicture(),
      live: ready({ ...active, events: [...active.events, ...small] }),
    });
    expect(button(root, 'Show earlier')).toBeDefined();
    const wrapper = root.querySelector('.now-columns')!;
    expect(wrapper.children).toHaveLength(2);
    expect(wrapper.children[1].querySelector('.earlier')).not.toBeNull();
    expect(wrapper.children[1].querySelector('.timeline')).not.toBeNull();
  });

  it('keeps the line about missing steps as the second item beside the map', async () => {
    const { root } = await show({
      mapPicture: mapPicture(),
      live: ready({ ...active, events: [] }),
    });
    const wrapper = root.querySelector('.now-columns')!;
    expect(wrapper.children).toHaveLength(2);
    expect(wrapper.querySelector('p.secondary')?.textContent).toBe(t('now.no_steps'));
  });

  it('keeps the earlier steps open and the focus while the map goes and comes back', async () => {
    const small: TimelineEvent[] = [1, 2, 3, 4, 5].map((n) => ({
      time: begin + 1000 + n,
      type: 'unknown',
      raw_type: 100 + n,
      values: {},
    }));
    const live = ready({ ...active, events: [...active.events, ...small] });
    const failedPictures = new Set<string>();
    const element = (current: { url: string; name: string } | null) => (
      <NowPanel
        data={{
          live,
          history: list(records),
          stateText: 'Cleaning',
          loadMore: () => {},
          retryMore: () => {},
          useRecord: () => ({ status: 'loading' }),
          ...noPhotos,
          mapPicture: () => current,
          failedPictures,
          mapShape: {},
          mapZoom: { places: new Map() },
          photoChanges: new PhotoChanges(),
        }}
        nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
        t={t}
        form="narrow"
        language="en"
      />
    );
    const root = await mount(element(picture));
    await settle(() => button(root, 'Show earlier')!.click());
    const toggle = button(root, 'Hide earlier')!;
    toggle.focus();
    await mount(element(null), root);
    expect(image(root)).toBeNull();
    await mount(element(picture), root);
    expect(image(root)).not.toBeNull();
    expect(button(root, 'Hide earlier')).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
  });

  it('shows the map while idle, above the last clean', async () => {
    const { root } = await show({
      live: ready(idle),
      mapPicture: mapPicture(),
      stateText: 'Charging',
    });
    expect(image(root)).not.toBeNull();
    const columns = root.querySelector('.now-columns')!;
    expect(root.querySelector('h2')!.nextElementSibling).toBe(columns);
    expect(columns.children).toHaveLength(2);
    expect(columns.firstElementChild).toBe(root.querySelector('.map-frame'));
    expect(columns.lastElementChild!.className).toBe('beside');
    expect(columns.lastElementChild!.firstElementChild).toBe(root.querySelector('section'));
  });

  it('keeps one tree while idle, with and without a picture', async () => {
    const element = (current: { url: string; name: string } | null) => (
      <NowPanel
        data={{
          live: ready(idle),
          history: list(records),
          stateText: 'Charging',
          loadMore: () => {},
          retryMore: () => {},
          useRecord: () => ({ status: 'loading' }),
          ...noPhotos,
          mapPicture: () => current,
          failedPictures: new Set(),
          mapShape: {},
          mapZoom: { places: new Map() },
          photoChanges: new PhotoChanges(),
        }}
        nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
        t={t}
        form="narrow"
        language="en"
      />
    );
    const root = await mount(element(null));
    const beside = root.querySelector('.now-columns > .beside')!;
    const details = button(root, 'Details')!;
    details.focus();
    expect(root.querySelector('.now-columns')!.children).toHaveLength(1);
    for (const current of [picture, null]) {
      await mount(element(current), root);
      expect(root.querySelector('.now-columns > .beside')).toBe(beside);
      expect(button(root, 'Details')).toBe(details);
      expect(document.activeElement).toBe(details);
    }
  });

  it('keeps the steps alone in the columns when there is no picture', async () => {
    const { root } = await show({});
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame')).toBeNull();
    const columns = root.querySelector('.now-columns')!;
    expect([...columns.children].map((child) => child.className)).toEqual(['steps']);
    expect(root.querySelector('.timeline')).not.toBeNull();
    expect(root.querySelector('.timeline')!.parentElement?.className).toBe('steps');
  });

  it('shows no map and no line when the live data names none', async () => {
    const asked = vi.fn<DashboardData['mapPicture']>((id) => (id ? picture : null));
    const { root } = await show({ mapPicture: asked, live: ready({ ...active, map_entity: null }) });
    expect(asked).toHaveBeenCalledWith(null);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.now-columns')!.children).toHaveLength(1);
    expect(texts(root, 'p.secondary')).toEqual([]);
  });

  it('shows no map between cleans either when the live data names none', async () => {
    const asked = vi.fn<DashboardData['mapPicture']>((id) => (id ? picture : null));
    const { root } = await show({ mapPicture: asked, live: ready({ ...idle, map_entity: null }) });
    expect(asked).toHaveBeenCalledWith(null);
    expect(root.querySelector('.map-frame')).toBeNull();
  });

  it.each([
    { state: 'cleaning', live: active },
    { state: 'idle', live: idle },
  ])('shows the map as far zoomed as it was left, $state', async ({ live }) => {
    const places = new Map([['image.map', { scale: 2, x: 0.5, y: 0.5 }]]);
    const { root } = await show({
      mapPicture: mapPicture(),
      mapZoom: { places },
      photoChanges: new PhotoChanges(),
      live: ready({ ...live, map_entity: 'image.map' }),
    });
    expect(root.querySelector<HTMLElement>('.map-zoom')!.style.transform).toBe(
      'translate(-50%, -50%) scale(2)',
    );
  });
});

describe('now panel without live data', () => {
  it('says that it is loading', async () => {
    const { root } = await show({ live: { status: 'loading' } });
    expect(root.textContent).toBe(t('notice.loading'));
  });

  it('says what went wrong', async () => {
    const { root } = await show({ live: { status: 'error', code: 'not_found' } });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(t('notice.not_found'));
  });
});

describe('now panel in a fixed card', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const element = (live: LivePayload, fixed: boolean | undefined, language = 'en') => (
    <NowPanel
      data={{
        live: ready(live),
        history: list(records),
        stateText: 'Cleaning',
        loadMore: () => {},
        retryMore: () => {},
        useRecord: () => ({ status: 'loading' }),
        ...noPhotos,
        mapPicture: () => null,
        failedPictures: new Set(),
        mapShape: {},
        mapZoom: { places: new Map() },
        photoChanges: new PhotoChanges(),
      }}
      nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
      t={createTranslator(language)}
      form="wide"
      fixed={fixed}
      language={language}
    />
  );

  const region = (root: ParentNode, selector: string) => {
    const box = root.querySelector(selector)!;
    return ['tabindex', 'role', 'aria-label'].map((name) => box.getAttribute(name));
  };

  it.each([
    ['.steps', active, 'en', 'Steps'],
    ['.steps', active, 'pl', 'Kroki'],
    ['.beside', idle, 'en', 'Last clean'],
    ['.beside', idle, 'pl', 'Ostatnie sprzątanie'],
  ])('names %s as a region the keyboard reaches (case %#)', async (selector, live, language, name) => {
    const root = await mount(element(live, true, language));
    expect(region(root, selector)).toEqual(['0', 'region', name]);
    await mount(element(live, false, language), root);
    expect(region(root, selector)).toEqual([null, null, null]);
  });

  it('follows new steps, and the card becoming fixed', async () => {
    const set = vi.fn();
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(500);
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get: () => 0,
      set,
    });
    onTestFinished(() => {
      if (descriptor) {
        Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });
    const root = await mount(element(active, false));
    expect(set.mock.calls).toEqual([[500]]);
    // A new message of the integration with the same steps.
    await mount(element({ ...active, events: [...active.events] }, false), root);
    expect(set).toHaveBeenCalledTimes(1);
    await mount(element(active, true), root);
    expect(set).toHaveBeenCalledTimes(2);
    const added = { ...active.events.at(-1)!, time: active.events.at(-1)!.time + 30 };
    await mount(element({ ...active, events: [...active.events, added] }, true), root);
    expect(set).toHaveBeenCalledTimes(3);
  });
});
