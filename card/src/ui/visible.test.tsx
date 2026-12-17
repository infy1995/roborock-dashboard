import { render, type RefObject } from 'preact';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { useRendered, useVisible } from './visible';

afterEach(() => {
  document.body.replaceChildren();
});

function Probe({ target }: { target: RefObject<Element | null> }) {
  return <p>{String(useVisible(target))}</p>;
}

describe('useVisible', () => {
  it('counts a cleared ref as not visible, as before the cleanup of its owner', async () => {
    const element = document.body.appendChild(document.createElement('div'));
    const target: { current: Element | null } = { current: element };
    const root = await mount(<Probe target={target} />);
    expect(root.textContent).toBe('true');
    target.current = null;
    // The browser reports a change after the ref was cleared.
    await act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(root.textContent).toBe('false');
    await act(() => render(null, root));
  });
});

describe('useRendered', () => {
  const observers: { element: Element | null; report(width: number): void; disconnected: boolean }[] = [];
  class Watcher {
    state = { element: null as Element | null, report: (() => {}) as (width: number) => void, disconnected: false };
    constructor(private readonly callback: IntersectionObserverCallback) {
      observers.push(this.state);
    }
    observe(element: Element) {
      this.state.element = element;
      this.state.report = (width) =>
        this.callback([{ boundingClientRect: { width, height: width } } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() {
      this.state.disconnected = true;
    }
  }
  function Rendered({ target }: { target: RefObject<Element | null> }) {
    return <p>{String(useRendered(target))}</p>;
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    observers.length = 0;
  });

  it('is true without an observer, and before the element is there', async () => {
    const root = await mount(<Rendered target={{ current: document.body }} />);
    expect(root.textContent).toBe('true');
    vi.stubGlobal('IntersectionObserver', Watcher);
    const target: { current: Element | null } = { current: null };
    await act(() => render(<Rendered target={target} />, root));
    expect(observers).toHaveLength(0);
    expect(root.textContent).toBe('true');
  });

  it('is false while the browser reports a zero box, follows the element and lets go of it', async () => {
    vi.stubGlobal('IntersectionObserver', Watcher);
    const first = document.createElement('div');
    const second = document.createElement('div');
    const target: { current: Element | null } = { current: first };
    const root = await mount(<Rendered target={target} />);
    expect(observers).toHaveLength(1);
    await act(() => observers[0].report(0));
    expect(root.textContent).toBe('false');
    await act(() => observers[0].report(12));
    expect(root.textContent).toBe('true');
    // Another element: the first observer is let go, the second watches.
    target.current = second;
    await act(() => render(<Rendered target={target} />, root));
    expect(observers[0].disconnected).toBe(true);
    expect(observers[1].element).toBe(second);
    // The same element again: nothing new.
    await act(() => render(<Rendered target={target} />, root));
    expect(observers).toHaveLength(2);
    // The element gone.
    target.current = null;
    await act(() => render(<Rendered target={target} />, root));
    expect(observers[1].disconnected).toBe(true);
    target.current = second;
    await act(() => render(<Rendered target={target} />, root));
    await act(() => render(null, root));
    expect(observers[2].disconnected).toBe(true);
  });
});
