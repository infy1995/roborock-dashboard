import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../../tests/fixtures/websocket/commands.json';
import liveSchedules from '../../../../tests/fixtures/websocket/live_schedules.json';
import type { DashboardData, ScheduleMemory } from '../../card/panels';
import type { ControlAnswer } from '../../data/controls';
import type { RoomGrid } from '../../data/map-rooms';
import { PhotoChanges } from '../../data/photo-changes';
import type { ScheduleCall, ScheduleControls } from '../../data/schedules';
import type { LivePayload, RoomModeSettings, ScheduleEntry, SchedulesPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { nextModel, type MapModel } from '../../map/model';
import { drawingOf, rows as plan } from '../../testing/maps';
import { mount, noFacts, noSchedules, texts, VACUUM } from '../../testing/fake-hass';
import { HOUSE, houseGrid } from '../../testing/zones';
import type { Form } from '../../ui/form';
import { finger, guardTaps } from '../../testing/finger';
import { QUICK } from '../../ui/press';
import { ScheduleTab } from './index';
import { mapViewOf } from '../../testing/map-view';

const ALL = liveSchedules.schedules as SchedulesPayload;
const recorded = (digit: number) => ALL.entries.find(({ id }) => id.endsWith(String(digit).padStart(2, '0')))!;
const MODES = commands.answers.schedules.examples.ok.modes as RoomModeSettings[];
const OFFER = { saves: true, takesRooms: true, modes: MODES };
const NOW = new Date('2026-12-07T19:30:00Z');
/** The room 16 in the upper left quarter, 17 over the lower half. */
const gridWith = (version: string, map = 0): RoomGrid => ({
  ...houseGrid,
  payload: { ...HOUSE, map, version, labels: [{ id: 16, x: 0.25, y: 0.25 }, { id: 17, x: 0.5, y: 0.75 }] },
});
const GRID = gridWith('v1');
const NAMES = { '16': 'Kitchen', '17': 'Living room' };
/** Of two rooms, and of the whole home. */
const ROOMS = { ...recorded(1), values: { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 } } as ScheduleEntry;
const WHOLE = { ...ROOMS, id: '1766570000012', version: 'aaaa', time: '10:15', days: [2], map: null, map_name: null, rooms: [] } as ScheduleEntry;
const PICTURE = { url: '/map.png', asked: 0 } as unknown as ReturnType<DashboardData['mapPicture']>;

interface Given {
  entries?: ScheduleEntry[];
  schedules?: Partial<SchedulesPayload>;
  offer?: ScheduleMemory['offer'];
  grid?: RoomGrid | null;
  /** The map that the card draws, in the place of the picture. */
  model?: MapModel;
  form?: Form;
  language?: string;
  /** False without the controls of the card. */
  controls?: boolean;
  /** The clean that is open. */
  open?: string | null;
}

/** The tab with the memory and the controls that the shell keeps, so that it can go and come back. */
async function show(first: Given = {}) {
  const memory: ScheduleMemory = { open: first.open ?? null, draft: null, offer: first.offer === undefined ? OFFER : first.offer };
  const kept = { photoChanges: new PhotoChanges(), failedPictures: new Set(), mapShape: {}, mapZoom: { places: new Map() }, mapView: mapViewOf() };
  let given = first;
  let sending: ScheduleControls['sending'] = null;
  let settle: ((answer: ControlAnswer) => void) | null = null;
  let notice: ScheduleControls['notice'] = null;
  const forget = vi.fn();
  const send = vi.fn((call: ScheduleCall, answered?: (answer: ControlAnswer) => void) => {
    sending = { id: call.schedule, action: call.action };
    memory.out = call;
    void draw();
    return new Promise<ControlAnswer>((resolve) => {
      settle = (answer) => {
        sending = null;
        memory.out = null;
        answered?.(answer);
        resolve(answer);
      };
    });
  });
  const element = () => {
    const { entries = [ROOMS, WHOLE], schedules, grid = GRID, model = null, form = 'wide', language = 'en', controls = true } = given;
    return (
      <ScheduleTab
        data={
          {
            ...noSchedules(),
            live: {
              status: 'ready',
              data: { ...liveSchedules, schedules: { ...ALL, next: null, entries, ...schedules } } as unknown as LivePayload,
            },
            entityId: VACUUM,
            facts: noFacts(),
            mapPicture: () => PICTURE,
            mapRooms: { grid, names: NAMES },
            controls: null,
            ...(model && { mapDrawing: { model, fallback: false, name: 'Home' } }),
            ...kept,
            schedule: memory,
            scheduleControls: controls ? { sending, notice, send, forget } : null,
            useSchedules: () => ({ asking: false, retry: vi.fn() }),
          } as unknown as DashboardData
        }
        nav={{ panel: 'schedule', recordId: null, view: 'cleans', available: () => true, open: () => {} }}
        t={createTranslator(language)}
        language={language}
        form={form}
      />
    );
  };
  const root = await mount(element());
  const draw = () => render(element(), root);
  return {
    root, memory, send, forget,
    /** What the last change has to say, and of which clean. */
    say: (id: string | null, more: { differs?: boolean } = {}) => act(() => {
      notice = id === null ? null : { id, text: 'Not confirmed', ...more };
      draw();
    }),
    again: (next: Given = {}) => act(() => {
      given = { ...given, ...next };
      draw();
    }),
    /** Another tab, then this one again. */
    leave: () => act(() => render(null, root)),
    answer: (answer: ControlAnswer, entries?: ScheduleEntry[]) =>
      act(async () => {
        given = { ...given, ...(entries && { entries }) };
        settle!(answer);
        draw();
      }),
  };
}

const press = (target: Element | null | undefined) =>
  act(() => {
    (target as HTMLElement).focus();
    (target as HTMLElement).click();
  });
/** A button by the words on it, in the form or in the head of the list. */
const named = (root: ParentNode, name: string, within = '.zone-details') =>
  [...root.querySelectorAll<HTMLElement>(`${within} button`)].find((one) => one.textContent === name);
const add = (root: ParentNode) => named(root, 'Add', '.schedule-list')!;
const save = (root: ParentNode) => root.querySelector<HTMLElement>('.schedule-save .control-main')!;
const cancel = (root: ParentNode) => root.querySelector<HTMLElement>('.schedule-save .control-secondary')!;
const line = (root: ParentNode) => root.querySelector('.schedule-save > .control-note')?.textContent;
const field = (root: ParentNode) => root.querySelector<HTMLInputElement>('.schedule-time input');
const setTime = (root: ParentNode, time: string) =>
  act(() => {
    field(root)!.value = time;
    field(root)!.dispatchEvent(new Event('input', { bubbles: true }));
  });
const day = (root: ParentNode, name: string) => root.querySelector<HTMLElement>(`.schedule-days [aria-label="${name}"]`);
const pressed = (root: ParentNode) =>
  [...root.querySelectorAll('.schedule-days [aria-pressed="true"]')].map((one) => one.getAttribute('aria-label'));
const place = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLElement>('.schedule-what .clean-tab')].find((one) => one.textContent!.startsWith(name));
const row = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-entry="${id}"]`)!;
const opener = (root: ParentNode, id: string) => row(root, id).querySelector<HTMLElement>('.setting-row')!;
const flip = (root: ParentNode, id: string) => row(root, id).querySelector<HTMLElement>('[role="switch"]')!;
const heading = (root: ParentNode) => root.querySelector('.schedule-head')?.textContent;
/** The rooms of the map with their checks, which are buttons of their own. */
const room = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLElement>('.map-view [role="checkbox"], .map-view [aria-pressed], .map-view [aria-checked]')].find((one) =>
    (one.getAttribute('aria-label') ?? one.textContent)!.includes(name),
  );
/** Tells the map its size, as a browser does once the picture is there. */
const loadMap = (root: ParentNode) =>
  act(() => {
    const img = root.querySelector<HTMLImageElement>('img.map')!;
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 300, configurable: true });
    img.dispatchEvent(new Event('load'));
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('Save and the question of Delete', () => {
  it.each([
    ['Delete, as its question comes', false],
    ['Cancel of the question, as it goes', true],
  ])('takes no second tap of a double tap on %s, but a key on the question at once', async (_name, asked) => {
    const { later, leave } = await guardTaps();
    const { root, send } = await show({ open: ROOMS.id });
    await press(day(root, 'Saturday'));
    const ofDelete = (name: string) => [...root.querySelectorAll<HTMLElement>('.schedule-delete button')].find((one) => one.textContent === name)!;
    if (asked) {
      await press(ofDelete('Delete'));
      later(2 * QUICK);
    }
    await finger(ofDelete(asked ? 'Cancel' : 'Delete'));
    expect(root.querySelector('.part-question') === null).toBe(asked);
    later(200);
    await finger(save(root));
    expect(send).not.toHaveBeenCalled();
    if (!asked) {
      const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      expect(ofDelete('Cancel').dispatchEvent(key)).toBe(true);
    }
    later(QUICK);
    await finger(save(root));
    expect(send.mock.calls.map(([call]) => call.action)).toEqual(['save_schedule']);
    leave();
  });
});

describe('a double tap where the list and the form take each other\'s place', () => {
  it.each([
    ['a row, as its form comes with Save', null, 'save_schedule'],
    ['Cancel, as the list comes back with its switches', ROOMS.id, 'switch_schedule'],
  ])('sends nothing by its second tap on %s', async (_name, open, action) => {
    const { later, leave } = await guardTaps();
    const { root, send } = await show({ open, form: 'narrow' });
    const under = () => (open === null ? save(root) : flip(root, WHOLE.id));
    await finger(open === null ? opener(root, ROOMS.id) : cancel(root));
    later(200);
    await finger(under());
    expect(send).not.toHaveBeenCalled();
    later(QUICK);
    await finger(under());
    expect(send.mock.calls.map(([call]) => call.action)).toEqual([action]);
    leave();
  });
});

describe('the form of a new clean', () => {
  it('goes from nothing to its call, and says on the way what Save waits for', async () => {
    const { root, send, answer, memory } = await show();
    await press(add(root));
    expect(heading(root)).toBe('New clean');
    expect(document.activeElement).toBe(field(root));
    expect([field(root)!.value, pressed(root), line(root), named(root, 'Delete')]).toEqual(['', [], 'Choose a time and at least one day.', undefined]);
    expect(texts(root, '.schedule-when .control-note')).toEqual(['']);
    expect(save(root).getAttribute('aria-disabled')).toBe('true');
    await press(save(root));
    expect(send).not.toHaveBeenCalled();
    await setTime(root, '07:05');
    await press(day(root, 'Saturday'));
    // Monday evening for the vacuum.
    expect(texts(root, '.schedule-when .control-note')).toEqual(['Next: Saturday, 12 December']);
    expect(line(root)).toBe('');
    await press(day(root, 'Sunday'));
    await press(place(root, 'Rooms'));
    expect(line(root)).toBe('Choose at least one room.');
    await loadMap(root);
    await press(room(root, 'Living room'));
    expect(line(root)).toBe('');
    await press(save(root));
    expect(send.mock.calls.map(([call]) => call)).toEqual([
      {
        action: 'save_schedule', schedule: String(NOW.getTime()), version: null, time: '07:05', days: [0, 6],
        place: { kind: 'rooms', map: 0, map_rooms_version: 'v1', segments: [17] },
        values: { mode: 'vac_and_mop', fan: 102, water: 202, route: 300, passes: 1 },
      },
    ]);
    // Everything waits with it.
    expect(save(root).getAttribute('aria-busy')).toBe('true');
    await press(cancel(root));
    await press(day(root, 'Monday'));
    await press(room(root, 'Kitchen'));
    await press(opener(root, ROOMS.id));
    await press(add(root));
    expect([pressed(root), heading(root)]).toEqual([['Saturday', 'Sunday'], 'New clean']);
    expect(add(root).getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('.schedule-unsaved')).toBeNull();
    const saved = { ...ROOMS, id: String(NOW.getTime()), version: 'n1', time: '07:05', days: [0, 6] };
    await answer({ code: 'ok' }, [ROOMS, WHOLE, saved]);
    expect([memory.open, heading(root), field(root)!.value]).toEqual([saved.id, undefined, '07:05']);
    expect(opener(root, saved.id).getAttribute('aria-current')).toBe('true');
    // Save stays where it was, with the focus.
    expect(root.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('is not sent while its answer is out, and stays when that is not ok', async () => {
    const { root, send, answer } = await show();
    await press(add(root));
    await setTime(root, '07:05');
    await press(day(root, 'Friday'));
    await press(save(root));
    await press(save(root));
    expect(send).toHaveBeenCalledTimes(1);
    await answer({ code: 'timeout' });
    expect([heading(root), field(root)!.value, pressed(root)]).toEqual(['New clean', '07:05', ['Friday']]);
    await press(save(root));
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  });

  it('is there as it was after another tab and in another form of the card, and Cancel gives back what was open', async () => {
    const { root, memory, again, leave } = await show({ open: WHOLE.id });
    await press(add(root));
    expect(opener(root, WHOLE.id).getAttribute('aria-current')).toBeNull();
    await setTime(root, '06:00');
    await leave();
    await again({ form: 'narrow' });
    expect([heading(root), field(root)!.value]).toEqual(['New clean', '06:00']);
    await again({ form: 'medium' });
    expect(field(root)!.value).toBe('06:00');
    await press(cancel(root));
    expect([memory.open, memory.draft?.draft.id, field(root)!.value]).toEqual([WHOLE.id, WHOLE.id, '10:15']);
    expect(document.activeElement).toBe(add(root));
  });

  it('is saved also where the answer comes while another tab is open', async () => {
    const { root, memory, answer, leave } = await show();
    await press(add(root));
    await setTime(root, '07:05');
    await press(day(root, 'Friday'));
    await press(save(root));
    await leave();
    await answer({ code: 'ok' }, [ROOMS, { ...WHOLE, id: String(NOW.getTime()) }]);
    expect(memory.open).toBe(String(NOW.getTime()));
    expect(field(root)!.value).toBe('10:15');
  });

  it.each([
    ['another clean at its time', [{ ...WHOLE, time: '07:05', days: [1, 2, 3, 4, 5] }], 'Another clean is already set for this time: Mon–Fri.'],
    ['no place left', Array.from({ length: 10 }, (_, at) => ({ ...WHOLE, id: `x${at}` })), 'The schedule is full: it holds 10 cleans.'],
  ])('cannot be saved with %s', async (_name, entries, text) => {
    const { root } = await show({ entries });
    await press(add(root));
    await setTime(root, '07:05');
    for (const name of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
      await press(day(root, name));
    }
    expect([line(root), save(root).getAttribute('aria-disabled')]).toEqual([text, 'true']);
  });

  it('has SmartPlan for the whole home only, and says that it chooses the rest', async () => {
    const { root, memory } = await show();
    await press(add(root));
    await press(named(root, 'ModeVac & Mop'));
    await press([...root.querySelectorAll('.setting-rows button')].find((one) => one.textContent === 'SmartPlan'));
    expect(memory.draft!.draft.values.mode).toBe('smart_mode');
    expect(root.querySelector('.setting-rows')!.textContent).toContain('sets suction, water, passes and route itself');
    await press(place(root, 'Rooms'));
    expect(memory.draft!.draft.values.mode).toBe('vac_and_mop');
    expect([...root.querySelectorAll('.setting-rows button')].map((one) => one.textContent)).not.toContain('SmartPlan');
  });

  it('has no Rooms on a vacuum that takes none', async () => {
    const { root } = await show({ offer: { ...OFFER, takesRooms: false } });
    await press(add(root));
    expect(place(root, 'Rooms')).toBeUndefined();
    expect(texts(root, '.schedule-what dl > div')).toEqual(['What to cleanWhole home']);
  });

  it('waits for the rooms of the map as Clean does, and asks for them again on another map', async () => {
    const { root, again } = await show();
    await press(add(root));
    await setTime(root, '07:05');
    await press(day(root, 'Friday'));
    await press(place(root, 'Rooms'));
    await loadMap(root);
    await press(room(root, 'Kitchen'));
    expect(line(root)).toBe('');
    await again({ grid: null });
    expect([line(root), save(root).getAttribute('aria-disabled')]).toEqual(['', 'true']);
    expect(root.querySelector('.schedule-what')!.textContent).toContain('The rooms of the map are not known yet.');
    await again({ grid: gridWith('v2') });
    expect(line(root)).toBe('The map changed. Choose the rooms again.');
  });

  it('takes a tap on the wall beside a room of a drawn map for that room', async () => {
    // Room 1, 10 cells of wall, room 2: 10 px for a cell.
    const model = nextModel(null, drawingOf(plan(['a'.repeat(15) + '#'.repeat(10) + 'b'.repeat(15), 20]), { labels: [{ id: 1, x: 0.18, y: 0.5 }, { id: 2, x: 0.8, y: 0.5 }] }));
    const { root } = await show({ open: WHOLE.id, model, grid: model.drawing.grid });
    await press(place(root, 'Rooms'));
    const svg = root.querySelector('svg.map')!;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
    for (const clientX of [170, 200]) {
      await act(() => void svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY: 100 })));
    }
    expect([...root.querySelectorAll('.map-room')].map((one) => one.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });

  it('asks for no room of a clean while the map is not known, and has its rooms once it is', async () => {
    const { root, again } = await show({ open: ROOMS.id, grid: null });
    expect([line(root), save(root).getAttribute('aria-disabled')]).toEqual(['', 'true']);
    await again({ grid: GRID });
    expect([place(root, 'Rooms')!.textContent, save(root).getAttribute('aria-disabled')]).toEqual(['Rooms (2)', null]);
  });

  it('is not there without the modes, for whoever may not change the schedule and where nothing can be saved', async () => {
    const { root, again, memory } = await show({ offer: null });
    expect(add(root).getAttribute('aria-disabled')).toBe('true');
    await press(add(root));
    expect([heading(root), root.querySelector('form, .schedule-save')]).toEqual([undefined, null]);
    memory.offer = OFFER;
    await again({ schedules: { can_change: false } });
    expect(add(root).getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('.schedule-save')).toBeNull();
    await again({ schedules: {}, controls: false });
    expect([add(root), root.querySelector('.schedule-save')]).toEqual([undefined, null]);
    memory.offer = { ...OFFER, saves: false };
    await again({ controls: true });
    expect([add(root), root.querySelector('.schedule-save')]).toEqual([undefined, null]);
  });

  it('reads in Polish', async () => {
    const { root } = await show({ language: 'pl' });
    await press(named(root, 'Dodaj', '.schedule-list'));
    expect([heading(root), line(root)]).toEqual(['Nowe sprzątanie', 'Wybierz godzinę i co najmniej jeden dzień.']);
    expect(texts(root, '.schedule-days button')).toEqual(['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd']);
    await setTime(root, '07:05');
    await press(day(root, 'Sobota'));
    expect(texts(root, '.schedule-when .control-note')).toEqual(['Najbliższe: sobota, 12 grudnia']);
    expect([save(root).textContent, cancel(root).textContent]).toEqual(['Zapisz', 'Anuluj']);
  });
});

describe('the form of a clean of the list', () => {
  it('changes only the minute, and keeps the rooms and the values', async () => {
    const { root, send } = await show({ open: ROOMS.id });
    expect([field(root)!.value, pressed(root), place(root, 'Rooms')!.getAttribute('aria-checked')]).toEqual(['17:43', ['Monday'], 'true']);
    expect(texts(root, '.schedule-days button')).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
    await setTime(root, '17:44');
    await press(save(root));
    expect(send.mock.calls[0][0]).toEqual({
      action: 'save_schedule', schedule: ROOMS.id, version: ROOMS.version, time: '17:44', days: [1],
      place: { kind: 'rooms', map: 0, map_rooms_version: 'v1', segments: [16, 17] }, values: ROOMS.values,
    });
  });

  it('may be saved as it is', async () => {
    const { root, send } = await show({ open: WHOLE.id });
    await press(save(root));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['on', 'Save'],
    ['off', 'Save and turn on'],
    ['disable', 'Save and turn on'],
  ] as const)('of one that is %s has "%s"', async (state, label) => {
    const { root } = await show({ entries: [{ ...ROOMS, state }] });
    expect(save(root).textContent).toBe(label);
  });

  it('says above it that the vacuum does not accept it, and asks for its rooms', async () => {
    const { root } = await show({ entries: [recorded(9)] });
    expect(root.querySelector('.schedule-warning')!.textContent).toBe('The rooms on the map have changed. Choose them again.');
    expect(line(root)).toBe('Choose at least one room.');
  });

  it('changes only the time and the days of one in Customize, whose rest is text', async () => {
    const { root, send } = await show({ entries: [recorded(2)] });
    expect(texts(root, '.schedule-what dt, .schedule-what dd')).toEqual(['What to clean', 'Whole home', 'Mode', 'Customize']);
    expect(texts(root, '.schedule-what .control-note')).toEqual(['Only the time and days can be changed here.']);
    await press(day(root, 'Monday'));
    await press(save(root));
    expect(send.mock.calls[0][0]).toMatchObject({ days: [0, 1, 6], values: recorded(2).values });
  });

  it.each([
    ['another map', recorded(4)],
    ['something the card does not know', recorded(3)],
    ['a patrol', recorded(7)],
    ['a time that cannot be read', recorded(10)],
  ])('is not there for %s', async (_name, entry) => {
    const { root } = await show({ entries: [entry] });
    expect(root.querySelector('.schedule-save, .schedule-days')).toBeNull();
    expect(root.querySelector('.schedule-what')).not.toBeNull();
  });

  it('holds back the other rows, Add and every switch while it has changes, until Cancel', async () => {
    const { root, send, memory } = await show({ open: ROOMS.id });
    expect(root.querySelector('.schedule-unsaved')).toBeNull();
    await press(day(root, 'Tuesday'));
    expect(root.querySelector('.schedule-list .schedule-unsaved')!.textContent).toBe('Save or cancel the changes first.');
    for (const target of [flip(root, ROOMS.id), flip(root, WHOLE.id), opener(root, WHOLE.id), opener(root, ROOMS.id), add(root)]) {
      await press(target);
    }
    expect([flip(root, ROOMS.id), flip(root, WHOLE.id), opener(root, WHOLE.id), add(root)].map((one) => one.getAttribute('aria-disabled'))).toEqual(
      Array(4).fill('true'),
    );
    expect([send.mock.calls.length, memory.open, pressed(root)]).toEqual([0, ROOMS.id, ['Monday', 'Tuesday']]);
    await press(cancel(root));
    expect([pressed(root), root.querySelector('.schedule-unsaved')]).toEqual([['Monday'], null]);
    expect(document.activeElement).toBe(cancel(root));
    await press(flip(root, ROOMS.id));
    expect(send.mock.calls[0][0]).toMatchObject({ action: 'switch_schedule', schedule: ROOMS.id });
    // A change of its own clean is out: the form waits with it.
    await press(day(root, 'Tuesday'));
    expect(pressed(root)).toEqual(['Monday']);
  });

  it('keeps its changes when the clean changes meanwhile, and takes the new values without any', async () => {
    const other = { ...ROOMS, version: 'bbbb', time: '18:00', days: [4] };
    const { root, again, send } = await show({ open: ROOMS.id });
    await again({ entries: [other, WHOLE] });
    expect([field(root)!.value, pressed(root)]).toEqual(['18:00', ['Thursday']]);
    await press(day(root, 'Friday'));
    await again({ entries: [{ ...other, version: 'cccc', time: '19:00' }, WHOLE] });
    expect([field(root)!.value, pressed(root)]).toEqual(['18:00', ['Thursday', 'Friday']]);
    await press(save(root));
    expect(send.mock.calls[0][0]).toMatchObject({ version: 'bbbb', time: '18:00' });
  });

  it('says why its clean cannot be saved once it cannot be changed here any more', async () => {
    const { root, again } = await show({ open: ROOMS.id });
    await press(day(root, 'Tuesday'));
    await again({ entries: [{ ...ROOMS, edit: 'none' }, WHOLE], grid: gridWith('u1', 1) });
    expect(line(root)).toBe('This clean is for another map. You can turn it off or on and delete it here.');
    expect(save(root).getAttribute('aria-disabled')).toBe('true');
    await press(cancel(root));
    expect(root.querySelector('.schedule-save')).toBeNull();
  });

  it('stays with its changes when its clean is gone, and closes without any', async () => {
    const { root, again, memory } = await show({ open: ROOMS.id });
    await press(day(root, 'Tuesday'));
    await again({ entries: [WHOLE] });
    expect([pressed(root), memory.open]).toEqual([['Monday', 'Tuesday'], ROOMS.id]);
    await press(cancel(root));
    expect([memory.open, field(root)!.value]).toEqual([null, '10:15']);
  });

  it('goes with its changes as the user deletes its clean', async () => {
    const { root, again, answer, memory } = await show({ open: ROOMS.id });
    await press(day(root, 'Tuesday'));
    await press(named(root, 'Delete'));
    await press(root.querySelector('.part-question .danger'));
    // The list says it before the answer.
    await again({ entries: [WHOLE] });
    expect(field(root)!.value).toBe('10:15');
    await answer({ code: 'ok' });
    expect([memory.open, field(root)!.value]).toEqual([null, '10:15']);
  });

  it('is on a phone in the place of the list, with the map in What only for rooms', async () => {
    const { root, memory, answer } = await show({ form: 'narrow' });
    expect(root.querySelector('.schedule-save')).toBeNull();
    await press(opener(root, ROOMS.id));
    expect(heading(root)).toBe('17:43, Mon');
    expect(root.querySelector('.schedule-list')).toBeNull();
    expect(texts(root, '.schedule-what .schedule-hint')).toEqual(['Tap rooms to choose them']);
    expect(root.querySelectorAll('.map-view')).toHaveLength(1);
    expect(root.querySelector('.schedule-what .map-view')).not.toBeNull();
    // Save is the last thing of the tab.
    expect(root.querySelector('.zone-details')!.lastElementChild!.lastElementChild!.classList.contains('schedule-save')).toBe(true);
    await press(place(root, 'Whole home'));
    expect(root.querySelector('.map-view')).toBeNull();
    const back = root.querySelector<HTMLElement>('.back')!;
    expect(back.getAttribute('aria-disabled')).toBe('true');
    await press(back);
    expect(memory.open).toBe(ROOMS.id);
    // The line stands in the foot, whose place is kept, and gives way to what Save waits for.
    expect([line(root), root.querySelector('.schedule-unsaved')]).toEqual(['Save or cancel the changes first.', null]);
    await setTime(root, '');
    expect(line(root)).toBe('Choose a time and at least one day.');
    await setTime(root, '17:43');
    expect(line(root)).toBe('Save or cancel the changes first.');
    await press(save(root));
    expect(line(root)).toBe('');
    await answer({ code: 'timeout' });
    await press(cancel(root));
    expect(memory.open).toBeNull();
    expect(document.activeElement).toBe(opener(root, ROOMS.id));
  });

  it('takes with Cancel what was said of its own clean', async () => {
    const { root, forget } = await show({ open: ROOMS.id });
    await setTime(root, '06:10');
    await press(cancel(root));
    expect(forget.mock.calls).toEqual([[ROOMS.id]]);
  });

  it.each<[string, Form, (root: ParentNode) => Element | null | undefined, string[][]]>([
    ['another clean opened', 'wide', (root) => opener(root, WHOLE.id), [[ROOMS.id]]],
    ['its own row', 'wide', (root) => opener(root, ROOMS.id), []],
    ['Add', 'wide', add, [[ROOMS.id]]],
    ['Back', 'narrow', (root) => root.querySelector('.back'), [[ROOMS.id]]],
  ])('leaves with it what a Save of it had to say: %s', async (_name, form, target, forgotten) => {
    const { root, memory, forget } = await show({ open: ROOMS.id, form });
    memory.said = { id: ROOMS.id, call: {} as ScheduleCall, answer: { code: 'busy' }, kind: 'clean', version: ROOMS.version };
    await press(target(root));
    expect(forget.mock.calls).toEqual(forgotten);
  });

  it.each(['wide', 'narrow'] as const)('asks for no tap on the map while none is taken (%s)', async (form) => {
    const { root, answer } = await show({ open: ROOMS.id, form });
    await loadMap(root);
    const hint = () => [...root.querySelectorAll('.map-hint, .schedule-hint:not(.held)')].map((one) => one.textContent);
    expect(hint()).toEqual(['Tap rooms to choose them']);
    await press(save(root));
    expect(hint()).toEqual([]);
    // On a phone the line over the map keeps its place.
    expect(root.querySelectorAll('.schedule-hint.held[aria-hidden="true"]')).toHaveLength(form === 'narrow' ? 1 : 0);
    await answer({ code: 'timeout' });
    expect(hint()).toEqual(['Tap rooms to choose them']);
  });

  it('keeps the place of the nearest date while there is none', async () => {
    const { root } = await show({ open: ROOMS.id });
    expect(texts(root, '.schedule-nearest')).toEqual(['Next: Monday, 14 December']);
    await press(day(root, 'Monday'));
    expect(texts(root, '.schedule-nearest')).toEqual(['']);
  });

  describe('that runs once', () => {
    const often = (root: ParentNode, name: string) =>
      [...root.querySelectorAll<HTMLElement>('.schedule-when [role="radio"]')].find((one) => one.textContent === name)!;
    const chosen = (root: ParentNode) => texts(root, '.schedule-when [role="radio"][aria-checked="true"]');
    const days = (root: ParentNode) => root.querySelector<HTMLElement>('.schedule-days')!;
    const nearest = (root: ParentNode) => texts(root, '.schedule-nearest')[0];

    it('is a new clean of today or tomorrow, on the date that is shown and sent', async () => {
      const { root, send } = await show();
      await press(add(root));
      expect([chosen(root), root.querySelector('.schedule-when [role="radiogroup"]')!.getAttribute('aria-label')]).toEqual([['Chosen days'], 'When']);
      await press(day(root, 'Friday'));
      await press(often(root, 'Once'));
      expect([chosen(root), line(root), nearest(root)]).toEqual([['Once'], 'Choose a time.', '']);
      // Unseen, in their place, so that nothing moves.
      expect([days(root).classList.contains('held'), days(root).getAttribute('aria-hidden')]).toEqual([true, 'true']);
      // 20:30 on Monday for the vacuum.
      await setTime(root, '20:32');
      expect([nearest(root), line(root)]).toEqual(['Next: Monday, 7 December', '']);
      await setTime(root, '20:31');
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      await setTime(root, '20:30');
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      await press(save(root));
      expect(send.mock.calls[0][0]).toMatchObject({ time: '20:30', date: '2026-12-08' });
      expect(send.mock.calls[0][0]).not.toHaveProperty('days');
      // It waits with its Save.
      await press(often(root, 'Chosen days'));
      expect([chosen(root), often(root, 'Once').getAttribute('aria-disabled')]).toEqual([['Once'], 'true']);
    });

    it('goes to chosen days and back as any other change, and loses no day', async () => {
      const { root, send, memory } = await show({ open: ROOMS.id });
      await press(often(root, 'Chosen days'));
      expect(root.querySelector('.schedule-unsaved')).toBeNull();
      await press(often(root, 'Once'));
      expect(root.querySelector('.schedule-unsaved')).not.toBeNull();
      expect(memory.open).toBe(ROOMS.id);
      await press(often(root, 'Chosen days'));
      expect([pressed(root), days(root).classList.contains('held'), root.querySelector('.schedule-unsaved')]).toEqual([['Monday'], false, null]);
      act(() => void often(root, 'Chosen days').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
      expect([chosen(root), document.activeElement?.textContent]).toEqual([['Once'], 'Once']);
      await press(save(root));
      expect(send.mock.calls[0][0]).toMatchObject({ schedule: ROOMS.id, version: ROOMS.version, date: '2026-12-08' });
    });

    const passed = (root: ParentNode) => texts(root, '.schedule-passed');

    it.each([
      ['its date has passed', '12-04', ['This time has passed.'], 'After saving: Tuesday, 8 December'],
      ['it is of tomorrow', '12-08', [], 'Next: Tuesday, 8 December'],
    ])('opens one of the app, and saves it on the nearest date: %s', async (_name, date, said, shown) => {
      const { root, send } = await show({ entries: [{ ...recorded(6), blocked: null, date }] });
      expect([chosen(root), field(root)!.value, nearest(root)]).toEqual([['Once'], '15:00', shown]);
      expect(passed(root)).toEqual(said);
      expect(save(root).textContent).toBe('Save and turn on');
      await press(save(root));
      expect(send.mock.calls[0][0]).toMatchObject({ schedule: recorded(6).id, time: '15:00', date: '2026-12-08' });
    });

    it('says that the stored date has passed only in the place of the days, for as long as it is Once', async () => {
      const { root } = await show({ language: 'pl', form: 'narrow', open: recorded(6).id, entries: [{ ...recorded(6), date: '12-07', blocked: 'time_passed' }] });
      expect([passed(root), nearest(root)]).toEqual([['Ten termin już minął.'], 'Po zapisaniu: wtorek, 8 grudnia']);
      expect(days(root).parentElement).toBe(root.querySelector('.schedule-passed')!.parentElement);
      await press(often(root, 'W wybrane dni'));
      expect([passed(root), days(root).classList.contains('held')]).toEqual([[], false]);
      await press(day(root, 'Piątek'));
      expect(nearest(root)).toBe('Najbliższe: piątek, 11 grudnia');
    });

    it('moves its date with the day of the vacuum, and sends the one that is shown', async () => {
      // 23:59 on Monday for the vacuum, and Monday afternoon for the browser through all of this.
      vi.stubEnv('TZ', 'America/New_York');
      const { root, send, again, answer } = await show();
      vi.setSystemTime(new Date('2026-12-07T22:59:00Z'));
      await press(add(root));
      await press(often(root, 'Once'));
      await setTime(root, '00:01');
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      vi.setSystemTime(new Date('2026-12-07T23:01:00Z'));
      await again();
      expect(nearest(root)).toBe('Next: Wednesday, 9 December');
      await setTime(root, '00:03');
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      // The time goes on, and nothing is drawn before the tap.
      vi.setSystemTime(new Date('2026-12-07T23:01:10Z'));
      await press(save(root));
      expect(send.mock.calls[0][0]).toMatchObject({ time: '00:03', date: '2026-12-08' });
      // As it was sent, until the answer.
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      // The form stays, with the date of now.
      await answer({ code: 'refused', reason: 'time_passed' });
      expect([chosen(root), field(root)!.value, nearest(root)]).toEqual([['Once'], '00:03', 'Next: Wednesday, 9 December']);
      await press(save(root));
      expect(send.mock.calls[1][0]).toMatchObject({ time: '00:03', date: '2026-12-09' });
    });

    it('moves its date by itself as the minute of the vacuum passes, but not while its Save is out', async () => {
      const { root, send, leave } = await show();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-07T19:29:30Z') });
      const pass = (seconds: number) => act(() => void vi.advanceTimersByTime(seconds * 1000));
      await press(add(root));
      await setTime(root, '20:32');
      expect(vi.getTimerCount()).toBe(0);
      await press(often(root, 'Once'));
      expect(nearest(root)).toBe('Next: Monday, 7 December');
      await pass(29);
      expect(nearest(root)).toBe('Next: Monday, 7 December');
      await pass(2);
      expect(nearest(root)).toBe('Next: Tuesday, 8 December');
      await setTime(root, '20:33');
      await press(save(root));
      expect(send.mock.calls[0][0]).toMatchObject({ date: '2026-12-07' });
      await pass(120);
      expect(nearest(root)).toBe('Next: Monday, 7 December');
      await leave();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('is not offered while the clock of the vacuum is not known, but for one that has it', async () => {
      const { root, send, again } = await show({ entries: [ROOMS, recorded(6)], schedules: { zone: null } });
      await press(add(root));
      expect(root.querySelector('.schedule-when [role="radiogroup"]')).toBeNull();
      expect(day(root, 'Monday')).not.toBeNull();
      await press(cancel(root));
      await press(opener(root, recorded(6).id));
      expect([chosen(root), line(root)]).toEqual([['Once'], "The vacuum's time zone is not known, so a clean that runs once cannot be set. Choose days."]);
      await press(save(root));
      expect(send).not.toHaveBeenCalled();
      await press(often(root, 'Chosen days'));
      await again({ schedules: { zone: 'Europe/Warsaw' } });
      expect(line(root)).toBe('Choose a time and at least one day.');
    });

    it('says in Polish what Save waits for', async () => {
      const { root } = await show({ language: 'pl', entries: [{ ...recorded(6), time: '15:00' }] });
      expect(texts(root, '.schedule-when [role="radio"]')).toEqual(['W wybrane dni', 'Jednorazowo']);
      await setTime(root, '');
      expect(line(root)).toBe('Wybierz godzinę.');
    });
  });

  it('shows after another tab too that its Save is out, and takes nothing meanwhile', async () => {
    const { root, send, leave, again, answer } = await show({ open: ROOMS.id });
    await press(day(root, 'Tuesday'));
    await press(save(root));
    await leave();
    await again();
    expect([save(root).getAttribute('aria-busy'), field(root)!.readOnly, flip(root, WHOLE.id).getAttribute('aria-disabled')]).toEqual(['true', true, 'true']);
    await press(day(root, 'Friday'));
    await press(save(root));
    await press(cancel(root));
    expect([pressed(root), send.mock.calls.length]).toEqual([['Monday', 'Tuesday'], 1]);
    await answer({ code: 'timeout' });
    expect([save(root).getAttribute('aria-busy'), field(root)!.readOnly]).toEqual([null, false]);
  });

  describe('that the vacuum has otherwise', () => {
    const CHANGED = { code: 'refused', reason: 'settings_changed' } as const;

    it('keeps what was set, and the next Save is of the clean of now', async () => {
      const { root, send, answer } = await show({ open: ROOMS.id });
      await setTime(root, '06:10');
      await press(save(root));
      const now = { ...ROOMS, version: 'ffff', state: 'off' as const, days: [4] };
      await answer({ ...CHANGED, schedule: now }, [now, WHOLE]);
      expect(send).toHaveBeenCalledTimes(1);
      expect([field(root)!.value, pressed(root), save(root).textContent]).toEqual(['06:10', ['Monday'], 'Save and turn on']);
      await press(save(root));
      expect(send.mock.calls[1][0]).toEqual({ ...send.mock.calls[0][0], version: 'ffff' });
    });

    it('is no new clean any more once the vacuum has it', async () => {
      const { root, memory, answer } = await show();
      await press(add(root));
      await setTime(root, '06:10');
      await press(day(root, 'Friday'));
      await press(save(root));
      const id = String(NOW.getTime());
      const now = { ...WHOLE, id, version: 'ffff' };
      await answer({ ...CHANGED, schedule: now }, [ROOMS, now]);
      expect([heading(root), save(root).textContent, pressed(root), memory.open]).toEqual([undefined, 'Save', ['Friday'], id]);
    });

    it('is a new clean once its own is gone, with the focus still on Save, and Cancel takes what was said', async () => {
      const { root, send, answer, forget, memory } = await show({ open: ROOMS.id });
      await setTime(root, '06:10');
      await press(save(root));
      await answer({ ...CHANGED, schedule: null }, [WHOLE]);
      expect([heading(root), field(root)!.value, memory.open]).toEqual(['New clean', '06:10', null]);
      expect(document.activeElement).toBe(save(root));
      await press(save(root));
      expect(send.mock.calls[1][0]).toEqual({ ...send.mock.calls[0][0], schedule: String(NOW.getTime()), version: null });
      await answer({ code: 'timeout' });
      await press(cancel(root));
      expect(forget.mock.calls).toEqual([[String(NOW.getTime())]]);
    });

    it.each([
      ['narrow', 'en', ['Not confirmedOn the vacuum now: 10:15 Tue, Whole home, Vac & Mop']],
      ['narrow', 'pl', ['Not confirmedNa robocie jest teraz: 10:15 Wt, Cały dom, Odkurzanie i mopowanie']],
      // The row beside the form says it there.
      ['wide', 'en', ['Not confirmed']],
      ['medium', 'en', ['Not confirmed']],
    ] as const)('says on a phone what it has now, where the notice is of that (%s, %s)', async (form, language, said) => {
      const { root, say } = await show({ open: WHOLE.id, form, language });
      const lines = () => texts(root, '.tab-notices li');
      await setTime(root, '06:10');
      await say(WHOLE.id, { differs: true });
      expect(lines()).toEqual(said);
      // Of another clean, or of none that differs, it says nothing.
      await say(ROOMS.id, { differs: true });
      expect(lines()).toEqual(['Not confirmed']);
      await say(WHOLE.id);
      expect(lines()).toEqual(['Not confirmed']);
    });

    it('is what somebody else made of it where the user had changed nothing', async () => {
      const { root, send, answer } = await show({ open: ROOMS.id, entries: [{ ...ROOMS, state: 'off' }, WHOLE] });
      await press(save(root));
      const now = { ...ROOMS, version: 'ffff', state: 'off' as const, time: '09:09', days: [4] };
      await answer({ ...CHANGED, schedule: now }, [now, WHOLE]);
      expect([field(root)!.value, pressed(root)]).toEqual(['09:09', ['Thursday']]);
      expect(send).toHaveBeenCalledTimes(1);
    });

    // Without a change of the user's the form follows the list, but not while its Save is out.
    it.each<[string, ScheduleEntry[], ControlAnswer]>([
      ['stored elsewhere', [{ ...ROOMS, version: 'ffff', state: 'off', rooms: [] }, WHOLE], { code: 'saved_differently', differs: 'time_or_place' }],
      ['gone', [WHOLE], CHANGED],
    ])('keeps its rooms when it was saved as it is, with the list before the answer: %s', async (_name, entries, answered) => {
      const { root, send, again, answer } = await show({ open: ROOMS.id });
      await press(save(root));
      await again({ entries });
      expect(place(root, 'Rooms')!.getAttribute('aria-checked')).toBe('true');
      await answer({ ...answered, schedule: entries.find(({ id }) => id === ROOMS.id) ?? null });
      expect(place(root, 'Rooms')!.getAttribute('aria-checked')).toBe('true');
      await press(save(root));
      expect(send.mock.calls[1][0]).toMatchObject({ place: { segments: [16, 17] } });
    });

    it('asks for the rooms again after a change of the map', async () => {
      const { root, answer, send } = await show({ open: ROOMS.id });
      await setTime(root, '06:10');
      await press(save(root));
      await answer({ code: 'refused', reason: 'map_changed' });
      expect([field(root)!.value, line(root)]).toEqual(['06:10', 'Choose at least one room.']);
      await press(save(root));
      expect(send).toHaveBeenCalledTimes(1);
    });
  });

  it('opens the saved clean also when the answer comes before the list with it', async () => {
    const entries = [ROOMS, WHOLE];
    const { root, memory, answer, again } = await show({ entries });
    await press(add(root));
    await setTime(root, '06:10');
    await press(day(root, 'Friday'));
    await press(save(root));
    const id = String(NOW.getTime());
    await answer({ code: 'ok' });
    await again();
    expect(memory.open).toBe(id);
    await again({ entries: [...entries, { ...WHOLE, id, time: '06:10' }] });
    expect([memory.open, field(root)!.value]).toEqual([id, '06:10']);
    // From then on it closes as any other one that is gone.
    await again({ entries });
    expect(memory.open).toBeNull();
  });

  it('does not wait for a saved clean that the next list does not hold', async () => {
    const { root, memory, answer, again } = await show({ entries: [ROOMS] });
    await press(add(root));
    await setTime(root, '06:10');
    await press(day(root, 'Friday'));
    await press(save(root));
    await answer({ code: 'ok' });
    await again({ entries: [ROOMS, WHOLE] });
    expect(memory.open).toBeNull();
  });

  it.each<Form>(['wide', 'narrow'])('keeps its changes while the right to change is gone, whatever is looked at (%s)', async (form) => {
    const { root, again, memory } = await show({ open: ROOMS.id, form });
    await setTime(root, '06:10');
    const { draft } = memory;
    await again({ schedules: { can_change: false } });
    expect(field(root)).toBeNull();
    if (form === 'narrow') {
      await press(root.querySelector('.back'));
    }
    await press(opener(root, WHOLE.id));
    expect(texts(root, '.schedule-when dd')).toContain('10:15');
    expect(memory.draft).toBe(draft);
    await again({ schedules: { can_change: true } });
    expect([field(root)!.value, pressed(root)]).toEqual(['06:10', ['Monday']]);
  });

  it('is of the clean that was saved, when the Save was not confirmed after a look at another', async () => {
    const { root, memory, answer } = await show({ open: ROOMS.id });
    await press(save(root));
    memory.open = WHOLE.id;
    await answer({ code: 'timeout' });
    expect([memory.open, field(root)!.value]).toEqual([ROOMS.id, ROOMS.time]);
  });

  it('has Save dimmed while a change of another clean is out', async () => {
    const { root, send, answer } = await show({ open: ROOMS.id });
    expect(save(root).getAttribute('aria-disabled')).toBeNull();
    await press(flip(root, WHOLE.id));
    expect(send).toHaveBeenCalledTimes(1);
    expect([save(root).getAttribute('aria-disabled'), save(root).getAttribute('aria-busy')]).toEqual(['true', null]);
    await press(save(root));
    expect(send).toHaveBeenCalledTimes(1);
    await answer({ code: 'ok' });
    expect(save(root).getAttribute('aria-disabled')).toBeNull();
  });

  it('logs what is done with it, and nothing of the clean', async () => {
    const { root, answer } = await show({ open: ROOMS.id });
    await setTime(root, '05:51');
    await press(cancel(root));
    await press(add(root));
    await setTime(root, '05:51');
    await press(day(root, 'Friday'));
    await press(save(root));
    await answer({ code: 'refused', reason: 'settings_changed', schedule: null });
    const lines = vi.mocked(console.debug).mock.calls.map((words) => words.join(' '));
    expect(lines).toEqual(expect.arrayContaining([
      expect.stringContaining('the form changed: %s the time'),
      expect.stringContaining('the form cancelled%s , its changes dropped'),
      expect.stringContaining('a new clean'),
      expect.stringContaining('the form after its Save: %s a new clean, as its own is gone'),
    ]));
    for (const secret of ['05:51', '17:43', ROOMS.id, 'Kitchen', String(NOW.getTime())]) {
      expect(lines.join('\n')).not.toContain(secret);
    }
  });
});
