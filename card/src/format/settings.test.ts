import { settingsStep, unpackMode } from './settings';

describe('unpackMode', () => {
  it('reads the values of a packed mode with the flag set', () => {
    expect(unpackMode(71834)).toEqual({ suction: 10, water: 9, route: 6, sequence: 0 });
    expect(unpackMode(65938)).toEqual({ suction: 2, water: 25, route: 0, sequence: 0 });
    expect(unpackMode(65940)).toEqual({ suction: 4, water: 25, route: 0, sequence: 0 });
    expect(unpackMode(0x14192)).toEqual({ suction: 2, water: 25, route: 0, sequence: 1 });
  });

  // Seen in the app's code only.
  it('reads the older layout without the flag', () => {
    expect(unpackMode(0x192)).toEqual({ suction: 2, water: 9, route: 1, sequence: 0 });
    expect(unpackMode(0x1192)).toEqual({ suction: 2, water: 9, route: 1, sequence: 1 });
  });
});

describe('settingsStep', () => {
  it('names a change of the cleaning mode by the flow of the new mode', () => {
    expect(settingsStep({ '211': 1, '212': 71834, '213': 65938 })).toEqual({
      kind: 'mode',
      voice: false,
      flow: 'vac_mop',
      to: { suction: 2, water: 25, route: 0, sequence: 0 },
      count: null,
    });
    expect(settingsStep({ '211': 1, '212': 65938, '213': 71834 })?.flow).toBe('smart');
  });

  it('gives the new settings and passes of a new mode, but not of a smart or custom one', () => {
    expect(settingsStep({ '6': 2, '212': 71834, '213': 65938 })).toMatchObject({
      kind: 'mode',
      to: { suction: 2, water: 25, route: 0 },
      count: 2,
    });
    expect(settingsStep({ '6': 0, '212': 71834, '213': 65938 })?.count).toBeNull();
    expect(settingsStep({ '6': 2, '212': 65938, '213': 71834 })).toMatchObject({
      kind: 'mode',
      flow: 'smart',
      to: null,
      count: null,
    });
    // Seen in the app's code only.
    expect(settingsStep({ '6': 2, '212': 65938, '213': 0x10196 })).toMatchObject({
      kind: 'mode',
      flow: 'custom',
      to: null,
      count: null,
    });
    expect(settingsStep({ '6': 2, '212': 0x10002, '213': 0x14192 })).toMatchObject({
      kind: 'mode',
      flow: 'vac_then_mop',
      to: { sequence: 1 },
      count: 2,
    });
  });

  // Seen in the app's code only.
  it('names a smart or custom mode alone when only its settings change', () => {
    // 71834 with water 25 in place of 9 is still smart by suction and route.
    expect(settingsStep({ '6': 2, '212': 71834, '213': 72090 })).toEqual({
      kind: 'params',
      voice: false,
      flow: 'smart',
      to: null,
      count: null,
    });
  });

  it('gives the new settings when the flow stays the same', () => {
    expect(settingsStep({ '211': 1, '212': 65938, '213': 65940 })).toEqual({
      kind: 'params',
      voice: false,
      flow: null,
      to: { suction: 4, water: 25, route: 0, sequence: 0 },
      count: null,
    });
    // Field 6 is the count, not part of the packed mode.
    expect(settingsStep({ '6': 3, '212': 65938, '213': 65940 })?.count).toBe(3);
  });

  // Seen in the app's code only, except vac_mop and smart with all three fields.
  it.each([
    [0x14192, 'vac_then_mop'],
    [0x1019a, 'smart'], // suction 10 only
    [0x10092, 'smart'], // water 9 only
    [0x11812, 'smart'], // route 6 only
    [0x10196, 'custom'], // suction 6
    [0x10042, 'custom'], // water 4
    [0x10992, 'custom'], // route 2
    [0x10002, 'vacuum'], // water 0
    [0x10195, 'mop'], // suction 5
    [0x10192, 'vac_mop'],
  ])('names the flow of the new mode %i (%s)', (to, flow) => {
    // From a mode whose flow differs from all of them.
    const from = to === 0x10002 ? 0x10192 : 0x10002;
    expect(settingsStep({ '212': from, '213': to })).toMatchObject({ kind: 'mode', flow });
  });

  // Seen in the app's code only.
  it('takes a custom route alone for a custom mode', () => {
    // 67986 is 65938 with route 2.
    expect(settingsStep({ '211': 1, '212': 65938, '213': 67986 })).toMatchObject({
      kind: 'mode',
      flow: 'custom',
    });
    expect(settingsStep({ '5': 2 })).toMatchObject({ kind: 'mode', flow: 'custom' });
  });

  it('hides a change to the same mode', () => {
    expect(settingsStep({ '211': 1, '212': 65938, '213': 65938 })).toBeNull();
  });

  it('hides a packed change without a new mode', () => {
    expect(settingsStep({ '212': 65938 })).toBeNull();
  });

  it('counts the passes of a change of the cleaning count', () => {
    expect(settingsStep({ '6': 2, '211': 1 })).toEqual({
      kind: 'count',
      voice: false,
      flow: null,
      to: null,
      count: 2,
    });
  });

  it('marks the changes made by voice', () => {
    expect(settingsStep({ '211': 2, '212': 71834, '213': 65938 })?.voice).toBe(true);
    expect(settingsStep({ '211': 2, '6': 3 })?.voice).toBe(true);
    expect(settingsStep({ '211': 2, '3': 4 })?.voice).toBe(true);
  });

  // The steps below are seen in the app's code only, not yet on a robot.
  it('titles a customised room mode without a detail', () => {
    expect(settingsStep({ '214': 0 })).toEqual({
      kind: 'room',
      voice: false,
      flow: null,
      to: null,
      count: null,
    });
    expect(settingsStep({ '214': 3, '212': 65938, '213': 65940 })?.kind).toBe('room');
  });

  it('reads field 8 as vacuum then mop, or as nothing', () => {
    expect(settingsStep({ '8': 1 })).toMatchObject({ kind: 'mode', flow: 'vac_then_mop' });
    expect(settingsStep({ '8': 0 })).toBeNull();
    expect(settingsStep({ '8': 0, '3': 4 })).toBeNull();
  });

  it('reads the settings of a room start', () => {
    expect(settingsStep({ '3': 10, '4': 2, '5': 0 })).toMatchObject({
      kind: 'mode',
      flow: 'smart',
    });
    expect(settingsStep({ '5': 6 })).toMatchObject({ kind: 'mode', flow: 'smart' });
    expect(settingsStep({ '4': 4 })).toMatchObject({ kind: 'mode', flow: 'custom' });
    expect(settingsStep({ '3': 6, '4': 2 })).toMatchObject({ kind: 'mode', flow: 'custom' });
    expect(settingsStep({ '3': 4, '4': 25, '5': 0, '6': 2 })).toEqual({
      kind: 'params',
      voice: false,
      flow: null,
      to: { suction: 4, water: 25, route: 0 },
      count: 2,
    });
    expect(settingsStep({ '3': 4 })).toMatchObject({ kind: 'params', to: { suction: 4 } });
  });

  it('hides a change without a setting', () => {
    expect(settingsStep({})).toBeNull();
    expect(settingsStep({ '211': 1 })).toBeNull();
    expect(settingsStep({ '6': 0 })).toBeNull();
    expect(settingsStep({ '212': 0, '213': 65938 })).toBeNull();
  });

  it('takes a value that is not a whole number for a missing one, without throwing', () => {
    const odd = (value: unknown) => ({ '212': value, '213': 65938 }) as Record<string, number>;
    for (const value of [Number.NaN, 'x', '71834', 1.5, null]) {
      expect(() => settingsStep(odd(value))).not.toThrow();
      expect(settingsStep(odd(value))).toBeNull();
    }
    expect(settingsStep({ '212': 65938, '213': Number.NaN })).toBeNull();
    expect(settingsStep({ '214': Number.NaN })).toBeNull();
  });
});
