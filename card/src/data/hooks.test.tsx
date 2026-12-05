import { render } from 'preact';
import { fakeConnection, fakeHass, mount, settle, VACUUM } from '../testing/fake-hass';
import type { Hass } from './hass';
import { useHistory, useLive, useRecord, type Loadable } from './hooks';

const live = { active: true };

function probe<T>(use: (hass: Hass, entityId: string, extra: number) => Loadable<T>) {
  const seen: Loadable<T>[] = [];
  function Probe(props: { hass: Hass; entityId: string; extra: number }) {
    seen.push(use(props.hass, props.entityId, props.extra));
    return null;
  }
  let container: HTMLElement | undefined;
  return {
    seen,
    last: () => seen.at(-1),
    async show(hass: Hass, entityId = VACUUM, extra = 0) {
      container = await mount(<Probe hass={hass} entityId={entityId} extra={extra} />, container);
    },
    async remove() {
      await settle(() => render(null, container!));
    },
  };
}

/**
 * What home-assistant-js-websocket rejects with when the connection is lost: a
 * whole result, from `callWS` and `subscribeMessage` alike, or the bare code.
 */
const LOST = { type: 'result', success: false, error: { code: 3, message: 'Connection lost' } };

const silenceDebug = () => vi.spyOn(console, 'debug').mockImplementation(() => {});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useLive', () => {
  it('keeps one subscription while hass is replaced', async () => {
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    expect(hook.last()).toEqual({ status: 'loading' });
    await settle(() => fake.latest('live').send(live));
    for (let i = 0; i < 5; i += 1) {
      await hook.show(fakeHass({ connection: fake.connection }));
    }
    expect(fake.subscriptions).toHaveLength(1);
    expect(fake.subscriptions[0].message).toEqual({
      type: 'roborock_dashboard/subscribe_live',
      entity_id: VACUUM,
    });
    expect(hook.last()).toEqual({ status: 'ready', data: live });
    expect(fake.subscriptions[0].unsubscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes when removed and ignores later messages', async () => {
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').send(live));
    await hook.remove();
    const renders = hook.seen.length;
    await settle(() => fake.latest('live').send({ active: false }));
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.seen).toHaveLength(renders);
  });

  it('moves the subscription with the entity and drops the old data', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useLive);
    await hook.show(hass);
    await settle(() => fake.latest('live').send(live));
    await hook.show(hass, 'vacuum.other');
    await settle();
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(fake.subscriptions[1].message.entity_id).toBe('vacuum.other');
    expect(hook.last()).toEqual({ status: 'loading' });
  });

  it('subscribes again on a new connection', async () => {
    const first = fakeConnection();
    const second = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: first.connection }));
    await settle(() => first.latest('live').send(live));
    await hook.show(fakeHass({ connection: second.connection }));
    await settle();
    expect(first.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(second.subscriptions).toHaveLength(1);
    expect(hook.last()).toEqual({ status: 'loading' });
  });

  it('cancels a subscription that is confirmed after the removal', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await hook.remove();
    expect(fake.subscriptions[0].unsubscribe).not.toHaveBeenCalled();
    await settle(() => fake.latest('live').accept());
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(debug.mock.calls).toEqual([
      [
        'roborock-dashboard-card: ending %s before it was confirmed',
        'roborock_dashboard/subscribe_live',
      ],
    ]);
  });

  it('says nothing about ending a subscription that was answered', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const confirmed = probe(useLive);
    await confirmed.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').accept());
    await confirmed.remove();
    const rejected = probe(useLive);
    await rejected.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    debug.mockClear();
    await rejected.remove();
    expect(debug).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'not_found', message: 'Vacuum not found' }, 'not_found'],
    [LOST, 'connection_lost'],
    [3, 'connection_lost'],
    [{ code: 3 }, 'connection_lost'],
    [2, '2'],
    [{ error: { code: 'other' } }, 'other'],
    [null, 'unknown'],
    [{ message: 'no code' }, 'unknown'],
  ])('reports a command rejected with %j by its code', async (error, code) => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').reject(error));
    expect(hook.last()).toEqual({ status: 'error', code });
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: %s failed: %s',
      'roborock_dashboard/subscribe_live',
      code,
    );
  });

  it('stays quiet about a rejection that comes after the removal', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await hook.remove();
    debug.mockClear();
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    expect(debug).not.toHaveBeenCalled();
  });

  it('logs an unsubscribe that fails and goes on', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').accept());
    fake.subscriptions[0].unsubscribe.mockRejectedValue({ code: 'not_found' });
    await hook.remove();
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: unsubscribing %s failed: %s',
      'roborock_dashboard/subscribe_live',
      'not_found',
    );
  });
});

/** A hass in which the integration is loaded, or is still missing. */
function dashboard(connection: Hass['connection'], loaded: boolean, others: string[] = []) {
  const base = fakeHass({ connection });
  const sensor = 'sensor.timeline';
  return fakeHass({
    connection,
    config: { components: loaded ? ['websocket_api', 'roborock_dashboard'] : ['websocket_api'] },
    entities: {
      [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'one' },
      [sensor]: { entity_id: sensor, platform: 'roborock_dashboard', device_id: 'one' },
    },
    states: {
      ...base.states,
      [sensor]: { entity_id: sensor, state: loaded ? '3' : 'unavailable', attributes: {} },
      ...Object.fromEntries(
        others.map((id) => [id, { entity_id: id, state: '1', attributes: {} }]),
      ),
    },
  });
}

describe('recovery', () => {
  const asking = (cause: string, command = 'roborock_dashboard/subscribe_live') => [
    'roborock-dashboard-card: asking again for %s: %s',
    command,
    cause,
  ];

  it('renews subscriptions itself instead of leaving it to the connection', async () => {
    const fake = fakeConnection();
    await probe(useLive).show(fakeHass({ connection: fake.connection }));
    expect(fake.subscriptions[0].options).toEqual({ resubscribe: false });
  });

  it('subscribes again when the connection returns and keeps the data meanwhile', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').send(live));
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(2);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.last()).toEqual({ status: 'ready', data: live });
    expect(debug.mock.calls).toEqual([asking('the connection returned')]);
    await settle(() => fake.latest('live').send({ active: false }));
    expect(hook.last()).toEqual({ status: 'ready', data: { active: false } });
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('recovers when the connection returns before the integration is loaded', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, true));
    await settle(() => fake.latest('live').send(live));
    // Home Assistant still shows what it knew before the restart.
    await settle(fake.reconnect);
    await hook.show(dashboard(fake.connection, false));
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    expect(hook.last()).toEqual({ status: 'error', code: 'not_found' });
    await hook.show(dashboard(fake.connection, false));
    expect(fake.subscriptions).toHaveLength(2);
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(3);
    // The error stays until the new subscription answers.
    expect(hook.last()).toEqual({ status: 'error', code: 'not_found' });
    expect(debug).toHaveBeenCalledWith(...asking('the integration came up'));
    await settle(() => fake.latest('live').send(live));
    expect(hook.last()).toEqual({ status: 'ready', data: live });
  });

  it('retries a subscription rejected at startup once per sign of the integration', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, false));
    await settle(() => fake.latest('live').reject({ code: 'unknown_command' }));
    for (let i = 0; i < 5; i += 1) {
      await hook.show(dashboard(fake.connection, false));
    }
    expect(fake.subscriptions).toHaveLength(1);
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    for (let i = 0; i < 5; i += 1) {
      await hook.show(dashboard(fake.connection, true));
    }
    // Something going away is no reason to ask.
    await hook.show(dashboard(fake.connection, false));
    expect(fake.subscriptions).toHaveLength(2);
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('retries when the integration came up while the request was on its way', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, false));
    await hook.show(dashboard(fake.connection, true));
    expect(fake.subscriptions).toHaveLength(1);
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    expect(fake.subscriptions).toHaveLength(2);
  });

  it('asks again after a request that the lost connection rejected', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').reject(LOST));
    expect(fake.subscriptions).toHaveLength(1);
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(2);
  });

  it('leaves a working subscription alone while the integration reloads', async () => {
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, true));
    await settle(() => fake.latest('live').send(live));
    for (const loaded of [false, true, false, true]) {
      await hook.show(dashboard(fake.connection, loaded, ['sensor.unrelated']));
    }
    await settle();
    expect(fake.subscriptions).toHaveLength(1);
  });

  it('subscribes anew when the connection drops again before the answer', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').send(live));
    // `ready` alone renews: the fake leaves the one on its way unanswered, where
    // the library would reject it with the lost-connection result.
    await settle(fake.reconnect);
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(3);
    for (let i = 0; i < 5; i += 1) {
      await hook.show(fakeHass({ connection: fake.connection }));
    }
    expect(fake.subscriptions).toHaveLength(3);
    expect(hook.last()).toEqual({ status: 'ready', data: live });
    expect(debug).toHaveBeenCalledWith(...asking('the connection returned'));
    // A late confirmation of the abandoned one ends it at once.
    await settle(() => fake.subscriptions[1].accept());
    expect(fake.subscriptions[1].unsubscribe).toHaveBeenCalledTimes(1);
    await settle(() => fake.latest('live').send({ active: false }));
    expect(hook.last()).toEqual({ status: 'ready', data: { active: false } });
  });

  it('subscribes anew when the connection drops before the first answer ever', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(2);
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('subscribes anew when the connection drops between confirmation and data', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').accept());
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(2);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    await settle(() => fake.latest('live').send(live));
    expect(hook.last()).toEqual({ status: 'ready', data: live });
  });

  it('subscribes anew when the connection drops while a failed one is retried', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, false));
    await settle(() => fake.latest('live').reject({ code: 'unknown_command' }));
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(2);
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('lets a retry on its way finish before another sign counts', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(dashboard(fake.connection, false));
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(2);
    await hook.show(dashboard(fake.connection, false));
    await hook.show(dashboard(fake.connection, true));
    await settle();
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => fake.latest('live').reject({ code: 'not_found' }));
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('leaves a record that is on its way to the connection', async () => {
    const fake = fakeConnection();
    const callWS = vi.fn(() => new Promise<never>(() => {}));
    const hook = probe(useRecord);
    await hook.show(fakeHass({ connection: fake.connection, callWS }), VACUUM, 5);
    await settle(fake.reconnect);
    // The connection rejects it if it is lost, so it is not asked twice.
    expect(callWS).toHaveBeenCalledTimes(1);
  });

  it('reads the entity registry only when it changes', async () => {
    const fake = fakeConnection();
    let reads = 0;
    const entities = new Proxy(fakeHass().entities, {
      ownKeys: (target) => {
        reads += 1;
        return Reflect.ownKeys(target);
      },
    });
    const hook = probe(useLive);
    for (let i = 0; i < 3; i += 1) {
      await hook.show(fakeHass({ connection: fake.connection, entities }));
    }
    expect(reads).toBe(1);
  });

  it('stops listening to the connection when removed', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useLive);
    await hook.show(fakeHass({ connection: fake.connection }));
    await hook.remove();
    expect(fake.readyListeners.size).toBe(0);
    await settle(fake.reconnect);
    expect(fake.subscriptions).toHaveLength(1);
  });

  it('renews the history the same way', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useHistory);
    const page = { records: [], total: 0, complete: true };
    await hook.show(fakeHass({ connection: fake.connection }), VACUUM, 40);
    await settle(() => fake.latest('history').send(page));
    await settle(fake.reconnect);
    expect(fake.subscriptions.map((s) => s.message.limit)).toEqual([40, 40]);
    expect(hook.last()).toEqual({ status: 'ready', data: page });
    expect(debug).toHaveBeenCalledWith(
      ...asking('the connection returned', 'roborock_dashboard/subscribe_history'),
    );
  });

  it('reads a failed record again, but never one it has', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const calls: { resolve(data: unknown): void; reject(error: unknown): void }[] = [];
    const hass = (loaded: boolean): Hass => ({
      ...dashboard(fake.connection, loaded),
      callWS: <T,>() =>
        new Promise<T>((resolve, reject) => {
          calls.push({ resolve: (data) => resolve(data as T), reject });
        }),
    });
    const hook = probe(useRecord);
    await hook.show(hass(false), VACUUM, 5);
    await settle(() => calls[0].reject(LOST));
    await settle(fake.reconnect);
    expect(calls).toHaveLength(2);
    expect(hook.last()).toEqual({ status: 'error', code: 'connection_lost' });
    await settle(() => calls[1].reject({ code: 'not_found' }));
    await hook.show(hass(false), VACUUM, 5);
    expect(calls).toHaveLength(2);
    await hook.show(hass(true), VACUUM, 5);
    await settle();
    expect(calls).toHaveLength(3);
    expect(debug).toHaveBeenCalledWith(
      ...asking('the integration came up', 'roborock_dashboard/record'),
    );
    await settle(() => calls[2].resolve({ record_id: 5 }));
    await settle(fake.reconnect);
    await hook.show(hass(false), VACUUM, 5);
    await hook.show(hass(true), VACUUM, 5);
    await settle();
    expect(calls).toHaveLength(3);
    expect(hook.last()).toEqual({ status: 'ready', data: { record_id: 5 } });
  });
});

describe('useHistory', () => {
  const page = (total: number) => ({ records: [], total, complete: true });

  it('keeps the old list while a new limit loads', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useHistory);
    await hook.show(hass, VACUUM, 20);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(hass, VACUUM, 40);
    await settle();
    expect(fake.subscriptions.map((s) => s.message)).toEqual([
      { type: 'roborock_dashboard/subscribe_history', entity_id: VACUUM, limit: 20 },
      { type: 'roborock_dashboard/subscribe_history', entity_id: VACUUM, limit: 40 },
    ]);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.last()).toEqual({ status: 'ready', data: page(1) });
    await settle(() => fake.latest('history').send(page(2)));
    expect(hook.last()).toEqual({ status: 'ready', data: page(2) });
  });

  it('does not keep an error while a new limit loads', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useHistory);
    await hook.show(hass, VACUUM, 20);
    await settle(() => fake.latest('history').reject({ code: 'unavailable' }));
    expect(hook.last()).toEqual({ status: 'error', code: 'unavailable' });
    await hook.show(hass, VACUUM, 40);
    expect(hook.last()).toEqual({ status: 'loading' });
  });

  const keeping = (code: string) => [
    'roborock-dashboard-card: keeping the shorter list, a longer one failed: %s',
    code,
  ];

  it('keeps the list when a larger limit is rejected, and says so', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useHistory);
    await hook.show(hass, VACUUM, 20);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(hass, VACUUM, 40);
    await settle(() => fake.latest('history').reject({ code: 'unavailable' }));
    expect(hook.last()).toEqual({ status: 'ready', data: page(1), moreError: 'unavailable' });
    expect(debug).toHaveBeenCalledWith(...keeping('unavailable'));
    // While a still larger limit loads, nothing has failed yet.
    await hook.show(hass, VACUUM, 60);
    expect(hook.last()).toEqual({ status: 'ready', data: page(1) });
    await settle(() => fake.latest('history').reject({ code: 'not_found' }));
    expect(hook.last()).toEqual({ status: 'ready', data: page(1), moreError: 'not_found' });
    expect(fake.subscriptions).toHaveLength(3);
  });

  it('asks for a rejected larger limit again, keeping the list until it answers', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hook = probe(useHistory);
    await hook.show(dashboard(fake.connection, false), VACUUM, 20);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(dashboard(fake.connection, false), VACUUM, 40);
    await settle(() => fake.latest('history').reject({ code: 'not_found' }));
    await hook.show(dashboard(fake.connection, true), VACUUM, 40);
    await settle();
    await settle(() => fake.latest('history').reject({ code: 'not_found' }));
    expect(hook.last()).toEqual({ status: 'ready', data: page(1), moreError: 'not_found' });
    await settle(fake.reconnect);
    expect(fake.subscriptions.map((s) => s.message.limit)).toEqual([20, 40, 40, 40]);
    await settle(() => fake.latest('history').send(page(2)));
    expect(hook.last()).toEqual({ status: 'ready', data: page(2) });
  });

  it('reports a rejected renewal of a limit it has served', async () => {
    silenceDebug();
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useHistory);
    await hook.show(hass, VACUUM, 20);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(hass, VACUUM, 40);
    await settle(() => fake.latest('history').send(page(2)));
    await settle(fake.reconnect);
    await settle(() => fake.latest('history').reject({ code: 'not_found' }));
    expect(hook.last()).toEqual({ status: 'error', code: 'not_found' });
  });

  it('asks for the same limit again when the user does, also at the largest one', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe((h: Hass, entityId: string, retries: number) =>
      useHistory(h, entityId, 1000, retries),
    );
    await hook.show(hass, VACUUM, 0);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(hass, VACUUM, 1);
    await settle();
    expect(fake.subscriptions.map((s) => s.message.limit)).toEqual([1000, 1000]);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: asking again for %s: %s',
      'roborock_dashboard/subscribe_history',
      'the user asked',
    );
    // The list stays until the answer.
    expect(hook.last()).toEqual({ status: 'ready', data: page(1) });
    await settle(() => fake.latest('history').send(page(2)));
    expect(hook.last()).toEqual({ status: 'ready', data: page(2) });
  });

  it('drops the list of another vacuum', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(useHistory);
    await hook.show(hass, VACUUM, 20);
    await settle(() => fake.latest('history').send(page(1)));
    await hook.show(hass, 'vacuum.other', 20);
    expect(hook.last()).toEqual({ status: 'loading' });
  });
});

describe('useRecord', () => {
  function answers() {
    const calls: { message: object; resolve(data: unknown): void; reject(e: unknown): void }[] = [];
    const connection = fakeConnection().connection;
    const hass = () =>
      fakeHass({
        connection,
        callWS: <T,>(message: object) =>
          new Promise<T>((resolve, reject) => {
            calls.push({ message, resolve: (data) => resolve(data as T), reject });
          }),
      });
    return { calls, hass };
  }

  it('asks for a record once while hass is replaced', async () => {
    const { calls, hass } = answers();
    const hook = probe(useRecord);
    await hook.show(hass(), VACUUM, 5);
    await settle(() => calls[0].resolve({ record_id: 5 }));
    await hook.show(hass(), VACUUM, 5);
    expect(calls.map((c) => c.message)).toEqual([
      { type: 'roborock_dashboard/record', entity_id: VACUUM, record_id: 5 },
    ]);
    expect(hook.last()).toEqual({ status: 'ready', data: { record_id: 5 } });
  });

  it('ignores the answer for a record no longer shown', async () => {
    const debug = silenceDebug();
    const { calls, hass } = answers();
    const hook = probe(useRecord);
    await hook.show(hass(), VACUUM, 5);
    await hook.show(hass(), VACUUM, 6);
    await settle(() => calls[0].resolve({ record_id: 5 }));
    expect(hook.last()).toEqual({ status: 'loading' });
    await hook.remove();
    const renders = hook.seen.length;
    await settle(() => calls[1].reject({ code: 'unavailable' }));
    expect(hook.seen).toHaveLength(renders);
    expect(debug).not.toHaveBeenCalled();
  });

  // The notice of these two says that the card asks again by itself.
  it.each([
    [LOST, 'connection_lost'],
    [{ code: 'unknown_command' }, 'unknown_command'],
  ])('asks again for a record rejected with %j', async (error, code) => {
    silenceDebug();
    const fake = fakeConnection();
    const calls: { reject(e: unknown): void }[] = [];
    const callWS = <T,>() => new Promise<T>((_resolve, reject) => calls.push({ reject }));
    const hook = probe(useRecord);
    await hook.show(fakeHass({ connection: fake.connection, callWS }), VACUUM, 5);
    await settle(() => calls[0].reject(error));
    expect(hook.last()).toEqual({ status: 'error', code });
    await settle(fake.reconnect);
    expect(calls).toHaveLength(2);
  });

  it('reports a record that cannot be read', async () => {
    const debug = silenceDebug();
    const { calls, hass } = answers();
    const hook = probe(useRecord);
    await hook.show(hass(), VACUUM, 5);
    await settle(() => calls[0].reject({ code: 'unavailable' }));
    expect(hook.last()).toEqual({ status: 'error', code: 'unavailable' });
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: %s failed: %s',
      'roborock_dashboard/record',
      'unavailable',
    );
  });
});
