// The page that deletes the settings of all rooms: when it can be opened, what it asks,
// and what wakes its button. What is sent is data/controls-rooms.test.tsx.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import commands from '../../../tests/fixtures/websocket/commands.json';
import { controlState, type Controls } from '../data/controls';
import type { CleaningPayload, RoomModeSettings, RoomRow } from '../data/types';
import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { ControlsSection } from './controls';
import type { Form } from './form';
import { useRoomReset } from './room-reset';
import type { SuggestionStart } from './room-settings';

const { modes, rooms: ALL } = commands.answers.room_settings.examples.ok as unknown as { modes: RoomModeSettings[]; rooms: RoomRow[] };
const NAMES = { 1: 'Kitchen', 2: 'Bathroom', 3: 'Living room' };
const CUSTOM: CleaningPayload = {
  mode: 'custom', modes: ['vacuum', 'custom'], settings: [], passes_stored: true, editable: true, rooms_take_passes: true,
};
const owned = (...ids: number[]) => ALL.map((room) => ({ ...room, own: ids.includes(room.id) }));

interface Props {
  rooms?: RoomRow[];
  version?: string | null;
  allowed?: boolean;
  controls?: Partial<Controls>;
  form?: Form;
  language?: string;
  suggest?: SuggestionStart;
  /** Whether the user may delete them. */
  may?: boolean;
  /** Another tab is open. */
  away?: boolean;
}
const shown = vi.fn();
let root: HTMLElement;
let resetRooms: ReturnType<typeof vi.fn>;

/** The Clean section with Room settings, wired as the shell does it. */
function Probe({ rooms = owned(1, 3), version = 'a', allowed = true, controls: more, form = 'wide', language = 'en', suggest, may = true, away }: Props) {
  const controls = {
    buttons: controlState('docked', { state: null, active: false }),
    station: [], pending: new Set(), busy: false, blocked: false, note: null, notices: [], choiceDisabled: false,
    pendingSettings: new Map(), disabledSettings: new Set(), settingsBlocked: () => false,
    choose: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    dockActions: [], cleanActions: [], routines: 'hidden', resetRooms, resettingRooms: false,
    ...more,
  } as unknown as Controls;
  const reset = useRoomReset({ version, rooms }, allowed, controls, { names: NAMES, language }, may);
  const table = {
    status: 'ready' as const, rooms, modes, read: vi.fn(), map: 0, names: NAMES, language, starts: false, suggest,
    reset: reset.offered ? { open: reset.open, denied: !may } : undefined,
  };
  return away ? null : (
    <ControlsSection
      onShown={shown}
      controls={controls} clean="Clean" cleaning={CUSTOM} roomSettings={allowed ? table : null}
      reset={reset.page} form={form} t={createTranslator(language)}
    />
  );
}
const show = async (props: Props = {}) => (root = await mount(<Probe {...props} />));
const again = (props: Props) => act(() => render(<Probe {...props} />, root));
const tap = (element: HTMLElement) => act(() => element.click());
const named = (name: string) =>
  [...root.querySelectorAll<HTMLElement>('button')].find((one) => one.textContent === name || one.getAttribute('aria-label') === name)!;
/** Where the settings can be seen: the sheet of a phone, else the section. */
const place = () => root.querySelector<HTMLElement>('dialog.settings-sheet[open]') ?? root;
const row = () => place().querySelector<HTMLElement>('.room-reset-start');
const list = async (props: Props = {}) => {
  await show(props);
  if (props.form === 'narrow') {
    await tap(root.querySelector<HTMLElement>('.settings-line')!);
  }
  await tap([...place().querySelectorAll<HTMLElement>('.setting-row')].find((one) => one.textContent!.startsWith('Room settings'))!);
};
const open = async (props: Props = {}) => {
  await list(props);
  row()!.focus();
  await tap(row()!);
};
const page = () => root.querySelector('.room-reset');
const red = () => root.querySelector<HTMLElement>('.control-danger')!;
const flip = () => root.querySelector<HTMLElement>('[role="switch"]')!;
const sheetClose = () => place().querySelector<HTMLElement>('.sheet-head button[aria-label="Close"]')!;
const waits = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';

beforeEach(() => {
  resetRooms = vi.fn();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  // Its guard against double taps listens on the page, which the tests share.
  act(() => render(null, root));
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the row that opens it', () => {
  it('is the last one of the list, only where a room has settings of its own', async () => {
    await list();
    expect(row()!.textContent).toBe('Delete the room settings…');
    expect(row()!.closest('.setting-item')).toBe(root.querySelector('.room-rows')!.lastElementChild);
    await again({ rooms: owned() });
    expect(row()).toBeNull();
  });

  it.each<[string, Props]>([
    ['the vacuum is not free', { controls: { settingsBlocked: () => true } }],
    ['a room is being changed', { controls: { roomValues: new Map([[1, ALL[0]]]) } }],
    ['a suggestion is on its way', { suggest: { asking: true, failed: false, open: vi.fn() } }],
  ])('waits while %s', async (_, props) => {
    await open(props);
    expect([waits(row()!), page()]).toEqual([true, null]);
  });
});

describe('for a user who may not delete them', () => {
  const WHY = 'Only a Home Assistant administrator can delete the settings of all rooms.';
  const why = () => place().querySelector('.room-reset-start + .control-note');

  it.each<Form>(['wide', 'narrow'])('the row is dimmed with its reason and opens nothing (%s)', async (form) => {
    await open({ may: false, form });
    expect([waits(row()!), row()!.classList.contains('dim'), page()]).toEqual([true, true, null]);
    expect([why()!.textContent, row()!.getAttribute('aria-describedby')]).toEqual([WHY, why()!.id]);
    // The settings of one room stay for everybody.
    const [first] = place().querySelectorAll<HTMLElement>('.room-rows .setting-row');
    expect(first.classList.contains('dim')).toBe(false);
  });

  it('gives no reason to one who may', async () => {
    await list();
    expect([why(), row()!.getAttribute('aria-describedby')]).toEqual([null, null]);
  });

  it('closes the page as the right goes, but not while the deletion is on its way', async () => {
    await open();
    await tap(flip());
    await again({ controls: { resettingRooms: true, choiceDisabled: true }, may: false });
    expect(page()).not.toBeNull();
    await again({ may: false });
    expect(page()).toBeNull();
    await again({});
    await tap(row()!);
    await again({ may: false });
    expect(page()).toBeNull();
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: room reset: closed; %s', 'the user may not delete them');
    // Nor does it come back with the right.
    await again({});
    expect(page()).toBeNull();
  });
});

describe('the page', () => {
  it('names the rooms with settings of their own, by name, and gives Cancel the focus', async () => {
    await open();
    expect(root.querySelector('.section-title')!.textContent).toBe('Room settings');
    expect(root.querySelector('.room-reset-warning strong')!.textContent).toBe('Delete the settings of all rooms?');
    expect(root.querySelector('.room-reset-warning p')!.textContent).toBe(
      'The settings of 2 rooms will be gone: Kitchen, Living room. Settings of rooms that are not on this map, if the vacuum keeps any, go too. ' +
        'The vacuum will switch to Vacuum; you can change that later. ' +
        'Schedules and routines that use Customize will clean these rooms with the defaults.',
    );
    expect(document.activeElement).toBe(named('Cancel'));
    expect(root.querySelector('.control-clean')).toBeNull();
  });

  it.each([
    ['en', 'Room settings', 'The settings of 1 room will be gone: Kitchen.', 'this room with the defaults.'],
    ['pl', 'Ustawienia pokoi', 'Znikną ustawienia 1 pokoju: Kitchen.', 'ten pokój domyślnie.'],
  ])('speaks of one room (%s)', async (language, title, begins, ends) => {
    await show({ rooms: owned(1), language });
    await tap([...root.querySelectorAll<HTMLElement>('.setting-row')].find((one) => one.textContent!.startsWith(title))!);
    await tap(row()!);
    const text = root.querySelector('.room-reset-warning p')!.textContent!;
    expect([text.startsWith(begins), text.endsWith(ends)]).toEqual([true, true]);
  });

  it('wakes the red button with the switch only, which is off each time it opens', async () => {
    await open();
    expect([flip().getAttribute('aria-checked'), waits(red())]).toEqual(['false', true]);
    await tap(red());
    expect(resetRooms).not.toHaveBeenCalled();
    await tap(flip());
    expect([flip().getAttribute('aria-checked'), waits(red())]).toEqual(['true', false]);
    named('Cancel').focus();
    await tap(named('Cancel'));
    expect([page(), document.activeElement]).toEqual([null, row()]);
    await tap(row()!);
    expect([flip().getAttribute('aria-checked'), waits(red())]).toEqual(['false', true]);
    await tap(flip());
    await tap(flip());
    expect(waits(red())).toBe(true);
    await tap(flip());
    await tap(red());
    expect(resetRooms.mock.calls).toEqual([['a']]);
  });

  it('turns the switch off where the settings are others than it was turned on for', async () => {
    await open();
    await tap(flip());
    await again({ version: 'b', rooms: owned(1, 2, 3) });
    expect([flip().getAttribute('aria-checked'), waits(red())]).toEqual(['false', true]);
  });

  it.each<[string, Partial<Controls>, boolean]>([
    ['a clean', { settingsBlocked: (group) => group === 'rooms' }, true],
    ['a vacuum that takes no other mode', { settingsBlocked: (group) => group === 'cleaning' }, true],
    ['another control', { choiceDisabled: true }, false],
    ['a setting on its way', { pendingSettings: new Map([['dock.x', { option: '1', sending: true }]]) }, false],
    ['a room on its way', { roomValues: new Map([[1, ALL[0]]]) }, false],
  ])('waits for %s', async (_, controls, said) => {
    await open();
    await tap(flip());
    await again({ controls });
    await tap(red());
    expect([waits(red()), root.querySelector('.room-reset-why') !== null]).toEqual([true, said]);
    expect(resetRooms).not.toHaveBeenCalled();
  });

  it('stays with a ring while it is on its way, also without Room settings, and closes for good after it', async () => {
    await open();
    await tap(flip());
    const controls = { resettingRooms: true, choiceDisabled: true };
    await again({ controls });
    await again({ controls, allowed: false });
    expect([red().getAttribute('aria-busy'), waits(flip()), waits(named('Cancel'))]).toEqual(['true', true, true]);
    await tap(named('Cancel'));
    await tap(flip());
    await tap(red());
    expect([page() !== null, flip().getAttribute('aria-checked'), resetRooms.mock.calls]).toEqual([true, 'true', []]);
    await again({});
    expect(page()).toBeNull();
    await again({ controls });
    expect(page()).toBeNull();
  });

  it.each<[string, Props, () => Promise<unknown>, Props]>([
    ['the sheet is closed', { form: 'narrow' }, async () => { await tap(sheetClose()); await act(() => new Promise((done) => void setTimeout(done))); }, {}],
    ['another tab is opened', {}, () => again({ away: true }), {}],
    ['another tab is opened on a phone', { form: 'narrow' }, () => again({ form: 'narrow', away: true }), {}],
    ['a phone is turned to a wide card', { form: 'narrow' }, () => again({ form: 'wide' }), { form: 'wide' }],
    ['a wide card becomes that of a phone', {}, () => again({ form: 'narrow' }), { form: 'narrow' }],
  ])('closes as %s, and its switch is off the next time', async (_, props, leave, more) => {
    await open(props);
    await tap(flip());
    await leave();
    await again({ ...props, ...more });
    expect(page()).toBeNull();
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: room reset: closed; %s', 'it was left');
    act(() => render(null, root));
    root.remove();
    await open({ ...props, ...more });
    expect(flip().getAttribute('aria-checked')).toBe('false');
  });

  it.each([
    ['closes as', false],
    ['stays while it is on its way as', true],
  ])('%s the page of the browser is hidden', async (_, resettingRooms) => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const turned = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await open();
    await tap(flip());
    await again({ controls: { resettingRooms } });
    await turned();
    expect(page()).not.toBeNull();
    state.mockReturnValue('hidden');
    await turned();
    expect(page() !== null).toBe(resettingRooms);
  });

  it('is there again after another tab while it is on its way, and closes once it is over', async () => {
    const controls = { resettingRooms: true, choiceDisabled: true };
    await open();
    await tap(flip());
    await again({ controls });
    await again({ controls, away: true });
    await again({ controls });
    expect([page() !== null, flip().getAttribute('aria-checked')]).toEqual([true, 'true']);
    await again({});
    expect(page()).toBeNull();
  });

  it('keeps the rooms and the switch of the tap while it is on its way, also once the card forgot the settings', async () => {
    await open();
    await tap(flip());
    const said = root.querySelector('.room-reset-warning p')!.textContent;
    await tap(red());
    const controls = { resettingRooms: true, choiceDisabled: true };
    await again({ rooms: [], version: null, controls });
    expect(root.querySelector('.room-reset-warning p')!.textContent).toBe(said);
    expect(flip().getAttribute('aria-checked')).toBe('true');
    // Nor what a read brings meanwhile.
    await again({ rooms: owned(2), version: 'b', controls });
    expect(root.querySelector('.room-reset-warning p')!.textContent).toBe(said);
    expect(flip().getAttribute('aria-checked')).toBe('true');
  });

  it('has the switch off for other settings after a tap that sent nothing', async () => {
    await open();
    await tap(flip());
    await tap(red());
    await again({ rooms: owned(2), version: 'b' });
    expect(root.querySelector('.room-reset-warning p')!.textContent).toContain('Bathroom');
    expect([flip().getAttribute('aria-checked'), waits(red())]).toEqual(['false', true]);
  });

  it('keeps the settings of the rooms on screen for the card', async () => {
    await open();
    expect(shown).toHaveBeenLastCalledWith(true);
  });

  it('is described by its warning', async () => {
    await open();
    const group = red().closest('[role="group"]')!;
    expect(root.querySelector(`#${group.getAttribute('aria-describedby')}`)!.textContent).toContain('Kitchen, Living room');
  });

  describe('a second press right after the first', () => {
    let now: number;
    beforeEach(() => {
      now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
    });
    /** A tap as a pointer makes it. */
    const touch = (element: HTMLElement) =>
      act(() => {
        element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      });
    const enter = (element: HTMLElement, repeat: boolean) =>
      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
        if (element.dispatchEvent(event)) {
          element.click();
        }
      });
    const forms: Form[] = ['wide', 'narrow'];

    it.each(forms)('presses nothing of the page that came, nor what comes back as it goes (%s)', async (form) => {
      await list({ form });
      now += 1000;
      await touch(row()!);
      await touch(named('Cancel'));
      await touch(flip());
      expect([page() !== null, flip().getAttribute('aria-checked')]).toEqual([true, 'false']);
      now += 1000;
      await touch(named('Cancel'));
      expect(page()).toBeNull();
      await touch(row()!);
      expect(page()).toBeNull();
      now += 1000;
      await touch(row()!);
      expect(page()).not.toBeNull();
    });

    it.each(forms)('on the red button starts no clean where the first step was refused at once (%s)', async (form) => {
      const press = vi.fn();
      await list({ form, controls: { press } });
      now += 1000;
      await touch(row()!);
      now += 1000;
      await touch(flip());
      await touch(red());
      expect(resetRooms).toHaveBeenCalledOnce();
      await again({ form, controls: { press, resettingRooms: true, choiceDisabled: true } });
      await again({ form, controls: { press } });
      expect(page()).toBeNull();
      const clean = place().querySelector<HTMLElement>('.control-clean, .control-main')!;
      await touch(clean);
      expect(press).not.toHaveBeenCalled();
      now += 1000;
      await touch(clean);
      expect(press).toHaveBeenCalledOnce();
    });

    it('is not a held Enter on the row either, which leaves Cancel alone', async () => {
      await list();
      now += 1000;
      row()!.focus();
      await enter(row()!, false);
      expect(document.activeElement).toBe(named('Cancel'));
      for (let turn = 0; turn < 20; turn++) {
        now += 50;
        await enter(document.activeElement as HTMLElement, true);
      }
      expect(page()).not.toBeNull();
    });
  });

  it('closes for good where Room settings go', async () => {
    await open();
    await again({ allowed: false });
    await again({});
    expect(page()).toBeNull();
  });

  it('on a phone stands in the sheet, with the way back, its buttons at the bottom and no Clean', async () => {
    await open({ form: 'narrow' });
    const sheet = root.querySelector<HTMLDialogElement>('dialog.settings-sheet')!;
    expect(sheet.querySelector('h2')!.textContent).toBe('Room settings');
    expect([...sheet.querySelectorAll('.sheet-foot button')].map((one) => one.textContent)).toEqual(['Delete the settings', 'Cancel']);
    expect(document.activeElement).toBe(named('Cancel'));
    expect(sheet.querySelector('.sheet-clean, .sheet-setting')).toBeNull();
    named('Back to the settings').focus();
    await tap(named('Back to the settings'));
    expect(row()).not.toBeNull();
    expect([page(), document.activeElement, sheet.open]).toEqual([null, row(), true]);
  });

  it('on a phone has no way back while it is on its way', async () => {
    await open({ form: 'narrow' });
    await tap(flip());
    await again({ form: 'narrow', controls: { resettingRooms: true, choiceDisabled: true } });
    expect(waits(named('Back to the settings'))).toBe(true);
    await tap(named('Back to the settings'));
    expect(page()).not.toBeNull();
  });
});
