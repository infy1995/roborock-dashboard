import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import {
  callSwitch,
  callVacuum,
  mapName,
  pausedClean,
  roomShown,
  stationState,
  controlNote,
  controlState,
  PENDING_MS,
  SERVICE_OF,
  CONTROL,
  REFRESH,
  REFRESH_DELAY_MS,
  useControls,
  roomsNotice,
  type ButtonKind,
  type CleanTarget,
  type RoomsCall,
  type ZonesCall,
  type Controls,
  type LiveState,
  type OrderCall,
  type OrderOutcome,
  type SettingKey,
  type StationAction,
} from './controls';
import type { Part, PartKey, StationSwitch } from './facts';
import type { Hass } from './hass';
import { routinesState } from './routines';
import type { CleaningPayload, DeviceBlock, DeviceSettingRow, DeviceSettingsGroup } from './types';
import liveDockSettings from '../../../tests/fixtures/websocket/live_dock_settings.json';

const kinds = (state: string, live: string | null = null, active = false, more: Partial<LiveState> = {}) => {
  const { main, dock } = controlState(state, { state: live, active, ...more });
  const show = (button: typeof main) =>
    button ? `${button.kind}${button.disabled ? ' (off)' : button.through ? ` (${button.through})` : ''}` : null;
  return [show(main), show(dock)];
};

describe('controlState', () => {
  it.each([
    ['docked', null, false, ['clean', 'dock (off)']],
    ['idle', null, false, ['clean', 'dock']],
    ['cleaning', 'cleaning', true, ['pause', 'end']],
    ['paused', 'paused', true, ['resume', 'end']],
    ['returning', 'returning_home', false, ['pause', null]],
    // Core reports a paused return as paused too; no clean is open then.
    ['paused', 'paused', false, ['resume', null]],
    ['docked', 'updating', false, ['clean (off)', 'dock (off)']],
    ['docked', 'emptying_the_bin', false, ['clean (off)', 'dock (off)']],
    ['docked', 'washing_the_mop', false, ['clean (off)', 'dock (off)']],
    ['docked', 'washing_the_mop_2', false, ['clean (off)', 'dock (off)']],
    ['returning', 'going_to_wash_the_mop', true, ['pause', 'end']],
    ['cleaning', 'mapping', false, ['pause', null]],
    ['error', 'error', false, ['clean', null]],
    ['unavailable', null, false, [null, null]],
    // A stale live state of a vacuum that core now calls unavailable gives no button.
    ['unavailable', 'going_to_wash_the_mop', true, [null, null]],
    ['unavailable', 'mapping', false, [null, null]],
    ['unknown', null, false, [null, null]],
  ] as const)('%s / %s / active %s gives %j', (state, live, active, expected) => {
    expect(kinds(state, live, active)).toEqual(expected);
  });

  it.each([
    // A clean core has open: Resume for Clean, wherever a start is offered.
    ['docked', 'charging', ['resume', 'dock (off)']],
    ['docked', null, ['resume', 'dock (off)']],
    ['idle', 'idle', ['resume', 'end']],
    ['docked', 'updating', ['resume (off)', 'dock (off)']],
    ['docked', 'emptying_the_bin', ['resume (off)', 'dock (off)']],
    ['cleaning', 'washing_the_mop', ['resume (off)', 'dock (off)']],
    ['error', 'error', ['resume', null]],
    // The rest as without it.
    ['cleaning', 'cleaning', ['pause', 'end']],
    ['paused', 'paused', ['resume', 'end']],
    ['returning', 'returning_home', ['pause', null]],
    ['returning', 'going_to_wash_the_mop', ['pause', 'end']],
    ['docked', 'mapping', ['pause', null]],
    ['unavailable', 'charging', [null, null]],
    ['unknown', null, [null, null]],
  ] as const)('%s / %s with a clean open gives %j', (state, live, expected) => {
    expect(kinds(state, live, true, { open: true })).toEqual(expected);
  });

  it.each([
    // Until the live data is there core's start is not offered where it may be wrong.
    ['paused', { unread: true }, ['resume (off)', null]],
    ['error', { unread: true }, ['clean (off)', null]],
    ['docked', { unread: true }, ['clean', 'dock (off)']],
    ['idle', { unread: true }, ['clean', 'dock']],
    // Core's start would send the vacuum to the dock.
    ['docked', { open: true, returning: true }, ['resume (off)', 'dock (off)']],
    // Unless it stayed on its dock: the integration's way back goes on with the clean.
    ['docked', { open: true, returning: true, state: 'charging' }, ['resume (back_to_clean)', 'dock (off)']],
    ['docked', { open: true, returning: true, state: 'charging_complete' }, ['resume (back_to_clean)', 'dock (off)']],
    ['docked', { open: true, returning: true, state: 'charging', ended: true }, ['resume (off)', 'dock (off)']],
    ['docked', { open: true, returning: true, state: 'emptying_the_bin' }, ['resume (off)', 'dock (off)']],
    ['docked', { open: true, returning: true, state: 'updating' }, ['resume (off)', 'dock (off)']],
    ['docked', { open: false, returning: true, state: 'charging' }, ['clean', 'dock (off)']],
    // Not on a way back: core's start goes on with it.
    ['docked', { open: true, state: 'charging' }, ['resume', 'dock (off)']],
    ['idle', { open: true, returning: true, state: 'charging' }, ['resume (off)', 'end']],
    ['error', { open: true, returning: true, state: 'charging_problem' }, [null, 'dock']],
    ['idle', { open: true, returning: true }, ['resume (off)', 'end']],
    ['docked', { returning: true }, ['clean', 'dock (off)']],
    // The clean is over though core still reports it open.
    ['docked', { open: true, ended: true }, ['resume (off)', 'dock (off)']],
    ['idle', { open: true, ended: true }, ['resume (off)', 'end']],
    ['paused', { open: true, ended: true }, ['resume (off)', null]],
    ['error', { open: true, ended: true }, ['resume (off)', null]],
    ['docked', { ended: true }, ['clean', 'dock (off)']],
  ] as const)('%s with %j gives %j', (state, more, expected) => {
    expect(kinds(state, null, false, more)).toEqual(expected);
  });

  it('gives Clean on the dock while only a start of ours says a clean is on', () => {
    expect(kinds('docked', 'charging', true, { open: false })).toEqual(['clean', 'dock (off)']);
    expect(controlNote('docked', { state: 'charging', active: true, open: false, charging: true })).toBeNull();
  });

  it.each([null, 'error', 'mapping', 'going_to_wash_the_mop', 'updating', 'washing_the_mop'])(
    'in an error (finer state %s) the start stays, and on the way back only the dock, which core would send it to',
    (live) => {
      expect(kinds('error', live)).toEqual(['clean', null]);
      expect(kinds('error', live, true, { open: true })).toEqual(['resume', null]);
      expect(kinds('error', live, false, { returning: true })).toEqual([null, 'dock']);
      expect(kinds('error', live, true, { open: true, returning: true })).toEqual([null, 'dock']);
    },
  );

  it('gives none in an error that is the robot saying it is offline', () => {
    expect(kinds('error', 'device_offline')).toEqual([null, null]);
    expect(kinds('error', 'device_offline', true, { open: true, returning: true })).toEqual([null, null]);
  });

  it('minds the way back only in an error', () => {
    expect(kinds('unavailable', null, false, { returning: true })).toEqual([null, null]);
    expect(kinds('paused', 'paused', false, { returning: true })).toEqual(['resume', null]);
    expect(kinds('docked', 'charging', false, { returning: true })).toEqual(['clean', 'dock (off)']);
  });

  it('knows the service of each button', () => {
    expect(SERVICE_OF).toEqual({
      clean: 'start',
      resume: 'start',
      pause: 'pause',
      dock: 'return_to_base',
      end: 'return_to_base',
    });
  });
});

describe('on patrol or driven by hand', () => {
  it.each([
    ['patrol', 'unknown', 'patrol'],
    ['manual_mode', 'cleaning', 'by_hand'],
    ['remote_control_active', 'cleaning', 'by_hand'],
    // The robot's state comes with a push, core's own may be older.
    ['patrol', 'docked', 'patrol'],
  ])('%s (core: %s) has no button and says so', (state, vacuum, note) => {
    for (const open of [false, true]) {
      const live = { state, active: open, open };
      expect(controlState(vacuum, live)).toEqual({ main: null, dock: null });
      expect(controlNote(vacuum, live)).toBe(note);
      expect(stationState(vacuum, live, [{ action: 'empty', entityId: 'switch.a', on: false }])).toEqual([]);
      expect(routinesState(vacuum, live)).toBe('hidden');
    }
  });

  it('a vacuum that cannot be reached is offline all the same', () => {
    expect(controlNote('unavailable', { state: 'patrol', active: false })).toBe('offline');
  });
});

describe('controlNote', () => {
  it.each([
    ['docked', { open: true }, 'unfinished'],
    ['docked', { open: true, charging: true }, 'unfinished_charging'],
    // Also where it stayed on the dock, whose Resume the integration sends.
    ['docked', { open: true, returning: true, state: 'charging', charging: true }, 'unfinished_charging'],
    ['docked', { charging: true }, null],
    // No Resume to explain: the dock works, or a map is being built.
    ['docked', { open: true, charging: true, state: 'washing_the_mop' }, null],
    ['docked', { open: true, state: 'updating' }, null],
    ['docked', { open: true, state: 'mapping' }, null],
    ['idle', { open: true, charging: true }, null],
    ['paused', { open: true }, null],
    ['cleaning', { open: true }, null],
    ['error', {}, 'error_clean'],
    ['error', { open: true, charging: true }, 'error_resume'],
    ['error', { returning: true }, 'error_dock'],
    ['error', { open: true, returning: true }, 'error_dock'],
    ['unavailable', { open: true, returning: true }, 'offline'],
    ['error', { state: 'device_offline' }, 'offline'],
    ['error', { state: 'device_offline', open: true, returning: true }, 'offline'],
    ['unknown', {}, null],
  ] as const)('%s with %j is %s', (state, more, expected) => {
    expect(controlNote(state, { state: null, active: false, ...more })).toBe(expected);
  });
});

describe('pausedClean', () => {
  it.each([
    ['paused', true, true],
    // A paused return after the clean ended: no clean is open.
    ['paused', false, false],
    ['cleaning', true, false],
    ['returning', true, false],
    ['docked', false, false],
    ['idle', true, false],
  ])('%s with active %s is %s', (state, active, expected) => {
    expect(pausedClean(state, { active })).toBe(expected);
  });
});

describe('roomShown', () => {
  it.each([
    ['cleaning', true, true],
    // Core ended the clean and still says cleaning.
    ['cleaning', false, false],
    ['paused', true, true],
    ['paused', false, false],
    ['returning', true, false],
    ['docked', true, false],
    ['idle', false, false],
    ['error', true, false],
  ])('%s with active %s is %s', (state, active, expected) => {
    expect(roomShown(state, { active })).toBe(expected);
  });
});

describe('callVacuum', () => {
  it('sends the domain, the service and the target, and no toast of its own', async () => {
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = fakeHass({ callService });
    await callVacuum(hass, VACUUM, 'return_to_base');
    expect(callService).toHaveBeenCalledExactlyOnceWith(
      'vacuum',
      'return_to_base',
      {},
      { entity_id: VACUUM },
      false,
    );
  });
});

const t = createTranslator('en');
let latest: Controls | null = null;
/** The notice shown, null without one; all of them where there are more. */
const noticed = () => (latest!.notices.length > 1 ? latest!.notices : (latest!.notices[0] ?? null));
/** The changes of settings that are not shown yet, by their row: the newest option, and whether it still waits to be sent. */
const pendingRows = () =>
  Object.fromEntries(
    [...latest!.pendingSettings].map(([row, one]) => [row, `${one.option}${one.sending ? '' : ' (waits)'}`]),
  );

function Probe({
  hass,
  state,
  live = { state: null, active: false },
  epoch = 0,
  station = [],
}: {
  hass: Hass;
  state: string;
  live?: { state: string | null; active: boolean };
  epoch?: number;
  station?: StationSwitch[];
}) {
  latest = useControls(hass, VACUUM, state, live, t, epoch, station, undefined, []);
  return null;
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const press = (kind: ButtonKind | StationAction) => act(() => latest!.press(kind));
const stop = (action: StationAction) => act(() => latest!.stop(action));

describe('useControls', () => {
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    callService = vi.fn().mockResolvedValue(undefined);
    hass = fakeHass({ callService: callService as Hass['callService'] });
    latest = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('calls nothing on mount, re-render or reconnect', async () => {
    const target = await mount(<Probe hass={hass} state="idle" />);
    await act(() => render(<Probe hass={{ ...hass }} state="idle" />, target));
    await act(() => render(<Probe hass={{ ...hass, connected: false }} state="idle" />, target));
    await act(() => render(<Probe hass={{ ...hass, connected: true }} state="idle" />, target));
    expect(callService).not.toHaveBeenCalled();
  });

  it('sends the service of the button once and is pending until the state changes', async () => {
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    expect(callService).toHaveBeenCalledTimes(1);
    expect(callService.mock.calls[0].slice(0, 2)).toEqual(['vacuum', 'start']);
    expect([...latest!.pending]).toEqual(['clean']);
    await press('clean');
    expect(callService).toHaveBeenCalledTimes(1);
    await act(() => render(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} />, target));
    expect([...latest!.pending]).toEqual([]);
  });

  it('is pending 10 s after the call ends if the state does not change', async () => {
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS - 1)));
    expect([...latest!.pending]).toEqual(['clean']);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect([...latest!.pending]).toEqual([]);
  });

  it('does not count the time of a call that has not ended', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect([...latest!.pending]).toEqual(['clean']);
  });

  it('never disables Pause or the dock button of a pending call of another button', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} />);
    await press('end');
    expect([...latest!.pending]).toEqual(['end']);
    const { main, dock } = latest!.buttons;
    expect(main).toMatchObject({ kind: 'pause', disabled: false });
    // Its own call is pending: no second tap.
    expect(dock).toMatchObject({ kind: 'end', disabled: true });
  });

  it('disables Clean, Resume and the rest while another call is pending', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="idle" />);
    await press('dock');
    expect(latest!.buttons.main).toMatchObject({ kind: 'clean', disabled: true });
    expect(latest!.buttons.dock).toMatchObject({ kind: 'dock', disabled: true });
    expect(latest!.busy).toBe(true);
  });

  it('gives a pending Pause no second tap', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="returning" live={{ state: 'returning_home', active: false }} />);
    await press('pause');
    expect([...latest!.pending]).toEqual(['pause']);
    expect(latest!.buttons.main!.disabled).toBe(true);
  });

  it('shows a notice for a call core did not confirm and sends nothing again', async () => {
    callService.mockRejectedValue({ code: 'home_assistant_error', message: 'Error while calling start' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(noticed()).toBe("The vacuum didn't confirm the start. It may have started anyway.");
    expect([...latest!.pending]).toEqual([]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['pause', 'cleaning', "The vacuum didn't confirm pausing. It may have stopped anyway."],
    ['resume', 'paused', "The vacuum didn't confirm the start. It may have started anyway."],
    ['dock', 'idle', "The vacuum didn't confirm going to the dock. It may be on its way anyway."],
    ['end', 'cleaning', "The vacuum didn't confirm going to the dock. It may be on its way anyway."],
  ] as const)('names what %s may have done', async (kind, state, notice) => {
    callService.mockRejectedValue({ message: 'Error while calling x' });
    await mount(<Probe hass={hass} state={state} live={{ state, active: true }} />);
    await press(kind);
    await flush();
    expect(noticed()).toBe(notice);
  });

  it('gives the reason of any other error', async () => {
    callService.mockRejectedValue({ code: 'service_validation_error', message: 'Entity is unavailable' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    // Core's English words are not shown to a Polish user: the notice is plain.
    expect(noticed()).toBe("The command did not work. Try again.");
  });

  it('gives a plain notice for an error without a message', async () => {
    callService.mockRejectedValue(undefined);
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(noticed()).toBe("The command did not work. Try again.");
  });

  it('drops the notice when the state changes or the next button is pressed', async () => {
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(noticed()).not.toBeNull();
    await press('dock');
    expect(noticed()).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS)));
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    await press('clean');
    await flush();
    expect(noticed()).not.toBeNull();
    await act(() => render(<Probe hass={hass} state="docked" />, target));
    expect(noticed()).toBeNull();
  });

  it('logs what was asked and what came, without ids', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    const formats = debug.mock.calls.map((call) => call[0]);
    expect(formats).toContain('roborock-dashboard-card: control %s: calling vacuum.%s');
    expect(formats).toContain('roborock-dashboard-card: control %s: failed (%s)');
    expect(JSON.stringify(debug.mock.calls)).not.toContain(VACUUM);
    debug.mockRestore();
  });
});

describe('mapName', () => {
  const entry = (id: string, device_id = 'dev') => ({ entity_id: id, platform: 'roborock', device_id });
  const states = (names: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(names).map(([id, friendly_name]) => [id, { entity_id: id, state: 'x', attributes: { friendly_name } }]),
    );

  it('names the current map only where there are several', () => {
    const hass = fakeHass({
      entities: {
        [VACUUM]: entry(VACUUM),
        'image.a': entry('image.a'),
        'image.b': entry('image.b'),
        'image.other': entry('image.other', 'another device'),
      },
      states: states({ [VACUUM]: 'Robot', 'image.a': 'Robot Ground floor', 'image.b': 'Robot Attic' }),
    });
    expect(mapName(hass, VACUUM, 'image.a')).toBe('Ground floor');
    const one = fakeHass({
      entities: { [VACUUM]: entry(VACUUM), 'image.a': entry('image.a') },
      states: states({ [VACUUM]: 'Robot', 'image.a': 'Robot Ground floor' }),
    });
    expect(mapName(one, VACUUM, 'image.a')).toBeNull();
  });

  it('keeps the name as it is without the device name before it, and names nothing without a map', () => {
    const hass = fakeHass({
      entities: { [VACUUM]: entry(VACUUM), 'image.a': entry('image.a'), 'image.b': entry('image.b') },
      states: states({ [VACUUM]: 'Robot', 'image.a': 'Upstairs', 'image.b': 'Robot' }),
    });
    expect(mapName(hass, VACUUM, 'image.a')).toBe('Upstairs');
    expect(mapName(hass, VACUUM, 'image.b')).toBe('Robot');
    expect(mapName(hass, VACUUM, null)).toBeNull();
    expect(mapName(hass, VACUUM, 'image.missing')).toBeNull();
  });
});

describe('useControls with calls in flight together', () => {
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  const running = { state: 'cleaning', active: true };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    callService = vi.fn();
    hass = fakeHass({ callService: callService as Hass['callService'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('keeps End pending while Pause is tapped, so it is not sent twice, and shows its failure', async () => {
    let rejectEnd!: (error: unknown) => void;
    callService.mockReturnValueOnce(new Promise((_, reject) => (rejectEnd = reject)));
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="cleaning" live={running} />);
    await press('end');
    await press('pause');
    expect([...latest!.pending].sort()).toEqual(['end', 'pause']);
    expect(latest!.buttons.dock).toMatchObject({ kind: 'end', disabled: true });
    await press('end');
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['return_to_base', 'pause']);
    rejectEnd({ message: 'Error while calling return_to_base' });
    await flush();
    expect(noticed()).toBe("The vacuum didn't confirm going to the dock. It may be on its way anyway.");
    expect([...latest!.pending]).toEqual(['pause']);
  });

  it('ends each call on its own 10 s after it ended, and clears no timer of a later call', async () => {
    callService.mockResolvedValue(undefined);
    await mount(<Probe hass={hass} state="cleaning" live={running} />);
    await press('end');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS - 2000)));
    await press('pause');
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect([...latest!.pending]).toEqual(['pause']);
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS - 2000)));
    expect([...latest!.pending]).toEqual([]);
  });

  it('does not bring a pending call back when the state returns to where it was', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(() => render(<Probe hass={hass} state="cleaning" live={running} />, target));
    await act(() => render(<Probe hass={hass} state="idle" />, target));
    expect([...latest!.pending]).toEqual([]);
    expect(latest!.buttons.main!.disabled).toBe(false);
  });

  it('keeps a pending call apart for another finer state of the robot', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="docked" live={{ state: 'charging', active: false }} />);
    await press('clean');
    await act(() => render(<Probe hass={hass} state="docked" live={{ state: 'emptying_the_bin', active: false }} />, target));
    expect([...latest!.pending]).toEqual([]);
  });

  it('leaves no timer behind when the card goes', async () => {
    callService.mockResolvedValue(undefined);
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    // Its pending end and the waiting refresh of core's state.
    expect(vi.getTimerCount()).toBe(2);
    await act(() => render(null, target));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { error: { code: 3 } },
    { message: 'Connection lost' },
  ])('says a call over a lost connection may have been carried out: %j', async (error) => {
    callService.mockRejectedValue(error);
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(noticed()).toBe("The vacuum didn't confirm the start. It may have started anyway.");
  });

  it('keeps the note while a call is pending', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const live = { state: 'charging', active: true, open: true, charging: true };
    await mount(<Probe hass={hass} state="docked" live={live} />);
    expect(latest!.note).toBe('unfinished_charging');
    await press('resume');
    expect(latest!.pending.has('resume')).toBe(true);
    expect(latest!.buttons.main).toEqual({ kind: 'resume', disabled: true });
    expect(latest!.note).toBe('unfinished_charging');
  });

  it('reports an error state as blocked', async () => {
    await mount(<Probe hass={hass} state="error" />);
    expect(latest!.blocked).toBe(true);
  });

  it('reports a robot that says it is offline as offline, not as blocked', async () => {
    await mount(<Probe hass={hass} state="error" live={{ state: 'device_offline', active: false }} />);
    expect(latest!.blocked).toBe(false);
    expect(latest!.note).toBe('offline');
  });
});

describe('mapName of another device', () => {
  it('counts only the maps of the vacuum own device', () => {
    const entry = (id: string, device_id: string) => ({ entity_id: id, platform: 'roborock', device_id });
    const hass = fakeHass({
      entities: { [VACUUM]: entry(VACUUM, 'd'), 'image.a': entry('image.a', 'd'), 'image.x': entry('image.x', 'other') },
      states: { 'image.a': { entity_id: 'image.a', state: 'x', attributes: { friendly_name: 'Attic' } } },
    });
    expect(mapName(hass, VACUUM, 'image.a')).toBeNull();
  });
});

describe('useControls: what a change of state or of the connection keeps', () => {
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  const running = { state: 'cleaning', active: true };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    callService = vi.fn();
    hass = fakeHass({ callService: callService as Hass['callService'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('keeps Pause pending when the first live snapshot only fills in the same state', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="cleaning" />);
    await press('pause');
    await act(() => render(<Probe hass={hass} state="cleaning" live={running} />, target));
    expect([...latest!.pending]).toEqual(['pause']);
    await press('pause');
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it('clears a pending call when the connection is ready again', async () => {
    callService.mockResolvedValue(undefined);
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect([...latest!.pending]).toEqual(['clean']);
    await act(() => render(<Probe hass={hass} state="idle" epoch={1} />, target));
    expect([...latest!.pending]).toEqual([]);
    expect(latest!.buttons.main!.disabled).toBe(false);
  });

  it('keeps a pending call over a render that is no reconnect', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(() => render(<Probe hass={hass} state="idle" />, target));
    expect([...latest!.pending]).toEqual(['clean']);
  });

  it('does not show an old failure when the vacuum comes back to the state it failed in', async () => {
    callService.mockRejectedValue({ message: 'Error while calling start' });
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(noticed()).not.toBeNull();
    await act(() => render(<Probe hass={hass} state="docked" />, target));
    expect(noticed()).toBeNull();
    await act(() => render(<Probe hass={hass} state="idle" />, target));
    expect(noticed()).toBeNull();
  });

  it('drops a failure that settles after the vacuum left the state of its call', async () => {
    let rejectCall!: (error: unknown) => void;
    callService.mockReturnValue(new Promise((_, reject) => (rejectCall = reject)));
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(() => render(<Probe hass={hass} state="docked" />, target));
    await act(() => render(<Probe hass={hass} state="idle" />, target));
    rejectCall({ message: 'Error while calling start' });
    await flush();
    expect(noticed()).toBeNull();
  });

  it('ends a call made before the live payload came when the finer state then changes', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="docked" />);
    await press('clean');
    await act(() => render(<Probe hass={hass} state="docked" live={{ state: 'charging', active: false }} />, target));
    expect([...latest!.pending]).toEqual(['clean']);
    await act(() => render(<Probe hass={hass} state="docked" live={{ state: 'emptying_the_bin', active: false }} />, target));
    expect([...latest!.pending]).toEqual([]);
  });

  it('shows a failure that settles in the state of its call while another button is pending', async () => {
    let rejectEnd!: (error: unknown) => void;
    callService.mockReturnValueOnce(new Promise((_, reject) => (rejectEnd = reject)));
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="cleaning" live={running} />);
    await press('end');
    await press('pause');
    rejectEnd({ message: 'Error while calling return_to_base' });
    await flush();
    expect(noticed()).not.toBeNull();
  });
});

const SWITCHES: StationSwitch[] = [
  { action: 'empty', entityId: 'switch.dust', on: false },
  { action: 'wash', entityId: 'switch.wash', on: false },
  { action: 'dry', entityId: 'switch.dry', on: false },
];
const switches = (...on: StationAction[]): StationSwitch[] =>
  SWITCHES.map((one) => ({ ...one, on: on.includes(one.action) }));
const shown = (controls: Controls) =>
  controls.station.map((one) => `${one.action}${one.running ? ' (running)' : ''}${one.disabled ? ' (off)' : ''}`);

describe('callSwitch', () => {
  it('turns a switch on or off, with the target and no toast of its own', async () => {
    const callService = vi.fn().mockResolvedValue(undefined);
    const hass = fakeHass({ callService });
    await callSwitch(hass, 'switch.dust', true);
    await callSwitch(hass, 'switch.dust', false);
    expect(callService.mock.calls).toEqual([
      ['switch', 'turn_on', {}, { entity_id: 'switch.dust' }, false],
      ['switch', 'turn_off', {}, { entity_id: 'switch.dust' }, false],
    ]);
  });
});

describe('stationState', () => {
  it('gives a button for each switch, and a Stop where it runs, at the dock', () => {
    expect(stationState('docked', { state: null, active: false }, switches('dry'))).toEqual([
      { action: 'empty', running: false, disabled: false },
      { action: 'wash', running: false, disabled: false },
      { action: 'dry', running: true, disabled: false },
    ]);
  });

  it.each([
    ['cleaning', true],
    ['docked', true],
    ['idle', false],
    ['returning', false],
    ['paused', false],
    ['error', false],
    ['unavailable', false],
  ] as const)('gives none in %s with a clean open %s', (state, active) => {
    expect(stationState(state, { state: null, active }, switches())).toEqual([]);
  });

  it('gives none without a switch, and the switches that there are', () => {
    expect(stationState('docked', { state: null, active: false }, [])).toEqual([]);
    expect(stationState('docked', { state: null, active: false }, [SWITCHES[2]]).map((one) => one.action)).toEqual(['dry']);
  });

  it.each(['updating', 'mapping'])('disables the buttons, as Clean is, while the robot is %s', (name) => {
    expect(stationState('docked', { state: name, active: false }, switches('dry')).map((one) => one.disabled)).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('keeps the buttons while the dock works', () => {
    expect(
      stationState('docked', { state: 'emptying_the_bin', active: false }, switches('empty')).map((one) => one.running),
    ).toEqual([true, false, false]);
  });
});

describe('useControls: the station', () => {
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  const docked = { state: null, active: false };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    callService = vi.fn().mockResolvedValue(undefined);
    hass = fakeHass({ callService: callService as Hass['callService'] });
    latest = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('has no button without a switch', async () => {
    await mount(<Probe hass={hass} state="docked" live={docked} />);
    expect(latest!.station).toEqual([]);
  });

  it('is hidden while the vacuum cleans, and away from the dock', async () => {
    const target = await mount(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} station={switches()} />);
    expect(latest!.station).toEqual([]);
    await act(() => render(<Probe hass={hass} state="idle" live={docked} station={switches()} />, target));
    expect(latest!.station).toEqual([]);
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches()} />, target));
    expect(shown(latest!)).toEqual(['empty', 'wash', 'dry']);
  });

  it('turns a switch that is off on', async () => {
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('wash');
    expect(callService).toHaveBeenCalledExactlyOnceWith('switch', 'turn_on', {}, { entity_id: 'switch.wash' }, false);
    expect([...latest!.pending]).toEqual(['wash']);
  });

  it('shows Stop for a switch that is on and turns it off', async () => {
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches('dry')} />);
    expect(shown(latest!)).toEqual(['empty', 'wash', 'dry (running)']);
    // A tap that starts it never stops it.
    await press('dry');
    expect(callService).not.toHaveBeenCalled();
    await stop('dry');
    expect(callService).toHaveBeenCalledExactlyOnceWith('switch', 'turn_off', {}, { entity_id: 'switch.dry' }, false);
  });

  it.each(['empty', 'wash', 'dry'] as const)('a Stop of %s whose switch went off meanwhile sends nothing', async (action) => {
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches(action)} />);
    const late = latest!;
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches()} />, target));
    await act(() => late.stop(action));
    await stop(action);
    expect(callService).not.toHaveBeenCalled();
  });

  it('a Stop waits for no call but its own', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches('dry')} />);
    await press('clean');
    expect(shown(latest!)).toEqual(['empty (off)', 'wash (off)', 'dry (running)']);
    await stop('dry');
    await stop('dry');
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['start', 'turn_off']);
    expect(latest!.station[2].disabled).toBe(true);
  });

  it('is pending until its switch changes, or 10 s after the call ended', async () => {
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('empty');
    expect([...latest!.pending]).toEqual(['empty']);
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches('empty')} />, target));
    expect([...latest!.pending]).toEqual([]);
    expect(shown(latest!)).toEqual(['empty (running)', 'wash', 'dry']);
    await press('wash');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS)));
    expect([...latest!.pending]).toEqual([]);
  });

  it('keeps a pending call when another switch changes', async () => {
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('wash');
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches('dry')} />, target));
    expect([...latest!.pending]).toEqual(['wash']);
  });

  it('disables every station button, and Clean, while a call is pending, but not Pause or the dock', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('empty');
    expect(shown(latest!)).toEqual(['empty (off)', 'wash (off)', 'dry (off)']);
    expect(latest!.buttons.main).toMatchObject({ kind: 'clean', disabled: true });
    expect(latest!.busy).toBe(true);
    await press('wash');
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it('drops a pending call of the station when the vacuum leaves the dock', async () => {
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('dry');
    await flush();
    expect(latest!.busy).toBe(true);
    await act(() => render(<Probe hass={hass} state="returning" live={{ state: 'returning_home', active: false }} station={switches()} />, target));
    expect([...latest!.pending]).toEqual([]);
  });

  it('never drops a tap on a button that looks free: core was quicker than the call', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('empty');
    // Still held back while its call waits.
    await press('empty');
    expect(callService).toHaveBeenCalledTimes(1);
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches('empty')} />, target));
    // The switch changed before the call settled: the button is free, and its tap is Stop, sent.
    expect(shown(latest!)).toEqual(['empty (running)', 'wash', 'dry']);
    await stop('empty');
    expect(callService).toHaveBeenCalledTimes(2);
    expect(callService.mock.calls[1].slice(0, 2)).toEqual(['switch', 'turn_off']);
  });

  it('keeps the guard of a call B when an older call A of the same button settles after B started', async () => {
    let settleA!: () => void;
    callService.mockReturnValueOnce(new Promise<void>((resolve) => (settleA = resolve)));
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('empty');
    // Core's switch moved on, which drops A; the button is free, and B is Stop.
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches('empty')} />, target));
    // B is tapped, A settles, and B is tapped again before anything is drawn: B still holds it back.
    await act(async () => {
      latest!.stop('empty');
      settleA();
      await Promise.resolve();
      latest!.stop('empty');
    });
    expect(callService).toHaveBeenCalledTimes(2);
  });

  it('frees a button for a new tap when the state dropped its call before it settled', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('wash');
    await act(() => render(<Probe hass={hass} state="docked" live={docked} station={switches('wash')} />, target));
    await stop('wash');
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['turn_on', 'turn_off']);
  });

  it('disables the station while Clean is pending, which the state then ends', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('clean');
    expect(shown(latest!)).toEqual(['empty (off)', 'wash (off)', 'dry (off)']);
  });

  it('stays disabled in the hook while the robot updates', async () => {
    await mount(<Probe hass={hass} state="docked" live={{ state: 'updating', active: false }} station={switches()} />);
    expect(shown(latest!)).toEqual(['empty (off)', 'wash (off)', 'dry (off)']);
    await press('empty');
    expect(callService).not.toHaveBeenCalled();
  });

  it('sends one call for two taps in the same tick, of a station button and of Clean', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await act(() => {
      latest!.press('empty');
      latest!.press('empty');
      latest!.press('wash');
      latest!.press('clean');
    });
    expect(callService).toHaveBeenCalledTimes(1);
    expect(callService.mock.calls[0][1]).toBe('turn_on');
  });

  it('sends one call for two taps of Clean in the same tick, and one of Pause', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    const target = await mount(<Probe hass={hass} state="idle" />);
    await act(() => {
      latest!.press('clean');
      latest!.press('clean');
    });
    expect(callService).toHaveBeenCalledTimes(1);
    await act(() => render(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} />, target));
    await act(() => {
      latest!.press('pause');
      latest!.press('pause');
      latest!.press('end');
    });
    // Pause and the way to the dock are not held back by another call, only by their own.
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['start', 'pause', 'return_to_base']);
  });

  it('takes a tap again once its call has ended in an error', async () => {
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    await press('clean');
    expect(callService).toHaveBeenCalledTimes(2);
  });

  it('ignores a tap where there is no such button', async () => {
    await mount(<Probe hass={hass} state="docked" live={docked} station={[SWITCHES[0]]} />);
    await press('dry');
    await press('wash');
    expect(callService).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', false, "The dock didn't confirm. Emptying may have started anyway."],
    ['wash', false, "The dock didn't confirm. Washing may have started anyway."],
    ['dry', false, "The dock didn't confirm. Drying may have started anyway."],
    ['empty', true, "The dock didn't confirm. Emptying may have stopped anyway."],
    ['wash', true, "The dock didn't confirm. Washing may have stopped anyway."],
    ['dry', true, "The dock didn't confirm. Drying may have stopped anyway."],
  ] as const)('names what %s may have done (running %s)', async (action, running, notice) => {
    callService.mockRejectedValue({ code: 'home_assistant_error', message: 'Error while calling turn_on' });
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches(...(running ? [action] : []))} />);
    await (running ? stop : press)(action);
    await flush();
    expect(noticed()).toBe(notice);
    expect([...latest!.pending]).toEqual([]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it('gives the plain notice for any other error', async () => {
    callService.mockRejectedValue({ code: 'service_validation_error', message: 'Entity is unavailable' });
    await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await press('empty');
    await flush();
    expect(noticed()).toBe("The command did not work. Try again.");
  });

  it('calls nothing on mount, re-render or reconnect, and logs no id', async () => {
    const debug = vi.mocked(console.debug);
    const target = await mount(<Probe hass={hass} state="docked" live={docked} station={switches()} />);
    await act(() => render(<Probe hass={{ ...hass }} state="docked" live={docked} station={switches()} epoch={1} />, target));
    expect(callService).not.toHaveBeenCalled();
    await press('empty');
    await flush();
    const lines = JSON.stringify(debug.mock.calls);
    expect(lines).toContain('control %s: calling switch.%s","empty","turn_on"');
    expect(lines).not.toMatch(/switch\.dust|vacuum\.robot/);
  });
});

describe('useControls: the settings', () => {
  const WATER = Array.from({ length: 30 }, (_, index) => 221 + index);
  const saros = (more: Partial<CleaningPayload> = {}): CleaningPayload => ({
    mode: 'vac_and_mop',
    modes: ['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum', 'custom'],
    settings: [
      { key: 'fan', current: 104, options: [101, 102, 103, 104] },
      { key: 'water', current: 225, options: WATER },
      { key: 'route', current: 300, options: [304, 300] },
      { key: 'passes', current: 1, options: [1, 2] },
    ],
    passes_stored: true,
    editable: true,
    rooms_take_passes: true,
    ...more,
  });
  const withFan = (current: number) =>
    saros({ settings: saros().settings.map((row) => (row.key === 'fan' ? { ...row, current } : row)) });

  let ws: ReturnType<typeof pendingWS>;
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    callService = vi.fn().mockReturnValue(new Promise(() => {}));
    hass = fakeHass({ callWS: ws.callWS, callService: callService as Hass['callService'] });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  type Props = {
    state?: string;
    live?: { state: string | null; active: boolean };
    cleaning?: CleaningPayload | null;
    reading?: () => Promise<unknown> | null;
    epoch?: number;
    entityId?: string;
    station?: StationSwitch[];
  };
  function SettingsProbe({
    state = 'docked',
    live = { state: null, active: false },
    cleaning = saros(),
    reading,
    epoch = 0,
    entityId = VACUUM,
    station = [],
  }: Props) {
    latest = useControls(hass, entityId, state, live, t, epoch, station, {
      cleaning,
      reading,
      last: () => ({ fan: 103, water: 230, route: 304 }),
    }, []);
    return null;
  }
  let target: HTMLElement;
  const show = async (props: Props = {}) => {
    target = await mount(<SettingsProbe {...props} />);
  };
  const again = (props: Props) => act(() => render(<SettingsProbe {...props} />, target));
  const choose = (key: SettingKey, option: string) => act(() => latest!.choose(key, option));
  const sent = () => ws.calls.filter((call) => call.message.type === CONTROL).map((call) => call.message);
  const answer = async (index: number, data: unknown) =>
    act(async () => {
      ws.calls[index].resolve(data);
      await vi.advanceTimersByTimeAsync(0);
    });

  it('choosing sends set_setting once', async () => {
    await show();
    await choose('fan', '102');
    await choose('fan', '102');
    expect(sent()).toEqual([{ type: CONTROL, entity_id: VACUUM, action: 'set_setting', setting: 'fan', option: '102' }]);
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: sending set_setting', 'fan');
  });

  it('a step of the water slider is logged by its number, no other value', async () => {
    await show();
    await choose('water', '230');
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: sending set_setting (step %s)', 'water', 10);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('230');
  });

  it('a mode sends the last values', async () => {
    // From SmartPlan the card shows no regular mode: the values kept go.
    await show({ cleaning: saros({ mode: 'smart_mode', settings: [] }) });
    await choose('mode', 'vacuum');
    expect(sent()[0]).toMatchObject({ setting: 'mode', option: 'vacuum', last: { fan: 103, water: 230, route: 304 } });
  });

  it('a mode sends the values of the regular mode shown when it goes, also after a read', async () => {
    // Shown now: the card has not kept these yet (the kept ones are 103, 230, 304).
    await show();
    await choose('mode', 'vacuum');
    expect(sent()[0]).toMatchObject({ last: { fan: 104, water: 225, route: 300 } });
    target.remove();
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('mode', 'vacuum');
    // The read shows another suction; Vacuum is still offered.
    await again({ reading: () => read, cleaning: withFan(102) });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()[1]).toMatchObject({ setting: 'mode', option: 'vacuum', last: { fan: 102, water: 225, route: 300 } });
  });

  it('a mode sends a value the vacuum took and does not show yet, also on the way back', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'ok' });
    await choose('mode', 'vacuum');
    expect(sent()[1]).toMatchObject({ option: 'vacuum', last: { fan: 102, water: 225, route: 300 } });
    await answer(1, { code: 'ok' });
    await choose('mode', 'vac_and_mop');
    expect(sent()[2]).toMatchObject({ option: 'vac_and_mop', last: { fan: 102, water: 225, route: 300 } });
  });

  it('but none that failed, nor one taken in another mode than the one shown', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'timeout' });
    await choose('route', '304');
    await answer(1, { code: 'ok' });
    // Mop only is shown meanwhile, chosen in the app: its own route counts.
    await again({ cleaning: { ...saros(), mode: 'mop' } });
    await choose('mode', 'vacuum');
    expect(sent()[2]).toMatchObject({ option: 'vacuum', last: { fan: 104, water: 225, route: 300 } });
  });

  it('a value that waits behind one on its way is shown as waiting', async () => {
    await show();
    await choose('fan', '102');
    await choose('fan', '101');
    expect(pendingRows()).toEqual({ 'cleaning.fan': '101 (waits)' });
    await answer(0, { code: 'ok' });
    expect(pendingRows()).toEqual({ 'cleaning.fan': '101' });
  });

  it('nothing is offered or sent where the choice is not there', async () => {
    await show({ cleaning: saros({ passes_stored: false }) });
    await choose('passes', '2');
    await choose('fan', '108');
    await again({ cleaning: null });
    await choose('fan', '102');
    expect(sent()).toEqual([]);
  });

  it('a tap during the card\x27s own read sends once after it, never before', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('fan', '102');
    expect(sent()).toEqual([]);
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102 (waits)' });
    expect(latest!.busy).toBe(true);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: waits for the cleaning read', 'fan');
    // A second tap meanwhile waits behind it.
    await choose('water', '230');
    expect(sent()).toEqual([]);
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toEqual([expect.objectContaining({ setting: 'fan', option: '102' })]);
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toMatchObject({ setting: 'water', option: '230' });
  });

  it('a tap during a read that showed the choice already sends nothing', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('fan', '102');
    await again({ reading: () => read, cleaning: withFan(102) });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toEqual([]);
    expect(pendingRows()).toEqual({});
  });

  it('a waiting choice whose value shows by its turn is still sent', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    const water = saros().settings.map((row) => (row.key === 'water' ? { ...row, current: 230 } : row));
    await again({ cleaning: saros({ settings: water }) });
    await answer(0, { code: 'ok' });
    expect(sent().map(({ setting, option }) => [setting, option])).toEqual([['fan', '102'], ['water', '230']]);
  });

  it('a tap during a read that showed another value is still sent once, and waits for its own', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('fan', '102');
    // The read's answer moves the suction, but not to the option chosen.
    await again({ reading: () => read, cleaning: withFan(103) });
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102 (waits)' });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toEqual([expect.objectContaining({ setting: 'fan', option: '102' })]);
    await answer(0, { code: 'ok' });
    // The value the read showed is where it is followed from: it stays pending until that changes.
    await again({ reading: () => null, cleaning: withFan(103) });
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    await again({ reading: () => null, cleaning: withFan(102) });
    expect(pendingRows()).toEqual({});
    expect(sent()).toHaveLength(1);
  });

  it('a tap during a read is dropped when the mode the read told does not offer it', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('route', '304');
    // The read tells SmartPlan, which offers no route.
    await again({ reading: () => read, cleaning: saros({ mode: 'smart_mode', settings: [] }) });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toEqual([]);
    expect(pendingRows()).toEqual({});
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'route', 'mode_changed');
    expect(noticed()).toBe('The change of "Route" was not sent. Try again.');
  });

  it('two taps before a render send one, and the other once that is answered', async () => {
    await show();
    await act(() => {
      latest!.choose('fan', '102');
      latest!.choose('water', '230');
    });
    expect(sent()).toEqual([expect.objectContaining({ setting: 'fan', option: '102' })]);
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(2);
  });

  it('a tap during a read is sent also when the state changed, not once the card went', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('fan', '102');
    await again({ reading: () => read, state: 'cleaning', live: { state: 'cleaning', active: true } });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'failed' });
    // Unmounted while it waits: nothing.
    let settleTwo!: () => void;
    const second = new Promise<void>((resolve) => (settleTwo = resolve));
    await again({ reading: () => second });
    await choose('fan', '101');
    await act(() => render(null, target));
    await act(async () => {
      settleTwo();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toHaveLength(1);
  });

  it('a setting pending disables Clean, Resume and the station, not Pause, End or the other rows', async () => {
    await show({ state: 'paused', live: { state: 'paused', active: true } });
    await choose('fan', '102');
    expect(latest!.buttons.main).toMatchObject({ kind: 'resume', disabled: true });
    expect(latest!.buttons.dock).toMatchObject({ kind: 'end', disabled: false });
    expect([latest!.choiceDisabled, latest!.settingsBlocked('cleaning'), latest!.disabledSettings.size]).toEqual([true, false, 0]);
    expect([...latest!.pending]).toEqual([]);
    await show({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    await choose('water', '230');
    expect(latest!.buttons.main).toMatchObject({ kind: 'pause', disabled: false });
    // At the dock, with a switch of the station: it waits too, and a tap on it calls nothing.
    await show({ state: 'docked', station: switches().slice(0, 1) });
    expect(latest!.station).toHaveLength(1);
    expect(latest!.station[0].disabled).toBe(false);
    await choose('fan', '102');
    expect(latest!.buttons.main).toMatchObject({ kind: 'clean', disabled: true });
    expect(latest!.station[0].disabled).toBe(true);
    await act(() => latest!.press(latest!.station[0].action));
    expect(callService).not.toHaveBeenCalled();
  });

  it('a pending start leaves the rows alone: the integration takes one setting that waits', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await show({ state: 'docked' });
    await act(() => latest!.press('clean'));
    expect([latest!.choiceDisabled, latest!.settingsBlocked('cleaning')]).toEqual([true, false]);
    await choose('fan', '102');
    expect(sent()).toHaveLength(1);
  });

  it('the rows wait while the robot updates, builds a map or is in error', async () => {
    await show({ live: { state: 'updating', active: false } });
    expect(latest!.settingsBlocked('cleaning')).toBe(true);
    await choose('fan', '102');
    await again({ state: 'cleaning', live: { state: 'mapping', active: false } });
    expect(latest!.settingsBlocked('cleaning')).toBe(true);
    await again({ state: 'error', live: { state: 'error', active: false } });
    expect(latest!.settingsBlocked('cleaning')).toBe(true);
    await choose('fan', '102');
    // Nor on patrol or driven by hand, for which core has no word or that of a clean.
    for (const [state, name] of [['unknown', 'patrol'], ['cleaning', 'manual_mode'], ['cleaning', 'remote_control_active']]) {
      await again({ state, live: { state: name, active: false } });
      expect([name, latest!.settingsBlocked('cleaning')]).toEqual([name, true]);
      await choose('fan', '102');
    }
    await again({ state: 'docked', live: { state: 'washing_the_mop', active: false } });
    expect(latest!.settingsBlocked('cleaning')).toBe(false);
    expect(sent()).toEqual([]);
  });

  it('pending ends when the value changes', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'ok' });
    await again({ cleaning: withFan(104) });
    expect(pendingRows()).not.toEqual({});
    await again({ cleaning: withFan(102) });
    expect(pendingRows()).toEqual({});
    // Also when it comes back to the old one: the change is over.
    await again({ cleaning: withFan(104) });
    expect(pendingRows()).toEqual({});
    expect(latest!.settingsBlocked('cleaning')).toBe(false);
  });

  it('pending ends when its row goes', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'ok' });
    await again({ cleaning: saros({ mode: 'smart_mode', settings: [] }) });
    expect(pendingRows()).toEqual({});
  });

  it('pending ends when the connection changes', async () => {
    await show();
    await choose('fan', '102');
    await again({ epoch: 1 });
    expect(pendingRows()).toEqual({});
  });

  it('pending ends at once when the value already is the choice', async () => {
    await show();
    await choose('fan', '102');
    // The push came before the answer: the value is the choice at the answer.
    await again({ cleaning: withFan(102) });
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    await answer(0, { code: 'ok' });
    expect(pendingRows()).toEqual({});
    expect(latest!.settingsBlocked('cleaning')).toBe(false);
  });

  it('pending ends 10 s after ok', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'ok' });
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: answered %s', 'fan', 'ok');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS - 1)));
    expect(pendingRows()).not.toEqual({});
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(pendingRows()).toEqual({});
    expect(noticed()).toBeNull();
    expect(sent()).toHaveLength(1);
  });

  it.each([
    [{ code: 'partial', applied: ['fan'], unconfirmed: ['water', 'route'] }, 'mode', 'Changed: Suction. Not confirmed: Water and route.', 'partial'],
    [{ code: 'timeout' }, 'fan', "The vacuum didn't confirm the new suction. Check what is set now.", 'timeout'],
    [{ code: 'busy' }, 'fan', 'The vacuum is busy. Try again in a moment.', 'busy'],
    [{ code: 'refused', reason: 'robot_busy' }, 'fan', 'Couldn\'t change "Suction".', 'refused robot_busy'],
    [{ code: 'failed' }, 'fan', "The command did not work. Try again.", 'failed'],
    [{ code: 'unavailable' }, 'fan', 'The change of "Suction" was not sent. Try again.', 'unavailable'],
    [{ code: 'not_allowed' }, 'fan', "The command did not work. Try again.", 'not_allowed'],
  ] as const)('partial and every other answer end pending with their notice: %j', async (reply, key, text, why) => {
    await show();
    await choose(key, key === 'mode' ? 'vacuum' : '102');
    await answer(0, reply);
    expect(pendingRows()).toEqual({});
    expect(noticed()).toBe(text);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: answered %s', key, why);
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(sent()).toHaveLength(1);
  });

  it('a lost connection on the way is as a timeout', async () => {
    await show();
    await choose('water', '230');
    await act(async () => {
      ws.calls[0].reject({ error: { code: 3 } });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(noticed()).toBe("The vacuum didn't confirm the new water level. Check what is set now.");
  });

  it('an answer after the state changed says nothing', async () => {
    await show();
    await choose('fan', '102');
    await again({ state: 'idle' });
    await answer(0, { code: 'busy' });
    expect(noticed()).toBeNull();
  });

  it('a notice is shown also when a push of the settings brought another value', async () => {
    await show();
    await choose('fan', '102');
    // Another suction is pushed before the answer.
    await again({ cleaning: withFan(103) });
    await answer(0, { code: 'timeout' });
    expect(noticed()).toBe("The vacuum didn't confirm the new suction. Check what is set now.");
  });

  it('a late answer gives no notice once the state moved on, also if it came back', async () => {
    await show();
    await choose('fan', '102');
    await again({ state: 'cleaning' });
    await again({ state: 'docked' });
    await answer(0, { code: 'timeout' });
    expect(noticed()).toBeNull();
    // Nor once the connection was lost and came back to the same state.
    await choose('fan', '101');
    await again({ epoch: 1 });
    await answer(1, { code: 'timeout' });
    expect(noticed()).toBeNull();
  });

  it('the live state filling in for the same state keeps the notice', async () => {
    await show({ state: 'docked', live: { state: null, active: false } });
    await choose('fan', '102');
    await again({ state: 'docked', live: { state: 'charging', active: false } });
    await answer(0, { code: 'timeout' });
    expect(noticed()).toBe("The vacuum didn't confirm the new suction. Check what is set now.");
    // A change of that finer state, the core state the same, ends it.
    await again({ state: 'docked', live: { state: 'idle', active: false } });
    expect(noticed()).toBeNull();
  });

  it('a notice of a choice a newer tap followed is not shown', async () => {
    await show();
    await choose('fan', '102');
    await again({ cleaning: withFan(103) });
    await choose('fan', '101');
    expect(pendingRows()).toEqual({ 'cleaning.fan': '101 (waits)' });
    await answer(0, { code: 'timeout' });
    expect(noticed()).toBeNull();
    expect(pendingRows()).toEqual({ 'cleaning.fan': '101' });
    expect(sent()).toHaveLength(2);
  });

  it.each([
    ['tapped twice', ['102', '102']],
    // 103 waited and is not sent.
    ['tapped again after another', ['102', '103', '102']],
  ])('the option on its way, %s, tells of its failure', async (_, taps) => {
    await show();
    for (const option of taps) {
      await choose('fan', option);
    }
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    await answer(0, { code: 'timeout' });
    expect(sent()).toHaveLength(1);
    expect(noticed()).toBe("The vacuum didn't confirm the new suction. Check what is set now.");
  });

  it('the answer of a choice gives no notice once the card shows another vacuum', async () => {
    await show();
    await choose('fan', '102');
    await again({ cleaning: withFan(103), entityId: 'vacuum.other' });
    await answer(0, { code: 'timeout' });
    expect(noticed()).toBeNull();
  });

  it('the next tap clears the notice', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'busy' });
    expect(noticed()).not.toBeNull();
    await choose('fan', '101');
    expect(noticed()).toBeNull();
    await answer(1, { code: 'busy' });
    expect(noticed()).not.toBeNull();
    // A tap on a button clears it too.
    callService.mockResolvedValue(undefined);
    await act(() => latest!.press('clean'));
    expect(noticed()).toBeNull();
  });

  it('nothing is sent on mount, a push, a reconnect or a read answer', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await again({ cleaning: withFan(101), reading: () => read });
    await again({ cleaning: withFan(101), epoch: 1, reading: () => read });
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(PENDING_MS);
    });
    expect(ws.calls).toEqual([]);
    expect(callService).not.toHaveBeenCalled();
  });

  it('three quick changes go one after another, each once the one before is answered', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await choose('route', '304');
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102', 'cleaning.water': '230 (waits)', 'cleaning.route': '304 (waits)' });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: queued (%s waiting)', 'route', 2);
    // The value shows before the answer: the next still waits for the answer.
    await again({ cleaning: withFan(102) });
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'ok' });
    expect(sent().map((one) => one.setting)).toEqual(['fan', 'water']);
    // A failure in the middle stops nothing.
    await answer(1, { code: 'timeout' });
    expect(sent().map((one) => one.setting)).toEqual(['fan', 'water', 'route']);
    expect(noticed()).toBe("The vacuum didn't confirm the new water level. Check what is set now.");
    expect(latest!.buttons.main).toMatchObject({ kind: 'clean', disabled: true });
    await act(() => latest!.press('clean'));
    await answer(2, { code: 'ok' });
    await again({ cleaning: { ...withFan(102), settings: withFan(102).settings.map((row) => (row.key === 'route' ? { ...row, current: 304 } : row)) } });
    // Clean is free again, and does not start by itself.
    expect(latest!.buttons.main).toMatchObject({ kind: 'clean', disabled: false });
    expect([callService.mock.calls, sent().length]).toEqual([[], 3]);
  });

  it('a burst of five changes sends five commands, in the order of the taps', async () => {
    await show();
    const burst = [['fan', '102'], ['water', '230'], ['route', '304'], ['passes', '2'], ['mode', 'vacuum']] as const;
    for (const [key, option] of burst) {
      await choose(key, option);
    }
    for (let at = 0; at < burst.length; at += 1) {
      expect(sent()).toHaveLength(at + 1);
      await answer(at, { code: 'ok' });
    }
    expect(sent().map((one) => [one.setting, one.option])).toEqual(burst);
    expect(noticed()).toBeNull();
  });

  it('a newer choice takes the place of one that waits, and goes back to the value shown before it', async () => {
    await show();
    await choose('water', '230');
    await choose('fan', '102');
    await choose('fan', '101');
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: replaced', 'fan');
    await choose('fan', '104');
    expect(pendingRows()).toEqual({ 'cleaning.water': '230' });
    // The one on its way is followed by the old value, though that is still shown.
    await choose('water', '225');
    expect(pendingRows()).toEqual({ 'cleaning.water': '225 (waits)' });
    await answer(0, { code: 'ok' });
    expect(sent().map((one) => `${one.setting} ${one.option}`)).toEqual(['water 230', 'water 225']);
    expect(debug.mock.calls.filter((call: unknown[]) => String(call[0]).includes('replaced'))).toHaveLength(1);
    // The old value is shown still: nothing is left to wait for.
    await answer(1, { code: 'ok' });
    expect([pendingRows(), latest!.busy]).toEqual([{}, false]);
  });

  it('a mode that waits or is on its way holds the settings it decides, until its answer', async () => {
    await show();
    await choose('fan', '102');
    await choose('mode', 'vacuum');
    expect([...latest!.disabledSettings].sort()).toEqual(['fan', 'passes', 'route', 'water']);
    await choose('water', '230');
    await answer(0, { code: 'ok' });
    expect(sent().map((one) => one.setting)).toEqual(['fan', 'mode']);
    expect(latest!.disabledSettings.size).toBe(4);
    // Another mode may still be chosen.
    await choose('mode', 'mop');
    await answer(1, { code: 'failed' });
    expect(sent()[2]).toMatchObject({ setting: 'mode', option: 'mop' });
    await answer(2, { code: 'ok' });
    expect(latest!.disabledSettings.size).toBe(0);
  });

  it('Pause and End go at once and silently drop what was not sent; To the dock drops nothing', async () => {
    const running = { state: 'cleaning', live: { state: 'cleaning', active: true } };
    await show(running);
    await choose('fan', '102');
    await choose('water', '230');
    await act(() => latest!.press('pause'));
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['pause']);
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'water', 'paused');
    await choose('water', '230');
    await act(() => latest!.press('end'));
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102' });
    expect(noticed()).toBeNull();
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    target.remove();
    await show({ state: 'idle' });
    await choose('fan', '102');
    await choose('water', '230');
    await act(() => latest!.press('dock'));
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102', 'cleaning.water': '230 (waits)' });
  });

  it('a start tapped in the same tick as a choice is not sent', async () => {
    await show();
    await act(() => {
      latest!.choose('fan', '102');
      latest!.press('clean');
    });
    expect([sent().length, callService.mock.calls]).toEqual([1, []]);
  });

  it('a Stop of the dock goes at once with changes in the queue', async () => {
    const [empty, ...rest] = switches();
    await show({ station: [{ ...empty, on: true }, ...rest] });
    await choose('fan', '102');
    await choose('water', '230');
    expect(latest!.station.map((one) => one.disabled)).toEqual([false, true, true]);
    await act(() => latest!.stop(empty.action));
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['turn_off']);
  });

  it('two settings that fail show two notices, and a newer failure of one replaces its older', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await answer(0, { code: 'timeout' });
    await answer(1, { code: 'refused', reason: 'robot_busy' });
    const fan = "The vacuum didn't confirm the new suction. Check what is set now.";
    expect(noticed()).toEqual([fan, 'Couldn\'t change "Water".']);
    await choose('water', '230');
    // The tap takes away the notice of its own row only.
    expect(noticed()).toBe(fan);
    await answer(2, { code: 'timeout' });
    expect(noticed()).toEqual([fan, "The vacuum didn't confirm the new water level. Check what is set now."]);
    await again({ state: 'idle' });
    expect(noticed()).toBeNull();
  });

  it('a change of state drops no change that waits', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await again({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(2);
    // The notice belongs to the state the change went out in.
    await answer(1, { code: 'busy' });
    expect(noticed()).toBe('The vacuum is busy. Try again in a moment.');
  });

  it('a change that waited more than a minute, or in an error, is dropped with a notice', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    clock.mockReturnValue(1_060_001);
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect(noticed()).toBe('The change of "Water" was not sent. Try again.');
    await choose('water', '230');
    await choose('route', '304');
    await again({ state: 'error' });
    await answer(1, { code: 'ok' });
    expect(sent()).toHaveLength(2);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'route', 'blocked');
    expect(noticed()).toBe('The change of "Route" was not sent. Try again.');
  });

  it('a lost connection drops what was not sent, and a reconnect sends nothing', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await act(async () => {
      ws.calls[0].reject({ error: { code: 3 } });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(noticed()).toEqual([
      "The vacuum didn't confirm the new suction. Check what is set now.",
      'The change of "Water" was not sent. Try again.',
    ]);
    await again({ epoch: 1 });
    expect([noticed(), pendingRows(), sent().length]).toEqual([null, {}, 1]);
    // The connection is ready again before the call of the old one ended.
    await choose('fan', '101');
    await choose('water', '230');
    await again({ epoch: 2 });
    expect([noticed(), pendingRows(), sent().length]).toEqual(['The change of "Water" was not sent. Try again.', {}, 2]);
    await answer(1, { code: 'timeout' });
    expect(noticed()).toBe('The change of "Water" was not sent. Try again.');
  });

  it('another vacuum gets no change of the one before', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await again({ entityId: 'vacuum.other' });
    expect([sent().length, pendingRows(), latest!.busy]).toEqual([1, {}, false]);
    expect(noticed()).toBe('The change of "Water" was not sent. Try again.');
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    await choose('fan', '102');
    expect(sent()[1]).toMatchObject({ entity_id: 'vacuum.other', option: '102' });
  });

  it('a tap after a reconnect is not held by a read of the old connection', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    await show({ reading: () => read });
    await choose('fan', '102');
    await again({ epoch: 1 });
    expect(sent()).toEqual([]);
    await choose('water', '230');
    expect(sent()).toHaveLength(1);
    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toHaveLength(1);
  });

  it('the end of a read of the old connection does not end the wait for a new one', async () => {
    const settle: (() => void)[] = [];
    const reads = [0, 1].map(() => new Promise<void>((resolve) => settle.push(resolve)));
    await show({ reading: () => reads[0] });
    await choose('fan', '102');
    await again({ epoch: 1, reading: () => reads[1] });
    await choose('fan', '102');
    const settled = (index: number) =>
      act(async () => {
        settle[index]();
        await vi.advanceTimersByTimeAsync(0);
      });
    await settled(0);
    expect(sent()).toEqual([]);
    await settled(1);
    expect(sent()).toHaveLength(1);
  });

  it('nothing is sent or said after the card went', async () => {
    await show();
    await choose('fan', '102');
    await choose('water', '230');
    await act(() => render(null, target));
    await answer(0, { code: 'timeout' });
    expect(sent()).toHaveLength(1);
  });

  it('the settings of the dock are blocked by an update and offline, not by an error or a map being built', async () => {
    const dock = () => latest!.settingsBlocked('dock');
    await show({ state: 'error', live: { state: 'error', active: false } });
    expect(dock()).toBe(false);
    await again({ state: 'cleaning', live: { state: 'mapping', active: false } });
    expect(dock()).toBe(false);
    await again({ live: { state: 'updating', active: false } });
    expect(dock()).toBe(true);
    await again({ state: 'unavailable' });
    expect(dock()).toBe(true);
  });

  it('a tap on the pressed option sends nothing and clears the notice', async () => {
    await show();
    await choose('fan', '102');
    await answer(0, { code: 'busy' });
    await choose('fan', '104');
    expect(sent()).toHaveLength(1);
    expect(noticed()).toBeNull();
    expect(pendingRows()).toEqual({});
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: already set', 'fan');
  });
});

describe('useControls: Clean of the chosen rooms', () => {
  const ROOMS = {
    action: 'rooms',
    map: 0,
    map_rooms_version: '208732d03d5584ab',
    segments: [17, 16],
    repeat: 2,
  } as const satisfies RoomsCall;
  let ws: ReturnType<typeof pendingWS>;
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    callService = vi.fn().mockResolvedValue(undefined);
    hass = fakeHass({ callWS: ws.callWS, callService: callService as Hass['callService'] });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  function RoomsProbe({
    state = 'docked',
    target,
    reading,
    mode,
  }: {
    state?: string;
    target: () => CleanTarget;
    reading?: () => Promise<unknown> | null;
    /** The mode shown; none is one not known. */
    mode?: string;
  }) {
    latest = useControls(hass, VACUUM, state, { state: null, active: false }, t, 0, [], {
      cleaning: mode
        ? ({ mode, modes: [], settings: [], passes_stored: true, editable: true, rooms_take_passes: true } as CleaningPayload)
        : null,
      target,
      ...(reading ? { reading } : {}),
    }, []);
    return null;
  }

  it('waits for the cleaning read in flight, then sends the rooms as they are then', async () => {
    let settle!: () => void;
    let read: Promise<void> | null = new Promise<void>((resolve) => (settle = resolve));
    let target: CleanTarget = ROOMS;
    await mount(<RoomsProbe target={() => target} reading={() => read} />);
    await press('clean');
    expect(ws.calls).toHaveLength(0);
    expect([...latest!.pending]).toEqual(['clean']);
    // The read brought other passes.
    target = { ...ROOMS, repeat: 1 };
    read = null;
    await act(async () => settle());
    await flush();
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: CONTROL, entity_id: VACUUM, ...ROOMS, repeat: 1 }]);
    expect(JSON.stringify(debug.mock.calls)).toContain('control clean: waits for the cleaning read');
  });

  it('sends nothing after a read that showed Customize, whose start is another one, and says so', async () => {
    let settle!: () => void;
    let read: Promise<void> | null = new Promise<void>((resolve) => (settle = resolve));
    let target: CleanTarget = ROOMS;
    const root = await mount(<RoomsProbe target={() => target} reading={() => read} mode="vac_and_mop" />);
    await press('clean');
    target = { action: 'custom_rooms', map: 0, map_rooms_version: ROOMS.map_rooms_version, settings_version: 'v', segments: [16] };
    read = null;
    await act(() => render(<RoomsProbe target={() => target} reading={() => read} mode="custom" />, root));
    await act(async () => settle());
    await flush();
    expect(ws.calls).toHaveLength(0);
    expect([...latest!.pending]).toEqual([]);
    expect(latest!.notices).toEqual(['The mode changed to Customize before the start. Check the settings and start again.']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control clean: not sent, the mode changed');
  });

  it('sends nothing after the read when the card went meanwhile', async () => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    const root = await mount(<RoomsProbe target={() => ROOMS} reading={() => read} />);
    await press('clean');
    await act(() => render(null, root));
    await act(async () => settle());
    await flush();
    expect(ws.calls).toHaveLength(0);
  });

  it.each([
    ['the rooms were taken back', 'docked', 'none'],
    ['the vacuum started cleaning', 'cleaning', 'rooms'],
  ] as const)('sends nothing after the read when %s', async (_, state, after) => {
    let settle!: () => void;
    const read = new Promise<void>((resolve) => (settle = resolve));
    let target: CleanTarget = ROOMS;
    const root = await mount(<RoomsProbe target={() => target} reading={() => read} />);
    await press('clean');
    target = after === 'none' ? 'none' : ROOMS;
    await act(() => render(<RoomsProbe state={state} target={() => target} reading={() => read} />, root));
    await act(async () => settle());
    await flush();
    expect(ws.calls).toHaveLength(0);
    expect([...latest!.pending]).toEqual([]);
    expect(JSON.stringify(debug.mock.calls)).toContain('control clean: not sent, the card, the state, the rooms or the zones changed');
  });

  function MapChangedProbe({ mapChanged }: { mapChanged: () => void }) {
    latest = useControls(hass, VACUUM, 'docked', { state: null, active: false }, t, 0, [], {
      cleaning: null,
      target: () => ROOMS,
      mapChanged,
    }, []);
    return null;
  }

  it('keeps the choice after any other refusal', async () => {
    const mapChanged = vi.fn();
    await mount(<MapChangedProbe mapChanged={mapChanged} />);
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'refused', reason: 'not_offered' }));
    await flush();
    expect(mapChanged).not.toHaveBeenCalled();
  });

  function SentProbe({ roomsSent, target = ROOMS }: { roomsSent: () => void; target?: CleanTarget }) {
    latest = useControls(hass, VACUUM, 'docked', { state: null, active: false }, t, 0, [], {
      cleaning: null,
      target: () => target,
      roomsSent,
    }, []);
    return null;
  }

  it('tells the rooms it sends, then whether the integration took them', async () => {
    const roomsSent = vi.fn();
    await mount(<SentProbe roomsSent={roomsSent} />);
    await press('clean');
    expect(roomsSent.mock.calls).toEqual([[ROOMS]]);
    await act(async () => ws.calls[0].resolve({ code: 'ok' }));
    await flush();
    expect(roomsSent.mock.calls).toEqual([[ROOMS], [ROOMS, true]]);
  });

  it('tells rooms it sent that the integration refused as not taken', async () => {
    const refused = vi.fn();
    await mount(<SentProbe roomsSent={refused} />);
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'refused', reason: 'not_offered' }));
    await flush();
    expect(refused.mock.calls).toEqual([[ROOMS], [ROOMS, false]]);
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: CONTROL, entity_id: VACUUM, ...ROOMS }]);
  });

  it('Clean sends map, version, segments, passes as one control, and core is not called', async () => {
    await mount(<RoomsProbe target={() => ROOMS} />);
    await press('clean');
    expect(callService).not.toHaveBeenCalled();
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: CONTROL, entity_id: VACUUM, ...ROOMS }]);
    expect([...latest!.pending]).toEqual(['clean']);
    await press('clean');
    expect(ws.calls).toHaveLength(1);
    await act(async () => ws.calls[0].resolve({ code: 'ok' }));
    await flush();
    expect(noticed()).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS)));
    expect([...latest!.pending]).toEqual([]);
    const lines = JSON.stringify(debug.mock.calls);
    expect(lines).toContain('sending rooms (%s room(s), %s pass(es))",2,2');
    expect(lines).toContain('control clean: answered %s","ok"');
  });

  it('disables Clean with no room chosen, and sends nothing', async () => {
    await mount(<RoomsProbe target={() => 'none'} />);
    expect(latest!.buttons.main).toEqual({ kind: 'clean', disabled: true });
    await act(() => latest!.press('clean'));
    expect(ws.calls).toHaveLength(0);
    expect(callService).not.toHaveBeenCalled();
  });

  it('starts the whole home with core as before', async () => {
    await mount(<RoomsProbe state="idle" target={() => null} />);
    expect(latest!.buttons.main).toEqual({ kind: 'clean', disabled: false });
    await press('clean');
    expect(callService.mock.calls[0].slice(0, 2)).toEqual(['vacuum', 'start']);
    expect(ws.calls).toHaveLength(0);
  });

  it('sends nothing when the rooms were taken back between the drawing and the tap', async () => {
    // Clean was drawn with rooms; by the tap none is chosen (the map changed).
    let target: CleanTarget = ROOMS;
    await mount(<RoomsProbe target={() => target} />);
    expect(latest!.buttons.main).toEqual({ kind: 'clean', disabled: false });
    target = 'none';
    await act(() => latest!.press('clean'));
    expect(ws.calls).toHaveLength(0);
    expect(callService).not.toHaveBeenCalled();
    expect([...latest!.pending]).toEqual([]);
  });

  it('says what a control that was not carried out may have done, and sends nothing again', async () => {
    const mapChanged = vi.fn();
    latest = null;
    await mount(<MapChangedProbe mapChanged={mapChanged} />);
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'refused', reason: 'map_changed' }));
    await flush();
    expect(noticed()).toBe('The map changed. Choose the rooms again.');
    // The choice goes with it.
    expect(mapChanged).toHaveBeenCalledExactlyOnceWith(ROOMS.map_rooms_version);
    expect([...latest!.pending]).toEqual([]);
    expect(JSON.stringify(debug.mock.calls)).toContain('answered %s","refused map_changed"');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(ws.calls).toHaveLength(1);
  });

  it('gives no notice of an answer that came after the vacuum changed its state', async () => {
    const target = await mount(<RoomsProbe target={() => ROOMS} />);
    await press('clean');
    await act(() => render(<RoomsProbe state="cleaning" target={() => ROOMS} />, target));
    await act(async () => ws.calls[0].resolve({ code: 'timeout' }));
    await flush();
    expect(noticed()).toBeNull();
  });

  it.each([
    [{ code: 'refused', reason: 'custom_per_room' }, "The mode changed to Customize before the start. Check the settings and start again.", 'refused custom_per_room'],
    [{ code: 'refused', reason: 'robot_busy' }, "The vacuum is busy now. Try again when it's free.", 'refused robot_busy'],
    [{ code: 'refused', reason: 'not_offered' }, "The vacuum can't clean these rooms now.", 'refused not_offered'],
    [{ code: 'refused' }, "The vacuum can't clean these rooms now.", 'refused'],
    [{ code: 'busy' }, 'The vacuum is busy. Try again in a moment.', 'busy'],
    [{ code: 'timeout' }, "The vacuum didn't confirm the start. It may have started anyway.", 'timeout'],
    [{ code: 'rejected', error: 'connection_lost' }, "The vacuum didn't confirm the start. It may have started anyway.", 'rejected connection_lost'],
    [{ code: 'rejected', error: 'invalid_format' }, "The command did not work. Try again.", 'rejected invalid_format'],
    [{ code: 'unavailable' }, "The command did not work. Try again.", 'unavailable'],
  ] as const)('words %j', (answer, text, logged) => {
    expect(roomsNotice(answer as Parameters<typeof roomsNotice>[0], t)).toEqual([text, logged]);
  });

  it('words nothing for ok', () => {
    expect(roomsNotice({ code: 'ok' }, t)).toBeNull();
  });

  it('Clean sends the zones as one control, and a map change takes them back', async () => {
    const ZONES = {
      action: 'zones',
      map: 0,
      map_rooms_version: 'v1',
      zones: [[0.1, 0.1, 0.35, 0.5]],
      repeat: 1,
    } as const satisfies ZonesCall;
    const mapChanged = vi.fn();
    latest = null;
    function ZonesProbe() {
      latest = useControls(hass, VACUUM, 'docked', { state: null, active: false }, t, 0, [], {
        cleaning: null,
        target: () => ZONES,
        mapChanged,
      }, []);
      return null;
    }
    await mount(<ZonesProbe />);
    await press('clean');
    expect(ws.calls.map((call) => call.message)).toEqual([{ type: CONTROL, entity_id: VACUUM, ...ZONES }]);
    expect(JSON.stringify(debug.mock.calls)).toContain('sending zones (%s zone(s), %s pass(es))",1,1');
    await act(async () => ws.calls[0].resolve({ code: 'refused', reason: 'map_changed' }));
    await flush();
    expect(noticed()).toBe('The map changed. Draw the zones again.');
    expect(mapChanged).toHaveBeenCalledExactlyOnceWith('v1');
  });

  it.each([
    [{ code: 'refused', reason: 'map_changed' }, 'The map changed. Draw the zones again.'],
    [{ code: 'refused', reason: 'custom_per_room' }, "The mode changed to Customize before the start. Check the settings and start again."],
    [{ code: 'refused', reason: 'too_small' }, 'A zone is too small: each side needs at least 0.5 m.'],
    [{ code: 'refused', reason: 'outside_map' }, 'A zone covers no room of the map. Draw it over a room.'],
    [{ code: 'refused', reason: 'too_many' }, 'At most 5 zones can be cleaned at once.'],
    [{ code: 'refused', reason: 'robot_busy' }, "The vacuum is busy now. Try again when it's free."],
    [{ code: 'refused', reason: 'not_custom' }, 'The mode changed before the start. Check it and start again.'],
    [{ code: 'refused', reason: 'not_offered' }, "The vacuum can't clean these zones now."],
    [{ code: 'refused' }, "The vacuum can't clean these zones now."],
    [{ code: 'rejected', error: 'invalid_format' }, "The zones couldn't be sent. Draw them again."],
    [{ code: 'busy' }, 'The vacuum is busy. Try again in a moment.'],
    [{ code: 'timeout' }, "The vacuum didn't confirm the start. It may have started anyway."],
  ] as const)('words %j of zones for the user, never its code', (answer, text) => {
    expect(roomsNotice(answer as Parameters<typeof roomsNotice>[0], t, 'zones')![0]).toBe(text);
  });
});

describe("useControls: the reset of a part's counter", () => {
  const made = (key: PartKey, percent: number | null): Part => ({
    key, percent, used: 10, life: 100, left: 0.5, hoursLeft: null, text: null, overdue: false, soon: false,
  });
  const FULL = [made('filter', 100), made('main_brush', 18)];
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  let target: HTMLElement;
  type Props = {
    state?: string;
    live?: { state: string | null; active: boolean };
    epoch?: number;
    parts?: Part[];
    entityId?: string;
    cleaning?: CleaningPayload | null;
  };
  const resting = { state: null, active: false };
  const renders: [string, boolean, number][] = [];
  const RUNNING: Props = { state: 'cleaning', live: { state: 'cleaning', active: true } };
  function PartProbe({ state = 'docked', live = resting, epoch = 0, parts = FULL, entityId = VACUUM, cleaning = null }: Props) {
    latest = useControls(hass, entityId, state, live, t, epoch, [], { cleaning }, parts);
    renders.push([state, latest.resetNotice !== null, latest.notices.length]);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<PartProbe {...props} />);
  };
  const again = (props: Props) => act(() => render(<PartProbe {...props} />, target));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const reset = (part: PartKey) => act(() => latest!.resetPart(part));
  const answer = (data: unknown, index = 0) =>
    act(async () => {
      ws.calls[index].resolve(data);
      await vi.advanceTimersByTimeAsync(0);
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    hass = fakeHass({
      callWS: ws.callWS,
      callService: vi.fn().mockReturnValue(new Promise(() => {})) as unknown as Hass['callService'],
    });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('is sent once; a second tap while it is pending sends nothing', async () => {
    await show();
    // Both before the next render, then one after it.
    await act(() => {
      latest!.resetPart('main_brush');
      latest!.resetPart('main_brush');
    });
    await reset('filter');
    expect(ws.calls.map((call) => call.message)).toEqual([
      { type: CONTROL, entity_id: VACUUM, action: 'reset_part', part: 'main_brush' },
    ]);
    expect([latest!.pendingPart, latest!.partSending, latest!.busy]).toEqual(['main_brush', true, true]);
    // It is no button of the vacuum that waits.
    expect(latest!.pending.size).toBe(0);
    await answer({ code: 'ok' });
    await reset('main_brush');
    expect(ws.calls).toHaveLength(1);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control reset_part: sending (%s)', 'main_brush');
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control reset_part: answered %s', 'ok');
  });

  it('waits for the new share after an ok, and ends as it comes', async () => {
    await show();
    await reset('main_brush');
    await answer({ code: 'ok' });
    expect([latest!.pendingPart, latest!.partSending]).toEqual(['main_brush', false]);
    // Another part's share is not its own.
    await again({ parts: [made('filter', 99), FULL[1]] });
    expect(latest!.pendingPart).toBe('main_brush');
    await again({ parts: [FULL[0], made('main_brush', 100)] });
    expect([latest!.pendingPart, latest!.busy, noticed()]).toEqual([null, false, null]);
  });

  it('with an unchanged share ends 10 s after the ok, without a notice and without a refresh', async () => {
    await show();
    await reset('filter');
    await wait(PENDING_MS * 2);
    expect(latest!.pendingPart).toBe('filter');
    await answer({ code: 'ok' });
    await wait(PENDING_MS - 1);
    expect(latest!.pendingPart).toBe('filter');
    await wait(1);
    expect([latest!.pendingPart, latest!.busy, noticed()]).toEqual([null, false, null]);
    await wait(PENDING_MS * 3);
    expect(ws.calls.filter((call) => call.message.type === REFRESH)).toEqual([]);
    expect(ws.calls).toHaveLength(1);
  });

  it('does not end with the state of the vacuum, which it does not depend on', async () => {
    await show({ state: 'cleaning' });
    await reset('main_brush');
    await again({ state: 'returning' });
    expect(latest!.pendingPart).toBe('main_brush');
    await answer({ code: 'timeout' });
    expect(noticed()).toBe("The vacuum didn't confirm the reset. Check whether the value changed.");
    // As every notice, it goes when the state changes.
    await again({ state: 'docked' });
    expect(noticed()).toBeNull();
  });

  it.each([
    [{ code: 'timeout' }, "The vacuum didn't confirm the reset. Check whether the value changed.", 'timeout'],
    [{ code: 'refused', reason: 'not_offered' }, "This counter can't be reset from the card.", 'refused not_offered'],
    [{ code: 'refused' }, "This counter can't be reset from the card.", 'refused'],
    [{ code: 'busy' }, "The vacuum is busy now. Try again when it's free.", 'busy'],
    [{ code: 'unavailable' }, "The counter can't be reset: the vacuum is not available.", 'unavailable'],
    [{ code: 'failed' }, "The command did not work. Try again.", 'failed'],
    [{ code: 'not_allowed' }, "The command did not work. Try again.", 'not_allowed'],
  ])('%j says so and ends the wait; nothing is sent again', async (data, text, why) => {
    await show();
    await reset('filter');
    await answer(data);
    expect([latest!.pendingPart, latest!.busy, noticed()]).toEqual([null, false, text]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control reset_part: answered %s', why);
    await wait(PENDING_MS * 3);
    expect(ws.calls).toHaveLength(1);
    // The next tap takes the notice away.
    await reset('filter');
    expect(noticed()).toBeNull();
    expect(ws.calls).toHaveLength(2);
  });

  it.each([
    [{ error: { code: 3 } }, "The vacuum didn't confirm the reset. Check whether the value changed."],
    [3, "The vacuum didn't confirm the reset. Check whether the value changed."],
    [{ code: 'unknown_command' }, "The command did not work. Try again."],
  ])('a rejection %j says what may have happened', async (error, text) => {
    await show();
    await reset('filter');
    await act(async () => {
      ws.calls[0].reject(error);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect([latest!.pendingPart, noticed()]).toEqual([null, text]);
  });

  const UNSURE = "The vacuum didn't confirm the reset. Check whether the value changed.";
  const shares = (brush: number | null, filter = 100) => ({ parts: [made('filter', filter), made('main_brush', brush)] });
  const lost = () =>
    act(async () => {
      ws.calls[0].reject({ error: { code: 3 } });
      await vi.advanceTimersByTimeAsync(0);
    });
  const timeout = () => answer({ code: 'timeout' });

  it.each([
    ['timeout', timeout],
    ['lost connection', lost],
  ])('a notice of a %s goes for good when the share of that part rises', async (_, end) => {
    await show();
    await reset('main_brush');
    await end();
    expect(noticed()).toBe(UNSURE);
    renders.length = 0;
    await again(shares(100));
    // Not even in the render that brings the new share, at the row or in the warnings.
    expect(renders.map(([, row, count]) => [row, count])).toEqual(renders.map(() => [false, 0]));
    expect([latest!.resetNotice, noticed()]).toEqual([null, null]);
    // It does not come back with the old share.
    await again(shares(18));
    expect(noticed()).toBeNull();
  });

  it('keeps that notice while the share does not rise, is not there, or another part rises', async () => {
    await show(shares(18, 50));
    await reset('main_brush');
    await timeout();
    for (const props of [shares(17, 50), shares(null, 50), { parts: [made('filter', 50)] }, shares(18, 90)]) {
      await again(props);
      expect([latest!.resetNotice?.part, noticed()]).toEqual(['main_brush', UNSURE]);
    }
  });

  it('gives no notice of a timeout whose new share came before the answer', async () => {
    await show();
    await reset('main_brush');
    await again(shares(100));
    await timeout();
    expect([latest!.resetNotice, noticed()]).toEqual([null, null]);
  });

  it('keeps the notice of a timeout whose share had fallen at the answer', async () => {
    await show();
    await reset('main_brush');
    await again(shares(10));
    await timeout();
    expect([latest!.resetNotice?.part, noticed()]).toEqual(['main_brush', UNSURE]);
  });

  it('does not keep the notice of a timeout whose share had risen at the answer', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await show();
    await reset('main_brush');
    await again(shares(100));
    // The share falls straight back, with no update between the answer and it.
    await act(async () => {
      ws.calls[0].resolve({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(0);
      render(<PartProbe {...shares(18)} />, target);
    });
    expect([latest!.resetNotice, noticed()]).toEqual([null, null]);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: control reset_part: no notice (%s): its share rose',
      'main_brush',
    );
    debug.mockRestore();
  });

  it('keeps the notice of a refused reset when the share rises', async () => {
    await show();
    await reset('main_brush');
    await answer({ code: 'refused' });
    await again(shares(100));
    expect(noticed()).toBe("This counter can't be reset from the card.");
  });

  it('is not sent for a part that is not there, nor while another control waits', async () => {
    await show();
    await reset('sensor');
    await press('clean');
    await reset('filter');
    expect(ws.calls).toEqual([]);
    expect(latest!.pendingPart).toBeNull();
  });

  it('gives no notice for another vacuum, after a newer tap, or once the card went', async () => {
    await show();
    await reset('filter');
    await again({ entityId: 'vacuum.other' });
    await answer({ code: 'timeout' });
    expect(noticed()).toBeNull();

    await reset('filter');
    // The connection came back, so the next one may go; the late answer is of the past.
    await again({ entityId: 'vacuum.other', epoch: 1 });
    await reset('main_brush');
    await answer({ code: 'timeout' }, 1);
    expect([noticed(), latest!.pendingPart]).toEqual([null, 'main_brush']);

    await act(() => render(null, target));
    const timers = vi.getTimerCount();
    await answer({ code: 'ok' }, 2);
    expect(vi.getTimerCount()).toBe(timers);
  });

  it.each([
    ['its share ticks', [FULL[0], made('main_brush', 17)]],
    ['its row is gone for a moment', [FULL[0]]],
  ])('stays in flight while %s: no second reset goes, and the late notice shows', async (_, parts) => {
    await show();
    await reset('main_brush');
    await again({ parts });
    expect([latest!.pendingPart, latest!.partSending, latest!.busy]).toEqual(['main_brush', true, true]);
    await reset('filter');
    await again({});
    await reset('main_brush');
    expect(ws.calls).toHaveLength(1);
    expect(latest!.partSending).toBe(true);
    await answer({ code: 'timeout' });
    expect([latest!.pendingPart, noticed()]).toEqual([
      null,
      "The vacuum didn't confirm the reset. Check whether the value changed.",
    ]);
  });

  it('after an ok waits from the share of that moment, unless the new one came before', async () => {
    await show();
    await reset('main_brush');
    // A tick is not the reset.
    await again({ parts: [FULL[0], made('main_brush', 17)] });
    await answer({ code: 'ok' });
    expect([latest!.pendingPart, latest!.partSending]).toEqual(['main_brush', false]);
    const renewed = { parts: [FULL[0], made('main_brush', 100)] };
    await again(renewed);
    expect(latest!.pendingPart).toBeNull();

    await again({});
    await reset('main_brush');
    await again(renewed);
    expect(latest!.partSending).toBe(true);
    await answer({ code: 'ok' }, 1);
    expect([latest!.pendingPart, latest!.busy]).toEqual([null, false]);
  });

  it.each(['pause', 'end'] as const)('keeps its notice when %s was tapped meanwhile, which stays usable', async (kind) => {
    const callService = vi.mocked(hass.callService);
    await show({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    await reset('main_brush');
    await press(kind);
    expect(callService).toHaveBeenCalledTimes(1);
    expect(latest!.pending.has(kind)).toBe(true);
    await answer({ code: 'timeout' });
    expect(noticed()).toBe("The vacuum didn't confirm the reset. Check whether the value changed.");
    // Pause and the way to the dock still wait for their own answer.
    expect(latest!.pending.has(kind)).toBe(true);
  });

  it('and a Pause that failed meanwhile each keep their notice, whichever comes first', async () => {
    const running = { state: 'cleaning', live: { state: 'cleaning', active: true } };
    const paused = "The vacuum didn't confirm pausing. It may have stopped anyway.";
    // Each a notice of its own.
    const both = ["The vacuum didn't confirm the reset. Check whether the value changed.", paused];
    let refuse: (error: unknown) => void = () => {};
    vi.mocked(hass.callService).mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    const fail = () =>
      act(async () => {
        refuse({ message: 'Error while calling pause' });
        await vi.advanceTimersByTimeAsync(0);
      });
    await show(running);
    await reset('main_brush');
    await press('pause');
    await fail();
    expect(noticed()).toBe(paused);
    await answer({ code: 'timeout' });
    expect(noticed()).toEqual(both);
    // A newer tap takes both away.
    await reset('main_brush');
    expect(noticed()).toBeNull();
    await press('pause');
    await answer({ code: 'timeout' }, 1);
    await fail();
    expect(noticed()).toEqual(both);
    // So does the next state.
    await again({ ...running, state: 'paused' });
    expect(noticed()).toBeNull();
    // A reset that went through leaves Pause its own.
    await again(running);
    await reset('main_brush');
    await press('pause');
    await fail();
    await answer({ code: 'ok' }, 2);
    expect(noticed()).toBe(paused);
  });

  it('says the same words of two failures once', async () => {
    vi.mocked(hass.callService).mockRejectedValue({ message: 'no' });
    await show({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    await reset('main_brush');
    await press('pause');
    await answer({ code: 'failed' });
    expect(latest!.notices).toEqual(["The command did not work. Try again."]);
  });

  it('loses its notice to a tap of Pause and to a change of the state, and it does not come back', async () => {
    const running = { state: 'cleaning', live: { state: 'cleaning', active: true } };
    const unconfirmed = "The vacuum didn't confirm the reset. Check whether the value changed.";
    await show(running);
    await reset('main_brush');
    await answer({ code: 'timeout' });
    expect(noticed()).toBe(unconfirmed);
    await press('pause');
    expect(noticed()).toBeNull();
    await again({ ...running, state: 'paused' });
    await again(running);
    await reset('main_brush');
    await answer({ code: 'timeout' }, 1);
    expect(noticed()).toBe(unconfirmed);
    await again({ ...running, state: 'paused' });
    expect(noticed()).toBeNull();
    await again(running);
    expect(noticed()).toBeNull();
  });

  it.each([
    ['another option', '102'],
    ['the option already set', '104'],
  ])('loses its notice to a choice of a setting: %s', async (_, option) => {
    const cleaning: CleaningPayload = {
      mode: 'vacuum',
      modes: ['vacuum'],
      settings: [{ key: 'fan', current: 104, options: [102, 104] }],
      passes_stored: true,
      editable: true,
      rooms_take_passes: true,
    };
    await show({ cleaning });
    await reset('main_brush');
    await answer({ code: 'timeout' });
    expect(noticed()).not.toBeNull();
    await act(() => latest!.choose('fan', option));
    expect(noticed()).toBeNull();
  });

  it('keeps waiting while its row is gone, at the ok and after it, until the share is new', async () => {
    await show();
    await reset('main_brush');
    await again({ parts: [FULL[0]] });
    await answer({ code: 'ok' });
    expect([latest!.pendingPart, latest!.partSending]).toEqual(['main_brush', false]);
    await again({});
    expect(latest!.pendingPart).toBe('main_brush');
    await again({ parts: [FULL[0]] });
    await again({});
    expect(latest!.pendingPart).toBe('main_brush');
    await again({ parts: [FULL[0], made('main_brush', 100)] });
    expect(latest!.pendingPart).toBeNull();
  });

  it.each([
    ['a newer reset', () => reset('filter')],
    ['a tap of Pause', () => press('pause')],
    ['a change of the state', () => again({ ...RUNNING, state: 'paused' })],
    ['the connection ready again', () => again({ ...RUNNING, epoch: 1 })],
  ])('names the part of its notice, which goes with it: %s', async (_, end) => {
    await show(RUNNING);
    expect(latest!.resetNotice).toBeNull();
    await reset('main_brush');
    await answer({ code: 'timeout' });
    expect(latest!.resetNotice).toEqual({ part: 'main_brush', text: noticed() });
    expect(latest!.otherNotices).toEqual([]);
    await end();
    expect([latest!.resetNotice, noticed()]).toEqual([null, null]);
  });

  it('shows its notice in no render of another state', async () => {
    await show(RUNNING);
    await reset('main_brush');
    await answer({ code: 'timeout' });
    expect(renders.at(-1)).toEqual(['cleaning', true, 1]);
    renders.length = 0;
    await again({ ...RUNNING, state: 'paused' });
    expect(renders.length).toBeGreaterThan(0);
    expect(renders.filter(([, atRow, count]) => atRow || count > 0)).toEqual([]);
  });

  it('is not taken for the notice of another control', async () => {
    vi.mocked(hass.callService).mockRejectedValue({ message: 'no' });
    await show(RUNNING);
    await press('pause');
    await wait(0);
    expect(noticed()).not.toBeNull();
    expect(latest!.resetNotice).toBeNull();
    expect(latest!.otherNotices).toEqual(latest!.notices);
  });

  it('loses a notice made before the live state came as that state changes, not as it comes', async () => {
    await show();
    await reset('main_brush');
    await answer({ code: 'timeout' });
    await again({ live: { state: 'charging', active: false } });
    expect(noticed()).not.toBeNull();
    await again({ live: { state: 'idle', active: false } });
    expect(noticed()).toBeNull();
  });

  it('does not wait again when the old share is back within the 10 s', async () => {
    await show();
    await reset('main_brush');
    await answer({ code: 'ok' });
    await again({ parts: [FULL[0], made('main_brush', 100)] });
    expect(latest!.pendingPart).toBeNull();
    await again({});
    expect([latest!.pendingPart, latest!.busy]).toEqual([null, false]);
  });

  it('waits the full 10 s for a part without a share', async () => {
    const parts = [made('strainer', null)];
    await show({ parts });
    await reset('strainer');
    await answer({ code: 'ok' });
    await again({ parts: [made('strainer', null)] });
    await wait(PENDING_MS - 1);
    expect(latest!.pendingPart).toBe('strainer');
    await wait(1);
    expect([latest!.pendingPart, noticed()]).toEqual([null, null]);
  });

  it('says in the log why a tap sent nothing', async () => {
    await show();
    await reset('sensor');
    expect(debug).toHaveBeenLastCalledWith('roborock-dashboard-card: control reset_part: not sent (%s): %s', 'sensor', 'the part is not reported');
    await reset('filter');
    await reset('main_brush');
    expect(debug).toHaveBeenLastCalledWith('roborock-dashboard-card: control reset_part: not sent (%s): %s', 'main_brush', 'another control waits');
  });

  it('is dropped when the connection is ready again', async () => {
    await show();
    await reset('filter');
    await answer({ code: 'ok' });
    await again({ epoch: 1 });
    expect([latest!.pendingPart, latest!.busy]).toEqual([null, false]);
  });
});

describe("useControls: one refresh of core's state after a call", () => {
  const ROOMS = {
    action: 'rooms',
    map: 0,
    map_rooms_version: '208732d03d5584ab',
    segments: [16],
    repeat: 1,
  } as const satisfies RoomsCall;
  const running = { state: 'cleaning', active: true };
  const docked = { state: null, active: false };
  let ws: ReturnType<typeof pendingWS>;
  let callService: ReturnType<typeof vi.fn>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  let target: HTMLElement;
  type Props = {
    state?: string;
    live?: { state: string | null; active: boolean };
    epoch?: number;
    station?: StationSwitch[];
    rooms?: boolean;
    cleaning?: CleaningPayload | null;
    entityId?: string;
  };
  function RefreshProbe({
    state = 'docked',
    live = docked,
    epoch = 0,
    station = [],
    rooms = false,
    cleaning = null,
    entityId = VACUUM,
  }: Props) {
    latest = useControls(hass, entityId, state, live, t, epoch, station, {
      cleaning,
      ...(rooms ? { target: () => ROOMS } : {}),
    }, []);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<RefreshProbe {...props} />);
  };
  const again = (props: Props) => act(() => render(<RefreshProbe {...props} />, target));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const refreshes = () => ws.calls.filter((call) => call.message.type === REFRESH).map((call) => call.message);
  const asked = [{ type: REFRESH, entity_id: VACUUM }];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    callService = vi.fn().mockResolvedValue(undefined);
    hass = fakeHass({ callWS: ws.callWS, callService: callService as Hass['callService'] });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('a call that went through asks for one refresh 5 s later, once', async () => {
    await show();
    await press('clean');
    await wait(REFRESH_DELAY_MS - 1);
    expect(refreshes()).toEqual([]);
    await wait(1);
    expect(refreshes()).toEqual(asked);
    await wait(PENDING_MS * 3);
    expect(refreshes()).toEqual(asked);
    expect(REFRESH_DELAY_MS).toBe(5_000);
  });

  it.each([
    ['Pause', 'cleaning', running, 'pause'],
    ['To the dock', 'cleaning', running, 'end'],
    ['a station action', 'docked', docked, 'wash'],
  ] as const)('%s asks for one too', async (_, state, live, kind) => {
    await show({ state, live, station: SWITCHES.map((one) => ({ ...one, on: false })) });
    await press(kind);
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual(asked);
  });

  it("asks for none when core's state moved on first", async () => {
    await show();
    await press('clean');
    await again({ state: 'cleaning', live: running });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual([]);
    expect(JSON.stringify(debug.mock.calls)).toContain('control %s: state refresh not sent, the call ended');
  });

  it('asks for none after a reconnect (a new epoch)', async () => {
    await show();
    await press('clean');
    await again({ epoch: 1 });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual([]);
  });

  it("asks for none when the station's switch flipped first", async () => {
    const off = SWITCHES.map((one) => ({ ...one, on: false }));
    await show({ station: off });
    await press('wash');
    await again({ station: off.map((one) => ({ ...one, on: one.action === 'wash' })) });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual([]);
  });

  it('asks for the vacuum of the call, and for none once the card shows another', async () => {
    await show({ entityId: 'vacuum.other' });
    await press('clean');
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual([{ type: REFRESH, entity_id: 'vacuum.other' }]);
    await wait(PENDING_MS);
    await press('clean');
    await again({ entityId: VACUUM });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toHaveLength(1);
  });

  it('asks for none when its call ended after the card went', async () => {
    let end!: () => void;
    callService.mockReturnValue(new Promise<void>((resolve) => (end = resolve)));
    await show();
    await press('clean');
    await act(() => render(null, target));
    await act(async () => end());
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a newer call replaces the waiting one', async () => {
    await show({ state: 'cleaning', live: running });
    await press('pause');
    await wait(2_000);
    await press('end');
    await wait(REFRESH_DELAY_MS - 1);
    expect(refreshes()).toEqual([]);
    await wait(1);
    expect(refreshes()).toEqual(asked);
    await wait(PENDING_MS * 3);
    expect(refreshes()).toEqual(asked);
  });

  it('an unmount clears it', async () => {
    await show();
    await press('clean');
    await act(() => render(null, target));
    expect(vi.getTimerCount()).toBe(0);
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toEqual([]);
  });

  it('a setting asks for none', async () => {
    const fan: CleaningPayload = {
      mode: 'vac_and_mop',
      modes: ['vac_and_mop'],
      settings: [{ key: 'fan', current: 104, options: [101, 102, 103, 104] }],
      passes_stored: true,
      editable: true,
      rooms_take_passes: true,
    };
    await show({ cleaning: fan });
    await act(() => latest!.choose('fan', '102'));
    await act(async () => ws.calls[0].resolve({ code: 'ok' }));
    await wait(REFRESH_DELAY_MS * 2);
    expect(ws.calls.map((call) => call.message.type)).toEqual([CONTROL]);
  });

  it('a failed or refused call asks for none', async () => {
    callService.mockRejectedValue(new Error('no'));
    await show();
    await press('clean');
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toEqual([]);
    await again({ rooms: true });
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'refused', reason: 'not_offered' }));
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toEqual([]);
  });

  it('a clean of rooms that went through asks for one', async () => {
    await show({ rooms: true });
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'ok' }));
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual(asked);
  });

  it('a partial clean of rooms asks for one too', async () => {
    await show({ rooms: true });
    await press('clean');
    await act(async () => ws.calls[0].resolve({ code: 'partial', applied: [], unconfirmed: [] }));
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toEqual(asked);
  });

  it('its answer shows no notice, whatever it is', async () => {
    await show();
    await press('clean');
    await wait(REFRESH_DELAY_MS);
    await act(async () => ws.calls[0].resolve({ code: 'busy' }));
    expect(noticed()).toBeNull();
    await wait(PENDING_MS);
    await press('clean');
    await wait(REFRESH_DELAY_MS);
    await act(async () => ws.calls[1].reject({ code: 'unknown_command' }));
    expect(noticed()).toBeNull();
    expect(JSON.stringify(debug.mock.calls)).toContain('state refresh answered %s');
  });
});

describe('useControls: the routines', () => {
  const ROUTINE = 'button.after_dinner';
  const DOCKED = { state: 'docked', live: { state: null, active: false } };
  type Props = { state?: string; live?: { state: string | null; active: boolean; open?: boolean }; epoch?: number };
  let calls: { resolve(): void; reject(error: unknown): void }[];
  let callService: ReturnType<typeof vi.fn>;
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let debug: ReturnType<typeof vi.spyOn>;
  let target: HTMLElement;
  function RoutineProbe({ state = DOCKED.state, live = DOCKED.live, epoch = 0 }: Props) {
    latest = useControls(hass, VACUUM, state, live, t, epoch, [], undefined, []);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<RoutineProbe {...props} />);
  };
  const again = (props: Props) => act(() => render(<RoutineProbe {...props} />, target));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const run = (id = ROUTINE) => act(() => latest!.pressRoutine(id));
  const answer = () =>
    act(async () => {
      calls[0].resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
  const fail = (error: unknown) =>
    act(async () => {
      calls[0].reject(error);
      await vi.advanceTimersByTimeAsync(0);
    });
  const sent = () => ws.calls.map((call) => (call.message as { type: string }).type);
  const UNCONFIRMED = 'It is not known whether the routine started. Check what the vacuum is doing.';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    calls = [];
    ws = pendingWS();
    callService = vi.fn(() => new Promise<void>((resolve, reject) => calls.push({ resolve, reject })));
    const entry = (id: string) => ({ entity_id: id, platform: 'roborock', device_id: 'dev' });
    hass = fakeHass({
      callWS: ws.callWS,
      callService: callService as unknown as Hass['callService'],
      entities: { [VACUUM]: entry(VACUUM), [ROUTINE]: entry(ROUTINE), 'button.other': entry('button.other') },
      states: {
        [ROUTINE]: { entity_id: ROUTINE, state: 'unknown', attributes: {} },
        'button.other': { entity_id: 'button.other', state: 'unknown', attributes: {} },
      },
    });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('presses its button once; the others wait, with the ring only in that one', async () => {
    await show();
    expect([latest!.routines, latest!.pendingRoutine, callService.mock.calls.length]).toEqual(['enabled', null, 0]);
    await act(() => {
      latest!.pressRoutine(ROUTINE);
      latest!.pressRoutine('button.other');
    });
    await run();
    await run('button.other');
    expect(callService.mock.calls).toEqual([['button', 'press', {}, { entity_id: ROUTINE }, false]]);
    expect([latest!.routines, latest!.pendingRoutine, latest!.busy]).toEqual(['disabled', ROUTINE, true]);
    // As a call of Clean: Clean and What to clean wait, not the settings.
    expect([latest!.buttons.main!.disabled, latest!.choiceDisabled, latest!.settingsBlocked('cleaning')]).toEqual([true, true, false]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control routine: calling button.press');
    expect(JSON.stringify(debug.mock.calls)).not.toContain(ROUTINE);
  });

  it('asks for one refresh 5 s after it went through, and ends 10 s after, without a notice', async () => {
    await show();
    await run();
    await answer();
    await wait(REFRESH_DELAY_MS - 1);
    expect(sent()).toEqual([]);
    await wait(1);
    expect(sent()).toEqual([REFRESH]);
    await wait(PENDING_MS - REFRESH_DELAY_MS - 1);
    expect(latest!.pendingRoutine).toBe(ROUTINE);
    await wait(1);
    expect([latest!.pendingRoutine, latest!.routines, noticed()]).toEqual([null, 'enabled', null]);
    expect(sent()).toEqual([REFRESH]);
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it('ends with a change of the state, and then asks for no refresh', async () => {
    await show();
    await run();
    await answer();
    await again({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    expect([latest!.pendingRoutine, latest!.busy]).toEqual([null, false]);
    await wait(PENDING_MS);
    expect(sent()).toEqual([]);
  });

  it.each([
    [{ message: 'Error while calling execute_scene' }, 'refused'],
    [{ error: { code: 3 } }, 'no reason'],
    [undefined, 'no reason'],
  ])('a rejection %j says the routine may have started, and nothing is sent again', async (error, why) => {
    await show();
    await run();
    await fail(error);
    expect([latest!.pendingRoutine, noticed()]).toEqual([null, UNCONFIRMED]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: failed (%s)', 'routine', why);
    await wait(PENDING_MS * 3);
    expect(callService).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([]);
    // The next tap takes the notice away.
    await run();
    expect(noticed()).toBeNull();
  });

  it('gives no notice once the state moved on', async () => {
    await show();
    await run();
    await again({ state: 'cleaning', live: { state: 'cleaning', active: true } });
    await fail({ message: 'x' });
    expect(noticed()).toBeNull();
  });

  it.each<[string, Props]>([
    ['the dock works', { live: { state: 'washing_the_mop', active: false } }],
    ['the robot updates', { live: { state: 'updating', active: false } }],
    ['a clean is open', { live: { state: null, active: false, open: true } }],
    ['the vacuum cleans', { state: 'cleaning', live: { state: 'cleaning', active: true } }],
  ])('sends nothing while %s', async (_, props) => {
    await show(props);
    await run();
    expect(callService).not.toHaveBeenCalled();
  });

  it('sends nothing for an entity that is no routine of the vacuum, nor while another call is pending', async () => {
    await show();
    await run('button.gone');
    expect(callService).not.toHaveBeenCalled();
    await press('clean');
    await run();
    expect(callService).toHaveBeenCalledTimes(1);
    expect(callService.mock.calls[0][0]).toBe('vacuum');
  });

  it('is not pressed as a button', async () => {
    await show();
    await act(() => latest!.press('routine'));
    expect(callService).not.toHaveBeenCalled();
  });
});

describe('useControls: saving the cleaning order', () => {
  const VERSION = '208732d03d5584ab';
  const answered = vi.fn<(call: OrderCall, outcome: OrderOutcome) => void>();
  const mapChanged = vi.fn<(version: string) => void>();
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let target: HTMLElement;
  type Props = { state?: string; live?: LiveState; epoch?: number; entityId?: string; grid?: boolean };
  const resting = { state: null, active: false };
  function OrderProbe({ state = 'docked', live = resting, epoch = 0, entityId = VACUUM, grid = true }: Props) {
    latest = useControls(hass, entityId, state, live, t, epoch, [], {
      cleaning: null,
      mapChanged,
      order: {
        call: (segments) => (grid ? { action: 'order', map: 0, map_rooms_version: VERSION, segments } : null),
        answered,
      },
    }, []);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<OrderProbe {...props} />);
  };
  const again = (props: Props) => act(() => render(<OrderProbe {...props} />, target));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const save = () => act(() => latest!.saveOrder([2, 1, 3]));
  const answer = (data: unknown) =>
    act(async () => {
      ws.calls[0].resolve(data);
      await vi.advanceTimersByTimeAsync(0);
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    latest = null;
    answered.mockClear();
    mapChanged.mockClear();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('is sent once and holds the other controls until its answer, however long', async () => {
    await show();
    await act(() => {
      latest!.saveOrder([2, 1, 3]);
      latest!.saveOrder([2, 1, 3]);
    });
    await save();
    expect(ws.calls.map((call) => call.message)).toEqual([
      { type: CONTROL, entity_id: VACUUM, action: 'order', map: 0, map_rooms_version: VERSION, segments: [2, 1, 3] },
    ]);
    await wait(60_000);
    // Also through a change of the robot's finer state.
    await again({ live: { state: 'charging', active: false } });
    expect([latest!.savingOrder, latest!.busy, latest!.buttons.main?.disabled, latest!.choiceDisabled]).toEqual([
      true, true, true, true,
    ]);
    expect(ws.calls).toHaveLength(1);
    await answer({ code: 'ok' });
    // At once: nothing of the state changes, and no refresh is asked for.
    expect([latest!.savingOrder, latest!.busy, latest!.buttons.main?.disabled, noticed()]).toEqual([
      false, false, false, null,
    ]);
    expect(answered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ segments: [2, 1, 3] }), 'stored');
    await wait(60_000);
    expect(ws.calls).toHaveLength(1);
  });

  it('is not sent without a grid, nor while another call is pending', async () => {
    await show({ grid: false });
    await save();
    await again({});
    await press('clean');
    await save();
    expect(ws.calls).toEqual([]);
  });

  it.each([
    [{ code: 'busy' }, 'kept', 'controls.robot_busy'],
    [{ code: 'refused', reason: 'robot_busy' }, 'kept', 'controls.robot_busy'],
    [{ code: 'refused', reason: 'not_offered' }, 'kept', 'controls.failed_plain'],
    [{ code: 'unavailable' }, 'kept', 'controls.failed_plain'],
    [{ code: 'timeout' }, 'unknown', 'order.unconfirmed'],
    [{ code: 'failed' }, 'unknown', 'controls.failed_plain'],
    [{ code: 'refused', reason: 'map_changed' }, 'unknown', 'rooms.failed_map_changed'],
  ] as const)('%j leaves the order %s and says %s', async (data, outcome, key) => {
    await show();
    await save();
    await answer(data);
    expect(answered).toHaveBeenCalledExactlyOnceWith(expect.anything(), outcome);
    expect(noticed()).toBe(t(key));
    expect(latest!.savingOrder).toBe(false);
    expect(mapChanged).toHaveBeenCalledTimes(data.code === 'refused' && data.reason === 'map_changed' ? 1 : 0);
    expect(ws.calls).toHaveLength(1);
  });

  it.each([
    [3, 'unknown', 'order.unconfirmed'],
    [{ code: 'unknown_command' }, 'kept', 'controls.failed_plain'],
  ] as const)('a rejection %j leaves the order %s', async (error, outcome, key) => {
    await show();
    await save();
    await act(async () => {
      ws.calls[0].reject(error);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(answered).toHaveBeenCalledExactlyOnceWith(expect.anything(), outcome);
    expect(noticed()).toBe(t(key));
  });

  it('holds nothing of another vacuum, and its late answer says nothing', async () => {
    await show();
    await save();
    await again({ entityId: 'vacuum.other' });
    expect([latest!.savingOrder, latest!.busy]).toEqual([false, false]);
    await answer({ code: 'timeout' });
    expect(answered).not.toHaveBeenCalled();
    expect(noticed()).toBeNull();
  });

  it('holds nothing after a reconnect, whose answer may never come', async () => {
    await show();
    await save();
    expect(latest!.busy).toBe(true);
    await again({ epoch: 1 });
    expect([latest!.savingOrder, latest!.busy]).toEqual([false, false]);
    await press('clean');
    expect(latest!.pending.has('clean')).toBe(true);
  });

  it('says what the card tells it, until the state changes', async () => {
    await show();
    await act(() => latest!.tell('Something'));
    expect(noticed()).toBe('Something');
    await again({ state: 'idle' });
    expect(noticed()).toBeNull();
  });
});

describe('useControls: the settings of the vacuum and its dock', () => {
  const ROWS = liveDockSettings.device_settings.dock.rows as DeviceSettingRow[];
  /** The rows of the fixture with these changed. */
  const withRow = (key: string, change: Partial<DeviceSettingRow>) =>
    ROWS.map((row) => (row.key === key ? { ...row, ...change } : row));
  const CLEANING: CleaningPayload = {
    mode: 'vac_and_mop',
    modes: ['vac_and_mop', 'mop', 'vacuum'],
    settings: [{ key: 'fan', current: 104, options: [101, 102, 103, 104] }],
    passes_stored: true,
    editable: true,
    rooms_take_passes: true,
  };
  type Props = {
    state?: string;
    live?: { state: string | null; active: boolean };
    dock?: DeviceSettingRow[];
    /** Its other groups. */
    carpet?: DeviceSettingRow[];
    floor?: DeviceSettingRow[];
    robot?: DeviceSettingRow[];
    camera?: DeviceSettingRow[];
    epoch?: number;
    entityId?: string;
    reading?: () => Promise<unknown> | null;
  };
  let ws: ReturnType<typeof pendingWS>;
  let hass: Hass;
  let target: HTMLElement;
  let debug: ReturnType<typeof vi.spyOn>;
  function DockProbe({ state = 'docked', live = { state: null, active: false }, dock = ROWS, carpet = [], floor = [], robot = [], camera = [], epoch = 0, entityId = VACUUM, reading }: Props) {
    const device = { dock: { rows: dock, actions: [] }, carpet: { rows: carpet, actions: [] }, floor: { rows: floor, actions: [] }, robot: { rows: robot, actions: [] }, camera: { rows: camera, actions: [] } };
    latest = useControls(hass, entityId, state, live, t, epoch, [], { cleaning: CLEANING, device, reading }, []);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<DockProbe {...props} />);
  };
  const again = (props: Props = {}) => act(() => render(<DockProbe {...props} />, target));
  const tap = (key: string, option: string, time?: string) => act(() => latest!.chooseDevice('dock', key, option, time));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const answer = (index: number, data: unknown) =>
    act(async () => {
      ws.calls[index].resolve(data);
      await vi.advanceTimersByTimeAsync(0);
    });
  const sent = () => ws.calls.map(({ message }) => message);
  const request = (setting: string, option: string, more: object = {}) => ({
    type: CONTROL,
    entity_id: VACUUM,
    action: 'set_device_setting',
    group: 'dock',
    setting,
    option,
    ...more,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    latest = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('is sent once, and waits for its value after the answer', async () => {
    await show();
    await tap('smart_wash', '600');
    await tap('smart_wash', '600');
    expect(sent()).toEqual([request('smart_wash', '600')]);
    expect(pendingRows()).toEqual({ 'dock.smart_wash': '600' });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: sending set_device_setting', 'smart_wash');
    await answer(0, { code: 'ok' });
    expect(pendingRows()).toEqual({ 'dock.smart_wash': '600' });
    // The other controls do not wait for it any more.
    expect(latest!.busy).toBe(false);
    // Another push of the same values changes nothing; the new value ends it.
    await again({ dock: withRow('dry_time', { value: '7200' }) });
    expect(pendingRows()).toEqual({ 'dock.smart_wash': '600' });
    await again({ dock: withRow('smart_wash', { value: '600' }) });
    expect(pendingRows()).toEqual({});
    // For good, also when the app sets the old one again.
    await again();
    expect(pendingRows()).toEqual({});
  });

  it('a value that never shows is let go after a while', async () => {
    await show();
    await tap('smart_wash', '600');
    await answer(0, { code: 'ok' });
    await wait(PENDING_MS);
    expect(pendingRows()).toEqual({});
  });

  it('a read after the change that failed ends the wait for its value', async () => {
    await show();
    await tap('dry_time', '7200');
    await answer(0, { code: 'ok' });
    await again({ dock: withRow('dry_time', { value: null, status: 'unread', options: [] }) });
    expect(pendingRows()).toEqual({});
  });

  it('goes in the one queue with the cleaning settings, one at a time', async () => {
    await show();
    await act(() => latest!.choose('fan', '102'));
    await tap('smart_wash', '600');
    await tap('dry_time', '7200');
    // The newest tap of a row takes the place of the one that waits.
    await tap('smart_wash', '900');
    expect(sent()).toHaveLength(1);
    expect(pendingRows()).toEqual({ 'cleaning.fan': '102', 'dock.smart_wash': '900 (waits)', 'dock.dry_time': '7200 (waits)' });
    await answer(0, { code: 'ok' });
    await answer(1, { code: 'ok' });
    expect(sent().slice(1)).toEqual([request('smart_wash', '900'), request('dry_time', '7200')]);
  });

  it('sends the time with drying at a set time, and compares it', async () => {
    const at = (time: string) => withRow('dry_status', { value: '2', time });
    await show({ dock: at('07:05') });
    // Neither the same time, nor a set time without one, nor a time with another option.
    await tap('dry_status', '2', '07:05');
    await tap('dry_status', '2');
    await tap('dry_status', '0', '07:05');
    expect(sent()).toEqual([]);
    await tap('dry_status', '2', '06:30');
    expect(sent()).toEqual([request('dry_status', '2', { time: '06:30' })]);
    expect(latest!.pendingSettings.get('dock.dry_status')).toEqual({ option: '2', time: '06:30', sending: true });
    await answer(0, { code: 'ok' });
    expect(pendingRows()).toEqual({ 'dock.dry_status': '2' });
    await again({ dock: at('06:30') });
    expect(pendingRows()).toEqual({});
  });

  it('sends nothing for a value that is not offered, of a row that is not there, or without a read value', async () => {
    await show();
    await tap('smart_wash', '700');
    await tap('something', '1');
    await tap('cleaning_fluid', '1');
    expect(sent()).toEqual([]);
    expect(latest!.notices).toEqual([]);
  });

  it('is judged again by the rows as it goes', async () => {
    await show();
    await tap('dry_time', '7200');
    await tap('dry_status', '0');
    // A schedule the card cannot show came meanwhile: nothing is offered.
    await again({ dock: withRow('dry_status', { value: '2', time: null, options: [] }) });
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect(latest!.notices).toEqual(['The change of "When to dry" was not sent. Try again.']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'dry_status', 'not_offered');
  });

  it.each<[string, Props]>([
    ['in an error', { state: 'error', live: { state: 'error', active: false } }],
    ['during a clean', { state: 'cleaning', live: { state: 'cleaning', active: true } }],
    ['while it builds a map', { live: { state: 'mapping', active: false } }],
    ['with a change of the mode out', {}],
  ])('goes %s', async (what, props) => {
    await show(props);
    if (what.startsWith('with')) {
      await act(() => latest!.choose('mode', 'vacuum'));
      await tap('smart_wash', '600');
      expect(pendingRows()).toEqual({ 'cleaning.mode': 'vacuum', 'dock.smart_wash': '600 (waits)' });
      await answer(0, { code: 'ok' });
    } else {
      await tap('smart_wash', '600');
    }
    expect(sent().at(-1)).toEqual(request('smart_wash', '600'));
  });

  it.each<[string, Props]>([
    ['updates', { live: { state: 'updating', active: false } }],
    ['is offline', { state: 'error', live: { state: 'device_offline', active: false } }],
    ['cannot be reached', { state: 'unavailable' }],
  ])('sends nothing while the vacuum %s, and drops what waits', async (_, props) => {
    await show(props);
    expect(latest!.settingsBlocked('dock')).toBe(true);
    await tap('smart_wash', '600');
    expect(sent()).toEqual([]);
    await again();
    await tap('smart_wash', '600');
    await tap('dry_time', '7200');
    await again(props);
    await answer(0, { code: 'ok' });
    expect(sent()).toHaveLength(1);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'dry_time', 'blocked');
  });

  it('Pause leaves what waits of the dock', async () => {
    const cleans = { state: 'cleaning', live: { state: 'cleaning', active: true } };
    await show(cleans);
    await tap('smart_wash', '600');
    await tap('dry_time', '7200');
    await act(() => latest!.choose('fan', '102'));
    await act(() => latest!.press('pause'));
    expect(pendingRows()).toEqual({ 'dock.smart_wash': '600', 'dock.dry_time': '7200 (waits)' });
  });

  it('does not wait for a read of the cleaning settings, whose end leaves it in the queue', async () => {
    let end = () => {};
    const read = new Promise<void>((resolve) => (end = resolve));
    await show({ reading: () => read });
    await tap('smart_wash', '600');
    expect(sent()).toHaveLength(1);
    // A cleaning setting waits for the read, and what is tapped then waits behind it.
    await act(() => latest!.choose('fan', '102'));
    await tap('dry_time', '7200');
    await act(async () => {
      end();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(pendingRows()).toEqual({ 'dock.smart_wash': '600', 'cleaning.fan': '102 (waits)', 'dock.dry_time': '7200 (waits)' });
  });

  it('says what a change that did not go through did, beside those of the other rows', async () => {
    await show();
    await tap('smart_wash', '600');
    await answer(0, { code: 'timeout' });
    await tap('dry_time', '7200');
    await answer(1, { code: 'unavailable' });
    expect(latest!.notices).toEqual([
      "The vacuum didn't confirm the change of “When to wash”. Check what is set now.",
      'The change of "Drying time" was not sent. Try again.',
    ]);
    // Nothing is sent again, and a new tap of the row takes its notice away.
    expect(sent()).toHaveLength(2);
    await tap('smart_wash', '900');
    expect(latest!.notices).toEqual(['The change of "Drying time" was not sent. Try again.']);
  });

  it('a lost connection leaves the one on its way unsure and drops the others', async () => {
    await show();
    await tap('smart_wash', '600');
    await tap('dry_time', '7200');
    await act(async () => {
      ws.calls[0].reject(3);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(sent()).toHaveLength(1);
    expect(latest!.notices).toEqual([
      "The vacuum didn't confirm the change of “When to wash”. Check what is set now.",
      'The change of "Drying time" was not sent. Try again.',
    ]);
  });

  const FLOOR = (blocked: DeviceBlock | null, gap = '0'): DeviceSettingRow[] => [
    { key: 'mop_reach', status: 'ready', value: '0', options: ['0', '1'], time: null, blocked: null },
    { key: 'gap_clean', status: 'ready', value: gap, options: ['0', '1'], time: null, blocked },
  ];
  const CARPET = (value: string): DeviceSettingRow[] => [
    { key: 'carpet_mode', status: 'ready', value, options: ['vacuum', 'mop', 'cross', 'avoid'], time: null, blocked: null },
  ];
  const choose = (group: DeviceSettingsGroup, key: string, option: string) =>
    act(() => latest!.chooseDevice(group, key, option));

  it('goes in the one queue across the groups, each change with its own, held until its own value shows', async () => {
    const at = { carpet: CARPET('vacuum'), floor: FLOOR(null) };
    await show(at);
    await choose('carpet', 'carpet_mode', 'avoid');
    await choose('floor', 'gap_clean', '1');
    await tap('smart_wash', '600');
    // A row is only of its own group.
    await choose('dock', 'gap_clean', '1');
    expect(pendingRows()).toEqual({ 'carpet.carpet_mode': 'avoid', 'floor.gap_clean': '1 (waits)', 'dock.smart_wash': '600 (waits)' });
    await answer(0, { code: 'ok' });
    await answer(1, { code: 'ok' });
    expect(sent()).toEqual([
      request('carpet_mode', 'avoid', { group: 'carpet' }),
      request('gap_clean', '1', { group: 'floor' }),
      request('smart_wash', '600'),
    ]);
    expect(pendingRows()).toEqual({ 'carpet.carpet_mode': 'avoid', 'floor.gap_clean': '1', 'dock.smart_wash': '600' });
    await again({ ...at, floor: FLOOR(null, '1') });
    expect(pendingRows()).toEqual({ 'carpet.carpet_mode': 'avoid', 'dock.smart_wash': '600' });
    // For good, also when the app sets the old one again.
    await again(at);
    expect(pendingRows()).toEqual({ 'carpet.carpet_mode': 'avoid', 'dock.smart_wash': '600' });
  });

  it('a period goes whole with its option only, and is held until those hours show', async () => {
    const quiet = (value: string, time: string | null): DeviceSettingRow[] => [
      { key: 'dnd', status: 'ready', value, options: ['0', '1'], time, blocked: null },
    ];
    await show({ robot: quiet('1', '22:00-07:00') });
    const set = (option: string, time?: string) => act(() => latest!.chooseDevice('robot', 'dnd', option, time));
    await set('1');
    await set('0', '22:00-07:00');
    // Those it has already.
    await set('1', '22:00-07:00');
    expect(sent()).toEqual([]);
    await set('1', '23:00-06:00');
    expect(sent()).toEqual([request('dnd', '1', { group: 'robot', time: '23:00-06:00' })]);
    await answer(0, { code: 'ok' });
    await again({ robot: quiet('1', '22:00-07:00') });
    expect(pendingRows()).toEqual({ 'robot.dnd': '1' });
    await again({ robot: quiet('1', '23:00-06:00') });
    expect(pendingRows()).toEqual({});
    // Off, it keeps its hours, which say nothing then.
    await set('0');
    await answer(1, { code: 'ok' });
    await again({ robot: quiet('0', '23:00-06:00') });
    expect(pendingRows()).toEqual({});
  });

  it('on and off again in a row ends as the last tap says', async () => {
    await show({ floor: FLOOR(null) });
    await choose('floor', 'gap_clean', '1');
    await choose('floor', 'gap_clean', '0');
    expect(pendingRows()).toEqual({ 'floor.gap_clean': '0 (waits)' });
    await answer(0, { code: 'ok' });
    await answer(1, { code: 'ok' });
    expect(sent().map((one) => one.option)).toEqual(['1', '0']);
    expect(pendingRows()).toEqual({});
  });

  it('a blocked row takes no change, and holds back no other one', async () => {
    const cleans = { state: 'cleaning', live: { state: 'cleaning', active: true }, floor: FLOOR('task_running') };
    await show(cleans);
    expect(['gap_clean', 'mop_reach', undefined].map((key) => latest!.settingsBlocked('floor', key))).toEqual([true, false, false]);
    await choose('floor', 'gap_clean', '1');
    expect([sent(), latest!.notices]).toEqual([[], []]);
    await choose('floor', 'mop_reach', '1');
    expect(sent()).toEqual([request('mop_reach', '1', { group: 'floor' })]);
  });

  it('a clean that starts drops what waits of a blocked row, with the notice, and lets the others go', async () => {
    await show({ floor: FLOOR(null) });
    await tap('smart_wash', '600');
    await choose('floor', 'gap_clean', '1');
    await choose('floor', 'mop_reach', '1');
    await again({ state: 'cleaning', live: { state: 'cleaning', active: true }, floor: FLOOR('task_running') });
    await answer(0, { code: 'ok' });
    expect(sent()).toEqual([request('smart_wash', '600'), request('mop_reach', '1', { group: 'floor' })]);
    expect(latest!.notices).toEqual(['The change of "Narrow gaps" was not sent. Try again.']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'gap_clean', 'blocked');
  });

  it('what waits is dropped, with the notice, when the user may not change the settings any more', async () => {
    await show({ floor: FLOOR(null) });
    await choose('floor', 'gap_clean', '1');
    await choose('floor', 'mop_reach', '1');
    await again({ floor: FLOOR('admins_only').map((row) => ({ ...row, blocked: 'admins_only' as const })) });
    await answer(0, { code: 'refused', reason: 'admins_only' });
    expect(sent()).toEqual([request('gap_clean', '1', { group: 'floor' })]);
    expect(latest!.notices).toEqual([
      'Couldn\'t change "Narrow gaps". Only a Home Assistant administrator can change these settings.',
      'The change of "Extending mop" was not sent. Try again.',
    ]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'mop_reach', 'blocked');
  });

  it('the voice assistant turned off, then on before that shows, is told to be of the app only', async () => {
    await show({ robot: [{ key: 'voice_assistant', status: 'ready', value: '1', options: ['0', '1'], time: null, blocked: null }] });
    await choose('robot', 'voice_assistant', '0');
    await choose('robot', 'voice_assistant', '1');
    await answer(0, { code: 'ok' });
    await answer(1, { code: 'refused', reason: 'app_only' });
    expect(sent()).toEqual(['0', '1'].map((option) => request('voice_assistant', option, { group: 'robot' })));
    expect(latest!.notices).toEqual(['Couldn\'t change "Voice assistant". This can be changed only in the Roborock app.']);
  });

  it('photos turned off, then on, are dropped when they turn out to be of the app only', async () => {
    const photos = (value: string, blocked: DeviceSettingRow['blocked']): DeviceSettingRow[] => [
      { key: 'obstacle_photos', status: 'ready', value, options: ['0', '1'], time: null, blocked },
    ];
    await show({ camera: photos('1', null) });
    await choose('camera', 'obstacle_photos', '0');
    await choose('camera', 'obstacle_photos', '1');
    await again({ camera: photos('0', 'app_only') });
    await answer(0, { code: 'ok' });
    expect(sent()).toEqual([request('obstacle_photos', '0', { group: 'camera' })]);
    expect(latest!.notices).toEqual(['The change of "Obstacle photos" was not sent. Try again.']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: dropped (%s)', 'obstacle_photos', 'blocked');
  });

  describe('an option that went off with another one', () => {
    const KEYS = ['obstacle_recognition', 'pet_care', 'obstacle_photos', 'pet_photos'];
    /** The camera with these on, and these off that wait for another one. */
    const camera = (on: string[], blocked: Record<string, DeviceSettingRow['blocked']> = {}): DeviceSettingRow[] =>
      KEYS.map((key) => ({ key, status: 'ready', value: on.includes(key) ? '1' : '0', options: ['0', '1'], time: null, blocked: blocked[key] ?? null }));
    const off = (...keys: string[]) => keys.map((key) => request(key, '0', { group: 'camera' }));

    it('is not sent, and nothing is told, when it was tapped off too', async () => {
      await show({ camera: camera(KEYS) });
      await choose('camera', 'pet_care', '0');
      await choose('camera', 'pet_photos', '0');
      await again({ camera: camera(['obstacle_recognition', 'obstacle_photos'], { pet_photos: 'pet_care_off' }) });
      await answer(0, { code: 'ok' });
      expect(sent()).toEqual(off('pet_care'));
      expect([latest!.notices, pendingRows()]).toEqual([[], {}]);
      expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: control %s: already set', 'pet_photos');
    });

    it('nor are both photos after recognition', async () => {
      await show({ camera: camera(KEYS) });
      for (const key of ['obstacle_recognition', 'obstacle_photos', 'pet_photos']) {
        await choose('camera', key, '0');
      }
      await again({ camera: camera(['pet_care'], { obstacle_photos: 'recognition_off', pet_photos: 'recognition_off' }) });
      await answer(0, { code: 'ok' });
      expect(sent()).toEqual(off('obstacle_recognition'));
      expect([latest!.notices, pendingRows()]).toEqual([[], {}]);
    });

    it('is sent where the vacuum has not taken it along yet', async () => {
      await show({ camera: camera(KEYS) });
      await choose('camera', 'pet_care', '0');
      await choose('camera', 'pet_photos', '0');
      await answer(0, { code: 'ok' });
      expect(sent()).toEqual(off('pet_care', 'pet_photos'));
    });

    it('off, on and off again ends off, also when the first off shows as the on is on its way', async () => {
      const all = camera(KEYS);
      const without = camera(KEYS.filter((key) => key !== 'pet_photos'));
      await show({ camera: all });
      await choose('camera', 'pet_photos', '0');
      await answer(0, { code: 'ok' });
      await choose('camera', 'pet_photos', '1');
      await choose('camera', 'pet_photos', '0');
      await again({ camera: without });
      await answer(1, { code: 'ok' });
      expect(sent().map((one) => one.option)).toEqual(['0', '1', '0']);
    });
  });

  it('a row that is blocked no more sends nothing by itself', async () => {
    await show({ floor: FLOOR('task_running') });
    await choose('floor', 'gap_clean', '1');
    await again({ floor: FLOOR(null) });
    expect(sent()).toEqual([]);
  });

  it.each<[object, string]>([
    [{ code: 'partial', unconfirmed: ['carpet_mode'] }, "The vacuum didn't confirm the change of “On carpets”. Check what is set now."],
    [{ code: 'refused', reason: 'task_running' }, 'Couldn\'t change "On carpets". Available once the clean is over.'],
    [{ code: 'refused', reason: 'map_not_saved' }, 'Couldn\'t change "On carpets". Turn on map saving in the Roborock app first.'],
  ])('%j is told, the row shows what the vacuum has, and a change of its state takes it away', async (given, text) => {
    await show({ carpet: CARPET('vacuum') });
    await choose('carpet', 'carpet_mode', 'avoid');
    await answer(0, given);
    expect(latest!.notices).toEqual([text]);
    expect(pendingRows()).toEqual({});
    expect(sent()).toHaveLength(1);
    await again({ carpet: CARPET('vacuum'), state: 'cleaning', live: { state: 'cleaning', active: true } });
    expect(latest!.notices).toEqual([]);
  });

  it('nothing of it is sent to another vacuum', async () => {
    await show();
    await tap('smart_wash', '600');
    await tap('dry_time', '7200');
    await again({ entityId: 'vacuum.other' });
    expect(sent()).toHaveLength(1);
    expect(pendingRows()).toEqual({});
  });
});
