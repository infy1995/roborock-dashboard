// Times and days in the time zone of the browser.
import { localeFor, type Translate } from '../i18n';
import { DASH } from './values';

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
  return text.charAt(0).toUpperCase() + text.slice(1);
}
