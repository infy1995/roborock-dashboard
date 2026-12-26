import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { Controls } from '../../data/controls';
import type { Part, PartKey } from '../../data/facts';
import { createTranslator } from '../../i18n';
import { stationControls } from '../../testing/controls';
import { mount, texts } from '../../testing/fake-hass';
import { Parts } from './parts';

/** Everything core can tell of them. */
const ALL: Part[] = [
  { key: 'filter', percent: 93, used: 1234, life: 15820, left: 0.922, hoursLeft: null, text: null, overdue: false, soon: false },
  { key: 'side_brush', percent: 0, used: 210, life: 200, left: 0, hoursLeft: null, text: null, overdue: true, soon: false },
  { key: 'dock_brush', percent: 71, used: null, life: 300, left: 0.704, hoursLeft: null, text: null, overdue: false, soon: false },
  // A dock part in a unit without a bar: no share and no words.
  { key: 'strainer', percent: null, used: null, life: 150, left: null, hoursLeft: null, text: null, overdue: false, soon: false },
  // A part in a unit without a bar keeps the words of Home Assistant.
  { key: 'sensor', percent: null, used: null, life: 30, left: null, hoursLeft: null, text: '3 weeks', overdue: false, soon: false },
];

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const title = (root: ParentNode) => root.querySelector('h3')?.textContent;
const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.part')].map((row) => [...row.children].map((cell) => cell.textContent));
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

describe('the parts', () => {
  const parts = (all: readonly Part[], language = 'en') =>
    mount(<Parts parts={all} controls={null} t={createTranslator(language)} language={language} />);

  it('show each part with what is left, as the app does', async () => {
    const root = await parts(ALL);
    expect(title(root)).toBe('Parts');
    // As the app: name and share left, the hours used, and a bar; an overdue part
    // says so and has an empty bar; the dock's parts count uses, not hours.
    expect(rows(root)).toEqual([
      // The one that is due comes first.
      ['', 'Side brushused 210 h of 200 h', 'Replace', '', ''],
      // Then those in a unit without a share: of the dock's no words either.
      ['', 'Dock strainer', 'no data', ''],
      ['', 'Sensors3 weeks left', 'no data', ''],
      ['', 'Filter14,586 of 15,820 h left', '93%', '', ''],
      ['', 'Dock brush', '71%', '', ''],
    ]);
    const bars = [...root.querySelectorAll<HTMLElement>('.part-bar')];
    expect(bars.map((bar) => bar.style.getPropertyValue('--left'))).toEqual(['0', '0.922', '0.704']);
    expect(bars.every((bar) => bar.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(root.querySelector('.part-left.replace')?.textContent).toBe('Replace');
    // Nothing that changes anything.
    expect(root.querySelector('button:not(.part)')).toBeNull();
  });

  it('name the strainer a tray when the dock has one', async () => {
    const strainer = { ...ALL[0], key: 'strainer' as const };
    const plain = await mount(<Parts parts={[strainer]} controls={null} t={createTranslator('en')} language="en" />);
    expect(texts(plain, '.part-name')).toEqual(['Dock strainer']);
    const tray = await mount(<Parts parts={[strainer]} controls={null} tray t={createTranslator('en')} language="en" />);
    expect(texts(tray, '.part-name')).toEqual(['Cleaning tray']);
  });

  it('speak Polish', async () => {
    const root = await parts(ALL, 'pl');
    expect(title(root)).toBe('Części');
    expect(rows(root).map((row) => row.slice(1, 3))).toEqual([
      ['Szczotka bocznazużycie 210 h z 200 h', 'Wymień'],
      ['Sitko stacji', 'brak danych'],
      ['Czujnikizostało 3 weeks', 'brak danych'],
      ['Filtrzostało 14\u00a0586 z 15\u00a0820 h', '93%'],
      ['Szczotka stacji', '71%'],
    ]);
  });

  it('name every part', async () => {
    const root = await parts(
      (['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'] as const).map(
        (key) => ({ key, percent: 25, used: null, life: 100, left: 0.25, hoursLeft: null, text: null, overdue: false, soon: false }),
      ),
    );
    expect(texts(root, '.part-name')).toEqual([
      'Filter',
      'Main brush',
      'Side brush',
      'Sensors',
      'Dock brush',
      'Dock strainer',
    ]);
    expect(texts(root, '.part-left')).toEqual(Array(6).fill('25%'));
  });

  it('show one whose sensor has no value, after those due and due soon', async () => {
    const made = (key: PartKey, more: Partial<Part> = {}): Part => ({ ...ALL[0], key, used: null, percent: 50, left: 0.5, ...more });
    const all = [made('filter'), made('main_brush', { percent: 0, left: 0, overdue: true }), made('strainer', { percent: 15, left: 0.15, soon: true })];
    const shown = async (language: string) =>
      rows(await mount(<Parts parts={all} unread={['side_brush']} controls={null} t={createTranslator(language)} language={language} />));
    expect((await shown('en')).map((row) => row.slice(1))).toEqual([
      ['Main brush', 'Replace', '', ''],
      ['Dock strainerClean soon', '15%', '', ''],
      // No bar.
      ['Side brush', 'no data', ''],
      ['Filter', '50%', '', ''],
    ]);
    expect((await shown('pl'))[2].slice(1)).toEqual(['Szczotka boczna', 'brak danych', '']);
  });

  it('say that nothing is known of them while none has a value', async () => {
    for (const unread of [[], ['filter', 'sensor'] as const]) {
      const root = await mount(<Parts parts={[]} unread={unread} controls={null} t={createTranslator('en')} language="en" />);
      expect([title(root), rows(root)]).toEqual(['Parts', []]);
      expect(texts(root, '.control-note')).toEqual(['Home Assistant does not tell the state of the parts now.']);
    }
    expect(texts(await parts([], 'pl'), '.control-note')).toEqual(['Home Assistant nie podaje teraz stanu części.']);
    expect(texts(await parts(ALL), '.control-note')).toEqual([]);
  });
});

describe('the question before a part counter starts again', () => {
  const ask = 'Part replaced? The counter starts again, and this cannot be undone.';
  const made = (key: PartKey, percent = 50): Part => ({
    key, percent, used: 10, life: 100, left: percent / 100, hoursLeft: null, text: null, overdue: false, soon: percent <= 20,
  });
  const PARTS = [made('filter'), made('main_brush', 18), made('sensor'), made('strainer')];
  let root: HTMLElement;
  const view = (controls: Controls | null, parts: readonly Part[] = PARTS, language = 'en') => (
    <Parts parts={parts} controls={controls} t={createTranslator(language)} language={language} />
  );
  const again = (controls: Controls | null, parts?: readonly Part[]) => act(() => render(view(controls, parts), root));
  const row = (name: string) =>
    [...root.querySelectorAll<HTMLElement>('button.part')].find((one) => one.textContent!.startsWith(name))!;
  const tap = (node: HTMLElement) =>
    act(() => {
      node.focus();
      node.click();
    });
  const questions = () => texts(root, '.part-question p');
  const pills = () => [...root.querySelectorAll<HTMLElement>('.part-question button')];
  const open = () =>
    [...root.querySelectorAll('button.part[aria-expanded="true"] .part-name')].map((one) => one.textContent);

  it('opens under the row that was tapped, and says what it does', async () => {
    root = await mount(view(stationControls()));
    expect(root.querySelectorAll('button.part[aria-expanded="false"]')).toHaveLength(4);
    expect(questions()).toEqual([]);
    await tap(row('Filter'));
    expect(open()).toEqual(['Filter']);
    expect(questions()).toEqual([ask]);
    expect(row('Filter').parentElement!.querySelector('.part-question')).not.toBeNull();
    const group = root.querySelector('.part-question')!;
    expect([group.getAttribute('role'), group.getAttribute('aria-label')]).toEqual(['group', 'Reset the counter']);
    expect(pills().map((one) => one.textContent)).toEqual(['Reset the counter', 'Cancel']);
    // Opening asks the vacuum for nothing.
    expect(row('Main brush').classList.contains('soon')).toBe(true);
  });

  it.each([
    ['Cancel', () => tap(pills()[1])],
    ['a second tap', () => act(() => row('Sensors').click())],
    [
      'Esc',
      () => act(() => void pills()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))),
    ],
  ])('closes by %s, the focus back on the row, and nothing is sent', async (_, close) => {
    const controls = stationControls();
    root = await mount(view(controls));
    // Not the first row, which takes a focus that got lost.
    await tap(row('Sensors'));
    pills()[0].focus();
    await close();
    expect(questions()).toEqual([]);
    expect(open()).toEqual([]);
    expect(document.activeElement).toBe(row('Sensors'));
    expect(controls.resetPart).not.toHaveBeenCalled();
  });

  it('keeps an Esc that closed it to itself, and leaves any other key and a closed list alone', async () => {
    root = await mount(view(stationControls()));
    const outside = vi.fn();
    document.body.addEventListener('keydown', outside);
    const key = (name: string) =>
      act(() => void row('Filter').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
    await key('Escape');
    expect(outside).toHaveBeenCalledTimes(1);
    await tap(row('Filter'));
    await key('a');
    expect(outside).toHaveBeenCalledTimes(2);
    expect(open()).toEqual(['Filter']);
    await key('Escape');
    expect(outside).toHaveBeenCalledTimes(2);
    document.body.removeEventListener('keydown', outside);
  });

  it('is open for one part at a time', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Filter'));
    await tap(row('Main brush'));
    expect(open()).toEqual(['Main brush']);
    expect(questions()).toHaveLength(1);
  });

  it.each([
    ['Sensors', 'sensor'],
    ['Dock strainer', 'strainer'],
  ] as const)('asks whether the %s were cleaned', async (name, key) => {
    const controls = stationControls();
    root = await mount(view(controls));
    await tap(row(name));
    expect(questions()).toEqual(['Part cleaned? The counter starts again, and this cannot be undone.']);
    await tap(pills()[0]);
    expect(vi.mocked(controls.resetPart).mock.calls).toEqual([[key]]);
  });

  it('speaks Polish', async () => {
    root = await mount(view(stationControls(), PARTS, 'pl'));
    await tap(row('Filtr'));
    expect(questions()).toEqual(['Część wymieniona? Licznik zacznie od nowa i nie da się tego cofnąć.']);
    expect(pills().map((one) => one.textContent)).toEqual(['Wyzeruj licznik', 'Anuluj']);
    await tap(row('Czujniki'));
    expect(questions()).toEqual(['Część wyczyszczona? Licznik zacznie od nowa i nie da się tego cofnąć.']);
  });

  it('shows on the row that its reset is sent after the group was left, as its question is closed then', async () => {
    root = await mount(view(stationControls([], { busy: true, pendingPart: 'filter', partSending: true })));
    expect(questions()).toEqual([]);
    expect(row('Filter').getAttribute('aria-busy')).toBe('true');
    expect(row('Filter').querySelector(':scope > .control-spinner')).not.toBeNull();
    expect(row('Sensors').getAttribute('aria-busy')).toBeNull();
  });

  it('stays while the reset is sent, then closes and the row waits for its value', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Filter'));
    pills()[0].focus();
    const sending = stationControls([], { busy: true, pendingPart: 'filter', partSending: true });
    await again(sending);
    expect(pills()[0].getAttribute('aria-busy')).toBe('true');
    expect(pills()[0].querySelector('.control-spinner')).not.toBeNull();
    expect(row('Filter').getAttribute('aria-busy')).toBeNull();
    expect(pills()[0].getAttribute('aria-disabled')).toBeNull();
    expect(pills()[1].getAttribute('aria-disabled')).toBe('true');
    // Neither Cancel, Esc, the row nor another row takes it away.
    await act(() => pills()[1].click());
    await act(() => void pills()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(() => row('Filter').click());
    await act(() => row('Sensors').click());
    expect(open()).toEqual(['Filter']);
    await again(stationControls([], { busy: true, pendingPart: 'filter' }));
    expect(questions()).toEqual([]);
    expect(document.activeElement).toBe(row('Filter'));
    expect(row('Filter').getAttribute('aria-busy')).toBe('true');
    // The ring stands in the place of the chevron, so that nothing moves.
    expect(row('Filter').querySelector('.part-left .control-spinner')).toBeNull();
    const ring = row('Filter').querySelector(':scope > .control-spinner')!;
    expect([ring.getAttribute('width'), row('Filter').querySelectorAll(':scope > .icon').length]).toEqual(['20', 2]);
    await act(() => row('Filter').click());
    expect(questions()).toEqual([]);
    await again(stationControls());
    expect(row('Filter').getAttribute('aria-busy')).toBeNull();
    expect(row('Filter').querySelector('.control-spinner')).toBeNull();
  });

  it('is back with its row, when that was gone for a moment while the reset is sent', async () => {
    const sending = () => stationControls([], { busy: true, pendingPart: 'sensor', partSending: true });
    root = await mount(view(stationControls()));
    await tap(row('Sensors'));
    await again(sending());
    await again(sending(), PARTS.slice(0, 2));
    expect(questions()).toEqual([]);
    await again(sending());
    expect(open()).toEqual(['Sensors']);
    // Gone again as the answer comes: closed for good.
    await again(sending(), []);
    await again(stationControls(), []);
    await again(stationControls());
    expect(open()).toEqual([]);
  });

  it('closes on an answer without taking the focus from elsewhere', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Filter'));
    await again(stationControls([], { busy: true, pendingPart: 'filter', partSending: true }));
    row('Sensors').focus();
    await again(stationControls());
    expect(questions()).toEqual([]);
    expect(document.activeElement).toBe(row('Sensors'));
  });

  it('waits while another control does: Reset is dimmed, Cancel is not', async () => {
    root = await mount(view(stationControls([], { busy: true })));
    await tap(row('Filter'));
    expect(pills().map((one) => one.getAttribute('aria-disabled'))).toEqual(['true', null]);
    expect(pills()[0].getAttribute('aria-busy')).toBeNull();
  });

  it('goes with its part, and a focus in it goes to the first row', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Sensors'));
    pills()[1].focus();
    await again(stationControls(), PARTS.slice(0, 2));
    expect(questions()).toEqual([]);
    expect(document.activeElement).toBe(row('Main brush'));
    expect(lines()).toEqual(['roborock-dashboard-card: parts: the focused row went; focus to the first one']);
    await again(stationControls());
    expect(questions()).toEqual([]);
  });

  it('keeps the focus on its row, or in its question, as the row moves in the order', async () => {
    // Due soon now, it moves over the filter, under the main brush.
    const moved = [made('filter'), made('main_brush', 18), made('sensor', 15), made('strainer')];
    root = await mount(view(stationControls()));
    row('Sensors').focus();
    await again(stationControls(), moved);
    expect(texts(root, '.part-name')).toEqual(['Main brush', 'Sensors', 'Filter', 'Dock strainer']);
    expect(document.activeElement).toBe(row('Sensors'));
    expect(lines()).toEqual(['roborock-dashboard-card: parts: the focused row moved; it keeps the focus']);
    await tap(row('Sensors'));
    pills()[1].focus();
    await again(stationControls());
    expect(document.activeElement).toBe(pills()[1]);
  });

  it('gives its focus back to its row, when that moves with the answer', async () => {
    const others = [made('filter'), made('main_brush'), made('strainer')];
    const due = [...others, { ...made('sensor', 0), overdue: true, soon: false }];
    root = await mount(view(stationControls(), due));
    await tap(row('Sensors'));
    pills()[0].focus();
    await again(stationControls([], { busy: true, pendingPart: 'sensor', partSending: true }), due);
    await again(stationControls(), [...others, made('sensor', 100)]);
    expect(questions()).toEqual([]);
    expect(texts(root, '.part-name')).toEqual(['Filter', 'Main brush', 'Dock strainer', 'Sensors']);
    expect(document.activeElement).toBe(row('Sensors'));
  });

  it('is no place for the focus of another row that went: that goes to the first row', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Main brush'));
    row('Sensors').focus();
    await again(stationControls(), PARTS.slice(0, 2));
    expect(open()).toEqual(['Main brush']);
    expect(document.activeElement).toBe(row('Main brush'));
    expect(lines()).toEqual(['roborock-dashboard-card: parts: the focused row went; focus to the first one']);
  });

  it('says under its own row that the reset failed, and leaves the name and the focus of the row alone', async () => {
    const text = "The vacuum didn't confirm the reset. Check whether the value changed.";
    const failed = stationControls([], { notices: [text], resetNotice: { part: 'sensor', text } });
    root = await mount(view(stationControls()));
    await tap(row('Sensors'));
    pills()[0].focus();
    await again(stationControls([], { busy: true, pendingPart: 'sensor', partSending: true }));
    const name = row('Sensors').textContent;
    await again(failed);
    // Where the question stood, once, with the warning's icon.
    expect(questions()).toEqual([]);
    expect(texts(root, '.part-notice')).toEqual([text]);
    const notice = root.querySelector('.part-notice')!;
    expect(notice.previousElementSibling).toBe(row('Sensors'));
    expect(notice.querySelectorAll('.icon')).toHaveLength(1);
    expect(row('Sensors').textContent).toBe(name);
    expect(document.activeElement).toBe(row('Sensors'));
    // It is announced here, as nothing else in the group says it.
    expect(texts(notice, 'li[role="status"]')).toEqual([text]);
    // Gone with the notice.
    await again(stationControls());
    expect(root.querySelector('.part-notice')).toBeNull();
  });

  it('shows the question in the place of the notice of its row, and the notice of another row beside it', async () => {
    const failed = stationControls([], { resetNotice: { part: 'sensor', text: 'It failed.' } });
    root = await mount(view(failed));
    await tap(row('Sensors'));
    expect([questions().length, texts(root, '.part-notice')]).toEqual([1, []]);
    // Cancel gives the place back while the notice lasts.
    await act(() => pills()[1].click());
    expect([questions(), texts(root, '.part-notice')]).toEqual([[], ['It failed.']]);
    await tap(row('Filter'));
    expect([questions().length, texts(root, '.part-notice')]).toEqual([1, ['It failed.']]);
  });

  it('has no notice where the row of the part is gone', async () => {
    root = await mount(view(stationControls([], { resetNotice: { part: 'sensor', text: 'It failed.' } }), PARTS.slice(0, 2)));
    expect(root.querySelectorAll('button.part')).toHaveLength(2);
    expect(root.querySelector('.part-notice')).toBeNull();
  });

  it('takes no focus as a row goes that did not have it', async () => {
    root = await mount(view(stationControls()));
    expect(document.activeElement).toBe(document.body);
    await again(stationControls(), PARTS.slice(0, 2));
    expect(root.querySelectorAll('button.part')).toHaveLength(2);
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ['Filter', 'filter', 'Tap the dust out of the filter. Rinse it only if the manual of your vacuum allows it, and put it back only when fully dry.', true],
    ['Main brush', 'main_brush', 'Take the brush out, remove hair and clean its ends.', true],
    ['Side brush', 'side_brush', 'Take the brush off and remove the hair.', true],
    ['Sensors', 'sensor', 'Wipe the sensors with a dry cloth.', false],
    ['Dock brush', 'dock_brush', 'Remove hair and dirt from the brush.', true],
    ['Dock strainer', 'strainer', 'Remove dirt and hair. If this part comes out, rinse it and seat it firmly again.', false],
  ] as const)('comes after how to clean the %s, and on what wears after why not to reset it then', async (name, key, hint, wears) => {
    root = await mount(view(stationControls(), [made(key)]));
    expect(root.textContent).not.toContain(hint);
    await tap(row(name));
    const tile = row(name).nextElementSibling!;
    expect(texts(tile, ':scope > p')).toEqual([
      hint,
      ...(wears ? ["Don't reset the counter after cleaning only: it shows how worn the part is."] : []),
    ]);
    // Not of the question, which is about the counter.
    expect(tile.lastElementChild!.getAttribute('role')).toBe('group');
    expect(tile.lastElementChild!.textContent).not.toContain(hint);
  });

  it('is not there without the controls: a row opens its hint alone, and closes by a second tap and Esc', async () => {
    root = await mount(view(null));
    expect(root.querySelectorAll('button.part[aria-expanded="false"]')).toHaveLength(4);
    expect(root.querySelector('.part.soon .part-soon')!.textContent).toBe('Replace soon');
    const tiles = () => texts(root, 'button.part + *');
    await tap(row('Main brush'));
    expect([open(), tiles()]).toEqual([['Main brush'], ['Take the brush out, remove hair and clean its ends.']]);
    await tap(row('Sensors'));
    expect([open(), tiles()]).toEqual([['Sensors'], ['Wipe the sensors with a dry cloth.']]);
    // Nothing here that could send anything.
    expect(root.querySelectorAll('button:not(.part)')).toHaveLength(0);
    expect(root.querySelector('[role="group"]')).toBeNull();
    await tap(row('Sensors'));
    expect(tiles()).toEqual([]);
    await tap(row('Sensors'));
    await act(() => void row('Sensors').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect([open(), tiles()]).toEqual([[], []]);
    expect(document.activeElement).toBe(row('Sensors'));
  });

  it('is not there for a part without a value, whose hint opens; one on its way stays', async () => {
    const without = (controls: Controls) => act(() => render(<Parts parts={PARTS.slice(0, 2)} unread={['sensor']} controls={controls} t={createTranslator('en')} language="en" />, root));
    root = await mount(view(stationControls()));
    await tap(row('Sensors'));
    pills()[1].focus();
    await without(stationControls([], { busy: true, pendingPart: 'sensor', partSending: true }));
    expect(questions()).toHaveLength(1);
    await without(stationControls());
    expect(document.activeElement).toBe(row('Sensors'));
    await tap(row('Sensors'));
    expect([open(), questions(), texts(root, '.part-tile p').length]).toEqual([['Sensors'], [], 1]);
  });

  it('goes with the controls, the hint and the focus stay with the row', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Sensors'));
    pills()[1].focus();
    await again(null);
    expect([open(), questions()]).toEqual([['Sensors'], []]);
    expect(document.activeElement).toBe(row('Sensors'));
    expect(lines()).toEqual(['roborock-dashboard-card: parts: the focused question went; focus to its row']);
  });

  it('tells how to clean each part in Polish', async () => {
    const all = (['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'] as const).map((key) => made(key));
    root = await mount(view(stationControls(), all, 'pl'));
    const hints = [];
    for (const one of [...root.querySelectorAll<HTMLElement>('button.part')]) {
      await tap(one);
      hints.push(texts(one.nextElementSibling!, ':scope > p'));
    }
    const worn = 'Po samym czyszczeniu nie zeruj licznika: pokazuje zużycie części.';
    expect(hints).toEqual([
      ['Wytrzep kurz z filtra. Płucz go tylko wtedy, gdy pozwala na to instrukcja robota, i włóż dopiero całkiem suchy.', worn],
      ['Wyjmij szczotkę, usuń włosy i oczyść jej końce.', worn],
      ['Zdejmij szczotkę i usuń z niej włosy.', worn],
      ['Przetrzyj czujniki suchą szmatką.'],
      ['Usuń ze szczotki włosy i brud.', worn],
      ['Usuń brud i włosy. Jeśli ta część się wyjmuje, opłucz ją i dobrze osadź z powrotem.'],
    ]);
  });
});
