import commands from '../../../tests/fixtures/websocket/commands.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import drying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import { fakeConnection, fakeHass, mount, settle } from '../testing/fake-hass';
import type { Hass } from './hass';
import type { Loadable } from './hooks';
import { render } from 'preact';
import { listWetDry, parseWetDry, serverNow, useWetDry, type WetDryData, type WetDryState } from './wet-dry';

const DEVICE = commands.wet_dry.requests.subscribe_wet_dry.device_id;
const OTHER = 'ffffffffffffffffffffffffffffffff';
const AT = 5_000;

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ready = (raw: unknown): WetDryState => {
  const data = parseWetDry(raw, AT);
  if (data.state !== 'ready') {
    throw new Error('not ready');
  }
  return data;
};

describe('parseWetDry', () => {
  it('waits on waiting, and on anything that is no state', () => {
    for (const raw of [commands.wet_dry.waiting, { state: 'new' }, null, undefined, 7, 'ready', []]) {
      expect(parseWetDry(raw, AT)).toEqual({ state: 'waiting' });
    }
  });

  it('stands a state with nothing in it, every value not known', () => {
    expect(parseWetDry({ state: 'ready', now: 100 }, AT)).toEqual({
      state: 'ready', now: 100, received: AT,
      model: { basic: false, adjustable: false, eco_suction: false, program: false },
      connection: 'unknown', last_seen: null, fresh: false, gap: false, phase: null, code: null, phase_since: null,
      battery: null, error: null, mode: null, program: null, run: null, dry: null, self_clean: null,
      parts: [], session: null, last: null, earlier: [],
    });
  });

  it('counts from its own clock only where the message has no time', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_796_000_000_500 });
    expect(ready({ state: 'ready' }).now).toBe(1_796_000_000);
  });

  it('calls a phase or a connection it does not know unknown, and keeps the code', () => {
    const state = ready({ ...docked, phase: 'polishing', code: 77, connection: 'dozing' });
    expect([state.phase, state.code, state.connection]).toEqual(['unknown', 77, 'unknown']);
  });

  it('leaves out what is of a kind it does not know', () => {
    const [step] = docked.last.steps;
    const odd = { ...step, kind: 'polishing' };
    const state = ready({
      ...docked,
      run: { kind: 'polishing' },
      dry: { kind: 'damp', at: 5, percent: null },
      self_clean: { kind: 'maybe', from: 5 },
      session: odd,
      last: { clean: docked.last.clean, steps: [odd, step, null] },
      earlier: [{ clean: odd, steps: [] }, { clean: step, steps: [] }, { steps: [] }, 3, docked.earlier[0]],
      parts: [{ key: 'hose', left_hours: 1, life_hours: 2, percent: 50 }, { key: 'filter' }, docked.parts[1]],
    });
    expect([state.run, state.dry, state.self_clean, state.session]).toEqual([null, null, null, null]);
    expect(state.last?.steps).toEqual([step]);
    expect(state.earlier).toEqual(docked.earlier);
    expect(state.parts).toEqual([docked.parts[1]]);
  });

  it('reads when the vacuum was lifted and the pauses, and nothing of them where they are missing', () => {
    const [clean] = docked.earlier;
    const read = (more: object) => ready({ ...docked, session: { ...clean.clean, ...more } }).session!;
    const bare = Object.fromEntries(Object.entries(clean.clean).filter(([key]) => key !== 'lifted' && key !== 'pauses'));
    expect(ready({ ...docked, session: bare }).session).toMatchObject({ lifted: null, pauses: [] });
    expect(read({ lifted: 'then', pauses: 3 })).toMatchObject({ lifted: null, pauses: [] });
    const pauses = [{ start: 5, end: 9 }, { end: 11 }, 3, { start: 12, end: null }];
    expect(read({ lifted: 1, pauses })).toMatchObject({ lifted: 1, pauses: [{ start: 5, end: 9 }, { start: 12, end: null }] });
  });

  it('takes a value of another type as not known, never as 0 or false', () => {
    const state = ready({
      ...drying,
      last_seen: 'yesterday',
      battery: { level: '97', at: null },
      error: { code: null, at: 4 },
      mode: { mode: '1', suction: Number.NaN, water: true },
      program: { temperature: null, drying: { kind: 'steam', minutes: 5 } },
      run: { ...drying.run, percent: '42', at: undefined, estimate: 1, drying: null },
      session: { ...drying.session, seconds: null, complete: 'yes', percent: undefined },
      last: { clean: { ...drying.last.clean, start: null }, steps: [] },
      earlier: {},
      parts: null,
    });
    expect(state.last_seen).toBeNull();
    expect(state.battery).toBeNull();
    expect(state.error).toBeNull();
    expect(state.mode).toEqual({ mode: null, suction: null, water: null });
    expect(state.program).toEqual({ temperature: null, intensity: null, drying: null });
    expect(state.run).toEqual({ kind: 'drying', percent: null, minutes_left: 3, estimate: false, at: null, drying: null });
    expect(state.session).toMatchObject({ seconds: null, complete: null, percent: null });
    expect([state.last, state.earlier, state.parts]).toEqual([null, [], []]);
  });

  it('knows a drying in minutes only with its number', () => {
    const named = (value: unknown) => ready({ ...docked, program: { drying: value } }).program?.drying;
    expect(named({ kind: 'minutes', minutes: 120 })).toEqual({ kind: 'minutes', minutes: 120 });
    expect(named({ kind: 'minutes', minutes: null })).toBeNull();
    expect(named({ kind: 'deep', minutes: null })).toEqual({ kind: 'deep', minutes: null });
  });

  it('says once what it does not know', () => {
    ready({ ...docked, phase: 'waxing' });
    ready({ ...docked, phase: 'waxing' });
    expect(debug.mock.calls).toEqual([['roborock-dashboard-card: wet-dry vacuum, unknown %s: %s', 'phase', 'waxing']]);
  });
});

describe('serverNow', () => {
  it('counts from the time of the message, whatever the clock of the browser says', () => {
    const state = ready(docked);
    vi.useFakeTimers({ toFake: ['Date'], now: (docked.now + 600) * 1000 });
    expect(serverNow(state, AT)).toBe(docked.now);
    expect(serverNow(state, AT + 61_900)).toBe(docked.now + 61);
    // Never before the message.
    expect(serverNow(state, AT - 1_000)).toBe(docked.now);
  });

  it('goes by the time since the page was opened', () => {
    vi.spyOn(performance, 'now').mockReturnValue(AT + 5_000);
    expect(serverNow(ready(docked))).toBe(docked.now + 5);
  });
});

describe('listWetDry', () => {
  it('gives none where the integration does not answer, or answers something else', async () => {
    const answer = (value: Promise<unknown>) => listWetDry(fakeHass({ callWS: (() => value) as never }));
    expect(await answer(Promise.reject({ code: 'unknown_command' }))).toEqual([]);
    expect(await answer(Promise.resolve({}))).toEqual([]);
    expect(await answer(Promise.resolve(null))).toEqual([]);
    expect(await answer(Promise.resolve({ devices: [DEVICE, 4] }))).toEqual([DEVICE]);
  });
});

describe('useWetDry', () => {
  function probe(fake: ReturnType<typeof fakeConnection>) {
    let last: Loadable<WetDryData> | undefined;
    let container: HTMLElement | undefined;
    function Probe({ device, hass }: { device: string; hass: Partial<Hass> }) {
      last = useWetDry(fakeHass({ connection: fake.connection, ...hass }), device);
      return null;
    }
    return {
      last: () => last,
      async show(hass: Partial<Hass> = {}, device = DEVICE) {
        container = await mount(<Probe device={device} hass={hass} />, container);
      },
      leave: () => settle(() => render(null, container!)),
    };
  }

  it('gives the state with the time at which it came, and what it waits for', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    expect(hook.last()).toEqual({ status: 'loading' });
    vi.spyOn(performance, 'now').mockReturnValue(AT);
    await settle(() => fake.subscriptions[0].send(commands.wet_dry.waiting));
    expect(hook.last()).toEqual({ status: 'ready', data: { state: 'waiting' } });
    await settle(() => fake.subscriptions[0].send(docked));
    expect(hook.last()).toEqual({ status: 'ready', data: { ...docked, received: AT } });
  });

  it('subscribes anew after a lost connection, and for another device', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    await settle(() => fake.subscriptions[0].send(docked));
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(2);
    // The old state stays until the new one.
    expect(hook.last()).toMatchObject({ status: 'ready' });
    await hook.show({}, OTHER);
    expect(fake.subscriptions.map(({ message }) => message.device_id)).toEqual([DEVICE, DEVICE, OTHER]);
    expect(hook.last()).toEqual({ status: 'loading' });
  });

  it('lets go of the subscription as the card goes, and of that of the device before', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    await settle(() => fake.subscriptions[0].send(docked));
    await hook.show({}, OTHER);
    expect(fake.subscriptions.map(({ unsubscribe }) => unsubscribe.mock.calls.length)).toEqual([1, 0]);
    // A late message of the device before says nothing of this one.
    await settle(() => fake.subscriptions[1].send(commands.wet_dry.waiting));
    await settle(() => fake.subscriptions[0].send(docked));
    expect(hook.last()).toEqual({ status: 'ready', data: { state: 'waiting' } });
    await hook.leave();
    expect(fake.subscriptions[1].unsubscribe).toHaveBeenCalledTimes(1);
  });

  it.each(commands.wet_dry.errors.subscribe_wet_dry)('reports %s', async (code) => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    await settle(() => fake.subscriptions[0].reject({ code }));
    expect(hook.last()).toEqual({ status: 'error', code });
  });

  it('asks again after a refusal as an entity of the device comes up, not of another one', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    const entities = {
      'sensor.battery': { entity_id: 'sensor.battery', platform: 'roborock', device_id: DEVICE },
      'sensor.other': { entity_id: 'sensor.other', platform: 'roborock', device_id: OTHER },
    };
    const up = (...ids: string[]) =>
      Object.fromEntries(ids.map((entity_id) => [entity_id, { entity_id, state: '97', attributes: {} }]));
    await hook.show({ entities, states: {} });
    await settle(() => fake.subscriptions[0].reject({ code: 'not_found' }));
    await hook.show({ entities, states: up('sensor.other') });
    expect(fake.subscriptions).toHaveLength(1);
    await hook.show({ entities, states: up('sensor.other', 'sensor.battery') });
    expect(fake.subscriptions).toHaveLength(2);
  });
});
