// The payloads of the websocket commands, as described in docs/websocket.md.

export interface TimelineEvent {
  time: number;
  /** An event type name; `unknown` for a type the integration does not know. */
  type: string;
  raw_type: number;
  /** The raw integer fields, keyed by field number. */
  values: Record<string, number>;
}

export interface LivePayload {
  supports_live: boolean;
  active: boolean;
  state: string | null;
  battery: number | null;
  area_m2: number | null;
  duration_s: number | null;
  begin: number | null;
  room_id: number | null;
  /** Room names of the current map, keyed by room number. */
  rooms: Record<string, string>;
  events: TimelineEvent[];
  /**
   * The entity id of the image entity of the current map; null when unknown.
   * Missing in an older integration, which counts as null.
   */
  map_entity?: string | null;
  /**
   * Whether `map_entity` is only the last map told before a patrol, whose picture does
   * not show where the vacuum is: on patrol and for a while after it. Missing in an
   * older integration, which keeps no such map and counts as false.
   */
  map_before_patrol?: boolean;
  /**
   * Whether there are saved photos, or there can be: the vacuum supports them,
   * saving is on and the Roborock app does not have them off. Missing in an
   * older integration, which counts as false.
   */
  has_photos_tab?: boolean;
  /**
   * Whether this user may delete saved photos, also by taking the star that alone
   * keeps one. Missing in an older integration, which lets everybody.
   */
  can_delete_photos?: boolean;
  /**
   * Whether this user may delete the settings of all rooms. Missing in an older
   * integration, which lets everybody.
   */
  can_reset_rooms?: boolean;
  /**
   * The obstacles of the current map, placed on its picture; null when there are
   * none to show. Missing in an older integration.
   */
  obstacles?: MapObstacles | null;
  /**
   * The version of the rooms of the current map; null without them (a rotated map,
   * no bytes). The card asks `map_rooms` when it changes (data/map-rooms.ts). Missing in an
   * older integration.
   */
  map_rooms_version?: string | null;
  /**
   * The rooms of a room clean that runs, by room number, on the rooms of
   * `map_rooms_version`: a set, not an order. Null for any other clean or none.
   * Missing in an older integration, which counts as null.
   */
  task_rooms?: number[] | null;
  /**
   * The no-go zones, the no-mop zones and the walls of the current map, on its picture.
   * Null while they are not known, which is not the same as none. Missing in an older
   * integration, which counts as null.
   */
  map_limits?: MapLimits | null;
  /**
   * Which drawing of the map there is: the version of the whole answer of `map_drawing`
   * (data/map-drawing.ts), another one also as the route grows, and the flag of the map.
   * Null when there is none to give. Missing in an older integration, which has no such command.
   */
  map_drawing?: NamedDrawing | null;
  /**
   * Whether core reports a clean that is not finished (also on the dock or in an
   * error), which Resume continues; not true for a clean that only the robot's
   * state or a room start shows so far, as `active` is. Missing in an older
   * integration, which counts as false.
   */
  clean_open?: boolean;
  /** Whether core's start would send the vacuum to the dock (it was on its way there). Missing in an older integration: false. */
  returning?: boolean;
  /** Whose error has a code the library does not know. Missing in an older integration: none. */
  unknown_errors?: ('vacuum' | 'dock')[];
  /** Whether the dock has a cleaning tray (it replaces the strainer). Missing in an older integration: false. */
  dock_tray?: boolean;
  /** Why the robot goes to its dock: 1 wash the mop, 2 put it on, 3 take it off, 4 empty the bin, 5 charge, 6 change the mop; any other value, such as 0 or -1, gives no reason. Missing in an older integration: null. */
  back_type?: number | null;
  /**
   * What the dock does while `state` says it washes the mop: it cleans its tray or
   * drains the vacuum's tank. Null for a wash of the mop, for no such work and while
   * it is not known. Missing in an older integration, which counts as null.
   */
  dock_task?: DockTask | null;
  /**
   * Which actions this robot has: a cleaning order of the rooms, and `skip` and
   * `add_area`, the actions during a clean. Missing in an older integration: none.
   * `room_settings`: it keeps settings of each room; `custom_start`: chosen rooms
   * can be started with them. Both missing in an older integration: no.
   */
  control_features?: {
    order: boolean;
    skip: boolean;
    add_area: boolean;
    room_settings?: boolean;
    custom_start?: boolean;
  };
  /**
   * The cleaning settings as the Roborock app offers them; null until core
   * reports the robot's suction. Missing in an older integration.
   */
  cleaning?: CleaningPayload | null;
  /**
   * The settings of the vacuum and its dock by group, with the jobs the dock can do;
   * null for a robot without any of both. Missing in an older integration, which counts as null.
   */
  device_settings?: DeviceSettingsPayload | null;
  /**
   * What the vacuum starts by itself, as it was last read (the card asks with `schedules`);
   * null for a robot without a list of its schedules. Missing in an older integration, which counts as null.
   */
  schedules?: SchedulesPayload | null;
  /** What the vacuum says that is no fault. Missing in an older integration, which says nothing. */
  notes?: LiveNotes;
}

/** Plain lines of Now, worked out by the integration; a fact that is not known gives none. */
export interface LiveNotes {
  /** In about how many minutes the vacuum may end the paused clean; 0: under a minute. Null: not said. */
  pause_minutes: number | null;
  /** The hours of do not disturb (`["22:00", "07:00"]`), in which it may not go on with a clean by itself. */
  quiet_hours: [from: string, to: string] | null;
  map: 'dock_moved' | 'map_changed' | null;
  /** Whether it waits for off-peak hours to charge to full, and since when these run (`22:00`), if known. */
  off_peak: boolean;
  off_peak_from: string | null;
}

export type ScheduleStatus = 'unasked' | 'reading' | 'ready' | 'unread' | 'app';

/** The schedules of the live payload. Every time, day and date is the vacuum's, in `zone`. */
export interface SchedulesPayload {
  /**
   * `unasked` (to be asked for: never read, or in doubt), `reading`, `ready`, `unread` (not read
   * in full: nothing is known, never "none") or `app` (the vacuum keeps them in the Roborock app).
   */
  status: ScheduleStatus;
  /** Null without one in the next 7 days, during a clean, and while it cannot be told. */
  next: NextClean | null;
  /** How many more may start by themselves at a time that is not known; never leave them unsaid. */
  uncounted: number;
  /** The time zone of the vacuum (`Europe/Warsaw`); null when it is not known. */
  zone: string | null;
  /** Whether its clock differs from Home Assistant's. */
  zone_differs: boolean;
  /** Whether this user may change the schedules; else every change is refused with `admins_only`. */
  can_change: boolean;
  /** Whether this user may also turn on what starts no clean, such as a patrol. */
  can_turn_on_other: boolean;
  /** In the order of the vacuum; as last read, also while they are read again. */
  entries: ScheduleEntry[];
}

/** The clean that the vacuum starts next by itself. */
export interface NextClean {
  /** The `id` of its entry. */
  id: string;
  /** `2026-12-25`. */
  date: string;
  /** `17:30`. */
  time: string;
  /** 0 today, 1 tomorrow and so on, for the vacuum. */
  days_ahead: number;
}

/**
 * Why a schedule cannot be turned on: the vacuum does not accept it any more, a room of it is gone
 * from the map, or it runs once and the zone is not known or its time has passed; or only an
 * administrator may, as it starts no clean.
 */
export type ScheduleBlock = 'disable' | 'rooms_gone' | 'zone_unknown' | 'time_passed' | 'admins_only';

/** One schedule of the vacuum. */
export interface ScheduleEntry {
  id: string;
  /** Another one after any change of the schedule; empty when `state` is null. */
  version: string;
  /** `disable`: the vacuum does not accept it any more, after a change of the map. Null: not in a shape that is known. */
  state: 'on' | 'off' | 'disable' | null;
  kind: 'clean' | 'patrol' | 'other';
  /** `17:30`; null for a time that cannot be read. */
  time: string | null;
  /** Rising, 0 is Sunday; null for one that runs once or whose time cannot be read. */
  days: number[] | null;
  /** The month and the day (`12-24`) of one that runs once; the vacuum keeps no year. */
  date: string | null;
  /** The map of its rooms; null for the whole home, and when it is not told. */
  map: number | null;
  map_name: string | null;
  /**
   * Its rooms, by the names of their own map; none at all for the whole home, null when what it
   * does is not understood. `on_map`: null on another map than the current one, or without its rooms.
   */
  rooms: { id: number; name: string | null; on_map: boolean | null }[] | null;
  values: RoomValues | null;
  /** What may be changed: `all`, only the `time` and the days, or `none`. */
  edit: 'all' | 'time' | 'none';
  /** Null when nothing is against turning it on, also for one that is on; `can_change` stands beside it. */
  blocked: ScheduleBlock | null;
}

/** The code of the answer of `schedules`. */
export type ScheduleReadCode = 'ok' | 'busy' | 'not_offered' | 'unavailable';

/**
 * The answer of `schedules`, given before the reads. The rest comes with `ok` and `busy`; missing
 * in an older integration, which saves none.
 */
export interface ScheduleReadAnswer {
  code: ScheduleReadCode;
  /** Whether the vacuum lets a schedule be made or changed here, whoever asks (`can_change` tells that). */
  can_save?: boolean;
  /** Whether one may be of chosen rooms, not only of the whole home. */
  takes_rooms?: boolean;
  /** What a schedule may be set to; `smart_mode` only of the whole home. */
  modes?: RoomModeSettings[];
}

/**
 * Where the value of a row stands: `ready`; `reading` (asked, none yet); `unread`
 * (the read failed; a tap may ask again); `unasked` (no client asked yet).
 */
export type DeviceRowStatus = 'ready' | 'reading' | 'unread' | 'unasked';

/**
 * Why a setting cannot be changed now: the vacuum saves no map, does not recognize
 * obstacles, or a clean is on (no setting of the dock has such a reason); or this user
 * may not change the settings of the group, which all its rows then say. `app_only` is of one
 * row: what it could go to is set only in the Roborock app. The camera has three more: it waits
 * for a press of the vacuum's buttons, or needs an option that is off.
 */
export type DeviceBlock =
  | 'map_not_saved'
  | 'recognition_off'
  | 'task_running'
  | 'app_only'
  | 'camera_busy'
  | 'pet_care_off'
  | 'photos_off'
  | 'admins_only';

/** One setting of the vacuum or its dock, by the robot's codes as texts. */
export interface DeviceSettingRow {
  key: string;
  status: DeviceRowStatus;
  /** Null while it is not known; it may also be none of the options. */
  value: string | null;
  /** What may be chosen now, in the order to show it; empty: shown without a choice. */
  options: string[];
  /** The time of day of the drying schedule (`07:05`, with `dry_status`), or a period (`22:00-07:00`, with `dnd` and `off_peak`). */
  time: string | null;
  /** Null when nothing is against a change. Missing in an older integration: null. */
  blocked?: DeviceBlock | null;
}

/** The jobs of its own that the dock does: it cleans its tray, or drains the vacuum's tank. */
export type DockTask = 'clean_tray' | 'drain_tank';

/** A job of the dock that the vacuum can be told to do. */
export interface DockAction {
  key: DockTask;
  /** Why not now, as far as Home Assistant knows; null when nothing is against it. */
  blocked: 'not_docked' | 'dock_busy' | 'dirty_tank' | null;
}

/**
 * The settings of the live payload by group, and the jobs the dock can do (only in
 * `dock`), in the order to show them. A group the robot has nothing of is missing;
 * there may be jobs without a setting.
 */
export type DeviceSettingsPayload = Partial<
  Record<DeviceSettingsGroup, { rows: DeviceSettingRow[]; actions: DockAction[] }>
>;

/** What a setting is of: the dock, how the vacuum treats carpets, how it drives and cleans on floors, the vacuum itself, or what its camera does. */
export type DeviceSettingsGroup = 'dock' | 'carpet' | 'floor' | 'robot' | 'camera';

/** One setting that can be changed in the current mode, by the robot's codes. */
export interface CleaningSettingRow {
  /** `fan`, `water`, `route` or `passes`. */
  key: string;
  /** The robot's code now, or the passes; null for passes it does not keep. */
  current: number | null;
  options: number[];
}

/** The cleaning settings of the live payload (docs/websocket.md). */
export interface CleaningPayload {
  /**
   * `custom`, `smart_mode`, `vac_then_mop`, `vacuum`, `mop` or `vac_and_mop`;
   * null when it cannot be told yet (the cleaning sequence is not read).
   */
  mode: string | null;
  /** The modes the robot offers, in the order to show them. */
  modes: string[];
  settings: CleaningSettingRow[];
  /** Whether the robot keeps the passes; else the card sends them with a clean. */
  passes_stored: boolean;
  /**
   * Whether a control may change them: true on every model today. False shows
   * the rows as values only, without a chevron and without a choice.
   */
  editable: boolean;
  /**
   * Whether a clean of chosen rooms carries passes (robot feature 114);
   * without it the robot cleans each room once.
   */
  rooms_take_passes: boolean;
  /**
   * Whether the robot is or may be in SmartPlan, also where `mode` says otherwise for a
   * moment: the settings of each room are not told then. An older integration has none: false.
   */
  room_settings_withheld?: boolean;
}

/** One obstacle on the picture of the current map. */
export interface MapObstacle {
  /** Stays the same for this obstacle while it is on the map. */
  key: string;
  /** What asks for its photo (`uid` of `obstacle_photo`); null without a photo. */
  id: string | null;
  /** An obstacle name, as of a photo. */
  type: string;
  code: number | null;
  /** How sure the robot was, in percent. */
  accuracy: number | null;
  /** Where it is, in fractions of the width and the height of the picture. */
  x: number;
  y: number;
}

/**
 * Where the vacuum may not go or not mop: each a list of its corners `[x, y]`, four of
 * a zone (which may be turned) and two of a wall, in fractions of the picture from its
 * top left corner. A corner may lie outside the picture, below 0 or above 1. A kind that
 * is not known is null, never an empty list; at least one is known.
 */
export interface MapLimits {
  no_go: number[][][] | null;
  no_mop: number[][][] | null;
  walls: number[][][] | null;
}

/** What the live payload says of the drawing of the map. */
export interface NamedDrawing {
  version: string;
  map: number;
}

export interface MapObstacles {
  /** The size of the picture, in pixels, the positions were computed for. */
  width: number;
  height: number;
  items: MapObstacle[];
}

/** The place of a room's name, in fractions of the picture, from its top left corner. */
export interface RoomLabel {
  id: number;
  x: number;
  y: number;
}

/**
 * The rooms of the current map (`map_rooms`): `x_mm = a * x + b * y + c` and
 * `y_mm = d * x + e * y + f` for a place `(x, y)` on the picture, in fractions of
 * its width and height from its top left corner.
 */
export interface MapFrame {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * The answer of `clean_order`. `map` and `segments` come with `ok` only; no
 * room there means that the robot stores no order.
 */
export interface CleanOrderAnswer {
  code: 'ok' | 'unsupported' | 'busy' | 'timeout' | 'failed' | 'unavailable';
  map?: number;
  /** The version of the map's rooms the order belongs to. */
  map_rooms_version?: string;
  segments?: number[];
}

/** The settings of one room (or of the zones), in the robot's codes. */
export interface RoomValues {
  /** A mode as in `CleaningPayload`; null for codes of no mode. */
  mode: string | null;
  fan: number;
  water: number;
  /** Null on a robot without routes. */
  route: number | null;
  passes: number;
}

/** The settings of one room. `own`: false for one without settings yet, shown with the defaults. */
export interface RoomRow extends RoomValues {
  id: number;
  own: boolean;
}

/** What a room or a schedule may be set to in one mode, always all four settings. */
export interface RoomModeSettings {
  mode: string;
  /** Without `options` the mode offers no choice, and `default` is what is sent. */
  settings: { key: 'fan' | 'water' | 'route' | 'passes'; options: number[]; default: number | null }[];
}

/**
 * The answer of `room_settings`. All but `modes` come with `ok` only; `modes` comes
 * with each code of a robot that keeps such settings, once its features are known.
 */
export interface RoomSettingsAnswer {
  code: CleanOrderAnswer['code'];
  map?: number;
  /** The version of the map's rooms the settings belong to. */
  map_rooms_version?: string;
  /** The version of the settings of all rooms, which a change names. */
  version?: string;
  /** How many more rooms may get settings of their own; null without a limit. */
  free_rooms?: number | null;
  /** Every room of the map, by id. */
  rooms?: RoomRow[];
  modes?: RoomModeSettings[];
}

/** What the user wants of a suggestion; the goals differ only in the passes. */
export type AdviceGoal = 'quick' | 'usual' | 'thorough';

/** Why a room is suggested what it is, with the settings that this decided. */
export interface AdviceReason {
  /** Another one is of a newer integration, and is not shown. */
  code: 'kind' | 'floor' | 'often' | 'dry' | 'own' | 'usual' | 'basic' | (string & {});
  fan?: number;
  water?: number;
  route?: number;
  passes?: number;
  /** With `often`: how many days lie between its cleans, on average. */
  days?: number;
}

/** What is suggested for one room. */
export interface AdvisedRoom {
  id: number;
  kind: 'bedroom' | 'hall' | 'dining' | 'kitchen' | 'bathroom' | null;
  floor: 'wood' | 'tile' | null;
  goals: Record<AdviceGoal, RoomValues & { reasons: AdviceReason[] }>;
  /** The seconds of one pass and of two, without water and with it; null while not known. */
  seconds: { dry: number[] | null; wet: number[] | null };
}

/** The answer of `room_advice`; all but the code comes with `ok` only. */
export interface RoomAdviceAnswer {
  code: 'ok' | 'unsupported' | 'unavailable';
  map?: number;
  map_rooms_version?: string;
  /** The version of the settings of the rooms that it goes by. */
  settings_version?: string;
  /** What the home is usually cleaned with, only what the past cleans agree on. */
  usual?: Partial<Record<'fan' | 'water' | 'route' | 'passes', number>>;
  rooms?: AdvisedRoom[];
}

/** The answer of `map_rooms`; null for a rotated map or without the map's bytes. */
export interface MapRoomsPayload {
  /** The flag of the map. */
  map: number;
  version: string;
  width: number;
  height: number;
  /**
   * The room of each cell, left to right, top to bottom, as runs: a letter and its
   * count when more than one. `a` is no room, `b` room 1, `c` room 2, and so on
   * through `abc…zABCDEF`.
   */
  cells: string;
  labels: RoomLabel[];
  frame: MapFrame;
}

/** One obstacle on the kept map of a past clean. It never asks the robot: `id` is null. */
export interface PastMapObstacle extends MapObstacle {
  /** A signed link to the saved photo of this obstacle; null when none is saved. */
  photo_url: string | null;
  /**
   * Our uid of the photo of this obstacle (`Photo.uid`), set whenever one is
   * stored, saved or not; null only when none is stored. Whether the photo is
   * saved is decided by the photos list, not by this field. `photo_url` stays
   * null unless it is saved. An older integration leaves it out; missing counts
   * as null.
   */
  photo_uid?: string | null;
}

/** The map of a past clean, as the record and `record_map` answer. */
export type PastMapPayload =
  | {
      status: 'ready';
      /** A signed link to the picture, the same on every read of one connection. */
      url: string;
      /** The pins on the picture; null for a map that could not be placed (rotated). */
      obstacles: { width: number; height: number; items: PastMapObstacle[] } | null;
      /**
       * Of a patrol that took photos: how many each place on its map has. Left out for
       * any other map and by an integration older than the photos of patrols.
       */
      photos?: number[];
    }
  | { status: 'pending' }
  | {
      status: 'unavailable';
      /** `saving off` only; any other reason is left out. */
      reason?: string;
    };

/** One saved obstacle photo. */
export interface Photo {
  uid: string;
  /** An obstacle name; `obstacle` without a code, `unknown` for a code not listed. */
  type: string;
  code: number | null;
  /** When it was first saved, in seconds. */
  seen: number;
  /** How sure the robot was, in percent. */
  accuracy: number | null;
  starred: boolean;
  /** A signed link to the picture, which stops working after a while. */
  url: string;
}

export interface PhotosPayload {
  supported: boolean;
  /** Whether the option to save photos is on. */
  saving: boolean;
  /** Whether the robot said that obstacle photos are off in the Roborock app. */
  capture_off: boolean;
  /** False if what is saved cannot be read; `photos` is then empty. */
  readable: boolean;
  /** Unstarred photos older than this many days are deleted. */
  keep_days: number;
  /** The most unstarred photos kept; the oldest go first. */
  max_unstarred: number;
  /** Newest first. */
  photos: Photo[];
}

export interface RecordSummary {
  record_id: number;
  begin: string | null;
  end: string | null;
  duration_s: number | null;
  area_m2: number | null;
  cleaned_area_m2: number | null;
  clean_times: number | null;
  start_type: string | null;
  clean_type: string | null;
  finish_reason: string | null;
  /** The codes behind the three names; missing in a record of an older integration. */
  raw_start_type?: number | null;
  raw_clean_type?: number | null;
  raw_finish_reason?: number | null;
  error: number | null;
  result: 'completed' | 'interrupted';
  /** A patrol, not a clean; missing in an older integration, which tells none. */
  patrol?: boolean;
}

export interface HistoryPayload {
  records: RecordSummary[];
  total: number;
  /** False while the first fill of the history is unfinished. */
  complete: boolean;
  /** The patrols, apart from the cleans; missing in an older integration, which counts as none. */
  patrols?: { records: RecordSummary[]; total: number };
}

/**
 * A week or a month of the statistics; null is a figure that is not known, never 0.
 * Its days are plain dates (`2026-12-25`) of Home Assistant's time zone.
 */
export interface StatisticsPeriod {
  /** Its first and its last day. */
  start: string;
  end: string;
  cleans: number;
  interrupted: number | null;
  /** The cleaned area in m². */
  area: number | null;
  /** Seconds of cleaning. */
  duration: number | null;
  mop_washes: number | null;
  emptyings: number | null;
  avoided: number | null;
  patrols: number;
  /** Which of the six figures from `interrupted` to `avoided` some clean does not tell: the number is a minimum then. */
  partial: string[];
}

/** How often each room of a map was cleaned, and when last. */
export interface StatisticsMap {
  map: number;
  name: string;
  current: boolean;
  /** The cleans that do not tell which rooms they cleaned. */
  untold: number;
  untold_last: string | null;
  untold_last_day: string | null;
  zones: { times: number; last: string | null; last_day: string | null };
  rooms: {
    room: number;
    name: string | null;
    /** The first day that counts for it; null when that day is not known. */
    since: string | null;
    /** The count began anew, as when the room was split. */
    restarted: boolean;
    last: string | null;
    last_day: string | null;
    times: number;
    /** The median time of a clean in the room. */
    seconds: number | null;
    cells: number | null;
  }[];
}

/** All the patrols that the integration has figures of. */
export interface StatisticsPatrols {
  count: number;
  /** Seconds; null while no patrol told its time. */
  duration: number | null;
  /** The day of the oldest one. */
  since: string;
  /** Some patrol does not tell its time: `duration` is a minimum. */
  partial: boolean;
}

/** The figures of the cleans (`subscribe_statistics`). */
export interface StatisticsPayload {
  /** Whether the kept figures could be read; without it there are none. */
  readable: boolean;
  /** The day the figures are of. */
  today: string;
  /** The day of the oldest clean; null without any. */
  since: string | null;
  /** How many days the figures of the last days cover. */
  recent_days: number;
  /** At most eight, oldest first, none left out, up to the one that holds `today`. */
  weeks: StatisticsPeriod[];
  months: StatisticsPeriod[];
  maps: StatisticsMap[];
  /** In how many of `cleans` each was met; null where too few cleans told them. */
  obstacles: { cleans: number; unnamed: number; kinds: { kind: number; type: string; cleans: number }[] } | null;
  errors: { cleans: number; unnamed: number; codes: { code: number; cleans: number }[] } | null;
  /** Null without a patrol. Missing in an older integration: null. */
  patrols?: StatisticsPatrols | null;
  /** Seconds of cleaning per day; null while it cannot be told. */
  pace: number | null;
}

export interface RecordPayload extends RecordSummary {
  complete: number | null;
  raw_start_type: number | null;
  raw_clean_type: number | null;
  raw_finish_reason: number | null;
  area_ids: number[] | null;
  avoid_count: number | null;
  wash_count: number | null;
  wash_time: number | null;
  clean_mop: number | null;
  /** The number of dust emptyings if `dust_count_supported`, else above 0 for emptied. */
  dust_collection_status: number | null;
  /** Missing counts as false. */
  dust_count_supported?: boolean;
  map_flag: number | null;
  manual_replenish: number | null;
  dirty_replenish: number | null;
  is_replenish: number | null;
  has_omission: number | null;
  task_id: number | null;
  extra_time: number | null;
  sub_source: number | null;
  /**
   * What there is of the steps: `ready`, `pending`, `unavailable` or
   * `unsupported`. Missing in an older integration.
   */
  timeline_status?: string;
  /** The steps, as in the live payload; empty unless `ready`. */
  events?: TimelineEvent[];
  /** Room names of the map the clean was made on, keyed by room number. */
  rooms?: Record<string, string>;
  /**
   * The entity id of the image entity of the map the clean was made on; null
   * when there is none. Missing in an older integration. Its picture is today's
   * map of that floor: History shows it, labelled so, where the clean has no
   * kept map of its own.
   */
  map_entity?: string | null;
  /**
   * The kept map of the clean, with its pins; History shows it. Missing in an
   * older integration, which counts as no map. A `pending` one may be asked for
   * once with `record_map`, for a clean that the user opened.
   */
  past_map?: PastMapPayload;
}

/** A place on the robot's map in mm; the angle in degrees, null where the robot tells none. */
export interface MapPose {
  x: number;
  y: number;
  angle: number | null;
}

/** The limits in the robot's mm: zones and thresholds by four corners `[x, y]`, walls by two ends. */
export interface DrawingLimits extends MapLimits {
  thresholds: number[][][] | null;
  /** Where a carpet is not treated as one. */
  no_carpet: number[][][] | null;
}

/** What a floor is made of, and how its planks lie: 0 along x, 90 along y. */
export interface RoomFloor {
  kind: 'wood' | 'tile';
  angle: 0 | 90;
}

/** The carpets: areas by four corners in mm, and packed a byte for each cell, 1 for a carpet; one may be in both. */
export interface Carpets {
  areas: number[][][] | null;
  cells: string | null;
  cells_known: boolean;
}

/** A piece of furniture: the vacuum's own number of what it is, and its four corners in mm. */
export interface FurniturePiece {
  kind: number;
  points: number[][];
}

/** A place that the vacuum found dirty, by its four corners in mm. */
export interface DirtyPlace {
  kind: 'dry' | 'wet';
  points: number[][];
}

/** The whole current map (`map_drawing`); docs/websocket.md says what the packed texts hold. */
export interface MapDrawingPayload {
  code: 'ok';
  /** One version for everything in the answer. */
  version: string;
  map: number;
  /** Only the plan of the last map told before a patrol: no command may take a place on it. */
  held: boolean;
  /** The version of the rooms of the same map, as the live payload names it. */
  map_rooms_version: string | null;
  /** The place of the grid in cells of 50 mm of the robot's frame: its lowest row and first column. */
  top: number;
  left: number;
  width: number;
  height: number;
  /** Packed: a byte for each cell, the top row first, `room << 3 | kind`. */
  cells: string;
  labels: RoomLabel[];
  frame: MapFrame;
  robot: MapPose | null;
  dock: MapPose | null;
  /** Packed: the steps from point to point, and the robot's flag of each point. */
  route: { points: string; flags: string | null } | null;
  limits: DrawingLimits | null;
  /** By the id of a room; one with another floor, or one that is not told, is left out. */
  floors: Record<string, RoomFloor> | null;
  carpets: Carpets | null;
  furniture: FurniturePiece[] | null;
  dirty: DirtyPlace[] | null;
  /** The obstacles of the live payload by their `key`, in fractions of the grid. */
  pins: { key: string; x: number; y: number }[];
  task_rooms: number[] | null;
  /** The zones of a clean of zones that runs, by four corners in mm. */
  task_zones: number[][][] | null;
  /** The place that the vacuum is on its way to, in mm. */
  target: number[] | null;
}

/** The answer of `map_drawing`; `none` where there is nothing to draw. */
export type MapDrawingAnswer = MapDrawingPayload | { code: 'none'; reason: string };

/** The kept map of a clean or patrol (`record_drawing`): as that of now, but nothing of it can be chosen. */
export type RecordDrawingPayload = Omit<MapDrawingPayload, 'map' | 'map_rooms_version'> & { map: null; map_rooms_version: null };

export type RecordDrawingAnswer = RecordDrawingPayload | { code: 'none'; reason: string };
