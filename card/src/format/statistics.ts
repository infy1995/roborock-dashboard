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
  // British English writes "Sept", longer than the others.
  const name = localeFor(language) === 'pl' ? format(start, language, { month: 'short' }) : SHORT_MONTHS[month - 1];
  return unit === 'week' ? `${day} ${name}` : name;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A figure that some cleans did not tell is a minimum, and says so. */
export function atLeast(value: string, partial: boolean, t: Translate): string {
  return partial ? t('statistics.at_least', { value }) : value;
}

const DAY_MS = 86_400_000;

/** When something was last done, by its day: today, yesterday or so many days ago. */
export function dayAgo(day: string, today: string, t: Translate): string {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS;
  if (days <= 0) {
    return t('statistics.today');
  }
  return days === 1 ? t('statistics.yesterday') : t('statistics.days_ago', { days });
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
