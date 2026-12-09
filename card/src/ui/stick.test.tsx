import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { type StickMemory, useStickToEnd } from './stick';

function Probe({ changes, on }: { changes: unknown; on?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickToEnd(ref, changes, on);
  return <div ref={ref} />;
}

const FOLLOWS = 'roborock-dashboard-card: the steps follow the newest one: %s';

let debug: ReturnType<typeof vi.spyOn>;
/** The height of the content, of which 100 px are seen. */
let high: number;

beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  high = 300;
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => high);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A box with a position of its own, which jsdom does not keep. */
async function shown(changes: unknown, on?: boolean) {
  const root = await mount(<div />);
  let top = 0;
  const set = vi.fn((value: number) => {
    // As a browser: no further than the end.
    top = Math.min(value, high - 100);
  });
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get: () => top,
    set,
  });
  onTestFinished(() => {
    if (descriptor) {
      Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
    } else {
      delete (Element.prototype as { scrollTop?: number }).scrollTop;
    }
  });
  await mount(<Probe changes={changes} on={on} />, root);
  const box = root.firstElementChild!;
  return {
    root,
    box,
    set,
    top: () => top,
    /** The user scrolls there. */
    scroll: async (to: number) => {
      top = to;
      await act(() => {
        box.dispatchEvent(new Event('scroll'));
      });
    },
    update: (next: unknown, now?: boolean) => mount(<Probe changes={next} on={now} />, root),
  };
}

describe('useStickToEnd', () => {
  it('goes to the end on mount and with each change', async () => {
    const view = await shown('a');
    expect(view.top()).toBe(200);
    high = 400;
    await view.update('b');
    expect(view.top()).toBe(300);
  });

  it('does nothing while nothing changed', async () => {
    const view = await shown('a');
    high = 400;
    await view.update('a');
    expect(view.top()).toBe(200);
    expect(view.set).toHaveBeenCalledTimes(1);
  });

  it('stays after a scroll up, and follows again from the end', async () => {
    const view = await shown('a');
    await view.scroll(150);
    high = 400;
    await view.update('b');
    expect(view.top()).toBe(150);
    // 4 px from the end is not at the end.
    await view.scroll(296);
    await view.update('c');
    expect(view.top()).toBe(296);
    await view.scroll(297);
    high = 500;
    await view.update('d');
    expect(view.top()).toBe(400);
  });

  it('logs when it stops following and when it follows again', async () => {
    const view = await shown('a');
    await view.scroll(200);
    expect(debug).not.toHaveBeenCalled();
    await view.scroll(100);
    await view.scroll(50);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
    await view.scroll(200);
    expect(debug.mock.calls).toEqual([
      [FOLLOWS, 'no'],
      [FOLLOWS, 'yes'],
    ]);
  });

  it('goes to the end again when the box changes its size, unless scrolled up', async () => {
    let resized = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const view = await shown('a');
    high = 400;
    await act(() => resized());
    expect(view.top()).toBe(300);
    await view.scroll(100);
    await act(() => resized());
    expect(view.top()).toBe(100);
    await act(() => render(null, view.root));
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('follows nothing while off, and starts at the end when it turns on', async () => {
    const view = await shown('a', false);
    expect(view.set).not.toHaveBeenCalled();
    // A scroll up at rest does not count for the next clean.
    await view.scroll(50);
    expect(debug).not.toHaveBeenCalled();
    high = 400;
    await view.update('b', false);
    expect(view.top()).toBe(50);
    await view.update('b', true);
    expect(view.top()).toBe(300);
    // Even after a scroll up the time before.
    await view.scroll(100);
    await view.update('b', false);
    await view.scroll(150);
    high = 500;
    await view.update('c', true);
    expect(view.top()).toBe(400);
  });

  it('does not count a scroll of a box that cannot scroll', async () => {
    const view = await shown('a');
    await view.scroll(50);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
    // The stylesheet lets it scroll no more: the browser moves it to its top.
    high = 100;
    await view.scroll(0);
    high = 400;
    await view.update('b');
    expect(view.top()).toBe(0);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
  });

  it('stops listening when it ends', async () => {
    const view = await shown('a');
    await act(() => render(null, view.root));
    view.box.dispatchEvent(new Event('scroll'));
    high = 900;
    view.box.dispatchEvent(new Event('scroll'));
    expect(debug).not.toHaveBeenCalled();
  });
});

/**
 * The columns of "Now" and the steps inside them, as the panel has them: which
 * of the two scrolls depends on the width, and they share where the user left
 * them. The steps are there only while it cleans.
 */
function Pair({ changes, on, memory }: { changes: unknown; on: boolean; memory: StickMemory }) {
  const outer = useRef<HTMLDivElement>(null);
  useStickToEnd(outer, changes, on, memory);
  return <div ref={outer}>{on && <Inner changes={changes} memory={memory} />}</div>;
}

function Inner({ changes, memory }: { changes: unknown; memory: StickMemory }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickToEnd(ref, changes, true, memory);
  return <div ref={ref} class="inner" />;
}

describe('useStickToEnd with a memory of two boxes', () => {
  /** The height of the content of each box, of which 100 px are seen; 100 does not scroll. */
  const heights = new Map<Element, number>();
  const tops = new Map<Element, number>();
  let resized: () => void;

  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    heights.clear();
    tops.clear();
    const height = (element: Element) => heights.get(element) ?? 300;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return height(this);
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) {
        return tops.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        tops.set(this, Math.max(0, Math.min(value, height(this) - 100)));
      },
    });
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    resized = () => callbacks.forEach((callback) => callback());
    onTestFinished(() => {
      vi.unstubAllGlobals();
      if (descriptor) {
        Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  async function pair(changes: unknown, on = true) {
    const memory: StickMemory = { current: true };
    const root = await mount(<Pair changes={changes} on={on} memory={memory} />);
    const outer = () => root.firstElementChild!;
    const inner = () => root.querySelector('.inner')!;
    return {
      outer,
      inner,
      update: (next: unknown, now = true) => mount(<Pair changes={next} on={now} memory={memory} />, root),
      scroll: async (box: Element, to: number) => {
        tops.set(box, to);
        await act(() => {
          box.dispatchEvent(new Event('scroll'));
        });
      },
    };
  }

  it('keeps a scroll up of one box when the other scrolls instead', async () => {
    const view = await pair('a');
    // Three columns: the steps scroll, the columns do not, at their top.
    heights.set(view.outer(), 100);
    await view.scroll(view.outer(), 0);
    await view.scroll(view.inner(), 50);
    // Two columns: the columns scroll, the steps do not, and the browser moves
    // them to their top.
    heights.set(view.outer(), 400);
    heights.set(view.inner(), 100);
    await view.scroll(view.inner(), 0);
    await act(() => resized());
    expect(tops.get(view.outer()) ?? 0).toBe(0);
    await view.update('b');
    expect(tops.get(view.outer()) ?? 0).toBe(0);
    // Back at the end of the columns, both follow again.
    await view.scroll(view.outer(), 300);
    heights.set(view.outer(), 500);
    await view.update('c');
    expect(view.outer().scrollTop).toBe(400);
    expect(debug.mock.calls).toEqual([
      [FOLLOWS, 'no'],
      [FOLLOWS, 'yes'],
    ]);
    // And the other way round: three columns again, after a scroll up of the columns.
    await view.scroll(view.outer(), 100);
    heights.set(view.outer(), 100);
    heights.set(view.inner(), 400);
    await view.scroll(view.outer(), 0);
    await act(() => resized());
    await view.update('d');
    expect(view.inner().scrollTop).toBe(0);
  });

  it('starts a new clean at the end of both boxes', async () => {
    const view = await pair('a');
    await view.scroll(view.inner(), 50);
    await view.update('a', false);
    // At rest only the columns are there, and a scroll of them does not count.
    await view.scroll(view.outer(), 50);
    heights.set(view.outer(), 100);
    await view.update('b', true);
    expect(view.inner().scrollTop).toBe(200);
  });
});
