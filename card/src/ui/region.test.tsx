import { useRef } from 'preact/hooks';
import { mount } from '../testing/fake-hass';
import { markScrolling, scrollsOnItsOwn, useScrollRegions } from './region';

afterEach(() => document.body.replaceChildren());

const attributes = (box: Element) => ['tabindex', 'role', 'aria-label'].map((name) => box.getAttribute(name));

/** Holds what waits for the next frame; `next` runs it. */
function frames() {
  const waiting = new Map<number, () => void>();
  let last = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    waiting.set((last += 1), callback);
    return last;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => waiting.delete(handle));
  return {
    waiting,
    next() {
      const now = [...waiting.values()];
      waiting.clear();
      now.forEach((callback) => callback());
    },
  };
}

describe('scrollsOnItsOwn', () => {
  it.each([
    ['auto', true],
    ['scroll', true],
    ['visible', false],
    ['hidden', false],
    ['', false],
  ])('overflow-y %j: %s', (overflowY, scrolls) => {
    const box = document.body.appendChild(document.createElement('div'));
    box.style.overflowY = overflowY;
    expect(scrollsOnItsOwn(box)).toBe(scrolls);
  });

  it('a box with display: contents does not, whatever its overflow: it has no box', () => {
    const box = document.body.appendChild(document.createElement('div'));
    box.setAttribute('style', 'display: contents; overflow-y: auto');
    expect(scrollsOnItsOwn(box)).toBe(false);
  });

  it('a box that is not drawn does not, whatever its overflow (Photos’ Details beside a list)', () => {
    const box = document.body.appendChild(document.createElement('div'));
    box.setAttribute('style', 'display: none; overflow-y: auto');
    expect(scrollsOnItsOwn(box)).toBe(false);
  });
});

describe('the boxes that may scroll', () => {
  it('are regions exactly while the stylesheet lets them scroll', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<div data-scroll-name="List"></div><div data-scroll-name="Map" style="overflow-y: scroll"></div><p></p>';
    const [list, map] = [...root.children] as HTMLElement[];
    markScrolling(root);
    expect([attributes(list), attributes(map)]).toEqual([
      [null, null, null],
      ['0', 'region', 'Map'],
    ]);
    list.style.overflowY = 'auto';
    map.style.overflowY = 'visible';
    markScrolling(root);
    expect([attributes(list), attributes(map)]).toEqual([
      ['0', 'region', 'List'],
      [null, null, null],
    ]);
  });

  it('hand the focus to the box that scrolls now, not to the page, when the focused one stops', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML =
      '<div data-scroll-name="Details" style="overflow-y: auto"><div data-scroll-name="Steps" style="overflow-y: auto"></div></div>';
    const [zone] = [...root.children] as HTMLElement[];
    const steps = zone.firstElementChild as HTMLElement;
    zone.style.overflowY = 'visible';
    markScrolling(root);
    steps.focus();
    expect(document.activeElement).toBe(steps);
    // The window is lower: the steps no longer scroll, their zone does.
    steps.style.overflowY = 'visible';
    zone.style.overflowY = 'auto';
    markScrolling(root);
    expect(attributes(steps)).toEqual([null, null, null]);
    expect(document.activeElement).toBe(zone);
    // And back: the zone stops, the steps scroll again.
    steps.style.overflowY = 'auto';
    zone.style.overflowY = 'visible';
    markScrolling(root);
    expect(document.activeElement).toBe(steps);
  });

  it('a box with display: contents is no region', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<div data-scroll-name="Clean" style="display: contents; overflow-y: auto"></div>';
    markScrolling(root);
    expect(attributes(root.firstElementChild!)).toEqual([null, null, null]);
  });

  it('a region that becomes display: contents loses role, tabindex and aria-label, and its focus goes to the region inside it', () => {
    // History's Details in three columns: cramped it scrolls as a whole; when
    // the window grows it has no box, and only the steps in it scroll.
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML =
      '<div data-scroll-name="Clean" style="overflow-y: auto"><div data-scroll-name="Timeline"></div></div>';
    const zone = root.firstElementChild as HTMLElement;
    const steps = zone.firstElementChild as HTMLElement;
    markScrolling(root);
    expect(attributes(zone)).toEqual(['0', 'region', 'Clean']);
    zone.focus();
    zone.setAttribute('style', 'display: contents; overflow-y: auto');
    steps.style.overflowY = 'auto';
    markScrolling(root);
    expect(attributes(zone)).toEqual([null, null, null]);
    expect(attributes(steps)).toEqual(['0', 'region', 'Timeline']);
    expect(document.activeElement).toBe(steps);
  });

  describe('fade at the bottom edge', () => {
    /** jsdom has no layout: the sizes of the box are set by hand. */
    const sized = (box: HTMLElement, sizes: { scrollHeight: number; clientHeight: number; scrollTop: number }) => {
      for (const [name, value] of Object.entries(sizes)) {
        Object.defineProperty(box, name, { configurable: true, writable: true, value });
      }
    };

    it('is marked while more lies below, and not once the end or nothing to scroll', () => {
      const root = document.body.appendChild(document.createElement('div'));
      root.innerHTML = '<div data-scroll-name="List" style="overflow-y: auto"></div><div data-scroll-name="Map"></div>';
      const [list, map] = [...root.children] as HTMLElement[];
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
      sized(map, { scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
      markScrolling(root);
      expect(list.hasAttribute('data-more')).toBe(true);
      // Not a box that scrolls: nothing to fade.
      expect(map.hasAttribute('data-more')).toBe(false);
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 298 });
      markScrolling(root);
      expect(list.hasAttribute('data-more')).toBe(true);
      // A pixel from the end counts as the end (the sizes are rounded).
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 300 });
      markScrolling(root);
      expect(list.hasAttribute('data-more')).toBe(false);
      sized(list, { scrollHeight: 200, clientHeight: 200, scrollTop: 0 });
      markScrolling(root);
      expect(list.hasAttribute('data-more')).toBe(false);
    });

    it('follows the scrolling of a box, and goes with the region', async () => {
      function Zones({ scrolls }: { scrolls: boolean }) {
        const ref = useRef<HTMLDivElement>(null);
        useScrollRegions(ref);
        return (
          <div ref={ref}>
            <div data-scroll-name="List" style={{ overflowY: scrolls ? 'auto' : 'visible' }} />
          </div>
        );
      }
      const root = await mount(<Zones scrolls />);
      const list = root.querySelector<HTMLElement>('[data-scroll-name]')!;
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
      list.dispatchEvent(new Event('scroll'));
      expect(list.hasAttribute('data-more')).toBe(true);
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 300 });
      list.dispatchEvent(new Event('scroll'));
      expect(list.hasAttribute('data-more')).toBe(false);
      sized(list, { scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
      list.dispatchEvent(new Event('scroll'));
      await mount(<Zones scrolls={false} />, root);
      expect(list.hasAttribute('data-more')).toBe(false);
    });
  });

  it('leave alone a region that is not theirs, and the scrolling of what is no region', async () => {
    function Zones() {
      const ref = useRef<HTMLDivElement>(null);
      useScrollRegions(ref);
      return (
        <div ref={ref}>
          <div role="region" aria-label="Own" tabindex={0} />
          <div class="plain" />
        </div>
      );
    }
    const root = await mount(<Zones />);
    const own = root.querySelector<HTMLElement>('[role="region"]')!;
    expect(attributes(own)).toEqual(['0', 'region', 'Own']);
    root.querySelector('.plain')!.dispatchEvent(new Event('scroll'));
    own.dispatchEvent(new Event('scroll'));
    expect(own.hasAttribute('data-more')).toBe(false);
    expect(root.querySelector('.plain')!.hasAttribute('data-more')).toBe(false);
    // A target that is no element (a text node) has no attributes to read.
    const text = root.querySelector('.plain')!.appendChild(document.createTextNode('x'));
    text.dispatchEvent(new Event('scroll'));
  });

  it('keep the focus of a box that is not one that stopped', () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<div data-scroll-name="A" style="overflow-y: auto"></div><button></button>';
    const [box, button] = [...root.children] as HTMLElement[];
    markScrolling(root);
    button.focus();
    markScrolling(root);
    expect(document.activeElement).toBe(button);
    box.focus();
    markScrolling(root);
    expect(document.activeElement).toBe(box);
  });

  it('are read again at each render, the box itself included', async () => {
    function Box({ scrolls }: { scrolls: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useScrollRegions(ref);
      return <div ref={ref} data-scroll-name="Now" style={{ overflowY: scrolls ? 'auto' : 'visible' }} />;
    }
    const root = await mount(<Box scrolls />);
    const box = root.querySelector('div')!;
    expect(attributes(box)).toEqual(['0', 'region', 'Now']);
    await mount(<Box scrolls={false} />, root);
    expect(attributes(box)).toEqual([null, null, null]);
  });

  it('wait for a box that is not there', async () => {
    function Nothing() {
      useScrollRegions(useRef<HTMLDivElement>(null));
      return <p>loading</p>;
    }
    const root = await mount(<Nothing />);
    expect(root.textContent).toBe('loading');
  });

  it('follow the size of the box where the browser reports it', async () => {
    const observed: Element[] = [];
    let report = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          report = callback;
        }
        observe(element: Element) {
          observed.push(element);
        }
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    function Box() {
      const ref = useRef<HTMLDivElement>(null);
      useScrollRegions(ref);
      return <div ref={ref} data-scroll-name="Now" />;
    }
    const frame = frames();
    const root = await mount(<Box />);
    const box = root.querySelector('div')!;
    expect(observed).toEqual([box]);
    box.style.overflowY = 'auto';
    // In the next frame, once for all that were reported before it.
    report();
    report();
    expect(attributes(box)).toEqual([null, null, null]);
    expect(frame.waiting.size).toBe(1);
    frame.next();
    expect(attributes(box)).toEqual(['0', 'region', 'Now']);
    // Not past the box.
    report();
    expect(frame.waiting.size).toBe(1);
    await mount(<p />, root);
    expect(frame.waiting.size).toBe(0);
  });

  it('arrange again when a box right in it changes its size alone', async () => {
    const observed = new Set<Element>();
    let report: (entries: { target: Element }[]) => void = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(element: Element) {
          observed.add(element);
        }
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    /** What the browser reports of a box whose size changed, if it is watched. */
    const resize = (box: Element) => {
      if (observed.has(box)) {
        report([{ target: box }]);
      }
    };
    const arrange = vi.fn();
    function Box() {
      const ref = useRef<HTMLDivElement>(null);
      useScrollRegions(ref, arrange);
      return (
        <div ref={ref} data-scroll-name="Now">
          <section class="warnings" />
          <div class="list" />
        </div>
      );
    }
    const frame = frames();
    const root = await mount(<Box />);
    const warnings = root.querySelector('.warnings')!;
    arrange.mockClear();
    // The warnings grow while the columns keep their size.
    resize(warnings);
    frame.next();
    expect(arrange).toHaveBeenCalledOnce();
    expect(arrange).toHaveBeenCalledWith(root.querySelector('[data-scroll-name]'));
  });

  it('watch the blocks of a wrapper that has no box, and the wrapper where it has one', async () => {
    const observed = new Set<Element>();
    let report: (entries: { target: Element }[]) => void = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(element: Element) {
          observed.add(element);
        }
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    function Zones({ contents }: { contents: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useScrollRegions(ref);
      const display = contents ? 'contents' : 'block';
      return (
        <div ref={ref} class="zones">
          <div class="zone" style={{ display }}>
            <p class="block" />
          </div>
        </div>
      );
    }
    const frame = frames();
    const root = await mount(<Zones contents />);
    const [zones, zone, block] = ['.zones', '.zone', '.block'].map((selector) => root.querySelector(selector)!);
    // A wrapper with no box reports a size of 0 once and never again.
    expect([observed.has(zones), observed.has(zone), observed.has(block)]).toEqual([true, false, true]);
    observed.clear();
    // Where the stylesheet gives it a box, it is read again at the next report.
    (zone as HTMLElement).style.display = 'block';
    report([{ target: zones }]);
    frame.next();
    expect([observed.has(zones), observed.has(zone), observed.has(block)]).toEqual([true, true, true]);
  });
});
