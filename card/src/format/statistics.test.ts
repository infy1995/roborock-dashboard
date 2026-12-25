import { createTranslator } from '../i18n';
import { atLeast, dayAgo, dueText, isCurrent, partDue, periodDates, periodLabel, periodRange, periodTitle } from './statistics';

const en = createTranslator('en');
const pl = createTranslator('pl');
const TODAY = '2026-12-25';
const week = (start: string, end: string) => ({ start, end });
const current = week('2026-12-21', '2026-12-27');
const december = week('2026-12-01', '2026-12-31');

describe('the title of a period', () => {
  it('says this week and this month, with the days so far', () => {
    expect(periodTitle('week', current, TODAY, en, 'en')).toBe('This week');
    expect(periodTitle('month', december, TODAY, pl, 'pl')).toBe('Ten miesiąc');
    expect(periodRange(current, TODAY, en, 'en')).toBe('from 21 December to today');
    expect(periodRange(december, TODAY, pl, 'pl')).toBe('od 1 grudnia do dziś');
  });

  it('counts the first and the last day of a period to it, and the days around it not', () => {
    const days = ['2026-12-20', '2026-12-21', '2026-12-27', '2026-12-28'];
    expect(days.map((day) => isCurrent(current, day))).toEqual([false, true, true, false]);
    expect(periodRange(current, '2026-12-28', en, 'en')).toBeNull();
    expect(periodTitle('week', current, '2026-12-28', en, 'en')).toBe('21–27 December');
  });

  it.each([
    ['of one month', week('2026-11-09', '2026-11-15'), '9–15 November', '9–15 listopada'],
    ['of two months', week('2026-11-30', '2026-12-06'), '30 November – 6 December', '30 listopada – 6 grudnia'],
    [
      'of two years',
      week('2025-12-29', '2026-01-04'),
      '29 December 2025 – 4 January 2026',
      '29 grudnia 2025 – 4 stycznia 2026',
    ],
    ['of another year', week('2025-12-01', '2025-12-07'), '1–7 December 2025', '1–7 grudnia 2025'],
    [
      'of two months of another year',
      week('2025-09-29', '2025-10-05'),
      '29 September – 5 October 2025',
      '29 września – 5 października 2025',
    ],
  ])('writes the days of a week %s', (_name, period, english, polish) => {
    expect(periodDates('week', period, TODAY, 'en')).toBe(english);
    expect(periodDates('week', period, TODAY, 'pl')).toBe(polish);
  });

  it('names a month, with its year if it is another', () => {
    const november = week('2026-11-01', '2026-11-30');
    expect(['en', 'pl'].map((one) => periodDates('month', november, TODAY, one))).toEqual(['November', 'Listopad']);
    expect(['en', 'pl'].map((one) => periodDates('month', november, '2027-01-02', one))).toEqual([
      'November 2026',
      'Listopad 2026',
    ]);
  });
});

describe('the label under a bar', () => {
  it('is the first day of a week, and the short name of a month', () => {
    const first = week('2026-12-07', '2026-12-13');
    const september = week('2026-09-01', '2026-09-30');
    expect(['en', 'pl'].map((one) => periodLabel('week', first, one))).toEqual(['7 Dec', '7.12']);
    expect(['en', 'pl'].map((one) => periodLabel('month', september, one))).toEqual(['Sep', 'wrz']);
  });
});

it.each([
  ['2026-12-25', 'today'],
  ['2026-12-24', 'yesterday'],
  ['2026-12-23', '2 days ago'],
  // Over the change of the clocks, which plain dates do not have.
  ['2026-10-24', '62 days ago'],
  // A day after today is one of a wrong clock.
  ['2026-12-26', 'today'],
])('says how long ago %s was', (day, text) => {
  expect(dayAgo(day, TODAY, en)).toBe(text);
});

describe('when a part is due', () => {
  // An hour of cleaning per day, so that hours are days.
  it.each([
    [-3, { kind: 'now' }],
    [0, { kind: 'now' }],
    [0.5, { kind: 'soon' }],
    [14, { kind: 'soon' }],
    [15, { kind: 'month', month: '2027-01' }],
    [365, { kind: 'month', month: '2027-12' }],
    [366, { kind: 'later' }],
  ])('%s hours left', (hours, due) => {
    expect(partDue(hours, 3600, TODAY)).toEqual(due);
  });

  it('goes by the pace', () => {
    expect(partDue(28, 1080, TODAY)).toEqual({ kind: 'month', month: '2027-03' });
  });

  it.each([
    ['2027-03', 'around March', 'ok. marca'],
    ['2027-01', 'around January', 'ok. stycznia'],
    // The month of today, a year on.
    ['2027-12', 'around December 2027', 'ok. grudnia 2027'],
    ['2026-12', 'around December', 'ok. grudnia'],
  ])('names the month of %s', (month, english, polish) => {
    expect(dueText({ kind: 'month', month }, TODAY, en, 'en')).toBe(english);
    expect(dueText({ kind: 'month', month }, TODAY, pl, 'pl')).toBe(polish);
  });

  it('says the rest in words', () => {
    const words = (['now', 'soon', 'later'] as const).map((kind) => dueText({ kind }, TODAY, en, 'en'));
    expect(words).toEqual(['now', 'within 2 weeks', 'in over a year']);
  });
});

it('a figure that is a minimum says so', () => {
  expect(atLeast('5', true, en)).toBe('at least 5');
  expect(atLeast('5', true, pl)).toBe('co najmniej 5');
  expect(atLeast('5', false, en)).toBe('5');
});
