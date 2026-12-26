// The jobs of the dock (its tray, the vacuum's tank): what a tap sends, how long
// its button waits, the refresh that names the job, its Stop, and what is said.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveDockSettings from '../../../tests/fixtures/websocket/live_dock_settings.json';
import { createTranslator } from '../i18n';
import { fakeConnection, fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import { CONTROL, PENDING_MS, REFRESH, REFRESH_DELAY_MS, useControls, type Controls, type LiveState } from './controls';
import type { StationSwitch } from './facts';
import type { Hass } from './hass';
import type { DeviceSettingRow, DockAction, DockTask } from './types';

const t = createTranslator('en');
const ROWS = liveDockSettings.device_settings.dock.rows as DeviceSettingRow[];
const jobs = (tray: DockAction['blocked'] = null, tank: DockAction['blocked'] = tray): DockAction[] => [
  { key: 'clean_tray', blocked: tray },
  { key: 'drain_tank', blocked: tank },
];
const switches = (...on: string[]): StationSwitch[] =>
  (['empty', 'wash', 'dry'] as const).map((action) => ({ action, entityId: `switch.${action}`, on: on.includes(action) }));
const REST: LiveState = { state: 'charging', active: false };
const WASH: LiveState = { state: 'washing_the_mop', active: false };

interface Props {
  state?: string;
  live?: LiveState;
  epoch?: number;
  entityId?: string;
  actions?: DockAction[];
  task?: DockTask | null;
  station?: StationSwitch[];
}
/** The dock at work, as core shows it once it does a job; `task` while it is known which. */
const working = (task: DockTask | null, more: Props = {}): Props => ({
  live: WASH,
  task,
  actions: jobs('dock_busy'),
  station: switches('wash'),
  ...more,
});

let latest: Controls;
let ws: ReturnType<typeof pendingWS>;
let callService: ReturnType<typeof vi.fn>;
let debug: ReturnType<typeof vi.spyOn>;
let hass: Hass;
let root: HTMLElement;

function Probe({ state = 'docked', live = REST, epoch = 0, entityId = VACUUM, actions = jobs(), task = null, station = switches() }: Props) {
  latest = useControls(hass, entityId, state, live, t, epoch, station, {
    cleaning: null,
    device: { dock: { rows: ROWS, actions: [] } },
    dockActions: actions,
    dockTask: task,
    target: () => ({ action: 'whole_home' }),
  }, []);
  return null;
}
const show = async (props: Props = {}) => {
  root = await mount(<Probe {...props} />);
};
const again = (props: Props = {}) => act(() => render(<Probe {...props} />, root));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const run = (key: DockTask) => act(() => latest.runDockAction(key));
const stop = () => act(() => latest.stop('wash'));
const sent = () => ws.calls.filter((call) => call.message.type === CONTROL).map((call) => call.message);
const refreshes = () => ws.calls.filter((call) => call.message.type === REFRESH).length;
const services = () => callService.mock.calls.map((call) => [call[1], (call[3] as { entity_id: string }).entity_id]);
const answer = (data: unknown, index = 0) =>
  act(async () => {
    ws.calls[index].resolve(data);
    await vi.advanceTimersByTimeAsync(0);
  });
const reject = (code: string) =>
  act(async () => {
    ws.calls[0].reject({ code });
    await vi.advanceTimersByTimeAsync(0);
  });
const request = (action: DockTask) => ({ type: CONTROL, entity_id: VACUUM, action });
/** The buttons: `Stop` for one that runs, `off` for one that waits, `ring` for the one tapped. */
const shown = () =>
  latest.dockActions.map(({ key, running, disabled }) =>
    [running && 'Stop', disabled && 'off', latest.pending.has(running ? 'wash' : key) && 'ring'].filter(Boolean).join(' '),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  ws = pendingWS();
  callService = vi.fn().mockResolvedValue(undefined);
  hass = fakeHass({ callWS: ws.callWS, callService: callService as Hass['callService'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('a job of the dock', () => {
  it('sends nothing on mount, a push or a reconnect', async () => {
    await show();
    await again(working('clean_tray'));
    await again({ epoch: 1 });
    await wait(PENDING_MS * 2);
    expect([ws.calls, services()]).toEqual([[], []]);
  });

  it.each(['clean_tray', 'drain_tank'] as const)('%s is sent once on a tap, and everything that starts something waits', async (key) => {
    await show();
    expect(shown()).toEqual(['', '']);
    await run(key);
    await run(key);
    await run('drain_tank');
    expect(sent()).toEqual([request(key)]);
    expect(shown()).toEqual(key === 'clean_tray' ? ['off ring', 'off'] : ['off', 'off ring']);
    expect([latest.buttons.main!.disabled, latest.station.every((one) => one.disabled), latest.choiceDisabled]).toEqual([true, true, true]);
    await act(() => latest.press('clean'));
    expect([sent().length, services()]).toEqual([1, []]);
    expect(debug.mock.calls.map((call: unknown[]) => call[0])).toContain(`roborock-dashboard-card: control ${key}: sending`);
  });

  it.each(['not_docked', 'dock_busy', 'dirty_tank'] as const)('waits while it is blocked (%s)', async (blocked) => {
    await show({ actions: jobs(null, blocked) });
    expect(shown()).toEqual(['', 'off']);
    await run('drain_tank');
    expect(sent()).toEqual([]);
  });

  it('waits while the other runs, whatever is said of it itself', async () => {
    await show(working('clean_tray', { actions: jobs() }));
    expect(shown()).toEqual(['Stop', 'off']);
    await run('drain_tank');
    await run('clean_tray');
    expect(sent()).toEqual([]);
  });

  it('waits while the vacuum updates or cannot be reached, whatever is still held, and is not sent where it is not there', async () => {
    await show({ live: { state: 'updating', active: false } });
    expect(shown()).toEqual(['off', 'off']);
    await again({ state: 'unavailable' });
    expect(shown()).toEqual(['off', 'off']);
    await run('clean_tray');
    await again({ actions: [] });
    await run('clean_tray');
    // One of a newer integration.
    await again({ actions: [{ key: 'polish' as DockTask, blocked: null }] });
    expect(latest.dockActions).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it('waits while a change of a setting or another call does', async () => {
    await show();
    await act(() => latest.chooseDevice('dock', 'smart_wash', '600'));
    expect(shown()).toEqual(['off', 'off']);
    await run('clean_tray');
    expect(sent().map((one) => one.action)).toEqual(['set_device_setting']);
    await answer({ code: 'ok' });
    expect(shown()).toEqual(['', '']);
    await act(() => latest.press('dry'));
    expect(shown()).toEqual(['off', 'off']);
    await run('clean_tray');
    expect(sent()).toHaveLength(1);
  });

  it('keeps its ring until the dock is known to do it', async () => {
    await show();
    await run('clean_tray');
    // The state comes before the answer, and does not say which job it is.
    await again(working(null));
    expect(shown()).toEqual(['off ring', 'off']);
    await answer({ code: 'ok' });
    expect(shown()).toEqual(['off ring', 'off']);
    await again(working('clean_tray'));
    expect(shown()).toEqual(['Stop', 'off']);
    expect(latest.busy).toBe(false);
  });

  it('keeps its ring until the state after washing where the job is never named', async () => {
    await show();
    await run('clean_tray');
    await answer({ code: 'ok' });
    // Charged to the full is no answer.
    await again({ live: { state: 'charging_complete', active: false } });
    expect(shown()).toEqual(['off ring', 'off']);
    await again(working(null));
    await again();
    expect(shown()).toEqual(['', '']);
    // For good.
    await again(working(null));
    expect(latest.pending.size).toBe(0);
  });

  it('holds the others until the answer, also when the wash is over before it', async () => {
    await show();
    await run('clean_tray');
    await again(working(null));
    await again();
    expect(shown()).toEqual(['off ring', 'off']);
    await answer({ code: 'ok' });
    expect(shown()).toEqual(['', '']);
  });

  it('keeps its ring 10 s after the answer at most', async () => {
    await show();
    await run('clean_tray');
    await wait(PENDING_MS);
    await answer({ code: 'ok' });
    await wait(PENDING_MS - 1);
    expect(shown()).toEqual(['off ring', 'off']);
    await wait(1);
    expect(shown()).toEqual(['', '']);
  });
});

describe('the refresh after a job of the dock', () => {
  it('goes 5 s after the ok though the state is that of a wash already, as it names the job', async () => {
    await show();
    await run('clean_tray');
    await answer({ code: 'ok' });
    await again(working(null));
    await wait(REFRESH_DELAY_MS - 1);
    expect(refreshes()).toBe(0);
    await wait(1);
    expect(refreshes()).toBe(1);
    await wait(PENDING_MS * 2);
    expect(refreshes()).toBe(1);
  });

  it('goes also where the wash was pushed before the answer, and where nothing was', async () => {
    await show();
    await run('clean_tray');
    await again(working(null));
    await answer({ code: 'ok' });
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
    await again();
    await run('drain_tank');
    await answer({ code: 'ok' }, 2);
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(2);
  });

  it('goes also where the wash that began seems over by then', async () => {
    await show();
    await run('clean_tray');
    await answer({ code: 'ok' });
    await again(working(null));
    await again();
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(1);
  });

  it('is not asked once the job is known, whether before the answer or after it', async () => {
    await show();
    await run('clean_tray');
    await answer({ code: 'ok' });
    await again(working('clean_tray'));
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(0);
    await again();
    await run('clean_tray');
    await again(working('clean_tray'));
    await answer({ code: 'ok' }, 1);
    await wait(REFRESH_DELAY_MS);
    expect(refreshes()).toBe(0);
  });

  it.each(['timeout', 'refused', 'failed', 'busy', 'unavailable'])('is not asked after %s', async (code) => {
    await show();
    await run('clean_tray');
    await answer({ code });
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toBe(0);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a reconnect', async () => again({ epoch: 1 })],
    ['a new connection that was handed over ready', async () => {
      hass = { ...hass, connection: fakeConnection().connection };
      await again();
    }],
    ['another vacuum', async () => again({ entityId: 'vacuum.other' })],
    ['the card gone', async () => act(() => render(null, root))],
  ])('is not asked after %s, before the answer or after it', async (_, change) => {
    await show();
    await run('clean_tray');
    await answer({ code: 'ok' });
    await change();
    await wait(REFRESH_DELAY_MS * 2);
    expect(refreshes()).toBe(0);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a reconnect', async () => again({ epoch: 1 })],
    ['a new connection that was handed over ready', async () => {
      hass = { ...hass, connection: fakeConnection().connection };
      await again();
    }],
    ['another vacuum', async () => again({ entityId: 'vacuum.other' })],
  ])('an answer that comes after %s does nothing', async (_, change) => {
    for (const code of ['ok', 'timeout']) {
      const index = ws.calls.length;
      hass = fakeHass({ callWS: ws.callWS });
      await show();
      await run('clean_tray');
      await change();
      expect(shown()).toEqual(['', '']);
      await answer({ code }, index);
      await wait(REFRESH_DELAY_MS * 2);
      expect([refreshes(), latest.notices, shown()]).toEqual([0, [], ['', '']]);
    }
  });
});

describe('the Stop of a job of the dock', () => {
  it('turns core’s switch of the washing off, and waits for its own call only', async () => {
    await show(working('drain_tank'));
    expect([shown(), latest.dockTask]).toEqual([['off', 'Stop'], 'drain_tank']);
    // A full queue does not hold it back.
    await act(() => latest.chooseDevice('dock', 'smart_wash', '600'));
    await act(() => latest.chooseDevice('dock', 'dry_time', '7200'));
    expect(shown()).toEqual(['off', 'Stop']);
    await stop();
    await stop();
    expect(services()).toEqual([['turn_off', 'switch.wash']]);
    expect(shown()).toEqual(['off', 'Stop off ring']);
    expect(sent()).toHaveLength(1);
  });

  it('works where the live data says that something is active', async () => {
    await show(working('clean_tray', { live: { ...WASH, active: true } }));
    expect(latest.station).toEqual([]);
    await stop();
    expect(services()).toEqual([['turn_off', 'switch.wash']]);
  });

  it('sends nothing once the switch is off, while the job still shows', async () => {
    await show(working('clean_tray', { station: switches() }));
    expect(shown()).toEqual(['Stop', 'off']);
    await stop();
    await run('clean_tray');
    expect([services(), sent()]).toEqual([[], []]);
  });

  it('waits where core has no such switch', async () => {
    await show(working('clean_tray', { station: [] }));
    expect(shown()).toEqual(['Stop off', 'off']);
    await stop();
    expect(services()).toEqual([]);
  });

  it('a press within a second after it went was aimed at it', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
    await show(working('clean_tray'));
    await again();
    now.mockReturnValue(5999);
    expect([latest.justStopped('clean_tray'), latest.justStopped('drain_tank')]).toEqual([true, false]);
    now.mockReturnValue(6000);
    expect(latest.justStopped('clean_tray')).toBe(false);
  });
});

describe('the rest of the card while the dock does a job', () => {
  it.each([[false], [true]])('Clean, or Resume (a clean open: %s), and the routines wait', async (open) => {
    await show(working('clean_tray', { live: { ...WASH, open } }));
    expect(latest.buttons.main).toEqual({ kind: open ? 'resume' : 'clean', disabled: true });
    expect(latest.routines).toBe(open ? 'hidden' : 'disabled');
    await act(() => latest.press(open ? 'resume' : 'clean'));
    expect([sent(), services()]).toEqual([[], []]);
  });

  it('the routines wait for a job that waits', async () => {
    await show();
    expect(latest.routines).toBe('enabled');
    await run('clean_tray');
    expect(latest.routines).toBe('disabled');
  });
});

describe('what is said of a job that did not go through', () => {
  const TRAY = "The vacuum didn't confirm. It may have started cleaning the tray anyway.";
  const TANK = "The vacuum didn't confirm. It may have started draining the tank anyway.";
  const BUSY = "The vacuum is busy now. Try again when it's free.";
  const PLAIN = "The command did not work. Try again.";

  it.each<[DockTask, object, string]>([
    ['clean_tray', { code: 'timeout' }, TRAY],
    ['drain_tank', { code: 'timeout' }, TANK],
    ['clean_tray', { code: 'unavailable' }, "The vacuum didn't answer, so nothing was started."],
    ['clean_tray', { code: 'busy' }, BUSY],
    ['clean_tray', { code: 'refused', reason: 'robot_busy' }, BUSY],
    ['clean_tray', { code: 'refused', reason: 'not_docked' }, 'Available when the vacuum is on its dock with no unfinished clean.'],
    ['clean_tray', { code: 'refused', reason: 'dock_busy' }, 'Wait until the dock has finished.'],
    ['drain_tank', { code: 'refused', reason: 'dirty_tank' }, "Check the dock's dirty water tank."],
    ['clean_tray', { code: 'refused', reason: 'not_offered' }, PLAIN],
    ['clean_tray', { code: 'refused' }, PLAIN],
    ['clean_tray', { code: 'failed' }, PLAIN],
    ['clean_tray', { code: 'not_allowed' }, PLAIN],
  ])('%s %j', async (key, data, text) => {
    await show();
    await run(key);
    await answer(data);
    expect(latest.notices).toEqual([text]);
    // Nothing waits, and nothing is sent again.
    expect(shown()).toEqual(['', '']);
    await wait(PENDING_MS * 2);
    expect(ws.calls).toHaveLength(1);
    // The next tap takes it away.
    await run(key);
    expect(latest.notices).toEqual([]);
  });

  it.each([
    ['clean_tray', 'connection_lost', TRAY],
    ['drain_tank', 'connection_lost', TANK],
    ['clean_tray', 'invalid_format', PLAIN],
  ] as const)('%s rejected with %s', async (key, code, text) => {
    await show();
    await run(key);
    await reject(code);
    expect(latest.notices).toEqual([text]);
  });

  it('doubts nothing where the dock is known to do it by then', async () => {
    await show();
    await run('clean_tray');
    await again(working('clean_tray'));
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([]);
  });

  it('doubts nothing where the dock did it and was stopped before the answer', async () => {
    await show();
    await run('clean_tray');
    await again(working('clean_tray'));
    await again();
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([]);
    // Only of that call: the next one, never named, is told.
    await run('clean_tray');
    await answer({ code: 'timeout' }, 1);
    expect(latest.notices).toEqual([TRAY]);
  });

  it('is told where the wash began before the answer and is not named', async () => {
    await show();
    await run('clean_tray');
    await again(working(null));
    await answer({ code: 'timeout' });
    expect(latest.notices).toEqual([TRAY]);
    // Another job says nothing of this one; its own name does.
    await again(working('drain_tank'));
    expect(latest.notices).toEqual([TRAY]);
    await again(working('clean_tray'));
    expect(latest.notices).toEqual([]);
    await again(working(null));
    expect(latest.notices).toEqual([]);
  });
});
