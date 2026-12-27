import { render } from 'preact';
import { act } from 'preact/test-utils';
import liveDockSettings from '../../../../tests/fixtures/websocket/live_dock_settings.json';
import liveCarpetSettings from '../../../../tests/fixtures/websocket/live_carpet_settings.json';
import liveCameraSettings from '../../../../tests/fixtures/websocket/live_camera_settings.json';
import liveFloorSettings from '../../../../tests/fixtures/websocket/live_floor_settings.json';
import liveRobotSettings from '../../../../tests/fixtures/websocket/live_robot_settings.json';
import liveIdle from '../../../../tests/fixtures/websocket/live_idle.json';
import type { DashboardData, PanelControls } from '../../card/panels';
import type { PendingSetting } from '../../data/controls';
import type { DeviceReads, SettingsGroup } from '../../data/device-settings';
import type { Part } from '../../data/facts';
import type { Loadable } from '../../data/hooks';
import { PhotoChanges } from '../../data/photo-changes';
import type { DeviceSettingRow, DeviceSettingsGroup, DockAction, DockTask, LivePayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, noFacts, texts, VACUUM } from '../../testing/fake-hass';
import { fire, move } from '../../testing/slider';
import type { Form } from '../../ui/form';
import { ICONS, type IconName } from '../../ui/icons';
import { SettingsPanel } from './index';

const ROWS = liveDockSettings.device_settings.dock.rows as DeviceSettingRow[];
const liveOf = (rows: DeviceSettingRow[] | null, actions: DockAction[] = []): LivePayload =>
  ({ ...liveIdle, device_settings: rows && { dock: { rows, actions } } }) as unknown as LivePayload;
/** As in the middle of a clean, with the recognition of obstacles off. */
const BLOCKED_CARPETS = liveCarpetSettings.device_settings.carpet.rows as DeviceSettingRow[];
const BLOCKED_FLOORS = liveFloorSettings.device_settings.floor.rows as DeviceSettingRow[];
/** With do not disturb on, the voice assistant off, and a volume between two steps. */
const ROBOT = liveRobotSettings.device_settings.robot.rows as DeviceSettingRow[];
const CAMERA = (liveCameraSettings.device_settings.camera.rows as DeviceSettingRow[]).map((row) => ({ ...row, value: '1', blocked: null }));
const free = (rows: DeviceSettingRow[]) => rows.map((row) => ({ ...row, blocked: null }));
const CARPETS = free(BLOCKED_CARPETS);
const FLOORS = free(BLOCKED_FLOORS);
/** A vacuum with these groups. */
const withGroups = (groups: Partial<Record<DeviceSettingsGroup, DeviceSettingRow[]>>, actions: DockAction[] = []) => ({
  status: 'ready' as const,
  data: {
    ...liveIdle,
    device_settings: Object.fromEntries(
      Object.entries(groups).map(([group, rows]) => [group, { rows, actions: group === 'dock' ? actions : [] }]),
    ),
  } as unknown as LivePayload,
});
const jobs = (tray: DockAction['blocked'] = null, tank: DockAction['blocked'] = tray): DockAction[] => [
  { key: 'clean_tray', blocked: tray },
  { key: 'drain_tank', blocked: tank },
];
const without = (...keys: string[]) => ROWS.filter((row) => !keys.includes(row.key));
const WASHING = ['smart_wash', 'wash_towel_mode', 'wash_water_temperature', 'cleaning_fluid'];

const reads = (more: Partial<DeviceReads> = {}): DeviceReads => ({ retry: vi.fn(), opening: false, retrying: new Set(), ...more });
const controlsOf = (more: Partial<PanelControls> = {}) =>
  ({
    notices: [],
    pendingSettings: new Map(),
    settingsBlocked: () => false,
    chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    pending: new Set(),
    justStopped: () => false,
    dockActions: (['clean_tray', 'drain_tank'] as DockTask[]).map((key) => ({ key, running: false, disabled: false })),
    runDockAction: vi.fn(),
    stop: vi.fn(),
    ...more,
  }) as unknown as PanelControls;

interface Props {
  live?: Loadable<LivePayload>;
  controls?: PanelControls | null;
  asks?: DeviceReads;
  language?: string;
  form?: Form;
  drying?: boolean;
  parts?: Part[];
  unread?: Part['key'][];
  /** Hears the group each render asks for, once it can be seen. */
  asked?: (group: DeviceSettingsGroup) => void;
  /** Hears whether the tab can be seen, at each render. */
  seen?: (visible: boolean) => void;
  kept?: Map<string, SettingsGroup>;
}
const element = ({ live = { status: 'ready', data: liveOf(ROWS) }, controls = controlsOf(), asks = reads(), language = 'en', form = 'wide', drying = false, parts = [], unread = [], asked, seen, kept = new Map() }: Props) => (
  <SettingsPanel
    data={
      {
        live,
        controls,
        useDeviceSettings: (group: DeviceSettingsGroup, visible: boolean) => {
          if (visible) {
            asked?.(group);
          }
          seen?.(visible);
          return asks;
        },
        settingsGroups: kept,
        legendMemory: new Map(),
        entityId: VACUUM,
        photoChanges: new PhotoChanges(),
        facts: { ...noFacts(), parts, partsUnread: unread, station: [{ action: 'dry', entityId: 'switch.dry', on: drying }] },
      } as unknown as DashboardData
    }
    nav={{ panel: 'settings', recordId: null, view: 'cleans', available: () => true, open: () => {} }}
    t={createTranslator(language)}
    language={language}
    form={form}
  />
);
const show = (props: Props = {}) => mount(element(props));
/** The titles of the sections, by the column they stand in. */
const columns = (root: ParentNode) =>
  ['list', 'stage', 'details'].map((zone) => texts(root, `.zone-${zone} .section-title`));
/** The name of a row, without the line that says what it does. */
const nameOf = (row: Element) => row.querySelector('.setting-label')!.firstChild!.textContent;
const lines = (root: ParentNode) =>
  [...root.querySelectorAll('.setting-row')].map((row) => [nameOf(row), ...texts(row, '.setting-value')].join(': '));
const rowOf = (root: ParentNode, label: string) =>
  [...root.querySelectorAll<HTMLElement>('.setting-row')].find((row) => nameOf(row) === label)!;
const tap = (target: Element) => act(() => (target as HTMLElement).click());

describe('the Settings panel', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  // The icon of a section is its meaning (FRONTEND rule 11), as in ui/section-icons.test.tsx.
  it.each<[SettingsGroup, Record<string, IconName>]>([
    ['dock', { 'Mop washing': 'mopWash', 'Emptying the bin': 'dustEmpty', 'Mop drying': 'mopDry' }],
    ['carpet', { Carpets: 'carpets', 'Vacuuming carpets': 'vacuumCarpets' }],
    ['floor', { 'Driving and mops': 'driving', 'Thorough cleaning': 'thorough', 'Avoiding obstacles': 'avoiding' }],
    ['robot', { 'Sound and voice': 'sound', 'Buttons and lights': 'buttons', Battery: 'battery', 'Quiet hours': 'quiet' }],
    ['camera', { 'Obstacle recognition': 'recognition', Photos: 'photos' }],
    ['maintenance', { Parts: 'parts', 'Cleaning the dock': 'station' }],
  ])('the sections of the group %s have their icons', async (group, icons) => {
    const live = withGroups({ dock: ROWS, carpet: CARPETS, floor: FLOORS, robot: ROBOT, camera: CAMERA }, jobs());
    const root = await show({ live, kept: new Map([[VACUUM, group]]) });
    const drawn = [...root.querySelectorAll('.zones .section-head')].map((head) => [
      head.querySelector('.section-title')!.textContent,
      head.querySelector(':scope > svg.icon path')?.getAttribute('d'),
    ]);
    expect(Object.fromEntries(drawn)).toEqual(Object.fromEntries(Object.entries(icons).map(([title, icon]) => [title, ICONS[icon]])));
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
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: group %s, sections %s', 'dock', 'washing, emptying, drying',
    );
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

  it('a row the card does not know is not shown', async () => {
    const newer = { ...ROWS[0], key: 'something_newer' };
    expect(lines(await show({ live: { status: 'ready', data: liveOf([newer, ROWS[0]]) } }))).toEqual(['When to wash: After each room']);
  });

  /** Shown at the group Maintenance. */
  const atParts = () => new Map<string, SettingsGroup>([[VACUUM, 'maintenance']]);
  const all = { status: 'ready' as const, data: liveOf(ROWS, jobs()) };
  const PART: Part = { key: 'filter', percent: 72, used: 42, life: 150, left: 0.72, hoursLeft: 108, text: null, overdue: false, soon: false };
  it.each<Form>(['wide', 'medium', 'split', 'narrow'])('the parts and the jobs of the dock stand side by side in their columns (%s)', async (form) => {
    const root = await show({ live: all, form, kept: atParts(), parts: [PART] });
    expect(columns(root)).toEqual([['Parts'], ['Cleaning the dock'], []]);
    expect(texts(root, '.part-name')).toEqual(['Filter']);
    expect(root.querySelector('.zone-list')!.getAttribute('data-scroll-name')).toBe('Parts');
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: group %s, sections %s', 'maintenance', 'parts, dock_jobs',
    );
  });

  it.each<[string, Props, string[][]]>([
    ['a vacuum with neither settings nor jobs', { live: { status: 'ready', data: liveOf(null) } }, [['Parts'], [], []]],
    ['an older integration', { live: { status: 'ready', data: { ...liveIdle, device_settings: undefined } as unknown as LivePayload } }, [['Parts'], [], []]],
    ['a dock with jobs and no setting', { live: { status: 'ready', data: liveOf([], jobs()) } }, [['Parts'], ['Cleaning the dock'], []]],
    ['that one with the controls hidden', { live: { status: 'ready', data: liveOf([], jobs()) }, controls: null }, [['Parts'], [], []]],
    ['a row the card does not know alone', { live: { status: 'ready', data: liveOf([{ ...ROWS[0], key: 'something_newer' }]) } }, [['Parts'], [], []]],
  ])('Maintenance stands alone, without the list of groups: %s', async (_, props, expected) => {
    const root = await show({ ...props, parts: [PART] });
    expect(columns(root)).toEqual(expected);
    expect(root.querySelector('.group-list')).toBeNull();
    expect(texts(root, '.part-name')).toEqual(['Filter']);
  });

  it('Maintenance asks the vacuum for nothing, and a group does as it is chosen', async () => {
    const asked = vi.fn();
    const kept = atParts();
    const root = await show({ live: all, kept, asked });
    expect(asked).not.toHaveBeenCalled();
    await tap(root.querySelector('.group-button')!);
    expect(asked.mock.calls).toEqual([['dock']]);
  });

  it('names the dock strainer a cleaning tray when the live push says the dock has one', async () => {
    const strainer = { kept: atParts(), parts: [{ ...PART, key: 'strainer' as const }] };
    expect(texts(await show({ ...strainer, live: all }), '.part-name')).toEqual(['Dock strainer']);
    const tray = { ...all, data: { ...all.data, dock_tray: true } };
    expect(texts(await show({ ...strainer, live: tray }), '.part-name')).toEqual(['Cleaning tray']);
  });

  it('says a reset that did not go through once, at the row of its part, and above the sections where there is no such row', async () => {
    const text = "The vacuum didn't confirm the reset. Check whether the value changed.";
    const other = 'Couldn\'t change "When to wash".';
    const controls = controlsOf({ notices: [text, other], otherNotices: [other], resetNotice: { part: 'filter', text } });
    const said = (root: ParentNode) => [texts(root, '.tab-notices li'), texts(root, '.part-notice li')];
    expect(said(await show({ live: all, kept: atParts(), parts: [PART], controls }))).toEqual([[other], [text]]);
    expect(said(await show({ live: all, kept: atParts(), parts: [{ ...PART, key: 'sensor' }], controls }))).toEqual([[text, other], []]);
    expect(said(await show({ live: all, parts: [PART], controls }))).toEqual([[text, other], []]);
    // Also a part whose sensor has no value has its row.
    expect(said(await show({ live: all, kept: atParts(), parts: [{ ...PART, key: 'sensor' }], unread: ['filter'], controls }))).toEqual([[other], [text]]);
  });

  const NOT_DOCKED = 'Available when the vacuum is on its dock with no unfinished clean.';
  const DOCK_BUSY = 'Wait until the dock has finished.';
  const DIRTY_TANK = "Check the dock's dirty water tank.";
  const DRYING = 'Mop drying starts over after either of these.';
  it.each<[string, DockAction[], boolean, string | null]>([
    ['nothing against them', jobs(), false, null],
    ['the mop dries', jobs(), true, DRYING],
    ['away or a clean open', jobs('not_docked'), true, NOT_DOCKED],
    ['the dock works', jobs('dock_busy'), true, DOCK_BUSY],
    ['the tank', jobs(null, 'dirty_tank'), true, DIRTY_TANK],
    // As a charging problem: the tray may be cleaned.
    ['one of them', jobs(null, 'not_docked'), false, NOT_DOCKED],
    // One line, by the order of the reasons and not of the jobs.
    ['two reasons', jobs('dirty_tank', 'dock_busy'), false, DOCK_BUSY],
    ['two others', jobs('dock_busy', 'not_docked'), false, NOT_DOCKED],
  ])('says in one line under the jobs: %s', async (_, actions, drying, line) => {
    const root = await show({ live: { status: 'ready', data: liveOf(ROWS, actions) }, drying, kept: atParts() });
    expect(texts(root, '.dock-jobs > .control-note')).toEqual(line === null ? [] : [line]);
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
    expect(root.querySelector('.settings-body .zones button')).toBeNull();
    await tap(rowOf(root, 'Floor cleaning solution'));
    expect(asks.retry).not.toHaveBeenCalled();
  });

  it.each<[Loadable<LivePayload>, string]>([
    [{ status: 'loading' }, 'Loading…'],
    [{ status: 'error', code: 'unavailable' }, 'The data is not available right now. The card shows it once it is back.'],
  ])('says so when there is nothing to show (%j)', async (live, text) => {
    const root = await show({ live });
    expect(root.querySelector('.notice')?.textContent).toBe(text);
    expect(root.querySelector('.zones')).toBeNull();
  });
});

describe('the groups of settings', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });
  const all = withGroups({ dock: ROWS, carpet: CARPETS, floor: FLOORS, robot: ROBOT, camera: CAMERA }, jobs());
  const names = (root: ParentNode) => texts(root, '.group-button');
  const current = (root: ParentNode) => texts(root, '.group-button[aria-current="true"]');
  const groupButton = (root: ParentNode, name: string) =>
    [...root.querySelectorAll<HTMLElement>('.group-button')].find((one) => one.textContent === name)!;

  it.each<[string, Loadable<LivePayload>, string[]]>([
    ['all six, in their order', withGroups({ camera: CAMERA, robot: ROBOT, floor: FLOORS, carpet: CARPETS, dock: ROWS }), ['Dock', 'Carpets', 'Floors', 'Vacuum', 'Camera', 'Maintenance']],
    ['one with settings', withGroups({ dock: ROWS }), ['Dock', 'Maintenance']],
    ['none for Maintenance alone', withGroups({}), []],
    ['a group without a row the card knows is none', withGroups({ dock: ROWS, floor: [{ ...FLOORS[0], key: 'something_newer' }] }), ['Dock', 'Maintenance']],
    ['an empty one neither', withGroups({ dock: ROWS, carpet: [], floor: FLOORS }), ['Dock', 'Floors', 'Maintenance']],
  ])('lists %s', async (_, live, expected) => {
    const root = await show({ live });
    expect(names(root)).toEqual(expected);
    expect(root.querySelector('.group-list') === null).toBe(expected.length === 0);
    expect(root.querySelector('.settings-body')!.classList.contains('grouped')).toBe(expected.length > 0);
  });

  it('in Polish, named as the tab', async () => {
    const root = await show({ live: all, language: 'pl' });
    expect(names(root)).toEqual(['Stacja', 'Dywany', 'Podłogi', 'Robot', 'Kamera', 'Konserwacja']);
    expect(root.querySelector('[role="navigation"]')!.getAttribute('aria-label')).toBe('Ustawienia');
  });

  it('the jobs make no group of the dock without a setting', async () => {
    const live = withGroups({ dock: [], floor: FLOORS }, jobs());
    expect(names(await show({ live }))).toEqual(['Floors', 'Maintenance']);
  });

  it.each<[DeviceSettingsGroup, DeviceSettingRow[]]>([['carpet', CARPETS], ['floor', FLOORS], ['robot', ROBOT], ['camera', CAMERA]])(
    'opens on %s where it is the first with something to set, the only one asked for',
    async (group, rows) => {
      const live = withGroups({ [group]: rows });
      const asked = vi.fn();
      const root = await show({ live, asked });
      expect(names(root)).toHaveLength(2);
      expect(asked.mock.calls).toEqual([[group]]);
    },
  );

  const DOCK = [['Mop washing'], ['Emptying the bin', 'Mop drying'], []];
  const FLOOR = [['Driving and mops'], ['Thorough cleaning', 'Avoiding obstacles'], []];
  const OWN = [['Sound and voice', 'Buttons and lights', 'Battery'], ['Quiet hours'], []];
  const SIGHT = [['Obstacle recognition'], ['Photos'], []];
  it.each<[string, Form, string[][]]>([
    ['Dock', 'wide', DOCK],
    ['Dock', 'medium', DOCK],
    ['Dock', 'split', DOCK],
    ['Dock', 'narrow', DOCK],
    ['Carpets', 'wide', [['Carpets'], ['Vacuuming carpets'], []]],
    ['Carpets', 'narrow', [['Carpets'], ['Vacuuming carpets'], []]],
    ['Floors', 'wide', FLOOR],
    ['Floors', 'medium', FLOOR],
    ['Floors', 'narrow', FLOOR],
    ['Vacuum', 'wide', OWN],
    ['Vacuum', 'medium', OWN],
    ['Vacuum', 'narrow', OWN],
    ['Camera', 'wide', SIGHT],
    ['Camera', 'medium', SIGHT],
    ['Camera', 'narrow', SIGHT],
  ])('the sections of %s on a %s card, in their columns', async (name, form, expected) => {
    const root = await show({ live: all, form });
    await tap(groupButton(root, name));
    expect(columns(root)).toEqual(expected);
  });

  it('has a row for each setting, none of them with a raw key', async () => {
    for (const language of ['en', 'pl']) {
      const root = await show({ live: all, language });
      for (const [index, rows] of [ROWS, CARPETS, FLOORS, ROBOT, CAMERA].entries()) {
        await tap(root.querySelectorAll('.group-button')[index]);
        expect(lines(root)).toHaveLength(rows.length);
        expect(lines(root).join()).not.toContain('_');
      }
    }
  });

  it('shows the tapped group, the only one asked for, and keeps the focus on it', async () => {
    const asked = vi.fn();
    const kept = new Map<string, SettingsGroup>();
    const root = await show({ live: all, asked, kept });
    expect(current(root)).toEqual(['Dock']);
    expect(asked.mock.calls).toEqual([['dock']]);
    const button = groupButton(root, 'Carpets');
    button.focus();
    await tap(button);
    expect(current(root)).toEqual(['Carpets']);
    expect(asked.mock.lastCall).toEqual(['carpet']);
    expect(document.activeElement).toBe(button);
    // The same button at another width.
    await act(() => render(element({ live: all, asked, kept, form: 'narrow' }), root));
    expect(document.activeElement).toBe(button);
    expect(asked.mock.calls.flat()).not.toContain('floor');
  });

  it('opens on the group chosen last for that vacuum', async () => {
    const kept = new Map<string, SettingsGroup>([['vacuum.other', 'floor']]);
    const root = await show({ live: all, kept });
    expect(current(root)).toEqual(['Dock']);
    await tap(groupButton(root, 'Carpets'));
    expect(current(await show({ live: all, kept }))).toEqual(['Carpets']);
    expect([...kept]).toEqual([['vacuum.other', 'floor'], [VACUUM, 'carpet']]);
  });

  it('falls back to the first group there is where the chosen one is not, and gives it the focus', async () => {
    const kept = new Map<string, SettingsGroup>([[VACUUM, 'floor']]);
    const asked = vi.fn();
    const root = await show({ live: all, kept, asked });
    rowOf(root, 'Driving direction').focus();
    await act(() => render(element({ live: withGroups({ dock: ROWS, carpet: CARPETS }), kept, asked }), root));
    await act(async () => {});
    expect(current(root)).toEqual(['Dock']);
    expect(asked.mock.lastCall).toEqual(['dock']);
    expect(document.activeElement).toBe(groupButton(root, 'Dock'));
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused row %s went; the focus goes to %s', 'clean_direction', 'the current group',
    );
  });

  it('a focused job, or a focused group, that goes gives the focus to the shown group', async () => {
    const root = await show({ live: all, kept: new Map([[VACUUM, 'maintenance']]) });
    root.querySelector<HTMLElement>('.action-clean_tray')!.focus();
    await tap(groupButton(root, 'Floors'));
    await act(async () => {});
    expect(document.activeElement).toBe(groupButton(root, 'Floors'));
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused job went; the focus goes to %s', 'the current group',
    );
    await act(() => render(element({ live: withGroups({ dock: ROWS, carpet: CARPETS }) }), root));
    await act(async () => {});
    expect(document.activeElement).toBe(groupButton(root, 'Dock'));
    expect(console.debug).toHaveBeenCalledWith(
      'roborock-dashboard-card: settings: the focused group %s went; the focus goes to %s', 'floor', 'the current group',
    );
  });

  it('shows Maintenance while the vacuum has no settings for a moment, then the group again', async () => {
    const asked = vi.fn();
    const floor = withGroups({ floor: FLOORS });
    const root = await show({ live: floor, asked });
    await act(() => render(element({ live: { status: 'ready', data: liveOf(null) }, asked }), root));
    expect(columns(root)[0]).toEqual(['Parts']);
    await act(() => render(element({ live: floor, asked }), root));
    expect(columns(root)[0]).toEqual(['Driving and mops']);
    expect(new Set(asked.mock.calls.flat())).toEqual(new Set(['floor']));
  });

  it('can be seen while the page is, also when it began without anything to show', async () => {
    const seen = vi.fn();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const turned = () =>
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    const root = await show({ live: { status: 'loading' }, seen });
    expect(seen).not.toHaveBeenCalled();
    await act(() => render(element({ live: { status: 'ready', data: liveOf(null) }, seen }), root));
    expect(seen).not.toHaveBeenCalledWith(true);
    await act(() => render(element({ seen }), root));
    state.mockReturnValue('visible');
    await turned();
    expect(seen).toHaveBeenLastCalledWith(true);
    state.mockReturnValue('hidden');
    await turned();
    expect(seen).toHaveBeenLastCalledWith(false);
  });

  it('begins a group at its top, and leaves the scroll alone otherwise', async () => {
    const kept = new Map<string, SettingsGroup>();
    const root = await show({ live: all, kept });
    const zones = [...root.querySelectorAll<HTMLElement>('.zones > div')];
    const scrolled = () => zones.map((zone) => zone.scrollTop);
    zones.forEach((zone) => (zone.scrollTop = 80));
    await act(() => render(element({ live: { ...all, data: { ...all.data, battery: 41 } }, kept }), root));
    await act(() => render(element({ live: all, kept, form: 'medium' }), root));
    await tap(groupButton(root, 'Dock'));
    expect(scrolled()).toEqual([80, 80, 80]);
    await tap(groupButton(root, 'Floors'));
    expect(scrolled()).toEqual([0, 0, 0]);
    expect([...root.querySelectorAll('.zones > div')]).toEqual(zones);
  });

  it('a tap on the group that stands in for a missing one is a choice', async () => {
    const kept = new Map<string, SettingsGroup>([[VACUUM, 'floor']]);
    const without = withGroups({ dock: ROWS, carpet: CARPETS });
    const root = await show({ live: without, kept });
    await tap(groupButton(root, 'Dock'));
    await act(() => render(element({ live: all, kept }), root));
    expect(current(root)).toEqual(['Dock']);
  });

  it('closes the open row with its group', async () => {
    const root = await show({ live: all });
    await tap(rowOf(root, 'When to wash'));
    expect(root.querySelector('.setting-choice')).not.toBeNull();
    await tap(groupButton(root, 'Floors'));
    expect(root.querySelector('.setting-choice')).toBeNull();
    await tap(groupButton(root, 'Dock'));
    expect(root.querySelector('.setting-choice')).toBeNull();
  });

  it('a row of another group than the dock is of that group', async () => {
    const pendingSettings = new Map<string, PendingSetting>([['carpet.carpet_mode', { option: 'avoid', sending: true }]]);
    const settingsBlocked = vi.fn(() => false);
    const controls = controlsOf({ pendingSettings, settingsBlocked });
    const root = await show({ live: all, controls, kept: new Map([[VACUUM, 'carpet']]) });
    expect(lines(root)[0]).toBe('On carpets: Avoid');
    expect(settingsBlocked).toHaveBeenLastCalledWith('carpet');
    await tap(rowOf(root, 'On carpets'));
    await tap(root.querySelectorAll('.setting-list-option')[2]);
    expect(controls.chooseDevice).toHaveBeenCalledExactlyOnceWith('carpet', 'carpet_mode', 'cross', undefined);
  });

  it('a switch of the group sends the other value at the tap', async () => {
    const controls = controlsOf({ pendingSettings: new Map([['floor.mop_reach', { option: '1', sending: true }]]) });
    const root = await show({ live: all, controls, kept: new Map([[VACUUM, 'floor']]) });
    expect(rowOf(root, 'Driving direction').hasAttribute('role')).toBe(false);
    expect([...root.querySelectorAll('[role="switch"]')].map((one) => [nameOf(one), one.getAttribute('aria-checked')])).toEqual([
      ['Leave the mops at the dock', 'true'],
      ['Extending side brush', 'true'],
      ['Extending mop', 'true'],
      ['Narrow gaps', 'false'],
      ['Mop dirty places again', 'true'],
      ['Heavy dirt', 'true'],
      ['Around pet things', 'false'],
    ]);
    await tap(rowOf(root, 'Narrow gaps'));
    await tap(rowOf(root, 'Extending mop'));
    expect(vi.mocked(controls.chooseDevice).mock.calls).toEqual([
      ['floor', 'gap_clean', '1', undefined],
      ['floor', 'mop_reach', '0', undefined],
    ]);
  });

  it('says once in a section why its rows wait; the five floor rows that go during a clean do not', async () => {
    const live = withGroups({ carpet: BLOCKED_CARPETS, floor: BLOCKED_FLOORS });
    const root = await show({ live });
    const said = () =>
      [...root.querySelectorAll('.setting-list')].map((list) => [
        texts(list, '.control-note'), list.querySelectorAll('[aria-disabled]').length, list.querySelectorAll('.setting-row').length,
      ]);
    const clean = ['Available once the clean is over.'];
    expect(said()).toEqual([[clean, 1, 1], [clean, 5, 5]]);
    await tap(groupButton(root, 'Floors'));
    expect(said()).toEqual([[[], 0, 4], [clean, 4, 4], [['Turn on obstacle recognition first.'], 1, 1]]);
  });

  it('one without a value yet waits too, and has its section say why', async () => {
    const unknown = (status: DeviceSettingRow['status']) =>
      withGroups({ floor: FLOORS.map((row) => (row.key === 'heavy_dirt' ? { ...row, status, value: null, options: [], blocked: 'task_running' as const } : row)) });
    for (const status of ['reading', 'unread'] as const) {
      const asks = reads();
      const root = await show({ live: unknown(status), asks });
      expect(texts(root, '.settings-thorough .control-note'), status).toEqual(['Available once the clean is over.']);
      // One not read is no change: it can be asked for all the same. One being read is dimmed.
      expect(rowOf(root, 'Heavy dirt').classList.contains('dim'), status).toBe(status === 'reading');
      await tap(rowOf(root, 'Heavy dirt'));
      expect(asks.retry).toHaveBeenCalledTimes(status === 'unread' ? 1 : 0);
    }
  });

  it('says why also where the first row of the section is free', async () => {
    const live = withGroups({ floor: FLOORS.map((row) => (row.key === 'heavy_dirt' ? { ...row, blocked: 'task_running' as const } : row)) });
    const root = await show({ live });
    expect(texts(root, '.settings-thorough .control-note')).toEqual(['Available once the clean is over.']);
    expect(rowOf(root, 'Narrow gaps').hasAttribute('aria-disabled')).toBe(false);
    expect(rowOf(root, 'Heavy dirt').getAttribute('aria-disabled')).toBe('true');
  });

  it('only with Vacuum only the carpets have more rows, and the card says that another choice hides them', async () => {
    const footer = (root: ParentNode) => texts(root, '.settings-carpets .control-note');
    const only = withGroups({ carpet: CARPETS });
    const said = 'Any other choice hides the options of vacuuming carpets, and the vacuum turns some of them off.';
    const root = await show({ live: only });
    expect(footer(root)).toEqual([said]);
    // Under the open values too.
    await tap(rowOf(root, 'On carpets'));
    expect(root.querySelector('.settings-carpets .setting-list')!.lastElementChild!.textContent).toBe(said);
    const avoid = withGroups({ carpet: [{ ...CARPETS[0], value: 'avoid' }] });
    await act(() => render(element({ live: avoid }), root));
    expect(columns(root)).toEqual([['Carpets'], [], []]);
    expect(footer(root)).toEqual([]);
  });

  it.each<[string, Props]>([
    ['the vacuum has no other row', { live: withGroups({ carpet: CARPETS.slice(0, 1) }) }],
    ['another choice is set', { live: withGroups({ carpet: [{ ...CARPETS[0], value: 'mop' }, ...CARPETS.slice(1)] }) }],
    ['the controls are hidden', { live: withGroups({ carpet: CARPETS }), controls: null }],
    ['the choice has no options', { live: withGroups({ carpet: [{ ...CARPETS[0], options: [] }, ...CARPETS.slice(1)] }) }],
    ['the vacuum updates or is offline', { live: withGroups({ carpet: CARPETS }), controls: controlsOf({ settingsBlocked: () => true }) }],
  ])('says nothing of hidden rows where %s', async (_, props) => {
    expect(texts(await show(props), '.settings-carpets .control-note')).toEqual([]);
  });

  it('with the controls hidden neither dims a blocked row nor says why, and a switch is On or Off', async () => {
    const root = await show({ live: withGroups({ floor: BLOCKED_FLOORS }), controls: null });
    expect(root.querySelector('.control-note, .dim, [aria-disabled], button.setting-row')).toBeNull();
    expect(lines(root).slice(1, 5)).toEqual([
      'Leave the mops at the dock: On', 'Extending side brush: On', 'Extending mop: Off', 'Narrow gaps: Off',
    ]);
  });

  describe('of the vacuum itself', () => {
    const own = (change: (row: DeviceSettingRow) => Partial<DeviceSettingRow> | null = () => ({})) =>
      withGroups({ robot: ROBOT.flatMap((row) => (change(row) === null ? [] : { ...row, ...change(row) })) });
    const only = (...keys: string[]) => own(({ key }) => (keys.includes(key) ? {} : null));
    const APP = 'This can be changed only in the Roborock app.';

    it('shows each with its value', async () => {
      const root = await show({ live: own(), controls: null });
      expect(lines(root)).toEqual([
        'Volume: 33%', 'Voice assistant: Off', 'Voice assistant light: Off',
        'Child lock: On', 'Button lights: On', 'Status light: Off',
        'Off-peak charging: 21:30–06:00', 'Position with an empty battery: Off',
        'Do not disturb: 22:00–07:00', 'Quieter voice: Off', 'Dimmed lights: On', 'No emptying of the bin: Off', 'No mop drying: On', 'No resuming of a clean: On',
      ]);
      expect(root.querySelector('.control-note')).toBeNull();
    });

    it('in Polish', async () => {
      const root = await show({ live: own(), language: 'pl' });
      expect(columns(root)).toEqual([['Dźwięk i głos', 'Przyciski i światła', 'Bateria'], ['Godziny ciszy'], []]);
      expect(texts(root, '.setting-item > .control-note')).toEqual(['To zmienisz tylko w aplikacji Roborock.']);
    });

    it('all but three are switches', async () => {
      const root = await show({ live: own() });
      const switches = new Set([...root.querySelectorAll('[role="switch"]')].map(nameOf));
      expect([...root.querySelectorAll('.setting-row')].map(nameOf).filter((name) => !switches.has(name))).toEqual([
        'Volume', 'Off-peak charging', 'Do not disturb',
      ]);
    });

    it.each<[string, string[], string[][]]>([
      ['no battery setting', ['volume', 'child_lock', 'dnd'], [['Sound and voice', 'Buttons and lights'], ['Quiet hours'], []]],
      ['volume alone', ['volume'], [['Sound and voice'], [], []]],
      ['quiet hours alone', ['dnd', 'dnd_vol'], [['Quiet hours'], [], []]],
    ])('leaves out the sections without rows: %s', async (_, keys, expected) => {
      expect(columns(await show({ live: only(...keys) }))).toEqual(expected);
    });

    it('what do not disturb silences is there only as the integration sends it, also without a choice', async () => {
      const root = await show({ live: own(({ key }) => (key.startsWith('dnd_') ? null : key === 'dnd' ? { value: '0' } : {})) });
      expect(texts(root, '.settings-quiet .setting-label')).toHaveLength(1);
      expect(lines(root).at(-1)).toBe('Do not disturb: Off');
      const plain = await show({ live: own(({ key }) => (key.startsWith('dnd_') ? { options: [] } : {})) });
      expect(lines(plain).slice(-5)).toEqual([
        'Quieter voice: Off', 'Dimmed lights: On', 'No emptying of the bin: Off', 'No mop drying: On', 'No resuming of a clean: On',
      ]);
      expect(plain.querySelectorAll('.settings-quiet button')).toHaveLength(1);
    });

    it('the volume opens a slider from the nearest step, and a step is sent as its percentage', async () => {
      const controls = controlsOf();
      const root = await show({ live: own(), controls });
      await tap(rowOf(root, 'Volume'));
      const range = root.querySelector<HTMLInputElement>('input[type="range"]')!;
      // 35 of 10, 15, 20...
      expect([range.value, range.getAttribute('aria-valuetext')]).toEqual(['5', '33%']);
      expect(controls.chooseDevice).not.toHaveBeenCalled();
      await fire(range, 'pointerdown');
      await move(range, 8);
      expect(lines(root)[0]).toBe('Volume: 50%');
      await fire(range, 'pointerup');
      expect(vi.mocked(controls.chooseDevice).mock.calls).toEqual([['robot', 'volume', '50', undefined]]);
      expect(range.isConnected).toBe(true);
    });

    it('both ends of the quiet hours go in one change', async () => {
      const controls = controlsOf();
      const root = await show({ live: own(), controls });
      await tap(rowOf(root, 'Do not disturb'));
      await tap(root.querySelectorAll('.setting-list-option')[1]);
      expect([...root.querySelectorAll<HTMLInputElement>('input[type="time"]')].map((one) => one.value)).toEqual(['22:00', '07:00']);
      await tap(root.querySelector('.setting-time button')!);
      expect(vi.mocked(controls.chooseDevice).mock.calls).toEqual([['robot', 'dnd', '1', '22:00-07:00']]);
    });

    it('what can be changed only in the app says so at its row, and the rest of its section can be changed', async () => {
      const controls = controlsOf();
      const root = await show({ live: own(), controls });
      expect(texts(root, '.setting-list > .control-note')).toEqual([]);
      expect(texts(root, '.control-note')).toEqual([APP]);
      const assistant = rowOf(root, 'Voice assistant');
      expect(assistant.nextElementSibling!.textContent).toBe(APP);
      expect(assistant.ariaDisabled).toBe('true');
      await tap(assistant);
      expect(controls.chooseDevice).not.toHaveBeenCalled();
      await tap(rowOf(root, 'Voice assistant light'));
      expect(vi.mocked(controls.chooseDevice).mock.calls).toEqual([['robot', 'assistant_light', '1', undefined]]);
    });

    it('any row may say it, beside the line of a section whose other rows wait', async () => {
      const floors = FLOORS.map((row) => ({ ...row, blocked: ({ gap_clean: 'app_only', mop_again: 'task_running' } as const)[row.key] ?? null }) as DeviceSettingRow);
      const root = await show({ live: withGroups({ floor: floors }) });
      expect(texts(root, '.settings-thorough .setting-list > .control-note')).toEqual(['Available once the clean is over.']);
      expect(rowOf(root, 'Narrow gaps').nextElementSibling!.textContent).toBe(APP);
      expect(texts(root, '.control-note')).toHaveLength(2);
    });
  });

  describe('of the camera', () => {
    type Change = Partial<DeviceSettingRow>;
    const camera = (changes: Record<string, Change> = {}) => withGroups({ camera: CAMERA.map((row) => ({ ...row, ...changes[row.key] })) });
    const off = (blocked: DeviceSettingRow['blocked'] = null): Change => ({ value: '0', blocked });
    const over = (root: ParentNode, section: string) => texts(root, `.settings-${section} .setting-list > .control-note`);
    const dimmed = (root: ParentNode) => [...root.querySelectorAll('.setting-row[aria-disabled="true"]')].map(nameOf);

    it('are five switches', async () => {
      const controls = controlsOf();
      const root = await show({ live: camera(), controls });
      expect([...root.querySelectorAll('.setting-row')].map((row) => [nameOf(row), row.getAttribute('role')])).toEqual(
        ['Recognition', 'Careful around pets', 'Fill light', 'Obstacle photos', 'Pet photos'].map((name) => [name, 'switch']),
      );
      expect(root.querySelector('.control-note')).toBeNull();
      await tap(rowOf(root, 'Pet photos'));
      expect(vi.mocked(controls.chooseDevice).mock.calls).toEqual([['camera', 'pet_photos', '0', undefined]]);
    });

    it('in Polish', async () => {
      expect(columns(await show({ live: camera(), language: 'pl' }))).toEqual([['Rozpoznawanie przeszkód'], ['Zdjęcia'], []]);
    });

    it.each<[string, Record<string, Change>, string[], string[], string[]]>([
      ['recognition off', { obstacle_recognition: off(), pet_care: off('recognition_off'), obstacle_photos: off('recognition_off'), pet_photos: off('recognition_off') },
        ['Care around pets needs recognition.'], ['Turn on obstacle recognition first.'], ['Careful around pets', 'Obstacle photos', 'Pet photos']],
      // The first row that waits speaks for the section.
      ['no consent', { obstacle_photos: off('app_only'), pet_photos: off('photos_off') },
        [], ['Photos can be turned on only in the Roborock app, after you agree to them there.'], ['Obstacle photos', 'Pet photos']],
      ['no consent for pet photos', { pet_photos: off('app_only') },
        [], ['Photos can be turned on only in the Roborock app, after you agree to them there.'], ['Pet photos']],
      ['photos off', { obstacle_photos: off(), pet_photos: off('photos_off') }, [], ['Pet photos need obstacle photos.'], ['Pet photos']],
      ['care off', { pet_care: off(), pet_photos: off('pet_care_off') }, [], ['Pet photos need “Careful around pets”.'], ['Pet photos']],
    ])('say over a section why its rows wait, and what is on can be turned off: %s', async (_, changes, recognition, photos, waiting) => {
      const root = await show({ live: camera(changes) });
      expect([over(root, 'recognition'), over(root, 'camera_photos')]).toEqual([recognition, photos]);
      expect(texts(root, '.control-note')).toHaveLength(recognition.length + photos.length);
      expect(dimmed(root)).toEqual(waiting);
    });

    it('one of recognition that only the app changes says so at its row', async () => {
      const root = await show({ live: camera({ pet_care: off('app_only') }) });
      expect(over(root, 'recognition')).toEqual([]);
      expect(rowOf(root, 'Careful around pets').nextElementSibling!.textContent).toBe('This can be changed only in the Roborock app.');
      expect(dimmed(root)).toEqual(['Careful around pets']);
    });

    it.each<[string, DeviceSettingRow['blocked']]>([['anybody', null], ['administrators only', 'admins_only']])(
      'one that is only shown is plain text, for %s, with nothing said over it',
      async (_, blocked) => {
        const live = withGroups({ dock: ROWS, camera: [{ ...CAMERA[0], options: [], blocked }] });
        const root = await show({ live });
        await tap(groupButton(root, 'Camera'));
        expect(columns(root)).toEqual([['Obstacle recognition'], [], []]);
        expect(lines(root)).toEqual(['Recognition: On']);
        expect(texts(root, '.setting-option-note')).toEqual(['The vacuum recognizes obstacles with its camera and avoids them.']);
        expect(root.querySelector('.control-note, .dim, .locked, button.setting-row')).toBeNull();
      },
    );
  });

  describe('that only administrators may change', () => {
    const forAdmins = (rows: DeviceSettingRow[]) => rows.map((row) => ({ ...row, blocked: 'admins_only' as const }));
    const locked = withGroups({ dock: forAdmins(ROWS), carpet: forAdmins(CARPETS), floor: FLOORS }, jobs());
    const SAID = 'Only a Home Assistant administrator can change these settings.';

    it.each<Form>(['wide', 'medium', 'narrow'])('say so once, between the list of groups and the columns (%s)', async (form) => {
      const root = await show({ live: locked, form });
      for (const name of ['Dock', 'Carpets']) {
        await tap(groupButton(root, name));
        expect(texts(root, '.setting-list > .control-note')).toEqual([]);
        const line = root.querySelector('.settings-body.locked > .control-note')!;
        expect(line.textContent).toBe(SAID);
        expect(line.previousElementSibling).toBe(root.querySelector('.group-list'));
        expect(line.nextElementSibling).toBe(root.querySelector('.zones'));
        // The values are read: neither dimmed (but a dash of one being read) nor a button, and no chevron promises more.
        expect([...root.querySelectorAll('.setting-row.dim .setting-value')].every((value) => value.textContent === '–')).toBe(true);
        expect(root.querySelectorAll('.setting-row').length).toBeGreaterThan(0);
        expect(root.querySelector('.setting-row:is([aria-disabled], button:not(.unread)), .setting-row:not(.unread) > .icon')).toBeNull();
      }
      expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings: group %s: only an administrator may change it', 'carpet');
      // A group the user may change says nothing.
      await tap(groupButton(root, 'Floors'));
      expect(root.querySelector('.locked, .control-note')).toBeNull();
    });

    it('in Polish', async () => {
      const root = await show({ live: locked, language: 'pl' });
      expect(texts(root, '.settings-body > .control-note')).toEqual(['Te ustawienia może zmieniać tylko administrator Home Assistanta.']);
    });

    it('take no tap, but one not read can still be asked for, and the jobs of the dock run', async () => {
      const controls = controlsOf();
      const asks = reads();
      const root = await show({ live: locked, controls, asks });
      await tap(rowOf(root, 'When to wash'));
      expect(root.querySelector('.setting-choice')).toBeNull();
      await tap(rowOf(root, 'Floor cleaning solution'));
      expect(asks.retry).toHaveBeenCalledExactlyOnceWith('cleaning_fluid');
      await tap(groupButton(root, 'Maintenance'));
      const tray = [...root.querySelectorAll<HTMLElement>('.settings-dock_jobs button')].find((one) => one.textContent!.includes('Clean the tray'))!;
      expect(tray.ariaDisabled).not.toBe('true');
      await tap(tray);
      expect(controls.runDockAction).toHaveBeenCalledOnce();
      await tap(groupButton(root, 'Carpets'));
      await tap(rowOf(root, 'Carpets first'));
      expect(controls.chooseDevice).not.toHaveBeenCalled();
    });

    it('show the values only with the controls hidden', async () => {
      const root = await show({ live: locked, controls: null });
      expect(root.querySelector('.locked, .control-note, [aria-disabled], button.setting-row')).toBeNull();
    });
  });

  it('an integration that sends no reason leaves the rows as they were', async () => {
    const old = (rows: DeviceSettingRow[]) => rows.map((row) => ({ ...row, blocked: undefined }) as unknown as DeviceSettingRow);
    const root = await show({ live: withGroups({ carpet: old(CARPETS), floor: old(FLOORS) }) });
    expect(root.querySelector('.locked, .dim, [aria-disabled]')).toBeNull();
  });

  it('a notice stays above the groups, also of a setting of another one', async () => {
    const root = await show({ live: all, controls: controlsOf({ notices: ['Couldn\'t change "When to wash".'] }) });
    await tap(groupButton(root, 'Floors'));
    expect(texts(root.firstElementChild!, 'li')).toEqual(['Couldn\'t change "When to wash".']);
    expect(root.firstElementChild!.nextElementSibling).toBe(root.querySelector('.group-list')!.parentElement);
  });
});
