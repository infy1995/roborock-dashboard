// The changes of settings that wait to be sent, in the order of the taps, as
// pure functions: one is on its way at a time, and the next goes once that one is
// answered. `useControls` (data/controls.ts) holds the queue, sends what `next`
// gives and tells what was dropped. It lives in memory only and goes with the card.
import type { DeviceSettingsGroup } from './types';

/** The cleaning settings (the Clean section), the settings of the rooms, or a group of those of the vacuum and its dock. */
export type SettingGroup = 'cleaning' | 'rooms' | DeviceSettingsGroup;

export interface Change {
  id: number;
  group: SettingGroup;
  key: string;
  /** The value chosen; for the rooms the settings of each changed one (`roomsOption` of data/room-settings.ts). */
  option: string;
  /** For the rooms: the map and version of its rooms that they are of. */
  map?: string;
  /** For the rooms: the settings each may have as the change goes (`roomText`), those it was built on; others were set elsewhere. */
  built?: ReadonlyMap<number, readonly string[]>;
  /** For the rooms: whether it is the Save of a suggestion (data/room-advice.ts). */
  suggested?: boolean;
  /** The time that goes with the option, where it has one. */
  time?: string;
  vacuum: string;
  /** The connection it was tapped on. */
  epoch: number;
  tappedAt: number;
  /** The cleaning mode shown at the tap; null for a setting of the vacuum or its dock, and while the mode is not known. */
  mode: string | null;
  /**
   * Tapped while another change of the row was on its way or held: the value shown may
   * be from before that one, or of an even earlier one, so it says nothing of this change.
   */
  afterOwn?: boolean;
  /** `held`: the vacuum took it, and the value is not shown yet. */
  stage: 'waiting' | 'sending' | 'held';
}

/** Why a change that was not sent goes; `paused` is the user's own stop of the clean. */
export type DropReason =
  | 'too_old'
  | 'not_offered'
  | 'mode_changed'
  | 'settings_changed'
  | 'disconnected'
  | 'other_vacuum'
  | 'paused'
  | 'blocked';

export interface Dropped {
  change: Change;
  reason: DropReason;
}

/** What a change is judged by as it would go. */
export interface QueueMoment {
  now: number;
  vacuum: string;
  epoch: number;
  mode: string | null;
  offered(change: Change): boolean;
  /** Whether the vacuum takes no change of that group, or of that row, now. */
  blocked(change: Change): boolean;
  /** Whether the row shows the value of the change already. */
  shows(change: Change): boolean;
  /** Whether what the change was built on was changed elsewhere, which it would undo. */
  changed(change: Change): boolean;
}

type Queue = readonly Change[];

/** The longest a change waits from its tap: later the user may have forgotten it. */
export const MAX_AGE_MS = 60_000;

/** The row of a change: a newer one of the same row takes its place. */
export const rowKey = (one: Pick<Change, 'group' | 'key'>): string => `${one.group}.${one.key}`;

/** Whether two values are the same, with the time that goes with them. */
export const sameValue = (one: Pick<Change, 'option' | 'time'>, other: Pick<Change, 'option' | 'time'>): boolean =>
  one.option === other.option && one.time === other.time;

/** Adds a change; one of its row that still waits is replaced in its place. */
export function add(queue: Queue, change: Change): Queue {
  const at = queue.findIndex((one) => one.stage === 'waiting' && rowKey(one) === rowKey(change));
  return at < 0 ? [...queue, change] : queue.map((one, index) => (index === at ? change : one));
}

/**
 * Whether the row will be at this option anyway once what is out is done: by the
 * change of the row on its way, else the one held, else the value shown.
 */
export function settled(queue: Queue, change: Change, shown: Pick<Change, 'option' | 'time'> | null): boolean {
  const row = queue.filter((one) => rowKey(one) === rowKey(change));
  const will = row.find((one) => one.stage === 'sending') ?? row.find((one) => one.stage === 'held') ?? shown;
  return will !== null && sameValue(will, change);
}

/** Takes away the change of this row that still waits. */
export const withoutWaiting = (queue: Queue, row: string): Queue =>
  queue.filter((one) => one.stage !== 'waiting' || rowKey(one) !== row);

/** Whether something else set the row to what the change asks for (another option that took it along, the app): nothing is left to do. */
const isDone = (change: Change, at: QueueMoment): boolean =>
  change.vacuum === at.vacuum && change.epoch === at.epoch && !change.afterOwn && at.shows(change);

/** Why a change may not go now, if anything. */
function reasonAgainst(change: Change, at: QueueMoment): DropReason | null {
  if (change.vacuum !== at.vacuum) {
    return 'other_vacuum';
  }
  if (change.epoch !== at.epoch) {
    return 'disconnected';
  }
  if (at.now - change.tappedAt > MAX_AGE_MS) {
    return 'too_old';
  }
  if (at.blocked(change)) {
    return 'blocked';
  }
  // A mode not known at the tap is no other mode: whether it offers the option decides.
  const ofMode = change.group === 'rooms' || (change.group === 'cleaning' && change.key !== 'mode');
  if (ofMode && change.mode !== null && change.mode !== at.mode) {
    return 'mode_changed';
  }
  if (!at.offered(change)) {
    return 'not_offered';
  }
  return at.changed(change) ? 'settings_changed' : null;
}

/**
 * The change to send now, marked as on its way in `queue`; null while one is out
 * or none is left. Those before it whose value is there already are `done`, and those
 * that may not go any more are dropped; those after it are judged when it is their turn.
 */
export function next(queue: Queue, at: QueueMoment): { send: Change | null; done: Change[]; dropped: Dropped[]; queue: Queue } {
  const done: Change[] = [];
  const dropped: Dropped[] = [];
  if (queue.some((one) => one.stage === 'sending')) {
    return { send: null, done, dropped, queue };
  }
  for (const change of queue) {
    if (change.stage !== 'waiting') {
      continue;
    }
    if (isDone(change, at)) {
      done.push(change);
      continue;
    }
    const reason = reasonAgainst(change, at);
    if (reason !== null) {
      dropped.push({ change, reason });
      continue;
    }
    const send: Change = { ...change, stage: 'sending' };
    const gone = new Set([...done, ...dropped.map((one) => one.change)].map(({ id }) => id));
    return {
      send,
      done,
      dropped,
      // What its row was held at is over: the new value is the one to wait for.
      queue: queue
        .filter((one) => !gone.has(one.id) && !(one.stage === 'held' && rowKey(one) === rowKey(send)))
        .map((one) => (one.id === send.id ? send : one)),
    };
  }
  return { send: null, done, dropped, queue: queue.filter((one) => one.stage !== 'waiting') };
}

/** The change on its way was answered: taken, it is held until its value shows; else it goes. */
export function answered(queue: Queue, id: number, ok: boolean): Queue {
  return ok
    ? queue.map((one) => (one.id === id ? { ...one, stage: 'held' as const } : one))
    : queue.filter((one) => one.id !== id);
}

/** Drops what was not sent, of one group or of both; what is on its way or held stays. */
export function dropUnsent(queue: Queue, reason: DropReason, group?: SettingGroup): { queue: Queue; dropped: Dropped[] } {
  const goes = (one: Change) => one.stage === 'waiting' && (group === undefined || one.group === group);
  return {
    queue: queue.filter((one) => !goes(one)),
    dropped: queue.filter(goes).map((change) => ({ change, reason })),
  };
}

/** Whether the other controls wait for the queue: for what is not answered yet, and for a cleaning setting not shown yet. */
export const holdsOthers = (queue: Queue): boolean =>
  queue.some((one) => one.stage !== 'held' || one.group === 'cleaning');
