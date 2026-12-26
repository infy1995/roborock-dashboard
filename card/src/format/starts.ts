// What the start of a clean or of a room shows under its title: which cleaning
// mode to name and whether its settings follow. Only the decision is here;
// `labels.ts` words it. The rules follow the Roborock app where its code decides
// when a start is smart or custom; the wording is the card's own.
import type { TimelineEvent } from '../data/types';
import type { StepGroup } from './steps';
import {
  field,
  flowOf,
  isCustom,
  isSmart,
  settingsStep,
  type ModeValues,
  type SettingsFlow,
} from './settings';

/** What the card shows under the start of a clean or a room; the texts are in labels.ts. */
export type StartView = {
  /** The cleaning mode named first, or null without one. */
  flow: SettingsFlow | null;
  /** Whether suction, mop, route and passes follow (false for a smart or custom mode). */
  settings: boolean;
};

/** What the start of a clean or a room shows, read from its own fields; null: nothing. `gentle` as in `flowOf`. */
export function startView({ type, values }: TimelineEvent, gentle = false): StartView | null {
  const mode: Partial<ModeValues> = {};
  for (const [key, name] of [
    ['3', 'suction'],
    ['4', 'water'],
    ['5', 'route'],
  ] as const) {
    const value = field(values, key);
    if (value !== undefined) mode[name] = value;
  }
  const empty = Object.keys(mode).length === 0;
  // Only a clean start reads vacuum then mop (field 8); a room start never does.
  const sequence = type === 'clean_start' && field(values, '8') === 1 ? 1 : 0;

  // With field 10 and no setting the app shows nothing under the start; seen in
  // the app's code only.
  if (field(values, '10') !== undefined && empty) return null;
  if (isSmart(mode)) return { flow: 'smart', settings: false };
  if (isCustom(mode)) return { flow: flowOf({ ...mode, sequence }), settings: false };
  // The robot reported no setting: the app would still name a mode, the card
  // names none, except vacuum then mop, which field 8 alone tells (the card's choice).
  if (empty) return { flow: sequence === 1 ? 'vac_then_mop' : null, settings: true };
  return { flow: flowOf({ ...mode, sequence }, gentle), settings: true };
}

/** The settings that the line under a start names; a value is left out where it is not named. */
export type NamedSettings = Partial<Pick<ModeValues, 'suction' | 'water' | 'route'>> & {
  flow: SettingsFlow | null;
  passes?: number;
};

const NAMED = ['suction', 'water', 'route', 'passes'] as const;
const FIELDS = [
  ['suction', '3'],
  ['water', '4'],
  ['route', '5'],
] as const;

/** What the robot told of the settings at a start; null for none. */
function toldAt(event: TimelineEvent, gentle: boolean): NamedSettings | null {
  const view = startView(event, gentle);
  if (view === null) return null;
  const told: NamedSettings = { flow: view.flow };
  if (view.settings) {
    for (const [name, key] of FIELDS) {
      const value = field(event.values, key);
      if (value !== undefined) told[name] = value;
    }
    // A count of 0 is none, as in the app.
    const passes = field(event.values, '6');
    if (passes !== undefined && passes > 0) told.passes = passes;
  }
  return told.flow === null && NAMED.every((name) => told[name] === undefined) ? null : told;
}

/** All that was told, but one pass, which is the usual, unless more were told last (`before`). */
const inFull = ({ passes, ...told }: NamedSettings, before: number): NamedSettings =>
  passes === undefined || (passes === 1 && before <= 1) ? told : { ...told, passes };

/** What a step of changed settings leaves of those known before it. */
function afterChange(held: NamedSettings | null, values: Record<string, number>, gentle: boolean): NamedSettings | null {
  const step = settingsStep(values, gentle);
  // A room's own settings come without values: its next start tells them.
  if (step === null || step.kind === 'room') return held;
  // A mode told alone: what was known of its settings is not of this mode.
  if (step.to === null && step.flow !== null) return { flow: step.flow };
  const { suction, water, route } = step.to ?? {};
  const next: NamedSettings = { ...held, flow: step.flow ?? held?.flow ?? null };
  if (suction !== undefined) next.suction = suction;
  if (water !== undefined) next.water = water;
  if (route !== undefined) next.route = route;
  if (step.count !== null) next.passes = step.count;
  return next;
}

/**
 * What each start of a clean or a room says of its settings: they are said once, then only
 * what differs from those said last, by a start or by a step of changed settings. `inFullAt`
 * says all of its own again (the room in progress, or the one start of a short view). `unknown`: the robot told
 * none at a start after it had told some, which without a word would read as the same; of several in a row
 * the first says it, and `inFullAt` always.
 * `gentle` as in `flowOf`.
 */
export function startSettings(
  groups: readonly StepGroup[],
  inFullAt: TimelineEvent | null | undefined,
  gentle = false,
): Map<TimelineEvent, NamedSettings | 'unknown' | null> {
  const said = new Map<TimelineEvent, NamedSettings | 'unknown' | null>();
  let held: NamedSettings | null = null;
  // Whether anything was told so far, and the last number of passes that was.
  let known = false;
  let passes = 1;
  for (const { head, steps } of groups) {
    if (head && (head.type === 'clean_start' || head.type === 'segment_clean_start')) {
      const told = toldAt(head, gentle);
      if (told === null) {
        said.set(head, held !== null || (known && head === inFullAt) ? 'unknown' : null);
      } else {
        said.set(head, head.type === 'clean_start' || head === inFullAt ? inFull(told, passes) : differing(told, held, passes));
      }
      held = told;
      known ||= told !== null;
      passes = told?.passes ?? passes;
    }
    for (const step of steps) {
      if (step.type === 'parameter_set') {
        held = afterChange(held, step.values, gentle);
        known ||= held !== null;
        passes = held?.passes ?? passes;
      }
    }
  }
  return said;
}

function differing(told: NamedSettings, held: NamedSettings | null, before: number): NamedSettings | null {
  // A smart or custom mode has no settings beside it, and so misses none.
  const alone = told.flow === 'smart' || told.flow === 'custom';
  // One that was said and is not told now cannot be left out as the same.
  if (held === null || (!alone && NAMED.some((name) => held[name] !== undefined && told[name] === undefined))) {
    return inFull(told, before);
  }
  const other: NamedSettings = { flow: told.flow === held.flow ? null : told.flow };
  for (const name of NAMED) {
    if (told[name] !== held[name] && !(name === 'passes' && held.passes === undefined && told.passes === 1 && before <= 1)) {
      other[name] = told[name];
    }
  }
  // The mode says it already.
  if (other.flow === 'vacuum') delete other.water;
  if (other.flow === 'mop') delete other.suction;
  return other.flow === null && NAMED.every((name) => other[name] === undefined) ? null : other;
}
