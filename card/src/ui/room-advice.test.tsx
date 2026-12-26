// The view of a suggestion for the rooms, in the place of the Clean section and in the
// sheet of a phone, and the button that opens it. What the draft does is data/room-advice.test.tsx.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import advised from '../../../tests/fixtures/websocket/room_advice.json';
import { controlState, type Controls, type SettingKey } from '../data/controls';
import type { DraftRoom } from '../data/room-advice';
import type { CleaningPayload, RoomModeSettings, RoomRow, RoomValues } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { ControlsSection } from './controls';
import type { Form } from './form';
import type { Suggestion } from './room-advice';
import type { RoomChoice } from './room-choice';
import type { RoomsShown, SuggestionStart } from './room-settings';

const { modes, rooms } = commands.answers.room_settings.examples.ok as unknown as { modes: RoomModeSettings[]; rooms: RoomRow[] };
const NAMES = { 1: 'Kitchen', 2: 'Bathroom', 3: 'Living room' };
const CUSTOM: CleaningPayload = {
  mode: 'custom', modes: ['vac_and_mop', 'custom'], settings: [], passes_stored: true, editable: true, rooms_take_passes: true,
};
const controlsOf = (more: Partial<Controls> = {}) =>
  ({
    buttons: controlState('docked', { state: null, active: false }),
    station: [], pending: new Set(), busy: false, blocked: false, note: null, notices: [],
    pendingSettings: new Map(), disabledSettings: new Set(), settingsBlocked: () => false,
    choose: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    dockActions: [], cleanActions: [], routines: 'hidden',
    ...more,
  }) as unknown as Controls;
const starting = (more: Partial<SuggestionStart> = {}): SuggestionStart => ({ asking: false, failed: false, open: vi.fn(), ...more });
const table = (more: Partial<RoomsShown> = {}): RoomsShown => ({
  status: 'ready', rooms, modes, read: vi.fn(), map: 0, names: NAMES, language: 'en', starts: false, suggest: starting(), ...more,
});
const draft = (id: number, values: Partial<RoomValues>, more: Partial<DraftRoom> = {}): DraftRoom => {
  const now = rooms.find((one) => one.id === id)!;
  const all = { mode: now.mode, fan: now.fan, water: now.water, route: now.route, passes: now.passes, ...values };
  return {
    id, now, values: all, reasons: [{ code: 'usual' }], kind: null, floor: null, by: 'advice', fixed: false,
    differs: new Set((Object.keys(values) as SettingKey[]).filter((key) => all[key] !== now[key])), ...more,
  };
};
const ROOMS = [
  // From vacuuming with no water: the levels of its mode.
  draft(1, { mode: 'vac_and_mop', fan: 104, water: 203 }, { kind: 'kitchen', reasons: [{ code: 'kind', fan: 104 }, { code: 'often', passes: 2, days: 3 }] }),
  draft(2, { passes: 2 }, { reasons: [{ code: 'basic' }] }),
  draft(3, { mode: 'vacuum', fan: 104, water: 200 }, { reasons: [{ code: 'dry' }] }),
];
const suggestion = (more: Partial<Suggestion> = {}): Suggestion => ({
  state: 'open', goal: 'usual', rooms: ROOMS, minutes: { quick: 45, usual: 60, thorough: 85 }, sameAsUsual: [], basic: false,
  changes: new Map(ROOMS.map(({ id, values }) => [id, values])), tooMany: 0,
  open: vi.fn(), setGoal: vi.fn(), change: vi.fn(), keep: vi.fn(), sent: vi.fn(), close: vi.fn(),
  names: NAMES, language: 'en', modes, status: 'ready', read: vi.fn(), known: true, saving: false, blocked: false, save: vi.fn(),
  ...more,
});

interface Shown {
  suggestion?: Suggestion | null;
  rooms?: RoomsShown | null;
  controls?: Controls;
  form?: Form;
  language?: string;
  choice?: RoomChoice | null;
  onShown?: (shown: boolean) => void;
}
let root: HTMLElement;
const section = ({ suggestion: open = null, rooms: shown = table(), controls = controlsOf(), form = 'wide', language = 'en', onShown }: Shown) => (
  <ControlsSection controls={controls} clean="Clean" cleaning={CUSTOM} roomSettings={shown} suggestion={open} form={form} onShown={onShown} t={createTranslator(language)} />
);
const show = async (what: Shown = {}) => (root = await mount(section(what)));
const again = (what: Shown) => act(() => render(section(what), root));
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLElement>('button')].find((one) => one.textContent === name || one.getAttribute('aria-label') === name)!;
const tap = (element: HTMLElement) => act(() => element.click());
const waits = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
const row = (name: string) =>
  [...root.querySelectorAll<HTMLElement>('.suggest-room')].find((one) => one.querySelector('.suggest-name')!.textContent === name)!;
const notes = (name: string) => texts(row(name), '.setting-option-note > span');
const levels = (name: string) => [...row(name).querySelectorAll('[role="img"]')].map((one) => one.getAttribute('aria-label'));
const goals = () => [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
const why = () => root.querySelector('.suggest-why')?.textContent ?? null;

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('Suggest settings', () => {
  const openRooms = async (what: Shown = {}) => {
    await show(what);
    await tap([...root.querySelectorAll<HTMLElement>('.setting-row')].find((one) => one.textContent!.startsWith('Room settings'))!);
  };
  const start = () => root.querySelector<HTMLElement>('.setting-rows .suggest-start')!;

  it('stands over Room settings, open or not, and asks on a tap', async () => {
    const suggest = starting();
    await show({ rooms: table({ suggest }) });
    expect(start().nextElementSibling!.textContent).toMatch(/^Room settings/);
    await openRooms({ rooms: table({ suggest }) });
    expect(start().textContent).toBe('Suggest settings');
    expect(start().nextElementSibling!.textContent).toMatch(/^Room settings/);
    await tap(start());
    expect(suggest.open).toHaveBeenCalledOnce();
  });

  it.each<[string, Shown]>([
    ['the vacuum is not free', { controls: controlsOf({ settingsBlocked: () => true }) }],
    ['a room is being changed', { controls: controlsOf({ roomValues: new Map([[1, rooms[0]]]) }) }],
    ['the rooms are read again', { rooms: table({ status: 'reading' }) }],
    ['it asks already', { rooms: table({ suggest: starting({ asking: true }) }) }],
  ])('waits while %s', async (_, what) => {
    const suggest = { ...(what.rooms?.suggest ?? starting()), open: vi.fn() };
    await openRooms({ ...what, rooms: { ...(what.rooms ?? table()), suggest } });
    expect([waits(start()), start().getAttribute('aria-busy')]).toEqual([true, suggest.asking ? 'true' : null]);
    await tap(start());
    expect(suggest.open).not.toHaveBeenCalled();
  });

  it('holds back the choices of the rooms while it is on its way, and leaves the focus where it is', async () => {
    const chooseRoom = vi.fn();
    const controls = controlsOf({ chooseRoom });
    await openRooms({ controls });
    const room = () => [...root.querySelectorAll<HTMLElement>('.room-rows .setting-row')].find((one) => one.textContent!.startsWith('Kitchen'))!;
    await tap(room());
    const other = () => root.querySelector<HTMLElement>('.room-rows .setting-option[aria-pressed="false"]')!;
    other().focus();
    const focused = document.activeElement;
    await again({ controls, rooms: table({ suggest: starting({ asking: true }) }) });
    expect([waits(other()), room().classList.contains('dim'), document.activeElement]).toEqual([true, true, focused]);
    await tap(other());
    expect(chooseRoom).not.toHaveBeenCalled();
    await again({ controls });
    await tap(other());
    expect(chooseRoom).toHaveBeenCalledOnce();
  });

  it('says where a suggestion did not come, and may be asked again', async () => {
    await openRooms({ rooms: table({ suggest: starting({ failed: true }) }) });
    expect(root.querySelector('.setting-rows [role="alert"]')!.textContent).toBe("Couldn't prepare a suggestion. Try again.");
    expect(waits(start())).toBe(false);
  });
});

describe('the suggestion', () => {
  it('stands in the place of the Clean section, with the goals and their times', async () => {
    const given = suggestion();
    await show({ suggestion: given });
    expect(root.querySelector('.section-title')!.textContent).toBe('Suggestion for the rooms');
    expect(root.querySelector('.setting-rows, .control-clean, .settings-line')).toBeNull();
    expect(goals().map((one) => [one.childNodes[0].textContent, one.childNodes[1].textContent, one.getAttribute('aria-checked')])).toEqual([
      ['Quicker', 'about 45 min', 'false'], ['Usual', 'about 60 min', 'true'], ['More thorough', 'about 85 min', 'false'],
    ]);
    expect(texts(root, '.suggest > .control-note')).toEqual([
      'Cleaning only, without the time at the dock. Nothing goes to the vacuum until you save. A dot marks a change.',
    ]);
    await tap(goals()[2]);
    expect(given.setGoal).toHaveBeenCalledWith('thorough');
  });

  it('a goal like Usual waits and says why; not without past cleans, which has no times and says that', async () => {
    const minutes = { quick: null, usual: null, thorough: null };
    await show({ suggestion: suggestion({ basic: true, minutes }) });
    expect(texts(root, '.suggest > .control-note')).toEqual([
      'For now these are basic settings. After a few cleans the card will use how the vacuum usually cleans here.',
      'Nothing goes to the vacuum until you save. A dot marks a change.',
    ]);
    expect(goals().map(waits)).toEqual([false, false, false]);
    const given = suggestion({ minutes, sameAsUsual: ['quick'] });
    await again({ suggestion: given });
    expect(texts(root, '.suggest > .control-note')).toEqual([
      'No difference: you already clean this way.',
      'Nothing goes to the vacuum until you save. A dot marks a change.',
    ]);
    expect(goals().map((one) => [one.textContent, waits(one)])).toEqual([['Quicker', true], ['Usual', false], ['More thorough', false]]);
    await tap(goals()[0]);
    expect(given.setGoal).not.toHaveBeenCalled();
  });

  it('speaks of dots only where one is drawn: not without a change, nor for another mode or route alone, which words tell', async () => {
    const line = () => texts(root, '.suggest > .control-note').at(-1);
    await show({ suggestion: suggestion({ rooms: [draft(2, {}), draft(3, { route: 301 })] }) });
    expect(root.querySelector('.suggest-levels > .changed')).toBeNull();
    expect(line()).toMatch(/until you save\.$/);
    await again({ suggestion: suggestion({ rooms: [draft(2, { passes: 2 })] }) });
    expect(root.querySelectorAll('.suggest-levels > .changed')).toHaveLength(1);
    expect(line()).toMatch(/until you save\. A dot marks a change\.$/);
  });

  it('has no line under a room that gets other settings without a reason', async () => {
    const [kitchen] = ROOMS;
    const bare = { ...kitchen, reasons: [], values: { ...kitchen.values, mode: kitchen.now.mode }, differs: new Set<SettingKey>(['fan']) };
    await show({ suggestion: suggestion({ rooms: [bare] }) });
    expect(row('Kitchen').querySelector('.setting-option-note')).toBeNull();
  });

  it.each([
    // Max+ is suggested as Max: the change shows in the levels, and no reason is told.
    ['with Max+ until now', 108, []],
    ['as it is suggested already', 104, ['No change']],
  ])('reads well in a room without a reason, %s', async (_, fan, said) => {
    const { reasons, ...values } = advised.examples.ok_first_clean.rooms[0].goals.quick;
    expect(reasons).toEqual([]);
    const now: RoomRow = { id: 1, own: true, ...values, fan };
    const bare: DraftRoom = {
      id: 1, now, values, reasons, kind: null, floor: null, by: 'advice', fixed: false,
      differs: new Set<SettingKey>(fan === values.fan ? [] : ['fan']),
    };
    await show({ suggestion: suggestion({ rooms: [bare] }) });
    for (const open of [false, true]) {
      expect(row('Kitchen').getAttribute('aria-expanded')).toBe(String(open));
      expect(notes('Kitchen')).toEqual(said);
      // All that a reader of the screen gets of it but the levels: no line without words, no lone colon.
      expect(row('Kitchen').querySelector('.setting-label')!.textContent).toBe(['Kitchen', ...said].join(''));
      expect(levels('Kitchen')).toEqual([fan === 108 ? 'Suction: Max (now MAX+)' : 'Suction: Max', 'Passes: ×1']);
      await tap(row('Kitchen'));
    }
  });

  it('lists the rooms by name with their levels in words, one reason, and what the levels do not show', async () => {
    await show({ suggestion: suggestion() });
    expect(texts(root, '.suggest-name')).toEqual(['Bathroom', 'Kitchen', 'Living room']);
    expect(notes('Kitchen')).toEqual(['Max suction: kitchen', 'Mode: Vac & Mop (now Vacuum)']);
    expect(levels('Kitchen')).toEqual(['Suction: Max (now Off (mop only))', 'Water: Intense (now Off)', 'Passes: ×1']);
    expect(notes('Bathroom')).toEqual(['Basic settings', 'No settings until now']);
    expect(levels('Bathroom').at(-1)).toBe('Passes: ×2 (now ×1)');
    // A room that stays dry has no water, but its column.
    expect(levels('Living room')).toHaveLength(2);
    expect(row('Living room').querySelector('.suggest-levels')!.children).toHaveLength(3);
  });

  it('shows a room whose only reason it does not know, without one', async () => {
    await show({ suggestion: suggestion({ rooms: [{ ...ROOMS[1], reasons: [{ code: 'pet' }] }] }) });
    expect([notes('Bathroom'), levels('Bathroom').length]).toEqual([['No settings until now'], 3]);
    await tap(row('Bathroom'));
    expect(notes('Bathroom')).toEqual(['No settings until now']);
    expect(button('Leave as it is')).toBeDefined();
  });

  it('opens one room with all its reasons, what it has now, and its choices', async () => {
    const given = suggestion();
    await show({ suggestion: given });
    await tap(row('Kitchen'));
    expect(notes('Kitchen').slice(0, 2)).toEqual(['Max suction: kitchen', '2 passes: cleaned about every 3 days']);
    expect(root.querySelector('.suggest-now > p')!.textContent).toMatch(/^Now: Vacuum/);
    const choices = root.querySelector<HTMLElement>('.setting-choice')!;
    expect(button('Max', choices).getAttribute('aria-pressed')).toBe('true');
    await tap(button('Turbo', choices));
    expect(given.change).toHaveBeenCalledWith(1, 'fan', '103');
    const keep = button('Leave as it is');
    expect(keep.getAttribute('aria-pressed')).toBe('false');
    await tap(keep);
    expect(given.keep).toHaveBeenCalledWith(1, true);
    await tap(row('Bathroom'));
    expect(root.querySelectorAll('.setting-choice')).toHaveLength(1);
    expect(root.querySelector('.suggest-now > p')!.textContent).toMatch(/^Not set\. Default: /);
    await tap(row('Bathroom'));
    expect(root.querySelector('.setting-choice')).toBeNull();
  });

  it('takes a room left as it is back, and shows who decided a room', async () => {
    const [kitchen, bathroom, living] = ROOMS;
    const kept = { ...kitchen, by: 'kept' as const, values: kitchen.now, differs: new Set<SettingKey>() };
    const given = suggestion({ rooms: [kept, { ...bathroom, by: 'user' }, living] });
    await show({ suggestion: given });
    expect([notes('Kitchen'), notes('Bathroom')[0]]).toEqual([['No change'], 'Changed by you']);
    await tap(row('Kitchen'));
    await tap(button('Leave as it is'));
    expect(given.keep).toHaveBeenCalledWith(1, false);
  });

  it('has nothing to take back in a room that the card keeps by itself', async () => {
    const [kitchen] = ROOMS;
    const kept = { ...kitchen, by: 'kept' as const, fixed: true, values: kitchen.now, differs: new Set<SettingKey>() };
    await show({ suggestion: suggestion({ rooms: [kept] }) });
    await tap(row('Kitchen'));
    expect([notes('Kitchen'), root.querySelector('.suggest-keep')]).toEqual([['No change'], null]);
    expect(root.querySelector('.setting-choice')).not.toBeNull();
  });

  it('gives the focus of a choice that went to its room', async () => {
    await show({ suggestion: suggestion() });
    await tap(row('Kitchen'));
    button('Turbo', root.querySelector('.setting-choice')!).focus();
    const dry = { ...ROOMS[0], values: { ...ROOMS[0].values, mode: 'mop', fan: 105 } };
    await again({ suggestion: suggestion({ rooms: [dry, ROOMS[1], ROOMS[2]] }) });
    expect(document.activeElement).toBe(row('Kitchen'));
  });
});

describe('Save and Cancel of a suggestion', () => {
  it('save it and close it, each once per tap', async () => {
    const given = suggestion();
    await show({ suggestion: given });
    expect(why()).toBeNull();
    await tap(button('Save'));
    await tap(button('Cancel'));
    expect([given.save, given.close].map((one) => vi.mocked(one).mock.calls.length)).toEqual([1, 1]);
  });

  it.each<[string, Partial<Suggestion>, string | null]>([
    ['nothing changes', { changes: new Map() }, 'The settings are already as suggested.'],
    [
      'the vacuum has no place for them', { tooMany: 2 },
      'The vacuum keeps settings for at most 16 rooms. To save, leave some rooms without settings as they are (at least 2).',
    ],
    ['the vacuum is not free', { blocked: true }, 'Available once the vacuum is free.'],
    ['the user left all rooms as they are', { changes: new Map(), rooms: ROOMS.map((one) => ({ ...one, by: 'kept' })) }, null],
    ['the settings of the rooms are read again', { known: false, status: 'reading' }, null],
  ])('Save waits while %s', async (_, more, said) => {
    const given = suggestion(more);
    await show({ suggestion: given });
    expect([waits(button('Save')), waits(button('Cancel')), why()]).toEqual([true, false, said]);
    await tap(button('Save'));
    expect(given.save).not.toHaveBeenCalled();
  });

  it('reads the settings again on a tap where they were not read', async () => {
    const given = suggestion({ known: false, status: 'failed' });
    await show({ suggestion: given });
    await tap(root.querySelector<HTMLElement>('.setting-row.unread')!);
    expect(given.read).toHaveBeenCalledOnce();
  });

  it('while it saves nothing takes a tap', async () => {
    const given = suggestion({ saving: true, blocked: true });
    await show({ suggestion: given });
    expect(button('Save').getAttribute('aria-busy')).toBe('true');
    expect(why()).toBeNull();
    await tap(row('Kitchen'));
    for (const one of [button('Save'), button('Cancel'), goals()[2], button('Leave as it is'), button('Turbo', root.querySelector('.setting-choice')!)]) {
      await tap(one);
    }
    for (const one of [given.save, given.close, given.setGoal, given.keep, given.change]) {
      expect(one).not.toHaveBeenCalled();
    }
  });
});

describe('where the suggestion stands', () => {
  const openSheet = () => tap(root.querySelector<HTMLElement>('.settings-line')!);
  const sheet = () => root.querySelector<HTMLDialogElement>('dialog.settings-sheet')!;

  it('counts as settings on screen, takes the focus, and gives it back to its button in the open list', async () => {
    const onShown = vi.fn();
    await show({ onShown });
    await tap([...root.querySelectorAll<HTMLElement>('.setting-row')].find((one) => one.textContent!.startsWith('Room settings'))!);
    root.querySelector<HTMLElement>('.suggest-start')!.focus();
    await again({ onShown, suggestion: suggestion() });
    expect(document.activeElement).toBe(root.querySelector('.part-controls'));
    expect(onShown).toHaveBeenLastCalledWith(true);
    button('Cancel').focus();
    await again({ onShown });
    expect(document.activeElement).toBe(root.querySelector('.setting-rows .suggest-start'));
  });

  it('on a phone stands in the sheet, with the way back and Save at its bottom, in the place of Clean', async () => {
    await show({ form: 'narrow' });
    await openSheet();
    await tap([...sheet().querySelectorAll<HTMLElement>('.setting-row')].find((one) => one.textContent!.startsWith('Room settings'))!);
    sheet().querySelector<HTMLElement>('.suggest-start')!.focus();
    const given = suggestion();
    await again({ form: 'narrow', suggestion: given });
    expect(sheet().querySelector('h2')!.textContent).toBe('Suggestion for the rooms');
    expect(document.activeElement).toBe(sheet().querySelector('h2'));
    expect(sheet().querySelector('.sheet-clean, .sheet-setting, .room-rows')).toBeNull();
    expect([...sheet().querySelectorAll('.sheet-foot button')].map((one) => one.textContent)).toEqual(['Save', 'Cancel']);
    // The section of the page stays as it was.
    expect(root.querySelector('.settings-line')).not.toBeNull();
    button('Back to the settings', sheet()).focus();
    await tap(button('Back to the settings', sheet()));
    expect(given.close).toHaveBeenCalledOnce();
    await again({ form: 'narrow' });
    expect(document.activeElement).toBe(sheet().querySelector('.suggest-start'));
    expect(sheet().open).toBe(true);
  });

  it('begins at the top of the sheet, names what scrolls, and has no way back while it saves', async () => {
    await show({ form: 'narrow' });
    await openSheet();
    expect(sheet().dataset.scrollName).toBe('How to clean');
    sheet().scrollTop = 120;
    const given = suggestion({ saving: true });
    await again({ form: 'narrow', suggestion: given });
    expect([sheet().scrollTop, sheet().dataset.scrollName]).toEqual([0, 'Suggestion for the rooms']);
    const back = button('Back to the settings', sheet());
    expect(waits(back)).toBe(true);
    await tap(back);
    expect(given.close).not.toHaveBeenCalled();
  });

  it('is named by the Settings line of a phone while it waits', async () => {
    await show({ form: 'narrow', suggestion: suggestion() });
    expect(texts(root, '.settings-line-summary')).toEqual(['Suggestion for the rooms']);
    await again({ form: 'narrow' });
    expect(texts(root, '.settings-line-summary')).not.toEqual(['Suggestion for the rooms']);
  });

  it('leaves no note, as the card gets wide under it, for a later close of the sheet', async () => {
    await show({ form: 'narrow', suggestion: suggestion() });
    await openSheet();
    await again({ form: 'wide', suggestion: suggestion() });
    await again({ form: 'narrow' });
    await openSheet();
    await tap(button('Close', sheet()));
    await act(() => new Promise<void>((done) => setTimeout(done)));
    expect(document.activeElement!.classList.contains('setting-row')).toBe(false);
  });

  it('that a push closes under the finger holds back Clean, and never Pause or End', async () => {
    const press = vi.fn();
    const pressed = (element: Element) =>
      act(() => {
        element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
    const docked = controlsOf({ press });
    const cleaning = controlsOf({ press, buttons: controlState('cleaning', { state: null, active: true }) });
    await show({ suggestion: suggestion() });
    await again({ controls: docked });
    await pressed(root.querySelector('.control-clean')!);
    expect(press).not.toHaveBeenCalled();
    await again({ controls: docked, suggestion: suggestion() });
    await again({ controls: cleaning });
    await pressed(root.querySelector('.control-pause')!);
    await pressed(root.querySelector('.control-end')!);
    expect(press.mock.calls).toEqual([['pause'], ['end']]);
  });

  it('moves from the sheet to the section as the card gets wide', async () => {
    await show({ form: 'narrow', suggestion: suggestion() });
    await openSheet();
    await again({ form: 'wide', suggestion: suggestion() });
    expect(root.querySelector('dialog.settings-sheet')).toBeNull();
    expect(texts(root, '.section-title')).toEqual(['Suggestion for the rooms']);
  });
});
