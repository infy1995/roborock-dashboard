import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import { PartList, type PartAsk, type PartRowState } from './part-list';

describe('the list of parts whose rows open', () => {
  const PARTS = [{ key: 'one' }, { key: 'two' }] as const;
  const onConfirm = vi.fn();
  let root: HTMLElement;
  const view = (more: Partial<Parameters<typeof PartList<(typeof PARTS)[number]>>[0]> = {}) => (
    <PartList
      parts={PARTS}
      pending={null}
      sending={false}
      notice={null}
      t={createTranslator('en')}
      row={({ key }, { expanded, waiting, disabled, buttonRef, onToggle, children }) => (
        <li>
          <button
            type="button"
            ref={buttonRef}
            aria-expanded={expanded}
            aria-busy={waiting || undefined}
            aria-disabled={disabled || undefined}
            onClick={() => !disabled && onToggle()}
          >
            {key}
          </button>
          {children}
        </li>
      )}
      ask={({ key }): PartAsk => ({ name: 'Reset', text: `Reset ${key}?`, confirm: 'Yes', cancel: 'No', busy: false, onConfirm: () => onConfirm(key) })}
      {...more}
    />
  );
  const row = (name: string) => [...root.querySelectorAll<HTMLElement>('li > button')].find((one) => one.textContent === name)!;
  const tap = (node: HTMLElement) =>
    act(() => {
      node.focus();
      node.click();
    });
  const pills = () => [...root.querySelectorAll<HTMLElement>('.part-question button')];
  const open = () => texts(root, 'button[aria-expanded="true"]');
  afterEach(() => {
    onConfirm.mockClear();
    document.body.replaceChildren();
  });

  it('opens one row at a time, with what the caller says of it over the question', async () => {
    root = await mount(view({ about: ({ key }) => <p class="hint">About {key}</p> }));
    expect(open()).toEqual([]);
    await tap(row('one'));
    expect([open(), texts(root, '.part-tile > p'), texts(root, '.part-question p')]).toEqual([['one'], ['About one'], ['Reset one?']]);
    await tap(row('two'));
    expect([open(), texts(root, '.part-question p')]).toEqual([['two'], ['Reset two?']]);
    await tap(pills()[0]);
    expect(onConfirm.mock.calls).toEqual([['two']]);
  });

  it.each([
    ['Cancel', () => tap(pills()[1])],
    ['Esc', () => act(() => void pills()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))],
  ])('closes by %s, the focus back on the row', async (_, close) => {
    root = await mount(view());
    await tap(row('two'));
    pills()[0].focus();
    await close();
    expect([open(), texts(root, '.part-question')]).toEqual([[], []]);
    expect(document.activeElement).toBe(row('two'));
  });

  it('has a tile without a question where there is none to ask', async () => {
    root = await mount(view({ ask: () => null, about: () => <p>Hint</p> }));
    await tap(row('one'));
    expect([texts(root, '.part-tile'), pills()]).toEqual([['Hint'], []]);
  });

  it('keeps the question while the reset is sent, and closes it with the answer', async () => {
    root = await mount(view());
    await tap(row('one'));
    pills()[0].focus();
    await act(() => render(view({ pending: 'one', sending: true }), root));
    expect([open(), pills()[0].getAttribute('aria-busy'), row('one').getAttribute('aria-busy')]).toEqual([['one'], 'true', null]);
    expect(row('two').getAttribute('aria-disabled')).toBe('true');
    await act(() => render(view({ pending: 'one' }), root));
    expect([open(), row('one').getAttribute('aria-busy')]).toEqual([[], 'true']);
    expect(document.activeElement).toBe(row('one'));
  });

  it('closes where no row may be opened, with the focus on the plain row, and stays closed', async () => {
    root = await mount(view());
    await tap(row('two'));
    pills()[0].focus();
    const plain = ({ key }: { key: string }, { buttonRef, children }: PartRowState) => (
      <li>
        <div ref={buttonRef}>{key}</div>
        {children}
      </li>
    );
    await act(() => render(view({ opens: false, row: plain }), root));
    expect([open(), pills()]).toEqual([[], []]);
    expect(document.activeElement!.outerHTML).toBe('<div tabindex="-1">two</div>');
    await act(() => render(view(), root));
    expect([open(), document.activeElement]).toEqual([[], row('two')]);
  });

  it('says the notice under its row, unless that row is open', async () => {
    root = await mount(view({ notice: { part: 'two', text: 'It failed.' } }));
    expect(root.querySelector('.part-notice')!.previousElementSibling).toBe(row('two'));
    expect(texts(root, '.part-notice')).toEqual(['It failed.']);
    await tap(row('two'));
    expect(texts(root, '.part-notice')).toEqual([]);
  });

  it('closes the row that a new notice with an id is of, not for the one it was opened under', async () => {
    const said = (part: 'one' | 'two', id?: number) => view({ notice: { part, text: 'It failed.', id } });
    root = await mount(said('two', 1));
    await tap(row('two'));
    await act(() => render(said('two', 1), root));
    expect(open()).toEqual(['two']);
    await act(() => render(said('one', 2), root));
    expect(open()).toEqual(['two']);
    await act(() => render(said('two', 3), root));
    expect([open(), texts(root, '.part-notice')]).toEqual([[], ['It failed.']]);
    expect(document.activeElement).toBe(row('two'));
  });

  it('keeps an open row as a notice without an id comes', async () => {
    root = await mount(view());
    await tap(row('two'));
    await act(() => render(view({ notice: { part: 'two', text: 'It failed.' } }), root));
    expect(open()).toEqual(['two']);
  });

  it('scrolls the tile of the row that opens into view, only with `reveals`', async () => {
    // jsdom has no scrolling: what is asked of the browser is all there is to see.
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      root = await mount(view());
      await tap(row('one'));
      expect(scroll).not.toHaveBeenCalled();
      await tap(row('one'));
      await act(() => render(view({ reveals: true }), root));
      await tap(row('two'));
      expect(scroll.mock.contexts).toEqual([root.querySelector('.part-tile')]);
      expect(scroll.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
      // Closing it, and what comes while it stays open, move nothing.
      await act(() => render(view({ reveals: true, pending: 'two', sending: true }), root));
      await act(() => render(view({ reveals: true }), root));
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});
