// The texts of rooms, errors and timeline steps. A code without a text is shown
// as its number.
import { isDrivenByHand, isPatrol } from '../data/facts';
import type { DockTask, LivePayload, TimelineEvent } from '../data/types';
import { hasMessage, type MessageKey, type Translate } from '../i18n';
// The names of python-roborock's `RoborockErrorCode`, keyed by code.
import errorCodes from './error_codes.json';
import {
  settingsStep,
  type ModeValues,
  type SettingsFlow,
  type SettingsStep,
} from './settings';
import { startView, type StartView } from './starts';
import { isFailedWash, stateStep } from './steps';
import { capitalize, DASH } from './values';

const ERROR_NAMES: Record<string, string> = errorCodes;

/** The name of a room, or its number if the map has no name for it. */
export function roomName(
  id: number | null,
  rooms: Record<string, string>,
  t: Translate,
): string | null {
  if (id === null) {
    return null;
  }
  return rooms[String(id)] || t('format.room', { id });
}

/** In a zone clean the robot reports each zone as a segment with an id from here up. */
const FIRST_AREA_ID = 41;

/** Whether a segment is an area of a zone clean; `rooms` are the names of the map. */
export function isArea(id: number, rooms: Record<string, string>): boolean {
  return id >= FIRST_AREA_ID && !rooms[String(id)];
}

/** The steps of a timeline that name the room or area they are about. */
const SEGMENT_STEPS = ['segment_enter', 'segment_clean_start', 'segment_clean_end', 'segment_skipped'];

/**
 * The ids of the areas added during a clean: the robot reports each like a
 * room, between the start (field 611 of 1) and the end of a supplement clean.
 * An id that is a room of the map, or that steps outside such a span use too,
 * is none.
 */
export function addedAreas(events: TimelineEvent[], rooms: Record<string, string>): Set<number> {
  const inside = new Set<number>();
  const outside = new Set<number>();
  let adding = false;
  for (const { type, values } of events) {
    if (type === 'supplement_clean_start') {
      adding = values['611'] === 1;
    } else if (type === 'supplement_clean_end') {
      adding = false;
    } else if (SEGMENT_STEPS.includes(type) && values['2'] !== undefined) {
      (adding ? inside : outside).add(values['2']);
    }
  }
  return new Set([...inside].filter((id) => !outside.has(id) && !rooms[String(id)]));
}

/**
 * The room names of the map, completed for a clean with the areas of a zone
 * clean, worded as the Roborock app words them (numbered if there are several),
 * and with the areas added during it.
 */
export function withAreaNames(
  rooms: Record<string, string>,
  events: TimelineEvent[],
  t: Translate,
): Record<string, string> {
  const added = addedAreas(events, rooms);
  const segments = events.map((event) => event.values['2']);
  const areas = new Set(segments.filter((id) => isArea(id, rooms) && !added.has(id)));
  const numbered = areas.size > 1;
  const names = { ...rooms };
  for (const id of areas) {
    names[String(id)] = numbered
      ? t('format.area_numbered', { number: id - FIRST_AREA_ID + 1 })
      : t('format.area');
  }
  for (const id of added) {
    names[String(id)] = t('format.added_area');
  }
  return names;
}

/**
 * What the clean that runs works on now, from the room of its current step: a
 * room, an area added during the clean, or a zone (a zone clean has no room to
 * name), with the name to say (none for a zone); else nothing. The headline of
 * "This clean" and the state pill both say it, so they agree.
 */
export function cleanTarget(
  live: Pick<LivePayload, 'room_id' | 'rooms' | 'events'>,
  t: Translate,
): { kind: 'room' | 'zone' | 'added' | null; room: string | null } {
  const id = live.room_id;
  if (id === null) {
    return { kind: null, room: null };
  }
  if (addedAreas(live.events, live.rooms).has(id)) {
    return { kind: 'added', room: t('format.added_area') };
  }
  if (isArea(id, live.rooms)) {
    return { kind: 'zone', room: null };
  }
  return { kind: 'room', room: roomName(id, live.rooms, t) };
}

/**
 * The dock states of the robot's finer state (the live push) that the state label
 * names, with the key of their words. The two washes read the same.
 */
const DOCK_WORK_WORDS = {
  washing_the_mop: 'header.dock_state.washing_the_mop',
  washing_the_mop_2: 'header.dock_state.washing_the_mop',
  emptying_the_bin: 'header.dock_state.emptying_the_bin',
  docking: 'header.dock_state.docking',
  going_to_wash_the_mop: 'header.dock_state.going_to_wash_the_mop',
  back_to_dock_washing_duster: 'header.dock_state.going_to_wash_the_mop',
  attaching_the_mop: 'header.dock_state.attaching_the_mop',
  detaching_the_mop: 'header.dock_state.detaching_the_mop',
} as const;

/** The words of the dock's own jobs, which the robot's state calls a wash of the mop. */
export const DOCK_TASK_WORDS = {
  clean_tray: 'header.dock_state.clean_tray',
  drain_tank: 'header.dock_state.drain_tank',
} as const satisfies Record<DockTask, MessageKey>;

/** Why the robot goes to its dock; `none`: it tells no reason, or one the card does not know. */
type DockReason = 'wash' | 'attach' | 'detach' | 'empty' | 'charge' | 'change' | 'none';

/** The codes of why the robot goes to its dock (field 512 of a step, `back_type` of the state). */
const DOCK_REASONS: Record<number, DockReason> = {
  1: 'wash',
  2: 'attach',
  3: 'detach',
  4: 'empty',
  5: 'charge',
  6: 'change',
};

/** The words of the way to the dock, by its reason. */
const WAY_WORDS = {
  wash: 'header.dock_state.going_to_wash_the_mop',
  attach: 'header.dock_state.going_to_attach',
  detach: 'header.dock_state.going_to_detach',
  empty: 'header.dock_state.going_to_empty',
  charge: 'header.dock_state.going_to_charge',
  change: 'header.dock_state.going_to_change',
  none: 'header.dock_state.going',
} as const satisfies Record<DockReason, MessageKey>;

/** The steps after which the reason of an earlier way back says nothing. */
const AFTER_THE_WAY_BACK = [
  'clean_resume',
  'mop_wash_start',
  'dust_collection_start',
  'segment_enter',
  'segment_clean_start',
];

/**
 * Why the robot goes to its dock: what the step that sent it back says, which
 * comes at once, unless it went on since; else, also for a code of that step the
 * card does not know, the `back_type` of the state, which comes with a poll of
 * core. `none` where they give no reason; null where the vacuum tells neither of them.
 */
export function dockReason({
  events,
  back_type,
}: Pick<LivePayload, 'events' | 'back_type'>): DockReason | null {
  let code: number | undefined;
  for (const { type, values } of events) {
    if (type === 'return_to_self_clean') {
      code = values['512'];
    } else if (AFTER_THE_WAY_BACK.includes(type)) {
      code = undefined;
    }
  }
  const told = code ?? back_type ?? null;
  return DOCK_REASONS[code ?? 0] ?? DOCK_REASONS[back_type ?? 0] ?? (told === null ? null : 'none');
}

/**
 * What the vacuum is doing in words, for the state pill and the headline of
 * "This clean" alike. On patrol and driven by hand that, for which core has no word
 * of its own. With core's state Docked or Returning and a dock state the
 * card knows, what the dock does ("Washing the mop", or the job of its own that
 * `dock_task` names in place of it; `work`, the tone of cleaning; on the way to the
 * dock why it goes there, which the state calls a wash whatever the reason: "Going to
 * the dock" without one, and "Going to wash the mop" where the vacuum does not tell it); Docked with a clean open, that
 * it is unfinished, and "Charging" for "Docked" while the battery charges; Docked with core's mop drying switch on,
 * "Docked · drying" (by the switch alone, which answers at once); otherwise Home
 * Assistant's words.
 */
export function stateLabel(
  vacuum: string,
  stateText: string,
  live: Pick<LivePayload, 'state' | 'events' | 'back_type' | 'dock_task'> | null,
  { drying, open, charging }: { drying: boolean; open: boolean; charging: boolean },
  t: Translate,
): { text: string; work: boolean } {
  const code = live?.state ?? null;
  if (vacuum !== 'unavailable' && (isPatrol(live) || isDrivenByHand(live))) {
    return { text: t(isPatrol(live) ? 'header.patrol' : 'header.manual_control'), work: true };
  }
  if ((vacuum === 'docked' || vacuum === 'returning') && code !== null && Object.hasOwn(DOCK_WORK_WORDS, code)) {
    const words = DOCK_WORK_WORDS[code as keyof typeof DOCK_WORK_WORDS];
    const task = words === 'header.dock_state.washing_the_mop' && live?.dock_task;
    if (task && Object.hasOwn(DOCK_TASK_WORDS, task)) {
      return { text: t(DOCK_TASK_WORDS[task]), work: true };
    }
    const reason = words === WAY_WORDS.wash ? (dockReason(live!) ?? 'wash') : null;
    // The other state of a way to the wash is that, or emptying the bin.
    const why = code === 'going_to_wash_the_mop' || reason === 'empty' ? reason : null;
    return { text: t(why ? WAY_WORDS[why] : words), work: true };
  }
  if (vacuum === 'docked' && open) {
    return { text: t(`header.dock_state.unfinished${charging ? '_charging' : ''}`), work: false };
  }
  if (vacuum === 'docked' && drying) {
    return { text: t('header.dock_state.drying'), work: false };
  }
  return { text: capitalize(stateText), work: false };
}

/** The codes 100 to 110 of the robot share one text. */
const INTERNAL_ERRORS = { first: 100, last: 110 };

/**
 * The name of an error code. The key of a code is the library's name for it,
 * but some of the library's names are wrong: the English texts follow the
 * Roborock app (compared with the app plugin), not the names; the Polish ones
 * say the same naturally. A code the library lacks has
 * a text of its own under `error_code.<code>`; any other reads "Robot error".
 */
export function errorName(code: number, t: Translate): string {
  const key = `error.${ERROR_NAMES[String(code)]}`;
  if (hasMessage(key)) return t(key);
  const own =
    code >= INTERNAL_ERRORS.first && code <= INTERNAL_ERRORS.last
      ? 'error_code.internal'
      : `error_code.${code}`;
  return hasMessage(own) ? t(own) : t('step.robot_error', { code });
}

/** The error of a clean record; 0 reads as none. */
export function formatError(error: number | null, t: Translate): string {
  return error === null ? DASH : errorName(error, t);
}

/**
 * The name of a start type, clean type or finish reason of a clean. For one
 * that reads `unknown` the robot's code names it, where the card has a text for
 * that code, else the code is added; where the record has one.
 */
export function typeName(
  group: 'start_type' | 'clean_type' | 'finish_reason',
  name: string | null,
  t: Translate,
  code: number | null = null,
): string {
  if (name === null) {
    return DASH;
  }
  if (name === 'unknown' && code !== null) {
    // A code the library lacks may have a text of the card's own.
    const own = `${group}_code.${code}`;
    return hasMessage(own) ? t(own) : t('format.unknown_code', { code });
  }
  const key = `${group}.${name}`;
  if (hasMessage(key)) {
    return t(key);
  }
  // A name newer than the card's texts, in words.
  return capitalize(name.replaceAll('_', ' '));
}

/**
 * The name of the obstacle on a photo, as the Media panel names it; a type
 * newer than the card's texts in words.
 */
export function obstacleName(
  { type, code }: { type: string; code: number | null },
  t: Translate,
): string {
  if (type === 'unknown') {
    return t('obstacle.unknown', { code: code ?? DASH });
  }
  const key = `obstacle.${type}`;
  return hasMessage(key) ? t(key) : capitalize(type.replaceAll('_', ' '));
}

/** The title of a step; `gentle` as in `suctionText`. */
export function eventLabel(
  event: TimelineEvent,
  rooms: Record<string, string>,
  t: Translate,
  gentle = false,
): string {
  const { type, values } = event;
  const room = roomName(values['2'] ?? null, rooms, t);
  switch (type) {
    case 'clean_start': {
      // The kinds of field 252: whole home, zone, rooms.
      const key = `step.clean_start_${values['252']}`;
      if (hasMessage(key)) return t(key);
      break;
    }
    case 'segment_clean_start':
      if (room !== null) return t('step.room_start', { room });
      break;
    case 'segment_clean_end':
      if (room !== null) return t('step.room_end', { room });
      break;
    case 'segment_enter':
      if (room !== null) return t('step.with_room', { label: t(`event.${type}`), room });
      break;
    case 'segment_skipped':
      if (room !== null) return t('step.skipped', { place: room });
      break;
    case 'error':
      if (values['311']) return errorName(values['311'], t);
      break;
    case 'state_change': {
      const state = stateStep(event);
      // The code is in the error step beside it, which then replaces this one.
      if (state === 'error') return t('event.error');
      if (state !== null) return t(`step.${state}`);
      break;
    }
    case 'mop_wash_end':
      if (isFailedWash(event)) {
        const code = values['531'];
        const key = `wash_end_reason.${code}`;
        const reason = hasMessage(key) ? t(key) : t('format.code', { code });
        return t('step.mop_wash_failed', { reason });
      }
      break;
    case 'mop_wash_start': {
      // The dock steps the app titles on their own; any other mode is the plain wash.
      const key = `step.mop_wash_${values['521']}`;
      if (hasMessage(key)) return t(key);
      break;
    }
    case 'parameter_set': {
      const step = settingsStep(values, gentle);
      if (step !== null) return settingsTitle(step, t);
      break;
    }
    case 'parameter_change':
      if (values['221'] === 3) return t('step.pet_deep_clean');
      if (values['221'] === 4) return t('step.quiet_suction');
      break;
  }
  const key = `event.${type}`;
  return type !== 'unknown' && hasMessage(key)
    ? t(key)
    : t('step.unknown', { code: event.raw_type });
}

/**
 * The name of a mop wash mode, or null: the app names only some modes and shows
 * the plain step title for the others (on robots without AI wash plus steam
 * wash), so a bare number would tell the user nothing.
 */
function knownWashMode(code: number, t: Translate): string | null {
  const key = `wash_mode.${code}`;
  return hasMessage(key) ? t(key) : null;
}

/** The text of a value of a field, or its number. */
function valueText(group: string, code: number, t: Translate): string {
  const key = `${group}.${code}`;
  return hasMessage(key) ? t(key) : String(code);
}

/**
 * The suction of a value (the code less 100) in lower case, else its number.
 * 5 is off on a vacuum with the mode Mop, and the gentlest suction on one
 * without it (`gentle`, see `gentleSuction` in data/settings.ts).
 */
export function suctionText(value: number, t: Translate, gentle: boolean): string {
  return gentle && value === 5 ? t('suction.gentle') : valueText('suction', value, t);
}

// A water value from here to `LAST_WATER_VALUE` is a level 1 to 30 of the
// robot's slider: the app shows `value - 20`, with the name of its range.
const FIRST_WATER_VALUE = 21;
const LAST_WATER_VALUE = 50;
const WATER_VALUE_OFFSET = 20;
// The highest level of each range of the slider, slight to extreme.
const WATER_RANGE_ENDS = [3, 7, 12, 17, 22, 27, 30] as const;
const WATER_RANGE_NAMES = [
  'water_range.1',
  'water_range.2',
  'water_range.3',
  'water_range.4',
  'water_range.5',
  'water_range.6',
  'water_range.7',
] as const;

/** Whether a water value is a level of the robot's slider (the code less 200). */
export function isWaterLevel(value: number): boolean {
  return Number.isInteger(value) && value >= FIRST_WATER_VALUE && value <= LAST_WATER_VALUE;
}

/** The step of the slider a water level is (1 to 30). */
export const waterStep = (value: number): number => value - WATER_VALUE_OFFSET;

/**
 * The mop water: a level of the slider by its range name and step ("low, 5", as
 * the setting rows word it too), else the value's name or number.
 */
export function waterText(value: number, t: Translate): string {
  if (!isWaterLevel(value)) {
    return valueText('water', value, t);
  }
  const level = waterStep(value);
  const range = WATER_RANGE_ENDS.findIndex((end) => level <= end);
  return t('format.water_level', { level, name: t(WATER_RANGE_NAMES[range]) });
}

const CLEAN_SETTINGS: readonly [
  string,
  'suction' | 'water' | 'route',
  (code: number, t: Translate, gentle: boolean) => string,
][] = [
  ['3', 'suction', suctionText],
  ['4', 'water', waterText],
  ['5', 'route', (code, t) => valueText('route', code, t)],
];

/** The suction, mop and route of fields 3 to 5, in lower case; those missing are left out. */
function settingsParts(values: Record<string, number | undefined>, t: Translate, gentle: boolean): string[] {
  return CLEAN_SETTINGS.flatMap(([field, name, text]) => {
    const value = values[field];
    return value === undefined ? [] : [t(`detail.${name}`, { value: text(value, t, gentle) })];
  });
}

/** The line under the start of a clean or a room: the mode, then its settings and passes. */
function startDetail(
  { values }: TimelineEvent,
  view: StartView | null,
  t: Translate,
  gentle: boolean,
): string | null {
  if (view === null) return null;
  const parts: string[] = [];
  if (view.flow !== null) parts.push(t(`flow.${view.flow}`));
  if (view.settings) {
    parts.push(...settingsParts(values, t, gentle));
    // A count of 0 is left out, as in the app.
    if (values['6'] > 0) parts.push(t('detail.passes', { value: values['6'] }));
  }
  return parts.length > 0 ? capitalize(parts.join(', ')) : null;
}

/** The title of a settings step the app shows; the voice wording if it was by voice. */
function settingsTitle({ kind, voice }: SettingsStep, t: Translate): string {
  // A room's own mode has one wording.
  if (kind === 'room') return t('step.settings_room');
  return t(voice ? `step.settings_${kind}_voice` : `step.settings_${kind}`);
}

/** The new settings of a settings step and its passes, in lower case. */
function newSettings(step: SettingsStep, t: Translate, gentle: boolean): string[] {
  const { suction, water, route }: Partial<ModeValues> = { ...step.to };
  const parts = settingsParts({ '3': suction, '4': water, '5': route }, t, gentle);
  if (step.count !== null) {
    parts.push(t('detail.passes', { value: step.count }));
  }
  return parts;
}

/** What a settings step changed to: the new flow, settings or count. */
function settingsDetail(step: SettingsStep, t: Translate, gentle: boolean): string | null {
  // Where a step names a flow, it always has one.
  const flow = () => t(`flow.${step.flow as SettingsFlow}`);
  switch (step.kind) {
    case 'mode':
      return [flow(), ...newSettings(step, t, gentle)].join(', ');
    case 'params': {
      // The line is in lower case; the switch text in front of it is
      // capitalised, also when the Polish text has no words of its own. A smart
      // or custom mode is named alone.
      const parts = step.flow === null ? newSettings(step, t, gentle) : [flow()];
      return capitalize(t('detail.switch_to', { settings: parts.join(', ') }));
    }
    case 'count':
      return capitalize(
        t('detail.switch_to', { settings: t('detail.times', { count: String(step.count) }) }),
      );
    case 'room':
      return null;
  }
}

/** The line under a step: the mode of a dock action or the settings of a clean; `gentle` as in `suctionText`. */
export function stepDetail(event: TimelineEvent, t: Translate, gentle = false): string | null {
  const { type, values } = event;
  // The start of a clean holds what was asked for, the start of a room what it got.
  if (type === 'clean_start' || type === 'segment_clean_start') {
    return startDetail(event, startView(event, gentle), t, gentle);
  }
  if (type === 'parameter_set') {
    const step = settingsStep(values, gentle);
    return step === null ? null : settingsDetail(step, t, gentle);
  }
  if (type === 'mop_wash_start' && values['521'] !== undefined) {
    return knownWashMode(values['521'], t);
  }
  if (type === 'dust_collection_start' && values['541'] !== undefined) {
    return valueText('dust_mode', values['541'], t);
  }
  return null;
}
