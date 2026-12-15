import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeHass, mount, VACUUM } from '../testing/fake-hass';
import {
  callVacuum,
  mapName,
  controlState,
  PENDING_MS,
  SERVICE_OF,
  useControls,
  type ButtonKind,
  type Controls,
} from './controls';
import type { Hass } from './hass';

const kinds = (state: string, live: string | null = null, active = false) => {
  const { main, dock } = controlState(state, { state: live, active });
  const show = (button: typeof main) => (button ? `${button.kind}${button.disabled ? ' (off)' : ''}` : null);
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
    ['error', 'error', false, [null, null]],
    ['unavailable', null, false, [null, null]],
    ['unknown', null, false, [null, null]],
  ] as const)('%s / %s / active %s gives %j', (state, live, active, expected) => {
    expect(kinds(state, live, active)).toEqual(expected);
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

function Probe({
  hass,
  state,
  live = { state: null, active: false },
}: {
  hass: Hass;
  state: string;
  live?: { state: string | null; active: boolean };
}) {
  latest = useControls(hass, VACUUM, state, live, t);
  return null;
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const press = (kind: ButtonKind) => act(() => latest!.press(kind));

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
    expect(latest!.pending).toBe('clean');
    await press('clean');
    expect(callService).toHaveBeenCalledTimes(1);
    await act(() => render(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} />, target));
    expect(latest!.pending).toBeNull();
  });

  it('is pending 10 s after the call ends if the state does not change', async () => {
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS - 1)));
    expect(latest!.pending).toBe('clean');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(latest!.pending).toBeNull();
  });

  it('does not count the time of a call that has not ended', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(latest!.pending).toBe('clean');
  });

  it('never disables Pause or the dock button of a pending call of another button', async () => {
    callService.mockReturnValue(new Promise(() => {}));
    await mount(<Probe hass={hass} state="cleaning" live={{ state: 'cleaning', active: true }} />);
    await press('end');
    expect(latest!.pending).toBe('end');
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
    expect(latest!.pending).toBe('pause');
    expect(latest!.buttons.main!.disabled).toBe(true);
  });

  it('shows a notice for a call core did not confirm and sends nothing again', async () => {
    callService.mockRejectedValue({ code: 'home_assistant_error', message: 'Error while calling start' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(latest!.notice).toBe("The vacuum didn't confirm starting; it may have done it.");
    expect(latest!.pending).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS * 3)));
    expect(callService).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['pause', 'cleaning', "The vacuum didn't confirm pausing; it may have done it."],
    ['resume', 'paused', "The vacuum didn't confirm starting; it may have done it."],
    ['dock', 'idle', "The vacuum didn't confirm going to the dock; it may have done it."],
    ['end', 'cleaning', "The vacuum didn't confirm going to the dock; it may have done it."],
  ] as const)('names what %s may have done', async (kind, state, notice) => {
    callService.mockRejectedValue({ message: 'Error while calling x' });
    await mount(<Probe hass={hass} state={state} live={{ state, active: true }} />);
    await press(kind);
    await flush();
    expect(latest!.notice).toBe(notice);
  });

  it('gives the reason of any other error', async () => {
    callService.mockRejectedValue({ code: 'service_validation_error', message: 'Entity is unavailable' });
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(latest!.notice).toBe("Couldn't send: Entity is unavailable");
  });

  it('gives a plain notice for an error without a message', async () => {
    callService.mockRejectedValue(undefined);
    await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(latest!.notice).toBe("Couldn't send the command.");
  });

  it('drops the notice when the state changes or the next button is pressed', async () => {
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    const target = await mount(<Probe hass={hass} state="idle" />);
    await press('clean');
    await flush();
    expect(latest!.notice).not.toBeNull();
    await press('dock');
    expect(latest!.notice).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(PENDING_MS)));
    callService.mockRejectedValueOnce({ message: 'Error while calling start' });
    await press('clean');
    await flush();
    expect(latest!.notice).not.toBeNull();
    await act(() => render(<Probe hass={hass} state="docked" />, target));
    expect(latest!.notice).toBeNull();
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
