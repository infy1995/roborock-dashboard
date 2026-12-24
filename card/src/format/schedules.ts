// The words of the schedules. Every time, day and date is the vacuum's and stands as it is told:
// none goes through the time zone of the browser.
import { wallTime } from '../data/schedules';
import type { NextClean, ScheduleEntry, SchedulesPayload } from '../data/types';
import { localeFor, type MessageKey, type Translate } from '../i18n';
import { DATE_LOCALES } from './dates';
import { capitalize } from './values';

const DAY_KEYS: readonly MessageKey[] = [
  'schedule.sunday',
  'schedule.monday',
  'schedule.tuesday',
  'schedule.wednesday',
  'schedule.thursday',
  'schedule.friday',
  'schedule.saturday',
];

/** The days of the week from Monday (0 is Sunday); three or more in a row as their first and last. */
export function daysText(days: readonly number[], t: Translate): string {
  if (days.length === 7) {
    return t('schedule.every_day');
  }
  const runs: number[][] = [];
  for (const day of days.map((one) => (one + 6) % 7).sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run?.at(-1) === day - 1) {
      run.push(day);
    } else {
      runs.push([day]);
    }
  }
  const name = (day: number) => t(DAY_KEYS[(day + 1) % 7]);
  return runs
    .flatMap((run) => (run.length > 2 ? [`${name(run[0])}–${name(run.at(-1)!)}`] : run.map(name)))
    .join(', ');
}

/** A part of a date of the vacuum (`2026-12-25`) in words. */
const datePart = (date: string, options: Intl.DateTimeFormatOptions, language: string): string =>
  new Intl.DateTimeFormat(DATE_LOCALES[localeFor(language)], { ...options, timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

const DAY_AND_MONTH = { day: 'numeric', month: 'short' } as const;

/**
 * When a schedule runs: `17:30 Mon–Fri`, or `15:00 Once, 24 Dec`; for a time that cannot be
 * read that it is set up in the app, which `placeText` may say of the same schedule.
 */
export function whenText(entry: ScheduleEntry, t: Translate, language: string): string {
  if (entry.time === null) {
    return t('schedule.in_app');
  }
  const days =
    entry.date === null
      ? daysText(entry.days ?? [], t)
      : // The vacuum keeps no year; one with a 29 February.
        t('schedule.once_on', { date: datePart(`2024-${entry.date}`, DAY_AND_MONTH, language) });
  return `${entry.time} ${days}`;
}

/** When the next clean starts, on its own: `Today 21:00`, `Saturday 12 Dec, 09:00`. */
export function nextText({ date, time, days_ahead }: NextClean, t: Translate, language: string): string {
  if (days_ahead === 0) {
    return t('schedule.today', { time });
  }
  if (days_ahead === 1) {
    return t('schedule.tomorrow', { time });
  }
  return t('schedule.on_day', {
    weekday: capitalize(datePart(date, { weekday: 'long' }, language)),
    date: datePart(date, DAY_AND_MONTH, language),
    time,
  });
}

/**
 * What a schedule cleans. The rooms that are no longer on the map are left out (the row counts
 * them); those of another map stand by their names where these are known.
 */
export function placeText({ kind, map, rooms }: ScheduleEntry, t: Translate): string {
  if (kind === 'patrol') {
    return t('schedule.patrol');
  }
  if (rooms === null) {
    return t('schedule.in_app');
  }
  if (rooms.length === 0) {
    return t('rooms.whole');
  }
  if (map !== null && rooms.every(({ name, on_map }) => name === null && on_map === null)) {
    return t('schedule.other_map_rooms');
  }
  const there = rooms.filter(({ on_map }) => on_map !== false);
  return there.length === 0
    ? t('rooms.rooms')
    : there.map(({ id, name }) => name ?? t('format.room', { id })).join(', ');
}

/** That the vacuum's clock is another one than Home Assistant's; null where it is not, or not known. */
export function zoneLine({ zone, zone_differs }: SchedulesPayload, now: Date, t: Translate): string | null {
  const there = zone_differs ? wallTime(zone, now) : null;
  if (zone === null || there === null) {
    return null;
  }
  const city = zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ');
  return t('schedule.zone', { city, time: there.time });
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** By the time of day, then by id, so that a reread moves no row; those without a time are last. */
export function inOrder(entries: readonly ScheduleEntry[]): ScheduleEntry[] {
  const LAST = '24:00';
  return [...entries].sort((a, b) => compare(a.time ?? LAST, b.time ?? LAST) || compare(a.id, b.id));
}
