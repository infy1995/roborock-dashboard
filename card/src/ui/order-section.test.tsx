import { createRef } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { OrderSection } from './order-section';

const t = createTranslator('en');

async function show(more: Partial<Parameters<typeof OrderSection>[0]> = {}) {
  const spies = { onSave: vi.fn(), onRestart: vi.fn(), onCancel: vi.fn() };
  const root = await mount(
    <OrderSection
      draft={[2, 1, 3]}
      rooms={[1, 2, 3]}
      saving={false}
      disabled={false}
      main={createRef()}
      settings={createRef()}
      t={t}
      {...spies}
      {...more}
    />,
  );
  const [main, settings] = [...root.querySelectorAll<HTMLElement>('.section')];
  const named = (label: string) =>
    [...main.querySelectorAll('button')].find((one) => one.textContent === label)!;
  return { root, main, settings, named, ...spies };
}

afterEach(() => document.body.replaceChildren());

describe('the Order section', () => {
  it('has Save, Start over and Cancel, and no note where every room has a number', async () => {
    const { main, settings, named, onSave, onRestart, onCancel } = await show();
    expect(main.querySelector('h3')!.textContent).toBe('Order');
    expect(texts(main, 'button')).toEqual(['Save', 'Start over', 'Cancel']);
    expect(main.querySelector('.control-note')).toBeNull();
    await act(() => named('Save').click());
    await act(() => named('Start over').click());
    await act(() => named('Cancel').click());
    for (const spy of [onSave, onRestart, onCancel]) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    // The phone's section under the buttons: the note and Start over.
    expect(settings.classList.contains('part-settings')).toBe(true);
    expect(texts(settings, 'button')).toEqual(['Start over']);
    await act(() => settings.querySelector('button')!.click());
    expect(onRestart).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['some rooms without a number', [2], 'The vacuum cleans rooms without a number last.'],
    ['no room with a number', [], 'The vacuum chooses the order itself.'],
  ])('says it in both places: %s', async (_, draft, note) => {
    const { main, settings } = await show({ draft });
    expect(texts(main, '.control-note')).toEqual([note]);
    expect(texts(settings, '.control-note')).toEqual([note]);
  });

  it('says nothing while the rooms of the map are not known', async () => {
    const { root } = await show({ rooms: null, disabled: true });
    expect(root.querySelector('.control-note')).toBeNull();
  });

  it('turns a ring on Save while it saves, and the others wait', async () => {
    const { main, named, onSave, onRestart, onCancel } = await show({ saving: true });
    expect(named('Save').getAttribute('aria-busy')).toBe('true');
    expect(main.querySelector('.control-main .control-spinner')).not.toBeNull();
    expect(texts(main, 'button[aria-disabled="true"]')).toEqual(['Save', 'Start over', 'Cancel']);
    for (const label of ['Save', 'Start over', 'Cancel']) {
      await act(() => named(label).click());
    }
    for (const spy of [onSave, onRestart, onCancel]) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('dims Save alone while it cannot be sent', async () => {
    const { main, named, onSave } = await show({ disabled: true });
    expect(texts(main, 'button[aria-disabled="true"]')).toEqual(['Save']);
    await act(() => named('Save').click());
    expect(onSave).not.toHaveBeenCalled();
  });
});
