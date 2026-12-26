import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { controlState, type Controls, type PendingSetting, type SettingKey } from '../data/controls';
import type { CleaningPayload, RoomModeSettings, RoomRow, RoomValues } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { ControlsSection } from './controls';
import type { RoomChoice } from './room-choice';
import { finger, guardTaps } from '../testing/finger';
import { QUICK } from './press';
import { startNote, type RoomsShown, type ZonesShown } from './room-settings';

const { modes, rooms } = commands.answers.room_settings.examples.ok as unknown as { modes: RoomModeSettings[]; rooms: RoomRow[] };
const NAMES = { 1: 'Kitchen', 2: 'Bathroom', 3: 'Living room' };

const table = (more: Partial<RoomsShown> = {}): RoomsShown => ({
  status: 'ready', rooms, modes, read: vi.fn(), map: 0, names: NAMES, language: 'en', starts: false, ...more,
});
const custom = (more: Partial<CleaningPayload> = {}): CleaningPayload => ({
  mode: 'custom', modes: ['vac_and_mop', 'mop', 'vacuum', 'custom'], settings: [],
  passes_stored: true, editable: true, rooms_take_passes: true, ...more,
});
const controlsOf = (more: Partial<Controls> = {}) =>
  ({
    buttons: controlState('docked', { state: null, active: false }),
    station: [], pending: new Set(), busy: false, blocked: false, note: null, notices: [],
    pendingSettings: new Map(), disabledSettings: new Set(), settingsBlocked: () => false,
    choose: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    dockActions: [], cleanActions: [], routines: 'hidden',
    ...more,
  }) as unknown as Controls;
/** A change of a room, as the queue tells it. */
const changing = (id: number, values: Partial<RoomValues>, sending = true): Partial<Controls> => ({
  roomValues: new Map([[id, { ...rooms.find((one) => one.id === id)!, ...values }]]),
  roomPending: (room: number, key: SettingKey): PendingSetting | null =>
    room === id && key in values ? { option: String(values[key as keyof RoomValues]), sending } : null,
});

let root: HTMLElement;
type Shown = { rooms?: RoomsShown | null; zones?: ZonesShown | null; controls?: Controls; cleaning?: CleaningPayload; language?: string };
const section = ({ zones = null, rooms: shown = zones ? null : table(), controls = controlsOf(), cleaning = custom(), language = 'en' }: Shown) => (
  <ControlsSection controls={controls} clean="Clean" cleaning={cleaning} roomSettings={shown} zoneSettings={zones} t={createTranslator(language)} />
);
const show = async (what: Shown = {}) => (root = await mount(section(what)));
const again = (what: Shown) => act(() => render(section(what), root));
const rows = () => root.querySelector<HTMLElement>('.setting-rows')!;
const row = (name: string) =>
  [...rows().querySelectorAll<HTMLElement>('.setting-row')].find(
    (one) => one.querySelector('.setting-label')!.firstChild!.textContent === name,
  )!;
const tap = (name: string) => act(() => row(name).click());
const names = () => [...rows().querySelectorAll('.room-rows .setting-label')].map((one) => one.firstChild!.textContent);
const note = (name: string) => row(name).querySelector('.setting-option-note')!.textContent;
const value = (name: string) => row(name).querySelector('.setting-value')!.textContent;
const lines = () => texts(rows(), '.setting-line');
const chips = () => [...rows().querySelectorAll<HTMLButtonElement>('.setting-option')];
const chip = (text: string) => chips().find((one) => one.textContent === text)!;

describe('the settings of the rooms', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    // What guards the taps listens on the page, which the tests share.
    act(() => render(null, root));
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('are one closed row under Mode, with the count of the rooms not set, and its line under Mode', async () => {
    await show();
    expect(texts(rows(), '.setting-label')).toEqual(['Mode', 'Room settings']);
    expect(value('Room settings')).toBe('1 not set');
    expect(lines()).toEqual(['Each room is cleaned with its own settings.']);
    expect(row('Room settings').getAttribute('aria-expanded')).toBe('false');
    await again({ rooms: table({ rooms: rooms.map((one) => ({ ...one, own: true })) }) });
    expect(value('Room settings')).toBe('');
  });

  it('are not there without them, where the line under Mode is that of the mode', async () => {
    await show({ rooms: null });
    expect(texts(rows(), '.setting-label')).toEqual(['Mode']);
    expect(lines()).not.toContain('Each room is cleaned with its own settings.');
    expect(lines()).toHaveLength(1);
  });

  it('list every room by name with its settings, a room not set with what it would get where Clean starts with it, or once it is open', async () => {
    await show();
    await tap('Room settings');
    expect(row('Room settings').getAttribute('aria-expanded')).toBe('true');
    expect(names()).toEqual(['Bathroom', 'Kitchen', 'Living room']);
    expect(note('Kitchen')).toMatch(/^Vacuum, suction: .*, ×1, standard$/);
    // The whole home: the vacuum decides there, so only an open one says what it would get.
    expect(note('Bathroom')).toBe('Not set');
    await tap('Bathroom');
    expect(note('Bathroom')).toMatch(/^Not set\. Default: /);
    await tap('Bathroom');
    await again({ rooms: table({ starts: true }) });
    expect(note('Bathroom')).toMatch(/^Not set\. Default: Vac & Mop, suction: .*×1, standard$/);
    expect(note('Living room')).toMatch(/^Vac & Mop, suction: .*×2, standard$/);
    await tap('Room settings');
    expect(names()).toEqual([]);
  });

  it.each(['opens', 'closes'])('take the second tap of a double tap that %s them for no Clean, which may have come under the finger', async (does) => {
    const { later, leave } = await guardTaps();
    const press = vi.fn();
    await show({ controls: controlsOf({ press }) });
    if (does === 'closes') {
      await tap('Room settings');
      later(2 * QUICK);
    }
    const clean = () => root.querySelector<HTMLElement>('.control-clean')!;
    await finger(row('Room settings'));
    expect(names().length > 0).toBe(does === 'opens');
    later(200);
    await finger(clean());
    expect(press).not.toHaveBeenCalled();
    later(QUICK);
    await finger(clean());
    expect(press).toHaveBeenCalledExactlyOnceWith('clean');
    leave();
  });

  it('say it all in Polish', async () => {
    await show({ language: 'pl', rooms: table({ language: 'pl' }), controls: controlsOf({ settingsBlocked: (group) => group === 'rooms' }) });
    expect(value('Ustawienia pokoi')).toBe('1 bez ustawień');
    await tap('Ustawienia pokoi');
    await tap('Bathroom');
    expect(lines()).toEqual([
      'Każdy pokój jest sprzątany według własnych ustawień.',
      'Dostępne, gdy robot będzie wolny.',
      'Pierwsza zmiana zapisze dla pokoju wszystkie te ustawienia.',
    ]);
    expect(note('Bathroom')).toMatch(/^Bez ustawień\. Domyślnie: /);
    await again({ language: 'pl', rooms: table({ status: 'failed', rooms: [] }) });
    expect(value('Ustawienia pokoi')).toBe('Nie odczytano');
  });

  it('are by name as the language orders them', async () => {
    const named = { names: { 1: 'Łazienka', 2: 'Ćwiczenia', 3: 'Czytelnia', 4: 'Lustra' }, rooms: [1, 2, 3, 4].map((id) => ({ ...rooms[0], id })) };
    await show({ rooms: table({ ...named, language: 'pl' }) });
    await tap('Room settings');
    expect(names()).toEqual(['Czytelnia', 'Ćwiczenia', 'Lustra', 'Łazienka']);
    await again({ rooms: table(named) });
    expect(names().slice(0, 2)).toEqual(['Ćwiczenia', 'Czytelnia']);
  });

  it('call suction 105 the gentlest on a robot without Mop', async () => {
    const less = modes
      .filter(({ mode }) => mode !== 'mop')
      .map((one) => ({ ...one, settings: one.settings.map((row) => (row.key === 'fan' ? { ...row, options: [105, ...row.options] } : row)) }));
    await show({ rooms: table({ modes: less, rooms: [{ ...rooms[2], fan: 105 }] }) });
    await tap('Room settings');
    await tap('Living room');
    expect(texts(rows(), '.setting-group-label')).toContain('Suction: Gentle');
    expect(chip('Gentle').getAttribute('aria-pressed')).toBe('true');
    // So does a change to it on its way.
    await again({ rooms: table({ modes: less, rooms: [rooms[2]] }), controls: controlsOf(changing(3, { fan: 105 })) });
    expect(texts(rows(), '.setting-group-label')).toContain('Suction: Gentle');
  });

  it('keep no room of one map open on another', async () => {
    await show();
    await tap('Room settings');
    await tap('Kitchen');
    await again({ rooms: table({ map: 1, names: { ...NAMES, 1: 'Attic' } }) });
    expect(row('Attic').getAttribute('aria-expanded')).toBe('false');
    expect(chips()).toEqual([]);
  });

  it('are closed in the sheet too once they went and came back', async () => {
    const inSheet = () => [...root.querySelectorAll<HTMLElement>('dialog .setting-row')].find((one) => one.textContent!.startsWith('Room settings'));
    await show();
    await act(() => root.querySelector<HTMLElement>('.settings-line')!.click());
    await act(() => inSheet()!.click());
    expect(inSheet()!.getAttribute('aria-expanded')).toBe('true');
    await again({ rooms: null });
    expect(inSheet()).toBeUndefined();
    await again({});
    expect(inSheet()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('name a room without a name by its number, and take one room and twelve', async () => {
    await show({ rooms: table({ rooms: [rooms[0]], names: {} }) });
    await tap('Room settings');
    expect(names()).toEqual(['Room 1']);
    await again({ rooms: table({ rooms: Array.from({ length: 12 }, (_, at) => ({ ...rooms[0], id: at + 1 })), names: {} }) });
    expect(names()).toEqual(Array.from({ length: 12 }, (_, at) => `Room ${at + 1}`));
  });

  it('open one room at a time, with every choice of its mode at once, and stay open on a choice', async () => {
    const controls = controlsOf();
    await show({ controls });
    await tap('Room settings');
    await tap('Living room');
    const labels = texts(rows(), '.setting-group-label');
    expect(labels.map((one) => one.split(':')[0])).toEqual(['Mode', 'Suction', 'Water', 'Passes', 'Route']);
    expect(rows().querySelector('.room-rows .setting-choice')!.getAttribute('aria-label')).toBe('Living room');
    expect(lines()).not.toContain('The first change saves all of these for the room.');
    await act(() => chip('×1').click());
    await act(() => chip('Mop').click());
    expect(controls.chooseRoom).toHaveBeenNthCalledWith(1, 3, 'passes', '1');
    expect(controls.chooseRoom).toHaveBeenNthCalledWith(2, 3, 'mode', 'mop');
    expect(controls.choose).not.toHaveBeenCalled();
    expect(row('Living room').getAttribute('aria-expanded')).toBe('true');
    await tap('Bathroom');
    expect(row('Living room').getAttribute('aria-expanded')).toBe('false');
    expect(rows().querySelectorAll('.setting-choice')).toHaveLength(1);
    expect(lines()).toContain('The first change saves all of these for the room.');
    await tap('Bathroom');
    expect(rows().querySelector('.setting-choice')).toBeNull();
  });

  it('close as another row opens', async () => {
    await show();
    await tap('Room settings');
    await tap('Mode');
    expect(names()).toEqual([]);
    expect(row('Room settings').getAttribute('aria-expanded')).toBe('false');
  });

  it('show a change on its way: a ring on the choice, on the room and on the closed row, and the vacuum\'s value pressed', async () => {
    const controls = controlsOf(changing(2, { passes: 2 }));
    await show({ controls });
    // A room with a change counts as set.
    expect(value('Room settings')).toBe('');
    expect(row('Room settings').getAttribute('aria-busy')).toBe('true');
    await tap('Room settings');
    expect(row('Room settings').getAttribute('aria-busy')).toBeNull();
    expect(note('Bathroom')).toMatch(/^Vac & Mop.*×2/);
    expect(row('Bathroom').getAttribute('aria-busy')).toBe('true');
    expect(row('Kitchen').getAttribute('aria-busy')).toBeNull();
    await tap('Bathroom');
    expect(chip('×1').getAttribute('aria-pressed')).toBe('true');
    expect(chip('×2').getAttribute('aria-pressed')).toBe('false');
    expect(chip('×2').querySelector('.spinner, svg')).not.toBeNull();
    expect(lines()).not.toContain('The first change saves all of these for the room.');
  });

  it('offer the choices of the mode that is on its way', async () => {
    await show({ controls: controlsOf(changing(1, { mode: 'mop', fan: 105, water: 202 }, false)) });
    await tap('Room settings');
    await tap('Kitchen');
    expect(texts(rows(), '.setting-group-label').map((one) => one.split(':')[0])).toEqual(['Mode', 'Water', 'Passes', 'Route']);
    expect(chip('Vacuum').getAttribute('aria-pressed')).toBe('true');
  });

  it('can be looked at but not changed while the vacuum is not free, and say so', async () => {
    const controls = controlsOf({ settingsBlocked: (group) => group === 'rooms' });
    await show({ controls });
    await tap('Room settings');
    expect(lines()).toContain('Available once the vacuum is free.');
    expect(row('Kitchen').classList).toContain('dim');
    await tap('Kitchen');
    expect(chips().every((one) => one.getAttribute('aria-disabled') === 'true' || one.disabled)).toBe(true);
    await act(() => chip('×2').click());
    expect(controls.chooseRoom).not.toHaveBeenCalled();
  });

  it.each([
    ['the mode changes', custom(), { pendingSettings: new Map([['cleaning.mode', { option: 'mop', sending: true }]]) }],
    ['the settings cannot be changed', custom({ editable: false }), {}],
  ])('are dimmed and take no tap while %s, without a line', async (_why, cleaning, more) => {
    const controls = controlsOf(more);
    await show({ cleaning, controls });
    await tap('Room settings');
    expect(row('Kitchen').classList).toContain('dim');
    expect(lines()).not.toContain('Available once the vacuum is free.');
    await tap('Kitchen');
    await act(() => chip('×2').click());
    expect(controls.chooseRoom).not.toHaveBeenCalled();
  });

  it('are a dimmed dash while they are read, and open once they are there', async () => {
    await show({ rooms: table({ status: 'reading' as RoomsShown['status'], rooms: [] }) });
    expect(value('Room settings')).toBe('–');
    expect(row('Room settings').classList).toContain('dim');
    expect(row('Room settings').tagName).toBe('DIV');
  });

  it('not read, say so and are asked for again with a tap', async () => {
    const shown = table({ status: 'failed', rooms: [] });
    await show({ rooms: shown });
    expect(value('Room settings')).toBe('Not read');
    expect(row('Room settings').classList).toContain('unread');
    expect(row('Room settings').hasAttribute('aria-expanded')).toBe(false);
    await tap('Room settings');
    expect(shown.read).toHaveBeenCalledOnce();
    expect(names()).toEqual([]);
  });

  it('a room in a mode the card does not know has only the modes, with a dash', async () => {
    const controls = controlsOf();
    await show({ controls, rooms: table({ rooms: [{ ...rooms[0], mode: null }] }) });
    await tap('Room settings');
    expect(note('Kitchen')).toBe('–');
    await tap('Kitchen');
    expect(texts(rows(), '.setting-group-label')).toEqual(['Mode']);
    expect(chips().some((one) => one.getAttribute('aria-pressed') === 'true')).toBe(false);
    await act(() => chip('Mop').click());
    expect(controls.chooseRoom).toHaveBeenCalledExactlyOnceWith(1, 'mode', 'mop');
  });

  it('give the focus of what went to its room, then to their row, and leave a focus elsewhere', async () => {
    await show();
    await tap('Room settings');
    await tap('Living room');
    chip('×2').focus();
    // Another mode with one pass only.
    const once = modes.map((one) => ({ ...one, settings: one.settings.map((of) => (of.key === 'passes' ? { ...of, options: [1] } : of)) }));
    await again({ rooms: table({ modes: once }) });
    expect(document.activeElement).toBe(row('Living room'));
    await again({ rooms: table({ status: 'failed', rooms: [] }) });
    expect(document.activeElement).toBe(row('Room settings'));
    expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('room settings: the focused part went'), 'its room');
    expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('room settings: the focused part went'), 'their row');
  });

  it('a mode with settings of its own closes them and gives their focus to Mode', async () => {
    await show();
    await tap('Room settings');
    row('Kitchen').focus();
    await again({ rooms: null });
    expect(document.activeElement).toBe(row('Mode'));
    await again({});
    expect(row('Room settings').getAttribute('aria-expanded')).toBe('false');
  });

  it('stand in the sheet of a phone in the same way, after Mode and before Clean', async () => {
    const controls = controlsOf();
    await show({ controls });
    await act(() => root.querySelector<HTMLElement>('.settings-line')!.click());
    const sheet = root.querySelector<HTMLElement>('dialog.settings-sheet')!;
    expect(texts(sheet, '.setting-line')).toEqual(['Each room is cleaned with its own settings.']);
    const head = () => sheet.querySelector<HTMLElement>('.setting-row')!;
    expect(head().compareDocumentPosition(sheet.querySelector('.sheet-clean')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await act(() => head().click());
    await act(() => sheet.querySelectorAll<HTMLElement>('.room-rows .setting-row')[1].click());
    const pass = [...sheet.querySelectorAll<HTMLElement>('.room-rows .setting-option')].find((one) => one.textContent === '×2')!;
    await act(() => pass.click());
    expect(controls.chooseRoom).toHaveBeenCalledExactlyOnceWith(1, 'passes', '2');
  });
});

describe('what stands under Clean about them', () => {
  const chosen = (...ids: number[]) => ({ area: 'rooms', chosen: ids }) as unknown as RoomChoice;
  const whole = { area: 'whole', chosen: [2] } as unknown as RoomChoice;
  const starts = table({ starts: true });
  const two = table({ starts: true, rooms: rooms.map((one) => ({ ...one, own: one.id === 1 })) });
  const en = createTranslator('en');
  const pl = createTranslator('pl');
  const none = new Map<number, RoomValues>();

  it.each([
    ['a chosen room not set gets the default', starts, chosen(1, 2), 'Not set: Bathroom. Cleaned with the default: Vac & Mop.', 'Bez ustawień: Bathroom. Robot użyje domyślnych: Odkurzanie i mopowanie.'],
    ['all of them by name', two, chosen(3, 1, 2), 'Not set: Bathroom, Living room. Cleaned with the default: Vac & Mop.', 'Bez ustawień: Bathroom, Living room. Robot użyje domyślnych: Odkurzanie i mopowanie.'],
    ['the whole home is up to the vacuum', two, whole, 'Not set: Bathroom, Living room. The vacuum decides how to clean there.', 'Bez ustawień: Bathroom, Living room. Robot sam zdecyduje, jak tam sprzątać.'],
    ['so are chosen rooms that do not start with these', table(), chosen(2), 'Not set: Bathroom. The vacuum decides how to clean there.', 'Bez ustawień: Bathroom. Robot sam zdecyduje, jak tam sprzątać.'],
    ['rooms that are set say nothing', starts, chosen(1, 3), null, null],
    ['the rooms wait for a read that failed', table({ starts: true, status: 'failed', rooms: [] }), chosen(1), "Couldn't read the room settings, so rooms can't be cleaned yet. Tap “Room settings” to read them again.", 'Nie udało się odczytać ustawień pokoi, więc nie można jeszcze ich sprzątać. Naciśnij „Ustawienia pokoi”, żeby odczytać je ponownie.'],
    ['not for one in flight', table({ starts: true, status: 'reading', rooms: [] }), chosen(1), null, null],
    ['the whole home does not', table({ starts: true, status: 'failed', rooms: [] }), whole, null, null],
  ] as const)('%s', (_what, shown, choice, english, polish) => {
    expect(startNote(shown, choice, none, en)).toBe(english);
    expect(startNote(shown, choice, none, pl)).toBe(polish);
  });

  it('leaves out a room with a change on its way', () => {
    expect(startNote(starts, whole, new Map([[2, rooms[1]]]), en)).toBeNull();
  });

  it('stands under Clean, also in the sheet, but not in an error nor while no clean can start', async () => {
    const note = () => texts(root, '.control-note');
    await show();
    const text = 'Not set: Bathroom. The vacuum decides how to clean there.';
    expect(note()).toEqual([text]);
    await act(() => root.querySelector<HTMLElement>('.settings-line')!.click());
    expect(texts(root.querySelector('.sheet-foot')!, '.control-note')).toEqual([text]);
    await again({ controls: controlsOf({ blocked: true }) });
    expect(note()).toEqual([]);
    await again({ controls: controlsOf({ buttons: controlState('cleaning', { state: 'cleaning', active: true }) }) });
    expect(note()).toEqual([]);
  });
});

describe('the settings of the zones', () => {
  const zones = (more: Partial<ZonesShown> = {}): ZonesShown => ({
    status: 'ready', modes, read: vi.fn(), choose: vi.fn(),
    values: { mode: 'vac_and_mop', fan: 104, water: 202, route: 300, passes: 2 }, ...more,
  });
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    // What guards the taps listens on the page, which the tests share.
    act(() => render(null, root));
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('are one row with their summary, which opens every choice at once and stays open', async () => {
    const shown = zones();
    const controls = controlsOf();
    await show({ zones: shown, controls });
    expect(lines()).toEqual(['All zones are cleaned with the settings below.']);
    expect(note('Zone settings')).toMatch(/^Vac & Mop, suction: .*×2, standard$/);
    await tap('Zone settings');
    expect(texts(rows(), '.setting-group-label').map((one) => one.split(':')[0])).toEqual(['Mode', 'Suction', 'Water', 'Passes', 'Route']);
    await act(() => chip('Mop').click());
    expect(shown.choose).toHaveBeenCalledExactlyOnceWith('mode', 'mop');
    expect([controls.choose, controls.chooseRoom].some((one) => vi.mocked(one).mock.calls.length > 0)).toBe(false);
    expect(row('Zone settings').getAttribute('aria-expanded')).toBe('true');
    // Another choice of what to clean closes them, and does not open the rooms.
    await again({});
    expect(row('Room settings').getAttribute('aria-expanded')).toBe('false');
  });

  it('say it in Polish', async () => {
    await show({ zones: zones(), language: 'pl' });
    expect(texts(rows(), '.setting-label')[1]).toMatch(/^Ustawienia stref/);
    expect(lines()).toEqual(['Wszystkie strefy są sprzątane według ustawień poniżej.']);
  });

  it('wait as the zones do', async () => {
    const shown = zones();
    await show({ zones: shown, controls: controlsOf({ choiceDisabled: true }) });
    await tap('Zone settings');
    expect(row('Zone settings').classList).toContain('dim');
    await act(() => chip('Mop').click());
    expect(shown.choose).not.toHaveBeenCalled();
  });

  it('are a dimmed dash until it is known what they may be, and are asked for again with a tap', async () => {
    await show({ zones: zones({ values: null, status: 'reading' }) });
    expect(value('Zone settings')).toBe('–');
    expect(row('Zone settings').tagName).toBe('DIV');
    const shown = zones({ values: null, status: 'failed' });
    await again({ zones: shown });
    expect(value('Zone settings')).toBe('Not read');
    await tap('Zone settings');
    expect(shown.read).toHaveBeenCalledOnce();
  });
});
