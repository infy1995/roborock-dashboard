import liveSchedules from '../../../tests/fixtures/websocket/live_schedules.json';
import type { NextClean, ScheduleEntry, SchedulesPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { daysText, inOrder, nextText, placeText, whenText, zoneLine } from './schedules';

const en = createTranslator('en');
const pl = createTranslator('pl');

const entry = (more: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id: '1766570000000', version: 'v', state: 'on', kind: 'clean', time: '17:30', days: [1, 2, 3, 4, 5], date: null,
  map: null, map_name: null, rooms: [], values: null, edit: 'all', ...more,
});
const room = (id: number, name: string | null, on_map: boolean | null = true) => ({ id, name, on_map });

describe('the days', () => {
  it.each([
    [[0, 1, 2, 3, 4, 5, 6], 'Every day', 'Codziennie'],
    [[1, 2, 3, 4, 5], 'Mon–Fri', 'Pn–Pt'],
    [[0, 6], 'Sat, Sun', 'So, Nd'],
    [[1, 3, 5], 'Mon, Wed, Fri', 'Pn, Śr, Pt'],
    [[2, 4], 'Tue, Thu', 'Wt, Cz'],
    [[0], 'Sun', 'Nd'],
    // The week starts on Monday: Sunday ends a row of days and begins none.
    [[0, 1, 2], 'Mon, Tue, Sun', 'Pn, Wt, Nd'],
    [[0, 1, 4, 5, 6], 'Mon, Thu–Sun', 'Pn, Cz–Nd'],
  ])('%j read "%s" and "%s"', (days, english, polish) => {
    expect([daysText(days, en), daysText(days, pl)]).toEqual([english, polish]);
  });
});

describe('when a schedule runs', () => {
  // A browser where the day of a date in UTC is still the day before.
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each<[Partial<ScheduleEntry>, string, string]>([
    [{}, '17:30 Mon–Fri', '17:30 Pn–Pt'],
    [{ days: null, date: '12-24' }, '17:30 Once, 24 Dec', '17:30 Jednorazowo, 24 gru'],
    [{ days: null, date: '02-29' }, '17:30 Once, 29 Feb', '17:30 Jednorazowo, 29 lut'],
    [{ time: null, days: null }, 'Set up in the Roborock app', 'Ustawione w aplikacji Roborock'],
  ])('%j', (more, english, polish) => {
    expect([whenText(entry(more), en, 'en'), whenText(entry(more), pl, 'pl')]).toEqual([english, polish]);
  });

  it.each<[Partial<NextClean>, string, string]>([
    [{ days_ahead: 0, time: '21:00' }, 'Today 21:00', 'Dzisiaj 21:00'],
    [{ days_ahead: 1, time: '07:30' }, 'Tomorrow 07:30', 'Jutro 07:30'],
    [{}, 'Saturday 12 Dec, 09:00', 'Sobota 12 gru, 09:00'],
  ])('the next one: %j', (more, english, polish) => {
    const next = { id: '1', date: '2026-12-12', time: '09:00', days_ahead: 5, ...more };
    expect([nextText(next, en, 'en'), nextText(next, pl, 'pl')]).toEqual([english, polish]);
  });
});

describe('what a schedule cleans', () => {
  it.each<[string, Partial<ScheduleEntry>, string]>([
    ['the whole home', {}, 'Whole home'],
    ['rooms, in its order', { map: 0, rooms: [room(19, 'Bedroom'), room(17, 'Living room')] }, 'Bedroom, Living room'],
    ['a room without a name', { map: 0, rooms: [room(16, null), room(17, 'Kitchen')] }, 'Room 16, Kitchen'],
    ['a room that is gone', { map: 0, rooms: [room(16, 'Kitchen'), room(17, null, false)] }, 'Kitchen'],
    ['only rooms that are gone', { map: 0, rooms: [room(17, null, false)] }, 'Rooms'],
    ['another map', { map: 1, rooms: [room(3, null, null)] }, 'Rooms of another map'],
    ['another map whose rooms have names', { map: 1, rooms: [room(3, 'Attic', null), room(4, null, null)] }, 'Attic, Room 4'],
    ['a map that is not told', { rooms: [room(3, null, null)] }, 'Room 3'],
    ['a patrol', { kind: 'patrol', rooms: null }, 'Patrol'],
    ['something else', { kind: 'other', rooms: null }, 'Set up in the Roborock app'],
  ])('%s', (_name, more, text) => {
    expect(placeText(entry(more), en)).toBe(text);
  });
});

describe('the line of the zone', () => {
  const now = new Date('2026-12-07T19:30:00Z');
  const line = (zone: string | null, zone_differs = true, t = en) =>
    zoneLine({ ...(liveSchedules.schedules as SchedulesPayload), zone, zone_differs }, now, t);

  it('names the city and the time there', () => {
    expect(line('Europe/London')).toBe(
      "The vacuum's clock is set to London, where it is 19:30 now. The times below are the vacuum's.",
    );
    expect(line('America/Argentina/Buenos_Aires', true, pl)).toBe(
      'Zegar robota jest ustawiony na strefę: Buenos Aires, gdzie jest teraz 16:30. Godziny poniżej to czas robota.',
    );
    // A zone without a slash is its own name.
    expect(line('UTC')).toContain('set to UTC, where it is 19:30 now');
  });

  it('is not there for the same clock, nor for a zone that is not known', () => {
    expect([line('Europe/London', false), line(null), line('Mars/Olympus')]).toEqual([null, null, null]);
  });
});

describe('the order', () => {
  it('goes by time, then by id, with those without a time last', () => {
    const list = [
      entry({ id: '5', time: null }), entry({ id: '3', time: '17:30' }), entry({ id: '4', time: '07:30' }),
      entry({ id: '1', time: null }), entry({ id: '2', time: '17:30' }),
    ];
    const ids = (entries: ScheduleEntry[]) => entries.map(({ id }) => id);
    expect(ids(inOrder(list))).toEqual(['4', '2', '3', '1', '5']);
    // Another order of the vacuum moves no row, and its list stays as it is.
    expect(ids(inOrder([...list].reverse()))).toEqual(['4', '2', '3', '1', '5']);
    expect(ids(list)).toEqual(['5', '3', '4', '1', '2']);
  });
});
