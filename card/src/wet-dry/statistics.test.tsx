import commands from '../../../tests/fixtures/websocket/commands.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import historyExample from '../../../tests/fixtures/websocket/wet_dry_history.json';
import example from '../../../tests/fixtures/websocket/wet_dry_statistics.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeConnection, fakeHass, mount, pendingWS, settle, stubWidth, texts } from '../testing/fake-hass';
import { WetDryShell } from './panel';

const { wet_dry_history: LIST, wet_dry_statistics: FIGURES } = commands.wet_dry.requests;
const PHONE = 390;
const MEDIUM = 900;
const WIDE = 1440;

let debug: ReturnType<typeof vi.spyOn>;
const mounted: HTMLElement[] = [];
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  mounted.splice(0).forEach((root) => render(null, root));
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const period = (start: string, end: string, cleans: number, seconds: number, partial = false) => ({ start, end, cleans, seconds, partial });
const WEEKS = [
  period('2026-11-30', '2026-12-06', 0, 0),
  period('2026-12-07', '2026-12-13', 3, 1800, true),
  period('2026-12-14', '2026-12-20', 5, 3600),
];

/** The statistics once the integration answered both commands. */
async function open(more: object = {}, { width = PHONE, language = 'en' } = {}) {
  stubWidth(width);
  const fake = fakeConnection();
  const { calls, callWS } = pendingWS();
  const hass = fakeHass({ connection: fake.connection, callWS, language });
  // Another `hass`, as with every change in Home Assistant.
  const card = () => <WetDryShell hass={{ ...hass }} device={LIST.device_id} panel={false} controls t={createTranslator(language)} />;
  const root = await mount(card());
  const redraw = () => mount(card(), root);
  mounted.push(root);
  const push = (state: object) => settle(() => fake.subscriptions.at(-1)!.send(state));
  await push(docked);
  const click = async (element: Element | undefined) => {
    await act(() => (element as HTMLElement).click());
    await settle(() => {});
  };
  await click(root.querySelectorAll('nav button')[1]);
  const answer = (data: object) => settle(() => calls.at(-1)!.resolve(data));
  await answer(historyExample);
  const radio = (at: number) => root.querySelectorAll<HTMLElement>('.clean-tab, .clean-tabs [role="radio"]')[at];
  await click(radio(1));
  await answer({ ...example, ...more });
  const sent = () => calls.map(({ message }) => message);
  return { root, calls, push, click, radio, answer, sent, redraw };
}

const bars = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.bar')];
const heights = (root: ParentNode) => bars(root).map((bar) => bar.querySelector<HTMLElement>('[style]')?.getAttribute('style') ?? null);
const figures = (root: ParentNode) => texts(root, '.over-time .stat').map((tile) => tile.replace(/^(Cleans|Time)/, '$1: '));
const facts = (root: ParentNode) =>
  Object.fromEntries([...root.querySelectorAll('.facts > div')].map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]));
const zones = (root: ParentNode) =>
  ['list', 'stage', 'details'].map((name) => texts(root.querySelector(`.zone-${name}`)!, '.section-title'));

describe('the switch', () => {
  it('asks for the figures only while they are shown, and gives the list back', async () => {
    const { root, push, click, radio, sent } = await open();
    expect(sent()).toEqual([LIST, FIGURES]);
    expect(texts(root, '.clean-tabs')[0]).toBe('ListStatistics');
    expect(root.querySelector('.record')).toBeNull();
    // Another state asks anew for what is on the screen, and only for that.
    await push({ ...docked, gap: !docked.gap });
    expect(sent()).toEqual([LIST, FIGURES, FIGURES]);
    radio(0).focus();
    await click(radio(0));
    expect(root.querySelectorAll('.record')).toHaveLength(historyExample.entries.length);
    expect(document.activeElement).toBe(radio(0));
    expect(sent().slice(3)).toEqual([LIST]);
    // The view that is open already is no change.
    await click(radio(0));
    expect(sent()).toHaveLength(4);
  });

  it('closes an opened clean', async () => {
    const { root, click, radio } = await open({}, { width: WIDE });
    await click(radio(0));
    await click(root.querySelectorAll('.record')[2]);
    await click(radio(1));
    expect(root.querySelector('h2')).toBeNull();
    await click(radio(0));
    expect([...root.querySelectorAll('.record')].findIndex((row) => row.getAttribute('aria-current') === 'true')).toBe(0);
  });
});

describe('the cleans over time', () => {
  it('are bars as high as the time cleaned, with the figures of the chosen one', async () => {
    const { root, click } = await open({ weeks: WEEKS });
    const [none, half, full] = heights(root);
    expect(half).toContain('0.5');
    expect(full).toMatch(/[: ]1\b|100%/);
    expect(none).not.toBe(half);
    expect(figures(root)).toEqual(['Cleans: 5', 'Time: 1 h']);
    await click(bars(root)[1]);
    expect(figures(root)).toEqual(['Cleans: 3', 'Time: at least 30 min']);
    expect(bars(root)[1].getAttribute('aria-label')).toMatch(/: Cleans 3, at least 30 min$/);
    // No clean is 0 cleans, and no time to give.
    await click(bars(root)[0]);
    expect(figures(root)).toEqual(['Cleans: 0', 'Time: –']);
    expect(bars(root)[0].getAttribute('aria-label')).toMatch(/: 0$/);
  });

  it('say that there is no data where nobody knows whether there was a clean', async () => {
    const { root } = await open({ weeks: [...WEEKS.slice(1), period('2026-12-21', '2026-12-27', 0, 0, true)] });
    expect(figures(root)).toEqual(['Cleans: No data', 'Time: –']);
    expect(bars(root)[2].getAttribute('aria-label')).toMatch(/: No data$/);
  });

  it('go by the months too, and have only the periods since the record began', async () => {
    const { root, click } = await open();
    expect(bars(root)).toHaveLength(example.weeks.length);
    await click(root.querySelectorAll('.over-time [role="radio"]')[1]);
    expect(bars(root)).toHaveLength(example.months.length);
    expect(texts(root, '.over-time .recorded-since')).toEqual([expect.stringMatching(/^Cleans are recorded since 7 December\. /)]);
  });

  it('give the focus of what goes to the chosen bar', async () => {
    const { root, push, answer, click } = await open({ weeks: WEEKS });
    await click(bars(root)[0]);
    bars(root)[0].focus();
    await push({ ...docked, gap: !docked.gap });
    await answer({ ...example, weeks: WEEKS.slice(1) });
    expect(document.activeElement).toBe(bars(root)[1]);
    expect(figures(root)).toEqual(['Cleans: 5', 'Time: 1 h']);
  });
});

describe('the figures as the wait for a self-clean ends', () => {
  it('are read anew once, by the clock of the card', async () => {
    let clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { push, answer, sent, redraw } = await open();
    await push({ ...docked, self_clean: { kind: 'none', from: docked.now + 60 } });
    await answer(example);
    const before = sent().length;
    clock += 59_000;
    await redraw();
    expect(sent()).toHaveLength(before);
    clock += 1000;
    await redraw();
    expect(sent().slice(before)).toEqual([FIGURES]);
    await answer(example);
    clock += 60_000;
    await redraw();
    expect(sent()).toHaveLength(before + 1);
  });
});

describe('the focus of a bar through a reload of the integration', () => {
  const reload = async (focused: boolean) => {
    const card = await open({ weeks: WEEKS });
    await card.click(bars(card.root)[1]);
    if (focused) {
      bars(card.root)[1].focus();
    }
    await card.push({ state: 'waiting' });
    await card.push(docked);
    const loading = document.activeElement;
    await card.answer({ ...example, weeks: WEEKS });
    return { ...card, loading };
  };

  it('is kept by the notice while they load, then goes to the chosen bar', async () => {
    const { root, loading } = await reload(true);
    expect([loading!.className, loading!.textContent]).toEqual(['notice', 'Loading…']);
    expect(document.activeElement).toBe(bars(root)[1]);
  });

  it('is not taken where it was nowhere', async () => {
    const { root, loading } = await reload(false);
    expect([bars(root).length, loading, document.activeElement]).toEqual([3, document.body, document.body]);
  });
});

describe('the figures beside them', () => {
  const recent = { cleans: 26, average: 720, without: 3, known: 24, unknown: 2 };
  const total = { cleans: 1054, seconds: 39_180, partial: true, self_cleans: 49 };

  it('are those of the last days and of all that is recorded', async () => {
    const { root } = await open({ since: '2026-01-02', recent, total });
    expect(texts(root, '.section-title')).toEqual(['Cleans over time', 'Last 30 days', 'Since the first record']);
    expect(facts(root)).toEqual({
      'Average time': '12 min',
      'Without a self-clean': '3 of 24',
      Cleans: expect.stringMatching(/^1.054$/),
      Time: 'at least 10 h 53 min',
      'Self-cleans': '49',
    });
    expect(texts(root, '.statistics-part .recorded-since')).toEqual(['After 2 more cleans it is not known whether there was a self-clean.']);
  });

  it('name the first day of a younger record, and say nothing of what is known', async () => {
    const { root } = await open({ recent: { ...recent, average: null, without: 0, known: 0, unknown: 0 } }, { language: 'pl' });
    expect(texts(root, '.section-title')[1]).toBe('Od 7 grudnia');
    expect(facts(root)).toMatchObject({ 'Średni czas': '–', 'Bez samoczyszczenia': '–' });
    expect(root.querySelector('.statistics-part .recorded-since')).toBeNull();
    // Of 30 days, today included, the record then has all.
    expect(texts((await open({ since: '2026-11-20' })).root, '.section-title')[1]).toBe('Last 30 days');
    expect(texts((await open({ since: '2026-11-21' })).root, '.section-title')[1]).toBe('Since 21 November');
  });

  it('are left out where they are not told', async () => {
    expect(texts((await open({ recent: null, total: null })).root, '.section-title')).toEqual(['Cleans over time']);
  });

  it.each<[string, number, string[][]]>([
    ['three columns on a wide card', WIDE, [['Cleans over time'], ['Since 7 December'], ['Since the first record']]],
    ['two on a medium one', MEDIUM, [['Cleans over time'], ['Since 7 December', 'Since the first record'], []]],
  ])('stand in %s', async (_, width, columns) => {
    expect(zones((await open({}, { width })).root)).toEqual(columns);
  });
});

describe('without figures', () => {
  it.each<[string, object, string]>([
    ['that cannot be read', { readable: false, since: null }, 'The recorded cleans could not be read.'],
    ['before the first clean', { since: null, weeks: [], months: [], recent: null, total: null }, 'No cleans recorded yet.'],
  ])('says so of a record %s, under the switch', async (_, more, text) => {
    const { root } = await open(more);
    expect([texts(root, '.notice'), texts(root, 'section')]).toEqual([[text], []]);
    expect(root.querySelector('.clean-tabs')).not.toBeNull();
  });

  it('says that they load, and why there are none', async () => {
    const { root, calls, push, click, radio, answer, sent } = await open();
    await click(radio(0));
    await click(radio(1));
    await push({ ...docked, gap: !docked.gap });
    await settle(() => calls.at(-1)!.reject({ code: 'unavailable' }));
    expect(texts(root, '[role="alert"]')).toHaveLength(1);
    expect(texts(root, 'section')).toEqual([]);
    const again = root.querySelector<HTMLElement>('.history .action')!;
    expect(again.textContent).toBe('Try again');
    again.focus();
    await click(again);
    expect([sent().at(-1), document.activeElement]).toEqual([FIGURES, again]);
    await answer({ ...example, weeks: WEEKS });
    expect(document.activeElement).toBe(root.querySelector('.bar[aria-checked="true"]'));
    const said = debug.mock.calls.filter(([text]: unknown[]) => String(text).includes('wet-dry statistics: ')).map(([, word]: unknown[]) => word);
    expect(said).toEqual(['shown', 'not there (unavailable)', 'shown']);
  });

  it('says to restart where the integration is older than the card', async () => {
    const { root, calls, push } = await open();
    await push({ state: 'waiting' });
    await push(docked);
    await settle(() => calls.at(-1)!.reject({ code: 'unknown_command' }));
    expect(texts(root, '[role="alert"]')).toEqual([expect.stringContaining('Restart Home Assistant')]);
    expect(root.querySelector('.history .action')).toBeNull();
  });

  it('stay, with the chosen week, through Now and a reload of the integration', async () => {
    const { root, push, click, answer } = await open({ weeks: WEEKS });
    await click(bars(root)[1]);
    const checked = () => bars(root).map((bar) => bar.getAttribute('aria-checked'));
    expect(checked()).toEqual(['false', 'true', 'false']);
    await click(root.querySelectorAll('nav button')[0]);
    await click(root.querySelectorAll('nav button')[1]);
    await answer({ ...example, weeks: WEEKS });
    expect(checked()).toEqual(['false', 'true', 'false']);
    await push({ state: 'waiting' });
    await push(docked);
    await answer({ ...example, weeks: WEEKS });
    expect(checked()).toEqual(['false', 'true', 'false']);
  });
});
