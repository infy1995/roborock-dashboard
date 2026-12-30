import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { ActionButton } from './controls';
import { QUICK, usePress, useSwapGuard } from './press';
import { SettingRow } from './setting-list';

describe('usePress', () => {
  let shown: string;
  const clicks: (string | null)[] = [];
  function Probe() {
    const { handlers, pressed } = usePress(() => shown);
    return (
      <div {...handlers}>
        <button onClick={(event) => clicks.push(pressed(event)?.was ?? null)}>One</button>
        <button onClick={(event) => clicks.push(pressed(event)?.was ?? null)}>Two</button>
      </div>
    );
  }
  let one: HTMLElement;
  let two: HTMLElement;
  const send = (target: HTMLElement, event: Event) => target.dispatchEvent(event);
  const down = (target: HTMLElement) => send(target, new Event('pointerdown', { bubbles: true }));
  const key = (target: HTMLElement) => send(target, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  /** A click of the pointer counts; one of a key or of assistive technology does not. */
  const click = (target: HTMLElement, detail: number) => send(target, new MouseEvent('click', { bubbles: true, detail }));

  beforeEach(async () => {
    shown = 'before';
    clicks.length = 0;
    const root = await mount(<Probe />);
    [one, two] = root.querySelectorAll('button');
  });
  afterEach(() => document.body.replaceChildren());

  it.each([['the pointer', down, 1], ['a key', key, 0]] as const)('gives what was noted as %s went down, once', (_, press, detail) => {
    press(one);
    shown = 'after';
    click(one, detail);
    click(one, detail);
    expect(clicks).toEqual(['before', null]);
  });

  it('forgets a key when the focus leaves its button, not what the pointer pressed', () => {
    const blur = (target: HTMLElement) => send(target, new FocusEvent('blur'));
    key(one);
    blur(one);
    click(one, 0);
    // The focus leaves another button as this one is pressed.
    key(two);
    blur(one);
    click(two, 0);
    down(one);
    blur(one);
    click(one, 1);
    expect(clicks).toEqual([null, 'before', 'before']);
  });

  it('gives nothing for a click of another button or of another kind', () => {
    down(one);
    click(two, 1);
    down(one);
    click(one, 0);
    key(one);
    click(one, 1);
    expect(clicks).toEqual([null, null, null]);
  });
});

describe('a held Enter', () => {
  it.each([
    ['a row of settings', (onTap: () => void) => <SettingRow label="Room settings" value="" onTap={onTap} />],
    ['a button with words', (onTap: () => void) => <ActionButton class="" label="Delete" disabled={false} pending={false} onPress={onTap} />],
  ])('presses %s once, a new one again', async (_name, draw) => {
    const tapped = vi.fn();
    const root = await mount(draw(tapped));
    const button = root.querySelector('button')!;
    // As the browser: a click for each keydown that nothing stopped.
    const enter = (repeat: boolean) => {
      if (button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }))) {
        button.click();
      }
    };
    enter(false);
    enter(true);
    enter(true);
    expect(tapped).toHaveBeenCalledOnce();
    enter(false);
    expect(tapped).toHaveBeenCalledTimes(2);
    // The other keys stay with the browser, also repeated.
    expect(button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', repeat: true, bubbles: true, cancelable: true }))).toBe(true);
    document.body.replaceChildren();
  });
});

describe('useSwapGuard', () => {
  let root: HTMLElement;
  let now: number;
  const taps: string[] = [];
  /** One button whose element stays as it changes its meaning, and what stands beside it. */
  function Probe({ stands, halts, strict }: { stands: string; halts?: boolean; strict?: boolean }) {
    const part = useRef<HTMLElement>(null);
    useSwapGuard(stands, () => part.current, strict);
    return (
      <div>
        <section class="section" ref={part}>
          <button data-halts={halts} onClick={() => taps.push(stands)}>{stands}</button>
          <p onClick={() => taps.push('text')}>Text</p>
        </section>
        <nav>
          <button onClick={() => taps.push('tab')}>Tab</button>
        </nav>
      </div>
    );
  }
  const button = () => root.querySelector<HTMLElement>('.section button')!;
  const become = (stands: string) => act(() => render(<Probe stands={stands} />, root));
  const later = (ms: number) => void (now += ms);
  const down = (target = button()) => target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  const up = (target = button()) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  const tap = (target = button()) => {
    down(target);
    up(target);
  };
  /** A key as the browser takes it: Enter clicks as it goes down and repeats, a space as it is let go. */
  const key = (type: 'keydown' | 'keyup', name: string, repeat = false) => {
    const event = new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true });
    if (button().dispatchEvent(event) && (name === 'Enter') === (type === 'keydown')) {
      button().click();
    }
  };

  beforeEach(async () => {
    now = 1000;
    taps.length = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    root = await mount(<Probe stands="Cancel" />);
  });
  afterEach(() => {
    // It listens on the page, which the tests share.
    act(() => render(null, root));
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('lets what stands there from the start take every tap', () => {
    tap();
    tap();
    expect(taps).toEqual(['Cancel', 'Cancel']);
  });

  it('drops the second tap of a double tap, and says so; one a while after it counts', async () => {
    tap();
    await become('Clean');
    later(200);
    tap();
    expect(taps).toEqual(['Cancel']);
    expect(console.debug).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('a tap ignored (%s)'), 'what it was for was just replaced');
    later(QUICK - 200);
    tap();
    expect(taps).toEqual(['Cancel', 'Clean']);
  });

  it('drops a tap that began before an answer changed the content, however long it was held', async () => {
    down();
    await become('Clean');
    later(5 * QUICK);
    up();
    expect(taps).toEqual([]);
    tap();
    expect(taps).toEqual(['Clean']);
  });

  it('drops a click whose press nobody saw only right after the change', async () => {
    await become('Clean');
    up();
    later(QUICK);
    up();
    expect(taps).toEqual(['Clean']);
  });

  it('drops the repeats of a held Enter until it is let go', async () => {
    key('keydown', 'Enter');
    await become('Clean');
    for (let turn = 0; turn < 30; turn++) {
      later(50);
      key('keydown', 'Enter', true);
    }
    key('keyup', 'Enter');
    expect(taps).toEqual(['Cancel']);
    key('keydown', 'Enter');
    expect(taps).toEqual(['Cancel', 'Clean']);
  });

  it('drops a repeat whose press nobody saw, and a second Enter right after the first', async () => {
    await become('Clean');
    key('keydown', 'Enter', true);
    key('keyup', 'Enter');
    later(100);
    key('keydown', 'Enter');
    expect(taps).toEqual([]);
  });

  it('drops a space that was pressed before the change and is let go after it', async () => {
    key('keydown', ' ');
    await become('Clean');
    later(2 * QUICK);
    key('keyup', ' ');
    expect(taps).toEqual([]);
    key('keydown', ' ');
    key('keyup', ' ');
    expect(taps).toEqual(['Clean']);
  });

  it('leaves alone other keys, assistive technology, what is no button, and what stands elsewhere', async () => {
    await become('Clean');
    const tabulator = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    button().dispatchEvent(tabulator);
    button().dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(tabulator.defaultPrevented).toBe(false);
    button().click();
    tap(root.querySelector('p')!);
    tap(root.querySelector<HTMLElement>('nav button')!);
    expect(taps).toEqual(['Clean', 'text', 'tab']);
  });

  it('says nothing as an Enter is let go, which clicks nothing', async () => {
    key('keydown', 'Enter');
    await become('Clean');
    key('keyup', 'Enter');
    expect([taps, vi.mocked(console.debug).mock.calls]).toEqual([['Cancel'], []]);
  });

  it('lets Back and Close of a sheet take every tap, which always mean the same', async () => {
    const leave = vi.fn();
    const Sheet = ({ stands }: { stands: string }) => {
      const part = useRef<HTMLDivElement>(null);
      useSwapGuard(stands, () => part.current);
      return (
        <div class="modal-dialog" ref={part}>
          <div class="sheet-head"><button onClick={leave}>Back</button></div>
          <button onClick={() => taps.push('Save')}>Save</button>
        </div>
      );
    };
    await act(() => render(<Sheet stands="rows" />, root));
    await act(() => render(<Sheet stands="suggestion" />, root));
    const [back, save] = root.querySelectorAll('button');
    tap(back);
    tap(save);
    expect([leave.mock.calls.length, taps]).toEqual([1, []]);
  });

  it('lets what stops the vacuum take every tap at once, by pointer and by key, but no repeat of a held key', async () => {
    key('keydown', 'Enter');
    await act(() => render(<Probe stands="Pause" halts />, root));
    key('keydown', 'Enter', true);
    expect(taps).toEqual(['Cancel']);
    key('keyup', 'Enter');
    tap();
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    key('keydown', ' ');
    key('keyup', ' ');
    expect(taps).toEqual(['Cancel', 'Pause', 'Pause', 'Pause']);
  });

  it('drops also a tap on what stops the vacuum where the section asks for that, until a while later', async () => {
    await act(() => render(null, root));
    await act(() => render(<Probe stands="Start" strict />, root));
    tap();
    await act(() => render(<Probe stands="Pause" halts strict />, root));
    later(QUICK - 1);
    tap();
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    expect(taps).toEqual(['Start']);
    later(1);
    tap();
    expect(taps).toEqual(['Start', 'Pause']);
  });

  it('listens no more once it is gone', () => {
    const removed = vi.spyOn(document, 'removeEventListener');
    act(() => render(null, root));
    expect(removed.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['pointerdown', 'click', 'keydown', 'keyup']));
  });
});
