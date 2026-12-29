import { createRef } from 'preact';
import { mount } from '../testing/fake-hass';
import { ShellFrame } from './shell-frame';

afterEach(() => document.body.replaceChildren());

describe('ShellFrame', () => {
  it.each([
    [{ form: 'narrow', full: false, fixed: false }, 'shell narrow'],
    [{ form: 'medium', full: false, fixed: true }, 'shell medium fixed'],
    [{ form: 'wide', full: true, fixed: false }, 'shell wide full'],
    [{ form: 'wide', full: true, fixed: true }, 'shell wide full fixed'],
  ] as const)('names the layout of %o for the stylesheet', async (props, name) => {
    const frame = createRef<HTMLDivElement>();
    const root = await mount(
      <ShellFrame {...props} frameRef={frame}>
        <b>content</b>
      </ShellFrame>,
    );
    expect(root.innerHTML).toBe(`<div class="${name}"><b>content</b></div>`);
    expect(frame.current).toBe(root.firstElementChild);
  });
});
