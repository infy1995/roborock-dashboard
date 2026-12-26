// How long ago a room was last cleaned, by the figures of the cleans: for the layer When
// cleaned of the map and the rooms of the statistics. Days are those of Home Assistant's
// time zone, counted from the `today` that comes with the figures, never from the browser's
// clock. What is not known is told as not known, never as long ago.
import { cellsOf, type RoomGrid } from '../data/map-rooms';
import type { StatisticsMap, StatisticsPayload } from '../data/types';
import type { Translate } from '../i18n';
import { dayShort, daysSince } from './statistics';

type Room = StatisticsMap['rooms'][number];

/** `never`: not once in the `days` since the day `since`, from which its cleans are known. */
export type RoomAge = { days: number; never: false } | { days: number; never: true; since: string };

/**
 * How long ago the room was cleaned; null while it is not known: no clean of it and no day
 * they are known from, or a later clean on another day that named no room.
 */
export function roomAge(room: Room, map: Pick<StatisticsMap, 'untold_last_day'>, today: string): RoomAge | null {
  const untold = map.untold_last_day;
  if (room.last_day !== null) {
    return untold !== null && untold > room.last_day ? null : { days: daysSince(room.last_day, today), never: false };
  }
  return room.since === null || untold !== null
    ? null
    : { days: daysSince(room.since, today), never: true, since: room.since };
}

/** The steps of the layer: 0–1, 2–3, 4–6 and 7 or more days. */
export type AgeStep = 0 | 1 | 2 | 3;

export function ageStep(days: number): AgeStep {
  return days < 2 ? 0 : days < 4 ? 1 : days < 7 ? 2 : 3;
}

/** The words under the name of a room on the map. */
export function ageText(age: RoomAge | null, today: string, t: Translate, language: string): string {
  if (age === null) {
    return t('statistics.no_data');
  }
  if (age.never) {
    // The day is told in the statistics; it does not fit in a room.
    if (age.days >= 2) {
      return t('cleaned.never', { days: age.days });
    }
    return t('statistics.never', { date: dayShort(age.since, today, language) });
  }
  if (age.days < 2) {
    return t(age.days === 0 ? 'statistics.today' : 'statistics.yesterday');
  }
  return t('cleaned.days', { days: age.days });
}

/**
 * Whether two sizes of a room, in cells, are of two rooms: it was split or merged in
 * between, as the integration judges it. A small room may differ by more.
 */
const isOtherRoom = (one: number, other: number) =>
  Math.max(one, other) >= 100 && Math.min(one, other) / Math.max(one, other) < 0.8;

/**
 * The age of each room of the grid shown, from the figures of its map. A room the figures
 * do not have, or had with another size (the map changed since they came), is not known.
 */
export function roomAges(figures: Pick<StatisticsPayload, 'maps' | 'today'>, grid: RoomGrid): Map<number, RoomAge | null> {
  const map = figures.maps.find((one) => one.map === grid.payload.map);
  return new Map(
    [...cellsOf(grid)].map(([id, cells]) => {
      const room = map?.rooms.find((one) => one.room === id);
      const known = room && !(room.cells !== null && isOtherRoom(room.cells, cells));
      return [id, known ? roomAge(room, map!, figures.today) : null];
    }),
  );
}

/** The rooms that were not cleaned for 7 days or more; never one of which that is not known. */
export function longUncleaned(ages: ReadonlyMap<number, RoomAge | null>): number[] {
  return [...ages].filter(([, age]) => age !== null && ageStep(age.days) === 3).map(([id]) => id);
}
