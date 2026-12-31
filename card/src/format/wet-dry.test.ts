import basic from '../../../tests/fixtures/websocket/wet_dry_basic.json';
import cleaning from '../../../tests/fixtures/websocket/wet_dry_cleaning.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import drying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import offline from '../../../tests/fixtures/websocket/wet_dry_offline.json';
import {
  parseWetDry,
  serverNow,
  type DryingName,
  type WetDryModel,
  type WetDryRun,
  type WetDrySession,
  type WetDrySetting,
  type WetDryState,
} from '../data/wet-dry';
import { createTranslator } from '../i18n';
import {
  cleanHeadline,
  dockMayStart,
  dryLabel,
  errorText,
  lastCleanTitle,
  lastErrorLabel,
  modeLine,
  modeName,
  noticeText,
  partName,
  phaseLabel,
  programChoice,
  programLine,
  runLabel,
  scheduleLine,
  seenLine,
  selfCleanLabel,
  cleanStepLabel,
  cleanSteps,
  stepLabel,
  suctionText,
  thisCleanTitle,
  timeText,
  waterText,
  workedSeconds,
  type CleanStep,
} from './wet-dry';

const en = createTranslator('en');
const pl = createTranslator('pl');
const both = <T>(say: (t: typeof en, language: string) => T): [T, T] => [say(en, 'en'), say(pl, 'pl')];

const stateOf = (example: object, changes: Partial<WetDryState> = {}): WetDryState => {
  const data = parseWetDry(example, 0);
  if (data.state !== 'ready') {
    throw new Error('not ready');
  }
  return { ...data, ...changes };
};

/** 18:47 of a day of the browser's zone, in Unix seconds; `now` is an hour later. */
const AT = new Date(2026, 11, 28, 18, 47).getTime() / 1000;
const NOW = AT + 3600;
const DAY = 86_400;

const HEATED: WetDryModel = { basic: false, adjustable: true, eco_suction: true, program: true };
const GENTLE: WetDryModel = { ...HEATED, eco_suction: false };
const FIXED: WetDryModel = { ...GENTLE, adjustable: false };

const session = (changes: Partial<WetDrySession> = {}): WetDrySession => ({
  kind: 'clean', start: AT, end: AT + 840, seconds: 840, start_unknown: false, end_unknown: false,
  mode: null, suction: null, water: null, temperature: null, intensity: null, drying: null, percent: null, complete: null, lifted: null, pauses: [],
  ...changes,
});
const name = (kind: 'fast' | 'quiet' | 'turbo' | 'deep') => ({ kind, minutes: null });
const minutes = (count: number) => ({ kind: 'minutes' as const, minutes: count });

describe('phaseLabel', () => {
  it.each([
    ['docked', 'Docked', 'W stacji'],
    ['cleaning', 'Cleaning', 'Sprzątanie'],
    ['off_dock', 'Off the dock', 'Poza stacją'],
    ['self_cleaning', 'Self-cleaning', 'Samoczyszczenie'],
    ['self_clean_paused', 'Self-clean paused', 'Samoczyszczenie wstrzymane'],
    ['drying', 'Docked · drying', 'W stacji · suszenie'],
    ['scheduled', 'Scheduled', 'Zaplanowane'],
    ['handheld', 'Handheld vacuuming', 'Odkurzanie ręczne'],
    ['combo', 'Combo mode', 'Tryb wielofunkcyjny'],
    ['unknown', 'Unknown state (code 21)', 'Stan nieznany (kod 21)'],
  ] as const)('names %s', (phase, english, polish) => {
    const state = stateOf(docked, { phase, code: 21 });
    expect(both((t) => phaseLabel(state, t))).toEqual([english, polish]);
  });

  it('says no connection only of a vacuum that has not told its state since', () => {
    expect(both((t) => phaseLabel(stateOf(offline), t))).toEqual(['No connection', 'Brak połączenia']);
    expect(phaseLabel(stateOf(docked, { connection: 'offline' }), en)).toBe('Docked');
  });

  it('says nothing after another gap and before the first state', () => {
    expect(phaseLabel(stateOf(offline, { connection: 'online' }), en)).toBeNull();
    expect(phaseLabel(stateOf(docked, { phase: null, code: null }), en)).toBeNull();
  });

  it('needs no code for an unknown state', () => {
    expect(both((t) => phaseLabel(stateOf(docked, { phase: 'unknown', code: null }), t))).toEqual(['Unknown state', 'Stan nieznany']);
  });
});

describe('seenLine', () => {
  const gone = (changes: Partial<WetDryState> = {}) => stateOf(offline, { last_seen: AT, phase: 'docked', ...changes });
  const line = (state: WetDryState, now = NOW) => both((t, language) => seenLine(state, now, t, language));

  it('says when the vacuum was seen last, and where it was not on the dock', () => {
    expect(line(gone())).toEqual(['Last seen at 18:47', 'Ostatnio widziany o 18:47']);
    for (const phase of ['cleaning', 'off_dock'] as const) {
      expect(line(gone({ phase }))).toEqual(['Last seen at 18:47, was off the dock', 'Ostatnio widziany o 18:47, był poza stacją']);
    }
  });

  it('names another day', () => {
    expect(line(gone(), NOW + DAY)).toEqual(['Last seen: yesterday, 18:47', 'Ostatnio widziany: wczoraj, 18:47']);
    expect(line(gone(), NOW + 3 * DAY)).toEqual(['Last seen: Mon 28 Dec, 18:47', 'Ostatnio widziany: pon 28.12, 18:47']);
  });

  it('waits for a vacuum that was never heard, and has no words for one whose state is known', () => {
    expect(line(gone({ last_seen: null }))).toEqual(['Waiting for the vacuum.', 'Czekam na wiadomość od odkurzacza.']);
    expect(line(stateOf(docked))).toEqual([null, null]);
    expect(line(stateOf(docked, { phase: null, last_seen: null }))[0]).toBe('Waiting for the vacuum.');
  });
});

describe('modeLine', () => {
  const line = (mode: number | null, model = HEATED, suction: number | null = 3, water: number | null = 3) =>
    both((t) => modeLine({ mode, suction, water }, model, t));

  it.each([
    [1, 'Auto', 'Automatyczny'],
    [2, 'Max', 'Maksymalny'],
    [3, 'Sponge', 'Gąbka'],
    [4, 'Eco', 'Oszczędny'],
    [5, 'Hot water', 'Gorąca woda'],
    [6, 'Steam', 'Para'],
    [9, 'Unknown mode (code 9)', 'Tryb nieznany (kod 9)'],
  ])('names mode %i', (mode, english, polish) => {
    expect(both((t) => modeName(mode, t))).toEqual([english, polish]);
    expect(line(mode, FIXED)).toEqual([{ label: english, value: null }, { label: polish, value: null }]);
  });

  it('gives auto its suction and water, and sponge its suction', () => {
    expect(line(1)).toEqual([
      { label: 'Auto', value: 'suction: standard, water: medium' },
      { label: 'Automatyczny', value: 'ssanie: standardowe, woda: średnio' },
    ]);
    expect(line(3).map((one) => one?.value)).toEqual(['suction: standard', 'ssanie: standardowe']);
  });

  it('leaves out what is not known', () => {
    expect(line(1, HEATED, null, 2)[0]?.value).toBe('water: low');
    expect(line(1, HEATED, null, null)[0]).toEqual({ label: 'Auto', value: null });
    expect(modeLine(null, HEATED, en)).toBeNull();
    expect(line(null)[0]).toBeNull();
    expect(modeName(null, en)).toBeNull();
  });

  it.each([2, 4, 5, 6])('says that mode %i has them fixed', (mode) => {
    expect(line(mode).map((one) => one?.value)).toEqual(['fixed suction and water', 'stałe ssanie i woda']);
  });

  it('says nothing of the suction and water of an unknown mode', () => {
    expect(line(9)[0]).toEqual({ label: 'Unknown mode (code 9)', value: null });
  });

  it.each([
    [2, HEATED, 'eco', 'eco'],
    [2, GENTLE, 'gentle', 'delikatne'],
    [3, HEATED, 'standard', 'standardowe'],
    [4, HEATED, 'turbo', 'turbo'],
    [6, HEATED, 'code 6', 'kod 6'],
    [null, HEATED, null, null],
  ])('words suction %s', (code, model, english, polish) => {
    expect(both((t) => suctionText(code, model, t))).toEqual([english, polish]);
  });

  it.each([
    [1, 'off', 'wyłączona'],
    [2, 'low', 'mało'],
    [3, 'medium', 'średnio'],
    [4, 'high', 'dużo'],
    [7, 'code 7', 'kod 7'],
    [null, null, null],
  ])('words water %s', (code, english, polish) => {
    expect(both((t) => waterText(code, t))).toEqual([english, polish]);
  });
});

describe('programLine', () => {
  const line = (temperature: number | null, intensity: number | null, dry: WetDryRun['drying']) =>
    both((t) => programLine({ temperature, intensity, drying: dry }, t));

  it.each([
    [1, 'cold water', 'zimna woda'],
    [2, 'warm water', 'ciepła woda'],
    [3, 'hot water', 'gorąca woda'],
    [4, 'steam', 'para'],
    [8, 'water: code 8', 'woda: kod 8'],
  ])('words temperature %i', (code, english, polish) => {
    expect(line(code, null, null)).toEqual([english, polish]);
  });

  it.each([
    [1, 'standard', 'standardowe'],
    [2, 'deep', 'głębokie'],
    [3, 'smart', 'inteligentne'],
    [8, 'self-clean: code 8', 'samoczyszczenie: kod 8'],
  ])('words intensity %i', (code, english, polish) => {
    expect(line(null, code, null)).toEqual([english, polish]);
  });

  it.each([
    [name('fast'), 'fast drying', 'suszenie szybkie'],
    [name('quiet'), 'quiet drying', 'suszenie ciche'],
    [name('turbo'), 'turbo drying', 'suszenie turbo'],
    [name('deep'), 'deep drying', 'suszenie głębokie'],
    [minutes(60), '60 min drying', 'suszenie 60 min'],
    [minutes(120), '2 h drying', 'suszenie 2 h'],
  ])('words the drying %o', (dry, english, polish) => {
    expect(line(null, null, dry)).toEqual([english, polish]);
  });

  it('puts them in one line, and has none without any', () => {
    expect(line(4, 3, name('fast'))).toEqual(['steam, smart, fast drying', 'para, inteligentne, suszenie szybkie']);
    expect(line(null, null, null)).toEqual([null, null]);
    expect(programLine(null, en)).toBeNull();
  });
});

describe('programChoice', () => {
  const chip = (setting: WetDrySetting, value: number | DryingName) => both((t) => programChoice(setting, value, t));

  it.each<[WetDrySetting, number | DryingName, string, string]>([
    ['temperature', 1, 'Cold', 'Zimna'],
    ['temperature', 2, 'Warm', 'Ciepła'],
    ['temperature', 3, 'Hot', 'Gorąca'],
    ['temperature', 4, 'Steam', 'Para'],
    ['temperature', 8, 'Code 8', 'Kod 8'],
    ['intensity', 1, 'Standard', 'Standardowa'],
    ['intensity', 2, 'Deep', 'Głęboka'],
    ['intensity', 3, 'Smart', 'Inteligentna'],
    ['intensity', 8, 'Code 8', 'Kod 8'],
    ['drying', name('fast'), 'Fast', 'Szybkie'],
    ['drying', name('quiet'), 'Quiet', 'Ciche'],
    ['drying', name('turbo'), 'Turbo', 'Turbo'],
    ['drying', name('deep'), 'Deep', 'Głębokie'],
    ['drying', minutes(60), '60 min', '60 min'],
    ['drying', minutes(120), '2 h', '2 h'],
  ])('words %s %o', (setting, value, english, polish) => {
    expect(chip(setting, value)).toEqual([english, polish]);
  });
});

describe('dryLabel', () => {
  const line = (kind: 'dried' | 'last_complete' | 'stopped' | 'until', percent: number | null = null, now = NOW) =>
    both((t, language) => dryLabel({ kind, at: AT, percent }, now, t, language));

  it('words each end of a drying', () => {
    expect(line('dried')).toEqual([{ label: 'Dried', value: 'at 18:47' }, { label: 'Wysuszony', value: 'o 18:47' }]);
    expect(line('last_complete')).toEqual([
      { label: 'Last drying', value: 'complete, 18:47' },
      { label: 'Ostatnie suszenie', value: 'do końca, 18:47' },
    ]);
    expect(line('stopped', 42)).toEqual([
      { label: 'Drying stopped', value: 'at 42%' },
      { label: 'Suszenie przerwane', value: 'przy 42%' },
    ]);
    expect(line('until')).toEqual([{ label: 'Was drying until', value: '18:47' }, { label: 'Suszył się do', value: '18:47' }]);
  });

  it('names another day', () => {
    const next = NOW + DAY;
    expect(line('dried', null, next).map((one) => one?.value)).toEqual(['yesterday, 18:47', 'wczoraj, 18:47']);
    expect(line('last_complete', null, next).map((one) => one?.value)).toEqual(['complete, yesterday, 18:47', 'do końca, wczoraj, 18:47']);
    expect(line('until', null, next).map((one) => one?.value)).toEqual(['yesterday, 18:47', 'wczoraj, 18:47']);
  });

  it('gives the time where the percent of a stopped drying is not known', () => {
    expect(line('stopped')[0]).toEqual({ label: 'Drying stopped', value: 'at 18:47' });
    expect(dryLabel(null, NOW, en, 'en')).toBeNull();
  });
});

describe('selfCleanLabel', () => {
  it('says that there was none only from its time on', () => {
    const none = { kind: 'none' as const, from: NOW, planned: null };
    expect(both((t) => selfCleanLabel(none, NOW, t))).toEqual(['No self-clean', 'Bez samoczyszczenia']);
    expect(selfCleanLabel(none, NOW - 1, en)).toBeNull();
    expect(selfCleanLabel(null, NOW, en)).toBeNull();
  });

  it('says at once that it is not known', () => {
    const unseen = { kind: 'unseen' as const, from: NOW + 100, planned: null };
    expect(both((t) => selfCleanLabel(unseen, NOW, t))).toEqual(['self-clean not known', 'nie wiadomo, czy było samoczyszczenie']);
  });
});

describe('runLabel', () => {
  const run = (changes: Partial<WetDryRun> = {}): WetDryRun => ({
    kind: 'drying', percent: null, minutes_left: null, estimate: false, at: NOW, drying: null, ...changes,
  });
  const line = (changes: Partial<WetDryState>, now = NOW) => both((t) => runLabel(stateOf(drying, { session: null, ...changes }), now, t));

  it('names the drying and what is left of it', () => {
    expect(line({ run: run({ drying: name('fast'), percent: 42, minutes_left: 3, estimate: true }) })).toEqual([
      { label: 'Fast drying', value: '42%, about 3 min left' },
      { label: 'Suszenie szybkie', value: '42%, jeszcze ok. 3 min' },
    ]);
    expect(line({ run: run({ drying: minutes(120), minutes_left: 80 }) })).toEqual([
      { label: 'Drying, 2 h', value: '1 h 20 min left' },
      { label: 'Suszenie, 2 h', value: 'jeszcze 1 h 20 min' },
    ]);
    expect(line({ run: run({ percent: 42 }) })).toEqual([{ label: 'Drying', value: '42%' }, { label: 'Suszenie', value: '42%' }]);
  });

  it.each([
    ['quiet', 'Quiet drying', 'Suszenie ciche'],
    ['turbo', 'Turbo drying', 'Suszenie turbo'],
    ['deep', 'Deep drying', 'Suszenie głębokie'],
  ] as const)('names the %s drying', (kind, english, polish) => {
    expect(line({ run: run({ drying: name(kind) }) }).map((one) => one?.label)).toEqual([english, polish]);
  });

  it('counts the time left down from when it was told, never under a minute', () => {
    const left = (seconds: number, at: number | null = NOW) =>
      line({ run: run({ minutes_left: 3, at }) }, NOW + seconds)[0]?.value;
    expect([left(0), left(59), left(60), left(125), left(900), left(-300)]).toEqual([
      '3 min left', '3 min left', '2 min left', '1 min left', '1 min left', '3 min left',
    ]);
    expect(left(900, null)).toBe('3 min left');
  });

  it('counts how long a self-clean goes on, which tells no percent', () => {
    const self = run({ kind: 'self_clean' });
    const washing = session({ kind: 'self_clean', end: null, seconds: 60 });
    const base = { phase: 'self_cleaning' as const, last_seen: NOW - 60, run: self, session: washing };
    expect(line(base)).toEqual([
      { label: 'Self-clean', value: '2 min so far' },
      { label: 'Samoczyszczenie', value: 'trwa 2 min' },
    ]);
    expect(line({ ...base, session: { ...washing, start_unknown: true } }).map((one) => one?.value)).toEqual([
      'at least 2 min so far', 'trwa co najmniej 2 min',
    ]);
    expect(line({ ...base, run: { ...self, percent: 30 } })[0]?.value).toBe('30%, 2 min so far');
    // The session of something else tells nothing of it.
    expect(line({ ...base, session: session({ end: null }) })[0]).toEqual({ label: 'Self-clean', value: null });
    expect(line({ ...base, phase: 'self_clean_paused' })).toEqual([
      { label: 'Self-clean', value: 'paused' },
      { label: 'Samoczyszczenie', value: 'wstrzymane' },
    ]);
  });

  it('counts how long a drying goes on that tells neither', () => {
    const dries = session({ kind: 'drying', end: null, seconds: 120 });
    expect(line({ last_seen: NOW - 60, run: run(), session: dries })[0]).toEqual({ label: 'Drying', value: '3 min so far' });
  });

  it('says a minute of a run that has just begun', () => {
    const begun = session({ kind: 'self_clean', end: null, seconds: 0 });
    const base = { phase: 'self_cleaning' as const, last_seen: NOW, run: run({ kind: 'self_clean' }), session: begun };
    expect(line(base).map((one) => one?.value)).toEqual(['1 min so far', 'trwa 1 min']);
    // Of one whose start was not seen nobody knows even that.
    expect(line({ ...base, session: { ...begun, start_unknown: true } })[0]?.value).toBeNull();
  });

  it('has no words without a run', () => {
    expect(line({ run: null })[0]).toBeNull();
  });
});

describe('the time worked', () => {
  const state = (changes: Partial<WetDryState>) => stateOf(cleaning, changes);

  it('counts on from the last message while the vacuum works, never back', () => {
    // 100 s up to the last message, which came 7 s before this one.
    expect(workedSeconds(state({}), cleaning.now)).toBe(107);
    expect(workedSeconds(state({}), cleaning.last_seen - 50)).toBe(100);
    expect(workedSeconds(state({ last_seen: null }), cleaning.now)).toBe(100);
  });

  it('counts from the time of Home Assistant with a browser clock 10 minutes off', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: (cleaning.now + 600) * 1000 });
    const shown = state({});
    expect(workedSeconds(shown, serverNow(shown, 53_000))).toBe(160);
    vi.useRealTimers();
  });

  it.each(['off_dock', 'self_clean_paused'] as const)('stands still in %s', (phase) => {
    expect(workedSeconds(state({ phase }), cleaning.now + 500)).toBe(100);
  });

  it('is not known without a session or its time', () => {
    expect(workedSeconds(state({ session: null }), cleaning.now)).toBeNull();
    expect(workedSeconds(state({ session: session({ seconds: null }) }), cleaning.now)).toBeNull();
  });

  it('is at least so long where a start or an end was not seen, in whole minutes that passed', () => {
    expect(both((t) => timeText(session({ seconds: 580, end_unknown: true }), 580, t))).toEqual(['at least 9 min', 'co najmniej 9 min']);
    expect(timeText(session({ start_unknown: true }), 3900, en)).toBe('at least 1 h 5 min');
    expect(timeText(session(), 580, en)).toBe('10 min');
    // A clean that has just begun.
    expect(timeText(session({ end: null }), 3, en)).toBe('1 min');
    // Less than a minute of it was seen.
    expect(timeText(session({ start_unknown: true }), 59, en)).toBeNull();
    expect(timeText(session(), null, en)).toBeNull();
  });
});

describe('stepLabel', () => {
  const step = (changes: Partial<WetDrySession>) => both((t) => stepLabel(session(changes), t));

  it('names a clean with its mode', () => {
    expect(step({ mode: 1 })).toEqual([
      { label: 'Clean, 14 min', value: 'Auto' },
      { label: 'Sprzątanie, 14 min', value: 'Automatyczny' },
    ]);
    expect(step({ mode: 1, seconds: 540, end_unknown: true })).toEqual([
      { label: 'Clean, at least 9 min', value: 'Auto, end unknown' },
      { label: 'Sprzątanie, co najmniej 9 min', value: 'Automatyczny, koniec nieznany' },
    ]);
    expect(step({ seconds: 20, end_unknown: true })[0]).toEqual({ label: 'Clean', value: 'end unknown' });
  });

  it('names a self-clean with its settings, and never says that it was complete', () => {
    expect(step({ kind: 'self_clean', seconds: 300, temperature: 4, intensity: 3, complete: true })).toEqual([
      { label: 'Self-clean, 5 min', value: 'steam, smart' },
      { label: 'Samoczyszczenie, 5 min', value: 'para, inteligentne' },
    ]);
    expect(step({ kind: 'self_clean', seconds: 300 })[0]).toEqual({ label: 'Self-clean, 5 min', value: null });
  });

  it('says how a drying ended only where it is known', () => {
    const dry = { kind: 'drying' as const, seconds: 300 };
    expect(step({ ...dry, drying: name('fast'), percent: 100, complete: true })).toEqual([
      { label: 'Drying complete, 5 min', value: 'fast' },
      { label: 'Suszenie do końca, 5 min', value: 'szybkie' },
    ]);
    expect(step({ ...dry, drying: minutes(120), percent: 42, complete: false })).toEqual([
      { label: 'Drying stopped at 42%, 5 min', value: '2 h' },
      { label: 'Suszenie przerwane przy 42%, 5 min', value: '2 h' },
    ]);
    expect(step({ ...dry, complete: false })[0]?.label).toBe('Drying stopped, 5 min');
    expect(step({ ...dry, percent: 42 })).toEqual([
      { label: 'Drying, 5 min', value: null },
      { label: 'Suszenie, 5 min', value: null },
    ]);
  });

  it.each([
    ['quiet', 'quiet', 'ciche'],
    ['turbo', 'turbo', 'turbo'],
    ['deep', 'deep', 'głębokie'],
  ] as const)('names the %s drying in short', (kind, english, polish) => {
    expect(step({ kind: 'drying', drying: name(kind) }).map((one) => one.value)).toEqual([english, polish]);
  });
});

describe('the headings', () => {
  it('call the last clean recorded where there may have been a newer one', () => {
    expect(both((t) => lastCleanTitle(stateOf(docked), t))).toEqual(['Last clean', 'Ostatnie sprzątanie']);
    expect(both((t) => lastCleanTitle(stateOf(offline), t))).toEqual(['Last recorded clean', 'Ostatnie zapisane sprzątanie']);
  });

  it('give a clean its day, time and length', () => {
    const line = (changes: Partial<WetDrySession>, now = NOW) =>
      both((t, language) => cleanHeadline(session(changes), now, t, language));
    expect(line({})).toEqual(['Today, 18:47, 14 min', 'Dzisiaj, 18:47, 14 min']);
    expect(line({ end_unknown: true }, NOW + DAY)).toEqual(['Yesterday, 18:47, at least 14 min', 'Wczoraj, 18:47, co najmniej 14 min']);
    expect(line({}, NOW + 3 * DAY)).toEqual(['Mon 28 Dec, 18:47, 14 min', 'pon 28.12, 18:47, 14 min']);
    expect(line({ seconds: null })[0]).toBe('Today, 18:47');
  });

  it('give the clean that goes on its start only where that was seen', () => {
    expect(both((t) => thisCleanTitle(session(), t))).toEqual(['This clean, since 18:47', 'To sprzątanie, od 18:47']);
    expect(both((t) => thisCleanTitle(session({ start_unknown: true }), t))).toEqual(['This clean', 'To sprzątanie']);
  });
});

describe('errorText', () => {
  it.each([
    [20000, 'Dirty water tank full', 'Empty it, rinse the strainer and put it back.', 'Zbiornik brudnej wody jest pełny', 'Opróżnij go, wypłucz sitko i załóż z powrotem.'],
    [20001, 'Water level sensor dirty', 'Take out the dirty water tank and clean the sensor under its lid.', 'Czujnik poziomu wody jest zabrudzony', 'Wyjmij zbiornik brudnej wody i oczyść czujnik pod pokrywą.'],
    [20002, 'No clean water', 'Fill the clean water tank.', 'Brakuje czystej wody', 'Napełnij zbiornik czystej wody.'],
    [20003, 'Roller blocked', 'Turn the vacuum off, take the roller out and remove what is wound around it.', 'Coś blokuje szczotkę', 'Wyłącz odkurzacz, wyjmij szczotkę i usuń to, co się na nią nawinęło.'],
    [20004, 'Vacuum overheated', 'Turn it off and try again in an hour.', 'Odkurzacz się przegrzał', 'Wyłącz go i spróbuj ponownie za godzinę.'],
    [20006, 'Vacuum overheated', 'Turn it off and try again in an hour.', 'Odkurzacz się przegrzał', 'Wyłącz go i spróbuj ponownie za godzinę.'],
    [20005, 'Roller or duct clogged', 'Turn the vacuum off, take out the tanks and the roller, and clean the duct.', 'Zatkana szczotka albo kanał', 'Wyłącz odkurzacz, wyjmij zbiorniki i szczotkę, oczyść kanał.'],
    [20007, 'Battery too hot or too cold', 'Turn the vacuum off and leave it at room temperature for half an hour.', 'Nieodpowiednia temperatura baterii', 'Wyłącz odkurzacz i zostaw na pół godziny w temperaturze pokojowej.'],
    [20008, 'Battery too hot or too cold', 'Turn the vacuum off and leave it at room temperature for half an hour.', 'Nieodpowiednia temperatura baterii', 'Wyłącz odkurzacz i zostaw na pół godziny w temperaturze pokojowej.'],
    [20009, 'Power adapter problem', 'Use the original Roborock adapter.', 'Problem z zasilaczem', 'Użyj oryginalnego zasilacza Roborock.'],
    [20011, 'Squeegee out of position', 'Take it out and put it back in.', 'Ściągaczka jest źle ustawiona', 'Wyjmij ją i załóż ponownie.'],
    [20017, 'Battery too low for a self-clean', 'Wait until it has charged a little.', 'Za mało baterii na samoczyszczenie', 'Poczekaj, aż się podładuje.'],
    [20018, 'Battery too low for a self-clean', 'Wait until it has charged a little.', 'Za mało baterii na samoczyszczenie', 'Poczekaj, aż się podładuje.'],
    [10007, 'No contact with the dock', 'Wipe the contacts of the vacuum and the dock with a dry cloth.', 'Brak styku ze stacją', 'Przetrzyj styki odkurzacza i stacji suchą szmatką.'],
    [10000, 'Battery protection triggered', 'Hold the power button for 10 s, then turn the vacuum on.', 'Zadziałało zabezpieczenie baterii', 'Przytrzymaj przycisk zasilania 10 s, a potem włącz odkurzacz.'],
    ...[10004, 10005, 10009].map((code): [number, string, string, string, string] => [
      code, 'Motor protection triggered', 'Hold the power button for 10 s and turn the vacuum on again. If this comes back, contact support.', 'Zadziałało zabezpieczenie silnika', 'Przytrzymaj przycisk zasilania 10 s i włącz ponownie. Jeśli wróci, skontaktuj się z serwisem.',
    ]),
  ])('words %i', (code, title, advice, tytul, rada) => {
    expect(both((t) => errorText(code, t))).toEqual([{ title, advice }, { title: tytul, advice: rada }]);
  });

  it('names an unknown code without an advice, and none for no error', () => {
    expect(both((t) => errorText(20010, t))).toEqual([
      { title: 'Unknown error (code 20010)', advice: null },
      { title: 'Nieznany błąd (kod 20010)', advice: null },
    ]);
    expect([errorText(0, en), errorText(null, en)]).toEqual([null, null]);
  });

  it('is a row with its time while the state is not that of now', () => {
    const row = (code: number, at: number | null, now = NOW) =>
      both((t, language) => lastErrorLabel({ code, at }, now, t, language));
    expect(row(20002, AT)).toEqual([
      { label: 'Last error', value: 'No clean water, 18:47' },
      { label: 'Ostatni błąd', value: 'Brakuje czystej wody, 18:47' },
    ]);
    expect(row(20002, AT, NOW + DAY)[0]?.value).toBe('No clean water, yesterday, 18:47');
    expect(row(20002, null)[0]?.value).toBe('No clean water');
    expect([row(0, AT)[0], lastErrorLabel(null, NOW, en, 'en')]).toEqual([null, null]);
  });
});

describe('the other words', () => {
  it('name the parts', () => {
    expect(both((t) => [partName('filter', t), partName('brush', t)])).toEqual([['Filter', 'Roller'], ['Filtr', 'Szczotka']]);
  });

  it('say why there is nothing to show', () => {
    expect(both((t) => noticeText('not_wet_dry', t))).toEqual([
      'The card cannot show this device. Choose a vacuum in the card editor. A robot vacuum needs its vacuum entity enabled in Home Assistant.',
      'Karta nie może pokazać tego urządzenia. Wybierz odkurzacz w edytorze karty. Robot musi mieć włączoną w Home Assistancie encję odkurzacza.',
    ]);
    expect(both((t) => noticeText('waiting', t))).toEqual(['Waiting for the vacuum.', 'Czekam na wiadomość od odkurzacza.']);
    expect(both((t) => noticeText('not_found', t))).toEqual([
      'This device was not found in the Roborock integration. Choose a vacuum in the card editor.',
      'Nie znaleziono tego urządzenia w integracji Roborock. Wybierz odkurzacz w edytorze karty.',
    ]);
    expect(noticeText('unknown_command', en)).toBeNull();
    expect(both((t) => [t('wet_dry.no_clean'), t('wet_dry.program')])).toEqual([
      ['Your next clean will appear here.', 'Dock program'], ['Tu pojawi się następne sprzątanie.', 'Program stacji'],
    ]);
  });
});

describe('the schedule of the app', () => {
  const every = { on: true, time: '14:00', days: [0, 1, 2, 3, 4, 5, 6], date: null };

  it.each<[string, object, [string, string]]>([
    ['every day', {}, ['At 14:00, every day, if you cleaned before.', 'O 14:00, codziennie, jeśli wcześniej było sprzątanie.']],
    ['on two days', { days: [0, 3] }, ['At 14:00, Wed, Sun, if you cleaned before.', 'O 14:00, śr, nd, jeśli wcześniej było sprzątanie.']],
    ['on five in a row', { days: [1, 2, 3, 4, 5], time: '07:05' }, ['At 07:05, Mon–Fri, if you cleaned before.', 'O 07:05, pn–pt, jeśli wcześniej było sprzątanie.']],
    ['once', { days: null, date: '01-02' }, ['At 14:00, once on 2 January, if you cleaned before.', 'O 14:00, jednorazowo 2 stycznia, jeśli wcześniej było sprzątanie.']],
    ['once on a leap day', { days: null, date: '02-29' }, ['At 14:00, once on 29 February, if you cleaned before.', 'O 14:00, jednorazowo 29 lutego, jeśli wcześniej było sprzątanie.']],
  ])('is said as it is set: %s', (_, changes, words) => {
    expect(both((t, language) => scheduleLine({ ...every, ...changes }, t, language))).toEqual(words);
  });

  it('has no words when it is off or not known', () => {
    expect([null, { on: false, time: null, days: null, date: null }].map((one) => scheduleLine(one, en, 'en'))).toEqual([null, null]);
  });

  const at = (iso: string) => Date.parse(iso) / 1000;
  const waits = (now: string, planned: string | null, zone: string | null = 'Pacific/Auckland', schedule: typeof every | null = every) =>
    both((t) => dockMayStart(stateOf(docked, { schedule, self_clean: { kind: 'none', from: 0, planned: planned && at(planned) } as never }), at(now), zone, t));

  it('is waited for until its time, by the days of Home Assistant', () => {
    // 14:00 of the 10th in Auckland, on the 9th and the 10th there.
    const run = '2027-07-10T02:00:00Z';
    expect(waits('2027-07-09T11:59:59Z', run)).toEqual(['The dock may start tomorrow at 14:00.', 'Stacja może ruszyć jutro o 14:00.']);
    expect(waits('2027-07-09T12:00:00Z', run)).toEqual(['The dock may start at 14:00.', 'Stacja może ruszyć o 14:00.']);
    expect(waits('2027-07-10T01:59:59Z', run)).toEqual(['The dock may start at 14:00.', 'Stacja może ruszyć o 14:00.']);
    expect(waits(run, run)).toEqual([null, null]);
  });

  it('goes by the days of the browser where the zone is not known', () => {
    const run = new Date(2027, 6, 10, 14).toISOString();
    expect(waits(new Date(2027, 6, 9, 23, 59).toISOString(), run, null)[0]).toBe('The dock may start tomorrow at 14:00.');
    expect(waits(new Date(2027, 6, 10, 0, 1).toISOString(), run, null)[0]).toBe('The dock may start at 14:00.');
  });

  it('is not waited for without a run, or once it is off', () => {
    expect(waits('2027-07-09T12:00:00Z', null)).toEqual([null, null]);
    expect(waits('2027-07-09T12:00:00Z', '2027-07-10T02:00:00Z', null, null)).toEqual([null, null]);
  });
});

describe('the examples of the integration', () => {
  const lines = (example: object, t = en) => {
    const state = stateOf(example);
    return {
      phase: phaseLabel(state, t),
      mode: modeLine(state.mode, state.model, t),
      program: programLine(state.program, t),
      run: runLabel(state, state.now, t),
      dry: dryLabel(state.dry, state.now, t, 'en')?.label ?? null,
      missing: selfCleanLabel(state.self_clean, state.now, t),
      last: state.last && [state.last.clean, ...state.last.steps].map((one) => stepLabel(one, t)),
    };
  };
  const auto = { label: 'Auto', value: 'suction: standard, water: medium' };
  const program = 'hot water, standard, fast drying';

  it('say what the boards say', () => {
    expect(lines(docked)).toEqual({
      phase: 'Docked', mode: auto, program, run: null, dry: 'Dried', missing: null,
      last: [
        { label: 'Clean, 5 min', value: 'Auto' },
        { label: 'Self-clean, 2 min', value: 'hot water, standard' },
        { label: 'Drying complete, 5 min', value: 'fast' },
      ],
    });
    expect(lines(cleaning)).toEqual({ phase: 'Cleaning', mode: auto, program, run: null, dry: null, missing: null, last: null });
    expect(lines(drying)).toMatchObject({
      phase: 'Docked · drying', program: 'hot water, smart, quiet drying',
      run: { label: 'Fast drying', value: '42%, about 3 min left' },
    });
    expect(lines(offline)).toEqual({
      phase: 'No connection', mode: auto, program, run: null, dry: null, missing: 'self-clean not known',
      last: [{ label: 'Clean, at least 1 min', value: 'Auto, end unknown' }],
    });
    expect(lines(basic)).toEqual({
      phase: 'Docked', mode: null, program: null, run: null, dry: 'Was drying until', missing: null,
      last: ['Clean, 1 min', 'Self-clean, 2 min', 'Drying, 5 min'].map((label) => ({ label, value: null })),
    });
  });

  it('say it in Polish', () => {
    expect(lines(docked, pl)).toMatchObject({
      phase: 'W stacji', program: 'gorąca woda, standardowe, suszenie szybkie', dry: 'Wysuszony',
      last: [
        { label: 'Sprzątanie, 5 min', value: 'Automatyczny' },
        { label: 'Samoczyszczenie, 2 min', value: 'gorąca woda, standardowe' },
        { label: 'Suszenie do końca, 5 min', value: 'szybkie' },
      ],
    });
  });
});

describe('cleanSteps', () => {
  const step = (kind: CleanStep['kind'], start: number, seconds: number | null, more: Partial<CleanStep> = {}): CleanStep => ({
    kind, start, seconds, ongoing: false, startUnknown: false, endUnknown: false, ...more,
  });
  const going = { end: null, seconds: 180 };
  const pause = (start: number, end: number | null) => ({ start: AT + start, end: end === null ? null : AT + end });

  it('makes the lifting, the cleaning and the pauses of an open clean, the last one going on', () => {
    const clean = session({ ...going, lifted: AT - 60, pauses: [pause(120, 135)] });
    expect(cleanSteps(clean, AT + 195, 180)).toEqual([
      step('lifted', AT - 60, null),
      step('cleaning', AT, 120),
      step('pause', AT + 120, 15),
      step('cleaning', AT + 135, 60, { ongoing: true }),
    ]);
  });

  it('ends an open clean that is paused with its pause, which goes on', () => {
    expect(cleanSteps(session({ ...going, pauses: [pause(120, null)] }), AT + 150, 120)).toEqual([
      step('cleaning', AT, 120),
      step('pause', AT + 120, 30, { ongoing: true }),
    ]);
  });

  it('counts the open step by the clock where the time worked is less than that of the steps before', () => {
    const clean = session({ ...going, pauses: [pause(120, 135)] });
    expect(cleanSteps(clean, AT + 155, 100).at(-1)).toEqual(step('cleaning', AT + 135, 20, { ongoing: true }));
    // A clock set back gives no less than nothing.
    expect(cleanSteps(clean, AT + 100, 100).at(-1)!.seconds).toBe(0);
    expect(cleanSteps(clean, AT + 155, null).at(-1)!.seconds).toBeNull();
  });

  it('gives no cleaning a length below nothing', () => {
    const over = session({ end: AT + 100, seconds: 0, pauses: [pause(-10, 135)] });
    expect(cleanSteps(over, AT, null).map(({ kind, seconds }) => [kind, seconds])).toEqual([
      ['cleaning', 0], ['pause', 145], ['cleaning', 0],
    ]);
  });

  it('ends a clean that is over at its end, and drops a pause that never ended', () => {
    const over = session({ end: AT + 300, seconds: 285, pauses: [pause(120, 135), pause(300, null)] });
    expect(cleanSteps(over, AT + 9000, null)).toEqual([
      step('cleaning', AT, 120),
      step('pause', AT + 120, 15),
      step('cleaning', AT + 135, 165),
    ]);
  });

  it('gives the cleaning of a clean that is over no length where the clocks disagree', () => {
    const lengths = (seconds: number | null) =>
      cleanSteps(session({ end: AT + 615, seconds, pauses: [pause(120, 135)] }), AT, null).map((one) => one.seconds);
    // The steps add up to 600 s by the wall clock.
    for (const seconds of [540, 600, 660, null]) {
      expect(lengths(seconds)).toEqual([120, 15, 480]);
    }
    for (const seconds of [539, 661]) {
      expect(lengths(seconds)).toEqual([null, 15, null]);
    }
    // One that goes on is counted by the time worked, which is no second clock to compare with.
    const open = session({ end: null, seconds: 30, pauses: [pause(120, 135)] });
    expect(cleanSteps(open, AT + 615, 30).map((one) => one.seconds)).toEqual([120, 15, 480]);
  });

  it('marks only the first step of a start and the last of an end that nobody saw', () => {
    const clean = session({ start_unknown: true, end_unknown: true, pauses: [pause(120, 135)] });
    expect(cleanSteps(clean, AT, null).map(({ startUnknown, endUnknown }) => [startUnknown, endUnknown])).toEqual([
      [true, false], [false, false], [false, true],
    ]);
  });
});

describe('cleanStepLabel', () => {
  const step = (changes: Partial<CleanStep>) =>
    both((t) => cleanStepLabel({ kind: 'cleaning', start: AT, seconds: 120, ongoing: false, startUnknown: false, endUnknown: false, ...changes }, t));

  it.each<[string, Partial<CleanStep>, string, string]>([
    ['a lifting without a time', { kind: 'lifted', seconds: null }, 'Lifted off the dock', 'Zdjęty ze stacji'],
    ['a cleaning', {}, 'Cleaning, 2 min', 'Sprzątanie, 2 min'],
    ['one that goes on', { seconds: 60, ongoing: true }, 'Cleaning, 1 min so far', 'Sprzątanie, trwa 1 min'],
    ['a short pause in seconds', { kind: 'pause', seconds: 15 }, 'Paused, 15 s', 'Pauza, 15 s'],
    ['a pause that goes on', { kind: 'pause', seconds: 59, ongoing: true }, 'Paused, 59 s so far', 'Pauza, trwa 59 s'],
    ['a minute', { seconds: 60 }, 'Cleaning, 1 min', 'Sprzątanie, 1 min'],
    ['no time', { seconds: null }, 'Cleaning', 'Sprzątanie'],
    ['a part that was seen', { seconds: 150, endUnknown: true }, 'Cleaning, at least 2 min', 'Sprzątanie, co najmniej 2 min'],
    ['a part under a minute', { seconds: 59, startUnknown: true }, 'Cleaning', 'Sprzątanie'],
    ['a part that goes on', { seconds: 150, startUnknown: true, ongoing: true }, 'Cleaning, at least 2 min so far', 'Sprzątanie, trwa co najmniej 2 min'],
  ])('says %s', (_, changes, english, polish) => {
    expect(step(changes)).toEqual([english, polish]);
  });
});

describe('phaseLabel of a clean off the dock', () => {
  it('is a pause in an open clean, and off the dock without one', () => {
    const off = stateOf(docked, { phase: 'off_dock', session: session({ end: null }) });
    expect(both((t) => phaseLabel(off, t))).toEqual(['Paused', 'Pauza']);
    for (const other of [null, session({ kind: 'self_clean', end: null })]) {
      expect(both((t) => phaseLabel({ ...off, session: other }, t))).toEqual(['Off the dock', 'Poza stacją']);
    }
  });
});
