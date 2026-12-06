import type { TimelineEvent } from '../data/types';
import { createTranslator } from '../i18n';
import { dayLabel, formatTime } from './dates';
import {
  errorName,
  eventLabel,
  formatError,
  roomName,
  stepDetail,
  typeName,
  withAreaNames,
} from './labels';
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
    expect(formatDuration(3600, pl)).toBe('1 godz.');
    expect(formatDuration(5400, en)).toBe('1 h 30 min');
    expect(formatDuration(5400, pl)).toBe('1 godz. 30 min');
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

  it('names error codes and keeps the number of the others', () => {
    expect(errorName(38, en)).toBe('Check the clean water tank');
    expect(errorName(38, pl)).toBe('Brak wody w zbiorniku czystej wody');
    expect(errorName(999, en)).toBe('Robot error (999)');
    expect(errorName(33, pl)).toBe('Błąd robota (33)');
    expect(formatError(0, en)).toBe('None');
    expect(formatError(0, pl)).toBe('Brak');
    expect(formatError(5, en)).toBe('Main brush jammed');
  });
});

describe('step texts', () => {
  it('names rooms without declining them', () => {
    expect(label('segment_clean_start', { '2': 17 })).toBe('Start: Living room');
    expect(label('segment_clean_end', { '2': 17 })).toBe('End: Living room');
    expect(label('segment_clean_start', { '2': 17 }, pl)).toBe('Początek: Living room');
    expect(label('segment_clean_end', { '2': 18 }, pl)).toBe('Koniec: Pokój 18');
    expect(label('segment_skipped', { '2': 16 })).toBe('Room skipped: Kitchen');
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
    expect(label('error', { '311': 38 }, pl)).toBe('Brak wody w zbiorniku czystej wody');
    expect(label('error', { '311': 200 })).toBe('Robot error (200)');
    expect(label('error')).toBe('Robot error');
    expect(label('error', { '311': 0 })).toBe('Robot error');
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
    expect(label('state_change', { '111': 18, '112': 10 }, pl)).toBe('Pauza');
    expect(label('state_change', { '111': 8, '112': 10 })).toBe('State change');
    expect(label('state_change', { '112': 6 })).toBe('State change');
    expect(label('parameter_change', { '221': 3 })).toBe('Deep cleaning around pet supplies');
    expect(label('parameter_change', { '221': 4 })).toBe('Suction lowered for Do Not Disturb');
    expect(label('parameter_change', { '221': 0 })).toBe('Parameters changed');
  });

  it('names the state changes worth showing', () => {
    expect(label('state_change', { '112': 12 })).toBe('Robot error');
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

describe('detail lines', () => {
  const detail = (type: string, values?: Record<string, number>, t = en) =>
    stepDetail(event(type, values), t);

  it.each([
    ['mop_wash_start', '521', 0, 'Light', 'Oszczędzanie wody'],
    ['mop_wash_start', '521', 1, 'Balanced', 'Zrównoważone'],
    ['mop_wash_start', '521', 2, 'Deep', 'Dogłębne'],
    ['mop_wash_start', '521', 8, 'Super deep', 'Ultragłębokie'],
    ['mop_wash_start', '521', 10, 'Smart', 'Inteligentne'],
    ['dust_collection_start', '541', 0, 'Smart', 'Inteligentne'],
    ['dust_collection_start', '541', 1, 'Light', 'Lekkie'],
    ['dust_collection_start', '541', 2, 'Balanced', 'Zrównoważone'],
    ['dust_collection_start', '541', 3, 'Turbo', 'Turbo'],
    ['dust_collection_start', '541', 4, 'Max', 'Maks.'],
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
      [12, 'On-board dirty water tank draining', 'Pokładowy zbiornik brudnej wody na osuszanie'],
      [13, 'Autonomous mop washing at the dock', 'Automatyczne mycie mopa w stacji dokującej'],
      [14, 'Robot water tank refilling', 'Uzupełnianie wody w zbiorniku na wodę robota'],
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
    const values = { '3': 4, '4': 35, '5': 6 };
    expect(detail('segment_clean_start', values)).toBe(
      'Suction: max, mop: level 15 (medium), route: smart',
    );
    expect(detail('segment_clean_start', values, pl)).toBe(
      'Tryb ssania: maksymalny, mop: poziom 15 (średni), tryb trasy: inteligentny',
    );
  });

  it.each([
    [21, 1, 'slight'],
    [23, 3, 'slight'],
    [24, 4, 'low'],
    [27, 7, 'low'],
    [28, 8, 'gentle'],
    [32, 12, 'gentle'],
    [33, 13, 'medium'],
    [37, 17, 'medium'],
    [38, 18, 'moderate'],
    [42, 22, 'moderate'],
    [43, 23, 'high'],
    [47, 27, 'high'],
    [48, 28, 'extreme'],
    [50, 30, 'extreme'],
  ])('names water %i as level %i (%s)', (value, level, name) => {
    expect(detail('segment_clean_start', { '4': value })).toBe(`Mop: level ${level} (${name})`);
  });

  it.each([
    [21, 'bardzo niski'],
    [24, 'niski'],
    [28, 'umiarkowanie niski'],
    [33, 'średni'],
    [38, 'umiarkowanie duży'],
    [43, 'duży'],
    [48, 'bardzo duży'],
  ])('names the range of water %i in Polish', (value, name) => {
    expect(detail('segment_clean_start', { '4': value }, pl)).toBe(
      `Mop: poziom ${value - 20} (${name})`,
    );
  });

  it('keeps the Polish name of water 7', () => {
    expect(detail('segment_clean_start', { '4': 7 }, pl)).toBe('Mop: własne ustawienie');
  });

  it('leaves values outside the slider as they were', () => {
    expect(detail('segment_clean_start', { '4': 20 })).toBe('Mop: 20');
    expect(detail('segment_clean_start', { '4': 51 })).toBe('Mop: 51');
    expect(detail('segment_clean_start', { '4': 7 })).toBe('Mop: custom');
    expect(detail('segment_clean_start', { '4': 2 })).toBe('Mop: standard');
    expect(detail('segment_clean_start', { '4': 0 })).toBe('Mop: off');
    for (const value of [Number.NaN, -3, 25.5]) {
      expect(() => detail('segment_clean_start', { '4': value })).not.toThrow();
    }
    expect(detail('segment_clean_start', { '4': -3 })).toBe('Mop: -3');
  });

  it('names suction 5 as off', () => {
    expect(detail('segment_clean_start', { '3': 5 })).toBe('Suction: off (mop only)');
    expect(detail('segment_clean_start', { '3': 5 }, pl)).toBe(
      'Tryb ssania: wyłączony (tylko mopowanie)',
    );
  });

  it('lists the settings of a room', () => {
    const values = { '2': 16, '3': 4, '4': 2, '5': 0, '6': 2 };
    expect(detail('segment_clean_start', values)).toBe(
      'Suction: max, mop: standard, route: standard, passes: 2',
    );
    expect(detail('segment_clean_start', values, pl)).toBe(
      'Tryb ssania: maksymalny, mop: standard, tryb trasy: mop. ogólne, przejścia: 2',
    );
  });

  it.each([
    [{ '3': 9, '5': 2 }, 'Tryb ssania: wyłączony, szczotka uniesiona, tryb trasy: własny'],
    [{ '5': 6 }, 'Tryb trasy: inteligentny'],
  ])('agrees with the Polish labels for %j', (values, text) => {
    expect(detail('segment_clean_start', values, pl)).toBe(text);
  });

  it('shows unconfirmed settings as their number and leaves out missing ones', () => {
    expect(detail('segment_clean_start', { '3': 42, '4': 51, '5': 9 })).toBe(
      'Suction: 42, mop: 51, route: 9',
    );
    expect(detail('segment_clean_start', { '4': 0 }, pl)).toBe('Mop: wyłączony');
    expect(detail('segment_clean_start', { '2': 16 })).toBeNull();
  });

  it('lists the settings of a clean under its start', () => {
    const values = { '251': 2, '252': 3, '3': 4, '4': 0, '5': 0, '6': 2 };
    expect(detail('clean_start', values)).toBe('Suction: max, mop: off, route: standard, passes: 2');
    expect(detail('clean_start', { '252': 1 })).toBeNull();
  });

  it('has none for other steps', () => {
    expect(detail('segment_enter', { '3': 4, '521': 2 })).toBeNull();
  });
});

describe('settings steps', () => {
  const detail = (values: Record<string, number>, t = en) =>
    stepDetail(event('parameter_set', values), t);
  const mode = { '211': 1, '212': 71834, '213': 65938 };
  const params = { '211': 1, '212': 65938, '213': 65940 };
  const count = { '6': 2, '211': 1 };

  it('words the three steps of a real clean as the app does, in Polish', () => {
    expect(label('parameter_set', mode, pl)).toBe('Zmień tryb sprzątania ręcznie');
    expect(detail(mode, pl)).toBe(
      'Odk. i mop., tryb ssania: zrównoważony, mop: poziom 5 (niski), tryb trasy: mop. ogólne',
    );
    expect(label('parameter_set', params, pl)).toBe('Zmień moc ssania i przepływ wody ręcznie');
    expect(detail(params, pl)).toBe(
      'Przełącz na tryb ssania: maksymalny, mop: poziom 5 (niski), tryb trasy: mop. ogólne',
    );
    expect(label('parameter_set', count, pl)).toBe('Zmień liczbę sprzątań ręcznie');
    expect(detail(count, pl)).toBe('Przełącz na 2 raz(y)');
  });

  it('words them in English', () => {
    expect(label('parameter_set', mode)).toBe('Switch cleaning mode manually');
    expect(detail(mode)).toBe('Vac & Mop, suction: balanced, mop: level 5 (low), route: standard');
    expect(label('parameter_set', params)).toBe('Switch suction power and water flow manually');
    expect(detail(params)).toBe('Switch to suction: max, mop: level 5 (low), route: standard');
    expect(label('parameter_set', count)).toBe('Switch cleaning count manually');
    expect(detail(count)).toBe('Switch to 2 time(s)');
  });

  it('words the changes made by voice', () => {
    const voice = (values: Record<string, number>) => ({ ...values, '211': 2 });
    expect(label('parameter_set', voice(mode))).toBe('Switch cleaning mode via voice control');
    expect(label('parameter_set', voice(params))).toBe(
      'Switch suction power or water flow via voice control',
    );
    expect(label('parameter_set', voice(count))).toBe('Switch cleaning count via voice control');
    expect(label('parameter_set', voice(count), pl)).toBe(
      'Zmiana liczby czyszczeń za pomocą poleceń głosowych',
    );
    expect(label('parameter_set', voice(mode), pl)).toBe(
      'Przełączanie trybu czyszczenia za pomocą poleceń głosowych',
    );
    expect(label('parameter_set', voice(params), pl)).toBe(
      'Zmienianie siły ssania lub natężenia przepływu wody za pomocą poleceń głosowych',
    );
  });

  // Seen in the app's code only.
  it.each([
    [{ '8': 1 }, 'Vac followed by Mop', 'Odkurzanie i mop'],
    [{ '5': 6 }, 'SmartPlan', 'SmartPlan'],
    [{ '4': 4, '6': 2 }, 'Customize', 'Dostosuj'],
    [{ '212': 65938, '213': 67986, '6': 2 }, 'Customize', 'Dostosuj'], // route 2 only
    [{ '212': 65938, '213': 71834, '6': 2 }, 'SmartPlan', 'SmartPlan'],
  ])('names the flow of %j alone', (values, english, polish) => {
    expect(detail(values)).toBe(english);
    expect(detail(values, pl)).toBe(polish);
  });

  // Seen in the app's code only.
  it.each([
    [
      { '212': 0x10192, '213': 0x10002 },
      'Vacuum, suction: balanced, mop: off, route: standard',
      'Odkurzaj, tryb ssania: zrównoważony, mop: wyłączony, tryb trasy: mop. ogólne',
    ],
    [
      { '212': 0x10192, '213': 0x10195, '6': 2 },
      'Mop, suction: off (mop only), mop: level 5 (low), route: standard, passes: 2',
      'Mopowanie, tryb ssania: wyłączony (tylko mopowanie), mop: poziom 5 (niski), ' +
        'tryb trasy: mop. ogólne, przejścia: 2',
    ],
  ])('names the flow of %j with its settings', (values, english, polish) => {
    expect(detail(values)).toBe(english);
    expect(detail(values, pl)).toBe(polish);
  });

  it('adds the passes to new settings, and leaves out 0', () => {
    expect(detail({ ...mode, '6': 2 })).toBe(
      'Vac & Mop, suction: balanced, mop: level 5 (low), route: standard, passes: 2',
    );
    expect(detail({ ...mode, '6': 0 })).toBe(
      'Vac & Mop, suction: balanced, mop: level 5 (low), route: standard',
    );
    expect(detail({ ...params, '6': 1 }, pl)).toBe(
      'Przełącz na tryb ssania: maksymalny, mop: poziom 5 (niski), tryb trasy: mop. ogólne, ' +
        'przejścia: 1',
    );
    expect(detail({ ...params, '6': 0 })).toBe(
      'Switch to suction: max, mop: level 5 (low), route: standard',
    );
  });

  // Seen in the app's code only.
  it('names a smart mode alone when only its settings change', () => {
    expect(detail({ '212': 71834, '213': 72090, '6': 2 })).toBe('Switch to SmartPlan');
    expect(detail({ '212': 71834, '213': 72090 }, pl)).toBe('Przełącz na SmartPlan');
  });

  // Seen in the app's code only.
  it('lists only the settings a room start changed', () => {
    expect(label('parameter_set', { '3': 4 })).toBe(
      'Switch suction power and water flow manually',
    );
    expect(detail({ '3': 4 })).toBe('Switch to suction: max');
    expect(detail({ '3': 4, '6': 2 })).toBe('Switch to suction: max, passes: 2');
    expect(detail({ '4': 35, '5': 0 }, pl)).toBe(
      'Przełącz na mop: poziom 15 (średni), tryb trasy: mop. ogólne',
    );
  });

  // Seen in the app's code only.
  it('titles a customised room mode without a detail', () => {
    expect(label('parameter_set', { '214': 0, '211': 2 })).toBe('Customize room cleaning mode');
    expect(label('parameter_set', { '214': 0 }, pl)).toBe('Dostosuj tryb sprzątania pokoju');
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
    [1, 'Full cleaning started', 'Początek pełnego sprzątania'],
    [2, 'Zone cleaning started', 'Początek sprzątania strefowego'],
    [3, 'Room cleaning started', 'Początek sprzątania wybranych pokoi'],
  ])('names the kind %i', (kind, english, polish) => {
    expect(label('clean_start', { '252': kind })).toBe(english);
    expect(label('clean_start', { '252': kind }, pl)).toBe(polish);
  });

  it('stays general for another kind', () => {
    expect(label('clean_start', { '252': 9 })).toBe('Cleaning started');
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

  it('keeps a name without a text readable', () => {
    expect(typeName('finish_reason', 'ran_out_of_time', en, 99)).toBe('Ran out of time');
  });

  it('shows a dash for a type the robot did not report', () => {
    expect(typeName('clean_type', null, en, 3)).toBe(DASH);
  });
});
