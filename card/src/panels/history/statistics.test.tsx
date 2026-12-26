import { useRef, useState } from 'preact/hooks';
import example from '../../../../tests/fixtures/websocket/statistics.json';
import type { Loadable } from '../../data/hooks';
import type { StatisticsPayload, StatisticsPeriod } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, settle, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { Statistics, type Picked } from './statistics';

const figures: StatisticsPayload = example;
const [first] = figures.weeks;
const current = figures.weeks.at(-1)!;

/** The figures with one more change of the current week. */
const withWeek = (change: Partial<StatisticsPeriod>): StatisticsPayload => ({
  ...figures,
  weeks: [...figures.weeks.slice(0, -1), { ...current, ...change }],
});

/** What History is around them: its zones, and the period chosen. */
function Around({ state, language, memory }: { state: Loadable<StatisticsPayload>; language: string; memory: object }) {
  const zones = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Picked>({ unit: 'week', start: null });
  const t = createTranslator(language);
  return (
    <div ref={zones}>
      <div class="zone-list">
        <button class="switch" />
        <Statistics {...{ memory, zones, picked, t, language }} figures={state} onPick={setPicked} />
      </div>
    </div>
  );
}

function element(state: Loadable<StatisticsPayload>, language = 'en', memory: object = {}) {
  return <Around state={state} language={language} memory={memory} />;
}
const show = (data: StatisticsPayload, language?: string) => mount(element({ status: 'ready', data }, language));

const bars = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.bar')];
const chosen = (root: ParentNode) => bars(root).find((bar) => bar.getAttribute('aria-checked') === 'true')!;
const heading = (root: ParentNode) => [...texts(root, '.period-title'), ...texts(root, '.period-days')];
const tiles = (root: ParentNode) => texts(root, '.stat-value');
const rows = (root: ParentNode) => texts(root, 'dt').map((label, index) => `${label}: ${texts(root, 'dd')[index]}`);
const tab = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('.clean-tab')].find((one) => one.textContent === name)!;

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the cleans over time', () => {
  it('begin with this week: its days, its tiles and its rows', async () => {
    const root = await show(figures);
    expect(root.querySelector('.section-title')!.textContent).toBe('Cleans over time');
    expect(root.querySelector('.section-head path')!.getAttribute('d')).toBe(ICONS.overTime);
    expect(chosen(root)).toBe(bars(root).at(-1));
    expect(heading(root)).toEqual(['This week', 'from 21 December to today']);
    expect(texts(root, '.stat-label')).toEqual(['Cleans', 'Area']);
    expect(tiles(root)).toEqual(['2', '49 m²']);
    expect(rows(root)).toEqual([
      'Time: 1 h',
      'Interrupted cleans: 0',
      'Mop washes: 4',
      'Bin emptyings: 2',
      'Avoided obstacles: 8',
      'Patrols: 1',
    ]);
  });

  it('name each bar by its days and its area, and stripe the week that goes on', async () => {
    const root = await show(figures);
    expect(bars(root)).toHaveLength(figures.weeks.length);
    expect(bars(root)[0].getAttribute('aria-label')).toBe('9–15 November: 25 m²');
    expect(bars(root).map((bar) => bar.querySelector('.open') !== null)).toEqual([...Array(6).fill(false), true]);
    // Every second one from the last.
    expect(texts(root, '.bar-label')).toEqual(['9 Nov', '', '23 Nov', '', '7 Dec', '', '21 Dec']);
    await mount(element({ status: 'ready', data: { ...figures, weeks: figures.weeks.slice(1) } }), root);
    expect(texts(root, '.bar-label')).toEqual(['', '23 Nov', '', '7 Dec', '', '21 Dec']);
  });

  it('always label the chosen week, and then not the two beside it', async () => {
    const root = await show(figures);
    await settle(() => bars(root)[3].click());
    expect(texts(root, '.bar-label')).toEqual(['9 Nov', '', '', '30 Nov', '', '', '21 Dec']);
    await settle(() => bars(root)[4].click());
    expect(texts(root, '.bar-label')).toEqual(['9 Nov', '', '23 Nov', '', '7 Dec', '', '21 Dec']);
  });

  it('show another week at a tap, with a minimum where a clean does not tell, and no row without a patrol', async () => {
    const root = await show(figures);
    await settle(() => bars(root).at(-2)!.click());
    expect(heading(root)).toEqual(['14–20 December']);
    expect(rows(root).slice(3)).toEqual(['Bin emptyings: 2', 'Avoided obstacles: at least 4']);
  });

  it('say on the first week since when there is data', async () => {
    const root = await show(figures);
    await settle(() => bars(root)[0].click());
    expect(heading(root)).toEqual(['9–15 November', 'Data since 11 November']);
  });

  it('show one bar in the very first week, with both lines', async () => {
    const root = await show({ ...figures, since: '2026-12-22', weeks: [current], months: [figures.months[1]] });
    expect(bars(root)).toHaveLength(1);
    expect(heading(root)).toEqual(['This week', 'from 21 December to today', 'Data since 22 December']);
  });

  it('give a dash for what no clean tells, and a minimum in a tile too', async () => {
    const root = await show(withWeek({ area: null, mop_washes: null, duration: 3600, partial: ['duration'] }));
    expect(tiles(root)).toEqual(['2', '–']);
    expect(rows(root).slice(0, 3)).toEqual(['Time: at least 1 h', 'Interrupted cleans: 0', 'Mop washes: –']);
    expect(chosen(root).getAttribute('aria-label')).toBe('21–27 December: no data');
    document.body.replaceChildren();
    expect(rows(await show(withWeek({ interrupted: null })))[1]).toBe('Interrupted cleans: –');
    document.body.replaceChildren();
    const partial = await show(withWeek({ partial: ['area', 'interrupted'] }));
    expect(rows(partial)[1]).toBe('Interrupted cleans: at least 0');
    expect(tiles(partial)).toEqual(['2', 'at least 49 m²']);
    expect(chosen(partial).getAttribute('aria-label')).toBe('21–27 December: at least 49 m²');
  });

  it('leave out the rows of a week without a clean, but for a patrol', async () => {
    const nothing = { cleans: 0, interrupted: 0, area: 0, duration: 0, mop_washes: 0, emptyings: 0, avoided: 0 };
    const root = await show(withWeek({ ...nothing, patrols: 0 }));
    expect(tiles(root)).toEqual(['0', '0 m²']);
    expect(root.querySelector('dl')).toBeNull();
    document.body.replaceChildren();
    expect(rows(await show(withWeek({ ...nothing, patrols: 2 })))).toEqual(['Patrols: 2']);
  });

  it('go over to the months, on the one that goes on, and back to this week', async () => {
    const root = await show(figures);
    await settle(() => bars(root)[0].click());
    await settle(() => tab(root, 'Month').click());
    expect(heading(root)).toEqual(['This month', 'from 1 December to today']);
    expect(texts(root, '.bar-label')).toEqual(['Nov', 'Dec']);
    expect(root.querySelector('.bars')!.getAttribute('aria-label')).toBe('Months');
    await settle(() => tab(root, 'Week').click());
    expect(heading(root)[0]).toBe('This week');
    await settle(() => tab(root, 'Month').click());
    await settle(() => bars(root)[0].click());
    expect(heading(root)[0]).toBe('November');
    // The one that is chosen already changes nothing.
    await settle(() => tab(root, 'Month').click());
    expect(heading(root)[0]).toBe('November');
    await settle(() => tab(root, 'Week').click());
    expect(heading(root)[0]).toBe('This week');
  });

  it('keep the chosen week as newer figures come, and follow the one that goes on', async () => {
    const root = await show(figures);
    const next = { ...current, start: '2026-12-28', end: '2027-01-03', cleans: 7 };
    const later = { ...figures, today: '2026-12-28', weeks: [...figures.weeks.slice(1), next] };
    const push = (data: StatisticsPayload) => mount(element({ status: 'ready', data }), root);
    await settle(() => bars(root)[0].click());
    await settle(() => bars(root).at(-1)!.click());
    await push(later);
    expect(heading(root)[0]).toBe('This week');
    expect(tiles(root)[0]).toBe('7');

    await settle(() => bars(root).at(-2)!.click());
    await push({ ...later, weeks: later.weeks.slice(0) });
    expect(heading(root)[0]).toBe('21–27 December');
    // A week that is gone from the figures gives way to the current one.
    await settle(() => bars(root)[0].click());
    await push({ ...later, weeks: later.weeks.slice(1) });
    expect(heading(root)[0]).toBe('This week');
  });

  it('come back after a refusal with the chosen month, the focus in what took its place', async () => {
    const root = await show(figures);
    const push = (state: Loadable<StatisticsPayload>) => mount(element(state), root);
    await settle(() => tab(root, 'Month').click());
    await settle(() => bars(root)[0].click());
    bars(root)[0].focus();
    await push({ status: 'error', code: 'unavailable' });
    expect(document.activeElement).toBe(root.querySelector('.notice'));
    await push({ status: 'loading' });
    expect(document.activeElement).toBe(root.querySelector('.notice'));
    await push({ status: 'ready', data: figures });
    expect(heading(root)[0]).toBe('November');
    expect(chosen(root)).toBe(bars(root)[0]);
    expect(document.activeElement).toBe(chosen(root));
  });

  it('give the focus of a bar that goes to the chosen one, and take none that is elsewhere', async () => {
    const root = await show(figures);
    const push = (weeks: StatisticsPeriod[]) =>
      mount(element({ status: 'ready', data: { ...figures, weeks } }), root);
    await settle(() => bars(root)[0].click());
    bars(root)[0].focus();
    await push(figures.weeks.slice(1));
    expect(heading(root)[0]).toBe('This week');
    expect(document.activeElement).toBe(chosen(root));

    const other = root.querySelector<HTMLElement>('.switch')!;
    other.focus();
    await push(figures.weeks.slice(2));
    expect(document.activeElement).toBe(other);
    other.blur();
    await push(figures.weeks.slice(3));
    expect(document.activeElement).toBe(document.body);
  });

  it('read in Polish', async () => {
    const root = await show(figures, 'pl');
    expect(heading(root)).toEqual(['Ten tydzień', 'od 21 grudnia do dziś']);
    expect(rows(root)[3]).toBe('Opróżnienia pojemnika: 2');
    expect(texts(root, '.bar-label').at(-1)).toBe('21.12');
  });
});

describe('the statistics without figures', () => {
  const none: StatisticsPayload = { ...figures, since: null, weeks: [], months: [] };

  it.each<[string, Loadable<StatisticsPayload>, string, boolean, string | null]>([
    ['loading', { status: 'loading' }, 'Loading…', false, null],
    ['no clean', { status: 'ready', data: none }, 'Statistics appear after the first clean.', false, 'no clean yet'],
    [
      'not readable',
      { status: 'ready', data: { ...none, readable: false } },
      'The saved statistics could not be read.',
      true,
      'not readable',
    ],
    [
      'refused',
      { status: 'error', code: 'unavailable' },
      'The data is not available right now. The card shows it once it is back.',
      true,
      'not there (unavailable)',
    ],
  ])('say so: %s', async (_name, state, text, alert, logged) => {
    const memory = {};
    const root = await mount(element(state, 'en', memory));
    expect(texts(root, '.notice')).toEqual([text]);
    expect(root.querySelector('.notice')!.getAttribute('role')).toBe(alert ? 'alert' : 'status');
    expect(root.querySelector('.bars')).toBeNull();
    expect(debug.mock.calls).toEqual(logged === null ? [] : [['roborock-dashboard-card: statistics: %s', logged]]);
  });

  it('log once that they are shown, and no figure', async () => {
    const memory = {};
    const root = await mount(element({ status: 'ready', data: figures }, 'en', memory));
    await mount(element({ status: 'ready', data: withWeek({ cleans: 3 }) }, 'en', memory), root);
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: statistics: %s', 'shown']]);
    expect(first.cleans).toBe(1);
  });
});
