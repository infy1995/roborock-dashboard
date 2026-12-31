import { mount, settle, texts } from '../testing/fake-hass';
import { EntryRow } from './entry-row';

const show = (props: Partial<Parameters<typeof EntryRow>[0]> = {}) =>
  mount(
    <EntryRow
      id="1797724513-clean"
      at="2026-12-19T08:01:13Z"
      when="09:01"
      title="6 min"
      source={
        <>
          <span class="one">Auto</span>
          <span class="two">done</span>
        </>
      }
      label="Clean at 09:01, all in words"
      {...props}
    />,
  );

afterEach(() => document.body.replaceChildren());

// What a row of a clean of a robot shows is tested with `RecordRow` (blocks.test.tsx).
describe('EntryRow', () => {
  it('takes a name for its entry, lines of its own under the title, and nothing at its end', async () => {
    const onOpen = vi.fn();
    const root = await show({ onOpen, current: true });
    const row = root.querySelector<HTMLButtonElement>('button.record')!;
    expect(row.dataset.record).toBe('1797724513-clean');
    expect(row.getAttribute('aria-label')).toBe('Clean at 09:01, all in words');
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.querySelector('time')!.getAttribute('datetime')).toBe('2026-12-19T08:01:13Z');
    expect(texts(row, '.secondary > span')).toEqual(['Auto', 'done']);
    expect(row.querySelector('.record-state, .record-chevron')).toBeNull();
    await settle(() => row.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('is plain text where it opens nothing, without a time that is not known', async () => {
    const root = await show({ at: null, class: 'runs' });
    const row = root.querySelector('.record')!;
    expect(row.tagName).toBe('DIV');
    expect(row.className).toBe('record runs');
    expect(row.querySelector('time')!.hasAttribute('datetime')).toBe(false);
  });
});
