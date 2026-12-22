import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import type { VacuumFacts } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { createTranslator } from '../../i18n';
import { PhotoChanges } from '../../data/photo-changes';
import { mount, noFacts, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { controlState, stationState, type Controls, type StationAction } from '../../data/controls';
import { cleanHeadline, Parts, Station, ThisClean, Warnings } from './tiles';

const active = liveActive as unknown as LivePayload;

/** Everything core can tell. */
const ALL: VacuumFacts = {
  progress: '45 %',
  progressValue: 45,
  charging: true,
  station: [],
  drying: '1.5 h',
  warnings: [{ key: 'dirty_water_full' }, { error: 'vacuum', text: 'Wheels jammed' }],
  parts: [
    { key: 'filter', percent: 93, used: 1234, life: 150, left: 0.922, text: null, overdue: false, soon: false },
    { key: 'side_brush', percent: 0, used: 210, life: 200, left: 0, text: null, overdue: true, soon: false },
    { key: 'dock_brush', percent: 71, used: null, life: 300, left: 0.704, text: null, overdue: false, soon: false },
    // A dock part in a unit without a bar: nothing to say of it.
    { key: 'strainer', percent: null, used: null, life: 150, left: null, text: null, overdue: false, soon: false },
    // A part in a unit without a bar keeps the words of Home Assistant.
    { key: 'sensor', percent: null, used: null, life: 30, left: null, text: '3 weeks', overdue: false, soon: false },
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
  [...root.querySelectorAll('li, dl > div')].map((row) => [...row.children].map((cell) => cell.textContent));
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

describe('the parts', () => {
  const parts = (facts: VacuumFacts, language = 'en') =>
    mount(<Parts parts={facts.parts} t={createTranslator(language)} language={language} />);

  it('show each part with what is left, as the app does', async () => {
    const root = await parts(ALL);
    expect(title(root)).toBe('Parts');
    // As the app: name and share left, the hours used, and a bar; an overdue part
    // says so and has an empty bar; the dock's parts count uses, not hours.
    expect(rows(root)).toEqual([
      ['', 'Filterused 1,234 h of 150 h', '93%', ''],
      ['', 'Side brushused 210 h of 200 h', 'Replace', ''],
      ['', 'Dock brush', '71%', ''],
      ['', 'Sensors3 weeks left'],
    ]);
    const bars = [...root.querySelectorAll<HTMLElement>('.part-bar')];
    expect(bars.map((bar) => bar.style.getPropertyValue('--left'))).toEqual(['0.922', '0', '0.704']);
    expect(bars.every((bar) => bar.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(root.querySelector('.part-left.replace')?.textContent).toBe('Replace');
    // Nothing that changes anything.
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('.parts')!.classList.contains('part-parts')).toBe(true);
  });

  it('name the strainer a tray when the dock has one', async () => {
    const strainer = { ...ALL.parts[0], key: 'strainer' as const };
    const plain = await mount(<Parts parts={[strainer]} t={createTranslator('en')} language="en" />);
    expect(texts(plain, '.part-name')).toEqual(['Dock strainer']);
    const tray = await mount(<Parts parts={[strainer]} tray t={createTranslator('en')} language="en" />);
    expect(texts(tray, '.part-name')).toEqual(['Cleaning tray']);
  });

  it('speak Polish', async () => {
    const root = await parts(ALL, 'pl');
    expect(title(root)).toBe('Części');
    expect(rows(root).map((row) => row.slice(1, 3))).toEqual([
      ['Filtrzużycie 1234 h z 150 h', '93%'],
      ['Szczotka bocznazużycie 210 h z 200 h', 'Wymień'],
      ['Szczotka stacji', '71%'],
      ['Czujnikizostało 3 weeks'],
    ]);
  });

  it('name every part', async () => {
    const root = await parts({
      ...noFacts(),
      parts: (['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'] as const).map(
        (key) => ({ key, percent: 25, used: null, life: 100, left: 0.25, text: null, overdue: false, soon: false }),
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
    notice: null,
    press: vi.fn(),
    pendingSetting: null,
    settingsDisabled: false,
    choose: vi.fn(),
    ...more,
  };
}
const actions = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.station-action')].map((node) => node.textContent);

describe('the station', () => {
  it('has a button for each switch of core, and Stop for the one that runs', async () => {
    const station = (controls: Controls, language = 'en') =>
      mount(<Station drying={null} controls={controls} t={createTranslator(language)} />);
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
    const root = await mount(<Station drying="1.5 h" controls={stationControls(['dry'])} t={createTranslator('en')} />);
    expect(rows(root)).toEqual([['Mop drying', '1.5 h left']]);
    expect(actions(root)).toEqual(['Empty the bin', 'Wash the mop', 'Stop drying']);
  });

  it('draws only the switches that core has', async () => {
    const controls = stationControls();
    controls.station = controls.station.filter((one) => one.action === 'dry');
    expect(actions(await mount(<Station drying={null} controls={controls} t={createTranslator('en')} />))).toEqual([
      'Dry the mop',
    ]);
  });

  it('is left out with no button and no drying, or where the controls are hidden', async () => {
    expect((await mount(<Station drying={null} controls={stationControls([], { station: [] })} t={createTranslator('en')} />)).innerHTML).toBe('');
    expect((await mount(<Station drying={null} controls={null} t={createTranslator('en')} />)).innerHTML).toBe('');
    const hidden = await mount(<Station drying="1.5 h" controls={null} t={createTranslator('en')} />);
    expect(actions(hidden)).toEqual([]);
    expect(rows(hidden)).toEqual([['Mop drying', '1.5 h left']]);
  });

  it('presses the action that was tapped', async () => {
    const controls = stationControls(['dry']);
    const root = await mount(<Station drying={null} controls={controls} t={createTranslator('en')} />);
    root.querySelectorAll<HTMLButtonElement>('.station-action').forEach((button) => button.click());
    expect(vi.mocked(controls.press).mock.calls.map(([kind]) => kind)).toEqual(['empty', 'wash', 'dry']);
  });

  it('marks what waits, and never disables a button natively', async () => {
    const controls = stationControls([], { pending: new Set(['wash' as const]), busy: true });
    controls.station = controls.station.map((one) => ({ ...one, disabled: true }));
    const root = await mount(<Station drying={null} controls={controls} t={createTranslator('en')} />);
    const [empty, wash] = root.querySelectorAll<HTMLButtonElement>('.station-action');
    expect(wash.getAttribute('aria-busy')).toBe('true');
    expect(wash.querySelector('.control-spinner')).not.toBeNull();
    expect(empty.getAttribute('aria-disabled')).toBe('true');
    expect(empty.getAttribute('aria-busy')).toBeNull();
    expect(root.querySelector('[disabled]')).toBeNull();
  });

  it('says how long the mop still dries, in English and Polish', async () => {
    let root = await mount(<Station drying="1.5 h" controls={null} t={createTranslator('en')} />);
    expect(title(root)).toBe('Dock');
    expect(rows(root)).toEqual([['Mop drying', '1.5 h left']]);
    expect(root.querySelector('.station')!.classList.contains('part-station')).toBe(true);
    root = await mount(<Station drying="1.5 h" controls={null} t={createTranslator('pl')} />);
    expect(rows(root)).toEqual([['Suszenie mopa', 'zostało 1.5 h']]);
  });

  it('is left out while the mop does not dry', async () => {
    expect((await mount(<Station drying={null} controls={null} t={createTranslator('en')} />)).innerHTML).toBe('');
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
    expect(texts(root, '.this-clean-headline > span')).toEqual(['Kitchen', '45 %']);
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
    expect(texts(root, '.this-clean-headline > span')).toEqual(['Kitchen', 'half']);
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

  it('a robot that reports little gets no made-up numbers', async () => {
    const root = await show(noFacts(), { ...active, area_m2: null, duration_s: null, room_id: null, begin: null }, 'en', null);
    expect(title(root)).toBe('This clean');
    expect(texts(root, '.this-clean-headline > span')).toEqual(['–']);
    expect(root.querySelector('.progress-bar, .stat-grid')).toBeNull();
    expect(root.textContent).not.toMatch(/\d/);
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
  ])('a zone clean is headed by what it is: %s', (_, live, state, headline) => {
    expect(cleanHeadline({ ...active, ...live }, state, t)).toBe(headline);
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
    { error: 'vacuum', text: 'Wheels jammed' },
    { error: 'dock', text: 'Duct blockage' },
  ];

  it('the warnings are one block without a title, each with its own icon, the battery for low battery', async () => {
    const root = await mount(warn([...EVERY, { error: 'vacuum', text: 'Low battery', low: true }]));
    const block = root.querySelector('.now-warnings')!;
    expect(block.querySelector('h3, .section-head')).toBeNull();
    expect(texts(root, '.now-warnings li')).toEqual([
      'Not enough clean water',
      'Clean water tank empty',
      'Dirty water tank full',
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
    const root = await mount(warn([{ error: 'vacuum', text: 'Robot utknął' }, { error: 'dock', text: 'Zator' }], 'pl'));
    expect(texts(root, '.now-warnings li')).toEqual(['Robot utknął', 'Stacja: Zator']);
  });

  it('speak Polish, and never scroll on their own', async () => {
    const root = await mount(warn(ALL.warnings, 'pl'));
    expect(texts(root, '.now-warnings li')).toEqual(['Pełny zbiornik brudnej wody', 'Wheels jammed']);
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
