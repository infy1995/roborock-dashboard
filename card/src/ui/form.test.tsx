import { render, type RefObject } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { mount, stubWidth } from '../testing/fake-hass';
import { formFor, isFull, TALL, useForm, type Form } from './form';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('formFor', () => {
  it.each<[number, Form]>([
    [300, 'narrow'],
    [559, 'narrow'],
    [560, 'split'],
    [699, 'split'],
    [700, 'medium'],
    [999, 'medium'],
    [1000, 'wide'],
    [3000, 'wide'],
  ])('takes a width of %s px as %s', (width, form) => {
    expect(formFor(width)).toBe(form);
  });

  it.each<[Form, number, Form]>([
    ['narrow', 559, 'narrow'],
    ['narrow', 560, 'split'],
    ['split', 699, 'split'],
    ['split', 700, 'medium'],
    ['split', 536, 'split'],
    ['split', 535, 'narrow'],
    ['medium', 676, 'medium'],
    ['medium', 675, 'split'],
    ['medium', 1000, 'wide'],
    ['wide', 976, 'wide'],
    ['wide', 975, 'medium'],
    // Over more than one form, the margin of the one below counts.
    ['wide', 676, 'medium'],
    ['wide', 675, 'split'],
    ['wide', 300, 'narrow'],
  ])('leaves %s only 24 px below its width: %s px gives %s', (current, width, form) => {
    expect(formFor(width, current)).toBe(form);
  });
});

describe('isFull', () => {
  it.each<[number, boolean, boolean]>([
    [1300, false, true],
    [1299, false, false],
    [1280, true, true],
    [1276, true, true],
    [1275, true, false],
    [1280, false, false],
  ])('takes %s px as full: %s held gives %s', (width, current, full) => {
    expect(isFull(width, current)).toBe(full);
  });
});

describe('useForm', () => {
  function Probe() {
    const ref = useRef<HTMLDivElement>(null);
    const { form, full } = useForm(ref as RefObject<HTMLElement | null>);
    return <div ref={ref}>{form + (full ? ' full' : '')}</div>;
  }

  const line = (form: Form) => ['roborock-dashboard-card: the card has the %s form', form];

  it('measures before the first paint and follows the width, logging each change', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const width = stubWidth(1200);
    const root = await mount(<Probe />);
    expect(root.textContent).toBe('wide');
    expect(debug.mock.calls).toEqual([line('wide')]);
    await width.set(980);
    expect(root.textContent).toBe('wide');
    await width.set(800);
    expect(root.textContent).toBe('medium');
    await width.set(810);
    expect(debug.mock.calls).toEqual([line('wide'), line('medium')]);
  });

  it('full is logged once per change', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const full = (on: string) => ['roborock-dashboard-card: three columns: %s', on];
    const width = stubWidth(1300);
    const root = await mount(<Probe />);
    expect(root.textContent).toBe('wide full');
    await width.set(1290);
    await width.set(1280);
    expect(root.textContent).toBe('wide full');
    await width.set(1275);
    expect(root.textContent).toBe('wide');
    await width.set(1200);
    expect(debug.mock.calls).toEqual([line('wide'), full('on'), full('off')]);
  });

  it('has no full below the wide form', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    stubWidth(800);
    const root = await mount(<Probe />);
    expect(root.textContent).toBe('medium');
  });

  it('keeps its form while it has no width, as in a hidden tab', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const width = stubWidth(800);
    const root = await mount(<Probe />);
    await width.set(0);
    expect(root.textContent).toBe('medium');
    // Still the form it holds: 24 px below its width does not leave it.
    await width.set(680);
    expect(root.textContent).toBe('medium');
    expect(debug.mock.calls).toEqual([line('medium')]);
  });

  it('stops observing when it ends', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const width = stubWidth(800);
    const disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect');
    const root = await mount(<Probe />);
    expect(disconnect).not.toHaveBeenCalled();
    await act(() => render(null, root));
    expect(disconnect).toHaveBeenCalledTimes(1);
    // Nothing reports to a card that is gone.
    const debug = vi.mocked(console.debug);
    debug.mockClear();
    await width.set(1200);
    expect(debug).not.toHaveBeenCalled();
  });

  it('stays narrow where the browser cannot report sizes', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    vi.stubGlobal('ResizeObserver', undefined);
    const root = await mount(<Probe />);
    expect(root.textContent).toBe('narrow');
  });
});

describe('TALL', () => {
  it('is a window of 650px', () => {
    // Below it a panel view is not fixed: the card grows and the page scrolls.
    expect(TALL).toBe('(min-height: 650px)');
  });
});
