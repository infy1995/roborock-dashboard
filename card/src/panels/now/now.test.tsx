import { STYLES } from '../../styles/styles';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import history from '../../../../tests/fixtures/websocket/history.json';
import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import liveSchedules from '../../../../tests/fixtures/websocket/live_schedules.json';
import record from '../../../../tests/fixtures/websocket/record.json';
import statistics from '../../../../tests/fixtures/websocket/statistics.json';
import type { DashboardData, Nav, PanelProps } from '../../card/panels';
import { controlState } from '../../data/controls';
import { gridOf, roomAt, type RoomGrid } from '../../data/map-rooms';
import type { MapView } from '../../data/map-view';
import type { VacuumFacts } from '../../data/facts';
import { PhotoChanges } from '../../data/photo-changes';
import type { HistoryPayload, LivePayload, MapRoomsPayload, RecordPayload, RecordSummary, StatisticsPayload, TimelineEvent } from '../../data/types';
import { formatTime } from '../../format/dates';
import { groupSteps } from '../../format/steps';
import { createTranslator } from '../../i18n';
import { nextModel, type MapModel } from '../../map/model';
import { drawingOf, rows } from '../../testing/maps';
import { button, mount, noFacts, noSchedules, settle, texts, pastMapOf } from '../../testing/fake-hass';
import { mapViewOf } from '../../testing/map-view';
import { areaOf, HOUSE, HOUSE_FRAME, houseGrid, ROOM_ZONE } from '../../testing/zones';
import { placeZone } from '../../data/zones';
import { ErrorNotice } from '../../ui/notice';
import type { RoomChoice } from '../../ui/room-choice';
import commands from '../../../../tests/fixtures/websocket/commands.json';
import { arrange, NowPanel } from '.';

/** The open page of the suggestion for the rooms, without a room. */
const suggestionOf = () => ({
  state: 'open', goal: 'usual', rooms: [], minutes: { quick: null, usual: null, thorough: null }, sameAsUsual: [], basic: false,
  changes: new Map(), tooMany: 0, open: vi.fn(), setGoal: vi.fn(), change: vi.fn(), keep: vi.fn(), sent: vi.fn(), close: vi.fn(),
  names: {}, language: 'en', modes: [], status: 'ready', read: vi.fn(), known: true, saving: false, blocked: false, save: vi.fn(),
});

// Watched, not replaced.
vi.mock('../../format/steps', { spy: true });

// What the blocks and the map log is tested with them.
beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const t = createTranslator('en');
const records = (history as HistoryPayload).records;
const begin = new Date(2026, 11, 5, 17, 31).getTime() / 1000;
const active: LivePayload = { ...(liveActive as unknown as LivePayload), begin };
const idle = liveIdle as unknown as LivePayload;

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const list = (items: RecordSummary[], complete = true) =>
  ready<HistoryPayload>({ records: items, total: items.length, complete });
const picture = { url: '/api/image_proxy/image.map?token=a&_=1', name: 'Downstairs' };

it.each([
  ['the clean in progress', active, '.steps'],
  ['the last clean', idle, '.last-steps'],
])('names the gentle suction in the steps of %s', async (_name, live, where) => {
  const events: TimelineEvent[] = [
    { time: begin, type: 'segment_clean_start', raw_type: 0, values: { '2': 16, '3': 5, '4': 25 } },
  ];
  const past: RecordPayload = { ...(record as unknown as RecordPayload), events };
  const cleaning = { ...live.cleaning!, modes: ['vac_and_mop', 'vacuum'] };
  const root = await mount(
    element({ live: ready({ ...live, events, cleaning }), useRecord: () => ready(past) }),
  );
  expect(texts(root, `${where} .step-detail`)).toEqual(['Vac & Mop, suction: gentle, water: low, 5']);
});

/** Something for every block of List. */
const FULL_FACTS: VacuumFacts = {
  ...noFacts(),
  progress: '45 %',
  progressValue: 45,
  station: [],
  drying: '40 min',
  warnings: [{ key: 'dirty_water_full' }],
  parts: [{ key: 'filter', percent: 93, used: 12, life: 150, left: 0.92, hoursLeft: null, text: null, overdue: false, soon: false }],
  partsUnknown: false,
  partsUnread: [],
  totals: { count: '321', area: '4567 m²', time: '89 h', hours: 89 },
  currentRoom: null,
};

type Layout = Pick<PanelProps, 'form' | 'full' | 'fixed'>;

function element(
  data: Partial<DashboardData> = {},
  nav: Partial<Nav> = {},
  language = 'en',
  layout: Partial<Layout> = {},
  open: Nav['open'] = () => {},
) {
  return (
    <NowPanel
      data={{
        live: ready(active),
        history: list(records),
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
        ...data,
      }}
      nav={{ panel: 'now', recordId: null, view: 'cleans', available: () => true, open, ...nav }}
      t={createTranslator(language)}
      form="narrow"
      language={language}
      {...layout}
    />
  );
}

async function show(
  data: Partial<DashboardData>,
  nav: Partial<Nav> = {},
  language = 'en',
  layout: Partial<Layout> = {},
) {
  const open = vi.fn();
  const root = await mount(element(data, nav, language, layout, open));
  return { root, open };
}

const headline = (root: ParentNode) => root.querySelector('.this-clean-room')?.textContent;
const labels = (root: ParentNode) => texts(root, '.step-label');
const BLOCKS = ['now-warnings', 'controls', 'routines', 'this-clean', 'station', 'previous-cleans', 'parts', 'map-frame', 'no-map', 'steps', 'next-clean', 'last-clean'];
/** The classes that name the blocks of each zone, in the order of the page. */
const zones = (root: ParentNode) =>
  ['list', 'stage', 'details'].map((zone) =>
    [...root.querySelector(`.zone-${zone}`)!.children].map((block) => BLOCKS.find((name) => block.classList.contains(name))),
  );
const lines = (): string[] => vi.mocked(console.debug).mock.calls.map((call: unknown[]) => call.join(' '));

describe('now panel while cleaning', () => {
  it('the running clean shows all its steps, titled Timeline with its note', async () => {
    const small: TimelineEvent[] = [1, 2, 3, 4, 5].map((n) => ({
      time: begin + 1000 + n,
      type: 'unknown',
      raw_type: 100 + n,
      values: {},
    }));
    const { root } = await show({ live: ready({ ...active, events: [...active.events, ...small] }) });
    const timeline = root.querySelector('.zone-details > .steps')!;
    expect(timeline.querySelector('h3')?.textContent).toBe('Timeline');
    expect(timeline.querySelector('.section-note')?.textContent).toBe(`since ${formatTime(begin)}, all steps`);
    // Every step, oldest first, without a button for the earlier ones, also on a phone.
    expect(button(root, 'Show earlier')).toBeUndefined();
    expect(labels(root)).toEqual([
      'Start: Living room',
      'Kitchen, in progress',
      'Unknown step (99)',
      ...[1, 2, 3, 4, 5].map((n) => `Unknown step (${100 + n})`),
    ]);
  });

  it('groups the steps only when they change', async () => {
    vi.mocked(groupSteps).mockClear();
    const root = await mount(element());
    await mount(element({ live: ready({ ...active, area_m2: 15 }) }), root);
    expect(groupSteps).toHaveBeenCalledTimes(1);
    await mount(element({ live: ready({ ...active, events: [...active.events] }) }), root);
    expect(groupSteps).toHaveBeenCalledTimes(2);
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
    const { root } = await show({ live: ready({ ...active, room_id: ids.at(-1)!, events }) }, {}, language);
    expect(headline(root)).toBe(title);
    expect(labels(root)).toEqual(steps);
  });

  it('a docked Now has no state heading: the state is the header\'s pill', async () => {
    const { root } = await show({ live: ready(idle), stateText: 'zadokowany' }, {}, 'pl');
    expect(root.querySelector('h2')).toBeNull();
    expect(root.textContent).not.toContain('adokowany');
  });

  it('says that a model without a live timeline reports no steps', async () => {
    const { root } = await show({ live: ready({ ...active, supports_live: false, events: [] }) });
    expect(headline(root)).toBe('Kitchen');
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
    expect(root.querySelector('.this-clean h3')?.textContent).toBe(`To sprzątanie, od ${formatTime(begin)}`);
    expect(root.querySelector('.steps h3')?.textContent).toBe('Przebieg');
    expect(labels(root)).toContain('Kitchen, w trakcie');
  });

  it('while cleaning, the dock with the row Maintenance alone and earlier cleans stay', async () => {
    const waits = ready({ ...active, notes: { ...active.notes!, off_peak: true } });
    const { root } = await show({ facts: FULL_FACTS, live: waits }, {}, 'en', { form: 'medium' });
    expect(texts(root, '.zone-list h3')).toEqual([
      `This clean, since ${formatTime(begin)}`,
      'Dock',
      'Before that',
    ]);
    // Its other rows and its buttons are the docked state's.
    expect([...root.querySelector('.station')!.children].map((one) => one.classList[0])).toEqual(['section-head', 'setting-row']);
    expect(texts(root, '.maintenance .setting-option-note')).toEqual(['Everything is fine']);
    // The cleans that began before this one, the newest finished one included.
    expect(root.querySelectorAll('.previous-cleans li')).toHaveLength(3);
  });

  it.each([
    ['loads', { status: 'loading' as const }],
    ['failed', { status: 'error' as const, code: 'unavailable' }],
    ['is empty', list([])],
  ])('while cleaning, Earlier is left out while the history %s', async (_name, state) => {
    const { root } = await show({ history: state, facts: FULL_FACTS });
    expect(root.querySelector('.previous-cleans')).toBeNull();
    // The History tab says why; Now has no notice of it while cleaning.
    expect(root.querySelector('.notice')).toBeNull();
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

  it('shows the last clean in Details, with Details as the action of its head', async () => {
    const { root, open } = await show({ ...between, history: list(shuffled) });
    expect(root.querySelector('h2')).toBeNull();
    const clean = root.querySelector('.zone-details > .last-clean')!;
    expect(clean.querySelector('h3')?.textContent).toBe('Last clean');
    expect(texts(clean, '.last-clean-headline > span')).toEqual([
      `Today, ${formatTime(records[0].begin)}, 25 m² in 15 min`,
      'Completed',
    ]);
    const details = clean.querySelector<HTMLButtonElement>('.section-head > button')!;
    expect(details.textContent).toBe('Details');
    await settle(() => details.click());
    expect(open).toHaveBeenCalledWith('history', records[0].record_id, 'cleans');
  });

  it('puts a clean without a begin behind the others', async () => {
    const unknown = { ...records[2], record_id: 1, begin: null };
    for (const items of [
      [unknown, records[1]],
      [records[1], unknown],
    ]) {
      const { root, open } = await show({ ...between, history: list(items) });
      await settle(() => button(root, 'Details')!.click());
      expect(open).toHaveBeenCalledWith('history', records[1].record_id, 'cleans');
    }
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
  ])('says in the place of the last clean that the history is %s', async (_name, state, text) => {
    const { root } = await show({ ...between, history: state });
    expect(root.querySelector('h2')).toBeNull();
    expect(texts(root, '.zone-details [role]')).toEqual([text]);
    expect(button(root, 'Details')).toBeUndefined();
    expect(root.querySelector('.previous-cleans')).toBeNull();
  });
});

describe('the zones of Now', () => {
  it.each<Layout['form']>(['narrow', 'split', 'medium', 'wide'])('has no totals, which stand in History (%s)', async (form) => {
    for (const live of [ready(idle), ready(liveActive as unknown as LivePayload)]) {
      const { root } = await show({ facts: FULL_FACTS, live }, {}, 'en', { form });
      expect(root.querySelector('.totals')).toBeNull();
    }
  });

  it('the blocks of each state are in their zones, in the DOM order of Tab', async () => {
    const facts = FULL_FACTS;
    const mapPicture = () => picture;
    const root = await mount(element({ facts, mapPicture }, {}, 'en', { form: 'medium' }));
    expect(zones(root)).toEqual([
      ['now-warnings', 'this-clean', 'station', 'previous-cleans'],
      ['map-frame'],
      ['steps'],
    ]);
    await mount(element({ facts, mapPicture, live: ready(idle) }, {}, 'en', { form: 'medium' }), root);
    expect(zones(root)).toEqual([
      ['now-warnings', 'station', 'previous-cleans'],
      ['map-frame'],
      ['last-clean'],
    ]);
    // The phone has the same tree; the stylesheet orders its blocks.
    await mount(element({ facts, mapPicture, live: ready(idle) }, {}, 'en', { form: 'narrow' }), root);
    expect(zones(root)[0]).toEqual(['now-warnings', 'station', 'previous-cleans']);
    expect([...root.querySelectorAll('.zones > * > [class*="part-"]')].map((block) => [...block.classList].find((name) => name.startsWith('part-')))).toEqual([
      'part-warnings',
      'part-station',
      'part-last-clean',
    ]);
    // List and Details are named for when they scroll; Details leaves it to its block.
    expect(root.querySelector('.zone-list')!.getAttribute('data-scroll-name')).toBe('Now');
    expect(root.querySelector('.zone-details')!.getAttribute('data-scroll-name')).toBe('Details of the clean');
    expect(root.querySelector('.zone-details')!.classList.contains('inner')).toBe(true);
    expect(root.querySelector('.zone-stage')!.hasAttribute('data-scroll-name')).toBe(false);
  });

  it('Earlier is in Details on full, else after the dock', async () => {
    const facts = FULL_FACTS;
    const place = (root: ParentNode) => {
      const earlier = root.querySelector('.previous-cleans')!;
      return [earlier.parentElement!.classList[0], earlier.previousElementSibling?.classList.item(1)];
    };
    let root = await mount(element({ facts }, {}, 'en', { form: 'wide', full: true }));
    expect(place(root)).toEqual(['zone-details', 'steps']);
    root = await mount(element({ facts }, {}, 'en', { form: 'wide' }));
    expect(place(root)).toEqual(['zone-list', 'station']);
    root = await mount(element({ facts, live: ready(idle) }, {}, 'en', { form: 'wide', full: true }));
    expect(place(root)).toEqual(['zone-details', 'last-clean']);
    root = await mount(element({ facts, live: ready(idle) }, {}, 'en', { form: 'medium' }));
    expect(place(root)).toEqual(['zone-list', 'station']);
    // In one place only.
    expect(root.querySelectorAll('.previous-cleans')).toHaveLength(1);
  });

  it('the focus in Earlier follows it to its new place when a clean starts and when the form crosses full', async () => {
    const moved = () => lines().filter((line) => line.includes('Earlier moved'));
    const root = await mount(element({ live: ready(idle) }, {}, 'en', { form: 'medium' }));
    // The second clean of "Before that" (records[2], as records[0] is the last clean).
    const row = () => root.querySelector<HTMLElement>(`.previous-cleans [data-record="${records[2].record_id}"]`);
    row()!.focus();
    // A clean starts: "Before that" stays where it is and still lists it.
    await mount(element({}, {}, 'en', { form: 'medium' }), root);
    expect(document.activeElement).toBe(row());
    // The form crosses full: to Details.
    await mount(element({}, {}, 'en', { form: 'wide', full: true }), root);
    expect(root.querySelector('.zone-details .previous-cleans')).not.toBeNull();
    expect(document.activeElement).toBe(row());
    expect(moved()).toEqual([
      'roborock-dashboard-card: Earlier moved with the focus; focus to %s the same clean',
    ]);
    // A clean no longer listed: the section itself, which Tab does not stop at.
    root.querySelector<HTMLElement>(`.previous-cleans [data-record="${records[0].record_id}"]`)!.focus();
    await mount(element({ live: ready(idle) }, {}, 'en', { form: 'wide', full: false }), root);
    const section = root.querySelector<HTMLElement>('.previous-cleans')!;
    expect(document.activeElement).toBe(section);
    expect(section.tabIndex).toBe(-1);
    // Focus elsewhere stays there.
    const details = button(root, 'Details')!;
    details.focus();
    await mount(element({ live: ready(idle) }, {}, 'en', { form: 'wide', full: true }), root);
    expect(document.activeElement).toBe(details);
    expect(moved()).toHaveLength(2);
  });

  it('the focus on a clean of Earlier that became the last clean goes to Earlier, or to its Details where Earlier went', async () => {
    const went = () => lines().filter((line) => line.includes('Before that with the focus went'));
    const full = { form: 'wide', full: true } as const;
    const row = (root: ParentNode, id: number) =>
      root.querySelector<HTMLElement>(`.previous-cleans [data-record="${id}"]`);
    // A clean ends before the history has it: the newest of "Before that" is the
    // last clean, and "Before that" stays in its place with the others.
    let root = await mount(element({}, {}, 'en', full));
    row(root, records[0].record_id)!.focus();
    await mount(element({ live: ready(idle) }, {}, 'en', full), root);
    expect(row(root, records[0].record_id)).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.previous-cleans'));
    // A row that stays keeps it.
    row(root, records[2].record_id)!.focus();
    await mount(element({ live: ready(idle), history: list(records.slice(1)) }, {}, 'en', full), root);
    expect(document.activeElement).toBe(row(root, records[2].record_id));
    expect(went()).toEqual(['roborock-dashboard-card: a clean of Before that with the focus went; focus to %s Before that']);
    // It was the only one: "Before that" goes, and the focus to the Details of that clean.
    for (const layout of [full, { form: 'medium' } as const]) {
      document.body.replaceChildren();
      root = await mount(element({ history: list(records.slice(0, 1)) }, {}, 'en', layout));
      row(root, records[0].record_id)!.focus();
      await mount(element({ live: ready(idle), history: list(records.slice(0, 1)) }, {}, 'en', layout), root);
      expect(root.querySelector('.previous-cleans')).toBeNull();
      expect(document.activeElement).toBe(button(root, 'Details'));
    }
    expect(went().slice(1)).toEqual([
      'roborock-dashboard-card: a clean of Before that with the focus went; focus to %s Details',
      'roborock-dashboard-card: a clean of Before that with the focus went; focus to %s Details',
    ]);
    // A clean that is not the last one either, and "Before that" itself, leave nothing to go to.
    for (const focused of ['row', 'section'] as const) {
      document.body.replaceChildren();
      root = await mount(element({ history: list(records.slice(0, 1)) }, {}, 'en', full));
      (focused === 'row' ? row(root, records[0].record_id)! : root.querySelector<HTMLElement>('.previous-cleans')!).focus();
      await mount(element({ history: list([]) }, {}, 'en', full), root);
      expect(document.activeElement).toBe(document.body);
    }
    expect(went()).toHaveLength(3);
  });

  it('keeps the warnings first and the rest when they come and go', async () => {
    for (const live of [idle, active]) {
      const quiet = { ...FULL_FACTS, warnings: [] };
      const root = await mount(element({ facts: quiet, live: ready(live), mapPicture: () => picture }, {}, 'en', { form: 'wide' }));
      const list = root.querySelector('.zone-list')!;
      const before = [...list.children];
      await mount(element({ facts: FULL_FACTS, live: ready(live), mapPicture: () => picture }, {}, 'en', { form: 'wide' }), root);
      expect(list.firstElementChild!.classList.contains('now-warnings')).toBe(true);
      expect(texts(list, '.now-warnings li')).toEqual(['Dirty water tank fullEmpty the tank and seat it firmly.']);
      [...list.children].slice(1).forEach((child, index) => expect(child).toBe(before[index]));
      await mount(element({ facts: quiet, live: ready(live), mapPicture: () => picture }, {}, 'en', { form: 'wide' }), root);
      [...list.children].forEach((child, index) => expect(child).toBe(before[index]));
    }
  });

  it('keeps the zones, the map and the dock as a clean starts and ends', async () => {
    const data = { facts: FULL_FACTS, mapPicture: () => picture };
    const root = await mount(element({ ...data, live: ready(idle) }, {}, 'en', { form: 'wide', fixed: true }));
    const kept = () => ['.zones', '.zone-details', 'img.map', '.station', '.maintenance'].map((selector) => root.querySelector(selector));
    const before = kept();
    expect(before).not.toContain(null);
    await mount(element(data, {}, 'en', { form: 'wide', fixed: true }), root);
    kept().forEach((found, index) => expect(found).toBe(before[index]));
    await mount(element({ ...data, live: ready(idle) }, {}, 'en', { form: 'wide', fixed: true }), root);
    kept().forEach((found, index) => expect(found).toBe(before[index]));
  });

  it('opens Settings at the group Maintenance, also with the controls hidden and during a clean', async () => {
    for (const data of [{ live: ready(idle) }, { live: ready(active) }, { live: ready(idle), controls: null }]) {
      const open = vi.fn();
      const settingsGroups = new Map([['vacuum.robot', 'floor' as const]]) as DashboardData['settingsGroups'];
      const { root } = await show({ ...data, facts: FULL_FACTS, settingsGroups }, { open });
      root.querySelector<HTMLElement>('.maintenance')!.click();
      expect(open.mock.calls).toEqual([['settings']]);
      expect(settingsGroups.get('vacuum.robot')).toBe('maintenance');
    }
  });

  it('shows the next clean above the last one, also without controls, and not during a clean', async () => {
    const { schedules } = liveSchedules as unknown as LivePayload;
    const useSchedules = vi.fn(noSchedules().useSchedules);
    const given = (live: LivePayload) => element({ live: ready({ ...live, schedules }), controls: null, useSchedules });
    const root = await mount(given(idle));
    expect(zones(root)[2]).toEqual(['next-clean', 'last-clean']);
    expect(lines().find((line) => line.includes('Now shows'))).toContain('next clean');
    // Asked for once the zones are seen.
    expect(useSchedules.mock.calls[0]).toEqual([null]);
    expect(useSchedules).toHaveBeenLastCalledWith('now');
    const last = root.querySelector('.last-clean');
    const unread = { ...schedules!, status: 'unasked' as const, next: null, uncounted: 0, entries: [] };
    await mount(element({ live: ready({ ...idle, schedules: unread }), controls: null, useSchedules }), root);
    expect(zones(root)[2]).toEqual(['last-clean']);
    expect(root.querySelector('.last-clean')).toBe(last);
    // Also while it shows nothing, but not on a vacuum without a list of them.
    expect(useSchedules).toHaveBeenLastCalledWith('now');
    await mount(element({ live: ready({ ...idle, schedules: null }), controls: null, useSchedules }), root);
    expect(useSchedules).toHaveBeenLastCalledWith(null);
    await mount(given(idle), root);
    button(root, 'Schedule')!.focus();
    await mount(given(active), root);
    expect(zones(root)[2]).toEqual(['steps']);
    expect(document.activeElement).toBe(root.querySelector('.this-clean'));
  });

  it('says what Now shows, once for each change', async () => {
    const memory = new PhotoChanges();
    const said = () => lines().filter((line) => line.includes('Now shows'));
    const root = await mount(element({ facts: FULL_FACTS, photoChanges: memory, mapPicture: () => picture }));
    await mount(element({ facts: FULL_FACTS, photoChanges: memory, mapPicture: () => picture }), root);
    await mount(element({ facts: noFacts(), photoChanges: memory, live: ready(idle), history: list([]) }), root);
    await mount(null, root);
    await mount(element({ facts: noFacts(), photoChanges: memory, live: ready(idle), history: list([]) }), root);
    expect(said()).toEqual([
      'roborock-dashboard-card: Now shows: %s this clean, station (maintenance fine), before that',
      'roborock-dashboard-card: Now shows: %s station (maintenance unknown), no map',
    ]);
  });
});

describe('what the vacuum says of its map', () => {
  const said = (map: 'dock_moved' | 'map_changed' | null) => ({ ...active.notes!, map });
  const MOVED = 'The vacuum reports that the dock is not where the map shows it. Check the map in the Roborock app.';

  it.each<Layout['form']>(['narrow', 'wide'])('stands under the warnings, above the sections, and is none (%s)', async (form) => {
    for (const live of [active, idle]) {
      const { root } = await show({ facts: FULL_FACTS, live: ready({ ...live, notes: said('dock_moved') }) }, {}, 'en', { form });
      const line = root.querySelector<HTMLElement>('.map-note')!;
      expect(line.textContent).toBe(MOVED);
      expect(line.previousElementSibling!.classList.contains('now-warnings')).toBe(true);
      expect(line.nextElementSibling!.classList.contains('section')).toBe(true);
      expect(texts(root, '.now-warnings li').join()).not.toContain('map');
      // Text alone: nothing announces it, and no icon or colour marks it.
      expect(line.children).toHaveLength(0);
      expect([line.hasAttribute('role'), line.hasAttribute('aria-live')]).toEqual([false, false]);
      expect(line.className).toBe('control-note map-note part-map-note');
    }
    expect(lines().filter((line) => line.includes('Now shows')).at(-1)).toContain('map note');
  });

  it('says it in Polish, and the other reason', async () => {
    const text = async (map: 'dock_moved' | 'map_changed', language: string) =>
      (await show({ live: ready({ ...idle, notes: said(map) }) }, {}, language)).root.querySelector('.map-note')!.textContent;
    expect(await text('map_changed', 'en')).toBe('The vacuum reports that the map has changed a lot. Check it in the Roborock app.');
    expect(await text('dock_moved', 'pl')).toBe('Robot zgłasza, że stacja stoi w innym miejscu niż na mapie. Sprawdź mapę w aplikacji Roborock.');
    expect(await text('map_changed', 'pl')).toBe('Robot zgłasza, że mapa bardzo się zmieniła. Sprawdź ją w aplikacji Roborock.');
  });

  it.each([
    ['none', said(null)],
    ['an older integration', undefined],
    ['one this card does not know', said('other' as 'dock_moved')],
  ])('takes no place without one: %s', async (_, notes) => {
    const { root } = await show({ live: ready({ ...idle, notes }) });
    expect(root.querySelector('.map-note')).toBeNull();
    expect(root.querySelector('.zone-list')!.textContent).not.toContain('Roborock app');
  });
});

describe('on patrol', () => {
  const BEFORE = 'The map from before the patrol. It does not show where the vacuum is.';
  const patrol: LivePayload = { ...idle, state: 'patrol', map_entity: 'image.map', map_before_patrol: true, map_rooms_version: null, obstacles: null, rooms: {} };

  it('says under the picture of the last map what it is', async () => {
    const { root } = await show({ live: ready(patrol), mapPicture: () => picture });
    const line = root.querySelector('.zone-stage > .map-note')!;
    expect(line.textContent).toBe(BEFORE);
    expect(line.previousElementSibling!.classList.contains('map-frame')).toBe(true);
    expect(root.querySelector('.map-pin, .map-room, .map-hint')).toBeNull();
    expect(lines().filter((said) => said.includes('Now shows')).at(-1)).toContain('patrol');
  });

  it('says so also after the patrol, as long as that map is shown', async () => {
    const { root } = await show({ live: ready({ ...patrol, state: 'returning_home' }), mapPicture: () => picture });
    expect(root.querySelector('.zone-stage > .map-note')!.textContent).toBe(BEFORE);
  });

  it('says nothing of a map that is not there, nor of the one the vacuum tells', async () => {
    expect((await show({ live: ready(patrol) })).root.querySelector('.zone-stage')!.textContent).toBe('No map. It appears here once Home Assistant provides it.');
    for (const kept of [false, undefined]) {
      const { root } = await show({ live: ready({ ...patrol, map_before_patrol: kept }), mapPicture: () => picture });
      expect(root.querySelector('.zone-stage .map-note')).toBeNull();
    }
  });
});

describe('what else the vacuum says that is no fault', () => {
  it('puts the wait for off-peak hours in the Dock, which it alone shows', async () => {
    const notes = { ...active.notes!, off_peak: true, off_peak_from: '22:00' };
    const { root } = await show({ live: ready({ ...idle, notes }), facts: noFacts() });
    expect(texts(root, '.station dl > div')).toEqual(['Chargingto full from 22:00']);
    expect(lines().filter((line) => line.includes('Now shows')).at(-1)).toContain('station');
  });
});

describe('now panel map', () => {
  const mapPicture = () => vi.fn<DashboardData['mapPicture']>(() => picture);
  const image = (root: ParentNode) => root.querySelector<HTMLImageElement>('img.map');

  it('asks for the picture of the entity the live data names', async () => {
    const asked = mapPicture();
    await show({ mapPicture: asked, live: ready({ ...active, map_entity: 'image.map' }) });
    expect(asked).toHaveBeenCalledWith('image.map');
  });

  it.each([
    ['cleaning', active],
    ['idle', idle],
  ])('shows the map in Stage, %s', async (_, live) => {
    const { root } = await show({ mapPicture: mapPicture(), live: ready(live) });
    expect(image(root)?.getAttribute('src')).toBe(picture.url);
    expect(image(root)?.alt).toBe('Map: Downstairs');
    expect(root.querySelector('.zone-stage > .map-frame')).not.toBeNull();
    expect(root.querySelector('.no-map')).toBeNull();
  });

  it('without a map, after a failed picture and for a temporary reason Stage shows No map, No map and the placeholder', async () => {
    const failedPictures = new Set<string>();
    const stage = (root: ParentNode) => root.querySelector('.zone-stage')!;
    // No map entity, or a reason that does not pass.
    let root = await mount(element({ live: ready({ ...active, map_entity: null }) }));
    expect(texts(stage(root), '.no-map')).toEqual(['No map. It appears here once Home Assistant provides it.']);
    expect(stage(root).querySelector('.no-map svg')).not.toBeNull();
    expect(stage(root).querySelector('.map-frame')).toBeNull();
    // A picture that fails: "Now" draws again and says so; the empty frame stays, taking no room.
    root = await mount(element({ mapPicture: () => picture, failedPictures }));
    expect(stage(root).querySelector('.no-map')).toBeNull();
    await act(() => {
      image(root)!.dispatchEvent(new Event('error'));
    });
    expect(failedPictures.has(picture.url)).toBe(true);
    expect(texts(stage(root), '.no-map')).toEqual(['No map. It appears here once Home Assistant provides it.']);
    expect(stage(root).querySelector('.map-frame')!.childElementCount).toBe(0);
    // Held for a while (not connected, or waiting for the picture): the placeholder keeps the room.
    root = await mount(element({ mapPicture: () => 'held' }));
    expect(stage(root).querySelector('.no-map')).toBeNull();
    expect(stage(root).querySelector('.map-placeholder')).not.toBeNull();
    // In Polish.
    root = await mount(element({ live: ready({ ...idle, map_entity: null }) }, {}, 'pl'));
    expect(texts(stage(root), '.no-map')).toEqual(['Brak mapy. Pojawi się tu, gdy Home Assistant ją udostępni.']);
  });

  it('keeps one tree while idle, with and without a picture', async () => {
    const root = await mount(element({ live: ready(idle), mapPicture: () => null }));
    const clean = root.querySelector('.last-clean')!;
    const details = button(root, 'Details')!;
    details.focus();
    for (const current of [picture, null]) {
      await mount(element({ live: ready(idle), mapPicture: () => current }), root);
      expect(root.querySelector('.last-clean')).toBe(clean);
      expect(button(root, 'Details')).toBe(details);
      expect(document.activeElement).toBe(details);
    }
  });

  it.each([
    { state: 'cleaning', live: active },
    { state: 'idle', live: idle },
  ])('shows the map as far zoomed as it was left, $state', async ({ live }) => {
    // Off the middle, so that the place it was moved to counts, not only the scale.
    const places = new Map([['image.map', { scale: 2, x: 0.25, y: 0.75 }]]);
    const { root } = await show({
      mapPicture: mapPicture(),
      mapZoom: { places },
      live: ready({ ...live, map_entity: 'image.map' }),
    });
    expect(root.querySelector<HTMLElement>('.map-zoom')!.style.transform).toBe(
      'translate(0%, -100%) scale(2)',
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
  /** `live` null: while the live data loads. */
  const fixedElement = (live: LivePayload | null, fixed: boolean | undefined, language = 'en') =>
    element(
      { live: live === null ? { status: 'loading' } : ready(live), facts: { ...noFacts(), drying: '40 min' } },
      {},
      language,
      { form: 'wide', fixed },
    );

  const region = (root: ParentNode, selector: string) => {
    const box = root.querySelector<HTMLElement>(selector)!;
    return ['tabindex', 'role', 'aria-label'].map((name) => box.getAttribute(name));
  };

  it.each([
    ['.zone-list', active, 'en', 'Now'],
    ['.zone-list', idle, 'pl', 'Teraz'],
    ['.steps-list', active, 'en', 'Timeline'],
    ['.steps-list', active, 'pl', 'Przebieg'],
    ['.zone-details', active, 'en', 'Details of the clean'],
    ['.zone-details', idle, 'pl', 'Szczegóły sprzątania'],
  ])('names %s as a region only while the stylesheet lets it scroll (case %#)', async (selector, live, language, name) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(records[0].end!));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const root = await mount(fixedElement(live, true, language));
    expect(root.querySelector(selector)!.getAttribute('data-scroll-name')).toBe(name);
    expect(region(root, selector)).toEqual([null, null, null]);
    // Scrolling, it becomes one at the next render.
    root.querySelector<HTMLElement>(selector)!.style.overflowY = 'auto';
    await mount(fixedElement(live, false, language), root);
    expect(region(root, selector)).toEqual(['0', 'region', name]);
    root.querySelector<HTMLElement>(selector)!.style.overflowY = 'visible';
    await mount(fixedElement(live, true, language), root);
    expect(region(root, selector)).toEqual([null, null, null]);
  });

  it('makes the box of the steps a list that scrolls only while it holds steps', async () => {
    const empty = { ...active, events: [] };
    const root = await mount(fixedElement(empty, true));
    // The notice alone: no list, no name, so no floor of 10rem for it (arrange).
    const box = root.querySelector<HTMLElement>('.zone-details > .steps .secondary')!.parentElement!;
    expect(box.textContent).toBe(t('now.no_steps'));
    expect([box.className, box.getAttribute('data-scroll-name')]).toEqual(['steps-empty', null]);
    // Steps come: the same box (the steps follow it) becomes the list, a region where it scrolls.
    box.style.overflowY = 'auto';
    await mount(fixedElement(active, true), root);
    expect(root.querySelector('.zone-details > .steps .timeline')!.parentElement).toBe(box);
    expect([box.className, region(root, '.steps-list')]).toEqual(['steps-list', ['0', 'region', 'Timeline']]);
    // Another clean without steps yet: the box is no region any longer.
    await mount(fixedElement({ ...empty, begin: begin + 3600 }, true), root);
    expect([box.className, box.getAttribute('data-scroll-name')]).toEqual(['steps-empty', null]);
    expect(['tabindex', 'role', 'aria-label'].map((name) => box.getAttribute(name))).toEqual([null, null, null]);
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
    // The timeline and Details, either of which may be what scrolls.
    const root = await mount(fixedElement(active, false));
    expect(set.mock.calls).toEqual([[500], [500]]);
    // A new message of the integration with the same steps.
    await mount(fixedElement({ ...active, events: [...active.events] }, false), root);
    expect(set).toHaveBeenCalledTimes(2);
    await mount(fixedElement(active, true), root);
    expect(set).toHaveBeenCalledTimes(4);
    const added = { ...active.events.at(-1)!, time: active.events.at(-1)!.time + 30 };
    await mount(fixedElement({ ...active, events: [...active.events, added] }, true), root);
    expect(set).toHaveBeenCalledTimes(6);
    // At rest Details follows nothing.
    await mount(fixedElement(idle, true), root);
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
    // The timeline scrolls on its own, as in a fixed view that fits.
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((found, pseudo) =>
      found.matches('.steps-list') ? ({ overflowY: 'auto' } as CSSStyleDeclaration) : real.call(window, found, pseudo),
    );
    const root = await mount(fixedElement(active, true));
    const scrollUp = async () => {
      top = 0;
      await act(() => {
        root.querySelector('.steps-list')!.dispatchEvent(new Event('scroll'));
      });
    };
    await scrollUp();
    set.mockClear();
    // The live data goes and comes back with the same clean: it stays where the user left it.
    await mount(fixedElement(null, true), root);
    expect(root.querySelector('.steps')).toBeNull();
    await mount(fixedElement(active, true), root);
    expect(set).not.toHaveBeenCalled();
    // Another clean began meanwhile: it starts at its newest step.
    await scrollUp();
    await mount(fixedElement(null, true), root);
    expect(console.debug).not.toHaveBeenCalledWith(NEW_CLEAN);
    await mount(fixedElement({ ...active, begin: begin + 3600 }, true), root);
    expect(set).toHaveBeenCalledWith(500);
    expect(console.debug).toHaveBeenCalledWith(NEW_CLEAN);
  });
});

describe('what the zones tell the stylesheet', () => {
  const font = (size: string) => {
    document.documentElement.style.fontSize = size;
    onTestFinished(() => {
      document.documentElement.style.fontSize = '';
    });
  };
  const height = (box: Element, value: number, name = 'clientHeight') =>
    Object.defineProperty(box, name, { value, configurable: true });

  /**
   * The zones in a shell: List with or without warnings, and Details with a
   * block whose steps start `head` px below its top (without steps what it holds ends
   * `note` px below it), "Before that" `before` and the
   * next clean `next` px high.
   */
  function build({
    fixed = true,
    full = false,
    zones = 1000,
    list = 1000,
    warnings = null as number | null,
    head = 84 as number | null,
    note = 60,
    before = 0,
    next = 0,
    noMap = false,
  }) {
    const shell = document.createElement('div');
    shell.className = ['shell', full ? 'wide full' : 'medium', fixed && 'fixed'].filter(Boolean).join(' ');
    shell.innerHTML = `<div class="zones" style="row-gap: 16px">
      <div class="zone-list" style="row-gap: 12px">${warnings === null ? '' : '<section class="now-warnings"></section>'}<section class="parts"></section></div>
      <div class="zone-stage">${noMap ? '<p class="no-map"></p>' : ''}</div>
      <div class="zone-details inner" style="row-gap: 12px">${next ? '<section class="next-clean"></section>' : ''}<section class="steps" style="padding-bottom: 16px">${
        head === null
          ? '<div class="steps-empty"><p class="secondary"></p></div>'
          : '<div class="steps-list" data-scroll-name="Steps"><ol class="timeline"></ol></div>'
      }</section>${before ? '<section class="previous-cleans"></section>' : ''}</div>
    </div>`;
    document.body.append(shell);
    const element = shell.querySelector<HTMLElement>('.zones')!;
    height(element, zones);
    height(shell.querySelector('.zone-list')!, list);
    const warning = shell.querySelector('.now-warnings');
    if (warning) height(warning, warnings!, 'offsetHeight');
    const block = shell.querySelector<HTMLElement>('.steps')!;
    block.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    const steps = shell.querySelector('.steps-list');
    if (steps) steps.getBoundingClientRect = () => ({ top: 100 + head! }) as DOMRect;
    const empty = shell.querySelector('.steps-empty');
    if (empty) empty.getBoundingClientRect = () => ({ bottom: 100 + note }) as DOMRect;
    const none = shell.querySelector('.no-map');
    if (none) height(none, 28, 'offsetHeight');
    const previous = shell.querySelector('.previous-cleans');
    if (previous) height(previous, before, 'offsetHeight');
    const coming = shell.querySelector('.next-clean');
    if (coming) height(coming, next, 'offsetHeight');
    return element;
  }
  const list = (zones: HTMLElement) => zones.querySelector<HTMLElement>('.zone-list')!;
  const details = (zones: HTMLElement) => zones.querySelector<HTMLElement>('.zone-details')!;

  it.each([
    [null, 100, '', false, ''],
    [100, 500, '', false, '112px'],
    [130, 300, '', true, ''],
    [100, 300, '', false, '112px'],
    [100, 300, '20px', true, ''],
  ])(
    'warnings %spx in a List %spx high, root font %s: crowded %s, room for the warnings %s',
    (warnings, height, size, crowded, room) => {
      font(size);
      const zones = build({ warnings, list: height });
      arrange(zones);
      expect(list(zones).classList.contains('crowded')).toBe(crowded);
      expect(list(zones).style.getPropertyValue('--warnings-room')).toBe(room);
      // Not the list's padding, which would also hold for the pins of the map.
      expect(list(zones).style.scrollPaddingTop).toBe('');
    },
  );

  it.each([
    // Medium: 16rem of map + 16 + 84 of head + 10rem of steps + 16 below them = 532.
    [false, 532, 84, 0, '', false, '260px'],
    [false, 531, 84, 0, '', true, ''],
    [false, 600, 84, 0, '20px', true, ''],
    // Three columns: 64 + 10rem + 16, then 12 and "Before that" of 222 = 474.
    [true, 474, 64, 222, '', false, '240px'],
    [true, 473, 64, 222, '', true, ''],
    [true, 300, 64, 0, '', false, '240px'],
    // Without steps the block keeps its own height, 60 + 16: under a map of 55% (91 + 16 + 76), and 76 + 12 + 222.
    [false, 183, null, 0, '', false, '76px'],
    [false, 182, null, 0, '', true, ''],
    [true, 310, null, 222, '', false, '76px'],
    [true, 309, null, 222, '', true, ''],
  ])(
    'three columns %s, zones %spx, head %s, before that %s, root font %s: cramped %s, floor %s',
    (full, zones, head, before, size, cramped, floor) => {
      font(size);
      const element = build({ full, zones, head, before });
      // The word of the log, of what it set.
      expect(arrange(element)).toBe(cramped ? 'cramped' : 'not cramped');
      expect(details(element).classList.contains('cramped')).toBe(cramped);
      expect(element.style.getPropertyValue('--details-floor')).toBe(floor);
    },
  );

  it.each([
    // The next clean of 88 and its gap of 12 above the block: 532 + 100, and 474 + 100.
    [false, 632, 0, false, '360px'],
    [false, 631, 0, true, ''],
    [true, 574, 222, false, '340px'],
    [true, 573, 222, true, ''],
  ])('three columns %s, zones %spx, before that %s, under a next clean: cramped %s, floor %s', (full, zones, before, cramped, floor) => {
    const element = build({ full, zones, head: full ? 64 : 84, before, next: 88 });
    arrange(element);
    expect(details(element).classList.contains('cramped')).toBe(cramped);
    expect(element.style.getPropertyValue('--details-floor')).toBe(floor);
  });

  it('measures the last clean without the mark of the wait for its steps', () => {
    const element = build({ head: null });
    const mark = document.createElement('span');
    mark.className = 'steps-wait';
    element.querySelector('.steps')!.append(mark);
    arrange(element);
    expect(element.style.getPropertyValue('--details-floor')).toBe('76px');
  });

  it('without a map counts the line No map above Details, not 16rem', () => {
    // 28 + 16 + 84 + 10rem + 16 = 304.
    for (const [zones, cramped] of [
      [304, false],
      [303, true],
    ] as const) {
      const element = build({ zones, noMap: true });
      arrange(element);
      expect(details(element).classList.contains('cramped')).toBe(cramped);
    }
  });

  it.each([
    // 16rem and 10rem below it fit: the map keeps its floor (no property).
    [532, '', ''],
    [600, '20px', ''],
    // Lower than the zones of a fixed view get with an ordinary text: 420 - 16 - 10rem.
    [420, '', '244px'],
    // 40px: 16rem alone is more than the zones. The map gives way to 10rem of
    // details, down to 55% of the room: of 428 px, 235.
    [444, '40px', '235px'],
    // 28px: 16rem is 448; 900 - 16 - 280 = 604 leaves it; 700 - 16 - 280 = 404, more than 55%.
    [900, '28px', ''],
    [700, '28px', '404px'],
  ])('on the medium zones of %spx with a root font of %s the floor of the map is %s', (zones, size, floor) => {
    font(size);
    const element = build({ zones });
    arrange(element);
    expect(element.style.getPropertyValue('--map-floor')).toBe(floor);
    // Details is cramped when its block does not get its floor below that map.
    const map = floor ? Number.parseFloat(floor) : 16 * (Number.parseFloat(size) || 16);
    const least = 84 + 10 * (Number.parseFloat(size) || 16) + 16;
    expect(details(element).classList.contains('cramped')).toBe(zones < map + 16 + least);
  });

  it('keeps the floor of the map in three columns, without a map and where the page scrolls', () => {
    font('40px');
    for (const options of [{ full: true }, { noMap: true }, { fixed: false }]) {
      const element = build({ zones: 444, ...options });
      element.style.setProperty('--map-floor', '1px');
      arrange(element);
      expect(element.style.getPropertyValue('--map-floor')).toBe('');
    }
  });

  it('un-cramps when the window grows', () => {
    const zones = build({ zones: 500 });
    arrange(zones);
    expect(details(zones).classList.contains('cramped')).toBe(true);
    height(zones, 700);
    arrange(zones);
    expect(details(zones).classList.contains('cramped')).toBe(false);
    expect(zones.style.getPropertyValue('--details-floor')).toBe('260px');
  });

  it('takes it all away in a view that is not fixed, where the page scrolls', () => {
    const zones = build({ zones: 500, warnings: 290, list: 300 });
    arrange(zones);
    expect([list(zones).classList.contains('crowded'), details(zones).classList.contains('cramped')]).toEqual([true, true]);
    zones.closest('.shell')!.classList.remove('fixed');
    // Nothing to say where the page scrolls.
    expect(arrange(zones)).toBeUndefined();
    expect([list(zones).classList.contains('crowded'), details(zones).classList.contains('cramped')]).toEqual([false, false]);
    expect(list(zones).style.getPropertyValue('--warnings-room')).toBe('');
    expect(zones.style.getPropertyValue('--details-floor')).toBe('');
  });
});

describe('the controls in Now', () => {
  const roomChoice = (more: Partial<RoomChoice> = {}): RoomChoice => ({
    area: 'whole',
    grid: null,
    chosen: [],
    zones: [],
    frame: null,
    names: {},
    choose: vi.fn(),
    toggle: vi.fn(),
    select: vi.fn(),
    setZones: vi.fn(),
    clear: vi.fn(),
    ...more,
  });
  const orderOf = (more: Partial<NonNullable<DashboardData['controls']>['order']> = {}) => ({
    status: 'unknown' as const,
    segments: [],
    read: vi.fn(() => Promise.resolve()),
    stored: vi.fn(),
    forget: vi.fn(),
    draft: null,
    open: vi.fn(() => Promise.resolve(true)),
    set: vi.fn(),
    cancel: vi.fn(),
    offered: false,
    opening: false,
    ...more,
  });
  const withControls = (
    state: string,
    notices: string | readonly string[] | null = null,
    rooms: RoomChoice = roomChoice(),
    choiceDisabled = false,
    starting: readonly number[] = [],
  ): Partial<DashboardData> => ({
    controls: {
      buttons: controlState(state, { state: null, active: state === 'cleaning' }),
      station: [],
      pending: new Set(),
      busy: false,
      blocked: false,
      note: null,
      notices: notices === null ? [] : [notices].flat(),
      roomSettings: null, zoneSettings: null, suggestion: null, reset: null,
      press: vi.fn(),
      stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set<never>(),
      settingsBlocked: () => false,
      choiceDisabled,
      choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
      pendingPart: null,
      partSending: false,
      resetNotice: null, otherNotices: [],
      resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(),
      saveOrder: vi.fn(),
      savingOrder: false, resetRooms: vi.fn(), resettingRooms: false,
      tell: vi.fn(),
      routines: 'hidden',
      pendingRoutine: null,
      pressRoutine: vi.fn(),
      cleanLabel: 'Clean: whole home',
      cleaning: null,
      settingsShown: vi.fn(),
      askMode: vi.fn(),
      rooms,
      starting,
      routineList: [],
      area: areaOf(),
      order: orderOf(),
    },
  });

  it('puts the Clean section first in List, right after the warnings', async () => {
    const facts = { ...noFacts(), warnings: [{ key: 'dirty_water_full' } as const] };
    const { root } = await show({ ...withControls('docked'), facts }, {}, 'en', { form: 'wide' });
    expect(zones(root)[0].slice(0, 3)).toEqual(['now-warnings', 'controls', 'this-clean']);
  });

  it('puts the routines right under Clean at every width, none without one or without controls', async () => {
    const controls = withControls('docked').controls!;
    const given = { ...controls, routines: 'enabled' as const, routineList: [{ entityId: 'button.a', name: 'After dinner' }] };
    for (const form of ['narrow', 'split', 'medium', 'wide'] as const) {
      const { root } = await show({ controls: given, facts: noFacts(), live: ready(idle) }, {}, 'en', { form });
      // After Clean in List; on a phone the stylesheet gives it the order of Clean, so it follows it there too.
      // The section of the Settings line, which the stylesheet shows on a phone only, stays between them.
      expect(zones(root)[0].filter(Boolean).slice(0, 2)).toEqual(['controls', 'routines']);
      expect(texts(root, '.zone-list > .part-routines button')).toEqual(['After dinner']);
      expect(lines().filter((line) => line.includes('Now shows')).at(-1)).toContain('Now shows: %s routines');
    }
    for (const none of [{ ...given, routineList: [] }, { ...given, routines: 'hidden' as const }, null]) {
      const { root } = await show({ controls: none, facts: noFacts(), live: ready(idle) }, {}, 'en', { form: 'wide' });
      expect(root.querySelector('.part-routines')).toBeNull();
    }
    expect(STYLES).toContain(':is(.narrow, .split) .zones :is(.part-controls, .part-settings, .part-routines) {');
  });

  it('draws the Dock section for the station buttons alone, with no drying', async () => {
    const controls = withControls('docked').controls!;
    const station = [{ action: 'empty' as const, running: false, disabled: false }];
    const { root } = await show({ controls: { ...controls, station }, facts: noFacts(), live: ready(idle) }, {}, 'en', { form: 'wide' });
    expect(root.querySelector('.station')).not.toBeNull();
    expect(texts(root, '.station-action')).toEqual(['Empty the bin']);
    expect(zones(root)[0].slice(0, 2)).toEqual(['controls', 'station']);
    // During a clean they are pills of This clean.
    const cleaning = await show({ controls: { ...withControls('cleaning').controls!, station } }, {}, 'en', { form: 'wide' });
    expect(cleaning.root.querySelector('.station .station-action')).toBeNull();
  });

  it('draws no Clean section where the option hides the controls, or the card has none', async () => {
    for (const controls of [null, undefined]) {
      const { root } = await show({ controls });
      expect(root.querySelector('.controls')).toBeNull();
    }
  });

  it('shows a notice of a control in the warnings, first in List, and nothing without one', async () => {
    const { root } = await show(withControls('idle', "The vacuum didn't confirm the start. It may have started anyway."));
    const first = root.querySelector('.zone-list')!.firstElementChild!;
    expect(first.classList.contains('now-warnings')).toBe(true);
    expect(texts(first, 'li')).toEqual(["The vacuum didn't confirm the start. It may have started anyway."]);
    expect(first.querySelector('li')?.getAttribute('role')).toBe('status');
    const calm = await show(withControls('idle'));
    expect(calm.root.querySelector('.now-warnings')).toBeNull();
  });

  it('puts the notice after the warnings of core, in the same group', async () => {
    const { root } = await show({
      ...withControls('idle', 'Notice'),
      facts: { ...noFacts(), warnings: [{ key: 'dirty_water_full' }] },
    });
    expect(texts(root, '.now-warnings li')).toEqual(['Dirty water tank fullEmpty the tank and seat it firmly.', 'Notice']);
  });

  it('gives two notices a row each, with its icon and announced on its own', async () => {
    const { root } = await show(withControls('idle', ['One', 'Two']));
    const rows = [...root.querySelectorAll('.now-warnings li')];
    expect(rows.map((row) => row.textContent)).toEqual(['One', 'Two']);
    expect(rows.map((row) => [row.getAttribute('role'), row.querySelectorAll('.icon').length])).toEqual([
      ['status', 1],
      ['status', 1],
    ]);
  });

  describe('choosing rooms', () => {
    const grid = gridOf(commands.answers.map_rooms.example as MapRoomsPayload)!;
    const inRooms = (more: Partial<RoomChoice> = {}) => roomChoice({ area: 'rooms', grid, names: { '1': 'Bedroom' }, ...more });
    /** Now with the map loaded, 400 x 300 drawn at (0, 0). */
    async function withMap(data: Partial<DashboardData>, form: PanelProps['form'] = 'wide', live = idle) {
      const { root } = await show({ ...data, mapPicture: () => picture, live: ready(live) }, {}, 'en', { form });
      await act(() => {
        const img = root.querySelector<HTMLImageElement>('img.map')!;
        Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
        vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
        img.dispatchEvent(new Event('load'));
      });
      return root;
    }
    const tapAt = (root: ParentNode, x: number, y: number) =>
      act(() => {
        const img = root.querySelector('img.map')!;
        img.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }));
        img.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
      });

    describe('on the map that the card draws', () => {
      /** 40 x 20 cells: room 1, 10 cells of wall, room 2. The top left corner is x 10000 mm, y 6000 mm. */
      const PLAN = rows(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]);
      const LABELS = [{ id: 1, x: 0.18, y: 0.5 }, { id: 2, x: 0.8, y: 0.5 }];
      const pose = (x: number, y: number) => ({ x: 10000 + 50 * x, y: 6000 - 50 * y, angle: 0 });
      const WAY = { points: [[10100, 5900], [10500, 5500]], flags: [0, 1] } as const;
      const modelOf = (more: Parameters<typeof drawingOf>[1] = {}) =>
        nextModel(null, drawingOf(PLAN, { labels: LABELS, robot: pose(5, 10), dock: pose(35, 10), ...more }, WAY));
      const corners = [[10100, 5900], [10300, 5900], [10300, 5700], [10100, 5700]];
      const live: LivePayload = { ...idle, map_entity: 'image.map', map_drawing: { map: 0, version: 'd1' }, obstacles: null, rooms: { '1': 'Bedroom', '2': 'Kitchen' } };
      const mapPicture = vi.fn(() => picture);
      const given = (model: MapModel | null, data: Partial<DashboardData> = {}, now: LivePayload = live): Partial<DashboardData> => ({
        mapDrawing: { model, fallback: false, name: 'Downstairs' }, mapPicture, live: ready(now), ...data,
      });
      const draw = async (model: MapModel | null, data: Partial<DashboardData> = {}, now: LivePayload = live, form: PanelProps['form'] = 'wide') =>
        (await show(given(model, data, now), {}, 'en', { form })).root;
      const roomsOn = (model: MapModel, more: Partial<RoomChoice> = {}) => inRooms({ grid: model.drawing.grid, names: live.rooms, ...more });
      const whole = (model: MapModel) => withControls('docked', null, roomsOn(model, { area: 'whole' }));
      const grey = (root: ParentNode) => [...root.querySelectorAll<SVGElement>('.map-floor')].filter((one) => one.getAttribute('style')?.includes('--rr-map-off')).map((one) => Number(one.dataset.room));
      const ringed = (root: ParentNode) => root.querySelectorAll('.map-ring').length;
      const has = (root: ParentNode, ...names: string[]) => names.map((name) => root.querySelector(name) !== null);
      beforeEach(() => mapPicture.mockClear());

      it('shows no picture and asks for none, nor for its entity', async () => {
        const root = await draw(modelOf());
        expect(has(root, 'svg.map-drawing', 'img', '.map-placeholder', '.no-map', '.map-robot', '.map-dock')).toEqual([true, false, false, false, true, true]);
        expect(mapPicture).not.toHaveBeenCalled();
        expect(root.querySelector('svg.map')!.getAttribute('aria-label')).toBe('Map: Downstairs');
      });

      it('holds the frame while it waits for a drawing, never with the picture', async () => {
        const root = await draw(null);
        expect(has(root, 'img', '.map-placeholder', '.no-map')).toEqual([false, true, false]);
      });

      it('greys the rooms that are not chosen and rings the chosen ones, without the masks of a picture', async () => {
        const model = modelOf();
        const root = await draw(model, withControls('docked', null, roomsOn(model, { chosen: [2] })));
        expect([grey(root), ringed(root), has(root, '.map-rooms-shade', '.map-room-ring')]).toEqual([[1], 1, [false, false]]);
        expect(texts(root, 'button.map-room')).toEqual(['Bedroom', 'Kitchen']);
        const none = await draw(model, withControls('docked', null, roomsOn(model)));
        expect([grey(none), ringed(none)]).toEqual([[], 0]);
      });

      it('chooses the room that a tap on a wall is nearest to', async () => {
        const model = modelOf();
        const rooms = roomsOn(model);
        const root = await draw(model, withControls('docked', null, rooms));
        const svg = root.querySelector('svg.map')!;
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
        for (const clientX of [170, 200]) {
          await act(() => void svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY: 100 })));
        }
        expect(vi.mocked(rooms.toggle).mock.calls).toEqual([[1]]);
      });

      it('in a clean greys the other rooms, rings that of the robot and shows its way', async () => {
        const model = modelOf();
        const running = { ...live, active: true, state: 'segment_cleaning' };
        const data = { ...withControls('cleaning', null, roomsOn(model, { area: 'whole' })), facts: { ...noFacts(), currentRoom: 'Kitchen' } };
        const root = await draw(model, data, { ...running, task_rooms: [1] });
        expect([grey(root), ringed(root), has(root, '.map-way', '.robot-halo')]).toEqual([[2], 1, [true, true]]);
        expect(lines().some((line) => line.includes('the rooms of the clean on the map: %s 1, ring: the room the robot is in'))).toBe(true);
        // The whole home: the ring alone.
        const home = await draw(model, data, { ...running, task_rooms: null });
        expect([grey(home), ringed(home)]).toEqual([[], 1]);
        // Not away from the clean, nor in one of zones.
        const away = await draw(model, { ...data, away: true }, { ...running, task_rooms: [1] });
        expect([grey(away), ringed(away)]).toEqual([[2], 0]);
        const zones = await draw(modelOf({ task_zones: [corners] }), data, { ...running, task_rooms: null });
        expect([ringed(zones), has(zones, '.map-task')]).toEqual([0, [true]]);
      });

      it('at rest shows no way of the last clean, but that of a drive to a place', async () => {
        expect(has(await draw(modelOf()), '.map-way', '.map-mop', '.robot-halo', '.map-target')).toEqual([false, false, false, false]);
        expect(has(await draw(modelOf({ target: [10500, 5500] })), '.map-way', '.map-target')).toEqual([true, true]);
      });

      it('shows the rooms sent by the tap on Clean until the clean comes', async () => {
        const model = modelOf();
        const root = await draw(model, withControls('docked', null, roomsOn(model), false, [2]));
        expect([grey(root), ringed(root)]).toEqual([[1], 0]);
      });

      it('greys nothing while the order is edited', async () => {
        const model = modelOf();
        const base = whole(model);
        const root = await draw(model, { controls: { ...base.controls!, order: orderOf({ draft: [2] }) } });
        expect([grey(root), ringed(root), root.querySelectorAll('button.map-room').length]).toEqual([[], 0, 2]);
      });

      it('reads the names of the drawing while those of a newer map are on their way, with none to choose', async () => {
        const model = modelOf();
        const lost = withControls('docked', null, roomsOn(model, { grid: null }));
        const root = await draw(model, lost);
        expect([texts(root, '.map-room.read'), root.querySelector('button.map-room')]).toEqual([['Bedroom', 'Kitchen'], null]);
        // Without controls the names stay away, as over a picture.
        expect((await draw(model, { controls: null })).querySelector('.map-room')).toBeNull();
      });

      it('with When cleaned paints the floors by the days, with no way and no furniture', async () => {
        const model = modelOf({ target: [10500, 5500], furniture: [{ kind: 45, points: [[10100, 5900], [10700, 5900], [10700, 5300], [10100, 5300]] }] });
        const statistics = { readable: true, today: '2026-12-27', maps: [] } as never;
        // An icon stands only on a map with a size: every element is 400 x 300.
        vi.stubGlobal('ResizeObserver', class {
          observe() {}
          disconnect() {}
        });
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
        const plain = await draw(model, whole(model));
        expect(has(plain, '.map-way', '.map-furniture-icon')).toEqual([true, true]);
        const root = await draw(model, { ...whole(model), mapView: mapViewOf({ cleaned: true }), useStatistics: () => ready(statistics) });
        vi.unstubAllGlobals();
        expect(has(root, '.map-rooms-age', '.map-way', '.map-furniture-icon')).toEqual([false, false, false]);
        const colour = root.querySelector('.map-floor')!.getAttribute('style');
        expect(colour).not.toBe(plain.querySelector('.map-floor')!.getAttribute('style'));
        expect(root.querySelector('.map-room')!.classList.contains('aged')).toBe(true);
      });

      it('takes the zones and thresholds of the drawing, whose switch a threshold alone brings', async () => {
        const none = { no_go: [], no_mop: [], walls: [], thresholds: [], no_carpet: [] };
        const on = { mapView: mapViewOf({ limits: true }) };
        const root = await draw(modelOf({ limits: { ...none, no_go: [corners] } }), on, { ...live, map_limits: null });
        expect(has(root, '.limit.no_go', '.legend-rows')).toEqual([true, true]);
        const sills = await draw(modelOf({ limits: { ...none, thresholds: [corners] } }), on);
        expect([has(sills, '.limit.thresholds'), texts(sills, '.legend-rows > span')]).toEqual([[true], ['Thresholds: 1']]);
        expect(has(await draw(modelOf({ limits: null }), on, { ...live, map_limits: { no_go: [corners], no_mop: [], walls: [] } as never }), '.limit')).toEqual([false]);
      });

      describe('and what stands and lies in its rooms', () => {
        const things = {
          floors: { 1: { kind: 'wood', angle: 0 } } as never,
          furniture: [{ kind: 45, points: corners }],
          dirty: [{ kind: 'dry' as const, points: corners }, { kind: 'wet' as const, points: corners.map(([x, y]) => [x + 1000, y]) }],
        };
        const rows = async (root: ParentNode) => {
          await act(() => root.querySelector<HTMLElement>('.map-layers-button')!.click());
          return texts(root, '.map-layers [role="switch"]');
        };
        // Icons stand, and names make way, only on a map with a size; the menu does not cover it.
        beforeEach(() => {
          vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
          const sized = (value: number) => function (this: Element) { return this.closest('.map-layers') ? 0 : value; };
          vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(sized(400));
          vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(sized(300));
        });
        const usual = ['Room names', 'Obstacles'];
        const rest = ['When cleaned'];
        const parts = ['.map-piece', '.map-pattern', '.map-dirty', '.zone-stage > [aria-label="Dirty places"]'] as const;
        const of = (view: Partial<MapView> = {}) => ({ mapView: mapViewOf(view) });

        it('has a switch for each only where the drawing has some of it', async () => {
          expect(await rows(await draw(modelOf(things), whole(modelOf(things))))).toEqual([...usual, 'Furniture', 'Floors and carpets', 'Dirty places', ...rest]);
          const plain = modelOf({ floors: { 9: { kind: 'wood', angle: 0 } } as never, furniture: [], dirty: null });
          expect(await rows(await draw(plain, { ...whole(plain), ...of({ furniture: false, floors: false, dirty: false }) }))).toEqual([...usual, ...rest]);
          expect(document.querySelector('.map-layers-button.changed')).toBeNull();
          const rug = modelOf({ carpets: { areas: [corners], cells: null, cells_known: false } });
          expect(await rows(await draw(rug, whole(rug)))).toEqual([...usual, 'Floors and carpets', ...rest]);
        });

        it('goes with its switch, which says that it is hidden', async () => {
          const model = modelOf(things);
          const show = async (view: Partial<MapView>) => {
            const root = await draw(model, { ...whole(model), ...of(view) });
            // Each has its area and its icon, or neither.
            expect(icons(root)).toBe(root.querySelectorAll('.map-dirty').length);
            return [has(root, ...parts), root.querySelector('.map-layers-button')!.getAttribute('aria-label')];
          };
          expect(await show({})).toEqual([[true, true, true, true], 'Map layers']);
          expect(await show({ furniture: false })).toEqual([[false, true, true, true], 'Map layers. Hidden: furniture']);
          expect(await show({ floors: false })).toEqual([[true, false, true, true], 'Map layers. Hidden: floors and carpets']);
          expect(await show({ dirty: false })).toEqual([[true, true, false, false], 'Map layers. Hidden: dirty places']);
          const root = await draw(model, { ...whole(model), ...of() });
          expect(texts(root, '.legend-rows > span')).toEqual(['Dry dirt: 1', 'Wet dirt: 1']);
          expect(lines()).toContain('roborock-dashboard-card: dirty places of the map: %s 1 dry, 1 wet');
        });

        const ages = { useStatistics: () => ready({ readable: true, today: '2026-12-27', maps: [] } as never) };
        const icons = (root: ParentNode) => root.querySelectorAll('.map-dirty-icon').length;

        it('is hidden by When cleaned, whose colours mean the days, which changes no switch', async () => {
          const model = modelOf(things);
          const root = await draw(model, { ...whole(model), ...of({ cleaned: true }), ...ages });
          expect(root.querySelector('.when-legend, .map-room.read')).not.toBeNull();
          expect([has(root, ...parts), icons(root)]).toEqual([[false, false, false, false], 0]);
          expect(root.querySelector('.map-layers-button')!.getAttribute('aria-label')).toBe('Map layers');
          expect(await rows(root)).toEqual([...usual, 'Furniture', 'Floors and carpets', 'Dirty places', ...rest]);
          expect([...root.querySelectorAll('.map-layers [role="switch"]')].map((one) => one.getAttribute('aria-checked'))).toEqual(Array(6).fill('true'));
          // Without the figures the map stays as it was, and so do they.
          const waiting = await draw(model, { ...whole(model), ...of({ cleaned: true }), useStatistics: () => ({ status: 'loading' }) as never });
          // The legend is gone from the start, so that nothing below moves as they come.
          expect([has(waiting, ...parts), icons(waiting)]).toEqual([[true, true, true, false], 2]);
          const refused = await draw(model, { ...whole(model), ...of({ cleaned: true }), useStatistics: () => ({ status: 'error', code: 'failed' }) as never });
          expect(has(refused, ...parts)).toEqual([true, true, true, true]);
        });

        it('has them in the menu also without the rooms of the map', async () => {
          const model = modelOf({ ...things, map_rooms_version: null });
          const data = { ...withControls('docked', null, inRooms({ grid: null })), ...of() };
          expect(await rows(await draw(model, data))).toEqual(['Obstacles', 'Furniture', 'Floors and carpets', 'Dirty places']);
        });

        it('keeps the height of its legend while a drawing is on its way, and once it is there until the clean is over', async () => {
          const legendMemory: DashboardData['legendMemory'] = new Map();
          const legend = async (model: MapModel | null, now: LivePayload = live, fallback = false) => {
            const root = await draw(model, { ...(model && whole(model)), ...of(), legendMemory, mapDrawing: { model, fallback, name: 'Downstairs' } }, now);
            return ['span:not(.held)', '.held'].map((one) => root.querySelectorAll(`.map-legend .legend-rows > ${one}`).length);
          };
          const [dirt, clear] = [modelOf(things), modelOf({ ...things, dirty: [] })];
          expect(await legend(null)).toEqual([0, 0]);
          expect(await legend(dirt)).toEqual([2, 0]);
          expect(await legend(null)).toEqual([0, 2]);
          expect(await legend(null, { ...live, map_drawing: { map: 1, version: 'd9' } })).toEqual([0, 0]);
          expect(await legend(clear)).toEqual([0, 0]);
          const running = { ...live, active: true, state: 'cleaning', begin: 1798358400 };
          expect(await legend(dirt, running)).toEqual([2, 0]);
          expect(await legend(clear, running)).toEqual([0, 2]);
          expect(await legend(null, running, true)).toEqual([0, 2]);
          expect(await legend(clear, live)).toEqual([0, 0]);
        });

        it('shows no dirty place on patrol', async () => {
          const model = modelOf({ ...things, held: true });
          const root = await draw(model, { ...whole(model), ...of() }, { ...live, state: 'patrol' });
          expect([has(root, 'svg.map-drawing', '.map-dirty', '.map-legend'), icons(root)]).toEqual([[true, false, false], 0]);
        });

        it('has the icon of each dirty place over the map, and the names clear of those that are shown', async () => {
          // One lies in the middle of the first room, where its name would stand.
          // The robot, which stands there too, is away.
          const inName = { ...things, robot: null, dirty: [{ kind: 'dry' as const, points: [[10200, 5700], [10500, 5700], [10500, 5300], [10200, 5300]] }] };
          const named = async (model: MapModel, view: Partial<MapView> = {}, more: Partial<DashboardData> = {}) => {
            // Short, so that its room has place for it beside the icon.
            const rooms = roomsOn(model, { area: 'whole', names: { '1': 'Den', '2': 'Bath' } });
            const root = await draw(model, { ...withControls('docked', null, rooms), ...of(view), ...more });
            return { count: icons(root), names: [...root.querySelectorAll('.map-room')].map((one) => one.outerHTML) };
          };
          const bare = { ...inName, dirty: [] };
          const [withThem, without] = [await named(modelOf(inName)), await named(modelOf(bare))];
          expect([withThem.count, without.count]).toEqual([1, 0]);
          expect(withThem.names).not.toEqual(without.names);
          expect(await named(modelOf(inName), { dirty: false })).toEqual(without);
          expect(await named(modelOf(inName), { cleaned: true }, ages)).toEqual(await named(modelOf(bare), { cleaned: true }, ages));
        });

        it('has the names make way for a robot that stands, never for one that moves', async () => {
          // It is on the name of the first room.
          const model = modelOf({ robot: pose(7, 10) });
          const at = async (state: string, more: Partial<DashboardData> = {}, now: Partial<LivePayload> = {}) => {
            const root = await draw(model, { ...whole(model), ...more }, { ...live, state, ...now });
            const { style } = root.querySelector<HTMLElement>('.map-room[data-room="1"]')!;
            return ['--x', '--y', '--spot-dy'].map((name) => style.getPropertyValue(name)).join(' ');
          };
          const own = await at('segment_cleaning', {}, { active: true });
          for (const state of ['returning_home', 'remote_control_active', 'going_to_wash_the_mop']) {
            expect(await at(state)).toBe(own);
          }
          // Without its way too, as with When cleaned.
          expect(await at('segment_cleaning', { ...of({ cleaned: true }), ...ages }, { active: true })).toBe(own);
          for (const state of ['charging', 'idle', 'error', 'paused']) {
            expect(await at(state)).not.toBe(own);
          }
        });

        it('has the icon of the furniture light in a room that is not chosen', async () => {
          const model = modelOf({ furniture: things.furniture, robot: null });
          const off = async (chosen: number[]) => {
            const root = await draw(model, { ...withControls('docked', null, roomsOn(model, { area: 'rooms', chosen })), ...of() });
            return [...root.querySelectorAll('.map-furniture-icon')].map((one) => one.classList.contains('off'));
          };
          expect([await off([]), await off([1]), await off([2])]).toEqual([[false], [false], [true]]);
        });

        it('is in the full screen of a phone what the switches say, the names clear of the icons that are shown', async () => {
          const box = [[10200, 5700], [10500, 5700], [10500, 5300], [10200, 5300]];
          const inDialog = async (dirty: typeof things.dirty, view: Partial<MapView> = {}, more: Partial<DashboardData> = {}) => {
            const model = modelOf({ ...things, robot: null, dirty });
            const rooms = roomsOn(model, { area: 'zones', frame: model.drawing.payload.frame });
            const root = await draw(model, { ...withControls('docked', null, rooms), ...of(view), ...more }, live, 'narrow');
            await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
            const dialog = root.querySelector('dialog.zones-dialog')!;
            return { parts: [...has(dialog, '.map-piece', '.map-pattern', '.map-dirty'), icons(dialog)], names: [...dialog.querySelectorAll('.map-room')].map((one) => one.outerHTML) };
          };
          const one = [{ kind: 'dry' as const, points: box }];
          const [withThem, without] = [await inDialog(one), await inDialog([])];
          expect(withThem.parts).toEqual([true, true, true, 1]);
          expect(withThem.names).toHaveLength(2);
          expect(withThem.names).not.toEqual(without.names);
          expect(await inDialog(one, { dirty: false })).toEqual(without);
          expect((await inDialog(one, { furniture: false })).parts).toEqual([false, true, true, 1]);
          expect((await inDialog(one, { floors: false })).parts).toEqual([true, false, true, 1]);
          // A piece of furniture in the middle of the first room, as the dirt before it.
          const beside = async (furniture: boolean) => {
            const model = modelOf({ furniture: [{ kind: 45, points: box }], robot: null, dirty: null });
            const root = await draw(model, { ...withControls('docked', null, roomsOn(model, { area: 'zones', frame: model.drawing.payload.frame })), ...of({ furniture }) }, live, 'narrow');
            await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
            const dialog = root.querySelector('dialog.zones-dialog')!;
            return [dialog.querySelectorAll('.map-furniture-icon').length, dialog.querySelector('.map-room')!.outerHTML];
          };
          const [stands, gone] = [await beside(true), await beside(false)];
          expect([stands[0], gone[0], stands[1] === gone[1]]).toEqual([1, 0, false]);
          // It has no days of When cleaned, so it keeps what lies in the rooms.
          expect((await inDialog(one, { cleaned: true }, ages)).parts).toEqual([true, true, true, 1]);
        });
      });

      it('draws the pins of the drawing over the names and the robot over them, also one without a photo', async () => {
        const model = modelOf({ pins: [{ key: 'one', x: 0.6, y: 0.5 }] });
        const root = await draw(model, whole(model), { ...live, obstacles: { width: 160, height: 80, items: [] } });
        const over = [...root.querySelector('.map-over')!.children].map((one) => one.getAttribute('class')!.split(' ').at(-1));
        expect(over.filter((name) => ['read', 'map-dock', 'map-robot'].includes(name!) || name!.includes('pin') || name!.includes('obstacle'))).toEqual([
          'read', 'read', 'map-dock', expect.stringMatching(/pin|obstacle/), 'map-robot',
        ]);
      });

      it('on patrol shows the plan and the dock alone, and says of when it is', async () => {
        const model = modelOf({ held: true, map_rooms_version: null, target: [10500, 5500], pins: [{ key: 'one', x: 0.6, y: 0.5 }] });
        const now = { ...live, state: 'patrol', map_before_patrol: false, map_rooms_version: null };
        for (const state of ['patrol', 'charging']) {
          const root = await draw(model, { ...withControls('docked', null, inRooms({ grid: null })), mapView: mapViewOf({ limits: true }) }, { ...now, state });
          expect(has(root, 'svg.map-drawing', '.map-room', '.map-robot', '.map-dock', '.map-way', '.map-target', '.map-layers')).toEqual([true, false, false, true, false, false, false]);
          expect(root.querySelector('.map-over')!.children).toHaveLength(1);
          expect(root.querySelector('.zone-stage .map-note')).not.toBeNull();
        }
        // Not of a picture that is not there.
        expect((await draw(modelOf(), {}, { ...live, map_before_patrol: true })).querySelector('.zone-stage .map-note')).toBeNull();
      });

      it('is the same drawing in the full screen of a phone, with shapes of its own', async () => {
        const model = modelOf();
        const rooms = roomsOn(model, { area: 'zones', frame: model.drawing.payload.frame });
        const root = await draw(model, withControls('docked', null, rooms), live, 'narrow');
        await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
        const dialog = root.querySelector('dialog.zones-dialog')!;
        expect(has(dialog, 'svg.map-drawing', 'img', '.map-robot', '.map-dock', '.map-room.read')).toEqual([true, false, true, true, true]);
        const ids = [...root.querySelectorAll('svg.map-drawing [id]')].map((one) => one.id);
        expect(new Set(ids).size).toBe(ids.length);
        await act(() => render(element(given(model, { ...withControls('docked', null, rooms), mapView: mapViewOf({ names: false }) }), {}, 'en', { form: 'narrow' }), root));
        expect(root.querySelector('dialog.zones-dialog .map-room')).toBeNull();
      });

      it('greys and rings no room in the full screen of an added area, which may lie in any of them', async () => {
        const model = modelOf();
        const base = withControls('cleaning', null, roomsOn(model, { area: 'whole', frame: model.drawing.payload.frame }));
        const data = { controls: { ...base.controls!, area: { ...base.controls!.area, drawing: true, ready: true } } } as Partial<DashboardData>;
        const root = await draw(model, data, { ...live, active: true, state: 'segment_cleaning', task_rooms: [1] }, 'narrow');
        const [under, over] = [root.querySelector('.zone-stage')!, root.querySelector('dialog svg.map-drawing')!];
        expect([grey(under), ringed(under)]).toEqual([[2], 1]);
        expect([over.querySelectorAll('.map-floor').length, grey(over), ringed(over)]).toEqual([2, [], 0]);
      });

      it('takes an area only on the grid that it is placed by', async () => {
        const model = modelOf();
        const drawing = (grid: RoomGrid) => {
          const base = withControls('cleaning', null, roomsOn(model, { area: 'whole', grid, frame: model.drawing.payload.frame }));
          return { controls: { ...base.controls!, area: { ...base.controls!.area, drawing: true, ready: true } } } as Partial<DashboardData>;
        };
        const running = { ...live, active: true, state: 'segment_cleaning' };
        const tool = async (grid: RoomGrid) => (await draw(model, drawing(grid), running)).querySelector('.map-tool') !== null;
        expect([await tool(model.drawing.grid!), await tool(modelOf().drawing.grid!)]).toEqual([true, false]);
      });
    });

    it('puts What to clean first in the Clean section, only while Clean is offered', async () => {
      const { root } = await show(withControls('docked'), {}, 'en', { form: 'wide' });
      const first = root.querySelector('.part-controls')!;
      expect(first.querySelector(':scope > .section-head + *')?.classList.contains('clean-choice')).toBe(true);
      expect(texts(first, '.clean-tab')).toEqual(['Whole home', 'Rooms']);
      const running = await show(withControls('cleaning'), {}, 'en', { form: 'wide' });
      expect(running.root.querySelector('.clean-choice')).toBeNull();
    });

    it('takes no tap on the map while a page of Room settings stands in the place of Clean', async () => {
      const toggle = vi.fn();
      const { controls } = withControls('docked', null, inRooms({ toggle }));
      const reset = {
        rooms: [{ id: 1, own: true, mode: 'vacuum', fan: 102, water: 200, route: 300, passes: 1 }], names: {}, language: 'en',
        agreed: false, agree: vi.fn(), sending: false, blocked: false, busy: false, confirm: vi.fn(), close: vi.fn(), left: vi.fn(),
      };
      const root = await withMap({ controls: { ...controls!, reset } });
      expect(root.querySelector('.room-reset')).not.toBeNull();
      await tapAt(root, 100, 75);
      expect(toggle).not.toHaveBeenCalled();
    });

    it('puts What to clean in the section of the Settings line on a phone, after a divider', async () => {
      const { root } = await show(withControls('docked'), {}, 'en', { form: 'narrow' });
      const own = root.querySelector('.part-settings')!;
      expect(own.querySelector('.clean-choice')).not.toBeNull();
      // Without settings there is no line, so no divider either.
      expect(own.querySelector('.clean-choice-divider')).toBeNull();
    });

    it('shows the names of the rooms and the hint in Rooms, and chooses the room under a tap', async () => {
      const rooms = inRooms();
      const root = await withMap(withControls('docked', null, rooms));
      expect(texts(root, '.map-over .map-room')).toEqual(['Bedroom', 'Room 2', 'Room 3']);
      expect(texts(root, '.map-hint')).toEqual(['Tap rooms to choose them']);
      // A tap on a pin's layer goes first: the names lie under the pins.
      const layer = root.querySelector('.map-over')!;
      expect(layer.firstElementChild!.matches('.map-cut:has(canvas.map-rooms-dim)')).toBe(true);
      await tapAt(root, 0.3125 * 400, 0.5833 * 300);
      expect(rooms.toggle).toHaveBeenCalledWith(1);
      await tapAt(root, 2, 2);
      expect(rooms.toggle).toHaveBeenCalledTimes(1);
      // The hint goes with the first room chosen.
      const some = await withMap(withControls('docked', null, inRooms({ chosen: [1] })));
      expect(some.querySelector('.map-hint')).toBeNull();
    });

    describe('the layers of the map', () => {
      const obstacles = { ...active.obstacles!, width: 400, height: 300 };
      const withLayers = (view: Partial<MapView>, rooms = inRooms({ area: 'whole' }), more: Partial<DashboardData> = {}) =>
        withMap({ ...withControls('docked', null, rooms), mapView: mapViewOf(view), ...more });
      const button = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.map-layers-button');
      const open = (root: ParentNode) => act(() => button(root)!.click());
      /** Room 1 was cleaned 8 days ago, room 2 today, and of room 3 nothing is known. */
      const figures = (more: Partial<StatisticsPayload> = {}): StatisticsPayload => ({
        ...(statistics as StatisticsPayload),
        today: '2026-12-07',
        maps: [
          {
            ...(statistics as StatisticsPayload).maps[0],
            map: grid.payload.map,
            untold_last_day: null,
            rooms: [['2026-11-29', 1], ['2026-12-07', 2]].map(([last_day, room]) => ({
              ...(statistics as StatisticsPayload).maps[0].rooms[0], room: room as number, last_day: last_day as string, cells: null,
            })),
          },
        ],
        ...more,
      });

      it('are a menu with a switch for each, without the rooms where those are not known', async () => {
        const root = await withLayers({});
        await open(root);
        expect(texts(root, '.map-layers [role="switch"]')).toEqual(['Room names', 'Obstacles', 'When cleaned']);
        document.body.replaceChildren();
        const bare = await withLayers({ names: false, cleaned: true }, inRooms({ grid: null }));
        expect(button(bare)!.getAttribute('aria-label')).toBe('Map layers');
        await open(bare);
        expect(texts(bare, '.map-layers [role="switch"]')).toEqual(['Obstacles']);
        expect(bare.querySelector('.when-cleaned, .map-note')).toBeNull();
      });

      it('have no pins and no switch for them while the rooms are chosen or put in order, and never call them hidden', async () => {
        const editor = withControls('docked', null, inRooms({ area: 'whole' }));
        editor.controls!.order = orderOf({ draft: [1] });
        const pins = async (data: Partial<DashboardData>, view: Partial<MapView> = {}) => {
          document.body.replaceChildren();
          const root = await withMap({ ...data, mapView: mapViewOf(view) }, 'wide', { ...idle, obstacles });
          await open(root);
          return [
            root.querySelectorAll('.map-pin').length > 0,
            texts(root, '.map-layers [role="switch"]').includes('Obstacles'),
            button(root)!.getAttribute('aria-label'),
          ];
        };
        expect(await pins(withControls('docked', null, inRooms({ area: 'whole' })))).toEqual([true, true, 'Map layers']);
        expect(await pins(withControls('docked', null, inRooms()), { obstacles: false })).toEqual([false, false, 'Map layers']);
        expect(await pins(withControls('docked', null, inRooms()))).toEqual([false, false, 'Map layers']);
        expect(lines()).toContain('roborock-dashboard-card: obstacle markers: %s hidden: the rooms are being chosen');
        expect(await pins(editor)).toEqual([false, false, 'Map layers']);
        expect(lines()).toContain('roborock-dashboard-card: obstacle markers: %s hidden: the order is being edited');
      });

      it('hide the names where they only read, not where they are the buttons', async () => {
        const whole = await withLayers({ names: false });
        expect(whole.querySelector('.map-room')).toBeNull();
        expect(button(whole)!.getAttribute('aria-label')).toBe('Map layers. Hidden: room names');
        document.body.replaceChildren();
        const rooms = await withLayers({ names: false }, inRooms());
        expect(texts(rooms, '.map-room')).toEqual(['Bedroom', 'Room 2', 'Room 3']);
        expect(button(rooms)!.getAttribute('aria-label')).toBe('Map layers');
        await open(rooms);
        expect(rooms.querySelector('.map-layers [role="switch"]')!.getAttribute('aria-checked')).toBe('false');
      });

      it('have the no-go zones and walls where the map has any, drawn once they are turned on', async () => {
        const limits = active.map_limits!;
        const waits = withControls('docked', null, inRooms({ chosen: [1] }));
        const withLimits = (view: Partial<MapView>, live: Partial<LivePayload> = {}, data: Partial<DashboardData> = waits) =>
          withMap({ ...data, mapView: mapViewOf(view) }, 'wide', { ...idle, map_limits: limits, ...live });
        const drawn = '.map-limits, .map-legend';
        const rows = (root: ParentNode) => texts(root, '.map-layers [role="switch"]');
        const off = await withLimits({});
        await open(off);
        // Without the obstacles, which have no pins while the rooms are chosen.
        expect(rows(off)).toEqual(['Room names', 'When cleaned', 'No-go zones and walls']);
        expect(off.querySelector(drawn)).toBeNull();
        // Off is how it is meant to be: never said as hidden.
        expect([button(off)!.getAttribute('aria-label'), button(off)!.matches('.changed')]).toEqual(['Map layers', false]);
        expect(lines()).toContain('roborock-dashboard-card: no-go zones and walls of the map: %s 1 no-go, 1 no-mop, 1 walls');

        const root = await withLimits({ limits: true });
        expect(button(root)!.matches('.changed')).toBe(true);
        // Over the dimmed rooms and under every name, which are buttons here.
        const over = [...root.querySelector('.map-over')!.children];
        const at = over.findIndex((one) => one.matches('.map-limits'));
        expect(over.findIndex((one) => one.querySelector('.map-rooms-dim'))).toBeLessThan(at);
        expect(over.findIndex((one) => one.matches('.map-room'))).toBeGreaterThan(at);
        expect(texts(root, '.legend-rows > span')).toEqual(['No-go zones: 1', 'No-mop zones: 1', 'Virtual walls: 1']);

        // The same under names that only read, and in the editor of the order.
        const editor = withControls('docked', null, inRooms());
        editor.controls!.order = orderOf({ draft: [1] });
        for (const data of [withControls('docked', null, inRooms({ area: 'whole' })), editor]) {
          const other = await withLimits({ limits: true }, {}, data);
          const found = [...other.querySelector('.map-over')!.children];
          const layer = found.findIndex((one) => one.matches('.map-limits'));
          expect(layer).toBeGreaterThanOrEqual(0);
          expect(found.findIndex((one) => one.matches('.map-room'))).toBeGreaterThan(layer);
        }

        // Also without the rooms, and with no name on the map.
        for (const data of [{}, withControls('docked', null, inRooms({ grid: null }))]) {
          const bare = await withLimits({ limits: true, names: false }, {}, data);
          expect(bare.querySelectorAll(drawn)).toHaveLength(2);
        }
        // A kind that is not known is said, also when the map has none of the others.
        document.body.replaceChildren();
        const partly = await withLimits({ limits: true }, { map_limits: { no_go: [], no_mop: null, walls: [] } });
        expect(texts(partly, '.legend-rows > span')).toEqual(['No-mop zones: no data']);
        await open(partly);
        expect(rows(partly)).toContain('No-go zones and walls');
        expect(lines()).toContain('roborock-dashboard-card: no-go zones and walls of the map: %s 0 no-go, no-mop not known, 0 walls');
        // None, not known, an older integration, a patrol: no row and nothing drawn, though the choice is kept.
        for (const live of [
          { map_limits: { no_go: [], no_mop: [], walls: [] } },
          { map_limits: { no_go: null, no_mop: null, walls: null } },
          { map_limits: null },
          { map_limits: undefined },
          { state: 'patrol' },
        ]) {
          document.body.replaceChildren();
          const none = await withLimits({ limits: true }, live);
          expect(none.querySelector(drawn)).toBeNull();
          if (button(none)) {
            await open(none);
          }
          expect(rows(none)).not.toContain('No-go zones and walls');
          expect(button(none)?.matches('.changed') ?? false).toBe(false);
        }
        // Nor without the picture they stand on.
        const { root: blank } = await show(
          { ...waits, mapView: mapViewOf({ limits: true }), mapPicture: () => null, live: ready({ ...idle, map_limits: limits }) }, {}, 'en', { form: 'wide' },
        );
        expect(texts(blank, '.no-map')).toEqual(['No map. It appears here once Home Assistant provides it.']);
        expect(blank.querySelector(drawn)).toBeNull();
      });

      it('hide the pins, and say so', async () => {
        const shown = await withMap(withControls('docked'), 'wide', { ...idle, obstacles });
        expect(shown.querySelector('.map-pin')).not.toBeNull();
        document.body.replaceChildren();
        const root = await withMap({ ...withControls('docked'), mapView: mapViewOf({ obstacles: false }) }, 'wide', { ...idle, obstacles });
        expect(root.querySelector('.map-pin')).toBeNull();
        expect(button(root)!.getAttribute('aria-label')).toBe('Map layers. Hidden: obstacles');
        expect(lines().some((line) => line.includes('the user hid them'))).toBe(true);
      });

      it('are not there on patrol, whose map nothing may be placed on', async () => {
        const root = await withMap({ ...withControls('docked', null, inRooms()), mapView: mapViewOf({ cleaned: true }) }, 'wide', { ...idle, state: 'patrol' });
        expect(root.querySelector('.map-layers, .when-cleaned, .zone-stage > [role="alert"]')).toBeNull();
      });

      it('subscribe the figures only while When cleaned is on', async () => {
        const useStatistics = vi.fn(() => ready(figures()));
        await withLayers({}, undefined, { useStatistics });
        expect(useStatistics).toHaveBeenLastCalledWith(false);
        await withLayers({ cleaned: true }, inRooms({ grid: null }), { useStatistics });
        expect(useStatistics).toHaveBeenLastCalledWith(false);
        await withLayers({ cleaned: true }, undefined, { useStatistics });
        expect(useStatistics).toHaveBeenLastCalledWith(true);
      });

      it('show when each room was cleaned, and select those of 7 days or more on a tap only', async () => {
        const rooms = inRooms({ area: 'whole' });
        const root = await withLayers({ cleaned: true }, rooms, { useStatistics: () => ready(figures()) });
        expect(texts(root, '.map-room-words')).toEqual(['8 days', 'today', 'no data']);
        expect(root.querySelector('canvas.map-rooms-age')).not.toBeNull();
        expect(root.querySelector('.when-legend')!.getAttribute('aria-label')).toBe('When cleaned');
        expect(texts(root, '.when-steps > span')).toEqual(['0–1 days', '2–3', '4–6', '7+ days']);
        expect(rooms.select).not.toHaveBeenCalled();
        expect(texts(root, '.when-select')).toEqual(['Select those not cleaned for 7 days (1)']);
        await act(() => root.querySelector<HTMLElement>('.when-select')!.click());
        expect(rooms.select).toHaveBeenCalledWith([1]);
        expect(lines()).toContain('roborock-dashboard-card: when cleaned on the map: %s 2 of 3 rooms known, 1 of 7 days or more');
      });

      it('offer no selection without such a room, during a clean, or while the rooms cannot be chosen', async () => {
        const useStatistics = () => ready(figures());
        const none = () => ready({ ...figures(), today: '2026-11-30' });
        const roots = [
          await withLayers({ cleaned: true }, undefined, { useStatistics: none }),
          await withMap({ ...withControls('cleaning', null, inRooms({ area: 'whole' })), mapView: mapViewOf({ cleaned: true }), useStatistics }),
        ];
        const waits = withControls('docked', null, inRooms({ area: 'whole' }));
        // Clean is still offered: core does not show the clean yet.
        roots.push(
          await withMap({ ...waits, mapView: mapViewOf({ cleaned: true }), useStatistics }, 'wide', { ...idle, active: true }),
        );
        roots.push(
          await withMap({ ...waits, controls: { ...waits.controls!, choiceDisabled: true }, mapView: mapViewOf({ cleaned: true }), useStatistics }),
        );
        for (const root of roots) {
          expect(root.querySelector('.when-legend')).not.toBeNull();
          expect(root.querySelector('.when-select')).toBeNull();
        }
      });

      const RESET = {
        rooms: [], names: {}, language: 'en', agreed: false, agree: vi.fn(), sending: false, blocked: false, busy: false,
        confirm: vi.fn(), close: vi.fn(), left: vi.fn(),
      };
      const TWO = { ...active, task_rooms: [1, 3], rooms: { '1': 'Bedroom' } };

      it.each([
        ['the order is edited', { order: orderOf({ draft: [1] }) }, idle],
        ['an area is drawn', { area: areaOf({ drawing: true, ready: true }) }, idle],
        ['rooms of a clean stand on the map', { starting: [1] }, idle],
        ['the robot has rooms of a clean open', {}, { ...idle, task_rooms: [1] }],
        ['the page of the suggestion is open', { suggestion: suggestionOf() } as object, idle],
        ['the page that deletes the settings of the rooms is open', { reset: RESET } as object, idle],
      ])('offer no selection while %s, though Clean is offered', async (_, controls, live) => {
        const base = withControls('docked', null, inRooms({ area: 'whole' }));
        const data = { mapView: mapViewOf({ cleaned: true }), useStatistics: () => ready(figures()) };
        const root = await withMap({ ...base, ...data }, 'wide');
        expect(root.querySelector('.when-select')).not.toBeNull();
        const other = await withMap({ controls: { ...base.controls!, ...controls }, ...data }, 'wide', live);
        expect(other.querySelector('.when-legend')).not.toBeNull();
        expect(other.querySelector('.when-select')).toBeNull();
      });

      it('have no subscription while the card cannot be seen, without the map or on patrol', async () => {
        const useStatistics = vi.fn(() => ready(figures()));
        const given = { ...withControls('docked', null, inRooms({ area: 'whole' })), mapView: mapViewOf({ cleaned: true }), useStatistics };
        const root = await withMap(given);
        expect(useStatistics).toHaveBeenLastCalledWith(true);
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        await act(() => void document.dispatchEvent(new Event('visibilitychange')));
        expect(useStatistics).toHaveBeenLastCalledWith(false);
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        await act(() => void document.dispatchEvent(new Event('visibilitychange')));
        expect(useStatistics).toHaveBeenLastCalledWith(true);
        await act(() => render(null, root));
        const none = await show({ ...given, live: ready(idle), mapPicture: () => null }, {}, 'en', { form: 'wide' });
        expect(useStatistics).toHaveBeenLastCalledWith(false);
        expect(none.root.querySelector('.when-cleaned')).toBeNull();
        await withMap({ ...given, mapView: mapViewOf({ cleaned: true, obstacles: false }) }, 'wide', { ...idle, state: 'patrol' });
        expect(useStatistics).toHaveBeenLastCalledWith(false);
        // The pins are none there anyway: not by the user.
        expect(lines().some((line) => line.includes('the user hid them'))).toBe(false);
      });

      it('leave the names where a hidden pin would have moved them', async () => {
        const at = { ...obstacles, items: [{ ...obstacles.items[0], x: 0.3125, y: 0.6 }] };
        const moved = async (view: Partial<MapView>, area: 'whole' | 'rooms' = 'whole') => {
          const root = await withMap({ ...withControls('docked', null, inRooms({ area })), mapView: mapViewOf(view) }, 'wide', { ...idle, obstacles: at });
          return root.querySelector<HTMLElement>('.map-room[data-room="1"]')!.style.getPropertyValue('--spot-dy') !== '';
        };
        // Every element is 400 x 300 but the button of the layers: only a map with a size moves a name.
        vi.stubGlobal('ResizeObserver', class {
          observe() {}
          disconnect() {}
        });
        const sized = (size: number) => function (this: Element) {
          return this.matches('.map-layers-button') ? 44 : size;
        };
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(sized(400));
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(sized(300));
        const seen = [await moved({}), await moved({ obstacles: false }), await moved({}, 'rooms')];
        vi.unstubAllGlobals();
        expect(seen).toEqual([true, false, false]);
      });

      it('leave only the words where the names are hidden', async () => {
        const root = await withLayers({ cleaned: true, names: false }, undefined, { useStatistics: () => ready(figures()) });
        expect(texts(root, '.map-room')).toEqual(['8 days', 'today', 'no data']);
      });

      it('show it in the editor of the order too, under the names whatever the switch says', async () => {
        const base = withControls('docked', null, inRooms({ area: 'whole' }));
        const root = await withMap({
          controls: { ...base.controls!, order: orderOf({ draft: [2] }) },
          mapView: mapViewOf({ cleaned: true, names: false }), useStatistics: () => ready(figures()),
        });
        expect([...root.querySelectorAll('button.map-room')].map((name) => name.getAttribute('aria-label'))).toEqual([
          'Bedroom, 8 days', 'Room 2, number 1 in the order, today', 'Room 3, no data',
        ]);
        expect(button(root)!.getAttribute('aria-label')).toBe('Map layers');
      });

      it('show it during a clean of rooms, which then only rings its room, until the rooms are lost', async () => {
        const useStatistics = vi.fn(() => ready(figures()));
        const data = (rooms: RoomChoice) => ({
          ...withControls('cleaning', null, rooms), facts: { ...noFacts(), currentRoom: 'Bedroom' },
          mapView: mapViewOf({ cleaned: true }), useStatistics,
        });
        const root = await withMap(data(inRooms({ area: 'whole' })), 'wide', TWO);
        expect(root.querySelector('.map-rooms-age')).not.toBeNull();
        expect(root.querySelector('.map-room-ring')).not.toBeNull();
        expect(root.querySelector('.map-rooms-shade, .map-room.dim')).toBeNull();
        const lost = { ...data(inRooms({ area: 'whole', grid: null })), mapPicture: () => picture, live: ready(TWO) };
        await act(() => render(element(lost, {}, 'en', { form: 'wide' }), root));
        expect(root.querySelector('.map-rooms-age, .when-cleaned')).toBeNull();
        expect(useStatistics).toHaveBeenLastCalledWith(false);
      });

      it('hide the names in the full screen of a phone too', async () => {
        const inDialog = async (names: boolean) => {
          const rooms = inRooms({ area: 'zones', grid: houseGrid, frame: HOUSE_FRAME });
          const root = await withMap({ ...withControls('docked', null, rooms), mapView: mapViewOf({ names }) }, 'narrow');
          await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
          const dialog = root.querySelector<HTMLDialogElement>('dialog.zones-dialog')!;
          await act(() => {
            const img = dialog.querySelector<HTMLImageElement>('img.map')!;
            Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
            Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
            img.dispatchEvent(new Event('load'));
          });
          return dialog.querySelectorAll('.map-room').length;
        };
        expect(await inDialog(true)).toBeGreaterThan(0);
        expect(await inDialog(false)).toBe(0);
      });

      it('give the focus of the button that selects on when it goes', async () => {
        const waits = withControls('docked', null, inRooms({ area: 'whole' }));
        const data = { ...waits, mapView: mapViewOf({ cleaned: true }), useStatistics: () => ready(figures()) };
        const root = await withMap(data);
        root.querySelector<HTMLElement>('.when-select')!.focus();
        const later = { ...data, controls: { ...waits.controls!, choiceDisabled: true }, mapPicture: () => picture, live: ready(idle) };
        await act(() => render(element(later, {}, 'en', { form: 'wide' }), root));
        expect(root.querySelector('.when-select')).toBeNull();
        expect(document.activeElement).toBe(root.querySelector('.part-controls'));
      });

      it.each([
        ['while they load', { status: 'loading' } as const, 'Loading…', null],
        ['that cannot be read', ready(figures({ readable: false, maps: [] })), 'The saved statistics could not be read.', 'alert'],
      ])('say so instead of no data for figures %s', async (_, state, line, role) => {
        const root = await withLayers({ cleaned: true }, undefined, { useStatistics: () => state });
        expect(root.querySelector('.map-room-words, .map-rooms-age, .when-legend')).toBeNull();
        const said = root.querySelector('.zone-stage > .map-note')!;
        expect([said.textContent, said.getAttribute('role')]).toEqual([line, role]);
        expect(texts(root, '.map-room')).toEqual(['Bedroom', 'Room 2', 'Room 3']);
      });

      it.each(['not_found', 'unavailable', 'connection_lost', 'x'])('say why there are no figures, as Statistics does: %s', async (code) => {
        const t = createTranslator('en');
        const root = await withLayers({ cleaned: true }, undefined, { useStatistics: () => ({ status: 'error', code }) });
        const expected = await mount(<ErrorNotice code={code} later t={t} />);
        const said = root.querySelector('.zone-stage > [role="alert"]')!;
        expect(said.outerHTML).toBe(expected.innerHTML);
        expect(said.textContent).not.toContain('statistics');
        expect(root.querySelector('.map-room-words, .map-rooms-age, .when-legend')).toBeNull();
      });
    });

    it('has no hint and no names in Rooms while the rooms of the map are not known', async () => {
      const root = await withMap(withControls('docked', null, inRooms({ grid: null })));
      expect(root.querySelector('.map-hint, .map-room, .map-rooms-dim')).toBeNull();
    });

    it('gives the focus of a room name that goes to Rooms, else the Clean section, never the page', async () => {
      const rerender = (root: HTMLElement, data: Partial<DashboardData>) =>
        act(() => render(element({ ...data, mapPicture: () => picture, live: ready(idle) }, {}, 'en', { form: 'wide' }), root));
      // The rooms are lost: Rooms is there and takes it, before the Clean section.
      const root = await withMap(withControls('docked', null, inRooms()));
      root.querySelector<HTMLElement>('.map-room')!.focus();
      await rerender(root, withControls('docked', null, inRooms({ grid: null })));
      await act(async () => {});
      expect(document.activeElement).toBe(root.querySelector('.clean-tab[data-area="rooms"]'));
      // A clean started: no What to clean, no choosing (the names stand read-only), a map that is not zoomed. (One card
      // on the page: a card looks in its own shadow root.)
      document.body.replaceChildren();
      const other = await withMap(withControls('docked', null, inRooms()));
      other.querySelector<HTMLElement>('.map-room')!.focus();
      await rerender(other, withControls('cleaning', null, inRooms()));
      await act(async () => {});
      expect(other.querySelector('.clean-tab, button.map-room')).toBeNull();
      // The names stay, read only (once the new map picture is measured).
      await act(() => {
        const img = other.querySelector<HTMLImageElement>('img.map')!;
        Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
        vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
        img.dispatchEvent(new Event('load'));
      });
      expect(other.querySelectorAll('span.map-room.read').length).toBeGreaterThan(0);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(other.querySelector('.part-controls'));
    });

    it('takes no tap on the map while the settings wait', async () => {
      const rooms = inRooms();
      const root = await withMap(withControls('docked', null, rooms, true));
      await tapAt(root, 0.3125 * 400, 0.5833 * 300);
      expect(rooms.toggle).not.toHaveBeenCalled();
    });

    it('leaves the map as core draws it with the whole home, and while a clean runs', async () => {
      for (const controls of [withControls('docked', null, roomChoice({ grid })), withControls('cleaning', null, inRooms())]) {
        const root = await withMap(controls);
        expect(root.querySelector('.map-rooms-dim, .map-hint, button.map-room')).toBeNull();
        // The names are on the map all the same, read only: plain text, no tap, no focus.
        const names = [...root.querySelectorAll<HTMLElement>('.map-room')];
        expect(names.length).toBeGreaterThan(0);
        expect(names.every((name) => name.tagName === 'SPAN' && name.matches('.read') && !name.matches('.dim, [tabindex]'))).toBe(true);
      }
    });

    describe('the zones', () => {
      const inZones = (more: Partial<RoomChoice> = {}) =>
        roomChoice({ area: 'zones', grid: houseGrid, frame: HOUSE_FRAME, zones: [ROOM_ZONE], names: { '1': 'Bedroom' }, ...more });

      it('edits the zones on the map of a wide card, the names read-only, with Add zone and the hint', async () => {
        const rooms = inZones();
        const root = await withMap(withControls('docked', null, rooms));
        const layer = root.querySelector('.map-over .zone-layer')!;
        expect(layer.classList.contains('editing')).toBe(true);
        expect(root.querySelectorAll('.map-zone')).toHaveLength(1);
        // The names stand under the zones, read only.
        expect(root.querySelector('button.map-room')).toBeNull();
        expect(root.querySelectorAll('span.map-room.read').length).toBeGreaterThan(0);
        expect(texts(root, '.map-hint')).toEqual(['Drag on the map to draw a zone; a corner resizes it, × removes it']);
        await act(() => root.querySelector<HTMLElement>('.map-tools .map-tool-add')!.click());
        expect(rooms.setZones).toHaveBeenCalledWith([ROOM_ZONE, placeZone(houseGrid, HOUSE_FRAME, [ROOM_ZONE])]);
        // A tap on the map chooses no room.
        await tapAt(root, 0.25 * 400, 0.25 * 300);
        expect(rooms.toggle).not.toHaveBeenCalled();
      });

      it('says when five zones are drawn, and Add zone is disabled', async () => {
        const root = await withMap(withControls('docked', null, inZones({ zones: Array(5).fill(ROOM_ZONE) })));
        expect(texts(root, '.map-hint')).toEqual(['Up to 5 zones; remove one to draw another']);
        expect(root.querySelector('.map-tool-add')!.getAttribute('aria-disabled')).toBe('true');
      });

      it('says on a phone that a zone is added while there is none, and only then that they are edited', async () => {
        const tool = async (zones: (typeof ROOM_ZONE)[]) =>
          (await withMap(withControls('docked', null, inZones({ zones })), 'narrow')).querySelector('.map-tool-edit')!.textContent;
        expect(await tool([])).toBe('Add zone');
        expect(await tool([ROOM_ZONE])).toBe('Edit zones');
      });

      it('shows the zones read-only on a phone, and Edit zones opens them full screen; Done keeps them', async () => {
        const rooms = inZones();
        const data = { ...withControls('docked', null, rooms), mapView: mapViewOf({ limits: true }) };
        const root = await withMap(data, 'narrow', { ...idle, map_limits: active.map_limits });
        expect(root.querySelector('.zone-layer')!.classList.contains('editing')).toBe(false);
        expect(root.querySelector('.map-hint')).toBeNull();
        expect(root.querySelector('.map-tool-add')).toBeNull();
        await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
        const dialog = root.querySelector<HTMLDialogElement>('dialog.zones-dialog')!;
        expect(dialog.open).toBe(true);
        // Its own map, measured once loaded.
        await act(() => {
          const img = dialog.querySelector<HTMLImageElement>('img.map')!;
          Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
          Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
          img.dispatchEvent(new Event('load'));
        });
        expect(dialog.querySelector('.zone-layer.editing')).not.toBeNull();
        // The no-go zones stay, under the names and the zones, without their switch.
        expect(dialog.querySelector('.map-over')!.firstElementChild!.matches('.map-limits')).toBe(true);
        expect(dialog.querySelector('.map-layers')).toBeNull();
        expect(texts(dialog, '.map-hint')).toEqual(['Drag a finger to draw a zone']);
        await act(() => dialog.querySelector<HTMLElement>('.map-tool-add')!.click());
        await act(() => dialog.querySelector<HTMLElement>('.zones-done')!.click());
        expect(rooms.setZones).toHaveBeenCalledWith([ROOM_ZONE, placeZone(houseGrid, HOUSE_FRAME, [ROOM_ZONE])]);
        await act(() => new Promise((done) => setTimeout(done)));
        expect(dialog.open).toBe(false);
        expect(lines()).toContain('roborock-dashboard-card: zones: editing full screen');
      });

      it('closes the full screen without keeping anything when the map changes under it', async () => {
        const rerender = (root: HTMLElement, data: Partial<DashboardData>) =>
          act(() => render(element({ ...data, mapPicture: () => picture, live: ready(idle) }, {}, 'en', { form: 'narrow' }), root));
        const rooms = inZones();
        const root = await withMap(withControls('docked', null, rooms), 'narrow');
        await act(() => root.querySelector<HTMLElement>('.map-tool-edit')!.click());
        await rerender(root, withControls('docked', null, inZones({ grid: gridOf({ ...HOUSE, version: 'v2' })!, setZones: rooms.setZones })));
        await act(() => new Promise((done) => setTimeout(done)));
        expect(root.querySelector<HTMLDialogElement>('dialog.zones-dialog')?.open ?? false).toBe(false);
        expect(rooms.setZones).not.toHaveBeenCalled();
        expect(lines()).toContain('roborock-dashboard-card: zones: the full screen closed; the map, the card or the choice changed');
      });

      it('has no zones without a frame, nor while a clean runs', async () => {
        for (const controls of [withControls('docked', null, inZones({ frame: null })), withControls('cleaning', null, inZones())]) {
          const root = await withMap(controls);
          expect(root.querySelector('.zone-layer, .map-tools')).toBeNull();
        }
      });
    });

    describe('the rooms of a running room clean', () => {
      const NAMES = { '1': 'Bedroom', '2': 'Living room', '3': 'Hallway' };
      const roomClean = (task: number[] | null = [1, 3], names: Record<string, string> = NAMES): LivePayload => ({
        ...active,
        rooms: names,
        task_rooms: task,
      });
      /** Now during a clean, the map loaded, the grid of the map known (Whole home). */
      async function during(
        live: LivePayload,
        currentRoom: string | null = 'Hallway',
        rooms = roomChoice({ grid }),
        state = 'cleaning',
        robot: string | null = null,
        starting: readonly number[] = [],
      ) {
        const facts = { ...noFacts(), currentRoom };
        const base = withControls(state, null, rooms, false, starting);
        // The robot's own state, with the clean open (dock work, a recharge).
        const controls = { ...base.controls!, buttons: controlState(state, { state: robot, active: true }) };
        const { root } = await show({ ...base, controls, facts, mapPicture: () => picture, live: ready(live) }, {}, 'en', { form: 'wide' });
        await act(() => {
          const img = root.querySelector<HTMLImageElement>('img.map')!;
          Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
          Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
          img.dispatchEvent(new Event('load'));
        });
        return root;
      }
      const ring = (root: ParentNode) => root.querySelector('svg.map-room-ring')?.getAttribute('data-room') ?? null;

      it('dims the rooms that are not of the clean and rings the room the robot is in, read-only', async () => {
        const putImageData = vi.fn();
        const createImageData = (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
          createImageData,
          putImageData,
        } as unknown as CanvasRenderingContext2D);
        const root = await during(roomClean());
        const layer = root.querySelector('.map-over')!;
        expect(layer.firstElementChild!.matches('.map-cut:has(canvas.map-rooms-dim)')).toBe(true);
        const alpha = (putImageData.mock.lastCall![0] as { data: Uint8ClampedArray }).data.filter((_, i) => i % 4 === 3);
        // Only the cells of room 2, the one room not of the clean.
        expect([...grid.cells].map((cell, i) => (alpha[i] > 0 ? cell : 0)).filter(Boolean)).toEqual(
          [...grid.cells].filter((cell) => cell === 2),
        );
        expect(ring(root)).toBe('3');
        expect(root.querySelector('.map-hint')).toBeNull();
        // Nothing to choose: the map takes no tap, and the names are read only, grey on the dimmed room 2.
        expect(root.querySelector('button.map-room, .clean-tab')).toBeNull();
        expect([...root.querySelectorAll('.map-room.read')].map((name) => [name.getAttribute('data-room'), name.matches('.dim')])).toEqual(
          [['1', false], ['2', true], ['3', false]],
        );
        expect(lines()).toContain('roborock-dashboard-card: the rooms of the clean on the map: %s 2, ring: the room the robot is in');
      });

      it('rings no room for a name that two rooms have, or none of the clean, and says so', async () => {
        const twice = await during(roomClean([1, 3], { ...NAMES, '2': 'Hallway' }));
        expect(twice.querySelector('canvas.map-rooms-dim')).not.toBeNull();
        expect(ring(twice)).toBeNull();
        expect(twice.querySelector('.map-hint')).toBeNull();
        expect(lines()).toContain('roborock-dashboard-card: the rooms of the clean on the map: %s 2, ring: none (not one room of the name)');
        document.body.replaceChildren();
        // A room renamed since, the robot in a room not of the clean, no sensor.
        for (const [room, why] of [['Office', 'not one room of the name'], ['Living room', 'not of the clean'], [null, 'no room']] as const) {
          const root = await during(roomClean(), room);
          expect(ring(root)).toBeNull();
          expect(lines()).toContain(`roborock-dashboard-card: the rooms of the clean on the map: %s 2, ring: none (${why})`);
          document.body.replaceChildren();
        }
      });

      it('shows the rooms a tap on Clean sent until the robot says its own, which win', async () => {
        const chosen = roomChoice({ grid, area: 'rooms', names: NAMES });
        // Just sent, the clean not started yet: no choice, the rooms sent as the clean's.
        const root = await during(roomClean(null), 'Bedroom', chosen, 'docked', null, [1]);
        expect(root.querySelector('button.map-room, .map-hint')).toBeNull();
        expect(ring(root)).toBe('1');
        expect([...root.querySelectorAll('.map-room.read')].map((name) => name.matches('.dim'))).toEqual([false, true, true]);
        expect(lines()).toContain('roborock-dashboard-card: the rooms of the clean on the map: %s 1 sent, ring: the room the robot is in');
        document.body.replaceChildren();
        // The robot's rooms win.
        const live = await during(roomClean([1, 3]), 'Hallway', chosen, 'cleaning', null, [1]);
        expect(ring(live)).toBe('3');
        expect([...live.querySelectorAll('.map-room.read')].map((name) => name.matches('.dim'))).toEqual([false, true, false]);
      });

      it('dims nothing without rooms of the clean or the grid', async () => {
        for (const root of [
          await during(roomClean(null)),
          await during(roomClean([])),
          await during(roomClean(), 'Hallway', roomChoice({ grid: null })),
        ]) {
          expect(root.querySelector('.map-rooms-dim, .map-room-ring, .map-hint')).toBeNull();
        }
      });

      it('shows the rooms of the clean, not the choice, when Clean comes back mid-clean with Rooms chosen', async () => {
        const chosen = roomChoice({ grid, area: 'rooms', names: NAMES });
        // On the dock to recharge (core says docked), and washing the mop on the way.
        for (const [state, robot] of [['docked', 'charging'], ['docked', 'washing_the_mop']] as const) {
          const root = await during(roomClean(), 'Hallway', chosen, state, robot);
          expect(ring(root)).toBe('3');
          expect(root.querySelector('button.map-room')).toBeNull();
          expect(root.querySelector('.map-hint')).toBeNull();
          document.body.replaceChildren();
        }
        // Once the clean's rooms are gone the choice is back.
        vi.mocked(console.debug).mockClear();
        const after = await during(roomClean(null), 'Hallway', chosen, 'docked');
        expect(after.querySelector('.map-room-ring')).toBeNull();
        expect(after.querySelectorAll('.map-room').length).toBeGreaterThan(0);
        expect(texts(after, '.map-hint')).toEqual(['Tap rooms to choose them']);
        expect(lines()).toContain('roborock-dashboard-card: the rooms of the clean on the map: %s none');
      });
    });
  });
});

describe('the advice and the cleaning solution on Now', () => {
  const FLUID_ROW = 'Floor cleaning solution: empty or removed';
  const row = (root: ParentNode) =>
    [...root.querySelectorAll('.station dl > div')].map((line) => `${line.querySelector('dt')!.textContent}: ${line.querySelector('dd')!.textContent}`);
  const docked = { live: ready(idle), stateText: 'Docked' };

  it.each([
    ['docked', docked, noFacts()],
    ['idle away from the dock', { live: ready({ ...idle, state: 'idle' }), stateText: 'Idle' }, noFacts()],
    [
      'in an error',
      { live: ready({ ...idle, state: 'error' }), stateText: 'Error' },
      { ...noFacts(), warnings: [{ error: 'vacuum' as const, code: 'wheels_jammed', text: 'Wheels jammed' }] },
    ],
  ])('tells in the Dock, and nowhere else, that the solution is empty (%s)', async (_, state, facts) => {
    const { root } = await show({ ...state, facts: { ...facts, fluidEmpty: true } });
    expect(row(root)).toEqual([FLUID_ROW]);
    // The log names the Dock among what Now shows, also when the row is all it has.
    expect(lines().filter((line) => line.includes('Now shows')).at(-1)).toContain('station');
    expect(root.querySelector('.now-warnings')?.textContent ?? '').not.toContain('solution');
    // A plain row: no icon and no warning's look, without any drying or button.
    const station = root.querySelector('.station')!;
    expect(station.querySelector('dl .icon, dl [class*="warning"]')).toBeNull();
    expect(station.classList.contains('section-warning')).toBe(false);
    expect(station.querySelector('.station-action')).toBeNull();
  });

  it('keeps the row beside the drying, also with the controls off', async () => {
    const { root } = await show({ ...docked, controls: null, facts: { ...noFacts(), drying: '40 min', fluidEmpty: true } });
    expect(row(root)).toEqual(['Mop drying: 40 min left', FLUID_ROW]);
  });

  it.each([false, null])('has no row while the sensor says %s', async (fluidEmpty) => {
    const { root } = await show({ ...docked, facts: { ...noFacts(), fluidEmpty } });
    expect(row(root)).toEqual([]);
    const drying = await show({ ...docked, facts: { ...noFacts(), drying: '40 min', fluidEmpty } });
    expect(row(drying.root)).toEqual(['Mop drying: 40 min left']);
  });

  it('has no such row while the vacuum cleans', async () => {
    const { root } = await show({ facts: { ...noFacts(), fluidEmpty: true } });
    expect(row(root)).toEqual([]);
    expect(root.textContent).not.toContain('solution');
  });

  it('gives the advice in the warnings and not in the steps of a clean', async () => {
    const error: TimelineEvent = { time: begin + 1, type: 'error', raw_type: 0, values: { '311': 5 } };
    const facts = { ...noFacts(), warnings: [{ error: 'vacuum' as const, code: 'main_brush_jammed', text: 'Main brush jammed' }] };
    const { root } = await show({ live: ready({ ...active, events: [error] }), facts });
    const advice = t('advice.main_brush');
    expect(texts(root, '.now-warnings .warning-advice')).toEqual([advice]);
    expect(labels(root).join()).toContain('Main brush jammed');
    expect(root.querySelector('.steps')!.textContent).not.toContain(advice);
    expect(root.textContent!.split(advice)).toHaveLength(2);
  });
});

describe('the cleaning order in Now', () => {
  const grid = gridOf(commands.answers.map_rooms.example as MapRoomsPayload)!;
  const names = { '1': 'Bedroom', '2': 'Living room' };
  const choice: RoomChoice = {
    area: 'whole', grid, chosen: [], zones: [], frame: null, names,
    choose: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
  };
  type Order = NonNullable<DashboardData['controls']>['order'];
  function controlsOf(order: Partial<Order> = {}, more: Partial<NonNullable<DashboardData['controls']>> = {}) {
    return {
      buttons: controlState('docked', { state: null, active: false }), station: [], pending: new Set<never>(),
      busy: false, blocked: false, note: null, notices: [], press: vi.fn(), stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set<never>(),
      settingsBlocked: () => false, choiceDisabled: false, choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null, pendingPart: null, partSending: false, resetNotice: null, otherNotices: [],
      resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(), saveOrder: vi.fn(), savingOrder: false, resetRooms: vi.fn(), resettingRooms: false, tell: vi.fn(), routines: 'hidden' as const,
      pendingRoutine: null, pressRoutine: vi.fn(), cleanLabel: 'Clean: whole home', cleaning: null,
      settingsShown: vi.fn(), askMode: vi.fn(), rooms: choice, roomSettings: null, zoneSettings: null, suggestion: null, reset: null, starting: [], routineList: [], area: areaOf(),
      order: {
        status: 'unknown' as const, segments: [], read: vi.fn(() => Promise.resolve()), stored: vi.fn(),
        forget: vi.fn(), draft: null, open: vi.fn(() => Promise.resolve(true)), set: vi.fn(), cancel: vi.fn(),
        offered: true, opening: false, ...order,
      },
      ...more,
    };
  }
  const given = (controls: ReturnType<typeof controlsOf>, form: PanelProps['form'] = 'wide') => ({
    data: { controls, mapPicture: () => picture, live: ready(idle) },
    layout: { form },
  });
  async function withMap(controls: ReturnType<typeof controlsOf>, form: PanelProps['form'] = 'wide') {
    const { root } = await show(given(controls, form).data, {}, 'en', { form });
    await act(() => {
      const img = root.querySelector<HTMLImageElement>('img.map')!;
      Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
      vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
      img.dispatchEvent(new Event('load'));
    });
    return root;
  }
  const action = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.part-controls .section-action');

  it('puts Order in the head of Clean, on a phone in the section of the Settings line', async () => {
    const wide = controlsOf();
    const { root } = await show(given(wide).data, {}, 'en', { form: 'wide' });
    expect(action(root)!.textContent).toBe('Order');
    expect(root.querySelector('.part-settings .section-action')).toBeNull();
    await act(() => action(root)!.click());
    expect(wide.order.open).toHaveBeenCalledTimes(1);
    const phone = await show(given(controlsOf(), 'narrow').data, {}, 'en', { form: 'narrow' });
    expect(action(phone.root)).toBeNull();
    expect(phone.root.querySelector('.part-settings .section-action')!.textContent).toBe('Order');
  });

  it('says that the order could not be read, where the editor did not open', async () => {
    const controls = controlsOf({ open: vi.fn(() => Promise.resolve(false)) });
    const { root } = await show(given(controls).data, {}, 'en', { form: 'wide' });
    await settle(() => action(root)!.click());
    expect(controls.tell).toHaveBeenCalledExactlyOnceWith('The order could not be read from the vacuum.');
  });

  it.each([
    ['without the feature, during a clean and in an error', controlsOf({ offered: false })],
    ['where Clean is not offered', controlsOf({ offered: false }, { buttons: controlState('cleaning', { state: null, active: true }) })],
  ])('has no Order %s', async (_, controls) => {
    const { root } = await show(given(controls).data, {}, 'en', { form: 'wide' });
    expect(root.querySelector('.section-action[aria-disabled], .part-controls .section-action')).toBeNull();
  });

  it.each([
    ['the grid is not known', controlsOf({}, { rooms: { ...choice, grid: null } })],
    ['the settings wait', controlsOf({}, { choiceDisabled: true })],
  ])('dims Order while %s', async (_, controls) => {
    const { root } = await show(given(controls).data, {}, 'en', { form: 'wide' });
    expect(action(root)!.getAttribute('aria-disabled')).toBe('true');
    await act(() => action(root)!.click());
    expect(controls.order.open).not.toHaveBeenCalled();
  });

  it('draws the editor in the place of Clean, with the numbers and the hint on the map', async () => {
    const controls = controlsOf({ draft: [2, 1], segments: [2, 1] });
    const root = await withMap(controls);
    expect(root.querySelector('.clean-tabs, .control-clean')).toBeNull();
    expect(texts(root, '.part-controls h3')).toEqual(['Order']);
    expect(root.querySelector('.map-hint')!.textContent).toBe('Tap the rooms in cleaning order');
    expect(texts(root, 'button.map-room .map-room-check')).toEqual(['2', '1']);
    await act(() => root.querySelector<HTMLButtonElement>('button.map-room[data-room="3"]')!.click());
    expect(controls.order.set).toHaveBeenLastCalledWith([2, 1, 3]);
    const at = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.part-controls button')].find((one) => one.textContent === name)!;
    await act(() => at('Start over').click());
    expect(controls.order.set).toHaveBeenLastCalledWith([]);
    await act(() => at('Save').click());
    expect(controls.saveOrder).toHaveBeenCalledExactlyOnceWith([2, 1]);
    await act(() => at('Cancel').click());
    expect(controls.order.cancel).toHaveBeenCalledTimes(1);
  });

  it('stands a suggestion for the rooms in the place of Clean, and then no room can be chosen; on a phone in the sheet only', async () => {
    const suggestion = suggestionOf();
    const rooms = { ...choice, area: 'rooms' as const };
    const choosable = (root: ParentNode) => root.querySelectorAll('button.map-room').length;
    const more = (one: object | null) => ({ rooms, suggestion: one }) as object;
    expect(choosable(await withMap(controlsOf({}, more(null))))).toBeGreaterThan(0);
    const wide = await withMap(controlsOf({}, more(suggestion)));
    expect([choosable(wide), texts(wide, '.part-controls h3')]).toEqual([0, ['Suggestion for the rooms']]);
    const phone = await withMap(controlsOf({}, more(suggestion)), 'narrow');
    expect(choosable(phone)).toBeGreaterThan(0);
    expect(phone.querySelector('.suggest')).toBeNull();
  });

  it('draws no zones, nor their tool, under the editor', async () => {
    const zoned: RoomChoice = {
      ...choice, area: 'zones', grid: houseGrid, frame: HOUSE_FRAME, zones: [ROOM_ZONE],
    };
    const without = await withMap(controlsOf({}, { rooms: zoned }));
    expect(without.querySelector('.map-zone')).not.toBeNull();
    const root = await withMap(controlsOf({ draft: [] }, { rooms: zoned }));
    expect(root.querySelector('.map-zone, .map-tool-add')).toBeNull();
  });

  it.each([
    ['the settings wait', { choiceDisabled: true }],
    ['the rooms of the map are not known', { rooms: { ...choice, grid: null } }],
  ])('dims Save while %s', async (_, more) => {
    const controls = controlsOf({ draft: [2] }, more);
    const { root } = await show(given(controls).data, {}, 'en', { form: 'wide' });
    const save = root.querySelector<HTMLButtonElement>('.part-controls .control-main')!;
    expect(save.getAttribute('aria-disabled')).toBe('true');
    await act(() => save.click());
    expect(controls.saveOrder).not.toHaveBeenCalled();
  });

  it('shows on Order that it is being read, and takes no second tap', async () => {
    const controls = controlsOf({ opening: true });
    const { root } = await show(given(controls).data, {}, 'en', { form: 'wide' });
    const order = action(root)!;
    expect([order.getAttribute('aria-busy'), order.getAttribute('aria-disabled')]).toEqual(['true', 'true']);
    expect(order.querySelector('.control-spinner')).not.toBeNull();
    expect(order.textContent).toBe('Order');
    await act(() => order.click());
    expect(controls.order.open).not.toHaveBeenCalled();
  });

  it('a tap on the map numbers the room under it, and nothing while it saves', async () => {
    const { width, height } = grid.payload;
    const cell = grid.cells.findIndex((room) => room !== 0);
    const [x, y] = [((cell % width) + 0.5) / width, (Math.floor(cell / width) + 0.5) / height];
    const under = roomAt(grid, x, y)!;
    expect(under).toBeGreaterThan(0);
    for (const saving of [false, true]) {
      const controls = controlsOf({ draft: [] }, { savingOrder: saving });
      const root = await withMap(controls);
      await act(() => {
        const img = root.querySelector('img.map')!;
        img.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 400 * x, clientY: 300 * y }));
        img.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 400 * x, clientY: 300 * y }));
      });
      expect(vi.mocked(controls.order.set).mock.calls).toEqual(saving ? [] : [[[under]]]);
      expect(root.querySelector('button.map-room')!.getAttribute('aria-disabled')).toBe(saving ? 'true' : null);
    }
  });

  it('numbers the chosen rooms of Rooms by the stored order, else keeps the checks', async () => {
    const rooms: RoomChoice = { ...choice, area: 'rooms', chosen: [1, 2] };
    const numbered = await withMap(controlsOf({ segments: [2, 3, 1] }, { rooms }));
    expect(texts(numbered, '.map-room-check')).toEqual(['2', '1']);
    const plain = await withMap(controlsOf({}, { rooms }));
    expect(texts(plain, '.map-room-check')).toEqual(['', '']);
    expect(plain.querySelectorAll('.map-room-check .icon')).toHaveLength(2);
  });

  it('gives the focus to the Order section on opening, and back to the action on closing', async () => {
    const closed = controlsOf();
    const { root } = await show(given(closed).data, {}, 'en', { form: 'wide' });
    action(root)!.focus();
    const draw = (controls: ReturnType<typeof controlsOf>) =>
      act(() => render(element(given(controls).data, {}, 'en', { form: 'wide' }), root));
    await draw(controlsOf({ draft: [] }));
    const section = root.querySelector<HTMLElement>('.part-controls')!;
    expect(document.activeElement).toBe(section);
    section.querySelector<HTMLButtonElement>('.control-main')!.focus();
    await draw(closed);
    expect(document.activeElement).toBe(action(root));
  });
});

// The states of the boards now-add-area-wide and now-add-area-phone.
describe('adding an area to a clean', () => {
  type Area = ReturnType<typeof areaOf>;
  const ADD = { kind: 'add_area' as const, disabled: false };
  const drawing = (more: Partial<Area> = {}) => areaOf({ drawing: true, ready: true, ...more });
  const adding: Partial<LivePayload> = {
    room_id: 36,
    rooms: {},
    events: [
      { time: 1, type: 'supplement_clean_start', raw_type: 61, values: { '611': 1 } },
      { time: 2, type: 'segment_clean_start', raw_type: 42, values: { '2': 36 } },
    ],
  };
  interface Given {
    form?: PanelProps['form'];
    grid?: RoomChoice['grid'];
    live?: Partial<LivePayload>;
    language?: string;
    controls?: Partial<NonNullable<DashboardData['controls']>>;
    /** What the URL of the picture ends in: the state of core's image entity. */
    url?: string;
  }
  function given(area: Area, { form = 'wide', grid = houseGrid, live = {}, language = 'en', controls = {}, url = '' }: Given = {}) {
    const rooms = {
      area: 'whole', grid, chosen: [], zones: [], frame: grid && HOUSE_FRAME, names: {},
      choose: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
    } as RoomChoice;
    const all: NonNullable<DashboardData['controls']> = {
      buttons: controlState('cleaning', { state: 'segment_cleaning', active: true, open: true }), station: [], pending: new Set(),
      busy: false, blocked: false, note: null, notices: [], press: vi.fn(), stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set<never>(),
      settingsBlocked: () => false, choiceDisabled: false, choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null, pendingPart: null, partSending: false, resetNotice: null, otherNotices: [],
      resetPart: vi.fn(), cleanActions: [{ kind: 'skip', disabled: false }, ADD], act: vi.fn(), addArea: vi.fn(),
      saveOrder: vi.fn(), savingOrder: false, resetRooms: vi.fn(), resettingRooms: false, tell: vi.fn(), routines: 'hidden', pendingRoutine: null,
      pressRoutine: vi.fn(), cleanLabel: 'Clean: whole home', cleaning: null, settingsShown: vi.fn(), askMode: vi.fn(),
      rooms, roomSettings: null, zoneSettings: null, suggestion: null, reset: null, starting: [], routineList: [], area,
      order: {
        status: 'unknown', segments: [], read: vi.fn(() => Promise.resolve()), stored: vi.fn(), forget: vi.fn(),
        draft: null, open: vi.fn(() => Promise.resolve(true)), set: vi.fn(), cancel: vi.fn(), offered: false, opening: false,
      },
      ...controls,
    };
    // The memory of the picture is the card's: it stays over a redraw.
    return { data: { controls: all, mapPicture: () => ({ ...picture, url: picture.url + url }), mapShape: shape, failedPictures: failed, live: ready({ ...active, task_rooms: null, ...live }) }, form, language };
  }
  let shape: DashboardData['mapShape'];
  let failed: Set<string>;
  beforeEach(() => {
    shape = {};
    failed = new Set();
  });
  /** Loads the picture of each map: 4 pixels for each cell of the grid, unless said otherwise. */
  const load = (root: ParentNode, width = 640, height = 480) =>
    act(() => {
      for (const img of root.querySelectorAll<HTMLImageElement>('img.map')) {
        Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
        vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
        img.dispatchEvent(new Event('load'));
      }
    });
  async function showArea(area: Area, more: Given = {}, size?: [number, number]) {
    const { data, form, language } = given(area, more);
    const { root } = await show(data, {}, language, { form });
    await load(root, ...(size ?? []));
    return root;
  }
  const again = (root: HTMLElement, area: Area, more: Given = {}) => {
    const { data, form, language } = given(area, more);
    return act(() => render(element(data, {}, language, { form }), root));
  };
  const pills = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.this-clean .station-action')];
  const names = (root: ParentNode) => pills(root).map((pill) => pill.textContent);
  const off = (node: Element | undefined) => node?.getAttribute('aria-disabled') === 'true';
  const at = (root: ParentNode, name: string) => button(root, name)!;

  it('opens from its pill in This clean, dimmed without the rooms of the map or its picture', async () => {
    const area = areaOf();
    const root = await showArea(area);
    expect(names(root)).toEqual(['Skip: Kitchen', 'Add an area']);
    expect(off(pills(root)[1])).toBe(false);
    await act(() => pills(root)[1].click());
    expect(area.start).toHaveBeenCalledTimes(1);
    await again(root, area, { grid: null });
    expect(off(pills(root)[1])).toBe(true);
    await act(() => pills(root)[1].click());
    expect(area.start).toHaveBeenCalledTimes(1);
    const { data } = given(area);
    const none = await show({ ...data, mapPicture: () => null }, {}, 'en', { form: 'wide' });
    expect(off(pills(none.root)[1])).toBe(true);
  });

  it('nothing drawn: the hint, the button of the map, and Clean this area waits', async () => {
    const area = drawing();
    const root = await showArea(area);
    expect(texts(root, '.map-hint')).toEqual(['Drag on the map to draw an area']);
    expect(texts(root, '.map-tools button')).toEqual(['Add an area']);
    expect(root.querySelector('.zone-layer.editing')).not.toBeNull();
    expect(texts(root, '.this-clean .control-note')).toEqual(['The vacuum cleans this area right away, then goes on with the rest.']);
    expect(names(root)).toEqual(['Clean this area', 'Cancel']);
    // Cancel has no icon: an × closes or removes.
    expect([...root.querySelectorAll('.this-clean .station-action')].map((one) => one.querySelector('svg') !== null)).toEqual([true, false]);
    expect([off(pills(root)[0]), pills(root)[0].matches('.station-stop')]).toEqual([true, false]);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
    // Pause and End stay where they are.
    expect(texts(root, '.part-controls .control')).toEqual(['Pause', 'End and go to the dock']);
    await act(() => at(root.querySelector('.map-tools')!, 'Add an area').click());
    expect(area.set).toHaveBeenCalledWith(placeZone(houseGrid, HOUSE_FRAME, []));
  });

  it('a rectangle: its size, no number and no ×, and one tap sends it', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    expect(root.querySelector('.map-hint, .map-tools button, .zone-number, .zone-remove')).toBeNull();
    expect(texts(root, '.map-zone .zone-label')).toEqual(['2.0 × 2.4 m']);
    expect(root.querySelector('.map-zone')!.getAttribute('aria-label')).toBe('Added area, 2.0 × 2.4 m');
    const [clean, cancel] = pills(root);
    expect([off(clean), clean.matches('.station-stop')]).toEqual([false, true]);
    await act(() => clean.click());
    expect(area.send).toHaveBeenCalledTimes(1);
    await act(() => cancel.click());
    expect(area.cancel).toHaveBeenCalledTimes(1);
  });

  it('speaks Polish', async () => {
    const root = await showArea(drawing(), { language: 'pl', live: adding });
    expect(texts(root, '.map-hint')).toEqual(['Przeciągnij po mapie, aby narysować obszar']);
    expect(texts(root, '.this-clean .control-note')).toEqual([
      'Robot posprząta ten obszar od razu, a potem wróci do reszty.',
      'Nowy obszar zastąpi ten, który robot właśnie sprząta.',
    ]);
    expect(names(root)).toEqual(['Posprzątaj obszar', 'Anuluj']);
  });

  it('says that it replaces an added area under way', async () => {
    const root = await showArea(drawing({ zone: ROOM_ZONE }), { live: adding });
    expect(texts(root, '.this-clean .control-note')[1]).toBe('The new area replaces the one being cleaned now.');
  });

  it.each([
    ['too_small', 'The area is too small'],
    ['outside_map', 'The area covers no room'],
  ] as const)('a rectangle that is %s says so and is not sent', async (problem, label) => {
    const area = drawing({ zone: ROOM_ZONE, problem });
    const root = await showArea(area);
    expect([names(root)[0], off(pills(root)[0])]).toEqual([label, true]);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Area>, Given, [number, number]?]>([
    ['the grid is read', { ready: false }, { grid: null }],
    ['the picture is not of the size of the grid', { zone: ROOM_ZONE }, {}, [660, 480]],
  ])('draws and takes nothing while %s', async (_, more, props, size) => {
    const area = drawing(more);
    const root = await showArea(area, props, size);
    expect(root.querySelector('.zone-layer, .map-tools button, .map-hint')).toBeNull();
    expect(names(root)).toEqual(['Clean this area', 'Cancel']);
    expect(off(pills(root)[0])).toBe(true);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
  });

  it('has the rectangle back once the picture of the new grid loaded', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area, {}, [660, 480]);
    await load(root);
    expect(root.querySelectorAll('.map-zone')).toHaveLength(1);
    expect(off(pills(root)[0])).toBe(false);
  });

  /** The grid after it was renewed; the test's picture of it has the same size. */
  const renewed = { ...houseGrid, payload: { ...houseGrid.payload, version: 'v2' } };
  const layers = (root: ParentNode) => root.querySelectorAll('.zone-layer').length;

  it.each([
    ['together', false],
    ['the grid first', true],
  ])('draws and takes nothing on the old picture once the new grid and the new picture came (%s)', async (_, apart) => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    if (apart) {
      await again(root, area, { grid: renewed });
    }
    await again(root, area, { grid: renewed, url: '1' });
    expect(root.querySelector('.zone-layer, .map-tools button, .map-hint')).toBeNull();
    expect(off(pills(root)[0])).toBe(true);
    const image = root.querySelector('img.map')!;
    await act(() => {
      for (const [type, at] of [['pointerdown', 40], ['pointermove', 200], ['pointerup', 200]] as const) {
        image.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: at, clientY: at }));
      }
      pills(root)[0].click();
    });
    expect([area.set, area.send].map((call) => vi.mocked(call).mock.calls.length)).toEqual([0, 0]);
    await load(root);
    expect([layers(root), off(pills(root)[0])]).toEqual([1, false]);
    expect(texts(root, '.map-zone .zone-label')).toEqual(['2.0 × 2.4 m']);
    await act(() => pills(root)[0].click());
    expect(area.send).toHaveBeenCalledTimes(1);
  });

  it('stays while the next picture of the same grid loads, and with a new grid whose picture keeps its URL', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    await again(root, area, { url: '1' });
    expect([layers(root), off(pills(root)[0])]).toEqual([1, false]);
    await load(root);
    await again(root, area, { url: '1', grid: renewed });
    expect([layers(root), off(pills(root)[0])]).toEqual([1, false]);
  });

  it('does not take the old picture for a grid that came while the next one loads', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area, { grid: null });
    // Drawn twice: what the first one kept of the picture would show in the second.
    await again(root, area, { grid: renewed, url: '1' });
    await again(root, area, { grid: renewed, url: '1' });
    expect([layers(root), off(pills(root)[0])]).toEqual([0, true]);
  });

  it('stays on the picture of a new grid while the one after it loads', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    await again(root, area, { grid: renewed, url: '1' });
    await load(root);
    await again(root, area, { grid: renewed, url: '2' });
    expect([layers(root), off(pills(root)[0])]).toEqual([1, false]);
  });

  it('waits after a picture that did not load, until the next one has', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    await again(root, area, { url: '1' });
    await act(() => void root.querySelector('img.map')!.dispatchEvent(new Event('error')));
    expect([layers(root), off(pills(root)[0])]).toEqual([0, true]);
    await again(root, area, { url: '2' });
    expect([layers(root), off(pills(root)[0])]).toEqual([0, true]);
    await load(root);
    expect([layers(root), off(pills(root)[0])]).toEqual([1, false]);
  });

  it('dims Clean this area while another control is on its way', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area, { controls: { pending: new Set(['skip']), cleanActions: [{ ...ADD, disabled: true }] } });
    expect(off(pills(root)[0])).toBe(true);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
  });

  it('waits while the vacuum is paused or on its way, and keeps the rectangle', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area, { controls: { cleanActions: [{ kind: 'back', disabled: false }] } });
    expect(root.querySelectorAll('.map-zone')).toHaveLength(1);
    expect(names(root)).toEqual(['Clean this area', 'Cancel']);
    expect(off(pills(root)[0])).toBe(true);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
  });

  it('turns a ring while it is sent, and nothing is drawn meanwhile', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area, { controls: { pending: new Set(['add_area']), cleanActions: [{ ...ADD, disabled: true }] } });
    expect(pills(root)[0].getAttribute('aria-busy')).toBe('true');
    const zone = root.querySelector<HTMLElement>('.map-zone')!;
    await act(() => void zone.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(area.set).not.toHaveBeenCalled();
  });

  it('does not send during a drag, whose rectangle is not the one kept', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    const layer = root.querySelector<HTMLElement>('.zone-layer')!;
    layer.setPointerCapture = vi.fn();
    const pointer = (type: string, x: number, y: number) => act(() => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
      Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
      layer.dispatchEvent(event);
    });
    await pointer('pointerdown', 200, 200);
    await pointer('pointermove', 260, 260);
    expect(off(pills(root)[0])).toBe(true);
    await act(() => pills(root)[0].click());
    expect(area.send).not.toHaveBeenCalled();
    await pointer('pointerup', 260, 260);
    expect(area.set).toHaveBeenCalledTimes(1);
    expect(off(pills(root)[0])).toBe(false);
  });

  it('gives the focus of the rectangle back to it after the grid was read again', async () => {
    const area = drawing({ zone: ROOM_ZONE });
    const root = await showArea(area);
    root.querySelector<HTMLElement>('.map-zone')!.focus();
    await again(root, drawing({ ready: false }), { grid: null });
    await act(async () => {});
    expect(document.activeElement).toBe(pills(root)[0]);
    await again(root, area);
    expect(document.activeElement).toBe(root.querySelector('.map-zone'));
    // Not taken from where the user went meanwhile.
    await again(root, drawing({ ready: false }), { grid: null });
    await act(async () => {});
    pills(root)[1].focus();
    await again(root, area);
    expect(document.activeElement).toBe(pills(root)[1]);
  });

  it('moves the focus to the rectangle from the button that drew it, and to Add an area from Cancel', async () => {
    const root = await showArea(drawing());
    at(root.querySelector('.map-tools')!, 'Add an area').focus();
    await again(root, drawing({ zone: ROOM_ZONE }));
    await act(async () => {});
    expect(document.activeElement).toBe(root.querySelector('.map-zone'));
    pills(root)[1].focus();
    await again(root, areaOf());
    await act(async () => {});
    expect(document.activeElement).toBe(pills(root)[1]);
    expect(pills(root)[1].textContent).toBe('Add an area');
  });

  describe('on a phone', () => {
    const dialogOf = (root: ParentNode) => root.querySelector<HTMLDialogElement>('dialog.zones-dialog');
    const closing = () => act(() => new Promise((done) => setTimeout(done)));

    it('draws full screen, with the note and the two buttons under the map', async () => {
      const area = drawing();
      const root = await showArea(area, { form: 'narrow', live: adding });
      const dialog = dialogOf(root)!;
      expect(dialog.open).toBe(true);
      expect(texts(dialog, 'h2')).toEqual(['Add an area']);
      expect(texts(dialog, '.map-hint')).toEqual(['Drag on the map to draw an area']);
      expect(texts(dialog, '.map-tools button')).toEqual(['Add an area']);
      expect(texts(dialog, '.area-foot p')).toEqual([
        'The vacuum cleans this area right away, then goes on with the rest.',
        'The new area replaces the one being cleaned now.',
      ]);
      expect(texts(dialog, '.area-foot button')).toEqual(['Clean this area', 'Cancel']);
      expect(at(dialog, 'Cancel').querySelector('svg')).toBeNull();
      expect(off(at(dialog, 'Clean this area'))).toBe(true);
      // The tab under it keeps its actions, and draws no area.
      expect(names(root)).toEqual(['Skip the added area', 'Add an area']);
      expect(root.querySelectorAll('.zone-layer')).toHaveLength(1);
      await act(() => at(dialog, 'Cancel').click());
      expect(area.cancel).toHaveBeenCalledTimes(1);
    });

    it('sends the rectangle, and says a refusal over the buttons', async () => {
      const area = drawing({ zone: ROOM_ZONE });
      const root = await showArea(area, { form: 'narrow', controls: { notices: ['Refused'] } });
      const dialog = dialogOf(root)!;
      expect(texts(dialog, '.map-zone .zone-label')).toEqual(['2.0 × 2.4 m']);
      await act(() => at(dialog, 'Clean this area').click());
      expect(area.send).toHaveBeenCalledTimes(1);
      expect(texts(dialog, '[role="status"]')).toEqual(['Refused']);
    });

    it('Escape cancels; a card that widened does not, and draws on in its place', async () => {
      const area = drawing({ zone: ROOM_ZONE });
      const root = await showArea(area, { form: 'narrow' });
      await again(root, area, { form: 'wide' });
      await closing();
      expect(area.cancel).not.toHaveBeenCalled();
      expect(root.querySelectorAll('.zone-layer.editing')).toHaveLength(1);
      await again(root, area, { form: 'narrow' });
      expect(dialogOf(root)!.open).toBe(true);
      await act(() => dialogOf(root)!.close());
      await closing();
      expect(area.cancel).toHaveBeenCalledTimes(1);
    });

    it('waits for its own picture: that of the tab under it does not count for it', async () => {
      const area = drawing({ zone: ROOM_ZONE });
      const root = await showArea(area, { form: 'narrow' });
      await again(root, area, { form: 'narrow', grid: renewed, url: '1' });
      const dialog = dialogOf(root)!;
      const [tab] = [...root.querySelectorAll('img.map')].filter((image) => !dialog.contains(image));
      await load(tab.parentElement!);
      expect(layers(dialog)).toBe(0);
      const clean = at(dialog, 'Clean this area');
      expect(off(clean)).toBe(true);
      const image = dialog.querySelector('img.map')!;
      await act(() => {
        for (const [type, place] of [['pointerdown', 40], ['pointermove', 200], ['pointerup', 200]] as const) {
          image.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: place, clientY: place }));
        }
        clean.click();
      });
      expect([area.set, area.send].map((call) => vi.mocked(call).mock.calls.length)).toEqual([0, 0]);
      await load(dialog);
      expect([layers(dialog), off(at(dialog, 'Clean this area'))]).toEqual([1, false]);
    });

    it('opens with the size of the map of the tab, before its own picture loaded', async () => {
      const root = await showArea(areaOf(), { form: 'narrow' });
      await again(root, drawing(), { form: 'narrow' });
      const styles = [...root.querySelectorAll<HTMLElement>('.map-view')].map((view) => view.getAttribute('style'));
      expect(styles).toHaveLength(2);
      expect(styles[0]).toContain('--');
      expect(styles[1]).toBe(styles[0]);
    });

    it('stays without the grid, and goes with the drawing', async () => {
      const root = await showArea(drawing({ zone: ROOM_ZONE }), { form: 'narrow' });
      await again(root, drawing({ ready: false }), { form: 'narrow', grid: null, controls: { cleanActions: [] } });
      expect(dialogOf(root)!.open).toBe(true);
      await again(root, areaOf(), { form: 'narrow' });
      expect(dialogOf(root)).toBeNull();
    });
  });
});
