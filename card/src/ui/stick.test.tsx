import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { useStickToEnd } from './stick';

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

  it('stops listening when it ends', async () => {
    const view = await shown('a');
    await act(() => render(null, view.root));
    view.box.dispatchEvent(new Event('scroll'));
    high = 900;
    view.box.dispatchEvent(new Event('scroll'));
    expect(debug).not.toHaveBeenCalled();
  });
});
