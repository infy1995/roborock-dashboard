// Times and days in the time zone of the browser.
import { localeFor, type Translate } from '../i18n';
import { capitalize, DASH } from './values';

/** ISO text, or Unix time in seconds. */
function toDate(value: string | number | null): Date | null {
  if (value === null) {
    return null;
  }
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * A time as ISO text: null for none, and for one beyond the dates of the browser
 * (a store changed by hand), which `toISOString` would throw for.
 */
export function isoOf(value: string | number | null): string | null {
  return toDate(value)?.toISOString() ?? null;
}

/** The time of day on the 24-hour clock, such as 17:31. */
export function formatTime(value: string | number | null): string {
  const date = toDate(value);
  if (date === null) {
    return DASH;
  }
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** When a clean began, for sorting; one without a begin counts as the oldest. */
export function beganAt({ begin }: { begin: string | null }): number {
  return begin === null ? 0 : Date.parse(begin);
}

/** The locale that dates are written in, for each language. */
export const DATE_LOCALES = { en: 'en-GB', pl: 'pl-PL' };

/**
 * The day of a time for a narrow cell: today or yesterday, then a short weekday with
 * the day and month, in Polish as numbers (sob 13.06), in English with the month by
 * its short name (Sat 13 Jun); a day of another year has no weekday and ends in the
 * two-digit year (13.06.25), in English in the year (13 Jun 2025).
 */
export function shortDayLabel(iso: string | null, now: Date, t: Translate, language: string): string {
  const date = toDate(iso);
  if (date === null) {
    return DASH;
  }
  const day = date.toDateString();
  if (day === now.toDateString()) {
    return t('format.today');
  }
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) {
    return t('format.yesterday');
  }
  const locale = localeFor(language);
  const otherYear = date.getFullYear() !== now.getFullYear();
  if (locale === 'en') {
    return new Intl.DateTimeFormat(DATE_LOCALES.en, {
      weekday: otherYear ? undefined : 'short',
      day: 'numeric',
      month: 'short',
      year: otherYear ? 'numeric' : undefined,
    })
      .format(date)
      .replace(',', '');
  }
  const two = (n: number) => String(n).padStart(2, '0');
  const numbers = `${two(date.getDate())}.${two(date.getMonth() + 1)}`;
  if (otherYear) {
    return `${numbers}.${two(date.getFullYear() % 100)}`;
  }
  // Polish short weekdays end in a dot, which the date after it does not need;
  // Sunday is "niedz.", too wide for the cell, and "nd" in the usual short form.
  const weekday =
    date.getDay() === 0
      ? 'nd'
      : new Intl.DateTimeFormat(DATE_LOCALES[locale], { weekday: 'short' })
          .format(date)
          .replace(/\.$/, '');
  return `${weekday} ${numbers}`;
}

/**
 * When a clean began, its day and time ("Today, 08:45"): with the long day
 * (`dayLabel`) where it stands on its own, the short one (`shortDayLabel`) in a
 * narrow cell. Shared by the heading of a clean in History and "Before that".
 */
export function dayAndTime(
  iso: string | null,
  now: Date,
  t: Translate,
  language: string,
  short = false,
): string {
  return t('details.headline', {
    day: (short ? shortDayLabel : dayLabel)(iso, now, t, language),
    time: formatTime(iso),
  });
}

/**
 * The day of a time: today, yesterday or the weekday and date, with the year if
 * it is not that of `now`.
 */
export function dayLabel(iso: string | null, now: Date, t: Translate, language: string): string {
  const date = toDate(iso);
  if (date === null) {
    return DASH;
  }
  const day = date.toDateString();
  if (day === now.toDateString()) {
    return t('format.today');
  }
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) {
    return t('format.yesterday');
  }
  const text = new Intl.DateTimeFormat(DATE_LOCALES[localeFor(language)], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  }).format(date);
  // Polish weekdays start in lower case; here the date stands on its own.
  return capitalize(text);
}

/** The items of one local day, with an id of the day that is one word. */
export interface Day<T> {
  /** Its local date (`2026-6-15`), or `none` for the items without a time. */
  id: string;
  items: T[];
}

/**
 * The items, in the order given (newest first), under the local day of each:
 * the cleans of History and the photos of Photos. Those without a time (none, or
 * one beyond the dates of the browser) stand under the day `none`. Each day is
 * one group, where its first item is, also when its items are apart in the list
 * (the times beyond the dates at both ends).
 */
export function byDay<T>(items: readonly T[], timeOf: (item: T) => string | number | null): Day<T>[] {
  const days = new Map<string, Day<T>>();
  for (const item of items) {
    const date = toDate(timeOf(item));
    const id =
      date === null ? 'none' : `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    let day = days.get(id);
    if (!day) {
      day = { id, items: [] };
      days.set(id, day);
    }
    day.items.push(item);
  }
  return [...days.values()];
}

/**
 * The items in the order `byDay` shows them: the order of the screen, also for
 * the times that it groups together from both ends of the list. What steps,
 * finds a neighbour or counts rows goes by it.
 */
export function inDayOrder<T>(items: readonly T[], timeOf: (item: T) => string | number | null): T[] {
  return byDay(items, timeOf).flatMap((day) => day.items);
}
