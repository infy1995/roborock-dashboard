import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveSchedules from '../../../../tests/fixtures/websocket/live_schedules.json';
import { PANELS, type DashboardData, type PanelControls } from '../../card/panels';
import { PhotoChanges } from '../../data/photo-changes';
import type { ScheduleReads } from '../../data/schedules';
import type { LivePayload, ScheduleEntry, SchedulesPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { button, mount, noFacts, noSchedules, texts, VACUUM } from '../../testing/fake-hass';
import { houseGrid } from '../../testing/zones';
import type { Form } from '../../ui/form';
import { ScheduleTab } from './index';

const ALL = liveSchedules.schedules as SchedulesPayload;
/** The clean of the recording with this last digit of its id; 10 and 11 have no time. */
const recorded = (digit: number) => ALL.entries.find(({ id }) => id.endsWith(String(digit).padStart(2, '0')))!;
const some = (...digits: number[]) => digits.map(recorded);
/** The current map, with the kitchen and the living room of the recording. */
const GRID = {
  ...houseGrid,
  payload: { ...houseGrid.payload, labels: [{ id: 16, x: 0.25, y: 0.25 }, { id: 17, x: 0.5, y: 0.75 }] },
};
const NAMES = { '16': 'Kitchen', '17': 'Living room' };
const picture = { url: '/map.png', asked: 0 } as unknown as ReturnType<DashboardData['mapPicture']>;

interface Given {
  schedules?: Partial<SchedulesPayload> | null;
  reads?: Partial<ScheduleReads>;
  form?: Form;
  data?: Partial<DashboardData>;
  language?: string;
}

/** The tab with one memory of the vacuum, as the shell keeps it; `again` draws it with something else. */
async function show(given: Given = {}) {
  const kept: Partial<DashboardData> = {
    schedule: { open: null }, photoChanges: new PhotoChanges(), failedPictures: new Set(), mapShape: {}, mapZoom: { places: new Map() },
  };
  const useSchedules = vi.fn();
  const element = ({ schedules, reads, form = 'wide', data, language = 'en' }: Given) => (
    <ScheduleTab
      data={
        {
          ...noSchedules(),
          live: {
            status: 'ready',
            data: { ...liveSchedules, schedules: schedules === null ? null : { ...ALL, ...schedules } } as unknown as LivePayload,
          },
          entityId: VACUUM,
          facts: noFacts(),
          mapPicture: () => null,
          mapRooms: { grid: GRID, names: NAMES },
          controls: null,
          ...kept,
          useSchedules: (panel: string | null) => {
            useSchedules(panel);
            return { asking: false, retry: vi.fn(), ...reads };
          },
          ...data,
        } as unknown as DashboardData
      }
      nav={{ panel: 'schedule', recordId: null, available: () => true, open: () => {} }}
      t={createTranslator(language)}
      language={language}
      form={form}
    />
  );
  const root = await mount(element(given));
  const again = (next: Given) => act(() => render(element(next), root));
  return { root, again, useSchedules, memory: kept.schedule! };
}

const rows = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-entry]')];
const opener = (root: ParentNode, digit: number) =>
  rows(root).find((row) => row.dataset.entry === recorded(digit).id)!.querySelector('button')!;
const tap = (target: HTMLElement) =>
  act(() => {
    target.focus();
    target.click();
  });
/** A row as it reads: its first line, those under it, and what stands in the place of a switch. */
const said = (row: HTMLElement) => [
  (row.querySelector('.entry-when') ?? row.querySelector('.setting-label')!.firstChild!).textContent,
  ...texts(row, '.entry-line'),
  row.querySelector('.entry-aside .icon') ? 'triangle' : row.querySelector('.entry-aside')!.textContent,
];
/** The opened clean as it reads: each section with its rows and its lines. */
const details = (root: ParentNode) =>
  [...root.querySelectorAll('.zone-details .section')].map((section) => [
    section.querySelector('.section-title')!.textContent,
    ...[...section.querySelectorAll('dl > div')].map((row) => texts(row, 'dt, dd').join(': ')),
    ...texts(section, '.control-note'),
  ]);
const current = (root: ParentNode) => rows(root).filter((row) => row.querySelector('[aria-current]')).map((row) => row.dataset.entry);

/** Tells the map its size, as a browser does once the picture is there. */
const loadMap = (root: ParentNode) =>
  act(() => {
    const img = root.querySelector<HTMLImageElement>('img.map')!;
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
    img.dispatchEvent(new Event('load'));
  });

describe('Schedule', () => {
  it.each([
    ['rooms that are gone', 5, '1 room is no longer on the map.'],
    ['a refused clean', 9, 'The rooms on the map have changed. Choose them again.'],
  ])('warns of %s, in the row and opened', async (_name, digit, text) => {
    const { root } = await show({ schedules: { next: null, entries: some(digit) } });
    expect(texts(root, '.schedule-list .warn')).toEqual([text]);
    expect(texts(root, '.schedule-what .warn')).toEqual([text]);
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T19:30:00Z') });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  // Each kind of a clean: its row, then the clean opened.
  it.each<[string, number, string[], string[][]]>([
    ['rooms', 1, ['17:43 Mon', 'Kitchen, Living room, Vac & Mop', 'On'], [
      ['When', 'Time: 17:43', 'Chosen days: Mon'],
      ['What', 'Rooms: Kitchen, Living room', 'Mode: Vac & Mop'],
    ]],
    ['the whole home in Customize', 2, ['09:00 Sat, Sun', 'Whole home, Customize', 'On'], [
      ['When', 'Time: 09:00', 'Chosen days: Sat, Sun'],
      ['What', 'What to clean: Whole home', 'Mode: Customize'],
    ]],
    ['something the card does not know', 3, ['12:00 Wed', 'Whole home, Vac & Mop', 'Off'], [
      ['When', 'Time: 12:00', 'Chosen days: Wed'],
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop', "This clean uses something the card doesn't know. You can turn it off or on and delete it here; change it in the Roborock app."],
    ]],
    ['another map', 4, ['08:00 Sat', 'Office, Vac & Mop', 'On'], [
      ['When', 'Time: 08:00', 'Chosen days: Sat'],
      ['What', 'Rooms: Office', 'Mode: Vac & Mop', 'This clean is for another map. You can turn it off or on and delete it here.'],
    ]],
    ['a room that is gone', 5, ['10:00 Tue', 'Kitchen, Vac & Mop', '1 room is no longer on the map.', 'Off'], [
      ['When', 'Time: 10:00', 'Chosen days: Tue'],
      ['What', 'Rooms: Kitchen', 'Mode: Vac & Mop', '1 room is no longer on the map.'],
    ]],
    ['once, on a day that has passed', 6, ['15:00 Once, 4 Dec', 'Whole home, Vac & Mop', 'This date has passed.', 'Off'], [
      ['When', 'Time: 15:00', 'Once: 4 Dec', 'This date has passed.'],
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop'],
    ]],
    ['a patrol', 7, ['20:00 Every day', 'Patrol', 'On'], [
      ['When', 'Time: 20:00', 'Chosen days: Every day'],
      ['What', 'A patrol set up in the Roborock app. You can turn it off or delete it here.'],
    ]],
    ['something else', 8, ['22:00 Sun', 'Set up in the Roborock app', 'Off'], [
      ['When', 'Time: 22:00', 'Chosen days: Sun'],
      ['What', "This clean uses something the card doesn't know. You can turn it off or on and delete it here; change it in the Roborock app."],
    ]],
    ['one the vacuum does not accept', 9, ['11:00 Mon', 'The rooms on the map have changed. Choose them again.', 'triangle'], [
      ['When', 'Time: 11:00', 'Chosen days: Mon'],
      ['What', 'Rooms: Kitchen, Living room', 'Mode: Vac & Mop', 'The rooms on the map have changed. Choose them again.'],
    ]],
    ['a time that cannot be read', 10, ['Set up in the Roborock app', 'Whole home, Vac & Mop', 'On'], [
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop', "This clean uses something the card doesn't know. You can turn it off or on and delete it here; change it in the Roborock app."],
    ]],
    // Its time and what it does say the same: once.
    ['nothing that can be read', 11, ['Set up in the Roborock app', ''], [
      ['What', "This clean uses something the card doesn't know. You can turn it off or on and delete it here; change it in the Roborock app."],
    ]],
  ])('shows %s in the list and opened', async (_name, digit, row, opened) => {
    const { root } = await show({ schedules: { entries: some(digit), next: null } });
    expect(said(rows(root)[0])).toEqual(row);
    expect(details(root)).toEqual(opened);
    // Only what is off is quiet; what has no switch yet has none.
    expect(root.querySelector('.entry-row.dim') !== null).toBe(recorded(digit).state === 'off');
    expect(root.querySelector('[role="switch"]')).toBeNull();
  });

  it('says that rooms are of another map where they have no names', async () => {
    const [entry] = some(4);
    const nameless = { ...entry, rooms: [{ id: 3, name: null, on_map: null }] };
    const { root, again } = await show({ schedules: { entries: [nameless] } });
    // The row does not know the map; opened, the rooms of the current one tell.
    expect(said(rows(root)[0])[1]).toBe('Rooms, Upstairs, Vac & Mop');
    expect(details(root)[1][1]).toBe('Rooms: Rooms of another map, Upstairs');
    // Without them it says neither.
    await again({ schedules: { entries: [nameless] }, data: { mapRooms: { grid: null, names: {} } } });
    expect(root.textContent).not.toContain('another map');
    expect(details(root)[1][1]).toBe('Rooms: Rooms, Upstairs');
  });

  it('lists them by their time, whatever the order of the vacuum', async () => {
    const { root, again } = await show();
    const order = rows(root).map((row) => row.dataset.entry!.slice(-2));
    expect(order).toEqual(['04', '02', '05', '09', '03', '06', '01', '07', '08', '10', '11']);
    await again({ schedules: { entries: [...ALL.entries].reverse() } });
    expect(rows(root).map((row) => row.dataset.entry!.slice(-2))).toEqual(order);
    expect(root.querySelector('.schedule-list > .control-note')!.textContent).toContain('below 20%');
  });

  it('asks for them as the tab is open', async () => {
    const { useSchedules } = await show();
    expect(useSchedules).toHaveBeenLastCalledWith('schedule');
  });

  it('says of one that only the app can set again that the vacuum does not accept it', async () => {
    const line = 'The vacuum does not accept this clean. Change it in the Roborock app.';
    for (const digit of [4, 7]) {
      const { root } = await show({ schedules: { entries: [{ ...recorded(digit), state: 'disable' }] } });
      expect(said(rows(root)[0]).slice(1)).toEqual([line, 'triangle']);
      // Not that it can be turned on.
      expect(texts(root, '.zone-details .control-note')).toEqual([line]);
    }
  });

  it('does not say why a clean cannot be changed while its map is not known', async () => {
    const { root, again } = await show({ schedules: { entries: some(4) }, data: { mapRooms: { grid: null, names: {} } } });
    expect(texts(root, '.zone-details .control-note')).toEqual([]);
    await again({ schedules: { entries: some(4) } });
    expect(texts(root, '.zone-details .control-note')[0]).toContain('This clean is for another map.');
  });

  it('shows another clean from its top, and leaves the same one where it is', async () => {
    const { root, again } = await show();
    const scrollTo = vi.fn();
    Object.assign(root.querySelector('.zone-details')!, { scrollTo });
    await again({});
    expect(scrollTo).not.toHaveBeenCalled();
    await tap(opener(root, 6));
    expect(scrollTo.mock.calls).toEqual([[{ top: 0 }]]);
  });

  describe('while there is no list', () => {
    it.each<[string, Given, string]>([
      ['none', { schedules: { entries: [], next: null } }, 'No cleans are scheduled.'],
      ['read for the first time', { schedules: { status: 'reading', entries: [], next: null } }, 'Loading…'],
      ['asked for', { schedules: { status: 'unasked', entries: [], next: null }, reads: { asking: true } }, 'Loading…'],
      ['kept in the app', { schedules: { status: 'app', entries: [], next: null } }, 'This vacuum keeps its schedule in the Roborock app.'],
    ])('%s', async (_name, given, line) => {
      const { root } = await show(given);
      expect(texts(root, '.schedule-list .notice')).toEqual([line]);
      expect(rows(root)).toEqual([]);
      expect(root.querySelector('.zone-stage')!.childElementCount + root.querySelector('.zone-details')!.childElementCount).toBe(0);
      // What the vacuum does with its cleans is said of a list only, also an empty one.
      expect(root.querySelector('.schedule-list > .control-note') !== null).toBe(line === 'No cleans are scheduled.');
    });

    it('a list that was not read is told so, never as an empty one, and a tap asks again', async () => {
      const retry = vi.fn();
      const unread: Given = { schedules: { status: 'unread', entries: [], next: null }, reads: { retry } };
      const { root, again } = await show(unread);
      expect(root.textContent).not.toContain('No cleans');
      const line = root.querySelector<HTMLElement>('.schedule-list button')!;
      expect(line.textContent).toBe("Couldn't read the schedule.Try again");
      await tap(line);
      expect(retry).toHaveBeenCalledOnce();
      // The button goes with the answer it waits for; the focus stays in the section.
      await again({ schedules: { status: 'reading', entries: [], next: null } });
      expect(document.activeElement).toBe(root.querySelector('.schedule-list'));
    });

    it('says of nothing that it failed before the tab is on screen and asked', async () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      const { root, useSchedules } = await show({ schedules: { status: 'unasked', entries: [], next: null } });
      expect(useSchedules).not.toHaveBeenCalledWith('schedule');
      expect(texts(root, '.schedule-list .notice')).toEqual(['Loading…']);
    });

    it('a robot without schedules, and live data that is not there', async () => {
      const { root, again } = await show({ schedules: null });
      expect(root.querySelector('.notice')!.textContent).toBe(createTranslator('en')('notice.unavailable'));
      await again({ data: { live: { status: 'loading' } } });
      expect(root.querySelector('.notice')!.textContent).toBe('Loading…');
      await again({ data: { live: { status: 'error', code: 'not_found' } } });
      expect(root.querySelector('.notice[role="alert"]')).not.toBeNull();
    });
  });

  it('keeps its rows and the open clean while the list is read again', async () => {
    const { root, again } = await show();
    await tap(opener(root, 7));
    const before = rows(root);
    for (const status of ['reading', 'unasked', 'ready'] as const) {
      await again({ schedules: { status } });
      expect(rows(root)).toEqual(before);
      expect(current(root)).toEqual([recorded(7).id]);
    }
    // Not read says nothing of the clean: it is open again with the next list.
    await again({ schedules: { status: 'unread', entries: [] } });
    expect(rows(root)).toEqual([]);
    await again({});
    expect(current(root)).toEqual([recorded(7).id]);
  });

  describe('what is open', () => {
    it('is the next clean beside the list, or the first one, and it stays', async () => {
      const { root, again, memory } = await show();
      expect(current(root)).toEqual([recorded(1).id]);
      await again({ schedules: { next: { ...ALL.next!, id: recorded(2).id } } });
      expect(current(root)).toEqual([recorded(1).id]);
      // Shown, not opened by the user: a phone starts with the list.
      expect(memory.open).toBeNull();
      const first = await show({ schedules: { next: null } });
      expect(current(first.root)).toEqual([recorded(4).id]);
      const unknown = await show({ schedules: { next: { ...ALL.next!, id: 'gone' } } });
      expect(current(unknown.root)).toEqual([recorded(4).id]);
    });

    it('on a phone takes the place of the list, with a way back to its row', async () => {
      const { root, memory } = await show({ form: 'narrow' });
      expect(details(root)).toEqual([]);
      await tap(opener(root, 6));
      expect(rows(root)).toEqual([]);
      expect(root.querySelector('.schedule-head')!.textContent).toBe('15:00, Once, 4 Dec');
      const back = button(root, 'Schedule')!;
      expect(back.getAttribute('aria-label')).toBe('Back to Schedule');
      expect(document.activeElement).toBe(back);
      await tap(back);
      expect(memory.open).toBeNull();
      expect(document.activeElement).toBe(opener(root, 6));
      expect(current(root)).toEqual([]);
    });

    it('closes when the clean is deleted elsewhere, and the focus goes to the list', async () => {
      const { root, again, memory } = await show({ form: 'narrow' });
      await tap(opener(root, 6));
      const left = ALL.entries.filter(({ id }) => id !== recorded(6).id);
      await again({ form: 'narrow', schedules: { entries: left } });
      expect(memory.open).toBeNull();
      expect(document.activeElement).toBe(opener(root, 4));
      // The last one too: then the section has it.
      await tap(opener(root, 4));
      await again({ form: 'narrow', schedules: { entries: [], next: null } });
      expect(document.activeElement).toBe(root.querySelector('.schedule-list'));
    });

    it('beside the list gives way to the next clean, with the focus on its row', async () => {
      const { root, again } = await show();
      await tap(opener(root, 6));
      expect(current(root)).toEqual([recorded(6).id]);
      await again({ schedules: { entries: ALL.entries.filter(({ id }) => id !== recorded(6).id) } });
      expect(current(root)).toEqual([recorded(1).id]);
      expect(document.activeElement).toBe(opener(root, 1));
    });

    it('goes on to a card of another width', async () => {
      const { root, again } = await show({ form: 'narrow' });
      await tap(opener(root, 6));
      await again({ form: 'medium' });
      expect(current(root)).toEqual([recorded(6).id]);
      expect(document.activeElement).toBe(opener(root, 6));
      expect(root.querySelector('.back, .schedule-head')).toBeNull();
      // A focus elsewhere on the page stays there.
      const other = document.body.appendChild(document.createElement('button'));
      other.focus();
      await again({ form: 'narrow' });
      expect(document.activeElement).toBe(other);
    });
  });

  it('says once, over the list and the clean, that the clock of the vacuum is another one', async () => {
    const { root, again } = await show({ schedules: { zone: 'Europe/London', zone_differs: true } });
    const line = "The vacuum's clock is set to London, where it is 19:30 now. The times below are the vacuum's.";
    expect(root.textContent!.split(line)).toHaveLength(2);
    const notice = root.querySelector('.tab-notices')!;
    expect(notice.nextElementSibling!.classList.contains('zones')).toBe(true);
    // Its time goes on by itself: not said anew with each minute.
    expect(notice.querySelector('[role="status"]')).toBeNull();
    // Nothing is below it to have a time.
    await again({ schedules: { zone: 'Europe/London', zone_differs: true, status: 'unread', entries: [] } });
    expect(root.querySelector('.tab-notices')).toBeNull();
  });

  describe('the map', () => {
    const withMap: Partial<DashboardData> = { mapPicture: () => picture };
    const names = (root: ParentNode) => [...root.querySelectorAll('.map-room')].map((name) => [name.textContent, name.tagName, name.getAttribute('aria-disabled')]);

    it('has the rooms of the clean chosen, only to look at, and leaves what Clean cleans', async () => {
      const rooms = { area: 'rooms', grid: GRID, chosen: [17], zones: [], frame: null, names: NAMES, choose: vi.fn(), toggle: vi.fn(), setZones: vi.fn(), clear: vi.fn() };
      const { root } = await show({
        schedules: { entries: some(5, 1) }, data: { ...withMap, controls: { rooms } as unknown as PanelControls },
      });
      await tap(opener(root, 5));
      await loadMap(root);
      // The kitchen; the other room of the clean is no longer on the map.
      expect(root.querySelectorAll('.map-room:not(.dim)')).toHaveLength(1);
      expect(root.querySelector('.map-room:not(.dim)')!.textContent).toContain('Kitchen');
      expect(names(root).every(([, tag, off]) => tag === 'BUTTON' && off === 'true')).toBe(true);
      expect(root.querySelector('.map-hint')).toBeNull();
      await tap(root.querySelector<HTMLElement>('.map-room')!);
      await tap(opener(root, 1));
      expect(root.querySelectorAll('.map-room:not(.dim)')).toHaveLength(2);
      expect([rooms.choose, rooms.toggle, rooms.setZones, rooms.clear].some((one) => one.mock.calls.length > 0)).toBe(false);
      expect(rooms.chosen).toEqual([17]);
    });

    it('leaves out a room that the vacuum no longer has, also while the grid still has it', async () => {
      const grid = { ...GRID, payload: { ...GRID.payload, labels: [...GRID.payload.labels, { id: 30, x: 0.75, y: 0.25 }] } };
      const { root } = await show({ schedules: { entries: some(5) }, data: { ...withMap, mapRooms: { grid, names: NAMES } } });
      await loadMap(root);
      expect(texts(root, '.map-room:not(.dim)')).toEqual(['Kitchen']);
    });

    it.each<[string, ScheduleEntry, string[]]>([
      ['the whole home', recorded(2), []],
      ['rooms of another map', recorded(4), ['Rooms of another map']],
      // Its rooms are of a map that is no more.
      ['one the vacuum does not accept', recorded(9), []],
      ['a patrol', recorded(7), []],
    ])('has only the names of its rooms for %s', async (_name, entry, hints) => {
      const { root } = await show({ schedules: { entries: [entry] }, data: withMap });
      await loadMap(root);
      expect(names(root).map(([name, tag]) => [name, tag])).toEqual([['Kitchen', 'SPAN'], ['Living room', 'SPAN']]);
      expect(root.querySelector('.map-rooms-dim')).toBeNull();
      expect(texts(root, '.map-hint')).toEqual(hints);
    });

    it('on a phone comes with the rooms of the clean only', async () => {
      const { root } = await show({ form: 'narrow', data: withMap });
      await tap(opener(root, 1));
      expect(root.querySelector('.map-view')).not.toBeNull();
      await tap(root.querySelector<HTMLElement>('.back')!);
      expect(root.querySelector('.map-view')).toBeNull();
      await tap(opener(root, 2));
      expect(root.querySelector('.map-view')).toBeNull();
    });

    it('says that there is none, also for one that did not load', async () => {
      const { root } = await show({ schedules: { entries: some(1) } });
      expect(texts(root, '.zone-stage .no-map')).toEqual([createTranslator('en')('now.no_map')]);
      const other = await show({ schedules: { entries: some(1) }, data: withMap });
      expect(other.root.querySelector('.no-map')).toBeNull();
      await act(() => {
        other.root.querySelector('img.map')!.dispatchEvent(new Event('error'));
      });
      expect(other.root.querySelector('.no-map')).not.toBeNull();
    });
  });

  it('reads in Polish', async () => {
    const { root } = await show({ form: 'narrow', language: 'pl', schedules: { entries: some(6) } });
    expect(said(rows(root)[0])).toEqual(['15:00 Jednorazowo, 4 gru', 'Cały dom, Odkurzanie i mopowanie', 'Ten termin już minął.', 'Wyłączone']);
    await tap(opener(root, 6));
    expect(root.querySelector('.back')!.getAttribute('aria-label')).toBe('Wróć do harmonogramu');
  });

  it('logs what it shows, and no clean', async () => {
    const { root, again } = await show({ data: { mapPicture: () => picture } });
    await tap(opener(root, 5));
    await again({ schedules: { entries: some(1) } });
    const lines = vi.mocked(console.debug).mock.calls.map(([format, ...words]) => words.reduce<string>((line, word) => line.replace('%s', String(word)), String(format)));
    expect(lines).toEqual(
      expect.arrayContaining([
        'roborock-dashboard-card: Schedule shows: 11 clean(s)',
        'roborock-dashboard-card: schedule: a clean opened',
        'roborock-dashboard-card: the map of Schedule shows: 1 room(s) of the clean',
        'roborock-dashboard-card: schedule: the open clean is gone; closed',
      ]),
    );
    expect(lines.join('\n')).not.toMatch(/17665700|17:43|10:00|Kitchen|Warsaw/);
  });

  it('has a tab while the vacuum keeps schedules that the card can show', () => {
    const { shown, icon } = PANELS.find(({ id }) => id === 'schedule')!;
    const given = (schedules: Partial<SchedulesPayload> | null | undefined) =>
      shown!({ live: { status: 'ready', data: { ...liveSchedules, schedules } } } as unknown as DashboardData);
    expect([given(ALL), given({ ...ALL, status: 'unasked' }), given({ ...ALL, status: 'unread' })]).toEqual([true, true, true]);
    expect([given({ ...ALL, status: 'app' }), given(null), given(undefined)]).toEqual([false, false, false]);
    expect(shown!({ live: { status: 'loading' } } as unknown as DashboardData)).toBe(false);
    expect(icon).toBe('schedule');
  });
});
