import live from '../../../tests/fixtures/websocket/live_active.json';
import type { LivePayload, TimelineEvent } from '../data/types';
import { groupSteps, isWarning, stepIcon } from './steps';

let clock = 0;

function event(type: string, values: Record<string, number> = {}): TimelineEvent {
  clock += 1;
  return { time: clock, type, raw_type: 0, values };
}

const BIG: [string, Record<string, number>][] = [
  ['clean_start', { '252': 1 }],
  ['clean_start', { '252': 2 }],
  ['clean_start', { '252': 3 }],
  ['segment_clean_start', { '2': 16 }],
  ['carpet_first', { '7': 1 }],
  ['supplement_clean_start', { '611': 5 }],
  ['task_end', {}],
];

const SMALL: [string, Record<string, number>][] = [
  ['mop_wash_start', {}],
  ['dust_collection_start', {}],
  ['mop_attach', { '7': 1 }],
  ['mop_detach', { '7': 1 }],
  ['mop_change_end', { '572': 1 }],
  ['parameter_set', { '211': 1, '212': 71834, '213': 65938 }],
  ['parameter_set', { '211': 1, '212': 65938, '213': 65940 }],
  ['parameter_set', { '6': 2, '211': 1 }],
  ['parameter_set', { '214': 0 }],
  ['carpet_mop_lift', { '451': 1 }],
  ['carpet_chassis_lift', { '461': 1 }],
  ['segment_skipped', {}],
  ['tidy_up', { '641': 2 }],
  ['object_move', { '651': 2 }],
  ['error', { '311': 38 }],
  ['clean_resume', { '131': 1 }],
  ['clean_resume', { '131': 2 }],
  ['clean_resume', { '131': 7 }],
  ['clean_resume', { '131': 16 }],
  ...[5, 17, 18, 6, 15, 22, 25, 26, 33, 34, 35, 38, 39].map(
    (old): [string, Record<string, number>] => ['state_change', { '111': old, '112': 10 }],
  ),
  ['state_change', { '112': 12 }],
  ['state_change', { '112': 4 }],
  ['state_change', { '112': 39 }],
  ['state_change', { '111': 5, '112': 6, '1': 15 }],
  ['state_change', { '111': 17, '112': 26, '1': 10 }],
  ['state_change', { '111': 18, '112': 6, '1': 0 }],
  ['parameter_change', { '221': 3 }],
  ['parameter_change', { '221': 4 }],
  ['mop_wash_end', { '531': 10 }],
  ['mop_wash_end', { '531': -1 }],
  ['unknown', {}],
  ['from_the_future', {}],
];

const HIDDEN: [string, Record<string, number>][] = [
  ['clean_start', {}],
  ['clean_start', { '252': 0 }],
  ['clean_start', { '252': 4 }],
  ['carpet_first', {}],
  ['carpet_first', { '7': 2 }],
  ['supplement_clean_start', {}],
  ['supplement_clean_start', { '611': 1 }],
  ['supplement_clean_end', {}],
  ['segment_enter', { '2': 16 }],
  ['segment_clean_end', { '2': 16 }],
  ['tidy_up', {}],
  ['tidy_up', { '641': 1 }],
  ['object_move', {}],
  ['object_move', { '651': 1 }],
  ['clean_resume', {}],
  ['clean_resume', { '131': 14 }],
  ['mop_attach', {}],
  ['mop_attach', { '7': 2 }],
  ['mop_detach', {}],
  ['mop_detach', { '7': 2 }],
  ['mop_change_end', {}],
  ['mop_change_end', { '572': 0 }],
  ['carpet_mop_lift', {}],
  ['carpet_mop_lift', { '451': 0 }],
  ['carpet_mop_lift', { '461': 1 }],
  ['carpet_chassis_lift', {}],
  ['carpet_chassis_lift', { '461': 0 }],
  ['carpet_chassis_lift', { '451': 1 }],
  ['state_change', {}],
  ['state_change', { '112': 18 }],
  ['state_change', { '112': 10 }],
  ['state_change', { '111': 8, '112': 10 }],
  ['state_change', { '111': 5, '112': 6 }],
  ['state_change', { '111': 5, '112': 6, '1': 16 }],
  ['state_change', { '111': 8, '112': 26, '1': 10 }],
  ['parameter_change', {}],
  ['parameter_change', { '221': 0 }],
  ['parameter_change', { '222': 4 }],
  ['parameter_set', {}],
  ['parameter_set', { '211': 1 }],
  ['parameter_set', { '211': 1, '212': 65938, '213': 65938 }],
  ['parameter_set', { '8': 0 }],
  ['mop_wash_end', {}],
  ['mop_wash_end', { '531': 0 }],
  ['mop_wash_check', {}],
  ['dust_collection_check', {}],
  ['return_to_self_clean', {}],
  ['will_clean', {}],
];

describe('groupSteps', () => {
  it('has no groups for an empty timeline', () => {
    expect(groupSteps([])).toEqual([]);
  });

  it.each(BIG)('starts a group at %s %j', (type, values) => {
    const step = event(type, values);
    expect(groupSteps([step])).toEqual([{ head: step, steps: [] }]);
  });

  it.each(SMALL)('shows %s %j as a small step', (type, values) => {
    const head = event('task_end');
    const step = event(type, values);
    expect(groupSteps([head, step])).toEqual([{ head, steps: [step] }]);
  });

  it.each(HIDDEN)('hides %s %j', (type, values) => {
    expect(groupSteps([event(type, values)])).toEqual([]);
  });

  it('keeps the order of the robot, oldest first', () => {
    const attach = event('mop_attach', { '7': 1 });
    const start = event('clean_start', { '252': 3 });
    const wash = event('mop_wash_start');
    const room = event('segment_clean_start', { '2': 16 });
    const pause = event('state_change', { '111': 18, '112': 10 });
    const resume = event('clean_resume', { '131': 2 });
    const end = event('task_end');
    const events = [attach, start, wash, event('segment_enter'), room, pause, resume, end];
    expect(groupSteps(events)).toEqual([
      { head: null, steps: [attach] },
      { head: start, steps: [wash] },
      { head: room, steps: [pause, resume] },
      { head: end, steps: [] },
    ]);
  });

  it.each([0, 1])('shows a fault once, named, with the error %i s before the state', (gap) => {
    const error = { ...event('error', { '311': 38 }), time: 100 - gap };
    const state = { ...event('state_change', { '111': 18, '112': 12 }), time: 100 };
    expect(groupSteps([error, state])).toEqual([{ head: null, steps: [error] }]);
  });

  it.each([98, 101])('shows both rows when the error at %i is outside the window', (time) => {
    const error = { ...event('error', { '311': 38 }), time };
    const state = { ...event('state_change', { '111': 18, '112': 12 }), time: 100 };
    expect(groupSteps([error, state])).toEqual([{ head: null, steps: [error, state] }]);
    expect(isWarning(state)).toBe(true);
  });

  it('keeps the state when no error step comes with it, and other states always', () => {
    const wash = { ...event('mop_wash_start'), time: 100 };
    const fault = { ...event('state_change', { '112': 12 }), time: 100 };
    const error = { ...event('error', { '311': 38 }), time: 200 };
    const remote = { ...event('state_change', { '112': 4 }), time: 200 };
    expect(groupSteps([wash, fault, error, remote])).toEqual([
      { head: null, steps: [wash, fault, error, remote] },
    ]);
  });

  it('shows the lowered suction only the first time, the pet cleaning always', () => {
    const quiet = event('parameter_change', { '221': 4 });
    const pet = event('parameter_change', { '221': 3 });
    const room = event('segment_clean_start');
    const petAgain = event('parameter_change', { '221': 3 });
    const events = [quiet, pet, room, event('parameter_change', { '221': 4 }), petAgain];
    expect(groupSteps(events)).toEqual([
      { head: null, steps: [quiet, pet] },
      { head: room, steps: [petAgain] },
    ]);
    // Each call starts over.
    expect(groupSteps(events)).toEqual(groupSteps(events));
  });

  it('does not count a hidden settings step as a small step', () => {
    const same = event('parameter_set', { '211': 1, '212': 65938, '213': 65938 });
    const room = event('segment_clean_start', { '2': 16 });
    const changed = event('parameter_set', { '211': 1, '212': 65938, '213': 65940 });
    expect(groupSteps([same, room, event('parameter_set'), changed])).toEqual([
      { head: room, steps: [changed] },
    ]);
  });

  it('groups the example payload', () => {
    const { events } = live as unknown as LivePayload;
    expect(groupSteps(events)).toEqual([
      { head: events[1], steps: [] },
      { head: events[3], steps: [events[4]] },
    ]);
  });
});

describe('groupSteps, the start of a clean', () => {
  const at = (time: number, type: string, values: Record<string, number>): TimelineEvent => ({
    time,
    type,
    raw_type: 0,
    values,
  });

  it.each([false, true])(
    'gives it the fields sent in the same second (head first: %s)',
    (headFirst) => {
      const sibling = at(100, 'clean_start', { '8': 1 });
      const head = at(100, 'clean_start', { '252': 3, '3': 2 });
      const groups = groupSteps(headFirst ? [head, sibling] : [sibling, head]);
      expect(groups).toHaveLength(1);
      expect(groups[0].head?.values).toEqual({ '8': 1, '252': 3, '3': 2 });
      expect(groups[0].head?.time).toBe(100);
    },
  );

  it('lets its own fields win', () => {
    const sibling = at(100, 'clean_start', { '3': 4, '8': 1 });
    const head = at(100, 'clean_start', { '252': 3, '3': 2 });
    expect(groupSteps([sibling, head])[0].head?.values).toEqual({ '8': 1, '252': 3, '3': 2 });
  });

  it('does not merge a sibling one second apart', () => {
    const sibling = at(99, 'clean_start', { '8': 1 });
    const head = at(100, 'clean_start', { '252': 3, '3': 2 });
    expect(groupSteps([sibling, head])).toEqual([{ head, steps: [] }]);
  });

  it('does not give a restarted clean the field 8 of the first start', () => {
    const first = [at(100, 'clean_start', { '8': 1 }), at(100, 'clean_start', { '252': 3 })];
    const second = at(500, 'clean_start', { '252': 3, '3': 2 });
    const groups = groupSteps([...first, second]);
    expect(groups[0].head?.values).toEqual({ '8': 1, '252': 3 });
    expect(groups[1].head).toBe(second);
  });

  it('keeps the same object without a sibling', () => {
    const head = at(100, 'clean_start', { '252': 3 });
    expect(groupSteps([head])[0].head).toBe(head);
  });

  it('does not merge events of another type in the same second', () => {
    const head = at(100, 'clean_start', { '252': 3 });
    const others = [
      at(100, 'segment_clean_start', { '2': 16, '3': 4 }),
      at(100, 'mop_attach', { '7': 1 }),
    ];
    const groups = groupSteps([head, ...others]);
    expect(groups[0].head).toBe(head);
    expect(groups[1].head).toBe(others[0]);
  });

  it('does not merge a same-second start that has a kind of its own', () => {
    const one = at(100, 'clean_start', { '252': 1, '3': 2 });
    const two = at(100, 'clean_start', { '252': 3, '8': 1 });
    const groups = groupSteps([one, two]);
    expect(groups[0].head).toBe(one);
    expect(groups[1].head).toBe(two);
  });

  it('never changes the start of a room', () => {
    const sibling = at(100, 'clean_start', { '8': 1 });
    const room = at(100, 'segment_clean_start', { '2': 16 });
    expect(groupSteps([sibling, room])[0].head).toBe(room);
  });
});

describe('isWarning', () => {
  it('marks a robot error and the return with a low battery', () => {
    expect(isWarning(event('state_change', { '112': 12 }))).toBe(true);
    expect(isWarning(event('state_change', { '111': 5, '112': 6, '1': 15 }))).toBe(true);
    expect(isWarning(event('state_change', { '111': 5, '112': 6, '1': 50 }))).toBe(false);
    expect(isWarning(event('state_change', { '111': 5, '112': 10 }))).toBe(false);
    expect(isWarning(event('state_change', { '112': 4 }))).toBe(false);
    expect(isWarning(event('state_change', { '112': 39 }))).toBe(false);
  });

  it('marks errors and failed mop washes', () => {
    expect(isWarning(event('error'))).toBe(true);
    expect(isWarning(event('mop_wash_end', { '531': 10 }))).toBe(true);
  });

  it('leaves other steps alone', () => {
    expect(isWarning(event('mop_wash_end', { '531': 0 }))).toBe(false);
    expect(isWarning(event('mop_wash_end'))).toBe(false);
    expect(isWarning(event('mop_wash_start', { '531': 10 }))).toBe(false);
    expect(isWarning(event('unknown'))).toBe(false);
  });
});

describe('stepIcon', () => {
  it('names the icon of a step by its kind', () => {
    expect(stepIcon(event('segment_clean_start', { '2': 16 }))).toBe('start');
    expect(stepIcon(event('task_end'))).toBe('finish');
    expect(stepIcon(event('mop_wash_start'))).toBe('mopWash');
    expect(stepIcon(event('dust_collection_start'))).toBe('dustEmpty');
    expect(stepIcon(event('mop_attach', { '7': 1 }))).toBe('step');
    expect(stepIcon(event('clean_start', { '252': 1 }))).toBe('start');
  });

  it('gives a skipped place the icon of a small step, as the step does not say who skipped', () => {
    const skipped = event('segment_skipped', { '2': 17 });
    expect(isWarning(skipped)).toBe(false);
    expect(stepIcon(skipped)).toBe('step');
  });

  it('gives a problem the warning icon, whatever its type', () => {
    expect(stepIcon(event('error', { '311': 38 }))).toBe('warning');
    expect(stepIcon(event('mop_wash_end', { '531': 3 }))).toBe('warning');
    expect(stepIcon(event('mop_wash_end', { '531': 0 }))).toBe('step');
  });

  it('gives the low-battery step the battery icon, which is a specific case of a warning', () => {
    expect(stepIcon(event('state_change', { '111': 5, '112': 6, '1': 15 }))).toBe('lowBattery');
    expect(stepIcon(event('state_change', { '111': 17, '112': 26, '1': 10 }))).toBe('lowBattery');
    expect(stepIcon(event('state_change', { '111': 5, '112': 6, '1': 16 }))).toBe('step');
    // The error event of the same meaning has the same icon (code 12).
    expect(stepIcon(event('error', { '311': 12 }))).toBe('lowBattery');
    // Other problems keep the triangle, also a state change to the error state.
    expect(stepIcon(event('state_change', { '111': 5, '112': 12 }))).toBe('warning');
    // A return to the dock with a charged battery is no problem.
    expect(stepIcon(event('state_change', { '111': 5, '112': 6, '1': 50 }))).toBe('step');
  });
});
