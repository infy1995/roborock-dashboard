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
    expect(icons(bare)).toEqual([ICONS.mopWash]);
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
  it('says that nothing is recorded yet, without a list or a switch', async () => {
    const { root } = await open({ entries: [], more: { since: null } });
    expect(texts(root, '.wet-dry-unrecorded p')).toEqual(['No cleans recorded yet.', 'Your next clean will appear here.']);
    expect(root.querySelector('.panel :is(button, .zones)')).toBeNull();
  });

  it('says that the record cannot be read, that it loads, and why there is none', async () => {
    const { root, calls, tab, answer } = await open({ entries: [], more: { readable: false, since: null } });
    expect(texts(root, '[role="alert"]')).toEqual(['The recorded cleans could not be read.']);
    await tab(0);
    await tab(1);
    expect(texts(root, '.panel')).toEqual(['Loading…']);
    await settle(() => calls.at(-1)!.reject({ code: 'unknown_command' }));
    expect(texts(root, '[role="alert"]')).toEqual([
      'This card is newer than the integration that is running. Restart Home Assistant to see the history.',
    ]);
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

describe('a list that was refused', () => {
  it('is asked for again by the user, and its first row takes the focus of the button', async () => {
    const { root, calls, tab, press, answer } = await open();
    await tab(0);
    await tab(1);
    await settle(() => calls.at(-1)!.reject({ code: 'unavailable' }));
    const again = button(root, 'Try again')!;
    again.focus();
    await press('Try again');
    await settle(() => {});
    await press('Try again');
    expect(calls).toHaveLength(3);
    expect([document.activeElement, again.getAttribute('aria-disabled'), texts(root, '[role="alert"]').length]).toEqual([again, 'true', 1]);
    await answer([none]);
    expect(document.activeElement).toBe(rows(root)[0]);
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('asking again for'), REQUEST.type, 'the user asked');
  });

  it('gives the focus to what says that there is none', async () => {
    const { root, calls, tab, press, answer } = await open();
    await tab(0);
    await tab(1);
    await settle(() => calls.at(-1)!.reject({ code: 'unavailable' }));
    button(root, 'Try again')!.focus();
    await press('Try again');
    await settle(() => {});
    await answer([]);
    expect(document.activeElement).toBe(root.querySelector('.wet-dry-unrecorded'));
  });
});

describe('a list that goes as it is read anew', () => {
  type Card = Awaited<ReturnType<typeof open>>;
  const goes: [string, (card: Card) => Promise<void>, string][] = [
    ['was refused', ({ calls }) => settle(() => calls.at(-1)!.reject({ code: 'unavailable' })), '.notice'],
    ['is empty', ({ answer }) => answer([]), '.wet-dry-unrecorded'],
    ['cannot be read', ({ answer }) => answer([], { readable: false }), '.notice'],
  ];

  describe.each(goes)('and %s', (_, go, place) => {
    it('gives the focus of a row to what says so', async () => {
      const card = await open();
      card.row(none.key).focus();
      await card.changes();
      await go(card);
      expect(document.activeElement).toBe(card.root.querySelector(place));
      // And that has it until there is a list again.
      await card.changes();
      await card.answer([none]);
      expect(document.activeElement).toBe(card.row(none.key));
    });

    it('gives that of Back, and Back gets it again', async () => {
      const card = await open();
      await card.tap(none.key);
      expect(document.activeElement).toBe(card.root.querySelector('.back'));
      await card.changes();
      await go(card);
      expect(document.activeElement).toBe(card.root.querySelector(place));
      await card.changes();
      await card.answer([none]);
      expect(document.activeElement).toBe(card.root.querySelector('.back'));
    });

    it('takes none that was nowhere or elsewhere', async () => {
      const card = await open();
      await card.changes();
      await go(card);
      expect([card.root.querySelector(place) !== null, document.activeElement]).toEqual([true, document.body]);
    });
  });
});

describe('where the user was in the tab', () => {
  /** Leaves the tab and comes back in one of the ways that take it off the screen. */
  const ways: [string, (card: Awaited<ReturnType<typeof open>>) => Promise<unknown>][] = [
    ['Now', async ({ tab }) => { await tab(0); await tab(1); }],
    ['a reload of the integration', async ({ push }) => { await push({ state: 'waiting' }); await push(docked); }],
  ];

  it.each(ways)('stays through %s: the opened clean', async (_, leave) => {
    const card = await open();
    const { root, tap, answer, back, row } = card;
    await tap(none.key);
    const before = heading(root);
    await leave(card);
    await settle(() => {});
    await answer(example.entries as Entry[]);
    expect([heading(root), rows(root).length]).toEqual([before, 0]);
    await act(() => root.querySelector<HTMLElement>('.back')!.focus());
    await back();
    expect(document.activeElement).toBe(row(none.key));
  });

  it.each([PHONE, WIDE])('stays with a clean of an older page that is not read again (%i px)', async (width) => {
    const { root, press, answer, tap, tab, back } = await open({ width, entries: [none], more: { older: true } });
    await press('Show older');
    const old = daysAgo(2);
    await answer([old]);
    await tap(old.key);
    const before = heading(root);
    await tab(0);
    await tab(1);
    await settle(() => {});
    await answer([none], { older: true });
    expect([heading(root), steps(root).length > 0, current(root)]).toEqual([before, true, []]);
    if (width === PHONE) {
      root.querySelector<HTMLElement>('.back')!.focus();
      await back();
      expect(document.activeElement).toBe(rows(root)[0]);
    }
  });

  describe.each([['Back', PHONE], ['the row', WIDE]])('with %s (%i px)', (_, width) => {
    const target = (root: ParentNode) => root.querySelector(width === PHONE ? '.back' : `[data-record="${none.key}"]`);
    const inClean = async () => {
      const card = await open({ width });
      await card.tap(none.key);
      (document.activeElement as HTMLElement).blur();
      return card;
    };
    /** A reload of the integration, or another tab and back; then the list. */
    const again = async ({ push, tab, answer }: Awaited<ReturnType<typeof open>>, reload = true) => {
      await (reload ? push({ state: 'waiting' }) : tab(0));
      await (reload ? push(docked) : tab(1));
      await settle(() => {});
      await answer(example.entries as Entry[]);
    };

    it('takes no focus after a reload that was nowhere, or on a tab', async () => {
      const card = await inClean();
      await again(card);
      expect([target(card.root) !== null, document.activeElement]).toEqual([true, document.body]);
      const history = button(card.root, 'History')!;
      history.focus();
      await again(card);
      expect(document.activeElement).toBe(history);
    });

    it('takes none as the tab is opened again, also where a tap gives the tab none', async () => {
      const card = await inClean();
      await again(card, false);
      expect([target(card.root) !== null, document.activeElement]).toEqual([true, document.body]);
    });

    it('takes the one that was in the panel, once', async () => {
      const card = await inClean();
      (target(card.root) as HTMLElement).focus();
      await again(card);
      expect(document.activeElement).toBe(target(card.root));
      (document.activeElement as HTMLElement).blur();
      await again(card, false);
      expect(document.activeElement).toBe(document.body);
    });

    it('takes none for a focus that Now had before a reload', async () => {
      const card = await inClean();
      await card.tab(0);
      card.root.querySelector<HTMLElement>('.panel button')!.focus();
      await card.push({ state: 'waiting' });
      await card.push(docked);
      // Now gives it to the panel; a tap on a tab may leave it nowhere.
      (document.activeElement as HTMLElement).blur();
      await card.tab(1);
      await settle(() => {});
      await card.answer(example.entries as Entry[]);
      expect([target(card.root) !== null, document.activeElement]).toEqual([true, document.body]);
    });

    it('takes that of Try again', async () => {
      const card = await inClean();
      await card.tab(0);
      await card.tab(1);
      await settle(() => {});
      await settle(() => card.calls.at(-1)!.reject({ code: 'unavailable' }));
      button(card.root, 'Try again')!.focus();
      await card.press('Try again');
      await settle(() => {});
      await card.answer(example.entries as Entry[]);
      expect(document.activeElement).toBe(target(card.root));
    });
  });

  it('gives the focus of the row to Back as the card gets narrow after coming back', async () => {
    const { root, tap, tab, answer, row, size } = await open({ width: WIDE });
    await tap(none.key);
    await tab(0);
    await tab(1);
    await settle(() => {});
    await answer(example.entries as Entry[]);
    row(none.key).focus();
    await size.set(PHONE);
    expect(document.activeElement).toBe(root.querySelector('.back'));
  });

  it('is the list again where the record lost the clean meanwhile', async () => {
    const { root, tap, tab, answer } = await open();
    await tap(waiting.key);
    await tab(0);
    await tab(1);
    await settle(() => {});
    await answer([none], { older: true });
    expect([heading(root), rows(root).length]).toEqual([null, 1]);
  });
});

describe('the switch to the statistics and back', () => {
  it('gives no row the focus, as no clean was just closed', async () => {
    const { root, tap, back, answer } = await open();
    await tap(none.key);
    await back();
    (document.activeElement as HTMLElement).blur();
    const choose = async (at: number) => {
      await act(() => root.querySelectorAll<HTMLElement>('.clean-tabs [role="radio"]')[at].click());
      await settle(() => {});
    };
    await choose(1);
    await choose(0);
    await answer(example.entries as Entry[]);
    expect(rows(root)).toHaveLength(6);
    expect(document.activeElement!.closest('.record')).toBeNull();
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

  it('asks anew as a self-clean ends that was first seen paused', async () => {
    const { push, calls } = await open({ raw: { ...docked, phase: 'self_clean_paused', code: 13 } });
    await push(docked);
    expect(calls.map(({ message }) => message)).toEqual([REQUEST, REQUEST]);
  });

  it('asks nothing while the page is hidden', async () => {
    const { changes, calls, fake } = await open();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await settle(() => document.dispatchEvent(new Event('visibilitychange')));
    await changes();
    await settle(() => fake.reconnect());
    expect(calls).toHaveLength(1);
    hidden.mockReturnValue('visible');
    await settle(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(calls).toHaveLength(2);
  });

  it('logs no time, day or key', async () => {
    const { tap } = await open({ width: WIDE });
    await tap(none.key);
    const said = debug.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
    expect(said).toContain('6 shown');
    expect(said).not.toMatch(/\d{6,}|\d:\d\d/);
  });
});
