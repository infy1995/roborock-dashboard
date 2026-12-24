import {
  add,
  answered,
  dropUnsent,
  holdsOthers,
  MAX_AGE_MS,
  next,
  rowKey,
  settled,
  withoutWaiting,
  type Change,
  type QueueMoment,
} from './setting-queue';

let ids = 0;
beforeEach(() => {
  ids = 0;
});

const change = (key: string, option: string, more: Partial<Change> = {}): Change => ({
  id: ++ids,
  group: 'cleaning',
  key,
  option,
  vacuum: 'vacuum.one',
  epoch: 0,
  tappedAt: 1000,
  mode: 'vac_and_mop',
  stage: 'waiting',
  ...more,
});
const dock = (key: string, option: string, more: Partial<Change> = {}) => change(key, option, { group: 'dock', mode: null, ...more });
const at = (more: Partial<QueueMoment> = {}): QueueMoment => ({
  now: 1000,
  vacuum: 'vacuum.one',
  epoch: 0,
  mode: 'vac_and_mop',
  offered: () => true,
  blocked: () => false,
  changed: () => false,
  shows: () => false,
  ...more,
});
/** The queue in short: the option of each change and its stage. */
const short = (queue: readonly Change[]) => queue.map((one) => `${one.key}=${one.option} ${one.stage}`);
const reasons = (dropped: readonly { change: Change; reason: string }[]) =>
  dropped.map((one) => `${one.change.key} ${one.reason}`);

/** Taps an option as the card does: nothing where the row will be at it anyway. */
const tap = (queue: readonly Change[], one: Change, shown: string) =>
  settled(queue, one, { option: shown }) ? withoutWaiting(queue, rowKey(one)) : add(queue, one);

/** Sends until nothing is left, each answered `ok`; the options that went. */
function sentFrom(queue: readonly Change[]): string[] {
  const sent: string[] = [];
  for (let left = queue; ; ) {
    const out = left.find((one) => one.stage === 'sending');
    const step = next(out ? answered(left, out.id, true) : left, at());
    if (!step.send) {
      return sent;
    }
    sent.push(step.send.option);
    left = step.queue;
  }
}

describe('the row that will be', () => {
  it('value A, B on its way, then A: A goes after B', () => {
    const { queue } = next(add([], change('fan', 'B')), at());
    const after = tap(queue, change('fan', 'A'), 'A');
    expect(short(after)).toEqual(['fan=B sending', 'fan=A waiting']);
    expect(sentFrom(after)).toEqual(['A']);
  });

  it('value A, B on its way, C, then B: only B went', () => {
    const { queue } = next(add([], change('fan', 'B')), at());
    const after = tap(tap(queue, change('fan', 'C'), 'A'), change('fan', 'B'), 'A');
    expect(short(after)).toEqual(['fan=B sending']);
  });

  it('the same with B taken and not shown yet', () => {
    const held = [change('fan', 'B', { stage: 'held' })];
    expect(short(tap(held, change('fan', 'A'), 'A'))).toEqual(['fan=B held', 'fan=A waiting']);
    expect(short(tap(tap(held, change('fan', 'C'), 'A'), change('fan', 'B'), 'A'))).toEqual(['fan=B held']);
  });

  it('goes by the one on its way before the one held', () => {
    const queue = [change('fan', 'B', { stage: 'held' }), change('fan', 'C', { stage: 'sending' })];
    expect(settled(queue, change('fan', 'B'), { option: 'A' })).toBe(false);
    expect(settled(queue, change('fan', 'C'), { option: 'A' })).toBe(true);
  });

  it('value A, B waiting behind another row, then A: nothing of it goes', () => {
    const first = next(add([], change('water', '230')), at()).queue;
    const after = tap(tap(first, change('fan', 'B'), 'A'), change('fan', 'A'), 'A');
    expect(short(after)).toEqual(['water=230 sending']);
  });

  it('a value not reported is no option, and another time is another value', () => {
    expect(settled([], change('fan', 'A'), null)).toBe(false);
    const timed = dock('dry_when', 'schedule', { time: '22:00' });
    expect(settled([], timed, { option: 'schedule', time: '21:00' })).toBe(false);
    expect(settled([], timed, { option: 'schedule', time: '22:00' })).toBe(true);
  });

  it('a setting of the same name in the other group is another row', () => {
    expect(short(add([change('water', 'A')], dock('water', 'B')))).toEqual(['water=A waiting', 'water=B waiting']);
    expect(settled([change('water', 'A', { stage: 'held' })], dock('water', 'A'), { option: 'B' })).toBe(false);
  });
});

describe('add', () => {
  it('replaces a waiting change of the row in its place, with the new tap', () => {
    const queue = [change('fan', 'A'), change('water', '230'), change('route', '300')];
    const after = add(queue, change('fan', 'B', { tappedAt: 5000, mode: 'mop' }));
    expect(short(after)).toEqual(['fan=B waiting', 'water=230 waiting', 'route=300 waiting']);
    expect(after[0]).toMatchObject({ id: 4, tappedAt: 5000, mode: 'mop' });
  });
});

describe('next', () => {
  it('sends in the order of the taps, one at a time', () => {
    const first = next([change('fan', 'A'), change('water', '230')], at());
    expect(first.send).toMatchObject({ key: 'fan', stage: 'sending' });
    expect(next(first.queue, at())).toMatchObject({ send: null, dropped: [] });
    const second = next(answered(first.queue, first.send!.id, true), at());
    expect(second.send).toMatchObject({ key: 'water' });
    expect(short(second.queue)).toEqual(['fan=A held', 'water=230 sending']);
  });

  it('goes on after a failure in the middle', () => {
    const first = next([change('fan', 'A'), change('water', '230')], at());
    const second = next(answered(first.queue, first.send!.id, false), at());
    expect(second.send).toMatchObject({ key: 'water' });
    expect(short(second.queue)).toEqual(['water=230 sending']);
  });

  it('ends what the row was held at once a newer change of it goes', () => {
    const queue = [change('fan', 'A', { stage: 'held' }), change('water', '230', { stage: 'held' }), change('fan', 'B')];
    expect(short(next(queue, at()).queue)).toEqual(['water=230 held', 'fan=B sending']);
  });

  it('sends a change of 60 s and drops one a millisecond older', () => {
    expect(MAX_AGE_MS).toBe(60_000);
    expect(next([change('fan', 'A')], at({ now: 61_000 })).send).not.toBeNull();
    const late = next([change('fan', 'A')], at({ now: 61_001 }));
    expect([late.send, reasons(late.dropped), late.queue]).toEqual([null, ['fan too_old'], []]);
  });

  it.each([
    ['other_vacuum', { vacuum: 'vacuum.two' }],
    ['disconnected', { epoch: 1 }],
    ['blocked', { blocked: () => true }],
    ['mode_changed', { mode: 'mop' }],
    ['mode_changed', { mode: null }],
    ['not_offered', { offered: () => false }],
    ['settings_changed', { changed: () => true }],
  ] as const)('drops a change as %s', (reason, more) => {
    const { send, dropped, queue } = next([change('fan', 'A')], at(more));
    expect([send, reasons(dropped), queue]).toEqual([null, [`fan ${reason}`], []]);
  });

  it('names the first reason of several, in one order', () => {
    const all = { vacuum: 'vacuum.two', epoch: 1, now: 99_999, blocked: () => true, mode: 'mop', offered: () => false, changed: () => true };
    const order: string[] = [];
    let moment: Partial<QueueMoment> = all;
    for (const fixed of ['vacuum', 'epoch', 'now', 'blocked', 'mode', 'offered', 'changed'] as const) {
      order.push(next([change('fan', 'A')], at(moment)).dropped[0].reason);
      moment = { ...moment, [fixed]: at()[fixed] };
    }
    expect(order).toEqual(['other_vacuum', 'disconnected', 'too_old', 'blocked', 'mode_changed', 'not_offered', 'settings_changed']);
    expect(next([change('fan', 'A')], at(moment)).send).not.toBeNull();
  });

  it('lets go what the row shows already, told apart from what is dropped, whatever else is against it', () => {
    const against = { now: 99_999, blocked: () => true, offered: () => false };
    const { send, done, dropped, queue } = next([dock('a', '0'), dock('b', '1')], at({ ...against, shows: ({ key }) => key === 'a' }));
    expect([send, done.map(({ key }) => key), reasons(dropped), queue]).toEqual([null, ['a'], ['b too_old'], []]);
    // The one behind it goes.
    const step = next([dock('a', '0'), dock('b', '1')], at({ shows: ({ key }) => key === 'a' }));
    expect([step.send?.key, short(step.queue)]).toEqual(['b', ['b=1 sending']]);
  });

  it('does not go by a value of another vacuum or connection, nor by one that a change of its own may be about to replace', () => {
    const shows = () => true;
    expect(reasons(next([dock('a', '0')], at({ shows, vacuum: 'vacuum.two' })).dropped)).toEqual(['a other_vacuum']);
    expect(reasons(next([dock('a', '0')], at({ shows, epoch: 1 })).dropped)).toEqual(['a disconnected']);
    expect(next([dock('a', '0', { afterOwn: true })], at({ shows })).send?.key).toBe('a');
  });

  it('minds the mode neither for the mode itself, nor for the dock, nor where it was not known', () => {
    for (const one of [change('mode', 'mop'), dock('wash_water', '1'), change('fan', 'A', { mode: null })]) {
      expect(next([one], at({ mode: 'vacuum' })).send?.id).toBe(one.id);
    }
  });

  it('drops a cleaning change in an error and sends the one of the dock behind it', () => {
    const { send, dropped, queue } = next(
      [change('fan', 'A'), dock('wash_water', '1'), change('route', '300')],
      at({ blocked: (one) => one.group === 'cleaning' }),
    );
    expect(send).toMatchObject({ group: 'dock' });
    expect(reasons(dropped)).toEqual(['fan blocked']);
    // The one behind is judged when it is its turn.
    expect(short(queue)).toEqual(['wash_water=1 sending', 'route=300 waiting']);
  });
});

describe('dropUnsent', () => {
  const queue = () => [
    change('mode', 'mop', { stage: 'held' }),
    change('fan', 'A', { stage: 'sending' }),
    change('water', '230'),
    dock('wash_water', '1'),
  ];

  it('drops one group and never what is out', () => {
    const { queue: left, dropped } = dropUnsent(queue(), 'paused', 'cleaning');
    expect(short(left)).toEqual(['mode=mop held', 'fan=A sending', 'wash_water=1 waiting']);
    expect(reasons(dropped)).toEqual(['water paused']);
  });

  it('drops both groups without one', () => {
    const { queue: left, dropped } = dropUnsent(queue(), 'disconnected');
    expect(short(left)).toEqual(['mode=mop held', 'fan=A sending']);
    expect(reasons(dropped)).toEqual(['water disconnected', 'wash_water disconnected']);
  });
});

describe('holdsOthers', () => {
  it.each([
    ['waiting', 'cleaning', true],
    ['sending', 'cleaning', true],
    ['held', 'cleaning', true],
    ['waiting', 'dock', true],
    ['sending', 'dock', true],
    ['held', 'dock', false],
  ] as const)('a %s change of the %s: %s', (stage, group, holds) => {
    expect(holdsOthers([change('x', '1', { stage, group })])).toBe(holds);
  });

  it('an empty queue holds nothing', () => {
    expect(holdsOthers([])).toBe(false);
  });
});

describe('a change of the settings of the rooms', () => {
  const rooms = change('room_settings', '[]', { group: 'rooms', mode: 'custom' });

  it('goes only in the mode it was made in, whatever its key', () => {
    expect(next([rooms], at({ mode: 'custom' })).send?.option).toBe('[]');
    expect(reasons(next([rooms], at({ mode: 'mop' })).dropped)).toEqual(['room_settings mode_changed']);
    expect(reasons(next([rooms], at({ mode: null })).dropped)).toEqual(['room_settings mode_changed']);
  });

  it('holds the other controls until it is answered', () => {
    expect(holdsOthers([rooms])).toBe(true);
    expect(holdsOthers([{ ...rooms, stage: 'sending' }])).toBe(true);
  });
});
