import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { useVisible } from '../ui/visible';
import type { ControlAnswer, ControlRejected } from './controls';
import {
  blockText, scheduleNotice, SCHEDULES, schedulesStand, useScheduleControls, useSchedules, wallTime,
  type ScheduleCall, type ScheduleControls, type SchedulePanel, type ScheduleReads,
} from './schedules';
import type { ScheduleBlock, ScheduleEntry, SchedulesPayload, ScheduleStatus } from './types';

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

const ON: ScheduleCall = { action: 'switch_schedule', schedule: 'a', on: true, version: 'v1' };
const OFF: ScheduleCall = { ...ON, on: false };
const DELETE: ScheduleCall = { action: 'delete_schedule', schedule: 'a' };
const en = createTranslator('en');
const pl = createTranslator('pl');

describe('the words of a change', () => {
  const UNCONFIRMED = [
    "The vacuum didn't confirm the change. Check the schedule before you try again.",
    'Robot nie potwierdził zmiany. Sprawdź harmonogram, zanim spróbujesz ponownie.',
  ];
  const PLAIN = ["Couldn't send the command.", 'Nie udało się wysłać polecenia.'];
  const BUSY = ["The vacuum is busy now. Try again when it's free.", 'Robot jest teraz zajęty. Spróbuj, gdy będzie wolny.'];
  const ADMINS = ['Only a Home Assistant administrator can change the schedule.', 'Harmonogram może zmieniać tylko administrator Home Assistanta.'];
  const both = (call: ScheduleCall, answer: ControlAnswer | ControlRejected, kind: ScheduleEntry['kind'] = 'clean') => {
    const entry = { kind, state: 'off', blocked: null } as const;
    return [scheduleNotice(call, answer, en, entry), scheduleNotice(call, answer, pl, entry)];
  };

  it.each<[string, ControlAnswer | ControlRejected, (string | null)[]]>([
    ['ok', { code: 'ok' }, [null, null]],
    ['timeout', { code: 'timeout' }, UNCONFIRMED],
    ['a lost connection', { code: 'rejected', error: 'connection_lost' }, UNCONFIRMED],
    ['a rejected message', { code: 'rejected', error: 'invalid_format' }, PLAIN],
    ['busy', { code: 'busy' }, BUSY],
    ['robot_busy', { code: 'refused', reason: 'robot_busy' }, BUSY],
    ['admins_only', { code: 'refused', reason: 'admins_only' }, ADMINS],
    ['unavailable', { code: 'unavailable' }, PLAIN],
    ['failed', { code: 'failed' }, PLAIN],
    ['not_allowed', { code: 'not_allowed' }, PLAIN],
    ['not_offered', { code: 'refused', reason: 'not_offered' }, PLAIN],
    ['a reason of a newer integration', { code: 'refused', reason: 'new_one' } as unknown as ControlAnswer, PLAIN],
    ['a code of a newer integration', { code: 'new_one' } as unknown as ControlAnswer, PLAIN],
  ])('are the same for each of them: %s', (_name, answer, text) => {
    for (const call of [ON, OFF, DELETE]) {
      expect(both(call, answer)).toEqual(text);
    }
  });

  it('of the refusals of a schedule, as the integration builds them', () => {
    const refused = commands.answers.control.schedule as Record<string, ControlAnswer>;
    expect(Object.keys(refused)).toEqual(['settings_changed', 'time_passed', 'admins_only']);
    expect(both(ON, refused.settings_changed)).toEqual([
      'This clean changed meanwhile. Check it and turn it on again.',
      'To sprzątanie zmieniło się w międzyczasie. Sprawdź je i włącz ponownie.',
    ]);
    // Only one that is gone: it does not start either.
    expect(both(OFF, refused.settings_changed)).toEqual([null, null]);
    expect(both(ON, refused.time_passed)).toEqual(['This time has passed.', 'Ten termin już minął.']);
    expect(both(ON, refused.admins_only, 'patrol')).toEqual([
      'Only a Home Assistant administrator can turn a patrol on.', 'Patrol może włączyć tylko administrator Home Assistanta.',
    ]);
    expect(both(ON, refused.admins_only, 'other')).toEqual([
      'Only a Home Assistant administrator can turn this on.', 'To może włączyć tylko administrator Home Assistanta.',
    ]);
    // Anybody who may change the schedule turns a patrol off.
    expect(both(OFF, refused.admins_only, 'patrol')).toEqual(ADMINS);
    expect(both(DELETE, refused.admins_only, 'patrol')).toEqual(ADMINS);
  });

  it('of what cannot be turned on, where no other line of the entry says it', () => {
    const said = (blocked: ScheduleBlock | null, more: Partial<ScheduleEntry> = {}) => {
      const entry = { state: 'off', kind: 'clean', blocked, ...more } as ScheduleEntry;
      return [blockText(entry, en), blockText(entry, pl)];
    };
    expect(said('zone_unknown')).toEqual([
      "The vacuum's time zone is not known, so this clean cannot be turned on here.",
      'Nie wiadomo, w jakiej strefie czasowej działa robot, więc tego sprzątania nie można tu włączyć.',
    ]);
    expect(said('admins_only', { kind: 'patrol' })[0]).toBe('Only a Home Assistant administrator can turn a patrol on.');
    expect(said('admins_only', { kind: 'other' })[1]).toBe('To może włączyć tylko administrator Home Assistanta.');
    for (const blocked of [null, 'disable', 'rooms_gone', 'time_passed', 'new_one'] as (ScheduleBlock | null)[]) {
      expect(said(blocked)).toEqual([null, null]);
    }
    expect(said('admins_only', { state: 'on' })).toEqual([null, null]);
  });
});

describe('useScheduleControls', () => {
  let ws: ReturnType<typeof pendingWS>;
  let hass: ReturnType<typeof fakeHass>;
  let controls: ScheduleControls;
  let target: HTMLElement;
  interface Props {
    entries?: Partial<ScheduleEntry>[];
    status?: ScheduleStatus;
    epoch?: number;
    entityId?: string;
  }
  const entry = (version = 'v1', id = 'a'): Partial<ScheduleEntry> => ({ id, version, state: 'off', kind: 'clean', blocked: null });
  function Probe({ entries = [entry()], status = 'ready', epoch = 0, entityId = VACUUM }: Props) {
    controls = useScheduleControls(hass, entityId, epoch, payload(status, entries), en);
    return null;
  }
  const again = (props: Props = {}) => act(() => render(<Probe {...props} />, target));
  const send = (call: ScheduleCall) => settle(() => void controls.send(call));
  const answer = (index: number, data: unknown) => settle(() => ws.calls[index].resolve(data));
  const SAID = "The vacuum didn't confirm the change. Check the schedule before you try again.";
  const CHANGED = 'This clean changed meanwhile. Check it and turn it on again.';

  beforeEach(async () => {
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    target = await mount(<Probe />);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('sends nothing by itself, and two taps once', async () => {
    await again({ epoch: 1 });
    expect(ws.calls).toEqual([]);
    let second: unknown;
    await settle(() => {
      void controls.send(ON);
      void controls.send(DELETE).then((one) => (second = one));
    });
    expect(ws.calls.map(({ message }) => message)).toEqual([{ type: 'roborock_dashboard/control', entity_id: VACUUM, ...ON }]);
    expect(second).toEqual({ code: 'busy' });
    expect(controls.sending).toEqual({ id: 'a', action: 'switch_schedule' });
  });

  it('waits for the answer, not for a push', async () => {
    await send(ON);
    await again({ entries: [{ ...entry('v2'), state: 'on' }] });
    expect(controls.sending).not.toBeNull();
    await answer(0, { code: 'ok' });
    expect([controls.sending, controls.notice]).toEqual([null, null]);
    await send(DELETE);
    expect(ws.calls).toHaveLength(2);
  });

  it('keeps what a call has to say until the next version of its entry', async () => {
    await send(ON);
    await answer(0, { code: 'timeout' });
    expect(controls.notice).toEqual({ id: 'a', text: SAID });
    // Read again, also a list that could not be read, and another entry.
    for (const props of [{ status: 'reading' }, { status: 'unread', entries: [] }, { entries: [entry(), entry('v5', 'b')] }] as Props[]) {
      await again(props);
      expect(controls.notice?.text).toBe(SAID);
    }
    await again({ entries: [entry('v2')] });
    expect(controls.notice).toBeNull();
    // Not again when it is as it was.
    await again();
    expect(controls.notice).toBeNull();
    expect(ws.calls).toHaveLength(1);
  });

  it.each<[string, Props]>([
    ['a new connection', { epoch: 1 }],
    ['another vacuum', { entityId: 'vacuum.other' }],
    ['the entry gone from a list read in full', { entries: [] }],
  ])('drops it with %s', async (_name, props) => {
    await send(DELETE);
    await answer(0, { code: 'timeout' });
    expect(controls.notice).not.toBeNull();
    await again(props);
    expect(controls.notice).toBeNull();
    await again();
    expect(controls.notice).toBeNull();
  });

  it('drops it with the next call', async () => {
    await send(ON);
    await answer(0, { code: 'timeout' });
    await send(OFF);
    expect(controls.notice).toBeNull();
  });

  it.each([
    ['before', true],
    ['after', false],
  ])('says that a clean changed, with the change shown %s the answer', async (_name, before) => {
    const push = () => again({ entries: [entry('v2')] });
    await send(ON);
    if (before) {
      await push();
    }
    await answer(0, { code: 'refused', reason: 'settings_changed' });
    await push();
    expect(controls.notice).toEqual({ id: 'a', text: CHANGED });
    await again({ entries: [entry('v3')] });
    expect(controls.notice).toBeNull();
  });

  it.each<[string, boolean, Partial<ScheduleEntry>]>([
    ['is on by now', true, { state: 'on' }],
    ['is on by now', false, { state: 'on' }],
    ['is not accepted any more', true, { state: 'disable' }],
    ['is not accepted any more', false, { state: 'disable' }],
    ['cannot be turned on', true, { blocked: 'rooms_gone' }],
    ['cannot be turned on', false, { blocked: 'rooms_gone' }],
  ])('does not ask to turn on again a changed clean that %s (shown before the answer: %s)', async (_name, before, now) => {
    const push = () => again({ entries: [{ ...entry('v2'), ...now }] });
    await send(ON);
    if (before) {
      await push();
    }
    await answer(0, { code: 'refused', reason: 'settings_changed' });
    expect(controls.notice?.text).toBe(before ? undefined : CHANGED);
    await push();
    expect(controls.notice).toBeNull();
  });

  it('keeps what a call has to say for an entry that was not read as the answer came', async () => {
    const unread: Props = { status: 'unread', entries: [] };
    await send(ON);
    await again(unread);
    await answer(0, { code: 'timeout' });
    expect(controls.notice?.text).toBe(SAID);
    await again();
    expect(controls.notice?.text).toBe(SAID);
    await again({ entries: [entry('v2')] });
    expect(controls.notice).toBeNull();
  });

  it('is of one vacuum: another one waits for nothing, and hears nothing', async () => {
    await send(ON);
    await again({ entityId: 'vacuum.other' });
    expect(controls.sending).toBeNull();
    await send(OFF);
    expect(ws.calls).toHaveLength(2);
    await answer(0, { code: 'timeout' });
    expect([controls.sending?.id, controls.notice]).toEqual(['a', null]);
    await answer(1, { code: 'timeout' });
    expect(controls.notice?.text).toBe(SAID);
  });

  it('logs what was sent and answered, and no schedule', async () => {
    await send({ ...OFF, schedule: '1766570000001', version: '74493407751456b8' });
    await send(DELETE);
    await answer(0, { code: 'refused', reason: 'robot_busy' });
    await send({ ...DELETE, schedule: '1766570000001' });
    await answer(1, { code: 'ok' });
    const lines = vi.mocked(console.debug).mock.calls.map(([format, ...words]) =>
      words.reduce<string>((line, word) => line.replace('%s', String(word)), String(format)).replace('roborock-dashboard-card: ', ''));
    expect(lines).toEqual([
      'control switch_schedule: sending (off)',
      'control delete_schedule: not sent: another change is out',
      'control switch_schedule: answered refused robot_busy',
      'control delete_schedule: sending',
      'control delete_schedule: answered ok',
    ]);
  });
});
