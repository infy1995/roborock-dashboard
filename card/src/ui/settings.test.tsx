import { render } from 'preact';
import { act } from 'preact/test-utils';
import { controlNote, controlState, useControls, type Controls, type LiveState } from '../data/controls';
import type { CleaningPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { fakeHass, mount, texts } from '../testing/fake-hass';
import { finger, guardTaps } from '../testing/finger';
import { ControlsSection } from './controls';
import { ICONS } from './icons';
import { fire, key, move, wait } from '../testing/slider';
import { SettingRows } from './settings';
import { KEY_WAIT_MS } from './step-slider';

const t = createTranslator('en');
const WATER = Array.from({ length: 30 }, (_, index) => 221 + index);

function saros(more: Partial<CleaningPayload> = {}): CleaningPayload {
  return {
    mode: 'vac_and_mop',
    modes: ['smart_mode', 'vac_then_mop', 'vac_and_mop', 'mop', 'vacuum', 'custom'],
    settings: [
      { key: 'fan', current: 104, options: [101, 102, 103, 104] },
      { key: 'water', current: 225, options: WATER },
      { key: 'route', current: 300, options: [304, 300] },
      { key: 'passes', current: 1, options: [1, 2] },
    ],
    passes_stored: true,
    editable: true,
    rooms_take_passes: true,
    ...more,
  };
}
const withRow = (cleaning: CleaningPayload, key: string, change: object) => ({
  ...cleaning,
  settings: cleaning.settings.map((one) => (one.key === key ? { ...one, ...change } : one)),
});

function controlsOf(state = 'docked', live: LiveState = { state: null, active: false }, more: Partial<Controls> = {}): Controls {
  return {
    buttons: controlState(state, live),
    station: [],
    pending: new Set(),
    busy: false,
    blocked: state === 'error',
    note: controlNote(state, live),
    notices: [],
    press: vi.fn(),
    stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(),
    pendingSettings: new Map(),
    disabledSettings: new Set(),
    settingsBlocked: () => state === 'error', choiceDisabled: state === 'error',
    choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    pendingPart: null,
    partSending: false,
    resetNotice: null, otherNotices: [],
    resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(),
    saveOrder: vi.fn(),
    savingOrder: false, resetRooms: vi.fn(), resettingRooms: false,
    tell: vi.fn(),
    routines: 'hidden',
    pendingRoutine: null,
    pressRoutine: vi.fn(),
    ...more,
  };
}

let target: HTMLElement;
const show = async (cleaning: CleaningPayload, controls = controlsOf(), onShown?: (shown: boolean) => void) => {
  target = await mount(<SettingRows cleaning={cleaning} controls={controls} t={t} onShown={onShown} />);
  return target;
};
const again = (cleaning: CleaningPayload, controls = controlsOf()) =>
  act(() => render(<SettingRows cleaning={cleaning} controls={controls} t={t} />, target));
const rowButton = (root: ParentNode, label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button.setting-row')].find(
    (row) => row.querySelector('.setting-label')?.textContent === label,
  )!;
const open = (root: ParentNode, label: string) => act(() => rowButton(root, label).click());
const chips = (root: ParentNode) => texts(root, '.setting-choice .setting-option');
const chip = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('.setting-option')].find((one) => one.textContent === text)!;
const slider = (root: ParentNode) => root.querySelector<HTMLInputElement>('.setting-slider input')!;

describe('the setting rows', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('a double tap on a choice starts no clean, which comes up as the row closes', async () => {
    const { leave } = await guardTaps();
    const [choose, press] = [vi.fn(), vi.fn()];
    const root = await mount(<ControlsSection controls={controlsOf('docked', undefined, { choose, press })} clean="Clean" cleaning={saros()} t={t} />);
    await open(root, 'Suction');
    await finger(chip(root, 'Quiet'));
    await finger(root.querySelector('.control-clean')!);
    expect([choose.mock.calls.length, press.mock.calls.length]).toEqual([1, 0]);
    // Another choice elsewhere counts at once.
    await open(root, 'Suction');
    await finger(chip(root, 'Turbo'), [200, 100]);
    expect(choose).toHaveBeenCalledTimes(2);
    leave();
    await act(() => render(null, root));
  });

  it('a row opens its choice under it, one at a time', async () => {
    const root = await show(saros());
    expect(texts(root, '.setting-label')).toEqual(['Mode', 'Suction', 'Water', 'Passes and route']);
    expect(texts(root, '.setting-value')).toEqual(['Vac & Mop', 'Max', 'Low, 5', '×1, standard']);
    expect(root.querySelector('.setting-choice')).toBeNull();
    await open(root, 'Suction');
    expect(rowButton(root, 'Suction').getAttribute('aria-expanded')).toBe('true');
    // The arrow of the open row points up, that of the others on.
    const arrow = (label: string) => rowButton(root, label).querySelector(':scope > svg:last-child path')?.getAttribute('d');
    expect(arrow('Suction')).toBe(ICONS.collapse);
    expect(arrow('Water')).toBe(ICONS.next);
    // Under its own row.
    expect(rowButton(root, 'Suction').parentElement!.querySelector('.setting-choice')).not.toBeNull();
    expect(chips(root)).toEqual(['Quiet', 'Balanced', 'Turbo', 'Max']);
    expect(chip(root, 'Max').getAttribute('aria-pressed')).toBe('true');
    expect(chip(root, 'Quiet').getAttribute('aria-pressed')).toBe('false');
    await open(root, 'Passes and route');
    expect(root.querySelectorAll('.setting-choice')).toHaveLength(1);
    expect(texts(root, '.setting-group-label')).toEqual(['Passes', 'Route']);
    expect(chips(root)).toEqual(['×1', '×2', 'Fast', 'Standard']);
    // A second tap closes it.
    await open(root, 'Passes and route');
    expect(root.querySelector('.setting-choice')).toBeNull();
  });

  it('a choice applies and closes the row, the focus stays on the row', async () => {
    const controls = controlsOf();
    const root = await show(saros(), controls);
    await open(root, 'Suction');
    chip(root, 'Quiet').focus();
    await act(() => chip(root, 'Quiet').click());
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('fan', '101');
    expect(root.querySelector('.setting-choice')).toBeNull();
    expect(document.activeElement).toBe(rowButton(root, 'Suction'));
  });

  it('a tap on the pressed option is passed on and closes the row', async () => {
    const controls = controlsOf();
    const root = await show(saros(), controls);
    await open(root, 'Mode');
    await act(() => chip(root, 'Vac & Mop').click());
    // `choose` sends nothing for the value already set (data/controls.ts).
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('mode', 'vac_and_mop');
    expect(root.querySelector('.setting-choice')).toBeNull();
  });

  it('a push that removes the open row closes it and gives its focus to Mode', async () => {
    const root = await show(saros());
    await open(root, 'Suction');
    chip(root, 'Quiet').focus();
    await again(saros({ mode: 'mop', settings: saros().settings.filter((one) => one.key !== 'fan') }));
    expect(root.querySelector('.setting-choice')).toBeNull();
    expect(document.activeElement).toBe(rowButton(root, 'Mode'));
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings: the open row went; focus to Mode');
    // Opened again later, nothing is left open of it.
    await again(saros());
    expect(rowButton(root, 'Suction').getAttribute('aria-expanded')).toBe('false');
  });

  it('a push that removes the focused option but keeps its row gives the focus to the row', async () => {
    const root = await show(saros());
    await open(root, 'Passes and route');
    chip(root, '×2').focus();
    // Vac followed by Mop offers one pass only: ×2 goes, the row stays open.
    await again(withRow(saros(), 'passes', { options: [1] }));
    expect(root.querySelector('.setting-choice')).not.toBeNull();
    expect(chip(root, '×2')).toBeUndefined();
    expect(document.activeElement).toBe(rowButton(root, 'Passes and route'));
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings: the focused option went; focus to its row');
    vi.mocked(console.debug).mockClear();
    // A focus on an option that stays stays where it is.
    chip(root, 'Fast').focus();
    await again(withRow(saros(), 'passes', { options: [1, 2] }));
    expect(document.activeElement).toBe(chip(root, 'Fast'));
    expect(console.debug).not.toHaveBeenCalledWith('roborock-dashboard-card: settings: the focused option went; focus to its row');
  });

  it('a push that removes the open row leaves a focus elsewhere', async () => {
    const outside = document.body.appendChild(document.createElement('button'));
    const root = await show(saros());
    await open(root, 'Suction');
    outside.focus();
    await again(saros({ mode: 'mop', settings: [] }));
    expect(document.activeElement).toBe(outside);
  });

  it('a push that keeps it keeps it open with the new options', async () => {
    const root = await show(saros());
    await open(root, 'Suction');
    await again(withRow(saros(), 'fan', { current: 108, options: [101, 102, 103, 104, 108] }));
    expect(chips(root)).toEqual(['Quiet', 'Balanced', 'Turbo', 'Max', 'MAX+']);
    expect(chip(root, 'MAX+').getAttribute('aria-pressed')).toBe('true');
  });

  it('a read-only setting shows its value and does not open', async () => {
    const root = await show(saros({ editable: false }));
    expect(root.querySelectorAll('button')).toHaveLength(0);
    expect(texts(root, '.setting-value')).toEqual(['Vac & Mop', 'Max', 'Low, 5', '×1, standard']);
    expect(root.querySelector('[aria-expanded]')).toBeNull();
    // Each row has its setting's icon only: no chevron.
    const paths = [...root.querySelectorAll('.setting-row svg.icon path')].map((path) => path.getAttribute('d'));
    expect(paths).toEqual([ICONS.cleaningMode, ICONS.suction, ICONS.water, ICONS.route]);
    expect(paths).not.toContain(ICONS.next);
  });

  it('rows dim while updating, building a map or in error', async () => {
    const controls = controlsOf('docked', { state: 'updating', active: false }, { settingsBlocked: () => true });
    const root = await show(saros(), controls);
    const rows = [...root.querySelectorAll<HTMLButtonElement>('button.setting-row')];
    expect(rows.every((row) => row.classList.contains('dim') && row.getAttribute('aria-disabled') === 'true')).toBe(true);
    // Never disabled natively: the focus stays.
    expect(rows.some((row) => row.disabled)).toBe(false);
    await open(root, 'Suction');
    expect(root.querySelector('.setting-choice')).toBeNull();
    await again(saros(), controlsOf());
    expect(root.querySelectorAll('.setting-row.dim')).toHaveLength(0);
  });

  it('a row opened before the rows wait takes no choice then', async () => {
    const controls = controlsOf();
    const root = await show(saros(), controls);
    await open(root, 'Suction');
    await again(saros(), { ...controls, settingsBlocked: () => true });
    expect(chip(root, 'Quiet').getAttribute('aria-disabled')).toBe('true');
    await act(() => chip(root, 'Quiet').click());
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('in an error the section shows the rows dimmed, the start and the note', async () => {
    const root = await mount(
      <ControlsSection controls={controlsOf('error')} clean="Clean" cleaning={saros()} t={t} />,
    );
    expect(texts(root, '.setting-label')).toEqual(['Mode', 'Suction', 'Water', 'Passes and route']);
    expect(root.querySelectorAll('.setting-row.dim')).toHaveLength(4);
    // The rows, the start, then the note.
    expect(root.querySelector('.setting-rows')!.compareDocumentPosition(root.querySelector('.control-note')!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(root.querySelector('.control-row + .control-note')).not.toBeNull();
    expect([...root.querySelectorAll('.control')].map((one) => one.textContent)).toEqual(['Clean']);
  });

  it('the rows come before the buttons', async () => {
    const root = await mount(<ControlsSection controls={controlsOf()} clean="Clean" cleaning={saros()} t={t} />);
    expect(root.querySelector('.setting-rows')!.compareDocumentPosition(root.querySelector('.control-row')!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('unavailable shows no rows whatever cleaning is held', async () => {
    const root = await mount(
      <ControlsSection controls={controlsOf('unavailable')} clean="Clean" cleaning={saros()} t={t} />,
    );
    expect(root.querySelector('.setting-rows, .settings-line, .control')).toBeNull();
    expect(root.querySelector('.control-note')!.textContent).toBe('The vacuum is offline. Check that it is on and has Wi-Fi. What you see may be out of date.');
  });

  it('the unknown mode dims Mode with its line and the passes, Route works', async () => {
    const unknown = { ...withRow(saros({ mode: null }), 'passes', { options: [] }) };
    const controls = controlsOf();
    const root = await show(unknown, controls);
    expect(rowButton(root, 'Mode').classList.contains('dim')).toBe(true);
    expect(texts(root, '.setting-line')).toEqual(["The vacuum hasn't told the mode yet."]);
    await open(root, 'Mode');
    expect(root.querySelector('.setting-choice')).toBeNull();
    await open(root, 'Passes and route');
    expect(root.querySelector('.setting-group.off')).not.toBeNull();
    await act(() => chip(root, 'Fast').click());
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('route', '304');
  });

  it('a tap on the dimmed Mode row or its line asks the vacuum for the mode', async () => {
    const asked = vi.fn();
    const unknown = withRow(saros({ mode: null }), 'passes', { options: [] });
    target = await mount(<SettingRows cleaning={unknown} controls={controlsOf()} t={t} onAskMode={asked} />);
    await open(target, 'Mode');
    expect(asked).toHaveBeenCalledTimes(1);
    await act(() => target.querySelector<HTMLElement>('.setting-line')!.click());
    expect(asked).toHaveBeenCalledTimes(2);
    // Not while the rows wait, and not for a dimmed row of another setting.
    await act(() =>
      render(
        <SettingRows cleaning={unknown} controls={controlsOf('docked', undefined, { settingsBlocked: () => true })} t={t} onAskMode={asked} />,
        target,
      ),
    );
    await open(target, 'Mode');
    await act(() => target.querySelector<HTMLElement>('.setting-line')!.click());
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("a known mode, SmartPlan's line and a read-only vacuum ask nothing", async () => {
    const asked = vi.fn();
    const root = await mount(
      <SettingRows cleaning={saros({ mode: 'smart_mode', settings: [] })} controls={controlsOf()} t={t} onAskMode={asked} />,
    );
    await act(() => root.querySelector<HTMLElement>('.setting-line')!.click());
    await act(() => render(<SettingRows cleaning={saros({ mode: null, editable: false })} controls={controlsOf()} t={t} onAskMode={asked} />, root));
    await act(() => root.querySelector<HTMLElement>('.setting-line')!.click());
    expect(asked).not.toHaveBeenCalled();
  });

  it('SmartPlan shows Mode with its line', async () => {
    const root = await show(saros({ mode: 'smart_mode', settings: [] }));
    expect(texts(root, '.setting-label')).toEqual(['Mode']);
    expect(texts(root, '.setting-line')).toEqual(['SmartPlan sets suction, water, passes and route itself.']);
  });

  it('the pending row shows the ring', async () => {
    const controls = controlsOf('docked', undefined, {
      pendingSettings: new Map([
        ['cleaning.fan', { option: '101', sending: true }],
        ['cleaning.water', { option: '230', sending: false }],
      ]),
      busy: true,
    });
    const root = await show(saros(), controls);
    /** Of a row: its value, and its ring. */
    const told = (label: string) => {
      const row = rowButton(root, label);
      const ring = row.querySelector('.control-spinner');
      return [
        row.querySelector('.setting-value')!.textContent,
        ring && (ring.classList.contains('waiting') ? 'dimmed' : 'ring'),
        row.getAttribute('aria-busy'),
      ];
    };
    expect(told('Suction')).toEqual(['Quiet', 'ring', 'true']);
    expect(told('Water')).toEqual(['Fairly low, 10', 'dimmed', 'true']);
    expect(told('Mode')).toEqual(['Vac & Mop', null, null]);
    // No row waits for another: each opens and takes a tap, also the ones pending.
    expect(root.querySelectorAll('.dim, [aria-disabled]')).toHaveLength(0);
    await open(root, 'Passes and route');
    await act(() => chip(root, '×2').click());
    await open(root, 'Suction');
    await act(() => chip(root, 'Turbo').click());
    expect(vi.mocked(controls.choose).mock.calls).toEqual([['passes', '2'], ['fan', '103']]);
  });

  it('the ring is dimmed while the value shown waits behind another one of its row', async () => {
    const hass = fakeHass({ callWS: () => new Promise<never>(() => {}) });
    function Rows() {
      const controls = useControls(hass, 'vacuum.one', 'docked', { state: null, active: false }, t, 0, [], { cleaning: saros() }, []);
      return <SettingRows cleaning={saros()} controls={controls} t={t} />;
    }
    const root = await mount(<Rows />);
    const suction = () => {
      const value = rowButton(root, 'Suction').querySelector('.setting-value')!;
      return [value.textContent, value.querySelectorAll('.control-spinner').length, value.querySelectorAll('.waiting').length];
    };
    const tap = async (option: string) => {
      await open(root, 'Suction');
      await act(() => chip(root, option).click());
    };
    await tap('Balanced');
    expect(suction()).toEqual(['Balanced', 1, 0]);
    await tap('Quiet');
    expect(suction()).toEqual(['Quiet', 1, 1]);
  });

  it('the row of passes and route shows what is pending of either beside the value of the other', async () => {
    const pending = (...rows: [string, string, boolean][]) =>
      controlsOf('docked', undefined, {
        pendingSettings: new Map(rows.map(([key, option, sending]) => [`cleaning.${key}`, { option, sending }])),
      });
    const value = (root: ParentNode) => rowButton(root, 'Passes and route').querySelector('.setting-value')!;
    const root = await show(saros(), pending(['route', '304', false]));
    expect([value(root).textContent, value(root).querySelectorAll('.control-spinner.waiting').length]).toEqual(['×1, fast', 1]);
    await again(saros(), pending(['passes', '2', true], ['route', '304', false]));
    expect([value(root).textContent, value(root).querySelectorAll('.control-spinner.waiting').length]).toEqual(['×2, fast', 0]);
    await again(withRow(saros(), 'route', { current: null }), pending(['passes', '2', true]));
    expect(value(root).textContent).toBe('×2, –');
  });

  it('a mode on its way dims the settings it decides, and stays usable itself', async () => {
    const controls = controlsOf('docked', undefined, {
      pendingSettings: new Map([['cleaning.mode', { option: 'mop', sending: true }]]),
      disabledSettings: new Set(['fan', 'water', 'passes', 'route'] as const),
    });
    const root = await show(saros(), controls);
    expect(texts(root, '.setting-row.dim .setting-label')).toEqual(['Suction', 'Water', 'Passes and route']);
    await open(root, 'Suction');
    expect(root.querySelector('.setting-choice')).toBeNull();
    await open(root, 'Mode');
    await act(() => chip(root, 'Vacuum').click());
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('mode', 'vacuum');
  });

  it('the pending option has the ring, the pressed one stays the vacuum\x27s value', async () => {
    const root = await show(saros());
    await open(root, 'Suction');
    await again(
      saros(),
      controlsOf('docked', undefined, { pendingSettings: new Map([['cleaning.fan', { option: '101', sending: true }]]), busy: true }),
    );
    expect(chip(root, 'Quiet').getAttribute('aria-pressed')).toBe('false');
    expect(chip(root, 'Quiet').getAttribute('aria-busy')).toBe('true');
    expect(chip(root, 'Max').getAttribute('aria-pressed')).toBe('true');
  });

  it('tells whether the rows can be seen, and that they went', async () => {
    const shown = vi.fn();
    await show(saros(), controlsOf(), shown);
    expect(shown).toHaveBeenLastCalledWith(true);
    await act(() => render(null, target));
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it('speaks Polish', async () => {
    const root = await mount(
      <SettingRows cleaning={saros()} controls={controlsOf()} t={createTranslator('pl')} />,
    );
    expect(texts(root, '.setting-value')).toEqual(['Odkurzanie i mopowanie', 'Maksymalne', 'Mało, 5', '×1, standardowa']);
  });
});

describe('the water slider', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  /** A release of a pointer away from the slider, which the window hears. */
  const released = (pointerId: number) => Object.defineProperty(new MouseEvent('pointerup'), 'pointerId', { value: pointerId });

  async function water(controls = controlsOf()) {
    const root = await show(saros(), controls);
    await open(root, 'Water');
    return { root, input: slider(root), controls };
  }

  const bubble = (root: ParentNode) => root.querySelector('.setting-bubble')?.textContent ?? null;
  const rowValue = (root: ParentNode) => rowButton(root, 'Water').querySelector('.setting-value')!.textContent;
  const held = (root: ParentNode) => root.querySelector('.setting-slider')!.classList.contains('held');

  it('while pressed, a bubble over the thumb and the row show the step it stands on', async () => {
    const { root, input, controls } = await water();
    expect([bubble(root), held(root), rowValue(root)]).toEqual([null, false, 'Low, 5']);
    await fire(input, 'pointerdown');
    expect([bubble(root), held(root), rowValue(root)]).toEqual(['Low, 5', true, 'Low, 5']);
    await move(input, 14);
    expect([bubble(root), rowValue(root), input.getAttribute('aria-valuetext')]).toEqual(['Medium, 15', 'Medium, 15', 'Medium, 15']);
    await fire(input, 'pointerup');
    expect([bubble(root), held(root)]).toEqual([null, false]);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '235');
    // Sent: the row keeps the step until the robot's value comes.
    expect(rowValue(root)).toBe('Medium, 15');
    await again(withRow(saros(), 'water', { current: 235 }), controls);
    expect(rowValue(root)).toBe('Medium, 15');
  });

  it('the row shows the robot\x27s value again after a cancelled press or a push', async () => {
    const controls = controlsOf();
    const { root, input } = await water(controls);
    await fire(input, 'pointerdown');
    await move(input, 14);
    await fire(input, 'pointercancel');
    expect([bubble(root), held(root), rowValue(root)]).toEqual([null, false, 'Low, 5']);
    // A push in the middle of a drag: the rest of it moves the thumb, the row keeps the robot's value once it ends.
    await fire(input, 'pointerdown');
    await move(input, 14);
    await again(withRow(saros(), 'water', { current: 245 }), controls);
    expect([bubble(root), rowValue(root)]).toEqual([null, 'High, 25']);
    await move(input, 20);
    expect(rowValue(root)).toBe('Fairly high, 21');
    // Let go away from it: the browser sends it no pointerup, only the change.
    await act(() => void window.dispatchEvent(released(1)));
    await fire(input, 'change');
    expect(rowValue(root)).toBe('High, 25');
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('a release away from the slider ends the bubble; keys move the row\x27s value without one', async () => {
    const { root, input } = await water();
    await fire(input, 'pointerdown');
    expect(bubble(root)).not.toBeNull();
    await act(() => void window.dispatchEvent(released(1)));
    expect(bubble(root)).toBeNull();
    await key(input, 'ArrowRight');
    await move(input, 5);
    expect([bubble(root), rowValue(root)]).toEqual([null, 'Low, 6']);
  });

  it('a value that is none of the steps draws no thumb or fill, and no bubble until it is moved', async () => {
    const controls = controlsOf();
    for (const current of [null, 201]) {
      const root = await show(withRow(saros(), 'water', { current }), controls);
      await open(root, 'Water');
      const box = root.querySelector<HTMLElement>('.setting-slider')!;
      expect([box.classList.contains('unset'), box.style.getPropertyValue('--fill')]).toEqual([true, '0']);
      await fire(slider(root), 'pointerdown');
      expect(bubble(root)).toBeNull();
      await fire(slider(root), 'pointercancel');
      document.body.replaceChildren();
    }
    const root = await show(withRow(saros(), 'water', { current: 201 }), controls);
    await open(root, 'Water');
    const input = slider(root);
    await fire(input, 'pointerdown');
    await move(input, 14);
    expect([root.querySelector('.setting-slider')!.classList.contains('unset'), bubble(root)]).toEqual([false, 'Medium, 15']);
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '235');
    // While that call is pending the thumb stays where it was let go.
    await again(withRow(saros(), 'water', { current: 201 }), { ...controls, settingsBlocked: () => true, pendingSettings: new Map([['cleaning.water', { option: '235', sending: true }]]) });
    expect([slider(root).value, root.querySelector('.setting-slider')!.classList.contains('unset')]).toEqual(['14', false]);
    // It went without a change of the robot's value: nothing to show again.
    await again(withRow(saros(), 'water', { current: 201 }), controls);
    expect(root.querySelector('.setting-slider')!.classList.contains('unset')).toBe(true);
  });

  it('while its call is pending the thumb stays on the step sent, not on the robot\x27s old one', async () => {
    const controls = controlsOf();
    const { root, input } = await water(controls);
    await fire(input, 'pointerdown');
    await move(input, 24);
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '245');
    await again(saros(), { ...controls, settingsBlocked: () => true, pendingSettings: new Map([['cleaning.water', { option: '245', sending: true }]]) });
    expect([slider(root).value, slider(root).getAttribute('aria-valuetext')]).toEqual(['24', 'High, 25']);
    // It failed: the robot's step again, and another call pending later keeps it there.
    await again(saros(), controls);
    expect(slider(root).value).toBe('4');
    await again(saros(), { ...controls, settingsBlocked: () => true });
    expect([slider(root).value, slider(root).getAttribute('aria-valuetext')]).toEqual(['4', 'Low, 5']);
  });

  it('takes a new step while the one before is on its way, and the robot showing that one ends no drag', async () => {
    const controls = controlsOf();
    const { root, input } = await water(controls);
    const out = (option: string) => ({ ...controls, pendingSettings: new Map([['cleaning.water', { option, sending: true }]]) });
    await fire(input, 'pointerdown');
    await move(input, 24);
    await fire(input, 'pointerup');
    await again(saros(), out('245'));
    expect(slider(root).getAttribute('aria-disabled')).toBeNull();
    await fire(input, 'pointerdown');
    await move(input, 19);
    expect(rowValue(root)).toBe('Fairly high, 20');
    // The robot shows the first step in the middle of the drag, then its change is over.
    await again(withRow(saros(), 'water', { current: 245 }), out('245'));
    await again(withRow(saros(), 'water', { current: 245 }), controls);
    expect([slider(root).value, held(root)]).toEqual(['19', true]);
    await fire(input, 'pointerup');
    expect(vi.mocked(controls.choose).mock.calls).toEqual([['water', '245'], ['water', '240']]);
    await again(withRow(saros(), 'water', { current: 245 }), out('240'));
    expect(slider(root).value).toBe('19');
    // Refused: the robot's own again.
    await again(withRow(saros(), 'water', { current: 245 }), controls);
    expect(slider(root).value).toBe('24');
    // Nothing of ours is out any more: a push of a step sent long ago ends a drag as any other.
    await fire(input, 'pointerdown');
    await move(input, 9);
    await again(withRow(saros(), 'water', { current: 240 }), controls);
    expect([slider(root).value, held(root)]).toEqual(['19', false]);
  });

  it('a step that the controls turned down is not kept when another call is pending', async () => {
    // `choose` sends nothing (as when the rows changed meanwhile): no call of the water is pending.
    const controls = controlsOf();
    const { root, input } = await water(controls);
    await fire(input, 'pointerdown');
    await move(input, 24);
    await fire(input, 'pointerup');
    await again(saros(), { ...controls, settingsBlocked: () => true, pendingSettings: new Map([['cleaning.fan', { option: '102', sending: true }]]) });
    expect([slider(root).value, slider(root).getAttribute('aria-valuetext')]).toEqual(['4', 'Low, 5']);
  });

  it('the step sent stands until its change ends, whatever value the robot shows meanwhile', async () => {
    const controls = controlsOf();
    const { root, input } = await water(controls);
    await fire(input, 'pointerdown');
    await move(input, 24);
    await fire(input, 'pointerup');
    const waiting = { ...controls, settingsBlocked: () => true, pendingSettings: new Map([['cleaning.water', { option: '245', sending: true }]]) };
    await again(saros(), waiting);
    expect(slider(root).value).toBe('24');
    await again(withRow(saros(), 'water', { current: 235 }), waiting);
    expect(slider(root).value).toBe('24');
    await again(withRow(saros(), 'water', { current: 235 }), controls);
    expect(slider(root).value).toBe('14');
  });

  it('dragged away and back to the step on its way, it shows the vacuum\x27s step once that failed', async () => {
    const controls = controlsOf();
    const waiting = { ...controls, pendingSettings: new Map([['cleaning.water', { option: '245', sending: true }]]) };
    const { root, input } = await water(controls);
    const drag = async (...steps: number[]) => {
      await fire(input, 'pointerdown');
      for (const step of steps) {
        await move(input, step);
      }
    };
    await drag(24);
    await fire(input, 'pointerup');
    await again(saros(), waiting);
    await drag(20, 24);
    await fire(input, 'pointerup');
    await again(saros(), controls);
    expect(slider(root).value).toBe('4');
    // A press that is on then keeps its step, and so do keys that wait to be sent.
    await again(saros(), waiting);
    await drag(20);
    await again(saros(), controls);
    expect(slider(root).value).toBe('20');
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenLastCalledWith('water', '241');
    await again(saros(), waiting);
    await key(input, 'ArrowRight');
    await move(input, 21);
    await again(saros(), controls);
    expect(slider(root).value).toBe('21');
    await wait(KEY_WAIT_MS);
    expect(controls.choose).toHaveBeenLastCalledWith('water', '242');
  });

  it('keys after a press that a push ended send the step they moved to', async () => {
    const controls = controlsOf();
    const { root, input } = await water(controls);
    await fire(input, 'pointerdown');
    await move(input, 14);
    await again(withRow(saros(), 'water', { current: 245 }), controls);
    await fire(input, 'pointerup');
    // As Chrome does: each arrow key moves it one step from where it is drawn, with an input and a change.
    for (let index = 0; index < 2; index += 1) {
      await key(input, 'ArrowRight');
      await move(slider(root), Number(slider(root).value) + 1);
      await fire(slider(root), 'change');
    }
    await wait(KEY_WAIT_MS);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '247');
  });

  it('the release of another finger elsewhere leaves the bubble of the one on the slider', async () => {
    const { root, input } = await water();
    await fire(input, 'pointerdown', { pointerId: 7 });
    await act(() => void window.dispatchEvent(released(8)));
    expect([bubble(root), held(root)]).toEqual(['Low, 5', true]);
    await act(() => void window.dispatchEvent(released(7)));
    expect([bubble(root), held(root)]).toEqual([null, false]);
  });

  it('a second finger on the slider leaves the press of the first alone', async () => {
    const { root, input, controls } = await water();
    await fire(input, 'pointerdown', { pointerId: 7 });
    await move(input, 14);
    await fire(input, 'pointerdown', { pointerId: 8, isPrimary: false });
    await fire(input, 'pointerup', { pointerId: 8, isPrimary: false });
    await fire(input, 'pointercancel', { pointerId: 8, isPrimary: false });
    expect([bubble(root), held(root)]).toEqual(['Medium, 15', true]);
    expect(controls.choose).not.toHaveBeenCalled();
    await fire(input, 'pointerup', { pointerId: 7 });
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '235');
  });

  it('no bubble while a call is pending, nor for another button than the main one', async () => {
    const open_ = await water();
    // Another setting was sent meanwhile: the rows wait.
    await again(saros(), { ...open_.controls, settingsBlocked: () => true });
    await fire(slider(open_.root), 'pointerdown');
    expect([bubble(open_.root), held(open_.root)]).toEqual([null, false]);
    document.body.replaceChildren();
    const { root, input } = await water();
    await fire(input, 'pointerdown', { button: 2 });
    expect(bubble(root)).toBeNull();
  });

  it('draws the steps with the marks of the app', async () => {
    const { root, input } = await water();
    expect([input.min, input.max, input.value]).toEqual(['0', '29', '4']);
    expect(input.getAttribute('aria-valuetext')).toBe('Low, 5');
    expect(input.getAttribute('aria-label')).toBe('Water');
    expect(texts(root, '.setting-marks span')).toEqual(['5', '15', '25']);
  });

  it('the water slider sends on pointer release once', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await move(input, 8);
    await move(input, 10);
    expect(controls.choose).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-valuetext')).toBe('Fairly low, 11');
    await fire(input, 'change');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '231');
    // The row stays open: the slider is moved, not tapped.
    expect(slider(target)).not.toBeNull();
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).toHaveBeenCalledTimes(1);
  });

  it('a pointer ends the keys\x27 wait: nothing keyed is sent in the middle of a drag', async () => {
    const { input, controls } = await water();
    await key(input, 'ArrowRight');
    await move(input, 5);
    await fire(input, 'pointerdown');
    await move(input, 8);
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).not.toHaveBeenCalled();
    await fire(input, 'change');
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '229');
    // A drag back to a value the keys sent before is sent again on release.
    await key(input, 'ArrowLeft');
    await move(input, 7);
    await key(input, 'Enter');
    await fire(input, 'pointerdown');
    await fire(input, 'change');
    expect(vi.mocked(controls.choose).mock.calls).toEqual([
      ['water', '229'],
      ['water', '228'],
      ['water', '228'],
    ]);
  });

  it('keyboard steps send after a second, at once on Enter or blur', async () => {
    const { input, controls } = await water();
    for (const to of [5, 6, 7]) {
      await key(input, 'ArrowRight');
      await move(input, to);
      // Native range inputs also fire change on each key: not a send.
      await fire(input, 'change');
    }
    await wait(KEY_WAIT_MS - 1);
    expect(controls.choose).not.toHaveBeenCalled();
    await wait(1);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '228');
    await key(input, 'ArrowLeft');
    await move(input, 6);
    await key(input, 'Enter');
    expect(controls.choose).toHaveBeenLastCalledWith('water', '227');
    await key(input, 'ArrowLeft');
    await move(input, 5);
    await fire(input, 'blur');
    expect(controls.choose).toHaveBeenLastCalledWith('water', '226');
    expect(controls.choose).toHaveBeenCalledTimes(3);
  });

  it('Enter then blur sends once', async () => {
    const { input, controls } = await water();
    await key(input, 'ArrowRight');
    await move(input, 5);
    await key(input, 'Enter');
    await fire(input, 'blur');
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '226');
    // A value sent by the wait, or by a release, is not sent again by Enter.
    await key(input, 'ArrowRight');
    await move(input, 6);
    await wait(KEY_WAIT_MS);
    await key(input, 'Enter');
    await fire(input, 'pointerdown');
    await move(input, 8);
    await fire(input, 'change');
    await key(input, 'Enter');
    expect(vi.mocked(controls.choose).mock.calls).toEqual([
      ['water', '226'],
      ['water', '227'],
      ['water', '229'],
    ]);
  });

  it('a blur without a key that waits sends nothing', async () => {
    const { input, controls } = await water();
    await fire(input, 'blur');
    await key(input, 'Enter');
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('nothing is sent after unmount while keys wait', async () => {
    const { input, controls } = await water();
    await key(input, 'ArrowRight');
    await move(input, 5);
    await act(() => render(null, target));
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('a push or another pending call clears the keys\x27 wait', async () => {
    const { input, controls } = await water();
    await key(input, 'ArrowRight');
    await move(input, 5);
    // A push of another water value: the slider takes it.
    await again(withRow(saros(), 'water', { current: 230 }), controls);
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).not.toHaveBeenCalled();
    expect(slider(target).value).toBe('9');
    await key(slider(target), 'ArrowRight');
    await move(slider(target), 10);
    await again(withRow(saros(), 'water', { current: 230 }), { ...controls, settingsBlocked: () => true, busy: true });
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('the slider takes no change while the settings are blocked', async () => {
    const controls = controlsOf('docked', undefined, {
      settingsBlocked: () => true,
      busy: true,
    });
    const root = await show(saros(), controlsOf());
    await open(root, 'Water');
    await again(saros(), controls);
    const input = slider(root);
    expect(input.getAttribute('aria-disabled')).toBe('true');
    await fire(input, 'pointerdown');
    await move(input, 20);
    await fire(input, 'change');
    await key(input, 'Enter');
    expect(input.value).toBe('4');
    // Keys while it waits start no send either.
    await key(input, 'ArrowRight');
    await move(input, 5);
    await wait(KEY_WAIT_MS * 2);
    expect(input.getAttribute('aria-valuetext')).toBe('Low, 5');
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('an old value outside the slider puts the thumb at its first step, named', async () => {
    const root = await show(withRow(saros(), 'water', { current: 201 }));
    await open(root, 'Water');
    expect(slider(root).value).toBe('0');
    expect(slider(root).getAttribute('aria-valuetext')).toBe('Mild');
  });

  it('with an old value outside the slider a click on the first step sends it', async () => {
    const old = withRow(saros(), 'water', { current: 201 });
    const controls = controlsOf();
    const root = await show(old, controls);
    await open(root, 'Water');
    // A click on the first step, where the thumb stands: no change comes, the release sends it.
    await fire(slider(root), 'pointerdown');
    await fire(slider(root), 'pointerup');
    expect(vi.mocked(controls.choose).mock.calls).toEqual([['water', '221']]);
    // A drag released elsewhere: the release sends that step, the change after it nothing more.
    const other = controlsOf();
    const again_ = await show(old, other);
    await open(again_, 'Water');
    const input = slider(again_);
    await fire(input, 'pointerdown');
    await move(input, 3);
    await fire(input, 'pointerup');
    expect(vi.mocked(other.choose).mock.calls).toEqual([['water', '224']]);
    await fire(input, 'change');
    expect(vi.mocked(other.choose).mock.calls).toEqual([['water', '224']]);
  });

  it('a press that moves nothing sends the step the keys left, once', async () => {
    const { input, controls } = await water();
    await key(input, 'ArrowRight');
    await move(input, 5);
    // A click on the thumb where the keys left it: Chromium fires no change.
    await fire(input, 'pointerdown');
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '226');
    await fire(input, 'change');
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).toHaveBeenCalledTimes(1);
  });

  it('a release sends nothing on the robot\x27s own step, after keys during the press, or while pending', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await fire(input, 'pointerup');
    expect(controls.choose).not.toHaveBeenCalled();
    // Keys during the press: the keys' wait sends, not the release.
    await fire(input, 'pointerdown');
    await key(input, 'ArrowRight');
    await move(input, 5);
    await fire(input, 'pointerup');
    expect(controls.choose).not.toHaveBeenCalled();
    await wait(KEY_WAIT_MS);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '226');
    // An old value while a call is pending: nothing.
    const old = withRow(saros(), 'water', { current: 201 });
    const pending = controlsOf('docked', undefined, { settingsBlocked: () => true, busy: true });
    const shown = await show(old, controlsOf());
    await open(shown, 'Water');
    await again(old, pending);
    await fire(slider(shown), 'pointerdown');
    await fire(slider(shown), 'pointerup');
    expect(pending.choose).not.toHaveBeenCalled();
  });

  it('only a release of a press that began on the slider sends', async () => {
    const old = withRow(saros(), 'water', { current: 201 });
    const controls = controlsOf();
    const root = await show(old, controls);
    await open(root, 'Water');
    const input = slider(root);
    // A release whose press began elsewhere.
    await fire(input, 'pointerup');
    expect(controls.choose).not.toHaveBeenCalled();
    // A release ends its press: a step moved after it (an assistive technology
    // moves it with no key) is not sent by a second, stray release.
    const other = controlsOf();
    const second = await show(old, other);
    await open(second, 'Water');
    await fire(slider(second), 'pointerdown');
    await fire(slider(second), 'pointerup');
    expect(vi.mocked(other.choose).mock.calls).toEqual([['water', '221']]);
    await move(slider(second), 6);
    await fire(slider(second), 'pointerup');
    expect(vi.mocked(other.choose).mock.calls).toEqual([['water', '221']]);
    target = root;
    // A press the browser cancelled: what it moved is dropped, and a stray release sends nothing.
    await fire(input, 'pointerdown');
    await move(input, 3);
    await fire(input, 'pointercancel');
    expect(input.getAttribute('aria-valuetext')).toBe('Mild');
    await fire(input, 'pointerup');
    expect(controls.choose).not.toHaveBeenCalled();
    // A press that began while a call was pending, moved and let go after it settled.
    const pending = controlsOf('docked', undefined, { settingsBlocked: () => true, busy: true });
    await again(old, pending);
    await fire(input, 'pointerdown');
    await again(old, controls);
    await move(input, 4);
    await fire(input, 'pointerup');
    await fire(input, 'change');
    expect(controls.choose).not.toHaveBeenCalled();
    expect(pending.choose).not.toHaveBeenCalled();
  });

  it('a push from one old level to another in the middle of a drag ends it too', async () => {
    const controls = controlsOf();
    const root = await show(withRow(saros(), 'water', { current: 201 }), controls);
    await open(root, 'Water');
    await fire(slider(root), 'pointerdown');
    await move(slider(root), 3);
    // 201 and 202 are both outside the steps: nothing is pressed before or after.
    await again(withRow(saros(), 'water', { current: 202 }), controls);
    await fire(slider(root), 'pointerup');
    await fire(slider(root), 'change');
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('Enter during a press sends nothing: the release decides', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await move(input, 6);
    await key(input, 'Enter');
    expect(controls.choose).not.toHaveBeenCalled();
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '227');
  });

  it('a cancelled press sends nothing by the change that may follow', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await move(input, 3);
    await fire(input, 'pointercancel');
    await fire(input, 'change');
    expect(controls.choose).not.toHaveBeenCalled();
  });

  it('a push in the middle of a drag ends it: the rest of the drag sends nothing', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await move(input, 8);
    // The vacuum's value changes while the pointer is down.
    await again(withRow(saros(), 'water', { current: 230 }), controls);
    await move(slider(target), 12);
    await fire(slider(target), 'pointerup');
    await fire(slider(target), 'change');
    expect(controls.choose).not.toHaveBeenCalled();
    // The next press sends again.
    await fire(slider(target), 'pointerdown');
    await move(slider(target), 14);
    await fire(slider(target), 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '235');
  });

  it('a press of another button than the main one sends nothing and leaves the keys working', async () => {
    const old = withRow(saros(), 'water', { current: 201 });
    const controls = controlsOf();
    const root = await show(old, controls);
    await open(root, 'Water');
    const input = slider(root);
    // A right click: the menu opens, and the release may come or not.
    await fire(input, 'pointerdown', { button: 2 });
    await fire(input, 'contextmenu');
    await fire(input, 'pointerup', { button: 2 });
    expect(controls.choose).not.toHaveBeenCalled();
    // Another pointer than the main one, never released.
    await fire(input, 'pointerdown', { isPrimary: false });
    await key(input, 'ArrowRight');
    await move(input, 1);
    await wait(KEY_WAIT_MS);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '222');
  });

  it('keys during a press then a drag send nothing until the release, then after the wait', async () => {
    const { input, controls } = await water();
    await fire(input, 'pointerdown');
    await key(input, 'ArrowRight');
    await move(input, 5);
    await move(input, 7);
    await wait(KEY_WAIT_MS * 2);
    expect(controls.choose).not.toHaveBeenCalled();
    await fire(input, 'pointerup');
    await wait(KEY_WAIT_MS);
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '228');
  });

  it('with no water reported a click sends nothing, a drag sends its step', async () => {
    const controls = controlsOf();
    const root = await show(withRow(saros(), 'water', { current: null }), controls);
    await open(root, 'Water');
    const input = slider(root);
    expect(input.getAttribute('aria-valuetext')).toBe('–');
    await fire(input, 'pointerdown');
    await fire(input, 'pointerup');
    expect(controls.choose).not.toHaveBeenCalled();
    await fire(input, 'pointerdown');
    await move(input, 2);
    await fire(input, 'pointerup');
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('water', '223');
  });
});
