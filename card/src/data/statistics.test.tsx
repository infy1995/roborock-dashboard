import commands from '../../../tests/fixtures/websocket/commands.json';
import { fakeConnection, fakeHass, mount, settle, VACUUM } from '../testing/fake-hass';
import type { Loadable } from './hooks';
import { useStatistics } from './statistics';
import type { StatisticsPayload } from './types';

const figures = (today: string) => ({ today }) as StatisticsPayload;

function probe(fake: ReturnType<typeof fakeConnection>, time_zone?: string) {
  let last: Loadable<StatisticsPayload> | undefined;
  function Probe({ wanted }: { wanted: boolean }) {
    // A hass of its own at every render, as Home Assistant gives it.
    last = useStatistics(
      fakeHass({ connection: fake.connection, config: { components: ['roborock_dashboard'], time_zone } }),
      VACUUM,
      wanted,
    );
    return null;
  }
  let container: HTMLElement | undefined;
  return {
    last: () => last,
    async show(wanted = true) {
      container = await mount(<Probe wanted={wanted} />, container);
    },
  };
}

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ASKED_AGAIN = 'roborock-dashboard-card: asking again for %s: %s';

describe('useStatistics', () => {
  it('subscribes once more on a new day of the zone of Home Assistant, keeping the old figures', async () => {
    const fake = fakeConnection();
    const hook = probe(fake, 'Pacific/Auckland');
    // Midnight in Auckland is at 11:00 UTC.
    vi.setSystemTime(new Date('2026-12-24T10:59:00Z'));
    await hook.show();
    await settle(() => fake.latest('statistics').send(figures('2026-12-24')));
    expect(fake.subscriptions.map(({ message }) => message)).toEqual([commands.requests.subscribe_statistics]);
    // Home Assistant's clock may be a little behind.
    vi.setSystemTime(new Date('2026-12-24T11:00:30Z'));
    await hook.show();
    expect(fake.subscriptions).toHaveLength(1);

    vi.setSystemTime(new Date('2026-12-24T11:02:00Z'));
    await hook.show();
    await hook.show();
    expect(fake.subscriptions).toHaveLength(2);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.last()).toEqual({ status: 'ready', data: figures('2026-12-24') });
    expect(debug).toHaveBeenCalledWith(ASKED_AGAIN, 'roborock_dashboard/subscribe_statistics', 'the day changed');
    await settle(() => fake.latest('statistics').send(figures('2026-12-25')));
    await hook.show();
    expect(hook.last()).toEqual({ status: 'ready', data: figures('2026-12-25') });
    expect(fake.subscriptions).toHaveLength(2);
  });

  it('ends the subscription while it is not wanted, and takes it up once without Loading', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show(false);
    expect(fake.subscriptions).toHaveLength(0);
    expect(hook.last()).toEqual({ status: 'loading' });
    await hook.show();
    await settle(() => fake.latest('statistics').send(figures('2026-12-24')));
    await hook.show(false);
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(1);
    expect(hook.last()).toEqual({ status: 'ready', data: figures('2026-12-24') });

    await hook.show();
    await settle();
    // Once, also with a reconnect meanwhile.
    expect(fake.subscriptions).toHaveLength(2);
    expect(hook.last()).toEqual({ status: 'ready', data: figures('2026-12-24') });
  });

  it('asks once on the return after a refusal, also when the connection came back meanwhile', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    await settle(() => fake.latest('statistics').reject({ code: 'unavailable' }));
    await hook.show(false);
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(1);
    expect(hook.last()).toEqual({ status: 'error', code: 'unavailable' });
    await hook.show();
    await settle();
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => fake.latest('statistics').send(figures('2026-12-24')));
    expect(hook.last()).toEqual({ status: 'ready', data: figures('2026-12-24') });
  });

  it('subscribes again when the connection returns', async () => {
    const fake = fakeConnection();
    const hook = probe(fake);
    await hook.show();
    await settle(() => fake.latest('statistics').send(figures('2026-12-24')));
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(2);
  });

  it.each([undefined, 'Nowhere/None'])('takes the day of the browser with the zone %s', async (zone) => {
    const fake = fakeConnection();
    const hook = probe(fake, zone);
    vi.setSystemTime(new Date(2026, 11, 24, 23, 50));
    await hook.show();
    vi.setSystemTime(new Date(2026, 11, 24, 23, 59));
    await hook.show();
    expect(fake.subscriptions).toHaveLength(1);
    vi.setSystemTime(new Date(2026, 11, 25, 0, 5));
    await hook.show();
    expect(fake.subscriptions).toHaveLength(2);
  });
});
