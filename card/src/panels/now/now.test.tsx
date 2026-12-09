import { act } from 'preact/test-utils';
import history from '../../../../tests/fixtures/websocket/history.json';
import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import type { DashboardData, Nav } from '../../card/panels';
import type { VacuumFacts } from '../../data/facts';
import { PhotoChanges } from '../../data/photo-changes';
import type { HistoryPayload, LivePayload, RecordSummary, TimelineEvent } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { groupSteps } from '../../format/steps';
import { createTranslator } from '../../i18n';
import { button, mount, noFacts, settle, texts } from '../../testing/fake-hass';
import { arrange, NowPanel } from '.';

// Watched, not replaced.
vi.mock('../../format/steps', { spy: true });

// What the tiles and the map log is tested with them.
beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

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
        usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
        pastMapShape: {},
        pastMapZoom: { places: new Map(), volatile: true },
        entityId: 'vacuum.robot',
        photoChanges: new PhotoChanges(),
        facts: noFacts(),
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

  it('keeps the map, the steps and the tiles as three items, also with the button for earlier steps', async () => {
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
    expect([...wrapper.children].map((child) => child.className)).toEqual([
      'map-frame',
      'section steps',
      'tiles',
    ]);
    expect(wrapper.children[1].querySelector('.earlier')).not.toBeNull();
    expect(wrapper.children[1].querySelector('.timeline')).not.toBeNull();
  });

  it('keeps the line about missing steps as the second item beside the map', async () => {
    const { root } = await show({
      mapPicture: mapPicture(),
      live: ready({ ...active, events: [] }),
    });
    const wrapper = root.querySelector('.now-columns')!;
    expect(wrapper.children).toHaveLength(3);
    expect(wrapper.children[1].className).toBe('section steps');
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

  it('puts the tiles after the last clean while idle', async () => {
    const facts = { ...noFacts(), drying: '40 min' };
    const { root } = await show({ live: ready(idle), mapPicture: mapPicture(), facts });
    const columns = root.querySelector('.now-columns')!;
    expect([...columns.children].map((child) => child.className)).toEqual([
      'map-frame',
      'beside',
      'tiles',
    ]);
    expect(texts(columns, '.tiles h3')).toEqual(['Dock']);
    // No tile repeats the battery or the state.
    expect(columns.querySelector('.tiles')!.textContent).not.toMatch(/Battery|Charging/);
  });

  it('keeps the tiles where they are while a clean starts and ends', async () => {
    const facts = { ...noFacts(), drying: '40 min', warnings: [{ key: 'dirty_water_full' as const }] };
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
          usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
          pastMapShape: {},
          pastMapZoom: { places: new Map(), volatile: true },
          entityId: 'vacuum.robot',
          photoChanges: new PhotoChanges(),
          facts,
        }}
        nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
        t={t}
        form="wide"
        language="en"
      />
    );
    const root = await mount(element(idle));
    expect(texts(root, '.tiles h3')).toEqual(['Dock']);
    await mount(element(active), root);
    expect(texts(root, '.tiles h3')).toEqual(['This clean', 'Dock']);
    await mount(element(idle), root);
    expect(texts(root, '.tiles h3')).toEqual(['Dock']);
  });

  it.each([
    ['idle', idle],
    ['cleaning', active],
  ])('puts the warnings first and keeps the rest when they come and go, %s', async (_, live) => {
    const warned = { ...noFacts(), drying: '40 min', warnings: [{ key: 'dirty_water_full' as const }] };
    const element = (facts: VacuumFacts) => (
      <NowPanel
        data={{
          live: ready(live),
          history: list(records),
          stateText: 'Docked',
          loadMore: () => {},
          retryMore: () => {},
          useRecord: () => ({ status: 'loading' }),
          ...noPhotos,
          mapPicture: () => picture,
          failedPictures: new Set(),
          mapShape: {},
          mapZoom: { places: new Map() },
          usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
          pastMapShape: {},
          pastMapZoom: { places: new Map(), volatile: true },
          entityId: 'vacuum.robot',
          photoChanges: new PhotoChanges(),
          facts,
        }}
        nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
        t={t}
        form="wide"
        language="en"
      />
    );
    const root = await mount(element({ ...warned, warnings: [] }));
    const columns = root.querySelector('.now-columns')!;
    const before = [...columns.children];
    expect(before.map((child) => child.className)).toEqual([
      'map-frame',
      live.active ? 'section steps' : 'beside',
      'tiles',
    ]);
    await mount(element(warned), root);
    expect([...columns.children].map((child) => child.className)).toEqual([
      'section section-warning now-warnings',
      ...before.map((child) => child.className),
    ]);
    expect(texts(columns, '.now-warnings li')).toEqual(['Dirty water tank full']);
    expect([...columns.children].slice(1)).toEqual(before);
    for (const [index, child] of [...columns.children].slice(1).entries()) {
      expect(child).toBe(before[index]);
    }
    await mount(element({ ...warned, warnings: [] }), root);
    for (const [index, child] of [...columns.children].entries()) {
      expect(child).toBe(before[index]);
    }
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

  it('keeps the steps and the tiles in the columns when there is no picture', async () => {
    const { root } = await show({});
    expect(image(root)).toBeNull();
    expect(root.querySelector('.map-frame')).toBeNull();
    const columns = root.querySelector('.now-columns')!;
    expect([...columns.children].map((child) => child.className)).toEqual(['section steps', 'tiles']);
    expect(root.querySelector('.timeline')).not.toBeNull();
    expect(root.querySelector('.timeline')!.parentElement?.className).toBe('section steps');
  });

  it('shows no map and no line when the live data names none', async () => {
    const asked = vi.fn<DashboardData['mapPicture']>((id) => (id ? picture : null));
    const { root } = await show({ mapPicture: asked, live: ready({ ...active, map_entity: null }) });
    expect(asked).toHaveBeenCalledWith(null);
    expect(image(root)).toBeNull();
    expect(root.querySelector('.now-columns')!.children).toHaveLength(2);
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
      usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
      pastMapShape: {},
      pastMapZoom: { places: new Map(), volatile: true },
      entityId: 'vacuum.robot',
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

  /** `live` null: while the live data loads. */
  const element = (live: LivePayload | null, fixed: boolean | undefined, language = 'en') => (
    <NowPanel
      data={{
        live: live === null ? { status: 'loading' } : ready(live),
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
        usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
        pastMapShape: {},
        pastMapZoom: { places: new Map(), volatile: true },
        entityId: 'vacuum.robot',
        photoChanges: new PhotoChanges(),
        // Something for the tiles while idle too.
        facts: { ...noFacts(), drying: '40 min' },
      }}
      nav={{ panel: 'now', recordId: null, available: () => true, open: () => {} }}
      t={createTranslator(language)}
      form="wide"
      fixed={fixed}
      language={language}
    />
  );

  const region = (root: ParentNode, selector: string) => {
    const box = root.querySelector<HTMLElement>(selector)!;
    return ['tabindex', 'role', 'aria-label'].map((name) => box.getAttribute(name));
  };

  it.each([
    ['.now-columns', active, 'en', 'Now'],
    ['.now-columns', idle, 'pl', 'Teraz'],
    ['.steps', active, 'en', 'Steps'],
    ['.steps', active, 'pl', 'Kroki'],
    ['.beside', idle, 'en', 'Last clean'],
    ['.beside', idle, 'pl', 'Ostatnie sprzątanie'],
    ['.tiles', active, 'en', 'Vacuum and dock'],
    ['.tiles', idle, 'pl', 'Robot i stacja'],
  ])('names %s as a region only while the stylesheet lets it scroll (case %#)', async (selector, live, language, name) => {
    const root = await mount(element(live, true, language));
    expect(root.querySelector(selector)!.getAttribute('data-scroll-name')).toBe(name);
    expect(region(root, selector)).toEqual([null, null, null]);
    // Scrolling, it becomes one at the next render.
    root.querySelector<HTMLElement>(selector)!.style.overflowY = 'auto';
    await mount(element(live, false, language), root);
    expect(region(root, selector)).toEqual(['0', 'region', name]);
    root.querySelector<HTMLElement>(selector)!.style.overflowY = 'visible';
    await mount(element(live, true, language), root);
    expect(region(root, selector)).toEqual([null, null, null]);
  });

  // The map: see the pin that keeps the focus in obstacles.test.tsx.
  it('keeps the tiles and the columns as a clean starts and ends', async () => {
    const root = await mount(element(idle, true));
    const kept = () => ['.now-columns', '.tiles'].map((selector) => root.querySelector(selector));
    const before = kept();
    expect(before).not.toContain(null);
    await mount(element(active, true), root);
    expect(root.querySelector('.steps')).not.toBeNull();
    expect(kept()).toEqual(before);
    kept().forEach((found, index) => expect(found).toBe(before[index]));
    await mount(element(idle, true), root);
    kept().forEach((found, index) => expect(found).toBe(before[index]));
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
    // The steps and the columns, either of which may be what scrolls.
    const root = await mount(element(active, false));
    expect(set.mock.calls).toEqual([[500], [500]]);
    // A new message of the integration with the same steps.
    await mount(element({ ...active, events: [...active.events] }, false), root);
    expect(set).toHaveBeenCalledTimes(2);
    await mount(element(active, true), root);
    expect(set).toHaveBeenCalledTimes(4);
    const added = { ...active.events.at(-1)!, time: active.events.at(-1)!.time + 30 };
    await mount(element({ ...active, events: [...active.events, added] }, true), root);
    expect(set).toHaveBeenCalledTimes(6);
    // At rest the columns follow nothing.
    await mount(element(idle, true), root);
    expect(set).toHaveBeenCalledTimes(6);
  });

  it('starts a clean that began while the live data was away at its newest step', async () => {
    const NEW_CLEAN = 'roborock-dashboard-card: another clean; the steps follow the newest one again';
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(500);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    let top = 0;
    const set = vi.fn((value: number) => {
      top = value;
    });
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get: () => top, set });
    onTestFinished(() => {
      if (descriptor) {
        Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });
    // The steps scroll on their own, as in three columns.
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((found, pseudo) =>
      found.matches('.steps') ? ({ overflowY: 'auto' } as CSSStyleDeclaration) : real.call(window, found, pseudo),
    );
    const root = await mount(element(active, true));
    const scrollUp = async () => {
      top = 0;
      await act(() => {
        root.querySelector('.steps')!.dispatchEvent(new Event('scroll'));
      });
    };
    await scrollUp();
    set.mockClear();
    // The live data goes and comes back with the same clean: it stays where the user left it.
    await mount(element(null, true), root);
    expect(root.querySelector('.steps')).toBeNull();
    await mount(element(active, true), root);
    expect(set).not.toHaveBeenCalled();
    // Another clean began meanwhile: it starts at its newest step.
    await scrollUp();
    await mount(element(null, true), root);
    expect(console.debug).not.toHaveBeenCalledWith(NEW_CLEAN);
    await mount(element({ ...active, begin: begin + 3600 }, true), root);
    expect(set).toHaveBeenCalledWith(500);
    expect(console.debug).toHaveBeenCalledWith(NEW_CLEAN);
  });
});

describe('what the columns tell the stylesheet', () => {
  const columns = (warned: boolean, height: number, warnings: number) => {
    const element = document.createElement('div');
    element.innerHTML = warned ? '<section class="now-warnings"></section><div></div>' : '<div></div>';
    Object.defineProperty(element, 'clientHeight', { value: height });
    const first = element.firstElementChild!;
    Object.defineProperty(first, 'offsetHeight', { value: warnings });
    return element;
  };
  const font = (size: string) => {
    document.documentElement.style.fontSize = size;
    onTestFinished(() => {
      document.documentElement.style.fontSize = '';
    });
  };

  it.each([
    [false, 100, 0, '', false, ''],
    [true, 500, 100, '', false, '116px'],
    [true, 300, 130, '', true, ''],
    [true, 300, 100, '', false, '116px'],
    [true, 300, 100, '20px', true, ''],
  ])(
    'warned %s, %spx high, warnings %spx, root font %s: crowded %s, room for the warnings %s',
    (warned, height, warnings, size, crowded, padding) => {
      font(size);
      const element = columns(warned, height, warnings);
      arrange(element);
      expect(element.classList.contains('crowded')).toBe(crowded);
      expect(element.style.getPropertyValue('--warnings-room')).toBe(padding);
      // Not the list's padding, which would also hold for the pins of the map.
      expect(element.style.scrollPaddingTop).toBe('');
    },
  );

  /** A column of the last clean, its parts as high as given, its steps where given. */
  const lastClean = (column: number, steps: boolean, warned = false) => {
    const element = columns(warned, 1000, 900);
    element.insertAdjacentHTML(
      'beforeend',
      '<div class="beside"><section class="last-clean"></section><section class="previous"></section><section class="totals"></section></div>',
    );
    const beside = element.querySelector<HTMLElement>('.beside')!;
    Object.defineProperty(beside, 'clientHeight', { value: column });
    const clean = beside.querySelector('.last-clean')!;
    const rect = (box: Element, top: number, bottom: number) => {
      box.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect;
    };
    rect(clean, 0, 300);
    rect(beside.querySelector('.previous')!, 0, 100);
    rect(beside.querySelector('.totals')!, 0, 50);
    if (steps) {
      const list = clean.appendChild(document.createElement('div'));
      list.className = 'last-steps';
      // 80 px of head above, 20 px below.
      rect(list, 80, 280);
    }
    return element;
  };

  it.each([
    // 100 + 16, 50 + 16, 80 and 20 around the steps leave 160 px of 442.
    [442, true, false, true],
    [441, true, false, false],
    [2000, false, false, false],
    // Crowded by the warnings, the columns scroll as one anyway.
    [2000, true, true, false],
  ])('a column of %spx, steps %s, warned %s: roomy %s', (column, steps, warned, roomy) => {
    const element = lastClean(column, steps, warned);
    arrange(element);
    expect(element.classList.contains('roomy')).toBe(roomy);
  });
});
