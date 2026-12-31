import { useRef } from 'preact/hooks';
import { mount, settle } from '../testing/fake-hass';
import { useListPlace, useOlderFocus } from './list-place';

/** A list of rows named by words, as those of a wet-dry vacuum, with "Show older" under it. */
function Rows({ ids, selected = null, returnTo = null, older = true }: {
  ids: string[];
  selected?: string | null;
  returnTo?: string | null;
  older?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useListPlace(root, { selected, returnTo });
  const asked = useOlderFocus(root, ids, older);
  return (
    <div class="history-scroll" style={{ overflowY: 'auto' }}>
      <div ref={root}>
        {ids.map((id) => (
          <button key={id} type="button" class="record" data-record={id}>
            {id}
          </button>
        ))}
        {older && (
          <button type="button" class="action" onClick={asked}>
            Show older
          </button>
        )}
      </div>
    </div>
  );
}

const focused = () => (document.activeElement as HTMLElement).dataset.record ?? document.activeElement!.textContent;

// The list shows 100 px, the rows are 60 px high.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const list = this.closest<HTMLElement>('.history-scroll')!;
    const index = [...list.querySelectorAll('.record')].indexOf(this);
    const top = index < 0 ? 0 : index * 60 - list.scrollTop;
    return { top, bottom: top + (index < 0 ? 100 : 60) } as DOMRect;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const ids = ['5-clean', '4-clean', '4-self_clean', '3-clean', '2-clean'];

// What the list of a robot does with them is tested with it (history.test.tsx).
describe('the place of a list whose rows are named by words', () => {
  it('gives a lost focus to the row that was opened, and shows that of the entry beside it', async () => {
    const root = await mount(<Rows ids={ids} returnTo="4-self_clean" selected="3-clean" />);
    expect(focused()).toBe('4-self_clean');
    expect(root.querySelector('.history-scroll')!.scrollTop).toBe(140);
  });

  it('keeps the row in sight where it is as another one comes above it', async () => {
    const root = await mount(<Rows ids={ids} />);
    const list = root.querySelector('.history-scroll')!;
    list.scrollTop = 70;
    await mount(<Rows ids={['6-clean', ...ids]} />, root);
    expect(list.scrollTop).toBe(130);
  });

  it('gives the focus of Show older to the first new row only when the button goes', async () => {
    const root = await mount(<Rows ids={ids} />);
    const older = root.querySelector<HTMLButtonElement>('.action')!;
    older.focus();
    await settle(() => older.click());
    await mount(<Rows ids={[...ids, '1-clean']} />, root);
    expect(focused()).toBe('Show older');
    await settle(() => older.click());
    await mount(<Rows ids={[...ids, '1-clean', '0-clean', '0-drying']} older={false} />, root);
    expect(focused()).toBe('0-clean');
  });
});
