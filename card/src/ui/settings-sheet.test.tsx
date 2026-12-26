import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { controlNote, controlState, type Controls, type LiveState } from '../data/controls';
import type { CleaningPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { ControlsSection } from './controls';
import type { Form } from './form';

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

let root: HTMLElement;
const section = (
  cleaning: CleaningPayload,
  controls: Controls,
  more: { onShown?: (shown: boolean) => void; onAskMode?: () => void; form?: Form; editor?: () => ComponentChildren; vacuumFirst?: number | null } = {},
) => <ControlsSection controls={controls} clean="Clean: whole home" cleaning={cleaning} t={t} {...more} />;
const show = async (cleaning = saros(), controls = controlsOf(), more = {}) => {
  root = await mount(section(cleaning, controls, more));
  return root;
};
const again = (cleaning: CleaningPayload, controls: Controls, more = {}) =>
  act(() => render(section(cleaning, controls, more), root));
const line = () => root.querySelector<HTMLElement>('.settings-line')!;
const sheet = () => root.querySelector<HTMLDialogElement>('dialog.settings-sheet')!;
const openSheet = () => act(() => line().click());
const chip = (text: string) =>
  [...sheet().querySelectorAll<HTMLButtonElement>('.setting-option')].find((one) => one.textContent === text)!;
/** The browser tells a close as a task later. */
const later = () => act(() => new Promise<void>((done) => setTimeout(done)));
const close = () => act(() => sheet().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());

/** An observer that reports the rows as not on screen, as a phone's `display: none` does, and the rest as drawn. */
class Hidden {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe() {
    const entry = { isIntersecting: false, boundingClientRect: { width: 10, height: 10 } };
    this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  disconnect() {}
}

describe('the settings sheet', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    // It listens on the page, which the tests share.
    act(() => render(null, root));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('closes the sheet for the editor of the order, and it does not come back after it', async () => {
    const onShown = vi.fn();
    const editor = () => <p class="editor" />;
    await show(saros(), controlsOf(), { form: 'narrow', onShown });
    await openSheet();
    expect(sheet().open).toBe(true);
    await again(saros(), controlsOf(), { form: 'narrow', onShown, editor });
    expect(onShown).toHaveBeenLastCalledWith(false);
    await again(saros(), controlsOf(), { form: 'narrow', onShown });
    expect([sheet().open, sheet().querySelector('.sheet')]).toEqual([false, null]);
  });

  it('a double tap on Cancel of the order does not press Clean, which takes its place', async () => {
    const controls = controlsOf();
    const cancel = vi.fn();
    const tap = (element: Element) =>
      act(() => {
        element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
    await show(saros(), controls, { form: 'narrow', editor: () => <section class="section"><button onClick={cancel}>Cancel</button></section> });
    await tap(root.querySelector('button')!);
    expect(cancel).toHaveBeenCalledOnce();
    await again(saros(), controls, { form: 'narrow' });
    await tap(root.querySelector('.control-clean')!);
    expect(controls.press).not.toHaveBeenCalled();
    // As the screen reader presses it.
    await act(() => root.querySelector<HTMLElement>('.control-clean')!.click());
    expect(controls.press).toHaveBeenCalledOnce();
  });

  it('the line opens the sheet, the sheet shows each group of the mode', async () => {
    await show();
    expect(texts(line(), '.settings-line-text > span')).toEqual(['How to clean', 'Vac & Mop, suction: max, water: 5, ×1']);
    expect(sheet().open).toBe(false);
    expect(sheet().querySelector('.sheet')).toBeNull();
    await openSheet();
    expect(sheet().open).toBe(true);
    expect(sheet().getAttribute('aria-labelledby')).toBe(sheet().querySelector('h2')!.id);
    expect(sheet().querySelector('h2')!.textContent).toBe('How to clean');
    expect(texts(sheet(), '.setting-group-label')).toEqual(['Mode', 'Suction: Max', 'Water: Low, 5', 'Passes', 'Route']);
    expect(chip('Vac & Mop').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Max').getAttribute('aria-pressed')).toBe('true');
    expect(sheet().querySelector('.setting-slider input')).not.toBeNull();
    // The focus starts on Close.
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Close');
  });

  it('says over the settings that vacuuming is worth it first, as the section does over Clean', async () => {
    const mop = saros({ mode: 'mop' });
    await show(mop, controlsOf(), { vacuumFirst: 4 });
    await openSheet();
    const line = sheet().querySelector('.control-advice')!;
    expect(line.outerHTML).toBe(root.querySelector('.part-controls > .control-advice')!.outerHTML);
    expect([line.previousElementSibling!.className, line.nextElementSibling!.className]).toEqual(['sheet-top', 'sheet-setting']);
    await again(mop, controlsOf(), { vacuumFirst: null });
    expect(sheet().querySelector('.control-advice')).toBeNull();
  });

  it('the sheet shows the groups the mode offers and the line under Mode', async () => {
    await show(saros({ mode: 'smart_mode', settings: [] }));
    await openSheet();
    expect(texts(sheet(), '.setting-group-label')).toEqual(['Mode']);
    expect(texts(sheet(), '.setting-line')).toEqual(['SmartPlan sets suction, water, passes and route itself.']);
  });

  it('a choice in the sheet sends once and keeps the sheet open', async () => {
    const controls = controlsOf();
    await show(saros(), controls);
    await openSheet();
    chip('Quiet').focus();
    await act(() => chip('Quiet').click());
    expect(controls.choose).toHaveBeenCalledExactlyOnceWith('fan', '101');
    expect(sheet().open).toBe(true);
    expect(sheet().querySelector('.sheet')).not.toBeNull();
    // The chip's group says what is pending; the others can still be changed.
    await again(saros(), { ...controls, pendingSettings: new Map([['cleaning.fan', { option: '101', sending: true }]]), busy: true });
    expect(texts(sheet(), '.setting-group-label')[1]).toBe('Suction: Quiet');
    expect(chip('Quiet').getAttribute('aria-busy')).toBe('true');
    expect(sheet().querySelectorAll('.setting-group.off')).toHaveLength(0);
    await act(() => chip('Fast').click());
    expect(controls.choose).toHaveBeenLastCalledWith('route', '304');
    // The one that waits for its turn has the ring dimmed.
    await again(saros(), {
      ...controls,
      pendingSettings: new Map([['cleaning.fan', { option: '101', sending: true }], ['cleaning.route', { option: '304', sending: false }]]),
    });
    expect([chip('Quiet'), chip('Fast')].map((one) => one.querySelector('.control-spinner')!.classList.contains('waiting'))).toEqual([false, true]);
  });

  it('the water label follows the slider while it is moved', async () => {
    await show();
    await openSheet();
    const slider = sheet().querySelector<HTMLInputElement>('.setting-slider input')!;
    await act(() => {
      slider.value = '9';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(texts(sheet(), '.setting-group-label')[2]).toBe('Water: Fairly low, 10');
  });

  it('the notice of a setting stands at the top of the open sheet and not in the closed one', async () => {
    const controls = controlsOf('docked', { state: null, active: false }, { notices: ['The vacuum is busy. Try again in a moment.'] });
    await show(saros(), controls);
    expect(sheet().textContent).toBe('');
    await openSheet();
    const notice = sheet().querySelector('.sheet-notice')!;
    expect(notice.textContent).toBe('The vacuum is busy. Try again in a moment.');
    expect(notice.querySelectorAll('li[role="status"]')).toHaveLength(1);
    // After the head, before the first group.
    expect(sheet().querySelector('.sheet-head')!.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(notice.compareDocumentPosition(sheet().querySelector('.sheet-setting')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await again(saros(), { ...controls, notices: ['One', 'Two'] });
    expect([...sheet().querySelectorAll('.sheet-notice li')].map((row) => row.textContent)).toEqual(['One', 'Two']);
    await again(saros(), { ...controls, notices: [] });
    expect(sheet().querySelector('.sheet-notice')).toBeNull();
    await close();
    await later();
    expect(sheet().textContent).toBe('');
  });

  it('tells anew whether more lies below as its content grows, without a scroll', async () => {
    let grown = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe(element: Element) {
          if (element.classList.contains('sheet')) grown = this.callback;
        }
        unobserve() {}
        disconnect = disconnect;
      },
    );
    await show();
    await openSheet();
    expect(sheet().hasAttribute('data-more')).toBe(false);
    Object.defineProperty(sheet(), 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(sheet(), 'clientHeight', { configurable: true, value: 600 });
    grown();
    expect(sheet().hasAttribute('data-more')).toBe(true);
    // A focus stops clear of the head and of Clean, as high as they are.
    Object.defineProperty(sheet().querySelector('.sheet-top')!, 'offsetHeight', { configurable: true, value: 236 });
    Object.defineProperty(sheet().querySelector('.sheet-foot')!, 'offsetHeight', { configurable: true, value: 110 });
    const heights = () => ['--sheet-top', '--sheet-foot'].map((name) => sheet().style.getPropertyValue(name));
    grown();
    expect(heights()).toEqual(['236px', '110px']);
    // While it cleans there is no Clean.
    await again(saros(), controlsOf('cleaning'));
    grown();
    expect(heights()).toEqual(['236px', '0px']);
    await close();
    await later();
    expect(disconnect).toHaveBeenCalled();
  });

  it('Clean is in the sheet only while docked or idle, and closes it', async () => {
    const controls = controlsOf('docked');
    await show(saros(), controls);
    await openSheet();
    const clean = sheet().querySelector<HTMLButtonElement>('.sheet-clean')!;
    expect(clean.textContent).toBe('Clean: whole home');
    // After the last group.
    expect([...sheet().querySelectorAll('.setting-group')].at(-1)!.compareDocumentPosition(clean)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await act(() => clean.click());
    expect(controls.press).toHaveBeenCalledExactlyOnceWith('clean');
    expect(sheet().open).toBe(false);
    await later();
    expect(sheet().textContent).toBe('');
    // Opened again.
    await openSheet();
    expect(sheet().open).toBe(true);
    // Pause stands where Clean was: no button at the bottom of the sheet.
    await again(saros(), controlsOf('cleaning', { state: 'cleaning', active: true }));
    expect(sheet().querySelector('.sheet-clean')).toBeNull();
    expect(sheet().querySelector('.setting-slider')).not.toBeNull();
  });

  it('a Clean that waits sends nothing and leaves the sheet open', async () => {
    const base = controlsOf('docked');
    const controls = { ...base, buttons: { ...base.buttons, main: { ...base.buttons.main!, disabled: true } } };
    await show(saros(), controls);
    await openSheet();
    const clean = sheet().querySelector<HTMLButtonElement>('.sheet-clean')!;
    expect(clean.getAttribute('aria-disabled')).toBe('true');
    await act(() => clean.click());
    expect(sheet().open).toBe(true);
    await again(saros(), { ...controls, pending: new Set(['clean' as const]) });
    expect(sheet().querySelector('.sheet-clean')!.getAttribute('aria-busy')).toBe('true');
  });

  it('a read-only line opens nothing', async () => {
    await show(saros({ editable: false }));
    expect(line().tagName).toBe('DIV');
    // No chevron: nothing to open.
    expect(line().querySelectorAll('svg')).toHaveLength(1);
    expect(texts(line(), '.settings-line-text > span')[0]).toBe('How to clean');
    await openSheet();
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('a sheet whose vacuum turns read-only closes', async () => {
    const controls = controlsOf();
    await show(saros(), controls);
    await openSheet();
    expect(sheet().open).toBe(true);
    await again(saros({ editable: false }), controls);
    expect(root.querySelector('dialog')).toBeNull();
    await again(saros(), controls);
    expect(sheet().open).toBe(false);
  });

  it('the line dims as the rows do', async () => {
    const controls = controlsOf('docked', { state: null, active: false }, { settingsBlocked: () => true });
    await show(saros(), controls);
    expect(line().classList.contains('dim')).toBe(true);
    expect(line().getAttribute('aria-disabled')).toBe('true');
    await openSheet();
    expect(sheet().open).toBe(false);
    // In an error the section stays, and so does the dimmed line.
    await again(saros(), controlsOf('error'));
    expect(line().classList.contains('dim')).toBe(true);
    expect(root.querySelector('.control-note')).not.toBeNull();
    await openSheet();
    expect(sheet().open).toBe(false);
  });

  it('has no Clean in an error: that one is the section\'s, beside its note', async () => {
    await show(saros(), controlsOf());
    await openSheet();
    expect(sheet().querySelector('.sheet-clean')).not.toBeNull();
    await again(saros(), controlsOf('error'));
    expect(sheet().open).toBe(true);
    expect(sheet().querySelector('.sheet-clean')).toBeNull();
    expect(root.querySelector('.control-clean')).not.toBeNull();
  });

  it('the open sheet counts as on screen for the read', async () => {
    vi.stubGlobal('IntersectionObserver', Hidden);
    const shown = vi.fn();
    await show(saros(), controlsOf(), { onShown: shown });
    // The rows are hidden on a phone: nothing is on screen.
    expect(shown).toHaveBeenLastCalledWith(false);
    await openSheet();
    expect(shown).toHaveBeenLastCalledWith(true);
    await close();
    await later();
    expect(shown).toHaveBeenLastCalledWith(false);
    await openSheet();
    expect(shown).toHaveBeenLastCalledWith(true);
    await act(() => render(null, root));
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it('the mode not read yet: the groups without options show a dash, not an empty strip', async () => {
    const unknown = saros({ mode: null });
    const waiting = { ...unknown, settings: unknown.settings.map((one) => (one.key === 'passes' ? { ...one, options: [] } : one)) };
    await show(waiting);
    await openSheet();
    expect(texts(sheet(), '.setting-line')).toEqual(["The vacuum hasn't told the mode yet."]);
    // Mode and the passes wait, dimmed; no strip of chips without a chip.
    expect([...sheet().querySelectorAll('.setting-options')].every((strip) => strip.children.length > 0)).toBe(true);
    expect(texts(sheet(), '.setting-empty')).toEqual(['–']);
    expect(sheet().querySelector('.setting-empty')!.closest('.setting-group')!.classList.contains('off')).toBe(true);
    expect(texts(sheet(), '.setting-group-label')).toContain('Passes');
    // The other groups work.
    expect(chip('Quiet').getAttribute('aria-disabled')).toBeNull();
  });

  it('a group without steps draws no slider', async () => {
    const empty = saros();
    await show({ ...empty, settings: empty.settings.map((one) => (one.key === 'water' ? { ...one, options: [] } : one)) });
    await openSheet();
    expect(sheet().querySelector('.setting-slider')).toBeNull();
    expect(texts(sheet(), '.setting-empty')).toEqual(['–']);
  });

  it('the groups are named for assistive technology by the setting alone, the board label is for the eye', async () => {
    await show();
    await openSheet();
    expect([...sheet().querySelectorAll('[role="group"]')].map((one) => one.getAttribute('aria-label'))).toEqual([
      'Mode',
      'Suction',
      'Passes',
      'Route',
    ]);
    const slider = sheet().querySelector('.setting-slider input')!;
    expect(slider.getAttribute('aria-label')).toBe('Water');
    expect(slider.getAttribute('aria-valuetext')).toBe('Low, 5');
  });

  it('a focused option that a push took away leaves the focus on Close, not on the page', async () => {
    await show();
    await openSheet();
    chip('Quiet').focus();
    expect(document.activeElement).toBe(chip('Quiet'));
    // The suction group goes (a mode without it): its focused option goes with it.
    await again(saros({ settings: saros().settings.filter((one) => one.key !== 'fan') }), controlsOf());
    expect(chip('Quiet')).toBeUndefined();
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Close');
    // A focus the user has elsewhere stays there.
    chip('Vac & Mop').focus();
    await again(saros({ settings: saros().settings.filter((one) => one.key !== 'passes') }), controlsOf());
    expect(document.activeElement).toBe(chip('Vac & Mop'));
  });

  it('a tap on the mode not read yet asks again, unless the settings wait', async () => {
    const ask = vi.fn();
    await show(saros({ mode: null }), controlsOf(), { onAskMode: ask });
    await openSheet();
    await act(() => sheet().querySelector<HTMLElement>('.setting-group-label')!.click());
    await act(() => sheet().querySelector<HTMLElement>('.setting-line')!.click());
    expect(ask).toHaveBeenCalledTimes(2);
    // Another group's tap asks nothing, and nor does a mode that is read.
    await act(() => sheet().querySelectorAll<HTMLElement>('.sheet-setting')[1].click());
    expect(ask).toHaveBeenCalledTimes(2);
    await again(saros({ mode: null }), controlsOf('docked', undefined, { settingsBlocked: () => true }), { onAskMode: ask });
    await act(() => sheet().querySelector<HTMLElement>('.setting-line')!.click());
    expect(ask).toHaveBeenCalledTimes(2);
    await again(saros(), controlsOf(), { onAskMode: ask });
    await act(() => sheet().querySelector<HTMLElement>('.sheet-setting')!.click());
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('the sheet closes when the card leaves the phone forms, and the focus goes to the Mode row', async () => {
    await show();
    await openSheet();
    expect(sheet().open).toBe(true);
    // The Settings line is not drawn any more (the stylesheet hides it on a wide card), wherever it stood.
    await again(saros(), controlsOf(), { form: 'medium' });
    await later();
    expect(sheet().querySelector('.sheet')).toBeNull();
    expect(sheet().open).toBe(false);
    expect((document.activeElement as HTMLElement).textContent).toContain('Mode');
    expect(document.activeElement!.classList.contains('setting-row')).toBe(true);
    // A phone again: the line opens it as before.
    await again(saros(), controlsOf(), { form: 'split' });
    await openSheet();
    expect(sheet().open).toBe(true);
  });

  it('a sheet that goes with its dialog still closing leaves no note for the next close', async () => {
    await show();
    await openSheet();
    await again(saros(), controlsOf(), { form: 'wide' });
    // Its close event has not come, and the vacuum turns read-only: the dialog is gone.
    await again(saros({ editable: false }), controlsOf(), { form: 'wide' });
    await later();
    await again(saros(), controlsOf());
    await openSheet();
    await close();
    await later();
    // An ordinary close: the focus is not moved to the Mode row.
    expect(document.activeElement!.classList.contains('setting-row')).toBe(false);
  });

  it('the line under Mode in the sheet dims as the row does', async () => {
    const controls = controlsOf();
    await show(saros({ mode: null }), controls);
    await openSheet();
    expect(sheet().querySelector('.setting-line')!.classList.contains('dim')).toBe(false);
    await again(saros({ mode: null }), { ...controls, settingsBlocked: () => true, busy: true });
    expect(sheet().querySelector('.setting-line')!.classList.contains('dim')).toBe(true);
  });

  it('a browser that closes the sheet (Esc) leaves no content and the line', async () => {
    await show();
    await openSheet();
    sheet().close();
    await later();
    expect(sheet().querySelector('.sheet')).toBeNull();
    expect(line().isConnected).toBe(true);
  });
});

describe('the Settings line on a phone', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('is the row of a Clean section of its own, after the section of the buttons', async () => {
    root = await mount(section(saros(), controlsOf()));
    const [buttons, own] = [...root.querySelectorAll<HTMLElement>('section.section')];
    expect(buttons.classList.contains('part-controls')).toBe(true);
    expect(own.classList.contains('part-settings')).toBe(true);
    expect(own.querySelector('.section-title')!.textContent).toBe('Clean');
    // The line is its row; the buttons and the rows stay in the first.
    expect(own.querySelector('.settings-line')).not.toBeNull();
    expect(buttons.querySelector('.settings-line')).toBeNull();
    expect(buttons.querySelector('.control-row')).not.toBeNull();
    expect(buttons.querySelector('.setting-rows')).not.toBeNull();
    expect(own.querySelector('.control-row, .setting-rows')).toBeNull();
  });

  it('stays after the note in an error, and is not there without settings', async () => {
    root = await mount(section(saros(), controlsOf('error')));
    const sections = [...root.querySelectorAll<HTMLElement>('section.section')];
    expect(sections.map((one) => one.classList.contains('part-settings'))).toEqual([false, true]);
    expect(sections[0].querySelector('.control-note')).not.toBeNull();
    await again(null as unknown as CleaningPayload, controlsOf());
    expect(root.querySelector('.part-settings')).toBeNull();
  });
});
