import type { TimelineEvent } from '../data/types';
import { startView } from './starts';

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
