import { mount, settle, texts } from '../testing/fake-hass';
import { Bars, type Bar } from './bars';

const items: Bar[] = [
  { key: 'a', value: 50, label: 'A', name: 'First: 50' },
  { key: 'b', value: 0, label: null, name: 'Second: 0' },
  { key: 'c', value: null, label: 'C', name: 'Third: no data' },
  { key: 'd', value: 200, label: null, name: 'Fourth: 200', open: true },
];

async function show(selected = 'd', shown = items) {
  const onSelect = vi.fn();
  const root = await mount(<Bars items={shown} selected={selected} onSelect={onSelect} label="Weeks" />);
  return { root, onSelect, bars: [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')] };
}

afterEach(() => document.body.replaceChildren());

describe('the bars', () => {
  it('are as high as their share of the largest, and a thin line for 0 and what is not known', async () => {
    const { bars } = await show();
    const fills = bars.map((bar) => bar.querySelector<HTMLElement>('.bar-fill')!);
    expect(fills.map((fill) => fill.className)).toEqual(['bar-fill', 'bar-fill none', 'bar-fill none', 'bar-fill open']);
    expect(fills.map((fill) => fill.style.getPropertyValue('--share'))).toEqual(['0.25', '', '', '1']);
  });

  it('draw lines only where every value is 0', async () => {
    const { root } = await show('b', [items[1], items[2]]);
    expect(root.querySelectorAll('.bar-fill.none')).toHaveLength(2);
  });

  it('stand at the right edge, each with its label and its whole name', async () => {
    const { root, bars } = await show();
    expect(bars.map((bar) => bar.style.gridColumn)).toEqual(['5', '6', '7', '8']);
    expect(texts(root, '.bar-label')).toEqual(['A', '', 'C', '']);
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(items.map(({ name }) => name));
    expect(root.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('Weeks');
  });

  it('are one stop of Tab, and a tap or an arrow chooses one, not past the ends', async () => {
    const { bars, onSelect } = await show('c');
    expect(bars.map((bar) => bar.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false']);
    expect(bars.map((bar) => bar.tabIndex)).toEqual([-1, -1, 0, -1]);
    await settle(() => bars[0].click());
    expect(onSelect).toHaveBeenLastCalledWith('a');
    const press = (key: string) => bars[2].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await settle(() => press('ArrowRight'));
    expect(onSelect).toHaveBeenLastCalledWith('d');
    expect(document.activeElement).toBe(bars[3]);
    await settle(() => press('ArrowLeft'));
    expect(onSelect).toHaveBeenLastCalledWith('b');
    document.body.replaceChildren();
    const last = await show('d');
    last.bars[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(last.onSelect).not.toHaveBeenCalled();
  });
});
