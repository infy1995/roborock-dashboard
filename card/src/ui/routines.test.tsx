import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { Controls } from '../data/controls';
import { createTranslator } from '../i18n';
import { mount, settle, texts } from '../testing/fake-hass';
import { Routines } from './routines';

const ROUTINES = [
  { entityId: 'button.a', name: 'After dinner' },
  { entityId: 'button.b', name: 'Whole flat' },
];

const controls = (more: Partial<Controls> = {}) =>
  ({ routines: 'enabled', pendingRoutine: null, pressRoutine: vi.fn(), ...more }) as Controls;

const show = (given: Controls, routines = ROUTINES) =>
  mount(<Routines routines={routines} controls={given} t={createTranslator('en')} />);

describe('Routines', () => {
  afterEach(() => document.body.replaceChildren());

  it('is a section with a pill of each routine, which presses that one', async () => {
    const given = controls();
    const root = await show(given);
    expect(root.querySelector('.section.part-routines .section-title')?.textContent).toBe('Routines');
    expect(texts(root, 'button.routine')).toEqual(['After dinner', 'Whole flat']);
    await settle(() => root.querySelectorAll<HTMLButtonElement>('button.routine')[1].click());
    expect(vi.mocked(given.pressRoutine).mock.calls).toEqual([['button.b']]);
  });

  it('dims the pills while they wait, still focusable', async () => {
    const root = await show(controls({ routines: 'disabled' }));
    const pills = [...root.querySelectorAll<HTMLButtonElement>('button.routine')];
    expect(pills.map((pill) => [pill.getAttribute('aria-disabled'), pill.disabled])).toEqual([
      ['true', false],
      ['true', false],
    ]);
  });

  it('has the ring in the pill that was sent only', async () => {
    const root = await show(controls({ routines: 'disabled', pendingRoutine: 'button.b' }));
    const pills = [...root.querySelectorAll('button.routine')];
    expect(pills.map((pill) => pill.getAttribute('aria-busy'))).toEqual([null, 'true']);
    expect(pills.map((pill) => pill.querySelector('.control-spinner') !== null)).toEqual([false, true]);
  });

  it.each([
    ['is hidden', controls({ routines: 'hidden' }), ROUTINES],
    ['has no routine left', controls(), []],
  ])('gives the focus it held to the Clean section when it %s', async (_, then, left) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const page = (given: Controls, routines: typeof ROUTINES) => (
      <div>
        <div class="part-controls" />
        <Routines routines={routines} controls={given} t={createTranslator('en')} />
      </div>
    );
    const root = await mount(page(controls(), ROUTINES));
    root.querySelector<HTMLButtonElement>('button.routine')!.focus();
    await settle(() => act(() => render(page(then, left), root)));
    expect(root.querySelector('.part-routines')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.part-controls'));
    expect(debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: routines: the focused section went; the focus goes to %s',
      'the Clean section',
    );
    debug.mockRestore();
  });

  it('moves no focus that it did not hold, and none while it stays', async () => {
    const page = (given: Controls) => (
      <div>
        <div class="part-controls" />
        <Routines routines={ROUTINES} controls={given} t={createTranslator('en')} />
      </div>
    );
    const root = await mount(page(controls()));
    const pill = root.querySelector<HTMLButtonElement>('button.routine')!;
    pill.focus();
    await settle(() => act(() => render(page(controls({ routines: 'disabled' })), root)));
    expect(document.activeElement).toBe(pill);
    pill.blur();
    await settle(() => act(() => render(page(controls({ routines: 'hidden' })), root)));
    expect(document.activeElement).toBe(document.body);
  });

  it('is not there without routines, nor where they are hidden', async () => {
    expect((await show(controls(), [])).innerHTML).toBe('');
    expect((await show(controls({ routines: 'hidden' }))).innerHTML).toBe('');
  });
});
