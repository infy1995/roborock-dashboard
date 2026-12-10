import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { forClean, type StickMemory, useStickToEnd } from './stick';

function Probe({ changes, on }: { changes: unknown; on?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickToEnd(ref, changes, on);
  // A box the stylesheet lets scroll.
  return <div ref={ref} style={{ overflowY: 'auto' }} />;
}

const FOLLOWS = 'roborock-dashboard-card: the steps follow the newest one: %s';
const TOP = 'roborock-dashboard-card: the steps are not followed; the box that scrolls now starts at its top';
const NEW_CLEAN = 'roborock-dashboard-card: another clean; the steps follow the newest one again';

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

  // The browser tells of a scroll after it: by then the box may have shrunk (as
  // the timeline when "Before that" comes under it), which would make the box's
  // own move to the end look like the user's move away from it.
  it('does not count its own move to the end when the box shrank before the browser told of it', async () => {
    let resized = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const view = await shown('a');
    expect(view.top()).toBe(200);
    // Shrunk by 100 px: the end is 100 px further down, and the scroll comes late.
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(0);
    await act(() => {
      view.box.dispatchEvent(new Event('scroll'));
    });
    expect(debug).not.toHaveBeenCalledWith(FOLLOWS, 'no');
    high = 300;
    await act(() => resized());
    expect(view.set).toHaveBeenLastCalledWith(300);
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

  it('does not count a scroll of a box the stylesheet does not let scroll', async () => {
    const view = await shown('a');
    await view.scroll(50);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
    // The browser moves it to its top.
    (view.box as HTMLElement).style.overflowY = 'visible';
    await view.scroll(0);
    high = 400;
    await view.update('b');
    expect(view.top()).toBe(0);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
  });

  it('counts a box whose content came to fit as at its end', async () => {
    const view = await shown('a');
    await view.scroll(50);
    // "Hide earlier": the content fits, and the browser moves the box to its top.
    high = 100;
    await view.scroll(0);
    expect(debug.mock.calls).toEqual([
      [FOLLOWS, 'no'],
      [FOLLOWS, 'yes'],
    ]);
    high = 400;
    await view.update('b');
    expect(view.top()).toBe(300);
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
 * A box that scrolls the steps and, below them, "Before that" (`after`), as
 * Szczegoly in three columns where they do not fit: it follows the end of the
 * steps, not its own.
 */
function Zone({ changes, after }: { changes: unknown; after: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickToEnd(ref, changes, true, undefined, () => ref.current!.querySelector('.steps'));
  return (
    <div ref={ref} style={{ overflowY: 'auto' }}>
      <section class="steps" />
      {after && <section class="previous-cleans" />}
    </div>
  );
}

describe('useStickToEnd with the end of a block', () => {
  /** Where the steps end in the content of the box, which is 500 px high, of which 100 px are seen. */
  let stepsEnd: number;
  let top: number;
  let set: ReturnType<typeof vi.fn<(value: number) => void>>;

  beforeEach(() => {
    high = 500;
    stepsEnd = 300;
    top = 0;
    set = vi.fn((value: number) => {
      top = Math.max(0, Math.min(value, high - 100));
    });
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get: () => top, set });
    // The box at the top of the page; the steps move up with its scroll.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return (this.matches('.steps') ? { top: 0, bottom: stepsEnd - top } : { top: 0, bottom: 100 }) as DOMRect;
    });
    onTestFinished(() => {
      if (descriptor) {
        Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });
  });

  async function zone(after = true) {
    const root = await mount(<Zone changes="a" after={after} />);
    const box = root.firstElementChild!;
    return {
      update: (changes: unknown) => mount(<Zone changes={changes} after={after} />, root),
      scroll: async (to: number) => {
        top = to;
        await act(() => {
          box.dispatchEvent(new Event('scroll'));
        });
      },
    };
  }

  it('brings the end of the steps into view, with what lies below them out of it', async () => {
    const view = await zone();
    expect(top).toBe(200);
    // A new step: as far as its end, no further.
    stepsEnd = 350;
    await view.update('b');
    expect(top).toBe(250);
  });

  it('follows again while the end of the steps is in view, also with what lies below them', async () => {
    const view = await zone();
    // Down to "Before that", the steps' end above the view: not following.
    await view.scroll(400);
    stepsEnd = 340;
    await view.update('b');
    expect(top).toBe(400);
    // Up until the end of the steps is in view, below its bottom edge or not.
    await view.scroll(260);
    stepsEnd = 380;
    await view.update('c');
    expect(top).toBe(280);
    await view.scroll(150);
    stepsEnd = 400;
    await view.update('d');
    expect(top).toBe(150);
    await view.scroll(297);
    stepsEnd = 420;
    await view.update('e');
    expect(top).toBe(320);
    expect(debug.mock.calls).toEqual([
      [FOLLOWS, 'no'],
      [FOLLOWS, 'yes'],
      [FOLLOWS, 'no'],
      [FOLLOWS, 'yes'],
    ]);
  });

  it('brings back the end of the steps that a box which starts to scroll keeps above its view', async () => {
    const view = await zone();
    // The browser left it at "Before that" (as when the zone starts to scroll), while following.
    top = 400;
    await view.update('b');
    expect(top).toBe(200);
  });

  it('follows its own end where nothing lies below the steps', async () => {
    const view = await zone(false);
    expect(set).toHaveBeenLastCalledWith(500);
    await view.scroll(398);
    expect(debug.mock.calls).toEqual([]);
  });
});

/**
 * The columns of "Now" and the steps inside them, as the panel has them: in
 * three columns the steps scroll, in two the columns, where the tiles come
 * first. They share where the user left them. The steps are there only while
 * it cleans.
 */
function Pair({ changes, on, memory, steps }: { changes: unknown; on: boolean; memory: StickMemory; steps: number }) {
  const outer = useRef<HTMLDivElement>(null);
  useStickToEnd(outer, changes, on, memory);
  return (
    <div ref={outer} class="outer">
      {on && <Inner changes={changes} memory={memory} steps={steps} />}
    </div>
  );
}

function Inner({ changes, memory, steps }: { changes: unknown; memory: StickMemory; steps: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useStickToEnd(ref, changes, true, memory);
  return (
    <div ref={ref} class="inner">
      {Array.from({ length: steps }, (_, index) => (
        <div key={index} class="step" />
      ))}
    </div>
  );
}

describe('useStickToEnd with a memory of two boxes', () => {
  /** Where each box that scrolls is; the browser keeps it while the box does not scroll. */
  const saved = new Map<Element, number>();
  let columns: 'three' | 'two';
  let resized: () => void;

  const outerOf = () => document.querySelector('.outer')!;
  const innerOf = () => document.querySelector('.inner');
  const scrolls = (element: Element) =>
    (element === innerOf() && columns === 'three') || (element === outerOf() && columns === 'two');
  const steps = () => document.querySelectorAll('.step').length;
  /** 100 px are seen of each box; the tiles take 100 px above the steps in two columns. */
  const contentHeight = (element: Element) =>
    !scrolls(element) ? 100 : element === outerOf() ? 500 : steps() * 100;

  beforeEach(() => {
    debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    saved.clear();
    columns = 'three';
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return contentHeight(this);
    });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) {
        return scrolls(this) ? (saved.get(this) ?? 0) : 0;
      },
      set(this: Element, value: number) {
        if (scrolls(this)) {
          saved.set(this, Math.max(0, Math.min(value, contentHeight(this) - 100)));
        }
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

  /** The stylesheet lets that box scroll, and the boxes change their size. */
  async function layout(count: 'three' | 'two') {
    columns = count;
    for (const element of [outerOf(), innerOf()]) {
      if (element) {
        (element as HTMLElement).style.overflowY = scrolls(element) ? 'auto' : 'visible';
      }
    }
    await act(() => resized());
  }

  async function pair(memory: StickMemory = { current: true }) {
    const root = await mount(<Pair changes="a" on memory={memory} steps={4} />);
    await layout('three');
    return {
      memory,
      update: (changes: unknown, on = true, count = 4) =>
        mount(<Pair changes={changes} on={on} memory={memory} steps={count} />, root),
      /** The user scrolls the box there. */
      scroll: async (box: Element, to: number) => {
        saved.set(box, to);
        await act(() => {
          box.dispatchEvent(new Event('scroll'));
        });
      },
    };
  }

  it('starts a box that begins to scroll at its top while the user is away from the end', async () => {
    const view = await pair();
    const inner = innerOf()!;
    const outer = outerOf();
    expect(inner.scrollTop).toBe(300);
    // Following, each box is at its end, and the browser keeps that.
    await layout('two');
    expect(outer.scrollTop).toBe(400);
    await layout('three');
    expect(inner.scrollTop).toBe(300);
    // Scrolled up: the columns, which the browser gives back at their end,
    // start at their top instead.
    await view.scroll(inner, 100);
    await layout('two');
    expect(outer.scrollTop).toBe(0);
    // The scroll that moved them is not the user's.
    await act(() => {
      outer.dispatchEvent(new Event('scroll'));
    });
    // A box that scrolls already stays where the user puts it, also when it
    // changes its size or a step comes.
    await view.scroll(outer, 150);
    await act(() => resized());
    await view.update('b');
    expect(outer.scrollTop).toBe(150);
    // The other way round: the steps, kept at 100, start at their top.
    await layout('three');
    expect(inner.scrollTop).toBe(0);
    // Back at the end, the other box follows again.
    await view.scroll(inner, 300);
    await layout('two');
    expect(outer.scrollTop).toBe(400);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no'], [TOP], [TOP], [FOLLOWS, 'yes']]);
  });

  it('leaves a box that begins to scroll at its top as it is', async () => {
    const view = await pair();
    await view.scroll(innerOf()!, 100);
    await layout('two');
    expect(outerOf().scrollTop).toBe(0);
    expect(debug.mock.calls).toEqual([[FOLLOWS, 'no']]);
  });

  it('starts a new clean at the end of both boxes', async () => {
    const view = await pair();
    view.memory.clean = 1;
    await view.scroll(innerOf()!, 50);
    await view.update('a', false);
    // At rest only the columns are there, and a scroll of them does not count.
    await view.scroll(outerOf(), 50);
    // The clean that ended is not the one of the memory any more.
    expect(view.memory.clean).toBeUndefined();
    // The panel names the clean that starts before the boxes see it start.
    view.memory.clean = 7;
    await view.update('b', true);
    expect(innerOf()!.scrollTop).toBe(300);
    expect(view.memory.clean).toBe(7);
  });
});

describe('forClean', () => {
  it('starts the memory of another clean at the end', () => {
    const memory: StickMemory = { current: false };
    forClean(memory, null);
    expect(memory).toEqual({ current: false });
    forClean(memory, 1);
    forClean(memory, 1);
    expect(memory).toEqual({ current: false, clean: 1 });
    forClean(memory, null);
    expect(memory).toEqual({ current: false, clean: 1 });
    expect(debug).not.toHaveBeenCalled();
    forClean(memory, 2);
    expect(memory).toEqual({ current: true, clean: 2 });
    expect(debug.mock.calls).toEqual([[NEW_CLEAN]]);
    // Following already, there is nothing to start over.
    forClean(memory, 3);
    expect(memory).toEqual({ current: true, clean: 3 });
    expect(debug).toHaveBeenCalledTimes(1);
  });
});
