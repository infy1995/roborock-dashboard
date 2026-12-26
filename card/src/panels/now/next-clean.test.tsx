import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveSchedules from '../../../../tests/fixtures/websocket/live_schedules.json';
import type { DashboardData, Nav } from '../../card/panels';
import type { ScheduleCall, ScheduleDraft } from '../../data/schedules';
import type { LivePayload, SchedulesPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { button, mount, noSchedules, texts } from '../../testing/fake-hass';
import { NextClean } from './next-clean';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const ALL = liveSchedules.schedules as SchedulesPayload;
const [ROOMS, WHOLE] = ALL.entries;

function setup(schedules: Partial<SchedulesPayload> | null, language = 'en', available = true) {
  const open = vi.fn<Nav['open']>();
  const data = {
    ...noSchedules(),
    live: { status: 'ready', data: { ...liveSchedules, schedules: schedules && { ...ALL, ...schedules } } as unknown as LivePayload },
  } as unknown as DashboardData;
  const nav: Nav = { panel: 'now', recordId: null, view: 'cleans', available: () => available, open };
  return { open, data, node: <NextClean data={data} nav={nav} t={createTranslator(language)} language={language} /> };
}
/** The lines of the section, from the largest; null without the section. */
const said = (root: ParentNode) => root.querySelector('.next-clean') && texts(root, '.next-clean p');

describe('Next clean', () => {
  const on = (id: string, date: string, time: string, days_ahead: number) => ({ id, date, time, days_ahead });
  const today = on(ROOMS.id, '2026-12-07', '17:43', 0);

  it.each<[string, Partial<SchedulesPayload>, string[], string[]]>([
    ['today', { next: today, uncounted: 0 },
      ['Today, 17:43', 'Kitchen, Living room, Vac & Mop'],
      ['Dzisiaj, 17:43', 'Kitchen, Living room, Odkurzanie i mopowanie']],
    ['tomorrow, with one more', { next: on(WHOLE.id, '2026-12-08', '09:00', 1), uncounted: 1 },
      ['Tomorrow, 09:00', 'Whole home, Customize', 'Not counting one set up in the Roborock app.'],
      ['Jutro, 09:00', 'Cały dom, Własne ustawienia', 'Nie licząc jednego ustawionego w aplikacji Roborock.']],
    ['on a later day, with several more', { next: on(WHOLE.id, '2026-12-12', '09:00', 5), uncounted: 2 },
      ['Saturday 12 Dec, 09:00', 'Whole home, Customize', 'Not counting 2 set up in the Roborock app.'],
      ['Sobota 12 gru, 09:00', 'Cały dom, Własne ustawienia', 'Nie licząc 2 ustawionych w aplikacji Roborock.']],
    ['at a time that nobody can read', { next: null, uncounted: 1 },
      ['Set up in the Roborock app'],
      ['Ustawione w aplikacji Roborock']],
  ])('says when and what it cleans: %s', async (_name, schedules, english, polish) => {
    const root = await mount(setup(schedules).node);
    expect(root.querySelector('h3')?.textContent).toBe('Next clean');
    expect(said(root)).toEqual(english);
    const translated = await mount(setup(schedules, 'pl').node);
    expect(translated.querySelector('h3')?.textContent).toBe('Następne sprzątanie');
    expect(said(translated)).toEqual(polish);
  });

  it.each<[string, Partial<SchedulesPayload> | null]>([
    ['no clean in the next days', { next: null, uncounted: 0 }],
    ['schedules that were not read', { status: 'unread', next: null, uncounted: 0, entries: [] }],
    ['schedules kept in the app', { status: 'app', next: null, uncounted: 0, entries: [] }],
    ['a vacuum without schedules', null],
  ])('is not there with %s', async (_name, schedules) => {
    const root = await mount(setup(schedules).node);
    expect(said(root)).toBeNull();
  });

  it('opens its clean in Schedule, and the list where no next clean is known', async () => {
    const known = setup({ next: today });
    const root = await mount(known.node);
    act(() => button(root, 'Schedule')!.click());
    expect(known.data.schedule.open).toBe(ROOMS.id);
    expect(known.open.mock.calls).toEqual([['schedule']]);
    const unknown = setup({ next: null, uncounted: 1 });
    unknown.data.schedule.open = WHOLE.id;
    await mount(unknown.node, root);
    act(() => button(root, 'Schedule')!.click());
    expect(unknown.data.schedule.open).toBeNull();
    expect(unknown.open.mock.calls).toEqual([['schedule']]);
  });

  it('takes an empty form in Schedule away, and none with changes', async () => {
    const draft: ScheduleDraft = {
      id: '1', version: null, time: '', once: false, days: [], whole: true, rooms: [], grid: null, only: null,
      values: { mode: 'vacuum', fan: 102, water: 200, route: null, passes: 1 },
    };
    const { node, data } = setup({ next: today });
    const root = await mount(node);
    const kept = { draft: { ...draft, time: '07:00' }, from: draft };
    data.schedule.draft = kept;
    act(() => button(root, 'Schedule')!.click());
    expect(data.schedule.draft).toBe(kept);
    data.schedule.draft = { draft, from: draft };
    act(() => button(root, 'Schedule')!.click());
    expect(data.schedule.draft).toBeNull();
  });

  it('leaves a form whose Save is out, also without a change', async () => {
    const { node, data } = setup({ next: today });
    const root = await mount(node);
    const draft = { id: WHOLE.id, version: 'v1', time: '09:00', once: false, days: [1], whole: true, rooms: [], grid: null, only: null, values: WHOLE.values } as ScheduleDraft;
    const kept = { draft, from: draft };
    data.schedule.draft = kept;
    data.schedule.out = { action: 'save_schedule', schedule: WHOLE.id } as ScheduleCall;
    act(() => button(root, 'Schedule')!.click());
    expect(data.schedule.draft).toBe(kept);
    data.schedule.out = { action: 'switch_schedule', schedule: ROOMS.id, on: false, version: 'v1' };
    act(() => button(root, 'Schedule')!.click());
    expect(data.schedule.draft).toBeNull();
  });

  it('forgets what a Save of another clean had to say, but not that of its own or of a form with changes', async () => {
    const { node, data } = setup({ next: today });
    const forget = vi.fn();
    data.scheduleControls = { sending: null, notice: null, send: vi.fn(), forget };
    const root = await mount(node);
    const say = (id: string) => {
      data.schedule.said = { id, call: {} as ScheduleCall, answer: { code: 'timeout' }, kind: 'clean', version: 'v1' };
    };
    say(ROOMS.id);
    act(() => button(root, 'Schedule')!.click());
    say(WHOLE.id);
    const draft = {
      id: WHOLE.id, version: 'v1', time: '09:00', once: false, days: [1], whole: true, rooms: [], grid: null, only: null,
      values: { mode: 'vacuum', fan: 102, water: 200, route: null, passes: 1 },
    } as ScheduleDraft;
    data.schedule.draft = { draft: { ...draft, time: '07:00' }, from: draft };
    act(() => button(root, 'Schedule')!.click());
    expect(forget).not.toHaveBeenCalled();
    data.schedule.draft = null;
    act(() => button(root, 'Schedule')!.click());
    expect(forget.mock.calls).toEqual([[WHOLE.id]]);
  });

  it('has no link without the tab', async () => {
    const root = await mount(setup({ next: today }, 'en', false).node);
    expect(root.querySelector('button')).toBeNull();
  });

  it('gives a focus in it to the clean that starts, else to the last clean', async () => {
    const log = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { node } = setup({ next: today });
    const last = <div class="last-clean"><button class="section-action">Details</button></div>;
    for (const [after, target, name] of [
      [<><section class="this-clean" />{last}</>, '.this-clean', 'This clean'],
      [last, '.last-clean button', 'Details'],
    ] as const) {
      const root = await mount(<><div>{node}</div></>);
      button(root, 'Schedule')!.focus();
      await act(() => render(<>{null}{after}</>, root));
      expect(document.activeElement).toBe(root.querySelector(target));
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('Next clean went with the focus'), name);
      root.remove();
    }
  });
});
