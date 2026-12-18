import { render } from 'preact';
import { useRef } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { ModalDialog } from './dialog';

let host: HTMLElement;
let debug: ReturnType<typeof vi.spyOn>;
let clicks: number;

function Harness({
  wanted,
  showing = 1,
  onClose,
}: {
  wanted: boolean;
  showing?: number;
  onClose?(showing: number | null, dialog: HTMLDialogElement): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <ModalDialog dialogRef={ref} name="test" wanted={wanted} showing={showing} onClose={onClose}>
      <div class="inside">
        <button type="button" autofocus onClick={() => (clicks += 1)}>
          Inside
        </button>
      </div>
    </ModalDialog>
  );
}

const show = (node: preact.ComponentChild) => act(() => render(node, host));
const dialog = () => host.querySelector('dialog')!;
const lines = () => debug.mock.calls.map((call: unknown[]) => call.join(' '));
/** The browser tells a close as a task later. */
const later = () => act(() => new Promise<void>((done) => setTimeout(done)));
const press = (target: Element) =>
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
const click = (target: Element, detail = 1) =>
  target.dispatchEvent(
    new PointerEvent('click', { bubbles: true, cancelable: true, pointerType: 'mouse', detail }),
  );

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  clicks = 0;
});

afterEach(async () => {
  await act(() => render(null, host));
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('modal dialog', () => {
  it('opens modal while wanted and closes when not', async () => {
    await show(<Harness wanted={false} />);
    expect(dialog().open).toBe(false);
    await show(<Harness wanted={true} />);
    expect(dialog().open).toBe(true);
    expect(dialog().matches(':modal')).toBe(true);
    await show(<Harness wanted={false} />);
    expect(dialog().open).toBe(false);
  });

  it('shown again as modal when it was not', async () => {
    await show(<Harness wanted={true} />);
    // Something showed it otherwise than modal.
    dialog().removeAttribute('open');
    dialog().setAttribute('open', '');
    vi.spyOn(dialog(), 'matches').mockReturnValueOnce(false);
    await show(<Harness wanted={true} />);
    expect(dialog().open).toBe(true);
    expect(lines()).toContain('roborock-dashboard-card: test was not modal; shown again');
  });

  it('a click beside it closes it, a drag that began inside does not', async () => {
    await show(<Harness wanted={true} />);
    // A press that began on the content and ended on the dimmed page.
    press(dialog().querySelector('button')!);
    click(dialog());
    expect(dialog().open).toBe(true);
    // A second click of a double click.
    press(dialog());
    click(dialog(), 2);
    expect(dialog().open).toBe(true);
    press(dialog());
    click(dialog());
    expect(dialog().open).toBe(false);
    expect(lines()).toContain('roborock-dashboard-card: test closed by a click beside it');
  });

  it('a click right after it opened is ignored', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    await show(<Harness wanted={true} />);
    const inside = dialog().querySelector('button')!;
    now.mockReturnValue(1100);
    press(inside);
    click(inside);
    expect(clicks).toBe(0);
    expect(lines()).toContain('roborock-dashboard-card: test: %s ignored a click right after it opened');
    // A click that did not begin in it.
    click(inside);
    expect(clicks).toBe(0);
    expect(lines()).toContain('roborock-dashboard-card: test: %s ignored a click that did not begin in it');
    // A later one counts, and so does one of the keyboard.
    now.mockReturnValue(2000);
    press(inside);
    click(inside);
    expect(clicks).toBe(1);
    inside.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toBe(2);
  });

  it('close is reported once', async () => {
    const closed = vi.fn();
    await show(<Harness wanted={true} showing={3} onClose={closed} />);
    const element = dialog();
    element.close();
    // Drawn again before its close event came: not shown again for the same showing.
    await show(<Harness wanted={true} showing={3} onClose={closed} />);
    expect(element.open).toBe(false);
    expect(lines()).toContain('roborock-dashboard-card: test was closed; not shown again before it says so');
    await later();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledWith(3, element);
    // A newer showing opens it again.
    await show(<Harness wanted={true} showing={4} onClose={closed} />);
    expect(element.open).toBe(true);
    await later();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
