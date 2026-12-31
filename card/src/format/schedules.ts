// The words of the schedules. Every time, day and date is the vacuum's and stands as it is told:
// none goes through the time zone of the browser.
import { asCleaning } from '../data/room-settings';
import { daysAhead, wallTime } from '../data/schedules';
import { settingsSummary } from '../data/settings';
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

/** The days of the week as the form has them (0 is Sunday). */
export const DAYS_FROM_MONDAY: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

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

/** The day of a year that the vacuum does not keep (`12-25`) in a sentence: `25 December`. */
export const dateInSentence = (date: string, language: string): string =>
  // A year with a 29 February.
  datePart(`2024-${date}`, { day: 'numeric', month: 'long' }, language);

const DAY_AND_MONTH = { day: 'numeric', month: 'short' } as const;

/** The name of a day of the week on its button, in two letters. */
export const dayText = (day: number, t: Translate): string => t(DAY_KEYS[day]).slice(0, 2);

/** Its whole name, on its own: `Monday`. */
export const dayName = (day: number, language: string): string =>
  // 1 September 2024 was a Sunday.
  capitalize(datePart(`2024-09-0${1 + day}`, { weekday: 'long' }, language));

/**
 * The nearest date of a draft (`2026-12-25`): `Next: Friday, 25 December`; `After saving: …` for a
 * clean whose own date has passed, which does not start then as it is.
 */
export const nearestText = (date: string, passed: boolean, t: Translate, language: string): string =>
  t(passed ? 'schedule.after_save' : 'schedule.nearest', {
    weekday: datePart(date, { weekday: 'long' }, language),
    date: datePart(date, { day: 'numeric', month: 'long' }, language),
  });

/** The date of a schedule that runs once: `24 Dec`; null for one that runs on days of the week. */
export const onceText = ({ date }: ScheduleEntry, language: string): string | null =>
  // The vacuum keeps no year; one with a 29 February.
  date === null ? null : datePart(`2024-${date}`, DAY_AND_MONTH, language);

/** On which days a schedule runs: `Mon–Fri`, or `Once, 24 Dec`. */
export function repeatText(entry: ScheduleEntry, t: Translate, language: string): string {
  const date = onceText(entry, language);
  return date === null ? daysText(entry.days ?? [], t) : t('schedule.once_on', { date });
}

/**
 * When a schedule runs: `17:30 Mon–Fri`, or `15:00 Once, 24 Dec`; for a time that cannot be
 * read that it is set up in the app, which `placeText` may say of the same schedule.
 */
export const whenText = (entry: ScheduleEntry, t: Translate, language: string): string =>
  entry.time === null ? t('schedule.in_app') : `${entry.time} ${repeatText(entry, t, language)}`;

/**
 * Whether the time of a schedule that runs once has passed, as the integration says of one that is
 * off, or by the vacuum's clock (`daysAhead`). False for a clock that is not known.
 */
export function datePassed({ date, time, blocked }: ScheduleEntry, zone: string | null, now: Date): boolean {
  if (blocked === 'time_passed') {
    return true;
  }
  const clock = wallTime(zone, now);
  return date !== null && clock !== null && daysAhead({ date, time }, clock) === null;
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
 * them). Where no name is known they are only rooms: of another map, or of one whose rooms are
 * not known yet, which nothing here tells apart.
 */
export function placeText({ kind, map_name, rooms }: ScheduleEntry, t: Translate): string {
  if (kind === 'patrol') {
    return t('schedule.patrol');
  }
  if (rooms === null) {
    return t('schedule.in_app');
  }
  if (rooms.length === 0) {
    return t('rooms.whole');
  }
  if (rooms.every(({ name, on_map }) => name === null && on_map === null)) {
    return map_name === null ? t('rooms.rooms') : `${t('rooms.rooms')}, ${map_name}`;
  }
  const there = rooms.filter(({ on_map }) => on_map !== false);
  return there.length === 0
    ? t('rooms.rooms')
    : there.map(({ id, name }) => name ?? t('format.room', { id })).join(', ');
}

/** The cleaning mode of a schedule; null where it is not told. */
export const modeText = ({ values }: ScheduleEntry, t: Translate): string | null =>
  values?.mode ? settingsSummary(asCleaning(values, []), t) : null;

/** What a schedule cleans and how: `Whole home, Vac & Mop`. */
export const cleanText = (entry: ScheduleEntry, t: Translate): string =>
  [placeText(entry, t), modeText(entry, t)].filter(Boolean).join(', ');

/** A schedule in one line: `17:30 Mon–Fri, Whole home, Vac & Mop`; what is said of the same thing twice is said once. */
export const entryText = (entry: ScheduleEntry, t: Translate, language: string): string =>
  [...new Set([whenText(entry, t, language), cleanText(entry, t)])].join(', ');

/** Why the vacuum does not accept a schedule and what to do about it; null for one it accepts. */
export function refusedText({ state, edit, rooms }: ScheduleEntry, t: Translate): string | null {
  if (state !== 'disable') {
    return null;
  }
  if (edit === 'none') {
    return t('schedule.refused_in_app');
  }
  return t(rooms?.length ? 'schedule.rooms_changed' : 'schedule.map_changed');
}

/** Whether a schedule can be turned off here and on again, as far as is known (`blocked` is only of one that is off). */
export function goesBothWays(entry: ScheduleEntry, { zone, can_turn_on_other }: SchedulesPayload, now: Date): boolean {
  const { state, kind, blocked, date, rooms } = entry;
  return (
    (state === 'on' || state === 'off') &&
    blocked === null &&
    (kind === 'clean' || can_turn_on_other) &&
    !rooms?.some(({ on_map }) => on_map === false) &&
    (date === null || (zone !== null && !datePassed(entry, zone, now)))
  );
}

/**
 * Why a schedule cannot be changed here, and what can be done with it instead; null for one that
 * can, and while it is not known. That it can be turned off or on and deleted is said only
 * where that holds.
 */
export function closedText(
  { kind, state, map, rooms, edit }: ScheduleEntry,
  { other, unsure, changes, bothWays }: {
    /** Its rooms are of another map; or whether they are is not known yet. */
    other: boolean;
    unsure: boolean;
    /** Whether the user has the switch and Delete. */
    changes: boolean;
    /** Whether it can be turned off and on again (`goesBothWays`). */
    bothWays: boolean;
  },
  t: Translate,
): string | null {
  if (edit !== 'none' || state === 'disable') {
    return null;
  }
  if (kind === 'patrol') {
    return t(changes && state === 'on' ? 'schedule.open_patrol' : 'schedule.open_patrol_only');
  }
  if (other) {
    return t(changes && bothWays ? 'schedule.open_other_map' : 'schedule.open_other_map_only');
  }
  if (unsure && map !== null && rooms?.length) {
    return null;
  }
  return t(changes && bothWays ? 'schedule.open_unknown' : 'schedule.open_unknown_app');
}

/** How many rooms of a schedule are no longer on the map; null for none. */
export function goneText({ rooms }: ScheduleEntry, t: Translate): string | null {
  const count = rooms?.filter(({ on_map }) => on_map === false).length ?? 0;
  return count === 0 ? null : count === 1 ? t('schedule.room_gone') : t('schedule.rooms_gone', { count });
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
