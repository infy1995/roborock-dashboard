import type { TimelineEvent } from '../data/types';
import { createTranslator } from '../i18n';
import { startDetail } from './labels';
import { startSettings, startView } from './starts';
import { groupSteps } from './steps';

function start(type: string, values: Record<string, number>): TimelineEvent {
  return { time: 1700000000, type, raw_type: 0, values };
}

const clean = (values: Record<string, number>) => startView(start('clean_start', values));
const room = (values: Record<string, number>) => startView(start('segment_clean_start', values));

describe('startView', () => {
  it('names a smart start alone', () => {
    // The real start of a clean: all three fields smart.
    expect(clean({ '251': 2, '252': 3, '3': 10, '4': 9, '5': 6 })).toEqual({
      flow: 'smart',
      settings: false,
    });
    const smart: Record<string, number>[] = [
      { '3': 10 },
      { '4': 9 },
      { '5': 6 },
      { '3': 10, '4': 25, '5': 0 },
    ];
    for (const values of smart) {
      expect(room(values)).toEqual({ flow: 'smart', settings: false });
    }
  });

  it('names a custom start alone', () => {
    const custom: Record<string, number>[] = [{ '3': 6 }, { '4': 4 }, { '5': 2 }];
    for (const values of custom) {
      expect(room(values)).toEqual({ flow: 'custom', settings: false });
    }
  });

  it('names the mode first, then the settings follow', () => {
    // Kuchnia of the real clean.
    expect(room({ '2': 3, '421': 0, '3': 4, '4': 25, '5': 0, '6': 1, '422': 14 })).toEqual({
      flow: 'vac_mop',
      settings: true,
    });
    expect(room({ '4': 0 })).toEqual({ flow: 'vacuum', settings: true });
    expect(room({ '3': 5 })).toEqual({ flow: 'mop', settings: true });
  });

  it('names no mode when the robot reported no setting', () => {
    expect(room({ '2': 16 })).toEqual({ flow: null, settings: true });
    expect(clean({ '252': 1 })).toEqual({ flow: null, settings: true });
  });

  // Seen in the app's code only.
  it('shows nothing for field 10 without a setting', () => {
    expect(room({ '10': 1 })).toBeNull();
    expect(room({ '10': 1, '3': 2 })).toEqual({ flow: 'vac_mop', settings: true });
  });

  it('reads vacuum then mop from field 8 of a clean start only', () => {
    expect(clean({ '252': 1, '8': 1 })).toEqual({ flow: 'vac_then_mop', settings: true });
    expect(clean({ '252': 1, '8': 1, '3': 2, '4': 2, '5': 0 })).toEqual({
      flow: 'vac_then_mop',
      settings: true,
    });
    expect(clean({ '252': 1, '8': 0 })).toEqual({ flow: null, settings: true });
    // A smart mode is named before the order, a custom one after it.
    expect(clean({ '8': 1, '3': 10 })).toEqual({ flow: 'smart', settings: false });
    expect(clean({ '8': 1, '3': 6 })).toEqual({ flow: 'vac_then_mop', settings: false });
    expect(room({ '8': 1, '3': 2 })).toEqual({ flow: 'vac_mop', settings: true });
    expect(room({ '8': 1 })).toEqual({ flow: null, settings: true });
  });

  it('does not throw for fields that are not whole numbers', () => {
    for (const key of ['3', '4', '5', '8', '10']) {
      for (const value of [Number.NaN, -3, 25.5]) {
        expect(() => clean({ [key]: value })).not.toThrow();
        expect(() => room({ [key]: value })).not.toThrow();
      }
    }
    // A NaN counts as missing.
    expect(room({ '3': Number.NaN })).toEqual({ flow: null, settings: true });
    expect(room({ '10': 1, '3': Number.NaN })).toBeNull();
    expect(room({ '3': -3 })).toEqual({ flow: 'vac_mop', settings: true });
  });
});

describe('startSettings', () => {
  const t = createTranslator('en');
  let clock = 1700000000;
  const step = (type: string, values: Record<string, number> = {}): TimelineEvent => ({
    time: (clock += 60),
    type,
    raw_type: 0,
    values,
  });
  const begin = (values: Record<string, number>) => step('clean_start', { '252': 1, ...values });
  const enter = (values: Record<string, number>) => step('segment_clean_start', values);
  /** What each start says, in words. */
  const lines = (events: TimelineEvent[], inFullAt?: TimelineEvent) =>
    [...startSettings(groupSteps(events), inFullAt).values()].map((said) => startDetail(said, t));

  const max = { '3': 4, '4': 25, '5': 0, '6': 1 };
  const MAX = 'Vac & Mop, suction: max, water: low, 5, route: standard';

  it('says them once, one pass not at all', () => {
    expect(lines([begin(max), enter(max), enter(max)])).toEqual([MAX, null, null]);
  });

  it('names at a room only what differs from what was said last, passes also back to one', () => {
    expect(
      lines([
        begin(max),
        enter({ ...max, '3': 2, '4': 35 }),
        enter({ ...max, '3': 2, '4': 35, '6': 2 }),
        enter({ ...max, '3': 2, '4': 35 }),
        enter({ ...max, '3': 2, '4': 35 }),
      ]),
    ).toEqual([MAX, 'Suction: balanced, water: medium, 15', 'Passes: 2', 'Passes: 1', null]);
  });

  it('names a mode that changed, without what the mode says already', () => {
    expect(
      lines([
        begin({ '3': 6 }),
        enter({ '3': 3, '4': 35, '5': 0, '6': 1 }),
        enter({ '3': 5, '4': 45, '5': 0, '6': 2 }),
        enter({ '3': 1, '4': 0, '5': 0, '6': 1 }),
        enter({ '3': 10 }),
        enter({ '3': 10 }),
      ]),
    ).toEqual([
      'Customize',
      'Vac & Mop, suction: turbo, water: medium, 15, route: standard',
      'Mop, water: high, 25, passes: 2',
      'Vacuum, suction: quiet, passes: 1',
      'SmartPlan',
      null,
    ]);
  });

  it('counts a change that the vacuum tells in the middle of a room as said', () => {
    const pack = (suction: number, water: number) => (1 << 16) | (water << 4) | suction;
    const change = step('parameter_set', { '211': 1, '212': pack(4, 25), '213': pack(2, 35) });
    const after = { ...max, '3': 2, '4': 35 };
    expect(lines([begin(max), enter(max), change, enter(after)])).toEqual([MAX, null, null]);
    // The one after it that still has the old ones differs from it.
    expect(lines([begin(max), enter(max), change, enter(max)])).toEqual([MAX, null, 'Suction: max, water: low, 5']);
    const passes = step('parameter_set', { '211': 1, '6': 2 });
    expect(lines([begin(max), passes, enter({ ...max, '6': 2 }), enter(max)])).toEqual([MAX, null, 'Passes: 1']);
    // A mode without its values: the next start tells them all.
    const smart = step('parameter_set', { '211': 1, '212': pack(4, 25), '213': pack(10, 25) });
    expect(lines([begin(max), smart, enter(max)])).toEqual([MAX, MAX]);
    // A step that changed nothing, and one of the room's own mode, which has no values.
    for (const none of [{ '212': pack(4, 25), '213': pack(4, 25) }, { '214': 1 }] as Record<string, number>[]) {
      expect(lines([begin(max), step('parameter_set', none), enter(max)])).toEqual([MAX, null]);
    }
  });

  it('says that a room has none told, and all of the next one', () => {
    expect(lines([begin(max), enter({ '2': 16 }), enter({ '2': 17 }), enter(max)])).toEqual([
      MAX,
      'Settings not known',
      null,
      MAX,
    ]);
    // Nothing was said before it: nothing could be taken for the same.
    expect(lines([begin({}), enter({}), enter(max)])).toEqual([null, null, MAX]);
    // One value that is not told any more is not the same either.
    expect(lines([begin(max), enter({ '3': 4, '4': 25 })])).toEqual([MAX, 'Vac & Mop, suction: max, water: low, 5']);
  });

  it('says the return to one pass also where it says all', () => {
    const twice = { ...max, '6': 2 };
    const once = `${MAX}, passes: 1`;
    const now = enter(max);
    expect(lines([begin(twice), now], now)).toEqual([`${MAX}, passes: 2`, once]);
    expect(lines([begin(twice), enter({ '3': 10 }), enter(max), enter(max)])).toEqual([`${MAX}, passes: 2`, 'SmartPlan', once, null]);
    // A value that is not told any more: the rest is said again.
    expect(lines([begin(twice), enter({ '3': 4, '4': 25, '6': 1 })])[1]).toBe('Vac & Mop, suction: max, water: low, 5, passes: 1');
    // The number itself was not told in between.
    expect(lines([begin(twice), enter({ '3': 4, '4': 25, '5': 0 }), enter(max)])).toEqual([`${MAX}, passes: 2`, MAX, 'Passes: 1']);
    // Said once, it is the usual again.
    const later = enter(max);
    expect(lines([begin(twice), enter(max), later], later)).toEqual([`${MAX}, passes: 2`, 'Passes: 1', MAX]);
  });

  it('says none told of a new start of the clean too, and always of the one asked for', () => {
    expect(lines([begin(max), begin({}), enter({})])).toEqual([MAX, 'Settings not known', null]);
    const now = enter({ '2': 17 });
    expect(lines([begin(max), enter({ '2': 16 }), now], now)).toEqual([MAX, 'Settings not known', 'Settings not known']);
    // Nothing known before it.
    const only = enter({});
    expect(lines([begin({}), only], only)).toEqual([null, null]);
  });

  it('takes what only a step of changed settings told as told', () => {
    const pack = (suction: number, water: number) => (1 << 16) | (water << 4) | suction;
    const change = step('parameter_set', { '211': 1, '212': pack(4, 25), '213': pack(2, 35) });
    const [now, smart] = [enter({}), enter({ '3': 10 })];
    expect(lines([begin({}), change, enter({}), now], now)).toEqual([null, 'Settings not known', 'Settings not known']);
    const twice = step('parameter_set', { '211': 1, '6': 2 });
    expect(lines([begin(max), twice, smart, enter(max)])).toEqual([MAX, 'SmartPlan', `${MAX}, passes: 1`]);
  });

  it('reads a change of a vacuum without Mop by its own suction', () => {
    const pack = (suction: number, water: number) => (1 << 16) | (water << 4) | suction;
    const gentle = enter({ '3': 5, '4': 25, '5': 0, '6': 1 });
    const change = step('parameter_set', { '211': 1, '212': pack(4, 25), '213': pack(5, 25) });
    expect(startSettings(groupSteps([begin(max), change, gentle]), null, true).get(gentle)).toBeNull();
  });

  it('says all of the one asked for, and of a new start of the clean', () => {
    const now = enter({ ...max, '6': 2 });
    expect(lines([begin(max), enter({ ...max, '6': 2 }), now], now)).toEqual([MAX, 'Passes: 2', `${MAX}, passes: 2`]);
    expect(lines([begin(max), begin(max)])).toEqual([MAX, MAX]);
  });
});
