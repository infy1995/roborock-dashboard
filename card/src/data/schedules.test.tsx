import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { useVisible } from '../ui/visible';
import { SCHEDULES, schedulesStand, useSchedules, wallTime, type SchedulePanel, type ScheduleReads } from './schedules';
import type { ScheduleEntry, SchedulesPayload, ScheduleStatus } from './types';

const payload = (status: ScheduleStatus, entries: Partial<ScheduleEntry>[] = []): SchedulesPayload => ({
  status, next: null, uncounted: 0, zone: null, zone_differs: false, can_change: true, can_turn_on_other: true,
  entries: entries as ScheduleEntry[],
});

describe('useSchedules', () => {
  let ws: ReturnType<typeof pendingWS>;
  let hass: ReturnType<typeof fakeHass>;
  let reads: ScheduleReads;
  let target: HTMLElement;
  /** What `asking` was in each render. */
  let asking: boolean[];
  interface Props {
    panel?: SchedulePanel | null;
    status?: ScheduleStatus | null;
    available?: boolean;
    epoch?: number;
    entityId?: string;
  }
  function Probe({ panel = 'schedule', status = 'unasked', available = true, epoch = 0, entityId = VACUUM }: Props) {
    reads = useSchedules(hass, entityId, panel, status, available, epoch);
    asking.push(reads.asking);
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<Probe {...props} />);
  };
  const again = (props: Props = {}) => act(() => render(<Probe {...props} />, target));
  const sent = () => ws.calls.map((call) => call.message);
  const answer = (index: number, data: unknown = { code: 'ok' }) => settle(() => ws.calls[index].resolve(data));
  const stand = (status: ScheduleStatus) => schedulesStand(payload(status), reads);
  const ask = { type: SCHEDULES, entity_id: VACUUM, panel: 'schedule' };

  beforeEach(() => {
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    asking = [];
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks once as the panel opens, and nothing on a render or another push', async () => {
    await show();
    expect(sent()).toEqual([ask]);
    expect(new Set(asking)).toEqual(new Set([true]));
    await answer(0);
    expect(reads.asking).toBe(false);
    hass = { ...hass };
    for (const status of ['unasked', 'reading', 'ready', 'ready', 'reading', 'unread'] as const) {
      await again({ status });
    }
    expect(sent()).toHaveLength(1);
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: schedules for %s: asking, %s', 'schedule', 'on screen');
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: schedules for %s: asked, %s', 'schedule', 'ok');
  });

  it('asks again for another panel, on a new connection and for another vacuum', async () => {
    await show({ status: 'ready' });
    await again({ status: 'ready', panel: null });
    await again({ status: 'ready', panel: 'now' });
    await again({ status: 'ready', panel: 'now', epoch: 1 });
    await again({ status: 'ready', panel: 'now', epoch: 1, entityId: 'vacuum.other' });
    // One that Home Assistant hands over ready says no `ready`.
    hass = { ...hass, connection: { ...hass.connection } };
    await again({ status: 'ready', panel: 'now', epoch: 1, entityId: 'vacuum.other' });
    const now = { ...ask, panel: 'now' };
    const other = { ...now, entity_id: 'vacuum.other' };
    expect(sent()).toEqual([ask, now, now, other, other]);
  });

  it('asks once more each time the status turns to unasked, not while it stays', async () => {
    await show();
    await answer(0);
    for (const status of ['unasked', 'reading', 'ready', 'unasked', 'unasked'] as const) {
      await again({ status });
    }
    expect(sent()).toEqual([ask, ask]);
    expect(reads.asking).toBe(true);
    await answer(1);
    await again({ status: 'unasked' });
    expect(sent()).toHaveLength(2);
  });

  it('leaves the first status after the request to that request, unless it was not taken', async () => {
    await show({ status: null });
    await answer(0);
    await again();
    expect(sent()).toHaveLength(1);
    // Home Assistant had not loaded the integration yet as the card asked.
    await again({ status: null, epoch: 1 });
    await settle(() => ws.calls[1].reject({ code: 'unknown_command' }));
    await again({ epoch: 1 });
    await again({ epoch: 1 });
    expect(sent()).toHaveLength(3);
  });

  it('asks nothing while no panel is on screen', async () => {
    await show({ panel: null });
    await again({ panel: null, status: 'ready', epoch: 1 });
    await again({ panel: null, status: 'unasked', epoch: 1 });
    await act(() => reads.retry());
    expect(sent()).toEqual([]);
    expect(asking).not.toContain(true);
  });

  it('asks nothing in a hidden document', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    function Panel() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <div ref={ref}>
          <Probe panel={useVisible(ref) ? 'now' : null} />
        </div>
      );
    }
    await mount(<Panel />);
    expect(sent()).toEqual([]);
    state.mockReturnValue('visible');
    await settle(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(sent()).toEqual([{ ...ask, panel: 'now' }]);
  });

  it('an ask that brought nothing stands as not read, and goes again as the vacuum is back', async () => {
    await show();
    expect(stand('unasked')).toBe('reading');
    await answer(0, { code: 'unavailable' });
    expect(stand('unasked')).toBe('unread');
    await again({ available: false });
    await act(() => reads.retry());
    expect(stand('unasked')).toBe('unread');
    expect(sent()).toHaveLength(1);
    await again();
    expect(sent()).toHaveLength(2);
    expect(stand('unasked')).toBe('reading');
  });

  it('asks once as the vacuum is back with its schedules in doubt', async () => {
    await show({ status: 'ready' });
    await again({ status: 'ready', available: false });
    await again({ status: 'unasked' });
    expect(sent()).toHaveLength(2);
  });

  it('a retry asks once until it is answered', async () => {
    await show({ status: 'unread' });
    await act(() => reads.retry());
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'busy' });
    expect(stand('unread')).toBe('unread');
    await act(() => {
      reads.retry();
      reads.retry();
    });
    expect(sent()).toEqual([ask, ask]);
    expect(stand('unread')).toBe('reading');
    await answer(1);
    expect(stand('unread')).toBe('unread');
  });

  it('the late answer of an older request ends nothing of the newer one', async () => {
    await show({ status: 'ready' });
    // Another one of the same panel, then one of a new connection.
    await again();
    await answer(0);
    expect(reads.asking).toBe(true);
    await again({ epoch: 1 });
    await answer(1);
    expect(reads.asking).toBe(true);
    await answer(2);
    expect(reads.asking).toBe(false);
  });

  it('is quiet about an older integration', async () => {
    const error = vi.spyOn(console, 'error');
    const warn = vi.spyOn(console, 'warn');
    await show({ panel: 'now', status: null });
    await settle(() => ws.calls[0].reject({ code: 'unknown_command' }));
    await again({ panel: 'now', status: null });
    expect(reads.asking).toBe(false);
    expect(sent()).toHaveLength(1);
    expect([error.mock.calls, warn.mock.calls]).toEqual([[], []]);
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: %s failed: %s', SCHEDULES, 'unknown_command');
  });
});

describe('how the schedules stand', () => {
  const idle = { asking: false, retry: () => {} };

  it('is a list when they were read, also an empty one, and while they are read again', () => {
    expect(schedulesStand(payload('ready'), idle)).toBe('list');
    for (const status of ['unasked', 'reading', 'ready'] as const) {
      expect(schedulesStand(payload(status, [{ id: '1' }]), idle)).toBe('list');
    }
  });

  it('is told as it is for the first read and for the app', () => {
    expect(schedulesStand(payload('reading'), idle)).toBe('reading');
    expect(schedulesStand(payload('app'), { ...idle, asking: true })).toBe('app');
  });
});

describe('the wall time in a zone', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['Pacific/Auckland', 'America/Los_Angeles'])('is that of the zone with the browser in %s', (browser) => {
    vi.stubEnv('TZ', browser);
    // The browser is on another clock than the vacuum.
    expect(new Date('2026-12-12T22:50:00Z').getHours()).toBe(browser === 'Pacific/Auckland' ? 11 : 14);
    const at = (iso: string) => wallTime('Europe/Warsaw', new Date(iso));
    expect(at('2026-12-12T22:50:00Z')).toEqual({ date: '2026-12-12', time: '23:50', weekday: 6 });
    expect(at('2026-12-12T23:10:00Z')).toEqual({ date: '2026-12-13', time: '00:10', weekday: 0 });
    const far = (iso: string) => wallTime('Asia/Tokyo', new Date(iso));
    expect(far('2026-12-31T14:50:00Z')).toEqual({ date: '2026-12-31', time: '23:50', weekday: 4 });
    expect(far('2026-12-31T15:10:00Z')).toEqual({ date: '2027-01-01', time: '00:10', weekday: 5 });
  });

  it('is not known without a zone, or for one the browser does not know', () => {
    expect([wallTime(null, new Date()), wallTime('Mars/Olympus', new Date())]).toEqual([null, null]);
  });
});
