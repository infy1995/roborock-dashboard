// The words of the card of a wet-dry vacuum, made of the codes and facts of its payload
// (`data/wet-dry.ts`). The names of its states are the card's own: core lacks some of
// them. What is not known has no words, or says so; it is never 0 nor none.
import type {
  DryingName,
  LastDrying,
  MissingSelfClean,
  WetDryCleaning,
  WetDryMode,
  WetDryModel,
  WetDryPart,
  WetDryPeriod,
  WetDryProgram,
  WetDryRun,
  WetDrySchedule,
  WetDrySession,
  WetDrySetting,
  WetDrySettingKey,
  WetDrySettingRow,
  WetDryState,
} from '../data/wet-dry';
import { wallTime } from '../data/schedules';
import { localeFor, type MessageKey, type Translate } from '../i18n';
import { dayAndTime, formatTime, isoOf, shortDayLabel } from './dates';
import { dateInSentence, daysText } from './schedules';
import { atLeast } from './statistics';
import { capitalize, DASH, formatDuration, formatPercent } from './values';

/** A name and what is said of it: a row, a mode with its settings, or a step. */
export interface Labelled {
  label: string;
  value: string | null;
}

export const joined = (parts: (string | null)[]): string | null => parts.filter((part) => part !== null).join(', ') || null;

/** The word of a code; an unknown one is its number, and one that is not known null. */
function wordOf(words: Readonly<Record<number, MessageKey>>, code: number | null, t: Translate): string | null {
  if (code === null) {
    return null;
  }
  const key = words[code];
  return key ? t(key) : t('format.code', { code });
}

/** Whether a time is of the day of `now`, both in Unix seconds, and the words of both. */
function moment(at: number, now: number, t: Translate, language: string): { today: boolean; words: string } {
  const [day, today, yesterday] = [shortDayLabel(isoOf(at), new Date(now * 1000), t, language), t('format.today'), t('format.yesterday')];
  const time = formatTime(at);
  return day === today
    ? { today: true, words: time }
    : { today: false, words: t('details.headline', { day: day === yesterday ? t('statistics.yesterday') : day, time }) };
}

/** `at 18:47` today, else `yesterday, 18:47`. */
function atMoment(at: number, now: number, t: Translate, language: string): string {
  const { today, words } = moment(at, now, t, language);
  return today ? t('wet_dry.at', { time: words }) : words;
}

const PHASES = {
  docked: 'header.dock_state.docked',
  cleaning: 'wet_dry.phase.cleaning',
  off_dock: 'wet_dry.phase.off_dock',
  self_cleaning: 'wet_dry.phase.self_cleaning',
  self_clean_paused: 'wet_dry.phase.self_clean_paused',
  drying: 'header.dock_state.drying',
  scheduled: 'wet_dry.phase.scheduled',
  handheld: 'wet_dry.phase.handheld',
  combo: 'wet_dry.phase.combo',
} as const satisfies Record<string, MessageKey>;

/**
 * The state of the vacuum for the pill. While it is not that of now, only that there is no
 * connection, and null after another gap: then `seenLine` stands alone. Null too until it
 * told one. Off the dock in an open clean, that clean is paused.
 */
export function phaseLabel({ connection, fresh, phase, code, session }: WetDryState, t: Translate): string | null {
  if (!fresh) {
    return connection === 'offline' ? t('wet_dry.phase.offline') : null;
  }
  if (phase === 'off_dock' && session?.kind === 'clean') {
    return t('wet_dry.pause');
  }
  if (phase !== 'unknown') {
    return phase && t(PHASES[phase]);
  }
  return code === null ? t('wet_dry.phase.unknown') : t('wet_dry.phase.unknown_code', { code });
}

/** When the vacuum was seen last, while its state is not that of now; null while it is. */
export function seenLine(state: WetDryState, now: number, t: Translate, language: string): string | null {
  const { fresh, phase, last_seen: seen } = state;
  if (fresh && phase !== null) {
    return null;
  }
  if (seen === null) {
    return t('wet_dry.waiting');
  }
  const { today, words } = moment(seen, now, t, language);
  const line = t(today ? 'wet_dry.seen_at' : 'wet_dry.seen', { time: words });
  return phase === 'cleaning' || phase === 'off_dock' ? `${line}, ${t('wet_dry.was_off_dock')}` : line;
}

const AUTO = 1;
const SPONGE = 3;
const MODES: Readonly<Record<number, MessageKey>> = {
  [AUTO]: 'wet_dry.mode.auto',
  2: 'wet_dry.mode.max',
  [SPONGE]: 'wet_dry.mode.sponge',
  4: 'wet_dry.mode.eco',
  5: 'wet_dry.mode.hot_water',
  6: 'wet_dry.mode.steam',
};

export function modeName(mode: number | null, t: Translate): string | null {
  if (mode === null) {
    return null;
  }
  const key = MODES[mode];
  return key ? t(key) : t('wet_dry.mode.unknown', { code: mode });
}

export function suctionText(code: number | null, model: WetDryModel, t: Translate): string | null {
  const lowest = model.eco_suction ? 'wet_dry.suction.eco' : 'suction.gentle';
  return wordOf({ 2: lowest, 3: 'wet_dry.suction.standard', 4: 'suction.3' }, code, t);
}

const WATER: Readonly<Record<number, MessageKey>> = {
  1: 'water.0', 2: 'water_range.2', 3: 'water_range.4', 4: 'water_range.6',
};

export const waterText = (code: number | null, t: Translate): string | null => wordOf(WATER, code, t);

/** Whether the mode has a suction and a water that nobody can choose; not of one that this card does not know. */
export const isFixedMode = (mode: number | null): boolean => mode !== null && mode in MODES && mode !== AUTO && mode !== SPONGE;

/** The suction and the water in words, each only where it can be chosen: on this model, in this mode. */
export function chosenIn({ mode, suction, water }: WetDryMode, model: WetDryModel, t: Translate): { suction: string | null; water: string | null } {
  const chosen = model.adjustable && (mode === AUTO || mode === SPONGE);
  return {
    suction: chosen ? suctionText(suction, model, t) : null,
    water: chosen && mode === AUTO ? waterText(water, t) : null,
  };
}

/**
 * The mode of cleaning with its suction and water. A model on which they cannot be chosen
 * says nothing of them, nor does an unknown mode, of which nobody knows whether they are fixed.
 */
export function modeLine(set: WetDryMode | null, model: WetDryModel, t: Translate): Labelled | null {
  const label = set && modeName(set.mode, t);
  if (!set || label === null) {
    return null;
  }
  if (model.adjustable && isFixedMode(set.mode)) {
    return { label, value: t('wet_dry.fixed_settings') };
  }
  const { suction, water } = chosenIn(set, model, t);
  return {
    label,
    value: joined([suction && t('detail.suction', { value: suction }), water && t('detail.water', { value: water })]),
  };
}

const TEMPERATURES: Readonly<Record<number, MessageKey>> = {
  1: 'wet_dry.temperature.cold', 2: 'wet_dry.temperature.warm', 3: 'wet_dry.temperature.hot', 4: 'wet_dry.temperature.steam',
};
const INTENSITIES: Readonly<Record<number, MessageKey>> = {
  1: 'wet_dry.intensity.standard', 2: 'wet_dry.intensity.deep', 3: 'wet_dry.intensity.smart',
};

/** The water and the intensity of a self-clean; an unknown code says of what it is. */
function selfCleanSettings(
  { temperature, intensity }: Pick<WetDryProgram, 'temperature' | 'intensity'>,
  t: Translate,
): (string | null)[] {
  const water = wordOf(TEMPERATURES, temperature, t);
  const depth = wordOf(INTENSITIES, intensity, t);
  return [
    water && (temperature! in TEMPERATURES ? water : t('detail.water', { value: water })),
    depth && (intensity! in INTENSITIES ? depth : t('wet_dry.intensity.other', { value: depth })),
  ];
}

/** `fast`, or how long a drying of so many minutes takes. */
function dryingShort({ kind, minutes }: DryingName, t: Translate): string {
  // The hours alone from two on: the vacuum calls its drying of an hour "60 min".
  return kind !== 'minutes' ? t(`wet_dry.drying.${kind}`) : minutes === 60 ? t('format.minutes', { minutes }) : formatDuration(minutes! * 60, t);
}

const dryingNamed = (drying: DryingName, t: Translate): string => t('wet_dry.drying_named', { name: dryingShort(drying, t) });

/** The stored settings of the dock in one line, without what is not known. */
export function programLine(program: WetDryProgram | null, t: Translate): string | null {
  return program && joined([...selfCleanSettings(program, t), program.drying && dryingNamed(program.drying, t)]);
}

const TEMPERATURE_CHOICES: Readonly<Record<number, MessageKey>> = {
  1: 'wet_dry.choice.cold', 2: 'wet_dry.choice.warm', 3: 'wet_dry.choice.hot', 4: 'wet_dry.choice.steam',
};
const INTENSITY_CHOICES: Readonly<Record<number, MessageKey>> = {
  1: 'wet_dry.choice.standard', 2: 'wet_dry.choice.deep', 3: 'wet_dry.choice.smart',
};

/** What a setting of the dock program is called over its choices. */
export const programSetting = (setting: WetDrySetting, t: Translate): string =>
  t(setting === 'drying' ? 'wet_dry.drying' : `wet_dry.setting.${setting}`);

/** A value of a setting of the dock program as a choice, whose name stands over it. */
export const programChoice = (setting: WetDrySetting, value: number | DryingName, t: Translate): string =>
  capitalize(
    typeof value === 'object'
      ? dryingShort(value, t)
      : wordOf(setting === 'temperature' ? TEMPERATURE_CHOICES : INTENSITY_CHOICES, value, t)!,
  );

/** The suction or the water of the cleaning mode. */
export type CleaningSetting = WetDryCleaning['editable'][number];

/** What the suction or the water is called. */
export const cleaningSetting = (setting: CleaningSetting, t: Translate): string =>
  t(setting === 'suction' ? 'settings.fan' : 'settings.water');

const LOW_WATER = 2;

/** A value of the suction or the water as a row and a choice have it, in the words of a clean; a dash for one that is not known. */
export const cleaningChoice = (setting: CleaningSetting, value: number | null, model: WetDryModel, t: Translate): string =>
  capitalize((setting === 'suction' ? suctionText(value, model, t) : waterText(value, t)) ?? DASH);

/** The settings of the cleaning mode that have a row, each with its value; `fixed` for the water of Sponge, which is always low. */
export function cleaningRows({ mode, suction, water }: WetDryCleaning): { setting: CleaningSetting; value: number | null; choices: number[]; fixed: boolean }[] {
  return [
    { setting: 'suction', ...suction, fixed: false },
    ...(water
      ? [{ setting: 'water' as const, ...water, fixed: false }]
      : mode === SPONGE
        ? [{ setting: 'water' as const, value: LOW_WATER, choices: [], fixed: true }]
        : []),
  ];
}

/** What a setting of what the vacuum does by itself is called. */
export const settingName = (key: WetDrySettingKey, t: Translate): string =>
  t(key === 'volume' ? 'device.volume' : `wet_dry.setting.${key}`);

const ON_OFF: Readonly<Record<number, MessageKey>> = { 0: 'device.off', 1: 'device.on' };
const SETTING_CHOICES: Partial<Record<WetDrySettingKey, Readonly<Record<number, MessageKey>>>> = {
  solution: { 0: 'wet_dry.solution.off', 1: 'wet_dry.solution.low', 2: 'wet_dry.solution.standard', 3: 'wet_dry.solution.high' },
  wheel_assist: { 1: 'wet_dry.wheels.light', 2: 'wet_dry.wheels.medium', 3: 'wet_dry.wheels.strong' },
};
/** The light of the models with a choice between on and off. */
const LIGHT_CHOICES: Readonly<Record<number, MessageKey>> = { 0: 'device.off', 1: 'wet_dry.light.when_needed', 2: 'wet_dry.light.always' };

const clock = (minutes: number): string => [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':');
/** The hours as the form of a period has them, `22:00-07:00`. */
export const hoursOf = ({ from, to }: WetDryPeriod): string => `${clock(from)}-${clock(to)}`;
/** The hours of such a text, on or off. */
export function periodOf(on: boolean, hours: string): WetDryPeriod {
  const [from, to] = hours.split('-').map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
  return { on, from, to };
}

/** A value of a setting as its row and a choice have it; one outside the choices is its code. */
export function settingChoice({ key, choices }: Pick<WetDrySettingRow, 'key' | 'choices'>, value: number | WetDryPeriod, t: Translate): string {
  if (typeof value === 'object') {
    return value.on ? hoursOf(value).replace('-', '–') : t('device.off');
  }
  if (key === 'volume') {
    return formatPercent(value);
  }
  return wordOf(key === 'dirt_light' && choices?.includes(2) ? LIGHT_CHOICES : (SETTING_CHOICES[key] ?? ON_OFF), value, t)!;
}

/** How the last drying ended. */
export function dryLabel(dry: LastDrying | null, now: number, t: Translate, language: string): Labelled | null {
  switch (dry?.kind) {
    case 'dried':
      return { label: t('wet_dry.dried'), value: atMoment(dry.at, now, t, language) };
    case 'last_complete':
      return { label: t('wet_dry.last_drying'), value: t('wet_dry.complete_at', { time: moment(dry.at, now, t, language).words }) };
    case 'stopped':
      return {
        label: t('wet_dry.drying_stopped'),
        value: dry.percent === null ? atMoment(dry.at, now, t, language) : t('wet_dry.at_percent', { percent: formatPercent(dry.percent) }),
      };
    case 'until':
      return { label: t('wet_dry.drying_until'), value: moment(dry.at, now, t, language).words };
    default:
      return null;
  }
}

/** That the last clean had no self-clean, or that nobody knows whether it had one; null until it may be said. */
export function selfCleanLabel(missing: MissingSelfClean | null, now: number, t: Translate): string | null {
  if (missing?.kind === 'unseen') {
    return t('wet_dry.self_clean_unseen');
  }
  return missing && now >= missing.from ? t('wet_dry.no_self_clean') : null;
}

/** A sentence of when the schedule of the app may start the dock; null for one that is off or not known. */
function scheduleSentence(
  key: 'wet_dry.schedule_line' | 'wet_dry.schedule_setting',
  schedule: WetDrySchedule | null,
  t: Translate,
  language: string,
): string | null {
  if (!schedule?.on) {
    return null;
  }
  const { time, days, date } = schedule;
  const when =
    date !== null
      ? t('wet_dry.schedule_once', { date: dateInSentence(date, language) })
      : days!.length === 7
        ? t('wet_dry.schedule_every_day')
        : daysText(days!, t);
  // Polish days are lower case inside a sentence.
  return t(key, { time: time!, days: localeFor(language) === 'pl' ? when.toLowerCase() : when });
}

/** The schedule of the app as its row says it. */
export const scheduleLine = (schedule: WetDrySchedule | null, t: Translate, language: string): string | null =>
  scheduleSentence('wet_dry.schedule_line', schedule, t, language);

/** What the setting of the self-clean when docked has to say of the schedule: nothing of one that is off. */
export const scheduleNote = (schedule: WetDrySchedule | null, t: Translate, language: string): string | null =>
  schedule === null ? t('wet_dry.schedule_stays') : scheduleSentence('wet_dry.schedule_setting', schedule, t, language);

/** The day of a time in Home Assistant's zone, or in the browser's where that is not known. */
function dayIn(zone: string | null, at: number): string {
  const date = new Date(at * 1000);
  return wallTime(zone, date)?.date ?? date.toDateString();
}

/** That the schedule may still start the dock after the last clean; null from its time on. The time is as written in it. */
export function dockMayStart({ self_clean: missing, schedule }: WetDryState, now: number, zone: string | null, t: Translate): string | null {
  const planned = missing?.planned ?? null;
  if (planned === null || now >= planned || !schedule?.on) {
    return null;
  }
  const tomorrow = dayIn(zone, planned) !== dayIn(zone, now);
  return t(tomorrow ? 'wet_dry.schedule_waits_tomorrow' : 'wet_dry.schedule_waits', { time: schedule.time! });
}

/** The time worked of the session that goes on: it counts on only while the vacuum works. */
export function workedSeconds({ session, phase, last_seen: seen }: WetDryState, now: number): number | null {
  if (!session || session.seconds === null) {
    return null;
  }
  const works = phase === 'cleaning' || phase === 'self_cleaning' || phase === 'drying';
  return session.seconds + (works && seen !== null ? Math.max(0, now - seen) : 0);
}

/** Whether only a part of a session was seen, so that it took at least its time. */
const isPartial = (session: Pick<WetDrySession, 'start_unknown' | 'end_unknown'>): boolean => session.start_unknown || session.end_unknown;

/** How long something took or goes on, at least a minute: also what has just begun. */
const lasted = (seconds: number, t: Translate): string => formatDuration(Math.max(60, seconds), t);

/** The whole minutes that surely passed; null for none of them. */
const surely = (seconds: number, t: Translate): string | null =>
  seconds < 60 ? null : formatDuration(Math.floor(seconds / 60) * 60, t);

/**
 * How long a session took, `seconds` of it: "at least" where its start or end was not seen,
 * and null where that is less than a minute or nothing is known.
 */
export function timeText(session: Pick<WetDrySession, 'start_unknown' | 'end_unknown'>, seconds: number | null, t: Translate): string | null {
  if (seconds === null) {
    return null;
  }
  if (!isPartial(session)) {
    return lasted(seconds, t);
  }
  const value = surely(seconds, t);
  return value && atLeast(value, true, t);
}

/** The same of what goes on, `seconds` of it by the last answer: that many at least. */
export function openTime(seconds: number | null, t: Translate): string | null {
  const value = seconds === null ? null : surely(seconds, t);
  return value && t('wet_dry.so_far_at_least', { time: value });
}

/** The minutes that the drying still takes: those it told, less what passed since, at least 1. */
function minutesLeft({ minutes_left: left, at }: WetDryRun, now: number): number | null {
  return left === null ? null : Math.max(1, left - (at === null ? 0 : Math.max(0, Math.floor((now - at) / 60))));
}

/** How long the run goes on. */
function soFar(state: WetDryState, kind: WetDryRun['kind'], now: number, t: Translate): string | null {
  const { session } = state;
  const seconds = session?.kind === kind ? workedSeconds(state, now) : null;
  if (!session || seconds === null) {
    return null;
  }
  const time = session.start_unknown ? surely(seconds, t) : lasted(seconds, t);
  return time && t(session.start_unknown ? 'wet_dry.so_far_at_least' : 'wet_dry.so_far', { time });
}

/** The self-clean or the drying that goes on, and how far it is. */
export function runLabel(state: WetDryState, now: number, t: Translate): Labelled | null {
  const { run } = state;
  if (!run) {
    return null;
  }
  const percent = run.percent === null ? null : formatPercent(run.percent);
  if (run.kind === 'self_clean') {
    const rest = state.phase === 'self_clean_paused' ? t('wet_dry.paused') : soFar(state, run.kind, now, t);
    return { label: t('wet_dry.self_clean'), value: joined([percent, rest]) };
  }
  const { drying } = run;
  const minutes = minutesLeft(run, now);
  const left =
    minutes === null ? null : t(run.estimate ? 'wet_dry.left_about' : 'wet_dry.left', { time: formatDuration(minutes * 60, t) });
  return {
    label:
      drying === null
        ? t('wet_dry.drying')
        : drying.kind === 'minutes'
          ? `${t('wet_dry.drying')}, ${dryingShort(drying, t)}`
          : capitalize(dryingNamed(drying, t)),
    value: joined([percent, left]) ?? soFar(state, run.kind, now, t),
  };
}

/** A session of the state, or one of the record, which tells more of it. */
export type WetDryStep = WetDrySession & {
  /** Of a self-clean: it ended before its end. */
  stopped?: boolean;
  /** Of a clean: its settings are only the last ones. */
  changed?: boolean;
};

/** What a step is called; how it ended is said only where it is known. */
function stepName({ kind, complete, percent, stopped: cut }: WetDryStep, t: Translate): string {
  if (kind !== 'drying') {
    return t(kind === 'clean' ? 'region.clean' : cut ? 'wet_dry.self_clean_stopped' : 'wet_dry.self_clean');
  }
  if (complete === null) {
    return t('wet_dry.drying');
  }
  if (complete) {
    return t('wet_dry.drying_complete');
  }
  const stopped = t('wet_dry.drying_stopped');
  return percent === null ? stopped : `${stopped} ${t('wet_dry.at_percent', { percent: formatPercent(percent) })}`;
}

/** The mode of a clean; null where it was changed meanwhile, as only the last one is told. */
export const modeOfAll = ({ mode, changed }: WetDryStep, t: Translate): string | null => (changed ? null : modeName(mode, t));

/** A clean, a self-clean or a drying of a clean, with its time and what it was set to; one that goes on took so long at least. */
export function stepLabel(session: WetDryStep, t: Translate): Labelled {
  const set =
    session.kind === 'clean'
      ? [modeOfAll(session, t)]
      : session.kind === 'self_clean'
        ? selfCleanSettings(session, t)
        : [session.drying && dryingShort(session.drying, t)];
  return {
    label: joined([stepName(session, t), session.end === null ? openTime(session.seconds, t) : timeText(session, session.seconds, t)])!,
    value: joined([...set, session.end_unknown ? t('wet_dry.end_unknown') : null]),
  };
}

/** A step of the time line of one clean. */
export interface CleanStep {
  kind: 'lifted' | 'cleaning' | 'pause';
  start: number;
  /** How long it took or goes on; null for the lifting, which is a moment, and where it is not known. */
  seconds: number | null;
  ongoing: boolean;
  /** Only a part of it was seen. */
  startUnknown: boolean;
  endUnknown: boolean;
}

/** Above this, in seconds, the two clocks of a clean disagree; less is what messages take to come. */
const CLOCKS_APART = 60;

/**
 * The steps of a clean, the oldest first: the lifting where it was seen, then the cleaning and
 * the pauses in turn. An open clean goes on in its last step: a pause up to `now`, a cleaning
 * with what of the `worked` time the ones before it left, or by the clock where those took more.
 * A clean that is over ends at its end, so a pause without one is dropped. No step is shorter
 * than nothing. The steps of a clean that is over are timed by the wall clock and its worked
 * time by one that nobody sets: where the two disagree, its cleaning steps have no length.
 */
export function cleanSteps(clean: WetDrySession, now: number, worked: number | null): CleanStep[] {
  const open = clean.end === null;
  const step = (kind: CleanStep['kind'], start: number, seconds: number | null, ongoing = false): CleanStep => ({
    kind, start, seconds, ongoing, startUnknown: false, endUnknown: false,
  });
  const steps: CleanStep[] = [];
  let from = clean.start;
  let cleaned = 0;
  let paused = false;
  for (const { start, end } of clean.pauses) {
    if (end === null && !open) {
      break;
    }
    const cleaning = Math.max(0, start - from);
    steps.push(step('cleaning', from, cleaning), step('pause', start, Math.max(0, (end ?? now) - start), end === null));
    cleaned += cleaning;
    if (end === null) {
      paused = true;
      break;
    }
    from = end;
  }
  if (!paused) {
    const left = worked === null || worked >= cleaned ? worked && worked - cleaned : Math.max(0, now - from);
    steps.push(step('cleaning', from, open ? left : Math.max(0, clean.end! - from), open));
  }
  if (!open && clean.seconds !== null) {
    const cleanings = steps.filter((one) => one.kind === 'cleaning');
    const total = cleanings.reduce((sum, one) => sum + one.seconds!, 0);
    if (Math.abs(total - clean.seconds) > CLOCKS_APART) {
      cleanings.forEach((one) => (one.seconds = null));
    }
  }
  steps[0]!.startUnknown = clean.start_unknown;
  steps.at(-1)!.endUnknown = clean.end_unknown;
  return clean.lifted === null ? steps : [step('lifted', clean.lifted, null), ...steps];
}

const STEP_NAMES = { lifted: 'wet_dry.lifted', cleaning: 'wet_dry.phase.cleaning', pause: 'wet_dry.pause' } as const;

/** The length of one step, in seconds below a minute; of a part that was seen, what surely passed. */
function stepTime({ seconds, ongoing, startUnknown, endUnknown }: CleanStep, t: Translate): string | null {
  if (seconds === null) {
    return null;
  }
  if (startUnknown || endUnknown) {
    const value = surely(seconds, t);
    return value && (ongoing ? t('wet_dry.so_far_at_least', { time: value }) : atLeast(value, true, t));
  }
  const value = seconds < 60 ? t('wet_dry.seconds', { seconds }) : formatDuration(seconds, t);
  return ongoing ? t('wet_dry.so_far', { time: value }) : value;
}

/** What a step of a clean is and how long it took. */
export const cleanStepLabel = (step: CleanStep, t: Translate): string =>
  joined([t(STEP_NAMES[step.kind]), stepTime(step, t)])!;

export const lastCleanTitle = ({ gap }: WetDryState, t: Translate): string =>
  t(gap ? 'wet_dry.last_recorded_clean' : 'now.last_clean');

/** The day, the time and the length of a clean: "Today, 18:22, 14 min". */
export function cleanHeadline(clean: WetDrySession, now: number, t: Translate, language: string): string {
  const when = dayAndTime(isoOf(clean.start), new Date(now * 1000), t, language, true);
  return joined([when, timeText(clean, clean.seconds, t)])!;
}

export const thisCleanTitle = ({ start, start_unknown }: WetDrySession, t: Translate): string =>
  start_unknown ? t('tiles.clean') : t('now.this_clean_since', { time: formatTime(start) });

const ERRORS = {
  10000: 'battery_protection',
  10004: 'motor_protection',
  10005: 'motor_protection',
  10007: 'dock_contact',
  10009: 'motor_protection',
  20000: 'dirty_tank_full',
  20001: 'level_sensor',
  20002: 'no_clean_water',
  20003: 'roller_blocked',
  20004: 'overheated',
  20005: 'clogged',
  20006: 'overheated',
  20007: 'battery_temperature',
  20008: 'battery_temperature',
  20009: 'adapter',
  20011: 'squeegee',
  20017: 'battery_low',
  20018: 'battery_low',
} as const;

/** What is wrong and what to do; null without an error, and no advice for an unknown one. */
export function errorText(code: number | null, t: Translate): { title: string; advice: string | null } | null {
  if (code === null || code === 0) {
    return null;
  }
  const name = (ERRORS as Readonly<Record<number, (typeof ERRORS)[keyof typeof ERRORS]>>)[code];
  return name
    ? { title: t(`wet_dry.error.${name}`), advice: t(`wet_dry.advice.${name}`) }
    : { title: t('wet_dry.error.unknown', { code }), advice: null };
}

/** The error as a plain row with its time, for a state that is not that of now. */
export function lastErrorLabel(error: WetDryState['error'], now: number, t: Translate, language: string): Labelled | null {
  const text = error && errorText(error.code, t);
  return text && {
    label: t('wet_dry.last_error'),
    value: joined([text.title, error.at === null ? null : moment(error.at, now, t, language).words]),
  };
}

export const partName = (key: WetDryPart['key'], t: Translate): string => t(key === 'filter' ? 'part.filter' : 'wet_dry.part_brush');

const NOTICES: Readonly<Record<string, MessageKey>> = {
  waiting: 'wet_dry.waiting',
  not_found: 'wet_dry.not_found',
  not_wet_dry: 'wet_dry.not_wet_dry',
};

/** Why there is no vacuum to show, by the code of the refusal or `waiting`; null for any other. */
export function noticeText(code: string, t: Translate): string | null {
  return Object.hasOwn(NOTICES, code) ? t(NOTICES[code]!) : null;
}
