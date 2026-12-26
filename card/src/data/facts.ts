// What core's Roborock integration already knows about a vacuum and its dock.
// Its entities are found in the registry by their translation keys and read
// from `hass.states`; nothing is asked of Home Assistant or the robot.
import { hasMessage, type Translate } from '../i18n';
import type { Hass, HassConnection, HassEntity } from './hass';
import type { LivePayload, RecordSummary } from './types';

export type PartKey = 'filter' | 'main_brush' | 'side_brush' | 'sensor' | 'dock_brush' | 'strainer';
/**
 * A part as the maintenance screen of the Roborock app counts it: the share of
 * its life left in whole percent, rounded up, and the hours used, rounded.
 */
export interface Part {
  key: PartKey;
  /** Whole percent of the life left, rounded up; 0 when overdue; null if the unit is not one of a time. */
  percent: number | null;
  /** Whole hours used; null for the dock's parts, which count uses, and without a unit of a time. */
  used: number | null;
  /** The part's full life: hours, or uses for the dock's parts. */
  life: number;
  /** 0..1 of the full life, for the bar; 0 when overdue; null if the unit is not one of a time. */
  left: number | null;
  /** Hours left, 0 or less when overdue; null for the dock's parts and without a unit of a time. */
  hoursLeft: number | null;
  /** The time left in Home Assistant's words, only for a part of the vacuum in another unit. */
  text: string | null;
  overdue: boolean;
  /** Little is left, `SOON_PERCENT` or less, but the part is not overdue. */
  soon: boolean;
}
/** The share left, in whole percent, from which a part says that it is due soon. */
const SOON_PERCENT = 20;
export type WarningKey = 'water_shortage' | 'clean_water_empty' | 'dirty_water_full';
export type Warning =
  | { key: WarningKey }
  /**
   * `code`: the name of the error without its namespace, as core's sensor gives it.
   * `low`: the robot's own error of a low battery, which has an icon of its own.
   */
  | { error: 'vacuum' | 'dock'; code: string; text: string; low?: true }
  /** An error with a code the library does not know (`unknown_errors` of the live payload). */
  | { error: 'vacuum' | 'dock'; unknown: true };
/** What the dock can be told to do, each with core's switch for it. */
export type StationAction = 'empty' | 'wash' | 'dry';
/** One of core's dock switches that the dock has and that answers. */
export interface StationSwitch {
  action: StationAction;
  entityId: string;
  /** Whether the dock is doing it now. */
  on: boolean;
}
export interface VacuumFacts {
  progress: string | null;
  /** The share of the clean done as the same sensor's number, for a bar; null without one. */
  progressValue: number | null;
  /** Whether the battery charges (or is full on the dock), as core's sensor of it says; null without one. */
  charging: boolean | null;
  /** Core's dock switches that exist and answer, in the order of the buttons. */
  station: StationSwitch[];
  /** The time left of drying the mop, only while there is some. */
  drying: string | null;
  /**
   * Whether the floor cleaning solution is empty or removed, as core's sensor
   * says (it cannot tell the two apart); null without the sensor or its value.
   */
  fluidEmpty: boolean | null;
  warnings: Warning[];
  parts: Part[];
  /** The state of one of the parts is not known, or of none: its sensor has no value now, or one without a share. */
  partsUnknown: boolean;
  /** The parts whose sensor is there without a value; they are not among `parts`. */
  partsUnread: readonly PartKey[];
  /** The time also in whole hours, from one hour on. */
  totals: { count: string | null; area: string | null; time: string | null; hours: number | null };
  /**
   * The name of the room the robot is in, as core's sensor of it says (the
   * robot's position on the map core fetched last, late by a map refresh); null
   * without one.
   */
  currentRoom: string | null;
}

/**
 * Whether the vacuum is charging, not full: core's sensor of charging stays on
 * when the battery is full, so the robot's own state and its level decide then.
 */
export function recharging(charging: boolean | null, live: Pick<LivePayload, 'state' | 'battery'> | null): boolean {
  if (live?.state === 'charging_complete' || live?.battery === 100) {
    return false;
  }
  return charging === true || live?.state === 'charging';
}

type State = Pick<LivePayload, 'state'> | null;

/** Whether the vacuum patrols: it drives around, cleans nothing, and does not tell its map. */
export const isPatrol = (live: State): boolean => live?.state === 'patrol';

/** Whether somebody drives the vacuum, from the app or with a remote: no clean either. */
export const isDrivenByHand = (live: State): boolean =>
  live?.state === 'manual_mode' || live?.state === 'remote_control_active';

const HOUR_MS = 3_600_000;
/** How long after a clean the floor is worth vacuuming before it is mopped, as in the Roborock app. */
const VACUUM_FIRST_HOURS = 72;

/**
 * The whole days since the newest of the cleans (never a patrol) ended, only once that is
 * more than `VACUUM_FIRST_HOURS` ago; null before, and where its end is not known.
 * `liveEnd` is the task end of the live timeline (in seconds): a later one is of a clean
 * whose record was not read yet, or of the newest one where its record tells no end (the
 * robot may leave it out), so it counts in place of that of the list.
 */
export function daysSinceClean(
  records: readonly Pick<RecordSummary, 'begin' | 'end'>[],
  now: number,
  liveEnd: number | null = null,
): number | null {
  // One without a beginning is never the newest: its time would be NaN, which sorts nothing.
  const began = ({ begin }: Pick<RecordSummary, 'begin'>) => Date.parse(begin ?? '') || 0;
  const [newest] = [...records].sort((a, b) => began(b) - began(a));
  if (!newest) {
    return null;
  }
  const end = Math.max(Date.parse(newest.end ?? '') || 0, (liveEnd ?? 0) * 1000);
  // One before the newest began is of an earlier clean: when the newest ended is not known.
  const hours = end && end >= began(newest) ? (now - end) / HOUR_MS : 0;
  return hours > VACUUM_FIRST_HOURS ? Math.floor(hours / 24) : null;
}

const KEYS = [
  'filter_time_left',
  'main_brush_time_left',
  'side_brush_time_left',
  'sensor_time_left',
  'cleaning_brush_time_left',
  'strainer_time_left',
  'clean_percent',
  'dock_error',
  'vacuum_error',
  'mop_drying_remaining_time',
  'water_shortage',
  'clean_box_empty',
  'dirty_box_full',
  'clean_fluid_empty',
  'total_cleaning_count',
  'total_cleaning_area',
  'total_cleaning_time',
] as const;
type CoreKey = (typeof KEYS)[number];

/**
 * The parts and their full life in hours. The dock's brush and strainer count
 * uses, which core labels as hours, so the same arithmetic gives their share;
 * their number says nothing as a time, so they have no text.
 */
const PARTS: readonly { key: PartKey; from: CoreKey; life: number; uses?: boolean }[] = [
  { key: 'filter', from: 'filter_time_left', life: 150 },
  { key: 'main_brush', from: 'main_brush_time_left', life: 300 },
  { key: 'side_brush', from: 'side_brush_time_left', life: 200 },
  { key: 'sensor', from: 'sensor_time_left', life: 30 },
  { key: 'dock_brush', from: 'cleaning_brush_time_left', life: 300, uses: true },
  { key: 'strainer', from: 'strainer_time_left', life: 150, uses: true },
];

/** The hours in one of each unit Home Assistant may give a time in. */
const HOURS = new Map([
  // Greek mu, as core writes it.
  ['μs', 1 / 3_600_000_000],
  ['ms', 1 / 3_600_000],
  ['s', 1 / 3600],
  ['min', 1 / 60],
  ['h', 1],
  ['d', 24],
  ['w', 168],
]);

const WARNINGS: readonly { key: WarningKey; from: CoreKey }[] = [
  { key: 'water_shortage', from: 'water_shortage' },
  { key: 'clean_water_empty', from: 'clean_box_empty' },
  { key: 'dirty_water_full', from: 'dirty_box_full' },
];

/** Core's switches of the dock, by translation key, in the order of the buttons. */
const SWITCHES: readonly { action: StationAction; key: string }[] = [
  { action: 'empty', key: 'dust_emptying' },
  { action: 'wash', key: 'mop_washing' },
  { action: 'dry', key: 'mop_drying' },
];

/** The error sensors, each with its own word for no error and the card's names of the errors. */
const ERRORS: readonly { error: 'vacuum' | 'dock'; from: CoreKey; fine: string; names: string }[] = [
  { error: 'vacuum', from: 'vacuum_error', fine: 'none', names: 'error' },
  { error: 'dock', from: 'dock_error', fine: 'ok', names: 'dock_error' },
];

/** The dock errors that say of a tank what its water warning says. */
const TANK_ERRORS = new Map<string, WarningKey>([
  ['water_empty', 'clean_water_empty'],
  ['waste_water_tank_full', 'dirty_water_full'],
]);

/** Core's entities of a vacuum and its dock, by translation key. */
interface Found {
  dock: boolean;
  ids: Map<string, string>;
  /** The vacuum's binary sensors without a translation key, as the one of charging. */
  untitled: string[];
}

/** Null for a vacuum without a device in the registry. */
function search(
  entities: Hass['entities'],
  devices: Hass['devices'],
  entityId: string,
): Found | null {
  const device = entities[entityId]?.device_id;
  if (!device) {
    return null;
  }
  // Core names the dock after its vacuum: `<id>_dock`.
  const own = devices?.[device]?.identifiers?.find(([domain]) => domain === 'roborock')?.[1];
  const dock = Object.entries(devices ?? {}).find(
    ([, other]) =>
      own !== undefined &&
      other?.identifiers?.some(([domain, id]) => domain === 'roborock' && id === `${own}_dock`),
  )?.[0];
  const ids = new Map<string, string>();
  const untitled: string[] = [];
  for (const entry of Object.values(entities)) {
    const ofIt = entry.device_id === device || (!!dock && entry.device_id === dock);
    if (ofIt && entry.platform === 'roborock' && entry.translation_key) {
      ids.set(entry.translation_key, entry.entity_id);
    } else if (
      entry.device_id === device &&
      entry.platform === 'roborock' &&
      entry.entity_id.startsWith('binary_sensor.')
    ) {
      untitled.push(entry.entity_id);
    }
  }
  return { dock: !!dock, ids, untitled };
}

const searched = new WeakMap<
  Hass['entities'],
  Map<string, { devices: Hass['devices']; found: Found | null }>
>();

/** `search`, kept while both registries are the same objects. */
function find(hass: Hass, entityId: string): Found | null {
  let byVacuum = searched.get(hass.entities);
  if (!byVacuum) {
    byVacuum = new Map();
    searched.set(hass.entities, byVacuum);
  }
  let kept = byVacuum.get(entityId);
  if (!kept || kept.devices !== hass.devices) {
    kept = { devices: hass.devices, found: search(hass.entities, hass.devices, entityId) };
    byVacuum.set(entityId, kept);
  }
  return kept.found;
}

/** What was logged last, by connection, vacuum and subject. */
const said = new WeakMap<HassConnection, Map<string, string>>();

/** Logs a message when it differs from the last of its subject; null says nothing. */
function logger(hass: Hass, entityId: string) {
  let last = said.get(hass.connection);
  if (!last) {
    last = new Map();
    said.set(hass.connection, last);
  }
  return (subject: string, message: string | null, ...args: unknown[]) => {
    const key = `${entityId} ${subject}`;
    const line = message === null ? '' : [message, ...args].join(' ');
    if (message !== null && last.get(key) !== line) {
      console.debug(message, ...args);
    }
    last.set(key, line);
  };
}

/** A time in whole hours, from one hour on; null for less or another unit. */
function wholeHours(entity: HassEntity | undefined): number | null {
  const hours = Number(entity?.state) * (HOURS.get(entity?.attributes.unit_of_measurement ?? '') ?? NaN);
  return hours >= 1 ? Math.round(hours) : null;
}

/**
 * `unknownErrors` are those of the live payload: core's sensor of such an error
 * reads `unknown`, as before the first status.
 */
export function vacuumFacts(
  hass: Hass,
  entityId: string,
  unknownErrors: readonly ('vacuum' | 'dock')[],
  t: Translate,
): VacuumFacts {
  const log = logger(hass, entityId);
  const found = find(hass, entityId);
  log(
    'registry',
    found
      ? null
      : 'roborock-dashboard-card: no values of core: the vacuum has no device in the registry',
  );
  log('dock', !found || found.dock ? null : 'roborock-dashboard-card: no dock device of the vacuum');

  const values = new Map<CoreKey, HassEntity>();
  for (const key of KEYS) {
    const id = found?.ids.get(key);
    const entity = id ? hass.states[id] : undefined;
    // An empty state would read as the number 0.
    if (entity?.state.trim() && entity.state !== 'unknown' && entity.state !== 'unavailable') {
      values.set(key, entity);
    }
  }
  log(
    'count',
    found ? 'roborock-dashboard-card: values of core found: %s of 17' : null,
    values.size,
  );

  // The state of a sensor as a number; null without one, or where it is none.
  const number = (key: CoreKey): number | null => {
    const value = values.has(key) ? Number(values.get(key)!.state) : Number.NaN;
    return Number.isFinite(value) ? value : null;
  };
  const words = (key: CoreKey): string | null => {
    const entity = values.get(key);
    return entity ? hass.formatEntityState(entity) : null;
  };

  // A part that counts time: its share left rounded up, to six places first, so
  // that a share of 0.7 is 70%, not 71%.
  const timeLeft = (share: number) => Math.ceil(Number((share * 100).toFixed(6)));
  // A part that counts uses: as the Roborock app counts them, from the uses
  // spent, rounded up as it comes out.
  const usesLeft = (count: number, total: number, overdue: boolean) =>
    overdue ? 0 : Math.ceil(100 * (1 - (total - Math.min(count, total)) / total));
  const parts: Part[] = [];
  for (const { key, from, life, uses } of PARTS) {
    const entity = values.get(from);
    const value = Number(entity?.state);
    if (!entity || !Number.isFinite(value)) {
      continue;
    }
    const unit = entity.attributes.unit_of_measurement;
    const hours = HOURS.get(unit!);
    const overdue = value <= 0;
    const share = hours === undefined ? null : Math.min((value * hours) / life, 1);
    const left = overdue ? 0 : share;
    const percent = left === null ? null : uses ? usesLeft(value * hours!, life, overdue) : timeLeft(left);
    const used = hours === undefined || uses ? null : Math.max(0, Math.round(life - value * hours));
    log(
      key,
      left === null ? 'roborock-dashboard-card: no bar for %s: its unit is %s' : null,
      key,
      unit || 'none',
    );
    const text = hours === undefined && !uses ? words(from) : null;
    const soon = !overdue && percent !== null && percent <= SOON_PERCENT;
    const hoursLeft = hours === undefined || uses ? null : value * hours;
    parts.push({ key, percent, used, life, left, hoursLeft, text, overdue, soon });
  }

  const partsUnread = PARTS.filter(({ key, from }) => found?.ids.has(from) && !parts.some((part) => part.key === key)).map(({ key }) => key);
  log(
    'unread parts',
    partsUnread.length > 0 ? 'roborock-dashboard-card: parts without a value: %s' : null,
    partsUnread.join(', '),
  );

  const warnings: Warning[] = WARNINGS.filter(({ from }) => values.get(from)?.state === 'on').map(
    ({ key }) => ({ key }),
  );
  for (const { error, from, fine, names } of ERRORS) {
    const entity = values.get(from);
    const tank = error === 'dock' && entity ? TANK_ERRORS.get(entity.state) : undefined;
    const repeated = warnings.some((warning) => 'key' in warning && warning.key === tank);
    if (error === 'dock') {
      log(
        'tank',
        repeated ? 'roborock-dashboard-card: dock error not shown, the %s warning says it' : null,
        tank,
      );
    }
    if (entity && entity.state !== fine && !repeated) {
      // The card's own name, as History and the timeline say it; core's words for a
      // name newer than the card, which may show as its key.
      const key = `${names}.${entity.state}`;
      const text = hasMessage(key) ? t(key) : hass.formatEntityState(entity);
      warnings.push({
        error,
        code: entity.state,
        text: text === entity.state ? text.replace(/_/g, ' ') : text,
        ...(entity.state === 'low_battery' ? { low: true as const } : {}),
      });
    } else if (!entity && unknownErrors.includes(error)) {
      warnings.push({ error, unknown: true });
    }
  }

  // A switch is there when the dock has it and it answers; the state is what the dock does.
  const station: StationSwitch[] = [];
  for (const { action, key } of SWITCHES) {
    const id = found?.ids.get(key);
    const state = id?.startsWith('switch.') ? hass.states[id]?.state : undefined;
    if (id && (state === 'on' || state === 'off')) {
      station.push({ action, entityId: id, on: state === 'on' });
    }
  }
  log(
    'station',
    station.length > 0 ? 'roborock-dashboard-card: station switches of core: %s' : null,
    station.map((one) => one.action).join(', '),
  );

  // The time left shows only while core's switch says the dock dries: the same
  // moment its button reads Stop drying.
  const drying =
    Number(values.get('mop_drying_remaining_time')?.state) > 0 &&
    station.find((one) => one.action === 'dry')?.on === true;
  const fluid = values.get('clean_fluid_empty')?.state;
  const fluidEmpty = fluid === 'on' ? true : fluid === 'off' ? false : null;
  log('fluid', fluidEmpty ? 'roborock-dashboard-card: the floor cleaning solution is empty or removed' : null);
  // Core's sensor of charging has a device class instead of a translation key.
  const charger = found?.untitled
    .map((id) => hass.states[id])
    .find((entity) => entity?.attributes.device_class === 'battery_charging');
  const charging = charger?.state === 'on' ? true : charger?.state === 'off' ? false : null;
  // The state of core's sensor is the room's name itself (an enum of the names).
  const roomId = found?.ids.get('current_room');
  const roomState = roomId ? hass.states[roomId]?.state : undefined;
  const currentRoom =
    roomState?.trim() && roomState !== 'unknown' && roomState !== 'unavailable' ? roomState : null;
  return {
    progress: words('clean_percent'),
    progressValue: number('clean_percent'),
    charging,
    station,
    drying: drying ? words('mop_drying_remaining_time') : null,
    fluidEmpty,
    warnings,
    parts,
    partsUnknown: parts.length === 0 || partsUnread.length > 0 || parts.some((part) => part.percent === null),
    partsUnread,
    totals: {
      count: words('total_cleaning_count'),
      area: words('total_cleaning_area'),
      time: words('total_cleaning_time'),
      hours: wholeHours(values.get('total_cleaning_time')),
    },
    currentRoom,
  };
}
