import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import type { VacuumFacts } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import { PhotoChanges } from '../../data/photo-changes';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { Part, PartKey } from '../../data/facts';
import { stationControls } from '../../testing/controls';
import { awayFromPlace, type CleanActionKind } from '../../data/clean-actions';
import { mount, noFacts, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import type { Controls } from '../../data/controls';
import { cleanHeadline, maintenance, MaintenanceRow, offPeakText, Station, ThisClean, Warnings } from './tiles';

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
  partsUnknown: false,
  partsUnread: [],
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
  [...root.querySelectorAll('dl > div')].map((row) => [...row.children].map((cell) => cell.textContent));
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

const actions = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.station-action')].map((node) => node.textContent);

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

  it('has what stands under them alone with no button and no drying, or where the controls are hidden', async () => {
    for (const controls of [stationControls([], { station: [] }), null]) {
      const root = await mount(<Station fluidEmpty={null} drying={null} controls={controls} t={createTranslator('en')}><i /></Station>);
      expect([...root.querySelector('.station')!.children].map((one) => one.localName)).toEqual(['div', 'i']);
    }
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
});

describe('the row Maintenance', () => {
  const made = (key: PartKey, more: Partial<Part> = {}): Part => ({
    key, percent: 50, used: 10, life: 100, left: 0.5, hoursLeft: null, text: null, overdue: false, soon: false, ...more,
  });
  const due = { overdue: true, percent: 0 };
  const soon = { soon: true, percent: 18 };
  const facts = (parts: Part[], partsUnknown = false) => ({ ...noFacts(), parts, partsUnknown });

  it.each<[string, Part[], boolean, string, string, string]>([
    ['one to replace', [made('side_brush', due), made('filter')], false, 'due', 'To replace: 1', 'Do wymiany: 1'],
    ['two to clean, over what is due soon and what is not known', [made('sensor', due), made('strainer', due), made('filter', soon)], true, 'due', 'To clean: 2', 'Do czyszczenia: 2'],
    ['both kinds', [made('sensor', due), made('filter', due), made('main_brush', due)], false, 'due', 'To replace: 2, to clean: 1', 'Do wymiany: 2, do czyszczenia: 1'],
    ['one to replace soon', [made('dock_brush', soon)], false, 'soon', 'To replace soon: 1', 'Wkrótce do wymiany: 1'],
    ['one to clean soon', [made('strainer', soon)], false, 'soon', 'To clean soon: 1', 'Wkrótce do czyszczenia: 1'],
    ['both kinds soon, over what is not known', [made('sensor', soon), made('filter', soon)], true, 'soon', 'Soon to replace: 1, to clean: 1', 'Wkrótce do wymiany: 1, do czyszczenia: 1'],
    ['one not known', [made('filter')], true, 'unknown', 'State of the parts unknown', 'Stan części nieznany'],
    ['none', [], true, 'unknown', 'State of the parts unknown', 'Stan części nieznany'],
    ['nothing to do', [made('filter'), made('sensor')], false, 'fine', 'Everything is fine', 'Wszystko w porządku'],
  ])('tells the first that applies: %s', (_, parts, unknown, state, english, polish) => {
    expect(maintenance(facts(parts, unknown), createTranslator('en'))).toEqual({ state, text: english });
    expect(maintenance(facts(parts, unknown), createTranslator('pl')).text).toBe(polish);
  });

  it('stands out only while a part is due, and opens what it leads to', async () => {
    const onOpen = vi.fn();
    const row = async (parts: Part[], language = 'en') => {
      const root = await mount(<MaintenanceRow facts={facts(parts)} onOpen={onOpen} t={createTranslator(language)} />);
      return root.querySelector<HTMLButtonElement>('button.maintenance')!;
    };
    const icon = (button: Element) => button.querySelector('.icon path')!.getAttribute('d');
    const overdue = await row([made('sensor', due)]);
    expect([overdue.classList.contains('due'), icon(overdue)]).toEqual([true, ICONS.warning]);
    expect(overdue.querySelector('.setting-label')!.firstChild!.textContent).toBe('Maintenance');
    expect(texts(overdue, '.setting-option-note')).toEqual(['To clean: 1']);
    const quiet = await row([made('sensor', soon)], 'pl');
    expect([quiet.classList.contains('due'), icon(quiet)]).toEqual([false, ICONS.maintenance]);
    expect(quiet.querySelector('.setting-label')!.firstChild!.textContent).toBe('Konserwacja');
    quiet.click();
    expect(onOpen).toHaveBeenCalledOnce();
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
