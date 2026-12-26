import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import type { VacuumFacts } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import { PhotoChanges } from '../../data/photo-changes';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { Part, PartKey } from '../../data/facts';
import { awayFromPlace, type CleanActionKind } from '../../data/clean-actions';
import { mount, noFacts, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { controlState, stationState, type Controls, type StationAction } from '../../data/controls';
import { cleanHeadline, offPeakText, Parts, Station, ThisClean, Warnings } from './tiles';

const active = liveActive as unknown as LivePayload;
const NO_NOTES = active.notes!;

/** Everything core can tell. */
const ALL: VacuumFacts = {
  progress: '45 %',
  progressValue: 45,
  charging: true,
  station: [],
  drying: '1.5 h',
  fluidEmpty: null,
  warnings: [{ key: 'dirty_water_full' }, { error: 'vacuum', code: 'wheels_jammed', text: 'Wheels jammed' }],
  parts: [
    { key: 'filter', percent: 93, used: 1234, life: 15820, left: 0.922, hoursLeft: null, text: null, overdue: false, soon: false },
    { key: 'side_brush', percent: 0, used: 210, life: 200, left: 0, hoursLeft: null, text: null, overdue: true, soon: false },
    { key: 'dock_brush', percent: 71, used: null, life: 300, left: 0.704, hoursLeft: null, text: null, overdue: false, soon: false },
    // A dock part in a unit without a bar: nothing to say of it.
    { key: 'strainer', percent: null, used: null, life: 150, left: null, hoursLeft: null, text: null, overdue: false, soon: false },
    // A part in a unit without a bar keeps the words of Home Assistant.
    { key: 'sensor', percent: null, used: null, life: 30, left: null, hoursLeft: null, text: '3 weeks', overdue: false, soon: false },
  ],
  totals: { count: '321', area: '4567 m²', time: '89 h', hours: 89 },
  currentRoom: null,
};

let debug: ReturnType<typeof vi.spyOn>;
/** What the card keeps of the vacuum: what was logged lives with it. */
let memory: PhotoChanges;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  memory = new PhotoChanges();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const title = (root: ParentNode) => root.querySelector('h3')?.textContent;
const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.part, dl > div')].map((row) => [...row.children].map((cell) => cell.textContent));
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

describe('the parts', () => {
  const parts = (facts: VacuumFacts, language = 'en') =>
    mount(<Parts parts={facts.parts} controls={null} t={createTranslator(language)} language={language} />);

  it('show each part with what is left, as the app does', async () => {
    const root = await parts(ALL);
    expect(title(root)).toBe('Parts');
    // As the app: name and share left, the hours used, and a bar; an overdue part
    // says so and has an empty bar; the dock's parts count uses, not hours.
    expect(rows(root)).toEqual([
      // The one that is due comes first.
      ['', 'Side brushused 210 h of 200 h', 'Replace', '', ''],
      ['', 'Filter14,586 of 15,820 h left', '93%', '', ''],
      ['', 'Dock brush', '71%', '', ''],
      ['', 'Sensors3 weeks left', ''],
    ]);
    const bars = [...root.querySelectorAll<HTMLElement>('.part-bar')];
    expect(bars.map((bar) => bar.style.getPropertyValue('--left'))).toEqual(['0', '0.922', '0.704']);
    expect(bars.every((bar) => bar.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(root.querySelector('.part-left.replace')?.textContent).toBe('Replace');
    // Nothing that changes anything.
    expect(root.querySelector('button:not(.part)')).toBeNull();
    expect(root.querySelector('.parts')!.classList.contains('part-parts')).toBe(true);
  });

  it('name the strainer a tray when the dock has one', async () => {
    const strainer = { ...ALL.parts[0], key: 'strainer' as const };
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
      ['Filtrzostało 14\u00a0586 z 15\u00a0820 h', '93%'],
      ['Szczotka stacji', '71%'],
      ['Czujnikizostało 3 weeks', ''],
    ]);
  });

  it('name every part', async () => {
    const root = await parts({
      ...noFacts(),
      parts: (['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'] as const).map(
        (key) => ({ key, percent: 25, used: null, life: 100, left: 0.25, hoursLeft: null, text: null, overdue: false, soon: false }),
      ),
    });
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

  it('are left out with nothing to say: none, or a dock part without a bar alone', async () => {
    expect((await parts(noFacts())).innerHTML).toBe('');
    expect((await parts({ ...noFacts(), parts: [ALL.parts[3]] })).innerHTML).toBe('');
  });
});

/** The controls of a docked vacuum whose switches are on or off as given (by action). */
function stationControls(on: StationAction[] = [], more: Partial<Controls> = {}): Controls {
  const live = { state: null, active: false };
  const switches = (['empty', 'wash', 'dry'] as const).map((action) => ({
    action,
    entityId: `switch.${action}`,
    on: on.includes(action),
  }));
  return {
    buttons: controlState('docked', live),
    station: stationState('docked', live, switches),
    pending: new Set(),
    busy: false,
    blocked: false,
    note: null,
    notices: [],
    press: vi.fn(),
    stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set(),
    settingsBlocked: () => false, choiceDisabled: false,
    choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    pendingPart: null,
    partSending: false,
    resetNotice: null,
    resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(),
    saveOrder: vi.fn(),
    savingOrder: false, resetRooms: vi.fn(), resettingRooms: false,
    tell: vi.fn(),
    routines: 'hidden',
    pendingRoutine: null,
    pressRoutine: vi.fn(),
    ...more,
  };
}
const actions = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.station-action')].map((node) => node.textContent);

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

  it('stays while the reset is sent, then closes and the row waits for its value', async () => {
    root = await mount(view(stationControls()));
    await tap(row('Filter'));
    pills()[0].focus();
    const sending = stationControls([], { busy: true, pendingPart: 'filter', partSending: true });
    await again(sending);
    expect(pills()[0].getAttribute('aria-busy')).toBe('true');
    expect(pills()[0].querySelector('.control-spinner')).not.toBeNull();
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
    // The warnings announce it, not the row.
    expect(root.querySelector('[role="status"], [role="alert"], [aria-live]')).toBeNull();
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

describe('the station', () => {
  it('has a button for each switch of core, and Stop for the one that runs', async () => {
    const station = (controls: Controls, language = 'en') =>
      mount(<Station fluidEmpty={null} drying={null} controls={controls} t={createTranslator(language)} />);
    let root = await station(stationControls());
    expect(actions(root)).toEqual(['Empty the bin', 'Wash the mop', 'Dry the mop']);
    expect(rows(root)).toEqual([]);
    root = await station(stationControls(['empty']));
    expect(actions(root)).toEqual(['Stop emptying', 'Wash the mop', 'Dry the mop']);
    root = await station(stationControls(['wash']));
    expect(actions(root)).toEqual(['Empty the bin', 'Stop washing', 'Dry the mop']);
    root = await station(stationControls(['dry']), 'pl');
    expect(actions(root)).toEqual(['Opróżnij pojemnik', 'Umyj mop', 'Zatrzymaj suszenie']);
    expect(root.querySelectorAll('.station-action.station-stop')).toHaveLength(1);
  });

  it('shows the time left only while the mop dries, beside the buttons', async () => {
    const root = await mount(<Station fluidEmpty={null} drying="1.5 h" controls={stationControls(['dry'])} t={createTranslator('en')} />);
    expect(rows(root)).toEqual([['Mop drying', '1.5 h left']]);
    expect(actions(root)).toEqual(['Empty the bin', 'Wash the mop', 'Stop drying']);
  });

  it('draws only the switches that core has', async () => {
    const controls = stationControls();
    controls.station = controls.station.filter((one) => one.action === 'dry');
    expect(actions(await mount(<Station fluidEmpty={null} drying={null} controls={controls} t={createTranslator('en')} />))).toEqual([
      'Dry the mop',
    ]);
  });

  it('is left out with no button and no drying, or where the controls are hidden', async () => {
    expect((await mount(<Station fluidEmpty={null} drying={null} controls={stationControls([], { station: [] })} t={createTranslator('en')} />)).innerHTML).toBe('');
    expect((await mount(<Station fluidEmpty={null} drying={null} controls={null} t={createTranslator('en')} />)).innerHTML).toBe('');
    const hidden = await mount(<Station fluidEmpty={null} drying="1.5 h" controls={null} t={createTranslator('en')} />);
    expect(actions(hidden)).toEqual([]);
    expect(rows(hidden)).toEqual([['Mop drying', '1.5 h left']]);
  });

  it('presses the action that was tapped', async () => {
    const controls = stationControls(['dry']);
    const root = await mount(<Station fluidEmpty={null} drying={null} controls={controls} t={createTranslator('en')} />);
    root.querySelectorAll<HTMLButtonElement>('.station-action').forEach((button) => button.click());
    expect(vi.mocked(controls.press).mock.calls.map(([kind]) => kind)).toEqual(['empty', 'wash']);
    // The one that runs is its Stop, a call of its own.
    expect(vi.mocked(controls.stop).mock.calls).toEqual([['dry']]);
  });

  it('marks what waits, and never disables a button natively', async () => {
    const controls = stationControls([], { pending: new Set(['wash' as const]), busy: true });
    controls.station = controls.station.map((one) => ({ ...one, disabled: true }));
    const root = await mount(<Station fluidEmpty={null} drying={null} controls={controls} t={createTranslator('en')} />);
    const [empty, wash] = root.querySelectorAll<HTMLButtonElement>('.station-action');
    expect(wash.getAttribute('aria-busy')).toBe('true');
    expect(wash.querySelector('.control-spinner')).not.toBeNull();
    expect(empty.getAttribute('aria-disabled')).toBe('true');
    expect(empty.getAttribute('aria-busy')).toBeNull();
    expect(root.querySelector('[disabled]')).toBeNull();
  });

  it('says how long the mop still dries, in English and Polish', async () => {
    let root = await mount(<Station fluidEmpty={null} drying="1.5 h" controls={null} t={createTranslator('en')} />);
    expect(title(root)).toBe('Dock');
    expect(rows(root)).toEqual([['Mop drying', '1.5 h left']]);
    expect(root.querySelector('.station')!.classList.contains('part-station')).toBe(true);
    root = await mount(<Station fluidEmpty={null} drying="1.5 h" controls={null} t={createTranslator('pl')} />);
    expect(rows(root)).toEqual([['Suszenie mopa', 'zostało 1.5 h']]);
  });

  it.each([
    ['en', { off_peak: true, off_peak_from: '22:00' }, ['Charging', 'to full from 22:00']],
    ['en', { off_peak: true, off_peak_from: null }, ['Charging', 'to full off-peak']],
    ['pl', { off_peak: true, off_peak_from: '22:00' }, ['Ładowanie', 'do pełna od 22:00']],
    ['pl', { off_peak: true, off_peak_from: null }, ['Ładowanie', 'do pełna poza szczytem']],
  ])('says first, in %s, that it waits for off-peak hours (%j)', async (language, said, row) => {
    const t = createTranslator(language);
    const charging = offPeakText({ ...NO_NOTES, ...said }, t);
    let root = await mount(<Station fluidEmpty drying="1.5 h" charging={charging} controls={null} t={t} />);
    expect(rows(root)).toHaveLength(3);
    expect(rows(root)[0]).toEqual(row);
    // The row alone is enough for the section, and no warning.
    root = await mount(<Station fluidEmpty={null} drying={null} charging={charging} controls={null} t={t} />);
    expect(rows(root)).toEqual([row]);
    expect(root.querySelector('.section-warning, [role]')).toBeNull();
  });

  it('says nothing of charging that does not wait, nor for an older integration', () => {
    const t = createTranslator('en');
    expect(offPeakText({ ...NO_NOTES, off_peak_from: '22:00' }, t)).toBeNull();
    expect(offPeakText(undefined, t)).toBeNull();
  });

  it('is left out while the mop does not dry', async () => {
    expect((await mount(<Station fluidEmpty={null} drying={null} controls={null} t={createTranslator('en')} />)).innerHTML).toBe('');
  });
});

describe('This clean', () => {
  const show = (facts: VacuumFacts, live: LivePayload = active, language = 'en', state: string | null = 'Cleaning') =>
    mount(<ThisClean live={live} facts={facts} state={state} t={createTranslator(language)} language={language} />);
  const stats = (root: ParentNode) =>
    [...root.querySelectorAll('.stat')].map((stat) => [
      stat.querySelector('.stat-label')!.textContent,
      stat.querySelector('.stat-value')!.textContent,
    ]);

  it('This clean shows the room, the share with its bar and the Area and Time tiles, leaving out what is not reported', async () => {
    let root = await show(ALL);
    expect(title(root)).toBe(`This clean, since ${formatTime(active.begin)}`);
    expect(root.querySelector('.section-head > .icon path')!.getAttribute('d')).toBe(ICONS.currentClean);
    expect(texts(root, '.this-clean-headline > span')).toEqual(['Kitchen', '45 %', 'of the clean']);
    const bar = root.querySelector<HTMLElement>('.progress-bar')!;
    expect(bar.style.getPropertyValue('--done')).toBe('0.45');
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(stats(root)).toEqual([
      ['Area', '14 m²'],
      ['Time', '18 min'],
    ]);
    // Without the share of core: no share and no bar; a tile only with its value.
    root = await show(noFacts(), { ...active, duration_s: null });
    expect(texts(root, '.this-clean-headline > span')).toEqual(['Kitchen']);
    expect(root.querySelector('.progress-bar')).toBeNull();
    expect(stats(root)).toEqual([['Area', '14 m²']]);
    // Neither: no grid of tiles at all.
    root = await show(noFacts(), { ...active, area_m2: null, duration_s: null });
    expect(root.querySelector('.stat-grid')).toBeNull();
    // A share without its number (another unit) has no bar.
    root = await show({ ...noFacts(), progress: 'half' });
    expect(texts(root, '.this-clean-headline > span')).toEqual(['Kitchen', 'half', 'of the clean']);
    expect(root.querySelector('.progress-bar')).toBeNull();
  });

  it('keeps the bar inside its track', async () => {
    const root = await show({ ...noFacts(), progress: '120 %', progressValue: 120 });
    expect(root.querySelector<HTMLElement>('.progress-bar')!.style.getPropertyValue('--done')).toBe('1');
  });

  it('is titled without a time when the clean has no begin, and speaks Polish', async () => {
    let root = await show(ALL, { ...active, begin: null });
    expect(title(root)).toBe('This clean');
    root = await show(ALL, active, 'pl');
    expect(title(root)).toBe(`To sprzątanie, od ${formatTime(active.begin)}`);
    expect(stats(root)).toEqual([
      ['Powierzchnia', '14 m²'],
      ['Czas', '18 min'],
    ]);
  });

  it.each([
    ['en', 25, 'The vacuum may end the paused clean in about 25 min.'],
    ['en', 1, 'The vacuum may end the paused clean in about 1 min.'],
    ['en', 0, 'The vacuum may end the paused clean soon.'],
    ['pl', 25, 'Za ok. 25 min robot może zakończyć wstrzymane sprzątanie.'],
    ['pl', 0, 'Robot może wkrótce zakończyć wstrzymane sprzątanie.'],
  ])('says in %s that the vacuum may end the paused clean (%i min)', async (language, minutes, line) => {
    const root = await show(ALL, { ...active, notes: { ...NO_NOTES, pause_minutes: minutes } }, language);
    expect(texts(root, '.this-clean .control-note')).toEqual([line]);
    // Under the figures, before the actions.
    expect(root.querySelector('.stat-grid + .control-note')).not.toBeNull();
  });

  it('says nothing of an end that is not told, nor for an older integration', async () => {
    expect((await show(ALL, { ...active, notes: NO_NOTES })).querySelector('.control-note')).toBeNull();
    expect((await show(ALL, { ...active, notes: undefined })).querySelector('.control-note')).toBeNull();
  });

  it('a robot that reports little gets no made-up numbers', async () => {
    const root = await show(noFacts(), { ...active, area_m2: null, duration_s: null, room_id: null, begin: null }, 'en', null);
    expect(title(root)).toBe('This clean');
    expect(texts(root, '.this-clean-headline > span')).toEqual(['–']);
    expect(root.querySelector('.progress-bar, .stat-grid')).toBeNull();
    expect(root.textContent).not.toMatch(/\d/);
  });
});

describe('the actions of This clean', () => {
  const ALL_ACTIONS = ['skip', 'add_area', 'empty', 'wash'] as const;
  const controlsFor = (kinds: readonly (CleanActionKind | 'empty!' | 'wash!')[], more: Partial<Controls> = {}) =>
    stationControls([], {
      cleanActions: kinds.map((name) => ({
        kind: name.replace('!', '') as CleanActionKind,
        running: name.endsWith('!'),
        disabled: false,
      })),
      ...more,
    });
  const clean = (controls: Controls | null, live: Partial<LivePayload> = {}, state = 'Cleaning', language = 'en') =>
    mount(
      <ThisClean live={{ ...active, task_rooms: null, ...live }} facts={noFacts()} controls={controls} state={state}
        t={createTranslator(language)} language={language} />,
    );
  const pills = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.this-clean .station-action')];
  const names = (root: ParentNode) => pills(root).map((pill) => pill.textContent);
  const glyphs = (root: ParentNode) => pills(root).map((pill) => pill.querySelector('.icon path')!.getAttribute('d'));
  const line = (root: ParentNode) => root.querySelector('.this-clean .control-note')?.textContent ?? null;
  const zone: Partial<LivePayload> = { room_id: 41, events: [] };
  const added: Partial<LivePayload> = {
    room_id: 36,
    rooms: {},
    events: [
      { time: 1, type: 'supplement_clean_start', raw_type: 61, values: { '611': 1 } },
      { time: 2, type: 'segment_clean_start', raw_type: 42, values: { '2': 36 } },
    ],
  };

  it.each<[string, Partial<LivePayload>, string, string]>([
    ['a room', {}, 'Skip: Kitchen', 'Pomiń: Kitchen'],
    ['a zone', zone, 'Skip this zone', 'Pomiń strefę'],
    ['the added area', added, 'Skip the added area', 'Pomiń dodany obszar'],
  ])('names what Skip leaves: %s', async (_, live, english, polish) => {
    expect(names(await clean(controlsFor(['skip']), live))).toEqual([english]);
    expect(names(await clean(controlsFor(['skip']), live, 'Sprząta', 'pl'))).toEqual([polish]);
  });

  it('draws the pills of the Dock section, in their order, and no Add an area where none can be drawn', async () => {
    const root = await clean(controlsFor(ALL_ACTIONS));
    expect(names(root)).toEqual(['Skip: Kitchen', 'Empty the bin', 'Wash the mop']);
    expect(glyphs(root)).toEqual([ICONS.skip, ICONS.dustEmpty, ICONS.mopWash]);
    expect(pills(root).every((pill) => pill.classList.contains('control-secondary'))).toBe(true);
    expect(line(root)).toBeNull();
  });

  it('turns a ring in Back to cleaning while it is sent', async () => {
    const root = await clean(controlsFor(['back'], { pending: new Set(['back']) }));
    expect(pills(root)[0].getAttribute('aria-busy')).toBe('true');
    expect(pills(root)[0].querySelector('.control-spinner')).not.toBeNull();
  });

  it.each<[string, CleanActionKind[], CleanActionKind[], string]>([
    ['the next pill', ['skip', 'empty'], ['empty'], 'Empty the bin'],
    ['the main button', ['back'], [], 'Main'],
  ])('gives the focus of a pill that went to %s', async (_, before, after, focused) => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const view = (kinds: CleanActionKind[]) => (
      <div>
        <button type="button" class="control control-main">Main</button>
        <ThisClean live={{ ...active, task_rooms: null }} facts={noFacts()} controls={controlsFor(kinds)}
          state="Cleaning" t={createTranslator('en')} language="en" />
      </div>
    );
    const root = await mount(view(before));
    pills(root)[0].focus();
    await act(() => render(view(after), root));
    expect(document.activeElement?.textContent).toBe(focused);
    vi.restoreAllMocks();
  });

  it.each([
    [['empty!'], 'Stop emptying'],
    [['wash!'], 'Stop washing'],
    [['back'], 'Back to cleaning'],
  ] as const)('draws %j as one pill, %s', async (kinds, label) => {
    const root = await clean(controlsFor(kinds));
    expect(names(root)).toEqual([label]);
    expect(pills(root)[0].classList.contains('station-stop')).toBe(label.startsWith('Stop'));
  });

  it('sends a tap to the controls', async () => {
    const act_ = vi.fn();
    const press = vi.fn();
    const root = await clean(controlsFor(ALL_ACTIONS, { act: act_, press }));
    const [skip, empty, wash] = pills(root);
    expect([act_.mock.calls, press.mock.calls]).toEqual([[], []]);
    await act(() => skip.click());
    await act(() => empty.click());
    await act(() => wash.click());
    expect(act_.mock.calls).toEqual([['skip']]);
    expect(press.mock.calls).toEqual([['empty'], ['wash']]);
  });

  it('sends the tap of Back to cleaning to the controls', async () => {
    const press = vi.fn();
    const root = await clean(controlsFor(['back'], { press }));
    await act(() => pills(root)[0].click());
    expect(press.mock.calls).toEqual([['back']]);
  });

  it('has the ring on the tapped pill while the others wait', async () => {
    const waiting = controlsFor(ALL_ACTIONS, { pending: new Set(['skip']) });
    const root = await clean({ ...waiting, cleanActions: waiting.cleanActions.map((one) => ({ ...one, disabled: true })) });
    expect(pills(root).map((pill) => pill.getAttribute('aria-busy'))).toEqual(['true', null, null]);
    expect(pills(root).map((pill) => pill.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
  });

  it.each<[string, Partial<LivePayload>, boolean]>([
    ['one room, the place now', { task_rooms: [16] }, true],
    ['one room, not the place now', { task_rooms: [17] }, false],
    ['two rooms', { task_rooms: [16, 17] }, false],
    ['no rooms told', {}, false],
  ])('says that Skip ends the clean of the only room: %s', async (_, live, said) => {
    const root = await clean(controlsFor(['skip']), live);
    expect(line(root)).toBe(said ? 'This is the only room, so the clean will end.' : null);
    // Not without Skip.
    expect(line(await clean(controlsFor(['empty']), live))).toBeNull();
  });

  it('draws nothing without controls or actions', async () => {
    for (const controls of [null, controlsFor([]), controlsFor(['add_area'])]) {
      const root = await clean(controls, { task_rooms: [16] });
      expect(root.querySelector('button, .station-actions, .control-note')).toBeNull();
    }
  });
});

describe('the headline of a clean that runs', () => {
  const t = createTranslator('en');
  it.each<[string, Partial<LivePayload>, string | null, string]>([
    ['the room it cleans', {}, 'Cleaning', 'Kitchen'],
    ['a room of the map by name, whatever its id', { room_id: 41, rooms: { '41': 'Hall' } }, 'Cleaning', 'Hall'],
    ['a room without a name by number', { room_id: 40 }, 'Cleaning', 'Room 40'],
    ['the label of the state without a room', { room_id: null }, 'Washing the mop', 'Washing the mop'],
    ['a zone clean by what it is', { room_id: 41, events: [] }, 'Cleaning', 'Zone cleaning'],
    [
      'an added area by its name',
      {
        room_id: 36,
        rooms: {},
        events: [
          { time: 1, type: 'supplement_clean_start', raw_type: 61, values: { '611': 1 } },
          { time: 2, type: 'segment_clean_start', raw_type: 42, values: { '2': 36 } },
        ],
      },
      'Cleaning',
      'Added area',
    ],
    ['a trip to the dock by the trip', { state: 'going_to_wash_the_mop' }, 'Going to wash the mop', 'Going to wash the mop'],
    ['a trip to charge by the trip', { state: 'returning_home' }, 'Returning', 'Returning'],
    ['docking by the trip', { state: 'docking' }, 'Docking', 'Docking'],
    ['the work of the dock by it', { state: 'emptying_the_bin' }, 'Emptying the bin', 'Emptying the bin'],
    ['a pause on the way by the pause', { state: 'paused', returning: true }, 'Paused', 'Paused'],
    ['a pause elsewhere by the room', { state: 'paused', returning: false }, 'Paused', 'Kitchen'],
    ['a clean that goes on by the room, whatever core still says of a way back', { state: 'segment_cleaning', returning: true }, 'Cleaning', 'Kitchen'],
  ])('a zone clean is headed by what it is: %s', (_, live, state, headline) => {
    expect(cleanHeadline({ ...active, ...live }, state, t, awayFromPlace({ ...active, ...live }))).toBe(headline);
  });
});

describe('the warnings', () => {
  const warn = (warnings: VacuumFacts['warnings'], language = 'en') => (
    <Warnings warnings={warnings} t={createTranslator(language)} memory={memory} />
  );
  const EVERY: VacuumFacts['warnings'] = [
    { key: 'water_shortage' },
    { key: 'clean_water_empty' },
    { key: 'dirty_water_full' },
    { error: 'vacuum', code: 'x', text: 'Wheels jammed' },
    { error: 'dock', code: 'x', text: 'Duct blockage' },
  ];

  it('the warnings are one block without a title, each with its own icon, the battery for low battery', async () => {
    const root = await mount(warn([...EVERY, { error: 'vacuum', code: 'x', text: 'Low battery', low: true }]));
    const block = root.querySelector('.now-warnings')!;
    expect(block.querySelector('h3, .section-head')).toBeNull();
    expect(texts(root, '.now-warnings li')).toEqual([
      // Each name, with its advice right after it.
      'Not enough clean waterAdd water and seat the tank firmly.',
      'Clean water tank emptyAdd water and seat the tank firmly.',
      'Dirty water tank fullEmpty the tank and seat it firmly.',
      'Vacuum: Wheels jammed',
      'Dock: Duct blockage',
      'Vacuum: Low battery',
    ]);
    // Named for assistive technology, a group and not a landmark, with no live
    // role: a lasting warning would be announced at every opening.
    expect(block.getAttribute('aria-label')).toBe('Warnings');
    expect(['role', 'tabindex'].map((name) => block.getAttribute(name))).toEqual(['group', null]);
    const icons = [...block.querySelectorAll('li > svg.icon')];
    expect(icons.map((icon) => icon.querySelector('path')!.getAttribute('d'))).toEqual([
      ...Array<string>(5).fill(ICONS.warning),
      ICONS.lowBattery,
    ]);
    expect(icons.every((icon) => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(icons.every((icon) => icon.getAttribute('width') === '20')).toBe(true);
  });

  it('name only the dock in Polish: error names there begin with "Robot" already', async () => {
    const root = await mount(warn([{ error: 'vacuum', code: 'x', text: 'Robot utknął' }, { error: 'dock', code: 'x', text: 'Zator' }], 'pl'));
    expect(texts(root, '.now-warnings li')).toEqual(['Robot utknął', 'Stacja: Zator']);
  });

  it('speak Polish, and never scroll on their own', async () => {
    const root = await mount(warn(ALL.warnings, 'pl'));
    expect(texts(root, '.now-warnings li')).toEqual([
      'Pełny zbiornik brudnej wodyOpróżnij zbiornik i dobrze go osadź.',
      'Wheels jammedUsuń to, co blokuje koła, i postaw robota w innym miejscu.',
    ]);
    const warnings = root.querySelector('.now-warnings')!;
    expect(['tabindex', 'role', 'aria-label'].map((name) => warnings.getAttribute(name))).toEqual([
      null,
      'group',
      'Ostrzeżenia',
    ]);
  });

  it('take no room without one, and say which there are once for each change', async () => {
    const root = await mount(warn([]));
    expect(root.innerHTML).toBe('');
    await mount(warn(EVERY), root);
    await mount(warn([...EVERY]), root);
    await mount(null, root);
    await mount(warn(EVERY), root);
    await mount(warn([]), root);
    expect(lines()).toEqual([
      'roborock-dashboard-card: warnings shown: %s none',
      'roborock-dashboard-card: warnings shown: %s water_shortage, clean_water_empty, dirty_water_full, vacuum error, dock error',
      'roborock-dashboard-card: warnings shown: %s none',
    ]);
  });
});
