import commands from '../../../tests/fixtures/websocket/commands.json';
import basic from '../../../tests/fixtures/websocket/wet_dry_basic.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import example from '../../../tests/fixtures/websocket/wet_dry_history.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { formatTime } from '../format/dates';
import { createTranslator } from '../i18n';
import { button, fakeConnection, fakeHass, mount, pendingWS, settle, stubWidth, texts } from '../testing/fake-hass';
import { ICONS, type IconName } from '../ui/icons';
import { WetDryShell } from './panel';

const { wet_dry_history: REQUEST } = commands.wet_dry.requests;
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

type Entry = Omit<(typeof example.entries)[number], 'clean' | 'waits_until'> & { clean: object | null; waits_until: number | null };
const [waiting, stopped, none, alone, changed] = example.entries as Entry[];
/** An entry a number of days before the last. */
const daysAgo = (days: number, entry: Entry = none): Entry => {
  const by = days * 86_400;
  const move = (one: object): object => ({ ...one, start: (one as { start: number }).start - by });
  return { ...entry, key: `${entry.key}-${days}`, clean: entry.clean && move(entry.clean), steps: entry.steps.map(move) as Entry['steps'] };
};

/** The tab once the integration answered, by default with the example of the contract. */
async function open({ entries = example.entries as Entry[], more = {}, raw = docked as object, width = PHONE, language = 'en', controls = true } = {}) {
  const size = stubWidth(width);
  const fake = fakeConnection();
  const { calls, callWS } = pendingWS();
  const hass = fakeHass({ connection: fake.connection, callWS, language });
  const t = createTranslator(language);
  const root = await mount(<WetDryShell hass={hass} device={REQUEST.device_id} panel={false} controls={controls} t={t} />);
  mounted.push(root);
  const push = (next: object) => settle(() => fake.subscriptions.at(-1)!.send(next));
  await push(raw);
  const tab = (at: number) => act(() => root.querySelectorAll<HTMLElement>('nav button')[at].click());
  await tab(1);
  await settle(() => {});
  const answer = (list: Entry[], rest: object = {}) => settle(() => calls.at(-1)!.resolve({ ...example, entries: list, ...rest }));
  await answer(entries, more);
  const press = (label: string) => act(() => button(root, label)!.click());
  const row = (key: string) => root.querySelector<HTMLElement>(`[data-record="${key}"]`)!;
  const tap = (key: string) => act(() => row(key).click());
  /** Another state, so that the record is asked for anew. */
  let gap = docked.gap;
  const changes = () => push({ ...docked, gap: (gap = !gap) });
  const back = () => act(() => root.querySelector<HTMLElement>('.back')!.click());
  return { root, fake, calls, push, tab, answer, press, row, tap, back, changes, size };
}

const rows = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.record')];
const heading = (root: ParentNode) => root.querySelector('h2')?.textContent ?? null;
const tiles = (root: ParentNode) => texts(root, '.stat-value');
const steps = (root: ParentNode) => texts(root, '.step-label');
const current = (root: ParentNode) => [...root.querySelectorAll('[aria-current="true"]')].map((one) => (one as HTMLElement).dataset.record);
const icons = (root: ParentNode) => [...root.querySelectorAll('.entry-step path')].map((path) => path.getAttribute('d'));
const at = ({ clean, steps: all }: Entry) => formatTime(((clean ?? all[0]) as { start: number }).start);

describe('the list', () => {
  it('has a row for each clean and for what ran alone, grouped by their days', async () => {
    const { root, row } = await open();
    expect(rows(root).map((one) => one.dataset.record)).toEqual(example.entries.map(({ key }) => key));
    const clean = row(stopped.key);
    expect(texts(clean, 'time, .record-line:first-child')).toEqual([at(stopped), '1 min']);
    expect(texts(clean, '.record-line.secondary')).toEqual(['Autodonestopped']);
    expect(icons(clean)).toEqual((['mopWash', 'mopDry'] satisfies IconName[]).map((name) => ICONS[name]));
    expect(texts(row(changed.key), '.entry-step')).toEqual(['stopped', 'ran later']);
    expect(row(changed.key).textContent).toContain('Auto, settings changed');
    // What did not run stands out.
    expect(texts(row(none.key), '.entry-step.none')).toEqual(['none', 'none']);
    const bare = row(alone.key);
    expect([bare.classList.contains('runs-alone'), bare.textContent]).toEqual([true, `${at(alone)}Self-clean and drying, 5 min`]);
    expect(bare.querySelector('.entry-steps')).toBeNull();
    expect(texts(root, 'time').length).toBe(6);
  });

  it('names a row in full, and its days as every list does', async () => {
    const { root, row } = await open({ entries: [none, daysAgo(1), daysAgo(3)], language: 'pl' });
    expect(row(none.key).getAttribute('aria-label')).toBe(`${at(none)}, Automatyczny, 2 min, Samoczyszczenie: brak, Suszenie: brak`);
    expect(texts(root, '.day-label')).toHaveLength(3);
    expect(root.querySelector('.day')!.getAttribute('role')).toBe('group');
  });

  it('shows the older ones on a request, and then since when there are any', async () => {
    const entries = [none, daysAgo(1)];
    const { root, press, answer, calls } = await open({ entries, more: { older: true } });
    expect(root.querySelector('.recorded-since')).toBeNull();
    button(root, 'Show older')!.focus();
    await press('Show older');
    expect(calls.at(-1)!.message).toEqual({ ...REQUEST, before: entries[1].key });
    await answer([daysAgo(2)], { older: true });
    // The button stays, with the focus.
    expect([rows(root).length, document.activeElement]).toEqual([3, button(root, 'Show older')]);
    await press('Show older');
    await answer([daysAgo(3), daysAgo(4)], { older: false });
    expect(button(root, 'Show older')).toBeUndefined();
    expect(document.activeElement).toBe(rows(root)[3]);
    expect(texts(root, '.recorded-since')).toEqual([expect.stringMatching(/^Cleans are recorded since .+ Some may be missing/)]);
  });

  it('keeps what it has when older ones cannot be read, and asks again', async () => {
    const { root, press, calls, answer } = await open({ entries: [none], more: { older: true } });
    await press('Show older');
    await settle(() => calls.at(-1)!.reject({ code: 'unknown_error' }));
    expect([rows(root).length, texts(root, '.notice'), button(root, 'Show older')]).toEqual([
      1, ['Older cleans could not be loaded. This list may be out of date.'], undefined,
    ]);
    await press('Try again');
    await answer([daysAgo(1)]);
    expect([rows(root).length, root.querySelector('.notice')]).toEqual([2, null]);
  });
});

describe('without a list', () => {
  it('says that nothing is recorded yet, and since when it would be', async () => {
    const { root, answer, changes } = await open({ entries: [] });
    expect(texts(root, '.wet-dry-unrecorded p')).toEqual(['No cleans recorded yet.', expect.stringMatching(/^Cleans are recorded since /)]);
    expect(root.querySelector('.panel :is(button, .zones)')).toBeNull();
    await changes();
    await answer([], { since: null });
    expect(texts(root, '.wet-dry-unrecorded p')).toEqual(['No cleans recorded yet.']);
  });

  it('says that the record cannot be read, that it loads, and why there is none', async () => {
    const { root, calls, tab, answer } = await open({ entries: [], more: { readable: false, since: null } });
    expect(texts(root, '[role="alert"]')).toEqual(['The recorded cleans could not be read.']);
    await tab(0);
    await tab(1);
    expect(texts(root, '.panel')).toEqual(['Loading…']);
    await settle(() => calls.at(-1)!.reject({ code: 'unknown_command' }));
    expect(texts(root, '[role="alert"]')).toHaveLength(1);
    expect(root.querySelector('.panel button')).toBeNull();
    await tab(0);
    await tab(1);
    await settle(() => {});
    await answer([none]);
    expect(rows(root)).toHaveLength(1);
    const said = debug.mock.calls.filter(([text]: unknown[]) => String(text).includes('wet-dry history: ')).map(([, word]: unknown[]) => word);
    expect(said).toEqual(['not readable', 'not there (unknown_command)', '1 shown']);
  });
});

describe('an opened clean', () => {
  const opened = async (entry: Entry, options = {}) => {
    const card = await open({ entries: [entry], ...options });
    await card.tap(entry.key);
    return card;
  };
  const withClean = (more: object): Entry => ({ ...none, clean: { ...none.clean, ...more } });

  it('takes the place of the list on a phone, with its day, what is known of it and its steps', async () => {
    const { root } = await opened(stopped);
    expect(rows(root)).toEqual([]);
    expect(heading(root)).toMatch(new RegExp(`, ${at(stopped)}$`));
    expect(texts(root, '.section-title')).toEqual(['Clean', 'Timeline']);
    expect(texts(root, '.stat-label')).toEqual(['Cleaning time', 'Mode', 'Suction', 'Water', 'Battery']);
    expect(tiles(root)).toEqual(['1 min', 'Auto', expect.any(String), expect.any(String), expect.stringMatching(/^\d+% → \d+%$/)]);
    expect(root.querySelector('.facts')).toBeNull();
    expect(steps(root)).toEqual(['Clean, 1 min', 'Self-clean, 2 min', 'Drying stopped at 60%, 3 min']);
  });

  it('says that the settings changed, that a self-clean was stopped, and the error', async () => {
    const { root } = await opened(changed);
    expect(texts(root, '.stat-label')).not.toContain('Suction');
    expect(tiles(root)).toContain('Auto, settings changed');
    expect(steps(root)).toContain('Self-clean stopped, 1 min');
    const failed = await opened(withClean({ error: 20001 }));
    expect(texts(failed.root, '.facts dt, .facts dd')).toEqual(['Error', 'Water level sensor dirty']);
  });

  it('has no heading of a clean where nothing is known of it', async () => {
    const { root } = await opened(withClean({ seconds: null, mode: null, suction: null, water: null, battery_start: 80, battery_end: null }));
    expect(texts(root, '.section-title')).toEqual(['Timeline']);
    expect((await opened(withClean({ end_unknown: true }))).root.querySelector('.stat')!.textContent).toContain('at least');
  });

  it('of what ran alone has the steps only', async () => {
    const { root } = await opened(alone);
    expect([texts(root, '.section-title'), steps(root)]).toEqual([['Timeline'], ['Self-clean, 2 min', 'Drying stopped at 60%, 3 min']]);
  });

  it('goes back to the list, whose row takes the focus', async () => {
    const { root, back, row } = await open();
    await act(() => {
      row(none.key).focus();
      row(none.key).click();
    });
    expect(document.activeElement).toBe(root.querySelector('.back'));
    expect(root.querySelector('.back')!.getAttribute('aria-label')).toBe('Back to History');
    await back();
    expect(document.activeElement).toBe(row(none.key));
    expect(current(root)).toEqual([]);
  });

  it('stays as a new one comes, and closes when the record no longer has it', async () => {
    const { root, tap, changes, answer } = await open({ entries: [none] });
    await tap(none.key);
    const before = heading(root);
    await changes();
    await answer([waiting, none]);
    expect(heading(root)).toBe(before);
    await changes();
    await answer([waiting]);
    expect([heading(root), rows(root).length]).toEqual([null, 1]);
  });
});

describe('the columns', () => {
  const zone = (root: ParentNode, name: string) => root.querySelector(`.zone-${name}`)!;

  it('show the newest one at once: the list, what is known, the steps', async () => {
    const { root, tap } = await open({ width: WIDE });
    expect(current(root)).toEqual([waiting.key]);
    expect(rows(zone(root, 'list'))).toHaveLength(6);
    expect([heading(zone(root, 'stage')), texts(zone(root, 'stage'), '.section-title')]).toEqual([heading(root), ['Clean']]);
    expect(texts(zone(root, 'details'), '.section-title, h2')).toEqual(['Timeline']);
    await tap(alone.key);
    expect(current(root)).toEqual([alone.key]);
    expect(texts(root, '.section-title')).toEqual(['Timeline']);
    expect(root.querySelector('.back')).toBeNull();
  });

  it('are two on a medium card, and one again on a phone', async () => {
    const { root, size, row } = await open({ width: MEDIUM });
    expect(texts(zone(root, 'stage'), '*')).toEqual([]);
    expect(texts(zone(root, 'details'), 'h2, .section-title').slice(1)).toEqual(['Clean', 'Timeline']);
    await size.set(PHONE);
    expect([rows(root).length, heading(root), current(root)]).toEqual([6, null, []]);
    await act(() => row(none.key).click());
    // Back had the focus and goes with the phone.
    expect(document.activeElement).toBe(root.querySelector('.back'));
    await size.set(MEDIUM);
    expect(document.activeElement).toBe(row(none.key));
  });

  it('keep the one shown first as a newer one comes', async () => {
    const { root, changes, answer } = await open({ width: WIDE, entries: [none] });
    await changes();
    await answer([waiting, none]);
    expect(current(root)).toEqual([none.key]);
  });

  it('show the newest again once the record no longer has the opened one', async () => {
    const { root, tap, changes, answer } = await open({ width: WIDE, entries: [waiting, none] });
    await tap(none.key);
    await changes();
    await answer([waiting]);
    expect(current(root)).toEqual([waiting.key]);
    expect(heading(root)).toContain(at(waiting));
  });
});

describe('the tab', () => {
  it.each<[string, object, boolean]>([
    ['a basic model', basic, true],
    ['a card without controls', docked, false],
  ])('is there for %s', async (_, raw, controls) => {
    expect(rows((await open({ raw, controls })).root)).toHaveLength(6);
  });

  it('asks only for the record, and sends nothing to the vacuum', async () => {
    const { root, tap, back, tab, calls } = await open();
    await tap(changed.key);
    await back();
    await tab(0);
    await tab(1);
    await settle(() => {});
    expect(calls.map(({ message }) => message)).toEqual([REQUEST, REQUEST]);
    expect(root.querySelector('nav [aria-current="page"]')!.textContent).toBe('History');
  });

  it('logs no time, day or key', async () => {
    const { tap } = await open({ width: WIDE });
    await tap(none.key);
    const said = debug.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
    expect(said).toContain('6 shown');
    expect(said).not.toMatch(/\d{6,}|\d:\d\d/);
  });
});
