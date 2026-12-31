// The state of a wet-dry vacuum as the integration gives it (docs/websocket.md). What
// comes is checked value by value: one that is missing, or of a kind that this card does
// not know yet, is not known, and the rest is shown.
import { failed, subscribe, type Handlers } from './client';
import type { Hass, HassConnection } from './hass';
import { useLoadable, type Loadable } from './hooks';

export const SUBSCRIBE_WET_DRY = 'roborock_dashboard/subscribe_wet_dry';
export const WET_DRY_DEVICES = 'roborock_dashboard/wet_dry_devices';

const PHASES = [
  'docked', 'cleaning', 'off_dock', 'self_cleaning', 'self_clean_paused', 'drying', 'scheduled', 'handheld', 'combo', 'unknown',
] as const;
const CONNECTIONS = ['online', 'offline', 'unknown'] as const;
const DRYING_KINDS = ['fast', 'quiet', 'turbo', 'deep', 'minutes'] as const;
const RUN_KINDS = ['self_clean', 'drying'] as const;
const DRY_KINDS = ['dried', 'last_complete', 'stopped', 'until'] as const;
const MISSING_KINDS = ['none', 'unseen'] as const;
const SESSION_KINDS = ['clean', 'self_clean', 'drying'] as const;
const PART_KEYS = ['filter', 'brush'] as const;
/** The actions that have a button; a setting and a part are asked for in another way. */
const BUTTON_ACTIONS = [
  'start_self_clean', 'pause_self_clean', 'resume_self_clean', 'stop_self_clean', 'start_drying', 'stop_drying',
] as const;
/** Why the battery holds a start back. */
const BLOCKS = ['battery', 'battery_vacuum', 'battery_unknown'] as const;
/** The settings of the dock program, in the order that the card shows them. */
export const SETTINGS = ['temperature', 'intensity', 'drying'] as const;
/** What can be chosen in the cleaning mode that is on. */
const CLEANING_SETTINGS = ['suction', 'water'] as const;
/** The settings of what the vacuum does by itself. */
const SETTING_KEYS = [
  'self_clean_docked', 'auto_dry', 'solution', 'wheel_assist', 'dirt_light', 'start_unlocked', 'volume', 'screen_off',
] as const;

/** What the vacuum does; `unknown` goes with the code of the state. */
export type WetDryPhase = (typeof PHASES)[number];
/** How a drying is called; `minutes` only for the kind of that name. */
export interface DryingName {
  kind: (typeof DRYING_KINDS)[number];
  minutes: number | null;
}
export interface WetDryModel {
  /** Without a mode, a program and the settings of its sessions. */
  basic: boolean;
  /** Suction and water can be chosen. */
  adjustable: boolean;
  /** Suction 2 is called "eco", else "gentle". */
  eco_suction: boolean;
  program: boolean;
}
/** The mode of cleaning by its codes; null for what is not known or not to be chosen in it. */
export interface WetDryMode {
  mode: number | null;
  suction: number | null;
  water: number | null;
}
/** The stored settings of the dock, for the next runs. */
export interface WetDryProgram {
  temperature: number | null;
  intensity: number | null;
  drying: DryingName | null;
}
/** A setting of the dock program. */
export type WetDrySetting = (typeof SETTINGS)[number];
/** A button of the dock that fits what it does now. */
export interface WetDryButton {
  action: (typeof BUTTON_ACTIONS)[number];
  blocked: (typeof BLOCKS)[number] | null;
  /** The battery level that the start needs, with `battery`. */
  needs: number | null;
}
/** A suction or a water by its code; null for one that is not known. */
export interface WetDryLevel {
  value: number | null;
  choices: number[];
}
/** The suction and the water of the mode that is on. */
export interface WetDryCleaning {
  mode: number;
  suction: WetDryLevel;
  /** Null in a mode without water. */
  water: WetDryLevel | null;
  editable: (typeof CLEANING_SETTINGS)[number][];
}
export type WetDrySettingKey = (typeof SETTING_KEYS)[number];
/** When the screen turns off, `from` and `to` in minutes after midnight, and whether it does. */
export interface WetDryPeriod {
  on: boolean;
  from: number;
  to: number;
}
export interface WetDrySettingRow {
  key: WetDrySettingKey;
  /** A period for `screen_off`, else a number; null for one that is not known. */
  value: number | WetDryPeriod | null;
  /** Null for `volume` and `screen_off`. */
  choices: number[] | null;
  /** Whether the integration holds a value that it understands. */
  known: boolean;
}
/** What may be asked of the dock and of the vacuum now; the integration judges each request anew. */
export interface WetDryControls {
  buttons: WetDryButton[];
  program: {
    /** In the order of the app; empty for a setting that this model does not have. */
    choices: { temperature: number[]; intensity: number[]; drying: DryingName[] };
    editable: WetDrySetting[];
    /** This user may not change it. */
    locked: boolean;
    /** A change is for the self-clean after the one that runs. */
    next_time: boolean;
  };
  /** Whether the counter of a part may be reset. */
  parts: boolean;
  /** Null where there is nothing to choose, and from an integration that does not say. */
  cleaning: WetDryCleaning | null;
  /** Null from an integration that does not say. */
  settings: {
    rows: WetDrySettingRow[];
    editable: boolean;
    /** This user may not change them. */
    locked: boolean;
  } | null;
}
/** The self-clean or the drying that goes on. */
export interface WetDryRun {
  kind: (typeof RUN_KINDS)[number];
  percent: number | null;
  /** That of the time `at`: `minutesLeft` of format/wet-dry.ts counts on. */
  minutes_left: number | null;
  estimate: boolean;
  at: number | null;
  drying: DryingName | null;
}
/** How the last drying ended. */
export interface LastDrying {
  kind: (typeof DRY_KINDS)[number];
  at: number;
  percent: number | null;
}
/** That the last clean had no self-clean; `none` only from the time `from` on. */
export interface MissingSelfClean {
  kind: (typeof MISSING_KINDS)[number];
  from: number;
  /** When the dock may still start by the schedule of the app. */
  planned: number | null;
}
/** The schedule that the app keeps on the vacuum: with a time and either days or a date while it is on. */
export interface WetDrySchedule {
  on: boolean;
  /** As written in it: `14:00`. */
  time: string | null;
  /** 0 is Sunday. */
  days: number[] | null;
  /** Of one that runs once: `01-02`. */
  date: string | null;
}
export interface WetDryPart {
  key: (typeof PART_KEYS)[number];
  left_hours: number;
  life_hours: number;
  percent: number;
}
/** A time in a clean that the vacuum was off its dock and did not clean; no end while it goes on. */
export interface WetDryPause {
  start: number;
  end: number | null;
}
export interface WetDrySession extends WetDryMode {
  kind: (typeof SESSION_KINDS)[number];
  start: number;
  end: number | null;
  /** The time worked, without the pauses, up to the last message. */
  seconds: number | null;
  start_unknown: boolean;
  end_unknown: boolean;
  temperature: number | null;
  intensity: number | null;
  drying: DryingName | null;
  percent: number | null;
  complete: boolean | null;
  /** When the vacuum left its dock before a clean; null where that was not seen. */
  lifted: number | null;
  /** Those of a clean, the oldest first. */
  pauses: WetDryPause[];
}
/** A clean that is over, with the self-cleans and dryings that belong to it. */
export interface WetDryClean {
  clean: WetDrySession;
  steps: WetDrySession[];
}
export interface WetDryState {
  state: 'ready';
  /** The time at Home Assistant as this was sent; count from it with `serverNow`. */
  now: number;
  /** When it came, by `performance.now()`. */
  received: number;
  model: WetDryModel;
  connection: (typeof CONNECTIONS)[number];
  last_seen: number | null;
  /** Whether `phase` is that of now. */
  fresh: boolean;
  /** Whether there may have been a newer clean than `last`. */
  gap: boolean;
  phase: WetDryPhase | null;
  code: number | null;
  phase_since: number | null;
  battery: { level: number; at: number | null } | null;
  /** `code` is 0 for none. */
  error: { code: number; at: number | null } | null;
  mode: WetDryMode | null;
  program: WetDryProgram | null;
  /** Null for a model without any, and from an integration that has none yet. */
  controls: WetDryControls | null;
  run: WetDryRun | null;
  dry: LastDrying | null;
  self_clean: MissingSelfClean | null;
  /** Null while it is not known, and from an integration that does not tell. */
  schedule: WetDrySchedule | null;
  parts: WetDryPart[];
  session: WetDrySession | null;
  last: WetDryClean | null;
  earlier: WetDryClean[];
}
export type WetDryData = { state: 'waiting' } | WetDryState;

export type Fields = Record<string, unknown>;

const said = new Set<string>();
/** Logs a word that this card does not know, once. */
function logUnknown(field: string, word: string): void {
  if (!said.has(`${field} ${word}`)) {
    said.add(`${field} ${word}`);
    console.debug('roborock-dashboard-card: wet-dry vacuum, unknown %s: %s', field, word);
  }
}

export const fieldsOf = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
export const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/** The items of a list that `of` can read. */
export const listOf = <T>(value: unknown, of: (item: unknown) => T | null): T[] =>
  Array.isArray(value) ? value.map(of).filter((item) => item !== null) : [];

export function wordOf<T extends string>(field: string, value: unknown, known: readonly T[]): T | null {
  const word = known.find((one) => one === value);
  if (word === undefined && typeof value === 'string') {
    logUnknown(field, value);
  }
  return word ?? null;
}

function dryingOf(value: unknown): DryingName | null {
  const fields = fieldsOf(value);
  const kind = wordOf('drying', fields?.kind, DRYING_KINDS);
  const minutes = numberOf(fields?.minutes);
  return kind === null || (kind === 'minutes' && minutes === null) ? null : { kind, minutes };
}

const modeOf = (fields: Fields): WetDryMode => ({
  mode: numberOf(fields.mode),
  suction: numberOf(fields.suction),
  water: numberOf(fields.water),
});

const programOf = (fields: Fields): WetDryProgram => ({
  temperature: numberOf(fields.temperature),
  intensity: numberOf(fields.intensity),
  drying: dryingOf(fields.drying),
});

function buttonOf(value: unknown): WetDryButton | null {
  const fields = fieldsOf(value);
  const action = wordOf('action', fields?.action, BUTTON_ACTIONS);
  const blocked = fields?.blocked ?? null;
  const reason = blocked === null ? null : wordOf('reason', blocked, BLOCKS);
  // One held back for a reason that this card cannot say must not look free.
  return action === null || (blocked !== null && reason === null)
    ? null
    : { action, blocked: reason, needs: numberOf(fields!.needs) };
}

function levelOf(value: unknown): WetDryLevel | null {
  const fields = fieldsOf(value);
  return fields && { value: numberOf(fields.value), choices: listOf(fields.choices, numberOf) };
}

function cleaningOf(fields: Fields): WetDryCleaning | null {
  const mode = numberOf(fields.mode);
  const suction = levelOf(fields.suction);
  return mode === null || suction === null
    ? null
    : {
        mode,
        suction,
        water: levelOf(fields.water),
        editable: listOf(fields.editable, (word) => wordOf('setting', word, CLEANING_SETTINGS)),
      };
}

/** A value in the form of this setting; undefined for anything else. */
function valueOf(key: WetDrySettingKey, value: unknown): WetDrySettingRow['value'] | undefined {
  if (value === null) {
    return null;
  }
  if (key !== 'screen_off') {
    return numberOf(value) ?? undefined;
  }
  const fields = fieldsOf(value);
  const [from, to] = [fields?.from, fields?.to].map(numberOf);
  return typeof fields?.on === 'boolean' && from !== null && to !== null ? { on: fields.on, from, to } : undefined;
}

// A row that cannot be read in full is not shown: nothing could be said of what it changes.
function rowOf(value: unknown): WetDrySettingRow | null {
  const fields = fieldsOf(value);
  const key = wordOf('setting row', fields?.key, SETTING_KEYS);
  if (!fields || key === null) {
    return null;
  }
  const { choices, known } = fields;
  const held = valueOf(key, fields.value);
  if (held === undefined || (choices !== null && !Array.isArray(choices)) || typeof known !== 'boolean') {
    logUnknown('value of setting', key);
    return null;
  }
  return { key, value: held, choices: choices === null ? null : listOf(choices, numberOf), known };
}

const settingsOf = (fields: Fields): WetDryControls['settings'] => ({
  rows: listOf(fields.rows, rowOf),
  editable: fields.editable === true,
  locked: fields.locked !== false,
});

function controlsOf(fields: Fields): WetDryControls {
  const program = fieldsOf(fields.program);
  const choices = fieldsOf(program?.choices);
  return {
    buttons: listOf(fields.buttons, buttonOf),
    program: {
      choices: {
        temperature: listOf(choices?.temperature, numberOf),
        intensity: listOf(choices?.intensity, numberOf),
        drying: listOf(choices?.drying, dryingOf),
      },
      editable: listOf(program?.editable, (word) => wordOf('setting', word, SETTINGS)),
      // Not told: nothing is offered that may be refused.
      locked: program?.locked !== false,
      next_time: program?.next_time === true,
    },
    parts: fields.parts === true,
    cleaning: within(fields.cleaning, cleaningOf),
    settings: within(fields.settings, settingsOf),
  };
}

function runOf(fields: Fields): WetDryRun | null {
  const kind = wordOf('run', fields.kind, RUN_KINDS);
  return kind && {
    kind,
    percent: numberOf(fields.percent),
    minutes_left: numberOf(fields.minutes_left),
    estimate: fields.estimate === true,
    at: numberOf(fields.at),
    drying: dryingOf(fields.drying),
  };
}

function lastDryingOf(fields: Fields): LastDrying | null {
  const kind = wordOf('end of a drying', fields.kind, DRY_KINDS);
  const at = numberOf(fields.at);
  return kind === null || at === null ? null : { kind, at, percent: numberOf(fields.percent) };
}

function missingOf(fields: Fields): MissingSelfClean | null {
  const kind = wordOf('missing self-clean', fields.kind, MISSING_KINDS);
  const from = numberOf(fields.from);
  return kind === null || from === null ? null : { kind, from, planned: numberOf(fields.planned) };
}

/** `02-29`: a day that some year has. */
function dateOf(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d\d-\d\d$/.test(value)) {
    return null;
  }
  // A leap year; a day that is not there is no date, or one of the next month.
  const date = new Date(`2024-${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(5, 10) === value ? value : null;
}

/** Days of the week, each once. */
function daysOf(value: unknown): number[] | null {
  const days = listOf(value, (day) => ([0, 1, 2, 3, 4, 5, 6].includes(day as number) ? (day as number) : null));
  return days.length > 0 && days.length === (value as unknown[]).length && new Set(days).size === days.length ? days : null;
}

/** One that is on without a time or a day that this card can read is not known. */
function scheduleOf(fields: Fields): WetDrySchedule | null {
  if (fields.on === false) {
    return { on: false, time: null, days: null, date: null };
  }
  const { on, time } = fields;
  const date = dateOf(fields.date);
  // One with a date that cannot be read is no weekly one.
  const days = (fields.date ?? null) === null ? daysOf(fields.days) : null;
  return on !== true || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || (date === null && days === null)
    ? null
    : { on: true, time, days, date };
}

function partOf(value: unknown): WetDryPart | null {
  const fields = fieldsOf(value);
  const key = wordOf('part', fields?.key, PART_KEYS);
  const [left, life, percent] = [fields?.left_hours, fields?.life_hours, fields?.percent].map(numberOf);
  return key === null || left === null || life === null || percent === null
    ? null
    : { key, left_hours: left, life_hours: life, percent };
}

function pauseOf(value: unknown): WetDryPause | null {
  const fields = fieldsOf(value);
  const start = numberOf(fields?.start);
  return start === null ? null : { start, end: numberOf(fields!.end) };
}

export function sessionOf(value: unknown): WetDrySession | null {
  const fields = fieldsOf(value);
  const kind = wordOf('session', fields?.kind, SESSION_KINDS);
  const start = numberOf(fields?.start);
  if (!fields || kind === null || start === null) {
    return null;
  }
  return {
    kind,
    start,
    end: numberOf(fields.end),
    seconds: numberOf(fields.seconds),
    start_unknown: fields.start_unknown === true,
    end_unknown: fields.end_unknown === true,
    ...modeOf(fields),
    ...programOf(fields),
    percent: numberOf(fields.percent),
    complete: typeof fields.complete === 'boolean' ? fields.complete : null,
    lifted: numberOf(fields.lifted),
    pauses: listOf(fields.pauses, pauseOf),
  };
}

function cleanOf(value: unknown): WetDryClean | null {
  const fields = fieldsOf(value);
  const clean = sessionOf(fields?.clean);
  return clean?.kind === 'clean' ? { clean, steps: listOf(fields?.steps, sessionOf) } : null;
}

/** What `of` reads of a field that is an object or null. */
export function within<T>(value: unknown, of: (fields: Fields) => T | null): T | null {
  const fields = fieldsOf(value);
  return fields && of(fields);
}

/** A message of the subscription, which came at `received` by `performance.now()`. */
export function parseWetDry(raw: unknown, received: number): WetDryData {
  const fields = fieldsOf(raw);
  if (fields?.state !== 'ready') {
    return { state: 'waiting' };
  }
  const model = fieldsOf(fields.model);
  return {
    state: 'ready',
    now: numberOf(fields.now) ?? Math.floor(Date.now() / 1000),
    received,
    model: {
      basic: model?.basic === true,
      adjustable: model?.adjustable === true,
      eco_suction: model?.eco_suction === true,
      program: model?.program === true,
    },
    connection: wordOf('connection', fields.connection, CONNECTIONS) ?? 'unknown',
    last_seen: numberOf(fields.last_seen),
    fresh: fields.fresh === true,
    gap: fields.gap === true,
    phase: wordOf('phase', fields.phase, PHASES) ?? (typeof fields.phase === 'string' ? 'unknown' : null),
    code: numberOf(fields.code),
    phase_since: numberOf(fields.phase_since),
    battery: within(fields.battery, ({ level, at }) => {
      const known = numberOf(level);
      return known === null ? null : { level: known, at: numberOf(at) };
    }),
    error: within(fields.error, ({ code, at }) => {
      const known = numberOf(code);
      return known === null ? null : { code: known, at: numberOf(at) };
    }),
    mode: within(fields.mode, modeOf),
    program: within(fields.program, programOf),
    controls: within(fields.controls, controlsOf),
    run: within(fields.run, runOf),
    dry: within(fields.dry, lastDryingOf),
    self_clean: within(fields.self_clean, missingOf),
    schedule: within(fields.schedule, scheduleOf),
    parts: listOf(fields.parts, partOf),
    session: sessionOf(fields.session),
    last: cleanOf(fields.last),
    earlier: listOf(fields.earlier, cleanOf),
  };
}

/**
 * The time at Home Assistant now, in Unix seconds: that of the message and what passed
 * since it came. The clock of the browser, which may be wrong, has no part in it.
 */
export function serverNow({ now, received }: Pick<WetDryState, 'now' | 'received'>, at = performance.now()): number {
  return now + Math.max(0, Math.floor((at - received) / 1000));
}

export function subscribeWetDry(connection: HassConnection, deviceId: string, handlers: Handlers<WetDryData>): () => void {
  return subscribe<unknown>(
    connection,
    { type: SUBSCRIBE_WET_DRY, device_id: deviceId },
    { data: (raw) => handlers.data(parseWetDry(raw, performance.now())), error: handlers.error },
  );
}

/** The state of the wet-dry vacuum that is this device of Home Assistant's registry. */
export function useWetDry(hass: Hass, deviceId: string): Loadable<WetDryData> {
  const { connection } = hass;
  return useLoadable<WetDryData>(hass, { device: deviceId }, {
    command: SUBSCRIBE_WET_DRY,
    subject: deviceId,
    detail: 0,
    standing: true,
    start: (handlers) => subscribeWetDry(connection, deviceId, handlers),
  });
}

/** The devices of the wet-dry vacuums that the integration follows; none where it does not answer. */
export function listWetDry(hass: Hass): Promise<string[]> {
  return hass.callWS<unknown>({ type: WET_DRY_DEVICES }).then(
    (answer) => listOf(fieldsOf(answer)?.devices, (id) => (typeof id === 'string' ? id : null)),
    (error: unknown) => {
      failed(WET_DRY_DEVICES, error);
      return [];
    },
  );
}
