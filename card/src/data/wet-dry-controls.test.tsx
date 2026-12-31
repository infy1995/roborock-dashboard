import commands from '../../../tests/fixtures/websocket/commands.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeConnection, fakeHass, mount, pendingWS, settle, type PendingCall } from '../testing/fake-hass';
import type { Hass } from './hass';
import { parseWetDry, type WetDryState } from './wet-dry';
import { batteryText, useWetDryControls, wetDryNotice, type WetDryCommands, type WetDryRequest } from './wet-dry-controls';

const DEVICE = commands.wet_dry.requests.wet_dry_control_start.device_id;
const t = createTranslator('en');
const START: WetDryRequest = { action: 'start_self_clean' };
const PROGRAM: WetDryRequest = { action: 'set_program', setting: 'temperature', value: 4, seen: 3 };
const RESET: WetDryRequest = { action: 'reset_part', part: 'brush' };
const SUCTION: WetDryRequest = { action: 'set_cleaning', setting: 'suction', value: 4, seen: 3, mode: 1 };
const WATER: WetDryRequest = { action: 'set_cleaning', setting: 'water', value: 2, seen: null, mode: 1 };
const SOLUTION: WetDryRequest = { action: 'set_setting', setting: 'solution', value: 3, seen: 2 };
const stateOf = (more: object = {}) => parseWetDry({ ...docked, ...more }, 0) as WetDryState;
const PAUSE = { action: 'pause_self_clean', blocked: null, needs: null };
const cleaning = stateOf({ phase: 'self_cleaning', controls: { ...docked.controls, buttons: [PAUSE] } });

const UNCONFIRMED_START = "The vacuum didn't confirm the start. It may have started anyway.";
const UNCONFIRMED = "The vacuum didn't confirm. Check what it is doing.";
const UNCONFIRMED_CHANGE = "The vacuum didn't confirm the change.";
const UNCONFIRMED_RESET = "The vacuum didn't confirm the reset. Check whether the value changed.";
const unconfirmed = (name: string) => `The vacuum didn't confirm the change of "${name}". Check what is set now.`;
const UNKNOWN_NOW = 'It is not known what the vacuum is doing now. Nothing was sent. Try again in a moment.';
const NOT_OFFERED = "This vacuum doesn't support that. Nothing was sent.";

let debug: ReturnType<typeof vi.spyOn>;
let calls: PendingCall[];
let hass: Hass;
let controls: WetDryCommands;
let root: HTMLElement | undefined;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const ws = pendingWS();
  calls = ws.calls;
  hass = fakeHass({ callWS: ws.callWS });
  root = undefined;
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function Probe(props: { hass: Hass; device: string; state: WetDryState | null }) {
  controls = useWetDryControls(props.hass, props.device, props.state);
  return null;
}
async function draw(state: WetDryState | null = stateOf(), device = DEVICE, at = hass) {
  root = await mount(<Probe hass={at} device={device} state={state} />, root);
}
const send = (request: WetDryRequest) => act(() => controls.send(request));
const answer = (reply: unknown) => settle(() => calls.at(-1)!.resolve(reply));
const actions = () => controls.buttons.map(({ action }) => action);

describe('what an answer says', () => {
  const say = (request: WetDryRequest, reply: object) => wetDryNotice(request, { reason: null, needs: null, ...reply } as never, t);

  it.each<[string, WetDryRequest, string]>([
    ['a start', START, UNCONFIRMED_START],
    ['the start of a drying', { action: 'start_drying' }, UNCONFIRMED_START],
    ['a pause', { action: 'pause_self_clean' }, UNCONFIRMED],
    ['a resume', { action: 'resume_self_clean' }, UNCONFIRMED],
    ['a stop', { action: 'stop_self_clean' }, UNCONFIRMED],
    ['the stop of a drying', { action: 'stop_drying' }, UNCONFIRMED],
    ['a change of the program', PROGRAM, UNCONFIRMED_CHANGE],
    ['a reset', RESET, UNCONFIRMED_RESET],
    ['a change of the suction', SUCTION, unconfirmed('Suction')],
    ['a change of the water', WATER, unconfirmed('Water')],
    ['a change of a setting', SOLUTION, unconfirmed('Cleaning solution')],
    ['a change of the volume', { action: 'set_setting', setting: 'volume', value: 40, seen: null }, unconfirmed('Volume')],
  ])('names what silence after %s may mean, also on a lost connection or a word it does not know', (_, request, text) => {
    expect(say(request, { code: 'timeout' })).toBe(text);
    expect(say(request, { code: 'rejected', reason: 'connection_lost' })).toBe(text);
    expect(say(request, { code: 'later' })).toBe(text);
  });

  it.each([
    [{ code: 'ok' }, null],
    [{ code: 'busy' }, 'The last command is still running. Try again in a moment.'],
    [{ code: 'unavailable' }, UNKNOWN_NOW],
    [{ code: 'refused', reason: 'admins_only' }, 'Only an administrator can change the dock program.'],
    [{ code: 'refused', reason: 'state_changed' }, "The vacuum's state has changed. Nothing was sent."],
    [{ code: 'refused', reason: 'battery', needs: 15 }, 'Battery too low: self-clean needs at least 15%.'],
    [{ code: 'refused', reason: 'battery_vacuum' }, 'Battery too low. Wait until it has charged.'],
    [{ code: 'refused', reason: 'battery_unknown' }, 'It is not known yet whether the battery is charged enough.'],
    [{ code: 'refused', reason: 'not_offered' }, NOT_OFFERED],
    [{ code: 'refused', reason: 'settings_changed' }, 'The dock program has changed. Check it and choose again.'],
    [{ code: 'refused', reason: 'next_time_only' }, "This can't be changed during a self-clean."],
    [{ code: 'refused', reason: 'newer' }, 'The command did not work. Try again.'],
    [{ code: 'rejected', reason: 'unknown_command' }, UNKNOWN_NOW],
    [{ code: 'rejected', reason: 'not_found' }, UNKNOWN_NOW],
    [{ code: 'rejected', reason: 'not_wet_dry' }, NOT_OFFERED],
    [{ code: 'rejected', reason: 'invalid_format' }, NOT_OFFERED],
  ])('has the text of %o', (reply, text) => {
    expect(say(START, reply)).toBe(text);
  });

  it('has a text for every answer of the integration', () => {
    for (const request of [START, PROGRAM, RESET, SUCTION, SOLUTION]) {
      const texts = commands.wet_dry.answers.wet_dry_control.map((reply) => say(request, reply));
      expect(texts.filter((text) => text === null)).toHaveLength(1);
      expect(texts).not.toContain('The command did not work. Try again.');
    }
  });

  it.each([SUCTION, SOLUTION])('speaks of the setting, not of the dock program, after %o', (request) => {
    const refused = (reason: string) => say(request, { code: 'refused', reason });
    expect(refused('settings_changed')).toBe('This setting has changed. Check it and choose again.');
    expect(refused('not_known')).toBe('The vacuum has to be asked for its current settings first. Nothing was changed, try again in a moment.');
    expect(refused('admins_only')).toBe('Only a Home Assistant administrator can change these settings.');
    expect([refused('state_changed'), refused('not_offered')]).toEqual([say(START, { code: 'refused', reason: 'state_changed' }), NOT_OFFERED]);
  });

  it('names the level that each start needs, and none that is not told', () => {
    expect(batteryText('start_drying', 'battery', 10, t)).toBe('Battery too low: drying needs at least 10%.');
    expect(batteryText('start_drying', 'battery', null, t)).toBe('Battery too low. Wait until it has charged.');
    expect(batteryText('start_self_clean', 'battery', 15, createTranslator('pl'))).toBe('Za mało baterii: samoczyszczenie wymaga co najmniej 15%.');
  });
});

describe('a request', () => {
  it('goes once, alone, and says nothing once it is done', async () => {
    await draw();
    expect([controls.pending, controls.notice, actions()]).toEqual([null, null, ['start_self_clean', 'start_drying']]);
    await act(() => {
      controls.send(START);
      controls.send(START);
    });
    await send({ action: 'start_drying' });
    expect(calls.map(({ message }) => message)).toEqual([commands.wet_dry.requests.wet_dry_control_start]);
    expect(controls.pending).toEqual(START);
    await answer({ code: 'ok' });
    expect([controls.pending, controls.notice]).toEqual([null, null]);
    expect(calls).toHaveLength(1);
  });

  it('keeps the buttons of the tap until the answer', async () => {
    await draw();
    await send(START);
    await draw(cleaning);
    expect(actions()).toEqual(['start_self_clean', 'start_drying']);
    await answer({ code: 'ok' });
    expect(actions()).toEqual(['pause_self_clean']);
  });

  it.each<[WetDryRequest, string, string]>([
    [START, 'dock', UNCONFIRMED_START],
    [PROGRAM, 'program', UNCONFIRMED_CHANGE],
    [RESET, 'brush', UNCONFIRMED_RESET],
    [WATER, 'cleaning', unconfirmed('Water')],
    [SOLUTION, 'settings', unconfirmed('Cleaning solution')],
  ])('says what came of %o at its place, until the next one', async (request, at, text) => {
    await draw();
    await send(request);
    await answer({ code: 'timeout' });
    const setting = at === 'cleaning' || at === 'settings' ? (request as { setting: string }).setting : undefined;
    expect([controls.pending, controls.notice]).toEqual([null, { at, setting, text, id: 1 }]);
    await send(START);
    expect(controls.notice).toBeNull();
  });

  it('is not confirmed after a rejection, or an answer that is none', async () => {
    await draw();
    await send(START);
    await settle(() => calls[0].reject({ error: { code: 3 } }));
    expect(controls.notice?.text).toBe(UNCONFIRMED_START);
    await send(START);
    await answer(null);
    expect(controls.notice?.text).toBe(UNCONFIRMED_START);
  });

  it('does not go while Home Assistant is not connected, nor after it is back', async () => {
    await draw(stateOf(), DEVICE, { ...hass, connected: false });
    await send(START);
    expect(controls.notice).toEqual({ at: 'dock', text: UNKNOWN_NOW, id: 1 });
    expect(controls.pending).toBeNull();
    await draw(stateOf(), DEVICE, { ...hass, connected: true });
    expect(calls).toEqual([]);
  });

  it('is logged by its action and its answer alone', async () => {
    await draw();
    await send(PROGRAM);
    await send(START);
    await answer({ code: 'refused', reason: 'battery', needs: 15 });
    const LINE = 'roborock-dashboard-card: wet-dry control %s: %s';
    expect(debug.mock.calls).toEqual([
      [LINE, 'set_program', 'sent'],
      [LINE, 'start_self_clean', 'not sent, another one is on its way'],
      [LINE, 'set_program', 'refused (battery)'],
    ]);
  });

  it.each<[WetDryRequest, string]>([
    [SUCTION, 'set_cleaning suction'],
    [SOLUTION, 'set_setting solution'],
  ])('is logged with the name of the setting and no value: %o', async (request, name) => {
    await draw();
    await send(request);
    await send(request);
    await answer({ code: 'refused', reason: 'not_known' });
    const LINE = 'roborock-dashboard-card: wet-dry control %s: %s';
    expect(debug.mock.calls).toEqual([
      [LINE, name, 'sent'],
      [LINE, name, 'not sent, another one is on its way'],
      [LINE, name, 'refused (not_known)'],
    ]);
    expect(calls).toHaveLength(1);
  });
});

describe('the notice goes', () => {
  const after = async (request: WetDryRequest) => {
    await draw();
    await send(request);
    await answer({ code: 'timeout' });
    expect(controls.notice).not.toBeNull();
  };

  it('as the vacuum does something else, and does not come back', async () => {
    await after(START);
    await draw(stateOf({ battery: { level: 50, at: 1 } }));
    await draw(null);
    await draw();
    expect(controls.notice).not.toBeNull();
    await draw(cleaning);
    expect(controls.notice).toBeNull();
    await draw();
    expect(controls.notice).toBeNull();
  });

  it('of the program as that changes, not with a part', async () => {
    await after(PROGRAM);
    await draw(stateOf({ parts: [] }));
    expect(controls.notice).not.toBeNull();
    await draw(stateOf({ program: { ...docked.program, temperature: 4 } }));
    expect(controls.notice).toBeNull();
  });

  it('of a part as its hours change, not those of another', async () => {
    const [filter, brush] = docked.parts;
    await after(RESET);
    await draw(stateOf({ parts: [{ ...filter, left_hours: 1 }, brush] }));
    expect(controls.notice).not.toBeNull();
    await draw(stateOf({ parts: [filter, { ...brush, left_hours: 7 }] }));
    expect(controls.notice).toBeNull();
  });

  const { cleaning: held, settings } = docked.controls;
  const cleaningOf = (more: object) => stateOf({ controls: { ...docked.controls, cleaning: { ...held, ...more } } });
  it.each<[string, () => WetDryState]>([
    ['what the vacuum does', () => stateOf({ phase: 'off_dock' })],
    ['the mode', () => cleaningOf({ mode: 3 })],
    ['a mode without a choice', () => stateOf({ controls: { ...docked.controls, cleaning: null } })],
    // The late confirmation.
    ['the suction', () => cleaningOf({ suction: { ...held.suction, value: 4 } })],
    ['the water', () => cleaningOf({ water: { ...held.water, value: 2 } })],
  ])('of the suction with a change of %s, not with a setting', async (_, next) => {
    await after(SUCTION);
    await draw(stateOf({ controls: { ...docked.controls, cleaning: { ...held, editable: [] }, settings: null } }));
    expect(controls.notice).not.toBeNull();
    await draw(next());
    expect(controls.notice).toBeNull();
    await draw();
    expect(controls.notice).toBeNull();
  });

  it('of a setting with a change of its own value, not with the phase or another row', async () => {
    const withValue = (key: string, value: number) => ({
      controls: { ...docked.controls, settings: { ...settings, rows: settings.rows.map((row) => (row.key === key ? { ...row, value } : row)) } },
    });
    await after(SOLUTION);
    await draw(stateOf({ phase: 'off_dock', ...withValue('volume', 10) }));
    expect(controls.notice).not.toBeNull();
    await draw(stateOf(withValue('solution', 3)));
    expect(controls.notice).toBeNull();
  });

  const later = (more: object = {}) => stateOf({ last_seen: docked.last_seen + 60, ...more });
  const buttons = (action: string, blocked: string | null) => ({ controls: { ...docked.controls, buttons: [{ action, blocked, needs: 15 }] } });
  const answered = async (request: WetDryRequest, reply: object, state = stateOf()) => {
    await draw(state);
    await send(request);
    await answer(reply);
    expect(controls.notice).not.toBeNull();
  };

  it.each([
    [START, { code: 'unavailable' }],
    [PROGRAM, { code: 'unavailable' }],
    [RESET, { code: 'unavailable' }],
  ])('that it is not known what the vacuum does (%j), once that is known', async (request, reply) => {
    await answered(request, reply, stateOf({ fresh: false }));
    await draw(later({ fresh: false }));
    expect(controls.notice).not.toBeNull();
    await draw(stateOf());
    expect(controls.notice).toBeNull();
    await draw(stateOf({ fresh: false }));
    expect(controls.notice).toBeNull();
  });

  it('of a state that the card held for known, with the next message of the vacuum', async () => {
    await answered(START, { code: 'unavailable' });
    await draw(stateOf({ battery: { level: 50, at: 1 } }));
    expect(controls.notice).not.toBeNull();
    await draw(later());
    expect(controls.notice).toBeNull();
  });

  it('of an integration that was not there, once it tells the state again', async () => {
    await draw();
    await send(START);
    await draw(null);
    await settle(() => calls.at(-1)!.reject({ code: 'not_found', message: 'x' }));
    expect(controls.notice?.text).toBe(UNKNOWN_NOW);
    await draw(later());
    expect(controls.notice).toBeNull();
  });

  it('of a lost connection, once Home Assistant is connected and tells of the vacuum', async () => {
    const off = { ...hass, connected: false };
    await draw(stateOf(), DEVICE, off);
    await send(START);
    await draw(later(), DEVICE, off);
    expect(controls.notice).not.toBeNull();
    await draw(later());
    expect(controls.notice).toBeNull();
  });

  it.each(['battery', 'battery_vacuum', 'battery_unknown'])('of the battery (%s), once that button does not wait for it', async (reason) => {
    await answered(START, { code: 'refused', reason, needs: 15 }, stateOf(buttons('start_self_clean', reason)));
    await draw(later(buttons('start_self_clean', reason)));
    expect(controls.notice).not.toBeNull();
    // Another button says nothing of this one.
    await draw(later(buttons('start_drying', null)));
    expect(controls.notice).not.toBeNull();
    await draw(later(buttons('start_self_clean', null)));
    expect(controls.notice).toBeNull();
  });

  it('of the battery, though the card did not know of it, with the next message of the vacuum', async () => {
    await answered(START, { code: 'refused', reason: 'battery', needs: 15 });
    await draw(stateOf());
    expect(controls.notice).not.toBeNull();
    await draw(later());
    expect(controls.notice).toBeNull();
  });

  it.each([SUCTION, SOLUTION])('that something was not known, with a message of the vacuum once there was time to read it: %o', async (request) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      await answered(request, { code: 'refused', reason: 'not_known' });
      // The vacuum may answer the query at once.
      clock.mockReturnValue(1_009_999);
      await draw(later());
      expect(controls.notice).not.toBeNull();
      // Time alone tells nothing.
      clock.mockReturnValue(1_010_000);
      await draw(stateOf());
      expect(controls.notice).not.toBeNull();
      await draw(later());
      expect(controls.notice).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it.each([{ code: 'timeout' }, { code: 'busy' }, { code: 'refused', reason: 'state_changed' }])('not of %j with a message alone', async (reply) => {
    await answered(START, reply);
    await draw(later());
    expect(controls.notice).not.toBeNull();
  });

  it('not with a change that came before the answer', async () => {
    await draw();
    await send(START);
    await draw(stateOf({ phase: 'off_dock' }));
    await answer({ code: 'refused', reason: 'state_changed' });
    expect(controls.notice?.text).toBe("The vacuum's state has changed. Nothing was sent.");
  });
});

describe('a setting that never went out', () => {
  const VOLUME = { action: 'set_setting', setting: 'volume', value: 30, seen: 50 } as const;
  const NOT_SENT = 'This change was not sent, as another one was on its way. Choose it again.';
  const settingsOf = (values: Record<string, number>) => {
    const { settings } = docked.controls;
    return { ...docked.controls, settings: { ...settings, rows: settings.rows.map((row) => ({ ...row, value: values[row.key] ?? row.value })) } };
  };
  const without = () => ({ ...hass, connected: false });

  it('while another request waits says so at the settings, and leaves that one as it is', async () => {
    await draw();
    await send(SOLUTION);
    await send(VOLUME);
    expect(controls.unsent).toMatchObject({ id: 2, request: VOLUME, why: 'busy' });
    expect(controls.notice).toEqual({ at: 'settings', setting: 'volume', text: NOT_SENT, id: 2 });
    expect([controls.pending, calls.length]).toEqual([SOLUTION, 1]);
    // The same once more is another one.
    await send(VOLUME);
    expect(controls.unsent!.id).toBe(3);
    await answer({ code: 'timeout' });
    expect([controls.unsent, controls.pending, calls.length]).toEqual([null, null, 1]);
    expect(controls.notice).toMatchObject({ setting: 'solution', text: unconfirmed('Cleaning solution') });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: wet-dry control %s: %s', 'set_setting volume', 'not sent, another one is on its way');
  });

  it('still says so once the other request is done, until its own value changes', async () => {
    await draw();
    await send(SOLUTION);
    await send(VOLUME);
    const said = controls.notice;
    await draw(stateOf({ controls: settingsOf({ solution: 3 }) }));
    await answer({ code: 'ok' });
    expect([controls.pending, controls.notice]).toEqual([null, said]);
    expect(said?.text).toBe(NOT_SENT);
    await draw(stateOf({ controls: settingsOf({ solution: 3, volume: 40 }) }));
    expect([controls.unsent, controls.notice, calls.length]).toEqual([null, null, 1]);
  });

  it('is forgotten with the next request, also once the other one is done', async () => {
    await draw();
    await send(SOLUTION);
    await send(VOLUME);
    await answer({ code: 'ok' });
    await send(VOLUME);
    expect([controls.unsent, controls.notice, controls.pending]).toEqual([null, null, VOLUME]);
    await answer({ code: 'ok' });
    expect([controls.notice, calls.length]).toEqual([null, 2]);
  });

  it.each([START, PROGRAM, SUCTION, RESET])('is told of a setting alone, not of %o', async (request) => {
    await draw();
    await send(SOLUTION);
    await send(request);
    expect([controls.unsent, controls.notice]).toEqual([null, null]);
  });

  it('without a connection takes the place of what was said before, and goes for good with the connection back', async () => {
    await draw();
    await send(SOLUTION);
    await answer({ code: 'timeout' });
    await draw(stateOf(), DEVICE, without());
    await send(VOLUME);
    expect(controls.unsent).toMatchObject({ request: VOLUME, why: 'unavailable' });
    expect(controls.notice).toMatchObject({ at: 'settings', setting: 'volume', text: UNKNOWN_NOW });
    await draw();
    expect([controls.unsent, controls.notice]).toEqual([null, null]);
    await draw(stateOf(), DEVICE, without());
    expect([controls.unsent, controls.notice, calls.length]).toEqual([null, null, 1]);
  });

  it('goes with the next request', async () => {
    await draw(stateOf(), DEVICE, without());
    await send(VOLUME);
    await send(START);
    expect([controls.unsent, controls.notice?.at]).toEqual([null, 'dock']);
    await send(VOLUME);
    // The vacuum has not told its state of now: the connection alone does not end it.
    await draw(stateOf({ fresh: false }));
    expect(controls.unsent).not.toBeNull();
    await send(START);
    expect([controls.unsent, controls.notice, controls.pending]).toEqual([null, null, START]);
  });

  it('goes as its value changes, not another one', async () => {
    await draw();
    await send(SOLUTION);
    await send(VOLUME);
    await draw(stateOf({ controls: settingsOf({ solution: 3 }) }));
    expect(controls.unsent).not.toBeNull();
    await draw(stateOf({ controls: settingsOf({ solution: 3, volume: 40 }) }));
    expect([controls.unsent, controls.notice]).toEqual([null, null]);
    await draw(stateOf({ controls: settingsOf({ solution: 3 }) }));
    expect(controls.unsent).toBeNull();
  });

  it.each<[string, () => [string, Hass]]>([
    ['vacuum', () => ['other', hass]],
    ['connection', () => [DEVICE, { ...hass, connection: fakeConnection().connection }]],
  ])('goes with another %s, also for the way back', async (_, other) => {
    await draw();
    await send(SOLUTION);
    await send(VOLUME);
    await draw(stateOf(), ...other());
    expect([controls.unsent, controls.notice]).toEqual([null, null]);
    await draw();
    expect([controls.unsent, controls.notice]).toEqual([null, null]);
  });
});

describe('another vacuum', () => {
  it('has neither the request nor the notice of the one before', async () => {
    await draw();
    await send(START);
    await draw(cleaning, 'other');
    expect([controls.pending, actions()]).toEqual([null, ['pause_self_clean']]);
    await send({ action: 'pause_self_clean' });
    expect(calls.map(({ message }) => message.device_id)).toEqual([DEVICE, 'other']);
    // The late answer of the first says nothing here.
    await settle(() => calls[0].resolve({ code: 'timeout' }));
    expect([controls.pending, controls.notice]).toEqual([{ action: 'pause_self_clean' }, null]);
    await answer({ code: 'timeout' });
    expect(controls.notice?.text).toBe(UNCONFIRMED);
    await draw(stateOf(), DEVICE);
    expect(controls.notice).toBeNull();
  });

  it.each([SUCTION, SOLUTION])('has nothing to say of %o after a reconnect, nor sends it again', async (request) => {
    await draw();
    await send(request);
    await draw(stateOf(), DEVICE, { ...hass, connection: fakeConnection().connection });
    expect(controls.pending).toBeNull();
    await answer({ code: 'timeout' });
    expect([controls.notice, calls.length]).toEqual([null, 1]);
  });

  it('nor has another connection of the same one', async () => {
    await draw();
    await send(START);
    await draw(stateOf(), DEVICE, { ...hass, connection: fakeConnection().connection });
    expect(controls.pending).toBeNull();
    await send(START);
    expect(calls).toHaveLength(2);
  });

  it.each<[string, string, boolean]>([
    ['another vacuum', 'other', false],
    ['another connection', DEVICE, true],
  ])('leaves nothing to say once the card is back from %s', async (_, device, reconnects) => {
    const away = reconnects ? { ...hass, connection: fakeConnection().connection } : hass;
    const leaveAndReturn = async () => {
      await draw(stateOf(), device, away);
      await draw();
    };
    await draw();
    await send(START);
    await answer({ code: 'timeout' });
    expect(controls.notice).not.toBeNull();
    await leaveAndReturn();
    expect(controls.notice).toBeNull();
    // Nor does an answer that comes only then.
    await send(START);
    await leaveAndReturn();
    expect(controls.pending).toBeNull();
    await answer({ code: 'timeout' });
    expect([controls.pending, controls.notice]).toEqual([null, null]);
  });
});

it('has no buttons without a state, or from a vacuum without any', async () => {
  await draw(null);
  expect(controls.buttons).toEqual([]);
  await draw(stateOf({ controls: null }));
  expect(controls.buttons).toEqual([]);
});
