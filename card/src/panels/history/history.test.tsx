import commands from '../../../../tests/fixtures/websocket/commands.json';
import history from '../../../../tests/fixtures/websocket/history.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import record from '../../../../tests/fixtures/websocket/record.json';
import statistics from '../../../../tests/fixtures/websocket/statistics.json';
import { act } from 'preact/test-utils';
import { PANELS, type DashboardData, type HistoryView, type Nav } from '../../card/panels';
import { newCardMemory, Shell } from '../../card/shell';
import { type Loadable, type PastMapFallback as PastMapReason, type PastMapView, usePastMap, useRecord } from '../../data/hooks';
import type { Part, VacuumFacts } from '../../data/facts';
import type { Hass } from '../../data/hass';
import { PhotoChanges } from '../../data/photo-changes';
import { RECORD_DRAWING } from '../../data/record-drawing';
import type {
  HistoryPayload,
  LivePayload,
  PastMapPayload,
  RecordPayload,
  RecordSummary,
  StatisticsPayload,
  TimelineEvent,
} from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import {
  button,
  fakeConnection,
  fakeHass,
  mount,
  noFacts,
  noSchedules,
  pastMapOf,
  settle,
  stubWidth,
  texts,
  VACUUM,
} from '../../testing/fake-hass';
import type { Form } from '../../ui/form';
import { ICONS } from '../../ui/icons';
import { arrange as arrangeHistory, HistoryPanel } from '.';
import { mapViewOf } from '../../testing/map-view';

const t = createTranslator('en');
/** The pictures that did not load, for the tests with the real hook. */
const FAILED = new Set<string>();
const idle = liveIdle as unknown as LivePayload;
const fixture = history as HistoryPayload;
const [completed, interrupted, empty] = fixture.records;
// Through `unknown`: the values of the steps in a JSON file get a type each.
const full = record as unknown as RecordPayload;

/** A kept map that can be drawn, and what a record says of it. */
const DRAWN = commands.answers.record_drawing.examples.zones;
const DRAWN_MAP = { ...full.past_map, obstacles: { width: DRAWN.width * 4, height: DRAWN.height * 4, items: [] } } as PastMapPayload;

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const page = (records: RecordSummary[], more: Partial<HistoryPayload> = {}) =>
  ready<HistoryPayload>({ records, total: records.length, complete: true, ...more });

/** What Home Assistant answers, but that no kept map can be drawn: which record asks for that is not counted. */
const apartFromDrawings = (callWS: Hass['callWS']) =>
  ((message: { type: string }) =>
    message.type === RECORD_DRAWING ? Promise.resolve({ code: 'none', reason: 'no_data' }) : callWS(message)) as Hass['callWS'];

/** A record that began at a time of the browser's time zone. */
function at(record_id: number, ...time: [number, number, number, number, number]): RecordSummary {
  return { ...completed, record_id, begin: new Date(...time).toISOString() };
}

function element(
  data: Partial<DashboardData>,
  nav: Partial<Nav> = {},
  language = 'en',
  form: Form = 'narrow',
  fixed?: boolean,
  preview?: boolean,
) {
  return (
    <HistoryPanel
      data={{
        live: { status: 'loading' },
        history: page(fixture.records),
        stateText: 'Charging',
        loadMore: () => {},
        retryMore: () => {},
        useRecord: () => ready(full),
        usePhotos: () => ({ status: 'loading' }),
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
        usePastMap: (_id, past) =>
          pastMapOf(past?.status === 'ready' ? { kind: 'ready', map: past } : { kind: 'fallback', reason: 'missing' }),
        useRecordDrawing: () => ({ status: 'none' }),
        pastMapShape: {},
        pastMapZoom: { places: new Map(), volatile: true },
        entityId: VACUUM,
        photoChanges: new PhotoChanges(),
        facts: noFacts(),
        ...data,
      }}
      nav={{ panel: 'history', recordId: null, view: 'cleans', available: () => true, open: () => {}, ...nav }}
      t={createTranslator(language)}
      form={form}
      fixed={fixed}
      language={language}
      preview={preview}
    />
  );
}

async function show(data: Partial<DashboardData> = {}, nav: Partial<Nav> = {}, language = 'en') {
  const open = vi.fn();
  const root = await mount(element(data, { open, ...nav }, language));
  return { root, open };
}

const rows = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.record')];
const days = (root: ParentNode) => texts(root, '.day-label');
const day = (record: RecordSummary) => dayLabel(record.begin, new Date(), t, 'en');

/** The class of each block in Stage and in Details. */
const zoneParts = (root: ParentNode) =>
  ['.zone-stage', '.zone-details'].map((zone) =>
    [...root.querySelector(zone)!.children].map((part) => part.className),
  );

/**
 * Lets a box of these classes scroll, as the stylesheet does in a column: the
 * card reads its computed `overflow-y`.
 */
function scrolling(selector: string) {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = `${selector} { overflow-y: auto; }`;
  onTestFinished(() => style.remove());
}

/** The labels and values of the tiles of a clean, in order. */
const tiles = (root: ParentNode) =>
  texts(root, '.clean-facts .stat-label').map((label, index) => [
    label,
    texts(root, '.clean-facts .stat-value')[index],
  ]);
/** The labels and values of the rows of a clean, in order. */
const rowFacts = (root: ParentNode) =>
  texts(root, 'dt').map((label, index) => [label, texts(root, 'dd')[index]]);
/** What the facts of a clean say: the tiles, then the rows. */
const facts = (root: ParentNode) => [...tiles(root), ...rowFacts(root)];
/** The way back to the list: its visible text is the tab's name, its name says where it goes. */
const back = (root: ParentNode) => root.querySelector<HTMLButtonElement>('button.back') ?? undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 5, 18, 0));
  // The zones say what they got (ui/panel-layout.tsx); a test that reads the log spies on it itself.
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('history list', () => {
  it('groups the cleans by local day, newest first', async () => {
    const records = [
      at(1, 2026, 11, 4, 0, 5),
      at(2, 2026, 11, 5, 17, 31),
      at(3, 2026, 11, 3, 23, 55),
      at(4, 2026, 11, 4, 23, 55),
      at(5, 2026, 10, 28, 9, 0),
    ];
    const { root } = await show({ history: page(records) });
    expect(days(root)).toEqual(['Today', 'Yesterday', day(records[2]), day(records[4])]);
    expect(
      [...root.querySelectorAll('.day')].map((group) => texts(group, '.record time')),
    ).toEqual([['17:31'], ['23:55', '00:05'], ['23:55'], ['09:00']]);
  });

  it('the cleans are one section, grouped per day, each group named by its quiet label', async () => {
    const records = [at(1, 2026, 11, 5, 17, 31), at(2, 2026, 11, 4, 9, 0), { ...completed, record_id: 3, begin: null }];
    const { root } = await show({ history: page(records) });
    const sections = root.querySelectorAll('.history section');
    expect(sections).toHaveLength(1);
    expect(sections[0].className).toBe('section cleans');
    // Not headings: no title of a section, no h3, no heading role.
    expect(root.querySelector('h3, [role="heading"], .section-title')).toBeNull();
    const groups = [...sections[0].querySelectorAll(':scope > .day')];
    expect(groups.map((group) => group.getAttribute('role'))).toEqual(['group', 'group', 'group']);
    // Each group is named by its label: one id, unique, that resolves.
    const names = groups.map((group) => {
      const id = group.getAttribute('aria-labelledby')!;
      expect(id).toMatch(/^\S+$/);
      const label = root.querySelector(`[id="${id}"]`)!;
      expect(label.tagName).toBe('SPAN');
      expect(label.className).toBe('day-label');
      expect(label.parentElement).toBe(group);
      return label.textContent;
    });
    expect(names).toEqual(['Today', 'Yesterday', '–']);
    expect(new Set(groups.map((group) => group.getAttribute('aria-labelledby'))).size).toBe(3);
    expect(groups.map((group) => [...group.children].map((part) => part.tagName))).toEqual(
      Array(3).fill(['SPAN', 'UL']),
    );
  });

  it('has no section of cleans without a clean', async () => {
    const { root } = await show({ history: page([]) });
    expect(root.querySelector('.cleans')).toBeNull();
  });

  it('a row of History has a chevron, which the stylesheet shows on a phone only', async () => {
    const { root } = await show();
    expect(rows(root).map((row) => row.lastElementChild!.className)).toEqual(
      Array(3).fill('record-chevron'),
    );
  });

  it('shows time, area, duration and start type of each clean', async () => {
    const { root } = await show();
    expect(days(root)).toEqual([...new Set(fixture.records.map(day))]);
    expect(rows(root).map((row) => texts(row, 'time, .record-line'))).toEqual([
      [formatTime(completed.begin), '25 m² in 15 min', 'Button on the vacuum'],
      [formatTime(interrupted.begin), '10 m² in 7 min', 'Unknown (999)'],
      [formatTime(empty.begin), 'No data', '–'],
    ]);
  });

  it('shows the result of every clean as a labelled icon, and names it in the label', async () => {
    const { root } = await show();
    expect(
      rows(root).map((row) => row.querySelector('.record-state svg')?.getAttribute('aria-label')),
    ).toEqual(['Completed', 'Interrupted', 'Interrupted']);
    expect(rows(root).map((row) => row.querySelector('.record-state')?.className)).toEqual([
      'record-state completed',
      'record-state interrupted',
      'record-state interrupted',
    ]);
    expect(root.textContent).not.toContain('Completed');
    expect(rows(root).map((row) => row.getAttribute('aria-label'))).toEqual([
      `${formatTime(completed.begin)}, 25 m² in 15 min, Button on the vacuum, Completed`,
      `${formatTime(interrupted.begin)}, 10 m² in 7 min, Unknown (999), Interrupted`,
      `${formatTime(empty.begin)}, No data, –, Interrupted`,
    ]);
  });

  it('takes the area with repeats', async () => {
    const { root } = await show({
      history: page([{ ...completed, area_m2: 21, cleaned_area_m2: 31 }]),
    });
    expect(root.textContent).toContain('31 m² in 15 min');
  });

  it('keeps a start type it has no text for readable', async () => {
    const { root } = await show({ history: page([{ ...completed, start_type: 'door_bell' }]) });
    expect(texts(root, '.record .secondary')).toEqual(['Door bell']);
  });

  it('names a start type from its code when the library has no name for it', async () => {
    const routine = { ...completed, start_type: 'unknown', raw_start_type: 823 };
    const old = { ...completed, record_id: 7, start_type: 'unknown', raw_start_type: undefined };
    const { root } = await show({ history: page([routine, old]) });
    expect(texts(root, '.record .secondary')).toEqual(['Routine', 'Unknown']);
  });

  it('puts a clean without a begin last, under a dash', async () => {
    const { root } = await show({
      history: page([{ ...completed, record_id: 1, begin: null }, completed]),
    });
    expect(days(root)).toEqual([day(completed), '–']);
    expect(texts(root, '.record time')).toEqual([formatTime(completed.begin), '–']);
  });

  it('opens a clean from its row, a button the keyboard reaches', async () => {
    const { root, open } = await show();
    const row = rows(root)[1];
    expect(row.tagName).toBe('BUTTON');
    expect(row.type).toBe('button');
    expect(row.tabIndex).toBe(0);
    await settle(() => row.click());
    expect(open).toHaveBeenCalledWith('history', interrupted.record_id, 'cleans');
  });

  it('offers older cleans only while there are more', async () => {
    const loadMore = vi.fn();
    const { root } = await show({ history: page(fixture.records, { total: 4 }), loadMore });
    await settle(() => button(root, 'Show older')!.click());
    expect(loadMore).toHaveBeenCalledTimes(1);
    const all = await show();
    expect(button(all.root, 'Show older')).toBeUndefined();
  });

  it('says that older cleans are still loading, above the list', async () => {
    const { root } = await show({ history: page(fixture.records, { complete: false }) });
    expect(texts(root, '[role="status"]')).toEqual(['Loading older cleans']);
    expect(root.querySelector('.history')?.firstElementChild?.textContent).toBe('Loading older cleans');
    expect(rows(root)).toHaveLength(3);
  });

  it.each([
    ['loading', { status: 'loading' as const }, t('notice.loading')],
    ['unavailable', { status: 'error' as const, code: 'unavailable' }, t('notice.unavailable')],
    ['not found', { status: 'error' as const, code: 'not_found' }, t('notice.not_found')],
    ['not reached', { status: 'error' as const, code: 'connection_lost' }, t('notice.waiting', { code: 'connection_lost' })],
    ['empty', page([]), t('history.empty')],
    ['still being filled', page([], { complete: false }), t('history.loading_older')],
  ])('says that the history is %s', async (_name, state, text) => {
    const { root } = await show({ history: state });
    expect(texts(root, '[role]')).toEqual([text]);
    expect(rows(root)).toHaveLength(0);
    // Asked again by the user where it was refused; while Home Assistant is away the card asks.
    expect(texts(root, 'button')).toEqual(state.status === 'error' && state.code !== 'connection_lost' ? ['Try again'] : []);
  });

  it('asks again once for a history that was refused, and gives the focus of the button to the first clean', async () => {
    const retryMore = vi.fn();
    const refused = { status: 'error' as const, code: 'unavailable' };
    const { root } = await show({ history: refused, retryMore });
    button(root, 'Try again')!.focus();
    await settle(() => button(root, 'Try again')!.click());
    await mount(element({ history: { status: 'loading' }, retryMore }), root);
    expect(texts(root, '[role="alert"]')).toEqual([t('notice.unavailable')]);
    expect(document.activeElement).toBe(button(root, 'Try again'));
    expect(button(root, 'Try again')!.getAttribute('aria-disabled')).toBe('true');
    await settle(() => button(root, 'Try again')!.click());
    expect(retryMore).toHaveBeenCalledOnce();
    await mount(element({ history: refused, retryMore }), root);
    expect(button(root, 'Try again')!.getAttribute('aria-disabled')).toBeNull();
    await settle(() => button(root, 'Try again')!.click());
    await mount(element({ history: page(fixture.records), retryMore }), root);
    expect(document.activeElement).toBe(rows(root)[0]);
  });

  it('says that it loads, not the refusal of before, when it loads later without the user asking', async () => {
    const refused = { status: 'error' as const, code: 'unavailable' };
    const { root } = await show({ history: refused, retryMore: vi.fn() });
    await settle(() => button(root, 'Try again')!.click());
    await mount(element({ history: { status: 'loading' } }), root);
    await mount(element({ history: refused }), root);
    await mount(element({ history: { status: 'loading' } }), root);
    expect(texts(root, '[role]')).toEqual([t('notice.loading')]);
    expect(button(root, 'Try again')).toBeUndefined();
  });

  it('says that older cleans could not be loaded, and offers to try again', async () => {
    const loadMore = vi.fn();
    const retryMore = vi.fn();
    const history = { ...page(fixture.records, { total: 40 }), moreError: 'unavailable' };
    const { root } = await show({ history, loadMore, retryMore });
    expect(texts(root, '[role="alert"]')).toEqual([
      'Older cleans could not be loaded. This list may be out of date.',
    ]);
    expect(rows(root)).toHaveLength(3);
    expect(button(root, 'Show older')).toBeUndefined();
    await settle(() => button(root, 'Try again')!.click());
    expect(retryMore).toHaveBeenCalledTimes(1);
    expect(loadMore).not.toHaveBeenCalled();
  });

  it('speaks Polish', async () => {
    const history = { ...page(fixture.records, { total: 40 }), moreError: 'unavailable' };
    const { root } = await show({ history }, {}, 'pl');
    expect(rows(root)[1].getAttribute('aria-label')).toBe(
      `${formatTime(interrupted.begin)}, 10 m² w 7 min, Nieznane (999), Przerwane`,
    );
    expect(root.textContent).toContain(
      'Nie udało się wczytać starszych sprzątań. Ta lista może być nieaktualna.',
    );
    expect(button(root, 'Spróbuj ponownie')).toBeDefined();
  });
});

describe('the totals', () => {
  const totals = (value: Partial<VacuumFacts['totals']>): Partial<DashboardData> => ({
    facts: { ...noFacts(), totals: { count: null, area: null, time: null, hours: null, ...value } },
  });
  const all = totals({ count: '321', area: '4567 m²', time: '89 h' });
  const values = (root: ParentNode) =>
    [...root.querySelectorAll('.totals .stat')].map((tile) => texts(tile, '.stat-label, .stat-value'));
  /** Whether the totals come before the first element of `selector`, outside the box that scrolls the list. */
  const above = (root: ParentNode, selector: string) => {
    const section = root.querySelector('.totals')!;
    expect(section.closest('[data-scroll-name]:not(.zone-list)')).toBeNull();
    return Boolean(section.compareDocumentPosition(root.querySelector(selector)!) & Node.DOCUMENT_POSITION_FOLLOWING);
  };

  it('sums up every clean core counted', async () => {
    const { root } = await show(all);
    expect(root.querySelector('.totals h3')?.textContent).toBe('In total');
    expect(values(root)).toEqual([
      ['Cleans', '321'],
      ['Area', '4567 m²'],
      ['Time', '89 h'],
    ]);
  });

  it.each<Form>(['narrow', 'split', 'medium', 'wide'])('stands above the first record (%s)', async (form) => {
    const root = await mount(element(all, {}, 'en', form));
    expect(above(root, '.record')).toBe(true);
    // Not in the box of the list, which scrolls under it.
    expect(root.querySelector('.totals')!.closest('.history-scroll')).toBeNull();
    expect(root.querySelector('.history-scroll .history')).not.toBeNull();
  });

  it.each([
    ['loads', { status: 'loading' as const }],
    ['failed', { status: 'error' as const, code: 'unavailable' }],
    ['is empty', page([])],
  ])('stands above the notice while the history %s', async (_name, state) => {
    for (const form of ['narrow', 'wide'] as const) {
      const root = await mount(element({ ...all, history: state }, {}, 'en', form));
      expect(values(root)).toHaveLength(3);
      expect(above(root, '.notice')).toBe(true);
    }
  });

  it('leaves a phone with a clean open with neither the list nor the totals', async () => {
    const root = await mount(element(all, { recordId: interrupted.record_id }, 'en', 'narrow'));
    expect(back(root)).toBeDefined();
    expect(root.querySelector('.history')).toBeNull();
    expect(root.querySelector('.totals')).toBeNull();
  });

  it('gives the time in whole hours when it is one hour or more', async () => {
    const { root } = await show(totals({ time: '1234 h i 22 min', hours: 1234 }), {}, 'pl');
    expect(values(root)).toEqual([['Czas', '1234 h']]);
    await mount(element(totals({ time: '1,234h 22m', hours: 1234 })), root);
    expect(values(root)).toEqual([['Time', '1,234 h']]);
    await mount(element(totals({ time: '35m' })), root);
    expect(values(root)).toEqual([['Time', '35m']]);
  });

  it('leaves out what core does not give, and the whole without any', async () => {
    const { root } = await show(totals({ area: '4567 m²' }), {}, 'pl');
    expect(root.querySelector('.totals h3')?.textContent).toBe('Łącznie');
    expect(values(root)).toEqual([['Powierzchnia', '4567 m²']]);
    await mount(element(totals({}), {}, 'pl'), root);
    expect(root.querySelector('.totals')).toBeNull();
    expect(rows(root)).toHaveLength(3);
  });
});

describe('history details', () => {
  const opened = { recordId: full.record_id };
  const detail = (changes: Partial<RecordPayload> = {}) => ({
    useRecord: () => ready<RecordPayload>({ ...full, ...changes }),
  });

  it('asks for the opened record and shows what it holds', async () => {
    const useRecord = vi.fn(() => ready(full));
    const { root } = await show({ useRecord }, opened);
    expect(useRecord).toHaveBeenCalledWith(full.record_id, true);
    expect(root.querySelector('h2')?.textContent).toBe(
      `${day(full)}, ${formatTime(full.begin)}`,
    );
    expect(root.querySelector('.interrupted')).toBeNull();
    expect(texts(root, '.clean-head .result-mark')).toEqual(['Completed']);
    expect(facts(root)).toEqual([
      ['Area', '25 m²'],
      ['Time', `15 min, until ${formatTime(full.end)}`],
      ['Mop washes', '1'],
      ['Bin emptying', '1'],
      ['Started from', 'Button on the vacuum'],
      ['Type', 'Unknown (0)'],
      ['Passes', '1'],
    ]);
  });

  it('shows only the area with repeats', async () => {
    const { root } = await show(detail({ area_m2: 21, cleaned_area_m2: 31 }), opened);
    expect(facts(root)[0]).toEqual(['Area', '31 m²']);
    expect(root.textContent).not.toContain('21 m²');
  });

  const dust = (root: ParentNode) => facts(root).find(([label]) => label === 'Bin emptying');

  it.each([
    ['a count', 3, true, '3'],
    ['a count of none', 0, true, '0'],
    ['emptied', 1, false, 'Yes'],
    ['emptied, whatever the value', 3, false, 'Yes'],
    ['not emptied', 0, false, 'No'],
    ['not reported, with a count', null, true, '–'],
    ['not reported', null, false, '–'],
    ['emptied, support not told', 2, undefined, 'Yes'],
    ['not emptied, support not told', 0, undefined, 'No'],
  ])('shows dust emptying: %s', async (_name, value, supported, text) => {
    const changes = { dust_collection_status: value, dust_count_supported: supported };
    const { root } = await show(detail(changes), opened);
    expect(dust(root)).toEqual(['Bin emptying', text]);
  });

  it.each([
    [1, false, 'Tak'],
    [0, false, 'Nie'],
    [2, true, '2'],
  ])('shows dust emptying in Polish for %s', async (value, supported, text) => {
    const changes = { dust_collection_status: value, dust_count_supported: supported };
    const { root } = await show(detail(changes), opened, 'pl');
    expect(facts(root)).toContainEqual(['Opróżnianie pojemnika', text]);
  });

  it('marks an interrupted clean', async () => {
    const { root } = await show(detail({ result: 'interrupted' }), opened);
    expect(texts(root, '.interrupted')).toEqual(['Interrupted']);
  });

  it('the heading shows when the clean began and how it ended', async () => {
    const { root } = await show(detail({ result: 'interrupted' }), opened);
    const head = root.querySelector('.zone-details > .clean-head')!;
    // Not a section: the heading of the clean, with its result beside it.
    expect(head.className).toBe('clean-headline clean-head');
    expect([...head.children].map((part) => part.tagName)).toEqual(['H2', 'SPAN']);
    expect(head.querySelector('h2')!.textContent).toBe(`${day(full)}, ${formatTime(full.begin)}`);
    expect(head.querySelector('.result-mark')!.className).toBe('result-mark interrupted');
    expect(head.querySelector('.result-mark')!.textContent).toBe('Interrupted');
    // The result is in the heading only, not again with the facts.
    expect(root.querySelectorAll('.result-mark')).toHaveLength(1);
  });

  it.each([
    ['both', {}, `15 min, until ${formatTime(full.end)}`],
    ['no end', { end: null }, '15 min'],
    ['no duration', { duration_s: null }, `–, until ${formatTime(full.end)}`],
    ['neither', { end: null, duration_s: null }, '–'],
  ])('the tiles show the area, the time until the end (%s), the mop washes and the dust emptying', async (_name, changes, time) => {
    const { root } = await show(detail(changes), opened);
    expect(tiles(root)).toEqual([
      ['Area', '25 m²'],
      ['Time', time],
      ['Mop washes', '1'],
      ['Bin emptying', '1'],
    ]);
    const glyphs = [...root.querySelectorAll('.clean-facts .stat path')].map((path) => path.getAttribute('d'));
    expect(glyphs).toEqual([ICONS.area, ICONS.time, ICONS.mopWash, ICONS.dustEmpty]);
  });

  it('the tiles keep a dash where not reported', async () => {
    const changes = { cleaned_area_m2: null, wash_count: null, dust_collection_status: null };
    const { root } = await show(detail(changes), opened);
    expect(tiles(root).map(([, value]) => value)).toEqual(['–', `15 min, until ${formatTime(full.end)}`, '–', '–']);
  });

  it('the rows are Started from, Type, Finish reason, Passes and Error, in the section of the tiles', async () => {
    const { root } = await show(detail({ clean_times: null, result: 'interrupted', error: 38 }), opened);
    expect(rowFacts(root)).toEqual([
      ['Started from', 'Button on the vacuum'],
      ['Type', 'Unknown (0)'],
      ['Finish reason', 'Unknown (1)'],
      ['Passes', '–'],
      ['Error', t('error.clear_water_box_hoare')],
    ]);
    // One section without a title: the tiles, then the rows.
    const section = root.querySelector('.zone-details > .clean-facts')!;
    expect(section.tagName).toBe('SECTION');
    expect(section.querySelector('.section-title')).toBeNull();
    expect([...section.children].map((part) => part.className)).toEqual(['stat-grid', 'facts']);
  });

  it('has no Finish reason of a clean that was completed, and no Error without one', async () => {
    const labels = async (more: Partial<RecordPayload>) => rowFacts((await show(detail(more), opened)).root).map(([label]) => label);
    expect(await labels({})).toEqual(['Started from', 'Type', 'Passes']);
    expect(await labels({ error: 38 })).toEqual(['Started from', 'Type', 'Passes', 'Error']);
    expect(await labels({ result: 'interrupted' })).toEqual(['Started from', 'Type', 'Finish reason', 'Passes']);
    // Whether there was one is not known.
    expect(await labels({ error: null })).toContain('Error');
  });

  it('names an error, or gives its number', async () => {
    const known = await show(detail({ error: 38 }), opened);
    expect(facts(known.root).at(-1)).toEqual(['Error', t('error.clear_water_box_hoare')]);
    const unknown = await show(detail({ error: 9999 }), opened);
    expect(facts(unknown.root).at(-1)).toEqual(['Error', 'Vacuum error (9999)']);
  });

  it('shows a dash for each value the robot did not report, never 0', async () => {
    const nothing = {
      begin: null,
      end: null,
      duration_s: null,
      area_m2: null,
      cleaned_area_m2: null,
      clean_times: null,
      wash_count: null,
      dust_collection_status: null,
      start_type: null,
      clean_type: null,
      finish_reason: null,
      raw_start_type: null,
      raw_clean_type: null,
      raw_finish_reason: null,
      error: null,
    };
    const { root } = await show(detail(nothing), opened);
    expect(root.querySelector('h2')?.textContent).toBe('–');
    expect(texts(root, '.stat-value')).toEqual(Array(4).fill('–'));
    expect(texts(root, 'dd')).toEqual(Array(4).fill('–'));
  });

  it('shows 0 where the robot reported 0', async () => {
    const { root } = await show(detail({ wash_count: 0 }), opened);
    expect(facts(root)).toContainEqual(['Mop washes', '0']);
  });

  it('keeps unknown names readable', async () => {
    const names = {
      start_type: 'door_bell',
      clean_type: 'unknown',
      raw_clean_type: null,
      finish_reason: 'finished_cleaning',
    };
    const { root } = await show(detail(names), opened);
    expect(rowFacts(root).slice(0, 3)).toEqual([
      ['Started from', 'Door bell'],
      ['Type', 'Unknown'],
      ['Passes', '1'],
    ]);
  });

  it('in Polish: the tiles, the rows and the way back', async () => {
    const { root } = await show({}, opened, 'pl');
    expect(facts(root)).toEqual([
      ['Powierzchnia', '25 m²'],
      ['Czas', `15 min, do ${formatTime(full.end)}`],
      ['Mycia mopa', '1'],
      ['Opróżnianie pojemnika', '1'],
      ['Uruchomienie', 'Przycisk na robocie'],
      ['Rodzaj', 'Nieznane (0)'],
      ['Przejazdy', '1'],
    ]);
    expect(back(root)!.textContent).toBe('Historia');
    expect(back(root)!.getAttribute('aria-label')).toBe('Wróć do listy: Historia');
  });

  it("the way back names its way and shows the tab's name", async () => {
    const { root, open } = await show({}, opened);
    const way = back(root)!;
    // The visible word is in its name, which does not collide with the tab's.
    expect(way.textContent).toBe('History');
    expect(way.getAttribute('aria-label')).toBe('Back to History');
    expect(way.querySelector('path')!.getAttribute('d')).toBe(ICONS.previous);
    expect(way.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    await settle(() => way.click());
    expect(open).toHaveBeenCalledWith('history', null);
  });

  it.each([
    ['loading', { status: 'loading' as const }, t('notice.loading')],
    ['unavailable', { status: 'error' as const, code: 'unavailable' }, t('notice.unavailable_later')],
    ['not found', { status: 'error' as const, code: 'not_found' }, t('notice.record_not_found')],
  ])('has a way back while the record is %s', async (_name, state, text) => {
    const { root, open } = await show({ useRecord: () => state }, opened);
    expect(texts(root, '[role]')).toEqual([text]);
    // At the top of Stage, as the line without a map; Details empty.
    expect(root.querySelector('.zone-stage')!.firstElementChild!.textContent).toBe(text);
    expect(root.querySelector('.zone-details')!.children).toHaveLength(0);
    expect(root.querySelector('dl')).toBeNull();
    await settle(() => back(root)!.click());
    expect(open).toHaveBeenCalledWith('history', null);
  });
});

describe('history details: timeline', () => {
  const opened = { recordId: full.record_id };
  const detail = (changes: Partial<RecordPayload> = {}) => ({
    useRecord: () => ready<RecordPayload>({ ...full, ...changes }),
  });
  const step = (after: number, type: string, values: Record<string, number> = {}) =>
    ({ time: full.events![0].time + after, type, raw_type: 0, values }) as TimelineEvent;
  const labels = (root: ParentNode) => texts(root, '.step-label');
  /** What the section says in place of steps, if anything. */
  const said = (root: ParentNode) => texts(root, '.past-steps .steps-empty > p');

  it('shows the steps of a read timeline below the facts, under a heading', async () => {
    const { root } = await show(detail(), opened);
    expect(texts(root, 'h3')).toEqual(['Timeline']);
    // The map in Stage, the facts and the steps in Details.
    expect(zoneParts(root)).toEqual([
      ['past-map'],
      ['clean-headline clean-head', 'section clean-facts', 'section past-steps'],
    ]);
    expect(root.querySelector('.clean-facts')!.lastElementChild).toBe(root.querySelector('dl'));
    expect(labels(root)).toEqual(['Start: Kitchen', 'Unknown step (99)']);
    expect(said(root)).toEqual([]);
  });

  it("the timeline's steps are a list with its own name below the head", async () => {
    const { root } = await show(detail(), opened);
    const section = root.querySelector('.past-steps')!;
    // The head, which stays where the steps scroll on their own, then the list.
    expect([...section.children].map((part) => part.className)).toEqual(['section-head', 'steps-list']);
    const list = section.querySelector('.steps-list')!;
    expect(list.getAttribute('data-scroll-name')).toBe('Timeline');
    expect(list.querySelector('.timeline')).not.toBeNull();
  });

  it('shows the whole timeline, folds nothing and marks no current room', async () => {
    const events = [16, 17, 18].flatMap((room, index) => [
      step(index * 100, 'segment_clean_start', { '2': room }),
      ...[1, 2, 3, 4, 5, 6].map((after) => step(index * 100 + after, 'mop_wash_start')),
    ]);
    const { root } = await show(detail({ events }), opened);
    expect(labels(root)).toHaveLength(21);
    expect([...root.querySelectorAll('button')].map((node) => node.textContent)).toEqual(['History']);
    expect(root.querySelector('[aria-current="step"]')).toBeNull();
  });

  it.each([
    ['with the mode Mop', idle.cleaning, 'Mop, suction: off (mop only), water: low, 5'],
    ['without it', { ...idle.cleaning!, modes: ['vac_and_mop', 'vacuum'] }, 'Vac & Mop, suction: gentle, water: low, 5'],
    ['without the settings', undefined, 'Mop, suction: off (mop only), water: low, 5'],
  ])('names suction 5 of a step by what the vacuum can do: %s', async (_name, cleaning, said) => {
    const events = [step(0, 'segment_clean_start', { '2': 16, '3': 5, '4': 25 })];
    const { root } = await show({ ...detail({ events }), live: ready({ ...idle, cleaning }) }, opened);
    expect(texts(root, '.step-detail')).toEqual([said]);
  });

  it('names the gentle suction in a small step too, in its title and its line', async () => {
    const events = [
      step(0, 'segment_clean_start', { '2': 16 }),
      step(5, 'parameter_set', { '211': 1, '212': 0x10192, '213': 0x10195 }),
    ];
    const cleaning = { ...idle.cleaning!, modes: ['vac_and_mop', 'vacuum'] };
    const { root } = await show({ ...detail({ events }), live: ready({ ...idle, cleaning }) }, opened);
    expect(texts(root, '.step.small .step-label')).toEqual(['Suction and water changed by hand']);
    expect(texts(root, '.step.small .step-detail')).toEqual([
      'Switch to suction: gentle, water: low, 5, route: standard',
    ]);
  });

  it('names the areas of a zone clean', async () => {
    const events = [41, 42].map((id) => step(id, 'segment_clean_start', { '2': id }));
    const { root } = await show(detail({ events }), opened);
    expect(labels(root)).toEqual(['Start: Area 1', 'Start: Area 2']);
  });

  it('numbers the rooms of a record that came without names', async () => {
    const { root } = await show(detail({ rooms: undefined }), opened);
    expect(labels(root)[0]).toBe('Start: Room 16');
  });

  it.each([
    ['without events', []],
    ['with none worth showing', [step(1, 'segment_clean_end', { '2': 16 })]],
    ['that came without a list', undefined],
  ])('says that the robot recorded no steps for a timeline %s', async (_name, events) => {
    const { root } = await show(detail({ events }), opened);
    expect(texts(root, 'h3')).toEqual(['Timeline']);
    expect(said(root)).toEqual(['The vacuum recorded no steps for this clean.']);
    expect(root.querySelector('.timeline')).toBeNull();
  });

  it.each([
    ['pending', 'The timeline has not been read yet.', 'Przebieg nie jest jeszcze pobrany.'],
    ['unavailable', 'The timeline is not available.', 'Przebieg jest niedostępny.'],
  ])('says that the timeline is %s', async (timeline_status, english, polish) => {
    // Whatever else came with the status is not shown.
    const changes = detail({ timeline_status });
    const { root } = await show(changes, opened);
    expect(texts(root, 'h3')).toEqual(['Timeline']);
    expect(said(root)).toEqual([english]);
    expect(root.querySelector('.timeline')).toBeNull();
    expect(root.querySelector('[role]:not(.past-map-said)')).toBeNull();
    const other = await show(changes, opened, 'pl');
    expect(texts(other.root, 'h3')).toEqual(['Przebieg']);
    expect(said(other.root)).toEqual([polish]);
  });

  it('says in Polish that the robot recorded no steps', async () => {
    const { root } = await show(detail({ events: [] }), opened, 'pl');
    expect(said(root)).toEqual(['Robot nie zapisał kroków tego sprzątania.']);
  });

  it.each([
    ['of a robot without them', 'unsupported'],
    ['with a status the card does not know', 'archived'],
    ['not told of', undefined],
  ])('shows nothing about a timeline %s', async (_name, timeline_status) => {
    const { root } = await show(detail({ timeline_status }), opened);
    expect(root.querySelector('dl')).not.toBeNull();
    expect(root.querySelector('h3')).toBeNull();
    expect(root.querySelector('.past-steps')).toBeNull();
    expect(root.querySelector('.timeline')).toBeNull();
  });
});

describe('history focus', () => {
  const focused = () => document.activeElement;

  it('moves to Back with the details, and returns to the row of the clean', async () => {
    const root = await mount(element({}));
    expect(focused()).toBe(document.body);
    await mount(element({}, { recordId: interrupted.record_id }), root);
    expect(focused()).toBe(back(root));
    await mount(element({}), root);
    expect(focused()).toBe(rows(root)[1]);
  });

  it('leaves the focus where the user has it', async () => {
    const tab = document.body.appendChild(document.createElement('button'));
    tab.focus();
    await show({}, { recordId: full.record_id });
    expect(focused()).toBe(tab);
  });

  it('works inside a shadow root', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const shadow = host.attachShadow({ mode: 'open' });
    const target = shadow.appendChild(document.createElement('div'));
    await mount(element({}, { recordId: full.record_id }), target);
    expect(shadow.activeElement?.getAttribute('aria-label')).toBe('Back to History');
  });

  const older = at(9, 2023, 9, 1, 12, 0);
  const some = (total: number, records = fixture.records) => ({
    history: page(records, { total }),
  });

  it('goes to the first older clean when "Show older" has nothing more to show', async () => {
    const root = await mount(element(some(4)));
    const more = button(root, 'Show older')!;
    more.focus();
    await settle(() => more.click());
    // A newer clean may arrive with the older ones.
    const newer = at(10, 2026, 11, 5, 12, 0);
    await mount(element(some(5, [newer, ...fixture.records, older])), root);
    expect(button(root, 'Show older')).toBeUndefined();
    expect(focused()).toBe(rows(root).at(-1));
  });

  it('goes to the first older clean in the order of the list, also with cleans without a time apart in it', async () => {
    // A begin the browser cannot read and none: both under the day without a
    // time, which stands where the first of them is.
    const unread = { ...completed, record_id: 21, begin: 'not a time' };
    const dated = at(22, 2026, 10, 1, 12, 0);
    const none = { ...completed, record_id: 23, begin: null };
    const root = await mount(element(some(4, [unread, dated, none])));
    expect(rows(root).map((row) => row.dataset.record)).toEqual(['21', '23', '22']);
    const more = button(root, 'Show older')!;
    more.focus();
    await settle(() => more.click());
    await mount(element(some(4, [unread, dated, none, older])), root);
    expect(rows(root).map((row) => row.dataset.record)).toEqual(['21', '23', '22', '9']);
    expect(focused()).toBe(rows(root).at(-1));
  });

  it('stays on "Show older" while there is still more', async () => {
    const root = await mount(element(some(40)));
    const more = button(root, 'Show older')!;
    more.focus();
    await settle(() => more.click());
    await mount(element(some(40, [...fixture.records, older])), root);
    expect(focused()).toBe(more);
  });

  it('goes to the first older clean when "Try again" brings the rest', async () => {
    // The list was opened anew after the failure, so only "Try again" was used.
    const failed = { history: { ...page(fixture.records, { total: 4 }), moreError: 'unavailable' } };
    const root = await mount(element(failed));
    const again = button(root, 'Try again')!;
    again.focus();
    await settle(() => again.click());
    await mount(element(some(4, [...fixture.records, older])), root);
    expect(focused()).toBe(rows(root).at(-1));
  });

  it('is left alone when the list grows without being asked', async () => {
    const root = await mount(element(some(4)));
    await mount(element(some(4, [...fixture.records, older])), root);
    expect(focused()).toBe(document.body);
  });

  it('is not taken from elsewhere when older cleans arrive', async () => {
    const root = await mount(element(some(4)));
    await settle(() => button(root, 'Show older')!.click());
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await mount(element(some(4, [...fixture.records, older])), root);
    expect(focused()).toBe(other);
  });
});

describe('history in the card', () => {
  async function card() {
    // Nothing confirms the subscriptions, which the card says as it ends them.
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const fake = fakeConnection();
    const callWS = vi.fn(() => Promise.resolve(full));
    const hass = fakeHass({
      connection: fake.connection,
      callWS: apartFromDrawings(callWS as unknown as ReturnType<typeof fakeHass>['callWS']),
    });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="charging"
        stateText="Charging"
        panels={PANELS}
        t={t}
      />,
    );
    const send = (data: HistoryPayload) => settle(() => fake.latest('history').send(data));
    const limits = () =>
      fake.subscriptions
        .map((subscription) => subscription.message.limit)
        .filter((limit) => limit !== undefined);
    return { root, fake, callWS, send, limits, debug };
  }

  const some = (total: number, records = fixture.records) => ({
    records,
    total,
    complete: true,
  });

  it('asks for 20 more cleans and keeps the list while they load', async () => {
    const { root, send, limits } = await card();
    await settle(() => button(root, 'History')!.click());
    await send(some(30));
    await settle(() => button(root, 'Show older')!.click());
    expect(limits()).toEqual([20, 40]);
    expect(rows(root)).toHaveLength(3);
    await send(some(3));
    expect(button(root, 'Show older')).toBeUndefined();
  });

  it('asks again for older cleans that were rejected', async () => {
    const { root, fake, send, limits, debug } = await card();
    await settle(() => button(root, 'History')!.click());
    await send(some(30));
    const more = button(root, 'Show older')!;
    more.focus();
    await settle(() => more.click());
    await settle(() => fake.latest('history').reject({ code: 'unavailable' }));
    expect(button(root, 'Try again')).toBe(more);
    expect(document.activeElement).toBe(more);
    await settle(() => more.click());
    expect(limits()).toEqual([20, 40, 40]);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: asking again for %s: %s',
      'roborock_dashboard/subscribe_history',
      'the user asked',
    );
    // While it is on its way nothing has failed, and the list stays.
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(rows(root)).toHaveLength(3);
    await settle(() => fake.latest('history').reject({ code: 'unavailable' }));
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    await settle(() => button(root, 'Try again')!.click());
    await send(some(3));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(limits()).toEqual([20, 40, 40, 40]);
  });

  it('follows a record that changes while its details are open', async () => {
    const { root, fake, callWS, send, debug } = await card();
    await settle(() => button(root, 'History')!.click());
    await send(some(3));
    await settle(() => rows(root)[0].click());
    const way = back(root)!;
    expect(document.activeElement).toBe(way);
    const washes = () => facts(root).find(([label]) => label === 'Mop washes')![1];
    expect(washes()).toBe('1');
    let answer: (record: RecordPayload) => void = () => {};
    callWS.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    // Only the record differs; the pushed summaries are the same.
    await send(some(3));
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(washes()).toBe('1');
    expect(root.querySelector('[role]:not(.past-map-said)')).toBeNull();
    await settle(() => answer({ ...full, wash_count: 2 }));
    expect(washes()).toBe('2');
    expect(document.activeElement).toBe(way);
    callWS.mockImplementationOnce(() => Promise.reject({ code: 'unavailable' }));
    await send(some(3));
    expect(callWS).toHaveBeenCalledTimes(3);
    expect(washes()).toBe('2');
    expect(root.querySelector('[role]:not(.past-map-said)')).toBeNull();
    expect(document.activeElement).toBe(way);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: %s failed: %s',
      'roborock_dashboard/record',
      'unavailable',
    );
    await settle(() => way.click());
    await send(some(3));
    expect(callWS).toHaveBeenCalledTimes(3);
    expect(fake.subscriptions.filter((s) => s.message.limit !== undefined)).toHaveLength(1);
  });

  it('fills in a pending timeline with a push, asking the robot nothing', async () => {
    const { root, callWS, send } = await card();
    const message = { type: 'roborock_dashboard/record', entity_id: VACUUM, record_id: 1700090000 };
    const messages = () => (callWS.mock.calls as unknown[][]).map(([sent]) => sent);
    callWS.mockImplementationOnce(() =>
      Promise.resolve({ ...full, timeline_status: 'pending', events: [], rooms: {} }),
    );
    await settle(() => button(root, 'History')!.click());
    await send(some(3));
    await settle(() => rows(root)[0].click());
    expect(root.textContent).toContain('The timeline has not been read yet.');
    // A failed attempt sends no push: the view stays, and nothing asks on its own.
    await settle();
    expect(messages()).toStrictEqual([message]);
    await send(some(3));
    expect(messages()).toStrictEqual([message, { ...message, fetch: false }]);
    expect(texts(root, '.step-label')[0]).toBe('Start: Kitchen');
    expect(root.textContent).not.toContain('The timeline has not been read yet.');
  });

  it('opens a clean and keeps it open across tabs', async () => {
    const { root, fake, callWS, send } = await card();
    await settle(() => fake.latest('live').send(liveIdle));
    await send(some(3));
    await settle(() => button(root, 'Details')!.click());
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('History');
    expect(callWS).toHaveBeenLastCalledWith({
      type: 'roborock_dashboard/record',
      entity_id: VACUUM,
      record_id: completed.record_id,
    });
    expect(root.querySelector('dl')).not.toBeNull();
    await settle(() => button(root, 'Now')!.click());
    expect(root.querySelector('dl')).toBeNull();
    await settle(() => button(root, 'History')!.click());
    expect(root.querySelector('dl')).not.toBeNull();
    await settle(() => back(root)!.click());
    expect(rows(root)).toHaveLength(3);
    expect(document.activeElement).toBe(rows(root)[0]);
  });
});

describe('history in columns', () => {
  const PRESELECTED =
    'roborock-dashboard-card: showing the newest clean as stored, without asking the robot';
  const asked = (record: RecordSummary) => ({
    type: 'roborock_dashboard/record',
    entity_id: VACUUM,
    record_id: record.record_id,
  });
  const stored = (record: RecordSummary) => ({ ...asked(record), fetch: false });
  const some = (records = fixture.records) => ({
    records,
    total: records.length,
    complete: true,
  });
  const newer = at(1_800_000_000, 2026, 11, 5, 17, 0);

  /** The history tab of a card of this width, before its list arrived. */
  async function wide(width: number, answer: (message: { type: string }) => unknown = () => full, drawings = false) {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const resize = stubWidth(width);
    const fake = fakeConnection();
    const callWS = vi.fn((message: { type: string }) => Promise.resolve(answer(message)));
    const hass = fakeHass({
      connection: fake.connection,
      callWS: drawings ? (callWS as unknown as Hass['callWS']) : apartFromDrawings(callWS as unknown as Hass['callWS']),
    });
    const root = await mount(
      <Shell
        hass={hass}
        entityId={VACUUM}
        name="Robot"
        state="charging"
        stateText="Charging"
        panels={PANELS}
        t={t}
      />,
    );
    await settle(() => button(root, 'History')!.click());
    const send = (data: HistoryPayload = some()) => settle(() => fake.latest('history').send(data));
    const messages = () => (callWS.mock.calls as unknown[][]).map(([sent]) => sent);
    const said = () => debug.mock.calls.filter(([text]) => text === PRESELECTED);
    const set = async (next: number) => {
      await resize.set(next);
      await settle();
    };
    return { root, fake, callWS, send, messages, said, set };
  }

  /** Whether a clean is shown in Details. */
  const showing = (root: ParentNode) => root.querySelector('.zone-details > .clean-facts') !== null;
  const current = (root: ParentNode) =>
    rows(root)
      .filter((row) => row.getAttribute('aria-current') === 'true')
      .map((row) => Number(row.dataset.record));

  it.each([800, 1100])(
    'shows the newest clean at %s px without letting the integration ask the robot',
    async (width) => {
      const { root, send, messages, said } = await wide(width);
      // Not in the order of the payload: the one that began last.
      await send(some([interrupted, completed, empty]));
      expect(root.querySelector('.zone-list > .history-scroll > .history')).not.toBeNull();
      expect(rows(root)).toHaveLength(3);
      expect(root.querySelector('.zone-details dl')).not.toBeNull();
      expect(current(root)).toEqual([completed.record_id]);
      expect(messages()).toStrictEqual([stored(completed)]);
      expect(said()).toHaveLength(1);
    },
  );

  it('never lets a repetition of that read ask the robot either', async () => {
    const { root, fake, callWS, send, messages } = await wide(800);
    callWS.mockImplementationOnce(() => Promise.reject({ error: { code: 3 } }));
    await send();
    await settle(fake.reconnect);
    await send();
    expect(root.querySelector('.zone-details dl')).not.toBeNull();
    expect(messages().length).toBeGreaterThan(1);
    for (const message of messages()) {
      expect(message).toStrictEqual(stored(completed));
    }
  });

  it('asks as before when the user opens the preselected clean', async () => {
    const { root, send, messages } = await wide(800);
    await send();
    await settle(() => rows(root)[0].click());
    expect(messages()).toStrictEqual([stored(completed), asked(completed)]);
    expect(current(root)).toEqual([completed.record_id]);
  });

  it('shows another clean that is opened, and keeps the focus on its row', async () => {
    const { root, send, messages } = await wide(800);
    await send();
    rows(root)[2].focus();
    await settle(() => rows(root)[2].click());
    expect(current(root)).toEqual([empty.record_id]);
    expect(document.activeElement).toBe(rows(root)[2]);
    expect(messages()).toStrictEqual([stored(completed), asked(empty)]);
  });

  it('draws the map of a clean opened again at once, without another question', async () => {
    const asks: number[] = [];
    let none = true;
    const { root, send } = await wide(800, (message) => {
      const { type, record_id } = message as { type: string; record_id: number };
      if (type !== RECORD_DRAWING) {
        return { ...full, record_id, past_map: DRAWN_MAP };
      }
      asks.push(record_id);
      return record_id === empty.record_id && none ? { code: 'none', reason: 'no_data' } : DRAWN;
    }, true);
    await send();
    const open = (row: number) => settle(() => rows(root)[row].click());
    const map = () => root.querySelector('.past-map .map-clip > .map')?.tagName;
    const shows = (tag: string) => vi.waitFor(async () => {
      await settle();
      expect(map()).toBe(tag);
    });
    // The first clean of the list, the second one, and the first twice more.
    await open(0);
    await shows('svg');
    await open(1);
    await shows('svg');
    asks.length = 0;
    for (const row of [0, 1, 0]) {
      act(() => rows(root)[row].click());
      await settle();
      expect(map()).toBe('svg');
    }
    expect(asks).toEqual([]);
    // That there is none is asked again with each opening: its file may have come.
    await open(2);
    await shows('IMG');
    expect(asks).toEqual([empty.record_id]);
    await open(0);
    none = false;
    await open(2);
    await shows('svg');
    expect(asks).toEqual([empty.record_id, empty.record_id]);
  });

  it('keeps the preselection when a newer clean arrives', async () => {
    const { root, send, messages, said } = await wide(800);
    await send();
    await send(some([newer, ...fixture.records]));
    expect(rows(root)).toHaveLength(4);
    expect(current(root)).toEqual([completed.record_id]);
    expect(messages()).toStrictEqual([stored(completed), stored(completed)]);
    expect(said()).toHaveLength(1);
  });

  it.each([
    ['after an emptied history', [page([]).data, some([newer])]],
    ['when another list takes its place', [some([newer])]],
    ['also when it comes back after an emptied one', [page([]).data, some([newer, ...fixture.records])]],
  ])('picks a clean anew when the preselected one is gone, %s', async (_name, pushes) => {
    const { root, send, messages, said } = await wide(800);
    await send();
    for (const push of pushes) {
      await send(push);
    }
    expect(current(root)).toEqual([newer.record_id]);
    expect(messages().at(-1)).toStrictEqual(stored(newer));
    expect(said()).toHaveLength(2);
  });

  it('the way back is in List and gets the focus when the list that had it leaves', async () => {
    const nav = { recordId: interrupted.record_id };
    const root = await mount(element({}, nav, 'en', 'medium'));
    rows(root)[2].focus();
    await mount(element({}, nav, 'en', 'narrow'), root);
    expect(rows(root)).toHaveLength(0);
    const way = back(root)!;
    expect(way.parentElement!.className).toBe('zone-list inner');
    expect(document.activeElement).toBe(way);
  });

  it('the list keeps its node across a row click, the preselection and a change between medium and wide', async () => {
    const { root, send, set } = await wide(800);
    await send();
    const historyList = root.querySelector('.history');
    const zone = root.querySelector('.zone-list');
    expect(zone).not.toBeNull();
    await settle(() => rows(root)[1].click());
    await set(1100);
    await settle(() => rows(root)[2].click());
    await set(800);
    expect(current(root)).toEqual([empty.record_id]);
    expect(root.querySelector('.history')).toBe(historyList);
    expect(root.querySelector('.zone-list')).toBe(zone);
  });

  it("the Stage and Details wrappers are there without a clean, also on the phone's list", async () => {
    for (const form of ['narrow', 'split'] as const) {
      const root = await mount(element({}, {}, 'en', form));
      expect([...root.querySelector('.zones-history')!.children].map((zone) => zone.className)).toEqual([
        'zone-list inner',
        'zone-stage',
        'zone-details',
      ]);
      expect(zoneParts(root)).toEqual([[], []]);
      expect(rows(root)).toHaveLength(3);
    }
  });

  it('the wrappers stay while the record goes from loading to ready', async () => {
    const nav = { recordId: interrupted.record_id };
    const loading = { useRecord: () => ({ status: 'loading' as const }) };
    const failed = { useRecord: () => ({ status: 'error' as const, code: 'unavailable' }) };
    const root = await mount(element(loading, nav, 'en', 'medium'));
    const stage = root.querySelector('.zone-stage')!;
    const details = root.querySelector('.zone-details')!;
    // The notice at the top of Stage, Details empty.
    expect(zoneParts(root)).toEqual([['notice'], []]);
    await mount(element({}, nav, 'en', 'medium'), root);
    expect(zoneParts(root)).toEqual([['past-map'], ['clean-headline clean-head', 'section clean-facts', 'section past-steps']]);
    await mount(element(failed, nav, 'en', 'medium'), root);
    expect(zoneParts(root)).toEqual([['notice'], []]);
    expect(texts(root, '.zone-stage [role="alert"]')).toEqual([t('notice.unavailable_later')]);
    expect(root.querySelector('.zone-stage')).toBe(stage);
    expect(root.querySelector('.zone-details')).toBe(details);
  });

  /** A record whose map the integration may still read, as the record asked for. */
  const pendingMap = (message: { type: string; record_id?: number }) =>
    message.type === 'roborock_dashboard/record_map'
      ? { status: 'unavailable' }
      : { ...full, record_id: message.record_id, past_map: { status: 'pending' } };
  const RECORD_TYPE = 'roborock_dashboard/record';
  const MAP_TYPE = 'roborock_dashboard/record_map';
  /** The reads that may make the integration ask the robot: of the record (fetch left out) and of its map. */
  const asking = (sent: unknown[]) => {
    const all = sent as { type: string; fetch?: boolean }[];
    return [
      all.filter((message) => message.type === RECORD_TYPE && message.fetch === undefined).length,
      all.filter((message) => message.type === MAP_TYPE).length,
    ];
  };

  it('a clean shown or opened asks for its record once and for its map with fetch at most once, across a change of form and a history push', async () => {
    const { root, send, messages, set } = await wide(800, pendingMap);
    await send();
    // The preselected clean asks for nothing.
    expect(asking(messages())).toEqual([0, 0]);
    await settle(() => rows(root)[1].click());
    // The map is asked for once the record came, in an effect after the paint.
    await vi.waitFor(() => expect(asking(messages())).toEqual([1, 1]));
    await settle();
    for (const width of [1100, 800, 400, 800]) {
      await set(width);
    }
    await send();
    // The push reads the record again as stored.
    expect(messages().at(-1)).toStrictEqual(stored(interrupted));
    expect(asking(messages())).toEqual([1, 1]);
  });

  it.each([
    ['comes', [page(fixture.records)]],
    ['fails and loads again', [{ status: 'error' as const, code: 'unavailable' }, { status: 'loading' as const }, page(fixture.records)]],
  ])('a clean opened while the history loads keeps its zones, and the history that %s asks nothing again', async (_name, then) => {
    const callWS = vi.fn((message: { type: string; record_id?: number }) => Promise.resolve(pendingMap(message)));
    const hass = fakeHass({ callWS: callWS as unknown as ReturnType<typeof fakeHass>['callWS'] });
    const real: Partial<DashboardData> = {
      useRecord: (id, ask) => useRecord(hass, VACUUM, id, undefined, ask),
      usePastMap: (id, past, ask) => usePastMap(hass, VACUUM, id, past, ask, FAILED),
    };
    const nav = { recordId: interrupted.record_id };
    const show = (history: DashboardData['history']) => element({ ...real, history }, nav, 'en', 'medium');
    const root = await mount(show({ status: 'loading' }));
    await settle();
    const details = root.querySelector('.zone-details');
    expect(showing(root)).toBe(true);
    for (const history of then) {
      await mount(show(history), root);
      await settle();
      expect(root.querySelector('.zone-details')).toBe(details);
    }
    const sent = (callWS.mock.calls as unknown[][]).map(([message]) => message);
    expect(asking(sent)).toEqual([1, 1]);
  });

  it('the notice stands alone only while no clean is shown', async () => {
    const loading = { history: { status: 'loading' as const } };
    // No clean: the notice of the list across the panel, without zones.
    const root = await mount(element(loading, {}, 'en', 'wide'));
    expect(root.querySelector('.zones')).toBeNull();
    expect(texts(root, '[role]')).toEqual([t('notice.loading')]);
    // A clean opened meanwhile has its zones, the notice in List.
    await mount(element(loading, { recordId: interrupted.record_id }, 'en', 'wide'), root);
    expect(texts(root, '.zone-list [role]')).toEqual([t('notice.loading')]);
    expect(showing(root)).toBe(true);
  });

  it('leaves a focus elsewhere when the list leaves', async () => {
    const tab = document.body.appendChild(document.createElement('button'));
    tab.focus();
    const nav = { recordId: interrupted.record_id };
    const root = await mount(element({}, nav, 'en', 'medium'));
    await mount(element({}, nav, 'en', 'narrow'), root);
    expect(back(root)).toBeDefined();
    expect(document.activeElement).toBe(tab);
  });

  it('gives a focus that Back had to the notice of the list when no row takes its place', async () => {
    const nav = { recordId: interrupted.record_id };
    const root = await mount(element({}, nav, 'en', 'narrow'));
    expect(document.activeElement).toBe(back(root));
    const history = { status: 'error' as const, code: 'unavailable' };
    await mount(element({ history }, nav, 'en', 'medium'), root);
    expect(back(root)).toBeUndefined();
    expect(document.activeElement).toBe(root.querySelector('.zone-list .notice'));
  });

  it('leaves a focus elsewhere when Back goes and no row takes its place', async () => {
    const tab = document.body.appendChild(document.createElement('button'));
    const nav = { recordId: interrupted.record_id };
    const root = await mount(element({}, nav, 'en', 'narrow'));
    tab.focus();
    const history = { status: 'error' as const, code: 'unavailable' };
    await mount(element({ history }, nav, 'en', 'medium'), root);
    expect(document.activeElement).toBe(tab);
  });

  describe('the row of the shown clean, when the list comes', () => {
    const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');

    // The list shows 100 px, the rows are 60 px high.
    // The box that scrolls is the zone around the list.
    beforeEach(() => {
      scrolling('.history-scroll');
      Object.defineProperty(Element.prototype, 'scrollTop', {
        configurable: true,
        writable: true,
        value: 0,
      });
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const list = this.closest<HTMLElement>('.history-scroll')!;
        const index = [...list.querySelectorAll('.record')].indexOf(this);
        const top = index < 0 ? 0 : index * 60 - list.scrollTop;
        return { top, bottom: top + (index < 0 ? 100 : 60) } as DOMRect;
      });
    });

    afterEach(() => {
      if (scrollTop) {
        Object.defineProperty(Element.prototype, 'scrollTop', scrollTop);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });

    const scrolledTo = async (record: RecordSummary, form: Form = 'medium') => {
      const root = await mount(element({}, { recordId: record.record_id }, 'en', form));
      return root.querySelector('.history-scroll')?.scrollTop;
    };

    it('is scrolled into view in the list', async () => {
      expect(await scrolledTo(empty)).toBe(80);
    });

    it('stays where it is when it can be seen', async () => {
      expect(await scrolledTo(completed)).toBe(0);
    });

    it('is not looked for when it is not listed', async () => {
      expect(await scrolledTo(newer)).toBe(0);
    });
  });

  it('closes a preselected clean in a narrow card, and keeps an opened one', async () => {
    const { root, send, set } = await wide(800);
    await send();
    expect(showing(root)).toBe(true);
    const list = root.querySelector('.history');
    await set(400);
    expect(showing(root)).toBe(false);
    expect(rows(root)).toHaveLength(3);
    expect(current(root)).toEqual([]);
    // The same list, which a closing clean does not draw anew.
    expect(root.querySelector('.history')).toBe(list);
    await set(800);
    await settle(() => rows(root)[1].click());
    await set(400);
    expect(showing(root)).toBe(true);
    expect(rows(root)).toHaveLength(0);
    await settle(() => back(root)!.click());
    expect(showing(root)).toBe(false);
    expect(document.activeElement).toBe(rows(root)[1]);
  });

  it.each(['.zone-stage', '.zone-details'])(
    'a closing preselected clean gives its row the focus from %s',
    async (zone) => {
      const { root, send, set } = await wide(800);
      await send();
      const box = root.querySelector<HTMLElement>(zone)!;
      box.tabIndex = 0;
      box.focus();
      await set(400);
      expect(document.activeElement).toBe(rows(root)[0]);
    },
  );

  it('takes no focus when a preselected clean that had none closes', async () => {
    const { send, set } = await wide(800);
    await send();
    await set(400);
    expect(document.activeElement).toBe(document.body);
  });

  it('a clean that closes with the zones does not throw', async () => {
    const root = await mount(element({}, {}, 'en', 'medium'));
    const facts = root.querySelector<HTMLElement>('.clean-facts')!;
    facts.tabIndex = 0;
    facts.focus();
    const history = { status: 'error' as const, code: 'unavailable' };
    await mount(element({ history }, {}, 'en', 'medium'), root);
    // The notice alone: no zones, so no row to give the focus to.
    expect(root.querySelector('.zones')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('reads the record no second time between medium and wide', async () => {
    const { root, send, messages, set } = await wide(800);
    await send();
    const facts = root.querySelector('.clean-facts');
    await set(1100);
    await set(800);
    expect(root.querySelector('.clean-facts')).toBe(facts);
    expect(messages()).toStrictEqual([stored(completed)]);
  });

  it('reads a preselected clean again after a narrow card, never asking the robot', async () => {
    const { send, messages, said, set } = await wide(800);
    await send();
    await set(400);
    await set(800);
    expect(messages()).toStrictEqual([stored(completed), stored(completed)]);
    expect(said()).toHaveLength(1);
  });

  it('keeps an opened clean through narrow and back with one command', async () => {
    const { root, send, messages, said, set } = await wide(400);
    await send();
    await settle(() => rows(root)[1].click());
    const facts = root.querySelector('.clean-facts');
    await set(800);
    expect(root.querySelector('.clean-facts')).toBe(facts);
    expect(current(root)).toEqual([interrupted.record_id]);
    await set(400);
    expect(root.querySelector('.clean-facts')).toBe(facts);
    expect(messages()).toStrictEqual([asked(interrupted)]);
    expect(said()).toEqual([]);
  });

  it('reads a clean opened in columns no second time after a narrow card', async () => {
    const { root, send, messages, set } = await wide(800);
    await send();
    await settle(() => rows(root)[1].click());
    const facts = root.querySelector('.clean-facts');
    await set(400);
    expect(root.querySelector('.clean-facts')).toBe(facts);
    await set(800);
    expect(root.querySelector('.clean-facts')).toBe(facts);
    // The preselected clean as stored, then the one that was opened, once.
    expect(messages()).toStrictEqual([stored(completed), asked(interrupted)]);
  });

  it('has no columns, and reads no clean, below 700 px', async () => {
    const { root, send, messages, said } = await wide(699);
    await send();
    expect(showing(root)).toBe(false);
    expect(messages()).toEqual([]);
    expect(said()).toEqual([]);
  });

  it.each([
    ['loading', { status: 'loading' as const }],
    ['rejected', { status: 'error' as const, code: 'unavailable' }],
    ['empty', page([])],
    ['still being filled', page([], { complete: false })],
  ])('shows the notice alone, without zones, while the history is %s', async (_name, state) => {
    const useRecord = vi.fn(() => ready(full));
    const root = await mount(element({ history: state, useRecord }, {}, 'en', 'wide'));
    expect(root.querySelector('.zones')).toBeNull();
    expect(root.querySelector('.notice')).not.toBeNull();
    expect(useRecord).not.toHaveBeenCalled();
  });

  it('keeps an opened clean in its zones, beside the notice of the list, while the history failed', async () => {
    const history = { status: 'error' as const, code: 'unavailable' };
    const nav = { recordId: full.record_id };
    const root = await mount(element({ history }, nav, 'en', 'wide'));
    expect(root.querySelector('.cleans')).toBeNull();
    expect(texts(root, '.zone-list [role="alert"]')).toEqual([t('notice.unavailable')]);
    expect(showing(root)).toBe(true);
    // The list's notice stands where the way back stood: beside the clean, none.
    expect(back(root)).toBeUndefined();
  });

  it('marks the shown row and offers no way back in columns', async () => {
    const root = await mount(element({}, { recordId: interrupted.record_id }, 'en', 'medium'));
    expect(current(root)).toEqual([interrupted.record_id]);
    expect(back(root)).toBeUndefined();
    expect([...root.querySelector('.zone-list')!.children].map((child) => child.className)).toEqual(['history-scroll']);
  });

  it('marks no row in one column', async () => {
    const root = await mount(element({}, {}, 'en', 'split'));
    expect(rows(root).map((row) => row.getAttribute('aria-current'))).toEqual([null, null, null]);
  });

  it('gives the row of a clean opened from elsewhere the focus', async () => {
    await mount(element({}, { recordId: interrupted.record_id }, 'en', 'wide'));
    expect(document.activeElement?.getAttribute('data-record')).toBe(
      String(interrupted.record_id),
    );
  });

  describe('the place in the list', () => {
    /**
     * The rows stand 50 px apart, below the top of the box that scrolls the
     * list (the zone List) less what is scrolled.
     */
    function layOut() {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const list = this.closest<HTMLElement>('.history-scroll') ?? (this as HTMLElement);
        const index = [...list.querySelectorAll('.record')].indexOf(this);
        const top = index < 0 ? 0 : index * 50 - (list.scrollTop || 0);
        return { top, bottom: top + 50 } as DOMRect;
      });
    }

    async function scrolled(to: number, records = fixture.records, form: Form = 'medium') {
      layOut();
      if (form === 'medium') {
        scrolling('.history-scroll');
      }
      const show = (next: RecordSummary[]) =>
        element({ history: page(next, { total: 40 }) }, {}, 'en', form);
      const root = await mount(show(records));
      const list = root.querySelector<HTMLElement>('.history-scroll')!;
      Object.defineProperty(list, 'scrollTop', { writable: true, value: to });
      return { list, update: (next: RecordSummary[]) => mount(show(next), root) };
    }

    it('a list in one column moves nothing: the page scrolls it', async () => {
      const { list, update } = await scrolled(40, fixture.records, 'narrow');
      await update([newer, ...fixture.records]);
      expect(list.scrollTop).toBe(40);
    });

    it('keeps the place of a scrolled list when a newer clean arrives', async () => {
      const { list, update } = await scrolled(40);
      await update([newer, ...fixture.records]);
      expect(list.scrollTop).toBe(90);
    });

    it('moves nothing for older cleans below, also ones that come with a newer one', async () => {
      const { list, update } = await scrolled(40);
      const older = at(9, 2023, 9, 1, 12, 0);
      await update([...fixture.records, older]);
      expect(list.scrollTop).toBe(40);
      await update([newer, ...fixture.records, older, at(8, 2023, 8, 1, 12, 0)]);
      expect(list.scrollTop).toBe(90);
    });

    it('leaves a list that is not scrolled at its top', async () => {
      const { list, update } = await scrolled(0);
      await update([newer, ...fixture.records]);
      expect(list.scrollTop).toBe(0);
    });

    it('moves nothing when the clean on top is gone', async () => {
      const { list, update } = await scrolled(40);
      await update([interrupted, empty]);
      expect(list.scrollTop).toBe(40);
    });

    it('keeps the place when a clean arrives between the one on top and those in sight', async () => {
      const { list, update } = await scrolled(60);
      const begin = new Date(Date.parse(fixture.records[0].begin!) - 1000).toISOString();
      await update([...fixture.records, { ...fixture.records[0], record_id: 7, begin }]);
      expect(list.scrollTop).toBe(110);
    });

    it('moves nothing when no clean is in sight', async () => {
      const { list, update } = await scrolled(400);
      await update([newer, ...fixture.records]);
      expect(list.scrollTop).toBe(400);
    });

    it('copes with a list that had no clean yet', async () => {
      layOut();
      scrolling('.history-scroll');
      const show = (next: RecordSummary[]) => element({ history: page(next) }, {}, 'en', 'medium');
      const root = await mount(show([]));
      // The notice alone, then the zones with the list at its top.
      expect(root.querySelector('.zone-list')).toBeNull();
      await mount(show(fixture.records), root);
      expect(root.querySelector('.history-scroll')!.scrollTop).toBe(0);
    });
  });
});

describe('history in a fixed card', () => {
  /** The boxes that are regions, by their class, with their names. */
  const regions = (root: ParentNode) =>
    [...root.querySelectorAll('[role="region"]')].map((box) => [
      box.className,
      box.getAttribute('aria-label'),
      box.getAttribute('tabindex'),
    ]);

  // With a map or without one, the clean scrolls as a whole: the zone Details.
  it.each<[Form, string, boolean, [string, string, string][]]>([
    ['wide', 'en', true, [['history-scroll', 'List of cleans', '0'], ['zone-details', 'Clean', '0']]],
    ['wide', 'pl', true, [['history-scroll', 'Lista sprzątań', '0'], ['zone-details', 'Sprzątanie', '0']]],
    ['wide', 'en', false, [['history-scroll', 'List of cleans', '0'], ['zone-details', 'Clean', '0']]],
    ['medium', 'pl', false, [['history-scroll', 'Lista sprzątań', '0'], ['zone-details', 'Sprzątanie', '0']]],
  ])('names the zones that scroll in a %s card (%s, with a map: %s)', async (form, language, mapped, expected) => {
    scrolling('.history-scroll, .zone-details');
    const data = mapped ? {} : { usePastMap: () => pastMapOf({ kind: 'fallback', reason: 'missing' }) };
    const root = await mount(element(data, {}, language, form, true));
    expect(regions(root)).toEqual(expected);
    // Nothing inside them is a region of its own: the steps have a name for
    // where they scroll, but do not here.
    expect(root.querySelectorAll('[data-scroll-name]')).toHaveLength(4);
    expect(root.querySelector('.steps-list')!.hasAttribute('role')).toBe(false);
  });

  it('names no zone that does not scroll', async () => {
    const root = await mount(element({}, {}, 'en', 'wide', true));
    expect(regions(root)).toEqual([]);
  });

  // The notice alone: no zones, nothing that scrolls on its own.
  it('names nothing without a clean to show', async () => {
    scrolling('.history-scroll, .zone-details');
    const root = await mount(element({ history: page([]) }, {}, 'en', 'wide', true));
    expect(root.querySelector('.history')).not.toBeNull();
    expect(regions(root)).toEqual([]);
  });
});

describe('history map', () => {
  const FLOOR = { url: '/api/image_proxy/image.floor?token=a&_=1', name: 'Downstairs' };
  const opened = { recordId: full.record_id };
  const kept = full.past_map as Extract<PastMapPayload, { status: 'ready' }>;
  const [PET, OTHER] = kept.obstacles!.items;
  const floorOf = (id: string | null | undefined) => (id === full.map_entity ? FLOOR : null);
  const line = (root: ParentNode) => root.querySelector('.past-map .no-map')?.textContent;
  const ask = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.past-map .ask-pill');

  let debug: ReturnType<typeof vi.spyOn>;
  let photo: ReturnType<typeof vi.fn<DashboardData['obstaclePhoto']>>;

  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    photo = vi.fn<DashboardData['obstaclePhoto']>(() => Promise.resolve({ code: 'not_found' }));
  });

  /** The details of the opened clean, with the data the test changes. */
  const showMap = (
    data: Partial<DashboardData> = {},
    options: { form?: Form; fixed?: boolean; language?: string; preview?: boolean } = {},
  ) =>
    mount(
      element(
        { obstaclePhoto: photo, mapPicture: floorOf, ...data },
        opened,
        options.language,
        options.form,
        options.fixed,
        options.preview,
      ),
    );
  const image = (root: ParentNode) => root.querySelector<HTMLImageElement>('.past-map img.map');
  const loadMap = (root: ParentNode, width = 800, height = 600) =>
    act(() => {
      const img = image(root)!;
      Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
      img.dispatchEvent(new Event('load'));
    });
  const pins = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.map-pin')];
  const note = (root: ParentNode) => root.querySelector('.past-map-note, .no-map')?.textContent;
  const dialog = (root: ParentNode) => root.querySelector<HTMLDialogElement>('dialog')!;
  const message = (root: ParentNode) => root.querySelector('.viewer-message')?.textContent;
  const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
  const unavailable = (reason: PastMapView & { kind: 'fallback' }, more: { asking?: boolean; load?(): void } = {}): Partial<DashboardData> => ({
    usePastMap: () => pastMapOf(reason, more),
  });

  it('shows the kept map with pins', async () => {
    const usePastMap = vi.fn<DashboardData['usePastMap']>((_id, past) =>
      pastMapOf({ kind: 'ready', map: past as typeof kept }),
    );
    const mapPicture = vi.fn(floorOf);
    const root = await showMap({ usePastMap, mapPicture });
    expect(usePastMap).toHaveBeenCalledWith(full.record_id, full.past_map, true);
    expect(zoneParts(root)).toEqual([
      ['past-map'],
      ['clean-headline clean-head', 'section clean-facts', 'section past-steps'],
    ]);
    // The signed link as it came: nothing is added to it.
    expect(image(root)!.getAttribute('src')).toBe(kept.url);
    expect(image(root)!.alt).toBe('Map: this clean');
    await loadMap(root);
    expect(pins(root).map((pin) => pin.getAttribute('aria-label'))).toEqual([
      'Pet, accuracy 86%',
      'Obstacle',
      'Plastic bag, accuracy 79%',
    ]);
    expect(pins(root)[0].parentElement!.className).toBe('map-over');
    // No line under it, and the picture of another map is not asked for.
    expect(note(root)).toBeUndefined();
    expect(mapPicture).not.toHaveBeenCalled();
    expect(root.querySelector('.past-map .map-frame')).not.toBeNull();
  });

  it('draws no pins in the card editor', async () => {
    const root = await showMap({}, { preview: true });
    await loadMap(root);
    expect(pins(root)).toEqual([]);
    expect(lines()).toContain(
      'roborock-dashboard-card: obstacle markers: %s hidden: the card is shown in the card editor',
    );
  });

  it('draws no pins for a map that could not be placed', async () => {
    const usePastMap = () => pastMapOf({ kind: 'ready', map: { ...kept, obstacles: null } });
    const root = await showMap({ usePastMap });
    await loadMap(root);
    expect(image(root)).not.toBeNull();
    expect(pins(root)).toEqual([]);
  });

  it('a pin with a saved photo opens it and sends nothing', async () => {
    const root = await showMap();
    await loadMap(root);
    await settle(() => pins(root)[0].click());
    expect(dialog(root).open).toBe(true);
    // At once, from the link of the payload.
    const photoImage = dialog(root).querySelector<HTMLImageElement>('.viewer-picture img')!;
    expect(photoImage.getAttribute('src')).toBe(PET.photo_url);
    expect(photoImage.alt).toBe('Pet');
    expect(message(root)).toBeUndefined();
    expect(texts(dialog(root), '.viewer-line')).toEqual(['Accuracy 86%']);
    await settle();
    expect(photo).not.toHaveBeenCalled();
    expect(lines().join('\n')).not.toContain('authSig');
    expect(lines().join('\n')).not.toContain('asking for the photo');
  });

  it('says that a saved photo that does not load is not available, and asks nothing', async () => {
    const root = await showMap();
    await loadMap(root);
    await settle(() => pins(root)[0].click());
    await settle(() => {
      dialog(root).querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(message(root)).toBe('The photo is not available now');
    expect(photo).not.toHaveBeenCalled();
  });

  it('a pin with no saved photo never asks the robot, whatever its id', async () => {
    const obstacles = {
      ...kept.obstacles!,
      items: [{ ...OTHER, id: 'robot-id', photo_url: null }],
    };
    const usePastMap = () => pastMapOf({ kind: 'ready', map: { ...kept, obstacles } });
    const root = await showMap({ usePastMap });
    await loadMap(root);
    await settle(() => pins(root)[0].click());
    expect(message(root)).toBe('No photo');
    await settle();
    expect(photo).not.toHaveBeenCalled();
  });

  it('asks the robot for the map only if the first read of the clean brought the record', async () => {
    const usePastMap = vi.fn<DashboardData['usePastMap']>(() => pastMapOf({ kind: 'loading' }));
    const read: { current: Loadable<RecordPayload> } = {
      current: { status: 'error', code: 'unavailable' },
    };
    const data = { usePastMap, useRecord: () => read.current };
    const root = await mount(element(data, opened));
    // A push brings the record after the first read failed: it is not the opening read.
    read.current = {
      status: 'ready',
      data: { ...full, past_map: { status: 'pending' } },
      viaPush: true,
    };
    await mount(element(data, opened), root);
    expect(usePastMap.mock.calls.map((call) => call[2])).toEqual([false]);
  });

  it('asks for the map when the first read brings the record, and a push read changes nothing', async () => {
    const usePastMap = vi.fn<DashboardData['usePastMap']>(() => pastMapOf({ kind: 'loading' }));
    const read: { current: Loadable<RecordPayload> } = { current: { status: 'loading' } };
    const data = { usePastMap, useRecord: () => read.current };
    const root = await mount(element(data, opened));
    read.current = ready({ ...full, past_map: { status: 'pending' } });
    await mount(element(data, opened), root);
    expect(usePastMap.mock.calls.map((call) => call[2])).toEqual([true]);
    read.current = { ...ready({ ...full, past_map: { status: 'pending' } }), viaPush: true };
    await mount(element(data, opened), root);
    expect(usePastMap.mock.calls.map((call) => call[2])).toEqual([true, true]);
  });

  it('a pin without one says "no photo" and sends nothing', async () => {
    const root = await showMap();
    await loadMap(root);
    await settle(() => pins(root)[1].click());
    expect(dialog(root).open).toBe(true);
    expect(dialog(root).querySelector('h2')!.textContent).toBe('Obstacle');
    expect(message(root)).toBe('No photo');
    await settle();
    expect(message(root)).toBe('No photo');
    expect(photo).not.toHaveBeenCalled();
    expect(OTHER.photo_url).toBeNull();
    expect(OTHER.id).toBeNull();
  });

  it('gives the focus back to the pin when the view closes, as on Now', async () => {
    const root = await showMap();
    await loadMap(root);
    await settle(() => pins(root)[0].click());
    await settle(() => root.querySelector<HTMLButtonElement>('.viewer-back')!.click());
    await settle();
    expect(dialog(root).open).toBe(false);
    expect(document.activeElement).toBe(pins(root)[0]);
  });

  it.each<[PastMapReason, string, string, string | null]>([
    ['busy', 'en', 'The map of this clean could not be loaded now.', 'Try again'],
    ['refused', 'en', 'The map of this clean could not be loaded now.', 'Try again'],
    ['later', 'en', 'The map of this clean could not be loaded now.', 'Try again'],
    ['picture', 'en', 'The map of this clean could not be loaded now.', 'Try again'],
    ['not_asked', 'en', 'The map of this clean is not loaded yet.', 'Load the map'],
    ['unavailable', 'en', 'No map of this clean is kept.', null],
    ['missing', 'en', 'No map of this clean is kept.', null],
    ['saving_off', 'en', 'Keeping the maps of past cleans is switched off.', null],
    ['busy', 'pl', 'Nie udało się teraz wczytać mapy tego sprzątania.', 'Spróbuj ponownie'],
    ['not_asked', 'pl', 'Mapa tego sprzątania nie jest jeszcze wczytana.', 'Wczytaj mapę'],
    ['unavailable', 'pl', 'Nie ma zapisanej mapy tego sprzątania.', null],
    ['saving_off', 'pl', 'Zapisywanie map poprzednich sprzątań jest wyłączone.', null],
  ])('without the kept map only a line, never the map of today, with a button where a tap can help (%s, %s)', async (reason, language, text, button) => {
    const mapPicture = vi.fn(floorOf);
    const root = await showMap({ ...unavailable({ kind: 'fallback', reason }), mapPicture }, { language });
    expect(root.querySelector('.past-map.no-frame .map-frame')).toBeNull();
    expect(root.querySelector('.past-map img')).toBeNull();
    expect(mapPicture).not.toHaveBeenCalled();
    expect(line(root)).toBe(text);
    expect(root.querySelector('.no-map svg')).not.toBeNull();
    expect(ask(root)?.textContent ?? null).toBe(button);
    // The facts are still there.
    expect(root.querySelector('.clean-facts dl')).not.toBeNull();
  });

  it('a tap on the button asks once, which the button shows with its ring', async () => {
    const load = vi.fn();
    const root = await showMap(unavailable({ kind: 'fallback', reason: 'busy' }, { load }));
    await settle(() => ask(root)!.click());
    expect(load).toHaveBeenCalledTimes(1);
    const waiting = await showMap(unavailable({ kind: 'fallback', reason: 'busy' }, { load, asking: true }));
    expect(ask(waiting)!.textContent).toBe('Loading the map…');
    expect(ask(waiting)!.getAttribute('aria-disabled')).toBe('true');
    expect(ask(waiting)!.getAttribute('aria-busy')).toBe('true');
    expect(ask(waiting)!.querySelector('.control-spinner')).not.toBeNull();
    expect(line(waiting)).toBe('The map of this clean could not be loaded now.');
    const polish = await showMap(unavailable({ kind: 'fallback', reason: 'not_asked' }, { asking: true }), { language: 'pl' });
    expect(ask(polish)!.textContent).toBe('Wczytuję mapę…');
  });

  it('tells a screen reader of a failed opening and of each failed tap, in a region that was there', async () => {
    const { root, sent } = await live({ status: 'pending' });
    const region = root.querySelector('.past-map > .past-map-said')!;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');
    await settle(() => sent[0].reject({ code: 'busy' }));
    expect(root.querySelector('.past-map > .past-map-said')).toBe(region);
    expect(region.textContent).toBe('The map of this clean could not be loaded now.');
    // The same words again are put anew, which a region tells.
    const words = () => region.querySelector('.no-map span span')!;
    const first = words();
    await settle(() => ask(root)!.click());
    expect(words()).toBe(first);
    await settle(() => sent[1].reject({ code: 'busy' }));
    expect(words()).not.toBe(first);
    expect(words().textContent).toBe('The map of this clean could not be loaded now.');
    expect(root.querySelectorAll('[role="status"] .no-map')).toHaveLength(1);
  });

  it('draws no button in the card editor', async () => {
    const root = await showMap(unavailable({ kind: 'fallback', reason: 'busy' }), { preview: true });
    expect(line(root)).toBe('The map of this clean could not be loaded now.');
    expect(ask(root)).toBeNull();
  });

  it('says that the map could not be loaded when its picture does not load', async () => {
    const failedPictures = new Set<string>();
    const root = await showMap({ failedPictures });
    expect(image(root)!.getAttribute('src')).toBe(kept.url);
    await settle(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(failedPictures.has(kept.url)).toBe(true);
    // Not an empty frame nor another map: the line, the button and no pins.
    expect(root.querySelector('.past-map .map-frame')).toBeNull();
    expect(line(root)).toBe('The map of this clean could not be loaded now.');
    expect(ask(root)!.textContent).toBe('Try again');
    expect(lines()).toContain('roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s picture');
  });

  /** The card with the real hook, whose requests the test answers. */
  async function live(pastMap: PastMapPayload, failedPictures = new Set<string>(), open = true) {
    const sent: { resolve(value: unknown): void; reject(error: unknown): void }[] = [];
    const callWS = vi.fn(() => new Promise((resolve, reject) => sent.push({ resolve, reject })));
    const hass = fakeHass({ callWS: callWS as unknown as Hass['callWS'] });
    const read: { current: Loadable<RecordPayload> } = { current: ready({ ...full, past_map: pastMap }) };
    const data = {
      useRecord: () => (open ? read.current : { ...read.current, viaPush: true }),
      usePastMap: (id: number, past: PastMapPayload | undefined, ask: boolean) => usePastMap(hass, VACUUM, id, past, ask, failedPictures),
      failedPictures,
    } as Partial<DashboardData>;
    const root = await mount(element(data, opened));
    return { root, sent, callWS };
  }

  it('the same link, asked for again by a tap, is requested by a new picture', async () => {
    const failedPictures = new Set<string>();
    const { root, sent } = await live(kept, failedPictures);
    const first = image(root)!;
    await settle(() => {
      first.dispatchEvent(new Event('error'));
    });
    await settle(() => ask(root)!.click());
    await settle(() => sent[0].resolve(kept));
    expect(image(root)!.getAttribute('src')).toBe(kept.url);
    expect(image(root)).not.toBe(first);
    expect(failedPictures.size).toBe(0);
  });

  it.each<[string, (sent: { resolve(value: unknown): void }) => void, string]>([
    ['the map comes', (one) => one.resolve(kept), '.past-map .map-view'],
    // Not to the line: the live region tells its words already.
    ['there is no map', (one) => one.resolve({ status: 'unavailable' }), '.clean-head'],
  ])('keeps the focus on the button while it asks, and hands it on as %s', async (_name, answer, target) => {
    const { root, sent } = await live({ status: 'pending' }, new Set(), false);
    const button = ask(root)!;
    button.focus();
    await settle(() => button.click());
    expect(ask(root)).toBe(button);
    expect(document.activeElement).toBe(button);
    await settle(() => answer(sent[0]));
    await settle();
    expect(ask(root)).toBeNull();
    expect(document.activeElement).toBe(root.querySelector(target));
  });

  it('gives a focus on the map to the button when its picture fails', async () => {
    const root = await showMap();
    await loadMap(root);
    const view = root.querySelector<HTMLElement>('.past-map .map-view')!;
    view.tabIndex = -1;
    view.focus();
    await settle(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    await settle();
    expect(document.activeElement).toBe(ask(root));
  });

  it('gives a focus on the map to the heading when its picture fails and no button comes', async () => {
    const root = await showMap({}, { preview: true });
    await loadMap(root);
    const view = root.querySelector<HTMLElement>('.past-map .map-view')!;
    view.tabIndex = -1;
    view.focus();
    await settle(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    await settle();
    expect(ask(root)).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.clean-head'));
  });

  it('keeps an empty frame while the map is on its way', async () => {
    const root = await showMap({ usePastMap: () => pastMapOf({ kind: 'loading' }) });
    expect(image(root)).toBeNull();
    expect(root.querySelector('.past-map .map-frame .map-placeholder')).not.toBeNull();
    expect(texts(root, '.past-map [role="status"]')).toEqual(['', 'Loading…']);
    expect(note(root)).toBe('Loading…');
    expect(ask(root)).toBeNull();
  });

  it.each(['unknown_command', 'connection_lost'])(
    'still asks for the map when the first read was not answered (%s) and its repeat brings the record',
    async (code) => {
      const usePastMap = vi.fn<DashboardData['usePastMap']>(() => pastMapOf({ kind: 'loading' }));
      const read: { current: Loadable<RecordPayload> } = { current: { status: 'error', code } };
      const data = { usePastMap, useRecord: () => read.current };
      const root = await mount(element(data, opened));
      expect(usePastMap).not.toHaveBeenCalled();
      read.current = ready({ ...full, past_map: { status: 'pending' } });
      await mount(element(data, opened), root);
      expect(usePastMap.mock.calls.map((call) => call[2])).toEqual([true]);
    },
  );

  it('does not ask for the map when a push brings the record after an unanswered first read', async () => {
    const usePastMap = vi.fn<DashboardData['usePastMap']>(() => pastMapOf({ kind: 'loading' }));
    const read: { current: Loadable<RecordPayload> } = {
      current: { status: 'error', code: 'unknown_command' },
    };
    const data = { usePastMap, useRecord: () => read.current };
    const root = await mount(element(data, opened));
    read.current = {
      status: 'ready',
      data: { ...full, past_map: { status: 'pending' } },
      viaPush: true,
    };
    await mount(element(data, opened), root);
    expect(usePastMap.mock.calls.map((call) => call[2])).toEqual([false]);
  });

  it('the picture url stays the same across a re-read', async () => {
    // What the card keeps for as long as it lives.
    const memory = { pastMapShape: {}, pastMapZoom: { places: new Map(), volatile: true } };
    const root = await showMap(memory);
    await loadMap(root);
    const before = image(root)!;
    const src = before.getAttribute('src');
    // The record is read again after a push: a new payload with the same link.
    const again = { ...full, past_map: { ...kept, obstacles: { ...kept.obstacles! } } };
    await mount(element({ useRecord: () => ready(again), mapPicture: floorOf, ...memory }, opened), root);
    expect(image(root)).toBe(before);
    expect(image(root)!.getAttribute('src')).toBe(src);
    expect(image(root)!.getAttribute('src')).toBe(kept.url);
    expect(pins(root)).toHaveLength(3);
  });

  it.each<[Form, boolean]>([
    ['medium', true],
    ['wide', true],
    ['medium', false],
    ['narrow', false],
  ])('the map of a past clean zooms with the wheel in a fixed view (%s, fixed %s)', async (form, fixed) => {
    const root = await showMap({}, { form, fixed });
    // In Stage, which never scrolls: the map is no part of what scrolls.
    expect(root.querySelector('.past-map')!.parentElement!.className).toBe('zone-stage');
    await loadMap(root);
    const view = root.querySelector<HTMLElement>('.past-map .map-view')!;
    const wheel = (ctrlKey: boolean) => {
      const event = new WheelEvent('wheel', { deltaY: -100, ctrlKey, bubbles: true, cancelable: true });
      act(() => {
        view.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    // In a fixed view the wheel zooms, as on Now; elsewhere the browser scrolls the page.
    expect(wheel(false)).toBe(fixed);
    // Ctrl and the wheel zoom it everywhere.
    expect(wheel(true)).toBe(true);
  });

  it('History has its own shape memory and focus memory', async () => {
    const memory = newCardMemory();
    expect(memory.pastMapShape).not.toBe(memory.mapShape);
    expect(memory.pastMapZoom).not.toBe(memory.mapZoom);
    expect(memory.mapZoom.volatile).toBeUndefined();
    expect(memory.pastMapZoom.volatile).toBe(true);
    const root = await showMap({ pastMapShape: memory.pastMapShape, pastMapZoom: memory.pastMapZoom, mapShape: memory.mapShape, mapZoom: memory.mapZoom });
    await loadMap(root);
    // The shape of the kept map is not the one of the floor map shown on Now.
    expect(memory.pastMapShape.current).toMatchObject({ width: 800, height: 600 });
    expect(memory.mapShape.current).toBeUndefined();
    // Its zoom is kept in memory, per clean, and never written to the storage.
    await settle(() => root.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click());
    expect([...memory.pastMapZoom.places.keys()]).toEqual([`past:${VACUUM}:${full.record_id}`]);
    expect(memory.pastMapZoom.places.get(`past:${VACUUM}:${full.record_id}`)!.scale).toBeGreaterThan(1);
    expect(memory.mapZoom.places.size).toBe(0);
    expect(localStorage.length).toBe(0);
    // The pin with the focus is its own: Now's is another one.
    await settle(() => pins(root)[0].focus());
    expect(document.activeElement).toBe(pins(root)[0]);
  });
});

describe("History's arrange: the heading and the facts beside the map, or above the timeline", () => {
  const font = (size: string) => {
    document.documentElement.style.fontSize = size;
    onTestFinished(() => {
      document.documentElement.style.fontSize = '';
    });
  };
  const height = (box: Element, value: number, name = 'clientHeight') =>
    Object.defineProperty(box, name, { value, configurable: true });

  /**
   * The zones of a shell, 12px between the rows of the middle column. jsdom has
   * no layout: the heading and the facts are as high as the boards measured
   * them, in the middle column (`mid`, when Details is not cramped: tiles in a
   * row, rows in two columns) or in the third (`narrow`, cramped: 2×2, one
   * column, the heading on two lines), so that what `arrange` sets moves them.
   */
  function build({
    fixed = true,
    full = true,
    zones = 900,
    frame = true,
    legend = 0,
    clean = true,
    timeline = true,
    mid = [29, 234],
    narrow = [51, 394],
  }) {
    const shell = document.createElement('div');
    shell.className = ['shell', full ? 'wide full' : 'wide', fixed && 'fixed'].filter(Boolean).join(' ');
    shell.innerHTML = `<div class="zones zones-history" style="row-gap: 12px">
      <div class="zone-list"></div>
      <div class="zone-stage">${frame ? `<div class="past-map"><div class="map-frame"></div>${legend ? '<div class="map-legend" style="margin-top: 8px"></div>' : ''}</div>` : '<div class="past-map no-frame"><p class="no-map"></p></div>'}</div>
      <div class="zone-details" style="row-gap: 12px">${
        clean ? '<div class="clean-headline clean-head"></div><section class="clean-facts"></section>' : ''
      }${clean && timeline ? '<section class="past-steps"></section>' : ''}</div>
    </div>`;
    document.body.append(shell);
    const element = shell.querySelector<HTMLElement>('.zones')!;
    height(element, zones);
    const details = shell.querySelector<HTMLElement>('.zone-details')!;
    const where = () => (details.classList.contains('cramped') ? narrow : mid);
    const head = shell.querySelector('.clean-head');
    if (head) Object.defineProperty(head, 'offsetHeight', { get: () => where()[0], configurable: true });
    const facts = shell.querySelector('.clean-facts');
    if (facts) Object.defineProperty(facts, 'offsetHeight', { get: () => where()[1], configurable: true });
    const line = shell.querySelector('.past-map.no-frame');
    if (line) height(line, 18, 'offsetHeight');
    const rows = shell.querySelector('.map-legend');
    if (rows) height(rows, legend, 'offsetHeight');
    return element;
  }
  const cramped = (zones: HTMLElement) => zones.querySelector('.zone-details')!.classList.contains('cramped');

  // Not cramped: 16rem + 12 + 29 + 12 + 234 = 543. Cramped: 256 + 24 + 51 + 12 + 394 = 737.
  it.each([
    [900, false],
    [543, false],
    [542, true],
  ])('cramps where the map would get less than its minimum: zones of %spx, cramped %s', (zones, expected) => {
    const element = build({ zones });
    expect(arrangeHistory(element)).toBe(expected ? 'cramped' : 'not cramped');
    expect(cramped(element)).toBe(expected);
  });

  it('is the same with a legend under the map, which is in its minimum and may come after it', () => {
    expect([543, 542].map((zones) => arrangeHistory(build({ zones, legend: 16 })))).toEqual(['not cramped', 'cramped']);
  });

  it('un-cramps when the window grows past the bound of the third column', () => {
    const element = build({ zones: 500 });
    arrangeHistory(element);
    expect(cramped(element)).toBe(true);
    for (const [zones, expected] of [
      [736, true],
      [737, false],
    ] as const) {
      height(element, zones);
      expect(arrangeHistory(element)).toBe(expected ? 'cramped' : 'not cramped');
      expect(cramped(element)).toBe(expected);
    }
  });

  it('does not flip at the edge: between the two bounds it stays as it is', () => {
    const element = build({ zones: 600 });
    // Not cramped at 600 (≥ 543), and it stays so, again and again.
    for (let read = 0; read < 3; read += 1) {
      arrangeHistory(element);
      expect(cramped(element)).toBe(false);
    }
    // Cramped below 543; at 600 (< 737) it stays cramped, again and again.
    height(element, 542);
    arrangeHistory(element);
    height(element, 600);
    for (let read = 0; read < 3; read += 1) {
      arrangeHistory(element);
      expect(cramped(element)).toBe(true);
    }
  });

  it('measures in rem: a larger root font raises the minimum of the map', () => {
    font('20px');
    // 20rem = 320: 320 + 24 + 263 = 607.
    expect(arrangeHistory(build({ zones: 607 }))).toBe('not cramped');
    expect(arrangeHistory(build({ zones: 606 }))).toBe('cramped');
  });

  it('without a frame the line is the minimum', () => {
    // 18 + 24 + 263 = 305.
    expect(arrangeHistory(build({ zones: 305, frame: false }))).toBe('not cramped');
    expect(arrangeHistory(build({ zones: 304, frame: false }))).toBe('cramped');
  });

  it('without a timeline it un-cramps by the height measured cramped', () => {
    // Two columns; cramped the heading and the facts stand under the map in its
    // box, 2×2 and one column, as high as in the third column.
    const element = build({ zones: 500, timeline: false });
    arrangeHistory(element);
    expect(cramped(element)).toBe(true);
    height(element, 736);
    arrangeHistory(element);
    expect(cramped(element)).toBe(true);
    height(element, 737);
    arrangeHistory(element);
    expect(cramped(element)).toBe(false);
  });

  it.each([
    ['outside a fixed view', { fixed: false }],
    ['below three columns', { full: false }],
    ['while the record loads', { clean: false }],
  ])('is never cramped %s, and says nothing', (_name, options) => {
    const element = build({ zones: 300, ...options });
    element.querySelector('.zone-details')!.classList.add('cramped');
    expect(arrangeHistory(element)).toBeUndefined();
    expect(cramped(element)).toBe(false);
  });

  it('lets the map give way on the medium zones, as on Now', () => {
    font('40px');
    const element = build({ zones: 444, full: false });
    arrangeHistory(element);
    // 16rem alone is more than the zones: 55% of 444 - 12, as fitMap gives it.
    expect(element.style.getPropertyValue('--map-floor')).toBe('237px');
  });

  it('says its word once per change in the log, and nothing while the record loads', async () => {
    const line = 'roborock-dashboard-card: history details: %s';
    const said = () => vi.mocked(console.debug).mock.calls.filter(([text]) => text === line);
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'shell wide full fixed';
    const photoChanges = new PhotoChanges();
    const opened = { recordId: full.record_id };
    // The record loads: no heading, nothing to say.
    await mount(element({ photoChanges, useRecord: () => ({ status: 'loading' }) }, opened, 'en', 'wide', true), shell);
    expect(said()).toEqual([]);
    // jsdom has no layout: zones 0px high leave the map nothing, so cramped.
    await mount(element({ photoChanges }, opened, 'en', 'wide', true), shell);
    expect(said()).toEqual([[line, 'cramped']]);
    await mount(element({ photoChanges }, opened, 'en', 'wide', true), shell);
    expect(said()).toEqual([[line, 'cramped']]);
  });
});

describe('the patrols', () => {
  const patrol = (record_id: number, clean_type: string, raw_clean_type: number, more: Partial<RecordSummary> = {}) => ({
    ...at(record_id, 2026, 11, 5, 12, 5),
    duration_s: 420,
    area_m2: 0,
    cleaned_area_m2: 0,
    start_type: 'app',
    raw_start_type: 2,
    clean_type,
    raw_clean_type,
    result: 'completed' as const,
    patrol: true,
    ...more,
  });
  const video = patrol(21, 'video_patrol', 5);
  const pet = patrol(22, 'pet_patrol', 6, { begin: at(22, 2026, 11, 4, 18, 30).begin, result: 'interrupted' });
  const thing = patrol(23, 'unknown', 10, { begin: at(23, 2026, 11, 3, 9, 15).begin });
  const patrols = { records: [thing, video, pet], total: 3 };
  const both = page(fixture.records, { patrols });
  const opened: RecordPayload = {
    ...full,
    ...video,
    end: new Date(2026, 11, 5, 12, 12).toISOString(),
    finish_reason: 'patrol_success',
    raw_finish_reason: 114,
    events: [],
    past_map: { status: 'ready', url: '/api/roborock_dashboard/past_map/v/21?authSig=a', obstacles: null },
  };
  const tabs = (root: ParentNode) => texts(root, '.clean-tab');
  const chosen = (root: ParentNode) => texts(root, '.clean-tab[aria-checked="true"]');
  const tab = (root: ParentNode, name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('.clean-tab')].find((one) => one.textContent === name)!;
  const ids = (root: ParentNode) => rows(root).map((row) => Number(row.dataset.record));

  it.each([
    ['missing, as in an older integration', page(fixture.records)],
    ['not known yet', { status: 'loading' as const }],
    ['not there', { status: 'error' as const, code: 'unavailable' }],
  ])('no switch while patrols are %s, also with the view of patrols remembered', async (_name, history) => {
    const { root } = await show({ history }, { view: 'patrols' });
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    expect(ids(root)).toEqual(history.status === 'ready' ? fixture.records.map((one) => one.record_id) : []);
  });

  it('the switch stands first in List, the cleans chosen, and the patrols are not among them', async () => {
    const { root, open } = await show({ history: both });
    expect(root.querySelector('.zone-list')!.firstElementChild!.getAttribute('aria-label')).toBe('History');
    expect(tabs(root)).toEqual(['Cleans', 'Patrols', 'Statistics']);
    expect(chosen(root)).toEqual(['Cleans']);
    expect(ids(root)).toEqual(fixture.records.map((one) => one.record_id));
    await settle(() => tab(root, 'Patrols').click());
    expect(open).toHaveBeenCalledExactlyOnceWith('history', null, 'patrols');
  });

  it('lists the patrols by their kind, newest first, without the totals', async () => {
    const totals = { count: '321', area: null, time: null, hours: null };
    const { root } = await show(
      { history: both, facts: { ...noFacts(), totals } },
      { view: 'patrols' },
    );
    expect(root.querySelector('.totals')).toBeNull();
    expect(rows(root).map((row) => texts(row, '.record-line'))).toEqual([
      ['Video patrol', '7 min, App'],
      ['Pet patrol', '7 min, App'],
      ['Object patrol', '7 min, App'],
    ]);
    expect(rows(root)[0].getAttribute('aria-label')).toBe('12:05, Video patrol, 7 min, App, Completed');
    expect(root.querySelector('.history-scroll')!.getAttribute('data-scroll-name')).toBe('Patrols');
  });

  describe('what they come to', () => {
    const recorded = (more: Partial<StatisticsPayload>): Partial<DashboardData> => ({
      history: both,
      useStatistics: () => ready({ ...(statistics as StatisticsPayload), ...more }),
    });
    const said = (root: ParentNode) => [
      ...texts(root, '.totals .section-title, .totals .section-note'),
      ...texts(root, '.totals .stat-label, .totals .stat-value'),
    ];
    const some = { count: 4, duration: 1440, since: '2026-11-26', partial: false };

    it.each([
      ['en', some, ['Recorded patrols', 'since 26 November', 'Number', '4', 'Total time', '24 min']],
      ['pl', some, ['Zapisane patrole', 'od 26 listopada', 'Liczba', '4', 'Łączny czas', '24 min']],
      ['en', { ...some, partial: true }, ['Recorded patrols', 'since 26 November', 'Number', '4', 'Total time', 'at least 24 min']],
      ['pl', { ...some, partial: true }, ['Zapisane patrole', 'od 26 listopada', 'Liczba', '4', 'Łączny czas', 'co najmniej 24 min']],
      ['en', { ...some, duration: null, partial: true }, ['Recorded patrols', 'since 26 November', 'Number', '4', 'Total time', '–']],
      ['en', { ...some, since: '2025-11-26' }, ['Recorded patrols', 'since 26 November 2025', 'Number', '4', 'Total time', '24 min']],
    ])('stands above the list (%s, %o)', async (language, found, words) => {
      const { root } = await show(recorded({ patrols: found }), { view: 'patrols' }, language);
      expect(said(root)).toEqual(words);
      const section = root.querySelector('.totals')!;
      expect(section.closest('.history-scroll')).toBeNull();
      const row = root.querySelector('.record')!;
      expect(section.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it.each<[string, Partial<DashboardData>]>([
      ['loads', { history: both }],
      ['was refused', { history: both, useStatistics: () => ({ status: 'error', code: 'unavailable' }) }],
      ['has none', recorded({ patrols: null })],
      // An integration 0.20.0, which tells the rest of the statistics.
      ['does not name them', recorded({ patrols: undefined })],
    ])('is left out while the read %s', async (_name, data) => {
      const { root } = await show(data, { view: 'patrols' });
      expect(root.querySelector('.totals')).toBeNull();
      expect(rows(root)).toHaveLength(3);
    });

    it('is asked for only while the patrols are shown', async () => {
      const useStatistics = vi.fn(() => ready(statistics as StatisticsPayload));
      const root = await mount(element({ history: both, useStatistics }));
      expect(useStatistics).toHaveBeenLastCalledWith(false);
      expect(root.querySelector('.totals')).toBeNull();
      await mount(element({ history: both, useStatistics }, { view: 'patrols' }), root);
      expect(useStatistics).toHaveBeenLastCalledWith(true);
    });

    it('says in the log, on a change, why it is not there', async () => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
      const memory = { photoChanges: new PhotoChanges() };
      const root = await mount(element({ ...memory, history: both }, { view: 'patrols' }));
      const read = async (data: Partial<DashboardData>) =>
        mount(element({ ...memory, ...data }, { view: 'patrols' }), root);
      await read(recorded({ patrols: some }));
      await read(recorded({ patrols: { ...some, count: 5 } }));
      await read(recorded({ patrols: null }));
      await read(recorded({ patrols: null, readable: false }));
      await read({ history: both, useStatistics: () => ({ status: 'error', code: 'unavailable' }) });
      const lines = debug.mock.calls.map(([line, ...words]) => String(line).replace('%s', String(words[0])));
      const told = lines.filter((line) => line.includes('recorded patrols'));
      expect(told.map((line) => line.split('recorded patrols: ')[1])).toEqual([
        'shown',
        'none',
        'not readable',
        'not there (unavailable)',
      ]);
    });
  });

  it('in Polish the results agree with a patrol', async () => {
    const { root } = await show({ history: both }, { view: 'patrols' }, 'pl');
    expect(tabs(root)).toEqual(['Sprzątania', 'Patrole', 'Statystyki']);
    expect(rows(root).map((row) => row.getAttribute('aria-label'))).toEqual([
      '12:05, Patrol wideo, 7 min, Aplikacja, Ukończony',
      '18:30, Patrol zwierząt, 7 min, Aplikacja, Przerwany',
      '09:15, Patrol obiektów, 7 min, Aplikacja, Ukończony',
    ]);
    const clean = await show({ useRecord: () => ready(opened) }, { recordId: 21 }, 'pl');
    expect(texts(clean.root, '.result-mark')).toEqual(['Ukończony']);
    expect(texts(clean.root, '.past-steps p')).toEqual(['Robot nie zapisał kroków tego patrolu.']);
  });

  it('offers older ones by the total of the view shown', async () => {
    const history = page(fixture.records, { patrols: { ...patrols, total: 25 } });
    expect(button((await show({ history })).root, 'Show older')).toBeUndefined();
    const loadMore = vi.fn();
    const { root } = await show({ history, loadMore }, { view: 'patrols' });
    await settle(() => button(root, 'Show older')!.click());
    expect(loadMore).toHaveBeenCalledTimes(1);
    const more = page(fixture.records, { total: 25, patrols });
    expect(button((await show({ history: more }, { view: 'patrols' })).root, 'Show older')).toBeUndefined();
  });

  it('says of patrols what the list says of cleans', async () => {
    const history = { ...page(fixture.records, { complete: false, patrols }), moreError: 'failed' };
    const { root } = await show({ history }, { view: 'patrols' });
    expect(texts(root, '.notice')).toEqual([
      'Loading older patrols',
      'Older patrols could not be loaded. This list may be out of date.',
    ]);
    const none = page([], { patrols: { records: [], total: 1 } });
    expect(texts((await show({ history: none }, { view: 'patrols' })).root, '.notice')).toEqual(['No patrols yet.']);
  });

  it.each<Form>(['narrow', 'wide'])('with patrols only, the cleans are empty under the switch (%s)', async (form) => {
    const history = page([], { patrols });
    const useRecord = vi.fn(() => ready(opened));
    const root = await mount(element({ history, useRecord }, {}, 'en', form));
    expect(tabs(root)).toEqual(['Cleans', 'Patrols', 'Statistics']);
    expect(texts(root, '.notice')).toEqual([t('history.empty')]);
    expect(useRecord).not.toHaveBeenCalled();
    // The switch is the same element with something to list: it keeps the focus.
    const group = root.querySelector('[role="radiogroup"]');
    await mount(element({ history, useRecord }, { view: 'patrols' }, 'en', form), root);
    expect(root.querySelector('[role="radiogroup"]')).toBe(group);
    expect(ids(root)).toEqual([21, 22, 23]);
  });

  it('tries again from an empty list of cleans', async () => {
    const retryMore = vi.fn();
    const history = { ...page([], { patrols: { ...patrols, total: 25 } }), moreError: 'unavailable' };
    const { root } = await show({ history, retryMore });
    await settle(() => button(root, 'Try again')!.click());
    expect(retryMore).toHaveBeenCalledTimes(1);
  });

  it('shows the newest record of the view beside the list', async () => {
    const useRecord = vi.fn<DashboardData['useRecord']>(() => ready(full));
    const root = await mount(element({ history: both, useRecord }, {}, 'en', 'wide'));
    expect(useRecord.mock.lastCall).toEqual([completed.record_id, false]);
    await mount(element({ history: both, useRecord }, { view: 'patrols' }, 'en', 'wide'), root);
    expect(useRecord.mock.lastCall).toEqual([21, false]);
    expect(root.querySelector('.record[aria-current]')!.getAttribute('data-record')).toBe('21');
    expect(root.querySelector('.zones-history')!.children[2].getAttribute('data-scroll-name')).toBe('Patrol');
  });

  it.each([
    ['en', 'Map: this patrol', 'The recorded route of a patrol may be incomplete.'],
    ['pl', 'Mapa: tego patrolu', 'Zapisana trasa patrolu może być niepełna.'],
  ])('the map of an opened patrol is shown as that of a clean, with a line under it (%s)', async (language, name, line) => {
    const usePastMap = vi.fn<DashboardData['usePastMap']>((_id, past) => pastMapOf({ kind: 'ready', map: past as never }));
    const { root } = await show(
      { history: both, useRecord: () => ready(opened), usePastMap },
      { view: 'patrols', recordId: 21 },
      language,
    );
    expect(usePastMap).toHaveBeenCalledWith(21, opened.past_map, true);
    const image = root.querySelector<HTMLImageElement>('.past-map img.map')!;
    expect([image.getAttribute('src'), image.alt]).toEqual([(opened.past_map as { url: string }).url, name]);
    expect(texts(root, '.past-map-note')).toEqual([line]);
  });

  it.each([
    ['with photos', [2, 1], true, false, ['Show photos (3)']],
    ['without photos', undefined, true, false, []],
    // A tap may ask the vacuum: not in the editor of the card.
    ['in the editor of the card', [2, 1], true, true, []],
    // Only a patrol has any.
    ['of a clean', [2, 1], false, false, []],
  ])('the map of a patrol offers its photos: %s', async (_case, photos, patrol, preview, offered) => {
    const map = { ...(opened.past_map as object), photos } as never;
    const data = { history: both, useRecord: () => ready({ ...opened, patrol }), usePastMap: () => pastMapOf({ kind: 'ready', map }) };
    const root = await mount(element(data, { view: 'patrols', recordId: 21 }, 'en', 'narrow', false, preview));
    expect(texts(root, '.patrol-photos-ask')).toEqual(offered);
  });

  it('while its map is asked for the frame says so, without the line of its route', async () => {
    const { root } = await show(
      { history: both, useRecord: () => ready(opened), usePastMap: () => pastMapOf({ kind: 'loading' }) },
      { view: 'patrols', recordId: 21 },
    );
    expect(texts(root, '.past-map-note')).toEqual(['Loading…']);
  });

  it.each([
    ['en', 'unavailable', 'No map of this patrol is kept.', null],
    ['pl', 'busy', 'Nie udało się teraz wczytać mapy tego patrolu.', 'Spróbuj ponownie'],
    ['en', 'busy', 'The map of this patrol could not be loaded now.', 'Try again'],
    ['en', 'not_asked', 'The map of this patrol is not loaded yet.', 'Load the map'],
    ['pl', 'not_asked', 'Mapa tego patrolu nie jest jeszcze wczytana.', 'Wczytaj mapę'],
    ['en', 'saving_off', 'Keeping the maps of past cleans is switched off.', null],
  ] as const)('without its map a line says so, never the map of today (%s, %s)', async (language, reason, line, button) => {
    const mapPicture = vi.fn(() => ({ url: '/floor', name: 'Downstairs' }));
    const { root } = await show(
      {
        history: both,
        useRecord: () => ready({ ...opened, map_entity: 'image.map' }),
        usePastMap: () => pastMapOf({ kind: 'fallback', reason }),
        mapPicture,
      },
      { view: 'patrols', recordId: 21 },
      language,
    );
    expect(texts(root, '.zone-stage .no-map')).toEqual([line]);
    expect(texts(root, '.zone-stage .ask-pill')).toEqual(button === null ? [] : [button]);
    expect(root.querySelector('.past-map.no-frame .no-map svg')).not.toBeNull();
    expect(mapPicture).not.toHaveBeenCalled();
  });

  it('an opened patrol has rows only', async () => {
    const { root } = await show(
      { history: both, useRecord: () => ready(opened) },
      { view: 'patrols', recordId: 21 },
    );
    expect(root.querySelector('.stat')).toBeNull();
    expect(rowFacts(root)).toEqual([
      ['Time', '7 min, until 12:12'],
      ['Started from', 'App'],
      ['Type', 'Video patrol'],
    ]);
    expect(texts(root, '.past-steps p')).toEqual(['The vacuum recorded no steps for this patrol.']);
  });

  it('each list has a box of its own, so that neither starts where the other was scrolled', async () => {
    const root = await mount(element({ history: both }));
    const box = root.querySelector('.history-scroll');
    await mount(element({ history: both }, { view: 'patrols' }), root);
    expect(root.querySelector('.history-scroll')).not.toBe(box);
  });

  it('names the kind of the record it shows by itself in the log', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await mount(element({ history: both }, { view: 'patrols' }, 'en', 'wide'));
    const lines = debug.mock.calls.map(([line, ...words]) => String(line).replace('%s', String(words[0])));
    expect(lines.filter((line) => line.includes('as stored'))).toEqual([
      'roborock-dashboard-card: showing the newest patrol as stored, without asking the robot',
    ]);
  });

  describe('the statistics', () => {
    const none = { patrols: { records: [], total: 0 } };
    const figures = ready<StatisticsPayload>(statistics);
    const [TIME, ROOMS, SEEN] = ['Cleans over time', 'Rooms', 'Most frequent obstacles'];
    const [ERRORS, PARTS] = ['Errors', 'When to replace parts'];
    const filter: Part = { key: 'filter', percent: 19, used: 122, life: 150, left: 0.19, hoursLeft: 28, text: null, overdue: false, soon: true };
    const worn = { ...noFacts(), parts: [filter] };

    it.each([
      ['cleans', page(fixture.records, none)],
      ['no clean', page([], none)],
    ])('are offered without a patrol too, with %s', async (_name, history) => {
      const { root, open } = await show({ history });
      expect(tabs(root)).toEqual(['Cleans', 'Statistics']);
      expect(chosen(root)).toEqual(['Cleans']);
      await settle(() => tab(root, 'Statistics').click());
      expect(open).toHaveBeenCalledExactlyOnceWith('history', null, 'statistics');
    });

    it.each<Form>(['narrow', 'medium', 'wide'])('take the place of the cleans under the same switch (%s)', async (form) => {
      const useRecord = vi.fn(() => ready(full));
      const useStatistics = vi.fn(() => figures);
      const root = await mount(element({ history: both, useRecord, useStatistics }, {}, 'en', form));
      expect(useStatistics).toHaveBeenLastCalledWith(false);
      const group = root.querySelector('[role="radiogroup"]');
      useRecord.mockClear();
      await mount(element({ history: both, useRecord, useStatistics }, { view: 'statistics' }, 'en', form), root);
      expect(useStatistics).toHaveBeenLastCalledWith(true);
      expect(root.querySelector('[role="radiogroup"]')).toBe(group);
      expect(chosen(root)[0]).toBe('Statistics');
      expect(root.querySelectorAll('.zones-statistics .over-time')).toHaveLength(1);
      // No clean is read, listed or shown beside them, and no totals.
      expect(useRecord).not.toHaveBeenCalled();
      expect(root.querySelector('.record, .totals, .past-map, .clean-head')).toBeNull();
      await mount(element({ history: both, useRecord, useStatistics }, {}, 'en', form), root);
      expect(useStatistics).toHaveBeenLastCalledWith(false);
      expect(rows(root)).toHaveLength(fixture.records.length);
    });

    it('keep the chosen month while the cleans are shown', async () => {
      const at = (view: HistoryView) =>
        element({ history: both, useStatistics: () => figures }, { view }, 'en', 'narrow');
      const root = await mount(at('statistics'));
      await settle(() => tab(root, 'Month').click());
      await settle(() => root.querySelector<HTMLElement>('.bar')!.click());
      await mount(at('cleans'), root);
      expect(root.querySelector('.bar')).toBeNull();
      await mount(at('statistics'), root);
      expect(texts(root, '.period-title')).toEqual(['November']);
    });

    it.each<[Form, string[][], (string | null)[]]>([
      ['narrow', [[TIME], [ROOMS, SEEN], [ERRORS, PARTS]], ['Statistics', `${ROOMS}, ${SEEN}`, `${ERRORS}, ${PARTS}`]],
      ['medium', [[TIME, ERRORS, PARTS], [ROOMS, SEEN], []], [`${TIME}, ${ERRORS}, ${PARTS}`, `${ROOMS}, ${SEEN}`, null]],
      ['wide', [[TIME], [ROOMS, SEEN], [ERRORS, PARTS]], ['Statistics', `${ROOMS}, ${SEEN}`, `${ERRORS}, ${PARTS}`]],
    ])('have their sections in columns of their own (%s)', async (form, titles, names) => {
      const root = await mount(
        element({ history: both, useStatistics: () => figures, facts: worn }, { view: 'statistics' }, 'en', form),
      );
      const zones = [...root.querySelectorAll('.zones-statistics > *')];
      expect(zones.map((zone) => texts(zone, '.section-title'))).toEqual(titles);
      expect(zones.map((zone) => zone.getAttribute('data-scroll-name') ?? null)).toEqual(names);
    });

    it.each<Form>(['medium', 'wide'])('name no column without a section (%s)', async (form) => {
      const bare = ready<StatisticsPayload>({ ...statistics, maps: [], obstacles: null, errors: null, pace: null });
      const root = await mount(element({ history: both, useStatistics: () => bare }, { view: 'statistics' }, 'en', form));
      const names = [...root.querySelectorAll('[data-scroll-name]')].map((one) => one.getAttribute('data-scroll-name'));
      expect(new Set(names)).toEqual(new Set(['Statistics']));
      expect(texts(root, '.section-title')).toEqual([TIME]);
    });

    it('log once which sections stand beside the bars, and why one does not', async () => {
      const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
      const memory = { photoChanges: new PhotoChanges() };
      const log = (): string[] =>
        debug.mock.calls
          .map(([line, ...words]) => String(line).replace('%s', String(words[0])))
          .filter((line) => line.includes('beside the cleans over time'));
      const show = (data: StatisticsPayload, into?: HTMLElement) =>
        mount(
          element({ ...memory, history: both, useStatistics: () => ready(data), facts: worn }, { view: 'statistics' }),
          into,
        );
      const root = await show(statistics);
      await show({ ...statistics, pace: 12 }, root);
      expect(log()).toEqual(['roborock-dashboard-card: statistics beside the cleans over time: rooms, obstacles, errors, parts']);
      await show({ ...statistics, maps: [], pace: null }, root);
      expect(log().at(-1)).toMatch(/: no rooms \(no room known\), obstacles, errors, no parts \(no pace yet\)$/);
      await show({ ...statistics, since: null }, root);
      expect(log()).toHaveLength(2);
    });
  });

  /** The card at a width, on History, with what `history` sends. */
  async function inCard(width: number, first: HistoryPayload) {
    stubWidth(width);
    const fake = fakeConnection();
    const callWS = vi.fn((message: { record_id?: number }) =>
      Promise.resolve(patrols.records.some((one) => one.record_id === message.record_id) ? opened : full),
    );
    const root = await mount(
      <Shell
        hass={fakeHass({
          connection: fake.connection,
          callWS: callWS as unknown as ReturnType<typeof fakeHass>['callWS'],
        })}
        entityId={VACUUM}
        name="Robot"
        state="docked"
        stateText="Docked"
        panels={PANELS}
        t={t}
      />,
    );
    const send = (payload: HistoryPayload) => settle(() => fake.latest('history').send(payload));
    await settle(() => fake.latest('live').send(idle));
    await send(first);
    await settle(() => button(root, 'History')!.click());
    return { root, send };
  }

  describe.each([500, 1100])('in the card at %s px', (width) => {
    it.each<[string, (root: ParentNode) => HTMLElement]>([
      ['the switch', (root) => tab(root, 'Patrols')],
      ['the row of a patrol', (root) => rows(root)[1]],
    ])('the last patrol goes with the focus on %s: the focus goes to what took the place', async (_name, target) => {
      const { root, send } = await inCard(width, both.data);
      await settle(() => tab(root, 'Patrols').click());
      target(root).focus();
      await send(page(fixture.records).data);
      expect(root.querySelector('[role="radiogroup"]')).toBeNull();
      expect(document.activeElement).toBe(rows(root)[0]);

      await send(both.data);
      target(root).focus();
      await send(page([]).data);
      expect(document.activeElement).toBe(root.querySelector('.notice'));
      expect(document.activeElement!.textContent).toBe(t('history.empty'));
    });

    it('the last patrol that goes takes no focus that is elsewhere', async () => {
      const { root, send } = await inCard(width, both.data);
      button(root, 'Now')!.focus();
      await send(page(fixture.records).data);
      expect(document.activeElement).toBe(button(root, 'Now'));
    });

    it('an opened clean stays as patrols come, though they were shown before', async () => {
      const { root, send } = await inCard(width, both.data);
      await settle(() => tab(root, 'Patrols').click());
      await send(page(fixture.records).data);
      await settle(() => rows(root)[1].click());
      await send(both.data);
      if (width === 500) {
        await settle(() => back(root)!.click());
      }
      expect(chosen(root)).toEqual(['Cleans']);
      expect(ids(root)).toEqual(fixture.records.map((one) => one.record_id));
    });

    it('a list chosen anew takes no focus to the row of a record opened before', async () => {
      const { root } = await inCard(width, both.data);
      await settle(() => tab(root, 'Patrols').click());
      await settle(() => rows(root)[1].click());
      if (width === 500) {
        await settle(() => back(root)!.click());
      }
      // As in Safari, where a click gives a button no focus.
      (document.activeElement as HTMLElement).blur();
      await settle(() => tab(root, 'Cleans').click());
      await settle(() => tab(root, 'Patrols').click());
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('an opened clean stays when its own list is chosen again', async () => {
    const { root } = await inCard(1100, both.data);
    await settle(() => rows(root)[1].click());
    await settle(() => tab(root, 'Cleans').click());
    expect(root.querySelector('.record[aria-current]')!.getAttribute('data-record')).toBe(String(interrupted.record_id));
  });

  it.each([
    [500, 'narrow'],
    [1100, 'wide'],
  ])('in the card at %s px: another view closes the opened record, and Now opens the cleans (%s)', async (width) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { root } = await inCard(width, both.data);
    const phone = width === 500;
    await settle(() => tab(root, 'Patrols').click());
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: history shows the %s', 'patrols');
    await settle(() => rows(root)[1].click());
    // The view stays through Back, and through a visit to another tab.
    if (phone) {
      await settle(() => back(root)!.click());
      expect(document.activeElement).toBe(rows(root)[1]);
    } else {
      expect(root.querySelector('.record[aria-current]')!.getAttribute('data-record')).toBe('22');
    }
    await settle(() => button(root, 'Now')!.click());
    await settle(() => button(root, 'History')!.click());
    expect(chosen(root)).toEqual(['Patrols']);
    // Another view: the record that was open is closed.
    await settle(() => tab(root, 'Cleans').click());
    expect(ids(root)).toEqual(fixture.records.map((one) => one.record_id));
    expect(root.querySelectorAll('.record[aria-current]')).toHaveLength(phone ? 0 : 1);
    await settle(() => tab(root, 'Patrols').click());
    expect(back(root)).toBeUndefined();
    expect(root.querySelector('.record[aria-current]')?.getAttribute('data-record')).toBe(phone ? undefined : '21');
    // The last clean of Now, whatever was looked at before.
    await settle(() => button(root, 'Now')!.click());
    await settle(() => button(root, 'Details')!.click());
    if (phone) {
      await settle(() => back(root)!.click());
    }
    expect(chosen(root)).toEqual(['Cleans']);
  });
});
