// What a "settings changed" step (event type 21, `parameter_set`) changed, read
// as the Roborock app reads it. Only the decoding is here; `labels.ts` words it.
// The values are those of the event's fields, not the robot's codes: the app
// adds 100 to a suction, 200 to a water and 300 to a route value.

/** The settings of a cleaning mode, as field values. */
export type ModeValues = {
  suction: number;
  water: number;
  route: number;
  /** 1 is vacuum first, then mop. */
  sequence: number;
};

export type SettingsFlow = 'vac_then_mop' | 'smart' | 'custom' | 'vacuum' | 'mop' | 'vac_mop';

export type SettingsStep = {
  /** A new mode, new settings in the same mode, a new count, or a room's own mode. */
  kind: 'mode' | 'params' | 'count' | 'room';
  /** Changed by voice; a room's own mode has no voice wording. */
  voice: boolean;
  /** The flow of the new mode, for `mode`. */
  flow: SettingsFlow | null;
  /**
   * The new settings, for `params` and for a `mode` read from a packed mode
   * that is neither smart nor custom; a room start carries only those it changed.
   */
  to: Partial<ModeValues> | null;
  /** The new number of passes, for `count`, and above 0 beside `to`. */
  count: number | null;
};

/** The values of a mode packed into one number (fields 212 and 213). */
export function unpackMode(value: number): ModeValues {
  // Bit 16 marks the layout with the finer water levels.
  const wide = ((value >> 16) & 1) === 1;
  return {
    suction: value & 15,
    water: wide ? (value >> 4) & 63 : (value >> 4) & 15,
    route: wide ? (value >> 10) & 15 : (value >> 8) & 15,
    sequence: wide ? (value >> 14) & 3 : (value >> 12) & 15,
  };
}

// The app's smart mode (suction 110, water 209 or route 306) and its customised
// mode (suction 106, water 204 or route 302) are each set by any one of the
// fields. The app counts route 302 only on robots with a vibrating, spinning or
// roller mop; the card's names follow the vibrating mop, so it counts it too.
export function isSmart({ suction, water, route }: Partial<ModeValues>): boolean {
  return suction === 10 || water === 9 || route === 6;
}

export function isCustom({ suction, water, route }: Partial<ModeValues>): boolean {
  return suction === 6 || water === 4 || route === 2;
}

/**
 * The flow of a mode, in the app's order; a missing order counts as 0. With
 * `gentle` (a vacuum without the mode Mop) suction 5 is its gentlest suction,
 * not mopping only.
 */
export function flowOf(mode: Partial<ModeValues>, gentle = false): SettingsFlow {
  if (mode.sequence === 1) return 'vac_then_mop';
  if (isSmart(mode)) return 'smart';
  if (isCustom(mode)) return 'custom';
  if (mode.water === 0) return 'vacuum';
  if (mode.suction === 5 && !gentle) return 'mop';
  return 'vac_mop';
}

/** A whole number of a field; anything else counts as missing. */
export function field(values: Record<string, number>, key: string): number | undefined {
  const value = values[key];
  return Number.isInteger(value) ? value : undefined;
}

/**
 * What a settings step changed, or null for a step the app does not show: a
 * change to the same mode, or one without any setting. `gentle` as in `flowOf`.
 */
export function settingsStep(values: Record<string, number>, gentle = false): SettingsStep | null {
  const voice = field(values, '211') === 2;
  // The passes (field 6) shown beside new settings; 0 or missing is left out.
  const passes = field(values, '6');
  const count = passes !== undefined && passes > 0 ? passes : null;
  const step = (
    kind: SettingsStep['kind'],
    flow: SettingsFlow | null = null,
    to: Partial<ModeValues> | null = null,
    passesTo: number | null = null,
  ): SettingsStep => ({ kind, voice: kind !== 'room' && voice, flow, to, count: passesTo });

  // Seen in the app's code only.
  if ((field(values, '214') ?? -1) >= 0) {
    return step('room');
  }
  const from = field(values, '212');
  if (from !== undefined && from > 0) {
    const to = field(values, '213');
    // The app would read a missing new mode as all zeros; the card shows nothing.
    if (to === undefined || to === from) {
      return null;
    }
    const mode = unpackMode(to);
    const flow = flowOf(mode, gentle);
    const kind = flow === flowOf(unpackMode(from), gentle) ? 'params' : 'mode';
    // The app shows a smart or custom mode as that mode alone, any other with
    // its settings and passes. Smart or custom new settings in the same flow
    // are seen in the app's code only.
    if (flow === 'smart' || flow === 'custom') {
      return step(kind, flow);
    }
    return step(kind, kind === 'mode' ? flow : null, mode, count);
  }
  // Field 8 and the settings of a room start below: seen in the app's code
  // only, except the count, which a robot sent.
  const sequence = field(values, '8');
  if (sequence === 1) return step('mode', 'vac_then_mop');
  if (sequence === 0) return null;
  const settings: Partial<ModeValues> = {};
  for (const [key, name] of [
    ['3', 'suction'],
    ['4', 'water'],
    ['5', 'route'],
  ] as const) {
    const value = field(values, key);
    if (value !== undefined) settings[name] = value;
  }
  if (isSmart(settings)) return step('mode', 'smart');
  if (isCustom(settings)) return step('mode', 'custom');
  if (Object.keys(settings).length > 0) return step('params', null, settings, count);
  return count !== null ? step('count', null, null, count) : null;
}
