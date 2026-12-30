import { mount, texts } from '../testing/fake-hass';
import { Choice } from './choice';

describe('the chips of a setting', () => {
  const OPTIONS = [
    { value: 'low', text: 'Low' },
    { value: 'high', text: 'High' },
  ];
  afterEach(() => document.body.replaceChildren());

  it('are a named group whose pressed one is the value', async () => {
    const onChoose = vi.fn();
    const root = await mount(<Choice options={OPTIONS} pressed="high" name="Water" onChoose={onChoose} />);
    const group = root.querySelector('[role="group"]')!;
    expect([group.getAttribute('aria-label'), group.getAttribute('aria-disabled')]).toEqual(['Water', null]);
    const chips = [...root.querySelectorAll<HTMLElement>('.setting-option')];
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    chips[0].click();
    expect(onChoose.mock.calls).toEqual([['low']]);
  });

  it('are described by the line that says why they wait', async () => {
    const root = await mount(<Choice options={OPTIONS} pressed="low" name="Water" off describedBy="why" onChoose={() => {}} />);
    expect(root.querySelector('[role="group"]')!.getAttribute('aria-describedby')).toBe('why');
  });

  it('take no tap while off', async () => {
    const onChoose = vi.fn();
    const root = await mount(<Choice options={OPTIONS} pressed={null} name="Water" off onChoose={onChoose} />);
    const chips = [...root.querySelectorAll<HTMLElement>('.setting-option')];
    expect(chips.map((chip) => chip.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    chips[0].click();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('show the ring on the pending one', async () => {
    const root = await mount(
      <Choice options={OPTIONS} pressed="low" name="Water" pending={{ option: 'high', sending: true }} onChoose={() => {}} />,
    );
    const chips = [...root.querySelectorAll('.setting-option')];
    expect(chips.map((chip) => [chip.getAttribute('aria-busy'), chip.querySelector('.control-spinner') !== null])).toEqual([
      [null, false],
      ['true', true],
    ]);
    expect(texts(root, '.setting-option')).toEqual(['Low', 'High']);
  });
});
