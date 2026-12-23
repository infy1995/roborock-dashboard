import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveDockSettings from '../../../../tests/fixtures/websocket/live_dock_settings.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import type { DashboardData, PanelControls } from '../../card/panels';
import type { PendingSetting } from '../../data/controls';
import type { DeviceReads } from '../../data/device-settings';
import type { Loadable } from '../../data/hooks';
import { PhotoChanges } from '../../data/photo-changes';
import type { DeviceSettingRow, LivePayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, noFacts, texts, VACUUM } from '../../testing/fake-hass';
import type { Form } from '../../ui/form';
import { hasSettings, SettingsPanel } from './index';

const ROWS = liveDockSettings.device_settings.dock.rows as DeviceSettingRow[];
const liveOf = (rows: DeviceSettingRow[] | null): LivePayload =>
  ({ ...liveIdle, device_settings: rows && { dock: { rows, actions: [] } } }) as unknown as LivePayload;
const without = (...keys: string[]) => ROWS.filter((row) => !keys.includes(row.key));
const WASHING = ['smart_wash', 'wash_towel_mode', 'wash_water_temperature', 'cleaning_fluid'];

const reads = (more: Partial<DeviceReads> = {}): DeviceReads => ({ retry: vi.fn(), opening: false, retrying: new Set(), ...more });
const controlsOf = (more: Partial<PanelControls> = {}) =>
  ({
    notices: [],
    pendingSettings: new Map(),
    settingsBlocked: () => false,
    chooseDevice: vi.fn(),
    ...more,
  }) as unknown as PanelControls;

interface Props {
  live?: Loadable<LivePayload>;
  controls?: PanelControls | null;
  asks?: DeviceReads;
  language?: string;
  form?: Form;
}
const element = ({ live = { status: 'ready', data: liveOf(ROWS) }, controls = controlsOf(), asks = reads(), language = 'en', form = 'wide' }: Props) => (
  <SettingsPanel
    data={
      {
        live,
        controls,
        useDeviceSettings: () => asks,
        entityId: VACUUM,
        photoChanges: new PhotoChanges(),
        facts: noFacts(),
      } as unknown as DashboardData
    }
    nav={{ panel: 'settings', recordId: null, available: () => true, open: () => {} }}
    t={createTranslator(language)}
    language={language}
    form={form}
  />
);
const show = (props: Props = {}) => mount(element(props));
/** The titles of the sections, by the column they stand in. */
const columns = (root: ParentNode) =>
  ['list', 'stage', 'details'].map((zone) => texts(root, `.zone-${zone} .section-title`));
const lines = (root: ParentNode) =>
  [...root.querySelectorAll('.setting-row')].map((row) => texts(row, '.setting-label, .setting-value').join(': '));
const rowOf = (root: ParentNode, label: string) =>
  [...root.querySelectorAll<HTMLElement>('.setting-row')].find((row) => row.querySelector('.setting-label')!.textContent === label)!;
const tap = (target: Element) => act(() => (target as HTMLElement).click());

describe('the Settings panel', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows the settings of the dock by section, each with its value', async () => {
    const root = await show();
    expect(columns(root)).toEqual([['Mop washing'], ['Emptying the bin', 'Mop drying'], []]);
    expect(lines(root)).toEqual([
      'When to wash: After each room',
      'Water amount: Automatic',
      'Water temperature: –',
      'Floor cleaning solution: Not read',
      'When to empty: During a clean too',
      'Strength: Maximum',
      'When to dry: After washing the mop',
      'Drying time: 3 h',
    ]);
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings: sections %s', 'washing, emptying, drying');
    // The columns that may scroll are named by what they hold.
    expect(root.querySelector('.zone-stage')?.getAttribute('data-scroll-name')).toBe('Emptying the bin, Mop drying');
  });

  it('in Polish', async () => {
    const root = await show({ language: 'pl' });
    expect(texts(root, '.section-title')).toEqual(['Mycie mopa', 'Opróżnianie pojemnika', 'Suszenie mopa']);
    expect(lines(root)[6]).toBe('Kiedy suszyć: Po umyciu mopa');
  });

  it.each<[string, string[], string[][]]>([
    ['without washing the next column moves left', WASHING, [['Emptying the bin', 'Mop drying'], [], []]],
    ['without the emptying only the drying', ['dust_collection_switch', 'dust_collection_mode'], [['Mop washing'], ['Mop drying'], []]],
    ['with washing alone', ROWS.map((row) => row.key).filter((key) => !WASHING.includes(key)), [['Mop washing'], [], []]],
  ])('%s', async (_, gone, expected) => {
    const root = await show({ live: { status: 'ready', data: liveOf(without(...gone)) } });
    expect(columns(root)).toEqual(expected);
  });

  it('a row keeps the focus where its section moves to the column of one that went', async () => {
    const root = await show();
    rowOf(root, 'Strength').focus();
    await act(() => render(element({ live: { status: 'ready', data: liveOf(without(...WASHING)) } }), root));
    expect(columns(root)[0]).toEqual(['Emptying the bin', 'Mop drying']);
    expect(document.activeElement).toBe(rowOf(root, 'Strength'));
  });

  it('a row the card does not know is not shown, and alone it makes no tab', async () => {
    const newer = { ...ROWS[0], key: 'something_newer' };
    expect(lines(await show({ live: { status: 'ready', data: liveOf([newer, ROWS[0]]) } }))).toEqual(['When to wash: After each room']);
    expect(hasSettings(liveOf([newer]))).toBe(false);
    expect(hasSettings(liveOf([ROWS[0]]))).toBe(true);
    expect(hasSettings(liveOf([]))).toBe(false);
    expect(hasSettings(liveOf(null))).toBe(false);
    // Jobs of the dock without a setting make no tab either.
    const { actions } = liveDockSettings.device_settings.dock;
    const jobs = { ...liveIdle, device_settings: { dock: { rows: [], actions } } } as unknown as LivePayload;
    expect(hasSettings(jobs)).toBe(false);
    const older = { ...liveIdle } as Record<string, unknown>;
    delete older.device_settings;
    expect(hasSettings(older as unknown as LivePayload)).toBe(false);
  });

  it('a tap on a value is a change of the dock; one row is open across the sections', async () => {
    const controls = controlsOf();
    const root = await show({ controls });
    await tap(rowOf(root, 'When to wash'));
    expect(texts(root, '.setting-list-option .setting-option-text')[1]).toBe('Every 10 min');
    await tap(rowOf(root, 'Strength'));
    expect(root.querySelectorAll('.setting-choice')).toHaveLength(1);
    await tap(root.querySelectorAll('.setting-list-option')[1]);
    expect(controls.chooseDevice).toHaveBeenCalledExactlyOnceWith('dock', 'dust_collection_mode', '1', undefined);
  });

  it('drying at a set time starts from the stored time, or from the one that waits', async () => {
    const controls = controlsOf();
    const root = await show({ controls });
    await tap(rowOf(root, 'When to dry'));
    await tap(root.querySelectorAll('.setting-list-option')[2]);
    expect(root.querySelector('input')!.value).toBe('13:33');
    await tap(root.querySelector('.setting-time button')!);
    expect(controls.chooseDevice).toHaveBeenCalledExactlyOnceWith('dock', 'dry_status', '2', '13:33');
    const pendingSettings = new Map<string, PendingSetting>([['dock.dry_status', { option: '2', time: '06:30', sending: false }]]);
    await act(() => render(element({ controls: controlsOf({ pendingSettings }) }), root));
    expect(rowOf(root, 'When to dry').querySelector('.setting-value')!.textContent).toBe('Daily at 06:30');
    expect(rowOf(root, 'When to dry').getAttribute('aria-busy')).toBe('true');
    await tap(rowOf(root, 'When to dry'));
    await tap(root.querySelectorAll('.setting-list-option')[2]);
    expect(root.querySelector('input')!.value).toBe('06:30');
  });

  it('a schedule the card cannot show is told without a time and offers nothing', async () => {
    const odd = ROWS.map((row) => (row.key === 'dry_status' ? { ...row, value: '2', time: null, options: [] } : row));
    const root = await show({ live: { status: 'ready', data: liveOf(odd) } });
    expect(rowOf(root, 'When to dry').textContent).toBe('When to dryAt a set time');
    expect(rowOf(root, 'When to dry').tagName).toBe('DIV');
  });

  it('a row not read asks for itself; one nobody asked for is a dash while the tab asks', async () => {
    const unasked = ROWS.map((row) => (row.key === 'wash_water_temperature' ? { ...row, status: 'unasked' as const } : row));
    const live = { status: 'ready' as const, data: liveOf(unasked) };
    const asks = reads();
    const root = await show({ live, asks });
    // The integration was loaded again with the tab open: nothing is out.
    await tap(rowOf(root, 'Water temperature'));
    await tap(rowOf(root, 'Floor cleaning solution'));
    expect(vi.mocked(asks.retry).mock.calls).toEqual([['wash_water_temperature'], ['cleaning_fluid']]);
    await act(() => render(element({ live, asks: reads({ opening: true }) }), root));
    expect(lines(root).slice(2, 4)).toEqual(['Water temperature: –', 'Floor cleaning solution: Not read']);
  });

  it('waits, dimmed, while the vacuum takes none of the changes of the dock', async () => {
    const settingsBlocked = vi.fn((group: string) => group === 'dock');
    const root = await show({ controls: controlsOf({ settingsBlocked }) });
    expect([...root.querySelectorAll('.setting-row')].every((row) => row.classList.contains('dim'))).toBe(true);
    await tap(rowOf(root, 'When to wash'));
    expect(root.querySelector('.setting-choice')).toBeNull();
  });

  it('tells above the sections what a change that did not go through may have done', async () => {
    const root = await show({ controls: controlsOf({ notices: ['Couldn\'t change "When to wash".'] }) });
    const notice = root.firstElementChild!;
    expect(notice.matches('section.section-warning[role="group"][aria-label="Warnings"]')).toBe(true);
    expect(texts(notice, 'li[role="status"]')).toEqual(['Couldn\'t change "When to wash".']);
    expect((await show()).querySelector('.section-warning')).toBeNull();
  });

  it('with the controls hidden shows the values only', async () => {
    const asks = reads();
    const root = await show({ controls: null, asks });
    expect(lines(root)[0]).toBe('When to wash: After each room');
    expect(lines(root)[3]).toBe('Floor cleaning solution: Not read');
    expect(root.querySelector('button')).toBeNull();
    await tap(rowOf(root, 'Floor cleaning solution'));
    expect(asks.retry).not.toHaveBeenCalled();
  });

  it.each<[Loadable<LivePayload>, string]>([
    [{ status: 'loading' }, 'Loading…'],
    [{ status: 'ready', data: liveOf(null) }, 'The data is not available right now. Try again later.'],
    [{ status: 'error', code: 'unavailable' }, 'The data is not available right now. Try again later.'],
  ])('says so when there is nothing to show (%j)', async (live, text) => {
    const root = await show({ live });
    expect(root.querySelector('.notice')?.textContent).toBe(text);
    expect(root.querySelector('.zones')).toBeNull();
  });
});
