import { controlState, type ButtonKind, type Controls, type LiveState } from '../data/controls';
import { createTranslator } from '../i18n';
import { mount } from '../testing/fake-hass';
import { ControlsSection } from './controls';

const t = createTranslator('en');

function controlsOf(
  state: string,
  live: LiveState = { state: null, active: false },
  more: Partial<Controls> = {},
): Controls {
  return { buttons: controlState(state, live), station: [], pending: new Set(), busy: false, blocked: state === 'error', notice: null, press: vi.fn(), pendingSetting: null, settingsDisabled: state === 'error', choose: vi.fn(), ...more };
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

  it('draws no button in an error, and says when Clean comes back', async () => {
    const root = await show(controlsOf('error'));
    expect(root.querySelector('.control')).toBeNull();
    expect(root.querySelector('.control-note')?.textContent).toBe('Clean comes back when the error is cleared.');
  });

  it('draws nothing where the state is not known', async () => {
    const root = await show(controlsOf('unavailable'));
    expect(root.querySelector('.controls')).toBeNull();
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
