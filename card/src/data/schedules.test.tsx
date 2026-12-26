import { render } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import onceDates from '../../../tests/fixtures/websocket/once_dates.json';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import { useVisible } from '../ui/visible';
import type { ControlAnswer, ControlRejected, SettingKey } from './controls';
import { gridOf, type RoomGrid } from './map-rooms';
import { toggled } from './order';
import {
  afterSave, blockText, changed, daysAhead, draftOf, draftRooms, heldNow, modesFor, nearestDate, newDraft, problemOf, saveCall, scheduleNotice, SCHEDULES,
  schedulesStand, useScheduleControls, useSchedules, wallTime, withEntryRooms, withPlace, withRoom, withSetting,
  type HeldDraft, type SaveCall, type ScheduleCall, type ScheduleKeep, type ScheduleControls, type ScheduleDraft, type SchedulePanel, type ScheduleReads,
} from './schedules';
import type { RoomModeSettings, RoomValues, ScheduleBlock, ScheduleEntry, SchedulesPayload, ScheduleStatus } from './types';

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
  const offered = vi.fn();
  function Probe({ panel = 'schedule', status = 'unasked', available = true, epoch = 0, entityId = VACUUM }: Props) {
    reads = useSchedules(hass, entityId, panel, status, available, epoch, offered);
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

  it('hands on what the form may offer, and nothing of an answer that does not say it', async () => {
    offered.mockClear();
    const { ok } = commands.answers.schedules.examples;
    await show();
    await answer(0, ok);
    expect(offered.mock.calls).toEqual([[{ saves: true, takesRooms: true, modes: ok.modes }]]);
    await again({ epoch: 1 });
    await answer(1, { code: 'unavailable' });
    expect(offered).toHaveBeenCalledTimes(1);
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
    expect(at('2026-12-12T22:50:00Z')).toEqual({ date: '2026-12-12', time: '23:50', weekday: 6, second: 0 });
    expect(at('2026-12-12T23:10:00Z')).toEqual({ date: '2026-12-13', time: '00:10', weekday: 0, second: 0 });
    expect(at('2026-12-12T22:50:07.250Z')!.second).toBe(7.25);
    const far = (iso: string) => wallTime('Asia/Tokyo', new Date(iso));
    expect(far('2026-12-31T14:50:00Z')).toEqual({ date: '2026-12-31', time: '23:50', weekday: 4, second: 0 });
    expect(far('2026-12-31T15:10:00Z')).toEqual({ date: '2027-01-01', time: '00:10', weekday: 5, second: 0 });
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
  const PLAIN = ["The command did not work. Try again.", 'Nie udało się wykonać polecenia. Spróbuj ponownie.'];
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

  describe('of a Save', () => {
    const SAVE = { action: 'save_schedule', schedule: 'a' } as SaveCall;
    const saves = commands.answers.control.save_schedule as unknown as Record<string, ControlAnswer>;
    const stored = (name: string, state: ScheduleEntry['state']) =>
      ({ ...saves[name], schedule: { ...saves[name].schedule, state } }) as ControlAnswer;
    const TURNED_OFF = [
      'The vacuum saved a different time or place than you chose, so the card turned this clean off. Check it or delete it.',
      'Robot zapisał inną godzinę lub inne miejsce, więc karta wyłączyła to sprzątanie. Sprawdź je albo usuń.',
    ];
    const NOT_TURNED_OFF = [
      "The vacuum saved a different time or place than you chose and didn't confirm turning it off. Delete this clean.",
      'Robot zapisał inną godzinę lub inne miejsce, a wyłączenia nie potwierdził. Usuń to sprzątanie.',
    ];
    const SETTINGS_OFF = [
      'Saved, but the vacuum changed some of the settings, and this clean is off. Check them.',
      'Zapisano, ale robot zmienił część ustawień, a to sprzątanie jest wyłączone. Sprawdź je.',
    ];
    const CHANGED = [
      'The schedule changed meanwhile, so nothing was saved. Check it and save again.',
      'Harmonogram zmienił się w międzyczasie, więc nic nie zapisano. Sprawdź go i zapisz ponownie.',
    ];

    it.each<[string, ControlAnswer | ControlRejected, (string | null)[]]>([
      ['ok, on', saves.saved, [null, null]],
      ['ok, without its entry', { code: 'ok' }, [null, null]],
      ['ok, off', saves.saved_but_off, ['Saved, but this clean is off.', 'Zapisano, ale to sprzątanie jest wyłączone.']],
      ['ok, not accepted', stored('saved', 'disable'), [
        'Saved, but the vacuum still does not accept this clean.', 'Zapisano, ale robot nadal nie przyjmuje tego sprzątania.',
      ]],
      ['another time or place, off', saves.saved_elsewhere, TURNED_OFF],
      ['another time or place, not accepted', stored('saved_elsewhere', 'disable'), TURNED_OFF],
      ['another time or place, on', stored('saved_elsewhere', 'on'), NOT_TURNED_OFF],
      // It may be on.
      ['one that cannot be read', stored('saved_elsewhere', null), NOT_TURNED_OFF],
      // Nobody read it again, so it is not known to be stored elsewhere now.
      ['one that is not told', { code: 'saved_differently', differs: 'time_or_place' }, UNCONFIRMED],
      ['one that was not read', { code: 'saved_differently', differs: 'time_or_place', schedule: null }, UNCONFIRMED],
      ['other settings', saves.other_settings, [
        'Saved, but the vacuum changed some of the cleaning settings. Check them.',
        'Zapisano, ale robot zmienił część ustawień sprzątania. Sprawdź je.',
      ]],
      ['other settings, off', stored('other_settings', 'off'), SETTINGS_OFF],
      ['other settings, not accepted', stored('other_settings', 'disable'), SETTINGS_OFF],
      ['another difference of a newer integration', { code: 'saved_differently' }, UNCONFIRMED],
      ['timeout', { code: 'timeout', schedule: null }, UNCONFIRMED],
      ['a lost connection', { code: 'rejected', error: 'connection_lost' }, UNCONFIRMED],
      ['a rejected message', { code: 'rejected', error: 'unknown_error' }, UNCONFIRMED],
      ['settings_changed', { code: 'refused', reason: 'settings_changed' }, CHANGED],
      ['settings_changed, gone', saves.gone, [
        'This clean is no longer in the schedule. If you save, it is added again.',
        'Tego sprzątania już nie ma w harmonogramie. Jeśli zapiszesz, dodasz je na nowo.',
      ]],
      ['map_changed', { code: 'refused', reason: 'map_changed' }, [
        'The map changed. Choose the rooms again.', 'Mapa się zmieniła. Wybierz pokoje ponownie.',
      ]],
      ['time_passed', { code: 'refused', reason: 'time_passed' }, [
        'This time has passed. Check the date and save again.', 'Ta godzina już minęła. Sprawdź datę i zapisz ponownie.',
      ]],
      ['too_many', { code: 'refused', reason: 'too_many' }, [
        'The schedule is full: it holds 10 cleans.', 'Harmonogram jest pełny, mieści 10 sprzątań.',
      ]],
      ['admins_only', { code: 'refused', reason: 'admins_only' }, ADMINS],
      ['robot_busy', { code: 'refused', reason: 'robot_busy' }, BUSY],
      ['busy', { code: 'busy' }, BUSY],
      ['not_offered', { code: 'refused', reason: 'not_offered' }, PLAIN],
      ['unavailable', { code: 'unavailable' }, PLAIN],
      ['failed', { code: 'failed' }, PLAIN],
      ['not_allowed', { code: 'not_allowed' }, PLAIN],
    ])('%s', (_name, answer, text) => {
      expect(both(SAVE, answer)).toEqual(text);
    });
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
    zone?: string;
  }
  /** What the card keeps, by vacuum. */
  let keeps: Record<string, ScheduleKeep>;
  let grid: RoomGrid | null = null;
  const keepOf = (entityId = VACUUM) => (keeps[entityId] ??= { open: null, draft: null });
  const entry = (version = 'v1', id = 'a'): Partial<ScheduleEntry> => ({ id, version, state: 'off', kind: 'clean', blocked: null });
  function Probe(props: Props) {
    const { epoch = 0, entityId = VACUUM } = props;
    // The same list until the next push, also when an answer redraws.
    const list = useMemo(() => ({ ...payload(props.status ?? 'ready', props.entries ?? [entry()]), zone: props.zone ?? null }), [props]);
    controls = useScheduleControls(hass, entityId, epoch, list, keepOf(entityId), grid, en);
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
    keeps = {};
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

  describe('a Save', () => {
    const SAVE = saveCall({ ...newDraft(commands.answers.schedules.examples.ok.modes as RoomModeSettings[], 5), time: '07:05', days: [1] }, null);

    it('keeps what it has to say for a new clean that the list does not hold, until it is forgotten', async () => {
      const answered = vi.fn();
      const draft = { ...newDraft(commands.answers.schedules.examples.ok.modes as RoomModeSettings[], 5), time: '07:05', days: [1] };
      keepOf().draft = { draft, from: draft };
      await settle(() => void controls.send(SAVE, answered));
      expect(controls.sending).toEqual({ id: '5', action: 'save_schedule' });
      await answer(0, { code: 'timeout' });
      expect(answered).toHaveBeenCalledWith({ code: 'timeout' });
      expect(controls.notice).toEqual({ id: '5', text: SAID });
      await again({ entries: [entry('v2')] });
      expect(controls.notice!.text).toBe(SAID);
      await settle(() => controls.forget('5'));
      expect(controls.notice).toBeNull();
    });

    it.each([['before', true], ['after', false]])('keeps what it has to say with the change shown %s the answer', async (_name, before) => {
      const push = () => again({ entries: [entry('v2')] });
      await send({ ...SAVE, schedule: 'a', version: 'v1' });
      if (before) {
        await push();
      }
      await answer(0, { code: 'ok', schedule: entry('v2') });
      await push();
      expect(controls.notice).toEqual({ id: 'a', text: 'Saved, but this clean is off.' });
      await again({ entries: [entry('v3')] });
      expect(controls.notice).toBeNull();
    });
  });

  describe('a Save of a draft', () => {
    const MODES = commands.answers.schedules.examples.ok.modes as RoomModeSettings[];
    const stored = (more: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
      id: 'a', version: 'v1', state: 'on', kind: 'clean', time: '17:30', days: [1, 3], date: null, map: null, map_name: null, rooms: [],
      values: newDraft(MODES, 5).values, edit: 'all', blocked: null, ...more,
    });
    const from = draftOf(stored(), null);
    const edited: HeldDraft = { from, draft: { ...from, time: '06:10' } };
    const blank = newDraft(MODES, 5);
    const added: HeldDraft = { from: blank, draft: { ...blank, time: '06:10', days: [1, 3] } };
    const untouched: HeldDraft = { from, draft: from };
    /** What the panel does with an answer. */
    const save = (held: HeldDraft) => {
      const keep = keepOf();
      keep.draft = held;
      return settle(() => void controls.send(saveCall(held.draft, null), (told) => {
        keep.draft = afterSave(held, told, MODES, null, 77);
        keep.open = keep.draft ? keep.open : held.draft.id;
      }));
    };
    const OFF_NOW = 'Saved, but this clean is off.';
    const GONE = 'This clean is no longer in the schedule. If you save, it is added again.';

    it.each<[string, HeldDraft, ControlAnswer, string]>([
      ['not confirmed', edited, { code: 'timeout' }, SAID],
      ['a new one not confirmed', added, { code: 'timeout' }, SAID],
      ['stored elsewhere', edited, { code: 'saved_differently', differs: 'time_or_place', schedule: stored({ version: 'v2', time: '09:00' }) },
        "The vacuum saved a different time or place than you chose and didn't confirm turning it off. Delete this clean."],
      ['gone', edited, { code: 'refused', reason: 'settings_changed', schedule: null }, GONE],
    ])('keeps its sentence through a reconnect, another vacuum and another version: %s', async (_name, held, answered, text) => {
      await again({ entries: [stored()] });
      await save(held);
      await answer(0, answered);
      expect(controls.notice?.text).toBe(text);
      const { id } = controls.notice!;
      expect(id).toBe(keepOf().draft!.draft.id);
      const now = [stored({ version: 'v2', time: '09:00' })];
      for (const props of [{ epoch: 1 }, { epoch: 1, status: 'unread', entries: [] }, { epoch: 1, entries: now }, { epoch: 1, entries: [] }, { epoch: 2, entries: now }] as Props[]) {
        await again({ entries: [stored()], ...props });
        expect(controls.notice?.text).toBe(text);
      }
      await again({ entityId: 'vacuum.other', epoch: 2, entries: [] });
      expect(controls.notice).toBeNull();
      await again({ epoch: 2, entries: now });
      expect(controls.notice?.text).toBe(text);
      // Of another clean: that is not what Cancel forgets.
      await settle(() => controls.forget('another'));
      expect(controls.notice?.text).toBe(text);
      await settle(() => controls.forget(id));
      expect(controls.notice).toBeNull();
    });

    it('keeps it for its entry without a draft, until that is another one or gone', async () => {
      const off = stored({ version: 'v2', time: '06:10', state: 'off' });
      for (const next of [[stored({ version: 'v3' })], []]) {
        await again({ entries: [stored()] });
        await save(edited);
        await answer(ws.calls.length - 1, { code: 'ok', schedule: off });
        await again({ entries: [off] });
        await again({ entries: [off], epoch: 1 });
        await again({ entityId: 'vacuum.other' });
        await again({ entries: [off] });
        expect(controls.notice).toMatchObject({ id: 'a', text: OFF_NOW });
        await again({ entries: next });
        expect(controls.notice).toBeNull();
      }
    });

    it('is of the version that its answer read: a later one in the list by then takes it away', async () => {
      const off = stored({ version: 'v2', time: '06:10', state: 'off' });
      const later = [stored({ version: 'v3', time: '09:00' })];
      await again({ entries: [stored()] });
      await save(edited);
      await again({ entries: later });
      await answer(0, { code: 'ok', schedule: off });
      expect(controls.notice).toBeNull();
      // The list of before the Save says nothing yet, and any but the read one after it does.
      for (const [entries, text] of [[[off], OFF_NOW], [later, null]] as const) {
        keeps = {};
        await again({ entries: [stored()] });
        await save(edited);
        await answer(ws.calls.length - 1, { code: 'ok', schedule: off });
        expect(controls.notice?.text).toBe(OFF_NOW);
        await again({ entries: [...entries] });
        expect(controls.notice?.text ?? null).toBe(text);
      }
    });

    it('is told to the card that is there now: after it was taken off and put back', async () => {
      const own = { entries: [stored()] };
      await again(own);
      await save(edited);
      await act(() => render(null, target));
      expect(keepOf().card).toBeUndefined();
      await again(own);
      expect(controls.sending).not.toBeNull();
      await answer(0, { code: 'timeout' });
      expect([controls.sending, controls.notice?.text]).toEqual([null, SAID]);
      // A switch too, whose notice is not kept beside the draft.
      await send(OFF);
      await act(() => render(null, target));
      await again(own);
      await answer(1, { code: 'refused', reason: 'robot_busy' });
      expect([controls.sending, controls.notice?.text]).toEqual([null, "The vacuum is busy now. Try again when it's free."]);
    });

    it('is told to the card also after a visit to another vacuum, and to nobody while it is away', async () => {
      const own = { entries: [stored()] };
      await again(own);
      await save(edited);
      await again({ entityId: 'vacuum.other' });
      expect([keepOf().card, keepOf('vacuum.other').card]).toEqual([undefined, expect.anything()]);
      await again(own);
      expect(keepOf('vacuum.other').card).toBeUndefined();
      await answer(0, { code: 'timeout' });
      expect([controls.sending, controls.notice?.text]).toEqual([null, SAID]);
    });

    it('keeps it for a new clean that the list has not yet, until the next one lacks it', async () => {
      const off = stored({ id: '5', version: 'v2', time: '06:10', state: 'off' });
      for (const lists of [[[stored()]], [[stored(), off], [stored()]]]) {
        keeps = {};
        await again({ entries: [stored()] });
        await save(added);
        await answer(ws.calls.length - 1, { code: 'ok', schedule: off });
        for (const entries of lists) {
          expect(controls.notice).toMatchObject({ id: '5', text: OFF_NOW });
          await again({ status: 'reading', entries: [stored()] });
          expect(controls.notice).toMatchObject({ id: '5', text: OFF_NOW });
          await again({ entries });
        }
        expect(controls.notice).toBeNull();
      }
    });

    it('gives way to a change of its entry by the user, and comes back after one of another entry', async () => {
      const entries = [stored(), stored({ id: 'b' })];
      await again({ entries });
      await save(added);
      await answer(0, { code: 'timeout' });
      await send({ ...OFF, schedule: 'b' });
      expect(controls.notice).toMatchObject({ id: '5', text: SAID });
      await answer(1, { code: 'refused', reason: 'robot_busy' });
      expect(controls.notice).toMatchObject({ id: 'b' });
      await again({ entries, epoch: 1 });
      expect(controls.notice).toMatchObject({ id: '5', text: SAID });
      await send({ ...DELETE, schedule: '5' });
      await answer(2, { code: 'ok' });
      expect(controls.notice).toBeNull();
    });

    it('is heard also while the card shows another vacuum', async () => {
      await save(edited);
      await again({ entityId: 'vacuum.other', entries: [stored({ version: 'zz' })] });
      await answer(0, { code: 'timeout' });
      expect(controls.notice).toBeNull();
      await again({ entries: [stored()] });
      expect(controls.notice?.text).toBe(SAID);
    });

    it('stays out through a change on another vacuum, and nothing of its own vacuum is sent twice', async () => {
      await save(edited);
      await again({ entityId: 'vacuum.other' });
      await send(OFF);
      await answer(1, { code: 'ok' });
      await again();
      expect(controls.sending).toEqual({ id: 'a', action: 'save_schedule' });
      await save(edited);
      expect(ws.calls).toHaveLength(2);
      await answer(0, { code: 'timeout' });
      expect([controls.sending, controls.notice?.text]).toEqual([null, SAID]);
    });

    describe('that is done once the vacuum has it so', () => {
      const asked = { version: 'v2', time: '06:10' };
      it.each<[string, HeldDraft, Partial<ScheduleEntry>, string | null]>([
        ['on', edited, asked, null],
        ['off', edited, { ...asked, state: 'off' }, OFF_NOW],
        ['a new one', added, { ...asked, id: '5' }, null],
        ['a new one, off', added, { ...asked, id: '5', state: 'off' }, OFF_NOW],
      ])('by a push after a silence, or by the answer: %s', async (_name, held, more, text) => {
        const now = stored(more);
        const { id } = held.draft;
        const first = id === 'a' ? [] : [stored({ time: '01:00' })];
        const before = [...first, ...(id === 'a' ? [stored()] : [])];
        const done = () => expect([keepOf().draft, keepOf().open, controls.notice?.text ?? null]).toEqual([null, id, text]);
        // The push after the answer.
        await again({ entries: before });
        await save(held);
        await answer(0, { code: 'timeout' });
        expect(keepOf().draft).toBe(held);
        await again({ entries: [...first, now], epoch: 1 });
        done();
        // The push before it.
        keeps = {};
        await again({ entries: before });
        await save(held);
        await again({ entries: [...first, now] });
        expect(keepOf().draft).toBe(held);
        await answer(1, { code: 'timeout' });
        done();
        // The answer alone, also to the next Save, which was refused as the version is another one.
        for (const code of [{ code: 'timeout' }, { code: 'refused', reason: 'settings_changed' }]) {
          keeps = {};
          await again({ entries: before });
          await save(held);
          await answer(ws.calls.length - 1, { ...code, schedule: now });
          done();
        }
      });

      it.each<[string, Partial<ScheduleEntry>]>([
        ['another time', { time: '06:11' }],
        ['another day', { days: [1] }],
        ['other settings', { values: { ...stored().values!, fan: 104 } }],
        ['a room', { map: 0, rooms: [{ id: 1, name: null, on_map: true }] }],
        ['what cannot be read', { edit: 'none', values: null }],
      ])('but not with %s', async (_name, more) => {
        await again({ entries: [stored()] });
        await save(edited);
        await answer(0, { code: 'timeout' });
        await again({ entries: [stored({ ...asked, ...more })] });
        expect([keepOf().draft, controls.notice?.text]).toEqual([edited, SAID]);
      });

      it.each<[string, string, boolean]>([
        ['the date that was sent, also once that has passed', '12-08', true],
        ['another date', '12-09', false],
      ])('or not, where it runs once: %s', async (_name, date, done) => {
        const now = { date: '2026-12-07', time: '20:30', weekday: 1, second: 0 };
        const held: HeldDraft = { from, draft: { ...from, time: '06:10', once: true } };
        const entry = stored({ ...asked, days: null, date });
        for (const later of [{}, { schedule: entry }]) {
          keeps = {};
          await again({ entries: [stored()] });
          keepOf().draft = held;
          await settle(() => void controls.send(saveCall(held.draft, null, now), (told) => {
            keepOf().draft = afterSave(held, told, MODES, null, 77);
          }));
          await answer(ws.calls.length - 1, { code: 'timeout', ...later });
          await again({ entries: [entry] });
          expect(keepOf().draft).toBe(done ? null : held);
        }
      });

      it('or that runs once on the nearest date, where somebody else saved it', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T19:30:00Z') });
        const held: HeldDraft = { from, draft: { ...from, time: '06:10', once: true } };
        keepOf().draft = held;
        await again({ zone: 'Europe/Warsaw', entries: [stored({ ...asked, days: null, date: '12-07' })] });
        expect(keepOf().draft).toBe(held);
        await again({ zone: 'Europe/Warsaw', entries: [stored({ ...asked, days: null, date: '12-08' })] });
        expect(keepOf().draft).toBeNull();
        vi.useRealTimers();
      });

      it('but not with a room more, which the map and so the form do not have', async () => {
        grid = gridOf(commands.answers.map_rooms.example)!;
        const room = (id: number) => ({ id, name: null, on_map: true });
        const inRooms = (...ids: number[]) => stored({ ...asked, map: 0, rooms: ids.map(room) });
        const was = draftOf(inRooms(1), grid);
        const held = { draft: { ...was, version: 'v1' }, from: { ...from, whole: false } };
        keepOf().draft = held;
        await again({ entries: [inRooms(1, 99)] });
        expect(keepOf().draft).toBe(held);
        await again({ entries: [inRooms(1)] });
        expect(keepOf().draft).toBeNull();
        grid = null;
      });

      it.each(['the list', 'the answer'])('but not by the clean of before, stored at another time and still on: %s first', async (first) => {
        const elsewhere = [stored({ version: 'v2', time: '09:00' })];
        await again({ entries: [stored()] });
        await save(untouched);
        if (first === 'the list') {
          await again({ entries: elsewhere });
        }
        await answer(0, { code: 'saved_differently', differs: 'time_or_place', schedule: elsewhere[0] });
        const holds = () => {
          expect(keepOf().draft?.draft).toMatchObject({ version: 'v2', time: '17:30' });
          expect(controls.notice?.text).toMatch(/Delete this clean\.$/);
        };
        holds();
        await again({ entries: elsewhere });
        holds();
      });

      it('also one that was only to be turned on, but no form that was only shown', async () => {
        const [off, on] = [stored({ state: 'off' }), stored({ version: 'v2' })];
        const lines = () => vi.mocked(console.debug).mock.calls.join('\n');
        const shown = { draft: draftOf(off, null), from: draftOf(off, null) };
        await again({ entries: [off] });
        keepOf().draft = shown;
        await again({ entries: [on] });
        expect([keepOf().draft, keepOf().open]).toEqual([shown, null]);
        // Refused for another reason: nothing of it was stored.
        await again({ entries: [off] });
        await save(shown);
        await answer(0, { code: 'busy' });
        await again({ entries: [on] });
        expect([keepOf().draft, keepOf().open, controls.notice]).toEqual([shown, null, null]);
        expect(lines()).not.toContain('the form is done');
        for (const unsure of [{ code: 'timeout' }, { code: 'failed' }, { code: 'saved_differently', differs: 'time_or_place', schedule: null }]) {
          keeps = {};
          await again({ entries: [off] });
          await save(shown);
          await answer(ws.calls.length - 1, unsure);
          expect(controls.notice).not.toBeNull();
          await again({ entries: [on] });
          expect([keepOf().draft, keepOf().open, controls.notice]).toEqual([null, 'a', null]);
        }
        expect(lines()).toContain('the form is done');
      });

      it('and says nothing where nothing was saved', async () => {
        keepOf().draft = edited;
        await again({ entries: [stored({ ...asked, state: 'off' })] });
        expect([keepOf().draft, controls.notice]).toEqual([null, null]);
      });

      it('but not one that was only to be turned on and is still off', async () => {
        const off = stored({ version: 'v2', state: 'off' });
        await again({ entries: [stored({ state: 'off' })] });
        await save(untouched);
        await answer(0, { code: 'refused', reason: 'settings_changed', schedule: off });
        await again({ entries: [off] });
        expect(controls.notice?.text).toBe('The schedule changed meanwhile, so nothing was saved. Check it and save again.');
      });
    });

    it('tells where its sentence is of what the vacuum has', async () => {
      const cases: [ControlAnswer, boolean][] = [
        [{ code: 'refused', reason: 'settings_changed', schedule: stored({ version: 'v2', days: [5] }) }, true],
        [{ code: 'saved_differently', differs: 'time_or_place', schedule: stored({ version: 'v2', days: [5] }) }, true],
        [{ code: 'refused', reason: 'settings_changed', schedule: null }, false],
        [{ code: 'timeout' }, false],
      ];
      for (const [told, differs] of cases) {
        keeps = {};
        await again({ entries: [stored()] });
        await save(edited);
        await answer(ws.calls.length - 1, told);
        expect(controls.notice!.differs ?? false).toBe(differs);
      }
    });
  });

  it('logs what was sent and answered, and no schedule', async () => {
    await send({ ...OFF, schedule: '1766570000001', version: '74493407751456b8' });
    await send(DELETE);
    await answer(0, { code: 'refused', reason: 'robot_busy' });
    await send({ ...DELETE, schedule: '1766570000001' });
    await answer(1, { code: 'ok' });
    await send({ action: 'save_schedule', schedule: '1766570000001' } as SaveCall);
    await answer(2, { code: 'saved_differently', differs: 'settings' });
    const lines = vi.mocked(console.debug).mock.calls.map(([format, ...words]) =>
      words.reduce<string>((line, word) => line.replace('%s', String(word)), String(format)).replace('roborock-dashboard-card: ', ''));
    expect(lines).toEqual([
      'control switch_schedule: sending (off)',
      'control delete_schedule: not sent: another change is out',
      'control switch_schedule: answered refused robot_busy',
      'control delete_schedule: sending',
      'control delete_schedule: answered ok',
      'control save_schedule: sending',
      'control save_schedule: answered saved_differently settings',
    ]);
  });
});

describe('the draft of a clean', () => {
  const { requests, answers } = commands;
  const MODES = answers.schedules.examples.ok.modes as RoomModeSettings[];
  /** Of a vacuum that keeps no passes: they cannot be chosen. */
  const ONE_PASS = [
    ...answers.schedules.one_pass.modes,
    ...MODES.slice(0, 2).map(({ mode, settings }) => ({
      mode,
      settings: settings.map((row) => (row.key === 'passes' ? { ...row, options: [] } : row)),
    })),
  ] as RoomModeSettings[];
  const NOW = 1766570000099;
  const MAP = answers.map_rooms.example;
  const GRID = gridOf(MAP)!;
  const REDRAWN = gridOf({ ...MAP, version: 'ffffffffffffffff' })!;
  const UPSTAIRS = gridOf({ ...MAP, map: 1 })!;
  const VALUES: RoomValues = { mode: 'vac_and_mop', fan: 103, water: 203, route: 300, passes: 1 };
  const SMART: RoomValues = { mode: 'smart_mode', fan: 110, water: 209, route: 306, passes: 1 };
  const room = (id: number, on_map: boolean | null = true) => ({ id, name: `Room ${id}`, on_map });
  const entryOf = (more: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
    id: '1766570000001', version: '74493407751456b8', state: 'on', kind: 'clean', time: '17:30', days: [1, 3], date: null,
    map: null, map_name: null, rooms: [], values: VALUES, edit: 'all', blocked: null, ...more,
  });
  const inRooms = (more: Partial<ScheduleEntry> = {}) => entryOf({ map: 0, rooms: [room(3), room(1)], ...more });
  const fresh = newDraft(MODES, NOW);
  /** A new one that can be saved. */
  const ready: ScheduleDraft = { ...fresh, time: '07:05', days: [6, 0] };
  const roomsOnly: ScheduleDraft = { ...ready, whole: false };

  it('is new: no time, no day, the whole home by the defaults', () => {
    expect(fresh).toEqual({
      id: '1766570000099', version: null, time: '', once: false, days: [], whole: true, rooms: [], grid: null,
      values: { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 }, only: null,
    });
    expect(newDraft(MODES.slice(4), NOW).values.mode).toBe('vacuum');
    expect(() => newDraft([], NOW)).toThrow();
  });

  it('is of an entry, with the rooms that are still on the map', () => {
    expect(draftOf(entryOf(), GRID)).toEqual({
      id: '1766570000001', version: '74493407751456b8', time: '17:30', once: false, days: [1, 3], whole: true, rooms: [], grid: null,
      values: VALUES, only: null,
    });
    expect(draftOf(entryOf({ edit: 'time' }), GRID).only).toBe('time');
    // One that runs once has no days of the week, and its date is not kept: Save takes the nearest one.
    expect(draftOf(entryOf({ days: null, date: '12-24' }), GRID)).toMatchObject({ once: true, days: [], time: '17:30' });
    const some = draftOf(inRooms({ rooms: [room(3), room(2, false), room(1), room(30)] }), GRID);
    expect([some.whole, some.rooms, draftRooms(some, GRID)]).toEqual([false, [3, 1], [3, 1]]);
    expect(problemOf(some, [], GRID)).toBeNull();
  });

  it.each([
    ['all its rooms are gone', inRooms({ rooms: [room(1, false)] }), GRID],
    ['the vacuum no longer accepts it', inRooms({ state: 'disable' }), GRID],
    ['it is of another map', inRooms(), UPSTAIRS],
    ['the map is not known', inRooms(), null],
  ])('stays one of rooms, without any, where %s', (_, entry, grid) => {
    const draft = draftOf(entry, grid);
    expect([draft.whole, draft.rooms, draft.grid]).toEqual([false, [], null]);
    expect(problemOf(draft, [], grid)).toBe('rooms');
    expect(() => saveCall(draft, grid)).toThrow();
  });

  it.each([{ edit: 'none' as const }, { time: null }, { rooms: null }, { values: null }])('is none of an entry with %o', (more) => {
    expect(() => draftOf(entryOf(more), GRID)).toThrow('cannot be edited');
  });

  it('takes the rooms of its entry once the map is known, and only then', () => {
    const entry = inRooms();
    const early = { ...draftOf(entry, null), time: '18:00' };
    expect(withEntryRooms(early, entry, null)).toBe(early);
    expect(withEntryRooms(early, entry, UPSTAIRS)).toBe(early);
    expect(withEntryRooms(early, { ...entry, version: 'another' }, GRID)).toBe(early);
    expect(withEntryRooms(fresh, entry, GRID)).toBe(fresh);
    const laid = withEntryRooms(early, entry, GRID);
    expect(laid).toEqual({ ...draftOf(entry, GRID), time: '18:00' });
    // Not again, once the user took them all away.
    const none = withRoom(withRoom(laid, 1, GRID), 3, GRID);
    expect(none.rooms).toEqual([]);
    expect(withEntryRooms(none, entry, GRID)).toBe(none);
  });

  it('has only rooms of the map and of the version they were chosen on', () => {
    const draft = withRoom(withRoom(roomsOnly, 2, GRID), 1, GRID);
    expect(draftRooms(draft, GRID)).toEqual([2, 1]);
    for (const grid of [REDRAWN, UPSTAIRS, null]) {
      expect(draftRooms(draft, grid)).toEqual([]);
      expect(problemOf(draft, [], grid)).toBe('grid');
      expect(() => saveCall(draft, grid)).toThrow();
    }
    expect(draftRooms(withRoom(draft, 3, REDRAWN), REDRAWN)).toEqual([3]);
    // The whole home needs no map.
    expect(problemOf({ ...draft, whole: true }, [], null)).toBeNull();
  });

  it('keeps the passes of its entry where none can be chosen, but in the modes that go once', () => {
    const from = draftOf(entryOf({ values: { ...VALUES, passes: 2 } }), GRID);
    const choose = (draft: ScheduleDraft, key: SettingKey, option: string) => withSetting(draft, from, key, option, ONE_PASS);
    expect(choose(from, 'fan', '104').values).toEqual({ ...VALUES, fan: 104, passes: 2 });
    expect(choose(from, 'mode', 'vacuum').values).toMatchObject({ mode: 'vacuum', water: 200, passes: 2 });
    for (const mode of ['vac_then_mop', 'smart_mode']) {
      const once = choose(from, 'mode', mode);
      expect(once.values).toMatchObject({ mode, passes: 1 });
      expect(choose(once, 'mode', 'vac_and_mop').values.passes).toBe(2);
    }
    const smart = choose(from, 'mode', 'smart_mode');
    expect(withPlace(smart, from, false, ONE_PASS).values).toMatchObject({ mode: 'vac_and_mop', passes: 2 });
    const plain = newDraft(ONE_PASS, NOW);
    expect(withSetting(plain, plain, 'mode', 'mop', ONE_PASS).values.passes).toBe(1);
  });

  it('takes the chosen passes where they can be chosen, not those of its entry', () => {
    const from = draftOf(entryOf({ values: { ...VALUES, passes: 2 } }), GRID);
    const once = withSetting(from, from, 'passes', '1', MODES);
    expect(withSetting(once, from, 'mode', 'vacuum', MODES).values.passes).toBe(1);
  });

  it('leaves SmartPlan with the whole home, and nothing else', () => {
    const smart = withSetting(fresh, fresh, 'mode', 'smart_mode', MODES);
    expect(smart.values).toEqual(SMART);
    const rooms = withPlace(smart, fresh, false, MODES);
    expect([rooms.whole, rooms.values]).toEqual([false, fresh.values]);
    expect(withSetting(rooms, fresh, 'mode', 'smart_mode', MODES).values).toEqual(fresh.values);
    expect([modesFor(true, MODES), modesFor(false, MODES)]).toEqual([MODES, MODES.slice(1)]);
    const chosen = withRoom({ ...rooms, values: VALUES }, 2, GRID);
    const back = withPlace(withPlace(chosen, fresh, true, MODES), fresh, false, MODES);
    expect(back).toEqual(chosen);
  });

  it('is changed by what it would save, not by the order of it', () => {
    const from = draftOf(inRooms(), GRID);
    expect(changed(from, from)).toBe(false);
    expect(changed({ ...from, days: [3, 1], rooms: [1, 3] }, from)).toBe(false);
    for (const more of [{ time: '17:31' }, { days: [1] }, { whole: true }, { rooms: [1] }, { values: { ...VALUES, fan: 104 } }]) {
      expect(changed({ ...from, ...more }, from)).toBe(true);
    }
    // Nor are the days that one that runs once does not have, and it is another clean than one with days.
    const once = { ...from, once: true };
    expect([changed(once, from), changed(from, once), changed({ ...once, days: [] }, once)]).toEqual([true, true, false]);
    // Rooms chosen and left again are nothing that the whole home saves.
    expect(changed(withRoom(ready, 1, GRID), ready)).toBe(false);
  });

  const ten = Array.from({ length: 10 }, (_, index) => entryOf({ id: `${index}`, time: '10:00', days: [index % 7] }));

  it('waits for a time and a day, then for a room', () => {
    for (const draft of [{ ...ready, time: '' }, { ...ready, days: [] }, { ...roomsOnly, time: '' }]) {
      expect(problemOf(draft, [], GRID)).toBe('when');
      expect(() => saveCall(draft, GRID)).toThrow();
    }
    expect(problemOf({ ...roomsOnly, time: '10:00' }, ten, GRID)).toBe('rooms');
    // Never the whole home instead.
    expect(() => saveCall(roomsOnly, GRID)).toThrow();
    expect(problemOf(ready, [], GRID)).toBeNull();
  });

  /** A Thursday, the evening of the last day of the year. */
  const EVENING = { date: '2026-12-31', time: '20:30', weekday: 4, second: 0 };

  it('waits, where it runs once, for a time and the clock of the vacuum, never for a day', () => {
    const once = { ...ready, once: true, days: [] };
    expect(problemOf(once, [], GRID, EVENING)).toBeNull();
    expect(problemOf({ ...once, time: '' }, [], GRID, EVENING)).toBe('when');
    // Also with no time yet: choosing one would not help.
    for (const draft of [once, { ...once, time: '' }]) {
      expect(problemOf(draft, [], GRID, null)).toBe('zone');
      expect(() => saveCall(draft, GRID, null)).toThrow();
    }
    expect(problemOf({ ...once, once: false, days: [1] }, [], GRID, null)).toBeNull();
  });

  it('counts a clean that runs once by the day of the week of its date, while that is to come', () => {
    const at = (more: Partial<ScheduleEntry>) => entryOf({ id: 'other', time: '07:05', ...more });
    const once = { ...ready, once: true, days: [] };
    // Tomorrow, a Friday.
    expect(problemOf(once, [at({ days: [5] })], GRID, EVENING)).toEqual({ overlaps: [5] });
    expect(problemOf(once, [at({ days: [4, 6] })], GRID, EVENING)).toBeNull();
    const other = at({ days: null, date: '01-01' });
    expect(problemOf(once, [other], GRID, EVENING)).toEqual({ overlaps: [5] });
    expect(problemOf({ ...ready, days: [4, 5] }, [other], GRID, EVENING)).toEqual({ overlaps: [5] });
    expect(problemOf({ ...ready, days: [4] }, [other], GRID, EVENING)).toBeNull();
    // Later today it counts, earlier today and of another date it does not run any more.
    const late = { ...ready, time: '21:00', days: [0, 1, 2, 3, 4, 5, 6] };
    expect(problemOf(late, [at({ time: '21:00', days: null, date: '12-31' })], GRID, EVENING)).toEqual({ overlaps: [4] });
    expect(problemOf({ ...ready, days: [6] }, [at({ days: null, date: '01-02' })], GRID, EVENING)).toEqual({ overlaps: [6] });
    for (const date of ['12-31', '12-30', '01-03']) {
      expect(problemOf({ ...late, time: '07:05' }, [at({ days: null, date })], GRID, EVENING)).toBeNull();
    }
    expect(problemOf({ ...ready, days: [5] }, [other], GRID, null)).toBeNull();
  });

  it('names the days on which another clean is set for its time, on or off', () => {
    const draft = { ...ready, days: [6, 3, 1, 0] };
    const at = (more: Partial<ScheduleEntry>) => entryOf({ id: 'other', time: '07:05', ...more });
    const problem = (...entries: ScheduleEntry[]) => problemOf(draft, entries, GRID);
    expect(problem(at({ days: [1, 2] }), at({ id: 'third', state: 'off', days: [2, 6] }))).toEqual({ overlaps: [1, 6] });
    expect(problem(at({ days: [2] }), at({ time: '07:06' }), at({ time: null, days: null }), at({ days: null, date: '12-24' }))).toBeNull();
    // Its own entry is no other one.
    expect(problem(at({ id: draft.id }))).toBeNull();
    // Before a full schedule, and before rooms of an older map.
    expect(problemOf({ ...draft, time: '10:00' }, ten, GRID)).toEqual({ overlaps: [0, 1, 3, 6] });
    expect(problemOf(withRoom({ ...draft, whole: false }, 1, REDRAWN), [at({ days: [1] })], GRID)).toEqual({ overlaps: [1] });
  });

  it('does not count a patrol as another clean, but one that is not accepted', () => {
    const at = (more: Partial<ScheduleEntry>) => entryOf({ id: 'other', time: '07:05', days: [6], ...more });
    expect(problemOf(ready, [at({ kind: 'patrol' })], GRID)).toBeNull();
    expect(problemOf(ready, [at({ state: 'disable' })], GRID)).toEqual({ overlaps: [6] });
  });

  it('cannot be saved once its entry cannot be edited, as after a change of the map', () => {
    const entry = inRooms();
    const locked = inRooms({ edit: 'none', rooms: [room(3, null), room(1, null)] });
    const draft = draftOf(entry, GRID);
    const again = withRoom(draft, 2, UPSTAIRS);
    for (const one of [draft, again, withPlace(again, draft, true, MODES), { ...draft, time: '' }]) {
      expect(problemOf(one, [locked], UPSTAIRS)).toBe('not_editable');
    }
    expect(problemOf(again, [entry], UPSTAIRS)).toBeNull();
    // Another version is for the save to refuse, and a new clean has no entry.
    expect(problemOf(again, [{ ...locked, version: 'another' }], UPSTAIRS)).toBeNull();
    expect(problemOf(ready, [locked], UPSTAIRS)).toBeNull();
  });

  it('changes only its time and days where no more may be changed', () => {
    const custom: RoomValues = { mode: 'custom', fan: 106, water: 204, route: 302, passes: 1 };
    const draft = draftOf(entryOf({ edit: 'time', values: custom }), GRID);
    expect(withPlace(draft, draft, false, MODES)).toBe(draft);
    expect(withRoom(draft, 1, GRID)).toBe(draft);
    expect(withSetting(draft, draft, 'mode', 'mop', MODES)).toBe(draft);
    expect(withSetting(draft, draft, 'fan', '104', MODES)).toBe(draft);
  });

  it('never has SmartPlan for rooms, also while no modes are known', () => {
    const smart = { ...ready, values: SMART };
    expect(withPlace(smart, smart, false, [])).toBe(smart);
    expect(withSetting(ready, ready, 'fan', '104', [])).toBe(ready);
    expect(saveCall(smart, GRID).place).toEqual({ kind: 'whole_home' });
    expect(() => saveCall(withRoom({ ...smart, whole: false }, 1, GRID), GRID)).toThrow();
  });

  it('follows its entry and the map while the user changed nothing, and stays once they did', () => {
    const entry = inRooms();
    const from = draftOf(entry, GRID);
    const held = { draft: from, from };
    expect(heldNow(held, entry, GRID)).toBe(held);
    const redrawn = heldNow(held, entry, REDRAWN);
    expect(redrawn).toEqual({ draft: draftOf(entry, REDRAWN), from: draftOf(entry, REDRAWN) });
    expect(problemOf(redrawn.draft, [entry], REDRAWN)).toBeNull();
    const newer = { ...entry, version: 'another', time: '19:00' };
    expect(heldNow(held, newer, GRID).draft).toMatchObject({ version: 'another', time: '19:00' });
    expect(heldNow(held, { ...entry, edit: 'none' }, UPSTAIRS)).toBe(held);
    expect(heldNow(held, { ...entry, id: 'other' }, GRID)).toBe(held);
    const mine = { draft: { ...from, time: '18:00' }, from };
    expect(heldNow(mine, newer, REDRAWN)).toBe(mine);
    // Opened before the map was known: its rooms are no change of the user's.
    const early = draftOf(entry, null);
    expect(heldNow({ draft: { ...early, time: '18:00' }, from: early }, entry, GRID)).toEqual(mine);
  });

  it('has no place beside ten others, patrols not counted', () => {
    expect(problemOf(ready, ten, GRID)).toBe('full');
    expect(problemOf(withRoom(roomsOnly, 1, REDRAWN), ten, GRID)).toBe('full');
    expect(problemOf(ready, ten.slice(1), GRID)).toBeNull();
    expect(problemOf(ready, [...ten.slice(1), entryOf({ id: 'patrol', kind: 'patrol' })], GRID)).toBeNull();
    // Stored already, though its answer was lost; and an edit adds none.
    expect(problemOf({ ...ready, id: '3' }, ten, GRID)).toBeNull();
    const full = [...ten, entryOf({ id: 'eleventh' })];
    expect(problemOf({ ...draftOf(full[3], GRID), time: '11:00' }, full, GRID)).toBeNull();
  });

  it('saves as the integration expects', () => {
    const answered = { type: 'roborock_dashboard/control', entity_id: 'vacuum.robot' };
    const edit = { ...draftOf(entryOf(), GRID), time: '17:43', days: [5, 1, 2, 4, 3], values: fresh.values };
    expect({ ...answered, ...saveCall(edit, null) }).toEqual(requests.control_save_schedule);
    const rooms = requests.control_save_schedule_rooms;
    const draft: ScheduleDraft = { ...withRoom(withRoom(roomsOnly, 3, GRID), 2, GRID), id: rooms.schedule, values: rooms.values };
    expect({ ...answered, ...saveCall(draft, GRID) }).toEqual(rooms);
    const once = requests.control_save_schedule_once;
    // It keeps the days that were chosen before, and does not send them.
    const now = { date: '2026-12-07', time: '20:30', weekday: 1, second: 0 };
    expect({ ...answered, ...saveCall({ ...ready, id: once.schedule, time: once.time, once: true }, GRID, now) }).toEqual(once);
  });

  it('is the same clean through every change, and again after a save without an answer', () => {
    let draft = withPlace(fresh, fresh, false, MODES);
    draft = withRoom(withSetting(draft, fresh, 'mode', 'mop', MODES), 1, GRID);
    draft = { ...draft, time: '07:05', days: toggled(draft.days, 1) };
    expect(saveCall(draft, GRID)).toMatchObject({ schedule: '1766570000099', version: null });
    // It may be in the list by then.
    expect(problemOf(draft, [inRooms({ id: draft.id, time: '07:05', days: [1] })], GRID)).toBeNull();
  });
});

describe('the draft after its Save', () => {
  const MODES = commands.answers.schedules.examples.ok.modes as RoomModeSettings[];
  const ONE_PASS = MODES.map(({ mode, settings }) => ({
    mode, settings: settings.map((row) => (row.key === 'passes' ? { ...row, options: [] } : row)),
  }));
  const LATER = 1766570000500;
  const GRID = gridOf(commands.answers.map_rooms.example)!;
  const VALUES: RoomValues = { mode: 'vac_and_mop', fan: 103, water: 203, route: 300, passes: 2 };
  const entryOf = (more: Partial<ScheduleEntry> = {}): ScheduleEntry => ({
    id: '1766570000001', version: '74493407751456b8', state: 'on', kind: 'clean', time: '17:30', days: [1, 3], date: null,
    map: 0, map_name: null, rooms: [{ id: 1, name: 'Room 1', on_map: true }], values: VALUES, edit: 'all', blocked: null, ...more,
  });
  const from = draftOf(entryOf(), GRID);
  /** The user chose another time and one more room. */
  const edited: HeldDraft = { from, draft: { ...from, time: '06:10', rooms: [1, 2] } };
  const blank = newDraft(MODES, 1766570000099);
  const added: HeldDraft = { from: blank, draft: { ...blank, time: '06:10', days: [2], whole: false, rooms: [2], grid: from.grid } };
  const after = (held: HeldDraft, answer: ControlAnswer | ControlRejected, modes: readonly RoomModeSettings[] = MODES) =>
    afterSave(held, answer, modes, GRID, LATER);
  const refused = (schedule?: ScheduleEntry | null): ControlAnswer =>
    ({ code: 'refused', reason: 'settings_changed', ...(schedule !== undefined && { schedule }) });
  const elsewhere = (schedule?: ScheduleEntry): ControlAnswer => ({ ...refused(schedule), code: 'saved_differently', differs: 'time_or_place' });
  const other = entryOf({ version: 'ffff', state: 'off', time: '09:00', rooms: [] });

  it.each<[string, ControlAnswer]>([
    ['ok', { code: 'ok', schedule: other }],
    ['ok without its entry', { code: 'ok' }],
    ['other settings', { code: 'saved_differently', differs: 'settings', schedule: other }],
  ])('is gone once it is saved: %s', (_name, answer) => {
    expect([after(edited, answer), after(added, answer)]).toEqual([null, null]);
  });

  it.each<[string, ControlAnswer | ControlRejected]>([
    // What these read may be from before the write.
    ...(['timeout', 'failed'] as const).flatMap((code): [string, ControlAnswer][] => [
      [code, { code }], [`${code}, none`, { code, schedule: null }], [`${code}, another`, { code, schedule: other }],
    ]),
    ['rejected', { code: 'rejected', error: 'connection_lost' }],
    ['changed, not told to what', refused()],
    ['elsewhere, not told where', elsewhere()],
    ['a difference of a newer integration', { code: 'saved_differently', schedule: other }],
    ['busy', { code: 'busy' }],
    ['another reason', { code: 'refused', reason: 'not_offered', schedule: other }],
  ])('stays the same clean: %s', (_name, answer) => {
    expect(after(edited, answer)).toBe(edited);
    expect(after(added, answer)).toBe(added);
  });

  it.each<[string, (entry: ScheduleEntry) => ControlAnswer]>([['changed meanwhile', refused], ['stored elsewhere', elsewhere]])(
    'becomes a change of what the vacuum has, with all that was set: %s',
    (_name, answer) => {
      for (const held of [edited, added]) {
        const entry = { ...other, id: held.draft.id };
        const next = after(held, answer(entry))!;
        expect(next).toEqual({ draft: { ...held.draft, version: 'ffff' }, from: draftOf(entry, GRID) });
        expect(changed(next.draft, next.from)).toBe(true);
        expect(saveCall(next.draft, GRID)).toMatchObject({ schedule: held.draft.id, version: 'ffff', time: '06:10', place: { segments: held.draft.rooms } });
      }
    },
  );

  it('is that of the clean of now where the user had changed nothing, but keeps what was to be stored', () => {
    const entry = { ...other, id: from.id };
    const untouched = { draft: from, from };
    const now = draftOf(entry, GRID);
    expect(after(untouched, refused(entry))).toEqual({ draft: now, from: now });
    expect(after(untouched, elsewhere(entry))).toEqual({ draft: { ...from, version: 'ffff' }, from: now });
  });

  it('is a new clean once its own is gone', () => {
    const next = after(edited, refused(null))!;
    expect(next.from).toEqual(newDraft(MODES, LATER));
    expect(next.draft).toEqual({ ...edited.draft, id: String(LATER), version: null });
    expect(after(edited, refused(null), ONE_PASS)!.draft.values).toEqual({ ...VALUES, passes: 1 });
  });

  it('has the passes that the vacuum has now, where they cannot be chosen', () => {
    const once = { ...other, values: { ...VALUES, passes: 1 } };
    expect(after(edited, refused(once), ONE_PASS)!.draft.values).toEqual({ ...VALUES, passes: 1 });
    expect(after(edited, refused(once))!.draft.values).toEqual(VALUES);
  });

  it('keeps only the time and the days where no more may be changed, or could be', () => {
    const custom = { ...other, edit: 'time' as const, values: { ...VALUES, mode: 'custom' } };
    const timed = { ...draftOf(custom, GRID), time: '06:10' };
    expect(after(edited, refused(custom))!.draft).toEqual(timed);
    const held = { draft: { ...timed, version: 'eeee' }, from: { ...draftOf(custom, GRID), version: 'eeee' } };
    expect(after(held, refused(other))!.draft).toEqual({ ...draftOf(other, GRID), time: '06:10' });
    expect(after(held, refused(null))!.draft).toEqual({ ...newDraft(MODES, LATER), time: '06:10', days: [1, 3] });
    const once = { ...held, draft: { ...held.draft, once: true, days: [] } };
    expect(after(once, refused(other))!.draft).toEqual({ ...draftOf(other, GRID), time: '06:10', once: true, days: [] });
    expect(after(once, refused(null))!.draft).toEqual({ ...newDraft(MODES, LATER), time: '06:10', once: true });
  });

  it('stays beside one that cannot be changed here, which is what keeps it from being saved', () => {
    const unread = entryOf({ version: '', state: null, kind: 'other', time: null, days: null, rooms: null, values: null, edit: 'none' });
    const next = after(edited, elsewhere(unread))!;
    expect(next).toEqual({ draft: { ...edited.draft, version: '' }, from });
    expect(problemOf(next.draft, [unread], GRID)).toBe('not_editable');
  });

  it('is without its rooms on another map, and those of its entry do not come back', () => {
    const next = after(edited, { code: 'refused', reason: 'map_changed', schedule: other })!;
    expect(next.draft).toEqual({ ...edited.draft, rooms: [] });
    expect(heldNow(next, entryOf(), GRID).draft.rooms).toEqual([]);
    expect(problemOf(next.draft, [], GRID)).toBe('rooms');
  });
});

describe('the nearest date of a draft', () => {
  const MODES = commands.answers.schedules.examples.ok.modes as RoomModeSettings[];
  const on = (days: number[], time: string) => ({ ...newDraft(MODES, 1), days, time });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is by the vacuum's day, with the browser on the next one", () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const now = new Date('2026-12-12T22:59:30Z');
    expect(now.getDate()).toBe(13);
    // 23:59 on a Saturday.
    const there = wallTime('Europe/Warsaw', now);
    expect(nearestDate(on([0, 6], '08:00'), there)).toBe('2026-12-13');
    expect(nearestDate(on([6], '08:00'), there)).toBe('2026-12-19');
    // The minute that has begun is over.
    expect(nearestDate(on([6], '23:59'), there)).toBe('2026-12-19');
    expect(nearestDate(on([5, 4], '23:59'), there)).toBe('2026-12-17');
  });

  it('is today for a time still to come, also at the end of a year', () => {
    const now = { date: '2026-12-31', time: '17:29', weekday: 4, second: 0 };
    expect(nearestDate(on([4], '17:30'), now)).toBe('2026-12-31');
    expect(nearestDate(on([5], '00:00'), now)).toBe('2027-01-01');
  });

  it('is today or tomorrow for one that runs once, whatever days were chosen before', () => {
    const once = (time: string, days: number[] = []) => ({ time, once: true, days });
    const now = { date: '2026-12-31', time: '17:29', weekday: 4, second: 0 };
    expect(nearestDate(once('17:31', [1]), now)).toBe('2026-12-31');
    // Another clean is set in time also a minute ahead: only once needs the two minutes.
    expect(nearestDate(on([4], '17:30'), now)).toBe('2026-12-31');
    for (const time of ['17:29', '00:00', '17:30']) {
      expect(nearestDate(once(time), now)).toBe('2027-01-01');
    }
    // 120 s are enough, less is not; right before midnight that is the day after tomorrow.
    expect(nearestDate(once('17:31'), { ...now, second: 0.5 })).toBe('2027-01-01');
    expect(nearestDate(once('17:32'), { ...now, second: 59 })).toBe('2026-12-31');
    const late = { ...now, time: '23:58' };
    expect([nearestDate(once('00:00'), late), nearestDate(once('00:00'), { ...late, second: 1 })]).toEqual(['2027-01-01', '2027-01-02']);
    expect([nearestDate(once(''), now), nearestDate(once('17:30'), null)]).toEqual([null, null]);
  });

  // The same table as in the integration.
  it.each(onceDates)('stores one that runs once at $time on $saves, and tells how far a stored date is, at $now', ({ now, time, saves, ahead }) => {
    const clock = wallTime('UTC', new Date(`${now}Z`))!;
    expect(nearestDate({ time, once: true, days: [] }, clock)).toBe(saves);
    expect(Object.fromEntries(Object.keys(ahead).map((date) => [date, daysAhead({ date, time }, clock)]))).toEqual(ahead);
  });

  it('is not known without a time, a day or the clock of the vacuum', () => {
    const now = { date: '2026-12-31', time: '17:29', weekday: 4, second: 0 };
    expect(nearestDate(on([], '17:30'), now)).toBeNull();
    expect(nearestDate(on([4], ''), now)).toBeNull();
    expect(nearestDate(on([4], '17:30'), null)).toBeNull();
  });
});
