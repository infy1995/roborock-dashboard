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
});
