import { render } from 'preact';
import { act } from 'preact/test-utils';
import { mount, texts } from '../testing/fake-hass';
import { Question } from './question';

describe('a question before something that cannot be undone', () => {
  const show = async (more: Partial<Parameters<typeof Question>[0]> = {}) => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const root = await mount(
      <Question
        about="one" name="Delete" text="Delete it?" confirm="Yes" cancel="No" busy={false} sending={false}
        onConfirm={onConfirm} onCancel={onCancel} {...more}
      />,
    );
    const [yes, no] = root.querySelectorAll('button');
    return { root, yes, no, onConfirm, onCancel };
  };
  afterEach(() => document.body.replaceChildren());

  it('has a name, a sentence and two answers', async () => {
    const { root, yes, no, onConfirm, onCancel } = await show();
    expect(root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Delete');
    expect([texts(root, 'p'), texts(root, 'button')]).toEqual([['Delete it?'], ['Yes', 'No']]);
    expect(document.activeElement).toBe(document.body);
    yes.click();
    expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 0]);
    no.click();
    expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 1]);
  });

  it('has the look of what is lost for good where it says so, else the tint', async () => {
    const plain = await show();
    const danger = await show({ danger: true, icon: 'delete' });
    const look = ({ yes }: typeof plain) => [yes.classList.contains('part-reset'), yes.classList.contains('danger')];
    expect([look(plain), look(danger)]).toEqual([[true, false], [false, true]]);
    expect([plain.yes.querySelector('svg'), danger.yes.querySelector('svg')]).toEqual([null, expect.anything()]);
  });

  it('gives Cancel the focus where asked to', async () => {
    const { no } = await show({ autoFocus: true });
    expect(document.activeElement).toBe(no);
  });

  describe('right after it appeared', () => {
    const IGNORED = 'roborock-dashboard-card: question: a tap right after it appeared ignored';
    let now: number;
    let debug: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());
    // A pointer counts its clicks, a key does not.
    const tap = (button: Element) =>
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    it('takes no tap on what cannot be undone, for half a second', async () => {
      const { yes, no, onConfirm, onCancel } = await show();
      now += 499;
      tap(yes);
      expect(onConfirm).not.toHaveBeenCalled();
      expect(debug.mock.calls).toEqual([[IGNORED]]);
      // It looks as it always does.
      expect([yes.getAttribute('aria-disabled'), yes.getAttribute('aria-busy')]).toEqual([null, null]);
      tap(no);
      expect(onCancel).toHaveBeenCalledOnce();
      now += 1;
      tap(yes);
      expect(onConfirm).toHaveBeenCalledOnce();
      expect(debug).toHaveBeenCalledOnce();
    });

    it('takes a key at once: that is pressed on the button it means', async () => {
      const { yes, onConfirm } = await show();
      yes.click();
      expect(onConfirm).toHaveBeenCalledOnce();
      expect(debug).not.toHaveBeenCalled();
    });

    it('begins anew for something else, not for a draw of the same', async () => {
      const onConfirm = vi.fn();
      const root = document.body.appendChild(document.createElement('div'));
      const draw = (about: string, busy = false) =>
        act(() =>
          render(
            <Question
              about={about} name="Delete" text="Delete it?" confirm="Yes" cancel="No" busy={busy} sending={false}
              onConfirm={onConfirm} onCancel={() => {}}
            />,
            root,
          ),
        );
      await draw('one');
      const yes = root.querySelector('button')!;
      now += 400;
      await draw('one', true);
      await draw('one');
      now += 100;
      tap(yes);
      expect(onConfirm).toHaveBeenCalledTimes(1);
      await draw('two');
      expect(root.querySelector('button')).toBe(yes);
      now += 499;
      tap(yes);
      expect(onConfirm).toHaveBeenCalledTimes(1);
      now += 1;
      tap(yes);
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });
  });

  it('waits for what is on its way: with a ring for its own, else only dimmed', async () => {
    const own = await show({ busy: true, sending: true });
    expect([own.yes.getAttribute('aria-busy'), own.yes.getAttribute('aria-disabled')]).toEqual(['true', null]);
    expect(own.no.getAttribute('aria-disabled')).toBe('true');
    own.no.click();
    expect(own.onCancel).not.toHaveBeenCalled();
    const other = await show({ busy: true });
    expect([other.yes.getAttribute('aria-busy'), other.yes.getAttribute('aria-disabled')]).toEqual([null, 'true']);
    other.no.click();
    expect(other.onCancel).toHaveBeenCalledOnce();
  });
});
