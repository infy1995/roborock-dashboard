import history from '../../../../tests/fixtures/websocket/history.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import record from '../../../../tests/fixtures/websocket/record.json';
import type { DashboardData, Nav } from '../../card/panels';
import type { VacuumFacts } from '../../data/facts';
import type { Loadable } from '../../data/hooks';
import { PhotoChanges } from '../../data/photo-changes';
import type { HistoryPayload, LivePayload, RecordPayload, RecordSummary } from '../../data/types';
import { formatTime, shortDayLabel } from '../../format/dates';
import { typeName } from '../../format/labels';
import { createTranslator } from '../../i18n';
import { button, mount, noFacts, settle, texts } from '../../testing/fake-hass';
import type { Form } from '../../ui/form';
import { NowPanel } from '.';
import { lastHeadline } from './last-clean';
import { earlierCleans } from './recent';

const t = createTranslator('en');
const idle = liveIdle as unknown as LivePayload;
const example = record as unknown as RecordPayload;
const records = (history as HistoryPayload).records;
const NEWEST = records[0];

/** Five cleans a day apart, the newest first: the newest is the last clean. */
const five: RecordSummary[] = [0, 1, 2, 3, 4].map((days) => ({
  ...NEWEST,
  record_id: NEWEST.record_id - days * 86_400,
  begin: new Date(Date.parse(NEWEST.begin!) - days * 86_400_000).toISOString(),
  end: new Date(Date.parse(NEWEST.end!) - days * 86_400_000).toISOString(),
  duration_s: 900 + days * 60,
}));

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const list = (items: RecordSummary[]) =>
  ready<HistoryPayload>({ records: items, total: items.length, complete: true });

let debug: ReturnType<typeof vi.spyOn>;
let reads: [number, boolean | undefined][];
let answer: Loadable<RecordPayload>;
/** What the card keeps of the vacuum, for as long as it lives. */
let memory: PhotoChanges;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NEWEST.end!));
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  reads = [];
  answer = ready(example);
  memory = new PhotoChanges();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function element(
  data: Partial<DashboardData> = {},
  nav: Partial<Nav> = {},
  language = 'en',
  open = vi.fn(),
  form: Form = 'narrow',
) {
  return (
    <NowPanel
      data={{
        live: ready(idle),
        history: list(five),
        stateText: 'Docked',
        loadMore: () => {},
        retryMore: () => {},
        useRecord: (id, ask) => {
          reads.push([id, ask]);
          return answer;
        },
        usePhotos: () => ({ status: 'loading' }),
        starPhoto: () => Promise.resolve(null),
        deletePhoto: () => Promise.resolve(null),
        obstaclePhoto: () => Promise.resolve({ code: 'not_found' }),
        mapPicture: () => null,
        failedPictures: new Set(),
        mapShape: {},
        mapZoom: { places: new Map() },
        usePastMap: () => ({ kind: 'fallback', reason: 'missing' }),
        pastMapShape: {},
        pastMapZoom: { places: new Map(), volatile: true },
        entityId: 'vacuum.robot',
        photoChanges: memory,
        facts: noFacts(),
        ...data,
      }}
      nav={{ panel: 'now', recordId: null, available: () => true, open, ...nav }}
      t={createTranslator(language)}
      form={form}
      language={language}
    />
  );
}

async function show(data: Partial<DashboardData> = {}, nav: Partial<Nav> = {}, language = 'en') {
  const open = vi.fn();
  const root = await mount(element(data, nav, language, open));
  return { root, open };
}

const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));
const stepsLines = () => lines().filter((line) => line.includes('steps of the last clean'));

describe('the last clean with its steps', () => {
  it('reads the record of the last clean without asking the robot', async () => {
    const { root } = await show();
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads.map(String))).toEqual(new Set([String([NEWEST.record_id, false])]));
    const steps = root.querySelector('.last-clean .last-steps')!;
    // Its last room with the newest small steps, as while cleaning.
    expect(texts(steps, '.step-label')).toEqual(['Start: Kitchen', 'Unknown step (99)']);
    expect(stepsLines()).toEqual([]);
  });

  it('shows the facts alone while the record loads', async () => {
    answer = { status: 'loading' };
    const { root } = await show();
    expect(texts(root, '.last-clean-headline > span')).toEqual([
      `Today ${formatTime(NEWEST.begin)}, 25 m² in 15 min`,
      'Completed',
    ]);
    expect(root.querySelector('.last-steps')).toBeNull();
    expect(root.querySelector('[role]:not(svg)')).toBeNull();
    expect(stepsLines()).toEqual([]);
  });

  it('shows the facts without steps when the record cannot be read, and says why once', async () => {
    answer = { status: 'error', code: 'unavailable' };
    const { root } = await show();
    await mount(element({ stateText: 'Charging' }), root);
    expect(texts(root, '.last-clean-headline > span')).toHaveLength(2);
    expect(root.querySelector('.last-steps')).toBeNull();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(stepsLines()).toEqual([
      'roborock-dashboard-card: the steps of the last clean are not shown: %s the record could not be read (unavailable)',
    ]);
  });

  it('folds the earlier steps again for a newer last clean', async () => {
    // Two rooms: the earlier one is folded away.
    const second = { time: 1700090950, type: 'segment_clean_start', raw_type: 42, values: { 2: 17 } };
    answer = ready({ ...example, events: [...example.events!, second] } as RecordPayload);
    const { root } = await show();
    const earlier = () => button(root, 'Show earlier') ?? button(root, 'Hide earlier');
    earlier()!.click();
    await settle();
    expect(earlier()!.getAttribute('aria-expanded')).toBe('true');
    const newer = { ...NEWEST, record_id: NEWEST.record_id + 86_400 };
    await mount(element({ history: list([newer, ...five]) }), root);
    expect(reads.at(-1)).toEqual([newer.record_id, false]);
    expect(earlier()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('names its steps, not the section, for where the stylesheet lets them scroll on their own', async () => {
    const { root } = await show();
    const section = root.querySelector('section.last-clean')!;
    // Its head stays in place; only the list of steps is the region.
    expect(section.hasAttribute('data-scroll-name')).toBe(false);
    expect(section.getAttribute('role')).toBeNull();
    expect(root.querySelector('.last-steps')!.getAttribute('data-scroll-name')).toBe('Last clean');
  });

  it("the last clean's steps are folded only on the phone", async () => {
    const second = { time: 1700090950, type: 'segment_clean_start', raw_type: 42, values: { 2: 17 } };
    answer = ready({ ...example, events: [...example.events!, second] } as RecordPayload);
    for (const form of ['narrow', 'split'] as const) {
      const root = await mount(element({}, {}, 'en', vi.fn(), form));
      expect(button(root, 'Show earlier')).toBeDefined();
    }
    for (const form of ['medium', 'wide'] as const) {
      const root = await mount(element({}, {}, 'en', vi.fn(), form));
      expect(button(root, 'Show earlier')).toBeUndefined();
      expect(texts(root, '.last-steps .step-label')).toContain('Start: Kitchen');
      expect(root.querySelectorAll('.last-steps .step').length).toBeGreaterThan(2);
    }
  });

  it('the last clean has a Completed or Interrupted chip', async () => {
    const { root } = await show();
    const result = () => root.querySelector('.result-mark')!;
    expect(result().textContent).toBe('Completed');
    expect(result().classList.contains('completed')).toBe(true);
    await mount(element({ history: list([{ ...NEWEST, result: 'interrupted' }]) }), root);
    expect(result().textContent).toBe('Interrupted');
    expect(result().classList.contains('interrupted')).toBe(true);
    // The icon says it too, beside its word: not read twice.
    expect(result().querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    await mount(element({ history: list([{ ...NEWEST, result: 'interrupted' }]) }, {}, 'pl'), root);
    expect(result().textContent).toBe('Przerwane');
  });

  it("the last clean's headline with missing numbers", () => {
    const at = `Today ${formatTime(NEWEST.begin)}`;
    expect(lastHeadline({ ...NEWEST, cleaned_area_m2: null }, t, 'en')).toBe(`${at}, – in 15 min`);
    expect(lastHeadline({ ...NEWEST, duration_s: null }, t, 'en')).toBe(`${at}, 25 m² in –`);
    expect(lastHeadline({ ...NEWEST, cleaned_area_m2: null, duration_s: null }, t, 'en')).toBe(at);
    // Without a begin, the end.
    expect(lastHeadline({ ...NEWEST, begin: null }, t, 'en')).toBe(`Today ${formatTime(NEWEST.end)}, 25 m² in 15 min`);
    expect(lastHeadline({ ...NEWEST, begin: null, end: null, cleaned_area_m2: null, duration_s: null }, t, 'en')).toBe(
      '– –',
    );
  });

  it('does not say it again when Now is opened again', async () => {
    answer = { status: 'error', code: 'unavailable' };
    const { root } = await show();
    await mount(null, root);
    await mount(element(), root);
    expect(stepsLines()).toHaveLength(1);
    // Read again: while it loads nothing new is known.
    answer = { status: 'loading' };
    await mount(element(), root);
    answer = { status: 'error', code: 'unavailable' };
    await mount(element(), root);
    expect(stepsLines()).toHaveLength(1);
    // Shown, then not again: that is said again.
    answer = ready(example);
    await mount(element(), root);
    answer = { status: 'error', code: 'unavailable' };
    await mount(element(), root);
    expect(stepsLines()).toHaveLength(2);
  });

  it.each([
    ['pending', { timeline_status: 'pending' as const, events: [] }, 'the timeline is pending'],
    ['unsupported', { timeline_status: undefined, events: undefined }, 'the timeline is unsupported'],
    ['empty', { timeline_status: 'ready' as const, events: [] }, 'the timeline has no steps'],
  ])('shows no steps for a timeline that is %s', async (_name, timeline, reason) => {
    answer = ready({ ...example, ...timeline });
    const { root } = await show();
    expect(root.querySelector('.last-steps')).toBeNull();
    expect(stepsLines()).toEqual([
      `roborock-dashboard-card: the steps of the last clean are not shown: %s ${reason}`,
    ]);
  });

  it('names the rooms by number in a record without room names', async () => {
    answer = ready({ ...example, rooms: undefined });
    const { root } = await show();
    expect(texts(root, '.last-steps .step-label')).toEqual(['Start: Room 16', 'Unknown step (99)']);
  });

  it('reads the record anew for another last clean', async () => {
    const { root } = await show();
    await mount(element({ history: list(five.slice(1)) }), root);
    expect(reads.at(-1)).toEqual([five[1].record_id, false]);
  });

  it('speaks Polish', async () => {
    const { root } = await show({}, {}, 'pl');
    expect(root.querySelector('.last-clean h3')?.textContent).toBe('Ostatnie sprzątanie');
    expect(texts(root, '.last-steps .step-label')).toEqual(['Początek: Kitchen', 'Nieznany krok (99)']);
  });
});

describe('the focus when another clean becomes the last one', () => {
  const newer = { ...NEWEST, record_id: NEWEST.record_id + 86_400 };
  const focusLines = () => lines().filter((line) => line.includes('with the focus went'));

  /** The last clean with two rooms, so that its steps have "Show earlier", focused. */
  async function focusedInSteps(nav: Partial<Nav> = {}) {
    const second = { time: 1700090950, type: 'segment_clean_start', raw_type: 42, values: { 2: 17 } };
    answer = ready({ ...example, events: [...example.events!, second] } as RecordPayload);
    const { root } = await show({}, nav);
    const toggle = button(root, 'Show earlier')!;
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    await mount(element({ history: list([newer, ...five]) }, nav), root);
    expect(toggle.isConnected).toBe(false);
    return root;
  }

  it('goes to Details when it was in the steps that went', async () => {
    const root = await focusedInSteps();
    expect(document.activeElement).toBe(button(root, 'Details'));
    expect(focusLines()).toEqual([
      'roborock-dashboard-card: the steps of the last clean with the focus went; focus to %s Details',
    ]);
  });

  it('goes to the last clean itself without a History tab', async () => {
    const root = await focusedInSteps({ available: (panel) => panel !== 'history' });
    // Its headline: the section's own tab stop is the one of a region that scrolls.
    const headline = root.querySelector<HTMLElement>('.last-clean-headline')!;
    expect(document.activeElement).toBe(headline);
    // Not a stop of the Tab key.
    expect(headline.tabIndex).toBe(-1);
    expect(focusLines()).toEqual([
      'roborock-dashboard-card: the steps of the last clean with the focus went; focus to %s the last clean',
    ]);
  });

  it('stays where it is when it was not in the steps', async () => {
    const { root } = await show();
    const details = button(root, 'Details')!;
    details.focus();
    await mount(element({ history: list([newer, ...five]) }), root);
    expect(document.activeElement).toBe(details);
    // Nothing focused: the card takes no focus.
    details.blur();
    const newest = { ...newer, record_id: newer.record_id + 86_400 };
    await mount(element({ history: list([newest, newer, ...five]) }), root);
    expect(document.activeElement).toBe(document.body);
    // Nor while the clean shown has no steps.
    answer = { status: 'loading' };
    await mount(element({ history: list([newest, newer, ...five]) }), root);
    expect(root.querySelector('.last-steps')).toBeNull();
    await mount(element({ history: list([{ ...newest, record_id: newest.record_id + 1 }, ...five]) }), root);
    expect(document.activeElement).toBe(document.body);
    expect(focusLines()).toEqual([]);
  });

  it('goes to Details when a wider card unfolds the steps and takes away the toggle it was on', async () => {
    const second = { time: 1700090950, type: 'segment_clean_start', raw_type: 42, values: { 2: 17 } };
    answer = ready({ ...example, events: [...example.events!, second] } as RecordPayload);
    const { root } = await show();
    const toggle = button(root, 'Show earlier')!;
    toggle.focus();
    await mount(element({}, {}, 'en', vi.fn(), 'medium'), root);
    expect(toggle.isConnected).toBe(false);
    expect(document.activeElement).toBe(button(root, 'Details'));
    expect(focusLines()).toEqual([
      'roborock-dashboard-card: the steps of the last clean with the focus went; focus to %s Details',
    ]);
    // Narrower again, a focus elsewhere stays there.
    await mount(element({}, {}, 'en', vi.fn(), 'narrow'), root);
    expect(document.activeElement).toBe(button(root, 'Details'));
    expect(focusLines()).toHaveLength(1);
  });

  it('stays where the user put it when the steps go for another reason', async () => {
    const second = { time: 1700090950, type: 'segment_clean_start', raw_type: 42, values: { 2: 17 } };
    answer = ready({ ...example, events: [...example.events!, second] } as RecordPayload);
    const { root } = await show();
    button(root, 'Show earlier')!.focus();
    // The same last clean: only the steps of another clean move the focus.
    await mount(element({ stateText: 'Charging' }), root);
    expect(document.activeElement).toBe(button(root, 'Show earlier'));
    expect(root.querySelector('.last-clean-headline')!.hasAttribute('tabindex')).toBe(false);
  });
});

describe('which cleans are "Before that"', () => {
  const ids = (found: RecordSummary[]) => found.map((record) => record.record_id);
  const at = (index: number) => Date.parse(five[index].begin!) / 1000;

  it('at rest, the three after the last clean', () => {
    expect(ids(earlierCleans([five[3], five[0], five[4], five[1], five[2]]))).toEqual(ids(five.slice(1, 4)));
  });

  it('earlier cleans are those that began before the running one, the newest finished one included', () => {
    // The running clean is not in the history yet: the newest finished one is listed.
    expect(ids(earlierCleans(five, at(0) + 3600))).toEqual(ids(five.slice(0, 3)));
    // One the history already holds, or that began at the same time, is not.
    expect(ids(earlierCleans(five, at(0)))).toEqual(ids(five.slice(1, 4)));
    expect(ids(earlierCleans(five, at(3)))).toEqual(ids(five.slice(4)));
    // A clean without a begin: every clean.
    expect(ids(earlierCleans(five, null))).toEqual(ids(five.slice(0, 3)));
    expect(earlierCleans([], at(0))).toEqual([]);
  });
});

describe('the cleans before the last one', () => {
  it('lists the three before it, newest first, each opening its details in History', async () => {
    const shuffled = [five[3], five[0], five[4], five[1], five[2]];
    const { root, open } = await show({ history: list(shuffled) });
    const section = root.querySelector('.previous-cleans')!;
    expect(section.querySelector('h3')?.textContent).toBe('Before that');
    const rows = [...section.querySelectorAll<HTMLButtonElement>('button.record')];
    expect(
      rows.map((row) => [...row.querySelectorAll('time, .record-line')].map((part) => part.textContent)),
    ).toEqual(
      [1, 2, 3].map((days) => [
        `${shortDayLabel(five[days].begin, new Date(), t, 'en')}, ${formatTime(five[days].begin)}`,
        `25 m² in ${15 + days} min`,
        typeName('start_type', five[days].start_type, t),
      ]),
    );
    // How each ended is an icon, with the name of the result.
    expect(
      rows.map((row) => row.querySelector('.record-state svg')!.getAttribute('aria-label')),
    ).toEqual([1, 2, 3].map((days) => t(`clean.${five[days].result}`)));
    // No chevron, unlike a row of History: the clean opens in another tab.
    expect(section.querySelector('.record-chevron')).toBeNull();
    await settle(() => rows[1].click());
    expect(open).toHaveBeenCalledWith('history', five[2].record_id);
  });

  it('names the start of a clean from its code when the library has no name for it', async () => {
    const { root } = await show({
      history: list(
        five.map((item, index) => ({
          ...item,
          start_type: 'unknown',
          raw_start_type: index === 1 ? 823 : undefined,
        })),
      ),
    });
    const rows = [...root.querySelectorAll('.previous-cleans button.record')];
    expect(rows.map((row) => row.querySelector('.secondary')?.textContent)).toEqual([
      'Routine',
      'Unknown',
      'Unknown',
    ]);
  });

  it('has a way to the History tab beside the title, which opens the tab itself', async () => {
    const { root, open } = await show();
    const action = root.querySelector<HTMLButtonElement>('.previous-cleans .section-head button')!;
    expect(action.textContent).toBe('History');
    // Not the name of the tab, which it would be taken for.
    expect(action.getAttribute('aria-label')).toBe('All cleans in History');
    await settle(() => action.click());
    expect(open).toHaveBeenCalledWith('history', null);
  });

  it('lists fewer when there are fewer, and none without an earlier clean', async () => {
    const { root } = await show({ history: list(five.slice(0, 2)) });
    expect(root.querySelectorAll('.previous-cleans li')).toHaveLength(1);
    await mount(element({ history: list(five.slice(0, 1)) }), root);
    expect(root.querySelector('.previous-cleans')).toBeNull();
  });

  it('offers no buttons without a History tab', async () => {
    const { root } = await show({}, { available: (panel) => panel === 'now' });
    expect(root.querySelectorAll('.previous-cleans li')).toHaveLength(3);
    expect(root.querySelector('.previous-cleans .record time')!.textContent).toBe(
      `Yesterday, ${formatTime(five[1].begin)}`,
    );
    expect(root.querySelector('button')).toBeNull();
  });

  it('speaks Polish', async () => {
    const { root } = await show({}, {}, 'pl');
    expect(root.querySelector('.previous-cleans h3')?.textContent).toBe('Wcześniej');
    expect(button(root, 'Szczegóły')).toBeDefined();
    // The visible text of the link is in its name.
    const link = root.querySelector('.previous-cleans .section-head button')!;
    expect(link.textContent).toBe('Historia');
    expect(link.getAttribute('aria-label')).toBe('Historia: wszystkie sprzątania');
  });
});

describe('the totals', () => {
  const totals = (value: Partial<VacuumFacts['totals']>): Partial<DashboardData> => ({
    facts: { ...noFacts(), totals: { count: null, area: null, time: null, hours: null, ...value } },
  });
  const rows = (root: ParentNode) =>
    [...root.querySelectorAll('.totals dl > div')].map((row) =>
      [...row.children].map((cell) => cell.textContent),
    );

  it('sums up every clean core counted', async () => {
    const { root } = await show(totals({ count: '321', area: '4567 m²', time: '89 h' }));
    expect(root.querySelector('.totals h3')?.textContent).toBe('In total');
    expect(rows(root)).toEqual([
      ['Cleans', '321'],
      ['Area', '4567 m²'],
      ['Time', '89 h'],
    ]);
  });

  it('gives the time in whole hours when it is one hour or more', async () => {
    const { root } = await show(totals({ time: '1234 h i 22 min', hours: 1234 }), {}, 'pl');
    expect(rows(root)).toEqual([['Czas', '1234 h']]);
    await mount(element(totals({ time: '1,234h 22m', hours: 1234 })), root);
    expect(rows(root)).toEqual([['Time', '1,234 h']]);
    await mount(element(totals({ time: '35m' })), root);
    expect(rows(root)).toEqual([['Time', '35m']]);
  });

  it('leaves out what core does not give, and the whole without any', async () => {
    const { root } = await show(totals({ area: '4567 m²' }), {}, 'pl');
    expect(root.querySelector('.totals h3')?.textContent).toBe('Łącznie');
    expect(rows(root)).toEqual([['Powierzchnia', '4567 m²']]);
    await mount(element(totals({}), {}, 'pl'), root);
    expect(root.querySelector('.totals')).toBeNull();
  });

  it('stay while the history loads or cannot be read', async () => {
    for (const state of [{ status: 'loading' as const }, { status: 'error' as const, code: 'unavailable' }]) {
      const { root } = await show({ ...totals({ count: '3' }), history: state });
      expect(rows(root)).toEqual([['Cleans', '3']]);
    }
  });
});
