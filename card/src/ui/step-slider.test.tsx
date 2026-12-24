import { render } from 'preact';
import { act } from 'preact/test-utils';
import { mount, texts } from '../testing/fake-hass';
import { fire, key, move, wait } from '../testing/slider';
import { KEY_WAIT_MS, StepSlider } from './step-slider';

// What the slider of the water does by pointer and keys is pinned in settings.test.tsx,
// with the rows around it; here a value between two steps, and what the caller gives.
const STEPS = ['30', '35', '40', '45', '50'].map((value) => ({ value, text: `${value}%` }));
const onChoose = vi.fn<(value: string) => void>();
const onDraft = vi.fn<(text: string | null) => void>();
type Props = Partial<Parameters<typeof StepSlider>[0]>;
const element = (more: Props) => (
  <StepSlider
    steps={STEPS}
    current={null}
    raw="33"
    valueText="33%"
    name="Volume"
    disabled={false}
    marks={[STEPS[0], STEPS[4], { value: '99', text: 'none of the steps' }]}
    onChoose={onChoose}
    onDraft={onDraft}
    {...more}
  />
);

let root: HTMLElement;
const show = async (more: Props = {}) => {
  root = await mount(element(more));
  return root.querySelector('input')!;
};
const again = (more: Props = {}) => act(() => render(element(more), root));
const unset = () => root.querySelector('.setting-slider')!.classList.contains('unset');
const says = () => root.querySelector('input')!.getAttribute('aria-valuetext');

describe('a slider of steps', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('has the marks that are steps, each under its own', async () => {
    const input = await show({ current: '50', raw: '50', valueText: '50%' });
    expect([input.value, says(), input.getAttribute('aria-label')]).toEqual(['4', '50%', 'Volume']);
    expect(texts(root, '.setting-marks span')).toEqual(['30%', '50%']);
    expect([...root.querySelectorAll<HTMLElement>('.setting-marks span')].map((mark) => mark.style.left)).toEqual(['0%', '100%']);
  });

  it('for a value that is no step stands on the one to start from, says the value and sends nothing by itself', async () => {
    const input = await show({ start: '35' });
    expect([input.value, unset(), says()]).toEqual(['1', false, '33%']);
    input.focus();
    await fire(input, 'blur');
    await key(input, 'Enter');
    await wait(KEY_WAIT_MS * 2);
    await act(() => render(null, root));
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('without a step to start from draws no thumb', async () => {
    const input = await show();
    expect([input.value, unset(), says()]).toEqual(['0', true, '33%']);
  });

  it('a key goes one step on from there', async () => {
    const input = await show({ start: '35' });
    await key(input, 'ArrowRight');
    await move(input, Number(input.value) + 1);
    expect([says(), onDraft.mock.lastCall]).toEqual(['40%', ['40%']]);
    await wait(KEY_WAIT_MS);
    expect(onChoose.mock.calls).toEqual([['40']]);
    // The step sent, not the one to start from, until the vacuum shows it.
    await again({ start: '35', pending: '40' });
    expect([input.value, says()]).toEqual(['2', '40%']);
    await again({ current: '40', raw: '40', valueText: '40%' });
    expect([input.value, says()]).toEqual(['2', '40%']);
  });

  it('a click on the thumb takes the step it stands on, as its bubble says', async () => {
    const input = await show({ start: '35' });
    await fire(input, 'pointerdown');
    expect(texts(root, '.setting-bubble')).toEqual(['35%']);
    await fire(input, 'pointerup');
    expect(onChoose.mock.calls).toEqual([['35']]);
  });

  it('a push of another value between the steps ends what was moved', async () => {
    const input = await show({ start: '35' });
    await key(input, 'ArrowRight');
    await move(input, 2);
    await again({ start: '45', raw: '43', valueText: '43%' });
    expect([input.value, says()]).toEqual(['3', '43%']);
    await wait(KEY_WAIT_MS * 2);
    expect(onChoose).not.toHaveBeenCalled();
  });
});
