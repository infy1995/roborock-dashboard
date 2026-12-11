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

const DATE_LOCALES = { en: 'en-GB', pl: 'pl-PL' };

/**
 * The day of a time for a narrow cell: today or yesterday, then a short weekday
 * and the day and month as numbers (Sat 13.06); a day of another year has no
 * weekday and ends in the two-digit year (13.06.25).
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
  const two = (n: number) => String(n).padStart(2, '0');
  const numbers = `${two(date.getDate())}.${two(date.getMonth() + 1)}`;
  if (date.getFullYear() !== now.getFullYear()) {
    return `${numbers}.${two(date.getFullYear() % 100)}`;
  }
  const locale = localeFor(language);
  // Polish short weekdays end in a dot, which the date after it does not need;
  // Sunday is "niedz.", too wide for the cell, and "nd" in the usual short form.
  const weekday =
    locale === 'pl' && date.getDay() === 0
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

/**
 * The items, in the order given (newest first), under the local day of each:
 * the cleans of History and the photos of Photos.
 */
export function byDay<T>(items: readonly T[], dateOf: (item: T) => Date): { key: string; date: Date; items: T[] }[] {
  const days: { key: string; date: Date; items: T[] }[] = [];
  for (const item of items) {
    const date = dateOf(item);
    const key = date.toDateString();
    if (days.at(-1)?.key !== key) {
      days.push({ key, date, items: [] });
    }
    days.at(-1)!.items.push(item);
  }
  return days;
}
