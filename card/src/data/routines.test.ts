import { fakeHass, VACUUM } from '../testing/fake-hass';
import type { LiveState } from './controls';
import type { Hass, HassEntity } from './hass';
import { callRoutine, findRoutines, routinesState } from './routines';

type Entry = Hass['entities'][string];

const entry = (id: string, more: Partial<Entry> = {}): Entry => ({
  entity_id: id,
  platform: 'roborock',
  device_id: 'dev',
  ...more,
});
const state = (id: string, value = 'unknown', friendly_name?: string): HassEntity => ({
  entity_id: id,
  state: value,
  attributes: friendly_name === undefined ? {} : { friendly_name },
});

/** A vacuum with the buttons given, each with a state never pressed. */
function hassWith(entries: Entry[], states: HassEntity[] = entries.map((one) => state(one.entity_id))): Hass {
  return fakeHass({
    entities: Object.fromEntries([entry(VACUUM), ...entries].map((one) => [one.entity_id, one])),
    states: Object.fromEntries(
      [state(VACUUM, 'docked', 'Demo robot'), ...states].map((one) => [one.entity_id, one]),
    ),
  });
}

describe('findRoutines', () => {
  it("gives core's buttons on the vacuum's device without a translation key or a category, in the registry's order", () => {
    const hass = hassWith([entry('button.b', { name: 'Whole flat' }), entry('button.a', { name: 'After dinner' })]);
    expect(findRoutines(hass, VACUUM)).toEqual([
      { entityId: 'button.b', name: 'Whole flat' },
      { entityId: 'button.a', name: 'After dinner' },
    ]);
  });

  it.each<[string, Partial<Entry>]>([
    ['one with a translation key', { translation_key: 'reset_air_filter_consumable' }],
    ['one with a category', { entity_category: 'config' }],
    ['a hidden one', { hidden: true }],
    ["one on the dock's device", { device_id: 'dock' }],
    ['one of another integration', { platform: 'other' }],
  ])('leaves out %s', (_, more) => {
    const hass = hassWith([entry('button.a', { name: 'A', ...more })]);
    expect(findRoutines(hass, VACUUM)).toEqual([]);
  });

  it('leaves out an entity that is not a button, an unavailable one and one without a state', () => {
    const entries = [entry('switch.a'), entry('button.gone'), entry('button.none')];
    const hass = hassWith(entries, [state('switch.a'), state('button.gone', 'unavailable')]);
    expect(findRoutines(hass, VACUUM)).toEqual([]);
  });

  it('shows one that was pressed as one that never was', () => {
    const hass = hassWith([entry('button.a', { name: 'A' })], [state('button.a', '2026-12-01T10:00:00+00:00')]);
    expect(findRoutines(hass, VACUUM)).toEqual([{ entityId: 'button.a', name: 'A' }]);
  });

  it('names one without a name of its own by its friendly name without the device in front, else by its entity', () => {
    const entries = [entry('button.a', { name: null }), entry('button.b'), entry('button.c')];
    const hass = hassWith(entries, [
      state('button.a', 'unknown', 'Demo robot After dinner'),
      state('button.b', 'unknown', 'Elsewhere'),
      state('button.c'),
    ]);
    expect(findRoutines(hass, VACUUM).map((one) => one.name)).toEqual(['After dinner', 'Elsewhere', 'button.c']);
  });

  it('gives none for a vacuum without a device', () => {
    const hass = fakeHass({
      entities: { [VACUUM]: { entity_id: VACUUM }, 'button.a': entry('button.a', { device_id: undefined }) },
      states: { 'button.a': state('button.a') },
    });
    expect(findRoutines(hass, VACUUM)).toEqual([]);
  });
});

describe('routinesState', () => {
  const live = (more: Partial<LiveState> = {}): LiveState => ({ state: null, active: false, ...more });

  it.each(['docked', 'idle'])('offers them while %s with no clean open', (vacuum) => {
    expect(routinesState(vacuum, live())).toBe('enabled');
  });

  it.each(['updating', 'mapping', 'emptying_the_bin', 'washing_the_mop', 'going_to_wash_the_mop'])(
    'lets them wait where the robot is %s',
    (name) => {
      expect(routinesState('docked', live({ state: name }))).toBe('disabled');
    },
  );

  it.each(['cleaning', 'returning', 'paused', 'error', 'unavailable', 'unknown', ''])(
    'hides them in the state "%s"',
    (vacuum) => {
      expect(routinesState(vacuum, live())).toBe('hidden');
    },
  );

  it('hides them while a clean is open, on the dock too', () => {
    expect(routinesState('docked', live({ open: true }))).toBe('hidden');
    expect(routinesState('idle', live({ open: true }))).toBe('hidden');
  });
});

describe('callRoutine', () => {
  it("presses the button, without the frontend's own toast", () => {
    const callService = vi.fn(() => Promise.resolve());
    callRoutine(fakeHass({ callService }), 'button.a');
    expect(callService.mock.calls).toEqual([['button', 'press', {}, { entity_id: 'button.a' }, false]]);
  });
});
