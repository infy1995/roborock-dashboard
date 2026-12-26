// What a tap sends of the actions of a clean, of the whole home and of the way
// back, and how each of them ends waiting.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import type { CleanAction } from './clean-actions';
import {
  CONTROL,
  controlState,
  PENDING_MS,
  REFRESH,
  REFRESH_DELAY_MS,
  useControls,
  type CleanTarget,
  type Controls,
  type LiveState,
} from './controls';
import type { StationSwitch } from './facts';
import type { Hass } from './hass';

const t = createTranslator('en');
const ALL: CleanAction[] = [{ kind: 'skip' }, { kind: 'add_area' }, { kind: 'empty' }, { kind: 'wash' }];
const SWITCHES: StationSwitch[] = [
  { action: 'empty', entityId: 'switch.empty', on: false },
  { action: 'wash', entityId: 'switch.wash', on: false },
];
const CLEANING: LiveState = { state: 'segment_cleaning', active: true, open: true, place: 16 };
const WAY: LiveState = { state: 'returning_home', active: true, open: true, returning: true, place: null };
const PAUSED_WAY: LiveState = { ...WAY, state: 'paused' };

interface Props {
  state?: string;
  live?: LiveState;
  epoch?: number;
  entityId?: string;
  actions?: CleanAction[];
  station?: StationSwitch[];
  target?: CleanTarget;
}

let latest: Controls;
let ws: ReturnType<typeof pendingWS>;
let callService: ReturnType<typeof vi.fn>;
let debug: ReturnType<typeof vi.spyOn>;
let hass: Hass;
let root: HTMLElement;
const MARK = {};
let ends: {
  sent: ReturnType<typeof vi.fn<(vacuum: string) => object>>;
  refused: ReturnType<typeof vi.fn<(vacuum: string, mark: object) => void>>;
};
let reading: Promise<unknown> | null;

function Probe({
  state = 'cleaning',
  live = CLEANING,
  epoch = 0,
  entityId = VACUUM,
  actions = ALL,
  station = SWITCHES,
  target = { action: 'whole_home' },
}: Props) {
  latest = useControls(hass, entityId, state, live, t, epoch, station, {
    cleaning: null,
    reading: () => reading,
    actions,
    target: () => target,
    ends,
  }, []);
  return null;
}

const show = async (props: Props = {}) => {
  root = await mount(<Probe {...props} />);
};
const again = (props: Props = {}) => act(() => render(<Probe {...props} />, root));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const sent = () => ws.calls.filter((call) => call.message.type === CONTROL).map((call) => call.message);
const refreshes = () => ws.calls.filter((call) => call.message.type === REFRESH).length;
const answer = (data: unknown, index = 0) =>
  act(async () => {
    ws.calls[index].resolve(data);
    await vi.advanceTimersByTimeAsync(0);
  });
const lose = (index = 0) =>
  act(async () => {
    ws.calls[index].reject({ code: 'connection_lost' });
    await vi.advanceTimersByTimeAsync(0);
  });
const control = (action: string, more: object = {}) => ({ type: CONTROL, entity_id: VACUUM, action, ...more });
const waiting = () => latest.cleanActions.map((one) => one.disabled);
const logged = () => debug.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  ws = pendingWS();
  callService = vi.fn().mockResolvedValue(undefined);
  hass = fakeHass({ callWS: ws.callWS, callService: callService as Hass['callService'] });
  ends = { sent: vi.fn<(vacuum: string) => object>(() => MARK), refused: vi.fn<(vacuum: string, mark: object) => void>() };
  reading = null;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the way back as the main button', () => {
  it('stands for Resume on a clean paused on its way to the dock', () => {
    expect(controlState('paused', PAUSED_WAY).main).toEqual({ kind: 'back', disabled: false });
    expect(controlState('paused', PAUSED_WAY).dock).toEqual({ kind: 'end', disabled: false });
  });

  it('is not offered once the clean ended, and core is not asked to start instead', () => {
    expect(controlState('paused', { ...PAUSED_WAY, ended: true }).main).toEqual({ kind: 'resume', disabled: true });
  });

  it('leaves Resume to a pause away from the way, and to a return with no clean open', () => {
    expect(controlState('paused', { ...CLEANING, state: 'paused' }).main?.kind).toBe('resume');
    expect(controlState('paused', { ...PAUSED_WAY, open: false }).main).toEqual({ kind: 'resume', disabled: false });
  });
});

describe('useControls: skip and add an area', () => {
  it('sends nothing on mount, a push or a reconnect', async () => {
    await show();
    await again({ live: { ...CLEANING, place: 17 } });
    await again({ epoch: 1 });
    await wait(PENDING_MS * 2);
    expect(ws.calls).toEqual([]);
  });

  it('sends the place shown at the tap, once, and every other action waits', async () => {
    await show();
    await act(() => {
      latest.act('skip');
      latest.act('skip');
      latest.press('empty');
    });
    expect(sent()).toEqual([control('skip', { place: 16 })]);
    expect([...latest.pending]).toEqual(['skip']);
    expect(waiting()).toEqual([true, true, true, true]);
    expect(latest.buttons.main).toEqual({ kind: 'pause', disabled: false });
    expect(latest.buttons.dock).toEqual({ kind: 'end', disabled: false });
    expect(logged()).toContain('control skip: sending');
    expect(logged()).not.toContain('16');
  });

  it('sends nothing without a place, without the action or for one not offered', async () => {
    await show({ live: { ...CLEANING, place: null } });
    await act(() => latest.act('skip'));
    await again({ actions: [] });
    await act(() => latest.act('skip'));
    await act(() => latest.addArea([0, 0, 800, 800], 0));
    await act(() => latest.press('empty'));
    expect(ws.calls).toEqual([]);
    expect(callService).not.toHaveBeenCalled();
  });

  it('sends the area and the map', async () => {
    await show();
    await act(() => latest.addArea([25000, 24000, 25800, 24800], 1));
    expect(sent()).toEqual([control('add_area', { map: 1, area: [25000, 24000, 25800, 24800] })]);
    expect([...latest.pending]).toEqual(['add_area']);
    expect(logged()).not.toContain('25000');
  });

  it('waits for the answer whatever is pushed, then for the place to change', async () => {
    await show();
    await act(() => latest.act('skip'));
    await wait(PENDING_MS * 3);
    await again({ live: { ...CLEANING, place: null } });
    await again({ state: 'paused', live: { ...CLEANING, state: 'paused', place: 17 } });
    expect([...latest.pending]).toEqual(['skip']);
    await again({ live: { ...CLEANING, place: null } });
    await answer({ code: 'ok' });
    expect([...latest.pending]).toEqual(['skip']);
    await again({ live: { ...CLEANING, place: 18 } });
    expect([...latest.pending]).toEqual([]);
    expect(latest.notices).toEqual([]);
  });

  it.each([
    ['the state of core', { state: 'returning', live: WAY }],
    ['the finer state', { live: { ...CLEANING, state: 'washing_the_mop' } }],
    ['the connection', { epoch: 1 }],
    ['the vacuum', { entityId: 'vacuum.other' }],
  ] as const)('after an ok ends with a change of %s', async (_, change) => {
    await show();
    await act(() => latest.act('skip'));
    await answer({ code: 'ok' });
    await again(change);
    expect([...latest.pending]).toEqual([]);
  });

  it('after an ok ends 10 s later without a change, and asks for no refresh', async () => {
    await show();
    await act(() => latest.addArea([0, 0, 800, 800], 0));
    await answer({ code: 'ok' });
    await wait(PENDING_MS - 1);
    expect([...latest.pending]).toEqual(['add_area']);
    await wait(1);
    expect([...latest.pending]).toEqual([]);
    expect(refreshes()).toBe(0);
  });

  it.each([
    ['the connection', { epoch: 1 }],
    ['the vacuum', { entityId: 'vacuum.other' }],
  ] as const)('a change of %s ends one still unanswered', async (_, change) => {
    await show();
    await act(() => latest.act('skip'));
    await again(change);
    expect([...latest.pending]).toEqual([]);
  });

  it('after an ok ends at once where the new place is already shown', async () => {
    await show();
    await act(() => latest.act('skip'));
    await again({ live: { ...CLEANING, place: 17 } });
    await answer({ code: 'ok' });
    expect([...latest.pending]).toEqual([]);
  });

  it('after an ok waits while the robot is between two places', async () => {
    await show();
    await act(() => latest.act('skip'));
    await again({ live: { ...CLEANING, place: null } });
    await answer({ code: 'ok' });
    expect([...latest.pending]).toEqual(['skip']);
  });

  it('tells a refusal that comes after the new place was pushed', async () => {
    await show();
    await act(() => latest.act('skip'));
    await again({ live: { ...CLEANING, place: 17 } });
    await answer({ code: 'refused', reason: 'place_changed' });
    expect(latest.notices).toEqual(['The vacuum has already moved on, so nothing was skipped.']);
    expect([...latest.pending]).toEqual([]);
  });

  it('keeps its notice beside that of a Pause that failed meanwhile', async () => {
    callService.mockRejectedValue({ message: 'Error while calling pause' });
    await show();
    await act(() => latest.act('skip'));
    await act(() => latest.press('pause'));
    await wait(0);
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([
      "The vacuum didn't confirm the skip. It may have moved on anyway.",
      "The vacuum didn't confirm pausing. It may have stopped anyway.",
    ]);
  });

  it('tells nothing of another vacuum', async () => {
    await show();
    await act(() => latest.act('skip'));
    await again({ entityId: 'vacuum.other' });
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([]);
  });

  it.each([
    ['skip', { code: 'timeout' }, "The vacuum didn't confirm the skip. It may have moved on anyway."],
    ['skip', null, "The vacuum didn't confirm the skip. It may have moved on anyway."],
    ['add_area', { code: 'timeout' }, "The vacuum didn't confirm the area. It may have taken it anyway."],
    ['add_area', null, "The vacuum didn't confirm the area. It may have taken it anyway."],
    ['add_area', { code: 'refused', reason: 'map_changed' }, 'The map has changed, so the area was not added.'],
    ['skip', { code: 'refused', reason: 'robot_busy' }, "The vacuum is busy now. Try again when it's free."],
    ['skip', { code: 'busy' }, "The vacuum is busy now. Try again when it's free."],
    ['skip', { code: 'unavailable' }, "The command did not work. Try again."],
  ] as const)('%s answered %j is told', async (kind, data, text) => {
    await show();
    await act(() => (kind === 'skip' ? latest.act('skip') : latest.addArea([0, 0, 800, 800], 0)));
    await (data ? answer(data) : lose());
    expect(latest.notices).toEqual([text]);
    expect([...latest.pending]).toEqual([]);
    expect(sent()).toHaveLength(1);
  });
});

describe('useControls: the dock during a clean', () => {
  it('turns its switch on, and off where it is its Stop', async () => {
    await show();
    await act(() => latest.press('empty'));
    expect(callService).toHaveBeenLastCalledWith('switch', 'turn_on', {}, { entity_id: 'switch.empty' }, false);
    const station = [SWITCHES[0], { ...SWITCHES[1], on: true }];
    await again({ actions: [{ kind: 'wash', running: true }], station, live: { ...CLEANING, state: 'washing_the_mop' } });
    await act(() => latest.stop('wash'));
    expect(callService).toHaveBeenLastCalledWith('switch', 'turn_off', {}, { entity_id: 'switch.wash' }, false);
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
  });

  it('a Stop never waits for another call and never starts anything; a start never stops', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const washing = [SWITCHES[0], { ...SWITCHES[1], on: true }];
    const running: CleanAction[] = [{ kind: 'skip' }, { kind: 'empty' }, { kind: 'wash', running: true }];
    await show({ actions: running, station: washing });
    await act(() => latest.act('skip'));
    expect(waiting()).toEqual([true, true, false]);
    await act(() => {
      latest.press('wash');
      latest.stop('empty');
    });
    expect(callService).not.toHaveBeenCalled();
    await act(() => {
      latest.stop('wash');
      latest.stop('wash');
    });
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['turn_off']);
    // The switch went off: a late tap on the Stop sends nothing.
    await again({ actions: [{ kind: 'wash', running: true }], station: SWITCHES });
    await act(() => latest.stop('wash'));
    expect(callService).toHaveBeenCalledTimes(1);
    expect(logged()).toContain('no stop sent, it is off already');
  });
});

describe('useControls: the whole home', () => {
  const docked: Props = { state: 'docked', live: { state: null, active: false }, actions: [] };

  it('is sent as our own control, never as core’s start, and reads core once 5 s later', async () => {
    reading = new Promise(() => {});
    await show(docked);
    await act(() => latest.press('clean'));
    expect(sent()).toEqual([control('whole_home')]);
    expect(callService).not.toHaveBeenCalled();
    await answer({ code: 'ok' });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
    await wait(PENDING_MS);
    expect([...latest.pending]).toEqual([]);
  });

  it.each([
    [{ code: 'timeout' }, "The vacuum didn't confirm the start. It may have started anyway."],
    [{ code: 'refused', reason: 'robot_busy' }, "The vacuum is busy now. Try again when it's free."],
    [{ code: 'failed' }, "The command did not work. Try again."],
  ])('answered %j is told', async (data, text) => {
    await show(docked);
    await act(() => latest.press('clean'));
    await answer(data);
    expect(latest.notices).toEqual([text]);
    expect([...latest.pending]).toEqual([]);
  });

  it('leaves Clean in an error and Resume to core’s start', async () => {
    await show({ ...docked, state: 'error', target: null });
    await act(() => latest.press('clean'));
    await again({ state: 'paused', live: { ...CLEANING, state: 'paused' }, actions: [] });
    await act(() => latest.press('resume'));
    expect(callService.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['vacuum', 'start'],
      ['vacuum', 'start'],
    ]);
    expect(sent()).toEqual([]);
  });
});

describe('useControls: back to cleaning', () => {
  const paused: Props = { state: 'paused', live: PAUSED_WAY, actions: [] };
  const going: Props = { state: 'returning', live: WAY, actions: [{ kind: 'back' }] };

  it.each([
    ['the main button', paused],
    ['the pill', going],
  ])('%s sends it once, never core’s start, and reads core once 5 s later', async (_, props) => {
    await show(props);
    await act(() => {
      latest.press('back');
      latest.press('back');
    });
    expect(sent()).toEqual([control('back_to_clean')]);
    expect(callService).not.toHaveBeenCalled();
    expect([...latest.pending]).toEqual(['back']);
    await answer({ code: 'ok' });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
  });

  it.each([
    ['a change of state', () => again({ state: 'cleaning', live: CLEANING })],
    ['10 s', () => wait(PENDING_MS)],
    ['a reconnect', () => again({ ...going, epoch: 1 })],
    ['another vacuum', () => again({ ...going, entityId: 'vacuum.other' })],
  ])('waits after an ok until %s', async (_, ending) => {
    await show(going);
    await act(() => latest.press('back'));
    await answer({ code: 'ok' });
    await ending();
    expect([...latest.pending]).toEqual([]);
  });

  it.each([
    [{ code: 'refused', reason: 'nothing_to_resume' }, 'This clean can no longer be resumed.'],
    [{ code: 'refused', reason: 'robot_busy' }, "The vacuum is busy now. Try again when it's free."],
    [{ code: 'timeout' }, "The vacuum didn't confirm going back to cleaning. It may have gone back anyway."],
    [null, "The vacuum didn't confirm going back to cleaning. It may have gone back anyway."],
  ] as const)('answered %j is told', async (data, text) => {
    await show(going);
    await act(() => latest.press('back'));
    await (data ? answer(data) : lose());
    expect(latest.notices).toEqual([text]);
    expect([...latest.pending]).toEqual([]);
  });
});

describe('useControls: Resume of a clean that stayed on the dock', () => {
  const live: LiveState = { state: 'charging', active: true, open: true, returning: true, place: null };
  const stayed: Props = { state: 'docked', live, actions: [] };

  it('goes once as the way back, never as core’s start, and reads core once 5 s later', async () => {
    await show(stayed);
    await act(() => {
      latest.press('resume');
      latest.press('resume');
    });
    expect(sent()).toEqual([control('back_to_clean')]);
    expect(callService).not.toHaveBeenCalled();
    expect([...latest.pending]).toEqual(['resume']);
    expect(latest.buttons.main?.disabled).toBe(true);
    expect(logged()).toContain('control resume: sending back_to_clean');
    await answer({ code: 'ok' });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
  });

  it.each([
    [{ code: 'refused', reason: 'nothing_to_resume' }, 'This clean can no longer be resumed.'],
    [{ code: 'timeout' }, "The vacuum didn't confirm going back to cleaning. It may have gone back anyway."],
  ] as const)('answered %j is told', async (data, text) => {
    await show(stayed);
    await act(() => latest.press('resume'));
    await answer(data);
    expect(latest.notices).toEqual([text]);
    expect([...latest.pending]).toEqual([]);
  });

  it('sends nothing for another vacuum that is shown before the answer', async () => {
    await show(stayed);
    await act(() => latest.press('resume'));
    await again({ ...stayed, entityId: 'vacuum.other' });
    expect([...latest.pending]).toEqual([]);
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([]);
    expect(sent()).toHaveLength(1);
  });

  it('stays core’s start where the vacuum is not on a way back', async () => {
    await show({ ...stayed, live: { ...live, returning: false } });
    await act(async () => latest.press('resume'));
    expect(callService.mock.calls.map((call) => call.slice(0, 2))).toEqual([['vacuum', 'start']]);
    expect(sent()).toEqual([]);
  });
});

describe('useControls: an End of the card', () => {
  it('is told as it is sent', async () => {
    await show();
    await act(async () => latest.press('end'));
    expect(ends.sent).toHaveBeenCalledExactlyOnceWith(VACUUM);
    expect(ends.refused).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', { message: 'Not allowed' }, 1],
    ['without a reason', {}, 1],
    ['not confirmed', { message: 'Error while calling return_to_base' }, 0],
    ['lost with the connection', { error: { code: 3 } }, 0],
  ])('that is %s', async (_, error, times) => {
    callService.mockRejectedValue(error);
    await show();
    await act(async () => latest.press('end'));
    await wait(0);
    expect(ends.refused.mock.calls).toEqual(Array(times).fill([VACUUM, MARK]));
  });
});

describe('useControls: the notice of the way back', () => {
  const going: Props = { state: 'returning', live: WAY, actions: [{ kind: 'back' }] };
  const gone = 'This clean can no longer be resumed.';
  const docked: Props = { state: 'docked', live: { ...WAY, state: 'charging', returning: false }, actions: [] };

  it('belongs to the moment of the answer, not of the tap', async () => {
    await show(going);
    await act(() => latest.press('back'));
    await again({ state: 'paused', live: PAUSED_WAY, actions: [] });
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual(["The vacuum didn't confirm going back to cleaning. It may have gone back anyway."]);
  });

  it('is not told for another vacuum', async () => {
    await show(going);
    await act(() => latest.press('back'));
    await again({ ...going, entityId: 'vacuum.other' });
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([]);
  });

  it('that the clean is gone is not told over one that runs again', async () => {
    await show(going);
    await act(() => latest.press('back'));
    await again({ state: 'cleaning', live: CLEANING, actions: [] });
    await answer({ code: 'refused', reason: 'nothing_to_resume' });
    expect(latest.notices).toEqual([]);
  });

  it('any other failure is told over a clean that runs again', async () => {
    await show(going);
    await act(() => latest.press('back'));
    await again({ state: 'cleaning', live: CLEANING, actions: [] });
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual(["The vacuum didn't confirm going back to cleaning. It may have gone back anyway."]);
  });

  it('that the clean is gone is told where core still says cleaning on the way', async () => {
    const stale: Props = { state: 'cleaning', live: WAY, actions: [{ kind: 'back' }] };
    await show(stale);
    await act(() => latest.press('back'));
    await answer({ code: 'refused', reason: 'nothing_to_resume' });
    expect(latest.notices).toEqual([gone]);
  });

  async function refused() {
    await show(going);
    await act(() => latest.press('back'));
    await answer({ code: 'refused', reason: 'nothing_to_resume' });
  }

  it('that the clean is gone stays over a change of state', async () => {
    await refused();
    await again(docked);
    await again({ state: 'idle', live: { ...docked.live!, state: 'idle' }, actions: [] });
    expect(latest.notices).toEqual([gone]);
  });

  it.each([
    ['the next tap', () => act(async () => latest.press('end'))],
    ['a running clean', () => again({ state: 'cleaning', live: CLEANING })],
    ['a reconnect', () => again({ ...docked, epoch: 1 })],
    ['another vacuum', () => again({ ...docked, entityId: 'vacuum.other' })],
  ])('that the clean is gone goes with %s', async (_, ending) => {
    await refused();
    await again({ ...docked, state: 'idle' });
    await ending();
    expect(latest.notices).toEqual([]);
    // Gone for good.
    await again(docked);
    expect(latest.notices).toEqual([]);
  });
});
