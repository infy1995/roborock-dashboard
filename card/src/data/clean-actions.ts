// Which actions of a clean that runs the card offers in "This clean"
// (panels/now/tiles.tsx), by what the vacuum does, as the Roborock app offers
// them. What a tap sends is `useControls` (data/controls.ts); the integration
// checks the robot again and refuses what no longer holds.
import type { StationSwitch } from './facts';
import type { LivePayload, TimelineEvent } from './types';

export type CleanActionKind = 'skip' | 'add_area' | 'empty' | 'wash' | 'back';

export interface CleanAction {
  kind: CleanActionKind;
  /** For `empty` and `wash`: the dock does it now, so the button is its Stop. */
  running?: boolean;
}

/** The finer states of a robot on its way to the dock, the ones the integration takes it back from. */
const ON_THE_WAY = new Set(['returning_home', 'docking', 'going_to_wash_the_mop']);
/** The finer states of the dock's work, and the action that stops it where there is one. */
const DOCK_DOING: Record<string, 'empty' | 'wash' | null> = {
  emptying_the_bin: 'empty',
  washing_the_mop: 'wash',
  washing_the_mop_2: 'wash',
  attaching_the_mop: null,
  detaching_the_mop: null,
  back_to_dock_washing_duster: null,
};
/** Finer states of no clean that core may still call cleaning. */
const NOT_A_CLEAN = new Set(['updating', 'mapping', 'remote_control_active', 'manual_mode', 'going_to_target']);
/** The vacuum states with no action. */
const NONE = new Set(['error', 'unavailable', 'unknown', '']);

/**
 * Whether the robot is away from the place it cleans: on its way to the dock,
 * also paused on it, or at the dock's work.
 */
export function awayFromPlace(live: Pick<LivePayload, 'state' | 'returning'>): boolean {
  const state = live.state ?? '';
  return ON_THE_WAY.has(state) || Object.hasOwn(DOCK_DOING, state) || (state === 'paused' && live.returning === true);
}

/**
 * Whether the clean is known to be over although core may still report it open
 * (its status comes with a poll, the state is pushed at once): the card ended it,
 * or the last end of a task in the timeline has no start or resume after it.
 */
export function cleanEnded(events: readonly TimelineEvent[], byCard: boolean): boolean {
  let ended = false;
  for (const { type } of events) {
    if (type === 'task_end') {
      ended = true;
    } else if (type === 'clean_start' || type === 'clean_resume') {
      ended = false;
    }
  }
  return byCard || ended;
}

/**
 * The actions of the clean that runs, in the order they stand: none without an
 * open clean. While the dock works only the Stop of what it does; on the way to
 * the dock only the way back (none while paused on it, where the main button is
 * that); paused elsewhere only emptying and washing. `ended`: see `cleanEnded`.
 */
export function cleanActions(
  vacuum: string,
  live: LivePayload,
  switches: readonly StationSwitch[],
  ended: boolean,
): CleanAction[] {
  const state = live.state ?? '';
  if (live.clean_open !== true || NONE.has(vacuum) || NOT_A_CLEAN.has(state) || state === 'device_offline') {
    return [];
  }
  const on = new Map(switches.map((one) => [one.action, one.on]));
  if (Object.hasOwn(DOCK_DOING, state)) {
    const doing = DOCK_DOING[state];
    return doing && on.get(doing) ? [{ kind: doing, running: true }] : [];
  }
  const paused = vacuum === 'paused';
  if (paused && live.returning) {
    return [];
  }
  if (!paused && ON_THE_WAY.has(state)) {
    return cleanEnded(live.events, ended) ? [] : [{ kind: 'back' }];
  }
  if (!paused && vacuum !== 'cleaning') {
    return [];
  }
  const actions: CleanAction[] = [];
  if (!paused && live.control_features?.skip && live.room_id !== null) {
    actions.push({ kind: 'skip' });
  }
  if (!paused && live.control_features?.add_area && live.map_rooms_version) {
    actions.push({ kind: 'add_area' });
  }
  const mode = live.cleaning?.mode;
  // As the app: no emptying while only mopping, no washing while only vacuuming.
  for (const [kind, without] of [['empty', 'mop'], ['wash', 'vacuum']] as const) {
    const running = on.get(kind);
    if (running !== undefined && (running || mode !== without)) {
      actions.push(running ? { kind, running } : { kind });
    }
  }
  return actions;
}
