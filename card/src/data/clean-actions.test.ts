import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import { cleanActions, standsStill, taskEnd, type CleanAction } from './clean-actions';
import type { StationSwitch } from './facts';
import type { CleaningPayload, LivePayload, TimelineEvent } from './types';

const BASE = liveActive as unknown as LivePayload;
const step = (type: string, time: number): TimelineEvent => ({ time, type, raw_type: 0, values: {} });
const SWITCHES = (...on: string[]): StationSwitch[] =>
  (['empty', 'wash', 'dry'] as const).map((action) => ({ action, entityId: `switch.${action}`, on: on.includes(action) }));
const mode = (value: string | null): CleaningPayload => ({ ...BASE.cleaning!, mode: value });

const live = (over: Partial<LivePayload> = {}): LivePayload => ({
  ...BASE,
  state: 'segment_cleaning',
  clean_open: true,
  returning: false,
  room_id: 16,
  map_rooms_version: 'v1',
  control_features: { order: true, skip: true, add_area: true },
  events: [step('clean_start', 1)],
  cleaning: mode('vac_and_mop'),
  ...over,
});
const named = (actions: CleanAction[]) => actions.map((one) => `${one.kind}${one.running ? ' (stop)' : ''}`);
const ALL = ['skip', 'add_area', 'empty', 'wash'];

describe('standsStill', () => {
  it.each([
    'charging', 'charging_complete', 'charging_problem', 'charger_disconnected', 'device_offline', 'idle', 'paused', 'error', 'shutting_down', 'locked',
    'updating', 'air_drying_stopping', 'emptying_the_bin', 'washing_the_mop', 'washing_the_mop_2', 'attaching_the_mop', 'detaching_the_mop',
  ])('is so in %s', (state) => {
    expect(standsStill({ state })).toBe(true);
  });

  it.each([
    null, 'unknown', 'starting', 'cleaning', 'segment_cleaning', 'zoned_cleaning', 'spot_cleaning', 'returning_home', 'docking', 'going_to_target',
    'going_to_wash_the_mop', 'back_to_dock_washing_duster', 'remote_control_active', 'manual_mode', 'mapping', 'patrol',
  ])('is not so, or not known, in %s', (state) => {
    expect(standsStill({ state })).toBe(false);
  });
});

describe('cleanActions', () => {
  it.each<[string, string, Partial<LivePayload>, StationSwitch[], string[]]>([
    ['cleaning a room', 'cleaning', {}, SWITCHES(), ALL],
    ['vacuum only', 'cleaning', { cleaning: mode('vacuum') }, SWITCHES(), ['skip', 'add_area', 'empty']],
    ['mop only', 'cleaning', { cleaning: mode('mop') }, SWITCHES(), ['skip', 'add_area', 'wash']],
    ['a mode not told', 'cleaning', { cleaning: mode(null) }, SWITCHES(), ALL],
    ['no settings', 'cleaning', { cleaning: null }, SWITCHES(), ALL],
    ['no place', 'cleaning', { room_id: null }, SWITCHES(), ['add_area', 'empty', 'wash']],
    ['no grid', 'cleaning', { map_rooms_version: null }, SWITCHES(), ['skip', 'empty', 'wash']],
    ['no feature bits', 'cleaning', { control_features: undefined }, SWITCHES(), ['empty', 'wash']],
    ['paused', 'paused', { state: 'paused' }, SWITCHES(), ['empty', 'wash']],
    ['returning home', 'returning', { state: 'returning_home' }, SWITCHES(), ['back']],
    ['docking', 'returning', { state: 'docking' }, SWITCHES(), ['back']],
    ['going to wash', 'returning', { state: 'going_to_wash_the_mop' }, SWITCHES(), ['back']],
    ['paused on the way', 'paused', { state: 'paused', returning: true }, SWITCHES(), []],
    ['emptying', 'docked', { state: 'emptying_the_bin' }, SWITCHES('empty'), ['empty (stop)']],
    ['washing', 'docked', { state: 'washing_the_mop' }, SWITCHES('wash'), ['wash (stop)']],
    ['washing, the other code', 'docked', { state: 'washing_the_mop_2' }, SWITCHES('wash'), ['wash (stop)']],
    ['emptying with its switch not on yet', 'docked', { state: 'emptying_the_bin' }, SWITCHES(), []],
    ['attaching the mop', 'docked', { state: 'attaching_the_mop' }, SWITCHES(), []],
    ['charging with the clean open', 'docked', { state: 'charging' }, SWITCHES(), []],
    ['no clean', 'cleaning', { clean_open: false }, SWITCHES(), []],
    ['no switches', 'cleaning', {}, [], ['skip', 'add_area']],
    ['the dock doing it while it cleans', 'cleaning', { cleaning: mode('vacuum') }, SWITCHES('wash'), ['skip', 'add_area', 'empty', 'wash (stop)']],
    ['mapping', 'cleaning', { state: 'mapping' }, SWITCHES(), []],
    ['remote control', 'cleaning', { state: 'remote_control_active' }, SWITCHES(), []],
    ['manual control', 'cleaning', { state: 'manual_mode' }, SWITCHES(), []],
    ['a patrol', 'cleaning', { state: 'patrol' }, SWITCHES(), []],
    ['an error', 'error', { state: 'error' }, SWITCHES(), []],
    ['unavailable', 'unavailable', {}, SWITCHES(), []],
    ['offline', 'error', { state: 'device_offline' }, SWITCHES(), []],
  ])('%s', (_, vacuum, over, switches, expected) => {
    expect(named(cleanActions(vacuum, live(over), switches, false))).toEqual(expected);
  });

  it('offers no way back once the clean is known to be over', () => {
    const way = { state: 'returning_home', returning: true, room_id: null };
    expect(cleanActions('returning', live(way), [], true)).toEqual([]);
  });
});

describe('taskEnd', () => {
  it.each<[string, string[], boolean]>([
    ['no step', [], false],
    ['a clean that runs', ['clean_start'], false],
    ['a task that ended', ['clean_start', 'task_end'], true],
    ['steps after the end', ['task_end', 'return_to_self_clean'], true],
    ['a new start after it', ['task_end', 'clean_start'], false],
    ['a resume after it', ['task_end', 'clean_resume'], false],
    ['an end after a resume', ['task_end', 'clean_resume', 'task_end'], true],
  ])('%s', (_, types, expected) => {
    const events = types.map((type, index) => step(type, index));
    expect(taskEnd(events) !== null).toBe(expected);
  });
});
