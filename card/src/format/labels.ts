// The texts of rooms, errors and timeline steps. A code without a text is shown
// as its number.
import type { TimelineEvent } from '../data/types';
import { hasMessage, type Translate } from '../i18n';
// The names of python-roborock's `RoborockErrorCode`, keyed by code.
import errorCodes from './error_codes.json';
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

/**
 * The room names of the map, completed for a clean with the areas of a zone
 * clean, worded as the Roborock app words them: numbered if there are several.
 */
export function withAreaNames(
  rooms: Record<string, string>,
  events: TimelineEvent[],
  currentRoom: number | null,
  t: Translate,
): Record<string, string> {
  const segments = events.map((event) => event.values['2']);
  const areas = new Set(segments.filter((id) => isArea(id, rooms)));
  const numbered = areas.size > 1;
  // The robot may be in an area before the timeline has a step of it.
  if (currentRoom !== null && isArea(currentRoom, rooms)) {
    areas.add(currentRoom);
  }
  const names = { ...rooms };
  for (const id of areas) {
    names[String(id)] = numbered
      ? t('format.area_numbered', { number: id - FIRST_AREA_ID + 1 })
      : t('format.area');
  }
  return names;
}

export function errorName(code: number, t: Translate): string {
  const key = `error.${ERROR_NAMES[String(code)]}`;
  return hasMessage(key) ? t(key) : t('step.robot_error', { code });
}

/** The error of a clean record; 0 reads as none. */
export function formatError(error: number | null, t: Translate): string {
  return error === null ? DASH : errorName(error, t);
}

/**
 * The name of a start type, clean type or finish reason of a clean. For one
 * that reads `unknown` the robot's code is added, where the record has it.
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
    return t('format.unknown_code', { code });
  }
  const key = `${group}.${name}`;
  if (hasMessage(key)) {
    return t(key);
  }
  // A name newer than the card's texts, in words.
  return capitalize(name.replaceAll('_', ' '));
}

export function eventLabel(
  event: TimelineEvent,
  rooms: Record<string, string>,
  t: Translate,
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
    case 'segment_skipped':
      if (room !== null) return t('step.with_room', { label: t(`event.${type}`), room });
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

/** The text of a value of a field, or its number. */
function valueText(group: string, code: number, t: Translate): string {
  const key = `${group}.${code}`;
  return hasMessage(key) ? t(key) : String(code);
}

const CLEAN_SETTINGS = [
  ['3', 'suction'],
  ['4', 'water'],
  ['5', 'route'],
] as const;

function cleanSettings({ values }: TimelineEvent, t: Translate): string | null {
  const parts = CLEAN_SETTINGS.filter(([field]) => values[field] !== undefined).map(
    ([field, name]) => t(`detail.${name}`, { value: valueText(name, values[field], t) }),
  );
  if (values['6'] !== undefined) {
    parts.push(t('detail.passes', { value: values['6'] }));
  }
  const text = parts.join(', ');
  return text ? capitalize(text) : null;
}

/** The line under a step: the mode of a dock action or the settings of a clean. */
export function stepDetail(event: TimelineEvent, t: Translate): string | null {
  const { type, values } = event;
  // The start of a clean holds what was asked for, the start of a room what it got.
  if (type === 'clean_start' || type === 'segment_clean_start') {
    return cleanSettings(event, t);
  }
  if (type === 'mop_wash_start' && values['521'] !== undefined) {
    return valueText('wash_mode', values['521'], t);
  }
  if (type === 'dust_collection_start' && values['541'] !== undefined) {
    return valueText('dust_mode', values['541'], t);
  }
  return null;
}
