import { render } from 'preact';
import { act } from 'preact/test-utils';
import { finger, guardTaps, send } from '../testing/finger';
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
      new WheelEvent('wheel', { bubbles: true, deltaY: NEAR + 1 }),
      new WheelEvent('wheel', { bubbles: true, deltaY: -2, deltaMode: 1 }),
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

  const at = (type: string, more: PointerEventInit = {}) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, clientX: 100, clientY: 100, detail: 1, pointerType: 'touch', ...more });

  it.each(['pointerup', 'click'])('is timed from its %s, as the page changes then', async (end) => {
    send(on('a'), at('pointerdown'));
    page.later(QUICK - 100);
    send(on('a'), at(end));
    page.later(QUICK - 100);
    await finger(on('b'));
    expect([taps.includes('b'), said()]).toEqual([false, 1]);
  });

  it('is timed by when its taps came, not by when a busy page hears them', async () => {
    await finger(on('a'));
    const came = performance.now() + QUICK - 100;
    page.later(2 * QUICK);
    const late = at('pointerdown');
    Object.defineProperty(late, 'timeStamp', { value: came });
    on('b').dispatchEvent(late);
    expect(late.defaultPrevented).toBe(true);
  });

  it('is not made two by a wheel that rolls out a little', async () => {
    await finger(on('a'));
    send(on('a'), new WheelEvent('wheel', { bubbles: true, deltaY: 1 }));
    send(on('a'), new WheelEvent('wheel', { bubbles: true, deltaY: NEAR - 2 }));
    await finger(on('b'));
    expect(taps).toEqual(['a']);
    // Each press counts its own.
    send(on('b'), new WheelEvent('wheel', { bubbles: true, deltaY: NEAR - 1 }));
    await finger(on('b'));
    expect(taps).toEqual(['a']);
  });

  it('counts on a button whose mark says that it stays the same, though its name tells its state', async () => {
    const star = vi.fn();
    const show = (label: string, of: string) => act(() => render(<button data-toggle={of} onClick={star}>{label}</button>, root));
    await show('Add', 'one');
    await finger(root.querySelector('button')!);
    await show('Remove', 'one');
    await finger(root.querySelector('button')!);
    expect(star).toHaveBeenCalledTimes(2);
    // The same button, now of another photo.
    await show('Remove', 'two');
    await finger(root.querySelector('button')!);
    expect(star).toHaveBeenCalledTimes(2);
  });

  it('is none of a second finger, neither as it comes nor as it goes', async () => {
    await finger(on('a'));
    // It neither is judged nor counts as a press, and its release elsewhere is no drag of the first.
    expect(send(on('b'), at('pointerdown', { isPrimary: false })).defaultPrevented).toBe(false);
    send(on('b'), at('pointerup', { isPrimary: false, clientX: 300 }));
    expect(send(on('b'), at('pointerdown')).defaultPrevented).toBe(true);
    // A gesture of two is let through.
    const touch = (fingers: number) => Object.assign(new Event('touchstart', { bubbles: true, cancelable: true }), { touches: Array(fingers) });
    const heard = vi.fn();
    on('b').addEventListener('touchstart', heard);
    on('b').dispatchEvent(touch(1));
    expect(heard).not.toHaveBeenCalled();
    on('b').dispatchEvent(touch(2));
    expect(heard).toHaveBeenCalledOnce();
  });

  it('is dropped up to its double click, but may still begin to scroll', async () => {
    await finger(on('a'));
    await finger(on('b'));
    const heard: string[] = [];
    for (const type of ['pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'dblclick']) {
      on('b').addEventListener(type, () => heard.push(type));
      expect([type, send(on('b'), at(type)).defaultPrevented]).toEqual([type, type !== 'touchstart']);
    }
    expect(heard).toEqual([]);
  });

  it('drops nothing of the press after it, also one of another button of the mouse', async () => {
    await finger(on('a'));
    await finger(on('b'));
    send(on('b'), at('pointerdown', { button: 2 }));
    expect(send(on('b'), at('mousedown', { button: 2 })).defaultPrevented).toBe(false);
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

  it.each([
    ['a room after a room', 'kitchen', 'hall', true],
    ['a pin after a room', 'kitchen', 'pin', true],
    ['a pin after the free map', 'free', 'pin', true],
    ['a pin that a row of a list brought', 'row', 'pin', false],
    ['a room that a tool of the map brought', 'tool', 'hall', false],
    ['a tool of the map that a room brought', 'kitchen', 'tool', false],
  ])('on the map: %s', async (_name, first, second, counts) => {
    const pressed: string[] = [];
    const press = (event: Event) => pressed.push((event.currentTarget as HTMLElement).dataset.key!);
    await act(() =>
      render(
        <div>
          <button data-key="row" onClick={press}>Tuesday</button>
          <div class="map-view">
            <img data-key="free" onClick={press} />
            <button data-key="kitchen" class="map-room" onClick={press}>Kitchen</button>
            <button data-key="hall" class="map-room" onClick={press}>Hall</button>
            <button data-key="pin" class="map-spot map-pin" onClick={press}>Wire</button>
            <button data-key="tool" onClick={press}>Zoom in</button>
          </div>
        </div>,
        root,
      ),
    );
    await finger(on(first));
    await finger(on(second));
    // And the third tap as the second.
    await finger(on(second));
    expect(pressed).toEqual(counts ? [first, second, second] : [first]);
  });

  it('leaves keys, assistive technology and another button of the mouse alone', async () => {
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
