import { useState } from 'preact/hooks';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { fire, move } from '../testing/slider';
import { ICONS, type IconName } from './icons';
import { EntryRow, SettingList, type ListRow } from './setting-list';

const t = createTranslator('en');
const row = (key: string, more: Partial<ListRow> = {}): ListRow => ({
  key,
  kind: 'list',
  label: `Row ${key}`,
  value: 'First',
  stands: 'value',
  options: [
    { option: '1', label: 'First', note: 'What it means.' },
    { option: '2', label: 'Second' },
  ],
  current: '1',
  time: null,
  pending: null,
  blocked: false,
  ...more,
});
/** A switch that is off. */
const onOff = (more: Partial<ListRow> = {}) =>
  row('s', {
    kind: 'switch',
    note: 'What it does.',
    value: 'Off',
    options: [{ option: '0', label: 'Off' }, { option: '1', label: 'On' }],
    current: '0',
    ...more,
  });
describe('a row that opens, with a switch of its own', () => {
  const show = (toggle: Parameters<typeof EntryRow>[0]['toggle'], onOpen = vi.fn()) =>
    mount(<EntryRow label="17:30" note="Whole home" selected dim={false} toggle={toggle} aside="On" onOpen={onOpen} />);
  const toggleOf = (more: object = {}) => ({ checked: true, pending: false, disabled: false, name: '17:30, on', onToggle: vi.fn(), ...more });

  it('has two targets, none inside the other', async () => {
    const onOpen = vi.fn();
    const toggle = toggleOf();
    const root = await show(toggle, onOpen);
    const [opener, flip] = root.querySelectorAll('button');
    expect(root.querySelector('button button')).toBeNull();
    expect([opener.textContent, opener.getAttribute('aria-current')]).toEqual(['17:30Whole home', 'true']);
    expect([flip.getAttribute('role'), flip.getAttribute('aria-checked'), flip.getAttribute('aria-label')]).toEqual(['switch', 'true', '17:30, on']);
    opener.click();
    expect([onOpen.mock.calls.length, toggle.onToggle.mock.calls.length]).toEqual([1, 0]);
    flip.click();
    expect([onOpen.mock.calls.length, toggle.onToggle.mock.calls.length]).toEqual([1, 1]);
    // What stands in the place of a switch is not there beside one.
    expect(root.textContent).not.toContain('On');
  });

  it.each([['disabled', 'aria-disabled'], ['pending', 'aria-busy']])('takes no tap while it is %s', async (state, attribute) => {
    const toggle = toggleOf({ [state]: true });
    const flip = (await show(toggle)).querySelector<HTMLElement>('[role="switch"]')!;
    flip.click();
    expect(toggle.onToggle).not.toHaveBeenCalled();
    expect(flip.getAttribute(attribute)).toBe('true');
    expect(flip.querySelector('.control-spinner') !== null).toBe(state === 'pending');
  });

  it.each<[string, object, object, number]>([
    ['stayed as it was', {}, {}, 1],
    ['was turned off meanwhile', {}, { checked: false }, 0],
    ['took no tap when pressed', { disabled: true }, {}, 0],
  ])('flips what was seen as the finger went down: it %s', async (_, before, after, flips) => {
    const toggle = toggleOf();
    const root = await show({ ...toggle, ...before });
    const flip = () => root.querySelector<HTMLElement>('[role="switch"]')!;
    const tap = () => flip().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    flip().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await mount(<EntryRow label="17:30" note="Whole home" selected dim={false} toggle={{ ...toggle, ...after }} onOpen={vi.fn()} />, root);
    tap();
    expect(toggle.onToggle).toHaveBeenCalledTimes(flips);
    // The next tap is a new one.
    tap();
    expect(toggle.onToggle).toHaveBeenCalledTimes(flips + 1);
  });

  it('without a switch says what stands in its place', async () => {
    const root = await show(null);
    expect([root.querySelectorAll('button').length, root.querySelector('.entry-aside')!.textContent]).toEqual([1, 'On']);
  });
});

const timed = (more: Partial<ListRow> = {}) =>
  row('t', {
    options: [{ option: '1', label: 'First' }, { option: '2', label: 'At a time', timed: 'time' }],
    ...more,
  });

const onChoose = vi.fn<(key: string, option: string, time?: string) => void>();
const onRetry = vi.fn<(key: string) => void>();
type Props = { rows: ListRow[]; blocked?: boolean; line?: string | null; plain?: boolean };
/** Two lists that share the open row, as the sections of a tab do. */
function Lists({ rows, ...more }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const shared = { t, open, onOpen: setOpen, onChoose, onRetry, ...more };
  return (
    <>
      <SettingList rows={rows.slice(0, 1)} {...shared} />
      <SettingList rows={rows.slice(1)} {...shared} />
    </>
  );
}

let root: HTMLElement;
const show = async (...rows: ListRow[]) => {
  root = await mount(<Lists rows={rows} />);
};
const again = (rows: ListRow[], more: Omit<Props, 'rows'> = {}) => act(() => render(<Lists rows={rows} {...more} />, root));
const head = (index = 0) => root.querySelectorAll<HTMLElement>('.setting-row')[index];
const tap = (element: Element) => act(() => (element as HTMLElement).click());
const values = () => [...root.querySelectorAll<HTMLButtonElement>('.setting-list-option')];
const glyph = (element: Element) => {
  const d = element.querySelector(':scope > svg.icon:last-child path')?.getAttribute('d');
  return (Object.keys(ICONS) as IconName[]).find((name) => ICONS[name] === d);
};
const input = () => root.querySelector<HTMLInputElement>('input[type="time"]');
const ends = () => [...root.querySelectorAll<HTMLInputElement>('.setting-time label input')];
const set = () => root.querySelector<HTMLButtonElement>('.setting-time button')!;
const type = (time: string, field = input()!) =>
  act(() => {
    field.value = time;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const key = (element: Element, name: string) =>
  act(() => void element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));

describe('SettingList', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    onChoose.mockClear();
    onRetry.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('a row opens its values under it, one at a time also across lists', async () => {
    await show(row('a'), row('b'));
    expect(head().tagName).toBe('BUTTON');
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(glyph(head())).toBe('next');
    await tap(head());
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(glyph(head())).toBe('collapse');
    expect(root.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Row a');
    // The note is part of the button, and the one set has the check.
    expect(values().map((one) => [one.textContent, one.getAttribute('aria-pressed'), glyph(one)])).toEqual([
      ['FirstWhat it means.', 'true', 'chosen'],
      ['Second', 'false', undefined],
    ]);
    expect(texts(root, '.setting-option-note')).toEqual(['What it means.']);
    await tap(head(1));
    expect([head(0), head(1)].map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    await tap(head(1));
    expect(values()).toEqual([]);
  });

  it('a tap on a value applies it and closes the row, with the focus back on it', async () => {
    await show(row('a'), row('b'));
    await tap(head(1));
    values()[1].focus();
    await tap(values()[1]);
    expect(onChoose.mock.calls).toEqual([['b', '2', undefined]]);
    expect(values()).toEqual([]);
    expect(document.activeElement).toBe(head(1));
  });

  it('Esc closes the open row, with the focus back on it, and nothing else hears it', async () => {
    await show(row('a'));
    const heard = vi.fn();
    root.addEventListener('keydown', heard);
    await key(head(), 'Escape');
    // A closed row has nothing to close.
    expect(heard).toHaveBeenCalledTimes(1);
    await tap(head());
    values()[1].focus();
    await key(values()[1], 'a');
    expect(values()).toHaveLength(2);
    await key(values()[1], 'Escape');
    expect(values()).toEqual([]);
    expect(document.activeElement).toBe(head());
    expect(heard).toHaveBeenCalledTimes(2);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('a row without options is plain, with its value', async () => {
    await show(row('a', { options: [] }));
    expect(head().tagName).toBe('DIV');
    expect(head().textContent).toBe('Row aFirst');
    expect(head().querySelector('svg')).toBeNull();
    await tap(head());
    expect(values()).toEqual([]);
  });

  it('a row being read is dimmed and no button', async () => {
    await show(row('a', { stands: 'reading', value: '–', options: [], current: null }));
    expect(head().tagName).toBe('DIV');
    expect(head().classList.contains('dim')).toBe(true);
    await tap(head());
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('a row not read asks for its value and opens nothing; the focus stays on it until its value is there', async () => {
    const unread = row('a', { stands: 'unread', value: 'Not read', options: [], current: null });
    await show(unread);
    expect(head().tagName).toBe('BUTTON');
    expect(head().hasAttribute('aria-expanded')).toBe(false);
    expect(glyph(head())).toBe('readAgain');
    head().focus();
    await tap(head());
    expect(onRetry.mock.calls).toEqual([['a']]);
    expect(values()).toEqual([]);
    await again([row('a', { stands: 'reading', value: '–', options: [], current: null })]);
    expect(document.activeElement).toBe(head());
    expect(head().tagName).toBe('DIV');
    await again([row('a')]);
    expect(document.activeElement).toBe(head());
    expect(head().tagName).toBe('BUTTON');
  });

  it('takes no focus that is elsewhere', async () => {
    await show(row('a', { stands: 'unread', value: 'Not read', options: [] }));
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await again([row('a', { stands: 'reading', value: '–', options: [] })]);
    expect(document.activeElement).toBe(other);
  });

  it('while blocked the rows keep their values, dimmed, neither open nor ask, and an open one closes for good', async () => {
    const rows = [row('a'), row('b', { stands: 'unread', value: 'Not read', options: [] })];
    await show(...rows);
    await tap(head());
    values()[1].focus();
    await again(rows, { blocked: true });
    expect(values()).toEqual([]);
    expect(document.activeElement).toBe(head());
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings: the open row %s closed (%s)', 'a', 'blocked');
    expect([head(0), head(1)].map((one) => [one.getAttribute('aria-disabled'), one.classList.contains('dim')])).toEqual([
      ['true', true],
      ['true', true],
    ]);
    expect(texts(root, '.setting-value')).toEqual(['First', 'Not read']);
    await tap(head(0));
    await tap(head(1));
    expect(values()).toEqual([]);
    expect(onRetry).not.toHaveBeenCalled();
    await again(rows);
    expect(values()).toEqual([]);
  });

  it('a switch is one button that says whether it is on, and changes at the tap', async () => {
    await show(onOff());
    expect(head().tagName).toBe('BUTTON');
    expect([head().getAttribute('role'), head().getAttribute('aria-checked'), head().hasAttribute('aria-expanded')]).toEqual([
      'switch', 'false', false,
    ]);
    // Its name and what it does; the track stands for the value.
    expect(head().textContent).toBe('Row sWhat it does.');
    expect(head().querySelector('.setting-switch')).not.toBeNull();
    await tap(head());
    expect(onChoose.mock.calls).toEqual([['s', '1', undefined]]);
    expect(values()).toEqual([]);
    await again([onOff({ current: '1', value: 'On' })]);
    expect(head().getAttribute('aria-checked')).toBe('true');
    await tap(head());
    expect(onChoose.mock.lastCall).toEqual(['s', '0', undefined]);
  });

  it('a switch on its way shows the new value with the ring, and a second tap turns it back', async () => {
    await show(onOff({ value: 'On', pending: { option: '1', sending: true } }));
    expect([head().getAttribute('aria-checked'), head().getAttribute('aria-busy')]).toEqual(['true', 'true']);
    expect(head().querySelector('.control-spinner')).not.toBeNull();
    await tap(head());
    expect(onChoose.mock.calls).toEqual([['s', '0', undefined]]);
  });

  it.each<[string, Partial<ListRow>, boolean]>([
    ['without options', { options: [] }, false],
    ['with the controls hidden', {}, true],
  ])('a switch %s says its value in words', async (_, more, plain) => {
    root = await mount(<Lists rows={[onOff(more)]} plain={plain} />);
    expect(head().tagName).toBe('DIV');
    expect(head().hasAttribute('role')).toBe(false);
    expect(texts(root, '.setting-value')).toEqual(['Off']);
    await tap(head());
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('a switch not read asks for its value, being read is no button', async () => {
    await show(onOff({ stands: 'unread', value: 'Not read', options: [], current: null }));
    expect([head().tagName, head().hasAttribute('role')]).toEqual(['BUTTON', false]);
    await tap(head());
    expect(onRetry.mock.calls).toEqual([['s']]);
    expect(onChoose).not.toHaveBeenCalled();
    await again([onOff({ stands: 'reading', value: '–', options: [], current: null })]);
    expect(head().tagName).toBe('DIV');
    // Only a list keeps the place of its chevron.
    expect(head().querySelector('svg')).toBeNull();
    await again([row('a', { stands: 'reading', value: '–', options: [], current: null })]);
    expect(glyph(head())).toBe('next');
  });

  /** A press and the click it ends in, with what comes between them. */
  const press = async (by: 'pointer' | 'key', between: () => unknown = () => {}) => {
    await act(() => void head().dispatchEvent(
      by === 'pointer' ? new Event('pointerdown', { bubbles: true }) : new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
    ));
    await between();
    await act(() => void head().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: by === 'pointer' ? 1 : 0 })));
  };

  it.each(['pointer', 'key'] as const)('a tap (%s) means the opposite of what the row showed as it was pressed', async (by) => {
    const on = onOff({ current: '1', value: 'On' });
    await show(onOff());
    // It went on meanwhile, as the user meant: nothing is left to send.
    await press(by, () => again([on]));
    expect(onChoose).not.toHaveBeenCalled();
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: a tap on %s ignored (it changed under the finger)', 's',
    );
    // The next press starts from what is shown now.
    await press(by);
    expect(onChoose.mock.calls).toEqual([['s', '0', undefined]]);
    // One that nothing was pressed for goes by what is shown.
    await press(by, () => tap(head()));
    expect(onChoose.mock.calls.map(([, option]) => option)).toEqual(['0', '0', '0']);
  });

  // Also one whose last value is still known: it is not shown.
  const UNREAD = onOff({ stands: 'unread', value: 'Not read', options: [], current: '0' });

  it.each(['pointer', 'key'] as const)('a tap (%s) on a row not read changes nothing when its value came before the click', async (by) => {
    await show(UNREAD);
    await press(by, () => again([onOff()]));
    expect([onChoose.mock.calls, onRetry.mock.calls]).toEqual([[], []]);
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: a tap on %s ignored (it had no value when pressed)', 's',
    );
    // Assistive technology presses nothing first: that click goes by what is shown.
    await tap(head());
    expect(onChoose.mock.calls).toEqual([['s', '1', undefined]]);
  });

  it.each([
    ['not read', UNREAD],
    ['blocked', onOff({ blocked: true })],
  ])('a key on a row that is %s leaves nothing for a later click', async (_, before) => {
    await show(before);
    await press('key');
    expect(onChoose).not.toHaveBeenCalled();
    await again([onOff({ current: '1', value: 'On' })]);
    await tap(head());
    expect(onChoose.mock.calls).toEqual([['s', '0', undefined]]);
  });

  it('a held Enter on a switch clicks once', async () => {
    await show(onOff());
    const down = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
      head().dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([down(false), down(true)]).toEqual([false, true]);
  });

  it('a blocked row is dimmed with its value and takes no tap, the others do', async () => {
    const rows = [onOff({ current: '1', value: 'On' }), row('a'), row('b')];
    await show(...rows);
    await tap(head(1));
    await again([{ ...rows[0], blocked: true }, { ...rows[1], blocked: true }, rows[2]], { line: 'Why.' });
    // The open one closes.
    expect(values()).toEqual([]);
    expect([head(0), head(1), head(2)].map((one) => [one.getAttribute('aria-disabled'), one.classList.contains('dim')])).toEqual([
      ['true', true],
      ['true', true],
      [null, false],
    ]);
    expect(head(0).getAttribute('aria-checked')).toBe('true');
    expect(root.querySelector('.setting-list')!.firstElementChild!.textContent).toBe('Why.');
    await tap(head(0));
    await tap(head(1));
    expect(onChoose).not.toHaveBeenCalled();
    expect(values()).toEqual([]);
    await tap(head(2));
    expect(values()).toHaveLength(2);
  });

  it('a blocked row not read may still ask, unless all wait', async () => {
    const unread = onOff({ stands: 'unread', value: 'Not read', options: [], current: null, blocked: true });
    await show(unread);
    expect([head().getAttribute('aria-disabled'), head().classList.contains('dim')]).toEqual([null, false]);
    await tap(head());
    expect(onRetry).toHaveBeenCalledTimes(1);
    await again([unread], { blocked: true });
    await tap(head());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('a push that leaves nothing to choose closes the row, and the focus stays on it', async () => {
    await show(row('a'));
    await tap(head());
    values()[1].focus();
    await again([row('a', { options: [] })]);
    expect(values()).toEqual([]);
    expect(document.activeElement).toBe(head());
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the open row %s closed (%s)',
      'a',
      'nothing to choose',
    );
  });

  it.each<[string, number, string[], string]>([
    ['the next row', 1, ['a', 'c'], 'c'],
    ['the next row, in the list after it', 0, ['b', 'c'], 'b'],
    ['the one before it where none is next', 2, ['a', 'b'], 'b'],
    ['the one before it, past one that went too', 2, ['a'], 'a'],
  ])('a row that goes gives its focus to %s', async (_, focused, left, next) => {
    await show(row('a'), row('b'), row('c'));
    const gone = ['a', 'b', 'c'][focused];
    head(focused).focus();
    await again(left.map((one) => row(one)));
    expect(document.activeElement).toBe(head(left.indexOf(next)));
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused row %s went; the focus goes to %s', gone, next,
    );
  });

  it('a row that goes leaves a focus that is elsewhere alone', async () => {
    await show(row('a'), row('b'), row('c'));
    head(0).focus();
    await again([row('a'), row('b')]);
    expect(document.activeElement).toBe(head(0));
  });

  it('a change that waits has the ring in its row and at its value, dimmed until it is sent', async () => {
    const waits = (sending: boolean) => row('a', { value: 'Second', pending: { option: '2', sending } });
    await show(waits(false));
    expect(head().getAttribute('aria-busy')).toBe('true');
    expect(head().querySelector('.control-spinner')?.classList.contains('waiting')).toBe(true);
    // Another one can be taken meanwhile.
    await tap(head());
    expect(values().map((one) => [one.getAttribute('aria-pressed'), one.getAttribute('aria-busy')])).toEqual([
      ['true', null],
      ['false', 'true'],
    ]);
    expect(values()[1].querySelector('.control-spinner.waiting')).not.toBeNull();
    await again([waits(true)]);
    expect(root.querySelectorAll('.control-spinner')).toHaveLength(2);
    expect(root.querySelector('.control-spinner.waiting')).toBeNull();
    // It is not dimmed: it still says what is wanted.
    await again([waits(true)], { blocked: true });
    expect(head().classList.contains('dim')).toBe(false);
  });

  it('a row may say under itself why it alone waits, for assistive technology too', async () => {
    await show(onOff({ blocked: true, line: 'Only in the app.' }), row('b'));
    expect(texts(root, '.setting-list > .control-note')).toEqual([]);
    const line = root.querySelector('.setting-item > .control-note')!;
    expect(line.textContent).toBe('Only in the app.');
    expect(line.previousElementSibling).toBe(head());
    expect(head().getAttribute('aria-describedby')).toBe(line.id);
    expect([head().classList.contains('dim'), head().ariaDisabled]).toEqual([true, 'true']);
    await tap(head());
    expect(onChoose).not.toHaveBeenCalled();
    // The row beside it says nothing and can be opened.
    expect(head(1).hasAttribute('aria-describedby')).toBe(false);
    await tap(head(1));
    expect(values()).toHaveLength(2);
  });

  describe('a setting with a slider', () => {
    const STEPS = ['10', '20', '30', '40', '50'];
    const slider = (more: Partial<ListRow> = {}) =>
      row('v', { kind: 'slider', value: '20%', current: '20', options: STEPS.map((option) => ({ option, label: `${option}%` })), ...more });
    const range = () => root.querySelector<HTMLInputElement>('input[type="range"]');
    const said = () => texts(root, '.setting-value')[0];

    it('opens it under the row, with its first and last step marked, and sends nothing', async () => {
      await show(slider(), row('b'));
      expect(range()).toBeNull();
      await tap(head());
      expect([range()!.value, range()!.ariaLabel, range()!.getAttribute('aria-valuetext')]).toEqual(['1', 'Row v', '20%']);
      expect(texts(root, '.setting-marks span')).toEqual(['10%', '50%']);
      expect([head().getAttribute('aria-expanded'), glyph(head()), values().length]).toEqual(['true', 'collapse', 0]);
      // One row at a time.
      await tap(head(1));
      expect(range()).toBeNull();
      expect(onChoose).not.toHaveBeenCalled();
    });

    it('the row says the step it is moved to, and it stays open as that is sent', async () => {
      await show(slider());
      await tap(head());
      await fire(range()!, 'pointerdown');
      await move(range()!, 3);
      expect(said()).toBe('40%');
      expect(onChoose).not.toHaveBeenCalled();
      await fire(range()!, 'pointerup');
      expect(onChoose.mock.calls).toEqual([['v', '40', undefined]]);
      await again([slider({ value: '40%', pending: { option: '40', sending: true } as ListRow['pending'] })]);
      expect([range()!.value, said()]).toEqual(['3', '40%']);
      await again([slider({ value: '40%', current: '40' })]);
      expect([range()!.value, said()]).toEqual(['3', '40%']);
      expect(onChoose).toHaveBeenCalledOnce();
    });

    it('a move that is closed with the row leaves the value of the vacuum', async () => {
      await show(slider());
      await tap(head());
      await fire(range()!, 'pointerdown');
      await move(range()!, 3);
      await again([slider({ blocked: true })]);
      expect([range(), said()]).toEqual([null, '20%']);
      expect(onChoose).not.toHaveBeenCalled();
    });

    it('Esc closes it and sends the step the keys moved it to', async () => {
      await show(slider());
      await tap(head());
      range()!.focus();
      await key(range()!, 'ArrowRight');
      await move(range()!, 2);
      expect(onChoose).not.toHaveBeenCalled();
      await key(range()!, 'Escape');
      expect(range()).toBeNull();
      expect(document.activeElement).toBe(head());
      expect(onChoose.mock.calls).toEqual([['v', '30', undefined]]);
    });

    it('starts from the step given where the value is none', async () => {
      await show(slider({ value: '33%', current: '33', start: '30' }));
      await tap(head());
      expect([range()!.value, range()!.getAttribute('aria-valuetext'), said()]).toEqual(['2', '33%', '33%']);
      expect(root.querySelector('.setting-slider.unset')).toBeNull();
    });

    it('without steps is a plain row, and with one it is marked once', async () => {
      await show(slider({ options: [] }), slider({ key: 'w', options: slider().options.slice(1, 2) }));
      expect(head().tagName).toBe('DIV');
      await tap(head(1));
      expect(texts(root, '.setting-marks span')).toEqual(['20%']);
    });
  });

  it('a switch without a choice is a plain row with its value', async () => {
    await show(onOff({ options: [], value: 'On', current: '1' }));
    expect([head().tagName, texts(head(), '.setting-value'), head().querySelector('.setting-switch')]).toEqual(['DIV', ['On'], null]);
  });

  it('plain rows show the values only', async () => {
    await show();
    await again([row('a'), row('b', { stands: 'unread', value: 'Not read' }), row('c', { stands: 'reading', value: '–' })], { plain: true });
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('svg')).toBeNull();
    expect(texts(root, '.setting-value')).toEqual(['First', 'Not read', '–']);
    await tap(head(1));
    expect(onRetry).not.toHaveBeenCalled();
  });

  describe('a value with a time', () => {
    it('opens its field; only Set sends it, and the check stays until then', async () => {
      await show(timed());
      await tap(head());
      expect(input()).toBeNull();
      expect(values()[1].getAttribute('aria-expanded')).toBe('false');
      expect(values()[0].hasAttribute('aria-expanded')).toBe(false);
      await tap(values()[1]);
      expect(values()[1].getAttribute('aria-expanded')).toBe('true');
      expect(onChoose).not.toHaveBeenCalled();
      expect(values().map((one) => one.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      expect(input()!.getAttribute('aria-label')).toBe('At a time');
      // Empty without a stored time: nothing to set yet.
      expect(input()!.value).toBe('');
      expect(set().getAttribute('aria-disabled')).toBe('true');
      await tap(set());
      expect(onChoose).not.toHaveBeenCalled();
      await type('06:30');
      expect(set().hasAttribute('aria-disabled')).toBe(false);
      await tap(set());
      expect(onChoose.mock.calls).toEqual([['t', '2', '06:30']]);
      expect(values()).toEqual([]);
      expect(document.activeElement).toBe(head());
    });

    it('starts from the stored time, and a push does not change what is typed', async () => {
      await show(timed({ time: '13:33' }));
      await tap(head());
      await tap(values()[1]);
      expect(input()!.value).toBe('13:33');
      await type('06:30');
      await again([timed({ time: '22:00' })]);
      expect(input()!.value).toBe('06:30');
      // Emptied by the user: not filled again.
      await type('');
      await again([timed({ time: '23:00' })]);
      expect(input()!.value).toBe('');
      expect(set().getAttribute('aria-disabled')).toBe('true');
    });

    it('is opened again by a tap on the value that is set', async () => {
      await show(timed({ current: '2', value: 'Daily at 13:33', time: '13:33' }));
      await tap(head());
      expect(input()).toBeNull();
      expect(glyph(values()[1])).toBe('chosen');
      await tap(values()[1]);
      expect(input()!.value).toBe('13:33');
      // Another value closes the row without it.
      await tap(values()[0]);
      expect(onChoose.mock.calls).toEqual([['t', '1', undefined]]);
    });
  });

  describe('a value with a period', () => {
    /** Off, or on in a period of `atLeast` minutes or more, from 22:00 to `to` where none is known. */
    const period = (more: Partial<ListRow> = {}, atLeast = 1, to = '07:00') =>
      row('p', {
        options: [
          { option: '0', label: 'Off' },
          { option: '1', label: 'At set hours', timed: { from: '22:00', to, atLeast } },
        ],
        current: '0',
        value: 'Off',
        ...more,
      });
    const typed = () => ends().map((field) => field.value);
    const said = () => root.querySelector('.setting-time [aria-live="polite"]')!.textContent;
    const waits = () => set().getAttribute('aria-disabled') === 'true';
    const openForm = async (...given: Parameters<typeof period>) => {
      await show(period(...given));
      await tap(head());
      await tap(values()[1]);
    };
    const enter = () => act(() => void root.querySelector('.setting-time')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));

    it('has a field for each end, named, and one Set that sends both in one text', async () => {
      await openForm();
      expect(texts(root, '.setting-time label')).toEqual(['From', 'To']);
      expect(root.querySelector('.setting-time')!.getAttribute('aria-label')).toBe('At set hours');
      expect(root.querySelectorAll('.setting-time button')).toHaveLength(1);
      expect([typed(), said(), waits()]).toEqual([['22:00', '07:00'], 'Ends the next day.', false]);
      expect(onChoose).not.toHaveBeenCalled();
      await type('13:05', ends()[0]);
      await type('15:30', ends()[1]);
      expect([said(), waits()]).toEqual(['', false]);
      await tap(set());
      expect(onChoose.mock.calls).toEqual([['p', '1', '13:05-15:30']]);
      expect(values()).toEqual([]);
      expect(document.activeElement).toBe(head());
    });

    it('starts from the hours of the vacuum, else from those of the setting', async () => {
      await openForm({ time: '21:30-06:15' });
      expect(typed()).toEqual(['21:30', '06:15']);
      root.remove();
      await openForm({}, 360, '06:00');
      expect(typed()).toEqual(['22:00', '06:00']);
    });

    it('a push does not change what is typed', async () => {
      await openForm({ time: '21:30-06:15' });
      await type('20:00', ends()[0]);
      await again([period({ time: '23:00-05:00' })]);
      expect(typed()).toEqual(['20:00', '06:15']);
    });

    it.each<[string, string, string, number, string, boolean]>([
      ['equal ends', '22:00', '22:00', 1, 'The start and the end must differ.', false],
      ['a minute', '22:00', '22:01', 1, '', true],
      ['a minute less than a day', '22:00', '21:59', 1, 'Ends the next day.', true],
      ['midnight as the end', '22:00', '00:00', 1, 'Ends the next day.', true],
      ['a minute too short', '08:00', '13:59', 360, 'At least 6 hours.', false],
      ['just long enough', '08:00', '14:00', 360, '', true],
      ['a minute too short across midnight', '22:00', '03:59', 360, 'At least 6 hours.', false],
      ['just long enough across midnight', '22:00', '04:00', 360, 'Ends the next day.', true],
      ['equal ends where they are too short too', '22:00', '22:00', 360, 'At least 6 hours.', false],
      ['no start', '', '07:00', 1, '', false],
      ['no end', '22:00', '', 360, '', false],
    ])('%s: %s to %s', async (_, from, to, atLeast, sentence, goes) => {
      await openForm({}, atLeast);
      await type(from, ends()[0]);
      await type(to, ends()[1]);
      expect([said(), waits()]).toEqual([sentence, !goes]);
      // Enter in a field and a tap on Set do the same.
      await enter();
      const sent = goes ? [['p', '1', `${from}-${to}`]] : [];
      expect(onChoose.mock.calls).toEqual(sent);
      if (!goes) {
        await tap(set());
        expect(onChoose).not.toHaveBeenCalled();
        expect(ends()).toHaveLength(2);
      }
    });

    it('in Polish', async () => {
      const pl = createTranslator('pl');
      expect((['settings.from', 'settings.to', 'settings.next_day', 'settings.same_ends'] as const).map((one) => pl(one))).toEqual([
        'Od', 'Do', 'Kończy się następnego dnia.', 'Początek i koniec muszą być różne.',
      ]);
      expect(pl('settings.at_least_hours', { n: 6 })).toBe('Co najmniej 6 godzin.');
    });
  });
});
