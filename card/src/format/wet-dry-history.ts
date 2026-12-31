// The words of the recorded cleans of a wet-dry vacuum. What is not known has no words, or
// says so: a clean nobody can tell a self-clean of is never one without.
import type { StepState, WetDryEntry, WetDryPeriodFigures, WetDryRecorded, WetDryStatistics } from '../data/wet-dry-history';
import type { WetDryModel } from '../data/wet-dry';
import type { Translate } from '../i18n';
import { dayAndTime, formatTime, isoOf } from './dates';
import { dayText } from './statistics';
import { capitalize, DASH, formatDuration, formatPercent, formatWhole } from './values';
import { chosenIn, errorText, joined, modeName, openTime, timeText } from './wet-dry';

/** When an entry began, in Unix seconds. */
export const startOf = ({ clean, steps }: WetDryEntry): number => (clean ?? steps[0]!).start;

/** What is known of a step by now: one awaited until a time that has passed did not come. */
export const stateBy = (state: StepState, until: number | null, now: number): StepState =>
  state === 'waiting' && until !== null && now >= until ? 'none' : state;

/** The self-clean or the drying after a clean, with the word for it. */
export interface StepWord {
  step: 'self_clean' | 'drying';
  state: StepState;
  word: string;
}

/** What the row of an entry says. */
export interface EntryWords {
  /** The time it began. */
  when: string;
  title: string;
  /** The mode of a clean; null where it is the title, and of runs alone. */
  mode: string | null;
  steps: StepWord[];
  /** All of it, for a screen reader. */
  label: string;
}

/** The mode of a clean, or that it was changed; "Clean" where it is not known. */
export function modeOf({ mode, changed }: WetDryRecorded, t: Translate): string {
  const name = modeName(mode, t) ?? t('region.clean');
  return changed ? t('wet_dry.settings_varied', { mode: name }) : name;
}

/** A self-clean and a drying that belong to no clean: what ran, and how long in all. */
function runsText({ steps }: WetDryEntry, t: Translate): string {
  const kinds = new Set(steps.map(({ kind }) => kind));
  const name = kinds.size > 1 ? 'wet_dry.runs_alone' : kinds.has('drying') ? 'wet_dry.drying' : 'wet_dry.self_clean';
  const known = steps.flatMap(({ seconds }) => (seconds === null ? [] : [seconds]));
  const seconds = known.length === 0 ? null : known.reduce((sum, one) => sum + one, 0);
  const partial = known.length < steps.length || steps.some((one) => one.start_unknown || one.end_unknown);
  const open = steps.some(({ end }) => end === null);
  return joined([t(name), open ? openTime(seconds, t) : timeText({ start_unknown: partial, end_unknown: false }, seconds, t)])!;
}

/** The row of an entry, as of `now` at Home Assistant. */
export function entryWords(entry: WetDryEntry, now: number, t: Translate): EntryWords {
  const { clean } = entry;
  const when = formatTime(startOf(entry));
  if (clean === null) {
    const title = runsText(entry, t);
    return { when, title, mode: null, steps: [], label: joined([when, title])! };
  }
  const steps = (['self_clean', 'drying'] as const).map((step): StepWord => {
    const state = stateBy(entry[step] ?? 'unknown', entry.waits_until, now);
    return { step, state, word: t(`wet_dry.state.${state}`) };
  });
  const [time, mode] = [timeText(clean, clean.seconds, t), modeOf(clean, t)];
  const named = steps.map(({ step, word }) => t('wet_dry.state_named', { name: t(`wet_dry.${step}`), state: word }));
  return {
    when,
    title: time ?? mode,
    mode: time === null ? null : mode,
    steps,
    label: [when, mode, ...(time === null ? [] : [time]), ...named].join(', '),
  };
}

/** The day and the time of an entry: "Saturday, 2 January, 09:10". */
export const entryHeadline = (entry: WetDryEntry, now: number, t: Translate, language: string): string =>
  capitalize(dayAndTime(isoOf(startOf(entry)), new Date(now * 1000), t, language));

export type CleanFigure = 'time' | 'mode' | 'suction' | 'water' | 'battery' | 'pauses';

/** What is known of a clean, each with its name; a figure that is not known has no place. */
export function cleanFigures(clean: WetDryRecorded, model: WetDryModel, t: Translate): { key: CleanFigure; label: string; value: string }[] {
  const { battery_start: from, battery_end: to } = clean;
  const pauses = clean.pauses.filter(({ end }) => end !== null);
  const paused = pauses.reduce((sum, { start, end }) => sum + Math.max(0, end! - start), 0);
  // The last settings alone would pass for those of all of the clean.
  const { suction, water } = clean.changed ? { suction: null, water: null } : chosenIn(clean, model, t);
  const figures: [key: CleanFigure, label: string, value: string | null][] = [
    ['time', t('wet_dry.cleaning_time'), timeText(clean, clean.seconds, t)],
    ['mode', t('settings.mode'), clean.mode === null ? null : modeOf(clean, t)],
    ['suction', t('settings.fan'), suction && capitalize(suction)],
    ['water', t('settings.water'), water && capitalize(water)],
    [
      'battery',
      t('header.battery_label'),
      from === null || to === null ? null : t('wet_dry.battery_range', { start: formatPercent(from), end: formatPercent(to) }),
    ],
    [
      'pauses',
      t('wet_dry.pauses'),
      pauses.length === 0 ? null : t('wet_dry.pauses_value', { count: pauses.length, time: formatDuration(Math.max(60, paused), t) }),
    ],
  ];
  return figures.flatMap(([key, label, value]) => (value === null ? [] : [{ key, label, value }]));
}

/** The error of a clean by its name; null for none. */
export const cleanError = (clean: WetDryRecorded, t: Translate): string | null => errorText(clean.error, t)?.title ?? null;

/** The day of a time in the zone of the browser, as `2026-12-25`; null for one beyond its dates. */
function localDay(at: number): string | null {
  if (isoOf(at) === null) {
    return null;
  }
  const date = new Date(at * 1000);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

/** Since when cleans are recorded, by the day of the first entry; null where that is not known. */
export function recordedSince(since: number | null, now: number, t: Translate, language: string): string | null {
  const [day, today] = [since === null ? null : localDay(since), localDay(now)];
  return day === null || today === null ? null : recordedSinceDay(day, today, t, language);
}

/** The same by its day, as the figures have it. */
export const recordedSinceDay = (day: string, today: string, t: Translate, language: string): string =>
  t('wet_dry.recorded_since', { date: dayText(day, today, language) });

/** The cleans of a week, a month or of all; no data where nobody knows whether there was one. */
export const countOf = ({ cleans, partial }: Pick<WetDryPeriodFigures, 'cleans' | 'partial'>, t: Translate, language: string): string =>
  cleans === 0 && partial ? capitalize(t('statistics.no_data')) : formatWhole(cleans, language);

/** Their time; a dash without a clean, and where less than a minute is sure. */
export const timeOf = ({ cleans, seconds, partial }: Pick<WetDryPeriodFigures, 'cleans' | 'seconds' | 'partial'>, t: Translate): string =>
  (cleans === 0 ? null : timeText({ start_unknown: partial, end_unknown: false }, seconds, t)) ?? DASH;

type Recent = NonNullable<WetDryStatistics['recent']>;

const DAY_MS = 86_400_000;

/** What the figures of the last days go back to: those days, or the first record where that is younger. */
export function recentTitle({ since, today, recent_days: days }: WetDryStatistics, t: Translate, language: string): string {
  const recorded = since === null ? days : (Date.parse(today) - Date.parse(since)) / DAY_MS + 1;
  return recorded < days ? t('wet_dry.recent_since', { date: dayText(since!, today, language) }) : t('wet_dry.recent_days', { days });
}

export const averageText = ({ average }: Recent, t: Translate): string =>
  timeText({ start_unknown: false, end_unknown: false }, average, t) ?? DASH;

/** After how many of the cleans that tell it there was no self-clean. */
export const withoutText = ({ without, known }: Recent, t: Translate, language: string): string =>
  known === 0 ? DASH : t('wet_dry.of', { count: formatWhole(without, language), all: formatWhole(known, language) });

/** That some cleans tell nothing of a self-clean; null for none. */
export const unknownText = ({ unknown }: Recent, t: Translate): string | null =>
  unknown === 0 ? null : unknown === 1 ? t('wet_dry.unknown_one') : t('wet_dry.unknown_many', { count: unknown });
