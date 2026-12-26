import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, VACUUM } from '../testing/fake-hass';
import type { ControlAnswer, ControlRejected } from './controls';
import type { Hass, HassEntity } from './hass';
import {
  choosable,
  gentleSuction,
  modeState,
  readsMode,
  rememberLast,
  rowValue,
  settingCall,
  settingNotice,
  settingRows,
  settingsSummary,
  settingValue,
  useCleaningRead,
  valueText,
  type CleaningView,
} from './settings';
import { rowKey } from './setting-queue';
import type { CleaningPayload, LivePayload } from './types';

const t = createTranslator('en');
const pl = createTranslator('pl');
const WATER = Array.from({ length: 30 }, (_, index) => 221 + index);
const MODES = ['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum', 'custom'];

/** A vacuum like the Saros in Vac & Mop, as the integration sends it. */
function saros(more: Partial<CleaningPayload> = {}): CleaningPayload {
  return {
    mode: 'vac_and_mop',
    modes: MODES,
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
  };
}

const row = (cleaning: CleaningPayload, key: string, change: object) => ({
  ...cleaning,
  settings: cleaning.settings.map((one) => (one.key === key ? { ...one, ...change } : one)),
});

describe('settingRows', () => {
  it('rows follow the payload, Passes and route in one row', () => {
    const view = settingRows(saros(), t);
    expect(view.rows.map((one) => [one.id, one.label, one.value])).toEqual([
      ['mode', 'Mode', 'Vac & Mop'],
      ['fan', 'Suction', 'Max'],
      ['water', 'Water', 'Low, 5'],
      ['passes_route', 'Passes and route', '×1, standard'],
    ]);
    const [passes, route] = view.rows[3].groups;
    expect([passes.label, passes.pressed, route.label, route.pressed]).toEqual(['Passes', '1', 'Route', '300']);
    expect(route.options.map((one) => one.text)).toEqual(['Fast', 'Standard']);
    expect(view.rows[2].groups[0].slider).toBe(true);
    expect(view.rows[1].groups[0].slider).toBe(false);
    expect(view.rows[0].groups[0].options.map((one) => one.text)).toEqual([
      'SmartPlan',
      'Vac followed by Mop',
      'Vac & Mop',
      'Mop',
      'Vacuum',
      'Customize',
    ]);
    expect([view.line, view.mode, view.editable]).toEqual([null, 'known', true]);
  });

  it('a row of the route or of the passes alone is named after it', () => {
    const noPasses = { ...saros(), settings: saros().settings.filter((one) => one.key !== 'passes') };
    expect(settingRows(noPasses, t).rows[3]).toMatchObject({ label: 'Route', value: 'Standard' });
    const noRoute = { ...saros(), settings: saros().settings.filter((one) => one.key !== 'route') };
    expect(settingRows(noRoute, t).rows[3]).toMatchObject({ label: 'Passes', value: '×1' });
    expect(settingRows(noRoute, t).rows[3].groups[0].label).toBeNull();
  });

  it.each([
    ['smart_mode', 'SmartPlan sets suction, water, passes and route itself.'],
    ['custom', 'Customize sets suction, water, passes and route itself.'],
  ])('SmartPlan and Customize show no rows and the line (%s)', (mode, line) => {
    const view = settingRows(saros({ mode }), t);
    expect(view.rows.map((one) => one.id)).toEqual(['mode']);
    expect(view.line).toBe(line);
    expect(settingValue(saros({ mode }), 'fan')).toBeUndefined();
  });

  it('the unknown mode on a vac then mop robot is a dash with Mode and empty-option rows waiting', () => {
    const unknown = commands.answers.read_cleaning.example_mode_unknown.cleaning as CleaningPayload;
    const view = settingRows(unknown, t);
    expect(view.mode).toBe('unknown');
    expect(view.rows.map((one) => [one.id, one.value, one.waiting])).toEqual([
      ['mode', '–', true],
      ['fan', 'Max', false],
      ['water', 'Low, 5', false],
      ['passes_route', '×1, standard', false],
    ]);
    expect(view.rows[3].groups.map((one) => one.waiting)).toEqual([true, false]);
    expect(view.line).toBe("The vacuum hasn't told the mode yet.");
    expect(choosable(unknown, 'mode', 'vacuum')).toBe(false);
    expect(choosable(unknown, 'passes', '1')).toBe(false);
    expect(choosable(unknown, 'route', '304')).toBe(true);
  });

  it('mode null without vac then mop is a dash, Mode enabled', () => {
    const cleaning = saros({ mode: null, modes: ['vac_and_mop', 'vacuum'] });
    const view = settingRows(cleaning, t);
    expect(view.mode).toBe('none');
    expect(view.rows[0]).toMatchObject({ value: '–', waiting: false });
    expect(view.rows[0].groups[0].pressed).toBeNull();
    expect(view.rows[0].groups[0].reported).toBe(false);
    expect(view.line).toBeNull();
    expect(choosable(cleaning, 'mode', 'vacuum')).toBe(true);
  });

  it('passes the robot does not keep are hidden', () => {
    const cleaning = saros({ passes_stored: false });
    expect(settingRows(cleaning, t).rows[3]).toMatchObject({ label: 'Route', value: 'Standard' });
    expect(settingValue(cleaning, 'passes')).toBeUndefined();
    expect(choosable(cleaning, 'passes', '2')).toBe(false);
  });

  it('current not in options presses nothing and names the value', () => {
    const view = settingRows(row(row(saros(), 'fan', { current: 108 }), 'water', { current: 201 }), t);
    expect(view.rows[1].value).toBe('MAX+');
    expect(view.rows[1].groups[0].pressed).toBeNull();
    expect(view.rows[2].value).toBe('Mild');
    expect(view.rows[2].groups[0]).toMatchObject({ pressed: null, reported: true, valueText: 'Mild', slider: true });
  });

  it('current null is a dash', () => {
    const view = settingRows(row(saros(), 'fan', { current: null }), t);
    expect(view.rows[1].value).toBe('–');
    expect(view.rows[1].groups[0].pressed).toBeNull();
    expect(view.rows[1].groups[0].reported).toBe(false);
    expect(settingRows(row(saros(), 'route', { current: null }), t).rows[3].value).toBe('×1, –');
  });

  it('a mode not in modes is named, nothing pressed', () => {
    const view = settingRows(saros({ mode: 'deep_clean' }), t);
    expect(view.rows[0].value).toBe('Deep clean');
    expect(view.rows[0].groups[0].pressed).toBeNull();
    expect(view.rows[0].groups[0].reported).toBe(true);
    expect(choosable(saros({ mode: 'deep_clean' }), 'mode', 'deep_clean')).toBe(false);
  });

  it('cleaning null or missing gives no rows', () => {
    expect(settingValue(null, 'fan')).toBeUndefined();
    expect(settingValue(undefined, 'mode')).toBeUndefined();
    expect(readsMode(null)).toBe(false);
  });

  it('one option is one chip, pressed; a water list that is not the slider is chips', () => {
    const view = settingRows(row(row(saros(), 'fan', { options: [104] }), 'water', { current: 202, options: [201, 202, 203] }), t);
    expect(view.rows[1].groups[0].options).toEqual([{ value: '104', text: 'Max' }]);
    expect(view.rows[1].groups[0].pressed).toBe('104');
    expect(view.rows[2].groups[0].slider).toBe(false);
    expect(view.rows[2].value).toBe('Standard');
  });

  it('a read-only vacuum offers nothing', () => {
    const cleaning = saros({ editable: false });
    expect(settingRows(cleaning, t).editable).toBe(false);
    expect(choosable(cleaning, 'fan', '101')).toBe(false);
  });
});

describe('modeState', () => {
  it.each([
    [saros(), 'known'],
    [saros({ mode: null }), 'unknown'],
    [saros({ mode: null, modes: ['vacuum'] }), 'none'],
  ] as const)('%#: %s', (cleaning, state) => {
    expect(modeState(cleaning)).toBe(state);
  });
});

describe('suction code 105', () => {
  // A vacuum without the mode Mop: 105 is its gentlest suction.
  const gentle = (more: Partial<CleaningPayload> = {}) =>
    row(saros({ modes: MODES.filter((mode) => mode !== 'mop'), ...more }), 'fan', { current: 105, options: [105, 101, 102] });
  const mopping = row(saros(), 'fan', { current: 105, options: [105, 101, 102] });
  const fan = (cleaning: CleaningPayload, translate = t) => settingRows(cleaning, translate).rows[1];

  it('is gentle in the row and its options on a vacuum without the mode Mop', () => {
    expect(fan(gentle()).value).toBe('Gentle');
    expect(fan(gentle()).groups[0].options.map(({ text }) => text)).toEqual(['Gentle', 'Quiet', 'Balanced']);
    expect(fan(gentle(), pl).value).toBe('Delikatne');
    expect(fan(gentle({ modes: [] })).value).toBe('Gentle');
  });

  it('is off on a vacuum with the mode Mop', () => {
    expect(fan(mopping).value).toBe('Off (mop only)');
    expect(fan(mopping).groups[0].options[0].text).toBe('Off (mop only)');
  });

  it('is named the same while its change waits', () => {
    const waits = new Map([[rowKey({ group: 'cleaning', key: 'fan' }), { option: '105' }]]);
    const before = (cleaning: CleaningPayload) => fan(row(cleaning, 'fan', { current: 101 }));
    expect(rowValue(before(gentle()), waits, t, true)).toBe('Gentle');
    expect(rowValue(before(mopping), waits, t, false)).toBe('Off (mop only)');
  });

  it('is named the same in the summary', () => {
    expect(settingsSummary(gentle(), t)).toBe('Vac & Mop, suction: gentle, water: 5, ×1');
    expect(settingsSummary(mopping, t)).toBe('Vac & Mop, suction: off (mop only), water: 5, ×1');
  });

  it('is told apart only by the settings of the payload', () => {
    expect(gentleSuction(gentle())).toBe(true);
    expect(gentleSuction(mopping)).toBe(false);
    expect(gentleSuction(null)).toBe(false);
    expect(gentleSuction(undefined)).toBe(false);
  });
});

describe('valueText', () => {
  it.each([
    ['mode', 'vac_then_mop', 'Vac followed by Mop'],
    ['mode', 'smart_mode', 'SmartPlan'],
    ['mode', 'custom', 'Customize'],
    ['mode', 'vacuum', 'Vacuum'],
    ['mode', 'mop', 'Mop'],
    ['mode', 'vac_and_mop', 'Vac & Mop'],
    ['fan', 101, 'Quiet'],
    ['fan', 102, 'Balanced'],
    ['fan', 103, 'Turbo'],
    ['fan', 104, 'Max'],
    ['fan', 105, 'Off (mop only)'],
    ['fan', 108, 'MAX+'],
    ['fan', 110, 'Smart'],
    ['water', 200, 'Off'],
    ['water', 202, 'Standard'],
    ['water', 221, 'Slight, 1'],
    ['water', 225, 'Low, 5'],
    ['water', 235, 'Medium, 15'],
    ['water', 250, 'Extreme, 30'],
    ['route', 300, 'Standard'],
    ['route', 301, 'Deep'],
    ['route', 303, 'Deep+'],
    ['route', 304, 'Fast'],
    ['passes', 1, '×1'],
    ['passes', 3, '×3'],
    // A code the card has no word for: its number.
    ['fan', 199, '199'],
    ['water', 260, '260'],
    ['route', 399, '399'],
    ['fan', null, '–'],
  ] as const)('codes are named as the app names them: %s %s is %s', (key, code, text) => {
    expect(valueText(key, code, t)).toBe(text);
  });

  it('names the values in Polish', () => {
    expect(valueText('water', 225, pl)).toBe('Mało, 5');
    expect(valueText('passes', 2, pl)).toBe('×2');
  });
});

describe('the last values and the call', () => {
  it('last keeps the current values of a regular mode only', () => {
    expect(rememberLast({}, saros())).toEqual({ fan: 104, water: 225, route: 300 });
    // SmartPlan, Customize, an unknown mode and nothing keep what was kept.
    const kept = { fan: 102 };
    expect(rememberLast(kept, saros({ mode: 'smart_mode' }))).toBe(kept);
    expect(rememberLast(kept, saros({ mode: 'custom' }))).toBe(kept);
    expect(rememberLast(kept, saros({ mode: null }))).toBe(kept);
    expect(rememberLast(kept, null)).toBe(kept);
    // A mode without a row keeps the old value of that key; one out of bounds is not kept.
    const vacuum = saros({ mode: 'vacuum', settings: [{ key: 'fan', current: 108, options: [104, 108] }] });
    expect(rememberLast({ water: 230, route: 304 }, vacuum)).toEqual({ fan: 108, water: 230, route: 304 });
    expect(rememberLast({}, row(saros(), 'fan', { current: 99 }))).toEqual({ water: 225, route: 300 });
    expect(rememberLast({}, row(saros(), 'fan', { current: null }))).toEqual({ water: 225, route: 300 });
  });

  it('a regular mode button sends last, SmartPlan and Customize do not', () => {
    const last = { fan: 103, water: 230, route: 304 };
    expect(settingCall('mode', 'vac_and_mop', last)).toEqual({
      action: 'set_setting',
      setting: 'mode',
      option: 'vac_and_mop',
      last,
    });
    expect(settingCall('mode', 'smart_mode', last)).toEqual({ action: 'set_setting', setting: 'mode', option: 'smart_mode' });
    expect(settingCall('mode', 'custom', last)).not.toHaveProperty('last');
    expect(settingCall('mode', 'vacuum', {})).not.toHaveProperty('last');
    expect(settingCall('mode', 'vacuum')).not.toHaveProperty('last');
  });

  it('a single setting sends its code as text', () => {
    expect(settingCall('fan', '102', { fan: 101 })).toEqual({ action: 'set_setting', setting: 'fan', option: '102' });
    expect(settingCall('passes', '2')).toEqual({ action: 'set_setting', setting: 'passes', option: '2' });
  });
});

describe('settingNotice', () => {
  const notice = (answer: ControlAnswer | ControlRejected, key = 'fan' as const) => settingNotice(answer, key, t, 'en');

  it.each([
    [{ code: 'ok' }, null],
    [{ code: 'timeout' }, ["The vacuum didn't confirm the new suction. Check what is set now.", 'timeout']],
    [{ code: 'busy' }, ['The vacuum is busy. Try again in a moment.', 'busy']],
    [{ code: 'refused', reason: 'robot_busy' }, ['Couldn\'t change "Suction".', 'refused robot_busy']],
    [{ code: 'refused', reason: 'not_offered' }, ['Couldn\'t change "Suction".', 'refused not_offered']],
    [{ code: 'failed' }, ["The command did not work. Try again.", 'failed']],
    [{ code: 'unavailable' }, ['The change of "Suction" was not sent. Try again.', 'unavailable']],
    [{ code: 'not_allowed' }, ["The command did not work. Try again.", 'not_allowed']],
    [{ code: 'rejected', error: 'unknown_error' }, ["The command did not work. Try again.", 'rejected unknown_error']],
    [
      { code: 'rejected', error: 'connection_lost' },
      ["The vacuum didn't confirm the new suction. Check what is set now.", 'rejected connection_lost'],
    ],
  ] as const)('answer %j gives %j', (answer, expected) => {
    expect(notice(answer as ControlAnswer | ControlRejected)).toEqual(expected);
  });

  it('names the setting of a timeout', () => {
    expect(settingNotice({ code: 'timeout' }, 'water', t, 'en')![0]).toBe(
      "The vacuum didn't confirm the new water level. Check what is set now.",
    );
    expect(settingNotice({ code: 'timeout' }, 'mode', t, 'en')![0]).toContain('mode');
  });

  it('partial names applied and unconfirmed in the card\x27s language', () => {
    const partial = commands.answers.control.examples.partial as ControlAnswer;
    expect(settingNotice(partial, 'mode', t, 'en')).toEqual(['Changed: Suction. Not confirmed: Water and route.', 'partial']);
    expect(settingNotice(partial, 'mode', pl, 'pl')![0]).toBe('Zmieniono: Ssanie. Bez potwierdzenia: Woda i trasa.');
    // Nothing applied: as a timeout of the mode.
    expect(settingNotice({ code: 'partial', applied: [], unconfirmed: ['fan'] }, 'mode', t, 'en')![0]).toBe(
      t('settings.failed_mode'),
    );
  });
});

describe('settingsSummary', () => {
  it('the phone summary reads like the board', () => {
    expect(settingsSummary(row(saros(), 'water', { current: 225 }), t)).toBe('Vac & Mop, suction: max, water: 5, ×1');
    expect(settingsSummary(saros({ mode: 'smart_mode' }), t)).toBe('SmartPlan');
    expect(settingsSummary(row(row(saros(), 'fan', { current: null }), 'water', { current: 202 }), t)).toBe(
      'Vac & Mop, suction: –, water: standard, ×1',
    );
    expect(settingsSummary(row(saros(), 'water', { current: null }), t)).toContain('water: –');
  });
});

// The card's own read of the cleaning sequence.

let view: CleaningView | null = null;

function Reader({
  hass,
  live,
  vacuum,
  visible = true,
  enabled = true,
  busy = false,
  entityId = VACUUM,
}: {
  hass: Hass;
  live: LivePayload | null;
  vacuum?: HassEntity;
  visible?: boolean;
  enabled?: boolean;
  busy?: boolean;
  entityId?: string;
}) {
  view = useCleaningRead(hass, entityId, live, vacuum ?? hass.states[VACUUM], visible, enabled, () => busy);
  return null;
}

describe('useCleaningRead', () => {
  let debug: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    view = null;
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const liveOf = (cleaning: CleaningPayload | null): LivePayload => ({ cleaning }) as unknown as LivePayload;
  const entity = (state: string, updated = '1'): HassEntity => ({
    entity_id: VACUUM,
    state,
    last_updated: updated,
    attributes: {},
  });
  const reads = (calls: { message: Record<string, unknown> }[]) =>
    calls.filter((call) => call.message.type === 'roborock_dashboard/read_cleaning').length;
  const answer = async (call: { resolve(data: unknown): void }, data: unknown) =>
    act(async () => {
      call.resolve(data);
      await Promise.resolve();
    });

  async function start(props: Partial<Parameters<typeof Reader>[0]> = {}) {
    const ws = pendingWS();
    const hass = fakeHass({ callWS: ws.callWS });
    const live = props.live === undefined ? liveOf(saros()) : props.live;
    const target = await mount(<Reader hass={hass} live={live} vacuum={entity('docked')} {...props} />);
    const again = (more: Partial<Parameters<typeof Reader>[0]>) =>
      act(() => render(<Reader hass={hass} live={live} vacuum={entity('docked')} {...props} {...more} />, target));
    return { ws, hass, live, target, again };
  }

  it('reads when the settings come on screen', async () => {
    const { ws, again } = await start({ visible: false });
    expect(reads(ws.calls)).toBe(0);
    await again({ visible: true });
    expect(ws.calls.map((call) => call.message)).toEqual([commands.requests.read_cleaning].map((one) => ({ ...one, entity_id: VACUUM })));
  });

  it('reads again on a change of the settings values', async () => {
    const { ws, again } = await start();
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    // Another payload with the same values: nothing.
    await again({ live: liveOf(saros()) });
    expect(reads(ws.calls)).toBe(1);
    await again({ live: liveOf(row(saros(), 'fan', { current: 101 })) });
    expect(reads(ws.calls)).toBe(2);
  });

  it('reads when core turns to cleaning, from docked and from paused, and on nothing else of its entity', async () => {
    const { ws, again } = await start();
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    // A new update of the entity, a change of attributes, other states: nothing.
    await again({ vacuum: entity('docked', '2') });
    await again({ vacuum: { ...entity('docked', '3'), attributes: { friendly_name: 'Robot' } } });
    await again({ vacuum: entity('returning', '4') });
    await again({ vacuum: entity('idle', '5') });
    expect(reads(ws.calls)).toBe(1);
    // docked -> cleaning
    await again({ vacuum: entity('cleaning', '6') });
    expect(reads(ws.calls)).toBe(2);
    await answer(ws.calls[1], { read: 'ok', cleaning: saros() });
    // Still cleaning, a new update of it: nothing.
    await again({ vacuum: entity('cleaning', '7') });
    expect(reads(ws.calls)).toBe(2);
    // cleaning -> paused: nothing; paused -> cleaning: a read.
    await again({ vacuum: entity('paused', '8') });
    expect(reads(ws.calls)).toBe(2);
    await again({ vacuum: entity('cleaning', '9') });
    expect(reads(ws.calls)).toBe(3);
  });

  it('follows the state where the vacuum entity has no last update', async () => {
    const { ws, again } = await start({ vacuum: { entity_id: VACUUM, state: 'docked', attributes: {} } });
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    await again({ vacuum: { entity_id: VACUUM, state: 'docked', attributes: {} } });
    expect(reads(ws.calls)).toBe(1);
    await again({ vacuum: { entity_id: VACUUM, state: 'cleaning', attributes: {} } });
    expect(reads(ws.calls)).toBe(2);
  });

  it('a clean that began off screen reads once, as the settings come on', async () => {
    const { ws, again } = await start({ visible: false, vacuum: entity('cleaning') });
    expect(reads(ws.calls)).toBe(0);
    await again({ visible: true, vacuum: entity('cleaning', '2') });
    expect(reads(ws.calls)).toBe(1);
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    await again({ vacuum: entity('cleaning', '3') });
    expect(reads(ws.calls)).toBe(1);
  });

  it('a read\x27s own push does not read again', async () => {
    const { ws, again } = await start();
    // The read found the mode: its push brings the same values as the answer.
    const read = saros({ mode: 'vac_then_mop' });
    await answer(ws.calls[0], { read: 'ok', cleaning: read });
    await again({ live: liveOf(read) });
    expect(reads(ws.calls)).toBe(1);
    expect(view!.cleaning).toEqual(read);
  });

  it('reads nothing off screen, on a re-render, on another live payload, without vac then mop or with controls false', async () => {
    const off = await start({ visible: false });
    await off.again({ visible: false, live: liveOf(row(saros(), 'fan', { current: 101 })) });
    expect(reads(off.ws.calls)).toBe(0);
    const without = await start({ live: liveOf(saros({ modes: ['vac_and_mop', 'vacuum'] })) });
    expect(reads(without.ws.calls)).toBe(0);
    const disabled = await start({ enabled: false });
    await disabled.again({ enabled: false, vacuum: entity('cleaning', '5') });
    expect(reads(disabled.ws.calls)).toBe(0);
    const none = await start({ live: null });
    expect(reads(none.ws.calls)).toBe(0);
    const once = await start();
    await answer(once.ws.calls[0], { read: 'ok', cleaning: saros() });
    await once.again({});
    await once.again({ live: liveOf(saros()) });
    expect(reads(once.ws.calls)).toBe(1);
  });

  it('one read in flight, a trigger meanwhile is dropped', async () => {
    const { ws, again } = await start();
    expect(view!.reading()).not.toBeNull();
    await again({ live: liveOf(row(saros(), 'fan', { current: 101 })) });
    expect(reads(ws.calls)).toBe(1);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: dropped (%s)', 'one in flight');
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    expect(view!.reading()).toBeNull();
  });

  it('no read while a call is pending', async () => {
    const { ws } = await start({ busy: true });
    expect(reads(ws.calls)).toBe(0);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: dropped (%s)', 'a call pending');
  });

  it('an answer\x27s cleaning is shown until the next live payload', async () => {
    const { ws, again } = await start();
    expect(view!.cleaning).toEqual(saros());
    const read = saros({ mode: 'vac_then_mop' });
    await answer(ws.calls[0], { read: 'ok', cleaning: read });
    expect(view!.cleaning).toEqual(read);
    await again({});
    expect(view!.cleaning).toEqual(read);
    const next = liveOf(row(saros(), 'fan', { current: 102 }));
    await again({ live: next });
    expect(view!.cleaning).toBe(next.cleaning);
  });

  it('an answer for a previous entity is dropped', async () => {
    const { ws, again } = await start();
    await again({ entityId: 'vacuum.other' });
    await answer(ws.calls[0], { read: 'ok', cleaning: saros({ mode: 'vac_then_mop' }) });
    expect(view!.cleaning).toEqual(saros());
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: dropped (another vacuum)');
  });

  it.each(['busy', 'unavailable', 'timeout', 'failed'])('%s changes nothing and is logged', async (read) => {
    const { ws } = await start();
    await answer(ws.calls[0], { read, cleaning: read === 'busy' ? null : saros({ mode: 'vac_then_mop' }) });
    expect(view!.cleaning).toEqual(saros());
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: %s', read);
  });

  it('rejected changes nothing and is logged', async () => {
    const { ws } = await start();
    await act(async () => {
      ws.calls[0].reject({ code: 'unknown_command' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view!.cleaning).toEqual(saros());
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: %s', 'rejected unknown_command');
    expect(view!.reading()).toBeNull();
  });

  it('a tap on the dimmed Mode row reads once', async () => {
    const { ws } = await start({ live: liveOf(saros({ mode: null })) });
    await answer(ws.calls[0], { read: 'busy', cleaning: null });
    // Nothing more by itself after a busy answer.
    expect(reads(ws.calls)).toBe(1);
    await act(() => view!.ask());
    expect(reads(ws.calls)).toBe(2);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: asked by a tap');
    // Taps while that read is in flight wait for it: one read more once it settles without the mode.
    await act(() => view!.ask());
    await act(() => view!.ask());
    expect(reads(ws.calls)).toBe(2);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: a tap waits for the read in flight');
    await answer(ws.calls[1], { read: 'timeout', cleaning: null });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(3);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: asked by a tap, after the read');
    // That one settles without the mode too: nothing more by itself.
    await answer(ws.calls[2], { read: 'busy', cleaning: null });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(3);
  });

  it('a clean that starts while a read is in flight gets one more read after it', async () => {
    const { ws, again } = await start();
    expect(view!.reading()).not.toBeNull();
    await again({ vacuum: entity('cleaning', '2') });
    expect(reads(ws.calls)).toBe(1);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: a clean started, asks once after the read in flight');
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(2);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: asked by the start of a clean, after the read');
    // Only one: it settles and nothing follows.
    await answer(ws.calls[1], { read: 'ok', cleaning: saros() });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(2);
  });

  it('a clean that starts during a read reads nothing after it once the settings went off screen', async () => {
    const { ws, again } = await start();
    await again({ vacuum: entity('cleaning', '2') });
    await again({ visible: false, vacuum: entity('cleaning', '2') });
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(1);
  });

  it('a tap during a read asks nothing after it once the card shows another vacuum', async () => {
    const { ws, again } = await start({ live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    await again({ entityId: 'vacuum.other' });
    await answer(ws.calls[0], { read: 'timeout', cleaning: null });
    await act(() => Promise.resolve());
    expect(reads(ws.calls)).toBe(1);
  });

  it('a tap during an automatic read asks after it only if the mode is still not told, and only where the card reads', async () => {
    // The read told the mode: the tap asks nothing more.
    const told = await start({ live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    await answer(told.ws.calls[0], { read: 'ok', cleaning: saros({ mode: 'vac_then_mop' }) });
    await act(() => Promise.resolve());
    expect(reads(told.ws.calls)).toBe(1);
    document.body.replaceChildren();
    // The read told nothing, but the rows went meanwhile: the gates of the moment hold it back.
    const gone = await start({ live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    await gone.again({ visible: false });
    await answer(gone.ws.calls[0], { read: 'timeout', cleaning: null });
    await act(() => Promise.resolve());
    expect(reads(gone.ws.calls)).toBe(1);
    document.body.replaceChildren();
    // The read told nothing and a call became pending meanwhile: nothing either.
    const pending = await start({ live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    await pending.again({ busy: true });
    await answer(pending.ws.calls[0], { read: 'timeout', cleaning: null });
    await act(() => Promise.resolve());
    expect(reads(pending.ws.calls)).toBe(1);
  });

  it('a tap asks nothing where the card reads nothing', async () => {
    const off = await start({ visible: false, live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    expect(reads(off.ws.calls)).toBe(0);
    const disabled = await start({ enabled: false, live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    expect(reads(disabled.ws.calls)).toBe(0);
    const pending = await start({ busy: true, live: liveOf(saros({ mode: null })) });
    await act(() => view!.ask());
    expect(reads(pending.ws.calls)).toBe(0);
  });

  it('an answer after the card went is dropped', async () => {
    const { ws, target } = await start();
    await act(() => render(null, target));
    await answer(ws.calls[0], { read: 'ok', cleaning: saros() });
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: cleaning read: dropped (another vacuum)');
  });
});
