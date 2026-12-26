import liveSchedules from '../../../tests/fixtures/websocket/live_schedules.json';
import type { NextClean, ScheduleEntry, SchedulesPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { cleanText, datePassed, daysText, goneText, inOrder, refusedText, nextText, placeText, whenText, zoneLine } from './schedules';

const en = createTranslator('en');
const pl = createTranslator('pl');

const entry = (more: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
  id: '1766570000000', version: 'v', state: 'on', kind: 'clean', time: '17:30', days: [1, 2, 3, 4, 5], date: null,
  map: null, map_name: null, rooms: [], values: null, edit: 'all', blocked: null, ...more,
});
const room = (id: number, name: string | null, on_map: boolean | null = true) => ({ id, name, on_map });

describe('the days', () => {
  it.each([
    [[0, 1, 2, 3, 4, 5, 6], 'Every day', 'Codziennie'],
    [[1, 2, 3, 4, 5], 'Mon–Fri', 'Pn–Pt'],
    [[0, 6], 'Sat, Sun', 'Sob, Nd'],
    [[1, 3, 5], 'Mon, Wed, Fri', 'Pn, Śr, Pt'],
    [[2, 4], 'Tue, Thu', 'Wt, Czw'],
    [[0], 'Sun', 'Nd'],
    // The week starts on Monday: Sunday ends a row of days and begins none.
    [[0, 1, 2], 'Mon, Tue, Sun', 'Pn, Wt, Nd'],
    [[0, 1, 4, 5, 6], 'Mon, Thu–Sun', 'Pn, Czw–Nd'],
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
    [{ days_ahead: 0, time: '21:00' }, 'Today, 21:00', 'Dzisiaj, 21:00'],
    [{ days_ahead: 1, time: '07:30' }, 'Tomorrow, 07:30', 'Jutro, 07:30'],
    [{}, 'Saturday 12 Dec, 09:00', 'Sobota 12 gru, 09:00'],
  ])('the next one: %j', (more, english, polish) => {
    const next = { id: '1', date: '2026-12-12', time: '09:00', days_ahead: 5, ...more };
    expect([nextText(next, en, 'en'), nextText(next, pl, 'pl')]).toEqual([english, polish]);
  });
});

describe('the date of one that runs once', () => {
  // 23:30 of the 31st in Warsaw, still the 31st in UTC; and 00:30 of the 1st there.
  const late = new Date('2026-12-31T22:30:00Z');
  const after = new Date('2026-12-31T23:30:00Z');

  it.each<[string | null, string | null, Date, boolean]>([
    ['12-31', 'Europe/Warsaw', late, true],
    ['01-01', 'Europe/Warsaw', late, false],
    ['12-30', 'Europe/Warsaw', late, true],
    ['01-02', 'Europe/Warsaw', late, false],
    ['01-03', 'Europe/Warsaw', late, true],
    // Its time is 17:30.
    ['12-31', 'Europe/Warsaw', new Date('2026-12-31T16:29:00Z'), false],
    ['12-31', 'Europe/Warsaw', new Date('2026-12-31T16:30:00Z'), true],
    ['12-31', 'Europe/Warsaw', after, true],
    ['12-31', 'UTC', after, true],
    ['01-01', 'UTC', after, false],
    // Nothing is said of a clock that is not known, nor of one with days.
    ['12-30', null, late, false],
    [null, 'Europe/Warsaw', late, false],
  ])('%s in %s at %s has passed: %s', (date, zone, now, passed) => {
    expect(datePassed(entry({ days: null, date }), zone, now)).toBe(passed);
  });
});

describe('what a schedule cleans', () => {
  it.each<[string, Partial<ScheduleEntry>, string]>([
    ['the whole home', {}, 'Whole home'],
    ['rooms, in its order', { map: 0, rooms: [room(19, 'Bedroom'), room(17, 'Living room')] }, 'Bedroom, Living room'],
    ['a room without a name', { map: 0, rooms: [room(16, null), room(17, 'Kitchen')] }, 'Room 16, Kitchen'],
    ['a room that is gone', { map: 0, rooms: [room(16, 'Kitchen'), room(17, null, false)] }, 'Kitchen'],
    ['only rooms that are gone', { map: 0, rooms: [room(17, null, false)] }, 'Rooms'],
    // Another map, or the current one whose rooms are not known yet.
    ['a map without names', { map: 1, rooms: [room(3, null, null)] }, 'Rooms'],
    ['a map with a name', { map: 1, map_name: 'Upstairs', rooms: [room(3, null, null)] }, 'Rooms, Upstairs'],
    ['another map whose rooms have names', { map: 1, rooms: [room(3, 'Attic', null), room(4, null, null)] }, 'Attic, Room 4'],
    ['a map that is not told', { rooms: [room(3, null, null)] }, 'Rooms'],
    ['a patrol', { kind: 'patrol', rooms: null }, 'Patrol'],
    ['something else', { kind: 'other', rooms: null }, 'Set up in the Roborock app'],
  ])('%s', (_name, more, text) => {
    expect(placeText(entry(more), en)).toBe(text);
  });
});

describe('how a schedule cleans, and what is wrong with it', () => {
  const values = { mode: 'vacuum', fan: 102, water: 200, route: 300, passes: 1 };

  it('names the mode after the place, where it is told', () => {
    const rooms = [room(19, 'Bedroom')];
    expect(cleanText(entry({ rooms, values }), en)).toBe('Bedroom, Vacuum');
    expect(cleanText(entry({ rooms, values: { ...values, mode: null } }), en)).toBe('Bedroom');
    expect(cleanText(entry({ kind: 'patrol', rooms: null }), en)).toBe('Patrol');
  });

  it.each<[string, Partial<ScheduleEntry>, string | null]>([
    ['accepted', {}, null],
    ['rooms', { state: 'disable', rooms: [room(1, 'Attic', false)] }, 'The rooms on the map have changed. Choose them again.'],
    ['the whole home', { state: 'disable' }, 'The map has changed. Open this clean and save it again.'],
    // The card could not save it, so it does not say so.
    ['one of the app', { state: 'disable', edit: 'none' }, 'The vacuum does not accept this clean. Change it in the Roborock app.'],
  ])('says why it is not accepted: %s', (_name, more, text) => {
    expect(refusedText(entry(more), en)).toBe(text);
  });

  it('counts the rooms that are gone', () => {
    const gone = (...rooms: (boolean | null)[]) => goneText(entry({ rooms: rooms.map((on, id) => room(id, null, on)) }), en);
    expect([gone(true, null), gone(true, false), gone(false, false, null)]).toEqual([
      null, '1 room is no longer on the map.', '2 rooms are no longer on the map.',
    ]);
    expect(goneText(entry({ rooms: null }), en)).toBeNull();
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
