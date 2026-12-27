import history from '../../../tests/fixtures/websocket/history.json';
import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import liveIdle from '../../../tests/fixtures/websocket/live_idle.json';
import record from '../../../tests/fixtures/websocket/record.json';
import statistics from '../../../tests/fixtures/websocket/statistics.json';
import { PANELS, type DashboardData, type HistoryView } from '../card/panels';
import type { VacuumFacts } from '../data/facts';
import { PhotoChanges } from '../data/photo-changes';
import type { HistoryPayload, LivePayload, RecordPayload, StatisticsPayload } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, noFacts, noSchedules, VACUUM, pastMapOf } from '../testing/fake-hass';
import { ICONS, type IconName } from './icons';
import { mapViewOf } from '../testing/map-view';

// The icon of a section is its meaning (FRONTEND rule 11): swapping or dropping
// one must fail here, so each section of Now and History is read from the DOM.

const t = createTranslator('en');
const idle = liveIdle as unknown as LivePayload;
const active = liveActive as unknown as LivePayload;
const full = record as unknown as RecordPayload;
const records = (history as HistoryPayload).records;
const ready = <T,>(data: T) => ({ status: 'ready' as const, data });

/** Everything core can tell: the station, the parts, the warnings and the totals. */
const facts: VacuumFacts = {
  ...noFacts(),
  station: [],
  drying: '1.5 h',
  warnings: [{ key: 'dirty_water_full' }],
  parts: [{ key: 'filter', percent: 93, used: 1234, life: 150, left: 0.922, hoursLeft: 138, text: null, overdue: false, soon: false }],
  partsUnknown: false,
  partsUnread: [],
  totals: { count: '321', area: '4567 m²', time: '89 h', hours: 89 },
  currentRoom: null,
};

function data(change: Partial<DashboardData>): DashboardData {
  return {
    live: ready(idle),
    history: ready<HistoryPayload>({ records, total: records.length, complete: true }),
    stateText: 'Docked',
    loadMore: () => {},
    retryMore: () => {},
    useRecord: () => ready(full),
    usePhotos: () => ({ status: 'loading' }),
    useStatistics: () => ({ status: 'loading' }),
    useDeviceSettings: () => ({ retry: () => {}, opening: false, retrying: new Set() }),
    settingsGroups: new Map(),
    legendMemory: new Map(),
    ...noSchedules(),
    starPhoto: () => Promise.resolve(null),
    deletePhoto: () => Promise.resolve(null),
    obstaclePhoto: () => Promise.resolve({ code: 'not_found' }),
    patrolPhotos: () => Promise.resolve({ code: 'not_found' }),
    mapPicture: () => null,
    failedPictures: new Set(),
    mapShape: {},
    mapZoom: { places: new Map() },
    mapView: mapViewOf(),
    usePastMap: () => pastMapOf({ kind: 'fallback', reason: 'missing' }),
    useRecordDrawing: () => ({ status: 'none' }),
    pastMapShape: {},
    pastMapZoom: { places: new Map(), volatile: true },
    entityId: VACUUM,
    photoChanges: new PhotoChanges(),
    facts,
    ...change,
  };
}

async function panel(
  id: 'now' | 'history',
  change: Partial<DashboardData>,
  recordId: number | null = null,
  view: HistoryView = 'cleans',
) {
  const Panel = PANELS.find((one) => one.id === id)!.component;
  return mount(
    <Panel
      data={data(change)}
      nav={{ panel: id, recordId, view, available: () => true, open: () => {} }}
      t={t}
      form="narrow"
      language="en"
    />,
  );
}

const shown: Record<string, () => Promise<HTMLElement>> = {
  idle: () => panel('now', {}),
  cleaning: () => panel('now', { live: ready(active) }),
  list: () => panel('history', {}),
  details: () => panel('history', {}, full.record_id),
  patrols: () => {
    const history = { records, total: records.length, complete: true, patrols: { records, total: records.length } };
    const useStatistics = () => ready<StatisticsPayload>(statistics);
    return panel('history', { history: ready<HistoryPayload>(history), useStatistics }, null, 'patrols');
  },
  statistics: () => {
    const cleans = { records, total: records.length, complete: true, patrols: { records: [], total: 0 } };
    const useStatistics = () => ready<StatisticsPayload>(statistics);
    return panel('history', { history: ready<HistoryPayload>(cleans), useStatistics }, null, 'statistics');
  },
};

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the icons of the sections of Now and History', () => {
  it.each<[string, string, string, IconName]>([
    ['idle', '.previous-cleans', 'Before that', 'history'],
    ['list', '.totals', 'In total', 'totals'],
    ['patrols', '.totals', 'Recorded patrols', 'totals'],
    ['idle', '.station', 'Dock', 'station'],
    ['idle', '.last-clean', 'Last clean', 'finish'],
    ['cleaning', '.this-clean', 'This clean, since', 'currentClean'],
    ['cleaning', '.steps', 'Timeline', 'timeline'],
    ['details', '.past-steps', 'Timeline', 'timeline'],
    ['statistics', '.over-time', 'Cleans over time', 'overTime'],
    ['statistics', '.room-stats', 'Rooms', 'roomStats'],
    ['statistics', '.obstacles-stats', 'Most frequent obstacles', 'recognition'],
    ['statistics', '.errors-stats', 'Errors', 'errors'],
    ['statistics', '.part-dates', 'When to replace parts', 'partDates'],
  ])('%s: %s ("%s") shows the icon %s', async (state, selector, title, icon) => {
    const root = await shown[state]();
    const section = root.querySelector(selector)!;
    expect(section, selector).not.toBeNull();
    expect(section.querySelector('.section-title')?.textContent).toMatch(new RegExp(`^${title}`));
    expect(section.querySelector('.section-head > svg.icon path')?.getAttribute('d')).toBe(ICONS[icon]);
  });
});
