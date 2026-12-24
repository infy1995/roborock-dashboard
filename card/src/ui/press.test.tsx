import { mount } from '../testing/fake-hass';
import { usePress } from './press';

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
