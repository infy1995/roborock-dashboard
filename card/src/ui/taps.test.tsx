import { render } from 'preact';
import { act } from 'preact/test-utils';
import { finger, guardTaps } from '../testing/finger';
import { mount } from '../testing/fake-hass';
import { QUICK } from './press';
import { NEAR } from './taps';

describe('a double tap', () => {
  let root: HTMLElement;
  let page: Awaited<ReturnType<typeof guardTaps>>;
  const taps: string[] = [];
  const said = () => vi.mocked(console.debug).mock.calls.filter(([line]) => String(line).includes('a tap ignored')).length;
  /** Buttons by name; what has the same key keeps its element, as Preact keeps it. */
  const draw = (...names: string[]) =>
    act(() =>
      render(
        <div>
          {names.map((name) => {
            const [key, label = key] = name.split('=');
            return (
              <button key={key} data-key={key} data-halts={label === 'Pause' || undefined} onClick={() => taps.push(label)}>
                {label}
              </button>
            );
          })}
        </div>,
        root,
      ),
    );
  const on = (key: string) => root.querySelector(`[data-key="${key}"]`)!;

  beforeEach(async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    taps.length = 0;
    page = await guardTaps();
    root = await mount(<div />);
    await draw('a', 'b');
  });
  afterEach(() => {
    page.leave();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('presses nothing else that came under the finger, and counts again after a pause', async () => {
    await finger(on('a'));
    page.later(QUICK - 1);
    await finger(on('b'));
    expect([taps, said()]).toEqual([['a'], 1]);
    page.later(QUICK);
    await finger(on('b'));
    expect(taps).toEqual(['a', 'b']);
  });

  it('takes no third and fourth tap either, however many come, but the first control does', async () => {
    await finger(on('a'));
    for (let more = 0; more < 4; more++) {
      page.later(QUICK - 100);
      await finger(on('b'));
    }
    expect([taps, said()]).toEqual([['a'], 4]);
    page.later(100);
    await finger(on('a'));
    expect(taps).toEqual(['a', 'a']);
  });

  it('counts each time on the same control, but not once that is there for something else', async () => {
    await draw('main=Clean');
    await finger(on('main'));
    await finger(on('main'));
    await draw('main=Pause');
    await finger(on('main'));
    expect(taps).toEqual(['Clean', 'Clean', 'Pause']);
    await draw('main=Resume');
    await finger(on('main'));
    expect(taps).toHaveLength(3);
  });

  it('counts on a switch whose name tells its state', async () => {
    const flip = vi.fn();
    const show = (state: string) => act(() => render(<button role="switch" aria-label={`17:30, ${state}`} onClick={flip} />, root));
    await show('on');
    await finger(root.querySelector('button')!);
    await show('off');
    await finger(root.querySelector('button')!);
    expect(flip).toHaveBeenCalledTimes(2);
  });

  it('counts elsewhere at once, and after what was a scroll, a drag, a turn of the wheel or a key', async () => {
    await finger(on('a'), [100, 100]);
    await finger(on('b'), [100 + NEAR + 1, 100]);
    expect(taps).toEqual(['a', 'b']);
    for (const event of [
      new PointerEvent('pointercancel', { bubbles: true, isPrimary: true }),
      new PointerEvent('pointerup', { bubbles: true, isPrimary: true, clientX: 300 }),
      new WheelEvent('wheel', { bubbles: true }),
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    ]) {
      taps.length = 0;
      page.later(QUICK);
      await finger(on('a'));
      on('a').dispatchEvent(event);
      await finger(on('b'));
      expect(taps, event.type).toEqual(['a', 'b']);
    }
  });

  it('counts beside a control or a miss while that stays, but not on what came there', async () => {
    let edge = 106;
    let first: Element | null = on('a');
    vi.spyOn(document, 'elementFromPoint').mockImplementation((x) => (x >= edge ? on('b') : first));
    await finger(on('a'), [100, 100]);
    await finger(on('b'), [110, 100]);
    expect(taps).toEqual(['a', 'b']);
    // b came nearer.
    page.later(QUICK);
    edge = 120;
    await finger(on('a'), [100, 100]);
    edge = 106;
    await finger(on('b'), [110, 100]);
    expect(taps).toEqual(['a', 'b', 'a']);
    // b was there, and what was pressed went: what is there now has moved.
    page.later(QUICK);
    await finger(on('a'), [100, 100]);
    first = null;
    await finger(on('b'), [110, 100]);
    expect(taps).toEqual(['a', 'b', 'a', 'a']);
    page.later(QUICK);
    await finger(root, [100, 100]);
    await finger(on('b'), [110, 100]);
    expect(taps).toEqual(['a', 'b', 'a', 'a', 'b']);
  });

  it('does not move a slider, which no click moves', async () => {
    const heard: string[] = [];
    await act(() =>
      render(
        <div>
          <button data-key="a">Mop</button>
          <input data-key="s" type="range" aria-label="Water" onPointerDown={() => heard.push('press')} onTouchStart={() => heard.push('touch')} />
        </div>,
        root,
      ),
    );
    await finger(on('a'));
    await finger(on('s'));
    const touch = new Event('touchstart', { bubbles: true, cancelable: true });
    on('s').dispatchEvent(touch);
    const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    on('s').dispatchEvent(mouse);
    expect([heard, touch.defaultPrevented, mouse.defaultPrevented]).toEqual([[], true, true]);
    page.later(QUICK);
    await finger(on('s'));
    expect(heard).toEqual(['press']);
  });

  it('leaves the rooms and pins of the map, keys, assistive technology and another button of the mouse alone', async () => {
    const room = vi.fn();
    await act(() => render(<div><button data-key="a">Rooms</button><button class="map-room" onClick={room}>Kitchen</button></div>, root));
    await finger(on('a'));
    await finger(root.querySelector('.map-room')!);
    expect(room).toHaveBeenCalledOnce();
    page.later(QUICK);
    await draw('a', 'b');
    await finger(on('a'));
    await finger(on('b'));
    (on('b') as HTMLElement).click();
    on('b').dispatchEvent(new PointerEvent('click', { bubbles: true, detail: 1, pointerType: '' }));
    expect(taps).toEqual(['a', 'b', 'b']);
    const right = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, button: 2, clientX: 100, clientY: 100 });
    on('b').dispatchEvent(right);
    expect(right.defaultPrevented).toBe(false);
  });

  it('judges nothing once the card is gone', async () => {
    await finger(on('a'));
    page.leave();
    await finger(on('b'));
    expect(taps).toEqual(['a', 'b']);
  });
});
