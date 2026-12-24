import { mount, texts } from '../testing/fake-hass';
import { Question } from './question';

describe('a question before something that cannot be undone', () => {
  const show = async (more: Partial<Parameters<typeof Question>[0]> = {}) => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const root = await mount(
      <Question
        name="Delete" text="Delete it?" confirm="Yes" cancel="No" busy={false} sending={false}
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

  it('gives Cancel the focus where asked to', async () => {
    const { no } = await show({ autoFocus: true });
    expect(document.activeElement).toBe(no);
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
