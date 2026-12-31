import historyExample from '../../../tests/fixtures/websocket/wet_dry_history.json';
import statisticsExample from '../../../tests/fixtures/websocket/wet_dry_statistics.json';
import { parseWetDryHistory, parseWetDryStatistics, type WetDryEntry, type WetDryRecorded } from '../data/wet-dry-history';
import type { WetDryModel } from '../data/wet-dry';
import { createTranslator } from '../i18n';
import { formatTime } from './dates';
import {
  averageText,
  cleanError,
  cleanFigures,
  countOf,
  entryHeadline,
  entryWords,
  recordedSince,
  timeOf,
  unknownText,
  withoutText,
} from './wet-dry-history';
import { stepLabel } from './wet-dry';

const en = createTranslator('en');
const pl = createTranslator('pl');
const { entries, since } = parseWetDryHistory(historyExample)!;
const [waiting, stopped, none, alone, changed] = entries;
const LATER = waiting.waits_until!;
const MODEL: WetDryModel = { basic: false, adjustable: true, eco_suction: false, program: true };

const words = (entry: WetDryEntry, now = LATER, t = en) => entryWords(entry, now, t);
const cleanOf = (more: Partial<WetDryRecorded>): WetDryRecorded => ({ ...none.clean!, ...more });
const withClean = (more: Partial<WetDryRecorded>): WetDryEntry => ({ ...none, clean: cleanOf(more) });

describe('the row of a clean', () => {
  it('has the cleaning time, the mode, and a word for the self-clean and the drying', () => {
    const { when, title, mode, steps } = words(stopped);
    expect([when, title, mode]).toEqual([formatTime(stopped.clean!.start), '1 min', 'Auto']);
    expect(steps.map(({ step, state, word }) => [step, state, word])).toEqual([
      ['self_clean', 'done', 'done'],
      ['drying', 'stopped', 'stopped'],
    ]);
    expect(words(changed, LATER, pl).steps.map(({ word }) => word)).toEqual(['zatrzymane', 'było później']);
    expect(words({ ...none, self_clean: 'unknown', drying: null }).steps.map(({ word }) => word)).toEqual(['not known', 'not known']);
  });

  it('says all of it to a screen reader', () => {
    expect(words(none).label).toBe(`${formatTime(none.clean!.start)}, Auto, 2 min, Self-clean: none, Drying: none`);
  });

  it('reads not yet until the time that the integration waits for, then none, by itself', () => {
    expect(words(waiting, LATER - 1).steps.map(({ word }) => word)).toEqual(['not yet', 'not yet']);
    expect(words(waiting, LATER).steps.map(({ word }) => word)).toEqual(['none', 'none']);
    // One that goes on has no such time.
    expect(words({ ...waiting, waits_until: null }, LATER + 9_999).steps[0].word).toBe('not yet');
  });

  it('says that the settings changed, and Clean for a mode that is not known', () => {
    expect(words(changed).mode).toBe('Auto, settings changed');
    expect(words(withClean({ mode: null })).mode).toBe('Clean');
    expect(words(withClean({ mode: 3, changed: true }), LATER, pl).mode).toBe('Gąbka, ustawienia zmieniane');
  });

  it('says at least of a clean of which a part was seen, and gives the mode alone without a time', () => {
    expect(words(withClean({ end_unknown: true, seconds: 545 })).title).toBe('at least 9 min');
    const bare = words(withClean({ start_unknown: true, seconds: 20 }));
    expect([bare.title, bare.mode, bare.label]).toEqual(['Auto', null, `${bare.when}, Auto, Self-clean: none, Drying: none`]);
  });
});

describe('the row of what ran alone', () => {
  const [selfClean, drying] = alone.steps;

  it('names what ran with its time in all, without a word of a state', () => {
    expect(words(alone)).toEqual({
      when: formatTime(selfClean.start),
      title: 'Self-clean and drying, 5 min',
      mode: null,
      steps: [],
      label: `${formatTime(selfClean.start)}, Self-clean and drying, 5 min`,
    });
    expect(words({ ...alone, steps: [selfClean] }).title).toBe('Self-clean, 2 min');
    expect(words({ ...alone, steps: [drying] }, LATER, pl).title).toBe('Suszenie, 3 min');
  });

  it('says at least where a part was not seen, has no time or goes on', () => {
    expect(words({ ...alone, steps: [selfClean, { ...drying, end_unknown: true }] }).title).toBe('Self-clean and drying, at least 5 min');
    expect(words({ ...alone, steps: [selfClean, { ...drying, seconds: null }] }).title).toBe('Self-clean and drying, at least 2 min');
    expect(words({ ...alone, steps: [{ ...selfClean, end: null }] }).title).toBe('Self-clean, at least 2 min so far');
    expect(words({ ...alone, steps: [{ ...selfClean, seconds: null }] }).title).toBe('Self-clean');
  });
});

describe('the opened clean', () => {
  const figures = (more: Partial<WetDryRecorded>, model = MODEL) =>
    cleanFigures(cleanOf(more), model, en).map(({ label, value }) => `${label}: ${value}`);

  it('has its day and time over it', () => {
    const at = new Date(2027, 0, 2, 9, 10).getTime() / 1000;
    const entry = withClean({ start: at });
    expect(entryHeadline(entry, at + 5 * 86_400, en, 'en')).toBe('Saturday 2 January, 09:10');
    expect(entryHeadline(entry, at + 60, pl, 'pl')).toBe('Dzisiaj, 09:10');
  });

  it('tells its figures, and leaves out what is not known', () => {
    expect(figures({})).toEqual([
      'Cleaning time: 2 min', 'Mode: Auto', 'Suction: Standard', 'Water: Medium', 'Battery: 85% → 79%',
    ]);
    expect(figures({ seconds: null, mode: null, battery_end: null })).toEqual([]);
    expect(figures({ battery_start: null, suction: null, water: null })).toEqual(['Cleaning time: 2 min', 'Mode: Auto']);
  });

  it('counts the pauses that ended, at least a minute', () => {
    const pauses = [{ start: 100, end: 140 }, { start: 200, end: 400 }, { start: 500, end: null }];
    expect(figures({ pauses }).at(-1)).toBe('Pauses: 2 (4 min)');
    expect(figures({ pauses: pauses.slice(0, 1) }).at(-1)).toBe('Pauses: 1 (1 min)');
  });

  it('gives no suction and water where they were changed, are fixed, or cannot be chosen', () => {
    const labels = (more: Partial<WetDryRecorded>, model = MODEL) => figures(more, model).map((line) => line.split(':')[0]);
    expect(figures({ changed: true })[1]).toBe('Mode: Auto, settings changed');
    for (const seen of [labels({ changed: true }), labels({ mode: 5 }), labels({}, { ...MODEL, adjustable: false })]) {
      expect(seen).toEqual(['Cleaning time', 'Mode', 'Battery']);
    }
    // Sponge has a suction to choose, and one water.
    expect(labels({ mode: 3 })).toEqual(['Cleaning time', 'Mode', 'Suction', 'Battery']);
  });

  it('names its error, and none for 0', () => {
    expect([null, 0, 20001, 999].map((error) => cleanError(cleanOf({ error }), en))).toEqual([
      null, null, 'Water level sensor dirty', 'Unknown error (code 999)',
    ]);
  });

  it('says in its steps that a self-clean was stopped, and how long one goes on at least', () => {
    const [cut] = changed.steps;
    expect(stepLabel(cut, en)).toEqual({ label: 'Self-clean stopped, 1 min', value: 'hot water, standard' });
    expect(stepLabel(cut, pl).label).toBe('Samoczyszczenie zatrzymane, 1 min');
    expect(stepLabel({ ...stopped.steps[0], end: null }, en).label).toBe('Self-clean, at least 2 min so far');
    expect(stepLabel({ ...stopped.steps[0], end: null, seconds: null }, en).label).toBe('Self-clean');
    // The last mode would pass for that of all of the clean.
    expect([stepLabel(cleanOf({}), en).value, stepLabel(cleanOf({ changed: true }), en).value]).toEqual(['Auto', null]);
  });
});

describe('since when cleans are recorded', () => {
  const at = new Date(2026, 11, 29, 23, 50).getTime() / 1000;

  it('goes by the day of the browser, with the year of another year', () => {
    expect(recordedSince(at, at + 60, en, 'en')).toBe(
      'Cleans are recorded since 29 December. Some may be missing from times when Home Assistant had no connection to the vacuum.',
    );
    expect(recordedSince(at, at + 90 * 86_400, pl, 'pl')).toContain('od 29 grudnia 2026');
  });

  it('is not said where it is not known, or beyond the dates of the browser', () => {
    expect([recordedSince(null, at, en, 'en'), recordedSince(9e15, at, en, 'en')]).toEqual([null, null]);
    expect(recordedSince(since, since!, en, 'en')).not.toBeNull();
  });
});

describe('the figures', () => {
  const { recent } = parseWetDryStatistics(statisticsExample)!;
  const period = (cleans: number, seconds: number, partial = false) => ({ cleans, seconds, partial });

  it('of a period are its cleans and their time, a minimum where a part was not seen', () => {
    const say = (one: ReturnType<typeof period>) => [countOf(one, en, 'en'), timeOf(one, en)];
    expect(say(period(5, 3420))).toEqual(['5', '57 min']);
    expect(say(period(2, 1230, true))).toEqual(['2', 'at least 20 min']);
    expect(say(period(1, 20, true))).toEqual(['1', '–']);
    expect(say(period(0, 0))).toEqual(['0', '–']);
  });

  it('are no 0 where nobody knows whether there was a clean', () => {
    expect([countOf(period(0, 0, true), en, 'en'), countOf(period(0, 0, true), pl, 'pl')]).toEqual(['No data', 'Brak danych']);
  });

  it('of the last days tell the average and the cleans without a self-clean', () => {
    const of = (more: Partial<NonNullable<typeof recent>>) => ({ ...recent!, ...more });
    expect([averageText(of({ average: 719 }), en), averageText(of({ average: null }), en)]).toEqual(['12 min', '–']);
    expect(withoutText(of({ without: 3, known: 24 }), en, 'en')).toBe('3 of 24');
    expect(withoutText(of({ without: 0, known: 1 }), pl, 'pl')).toBe('0 z 1');
    expect(withoutText(of({ without: 0, known: 0 }), en, 'en')).toBe('–');
    expect([0, 1, 2].map((unknown) => unknownText(of({ unknown }), en))).toEqual([
      null,
      'After 1 more clean it is not known whether there was a self-clean.',
      'After 2 more cleans it is not known whether there was a self-clean.',
    ]);
  });
});
