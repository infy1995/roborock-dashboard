import { render } from 'preact';
import { act } from 'preact/test-utils';
import { controlState, type Controls, type LiveState } from '../data/controls';
import type { CleaningPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { ControlsSection } from './controls';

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
    notice: null,
    press: vi.fn(),
    pendingSetting: null,
    settingsDisabled: state === 'error',
    choose: vi.fn(),
    ...more,
  };
}

let root: HTMLElement;
const section = (
  cleaning: CleaningPayload,
  controls: Controls,
  more: { onShown?: (shown: boolean) => void; onAskMode?: () => void } = {},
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

/** An observer that reports the rows as not on screen, as a phone's `display: none` does. */
class Hidden {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe() {
    this.callback([{ isIntersecting: false } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  disconnect() {}
}

describe('the settings sheet', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('the line opens the sheet, the sheet shows each group of the mode', async () => {
    await show();
    expect(texts(line(), '.settings-line-text > span')).toEqual(['Settings', 'Vac & Mop, suction: max, water: 5, ×1']);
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
    // The chip's group says what is pending; the others wait.
    await again(saros(), { ...controls, pendingSetting: { key: 'fan', option: '101' }, settingsDisabled: true, busy: true });
    expect(texts(sheet(), '.setting-group-label')[1]).toBe('Suction: Quiet');
    expect(chip('Quiet').getAttribute('aria-busy')).toBe('true');
    expect(chip('Standard').closest('.setting-group')!.classList.contains('off')).toBe(true);
  });

  it('the water label follows the slider while it is moved', async () => {
    await show();
    await openSheet();
    const slider = sheet().querySelector<HTMLInputElement>('.setting-slider input')!;
    await act(() => {
      slider.value = '9';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(texts(sheet(), '.setting-group-label')[2]).toBe('Water: Gentle, 10');
  });

  it('the notice of a setting stands at the top of the open sheet and not in the closed one', async () => {
    const controls = controlsOf('docked', { state: null, active: false }, { notice: 'The vacuum is busy, try again.' });
    await show(saros(), controls);
    expect(sheet().textContent).toBe('');
    await openSheet();
    const notice = sheet().querySelector('.sheet-notice')!;
    expect(notice.textContent).toBe('The vacuum is busy, try again.');
    expect(notice.querySelector('[role="status"]')).not.toBeNull();
    // After the head, before the first group.
    expect(sheet().querySelector('.sheet-head')!.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(notice.compareDocumentPosition(sheet().querySelector('.sheet-setting')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await again(saros(), { ...controls, notice: null });
    expect(sheet().querySelector('.sheet-notice')).toBeNull();
    await close();
    await later();
    expect(sheet().textContent).toBe('');
  });

  it('Clean is in the sheet only while docked or idle, and closes it', async () => {
    const controls = controlsOf('docked');
    await show(saros(), controls);
    await openSheet();
    const clean = sheet().querySelector<HTMLButtonElement>('.sheet-clean')!;
    expect(clean.textContent).toBe('Clean: whole home');
    // After the last group.
    expect(sheet().querySelector('.sheet-setting:last-of-type')!.compareDocumentPosition(clean)).toBe(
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
    expect(texts(line(), '.settings-line-text > span')[0]).toBe('Settings');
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
    const controls = controlsOf('docked', { state: null, active: false }, { settingsDisabled: true });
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

  it('a tap on the line with the mode not read yet asks it once', async () => {
    const ask = vi.fn();
    await show(saros({ mode: null }), controlsOf(), { onAskMode: ask });
    await openSheet();
    expect(ask).toHaveBeenCalledOnce();
    expect(sheet().open).toBe(true);
    expect(texts(sheet(), '.setting-line')).toEqual(["The vacuum hasn't told the mode yet."]);
    await close();
    await later();
    await again(saros(), controlsOf(), { onAskMode: ask });
    await openSheet();
    expect(ask).toHaveBeenCalledOnce();
  });

  it('Esc closes the sheet and the line stays', async () => {
    await show();
    await openSheet();
    sheet().close();
    await later();
    expect(sheet().querySelector('.sheet')).toBeNull();
    expect(line().isConnected).toBe(true);
  });
});
