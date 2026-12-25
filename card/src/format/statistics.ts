// The periods of the statistics in words. Their days are plain dates of Home
// Assistant's time zone (`2026-12-25`), so they are written as they stand, whatever
// the zone of the browser.
import type { StatisticsPeriod } from '../data/types';
import { localeFor, type Translate } from '../i18n';
import { DATE_LOCALES } from './dates';
import { capitalize, formatDuration } from './values';

export type PeriodUnit = 'week' | 'month';
type Days = Pick<StatisticsPeriod, 'start' | 'end'>;

const yearOf = (day: string) => day.slice(0, 4);

function format(day: string, language: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(DATE_LOCALES[localeFor(language)], { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** A day with its month, and its year if it is not that of `today` (or `year` says so). */
export function dayText(day: string, today: string, language: string, year = yearOf(day) !== yearOf(today)): string {
  return format(day, language, { day: 'numeric', month: 'long', year: year ? 'numeric' : undefined });
}

/** The same with the short name of the month, where there is little room: `30 Nov`. */
export function dayShort(day: string, today: string, language: string): string {
  const year = yearOf(day) !== yearOf(today) ? ` ${yearOf(day)}` : '';
  return `${Number(day.slice(8))} ${shortMonth(day, language)}${year}`;
}

/** Whether the period still goes on. */
export function isCurrent({ start, end }: Days, today: string): boolean {
  return start <= today && today <= end;
}

/**
 * The days of a period: `9–15 November`, `30 November – 6 December`, or the name of
 * its month; with a year if it is not all in that of `today`.
 */
export function periodDates(unit: PeriodUnit, { start, end }: Days, today: string, language: string): string {
  const year = yearOf(start) !== yearOf(today) || yearOf(end) !== yearOf(today);
  if (unit === 'month') {
    // Polish months start in lower case; here the name stands on its own.
    return capitalize(format(start, language, { month: 'long', year: year ? 'numeric' : undefined }));
  }
  const last = dayText(end, today, language, year);
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${Number(start.slice(8))}–${last}`;
  }
  return `${dayText(start, today, language, yearOf(start) !== yearOf(end))} – ${last}`;
}

/** What the heading of a period says: this week or month, else its days. */
export function periodTitle(
  unit: PeriodUnit,
  period: Days,
  today: string,
  t: Translate,
  language: string,
): string {
  return isCurrent(period, today)
    ? t(unit === 'week' ? 'statistics.this_week' : 'statistics.this_month')
    : periodDates(unit, period, today, language);
}

/** The line under the heading of the period that goes on: `from 7 December to today`; null for another. */
export function periodRange(period: Days, today: string, t: Translate, language: string): string | null {
  return isCurrent(period, today)
    ? t('statistics.until_today', { date: dayText(period.start, today, language) })
    : null;
}

/**
 * The name of a period under its bar: a month by its short name, a week by its first
 * day, `7 Dec`, in Polish `7.12`, which is as narrow as a bar on a phone.
 */
export function periodLabel(unit: PeriodUnit, { start }: Days, language: string): string {
  const [month, day] = [Number(start.slice(5, 7)), Number(start.slice(8))];
  if (unit === 'week' && localeFor(language) === 'pl') {
    return `${day}.${month}`;
  }
  const name = shortMonth(start, language);
  return unit === 'week' ? `${day} ${name}` : name;
}

/** The short name of the month of a day. British English writes "Sept", longer than the others. */
const shortMonth = (day: string, language: string): string =>
  localeFor(language) === 'pl' ? format(day, language, { month: 'short' }) : SHORT_MONTHS[Number(day.slice(5, 7)) - 1];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A figure that some cleans did not tell is a minimum, and says so. */
export function atLeast(value: string, partial: boolean, t: Translate): string {
  return partial ? t('statistics.at_least', { value }) : value;
}

const DAY_MS = 86_400_000;

/** How many days of the calendar ago a day was, whatever its hours; a day to come counts as today. */
export function daysSince(day: string, today: string): number {
  return Math.max(0, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
}

/** When something was last done, by its day: today, yesterday or so many days ago. */
export function dayAgo(day: string, today: string, t: Translate): string {
  const days = daysSince(day, today);
  if (days === 0) {
    return t('statistics.today');
  }
  return days === 1 ? t('statistics.yesterday') : t('statistics.days_ago', { days });
}

/** When a part is due: now, in at most two weeks, in a month (`2027-03`), or in over a year. */
export type PartDue = { kind: 'now' | 'soon' | 'later' } | { kind: 'month'; month: string };

const SOON_DAYS = 14;
const YEAR_DAYS = 365;

/** When `hoursLeft` are used up, at `paceSeconds` of cleaning per day. */
export function partDue(hoursLeft: number, paceSeconds: number, today: string): PartDue {
  const days = (hoursLeft * 3600) / paceSeconds;
  if (days <= 0) {
    return { kind: 'now' };
  }
  if (days <= SOON_DAYS) {
    return { kind: 'soon' };
  }
  if (days > YEAR_DAYS) {
    return { kind: 'later' };
  }
  const due = new Date(Date.parse(`${today}T00:00:00Z`) + Math.floor(days) * DAY_MS);
  return { kind: 'month', month: due.toISOString().slice(0, 7) };
}

/** The month as it stands in a date, in Polish in the genitive ("ok. marca"). */
function monthInDate(month: string, language: string): string {
  return new Intl.DateTimeFormat(DATE_LOCALES[localeFor(language)], { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .formatToParts(new Date(`${month}-01T00:00:00Z`))
    .find(({ type }) => type === 'month')!.value;
}

export function dueText(due: PartDue, today: string, t: Translate, language: string): string {
  if (due.kind !== 'month') {
    return t(`statistics.due_${due.kind}`);
  }
  const name = monthInDate(due.month, language);
  // This month's name a year on would read as this month.
  const next = due.month.slice(5) === today.slice(5, 7) && yearOf(due.month) !== yearOf(today);
  return t('statistics.due_month', { month: next ? `${name} ${yearOf(due.month)}` : name });
}

/** How often, and how long it usually takes where that is known. */
export function timesText(times: number, seconds: number | null, t: Translate): string {
  if (times === 1) {
    return t('statistics.once');
  }
  return seconds === null
    ? t('statistics.times', { times })
    : t('statistics.times_usually', { times, duration: formatDuration(seconds, t) });
}
