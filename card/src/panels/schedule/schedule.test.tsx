import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveSchedules from '../../../../tests/fixtures/websocket/live_schedules.json';
import { PANELS, type DashboardData, type PanelControls } from '../../card/panels';
import { PhotoChanges } from '../../data/photo-changes';
import type { ScheduleControls, ScheduleReads } from '../../data/schedules';
import type { LivePayload, ScheduleEntry, SchedulesPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { nextModel, type MapModel } from '../../map/model';
import { drawingOf, rows as plan } from '../../testing/maps';
import { button, mount, noFacts, noSchedules, texts, VACUUM } from '../../testing/fake-hass';
import { houseGrid } from '../../testing/zones';
import type { Form } from '../../ui/form';
import { ScheduleTab } from './index';
import { mapViewOf } from '../../testing/map-view';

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
    schedule: { open: null, draft: null, offer: null }, photoChanges: new PhotoChanges(), failedPictures: new Set(), mapShape: {}, mapZoom: { places: new Map() }, mapView: mapViewOf(),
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
      nav={{ panel: 'schedule', recordId: null, view: 'cleans', available: () => true, open: () => {} }}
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
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop', "This clean uses something the card doesn't know. Change it in the Roborock app."],
    ]],
    ['another map', 4, ['08:00 Sat', 'Office, Vac & Mop', 'On'], [
      ['When', 'Time: 08:00', 'Chosen days: Sat'],
      ['What', 'Rooms: Office', 'Mode: Vac & Mop', 'This clean is for another map.'],
    ]],
    ['a room that is gone', 5, ['10:00 Tue', 'Kitchen, Vac & Mop', '1 room is no longer on the map.', 'Off'], [
      ['When', 'Time: 10:00', 'Chosen days: Tue'],
      ['What', 'Rooms: Kitchen', 'Mode: Vac & Mop', '1 room is no longer on the map.'],
    ]],
    ['once, on a day that has passed', 6, ['15:00 Once, 4 Dec', 'Whole home, Vac & Mop', 'This time has passed.', 'Off'], [
      ['When', 'Time: 15:00', 'Once: 4 Dec', 'This time has passed.'],
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop'],
    ]],
    ['a patrol', 7, ['20:00 Every day', 'Patrol', 'On'], [
      ['When', 'Time: 20:00', 'Chosen days: Every day'],
      ['What', 'A patrol set up in the Roborock app.'],
    ]],
    ['something else', 8, ['22:00 Sun', 'Set up in the Roborock app', 'Off'], [
      ['When', 'Time: 22:00', 'Chosen days: Sun'],
      ['What', "This clean uses something the card doesn't know. Change it in the Roborock app."],
    ]],
    ['one the vacuum does not accept', 9, ['11:00 Mon', 'The rooms on the map have changed. Choose them again.', 'triangle'], [
      ['When', 'Time: 11:00', 'Chosen days: Mon'],
      ['What', 'Rooms: Kitchen, Living room', 'Mode: Vac & Mop', 'The rooms on the map have changed. Choose them again.'],
    ]],
    ['a time that cannot be read', 10, ['Set up in the Roborock app', 'Whole home, Vac & Mop', 'On'], [
      ['What', 'What to clean: Whole home', 'Mode: Vac & Mop', "This clean uses something the card doesn't know. Change it in the Roborock app."],
    ]],
    // Its time and what it does say the same: once.
    ['nothing that can be read', 11, ['Set up in the Roborock app', ''], [
      ['What', "This clean uses something the card doesn't know. Change it in the Roborock app."],
    ]],
  ])('shows %s in the list and opened', async (_name, digit, row, opened) => {
    const { root } = await show({ schedules: { entries: some(digit), next: null } });
    expect(said(rows(root)[0])).toEqual(row);
    expect(details(root)).toEqual(opened);
    // Only what is off is quiet.
    expect(root.querySelector('.entry-row.dim') !== null).toBe(recorded(digit).state === 'off');
    // With `controls: false` nothing changes anything.
    expect(root.querySelector('[role="switch"], .schedule-delete, .schedule-locked')).toBeNull();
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

  it('says that the map is the one from before a patrol, as long as it is shown, also without the rooms of a map', async () => {
    const live = (state: string, kept = true) =>
      ({ status: 'ready', data: { ...liveSchedules, state, map_before_patrol: kept, schedules: { ...ALL, entries: some(1) } } as unknown as LivePayload }) as const;
    const none = { grid: null, names: {} };
    const { root, again } = await show({ data: { live: live('patrol'), mapPicture: () => picture, mapRooms: none } });
    const line = root.querySelector('.zone-stage > .map-note')!;
    expect(line.textContent).toBe('The map from before the patrol. It does not show where the vacuum is.');
    expect(line.previousElementSibling!.classList.contains('map-frame')).toBe(true);
    expect(root.querySelector('.map-room')).toBeNull();
    await again({ data: { live: live('patrol'), mapRooms: none } });
    expect(root.querySelector('.map-note')).toBeNull();
    await again({ data: { live: live('charging'), mapPicture: () => picture } });
    expect(root.querySelector('.map-note')).not.toBeNull();
    await again({ data: { live: live('charging', false), mapPicture: () => picture } });
    expect(root.querySelector('.map-note')).toBeNull();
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
      const rooms = { area: 'rooms', grid: GRID, chosen: [17], zones: [], frame: null, names: NAMES, choose: vi.fn(), toggle: vi.fn(), select: vi.fn(), setZones: vi.fn(), clear: vi.fn() };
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

    describe('that the card draws', () => {
      const PLAN = plan(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]);
      const labels = [{ id: 1, x: 0.18, y: 0.5 }, { id: 2, x: 0.8, y: 0.5 }];
      const modelOf = (more: Parameters<typeof drawingOf>[1] = {}) =>
        nextModel(null, drawingOf(PLAN, { labels, robot: { x: 10500, y: 5500, angle: 0 }, dock: { x: 11500, y: 5500, angle: 0 }, ...more }, { points: [[10100, 5900], [10500, 5500]] }));
      const given = (model: MapModel, more: Partial<DashboardData> = {}): Partial<DashboardData> => ({
        mapDrawing: { model, fallback: false, name: 'Home' }, mapPicture: () => picture, mapRooms: { grid: model.drawing.grid, names: { '1': 'Bedroom', '2': 'Kitchen' } }, ...more,
      });
      const entry = { ...recorded(5), rooms: [{ id: 2, name: 'Kitchen', on_map: true }] } as unknown as ScheduleEntry;
      const has = (root: ParentNode, ...names: string[]) => names.map((name) => root.querySelector(name) !== null);

      it('greys the other rooms and rings those of the clean, without the way of the robot', async () => {
        const { root } = await show({ schedules: { entries: [entry] }, data: given(modelOf()) });
        expect(has(root, 'svg.map-drawing', 'img', '.map-rooms-shade', '.map-way', '.robot-halo', '.map-robot', '.map-dock')).toEqual([true, false, false, false, false, true, true]);
        expect([...root.querySelectorAll('.map-floor')].map((one) => one.getAttribute('style')!.includes('--rr-map-off'))).toEqual([true, false]);
        expect(root.querySelectorAll('.map-ring')).toHaveLength(1);
        expect(texts(root, '.map-room')).toEqual(['Bedroom', 'Kitchen']);
      });

      it('has the names make way for a robot that stands, never for one that moves', async () => {
        vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
        const model = modelOf({ robot: { x: 10350, y: 5500, angle: 0 } });
        const at = async (state: string) => {
          const { root } = await show({ data: given(model, { live: { status: 'ready', data: { ...liveSchedules, state, schedules: { ...ALL, entries: [entry] } } } as unknown as DashboardData['live'] }) });
          return root.querySelector('.map-room[data-room="1"]')!.getAttribute('style');
        };
        expect(await at('returning_home')).toBe(await at('segment_cleaning'));
        expect(await at('charging')).not.toBe(await at('segment_cleaning'));
      });

      it('has the icon of the furniture light in a room that is not of the clean', async () => {
        vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
        const bed = [[10100, 5900], [10300, 5900], [10300, 5700], [10100, 5700]];
        const { root } = await show({ schedules: { entries: [entry] }, data: given(modelOf({ furniture: [{ kind: 45, points: bed }], robot: null })) });
        expect([...root.querySelectorAll('.map-furniture-icon')].map((one) => one.classList.contains('off'))).toEqual([true]);
      });

      it('has no dirty places, neither their areas nor their icons', async () => {
        vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
        const box = [[10100, 5900], [10500, 5900], [10500, 5500], [10100, 5500]];
        const { root } = await show({ schedules: { entries: [entry] }, data: given(modelOf({ dirty: [{ kind: 'dry', points: box }], furniture: [{ kind: 45, points: box }] })) });
        // On a map with a size: the furniture has its icon, also where the dirt would have its own.
        expect(has(root, '.map-furniture-icon', '.map-dirty', '.map-dirty-icon', '.map-legend')).toEqual([true, false, false, false]);
        // Nor do its names make way for them: one lies in the middle of the first room.
        const middle = [[10200, 5700], [10500, 5700], [10500, 5300], [10200, 5300]];
        const names = async (dirty: { kind: 'dry'; points: number[][] }[]) =>
          [...(await show({ schedules: { entries: [entry] }, data: given(modelOf({ dirty })) })).root.querySelectorAll('.map-room')].map((one) => one.outerHTML);
        const usual = await names([]);
        expect(usual).toHaveLength(2);
        expect(await names([{ kind: 'dry', points: middle }])).toEqual(usual);
      });

      it('keeps its zoom and its proportions with those of the same map in Now', async () => {
        const mapShape: DashboardData['mapShape'] = {};
        const model = modelOf();
        const live = { status: 'ready', data: { ...liveSchedules, map_entity: null, map_drawing: { map: 0, version: 'd1' }, schedules: { ...ALL, entries: [entry] } } } as unknown as DashboardData['live'];
        await show({ data: given(model, { mapShape, live }) });
        expect(mapShape.entity).toBe(`${VACUUM} map 0`);
      });

      it('reads the rooms of the drawing while those of a newer map are on their way', async () => {
        const model = modelOf();
        const { root } = await show({ schedules: { entries: [entry] }, data: given(model, { mapRooms: { grid: null, names: { '1': 'Bedroom' } } }) });
        expect(root.querySelectorAll('.map-room')).toHaveLength(2);
      });

      it('on patrol is the plan with the dock alone, and with when it is of', async () => {
        const { root } = await show({ schedules: { entries: [entry] }, data: given(modelOf({ held: true, map_rooms_version: null }), { mapRooms: { grid: null, names: {} } }) });
        expect(has(root, 'svg.map-drawing', '.map-room', '.map-ring', '.map-robot', '.map-dock', '.zone-stage .map-note')).toEqual([true, false, false, false, true, true]);
      });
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

  describe('the switches and Delete', () => {
    /** The changes as the shell gives them; `answer` ends the call that is out. */
    const changing = (more: Partial<ScheduleControls> = {}) => {
      let answer!: (code: string) => Promise<void>;
      const send = vi.fn(() => new Promise((resolve) => {
        answer = (code) => act(async () => resolve({ code }));
      }));
      const scheduleControls = { sending: null, notice: null, send, ...more } as unknown as ScheduleControls;
      return { scheduleControls, send, answer: (code: string) => answer(code) };
    };
    const flips = (root: ParentNode, digit: number) =>
      rows(root).find((row) => row.dataset.entry === recorded(digit).id)!.querySelector<HTMLElement>('[role="switch"]');
    const pill = (root: ParentNode, name: string) =>
      [...root.querySelectorAll<HTMLElement>('.schedule-delete button')].find((one) => one.textContent === name)!;
    const without = (digit: number) => ({ entries: ALL.entries.filter(({ id }) => id !== recorded(digit).id) });
    const UNKNOWN = "This clean uses something the card doesn't know.";

    it('are on each clean that is on or off, named by it', async () => {
      const { root } = await show({ data: changing() });
      expect(rows(root).map((row) => {
        const flip = row.querySelector('[role="switch"]');
        return [row.dataset.entry!.slice(-2), flip && [flip.getAttribute('aria-checked'), flip.getAttribute('aria-disabled')]];
      })).toEqual([
        ['04', ['true', null]], ['02', ['true', null]],
        // A room of it is gone; and the one that runs once has passed.
        ['05', ['false', 'true']], ['09', null], ['03', ['false', null]], ['06', ['false', 'true']],
        ['01', ['true', null]], ['07', ['true', null]], ['08', ['false', null]], ['10', ['true', null]], ['11', null],
      ]);
      expect([1, 7, 10].map((digit) => flips(root, digit)!.getAttribute('aria-label'))).toEqual([
        '17:43 Mon, Kitchen, Living room, Vac & Mop', '20:00 Every day, Patrol', 'Set up in the Roborock app, Whole home, Vac & Mop',
      ]);
    });

    it('a tap on the row opens and never switches, one on the switch sends and never opens', async () => {
      const { scheduleControls, send } = changing();
      const { root, memory } = await show({ data: { scheduleControls } });
      await tap(opener(root, 2));
      expect([send.mock.calls.length, memory.open]).toEqual([0, recorded(2).id]);
      await tap(flips(root, 1)!);
      await tap(flips(root, 3)!);
      expect(memory.open).toBe(recorded(2).id);
      expect(send.mock.calls).toEqual([
        [{ action: 'switch_schedule', schedule: recorded(1).id, on: false, version: recorded(1).version }],
        [{ action: 'switch_schedule', schedule: recorded(3).id, on: true, version: recorded(3).version }],
      ]);
      // Nothing moves before the vacuum has it.
      expect(flips(root, 1)!.getAttribute('aria-checked')).toBe('true');
      await tap(flips(root, 5)!);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('wait for the one that is out, whose ring stays through a push', async () => {
      const { scheduleControls, send } = changing({ sending: { id: recorded(1).id, action: 'switch_schedule' } });
      const given = { data: { scheduleControls } };
      const { root, again } = await show(given);
      await again({ ...given, schedules: { entries: ALL.entries.map((entry) => (entry.id === recorded(1).id ? { ...entry, state: 'off' as const } : entry)) } });
      expect([flips(root, 1)!.getAttribute('aria-busy'), flips(root, 1)!.querySelector('.control-spinner')]).toEqual(['true', expect.anything()]);
      expect([flips(root, 2)!.getAttribute('aria-disabled'), flips(root, 2)!.getAttribute('aria-busy')]).toEqual(['true', null]);
      expect(pill(root, 'Delete').getAttribute('aria-disabled')).toBe('true');
      for (const one of [flips(root, 1)!, flips(root, 2)!, pill(root, 'Delete')]) {
        await tap(one);
      }
      expect(send).not.toHaveBeenCalled();
      expect(root.querySelector('.part-question')).toBeNull();
    });

    it.each<[string, Partial<ScheduleEntry>, string, string]>([
      ['time_passed', { ...recorded(6), date: '12-07' }, 'This time has passed.', 'Ten termin już minął.'],
      ['rooms_gone', recorded(5), '1 room is no longer on the map.', '1 pokoju nie ma już na mapie.'],
      ['zone_unknown', { ...recorded(6), blocked: 'zone_unknown', date: '12-07' }, "The vacuum's time zone is not known, so this clean cannot be turned on here.", 'Nie wiadomo, w jakiej strefie czasowej działa robot, więc tego sprzątania nie można tu włączyć.'],
      ['admins_only of a patrol', { ...recorded(7), state: 'off', blocked: 'admins_only' }, 'Only a Home Assistant administrator can turn a patrol on.', 'Patrol może włączyć tylko administrator Home Assistanta.'],
      ['admins_only of something else', { ...recorded(8), blocked: 'admins_only' }, 'Only a Home Assistant administrator can turn this on.', 'To może włączyć tylko administrator Home Assistanta.'],
    ])('say once in the row and once opened why it cannot be turned on: %s', async (_name, entry, english, polish) => {
      for (const [language, line] of [['en', english], ['pl', polish]]) {
        const { root } = await show({ language, schedules: { next: null, entries: [entry as ScheduleEntry] }, data: changing() });
        expect(texts(root, '.schedule-list .entry-line').filter((one) => one === line)).toHaveLength(1);
        expect(texts(root, '.zone-details .control-note').filter((one) => one === line)).toHaveLength(1);
        expect(root.querySelector('[role="switch"]')!.getAttribute('aria-disabled')).toBe('true');
      }
    });

    it('give no words to a reason of a newer integration', async () => {
      const entry = { ...recorded(3), edit: 'all', blocked: 'new_one' } as unknown as ScheduleEntry;
      const { root } = await show({ schedules: { entries: [entry] }, data: changing() });
      expect(root.querySelector('[role="switch"]')!.getAttribute('aria-disabled')).toBe('true');
      expect(texts(root, '.zone-details .control-note')).toEqual([]);
      expect(texts(root, '.schedule-list .entry-line')).toEqual(['Whole home, Vac & Mop']);
    });

    // What can be done here is said only where it can.
    it.each<[string, Partial<ScheduleEntry>, Partial<SchedulesPayload>, string]>([
      ['unknown, on', { ...recorded(3), state: 'on' }, {}, `${UNKNOWN} You can turn it off or on and delete it here; change it in the Roborock app.`],
      ['unknown, off', recorded(3), {}, `${UNKNOWN} You can turn it off or on and delete it here; change it in the Roborock app.`],
      ['unknown, blocked', { ...recorded(3), blocked: 'rooms_gone' }, {}, `${UNKNOWN} Change it in the Roborock app.`],
      ['unknown, on, a room gone', { ...recorded(5), state: 'on', blocked: null, edit: 'none' }, {}, `${UNKNOWN} Change it in the Roborock app.`],
      ['unknown, on, its date passed', { ...recorded(6), state: 'on', blocked: null, edit: 'none' }, {}, `${UNKNOWN} Change it in the Roborock app.`],
      ['unknown, once, today, its time passed', { ...recorded(6), date: '12-07', state: 'on', blocked: null, edit: 'none' }, {}, `${UNKNOWN} Change it in the Roborock app.`],
      ['unknown, once, no zone', { ...recorded(6), date: '12-07', state: 'on', blocked: null, edit: 'none' }, { zone: null }, `${UNKNOWN} Change it in the Roborock app.`],
      ['unknown, once, today', { ...recorded(6), date: '12-07', time: '23:00', state: 'on', blocked: null, edit: 'none' }, {}, `${UNKNOWN} You can turn it off or on and delete it here; change it in the Roborock app.`],
      ['no clean, on, not to be turned on again', { ...recorded(8), state: 'on' }, { can_turn_on_other: false }, `${UNKNOWN} Change it in the Roborock app.`],
      ['without a switch', recorded(11), {}, `${UNKNOWN} Change it in the Roborock app.`],
      ['another map', recorded(4), {}, 'This clean is for another map. You can turn it off or on and delete it here.'],
      ['another map, its date passed', { ...recorded(4), date: '12-04', days: null }, {}, 'This clean is for another map.'],
      ['a patrol', recorded(7), { can_turn_on_other: false }, 'A patrol set up in the Roborock app. You can turn it off or delete it here.'],
      ['a patrol that is off', { ...recorded(7), state: 'off' }, {}, 'A patrol set up in the Roborock app.'],
      ['a patrol, not to be changed', recorded(7), { can_change: false }, 'A patrol set up in the Roborock app.'],
      ['another map, not to be changed', recorded(4), { can_change: false }, 'This clean is for another map.'],
      ['unknown, not to be changed', recorded(3), { can_change: false }, `${UNKNOWN} Change it in the Roborock app.`],
      ['not accepted, only for the app', { ...recorded(4), state: 'disable' }, {}, 'The vacuum does not accept this clean. Change it in the Roborock app.'],
    ])('leave an opened clean true: %s', async (_name, entry, schedules, line) => {
      const { root } = await show({ schedules: { next: null, ...schedules, entries: [entry as ScheduleEntry] }, data: changing() });
      expect(texts(root, '.schedule-what .control-note')[entry.id === recorded(5).id ? 1 : 0]).toBe(line);
      // Whatever it is, whoever may change the schedule can delete it.
      expect(!!pill(root, 'Delete')).toBe(schedules.can_change !== false);
    });

    it('wait for whoever may not change the schedule, who is told so once and has no Delete', async () => {
      const { scheduleControls, send } = changing({ notice: { id: 'x', text: 'Old' } });
      const { root, again, memory } = await show({ schedules: { can_change: false }, data: { scheduleControls } });
      const switches = [...root.querySelectorAll<HTMLElement>('[role="switch"]')];
      expect(switches.map((one) => one.getAttribute('aria-disabled'))).toEqual(Array(9).fill('true'));
      expect([flips(root, 1)!.getAttribute('aria-checked'), flips(root, 3)!.getAttribute('aria-checked')]).toEqual(['true', 'false']);
      await tap(flips(root, 1)!);
      await tap(flips(root, 3)!);
      expect(send).not.toHaveBeenCalled();
      expect(root.querySelector('.schedule-delete')).toBeNull();
      expect(root.textContent).not.toContain('Old');
      const line = 'Only a Home Assistant administrator can change the schedule.';
      expect(texts(root, '.control-note').filter((text) => text === line)).toHaveLength(1);
      expect(root.querySelector('.schedule-locked')!.nextElementSibling!.classList.contains('zones')).toBe(true);
      // No row says it again.
      const patrol = { ...recorded(7), state: 'off', blocked: 'admins_only' } as ScheduleEntry;
      await again({ schedules: { can_change: false, entries: [patrol], next: null }, data: changing() });
      expect(texts(root, '.schedule-list .entry-line')).toEqual(['Patrol']);
      // An empty list says it for Add, unless the vacuum takes no new clean anyway.
      await again({ schedules: { can_change: false, entries: [], next: null }, data: changing() });
      expect(root.textContent).toContain(line);
      memory.offer = { saves: false, takesRooms: true, modes: [] };
      await again({ schedules: { can_change: false, entries: [], next: null }, data: changing() });
      expect(root.textContent).not.toContain(line);
      await again({ language: 'pl', schedules: { can_change: false }, data: changing() });
      expect(root.querySelector('.schedule-locked')!.textContent).toBe('Harmonogram może zmieniać tylko administrator Home Assistanta.');
    });

    it('have what the last change has to say at the top of the tab, announced, over the clock', async () => {
      const notice = { id: recorded(1).id, text: 'Not confirmed' };
      const { root } = await show({ schedules: { zone: 'Europe/London', zone_differs: true }, data: changing({ notice }) });
      const [first, clock] = root.querySelectorAll('.tab-notices');
      expect(first.querySelector('[role="status"]')!.textContent).toBe('Not confirmed');
      expect(clock.querySelector('[role="status"]')).toBeNull();
      expect(first.nextElementSibling).toBe(clock);
    });

    describe('Delete', () => {
      const asks = (root: ParentNode) => root.querySelector('.schedule-delete .part-question') !== null;

      it('asks first, with the focus on Cancel; Cancel and Esc give it back', async () => {
        const { scheduleControls, send } = changing();
        const { root } = await show({ data: { scheduleControls } });
        await tap(pill(root, 'Delete'));
        expect(texts(root, '.schedule-delete p, .schedule-delete button')).toEqual(['Delete this clean from the schedule?', 'Delete', 'Cancel']);
        expect(document.activeElement).toBe(pill(root, 'Cancel'));
        await tap(pill(root, 'Cancel'));
        expect([asks(root), document.activeElement]).toEqual([false, pill(root, 'Delete')]);
        await tap(pill(root, 'Delete'));
        const outside = vi.fn();
        document.body.addEventListener('keydown', outside);
        const key = (name: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
        await key('Escape');
        expect([asks(root), document.activeElement, outside.mock.calls.length]).toEqual([false, pill(root, 'Delete'), 0]);
        // Without a question Esc is for what is around it.
        await key('Escape');
        expect(outside).toHaveBeenCalledOnce();
        document.body.removeEventListener('keydown', outside);
        expect(send).not.toHaveBeenCalled();
      });

      it('goes with its clean as another one is opened', async () => {
        const { root } = await show({ data: changing() });
        await tap(pill(root, 'Delete'));
        await tap(opener(root, 2));
        expect(asks(root)).toBe(false);
        expect(document.activeElement).toBe(opener(root, 2));
      });

      it.each<[string, Form, boolean]>([
        ['beside the list, the list first', 'wide', true],
        ['beside the list, the answer first', 'wide', false],
        ['on a phone, the list first', 'narrow', true],
        ['on a phone, the answer first', 'narrow', false],
      ])('closes the clean once it is gone, with the focus on the next row: %s', async (_name, form, listFirst) => {
        const { scheduleControls, send, answer } = changing();
        const { root, again, memory } = await show({ form, data: { scheduleControls } });
        await tap(opener(root, 3));
        await tap(pill(root, 'Delete'));
        await tap(pill(root, 'Delete'));
        expect(send.mock.calls).toEqual([[{ action: 'delete_schedule', schedule: recorded(3).id }]]);
        const out: Given = { form, data: { scheduleControls: { ...scheduleControls, sending: { id: recorded(3).id, action: 'delete_schedule' } } } };
        await again(out);
        expect(pill(root, 'Delete').getAttribute('aria-busy')).toBe('true');
        // Neither again, nor away from it, while it is out.
        await tap(pill(root, 'Cancel'));
        await tap(pill(root, 'Delete'));
        expect([send.mock.calls.length, asks(root)]).toEqual([1, true]);
        if (listFirst) {
          await again({ ...out, schedules: without(3) });
          await answer('ok');
        } else {
          await answer('ok');
          // The clean closes with the answer, whenever its row goes.
          expect(memory.open).toBeNull();
        }
        await again({ form, schedules: without(3), data: { scheduleControls } });
        expect([memory.open, asks(root)]).toEqual([null, false]);
        // By the time of day the one of 15:00 stands after the one of 12:00.
        expect(document.activeElement).toBe(opener(root, 6));
      });

      it('of the last one of the list gives the focus to the list', async () => {
        const { scheduleControls, answer } = changing();
        const { root, again } = await show({ data: { scheduleControls } });
        await tap(opener(root, 11));
        await tap(pill(root, 'Delete'));
        await tap(pill(root, 'Delete'));
        await answer('ok');
        await again({ schedules: without(11), data: { scheduleControls } });
        expect(document.activeElement).toBe(root.querySelector('.schedule-list'));
      });

      it('that did not go through leaves the clean open, with the focus on Delete', async () => {
        const { scheduleControls, answer } = changing();
        const { root, again, memory } = await show({ form: 'narrow', data: { scheduleControls } });
        await tap(opener(root, 3));
        await tap(pill(root, 'Delete'));
        await tap(pill(root, 'Delete'));
        await again({ form: 'narrow', data: { scheduleControls: { ...scheduleControls, sending: { id: recorded(3).id, action: 'delete_schedule' } } } });
        await answer('timeout');
        await again({ form: 'narrow', data: { scheduleControls } });
        expect([asks(root), memory.open]).toEqual([false, recorded(3).id]);
        expect(document.activeElement).toBe(pill(root, 'Delete'));
        // Deleted elsewhere later, it closes as any other: the focus on the first row.
        await again({ form: 'narrow', schedules: without(3), data: { scheduleControls } });
        expect(document.activeElement).toBe(opener(root, 4));
      });

      it('shows its ring again after another tab, and takes no focus', async () => {
        const { scheduleControls } = changing({ sending: { id: recorded(1).id, action: 'delete_schedule' } });
        const { root } = await show({ data: { scheduleControls } });
        expect([asks(root), pill(root, 'Delete').getAttribute('aria-busy')]).toEqual([true, 'true']);
        expect(document.activeElement).toBe(document.body);
      });

      it.each([
        ['en', 'Delete', 'Delete this patrol from the schedule?'],
        ['pl', 'Usuń', 'Usunąć ten patrol z harmonogramu?'],
      ])('names a patrol as one (%s)', async (language, name, question) => {
        const { root } = await show({ language, data: changing() });
        await tap(opener(root, 7));
        await tap(pill(root, name));
        expect(texts(root, '.schedule-delete p')).toEqual([question]);
      });

      it('reads in Polish', async () => {
        const { root } = await show({ language: 'pl', data: changing() });
        await tap(pill(root, 'Usuń'));
        expect(texts(root, '.schedule-delete p, .schedule-delete button')).toEqual(['Usunąć to sprzątanie z harmonogramu?', 'Usuń', 'Anuluj']);
      });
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
