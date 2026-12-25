import { render, type RefObject } from 'preact';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { useVisible } from './visible';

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

  it('follows the ref to another element, and to none', async () => {
    const watched = new Set<Element>();
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(element: Element) {
          watched.add(element);
        }
        disconnect() {
          watched.clear();
        }
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const [one, other] = [0, 1].map(() => document.body.appendChild(document.createElement('div')));
    const target: { current: Element | null } = { current: one };
    const root = await mount(<Probe target={target} />);
    await act(() => report([{ isIntersecting: true }]));
    expect(root.textContent).toBe('true');
    target.current = other;
    await mount(<Probe target={target} />, root);
    expect([...watched]).toEqual([other]);
    // Not known of the other one until the browser reports it.
    expect(root.textContent).toBe('false');
    await act(() => report([{ isIntersecting: true }]));
    expect(root.textContent).toBe('true');
    target.current = null;
    await mount(<Probe target={target} />, root);
    expect([...watched]).toEqual([]);
    expect(root.textContent).toBe('false');
    await act(() => render(null, root));
  });
});
