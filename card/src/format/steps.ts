// Which steps of a timeline the card shows, and how they group. The robot
// reports far more steps than are worth reading: the rules follow the Roborock
// app, and add the problems it leaves out. Field numbers are those of
// docs/entities.md; a field of event type n has a number starting with n.
import type { TimelineEvent } from '../data/types';
import errorCodes from './error_codes.json';
import { hasMessage } from '../i18n';
import type { IconName } from '../ui/icons';
import { settingsStep } from './settings';

export interface StepGroup {
  /** The big step; null for the small steps before the first one. */
  head: TimelineEvent | null;
  /** The small steps under it, oldest first. */
  steps: TimelineEvent[];
}

/** A mop wash that ended for a reason other than success. */
export function isFailedWash({ type, values }: TimelineEvent): boolean {
  return type === 'mop_wash_end' && values['531'] !== undefined && values['531'] !== 0;
}

/** The states from which the app calls a change to paused a pause. */
const PAUSABLE_STATES = [5, 17, 18, 6, 15, 22, 25, 26, 33, 34, 35, 38, 39];

export type StateStep = 'paused' | 'error' | 'remote_control' | 'tidy_up_mode' | 'low_battery';

/** What a state change worth showing means; null for the others. */
export function stateStep({ type, values }: TimelineEvent): StateStep | null {
  if (type !== 'state_change') {
    return null;
  }
  const from = values['111'];
  switch (values['112']) {
    case 10:
      return PAUSABLE_STATES.includes(from) ? 'paused' : null;
    case 12:
      return 'error';
    case 4:
      return 'remote_control';
    case 39:
      return 'tidy_up_mode';
    case 6:
    case 26:
      // On the way back while cleaning, with the battery (field 1) nearly empty.
      return [5, 17, 18].includes(from) && values['1'] <= 15 ? 'low_battery' : null;
    default:
      return null;
  }
}

/** Low battery, whether the robot reports it as an error or as a state change. */
export function isLowBattery(event: TimelineEvent): boolean {
  const codes: Record<string, string> = errorCodes;
  return (
    stateStep(event) === 'low_battery' ||
    (event.type === 'error' && codes[String(event.values['311'])] === 'low_battery')
  );
}

/** A step that reports a problem. */
export function isWarning(event: TimelineEvent): boolean {
  const state = stateStep(event);
  return (
    event.type === 'error' ||
    isFailedWash(event) ||
    state === 'error' ||
    state === 'low_battery'
  );
}

/** The icon of a step, by its kind: a problem outweighs the type of the step. */
export function stepIcon(event: TimelineEvent): IconName {
  if (isLowBattery(event)) {
    // A specific case of a warning: the battery, in the warning tint (rule 11).
    return 'lowBattery';
  }
  if (isWarning(event)) {
    return 'warning';
  }
  switch (event.type) {
    case 'clean_start':
    case 'segment_clean_start':
      return 'start';
    case 'task_end':
      return 'finish';
    case 'mop_wash_start':
      return 'mopWash';
    case 'dust_collection_start':
      return 'dustEmpty';
    case 'segment_skipped':
      return 'skip';
    default:
      return stateStep(event) === 'paused' ? 'pause' : 'step';
  }
}

function isBig({ type, values }: TimelineEvent): boolean {
  switch (type) {
    case 'clean_start':
      // Whole home, zone or rooms; the robot also sends starts without a kind.
      return [1, 2, 3].includes(values['252']);
    case 'segment_clean_start':
    case 'task_end':
      return true;
    case 'carpet_first':
      return values['7'] === 1;
    case 'supplement_clean_start':
      return values['611'] === 5;
    default:
      return false;
  }
}

function isSmall(event: TimelineEvent): boolean {
  const { type, values } = event;
  switch (type) {
    case 'mop_wash_start':
    case 'dust_collection_start':
    case 'segment_skipped':
    case 'error':
      return true;
    case 'mop_attach':
    case 'mop_detach':
      return values['7'] === 1; // the start of the action
    case 'mop_change_end':
      return values['572'] > 0; // the new kind of mop
    case 'carpet_mop_lift':
      return values['451'] === 1; // onto the carpet; 0 is off it
    case 'carpet_chassis_lift':
      return values['461'] === 1;
    case 'mop_wash_end':
      return isFailedWash(event);
    case 'tidy_up':
      return values['641'] === 2;
    case 'object_move':
      return values['651'] === 2;
    case 'clean_resume':
      return [1, 2, 7, 16].includes(values['131']);
    case 'state_change':
      return stateStep(event) !== null;
    case 'parameter_set':
      // As in the app, a change to the same mode or without a setting is hidden.
      return settingsStep(values) !== null;
    case 'parameter_change':
      return values['221'] === 3 || values['221'] === 4;
    default:
      // A type without a text is one this card does not know: worth showing.
      return type === 'unknown' || !hasMessage(`event.${type}`);
  }
}

/**
 * A change to the error state that an error step already names. As in the app,
 * the error belongs to the change if it came in the second up to it.
 */
function isNamedByError(event: TimelineEvent, events: TimelineEvent[]): boolean {
  return (
    stateStep(event) === 'error' &&
    events.some(
      ({ type, time }) => type === 'error' && time >= event.time - 1 && time <= event.time,
    )
  );
}

/**
 * A clean start with the fields of the clean starts without a kind sent in the
 * same second; its own fields win. The robot sends field 8 (vacuum then mop) in
 * such a separate event, and the Roborock app reads it from there; seen in the
 * app's code only.
 */
function withStartParts(start: TimelineEvent, events: TimelineEvent[]): TimelineEvent {
  // A clean start that is a head always has a kind (field 252).
  if (start.type !== 'clean_start') {
    return start;
  }
  const siblings = events.filter(
    (event) =>
      event !== start &&
      event.type === 'clean_start' &&
      event.time === start.time &&
      event.values['252'] === undefined,
  );
  if (siblings.length === 0) {
    return start;
  }
  const values = Object.assign({}, ...siblings.map((event) => event.values), start.values);
  return { ...start, values };
}

/** The steps worth showing, under their big steps, oldest first. */
export function groupSteps(events: TimelineEvent[]): StepGroup[] {
  const groups: StepGroup[] = [];
  let loweredSuction = false;
  for (const event of events) {
    if (isBig(event)) {
      groups.push({ head: withStartParts(event, events), steps: [] });
    } else if (isSmall(event) && !isNamedByError(event, events)) {
      // The robot repeats that it lowered the suction; once is enough.
      if (event.type === 'parameter_change' && event.values['221'] === 4) {
        if (loweredSuction) {
          continue;
        }
        loweredSuction = true;
      }
      if (groups.length === 0) {
        groups.push({ head: null, steps: [] });
      }
      groups[groups.length - 1].steps.push(event);
    }
  }
  return groups;
}
