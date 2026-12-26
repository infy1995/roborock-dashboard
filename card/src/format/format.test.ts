import type { DockTask, TimelineEvent } from '../data/types';
import { createTranslator } from '../i18n';
import { dayAndTime, dayLabel, formatTime, shortDayLabel } from './dates';
import {
  addedAreas,
  cleanTarget,
  dockReason,
  errorName,
  eventLabel,
  formatError,
  roomName,
  stateLabel,
  startDetail,
  stepDetail,
  typeName,
  withAreaNames,
} from './labels';
import { startSettings } from './starts';
import { groupSteps } from './steps';
import { DASH, formatArea, formatDuration, formatPercent } from './values';

const en = createTranslator('en');
const pl = createTranslator('pl');
const rooms = { '16': 'Kitchen', '17': 'Living room' };

function event(type: string, values: Record<string, number> = {}, rawType = 0): TimelineEvent {
  return { time: 1700000000, type, raw_type: rawType, values };
}

const label = (type: string, values?: Record<string, number>, t = en) =>
  eventLabel(event(type, values), rooms, t);

describe('values', () => {
  it('shows a dash for what the robot did not report', () => {
    expect(DASH).toBe('–');
    expect(formatArea(null, 'en')).toBe(DASH);
    expect(formatDuration(null, en)).toBe(DASH);
    expect(formatError(null, en)).toBe(DASH);
  });

  it('formats areas in whole square metres', () => {
    expect(formatArea(14.2, 'en')).toBe('14 m²');
    expect(formatArea(31.02, 'pl')).toBe('31 m²');
    expect(formatArea(2.7, 'en')).toBe('3 m²');
    expect(formatArea(0, 'en')).toBe('0 m²');
  });

  it('formats percentages', () => {
    expect(formatPercent(82)).toBe('82%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(null)).toBe(DASH);
  });

  it('formats durations in minutes and hours', () => {
    expect(formatDuration(0, en)).toBe('0 min');
    expect(formatDuration(1080, en)).toBe('18 min');
    expect(formatDuration(3570, en)).toBe('1 h');
    expect(formatDuration(3600, pl)).toBe('1 h');
    expect(formatDuration(5400, en)).toBe('1 h 30 min');
    expect(formatDuration(5400, pl)).toBe('1 h 30 min');
  });
});

describe('dates', () => {
  const now = new Date(2026, 2, 1, 15, 0);
  const iso = (month: number, day: number, hour = 12) =>
    new Date(2026, month, day, hour, 5).toISOString();

  it('formats a time of day from ISO text or Unix seconds', () => {
    const date = new Date(2026, 2, 1, 7, 5);
    expect(formatTime(date.toISOString())).toBe('07:05');
    expect(formatTime(date.getTime() / 1000)).toBe('07:05');
    expect(formatTime(new Date(2026, 2, 1, 17, 31).toISOString())).toBe('17:31');
  });

  it('shows a dash for a missing or unreadable time', () => {
    expect(formatTime(null)).toBe(DASH);
    expect(formatTime('never')).toBe(DASH);
    expect(dayLabel(null, now, en, 'en')).toBe(DASH);
    expect(dayLabel('never', now, en, 'en')).toBe(DASH);
  });

  it('names today and yesterday, also across a month', () => {
    expect(dayLabel(iso(2, 1, 0), now, en, 'en')).toBe('Today');
    expect(dayLabel(iso(2, 1), now, pl, 'pl')).toBe('Dzisiaj');
    expect(dayLabel(iso(1, 28, 23), now, en, 'en')).toBe('Yesterday');
    expect(dayLabel(iso(1, 28), now, pl, 'pl')).toBe('Wczoraj');
  });

  it('shows other days as a date in the language of the card', () => {
    expect(dayLabel(iso(1, 27), now, en, 'en')).toBe('Friday 27 February');
    expect(dayLabel(iso(1, 27), now, pl, 'pl')).toBe('Piątek, 27 lutego');
    expect(dayLabel(iso(1, 27), now, en, 'de')).toBe('Friday 27 February');
  });

  it('adds the year to a day of another year', () => {
    const newYear = new Date(2026, 0, 1, 0, 30);
    const at = (year: number, month: number, day: number) =>
      new Date(year, month, day, 12).toISOString();
    expect(dayLabel(at(2025, 11, 30), newYear, en, 'en')).toBe('Tuesday, 30 December 2025');
    expect(dayLabel(at(2025, 11, 30), newYear, pl, 'pl')).toBe('Wtorek, 30 grudnia 2025');
    // The same day and month, a year earlier.
    expect(dayLabel(at(2025, 1, 27), now, en, 'en')).toBe('Thursday, 27 February 2025');
  });

  it('says when a clean began, with the long or the short day', () => {
    expect(dayAndTime(iso(1, 27), now, en, 'en')).toBe('Friday 27 February, 12:05');
    expect(dayAndTime(iso(1, 27), now, en, 'en', true)).toBe('Fri 27 Feb, 12:05');
    expect(dayAndTime(iso(2, 1), now, pl, 'pl')).toBe('Dzisiaj, 12:05');
    expect(dayAndTime(null, now, en, 'en')).toBe(`${DASH}, ${DASH}`);
  });

  it('shortens other days to a weekday and a short date, to fit a narrow cell', () => {
    expect(shortDayLabel(iso(1, 27), now, en, 'en')).toBe('Fri 27 Feb');
    expect(shortDayLabel(iso(1, 27), now, pl, 'pl')).toBe('pt 27.02');
    expect(shortDayLabel(iso(0, 3), now, en, 'en')).toBe('Sat 3 Jan');
    expect(shortDayLabel(iso(0, 3), now, pl, 'pl')).toBe('sob 03.01');
    expect(shortDayLabel(iso(1, 27), now, en, 'de')).toBe('Fri 27 Feb');
  });

  it('has a short weekday of at most three letters for each day, in both languages', () => {
    // 7 June 2026 is a Sunday.
    const week = [0, 1, 2, 3, 4, 5, 6].map((day) => iso(5, 7 + day));
    expect(week.map((day) => shortDayLabel(day, now, pl, 'pl'))).toEqual([
      'nd 07.06',
      'pon 08.06',
      'wt 09.06',
      'śr 10.06',
      'czw 11.06',
      'pt 12.06',
      'sob 13.06',
    ]);
    expect(week.map((day) => shortDayLabel(day, now, en, 'en'))).toEqual([
      'Sun 7 Jun',
      'Mon 8 Jun',
      'Tue 9 Jun',
      'Wed 10 Jun',
      'Thu 11 Jun',
      'Fri 12 Jun',
      'Sat 13 Jun',
    ]);
  });

  it('keeps today and yesterday and drops the weekday for the year of an older day', () => {
    expect(shortDayLabel(iso(2, 1, 0), now, en, 'en')).toBe('Today');
    expect(shortDayLabel(iso(1, 28), now, pl, 'pl')).toBe('Wczoraj');
    const at = (year: number, month: number, day: number) =>
      new Date(year, month, day, 12).toISOString();
    expect(shortDayLabel(at(2025, 5, 13), now, en, 'en')).toBe('13 Jun 2025');
    expect(shortDayLabel(at(2025, 5, 13), now, pl, 'pl')).toBe('13.06.25');
    expect(shortDayLabel(null, now, en, 'en')).toBe(DASH);
    expect(shortDayLabel('never', now, en, 'en')).toBe(DASH);
  });

  it('keeps today and yesterday across New Year', () => {
    const newYear = new Date(2026, 0, 1, 0, 30);
    expect(dayLabel(new Date(2026, 0, 1, 0, 5).toISOString(), newYear, en, 'en')).toBe('Today');
    const eve = new Date(2025, 11, 31, 23, 50).toISOString();
    expect(dayLabel(eve, newYear, en, 'en')).toBe('Yesterday');
    expect(dayLabel(eve, newYear, pl, 'pl')).toBe('Wczoraj');
  });
});

describe('mop wash end reasons', () => {
  it('names the dock bumpers as faults', () => {
    expect(en('wash_end_reason.20')).toBe('left dock bumper error');
    expect(en('wash_end_reason.21')).toBe('middle dock bumper error');
    expect(en('wash_end_reason.22')).toBe('right dock bumper error');
  });
});

describe('why the robot goes to the dock', () => {
  const back = (code?: number) => event('return_to_self_clean', code === undefined ? {} : { '512': code });
  const reason = (events: TimelineEvent[], back_type?: number | null) => dockReason({ events, back_type });

  it('is the reason of the step that sent it back', () => {
    expect(reason([back(4)], 1)).toBe('empty');
    expect(reason([back(1)])).toBe('wash');
    expect(reason([back(5)])).toBe('charge');
    expect(reason([back(4), back(1)])).toBe('wash');
  });

  it.each([
    'clean_resume',
    'mop_wash_start',
    'dust_collection_start',
    'segment_enter',
    'segment_clean_start',
  ])('is the back type of the state once %s came after that step', (type) => {
    expect(reason([back(4), event(type)], 1)).toBe('wash');
    expect(reason([back(4), event(type)])).toBeNull();
  });

  it('is the back type without such a step or its reason', () => {
    expect(reason([], 4)).toBe('empty');
    expect(reason([back()], 4)).toBe('empty');
    expect(reason([], 5)).toBe('charge');
  });

  it('is the back type when the step gives a reason the card does not know', () => {
    expect(reason([back(9)], 4)).toBe('empty');
    expect(reason([back(0)], 1)).toBe('wash');
  });

  it('tells a way without a reason from a vacuum that does not tell it', () => {
    expect(reason([])).toBeNull();
    expect(reason([], null)).toBeNull();
    expect(reason([back()])).toBeNull();
    for (const none of [0, -1, 9]) {
      expect(reason([], none)).toBe('none');
      expect(reason([back(none)])).toBe('none');
      expect(reason([back(none)], none)).toBe('none');
    }
  });

  it.each([
    [1, 'wash', 'Going to wash the mop', 'Jedzie na mycie mopa'],
    [2, 'attach', 'Going to put the mop on', 'Jedzie założyć mop'],
    [3, 'detach', 'Going to take the mop off', 'Jedzie zdjąć mop'],
    [4, 'empty', 'Going to empty the bin', 'Jedzie opróżnić pojemnik'],
    [5, 'charge', 'Going to charge', 'Jedzie się naładować'],
    [6, 'change', 'Going to change the mop', 'Jedzie wymienić mop'],
    [0, 'none', 'Going to the dock', 'Jedzie do stacji'],
    [-1, 'none', 'Going to the dock', 'Jedzie do stacji'],
    [9, 'none', 'Going to the dock', 'Jedzie do stacji'],
  ])('words code %s, of the step and of the state alike', (code, why, english, polish) => {
    const flags = { drying: false, open: true, charging: false };
    for (const from of [{ events: [back(code)] }, { events: [], back_type: code }]) {
      expect(dockReason(from)).toBe(why);
      const live = { state: 'going_to_wash_the_mop', ...from };
      expect(stateLabel('returning', 'Returning', live, flags, en)).toEqual({ text: english, work: true });
      expect(stateLabel('returning', 'Wraca', live, flags, pl)).toEqual({ text: polish, work: true });
      // The other states of the dock read as before, whatever the reason.
      const words = (state: string) => stateLabel('docked', 'Docked', { ...live, state }, flags, en).text;
      expect(words('washing_the_mop')).toBe('Washing the mop');
      expect(words('docking')).toBe('Docking');
      expect(words('back_to_dock_washing_duster')).toBe(code === 4 ? 'Going to empty the bin' : 'Going to wash the mop');
    }
  });

  it.each([
    ['going_to_wash_the_mop', 4, 'Going to empty the bin'],
    ['back_to_dock_washing_duster', 4, 'Going to empty the bin'],
    ['going_to_wash_the_mop', 1, 'Going to wash the mop'],
    ['going_to_wash_the_mop', undefined, 'Going to wash the mop'],
    ['washing_the_mop', 4, 'Washing the mop'],
  ])('words the way to the dock (%s, %s)', (state, code, words) => {
    const live = { state, events: code === undefined ? [] : [back(code)] };
    const flags = { drying: false, open: false, charging: false };
    expect(stateLabel('returning', 'Returning', live, flags, en).text).toBe(words);
  });

  it('words the way to empty the bin in Polish too', () => {
    const live = { state: 'going_to_wash_the_mop', events: [], back_type: 4 };
    const flags = { drying: false, open: false, charging: false };
    expect(stateLabel('returning', 'Wraca', live, flags, pl).text).toBe('Jedzie opróżnić pojemnik');
  });
});

describe('the state label', () => {
  it.each([
    ['patrol', 'unknown', 'Patrol', 'Patrol'],
    ['manual_mode', 'cleaning', 'Manual control', 'Sterowanie ręczne'],
    ['remote_control_active', 'cleaning', 'Manual control', 'Sterowanie ręczne'],
  ])('says %s before the word of core', (state, vacuum, english, polish) => {
    const flags = { drying: true, open: true, charging: true };
    const live = { state, events: [], back_type: 1 };
    expect(stateLabel(vacuum, 'Unknown', live, flags, en)).toEqual({ text: english, work: true });
    expect(stateLabel(vacuum, 'Nieznany', live, flags, pl)).toEqual({ text: polish, work: true });
    // Live data held of a vacuum that cannot be reached says nothing.
    expect(stateLabel('unavailable', 'Unavailable', live, flags, en)).toEqual({ text: 'Unavailable', work: false });
  });

  const label = (vacuum: string, text: string, code: string | null, drying = false, open = false, charging = false) =>
    stateLabel(vacuum, text, { state: code, events: [] }, { drying, open, charging }, en);

  it('names what the dock does, with core docked or returning', () => {
    expect(label('docked', 'Docked', 'washing_the_mop')).toEqual({ text: 'Washing the mop', work: true });
    expect(label('returning', 'Returning', 'washing_the_mop_2')).toEqual({ text: 'Washing the mop', work: true });
    expect(label('docked', 'Docked', 'emptying_the_bin').text).toBe('Emptying the bin');
    expect(label('docked', 'Docked', 'docking').text).toBe('Docking');
    expect(label('returning', 'Returning', 'going_to_wash_the_mop').text).toBe('Going to wash the mop');
    expect(label('docked', 'Docked', 'back_to_dock_washing_duster').text).toBe('Going to wash the mop');
    expect(label('docked', 'Docked', 'attaching_the_mop').text).toBe('Attaching the mop');
    expect(label('docked', 'Docked', 'detaching_the_mop').text).toBe('Detaching the mop');
  });

  it.each([
    ['clean_tray', 'Cleaning the tray', 'Czyści tacę'],
    ['drain_tank', "Draining the vacuum's tank", 'Opróżnia zbiornik robota'],
    [null, 'Washing the mop', 'Myje mop'],
    [undefined, 'Washing the mop', 'Myje mop'],
    // One of a newer integration.
    ['toString', 'Washing the mop', 'Myje mop'],
  ])('names the job of the dock in place of a wash (%s)', (dock_task, english, polish) => {
    const words = (state: string, t: typeof en) =>
      stateLabel('docked', 'Docked', { state, events: [], dock_task: dock_task as DockTask }, { drying: true, open: false, charging: true }, t);
    expect(words('washing_the_mop', en)).toEqual({ text: english, work: true });
    expect(words('washing_the_mop_2', pl)).toEqual({ text: polish, work: true });
    // Never in place of anything else.
    expect(words('emptying_the_bin', en).text).toBe('Emptying the bin');
    expect(words('going_to_wash_the_mop', en).text).toBe('Going to wash the mop');
  });

  it('is Home Assistant\'s words for any other code, state or no live data', () => {
    expect(label('docked', 'docked', 'charging')).toEqual({ text: 'Docked', work: false });
    expect(label('cleaning', 'cleaning', 'washing_the_mop')).toEqual({ text: 'Cleaning', work: false });
    expect(label('docked', 'Docked', 'toString')).toEqual({ text: 'Docked', work: false });
    expect(stateLabel('docked', 'Docked', null, { drying: false, open: false, charging: false }, en).text).toBe('Docked');
  });

  it('says drying only when docked with the switch on, after the dock work', () => {
    expect(label('docked', 'Docked', null, true)).toEqual({ text: 'Docked · drying', work: false });
    expect(label('returning', 'Returning', null, true).text).toBe('Returning');
    expect(label('docked', 'Docked', 'washing_the_mop', true).text).toBe('Washing the mop');
  });

  it('says on the dock that the clean is unfinished, after the dock work and before drying', () => {
    expect(label('docked', 'Docked', 'charging', false, true, true)).toEqual({ text: 'Charging · clean unfinished', work: false, unfinished: true });
    expect(label('docked', 'Docked', 'idle', false, true, false)).toEqual({ text: 'Docked · clean unfinished', work: false, unfinished: true });
    expect(label('docked', 'Docked', 'charging', true, true, true).text).toBe('Charging · clean unfinished');
    expect(label('docked', 'Docked', 'washing_the_mop', false, true, true)).toEqual({ text: 'Washing the mop', work: true });
    expect(label('idle', 'Idle', 'idle', false, true, true).text).toBe('Idle');
    expect(label('error', 'Error', 'error', false, true, true).text).toBe('Error');
  });
});

describe('rooms and errors', () => {
  it('names a room, with its number when the map has no name', () => {
    expect(roomName(null, rooms, en)).toBeNull();
    expect(roomName(16, rooms, en)).toBe('Kitchen');
    expect(roomName(18, rooms, en)).toBe('Room 18');
    expect(roomName(16, {}, pl)).toBe('Pokój 16');
    expect(roomName(16, { '16': '' }, en)).toBe('Room 16');
  });

  const segments = (...ids: number[]) => ids.map((id) => event('segment_enter', { '2': id }));

  it('names the only area of a zone clean without a number', () => {
    const events = [...segments(41, 41, 16, 40), event('mop_wash_start')];
    const named = withAreaNames(rooms, events, en);
    expect(roomName(41, named, en)).toBe('Area');
    expect(roomName(41, withAreaNames(rooms, events, pl), pl)).toBe('Obszar');
    expect(roomName(40, named, en)).toBe('Room 40');
    expect(roomName(16, named, en)).toBe('Kitchen');
  });

  it('numbers the areas when the clean has more than one', () => {
    const named = withAreaNames(rooms, segments(41, 42), en);
    expect(roomName(41, named, en)).toBe('Area 1');
    expect(roomName(42, named, en)).toBe('Area 2');
    expect(roomName(42, withAreaNames(rooms, segments(41, 42), pl), pl)).toBe('Obszar 2');
  });

  it('keeps the name of a room of the map, whatever its id', () => {
    const map = { '41': 'Hall', '42': '' };
    const named = withAreaNames(map, segments(41, 42), en);
    // The named room is no area, so the other one is the only area.
    expect(named).toEqual({ '41': 'Hall', '42': 'Area' });
  });

  it.each([
    [14, 'Temperature protection', 'Robot jest za gorący lub za zimny'],
    [27, 'Mop module jammed', 'Zacięty moduł mopa'],
    [56, 'Mop module jammed', 'Zacięty moduł mopa'],
    [29, 'Cannot cross the carpet', 'Robot nie może przejechać przez dywan'],
    [31, 'Front and rear sensor error', 'Błąd czujników z przodu i z tyłu'],
    [32, 'Dustbin or filter not installed', 'Brak pojemnika na kurz lub filtra'],
    [36, 'Front sensor dirty', 'Zabrudzony przedni czujnik'],
    [37, 'Rear sensor dirty', 'Zabrudzony tylny czujnik'],
    [41, 'Cannot open the electric hatch', 'Klapa się nie otwiera'],
    [45, 'Cannot close the electric hatch', 'Klapa się nie zamyka'],
    [52, 'Check the cleaning tray', 'Sprawdź tacę do mycia mopa'],
    [55, 'Check the cleaning tray', 'Sprawdź tacę do mycia mopa'],
    [99, 'Check the cleaning tray', 'Sprawdź tacę do mycia mopa'],
    [53, 'Cleaning tray full', 'Taca do mycia mopa jest pełna wody'],
    [54, 'Mop mount fell off', 'Odpadło mocowanie mopa'],
    [46, 'Check the dust bag', 'Sprawdź worek na kurz'],
    [57, 'Dock brush error', 'Błąd szczotki stacji'],
    [59, 'Main wheels jammed', 'Zablokowane główne koła'],
    [60, 'Omnidirectional wheel jammed', 'Zablokowane kółko skrętne'],
    [61, 'Check that the LiDAR can move up and down', 'Wieżyczka lasera nie może się podnieść lub opuścić'],
    [62, 'Check the water filter of the dock', 'Sprawdź filtr wody w stacji'],
    [85, 'Mop mount not installed', 'Brak mocowania mopa'],
    [95, 'Attaching the mop mount failed', 'Nie udało się założyć mocowania mopa'],
    [97, 'Check the cleaning solution', 'Sprawdź płyn do mycia podłóg'],
    [98, 'LiDAR dirty', 'Zabrudzona wieżyczka lasera'],
    [100, 'Internal error', 'Błąd wewnętrzny'],
    [105, 'Internal error', 'Błąd wewnętrzny'],
    [110, 'Internal error', 'Błąd wewnętrzny'],
  ])('names error %i as the Roborock app does', (code, english, polish) => {
    expect(errorName(code, en)).toBe(english);
    expect(errorName(code, pl)).toBe(polish);
  });

  it('keeps the number of the codes of other models', () => {
    for (const code of [64, 71, 86, 111, 200]) {
      expect(errorName(code, en)).toBe(`Vacuum error (${code})`);
    }
  });

  it('names error codes and keeps the number of the others', () => {
    expect(errorName(38, en)).toBe('Check the clean water tank');
    expect(errorName(38, pl)).toBe('Sprawdź zbiornik czystej wody');
    expect(errorName(999, en)).toBe('Vacuum error (999)');
    expect(errorName(33, pl)).toBe('Błąd robota (33)');
    expect(formatError(0, en)).toBe('None');
    expect(formatError(0, pl)).toBe('Brak');
    expect(formatError(5, en)).toBe('Main brush jammed');
  });
});

/** An area added during a clean, as the robot reported it: its "room" is 36. */
const added = (kind: number, id = 36) => [
  event('supplement_clean_start', { '611': kind }),
  event('segment_enter', { '2': id }),
  event('segment_clean_start', { '2': id }),
  event('segment_skipped', { '2': id }),
  event('segment_clean_end', { '2': id }),
  event('supplement_clean_end'),
];

describe('an added area', () => {
  it('is the ids of the rooms between the start and the end of an added area', () => {
    expect(addedAreas(added(1), {})).toEqual(new Set([36]));
    expect(addedAreas(added(1), rooms)).toEqual(new Set([36]));
  });

  it('lasts to the end of the steps while it runs', () => {
    expect(addedAreas(added(1).slice(0, 3), {})).toEqual(new Set([36]));
    expect(addedAreas(added(1).slice(0, 2), {})).toEqual(new Set([36]));
  });

  it('is no room of the map, nor an id also used outside it', () => {
    expect(addedAreas(added(1, 16), rooms)).toEqual(new Set());
    const zone = event('segment_clean_start', { '2': 36 });
    expect(addedAreas([zone, ...added(1)], {})).toEqual(new Set());
    expect(addedAreas([...added(1), zone], {})).toEqual(new Set());
  });

  it('is not another kind of supplement clean', () => {
    expect(addedAreas(added(5), {})).toEqual(new Set());
    expect(cleanTarget({ room_id: 36, rooms: {}, events: added(5) }, en)).toEqual({
      kind: 'room',
      room: 'Room 36',
    });
    expect(eventLabel(added(5)[2], withAreaNames({}, added(5), en), en)).toBe('Start: Room 36');
  });

  it.each([
    ['en', en, 'Added area', ['Entering room: Added area', 'Start: Added area', 'Skipped: Added area', 'End: Added area']],
    ['pl', pl, 'Dodany obszar', [
      'Wjazd do pokoju: Dodany obszar',
      'Początek: Dodany obszar',
      'Pominięto: Dodany obszar',
      'Koniec: Dodany obszar',
    ]],
  ])('is what the clean works on and names its steps (%s)', (_, t, name, steps) => {
    for (const map of [rooms, {}]) {
      const events = added(1);
      expect(cleanTarget({ room_id: 36, rooms: map, events }, t)).toEqual({ kind: 'added', room: name });
      const names = withAreaNames(map, events, t);
      expect(events.slice(1, 5).map((step) => eventLabel(step, names, t))).toEqual(steps);
    }
  });

  it('leaves an id outside it a zone', () => {
    const events = [event('segment_clean_start', { '2': 41 }), ...added(1)];
    expect(cleanTarget({ room_id: 41, rooms: {}, events }, en)).toEqual({ kind: 'zone', room: null });
    expect(withAreaNames({}, events, en)).toEqual({ '36': 'Added area', '41': 'Area' });
  });

  it('is not counted among the areas of a zone clean, whatever its id', () => {
    const events = [event('segment_clean_start', { '2': 41 }), ...added(1, 42)];
    expect(withAreaNames({}, events, en)).toEqual({ '41': 'Area', '42': 'Added area' });
  });

  it('says what a room, or nothing, is', () => {
    expect(cleanTarget({ room_id: 16, rooms, events: [] }, en)).toEqual({ kind: 'room', room: 'Kitchen' });
    expect(cleanTarget({ room_id: null, rooms, events: [] }, en)).toEqual({ kind: null, room: null });
  });
});

describe('step texts', () => {
  it('names rooms without declining them', () => {
    expect(label('segment_clean_start', { '2': 17 })).toBe('Start: Living room');
    expect(label('segment_clean_end', { '2': 17 })).toBe('End: Living room');
    expect(label('segment_clean_start', { '2': 17 }, pl)).toBe('Początek: Living room');
    expect(label('segment_clean_end', { '2': 18 }, pl)).toBe('Koniec: Pokój 18');
    expect(label('segment_skipped', { '2': 16 })).toBe('Skipped: Kitchen');
    expect(label('segment_skipped', { '2': 16 }, pl)).toBe('Pominięto: Kitchen');
    expect(label('segment_enter', { '2': 16 })).toBe('Entering room: Kitchen');
  });

  it('does without a room when the step names none', () => {
    expect(label('segment_clean_start')).toBe('Room clean start');
    expect(label('segment_clean_end')).toBe('Room clean end');
    expect(label('segment_skipped')).toBe('Room skipped');
    expect(label('segment_enter')).toBe('Entering room');
  });

  it('shows an unknown type with its number', () => {
    expect(eventLabel(event('unknown', { '2': 16 }, 99), rooms, en)).toBe('Unknown step (99)');
    expect(eventLabel(event('from_the_future', {}, 123), rooms, pl)).toBe('Nieznany krok (123)');
  });

  it('closes the task with a finished clean', () => {
    expect(label('task_end')).toBe('Cleaning finished');
    expect(label('task_end', {}, pl)).toBe('Sprzątanie zakończone');
  });

  it('names the error of an error step', () => {
    expect(label('error', { '311': 38 })).toBe('Check the clean water tank');
    expect(label('error', { '311': 38 }, pl)).toBe('Sprawdź zbiornik czystej wody');
    expect(label('error', { '311': 200 })).toBe('Vacuum error (200)');
    expect(label('error')).toBe('Vacuum error');
    expect(label('error', { '311': 0 })).toBe('Vacuum error');
  });

  it('gives the reason of a failed mop wash', () => {
    expect(label('mop_wash_end', { '531': 10 })).toBe(
      'Mop wash not finished: clean water tank not in place',
    );
    expect(label('mop_wash_end', { '531': -1 }, pl)).toBe(
      'Mycie mopa nieukończone: nieznana przyczyna',
    );
    expect(label('mop_wash_end', { '531': 77 })).toBe('Mop wash not finished: code 77');
    expect(label('mop_wash_end', { '531': 0 })).toBe('Mop wash end');
    expect(label('mop_wash_end')).toBe('Mop wash end');
  });

  it('tells a pause and the automatic suction changes apart', () => {
    expect(label('state_change', { '111': 18, '112': 10 })).toBe('Paused');
    expect(label('state_change', { '111': 18, '112': 10 }, pl)).toBe('Wstrzymane');
    expect(label('state_change', { '111': 8, '112': 10 })).toBe('State change');
    expect(label('state_change', { '112': 6 })).toBe('State change');
    expect(label('parameter_change', { '221': 3 })).toBe('Deep cleaning around pet supplies');
    expect(label('parameter_change', { '221': 4 })).toBe('Suction lowered for Do Not Disturb');
    expect(label('parameter_change', { '221': 0 })).toBe('Parameters changed');
  });

  it('names the state changes worth showing', () => {
    expect(label('state_change', { '112': 12 })).toBe('Vacuum error');
    expect(label('state_change', { '112': 12 }, pl)).toBe('Błąd robota');
    expect(label('state_change', { '112': 4 })).toBe('Remote control');
    expect(label('state_change', { '112': 4 }, pl)).toBe('Zdalne sterowanie');
    expect(label('state_change', { '112': 39 })).toBe('Remote control to pick up items');
    expect(label('state_change', { '112': 39 }, pl)).toBe(
      'Zdalne sterowanie, żeby podnieść przedmioty',
    );
    const low = { '111': 5, '112': 26, '1': 14 };
    expect(label('state_change', low)).toBe('Low battery, returning to charge');
    expect(label('state_change', low, pl)).toBe('Słaba bateria, powrót na ładowanie');
  });

  it('uses the name of the type otherwise', () => {
    expect(label('clean_start')).toBe('Cleaning started');
    expect(label('mop_wash_start', {}, pl)).toBe('Mycie mopa');
    expect(label('clean_resume', { '131': 2 })).toBe('Cleaning');
  });
});

/** The line under a step, a start as it says all of its own settings. */
const lineOf = (step: TimelineEvent, t = en, gentle = false) => {
  const said = startSettings([{ head: step, steps: [] }], step, gentle).get(step);
  return said === undefined ? stepDetail(step, t, gentle) : startDetail(said, t, gentle);
};

describe('detail lines', () => {
  const detail = (type: string, values?: Record<string, number>, t = en) =>
    lineOf(event(type, values), t);

  it.each([
    ['mop_wash_start', '521', 0, 'Low water', 'Mała ilość wody'],
    ['mop_wash_start', '521', 1, 'Medium water', 'Średnia ilość wody'],
    ['mop_wash_start', '521', 2, 'High water', 'Duża ilość wody'],
    ['mop_wash_start', '521', 8, 'Super deep', 'Ultragłębokie'],
    ['mop_wash_start', '521', 10, 'Automatic water', 'Automatyczna ilość wody'],
    ['dust_collection_start', '541', 0, 'Automatic', 'Automatyczne'],
    ['dust_collection_start', '541', 1, 'Light', 'Lekkie'],
    ['dust_collection_start', '541', 2, 'Medium', 'Średnie'],
    ['dust_collection_start', '541', 3, 'Turbo', 'Turbo'],
    ['dust_collection_start', '541', 4, 'Max', 'Maksymalne'],
  ])('names the mode of %s, field %s = %i', (type, field, code, english, polish) => {
    expect(detail(type, { [field]: code })).toBe(english);
    expect(detail(type, { [field]: code }, pl)).toBe(polish);
  });

  it('shows other dust modes as their number', () => {
    expect(detail('dust_collection_start', { '541': 9 })).toBe('9');
    expect(detail('dust_collection_start')).toBeNull();
  });

  it.each([3, 6, 7, 9, 11, 99])('shows no detail for a wash mode the app does not name (%i)', (mode) => {
    expect(detail('mop_wash_start', { '521': mode })).toBeNull();
  });

  it('shows no detail for a mop wash without a mode', () => {
    expect(detail('mop_wash_start')).toBeNull();
  });

  it('titles the wash modes 12, 13 and 14', () => {
    const titles = [
      [12, "Draining the vacuum's tank", 'Opróżnianie zbiornika robota'],
      [13, 'Autonomous mop washing at the dock', 'Automatyczne mycie mopa w stacji'],
      [14, "Refilling the vacuum's tank", 'Uzupełnianie wody w zbiorniku robota'],
    ] as const;
    for (const [mode, english, polish] of titles) {
      expect(label('mop_wash_start', { '521': mode })).toBe(english);
      expect(label('mop_wash_start', { '521': mode }, pl)).toBe(polish);
      expect(detail('mop_wash_start', { '521': mode })).toBeNull();
    }
    expect(label('mop_wash_start', { '521': 3 })).toBe('Mop wash');
    expect(label('mop_wash_start', { '521': 3 }, pl)).toBe('Mycie mopa');
    expect(label('mop_wash_start', { '521': 10 }, pl)).toBe('Mycie mopa');
  });

  it('names a water level of the slider', () => {
    const values = { '3': 4, '4': 35, '5': 0 };
    expect(detail('segment_clean_start', values)).toBe(
      'Vac & Mop, suction: max, water: medium, 15, route: standard',
    );
    expect(detail('segment_clean_start', values, pl)).toBe(
      'Odkurzanie i mopowanie, ssanie: maksymalne, woda: średnio, 15, trasa: standardowa',
    );
  });

  it.each([
    [21, 1, 'slight'],
    [23, 3, 'slight'],
    [24, 4, 'low'],
    [27, 7, 'low'],
    [28, 8, 'fairly low'],
    [32, 12, 'fairly low'],
    [33, 13, 'medium'],
    [37, 17, 'medium'],
    [38, 18, 'fairly high'],
    [42, 22, 'fairly high'],
    [43, 23, 'high'],
    [47, 27, 'high'],
    [48, 28, 'extreme'],
    [50, 30, 'extreme'],
  ])('names water %i as step %i of %s', (value, level, name) => {
    expect(detail('segment_clean_start', { '4': value })).toBe(
      `Vac & Mop, water: ${name}, ${level}`,
    );
  });

  it.each([
    [21, 'bardzo mało'],
    [24, 'mało'],
    [28, 'dość mało'],
    [33, 'średnio'],
    [38, 'dość dużo'],
    [43, 'dużo'],
    [48, 'bardzo dużo'],
  ])('names the range of water %i in Polish', (value, name) => {
    expect(detail('segment_clean_start', { '4': value }, pl)).toBe(
      `Odkurzanie i mopowanie, woda: ${name}, ${value - 20}`,
    );
  });

  it('names water 5 and 8 in Polish', () => {
    expect(detail('segment_clean_start', { '4': 8 }, pl)).toBe(
      'Odkurzanie i mopowanie, woda: bardzo dużo',
    );
    expect(detail('segment_clean_start', { '4': 5 }, pl)).toBe(
      'Odkurzanie i mopowanie, woda: minimum',
    );
  });

  it('leaves values outside the slider as they were', () => {
    expect(detail('segment_clean_start', { '4': 20 })).toBe('Vac & Mop, water: 20');
    expect(detail('segment_clean_start', { '4': 51 })).toBe('Vac & Mop, water: 51');
    expect(detail('segment_clean_start', { '4': 7 })).toBe('Vac & Mop, water: custom');
    expect(detail('segment_clean_start', { '4': 2 })).toBe('Vac & Mop, water: standard');
    expect(detail('segment_clean_start', { '4': 0 })).toBe('Vacuum, water: off');
    for (const value of [Number.NaN, -3, 25.5]) {
      expect(() => detail('segment_clean_start', { '4': value })).not.toThrow();
    }
    expect(detail('segment_clean_start', { '4': -3 })).toBe('Vac & Mop, water: -3');
  });

  it('names suction 5 as off', () => {
    expect(detail('segment_clean_start', { '3': 5 })).toBe('Mop, suction: off (mop only)');
    expect(detail('segment_clean_start', { '3': 5 }, pl)).toBe(
      'Mopowanie, ssanie: wyłączone (tylko mopowanie)',
    );
  });

  it('lists the settings of a room', () => {
    const values = { '2': 16, '3': 4, '4': 2, '5': 0, '6': 2 };
    expect(detail('segment_clean_start', values)).toBe(
      'Vac & Mop, suction: max, water: standard, route: standard, passes: 2',
    );
    expect(detail('segment_clean_start', values, pl)).toBe(
      'Odkurzanie i mopowanie, ssanie: maksymalne, woda: standardowo, trasa: standardowa, przejazdy: 2',
    );
  });

  it.each([
    [
      { '3': 9, '5': 1 },
      'Odkurzanie i mopowanie, ssanie: wyłączone, szczotka uniesiona, trasa: dokładna',
    ],
    [{ '5': 4 }, 'Odkurzanie i mopowanie, trasa: szybka'],
  ])('agrees with the Polish labels for %j', (values, text) => {
    expect(detail('segment_clean_start', values, pl)).toBe(text);
  });

  it('shows unconfirmed settings as their number and leaves out missing ones', () => {
    expect(detail('segment_clean_start', { '3': 42, '4': 51, '5': 9 })).toBe(
      'Vac & Mop, suction: 42, water: 51, route: 9',
    );
    expect(detail('segment_clean_start', { '4': 0 }, pl)).toBe('Odkurzanie, woda: wyłączona');
    expect(detail('segment_clean_start', { '2': 16 })).toBeNull();
  });

  it('lists the settings of a clean under its start', () => {
    const values = { '251': 2, '252': 3, '3': 4, '4': 0, '5': 0, '6': 2 };
    expect(detail('clean_start', values)).toBe(
      'Vacuum, suction: max, water: off, route: standard, passes: 2',
    );
    expect(detail('clean_start', { '252': 1 })).toBeNull();
  });

  it('names a start in SmartPlan alone', () => {
    const values = { '251': 2, '252': 3, '3': 10, '4': 9, '5': 6 };
    expect(detail('clean_start', values)).toBe('SmartPlan');
    expect(detail('clean_start', values, pl)).toBe('SmartPlan');
  });

  it('names a start with custom settings alone', () => {
    const values = { '3': 6, '4': 25, '5': 0, '6': 2 };
    expect(detail('segment_clean_start', values)).toBe('Customize');
    expect(detail('segment_clean_start', values, pl)).toBe('Własne ustawienia');
  });

  it('names the mode of the real clean first', () => {
    const biuro = { '2': 4, '421': 2, '3': 2, '4': 2, '5': 0, '6': 1, '422': 9 };
    expect(detail('segment_clean_start', biuro)).toBe(
      'Vac & Mop, suction: balanced, water: standard, route: standard',
    );
    expect(detail('segment_clean_start', biuro, pl)).toBe(
      'Odkurzanie i mopowanie, ssanie: zrównoważone, woda: standardowo, trasa: standardowa',
    );
    const kuchnia = { '2': 3, '421': 0, '3': 4, '4': 25, '5': 0, '6': 1, '422': 14 };
    expect(detail('segment_clean_start', kuchnia)).toBe(
      'Vac & Mop, suction: max, water: low, 5, route: standard',
    );
    expect(detail('segment_clean_start', kuchnia, pl)).toBe(
      'Odkurzanie i mopowanie, ssanie: maksymalne, woda: mało, 5, trasa: standardowa',
    );
    for (const id of [6, 1]) {
      const room = { ...kuchnia, '2': id, '6': 2 };
      expect(detail('segment_clean_start', room)).toBe(
        'Vac & Mop, suction: max, water: low, 5, route: standard, passes: 2',
      );
      expect(detail('segment_clean_start', room, pl)).toBe(
        'Odkurzanie i mopowanie, ssanie: maksymalne, woda: mało, 5, trasa: standardowa, przejazdy: 2',
      );
    }
  });

  it('names water 7 as a custom mop value in Polish', () => {
    expect(detail('segment_clean_start', { '4': 7 }, pl)).toBe(
      'Odkurzanie i mopowanie, woda: własna ilość',
    );
  });

  it('names mop only with its settings', () => {
    const values = { '3': 5, '4': 25, '5': 0 };
    expect(detail('segment_clean_start', values)).toBe(
      'Mop, suction: off (mop only), water: low, 5, route: standard',
    );
    expect(detail('segment_clean_start', values, pl)).toBe(
      'Mopowanie, ssanie: wyłączone (tylko mopowanie), woda: mało, 5, trasa: standardowa',
    );
  });

  it('leaves out a pass count of 0 and shows any other', () => {
    expect(detail('segment_clean_start', { '3': 2, '4': 2, '5': 0, '6': 0 })).toBe(
      'Vac & Mop, suction: balanced, water: standard, route: standard',
    );
    expect(detail('segment_clean_start', { '3': 2, '6': 4 })).toBe(
      'Vac & Mop, suction: balanced, passes: 4',
    );
  });

  // Seen in the app's code only.
  it('shows nothing under a start with field 10 and no setting', () => {
    expect(detail('segment_clean_start', { '10': 1, '6': 2 })).toBeNull();
  });

  it('shows only the passes when the robot reported no setting', () => {
    expect(detail('segment_clean_start', { '2': 16, '6': 2 })).toBe('Passes: 2');
    expect(detail('segment_clean_start', { '2': 16, '6': 2 }, pl)).toBe('Przejazdy: 2');
  });

  it('names vacuum then mop for a clean start', () => {
    const values = { '252': 1, '8': 1, '6': 2 };
    expect(detail('clean_start', values)).toBe('Vac followed by Mop, passes: 2');
    expect(detail('clean_start', values, pl)).toBe('Odkurzanie, potem mopowanie, przejazdy: 2');
  });

  it('lists the settings of a whole flat', () => {
    expect(detail('clean_start', { '252': 1, '3': 2, '4': 2, '5': 0, '6': 1 })).toBe(
      'Vac & Mop, suction: balanced, water: standard, route: standard',
    );
  });

  it('has none for other steps', () => {
    expect(detail('segment_enter', { '3': 4, '521': 2 })).toBeNull();
  });
});

describe('suction 5 of a step', () => {
  const start = event('segment_clean_start', { '2': 16, '3': 5, '4': 25, '5': 0 });
  // From Vac & Mop with balanced suction to the same with suction 5.
  const change = event('parameter_set', { '211': 1, '212': 0x10192, '213': 0x10195 });

  it('is gentle, in Vac & Mop, on a vacuum without the mode Mop', () => {
    expect(lineOf(start, en, true)).toBe('Vac & Mop, suction: gentle, water: low, 5, route: standard');
    expect(lineOf(start, pl, true)).toBe(
      'Odkurzanie i mopowanie, ssanie: delikatne, woda: mało, 5, trasa: standardowa',
    );
    // The mode stays, so only its settings changed.
    expect(eventLabel(change, rooms, en, true)).toBe('Suction and water changed by hand');
    expect(lineOf(change, en, true)).toBe('Switch to suction: gentle, water: low, 5, route: standard');
  });

  it('keeps the mode of a change away from it only where it is gentle', () => {
    const away = event('parameter_set', { '211': 1, '212': 0x10195, '213': 0x10192 });
    expect(eventLabel(away, rooms, en, true)).toBe('Suction and water changed by hand');
    expect(lineOf(away, en, true)).toBe('Switch to suction: balanced, water: low, 5, route: standard');
    expect(eventLabel(away, rooms, en)).toBe('Cleaning mode changed by hand');
  });

  it('is off, in Mop, on the others', () => {
    expect(lineOf(start, en)).toBe('Mop, suction: off (mop only), water: low, 5, route: standard');
    expect(eventLabel(change, rooms, en)).toBe('Cleaning mode changed by hand');
    expect(lineOf(change, en)).toBe('Mop, suction: off (mop only), water: low, 5, route: standard');
  });
});

describe('settings steps', () => {
  const detail = (values: Record<string, number>, t = en) =>
    lineOf(event('parameter_set', values), t);
  const mode = { '211': 1, '212': 71834, '213': 65938 };
  const params = { '211': 1, '212': 65938, '213': 65940 };
  const count = { '6': 2, '211': 1 };

  it('words the three steps of a real clean as the app does, in Polish', () => {
    expect(label('parameter_set', mode, pl)).toBe('Ręczna zmiana trybu sprzątania');
    expect(detail(mode, pl)).toBe(
      'Odkurzanie i mopowanie, ssanie: zrównoważone, woda: mało, 5, trasa: standardowa',
    );
    expect(label('parameter_set', params, pl)).toBe('Ręczna zmiana mocy ssania i ilości wody');
    expect(detail(params, pl)).toBe(
      'Ssanie: maksymalne, woda: mało, 5, trasa: standardowa',
    );
    expect(label('parameter_set', count, pl)).toBe('Ręczna zmiana liczby przejazdów');
    expect(detail(count, pl)).toBe('Przejazdy: 2');
  });

  it('words them in English', () => {
    expect(label('parameter_set', mode)).toBe('Cleaning mode changed by hand');
    expect(detail(mode)).toBe('Vac & Mop, suction: balanced, water: low, 5, route: standard');
    expect(label('parameter_set', params)).toBe('Suction and water changed by hand');
    expect(detail(params)).toBe('Switch to suction: max, water: low, 5, route: standard');
    expect(label('parameter_set', count)).toBe('Number of passes changed by hand');
    expect(detail(count)).toBe('Switch to ×2');
  });

  it('words the changes made by voice', () => {
    const voice = (values: Record<string, number>) => ({ ...values, '211': 2 });
    expect(label('parameter_set', voice(mode))).toBe('Cleaning mode changed by voice');
    expect(label('parameter_set', voice(params))).toBe(
      'Suction or water changed by voice',
    );
    expect(label('parameter_set', voice(count))).toBe('Number of passes changed by voice');
    expect(label('parameter_set', voice(count), pl)).toBe('Głosowa zmiana liczby przejazdów');
    expect(label('parameter_set', voice(mode), pl)).toBe('Głosowa zmiana trybu sprzątania');
    expect(label('parameter_set', voice(params), pl)).toBe(
      'Głosowa zmiana mocy ssania lub ilości wody',
    );
  });

  // Seen in the app's code only.
  it.each([
    [{ '8': 1 }, 'Vac followed by Mop', 'Odkurzanie, potem mopowanie'],
    [{ '5': 6 }, 'SmartPlan', 'SmartPlan'],
    [{ '4': 4, '6': 2 }, 'Customize', 'Własne ustawienia'],
    [{ '212': 65938, '213': 67986, '6': 2 }, 'Customize', 'Własne ustawienia'], // route 2 only
    [{ '212': 65938, '213': 71834, '6': 2 }, 'SmartPlan', 'SmartPlan'],
  ])('names the flow of %j alone', (values, english, polish) => {
    expect(detail(values)).toBe(english);
    expect(detail(values, pl)).toBe(polish);
  });

  // Seen in the app's code only.
  it.each([
    [
      { '212': 0x10192, '213': 0x10002 },
      'Vacuum, suction: balanced, water: off, route: standard',
      'Odkurzanie, ssanie: zrównoważone, woda: wyłączona, trasa: standardowa',
    ],
    [
      { '212': 0x10192, '213': 0x10195, '6': 2 },
      'Mop, suction: off (mop only), water: low, 5, route: standard, passes: 2',
      'Mopowanie, ssanie: wyłączone (tylko mopowanie), woda: mało, 5, trasa: standardowa, przejazdy: 2',
    ],
  ])('names the flow of %j with its settings', (values, english, polish) => {
    expect(detail(values)).toBe(english);
    expect(detail(values, pl)).toBe(polish);
  });

  it('adds the passes to new settings, and leaves out 0', () => {
    expect(detail({ ...mode, '6': 2 })).toBe(
      'Vac & Mop, suction: balanced, water: low, 5, route: standard, passes: 2',
    );
    expect(detail({ ...mode, '6': 0 })).toBe(
      'Vac & Mop, suction: balanced, water: low, 5, route: standard',
    );
    expect(detail({ ...params, '6': 1 }, pl)).toBe(
      'Ssanie: maksymalne, woda: mało, 5, trasa: standardowa, przejazdy: 1',
    );
    expect(detail({ ...params, '6': 0 })).toBe(
      'Switch to suction: max, water: low, 5, route: standard',
    );
  });

  // Seen in the app's code only.
  it('names a smart mode alone when only its settings change', () => {
    expect(detail({ '212': 71834, '213': 72090, '6': 2 })).toBe('Switch to SmartPlan');
    expect(detail({ '212': 71834, '213': 72090 }, pl)).toBe('SmartPlan');
  });

  // Seen in the app's code only.
  it('lists only the settings a room start changed', () => {
    expect(label('parameter_set', { '3': 4 })).toBe(
      'Suction and water changed by hand',
    );
    expect(detail({ '3': 4 })).toBe('Switch to suction: max');
    expect(detail({ '3': 4, '6': 2 })).toBe('Switch to suction: max, passes: 2');
    expect(detail({ '4': 35, '5': 0 }, pl)).toBe(
      'Woda: średnio, 15, trasa: standardowa',
    );
  });

  // Seen in the app's code only.
  it('titles a customised room mode without a detail', () => {
    expect(label('parameter_set', { '214': 0, '211': 2 })).toBe('Room settings changed');
    expect(label('parameter_set', { '214': 0 }, pl)).toBe('Ustawienie własnego trybu sprzątania pokoju');
    expect(detail({ '214': 0 })).toBeNull();
  });

  it('keeps the plain title and no detail for a step the app hides', () => {
    expect(label('parameter_set')).toBe('Settings changed');
    expect(detail({})).toBeNull();
    expect(detail({ '212': 65938, '213': 65938 })).toBeNull();
  });
});

describe('the start of a clean', () => {
  it.each([
    [1, 'Whole home cleaning started', 'Początek sprzątania całego domu'],
    [2, 'Zone cleaning started', 'Początek sprzątania strefowego'],
    [3, 'Room cleaning started', 'Początek sprzątania wybranych pokoi'],
  ])('names the kind %i', (kind, english, polish) => {
    expect(label('clean_start', { '252': kind })).toBe(english);
    expect(label('clean_start', { '252': kind }, pl)).toBe(polish);
  });

  it('stays general for another kind', () => {
    expect(label('clean_start', { '252': 9 })).toBe('Cleaning started');
  });

  it('reads SmartPlan from the start of the real clean with its sibling event', () => {
    const sibling = event('clean_start', { '8': 0 });
    const start = event('clean_start', { '251': 2, '252': 3, '3': 10, '4': 9, '5': 6 });
    const [group] = groupSteps([sibling, start]);
    expect(lineOf(group.head as TimelineEvent, en)).toBe('SmartPlan');
    expect(lineOf(group.head as TimelineEvent, pl)).toBe('SmartPlan');
  });

  it('reads vacuum then mop from the sibling event of the same second', () => {
    const sibling = event('clean_start', { '8': 1 });
    const start = event('clean_start', { '252': 1, '6': 2 });
    const [group] = groupSteps([start, sibling]);
    expect(lineOf(group.head as TimelineEvent, pl)).toBe(
      'Odkurzanie, potem mopowanie, przejazdy: 2',
    );
  });
});

describe('the types of a clean', () => {
  it('words the names it has texts for', () => {
    expect(typeName('start_type', 'app', en)).toBe('App');
    expect(typeName('clean_type', 'select_zone', pl)).toBe('Wybrane pokoje');
    expect(typeName('finish_reason', 'finished_cleaning', en, 5)).toBe('Cleaning finished');
  });

  it('names a zone clean as the Roborock app does', () => {
    expect(typeName('clean_type', 'draw_zone', en)).toBe('Zone cleaning');
    expect(typeName('clean_type', 'draw_zone', pl)).toBe('Sprzątanie strefowe');
  });

  it('adds the code of a type it cannot name, if there is one', () => {
    expect(typeName('start_type', 'unknown', en, 77)).toBe('Unknown (77)');
    expect(typeName('start_type', 'unknown', en, null)).toBe('Unknown');
    expect(typeName('start_type', 'unknown', en)).toBe('Unknown');
  });

  it('words the finish reasons and start types the library lacks, from their code', () => {
    expect(typeName('finish_reason', 'unknown', en, 78)).toBe('Cleaning finished');
    expect(typeName('finish_reason', 'unknown', en, 79)).toBe('Cleaning finished');
    expect(typeName('start_type', 'unknown', en, 19)).toBe('Button on the dock');
    expect(typeName('start_type', 'unknown', en, 121)).toBe('Matter');
    expect(typeName('start_type', 'unknown', en, 822)).toBe('Voice routine');
    expect(typeName('start_type', 'unknown', en, 823)).toBe('Routine');
    expect(typeName('start_type', 'unknown', en, 824)).toBe('Scheduled routine');
    expect(typeName('start_type', 'unknown', pl, 19)).toBe('Przycisk na stacji');
    expect(typeName('start_type', 'unknown', pl, 822)).toBe('Rutyna głosowa');
    expect(typeName('start_type', 'unknown', pl, 823)).toBe('Rutyna');
    expect(typeName('start_type', 'unknown', pl, 824)).toBe('Rutyna z harmonogramu');
    expect(typeName('finish_reason', 'unknown', pl, 78)).toBe('Sprzątanie zakończone');
    // A code without a text stays a number.
    expect(typeName('start_type', 'unknown', en, 77)).toBe('Unknown (77)');
  });

  it('says a finish reason that stopped the clean could not continue it', () => {
    for (const name of ['breakpoint', 'breakpoint_2', 'breakpoint_4']) {
      expect(typeName('finish_reason', name, en)).toBe('Could not continue cleaning');
      expect(typeName('finish_reason', name, pl)).toBe('Nie udało się wznowić sprzątania');
    }
  });

  it('keeps a name without a text readable', () => {
    expect(typeName('finish_reason', 'ran_out_of_time', en, 99)).toBe('Ran out of time');
  });

  it('shows a dash for a type the robot did not report', () => {
    expect(typeName('clean_type', null, en, 3)).toBe(DASH);
  });
});
