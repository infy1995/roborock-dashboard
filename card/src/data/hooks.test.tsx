import { render } from 'preact';
import commands from '../../../tests/fixtures/websocket/commands.json';
import pastMaps from '../../../tests/fixtures/websocket/past_map.json';
import photos from '../../../tests/fixtures/websocket/photos.json';
import { fakeConnection, fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import type { Hass } from './hass';
import type { HistoryPayload, PastMapPayload, RecordPayload } from './types';
import {
  useHistory,
  useLive,
  usePastMap,
  usePhotos,
  useRecord,
  type Loadable,
  type PastMapView,
} from './hooks';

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

describe('usePhotos', () => {
  const SUBSCRIBE = 'roborock_dashboard/subscribe_photos';
  const message = { type: SUBSCRIBE, entity_id: VACUUM };
  const asking = (cause: string) => [
    'roborock-dashboard-card: asking again for %s: %s',
    SUBSCRIBE,
    cause,
  ];

  it('keeps one subscription while hass is replaced and ends it when removed', async () => {
    const fake = fakeConnection();
    const hook = probe(usePhotos);
    await hook.show(fakeHass({ connection: fake.connection }));
    expect(hook.last()).toEqual({ status: 'loading' });
    await settle(() => fake.latest('photos').send(photos));
    await hook.show(fakeHass({ connection: fake.connection }));
    expect(fake.subscriptions.map((s) => s.message)).toStrictEqual([message]);
    expect(fake.subscriptions[0].options).toEqual({ resubscribe: false });
    expect(hook.last()).toEqual({ status: 'ready', data: photos });
    await hook.remove();
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('subscribes again when the connection returns and keeps the list meanwhile', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hook = probe(usePhotos);
    await hook.show(fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('photos').send(photos));
    await settle(fake.reconnect);
    expect(fake.subscriptions.map((s) => s.message)).toStrictEqual([message, message]);
    expect(hook.last()).toEqual({ status: 'ready', data: photos });
    expect(debug).toHaveBeenCalledWith(...asking('the connection returned'));
  });

  it('subscribes again when asked to, keeping the list until the answer', async () => {
    const debug = silenceDebug();
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const hook = probe(usePhotos);
    await hook.show(hass);
    await settle(() => fake.latest('photos').send(photos));
    await hook.show(hass, VACUUM, 1);
    await settle();
    expect(fake.subscriptions.map((s) => s.message)).toStrictEqual([message, message]);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.last()).toEqual({ status: 'ready', data: photos });
    expect(debug).toHaveBeenCalledWith(...asking('the panel asked'));
    const none = { ...photos, photos: [] };
    await settle(() => fake.latest('photos').send(none));
    expect(hook.last()).toEqual({ status: 'ready', data: none });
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

describe('useRecord with the history', () => {
  const RECORD = 'roborock_dashboard/record';
  /** A history push that lists these records. */
  const push = (...ids: number[]) =>
    ({
      records: ids.map((record_id) => ({ record_id })),
      total: ids.length,
      complete: true,
    }) as HistoryPayload;
  const read = (wash_count: number) => ({ record_id: 5, wash_count });
  const shown = (wash_count: number) => ({ status: 'ready', data: read(wash_count) });
  const again = [
    'roborock-dashboard-card: asking again for %s: %s',
    RECORD,
    'the history lists it anew',
  ];

  function opened(ask?: boolean) {
    const fake = fakeConnection();
    const calls: { message: object; resolve(data: unknown): void; reject(error: unknown): void }[] =
      [];
    const callWS = <T,>(message: object) =>
      new Promise<T>((resolve, reject) => {
        calls.push({ message, resolve: (data) => resolve(data as T), reject });
      });
    const hass = (connection = fake.connection) => fakeHass({ connection, callWS });
    const seen: Loadable<RecordPayload>[] = [];
    function Probe(props: { hass: Hass; recordId: number; pushed?: HistoryPayload }) {
      seen.push(useRecord(props.hass, VACUUM, props.recordId, props.pushed, ask));
      return null;
    }
    let container: HTMLElement | undefined;
    return {
      fake,
      calls,
      hass,
      seen,
      last: () => seen.at(-1),
      async show(pushed?: HistoryPayload, recordId = 5, on = hass()) {
        container = await mount(<Probe hass={on} recordId={recordId} pushed={pushed} />, container);
        await settle();
      },
      async remove() {
        await settle(() => render(null, container!));
      },
    };
  }

  /** A record that is open and read, with the push that listed it then. */
  async function read5() {
    const hook = opened();
    const first = push(5, 4);
    await hook.show(first);
    await settle(() => hook.calls[0].resolve(read(1)));
    return { ...hook, first };
  }

  it('says that a record came from a read for a push, not from the first read', async () => {
    silenceDebug();
    const hook = await read5();
    expect(hook.last()).toEqual(shown(1));
    expect(hook.last()).not.toHaveProperty('viaPush');
    await hook.show(push(5));
    await settle(() => hook.calls[1].resolve(read(2)));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
  });

  it('reads the record anew with a push that lists it, keeping it until then', async () => {
    const debug = silenceDebug();
    const hook = await read5();
    const before = hook.seen.length;
    await hook.show(push(5, 4));
    expect(hook.calls).toHaveLength(2);
    expect(debug.mock.calls).toEqual([again]);
    await settle(() => hook.calls[1].resolve(read(2)));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
    expect(hook.seen.slice(before).map((state) => state.status)).not.toContain('loading');
    await hook.show(push(5));
    await settle(() => hook.calls[2].resolve(read(3)));
    expect(hook.last()).toEqual({ ...shown(3), viaPush: true });
  });

  it('reads an open patrol anew with a push that lists it, only among the patrols', async () => {
    silenceDebug();
    const hook = await read5();
    const { records, total } = push(5);
    await hook.show({ ...push(4), patrols: { records, total } });
    expect(hook.calls).toHaveLength(2);
    await hook.show({ ...push(4), patrols: { records: push(6).records, total } });
    expect(hook.calls).toHaveLength(2);
  });

  const asked = { type: RECORD, entity_id: VACUUM, record_id: 5 };
  const fromHistory = { ...asked, fetch: false };

  it('lets only the first read ask the robot, not the reads for a push', async () => {
    silenceDebug();
    const hook = await read5();
    await hook.show(push(5));
    await hook.show(push(5, 4));
    expect(hook.calls.map((call) => call.message)).toStrictEqual([asked, fromHistory, fromHistory]);
  });

  const messages = (hook: ReturnType<typeof opened>) => hook.calls.map((call) => call.message);

  it('never asks the robot for a record read without leave, also when repeated', async () => {
    silenceDebug();
    const hook = opened(false);
    await hook.show(push(5));
    await settle(() => hook.calls[0].reject(LOST));
    await settle(hook.fake.reconnect);
    await hook.show(push(5, 4));
    expect(hook.calls.length).toBeGreaterThanOrEqual(3);
    expect(messages(hook)).toStrictEqual(hook.calls.map(() => fromHistory));
  });
  /** Shows the record while the integration is still loading, then loaded. */
  async function comesUp(hook: ReturnType<typeof opened>, error: unknown) {
    await hook.show(push(4), 5, { ...hook.hass(), config: { components: [] } });
    await settle(() => hook.calls[0].reject(error));
    await hook.show(push(4));
  }

  // The integration never answered these, so the user's read is still due.
  it.each([
    ['a lost connection', LOST],
    ['an integration that is not loaded', { code: 'unknown_command' }],
  ])('lets a first read repeated after %s ask the robot', async (_name, error) => {
    silenceDebug();
    const hook = opened();
    await comesUp(hook, error);
    await settle(() => hook.calls[1].reject(error));
    await settle(hook.fake.reconnect);
    expect(messages(hook)).toStrictEqual([asked, asked, asked]);
  });

  it.each(['unavailable', 'not_found'])(
    'asks the robot nothing when it repeats a first read refused with %s',
    async (code) => {
      silenceDebug();
      const hook = opened();
      await comesUp(hook, { code });
      expect(messages(hook)).toStrictEqual([asked, fromHistory]);
      // A repetition that gets lost does not make the refusal undone.
      await settle(() => hook.calls[1].reject(LOST));
      await settle(hook.fake.reconnect);
      expect(messages(hook)).toStrictEqual([asked, fromHistory, fromHistory]);
      await settle(() => hook.calls[2].resolve(read(2)));
      expect(hook.last()).toEqual(shown(2));
    },
  );

  it('lets the first read of a record opened anew ask the robot after a refusal', async () => {
    silenceDebug();
    const hook = opened();
    await hook.show(push(4));
    await settle(() => hook.calls[0].reject({ code: 'unavailable' }));
    await hook.show(push(4), 4);
    await hook.show(push(4), 5);
    expect(messages(hook)).toStrictEqual([asked, { ...asked, record_id: 4 }, asked]);
  });

  it('asks the robot nothing when it repeats a failed first read of a shown record', async () => {
    silenceDebug();
    const hook = opened();
    await hook.show(push(4));
    await settle(() => hook.calls[0].reject(LOST));
    await hook.show(push(5, 4));
    await settle(() => hook.calls[1].resolve(read(2)));
    await settle(hook.fake.reconnect);
    expect(hook.calls.map((call) => call.message)).toStrictEqual([asked, fromHistory, fromHistory]);
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
  });

  it('asks nothing while nothing is pushed', async () => {
    const hook = await read5();
    await hook.show(hook.first);
    await hook.show(hook.first);
    // The history is not there for a moment.
    await hook.show(undefined);
    expect(hook.calls).toHaveLength(1);
  });

  it('never asks again for a record that a push does not list', async () => {
    silenceDebug();
    const hook = opened();
    await hook.show(push(4));
    await settle(() => hook.calls[0].reject({ code: 'unavailable' }));
    await hook.show(push(4, 3));
    await hook.show(push());
    expect(hook.calls).toHaveLength(1);
    expect(hook.last()).toEqual({ status: 'error', code: 'unavailable' });
  });

  it('keeps the record when reading it anew fails, until the next push', async () => {
    const debug = silenceDebug();
    const hook = await read5();
    const second = push(5);
    await hook.show(second);
    await settle(() => hook.calls[1].reject({ code: 'unavailable' }));
    expect(hook.last()).toEqual(shown(1));
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: keeping what is shown of the record, reading it again failed: %s',
      'unavailable',
    );
    await settle(hook.fake.reconnect);
    await hook.show(second);
    expect(hook.calls).toHaveLength(2);
    await hook.show(push(5));
    await settle(() => hook.calls[2].resolve(read(2)));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
    await hook.show(push(5));
    await settle(() => hook.calls[3].reject({ code: 'unavailable' }));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
  });

  it('keeps an error until the record is read for a push that lists it', async () => {
    silenceDebug();
    const hook = opened();
    await hook.show(push(5));
    await settle(() => hook.calls[0].reject({ code: 'unavailable' }));
    await hook.show(push(5));
    expect(hook.last()).toEqual({ status: 'error', code: 'unavailable' });
    await settle(() => hook.calls[1].resolve(read(2)));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
  });

  it('lets only the latest read for a push count', async () => {
    silenceDebug();
    const hook = await read5();
    await hook.show(push(5));
    await hook.show(push(5));
    // A push without the record asks nothing and drops nothing.
    await hook.show(push(4));
    expect(hook.calls).toHaveLength(3);
    await settle(() => hook.calls[1].resolve(read(2)));
    expect(hook.last()).toEqual(shown(1));
    await settle(() => hook.calls[2].resolve(read(3)));
    expect(hook.last()).toEqual({ ...shown(3), viaPush: true });
  });

  it('prefers the read made for a push to a first read that answers later', async () => {
    silenceDebug();
    const hook = opened();
    await hook.show(push(4));
    await hook.show(push(5, 4));
    await settle(() => hook.calls[1].resolve(read(2)));
    await settle(() => hook.calls[0].resolve(read(1)));
    expect(hook.last()).toEqual({ ...shown(2), viaPush: true });
  });

  it('ends with the record', async () => {
    const debug = silenceDebug();
    const hook = await read5();
    await hook.show(push(5));
    await hook.remove();
    debug.mockClear();
    const renders = hook.seen.length;
    await settle(() => hook.calls[1].reject({ code: 'unavailable' }));
    expect(hook.seen).toHaveLength(renders);
    expect(debug).not.toHaveBeenCalled();
  });

  it('starts over with another record', async () => {
    silenceDebug();
    const hook = await read5();
    const second = push(5, 4);
    await hook.show(second);
    await settle(() => hook.calls[1].resolve(read(2)));
    await hook.show(second, 4);
    expect(hook.calls).toHaveLength(3);
    expect(hook.last()).toEqual({ status: 'loading' });
  });

  it('starts over on a new connection', async () => {
    silenceDebug();
    const hook = await read5();
    await hook.show(push(5));
    const other = hook.hass(fakeConnection().connection);
    await hook.show(undefined, 5, other);
    expect(hook.calls).toHaveLength(3);
    await settle(() => hook.calls[1].resolve(read(2)));
    expect(hook.last()).toEqual({ status: 'loading' });
    await hook.show(push(5), 5, other);
    expect(hook.calls).toHaveLength(4);
  });
});

describe('usePastMap', () => {
  type Calls = ReturnType<typeof pendingWS>['calls'];
  const MAP = 'roborock_dashboard/record_map';
  const ID = commands.requests.record_map.record_id;
  const ready = { ...pastMaps.ready, status: 'ready' } as PastMapPayload;
  const pending: PastMapPayload = { status: 'pending' };
  const unavailable: PastMapPayload = { status: 'unavailable' };
  const savingOff: PastMapPayload = { status: 'unavailable', reason: 'saving off' };

  /** Each call of the command is answered by the test. */
  function asking() {
    const { calls, callWS } = pendingWS();
    const connection = fakeConnection().connection;
    const hass = (shared = connection) => fakeHass({ connection: shared, callWS });
    const seen: PastMapView[] = [];
    const failed = new Set<string>();
    let got: ReturnType<typeof usePastMap>;
    function Probe(props: {
      hass: Hass;
      past: PastMapPayload | undefined;
      ask: boolean;
      record: number;
    }) {
      got = usePastMap(props.hass, VACUUM, props.record, props.past, props.ask, failed);
      seen.push(got.view);
      return null;
    }
    let container: HTMLElement | undefined;
    return {
      calls,
      hass,
      failed,
      last: () => seen.at(-1),
      asking: () => got.asking,
      /** A tap on the button under the line. */
      tap: () => settle(() => got.load()),
      async show(past: PastMapPayload | undefined, ask = true, record = ID, with_ = hass()) {
        container = await mount(
          <Probe hass={with_} past={past} ask={ask} record={record} />,
          container,
        );
      },
      async remove() {
        await settle(() => render(null, container!));
      },
    };
  }

  it('shows the map the record holds, and asks nothing', async () => {
    const debug = silenceDebug();
    const hook = asking();
    await hook.show(ready);
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
    expect(hook.calls).toEqual([]);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('authSig');
  });

  it('asks record_map once when pending and ask is true', async () => {
    const debug = silenceDebug();
    const hook = asking();
    await hook.show(pending);
    expect(hook.last()).toEqual({ kind: 'loading' });
    expect(hook.calls.map((call) => call.message)).toEqual([
      { type: MAP, entity_id: VACUUM, record_id: ID },
    ]);
    // Replaced hass, and the same record read again: still the one request.
    await hook.show(pending);
    await hook.show({ status: 'pending' });
    expect(hook.calls).toHaveLength(1);
    expect(hook.last()).toEqual({ kind: 'loading' });
    await settle(() => hook.calls[0].resolve(ready));
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
    expect(hook.calls).toHaveLength(1);
    expect(debug.mock.calls.map((call) => call.join(' '))).toEqual([
      'roborock-dashboard-card: asking for the map of a past clean',
      'roborock-dashboard-card: the map of a past clean: %s ready',
    ]);
    expect(JSON.stringify(debug.mock.calls)).not.toContain('authSig');
  });

  it('never asks when ask is false or after a push', async () => {
    silenceDebug();
    // Without ask the newest clean is shown by itself: nothing is sent.
    const quiet = asking();
    await quiet.show(pending, false);
    await quiet.show({ status: 'pending' }, false);
    expect(quiet.calls).toEqual([]);
    expect(quiet.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    // With it, once: the reads that pushes of the history bring ask nothing more.
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(pending));
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'later' });
    // A push of the history: the record read again with fetch false, still pending.
    await hook.show({ status: 'pending' });
    await hook.show({ status: 'pending' });
    expect(hook.calls).toHaveLength(1);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'later' });
    // A record whose opening read said there is none is not asked about when a push
    // read says pending: only the opening read counts.
    const later = asking();
    await later.show(savingOff);
    await later.show(pending);
    await later.show({ status: 'pending' });
    expect(later.calls).toEqual([]);
    expect(later.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    const gone = asking();
    await gone.show(undefined);
    await gone.show(pending);
    expect(gone.calls).toEqual([]);
  });

  it.each<[string, PastMapPayload, PastMapView]>([
    ['pending', pending, { kind: 'fallback', reason: 'later' }],
    ['unavailable', unavailable, { kind: 'fallback', reason: 'unavailable' }],
    ['unavailable, saving off', savingOff, { kind: 'fallback', reason: 'saving_off' }],
  ])('tells what the answer %s means, and asks no more', async (_name, answer, view) => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(answer));
    expect(hook.last()).toEqual(view);
    await hook.show(pending);
    expect(hook.calls).toHaveLength(1);
  });

  // A new code needs a decision of what it means to the user.
  const refusals: [string, string][] = [
    ['busy', 'busy'],
    ['not_found', 'refused'],
    ['unavailable', 'refused'],
  ];

  it('knows every code the integration refuses the map with', () => {
    expect(refusals.map(([code]) => code).sort()).toEqual([...commands.errors.record_map].sort());
  });

  it.each([...refusals, ['unknown_error', 'refused']])(
    'tells what a refusal with %s means (%s), and asks no more',
    async (code, reason) => {
      const debug = silenceDebug();
      const hook = asking();
      await hook.show(pending);
      await settle(() => hook.calls[0].reject({ code, message: 'No map now' }));
      expect(hook.last()).toEqual({ kind: 'fallback', reason });
      await hook.show(pending);
      expect(hook.calls).toHaveLength(1);
      expect(debug.mock.calls.map((call) => call.join(' '))).toContain(
        `roborock-dashboard-card: the map of a past clean: %s ${code}`,
      );
    },
  );

  it('lets a later read of the record with a ready map win', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].reject({ code: 'busy' }));
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'busy' });
    await hook.show(ready);
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
    expect(hook.calls).toHaveLength(1);
  });

  it('lets a ready map win over an answer still on its way', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await hook.show(ready);
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
    await settle(() => hook.calls[0].resolve(unavailable));
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
  });

  it('does not ask again when the record is pending once more', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(pending));
    await hook.show(unavailable);
    await hook.show(pending);
    expect(hook.calls).toHaveLength(1);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'later' });
  });

  it('follows a record that says unavailable, without asking', async () => {
    const hook = asking();
    await hook.show(savingOff);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'saving_off' });
    await hook.show(unavailable);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'unavailable' });
    expect(hook.calls).toEqual([]);
  });

  it('has no map for a record of an older integration, and asks nothing', async () => {
    const hook = asking();
    await hook.show(undefined);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'missing' });
    expect(hook.calls).toEqual([]);
  });

  it('asks once for each record, and anew on a new connection', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await hook.show(pending, true, ID + 1);
    expect(hook.calls.map((call) => call.message)).toEqual([
      { type: MAP, entity_id: VACUUM, record_id: ID },
      { type: MAP, entity_id: VACUUM, record_id: ID + 1 },
    ]);
    // The answer for a record no longer shown is not shown for the next.
    await settle(() => hook.calls[0].resolve(ready));
    expect(hook.last()).toEqual({ kind: 'loading' });
    await hook.show(pending, true, ID + 1, hook.hass(fakeConnection().connection));
    expect(hook.calls).toHaveLength(3);
    expect(hook.last()).toEqual({ kind: 'loading' });
  });

  it('asks once for each tap, and never by itself', async () => {
    const debug = silenceDebug();
    const hook = asking();
    await hook.show(pending, false);
    expect(hook.calls).toEqual([]);
    await hook.tap();
    expect(hook.calls.map((call) => call.message)).toEqual([{ type: MAP, entity_id: VACUUM, record_id: ID }]);
    // While it is on its way the line stays as it was, and a second tap sends nothing.
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    expect(hook.asking()).toBe(true);
    await hook.tap();
    expect(hook.calls).toHaveLength(1);
    await settle(() => hook.calls[0].reject({ code: 'busy' }));
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'busy' });
    expect(hook.asking()).toBe(false);
    // Nothing is retried, also not by a record read again.
    await hook.show({ status: 'pending' }, false);
    expect(hook.calls).toHaveLength(1);
    await hook.tap();
    expect(hook.calls).toHaveLength(2);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'busy' });
    await settle(() => hook.calls[1].resolve(ready));
    expect(hook.last()).toEqual({ kind: 'ready', map: ready });
    expect(debug.mock.calls.map((call) => call.join(' '))).toContain(
      'roborock-dashboard-card: asking for the map of a past clean on a tap',
    );
  });

  it('sends nothing on a tap while the opening asks', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    expect(hook.asking()).toBe(false);
    await hook.tap();
    expect(hook.calls).toHaveLength(1);
  });

  it('does not ask again as a clean is opened after a tap that was answered', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending, false);
    await hook.tap();
    await hook.show(pending);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    await settle(() => hook.calls[0].resolve(pending));
    await hook.show({ status: 'pending' });
    expect(hook.calls).toHaveLength(1);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'later' });
  });

  it('keeps the button after a request that the connection cut off', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].reject(3));
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'refused' });
    await hook.tap();
    expect(hook.calls).toHaveLength(2);
  });

  it('drops the answer of a tap for a connection that is gone', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending, false);
    await hook.tap();
    const next = fakeConnection().connection;
    await hook.show(pending, false, ID, hook.hass(next));
    expect(hook.asking()).toBe(false);
    await settle(() => hook.calls[0].resolve(ready));
    await hook.show(pending, false, ID, hook.hass(next));
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    await hook.tap();
    expect(hook.calls).toHaveLength(2);
  });

  it.each<[string, PastMapPayload]>([
    ['unavailable', unavailable],
    ['saving off', savingOff],
    ['of a status not known', { status: 'archived' } as unknown as PastMapPayload],
  ])('ends an answer %s when a later read of the record says pending', async (_name, answer) => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(answer));
    await hook.show(pending);
    expect(hook.last()).not.toEqual({ kind: 'fallback', reason: 'not_asked' });
    await hook.show({ status: 'pending' });
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'not_asked' });
    expect(hook.calls).toHaveLength(1);
  });

  it.each<[string, (call: Calls[number]) => void, string]>([
    ['busy', (call) => call.reject({ code: 'busy' }), 'busy'],
    ['refused', (call) => call.reject({ code: 'not_found' }), 'refused'],
    ['pending', (call) => call.resolve(pending), 'later'],
  ])('keeps an answer %s through a later read that is pending', async (_name, answer, reason) => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => answer(hook.calls[0]));
    await hook.show({ status: 'pending' });
    expect(hook.last()).toEqual({ kind: 'fallback', reason });
  });

  const link = (url: string) => ({ ...(ready as Extract<PastMapPayload, { status: 'ready' }>), url });

  it.each([
    ['the same link', '/old'],
    ['a new link', '/new'],
  ])('asks for a picture that did not load again after a tap that brings %s', async (_name, url) => {
    silenceDebug();
    const hook = asking();
    await hook.show(link('/old'));
    hook.failed.add('/old');
    await hook.tap();
    expect(hook.calls).toHaveLength(1);
    await settle(() => hook.calls[0].resolve(link(url)));
    expect(hook.last()).toEqual({ kind: 'ready', map: link(url) });
    expect(hook.failed.has(url)).toBe(false);
    // While the record holds the failed link, the answer is shown; with the same link the record wins.
    await hook.show(link('/old'));
    expect(hook.last()).toEqual({ kind: 'ready', map: link(url) });
    // A link that fails too leaves the record's, for the next tap.
    hook.failed.add(url);
    hook.failed.add('/old');
    await hook.show(link('/old'));
    expect(hook.last()).toEqual({ kind: 'ready', map: link('/old') });
  });

  it.each<[string, PastMapPayload, string]>([
    ['unavailable', unavailable, 'unavailable'],
    ['saving off', savingOff, 'saving_off'],
    ['of a status not known', { status: 'archived' } as unknown as PastMapPayload, 'missing'],
  ])('shows that there is no map as a tap after a failed picture is answered %s', async (_name, answer, reason) => {
    silenceDebug();
    const hook = asking();
    await hook.show(link('/old'));
    hook.failed.add('/old');
    await hook.tap();
    await settle(() => hook.calls[0].resolve(answer));
    expect(hook.last()).toEqual({ kind: 'fallback', reason });
    // The same link read again stays failed; a link that has not failed wins.
    await hook.show(link('/old'));
    expect(hook.last()).toEqual({ kind: 'fallback', reason });
    await hook.show(link('/new'));
    expect(hook.last()).toEqual({ kind: 'ready', map: link('/new') });
  });

  it('keeps an answer of no map from before the record held one out of its failed picture', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(unavailable));
    await hook.show(link('/old'));
    hook.failed.add('/old');
    await hook.show(link('/old'));
    expect(hook.last()).toEqual({ kind: 'ready', map: link('/old') });
  });

  it('leaves a failed link failed as the answer of a tap comes for a connection that is gone', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(link('/old'));
    hook.failed.add('/old');
    await hook.tap();
    await hook.show(link('/old'), true, ID, hook.hass(fakeConnection().connection));
    await settle(() => hook.calls[0].resolve(link('/old')));
    expect(hook.failed.has('/old')).toBe(true);
  });

  it('lets a record that holds no map win over an answer with one', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(link('/old'));
    hook.failed.add('/old');
    await hook.tap();
    await settle(() => hook.calls[0].resolve(link('/new')));
    await hook.show(unavailable);
    expect(hook.last()).toEqual({ kind: 'fallback', reason: 'unavailable' });
  });

  it('says what it decided once, and nothing for a map that is ready', async () => {
    const debug = silenceDebug();
    const hook = asking();
    await hook.show(undefined);
    await hook.show(undefined);
    await hook.show(unavailable);
    await hook.show(unavailable);
    await hook.show(ready);
    expect(debug.mock.calls.map((call) => call.join(' '))).toEqual([
      'roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s missing',
      'roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s unavailable',
    ]);
  });

  it('logs the reason of an answer pending as pending', async () => {
    const debug = silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await settle(() => hook.calls[0].resolve(pending));
    expect(debug.mock.calls.map((call) => call.join(' '))).toContain(
      'roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s pending',
    );
  });

  it('ignores an answer that comes after the removal', async () => {
    silenceDebug();
    const hook = asking();
    await hook.show(pending);
    await hook.remove();
    await settle(() => hook.calls[0].resolve(ready));
  });
});

describe('usePastMap keeps what it knows for each record', () => {
  const ID = commands.requests.record_map.record_id;
  const ready = { ...pastMaps.ready, status: 'ready' } as PastMapPayload;
  const pending: PastMapPayload = { status: 'pending' };

  it('treats a status it does not know as no map, and asks nothing', async () => {
    const debug = silenceDebug();
    const { calls, callWS } = pendingWS();
    const seen: PastMapView[] = [];
    const odd = { status: 'archived' } as unknown as PastMapPayload;
    function Probe() {
      seen.push(usePastMap(fakeHass({ callWS }), VACUUM, ID, odd, true, new Set()).view);
      return null;
    }
    await mount(<Probe />);
    expect(seen.at(-1)).toEqual({ kind: 'fallback', reason: 'missing' });
    expect(calls).toEqual([]);
    expect(debug.mock.calls.map((call) => call.join(' '))).toContain(
      'roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s missing',
    );
  });

  it('does not ask again, and keeps the answer, when a record is shown again', async () => {
    silenceDebug();
    const { calls, callWS } = pendingWS();
    const connection = fakeConnection().connection;
    const seen: PastMapView[] = [];
    function Probe(props: { record: number }) {
      seen.push(usePastMap(fakeHass({ connection, callWS }), VACUUM, props.record, pending, true, new Set()).view);
      return null;
    }
    const root = await mount(<Probe record={ID} />);
    await settle(() => calls[0].resolve(ready));
    await mount(<Probe record={ID + 1} />, root);
    expect(calls).toHaveLength(2);
    await mount(<Probe record={ID} />, root);
    // Back on the first: its answer is still there and nothing is sent.
    expect(calls).toHaveLength(2);
    expect(seen.at(-1)).toEqual({ kind: 'ready', map: ready });
  });
});
