/// <reference types="vite/client" />
// The loader of the recorded scenarios (scenarios/, see its README): what the
// integration sent on the simulated vacuum, moved to the demo's time. Those of wet-dry
// vacuums have a loader of their own (wet-dry.ts).
import type { Hass, HassEntity } from '../src/data/hass';
import { wallTime } from '../src/data/schedules';
import type { HistoryPayload } from '../src/data/types';

interface Recorded {
  request: Record<string, unknown>;
}

interface Snapshot {
  instant: string;
  vacuum: string;
  entities: Record<
    string,
    { platform: string; translation_key: string | null; device: 'vacuum' | 'dock' }
  >;
  frames: {
    states: Record<string, { state: string; attributes: HassEntity['attributes'] }>;
    pictures: Record<string, string>;
    events?: (Recorded & { event: unknown })[];
    /** `refused`: the code a command was refused with, in place of its answer. */
    replies?: (Recorded & { result?: unknown; refused?: string })[];
  }[];
}

const FRAMES = import.meta.glob<Snapshot>(['./scenarios/*/frames.json', '!./scenarios/wet-dry-*/frames.json'], {
  eager: true,
  import: 'default',
});
// As assets: the demo, the browser tests and the mockup guard serve them.
const PICTURES = import.meta.glob<string>('./scenarios/*/*.{png,jpg}', {
  eager: true,
  query: '?url',
  import: 'default',
});

/**
 * The scenarios of the demo that are recorded: the folder of the recording and
 * the frames of it that "Next update" steps through.
 */
const SOURCES = {
  cleaning: { folder: 'cleaning', frames: [0, 2] },
  'more-steps': { folder: 'cleaning', frames: [0, 1] },
  'long-clean': { folder: 'long-clean', frames: [0] },
  'past-map': { folder: 'past-map', frames: [0] },
  'new-clean': { folder: 'past-map', frames: [0, 1] },
  patrols: { folder: 'patrols', frames: [0] },
  // A vacuum on patrol, which does not tell its map, and the same one driven from the app.
  patrol: { folder: 'patrol', frames: [0] },
  'by-hand': { folder: 'patrol', frames: [1] },
  statistics: { folder: 'statistics', frames: [0] },
  'no-map': { folder: 'no-map', frames: [0, 1] },
  photos: { folder: 'photos', frames: [0] },
  // The same photos for a user who may not delete them (fake-hass.ts says it).
  'photos-admins': { folder: 'photos', frames: [0] },
  obstacles: { folder: 'obstacles', frames: [0, 1, 2] },
  // The clean of the recording, with the settings that a choice in the demo changes.
  'settings-cleaning': { folder: 'cleaning', frames: [0, 2] },
  // The clean of the recording with its rooms on the map (fake-hass.ts adds them).
  'cleaning-rooms': { folder: 'cleaning', frames: [0] },
  'cleaning-rooms-picture': { folder: 'cleaning', frames: [0] },
  // The clean of the recording whose map got another grid after an update (fake-hass.ts makes it).
  'new-grid': { folder: 'cleaning', frames: [0] },
  'dock-settings': { folder: 'dock-settings', frames: [0] },
  // The same vacuum in Customize, which starts rooms and zones with settings of their own
  // (fake-hass.ts makes it), the same one whose settings of the rooms are not read, and the
  // same one before its first cleans, which tell nothing for a suggestion yet; and for a
  // user who may not delete the settings of all rooms.
  'room-settings': { folder: 'dock-settings', frames: [0] },
  'room-settings-unread': { folder: 'dock-settings', frames: [0] },
  'room-settings-admins': { folder: 'dock-settings', frames: [0] },
  'room-advice-basic': { folder: 'dock-settings', frames: [0] },
  // A vacuum with settings of its dock, of carpets, of floors and of its own, all of them read.
  'device-settings': { folder: 'settings', frames: [0] },
  // The same vacuum, whose rows wait or are not read (fake-hass.ts makes it): an unfinished clean, no map
  // saved, the recognition of obstacles off, a user who is no administrator, two levels of fewer collisions, a change that is not answered,
  // do not disturb off, a volume between two steps of its slider, a vacuum with settings of its dock alone.
  'settings-clean': { folder: 'settings', frames: [0] },
  'settings-no-map': { folder: 'settings', frames: [0] },
  'settings-no-recognition': { folder: 'settings', frames: [0] },
  'settings-admins': { folder: 'settings', frames: [0] },
  'settings-two-levels': { folder: 'settings', frames: [0] },
  'settings-unread': { folder: 'settings', frames: [0] },
  'settings-sending': { folder: 'settings', frames: [0] },
  'settings-dnd-off': { folder: 'settings', frames: [0] },
  'settings-volume-odd': { folder: 'settings', frames: [0] },
  'settings-camera-no-consent': { folder: 'settings', frames: [0] },
  'settings-camera-no-photos': { folder: 'settings', frames: [0] },
  'settings-camera-busy': { folder: 'settings', frames: [0] },
  'settings-none': { folder: 'cleaning', frames: [0] },
  // A vacuum that starts cleans by itself: the whole home, rooms, another map, a patrol.
  schedules: { folder: 'schedules', frames: [0] },
  // The same vacuum, which does not confirm a Save, or stores the whole home in place of what was chosen (fake-hass.ts).
  'schedules-silent': { folder: 'schedules', frames: [0] },
  'schedules-elsewhere': { folder: 'schedules', frames: [0] },
  // The same vacuum, whose rooms were cleaned at different times (fake-hass.ts makes the figures).
  'when-cleaned': { folder: 'schedules', frames: [0] },
  // The same map with no-go zones and a wall that reach past its picture (fake-hass.ts adds them).
  'limits-past-map': { folder: 'schedules', frames: [0] },
  // A map that the integration does not draw (fake-hass.ts says it).
  'map-picture': { folder: 'obstacles', frames: [0] },
  // The same dock while it cleans its tray (fake-hass.ts makes the job).
  'dock-task': { folder: 'dock-settings', frames: [0] },
  // The clean of the recording while the dock washes the mop (fake-hass.ts: core's vacuum Docked, the live state).
  'dock-work': { folder: 'cleaning', frames: [0] },
  // The same clean with the robot's state made by fake-hass.ts: unfinished on the dock, in an error, offline.
  unfinished: { folder: 'cleaning', frames: [0] },
  // What the vacuum says on Now that is no fault (fake-hass.ts): with the clean paused, unfinished, and over.
  'notes-paused': { folder: 'cleaning', frames: [0] },
  'notes-paused-soon': { folder: 'cleaning', frames: [0] },
  'notes-quiet': { folder: 'cleaning', frames: [0] },
  'notes-off-peak': { folder: 'cleaning', frames: [2] },
  'notes-off-peak-no-hour': { folder: 'cleaning', frames: [2] },
  'error-open': { folder: 'cleaning', frames: [0] },
  error: { folder: 'cleaning', frames: [0] },
  'error-unknown': { folder: 'cleaning', frames: [0] },
  offline: { folder: 'cleaning', frames: [0] },
};
export type RecordedScenario = keyof typeof SOURCES;
export const RECORDED_SCENARIOS = Object.keys(SOURCES) as RecordedScenario[];
export const isRecorded = (name: string): name is RecordedScenario => Object.hasOwn(SOURCES, name);

/** The recording a scenario is made of. */
export const folderOf = (name: RecordedScenario): string => SOURCES[name].folder;

/**
 * Every field of a payload that holds a time, and is shifted by the gap between
 * the instant of the recording and the demo's now: ISO text, or seconds. The
 * state of an image entity is one too (the time of its picture). The time of day
 * of a setting (`07:05`) is no moment, and stays.
 */
export const TIME_FIELDS = ['begin', 'end', 'time', 'seen', 'last', 'untold_last'] as const;
/**
 * The days of the statistics (`2026-12-25`), which stay as recorded: they count from the
 * `today` that comes with them, and a week moved by some days would not start on a Monday.
 */
export const DAY_FIELDS = ['today', 'since', 'start', 'end', 'last_day', 'untold_last_day'] as const;
/**
 * The fields that hold an id, which may be the time a clean began, as seconds:
 * never shifted, or nothing would be found by them.
 */
export const ID_FIELDS = ['record_id', 'uid', 'id', 'key', 'task_id'] as const;

/** A time of day (`07:05`) or a period (`22:00-07:00`), which stay as recorded. */
const TIME_OF_DAY = /^\d\d:\d\d(-\d\d:\d\d)?$/;

/**
 * A day of the vacuum's calendar, in a field `date`: `2026-12-25`, or `12-25` without a
 * year. It is moved by whole days, as far as the date of its zone moved.
 */
const DATE = /^(\d{4}-)?\d\d-\d\d$/;
/** The same with its year, as the statistics have it. */
export const FULL_DATE = /^\d{4}-\d\d-\d\d$/;

/** A day of the calendar, `days` later; one without a year counts in that of `year`. */
export function laterDay(date: string, days: number, year: string): string {
  const whole = date.length === 5 ? `${year}-${date}` : date;
  const moved = new Date(Date.parse(`${whole}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return moved.slice(-date.length);
}

/** A file of the recording, which a payload names where Home Assistant gave a link. */
const FILE = /^(map-\d+|past-map-\d+|photo-[0-9a-f]+)\.(png|jpg)$/;

export interface RecordedFrame {
  states: Hass['states'];
  /** The picture of an image entity. */
  pictureUrl(entityId: string): string;
  /** The answer of a command; throws its code (`{ code }`) for a refused one, an error for one the recording lacks. */
  reply(request: object): unknown;
  /** The drawing of a kept map (`record_drawing`); null for a record that the recording has none of. */
  drawingOf(request: object): unknown;
  /** The first message of a subscription; throws for one the recording lacks. */
  event(request: object): unknown;
}

export interface RecordedScenarioData {
  folder: string;
  vacuum: string;
  entities: Hass['entities'];
  devices: NonNullable<Hass['devices']>;
  /** How many states "Next update" steps through. */
  frames: number;
  /** A step past the last one is the last one. */
  frame(index: number): RecordedFrame;
}

/** A request as it is looked for: without its number and `fetch`, nor a `limit`. */
function keyOf(request: object): string {
  return JSON.stringify(
    Object.entries(request)
      .filter(([name]) => !['id', 'fetch', 'limit'].includes(name))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

export function loadScenario(name: RecordedScenario, now: Date): RecordedScenarioData {
  const { folder, frames } = SOURCES[name];
  const snapshot = FRAMES[`./scenarios/${folder}/frames.json`];
  const by = Math.round((now.getTime() - Date.parse(snapshot.instant)) / 1000);

  const later = (iso: string) => new Date(Date.parse(iso) + by * 1000).toISOString();

  /** The date of the recording in a zone of the vacuum, and how many days later it is there now. */
  function calendar(zone: string): { recorded: string; days: number } {
    const recorded = wallTime(zone, new Date(snapshot.instant))!.date;
    return { recorded, days: Math.round((Date.parse(wallTime(zone, now)!.date) - Date.parse(recorded)) / 86_400_000) };
  }

  /** A day in a zone of the vacuum, moved as far as the date there is from that of the recording. */
  function movedDay(date: string, zone: string): string {
    const { recorded, days } = calendar(zone);
    return laterDay(date, days, recorded.slice(0, 4));
  }

  /** Weekdays (0 is Sunday) moved as far, so that the next clean stays on a day of its schedule. */
  function movedWeekdays(weekdays: number[], zone: string): number[] {
    const { days } = calendar(zone);
    return weekdays.map((day) => (((day + days) % 7) + 7) % 7).sort((a, b) => a - b);
  }

  function picture(file: string): string {
    const url = PICTURES[`./scenarios/${folder}/${file}`];
    if (!url) {
      throw new Error(`the recorded scenario "${name}" has no picture ${file}`);
    }
    return url;
  }

  /** A copy of a payload in the demo's time, with its pictures as links. */
  function moved(value: unknown, field = '', zone = 'UTC'): unknown {
    if (Array.isArray(value)) {
      if (field === 'days') {
        return movedWeekdays(value, zone);
      }
      return value.map((item) => moved(item, field, zone));
    }
    if (value && typeof value === 'object') {
      // The days of the schedules are those of the zone that stands beside them.
      const its = 'zone' in value && typeof value.zone === 'string' ? value.zone : zone;
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moved(item, key, its)]));
    }
    if (field === 'date' && typeof value === 'string' && DATE.test(value)) {
      return movedDay(value, zone);
    }
    if ((TIME_FIELDS as readonly string[]).includes(field)) {
      if (typeof value === 'number') {
        return value + by;
      }
      return typeof value === 'string' && !TIME_OF_DAY.test(value) && !FULL_DATE.test(value) ? later(value) : value;
    }
    return typeof value === 'string' && FILE.test(value) ? picture(value) : value;
  }

  function frame(index: number): RecordedFrame {
    const source = frames[Math.min(index, frames.length - 1)];
    const { states, pictures } = snapshot.frames[source];
    // Events and replies are stored where first seen or changed: the latest one
    // of the frames up to this one answers a request.
    const upTo = snapshot.frames.slice(0, source + 1);
    function find<T extends Recorded>(list: T[], request: object, kind: string): T {
      const key = keyOf(request);
      // `findLast` is newer than the library the card is typed with.
      const found = [...list].reverse().find((item) => keyOf(item.request) === key);
      if (!found) {
        throw new Error(
          `the recorded scenario "${name}" has no ${kind} for ${JSON.stringify(request)}`,
        );
      }
      return found;
    }
    const pictureUrl = (entityId: string) => picture(pictures[entityId]);
    return {
      states: Object.fromEntries(
        Object.entries(states).map(([id, { state, attributes }]) => [
          id,
          {
            entity_id: id,
            // A time: of a picture, or of the last event of an event entity.
            state: /^\d{4}-\d\d-\d\dT/.test(state) ? later(state) : state,
            attributes: pictures[id]
              ? { ...attributes, entity_picture: pictureUrl(id) }
              : attributes,
          },
        ]),
      ),
      pictureUrl,
      reply(request) {
        const { result, refused } = find(
          upTo.flatMap((one) => one.replies ?? []),
          request,
          'reply',
        );
        if (refused !== undefined) {
          throw { code: refused };
        }
        return moved(result);
      },
      drawingOf(request) {
        const wanted = keyOf(request);
        return upTo.flatMap((one) => one.replies ?? []).find((one) => keyOf(one.request) === wanted)?.result ?? null;
      },
      event(request) {
        const payload = moved(
          find(
            upTo.flatMap((one) => one.events ?? []),
            request,
            'event',
          ).event,
        ) as Partial<HistoryPayload>;
        const { limit } = request as { limit?: number };
        // The history is recorded with the largest limit.
        return payload.records && limit !== undefined
          ? {
              ...payload,
              records: payload.records.slice(0, limit),
              ...(payload.patrols && {
                patrols: { ...payload.patrols, records: payload.patrols.records.slice(0, limit) },
              }),
            }
          : payload;
      },
    };
  }

  return {
    folder,
    vacuum: snapshot.vacuum,
    entities: Object.fromEntries(
      Object.entries(snapshot.entities).map(([id, { platform, translation_key, device }]) => [
        id,
        {
          entity_id: id,
          platform,
          device_id: device === 'dock' ? 'demo-dock' : 'demo',
          ...(translation_key !== null && { translation_key }),
        },
      ]),
    ),
    // Core names the dock after its vacuum: `<id>_dock`.
    devices: {
      demo: { identifiers: [['roborock', 'demo-robot']] },
      'demo-dock': { identifiers: [['roborock', 'demo-robot_dock']] },
    },
    frames: frames.length,
    frame,
  };
}
