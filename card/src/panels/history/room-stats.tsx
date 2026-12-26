// The rooms of the statistics: how long ago each was cleaned, the longest first. A
// clean that names no room may have been in any of them, so without one known a room
// is "no data", and never overdue as a fact.
import type { StatisticsMap, StatisticsPayload } from '../../data/types';
import { roomName } from '../../format/labels';
import { roomAge } from '../../format/room-age';
import { dayAgo, dayText, timesText } from '../../format/statistics';
import { localeFor, type Translate } from '../../i18n';
import { FigureList, type FigureRow } from '../../ui/blocks';
import { Section } from '../../ui/section';
import type { StatisticsPart, Words } from './statistics-part';

type Room = StatisticsMap['rooms'][number];

/**
 * The day of the last clean stays also where a later one named no room, which the map tells
 * as no data (`roomAge`): here the line under the rooms says that it may be too old.
 */
function roomRow(room: Room, name: string, map: StatisticsMap, today: string, { t, language }: Words): FigureRow {
  const { last_day, since } = room;
  const age = roomAge(room, map, today);
  if (age?.never) {
    const value = t('statistics.never', { date: dayText(age.since, today, language) });
    return { key: room.room, label: name, value };
  }
  const notes = room.times > 0 ? [timesText(room.times, room.seconds, t)] : [];
  if (room.restarted && since !== null) {
    notes.push(t('statistics.counted_since', { date: dayText(since, today, language) }));
  }
  const value = last_day === null ? t('statistics.no_data') : dayAgo(last_day, today, t);
  return { key: room.room, label: name, value, notes };
}

/** The rooms of a map, the one cleaned longest ago first, those without a clean last by name; then its zones. */
function rowsOf(map: StatisticsMap, today: string, words: Words): FigureRow[] {
  const { t, language } = words;
  const names = new Intl.Collator(localeFor(language));
  const rooms = map.rooms
    .map((room) => ({ room, name: room.name || roomName(room.room, {}, t)! }))
    .sort((a, b) => {
      const [first, second] = [a.room.last, b.room.last];
      if (first === second) {
        return names.compare(a.name, b.name);
      }
      return first === null ? 1 : second === null ? -1 : Date.parse(first) - Date.parse(second);
    })
    .map(({ room, name }) => roomRow(room, name, map, today, words));
  const { times, last_day } = map.zones;
  return last_day === null
    ? rooms
    : [
        ...rooms,
        {
          key: 'zones',
          label: t('zones.tab'),
          value: dayAgo(last_day, today, t),
          notes: times > 0 ? [timesText(times, null, t)] : [],
        },
      ];
}

/**
 * That some cleans named no room; null where that says nothing about what is shown, as
 * each room was cleaned after the last of them.
 */
function untoldLine({ untold, untold_last, rooms }: StatisticsMap, t: Translate): string | null {
  const doubted =
    untold_last !== null && rooms.some(({ last }) => last === null || Date.parse(last) < Date.parse(untold_last));
  if (!doubted) {
    return null;
  }
  if (untold === 0) {
    return t('statistics.untold_earlier');
  }
  return untold === 1 ? t('statistics.untold_one') : t('statistics.untold', { count: untold });
}

function RoomsOfMap({ map, named, today, ...words }: { map: StatisticsMap; named: boolean; today: string } & Words) {
  const line = untoldLine(map, words.t);
  return (
    <div class="map-rooms" {...(named ? { role: 'group', 'aria-label': map.name } : {})}>
      {named && (
        <span class="day-label" aria-hidden="true">
          {map.name}
        </span>
      )}
      <FigureList rows={rowsOf(map, today, words)} />
      {line !== null && <p class="figures-line">{line}</p>}
    </div>
  );
}

export function roomsPart(figures: StatisticsPayload, words: Words): StatisticsPart {
  const { t } = words;
  const maps = figures.maps.filter(({ rooms, zones }) => rooms.length > 0 || zones.last_day !== null);
  if (maps.length === 0) {
    return { key: 'rooms', missing: 'no room known' };
  }
  const title = t('rooms.rooms');
  return {
    key: 'rooms',
    title,
    element: (
      <Section
        key="rooms"
        class="statistics-part room-stats"
        icon="roomStats"
        title={title}
        note={t('statistics.recent', { days: figures.recent_days })}
      >
        {maps.map((map) => (
          <RoomsOfMap key={map.map} map={map} named={figures.maps.length > 1} today={figures.today} {...words} />
        ))}
      </Section>
    ),
  };
}
