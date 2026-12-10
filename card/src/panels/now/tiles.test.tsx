import liveActive from '../../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import type { VacuumFacts } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { PhotoChanges } from '../../data/photo-changes';
import { mount, noFacts, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { Tiles, Warnings } from './tiles';

const active = liveActive as unknown as LivePayload;
const idle = liveIdle as unknown as LivePayload;

/** Everything core can tell. */
const ALL: VacuumFacts = {
  progress: '45 %',
  charging: true,
  drying: '1.5 h',
  warnings: [{ key: 'dirty_water_full' }, { error: 'vacuum', text: 'Wheels jammed' }],
  parts: [
    { key: 'filter', percent: 93, used: 1234, life: 150, left: 0.922, text: null, overdue: false },
    { key: 'side_brush', percent: 0, used: 210, life: 200, left: 0, text: null, overdue: true },
    { key: 'dock_brush', percent: 71, used: null, life: 300, left: 0.704, text: null, overdue: false },
    // A dock part in a unit without a bar: nothing to say of it.
    { key: 'strainer', percent: null, used: null, life: 150, left: null, text: null, overdue: false },
    // A part in a unit without a bar keeps the words of Home Assistant.
    { key: 'sensor', percent: null, used: null, life: 30, left: null, text: '3 weeks', overdue: false },
  ],
  totals: { count: '321', area: '4567 m²', time: '89 h', hours: 89 },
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

const element = (facts: VacuumFacts, live: LivePayload, language = 'en') => (
  <Tiles
    facts={facts}
    live={live}
    t={createTranslator(language)}
    language={language}
    memory={memory}
  />
);
const show = (facts: VacuumFacts, live: LivePayload, language = 'en') =>
  mount(element(facts, live, language));
const titles = (root: ParentNode) => texts(root, '.tile h3');
const rows = (root: ParentNode, tile: string) =>
  [...root.querySelectorAll(`.tile.${tile} li, .tile.${tile} dl > div`)].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );
const lines = (): string[] => debug.mock.calls.map((call: unknown[]) => call.join(' '));

describe('tiles at rest', () => {
  it('show the station and the parts, in that order, without the warnings', async () => {
    const root = await show(ALL, idle);
    expect(titles(root)).toEqual(['Dock', 'Parts']);
    expect(rows(root, 'station')).toEqual([['Mop drying', '1.5 h left']]);
    expect(root.textContent).not.toMatch(/Dirty water/);
    // As the app: name and share left, the hours used, and a bar; an overdue part
    // says so and has an empty bar; the dock's parts count uses, not hours.
    expect(rows(root, 'parts')).toEqual([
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
  });

  it('speak Polish', async () => {
    const root = await show(ALL, idle, 'pl');
    expect(titles(root)).toEqual(['Stacja', 'Części']);
    expect(rows(root, 'station')).toEqual([['Suszenie mopa', 'zostało 1.5 h']]);
    expect(rows(root, 'parts').map((row) => row.slice(1, 3))).toEqual([
      ['Filtrzużycie 1234 h z 150 h', '93%'],
      ['Szczotka bocznazużycie 210 h z 200 h', 'Do wymiany'],
      ['Szczotka stacji', '71%'],
      ['Czujnikizostało 3 weeks'],
    ]);
  });

  it('name every part', async () => {
    const root = await show(
      {
        ...noFacts(),
        parts: (['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'] as const).map(
          (key) => ({ key, percent: 25, used: null, life: 100, left: 0.25, text: null, overdue: false }),
        ),
      },
      idle,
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

  it('leave out a tile with nothing in it', async () => {
    const root = await show({ ...ALL, drying: null, warnings: [] }, idle);
    expect(titles(root)).toEqual(['Parts']);
  });

  it('leave out the parts when only a dock part without a bar is there', async () => {
    const root = await show({ ...noFacts(), parts: [ALL.parts[3]] }, idle);
    expect(root.innerHTML).toBe('');
  });

  it('are left out altogether without a value of core', async () => {
    const root = await show(noFacts(), idle);
    expect(root.innerHTML).toBe('');
    expect(lines()).toEqual(['roborock-dashboard-card: tiles shown: %s none']);
  });

  it('do not show the totals, which go with the cleans', async () => {
    const root = await show({ ...noFacts(), totals: ALL.totals }, idle);
    expect(root.innerHTML).toBe('');
  });
});

describe('tiles while cleaning', () => {
  it('show the clean and the station, and no parts', async () => {
    const root = await show(ALL, active);
    expect(titles(root)).toEqual(['This clean', 'Dock']);
    expect(rows(root, 'progress')).toEqual([
      ['Progress', '45 %'],
      ['Area', '14 m²'],
      ['Time', '18 min'],
    ]);
    expect(root.querySelector('.tile.parts')).toBeNull();
  });

  it('take the area and time of the clean, without the progress of core', async () => {
    const root = await show(noFacts(), active, 'pl');
    expect(titles(root)).toEqual(['To sprzątanie']);
    expect(rows(root, 'progress')).toEqual([
      ['Powierzchnia', '14 m²'],
      ['Czas', '18 min'],
    ]);
  });

  it('leave out what the clean has not reported', async () => {
    const root = await show(
      { ...noFacts(), progress: '5 %' },
      { ...active, area_m2: null, duration_s: null },
    );
    expect(rows(root, 'progress')).toEqual([['Progress', '5 %']]);
  });

  it('leave out the clean tile with nothing reported', async () => {
    const root = await show(noFacts(), { ...active, area_m2: null, duration_s: null });
    expect(root.innerHTML).toBe('');
  });
});

describe('tiles as a region', () => {
  it('have a name for where the stylesheet lets them scroll on their own', async () => {
    const root = await show(ALL, idle);
    const tiles = root.querySelector('.tiles')!;
    expect(tiles.getAttribute('data-scroll-name')).toBe('Vacuum and dock');
    // Not a region by themselves: the stylesheet decides (ui/region.ts).
    expect(tiles.getAttribute('role')).toBeNull();
    await mount(element(ALL, idle, 'pl'), root);
    expect(tiles.getAttribute('data-scroll-name')).toBe('Robot i stacja');
  });

  it('say which tiles they show, once for each change', async () => {
    const root = await show(ALL, idle);
    await mount(element({ ...ALL }, { ...idle, battery: 50 }), root);
    await mount(element(ALL, active), root);
    await mount(element(noFacts(), idle), root);
    expect(lines()).toEqual([
      'roborock-dashboard-card: tiles shown: %s station, parts',
      'roborock-dashboard-card: tiles shown: %s clean, station',
      'roborock-dashboard-card: tiles shown: %s none',
    ]);
  });

  it('do not say it again when they are shown anew, as when Now is opened again', async () => {
    const root = await show(ALL, idle);
    await mount(null, root);
    await mount(element(ALL, idle), root);
    expect(lines()).toEqual(['roborock-dashboard-card: tiles shown: %s station, parts']);
    // Another vacuum, or another card, says it for itself.
    memory = new PhotoChanges();
    await mount(null, root);
    await mount(element(ALL, idle), root);
    expect(lines()).toHaveLength(2);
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

  it('speak Polish, and never scroll on their own', async () => {
    const root = await mount(warn(ALL.warnings, 'pl'));
    expect(texts(root, '.now-warnings li')).toEqual(['Pełny zbiornik brudnej wody', 'Robot: Wheels jammed']);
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
