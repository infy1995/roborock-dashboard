import { render, type Ref } from 'preact';
import { act } from 'preact/test-utils';
import { controlNote, controlState, type ButtonKind, type Controls, type LiveState } from '../data/controls';
import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { ControlsSection } from './controls';
import type { LivePayload } from '../data/types';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';

const t = createTranslator('en');

function controlsOf(
  state: string,
  live: LiveState = { state: null, active: false },
  more: Partial<Controls> = {},
): Controls {
  return { buttons: controlState(state, live), station: [], pending: new Set(), busy: false, blocked: state === 'error', note: controlNote(state, live), notices: [], press: vi.fn(), pendingSetting: null, settingsDisabled: state === 'error', choose: vi.fn(), pendingPart: null, partSending: false, resetNotice: null, resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(), saveOrder: vi.fn(), savingOrder: false, tell: vi.fn(), routines: 'hidden', pendingRoutine: null, pressRoutine: vi.fn(), ...more };
}

const show = (controls: Controls, clean = 'Clean: whole home') =>
  mount(<ControlsSection controls={controls} clean={clean} t={t} />);
const labels = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.control')].map((node) => node.textContent);

describe('controls section', () => {
  it('draws Clean with what it cleans and To the dock, which is off at the dock', async () => {
    const root = await show(controlsOf('docked'), 'Clean: whole home, Attic');
    expect(labels(root)).toEqual(['Clean: whole home, Attic', 'To the dock']);
    const [main, dock] = root.querySelectorAll<HTMLButtonElement>('.control');
    expect(main.getAttribute('aria-disabled')).toBeNull();
    expect(dock.getAttribute('aria-disabled')).toBe('true');
    // To the dock is its icon alone on a phone: it has a name of its own.
    expect(dock.getAttribute('aria-label')).toBe('To the dock');
    expect(root.querySelector('.section-title')?.textContent).toBe('Clean');
  });

  it.each([
    ['cleaning', { state: 'cleaning', active: true }, ['Pause', 'End and go to the dock']],
    ['paused', { state: 'paused', active: true }, ['Resume', 'End and go to the dock']],
    ['returning', { state: 'returning_home', active: false }, ['Pause']],
    ['paused', { state: 'paused', active: false }, ['Resume']],
  ] as const)('draws %s %j as %j', async (state, live, expected) => {
    const root = await show(controlsOf(state, live));
    expect(labels(root)).toEqual(expected);
    expect(root.querySelector('.control-row')?.classList.contains('has-end')).toBe(expected.length === 2);
  });

  const note = (root: ParentNode) => root.querySelector('.control-note')?.textContent ?? null;
  const OPEN = { state: null, active: true, open: true };
  const RESUME = 'Resume continues this clean.';

  it.each([
    ['docked', OPEN, ['Resume', 'To the dock'], RESUME],
    ['docked', { ...OPEN, charging: true }, ['Resume', 'To the dock'], `${RESUME} The vacuum may also go on by itself once charged.`],
    ['docked', { ...OPEN, state: 'washing_the_mop' }, ['Resume', 'To the dock'], null],
    ['idle', OPEN, ['Resume', 'End and go to the dock'], null],
    ['docked', undefined, ['Clean: whole home', 'To the dock'], null],
    ['error', undefined, ['Clean: whole home'], 'Fix the problem first, then tap Clean.'],
    ['error', OPEN, ['Resume'], 'Fix the problem first, then tap Resume.'],
    ['error', { ...OPEN, returning: true }, ['To the dock'], 'Fix the problem first, then tap To the dock.'],
  ] as const)('%s with %j draws %j and the note %s under them', async (state, live, buttons, expected) => {
    const root = await show(controlsOf(state, live));
    expect(labels(root)).toEqual(buttons);
    expect(note(root)).toBe(expected);
    if (expected !== null) {
      expect(root.querySelector('.control-row + .control-note')).not.toBeNull();
    }
  });

  it('lets a lone To the dock keep its words on a phone', async () => {
    // `has-dock` makes it the round icon beside Clean (the stylesheet).
    const lone = await show(controlsOf('error', { ...OPEN, returning: true }));
    expect(lone.querySelector('.control-row')!.className).toBe('control-row');
    expect((await show(controlsOf('docked'))).querySelector('.control-row')!.className).toBe('control-row has-dock');
  });

  it('offers What to clean with Clean only, not with Resume', async () => {
    const rooms = {
      area: 'whole', grid: null, chosen: [], zones: [], frame: null, names: {},
      choose: vi.fn(), toggle: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
    } as const;
    const tabs = async (state: string, live?: LiveState) =>
      (await mount(<ControlsSection controls={controlsOf(state, live)} clean="Clean" t={t} rooms={rooms} form="wide" />))
        .querySelector('.clean-tabs');
    expect(await tabs('docked')).not.toBeNull();
    expect(await tabs('error')).not.toBeNull();
    for (const state of ['docked', 'idle', 'error']) {
      expect(await tabs(state, OPEN)).toBeNull();
    }
  });

  it('says only that the vacuum is offline, whatever settings are held, and nothing without a state', async () => {
    const { cleaning } = liveActive as unknown as LivePayload;
    const root = await mount(<ControlsSection controls={controlsOf('unavailable')} clean="Clean" cleaning={cleaning} t={t} />);
    expect(root.querySelectorAll('section')).toHaveLength(1);
    expect(note(root)).toBe('The vacuum is offline.');
    expect(root.querySelector('.control, .setting-rows, .settings-line, dialog')).toBeNull();
    expect((await show(controlsOf('unknown'))).querySelector('.controls')).toBeNull();
  });

  it('has its notes in Polish', async () => {
    const polish = createTranslator('pl');
    const root = await mount(<ControlsSection controls={controlsOf('error')} clean="Clean" t={polish} />);
    expect(note(root)).toBe('Najpierw usuń problem, potem stuknij Sprzątaj.');
  });

  it('presses the kind of the button that was tapped', async () => {
    const controls = controlsOf('cleaning', { state: 'cleaning', active: true });
    const root = await show(controls);
    const [pause, end] = root.querySelectorAll<HTMLButtonElement>('.control');
    pause.click();
    end.click();
    expect(vi.mocked(controls.press).mock.calls.map(([kind]) => kind)).toEqual<ButtonKind[]>(['pause', 'end']);
  });

  it('never disables a button natively, so that the one just pressed keeps the focus', async () => {
    const root = await show(controlsOf('docked'));
    expect(root.querySelector('.control[disabled]')).toBeNull();
  });

  it('marks the pending button busy with a ring in place of its icon', async () => {
    const controls = controlsOf('idle', undefined, { pending: new Set(['clean' as const]), busy: true });
    controls.buttons.main!.disabled = true;
    const root = await show(controls);
    const [main, dock] = root.querySelectorAll<HTMLButtonElement>('.control');
    expect(main.getAttribute('aria-busy')).toBe('true');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(main.querySelector('.control-spinner')).not.toBeNull();
    expect(dock.getAttribute('aria-busy')).toBeNull();
    expect(dock.querySelector('.control-spinner')).toBeNull();
  });

  it('keeps the same button element when Clean turns into Pause, so that the focus stays', async () => {
    const root = await show(controlsOf('idle'));
    const before = root.querySelector('.control-main');
    await mount(
      <ControlsSection controls={controlsOf('cleaning', { state: 'cleaning', active: true })} clean="x" t={t} />,
      root,
    );
    expect(root.querySelector('.control-main')).toBe(before);
    expect(before?.textContent).toBe('Pause');
  });

  it('speaks Polish', async () => {
    const root = await mount(
      <ControlsSection controls={controlsOf('idle')} clean="Sprzątaj: cały dom" t={createTranslator('pl')} />,
    );
    expect(labels(root)).toEqual(['Sprzątaj: cały dom', 'Do stacji']);
  });
});

describe('the editor in the place of Clean', () => {
  const rooms = {
    area: 'whole', grid: null, chosen: [], zones: [], frame: null, names: {},
    choose: vi.fn(), toggle: vi.fn(), setZones: vi.fn(), clear: vi.fn(),
  } as const;
  const editor = (main: Ref<HTMLElement>, settings: Ref<HTMLElement>) => (
    <>
      <section class="section" ref={main}>
        <button type="button" class="in-editor">Cancel</button>
      </section>
      <section class="section" ref={settings} />
    </>
  );
  const controls = controlsOf('docked');
  const view = (form: 'wide' | 'narrow', editing: boolean, order = true) => (
    <ControlsSection
      controls={controls}
      clean="Clean: whole home"
      form={form}
      rooms={rooms}
      order={order ? { disabled: false, open: vi.fn() } : undefined}
      editor={editing ? editor : undefined}
      t={t}
    />
  );
  afterEach(() => document.body.replaceChildren());

  it.each(['wide', 'narrow'] as const)('takes the focus on a %s card and gives it back to Order', async (form) => {
    const root = await mount(view(form, false));
    await act(() => render(view(form, true), root));
    const [main, settings] = root.querySelectorAll<HTMLElement>('.section');
    expect(document.activeElement).toBe(form === 'wide' ? main : settings);
    main.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() => render(view(form, false), root));
    expect(document.activeElement?.textContent).toBe('Order');
  });

  it('says that the setting rows are gone', async () => {
    const onShown = vi.fn();
    const { cleaning } = liveActive as unknown as LivePayload;
    const rows = (editing: boolean) => (
      <ControlsSection controls={controls} clean="Clean" cleaning={cleaning} onShown={onShown} editor={editing ? editor : undefined} t={t} />
    );
    const root = await mount(rows(false));
    expect(onShown).toHaveBeenLastCalledWith(true);
    await act(() => render(rows(true), root));
    expect(onShown).toHaveBeenLastCalledWith(false);
  });

  it('closes with nothing left to draw or to focus, as a clean starts', async () => {
    const root = await mount(view('wide', false));
    await act(() => render(view('wide', true), root));
    root.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() =>
      render(<ControlsSection controls={controlsOf('unknown')} clean="Clean" rooms={rooms} t={t} />, root),
    );
    expect(root.querySelector('section')).toBeNull();
  });

  it('leaves a focus elsewhere where it is', async () => {
    const outside = document.body.appendChild(document.createElement('button'));
    const root = await mount(view('wide', false));
    outside.focus();
    await act(() => render(view('wide', true), root));
    await act(() => render(view('wide', false), root));
    expect(document.activeElement).toBe(outside);
  });

  it('without Order to give it to, gives the focus to nothing it cannot take', async () => {
    const root = await mount(view('wide', false));
    await act(() => render(view('wide', true), root));
    root.querySelector<HTMLButtonElement>('.in-editor')!.focus();
    await act(() => render(view('wide', false, false), root));
    expect(root.querySelector('.section-action')).toBeNull();
    expect(document.activeElement?.classList.contains('in-editor')).toBe(false);
  });
});
