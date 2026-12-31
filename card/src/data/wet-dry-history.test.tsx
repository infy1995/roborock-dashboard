import commands from '../../../tests/fixtures/websocket/commands.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import historyExample from '../../../tests/fixtures/websocket/wet_dry_history.json';
import statisticsExample from '../../../tests/fixtures/websocket/wet_dry_statistics.json';
import { render } from 'preact';
import { fakeConnection, fakeHass, mount, pendingWS, settle } from '../testing/fake-hass';
import { parseWetDry, type WetDryState } from './wet-dry';
import {
  parseWetDryHistory,
  parseWetDryStatistics,
  figuresMark,
  recordMark,
  useWetDryHistory,
  useWetDryStatistics,
  withFirst,
  type WetDryHistory,
} from './wet-dry-history';

const { requests, waiting } = commands.wet_dry;
const DEVICE = requests.wet_dry_history.device_id;
const [entry] = historyExample.entries;

/** An answer with entries of these keys. */
const page = (keys: string[], older = false, more: object = {}) => ({
  ...historyExample,
  older,
  entries: keys.map((key) => ({ ...entry, key })),
  ...more,
});
const keysOf = (history: WetDryHistory) => history.entries.map(({ key }) => key);

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('parseWetDryHistory', () => {
  const entries = (list: unknown[]) => parseWetDryHistory({ ...historyExample, entries: list })!.entries;

  it('waits on waiting, and on anything that is no answer', () => {
    for (const raw of [waiting, { state: 'new' }, null, undefined, 7, []]) {
      expect([parseWetDryHistory(raw), parseWetDryStatistics(raw)]).toEqual([null, null]);
    }
  });

  it('calls a state that it does not know, or that is not told, not known', () => {
    const [read] = entries([{ ...entry, self_clean: 'polished', drying: undefined }]);
    expect([read.self_clean, read.drying]).toEqual(['unknown', 'unknown']);
  });

  it('leaves out an entry without a key or a start, and one whose clean it cannot read', () => {
    const alone = historyExample.entries[3];
    const startless = { ...entry.clean, start: null };
    expect(
      entries([
        { ...entry, key: undefined },
        { ...entry, clean: startless },
        // Its self-clean would else pass for one that ran alone.
        { ...entry, clean: { ...entry.clean, kind: 'polishing' }, steps: alone.steps },
        { ...entry, clean: alone.steps[0] },
        { ...alone, steps: [] },
        { ...alone, steps: [{ ...alone.steps[0], start: 'soon' }] },
        3,
        alone,
      ]).map(({ key }) => key),
    ).toEqual([alone.key]);
  });
});

describe('parseWetDryHistory', () => {
  it('is not readable where it has entries of which none can be read', () => {
    const readable = (entries: unknown) => parseWetDryHistory({ ...historyExample, entries })!.readable;
    expect([readable([3, {}]), readable([3, historyExample.entries[0]]), readable([])]).toEqual([false, true, true]);
  });
});

describe('parseWetDryStatistics', () => {
  it('leaves out a period or figures that it cannot read in full', () => {
    const [week] = statisticsExample.weeks;
    const read = parseWetDryStatistics({
      ...statisticsExample,
      since: 'yesterday',
      recent_days: null,
      weeks: [{ ...week, start: '2026-99-01' }, { ...week, cleans: null }, week, null],
      months: null,
      recent: { ...statisticsExample.recent, known: null },
      total: { ...statisticsExample.total, seconds: '7' },
    })!;
    expect(read).toEqual({ ...read, since: null, recent_days: 30, weeks: [week], months: [], recent: null, total: null });
  });

  it('cannot be read without its day', () => {
    expect(parseWetDryStatistics({ ...statisticsExample, today: 5 })!.readable).toBe(false);
  });
});

describe('recordMark', () => {
  const ready = parseWetDry(docked, 0) as WetDryState;
  const mark = recordMark(ready);

  it('is null without a state, and stays with the times that count on', () => {
    expect(recordMark(null)).toBeNull();
    expect(recordMark({ ...ready, now: ready.now + 60, received: 9, phase_since: 5, battery: null })).toBe(mark);
  });

  it.each<[string, Partial<WetDryState>]>([
    ['another session', { session: { ...ready.last!.clean, end: null } }],
    ['the end of a step', { last: { ...ready.last!, steps: [{ ...ready.last!.steps[0], end: null }] } }],
    ['no last clean', { last: null }],
    ['a gap', { gap: !ready.gap }],
    ['a self-clean', { phase: 'self_cleaning' }],
    ['a self-clean that is paused', { phase: 'self_clean_paused' }],
    ['another word for the self-clean', { self_clean: { kind: 'unseen', from: 5, planned: null } }],
    ['another time for it', { self_clean: { kind: 'unseen', from: 6, planned: null } }],
  ])('is another one with %s', (_, changes) => {
    expect(recordMark({ ...ready, ...changes })).not.toBe(mark);
  });

  it('stays through a pause of a self-clean', () => {
    expect(recordMark({ ...ready, phase: 'self_clean_paused' })).toBe(recordMark({ ...ready, phase: 'self_cleaning' }));
  });

  it('goes by the kind and by the time of what is said of the self-clean', () => {
    const marks = [{ kind: 'none', from: 5 }, { kind: 'unseen', from: 5 }, { kind: 'none', from: 6 }].map((self_clean) =>
      recordMark({ ...ready, self_clean } as WetDryState),
    );
    expect(new Set(marks).size).toBe(3);
  });
});

describe('the marks through the wait for a run of the schedule', () => {
  const ready = parseWetDry(docked, 0) as WetDryState;
  const [planned, from] = [ready.now + 60, ready.now + 660];
  const waits = { ...ready, self_clean: { kind: 'none' as const, from, planned } };

  it('is another one once for the figures, as the wait is over, not at the time of the run', () => {
    const marks = [ready.now, planned, from - 1, from, from + 1, from + 86_400].map((now) => figuresMark(waits, now));
    expect(marks.map((mark, index) => index > 0 && mark !== marks[index - 1])).toEqual([false, false, false, true, false, false]);
  });

  it('is another one for both as the schedule moves the wait', () => {
    const moved = { ...waits, self_clean: { ...waits.self_clean, from: from + 60, planned: planned + 60 } };
    expect(recordMark(moved)).not.toBe(recordMark(waits));
    expect(figuresMark(moved, ready.now)).not.toBe(figuresMark(waits, ready.now));
  });
});

describe('withFirst', () => {
  const of = (keys: string[], older = false) => parseWetDryHistory(page(keys, older))!;

  it('keeps what is held behind its last entry, with whether more follows that', () => {
    const merged = withFirst(of(['4', '3', '2', '1'], false), of(['5', '4', '3'], true));
    expect(keysOf(merged)).toEqual(['5', '4', '3', '2', '1']);
    expect(merged.older).toBe(false);
    expect(withFirst(of(['3', '2', '1'], true), of(['4', '3'], true)).older).toBe(true);
  });

  it('ends with the new page where its last entry is not held', () => {
    const merged = withFirst(of(['3', '2', '1'], false), of(['9', '8', '7'], true));
    expect(keysOf(merged)).toEqual(['9', '8', '7']);
    expect(merged.older).toBe(true);
  });

  it('keeps nothing behind a page that is all there is, nor any entry twice', () => {
    expect(keysOf(withFirst(of(['3', '2', '1'], true), of(['3', '2'])))).toEqual(['3', '2']);
    // An entry that moved, as after a clock set back.
    expect(keysOf(withFirst(of(['3', '2', '4', '1'], true), of(['4', '3', '2'], true)))).toEqual(['4', '3', '2', '1']);
  });
});

/** The two hooks in one component, each with a switch of its own. */
function probe() {
  const { calls, callWS } = pendingWS();
  const fake = fakeConnection();
  const last = {} as { list: ReturnType<typeof useWetDryHistory>; figures: ReturnType<typeof useWetDryStatistics> };
  let props = { mark: 'a' as string | null, list: true, figures: false, zone: undefined as string | undefined, device: DEVICE };
  function Probe({ mark, list, figures, zone, device }: typeof props) {
    const hass = fakeHass({ callWS, connection: fake.connection, config: { components: ['roborock_dashboard'], time_zone: zone } });
    last.list = useWetDryHistory(hass, device, mark, list);
    last.figures = useWetDryStatistics(hass, device, mark, figures);
    return null;
  }
  let container: HTMLElement | undefined;
  const show = async (changes: Partial<typeof props> = {}) => {
    props = { ...props, ...changes };
    container = await mount(<Probe {...props} />, container);
  };
  return {
    fake,
    calls,
    last,
    show,
    leave: () => settle(() => render(null, container!)),
    messages: () => calls.map(({ message }) => message),
    /** Answers the newest request. */
    answer: (data: unknown) => settle(() => calls.at(-1)!.resolve(data)),
    refuse: (error: unknown) => settle(() => calls.at(-1)!.reject(error)),
    /** The keys of the list, or its state. */
    keys: () => (last.list.history.status === 'ready' ? keysOf(last.list.history.data) : last.list.history.status),
    older: () => last.list.history.status === 'ready' && last.list.history.data.older,
  };
}

describe('useWetDryHistory', () => {
  it('asks only while the list is on screen: as it comes, at another mark and on a reconnect', async () => {
    const hook = probe();
    await hook.show({ list: false });
    await hook.show({ mark: 'b' });
    await settle(() => hook.fake.reconnect());
    expect(hook.calls).toHaveLength(0);
    await hook.show({ list: true });
    expect(hook.messages()).toEqual([requests.wet_dry_history]);
    await hook.answer(page(['2', '1']));
    await hook.show();
    expect(hook.calls).toHaveLength(1);

    await hook.show({ mark: 'c' });
    expect(hook.calls).toHaveLength(2);
    // The old answer stays until the new one.
    expect(hook.keys()).toEqual(['2', '1']);
    await hook.answer(page(['3', '2', '1']));
    expect(hook.keys()).toEqual(['3', '2', '1']);
    await settle(() => hook.fake.reconnect());
    expect(hook.calls).toHaveLength(3);
    await hook.answer(page(['3', '2', '1']));
    await hook.show({ list: false });
    await hook.show({ list: true });
    expect(hook.calls).toHaveLength(4);
    expect(hook.messages()).toEqual(Array(4).fill(requests.wet_dry_history));
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: asking again for %s: %s',
      'roborock_dashboard/wet_dry_history',
      'the record changed',
    );
  });

  it('takes waiting for no answer, and asks once more as the state is back', async () => {
    const hook = probe();
    await hook.show({ mark: null });
    await hook.answer(waiting);
    expect(hook.keys()).toBe('loading');
    await hook.show();
    expect(hook.calls).toHaveLength(1);
    await hook.show({ mark: 'a' });
    expect(hook.calls).toHaveLength(2);
    await hook.answer(page(['1']));
    // While it waits again, what was there stays.
    await hook.show({ mark: null });
    expect(hook.calls).toHaveLength(2);
    await hook.show({ mark: 'a' });
    await hook.answer(waiting);
    expect(hook.keys()).toEqual(['1']);
    expect(hook.calls).toHaveLength(3);
  });

  it('asks for the older ones with the key of the last entry, one page at a time', async () => {
    const hook = probe();
    await hook.show();
    hook.last.list.loadOlder();
    expect(hook.calls).toHaveLength(1);
    await hook.answer(page(['3', requests.wet_dry_history_older.before], true));
    await settle(() => {
      hook.last.list.loadOlder();
      hook.last.list.loadOlder();
    });
    expect(hook.messages().slice(1)).toEqual([requests.wet_dry_history_older]);
    await hook.answer(page([requests.wet_dry_history_older.before, '1', '0']));
    expect(hook.keys()).toEqual(['3', requests.wet_dry_history_older.before, '1', '0']);
    expect(hook.older()).toBe(false);
    // Nothing follows any more.
    await settle(() => hook.last.list.loadOlder());
    expect(hook.calls).toHaveLength(2);

    await hook.show({ mark: 'b' });
    await hook.answer(page(['4', '3'], true));
    expect(hook.keys()).toEqual(['4', '3', requests.wet_dry_history_older.before, '1', '0']);
    expect(hook.older()).toBe(false);
  });

  it('drops the older ones that come after a new first page, and asks once more after its last entry', async () => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['3', '2'], true));
    await settle(() => hook.last.list.loadOlder());
    const [, stale] = hook.calls;
    await hook.show({ mark: 'b' });
    await hook.answer(page(['9', '8'], true));
    await settle(() => stale.resolve(page(['1'])));
    expect(hook.keys()).toEqual(['9', '8']);
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('older cleans dropped'), '; asking once more');
    expect(hook.messages().at(-1)).toEqual({ ...requests.wet_dry_history, before: '8' });
    // Once per tap, and nor does one that was refused say so of the new list.
    const refused = hook.calls.at(-1)!;
    await hook.show({ mark: 'c' });
    await hook.answer(page(['9', '8'], true));
    const asked = hook.calls.length;
    await settle(() => refused.reject({ code: 'unavailable' }));
    expect([hook.last.list.olderFailed, hook.calls.length]).toEqual([false, asked]);
    await settle(() => hook.last.list.loadOlder());
    await hook.answer(page(['7']));
    expect(hook.keys()).toEqual(['9', '8', '7']);
  });

  it('asks for no older ones again where the new list has none, or the card is gone', async () => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['3', '2'], true));
    await settle(() => hook.last.list.loadOlder());
    const [, stale] = hook.calls;
    await hook.show({ mark: 'b' });
    await hook.answer(page(['9']));
    await settle(() => stale.resolve(page(['1'])));
    expect(hook.calls).toHaveLength(3);
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('older cleans dropped'), '');
    await hook.show({ mark: 'c' });
    await hook.answer(page(['9', '8'], true));
    await settle(() => hook.last.list.loadOlder());
    const late = hook.calls.at(-1)!;
    await hook.show({ mark: 'd' });
    await hook.answer(page(['9', '8'], true));
    const asked = hook.calls.length;
    await hook.leave();
    await settle(() => late.resolve(page(['7'])));
    expect(hook.calls).toHaveLength(asked);
  });

  it.each<[string, (hook: ReturnType<typeof probe>) => Promise<void>]>([
    ['is refused', (hook) => hook.refuse({ code: 'unknown_error' })],
    ['is waiting', (hook) => hook.answer(waiting)],
    ['cannot be read', (hook) => hook.answer({ ...page([]), entries: [3] })],
  ])('keeps the list when a page %s, says so, and asks again', async (_, fail) => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['3', '2'], true));
    await settle(() => hook.last.list.loadOlder());
    await fail(hook);
    expect([hook.keys(), hook.last.list.olderFailed]).toEqual([['3', '2'], true]);
    await settle(() => hook.last.list.loadOlder());
    expect(hook.last.list.olderFailed).toBe(false);
    await hook.answer(page(['1']));
    expect(hook.keys()).toEqual(['3', '2', '1']);
  });

  it('forgets a page that failed with the next first page', async () => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['3', '2'], true));
    await settle(() => hook.last.list.loadOlder());
    await hook.refuse(3);
    await settle(() => hook.fake.reconnect());
    await hook.answer(page(['3', '2'], true));
    expect(hook.last.list.olderFailed).toBe(false);
  });

  it('reads the list anew when the entry to go on after is gone, and keeps nothing of the old one', async () => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['3', '2'], true));
    await settle(() => hook.last.list.loadOlder());
    await hook.answer(page([]));
    expect(hook.keys()).toEqual(['3', '2']);
    expect(hook.messages()).toHaveLength(3);
    expect(hook.messages().at(-1)).toEqual(requests.wet_dry_history);
    await hook.answer(page(['4', '3'], true));
    expect(hook.keys()).toEqual(['4', '3']);
  });

  it('says why there is none where the integration has no such command', async () => {
    const hook = probe();
    await hook.show({ figures: true });
    await settle(() => hook.calls.forEach((call) => call.reject({ code: 'unknown_command' })));
    const refused = { status: 'error', code: 'unknown_command' };
    expect([hook.last.list.history, hook.last.figures]).toEqual([refused, refused]);
  });

  it('shows nothing of another vacuum', async () => {
    const hook = probe();
    await hook.show();
    await hook.answer(page(['1']));
    await hook.show({ device: 'ffffffffffffffffffffffffffffffff' });
    expect(hook.keys()).toBe('loading');
    await hook.answer(waiting);
    expect(hook.keys()).toBe('loading');
    await hook.answer(page(['1']));
    await hook.show({ mark: 'b' });
    await hook.answer(page(['7']));
    expect(hook.keys()).toEqual(['7']);
  });

  it('takes no answer after the card is gone', async () => {
    const hook = probe();
    await hook.show();
    await hook.show({ list: false });
    await hook.answer(page(['1']));
    expect(hook.keys()).toBe('loading');
    await hook.show({ list: true });
    await hook.show({ list: false });
    await hook.refuse({ code: 'unavailable' });
    expect(hook.keys()).toBe('loading');
  });
});

describe('useWetDryStatistics', () => {
  const figures = (today: string) => ({ ...statisticsExample, today });
  const told = (hook: ReturnType<typeof probe>) => (hook.last.figures.status === 'ready' ? hook.last.figures.data.today : hook.last.figures.status);

  it('asks as it comes on screen and by the same mark as the list, never for the list', async () => {
    const hook = probe();
    await hook.show({ list: false });
    expect(hook.calls).toHaveLength(0);
    await hook.show({ figures: true });
    expect(hook.messages()).toEqual([requests.wet_dry_statistics]);
    await hook.answer(waiting);
    expect(told(hook)).toBe('loading');
    await hook.show({ mark: 'b' });
    expect(hook.calls).toHaveLength(2);
    await hook.answer(figures('2026-12-19'));
    await hook.show({ mark: 'c' });
    expect(told(hook)).toBe('2026-12-19');
    expect(hook.messages()).toEqual(Array(3).fill(requests.wet_dry_statistics));
  });

  it('asks once more on a new day in the zone of Home Assistant', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:59:00Z') });
    const hook = probe();
    // Midnight in Auckland is at 11:00 UTC.
    await hook.show({ list: false, figures: true, zone: 'Pacific/Auckland' });
    await hook.answer(figures('2026-12-24'));
    vi.setSystemTime(new Date('2026-12-24T11:02:00Z'));
    await hook.show();
    await hook.show();
    expect(hook.calls).toHaveLength(2);
    await hook.answer(figures('2026-12-25'));
    await hook.show();
    expect(hook.calls).toHaveLength(2);
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: asking again for %s: %s',
      'roborock_dashboard/wet_dry_statistics',
      'the day changed',
    );
  });
});
