import { gridOf, type RoomGrid } from '../data/map-rooms';
import type { StatisticsMap, StatisticsPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { HOUSE, houseGrid } from '../testing/zones';
import { ageStep, ageText, longUncleaned, roomAge, roomAges } from './room-age';

const TODAY = '2026-12-07';
type Room = StatisticsMap['rooms'][number];
const room = (more: Partial<Room> = {}): Room => ({
  room: 1,
  name: 'Bedroom',
  since: '2026-11-30',
  restarted: false,
  last: '2026-12-04T09:00:00+00:00',
  last_day: '2026-12-04',
  times: 3,
  seconds: 100,
  cells: null,
  ...more,
});
const told = { untold_last_day: null };
const untold = (day: string) => ({ untold_last_day: day });

describe('how long ago a room was cleaned', () => {
  it('counts the days of the calendar, not hours, also over a clock change and a new year', () => {
    expect(roomAge(room(), told, TODAY)).toEqual({ days: 3, never: false });
    expect(roomAge(room({ last_day: '2026-10-24' }), told, '2026-10-26')!.days).toBe(2);
    expect(roomAge(room({ last_day: '2026-03-28' }), told, '2026-03-30')!.days).toBe(2);
    expect(roomAge(room({ last_day: '2026-12-31' }), told, '2027-01-01')!.days).toBe(1);
  });

  it('goes by the day of the payload, whatever the moment says, and never below today', () => {
    // 23:30 UTC, already the next day at home.
    expect(roomAge(room({ last: '2026-12-06T23:30:00+00:00', last_day: '2026-12-07' }), told, TODAY)!.days).toBe(0);
    expect(roomAge(room({ last_day: '2026-12-08' }), told, TODAY)!.days).toBe(0);
  });

  it('is not known after a later clean on another day that named no room', () => {
    expect(roomAge(room(), untold('2026-12-05'), TODAY)).toBeNull();
    // On the day of its own last clean it changes nothing; nor an earlier one.
    expect(roomAge(room(), untold('2026-12-04'), TODAY)).toEqual({ days: 3, never: false });
    expect(roomAge(room(), untold('2026-12-01'), TODAY)).toEqual({ days: 3, never: false });
  });

  it('is never since a day only where every clean named its rooms', () => {
    const never = room({ last: null, last_day: null });
    expect(roomAge(never, told, TODAY)).toEqual({ days: 7, never: true, since: '2026-11-30' });
    expect(roomAge(never, untold('2026-12-01'), TODAY)).toBeNull();
    expect(roomAge({ ...never, since: null }, told, TODAY)).toBeNull();
  });

  it('has the steps 0–1, 2–3, 4–6 and 7 or more', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 40].map(ageStep)).toEqual([0, 0, 1, 1, 2, 2, 2, 3, 3]);
  });

  it('says it in words, in both languages', () => {
    const en = (age: Parameters<typeof ageText>[0]) => ageText(age, TODAY, createTranslator('en'), 'en');
    const pl = (age: Parameters<typeof ageText>[0]) => ageText(age, TODAY, createTranslator('pl'), 'pl');
    const ages = [null, ...[0, 1, 2, 9].map((days) => ({ days, never: false }) as const)];
    expect(ages.map(en)).toEqual(['no data', 'today', 'yesterday', '2 days', '9 days']);
    expect(ages.map(pl)).toEqual(['brak danych', 'dzisiaj', 'wczoraj', '2 dni', '9 dni']);
    const never = { days: 7, never: true, since: '2026-11-30' } as const;
    expect([en(never), pl(never)]).toEqual(['7+ days', '7+ dni']);
    expect([en({ ...never, days: 2 }), pl({ ...never, days: 2 })]).toEqual(['2+ days', '2+ dni']);
    // The first two days say since when.
    expect([en({ ...never, days: 1 }), pl({ ...never, days: 1 })]).toEqual(['not once since 30 Nov', 'ani razu od 30 lis']);
  });
});

describe('the ages of the rooms of the map shown', () => {
  const map = (more: Partial<StatisticsMap> = {}): StatisticsMap => ({
    map: 0,
    name: 'Home',
    current: true,
    untold: 0,
    untold_last: null,
    untold_last_day: null,
    zones: { times: 0, last: null, last_day: null },
    rooms: [room({ cells: 4800, last_day: '2026-11-29' }), room({ room: 2, cells: 9600 })],
    ...more,
  });
  const ages = (maps: StatisticsMap[], grid: RoomGrid = houseGrid) => {
    const figures: Pick<StatisticsPayload, 'maps' | 'today'> = { maps, today: TODAY };
    return roomAges(figures, grid);
  };

  it('are by room, and those of 7 days or more are the ones to select', () => {
    const shown = ages([map({ map: 3 }), map()]);
    expect([...shown]).toEqual([
      [1, { days: 8, never: false }],
      [2, { days: 3, never: false }],
    ]);
    expect(longUncleaned(shown)).toEqual([1]);
  });

  it('select also a room not cleaned once in 7 days, never one not known', () => {
    const since = (day: string) => room({ last: null, last_day: null, since: day });
    expect(longUncleaned(ages([map({ rooms: [since('2026-11-30'), { ...since('2026-12-01'), room: 2 }] })]))).toEqual([1]);
    expect(longUncleaned(ages([map({ rooms: [since('2026-11-30')], untold_last_day: '2026-12-06' })]))).toEqual([]);
    expect(longUncleaned(new Map([[1, null]]))).toEqual([]);
  });

  it('are not known on another map, for a room without figures, or one split or merged since', () => {
    expect([...ages([map({ map: 1 })]).values()]).toEqual([null, null]);
    expect(ages([map({ rooms: [room()] })]).get(2)).toBeNull();
    const [one] = map().rooms;
    // The grid's room 1 has 4800 cells.
    expect(ages([map({ rooms: [{ ...one, cells: 6100 }] })]).get(1)).toBeNull();
    expect(ages([map({ rooms: [{ ...one, cells: 5900 }] })]).get(1)).not.toBeNull();
    expect(ages([map({ rooms: [{ ...one, cells: null }] })]).get(1)).not.toBeNull();
  });

  it('take a small room of another size as the same', () => {
    const small = gridOf({ ...HOUSE, width: 10, height: 10, cells: 'b50a50' })!;
    expect([...small.cells].filter((cell) => cell === 1).length).toBeLessThan(100);
    expect(ages([map({ rooms: [room({ cells: 20 })] })], small).get(1)).not.toBeNull();
  });
});
