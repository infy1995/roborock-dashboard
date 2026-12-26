// The controls of the vacuum. The first path of the writes: start, pause,
// resume and the way to the dock, as calls of core's own vacuum services, and the
// station's actions, as calls of core's own dock switches (`press`). The second
// path, the integration's control command (`sendControl`): the cleaning settings
// (`choose`, worded and checked by data/settings.ts), those of the vacuum and its dock
// (`chooseDevice`, worded by data/device-settings.ts), the settings of the rooms
// (`chooseRoom`, data/room-settings.ts), the schedules (data/schedules.ts) and a part's counter
// (`resetPart`), the cleaning order of the rooms (`saveOrder`), the two jobs of
// the dock (`runDockAction`), the whole home,
// the way back to a clean (also Resume of one that stayed on the dock) and, during one, the skip of the place (`act`) and an
// added area (`addArea`). A routine (`pressRoutine`, data/routines.ts) is a call of core's
// button, a call of the first path. Only a tap or a key sends
// anything; a mount, a re-render, a push, a read or a reconnect never does, and
// nothing is sent again by itself. The one exception: a call that went through
// (not a setting, a part's counter, a skip nor an added area) asks once, `REFRESH_DELAY_MS` later, for the integration's refresh of core's state. The changes of settings
// wait in a queue (data/setting-queue.ts), one on its way at a time, each sent for
// the tap that made it; a tap during the card's own read of the cleaning settings
// waits for that read to settle.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MessageKey, Translate } from '../i18n';
import { awayFromPlace, type CleanAction, type CleanActionKind } from './clean-actions';
import { failed } from './client';
import { deviceNotice, deviceNotSent, deviceValue, takesTime, type DeviceValue } from './device-settings';
import { isDrivenByHand, isPatrol, type Part, type PartKey, type StationAction, type StationSwitch } from './facts';
import { nameOnDevice, type Hass } from './hass';
import {
  markOf,
  roomSettingsNotice,
  roomsNotSent,
  roomsOfOption,
  roomsOption,
  roomText,
  sameRoom,
  withValue,
  type RoomSettingsView,
  type RoomTable,
} from './room-settings';
import type { MapOf } from './map-read';
import { callRoutine, findRoutines, routinesState, type RoutinesState } from './routines';
import {
  add,
  answered,
  dropUnsent,
  holdsOthers,
  next,
  rowKey,
  sameValue,
  settled,
  withoutWaiting,
  type Change,
  type Dropped,
  type DropReason,
  type SettingGroup,
} from './setting-queue';
import { choosable, notSentNotice, rememberLast, settingCall, settingNotice, settingValue, withTaken } from './settings';
import type {
  CleaningPayload,
  DeviceSettingRow,
  DeviceSettingsGroup,
  DeviceSettingsPayload,
  DockAction,
  DockTask,
  RoomRow,
  RoomSettingsAnswer,
  RoomValues,
  ScheduleEntry,
} from './types';

export type { StationAction } from './facts';

export type Service = 'start' | 'pause' | 'return_to_base';
/**
 * What a button is: Clean and Resume start, End and go to the dock and To the
 * dock return, Back to cleaning goes on with a clean paused on its way there.
 */
export type ButtonKind = 'clean' | 'pause' | 'resume' | 'dock' | 'end' | 'back';

export interface ControlButton {
  kind: ButtonKind;
  disabled: boolean;
  /** Resume of a clean that stayed on the dock: the integration's control sends it, not core's start. */
  through?: 'back_to_clean';
}

/** The two places of the controls: the main action and the way to the dock. */
export interface ControlButtons {
  main: ControlButton | null;
  dock: ControlButton | null;
}

/** The actions of the station, which a tap names as itself. */
const ACTIONS: readonly StationAction[] = ['empty', 'wash', 'dry'];

/** The buttons that call a service of core's; Back to cleaning is the integration's control. */
type ServiceKind = Exclude<ButtonKind, 'back'>;

/** The service each button calls; these three are all the card calls on this path. */
export const SERVICE_OF: Readonly<Record<ServiceKind, Service>> = {
  clean: 'start',
  resume: 'start',
  pause: 'pause',
  dock: 'return_to_base',
  end: 'return_to_base',
};

/**
 * Which of them stop, pause or send the vacuum home. A tap on such a button always counts, also
 * right after it came on screen (`halts` of `ActionButton`); that of any other may be dropped then.
 */
export const HALTS: Readonly<Record<ButtonKind, boolean>> = {
  clean: false,
  resume: false,
  back: false,
  pause: true,
  dock: true,
  end: true,
};

/** How long a button stays pending after its call ended, if the state does not change. */
export const PENDING_MS = 10_000;

/** What of the robot's finer state the card tells apart, and whether a clean is open. */
export interface LiveState {
  /** The robot's own state name (`updating`, `emptying_the_bin`, ...); null if unknown. */
  state: string | null;
  /** Whether a clean is in progress, also one only the robot's state or a start of ours shows. */
  active: boolean;
  /** Whether core reports a clean that is not finished, which core's start continues; missing counts as false. */
  open?: boolean;
  /** Whether core's start would send the vacuum to the dock; missing counts as false. */
  returning?: boolean;
  /** Whether the battery is being charged (`recharging` of data/facts.ts); missing counts as false. */
  charging?: boolean;
  /** Whether the clean is known to be over, though still reported open (`cleanEnded`); missing counts as false. */
  ended?: boolean;
  /** Whether the live data has not arrived yet: nothing is known of the two above; missing counts as false. */
  unread?: boolean;
  /** The place the card shows the robot at, the `room_id` of the live payload; missing counts as none. */
  place?: number | null;
}

/** What the note under the buttons says; its words are `controls.note_<note>`. */
export type ControlNote =
  | 'unfinished'
  | 'unfinished_charging'
  | 'error_clean'
  | 'error_resume'
  | 'error_dock'
  | 'offline'
  | 'patrol'
  | 'by_hand';

/** The states in which the robot works at its dock: Clean and To the dock wait. */
const DOCK_WORK = new Set([
  'emptying_the_bin',
  'washing_the_mop',
  'washing_the_mop_2',
  'attaching_the_mop',
  'detaching_the_mop',
  'back_to_dock_washing_duster',
]);

/** The states in which the robot rests on its dock, without work of the dock. */
const RESTS = new Set(['charging', 'charging_complete']);

const clean = (disabled = false): ControlButton => ({ kind: 'clean', disabled });
const pause = (): ControlButton => ({ kind: 'pause', disabled: false });
const resume = (disabled = false): ControlButton => ({ kind: 'resume', disabled });
const resumeOnDock = (): ControlButton => ({ kind: 'resume', disabled: false, through: 'back_to_clean' });
const dock = (disabled = false): ControlButton => ({ kind: 'dock', disabled });
const end = (): ControlButton => ({ kind: 'end', disabled: false });
const back = (): ControlButton => ({ kind: 'back', disabled: false });

/**
 * Whether the vacuum cannot be reached: core says so, or the robot's own state
 * does, which core reports as an error.
 */
const isOffline = (vacuum: string, live: Pick<LiveState, 'state'>): boolean =>
  vacuum === 'unavailable' || (vacuum === 'error' && live.state === 'device_offline');

/** Whether the vacuum drives without cleaning, for somebody who stops it in the app: no button is for that. */
const drives = (live: Pick<LiveState, 'state'>): boolean => isPatrol(live) || isDrivenByHand(live);

/**
 * Whether the vacuum is paused with a clean open. Core reports a paused return
 * to the dock as paused as well: with the clean still open (a low battery, a tap
 * on the dock) it counts, and after the clean ended (no clean open) it does not.
 */
export const pausedClean = (vacuum: string, live: Pick<LiveState, 'active'>): boolean =>
  vacuum === 'paused' && live.active;

/**
 * Whether the state pill may name the room of the clean: while it cleans or is
 * paused, with the clean open. The room is the one of the open clean's timeline
 * and outlives it until the next update, so it is not named once the clean ended.
 */
export const roomShown = (vacuum: string, live: Pick<LiveState, 'active'>): boolean =>
  (vacuum === 'cleaning' && live.active) || pausedClean(vacuum, live);

/**
 * The buttons core's state of the vacuum (and the robot's finer state, and
 * whether a clean is open) gives, by the gates of the Roborock app: no Clean or
 * Resume while the robot updates, or works at its dock; Pause and the way to
 * the dock where the state has them; none without a state, on patrol or while driven by hand. Where a clean is open
 * Resume stands for Clean, as core's start continues that clean; but not paused
 * on the way to the dock, where core's start would end it: Back to cleaning
 * then, or a Resume that waits once the clean is known to be over. Resume also
 * waits, docked or idle, while core's start would send the vacuum to the dock, but
 * for a vacuum that stayed on its dock so, at rest: the integration's way back goes on then;
 * wherever the clean is over; and, paused or in an error, until the live data
 * says which of these holds (`unread`, for Clean too). In an error the
 * start stays, except on the way back to the dock, where core's start would send
 * the vacuum there: To the dock then. Pending calls are applied by `useControls`.
 */
export function controlState(vacuum: string, live: LiveState): ControlButtons {
  const name = live.state;
  // None for a vacuum that cannot be reached, whatever stale live state is still held.
  if (isOffline(vacuum, live) || drives(live)) {
    return { main: null, dock: null };
  }
  const over = live.open === true && live.ended === true;
  const start = (off = false) => (live.open ? resume(off || over) : clean(off));
  // Docked or idle: core's start would send the vacuum to the dock.
  const bound = live.open === true && live.returning === true;
  if (vacuum === 'error') {
    return live.returning ? { main: null, dock: dock() } : { main: start(live.unread), dock: null };
  }
  // Building a map can be paused, and nothing else.
  if (name === 'mapping') {
    return { main: pause(), dock: null };
  }
  // On its way to wash the mop it runs on: the running form, with Pause and no Resume.
  if (name === 'going_to_wash_the_mop') {
    return { main: pause(), dock: end() };
  }
  if (name === 'updating' || (name !== null && DOCK_WORK.has(name))) {
    return { main: start(true), dock: dock(true) };
  }
  switch (vacuum) {
    case 'docked':
      return { main: bound && !over && name !== null && RESTS.has(name) ? resumeOnDock() : start(bound), dock: dock(true) };
    case 'idle':
      return { main: start(bound), dock: live.open ? end() : dock() };
    case 'cleaning':
      return { main: pause(), dock: end() };
    case 'paused':
      // Core reports a paused return as paused as well; without a clean open
      // there is nothing to end, and Resume goes on to the dock.
      return {
        main: bound ? (over ? resume(true) : back()) : resume(live.unread || over),
        dock: pausedClean(vacuum, live) ? end() : null,
      };
    case 'returning':
      return { main: pause(), dock: null };
    default:
      return { main: null, dock: null };
  }
}

/**
 * The note under the buttons, by the state alone (a pending call does not take it
 * away): what Resume does on the dock with a clean open, while the dock does not
 * work; what to do in an error; that the vacuum is offline; and, in place of the
 * buttons, that it patrols or is driven by hand. Null for no note.
 */
export function controlNote(vacuum: string, live: LiveState): ControlNote | null {
  if (isOffline(vacuum, live)) {
    return 'offline';
  }
  if (drives(live)) {
    return isPatrol(live) ? 'patrol' : 'by_hand';
  }
  const { main, dock: toDock } = controlState(vacuum, live);
  switch (vacuum) {
    case 'error':
      return toDock ? 'error_dock' : main?.kind === 'resume' ? 'error_resume' : 'error_clean';
    case 'docked':
      return main?.kind === 'resume' && !main.disabled ? (live.charging ? 'unfinished_charging' : 'unfinished') : null;
    default:
      return null;
  }
}

/** Calls one of core's vacuum services on a vacuum; the frontend's own toast is not asked for. */
export function callVacuum(hass: Hass, entityId: string, service: Service): Promise<unknown> {
  return hass.callService('vacuum', service, {}, { entity_id: entityId }, false);
}

/** A button of the station: its action, whether it is Stop (the dock does it now) and whether it waits. */
export interface StationButton {
  action: StationAction;
  running: boolean;
  disabled: boolean;
}

/**
 * The station's buttons, one for each switch core has, where the vacuum rests on
 * its dock and no clean is open: nowhere else can the dock be told to empty,
 * wash or dry. Pending calls are applied by `useControls`.
 */
export function stationState(vacuum: string, live: LiveState, switches: readonly StationSwitch[]): StationButton[] {
  if (vacuum !== 'docked' || live.active || drives(live)) {
    return [];
  }
  // As Clean is: the robot refuses while it updates or builds a map.
  const blocked = live.state === 'updating' || live.state === 'mapping';
  return switches.map(({ action, on }) => ({ action, running: on, disabled: blocked }));
}

/** Turns one of core's dock switches on or off; the frontend's own toast is not asked for. */
export function callSwitch(hass: Hass, entityId: string, on: boolean): Promise<unknown> {
  return hass.callService('switch', on ? 'turn_on' : 'turn_off', {}, { entity_id: entityId }, false);
}

/** The integration's control command: the second path of the writes (settings, passes, rooms, zones, a part's counter). */
export const CONTROL = 'roborock_dashboard/control';
/** The integration's one refresh of core's state of the vacuum, asked a few seconds after a call went through. */
export const REFRESH = 'roborock_dashboard/refresh';

/** How the integration answered a refresh: it ran, one was asked a moment ago or runs, or the vacuum is not loaded. */
export type RefreshCode = 'ok' | 'busy' | 'unavailable';

/** How long after a call that went through the card asks for one refresh of core's state. */
export const REFRESH_DELAY_MS = 5_000;

/** The settings a control may change, named as the integration names them. */
export type SettingKey = 'mode' | 'fan' | 'water' | 'route' | 'passes';

/** The suction, water and route a mode button sends, kept from the last regular mode. */
export type LastValues = { fan?: number; water?: number; route?: number };

/**
 * One control, with the fields of its action as the integration checks them.
 * `map` is the map flag the request was made on; zones are fractions (0 to 1)
 * of the map's picture as `[x1, y1, x2, y2]`, which the integration converts.
 */
export type ControlCall =
  | {
      action: 'set_setting';
      setting: SettingKey;
      /** A code of the setting's options (`'103'`), the passes, or a mode. */
      option: string;
      /** For `mode`: the values the card kept from the user's last choice. */
      last?: LastValues;
    }
  | {
      action: 'rooms';
      map: number;
      /** The `version` of the `map_rooms` grid the rooms were chosen on. */
      map_rooms_version: string;
      segments: number[];
      repeat: number;
    }
  | {
      action: 'zones';
      map: number;
      /** The `version` of the `map_rooms` grid and frame the zones were drawn on. */
      map_rooms_version: string;
      zones: [number, number, number, number][];
      repeat: number;
    }
  | {
      /** A setting of the vacuum or its dock; its rows and what they offer come with the live payload. */
      action: 'set_device_setting';
      group: DeviceSettingsGroup;
      setting: string;
      option: string;
      /** `07:05`, only with drying at a set time and required there. */
      time?: string;
    }
  | { action: 'whole_home' }
  | {
      /** A job of the dock, without a field. */
      action: DockTask;
    }
  | { action: 'back_to_clean' }
  | {
      action: 'skip';
      /** The place the card showed the robot at (`room_id`); the integration skips only there. */
      place: number;
    }
  | {
      action: 'add_area';
      map: number;
      /** `[x1, y1, x2, y2]` in the robot's millimetres. */
      area: [number, number, number, number];
    }
  | {
      action: 'reset_part';
      /** The part whose counter starts again. */
      part: PartKey;
    }
  | {
      action: 'order';
      map: number;
      /** The `version` of the `map_rooms` grid the order was edited on. */
      map_rooms_version: string;
      /** The rooms in their order; none clears the order. */
      segments: number[];
    }
  | ({
      /** Deletes the settings of all rooms. */
      action: 'reset_room_settings';
      /** The version of the settings that the user saw. */
      settings_version: string;
    } & MapOf)
  | {
      /** The settings of some rooms; every other room keeps its own. */
      action: 'set_room_settings';
      map: number;
      /** The `version` of the `map_rooms` grid the rooms were shown on. */
      map_rooms_version: string;
      /** The `version` of the settings that were shown (`RoomSettingsAnswer`). */
      settings_version: string;
      rooms: ({ id: number } & RoomValues)[];
    }
  | {
      /** Turns a schedule of the vacuum on or off. */
      action: 'switch_schedule';
      /** The `id` of its entry. */
      schedule: string;
      on: boolean;
      /** The `version` of the entry that was shown: only that one is turned on. */
      version: string;
    }
  | {
      action: 'delete_schedule';
      schedule: string;
    }
  | ({
      /** Makes a schedule that cleans on days of the week or once, or replaces all of one; it is on then. */
      action: 'save_schedule';
      /** The `id` of its entry; of a new one the time in milliseconds, 13 digits. */
      schedule: string;
      /** The `version` of the entry that was shown: only that one is replaced. Null for a new one. */
      version: string | null;
      /** `17:30`, by the vacuum's clock. */
      time: string;
      place: SchedulePlace;
      values: RoomValues;
    } & (
      | {
          /** 0 is Sunday; each once. */
          days: number[];
          date?: undefined;
        }
      | {
          /** Of one that runs once: the date shown (`2026-12-25`), the vacuum's; the integration checks that it is still the next one. */
          date: string;
          days?: undefined;
        }
    ))
  | {
      /** A clean of rooms in the mode Customize, each with its own settings. */
      action: 'custom_rooms';
      map: number;
      /** The `version` of the `map_rooms` grid the rooms were chosen on. */
      map_rooms_version: string;
      /** The `version` of the settings that were shown (`RoomSettingsAnswer`). */
      settings_version: string;
      /** In the order they are cleaned. */
      segments: number[];
    }
  | {
      /** A clean of zones in the mode Customize, all with these settings. */
      action: 'custom_zones';
      map: number;
      /** The `version` of the `map_rooms` grid and frame the zones were drawn on. */
      map_rooms_version: string;
      zones: [number, number, number, number][];
      settings: RoomValues;
    };

/** What a schedule cleans: all of it, or rooms of the current map. */
export type SchedulePlace =
  | { kind: 'whole_home' }
  | {
      kind: 'rooms';
      map: number;
      /** The `version` of the `map_rooms` grid the rooms were chosen on. */
      map_rooms_version: string;
      segments: number[];
    };

/** The cleaning order of the rooms to store. */
export type OrderCall = Extract<ControlCall, { action: 'order' }>;

/**
 * What a save left of the order: the robot took it; nothing was sent, so what
 * was stored and what is edited stay; or what the robot holds is not known.
 */
export type OrderOutcome = 'stored' | 'kept' | 'unknown';

/** A clean of the chosen rooms. */
export type RoomsCall = Extract<ControlCall, { action: 'rooms' }>;

/** A clean of the drawn zones. */
export type ZonesCall = Extract<ControlCall, { action: 'zones' }>;

/** The same two in Customize, with the settings of each room, or of the zones. */
export type CustomRoomsCall = Extract<ControlCall, { action: 'custom_rooms' }>;
export type CustomZonesCall = Extract<ControlCall, { action: 'custom_zones' }>;

/** A clean of chosen rooms, of either kind. */
export type RoomStart = RoomsCall | CustomRoomsCall;
type ZoneStart = ZonesCall | CustomZonesCall;
const isRoomStart = (call: ControlCall): call is RoomStart => call.action === 'rooms' || call.action === 'custom_rooms';
const isZoneStart = (call: ControlCall): call is ZoneStart => call.action === 'zones' || call.action === 'custom_zones';

/** A clean of the whole home. */
export type WholeHomeCall = Extract<ControlCall, { action: 'whole_home' }>;

/**
 * What Clean cleans: the whole home, the chosen rooms, the drawn zones, or
 * `none` in Rooms with no room chosen, in Zones with no zone or one that the
 * integration would refuse, and in either in Customize while its settings are not
 * known, when Clean is disabled. Null is core's own start,
 * for a Clean in an error, which the integration refuses.
 */
export type CleanTarget = RoomStart | ZoneStart | WholeHomeCall | 'none' | null;

/** The answer of the integration to a control (docs/websocket.md). */
export type ControlCode =
  | 'ok'
  | 'not_allowed'
  | 'refused'
  | 'busy'
  | 'unavailable'
  | 'timeout'
  | 'partial'
  | 'failed'
  | 'saved_differently';

/**
 * How the vacuum stored a schedule otherwise than asked: at another time or place, when the
 * integration tries to turn it off, or only with other cleaning settings, when it does not.
 */
export type ScheduleDifference = 'time_or_place' | 'settings';

/** Why the allowlist's row refused a control; only with `refused`. */
export type RefusalReason =
  | 'map_changed'
  | 'not_offered'
  | 'custom_per_room'
  | 'robot_busy'
  | 'too_many'
  | 'too_small'
  | 'outside_map'
  | 'place_changed'
  | 'nothing_to_resume'
  | 'not_docked'
  | 'dock_busy'
  | 'dirty_tank'
  | 'map_not_saved'
  | 'recognition_off'
  | 'task_running'
  | 'settings_changed'
  | 'not_custom'
  | 'app_only'
  | 'camera_busy'
  | 'pet_care_off'
  | 'photos_off'
  | 'admins_only'
  | 'time_passed';

export interface ControlAnswer {
  code: ControlCode;
  reason?: RefusalReason;
  /** With any code of a control that goes by the settings of each room: those known after it, as `room_settings` answers them. */
  room_settings?: RoomSettingsAnswer;
  /** Only with `saved_differently`. */
  differs?: ScheduleDifference;
  /**
   * With any code of `save_schedule`: its entry as last read, null when that read found none.
   * Missing when nothing was read of it. With `timeout` and `failed` that read
   * may be from before the write, so null does not say that nothing was stored: do not save it
   * again under a new id for that.
   */
  schedule?: ScheduleEntry | null;
  /** With `partial`: the settings whose command went through. */
  applied?: ControlSetting[];
  /** With `partial`: the settings whose command was not confirmed (it failed or timed out, and may still have been carried out) or was not sent. */
  unconfirmed?: (ControlSetting | DeviceSettingInParts)[];
}

/** A setting a `partial` answer names (`mode` is never one of them). */
export type ControlSetting = Exclude<SettingKey, 'mode' | 'passes'>;

/** The setting of the vacuum that takes two commands: only the first may go through. */
export type DeviceSettingInParts = 'carpet_mode';

/**
 * A control the integration never answered: Home Assistant rejected the message
 * (`error` is its code, such as `invalid_format` or `unknown_command`), or the
 * connection was lost on the way (`connection_lost`), when it may have been
 * carried out all the same.
 */
export interface ControlRejected {
  code: 'rejected';
  error: string;
}

/**
 * Sends one control on a user's request, once; nothing sends it again. Resolves
 * to the integration's answer, or to why there was none. The vacuum and what
 * was asked are not logged.
 */
export function sendControl(hass: Hass, entityId: string, call: ControlCall): Promise<ControlAnswer | ControlRejected> {
  return hass.callWS<ControlAnswer>({ type: CONTROL, entity_id: entityId, ...call }).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(CONTROL, error) }),
  );
}

/**
 * Asks the integration to run core's own refresh of the vacuum once. Sent only
 * by the timer of `useControls`, never by itself; its answer shows nothing.
 */
export function sendRefresh(hass: Hass, entityId: string): Promise<{ code: RefreshCode | 'rejected'; error?: string }> {
  return hass.callWS<{ code: RefreshCode }>({ type: REFRESH, entity_id: entityId }).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(REFRESH, error) }),
  );
}

/** What a tap can name: a button of the vacuum, an action of the station, or a routine. */
export type PressKind = ButtonKind | StationAction | 'routine';

/** A job of the dock: whether the dock does it now (its button is Stop), and whether the button waits. */
export interface DockActionButton {
  key: DockTask;
  running: boolean;
  disabled: boolean;
}

/** A setting whose choice waits for the vacuum: its key and the option chosen. */
export interface PendingSetting {
  option: string;
  /** The time that goes with the option, where it has one. */
  time?: string;
  /** Whether the change to this option went out; false while it waits for its turn, also behind another one of its row. */
  sending: boolean;
}

export interface Controls {
  /** The buttons with the pending calls applied. */
  buttons: ControlButtons;
  /** The buttons of the station with the pending calls applied. */
  station: readonly StationButton[];
  /** The buttons and the actions of a clean whose call waits. */
  pending: ReadonlySet<PressKind | CleanActionKind | DockTask>;
  /** Whether any call is pending, of either path. */
  busy: boolean;
  /** Whether the vacuum is in an error (not offline): the start is there, the settings and What to clean wait. */
  blocked: boolean;
  /** The note under the buttons, if there is one; a pending call does not take it away. */
  note: ControlNote | null;
  /** What each refused, failed or unconfirmed call may have done, until the state changes, the connection is ready again, or the next tap. */
  notices: readonly string[];
  /** The tap of a button: ignored where the button is not there or is disabled. An action of the dock is only ever started. */
  press(kind: PressKind): void;
  /** The tap of a Stop of the dock: turns its switch off, and does nothing where it is off already; it never starts anything. */
  stop(action: StationAction): void;
  /** Whether the dock stopped doing it less than `AFTER_STOP_MS` ago: a press then was aimed at its Stop, wherever the button stands. */
  justStopped(action: StationAction | DockTask): boolean;
  /** The job of its own that the dock does while the vacuum says it washes the mop; null while none is known. */
  dockTask: DockTask | null;
  /** The jobs the dock can be told to do. The Stop of one that runs is `stop('wash')`. */
  dockActions: readonly DockActionButton[];
  /** The tap of a job of the dock: sent once, unless it runs, waits or is not there. */
  runDockAction(key: DockTask): void;
  /** The actions of the clean that runs (data/clean-actions.ts), each waiting while any call does, a Stop of the dock only for its own. */
  cleanActions: readonly (CleanAction & { disabled: boolean })[];
  /** Skips the place the card shows the robot at, once, as `skip`, where it is offered. */
  act(kind: 'skip'): void;
  /** Adds an area to the clean that runs, once, as `add_area`, where it is offered. */
  addArea(area: [number, number, number, number], map: number): void;
  /** Whether the routines are offered, and whether they wait (also while any call is pending). */
  routines: RoutinesState;
  /** The entity of the routine whose call is pending, if one is. */
  pendingRoutine: string | null;
  /** The tap of a routine: its button is pressed once, unless the routines wait or it is not offered. */
  pressRoutine(entityId: string): void;
  /** The newest option chosen of each setting that waits, is on its way or is not shown yet, by `group.key` (`rowKey`). */
  pendingSettings: ReadonlyMap<string, PendingSetting>;
  /**
   * Whether the vacuum takes no change of a group now: the cleaning settings
   * while it updates, builds a map or is in error, those of the vacuum and the dock
   * while it updates or cannot be reached, those of the rooms unless it is free
   * (docked or idle, no clean open, no work of the dock); with `key` also whether that row is
   * blocked (`DeviceSettingRow.blocked`). Another call does not matter.
   */
  settingsBlocked(group: SettingGroup, key?: string): boolean;
  /** The settings that wait for a change of the mode, which decides what they offer, until it is answered. */
  disabledSettings: ReadonlySet<SettingKey>;
  /** Whether What to clean, the zones and the order wait: the cleaning settings are blocked, or any call is pending. */
  choiceDisabled: boolean;
  /**
   * The choice of an option of a setting: sent once, as `set_setting`, in the
   * order of the taps, unless it is not offered now, the settings are blocked,
   * or the setting will be at it anyway. A newer choice of a setting takes the
   * place of one that still waits.
   */
  choose(key: SettingKey, option: string): void;
  /**
   * The choice of a value of a setting of the vacuum or its dock (`time` only with an option
   * that takes one, `timedForm`), in the same queue and by the same rules: `set_device_setting`.
   */
  chooseDevice(group: DeviceSettingsGroup, key: string, option: string, time?: string): void;
  /**
   * The choice of an option of one setting of a room, in the mode Customize: all the
   * rooms changed while another change is on its way go as one, `set_room_settings`,
   * each with all its settings. Each tap builds on the taps before it.
   */
  chooseRoom(id: number, key: SettingKey, option: string): void;
  /**
   * The Save of a suggestion: the settings of several rooms, as one change by the same
   * rules. False where nothing goes. `settings.suggestionSaved` hears that the vacuum took it.
   */
  chooseRooms(changes: ReadonlyMap<number, RoomValues>): boolean;
  /** The settings of the rooms on the map shown whose change waits or is on its way, as they are to be. */
  roomValues: ReadonlyMap<number, RoomValues>;
  /** The change of one setting of a room that the vacuum has not taken yet, if any. */
  roomPending(id: number, key: SettingKey): PendingSetting | null;
  /** The part whose counter is being reset: until its share changes, or a while after the answer. */
  pendingPart: PartKey | null;
  /** Whether that reset still waits for its answer. */
  partSending: boolean;
  /** The part whose reset was refused or failed, and what is said of it: also one of `notices`, and gone with it. */
  resetNotice: { part: PartKey; text: string } | null;
  /** `notices` without that one, for where it is said at the row of its part. */
  otherNotices: readonly string[];
  /** Resets the counter of a part, once, as `reset_part`; the caller has asked the user, as it cannot be undone. */
  resetPart(part: PartKey): void;
  /** Stores the cleaning order of the rooms, once, as `order`, unless the choice waits (`choiceDisabled`). */
  saveOrder(segments: number[]): void;
  /** Whether that save waits for its answer, usually about a second. */
  savingOrder: boolean;
  /**
   * Deletes the settings of all rooms, which the user has confirmed for this version of
   * them: `set_setting` to Vacuum, and only on its ok, right then, `reset_room_settings`.
   */
  resetRooms(version: string): void;
  /** Whether either of the two is on its way. */
  resettingRooms: boolean;
  /**
   * A notice of the card's own, which goes like the controls' notices; with
   * `stays` it outlasts a change of the vacuum's state, until a clean runs again.
   */
  tell(text: string, stays?: boolean): void;
}

/** What the controls need of the cleaning settings. */
export interface SettingsInput {
  /** The settings the card shows. */
  cleaning: CleaningPayload | null;
  /** The settings of the vacuum and its dock, by group; none without them. */
  device?: DeviceSettingsPayload | null;
  /** The settings of the rooms; none without them. */
  rooms?: Pick<RoomSettingsView, 'modes' | 'now' | 'take' | 'forget' | 'ask'>;
  /** Whether the user may delete the settings of all rooms (`mayResetRooms`); missing counts as yes. */
  mayReset?: boolean;
  /** The jobs the dock can be told to do; none without them. */
  dockActions?: readonly DockAction[];
  /** The job the dock does, where it is known. */
  dockTask?: DockTask | null;
  /** The card's own read of the cleaning settings in flight, which a choice of one waits for. */
  reading?: () => Promise<unknown> | null;
  /** The values kept of the last regular mode, which a mode button sends. */
  last?: () => LastValues;
  /** The actions of the clean that runs; none without them. */
  actions?: readonly CleanAction[];
  /** An End as it goes, and, where it was refused, the same End again by what `sent` gave for it. */
  ends?: { sent(entityId: string): object; refused(entityId: string, mark: object): void };
  /** What Clean cleans, as the user chose it; core's own start without it. */
  target?: () => CleanTarget;
  /**
   * The rooms sent no longer match the map (`refused map_changed`), with the
   * `map_rooms_version` they were sent with: a choice made on that version goes.
   */
  mapChanged?: (version: string) => void;
  /**
   * A clean of rooms was sent (`answer` undefined), then answered: whether the
   * integration took it. For the card to show the rooms sent until the robot's
   * own come; it changes nothing of what is sent.
   */
  roomsSent?: (call: RoomStart, answer?: boolean) => void;
  /** The vacuum took the Save of a suggestion for the rooms. */
  suggestionSaved?: () => void;
  /** The vacuum took an added area (`add_area` answered `ok`). */
  areaTaken?: () => void;
  /** The cleaning order: the call that stores it on the map shown (null without one), and what became of it. */
  order?: {
    call(segments: number[]): OrderCall | null;
    answered(call: OrderCall, outcome: OrderOutcome): void;
  };
}

/** The words of a refusal that has to do with Customize, the same of rooms and of zones. */
const CUSTOM_REFUSED: Partial<Record<RefusalReason, MessageKey>> = {
  custom_per_room: 'controls.failed_custom',
  settings_changed: 'rooms.failed_settings_changed',
  not_custom: 'controls.failed_not_custom',
};

/** The words of a zone clean's refusal, by its reason; any other reason is `zones.failed_refused`. */
const ZONES_REFUSED: Partial<Record<RefusalReason, MessageKey>> = {
  map_changed: 'zones.failed_map_changed',
  robot_busy: 'controls.robot_busy',
  too_small: 'zones.failed_too_small',
  outside_map: 'zones.failed_outside',
  too_many: 'zones.failed_too_many',
  ...CUSTOM_REFUSED,
};

/** The same of a clean of rooms; any other reason is `rooms.failed_refused`. */
const ROOMS_REFUSED: Partial<Record<RefusalReason, MessageKey>> = {
  map_changed: 'rooms.failed_map_changed',
  robot_busy: 'controls.robot_busy',
  ...CUSTOM_REFUSED,
};

/**
 * What a clean of rooms, zones or the whole home (`action`) that was not carried
 * out says; null for `ok`. The second item is for the log. No code of the wire is shown.
 */
export function roomsNotice(
  answer: ControlAnswer | ControlRejected,
  t: Translate,
  action: 'rooms' | 'zones' | 'whole_home' = 'rooms',
): [string, string] | null {
  if (answer.code === 'rejected') {
    if (answer.error === 'connection_lost') {
      return [t('controls.failed_start'), 'rejected connection_lost'];
    }
    // Zones the schema did not take: drawn on a picture the card misread.
    return action === 'zones' && answer.error === 'invalid_format'
      ? [t('zones.failed_invalid'), 'rejected invalid_format']
      : [t('controls.failed_plain'), `rejected ${answer.error}`];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
      return [t('controls.failed_start'), 'timeout'];
    case 'busy':
      return [t('settings.busy'), 'busy'];
    case 'refused': {
      const reason = answer.reason ?? '';
      if (action === 'zones') {
        return [t(ZONES_REFUSED[reason as RefusalReason] ?? 'zones.failed_refused'), `refused ${reason}`.trim()];
      }
      if (action === 'whole_home') {
        return [t(reason === 'robot_busy' ? 'controls.robot_busy' : 'controls.failed_plain'), `refused ${reason}`.trim()];
      }
      return [t(ROOMS_REFUSED[reason as RefusalReason] ?? 'rooms.failed_refused'), `refused ${reason}`.trim()];
    }
    default:
      return [t('controls.failed_plain'), answer.code];
  }
}

/** The actions of a clean and the jobs of the dock that are a control of the integration, with the words of one not confirmed. */
const UNSURE_ACTION = {
  skip: 'controls.failed_skip',
  add_area: 'controls.failed_area',
  back_to_clean: 'controls.failed_back',
  clean_tray: 'controls.failed_clean_tray',
  drain_tank: 'controls.failed_drain_tank',
} as const;

/** The words of a refusal of such an action, by its reason; any other is `controls.failed_plain`. */
const ACTION_REFUSED: Partial<Record<RefusalReason, MessageKey>> = {
  place_changed: 'controls.place_changed',
  nothing_to_resume: 'controls.nothing_to_resume',
  map_changed: 'area.failed_map_changed',
  robot_busy: 'controls.robot_busy',
  not_docked: 'device.not_docked',
  dock_busy: 'device.dock_busy',
  dirty_tank: 'device.dirty_tank',
};

const isDockTask = (kind: string): kind is DockTask => kind === 'clean_tray' || kind === 'drain_tank';

/** What a skip, an added area, the way back or a job of the dock that was not carried out says, as `roomsNotice`. */
export function actionNotice(
  answer: ControlAnswer | ControlRejected,
  t: Translate,
  action: keyof typeof UNSURE_ACTION,
): [string, string] | null {
  if (answer.code === 'rejected') {
    return [
      t(answer.error === 'connection_lost' ? UNSURE_ACTION[action] : 'controls.failed_plain'),
      `rejected ${answer.error}`,
    ];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
      return [t(UNSURE_ACTION[action]), 'timeout'];
    case 'busy':
      return [t('controls.robot_busy'), 'busy'];
    case 'refused':
      return [
        t((answer.reason && ACTION_REFUSED[answer.reason]) || 'controls.failed_plain'),
        `refused ${answer.reason ?? ''}`.trim(),
      ];
    default:
      // A job of the dock goes only by the vacuum's answer to a question right before it.
      return [
        t(answer.code === 'unavailable' && isDockTask(action) ? 'controls.nothing_started' : 'controls.failed_plain'),
        answer.code,
      ];
  }
}

/**
 * What a reset of a part's counter says, with the word for the log; null when it
 * went through. A timeout and a lost connection may both have reset it.
 */
export function partNotice(answer: ControlAnswer | ControlRejected, t: Translate): [string, string] | null {
  if (answer.code === 'rejected') {
    return [
      t(answer.error === 'connection_lost' ? 'part.reset_unconfirmed' : 'controls.failed_plain'),
      `rejected ${answer.error}`,
    ];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
      return [t('part.reset_unconfirmed'), 'timeout'];
    case 'busy':
      return [t('controls.robot_busy'), 'busy'];
    case 'unavailable':
      return [t('part.reset_unavailable'), 'unavailable'];
    case 'refused':
      return [t('part.reset_refused'), `refused ${answer.reason ?? ''}`.trim()];
    default:
      return [t('controls.failed_plain'), answer.code];
  }
}

/** What a save of the cleaning order says (null when stored), the word for the log, and what it left. */
function orderNotice(
  answer: ControlAnswer | ControlRejected,
  t: Translate,
): [string | null, string, OrderOutcome] {
  if (answer.code === 'rejected') {
    return answer.error === 'connection_lost'
      ? [t('order.unconfirmed'), 'rejected connection_lost', 'unknown']
      : [t('controls.failed_plain'), `rejected ${answer.error}`, 'kept'];
  }
  switch (answer.code) {
    case 'ok':
      return [null, 'ok', 'stored'];
    case 'timeout':
      return [t('order.unconfirmed'), 'timeout', 'unknown'];
    case 'busy':
      return [t('controls.robot_busy'), 'busy', 'kept'];
    case 'failed':
      return [t('controls.failed_plain'), 'failed', 'unknown'];
    case 'refused':
      return answer.reason === 'map_changed'
        ? [t('rooms.failed_map_changed'), 'refused map_changed', 'unknown']
        : [
            t(answer.reason === 'robot_busy' ? 'controls.robot_busy' : 'controls.failed_plain'),
            `refused ${answer.reason ?? ''}`.trim(),
            'kept',
          ];
    default:
      return [t('controls.failed_plain'), answer.code, 'kept'];
  }
}

const NO_SETTINGS: SettingsInput = { cleaning: null };

/** The one row of the queue for the settings of all rooms, so that the taps on several become one write. */
const ROOM_ROW = { group: 'rooms', key: 'room_settings' } as const;

/** Whether the vacuum takes the settings of the rooms: free, docked or idle, with no clean and no work of the dock. */
function roomsFree(vacuum: string, live: LiveState): boolean {
  const { main } = controlState(vacuum, live);
  return (
    (vacuum === 'docked' || vacuum === 'idle') && !live.active && !live.unread && main?.kind === 'clean' && !main.disabled
  );
}

/** How long after an action of the dock ended a press of its button starts nothing. */
const AFTER_STOP_MS = 1000;

/** The finer states in which the robot refuses the settings, as the app does, or no clean is to be set: they wait, dimmed. */
const SETTINGS_GATE = new Set(['updating', 'mapping', 'patrol', 'manual_mode', 'remote_control_active']);

/** The finer states of a wash of the mop, which are those of the dock's own jobs too. */
const WASHING = new Set(['washing_the_mop', 'washing_the_mop_2']);

/** The settings whose options a mode decides: they wait while one is sent. */
const OF_THE_MODE: ReadonlySet<SettingKey> = new Set(['fan', 'water', 'passes', 'route']);
const NO_KEYS: ReadonlySet<SettingKey> = new Set();
/** Whether a change of the mode is not answered yet. */
const modeOut = (queue: readonly Change[]): boolean =>
  queue.some((one) => one.stage !== 'held' && one.group === 'cleaning' && one.key === 'mode');

/** Core's own answer to a robot that did not confirm: "Error while calling ...". */
const UNCONFIRMED = /^Error while calling/;
/** The code with which the websocket library rejects a call over a lost connection. */
const CONNECTION_LOST = 3;

const FAILED_KEY = {
  clean: 'controls.failed_start',
  resume: 'controls.failed_start',
  pause: 'controls.failed_pause',
  dock: 'controls.failed_dock',
  end: 'controls.failed_dock',
  empty: 'controls.failed_empty',
  wash: 'controls.failed_wash',
  dry: 'controls.failed_dry',
} as const;
const FAILED_STOP_KEY = {
  empty: 'controls.failed_stop_empty',
  wash: 'controls.failed_stop_wash',
  dry: 'controls.failed_stop_dry',
} as const;

/**
 * What a rejected call says. A robot that did not confirm and a connection that
 * was lost while the call was in flight may both have carried it out: the
 * notice says so. Any other error is a plain failure, without core's English
 * words; the kind of it goes to the log.
 */
function noticeOf(
  error: unknown,
  kind: ServiceKind | StationAction,
  stopping: boolean,
  t: Translate,
): [string, string] {
  const key = stopping && kind in FAILED_STOP_KEY ? FAILED_STOP_KEY[kind as StationAction] : FAILED_KEY[kind];
  const { message, error: inner } = (error ?? {}) as { message?: unknown; error?: { code?: unknown } };
  if (typeof message === 'string' && UNCONFIRMED.test(message)) {
    return [t(key), 'unconfirmed'];
  }
  if (inner?.code === CONNECTION_LOST || (typeof message === 'string' && /connection lost/i.test(message))) {
    return [t(key), 'connection lost'];
  }
  return [t('controls.failed_plain'), typeof message === 'string' && message !== '' ? 'refused' : 'no reason'];
}

/** The state a call or a failure was made in: it belongs to it until core's state changes or the connection is ready again. */
interface Moment {
  state: string;
  /** The robot's finer state, '' while the live payload has not come (it may still fill in). */
  live: string;
  epoch: number;
}

interface Call extends Moment {
  id: number;
  /** The button or station action tapped, `part` for a reset of a counter, `order` for a save of the order, `reset_rooms` for a deletion of the settings of all rooms. */
  kind: PressKind | 'part' | 'order' | 'reset_rooms' | 'skip' | 'add_area' | DockTask;
  /** For a job of the dock: whether the vacuum said since that it washes. */
  washed?: boolean;
  /** For a clean, a skip, an added area, the way back and a job of the dock: the vacuum it is of. */
  vacuum?: string;
  /** For a skip and an added area: the place when it was answered. */
  place?: number | null;
  /** For a save of the order and a deletion of the settings of all rooms: the vacuum it is of. */
  saves?: string;
  /** For a call of the station: whether its switch was on when the call was made. */
  was?: boolean;
  /** For a routine: the entity of its button. */
  routine?: string;
  /** For a part: which, its share when the reset was sent (then when it was answered), and whether the answer is still to come. */
  part?: PartKey;
  share?: number | null;
  sending?: boolean;
}

/** How far a deletion of the settings of the rooms came: the mode asked without an answer, the mode changed, or the deletion sent. */
type ResetStep = 'mode_unsure' | 'mode_changed' | 'sent';

const MODE_ROW = rowKey({ group: 'cleaning', key: 'mode' });

/** Whether the moment still holds: the same core state and connection, and the same finer state unless it was not yet known. */
function holds(moment: Moment, now: Moment): boolean {
  return (
    moment.state === now.state && moment.epoch === now.epoch && (moment.live === '' || moment.live === now.live)
  );
}

/** The values of the settings, so that a change of them ends the change that waits for it. */
const valuesOf = (cleaning: CleaningPayload | null) =>
  cleaning ? JSON.stringify([cleaning.mode, cleaning.settings.map((row) => [row.key, row.current])]) : '';

/** What the settings of the vacuum and its dock are set to, for the same. */
const deviceValuesOf = (groups: DeviceSettingsPayload | null = null) =>
  JSON.stringify(Object.entries(groups ?? {}).map(([group, { rows }]) => [group, rows.map((row) => [row.key, deviceValue(row)])]));

/** A row of the settings of the vacuum and its dock, if it is there. */
const deviceRow = (settings: SettingsInput, group: DeviceSettingsGroup, key: string): DeviceSettingRow | undefined =>
  settings.device?.[group]?.rows.find((row) => row.key === key);

/** What a setting shows: null for no value, undefined where there is no such row. */
type Shown = DeviceValue | null | undefined;

/** What the row of a change shows now; none for the rooms, whose change is never held: its answer brings what they are. */
function shownOf(settings: SettingsInput, change: Pick<Change, 'group' | 'key'>): Shown {
  if (change.group === 'rooms') {
    return undefined;
  }
  if (change.group !== 'cleaning') {
    const row = deviceRow(settings, change.group, change.key);
    return row && deviceValue(row);
  }
  const value = settingValue(settings.cleaning, change.key as SettingKey);
  return typeof value === 'string' ? { option: value } : value;
}

const sameShown = (one: Shown, other: Shown): boolean =>
  one && other ? sameValue(one, other) : one === other;

/** Whether a room of the change is set otherwise now than what the change was built on: sent whole, it would undo that. */
const roomsChanged = ({ option, built }: Change, { rooms }: RoomTable, modes: RoomSettingsView['modes']): boolean =>
  roomsOfOption(option).some(({ id }) => {
    const row = rooms.find((one) => one.id === id);
    return !row || !built!.get(id)!.includes(roomText(row, modes));
  });

/** What a change that was not sent says. */
const notSent = ({ change, reason }: Dropped, t: Translate): string =>
  change.group === 'cleaning'
    ? notSentNotice(change.key as SettingKey, t)
    : change.group === 'rooms'
      ? roomsNotSent(t, reason === 'settings_changed', change.suggested)
      : deviceNotSent(change.key, t);

/**
 * The controls of one vacuum. A button stays pending until the state of the
 * vacuum changes, or `PENDING_MS` after its call ended; while any call is
 * pending Clean, Resume, the station's starts and the actions are disabled, and
 * Pause, the way to the dock and a Stop of the dock stay enabled except the one
 * whose own call is pending. The settings wait for none of them: their changes
 * go one after another (data/setting-queue.ts), each once the one before it was
 * answered, and hold the others back until the last one is answered and shown.
 * A change stays pending until its value shows, or `PENDING_MS` after an `ok`;
 * any other answer ends it with the notice of its setting. A reset of a part's
 * counter is pending until the part's share changes, the connection changes, or
 * `PENDING_MS` after an `ok`; the state of the vacuum does not matter to it. A
 * job of the dock is pending until the dock is known to do it, or to have done it,
 * or `PENDING_MS` after an `ok`. Each
 * call has its own pending, its own timer and its own failure, so that two calls
 * in flight never hide one another. It lives in memory only.
 */
export function useControls(
  hass: Hass,
  entityId: string,
  state: string,
  live: LiveState,
  t: Translate,
  ready: number,
  station: readonly StationSwitch[],
  settings: SettingsInput = NO_SETTINGS,
  // Required, so that a card that forgets them does not compile: without them no reset is sent.
  parts: readonly Part[],
): Controls {
  // A connection that Home Assistant hands over already ready says no `ready`: it
  // counts as one, so that nothing of the one before it acts on the new one.
  const links = useRef({ connection: hass.connection, count: 0 });
  if (links.current.connection !== hass.connection) {
    links.current = { connection: hass.connection, count: links.current.count + 1 };
  }
  const epoch = ready + links.current.count;
  // The state the pending calls and the notice belong to: when core's state
  // changes, or the connection is ready again, they go; a live payload that only
  // fills in the same state does not end them.
  const now: Moment = { state, live: live.state ?? '', epoch };
  // How often the state or the connection moved on (a finer state that fills in does
  // not count): a late answer of a choice gives no notice once it did, also if the
  // vacuum came back to the same state.
  const eras = useRef(0);
  const lastMoment = useRef(now);
  if (!holds(lastMoment.current, now)) {
    eras.current += 1;
  }
  lastMoment.current = now;
  const [calls, setCalls] = useState<Call[]>([]);
  // `rise` is the share of a part when a reset that may have gone through was sent: a higher one since says it did.
  // `keeps`, the vacuum: the notice stays over a change of state (the clean is gone).
  // `job`, of the dock: once the dock is known to do it, there is nothing left to say.
  type Failure = (Moment & { text: string; part?: PartKey; rise?: number; keeps?: string; job?: DockTask }) | null;
  const [failure, setFailure] = useState<Failure>(null);
  // Of a skip, an added area or the way back, answered whatever the vacuum did
  // meanwhile: Pause and the way to the dock stay usable, and fail on their own.
  const [actionFailure, setActionFailure] = useState<Failure>(null);
  // The newest of those: the late answer of an older one gives no notice.
  const lastAction = useRef(0);
  // The newest job of the dock that was named while its call was on its way: it did start, also if it is over by the answer.
  const namedJob = useRef(0);
  // Of a reset of a part's counter, which may be answered while Pause is on its way: neither notice hides the other.
  const [resetFailure, setResetFailure] = useState<Failure>(null);
  // Of the settings, by `rowKey`: a newer one of a setting replaces its older one, and none hides another.
  const [settingFailures, setSettingFailures] = useState<ReadonlyMap<string, NonNullable<Failure>>>(new Map());
  /** The notices follow what they belong to; those that change to null go. */
  const mapSettingFailures = (change: (one: NonNullable<Failure>, row: string) => Failure) =>
    setSettingFailures((old) => {
      const kept = [...old].flatMap(([row, one]): [string, NonNullable<Failure>][] => {
        const now = change(one, row);
        return now ? [[row, now]] : [];
      });
      return kept.length === old.size && kept.every(([row, one]) => old.get(row) === one) ? old : new Map(kept);
    });
  const clearFailures = () => {
    setSettingFailures(new Map());
    setFailure(null);
    setResetFailure(null);
    setActionFailure(null);
  };
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  // The one waiting refresh of core's state (also in `timers`, which an unmount clears).
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  const counter = useRef(0);
  // The newest reset of a part's counter: the late answer of an older one gives no notice.
  const lastReset = useRef(0);
  const mounted = useRef(true);
  // The changes of settings, in a ref, so that a second tap before the next render finds the first.
  const queue = useRef<readonly Change[]>([]);
  const [, redraw] = useState(0);
  const setQueue = (changed: readonly Change[]) => {
    if (changed !== queue.current) {
      queue.current = changed;
      if (mounted.current) {
        redraw((count) => count + 1);
      }
    }
  };
  // What each setting showed when its change went out, by the id of the change.
  const shownAt = useRef(new Map<number, Shown>());
  // The newest tap of each setting: the late answer of an older one gives no notice.
  const lastTap = useRef(new Map<string, number>());
  // The wait of the queue for the card's own read of the settings, if it waits for one.
  const waitsRead = useRef<object | null>(null);
  // The calls that have started and not yet settled, by id, set at once (a second
  // tap before the next render finds the buttons as they were). `seen` holds the
  // ids a render has shown: one that is started and seen but no longer holding
  // was dropped by a change of state, and holds nothing back.
  const started = useRef(new Map<number, Call['kind']>());
  const seen = useRef(new Set<number>());
  useEffect(
    () => () => {
      mounted.current = false;
      timers.current.forEach(clearTimeout);
    },
    [],
  );
  const moment = `${now.state}/${now.live}/${now.epoch}`;
  // A call of the station also ends when its own switch changes (or goes).
  const switches = new Map(station.map((one) => [one.action as PressKind, one.on]));
  const dock = station.map((one) => `${one.action}${one.on ? 1 : 0}`).join(',');
  const task = settings.dockTask ?? null;
  const washing = WASHING.has(now.live);
  // The actions and the job the dock does, and when each of the others last ended, of the vacuum shown.
  const doing = useRef({ entityId, on: new Set<StationAction | DockTask>(), ended: new Map<StationAction | DockTask, number>() });
  useLayoutEffect(() => {
    const on = new Set<StationAction | DockTask>(station.filter((one) => one.on).map((one) => one.action));
    if (task) {
      on.add(task);
    }
    const before = doing.current;
    const ended = before.entityId === entityId ? before.ended : new Map<StationAction | DockTask, number>();
    if (before.entityId === entityId) {
      before.on.forEach((action) => !on.has(action) && ended.set(action, performance.now()));
    }
    doing.current = { entityId, on, ended };
  }, [dock, task, entityId]);
  const justStopped = (action: StationAction | DockTask) =>
    performance.now() - (doing.current.ended.get(action) ?? -Infinity) < AFTER_STOP_MS;
  const { cleaning } = settings;
  const values = valuesOf(cleaning) + deviceValuesOf(settings.device);
  const shares = parts.map((part) => `${part.key}${part.percent}`).join(',');
  /** The share of a part: undefined for one that is not there. */
  const shareOf = (key: PartKey) => parts.find((part) => part.key === key)?.percent;
  const place = live.place ?? null;
  const callHolds = (call: Call) =>
    isDockTask(call.kind)
      ? // Until the dock is known to do a job of its own; else until the answer, then until a wash that began is over.
        call.vacuum === entityId &&
        call.epoch === now.epoch &&
        task === null &&
        (call.sending === true || !call.washed || washing)
      : call.kind === 'skip' || call.kind === 'add_area'
      ? // Until the answer, whatever is pushed meanwhile; then until the place or the state changes.
        call.vacuum === entityId &&
        call.epoch === now.epoch &&
        (call.sending === true || (holds(call, now) && call.place === place))
      : call.saves !== undefined
      ? // Until the answer, whatever the robot's state does meanwhile.
        call.saves === entityId && call.epoch === now.epoch
      : call.part !== undefined
      ? // Until the answer whatever its share does, then until it is a new one; a row gone for a moment has none.
        call.epoch === now.epoch && (call.sending === true || (shareOf(call.part) ?? call.share) === call.share)
      : holds(call, now) &&
        (call.vacuum === undefined || call.vacuum === entityId) &&
        (call.was === undefined || switches.get(call.kind as PressKind) === call.was);
  /** Whether a change still counts: one held until its value shows, or the setting shows another one or goes. */
  const changeHolds = (change: Change) => {
    if (change.stage !== 'held') {
      return true;
    }
    const value = shownOf(settings, change);
    return !sameShown(value, change) && sameShown(value, shownAt.current.get(change.id));
  };
  /** A notice stands while its moment holds; of a reset not confirmed, while the part's share has not risen; of a job, until the dock does it. */
  const stands = (notice: NonNullable<Failure>) =>
    (notice.job === undefined || notice.job !== task) &&
    (notice.keeps === undefined
      ? holds(notice, now)
      : notice.keeps === entityId &&
        notice.epoch === now.epoch &&
        (now.state !== 'cleaning' || notice.state === 'cleaning')) &&
    !(notice.part !== undefined && notice.rise !== undefined && (shareOf(notice.part) ?? notice.rise) > notice.rise);
  useEffect(() => {
    // What no longer holds goes for good, so that it does not come back with the state.
    setCalls((old) => (old.every(callHolds) ? old : old.filter(callHolds)));
    if (washing) {
      const starts = (call: Call) => isDockTask(call.kind) && !call.washed;
      setCalls((old) => (old.some(starts) ? old.map((call) => (starts(call) ? { ...call, washed: true } : call)) : old));
    }
    if (task !== null && started.current.get(lastAction.current) === task) {
      namedJob.current = lastAction.current;
    }
    const gone = (old: Failure) => (old && !stands(old) ? null : old);
    setFailure(gone);
    setResetFailure(gone);
    setActionFailure(gone);
    mapSettingFailures(gone);
    setQueue(queue.current.every(changeHolds) ? queue.current : queue.current.filter(changeHolds));
    // One that stays follows core's state, so that a clean that runs after it takes it away.
    if (now.state !== 'cleaning') {
      setActionFailure((old) => (old?.keeps !== undefined && old.state !== now.state ? { ...old, state: now.state } : old));
    }
    // The robot's finer state that fills in after a call was made is adopted once, so that a later change of it ends the call.
    if (now.live !== '') {
      setCalls((old) =>
        old.some((call) => call.live === '')
          ? old.map((call) => (call.live === '' && holds(call, now) ? { ...call, live: now.live } : call))
          : old,
      );
      const filled = (old: Failure) =>
        old && old.live === '' && holds(old, now) ? { ...old, live: now.live } : old;
      setFailure(filled);
      setResetFailure(filled);
      setActionFailure(filled);
      mapSettingFailures(filled);
    }
  }, [moment, dock, task, values, shares, place, entityId]);
  // Whether the vacuum has shown that it left Customize since a deletion of the settings of the
  // rooms began, or told its state anew: Customize shown after that was chosen again.
  const leftCustomize = useRef(false);
  const modeShown = settings.cleaning?.mode;
  if (modeShown && modeShown !== 'custom') {
    leftCustomize.current = true;
  }
  // A deletion of the settings of the rooms that a lost connection cut off: how far it had come.
  const cutOff = useRef<ResetStep | null>(null);
  const queueOf = useRef({ epoch, entityId });
  useEffect(() => {
    if (queueOf.current.epoch === epoch && queueOf.current.entityId === entityId) {
      return;
    }
    const moved = queueOf.current.entityId !== entityId;
    if (moved) {
      setSettingFailures(new Map());
    }
    queueOf.current = { epoch, entityId };
    waitsRead.current = null;
    // What went out on the old connection, or to the other vacuum, is not waited
    // for any more; `sendNext` drops what did not.
    setQueue(queue.current.filter((change) => change.stage === 'waiting'));
    sendNext();
    const step = cutOff.current;
    cutOff.current = null;
    leftCustomize.current = true;
    if (step && !moved) {
      void tellReset(step);
    }
  }, [epoch, entityId]);

  // What no longer holds is not shown either in the render before the effect takes it away.
  const [failedReset, failedAction, failed] = [resetFailure, actionFailure, failure].map((one) =>
    one && stands(one) ? one : null,
  );
  const failedSettings = [...settingFailures.values()].filter(stands);
  const holding = calls.filter(callHolds);
  const changes = queue.current.filter(changeHolds);
  const kinds = new Set(
    holding.flatMap((call) => (call.kind === 'part' || call.kind === 'order' || call.kind === 'reset_rooms' ? [] : [call.kind])),
  );
  const base = controlState(state, live);
  const busy = holding.length > 0 || holdsOthers(changes);
  // In Rooms with no room chosen Clean has nothing to clean.
  const nothing = base.main?.kind === 'clean' && settings.target?.() === 'none';
  const buttons: ControlButtons = {
    main: base.main && {
      ...base.main,
      disabled: base.main.kind === 'pause' ? kinds.has('pause') : base.main.disabled || busy || nothing,
    },
    dock: base.dock && {
      ...base.dock,
      disabled: base.dock.disabled || kinds.has('dock') || kinds.has('end'),
    },
  };

  // Every button waits while any call does, a Stop only for its own.
  const stationButtons = stationState(state, live, station).map((button) => ({
    ...button,
    disabled: button.disabled || (button.running ? kinds.has(button.action) : busy),
  }));
  const pendingSettings = new Map<string, PendingSetting>();
  for (const change of changes.filter((one) => one.group !== 'rooms')) {
    // The newest one of a row comes last, and is the one shown.
    pendingSettings.set(rowKey(change), {
      option: change.option,
      ...(change.time === undefined ? {} : { time: change.time }),
      sending: change.stage !== 'waiting',
    });
  }
  const disabledSettings: ReadonlySet<SettingKey> = modeOut(changes) ? OF_THE_MODE : NO_KEYS;
  const resetting = holding.find((call) => call.kind === 'part');
  const cleanActions = (settings.actions ?? []).map((one) => ({
    ...one,
    disabled: one.running ? kinds.has(one.kind) : busy,
  }));
  // The settings wait where the robot refuses them (as in the app); those of the
  // vacuum and its dock it takes in an error too, but for a row that says why it is blocked (a clean, most often).
  const settingsBlocked = (group: SettingGroup, key?: string) =>
    group === 'rooms'
      ? // Nor while a start is out, also one that waits for a read: the vacuum is not free then.
        !roomsFree(state, live) || kinds.has('clean')
      : group !== 'cleaning'
      ? live.state === 'updating' ||
        isOffline(state, live) ||
        (key !== undefined && (deviceRow(settings, group, key)?.blocked ?? null) !== null)
      : state === 'error' || (live.state !== null && SETTINGS_GATE.has(live.state));
  const choiceDisabled = busy || settingsBlocked('cleaning');
  /** The settings of the rooms that are on their way, and those that wait, of the vacuum, map and connection shown. */
  const roomsOut = () => {
    const table = settings.rooms?.now() ?? null;
    const mark = table ? markOf(table) : undefined;
    // At most one is on its way and one waits, as they share a row. The table is of
    // this vacuum and connection only, whose change clears the queue.
    const at = (stage: Change['stage']) =>
      queue.current.find((one) => one.group === 'rooms' && one.stage === stage && one.map === mark);
    const values = (one?: Change) =>
      new Map<number, RoomValues>(one && roomsOfOption(one.option).map(({ id, ...rest }) => [id, rest]));
    const waits = at('waiting');
    return { table, mark, sending: values(at('sending')), waiting: values(waits), built: waits?.built, tappedAt: waits?.tappedAt };
  };
  const roomChanges = roomsOut();
  const roomValues = new Map([...roomChanges.sending, ...roomChanges.waiting]);
  const roomPending = (id: number, key: SettingKey): PendingSetting | null => {
    const values = roomValues.get(id);
    const before = roomChanges.table?.rooms.find((one) => one.id === id);
    const out = roomChanges.sending.get(id);
    if (!values || (values[key] === before?.[key] && (!out || out[key] === before?.[key]))) {
      return null;
    }
    return { option: String(values[key]), sending: out !== undefined && out[key] === values[key] };
  };
  // A job waits while any call does; its Stop, as that of a wash, only for its own, and is nothing without core's switch.
  const dockActions = (settings.dockActions ?? [])
    .filter((one) => isDockTask(one.key))
    .map(({ key, blocked }) => {
      const running = task === key;
      return {
        key,
        running,
        disabled: running
          ? kinds.has('wash') || !switches.has('wash')
          : blocked !== null || task !== null || busy || settingsBlocked('dock'),
      };
    });

  // Every routine waits while any call does.
  const offered = routinesState(state, live);
  const routines = offered === 'enabled' && busy ? 'disabled' : offered;

  const shown = { buttons, stationButtons, cleanActions, dockActions, task, station, place, hass, entityId, now, t, calls, callHolds, changeHolds, settings, settingsBlocked, roomsOut, choiceDisabled, shareOf, routines };
  const latest = useRef(shown);
  latest.current = shown;
  calls.forEach((call) => seen.current.add(call.id));

  /** The calls started and not settled that still hold a tap back; those that no longer hold are let go. */
  const stillHolding = () => {
    const at = latest.current;
    // A call holds a tap back while it is out and, once a render has shown it,
    // while it still holds; a call that core's state moved on from frees its
    // button, as the button looks free then.
    return [...started.current].filter(([id]) => {
      const call = at.calls.find((one) => one.id === id);
      const blocks = call ? at.callHolds(call) : !seen.current.has(id);
      if (!blocks) {
        started.current.delete(id);
      }
      return blocks;
    });
  };

  /** Whether the settings of all rooms are being deleted, also before a render showed it. */
  const resettingNow = () => stillHolding().some(([, kind]) => kind === 'reset_rooms');

  /** Whether anything holds a tap back: a call, or a change of a setting. */
  const othersHold = () =>
    stillHolding().length > 0 || holdsOthers(queue.current.filter(latest.current.changeHolds));

  const drop = (id: number) => setCalls((old) => old.filter((call) => call.id !== id));

  /**
   * One refresh of core's state, `REFRESH_DELAY_MS` after a call of ours went
   * through (a setting, a part's counter, a skip and an added area never ask): sent
   * only if that call still holds when the timer fires (core's state, the connection
   * and, for the station, its switch unchanged). A job of the dock shows as a wash
   * first, and this refresh may tell which one it is: it is asked unless that is
   * known by then. A newer call replaces the waiting one; an unmount or a reconnect
   * drops it. Its answer shows nothing.
   */
  const askRefresh = (mine: Call, entity: string) => {
    // A call that ended after the card went (its timers are cleared) asks for nothing.
    if (!mounted.current) {
      return;
    }
    if (refresh.current !== null) {
      clearTimeout(refresh.current);
      timers.current.delete(refresh.current);
    }
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      refresh.current = null;
      const at = latest.current;
      // A call that was dropped meanwhile (its notice, or the end of its wait) is still judged by its moment.
      const kept = at.calls.find((one) => one.id === mine.id) ?? mine;
      if (at.entityId !== entity || !at.callHolds(kept)) {
        console.debug('roborock-dashboard-card: control %s: state refresh not sent, the call ended', mine.kind);
        return;
      }
      sendRefresh(at.hass, at.entityId).then((answer) =>
        console.debug('roborock-dashboard-card: control %s: state refresh answered %s', mine.kind, answer.code),
      );
    }, REFRESH_DELAY_MS);
    timers.current.add(timer);
    refresh.current = timer;
  };

  /** A call of core's that was answered: one refresh of the state, and the wait for it ends `PENDING_MS` later. */
  const wentThrough = (mine: Call, entity: string) => {
    started.current.delete(mine.id);
    console.debug('roborock-dashboard-card: control %s: answered', mine.kind);
    askRefresh(mine, entity);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      drop(mine.id);
    }, PENDING_MS);
    timers.current.add(timer);
  };

  /** A call of core's that was rejected. Nothing is sent again; the buttons follow core's state. */
  const rejected = (mine: Call, [text, why]: [string, string]) => {
    started.current.delete(mine.id);
    console.debug('roborock-dashboard-card: control %s: failed (%s)', mine.kind, why);
    const alive = latest.current.calls.some((call) => call.id === mine.id);
    drop(mine.id);
    // Only where it was made: a call that was dropped meanwhile (the vacuum left
    // its state, or the connection came back) says nothing now.
    if (alive) {
      setFailure({ ...mine, text });
    }
  };

  const pressRoutine = (routine: string) => {
    const now = latest.current;
    if (
      now.routines !== 'enabled' ||
      othersHold() ||
      !findRoutines(now.hass, now.entityId).some((one) => one.entityId === routine)
    ) {
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: 'routine', routine };
    started.current.set(mine.id, 'routine');
    clearFailures();
    setCalls((old) => [...old, mine]);
    // Neither the routine's name nor its entity is logged: both are the user's words.
    console.debug('roborock-dashboard-card: control routine: calling button.press');
    callRoutine(now.hass, routine).then(
      () => wentThrough(mine, now.entityId),
      // Whatever the error, the cloud may have started it.
      (error: unknown) =>
        rejected(mine, [now.t('routines.unconfirmed'), (error as { message?: unknown } | null)?.message ? 'refused' : 'no reason']),
    );
  };

  const stop = (action: StationAction) => {
    const now = latest.current;
    const there =
      now.stationButtons.find((button) => button.action === action && button.running) ??
      now.cleanActions.find((one) => one.kind === action && one.running) ??
      // The Stop of a job of the dock is that of a wash.
      (action === 'wash' ? now.dockActions.find((one) => one.running) : undefined);
    if (!there || !now.station.some((one) => one.action === action && one.on)) {
      console.debug('roborock-dashboard-card: control %s: no stop sent, it is off already', action);
      return;
    }
    if (there.disabled || stillHolding().some(([, kind]) => kind === action)) {
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: action, was: true };
    started.current.set(mine.id, action);
    clearFailures();
    setCalls((old) => [...old, mine]);
    turnSwitch(mine, action, false);
  };

  /** Turns the switch of an action on or off; `press` only starts one and `stop` only ends one. */
  const turnSwitch = (mine: Call, action: StationAction, on: boolean) => {
    const now = latest.current;
    console.debug('roborock-dashboard-card: control %s: calling switch.%s', action, on ? 'turn_on' : 'turn_off');
    callSwitch(now.hass, now.station.find((one) => one.action === action)!.entityId, on).then(
      () => wentThrough(mine, now.entityId),
      (error: unknown) => rejected(mine, noticeOf(error, action, !on, now.t)),
    );
  };

  const press = (pressed: PressKind) => {
    const now = latest.current;
    const action = ACTIONS.find((name) => name === pressed);
    // The dock's actions and the way back also stand among the actions of a clean that runs.
    const offeredAction = now.cleanActions.find((one) => one.kind === pressed);
    const there =
      (action
        ? now.stationButtons.find((button) => button.action === action)
        : [now.buttons.main, now.buttons.dock].find((button) => button?.kind === pressed)) ?? offeredAction;
    // A routine is none of these: it goes by `pressRoutine`.
    if (!there || there.disabled || pressed === 'routine') {
      return;
    }
    // A tap that starts an action never stops it: that is `stop`.
    if (action && now.station.some((one) => one.action === action && one.on)) {
      console.debug('roborock-dashboard-card: control %s: not started, it runs already', action);
      return;
    }
    // Pause and the way to the dock wait only for their own call; every other button for any.
    const own = pressed === 'pause' || pressed === 'dock' || pressed === 'end';
    if (own ? stillHolding().some(([, kind]) => kind === pressed) : othersHold()) {
      return;
    }
    // Clean, Back to cleaning and Resume on the dock go through the integration's control, except core's start.
    const wayBack = pressed === 'back' || ('through' in there && there.through === 'back_to_clean');
    const rooms =
      pressed === 'clean'
        ? (now.settings.target?.() ?? null)
        : wayBack
          ? ({ action: 'back_to_clean' } as const)
          : null;
    if (rooms === 'none') {
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: pressed, was: action ? false : undefined };
    if (pressed === 'clean' || wayBack) {
      mine.vacuum = now.entityId;
    }
    if (wayBack) {
      lastAction.current = mine.id;
    }
    started.current.set(mine.id, pressed);
    clearFailures();
    setCalls((old) => [...old, mine]);
    if (rooms) {
      const sendRoomsNow = (at: typeof now, call: RoomStart | ZoneStart | WholeHomeCall | { action: 'back_to_clean' }) => {
        if (isRoomStart(call) || isZoneStart(call)) {
          const [count, what] = isRoomStart(call) ? [call.segments.length, 'room(s)'] : [call.zones.length, 'zone(s)'];
          const sending = `roborock-dashboard-card: control clean: sending ${call.action} (%s ${what}`;
          if ('repeat' in call) {
            console.debug(`${sending}, %s pass(es))`, count, call.repeat);
          } else {
            console.debug(`${sending})`, count);
          }
        } else {
          console.debug(`roborock-dashboard-card: control ${mine.kind}: sending ${call.action}`);
        }
        if (isRoomStart(call)) {
          at.settings.roomsSent?.(call);
        }
        sendControl(at.hass, at.entityId, call).then((answer) => {
          started.current.delete(mine.id);
          const notice =
            call.action === 'back_to_clean'
              ? actionNotice(answer, latest.current.t, call.action)
              : roomsNotice(
                  answer,
                  latest.current.t,
                  isRoomStart(call) ? 'rooms' : isZoneStart(call) ? 'zones' : call.action,
                );
          if (isRoomStart(call)) {
            latest.current.settings.roomsSent?.(call, notice === null);
          }
          // Those of a vacuum that is no longer shown are not of this table.
          if (call.action === 'custom_rooms' && mounted.current && latest.current.entityId === now.entityId) {
            takeRooms(answer, call);
          }
          console.debug(`roborock-dashboard-card: control ${mine.kind}: answered %s`, notice ? notice[1] : 'ok');
          // A clean that went through, also in part, changes the robot's state: core's reads it once.
          if (notice === null || answer.code === 'partial') {
            askRefresh(mine, now.entityId);
          }
          if (notice === null) {
            // It waits for core's state, as a start does.
            const timer = setTimeout(() => {
              timers.current.delete(timer);
              drop(mine.id);
            }, PENDING_MS);
            timers.current.add(timer);
            return;
          }
          if (answer.code === 'refused' && answer.reason === 'map_changed' && 'map_rooms_version' in call) {
            latest.current.settings.mapChanged?.(call.map_rooms_version);
          }
          const done = latest.current;
          const alive = done.calls.some((one) => one.id === mine.id);
          drop(mine.id);
          if (call.action === 'back_to_clean') {
            // Whatever the vacuum did meanwhile: it says why the clean did not go on.
            if (mounted.current && done.entityId === now.entityId && lastAction.current === mine.id) {
              const over = answer.code === 'refused' && answer.reason === 'nothing_to_resume';
              // Not that the clean is gone over one that runs again (core may still say
              // cleaning on the way to the dock, which the finer state then tells).
              const cleans = done.now.state === 'cleaning' && !awayFromPlace({ state: done.now.live, returning: false });
              if (!(over && cleans)) {
                setActionFailure({ ...done.now, text: notice[0], ...(over ? { keeps: now.entityId } : {}) });
              }
            }
          } else if (alive) {
            setFailure({ ...mine, text: notice[0] });
          }
        });
      };
      // As a setting, a clean of rooms or zones waits for the card's read of the
      // cleaning settings in flight, and is then checked again: the passes it sends
      // may come from it. The whole home and the way back send none.
      if (rooms.action === 'whole_home' || rooms.action === 'back_to_clean') {
        sendRoomsNow(now, rooms);
        return;
      }
      const reading = now.settings.reading?.() ?? null;
      const sendRooms = () => {
        const at = latest.current;
        const kept = at.calls.find((one) => one.id === mine.id);
        const fresh = at.settings.target?.() ?? null;
        const over =
          !mounted.current ||
          at.entityId !== now.entityId ||
          (kept ? !at.callHolds(kept) : seen.current.has(mine.id)) ||
          fresh === null;
        // Also as the read showed another mode: it would start with settings that were not shown.
        if (over || fresh === 'none' || fresh.action !== rooms.action) {
          started.current.delete(mine.id);
          drop(mine.id);
          // By the mode, as Customize whose settings are not read yet has no start at all.
          const [was, is] = [now, at].map((one) => one.settings.cleaning?.mode ?? null);
          if (!over && is !== null && (was === 'custom') !== (is === 'custom')) {
            console.debug('roborock-dashboard-card: control clean: not sent, the mode changed');
            setFailure({ ...(kept ?? mine), text: at.t(is === 'custom' ? 'controls.failed_custom' : 'controls.failed_not_custom') });
            return;
          }
          console.debug('roborock-dashboard-card: control clean: not sent, the card, the state, the rooms or the zones changed');
          return;
        }
        // With settings of its own it goes as it was tapped: others that came meanwhile were
        // not shown then, so the integration refuses it (`settings_changed`).
        sendRoomsNow(at, 'repeat' in fresh ? fresh : rooms);
      };
      if (reading) {
        console.debug('roborock-dashboard-card: control clean: waits for the cleaning read');
        reading.then(sendRooms, sendRooms);
      } else {
        sendRoomsNow(now, rooms);
      }
      return;
    }
    if (action) {
      turnSwitch(mine, action, true);
      return;
    }
    if (pressed === 'pause' || pressed === 'end') {
      // The user stops the clean: what was still to be set for it is not wanted, and nothing is said of it.
      for (const group of ['cleaning', 'rooms'] as const) {
        const { queue: left, dropped } = dropUnsent(queue.current, 'paused', group);
        setQueue(left);
        logDropped(dropped);
      }
    }
    const kind = pressed as ServiceKind;
    // Told as it goes, not once it is answered: the state may be pushed first.
    const mark = pressed === 'end' ? now.settings.ends?.sent(now.entityId) : undefined;
    console.debug('roborock-dashboard-card: control %s: calling vacuum.%s', pressed, SERVICE_OF[kind]);
    callVacuum(now.hass, now.entityId, SERVICE_OF[kind]).then(
      () => wentThrough(mine, now.entityId),
      (error: unknown) => {
        const notice = noticeOf(error, kind, false, now.t);
        // A refusal leaves the clean as it was; anything else may have ended it.
        if (mark && (notice[1] === 'refused' || notice[1] === 'no reason')) {
          latest.current.settings.ends?.refused(now.entityId, mark);
        }
        rejected(mine, notice);
      },
    );
  };

  /**
   * A skip, an added area or a job of the dock: sent once, where its action is
   * offered and nothing waits. It waits for its answer whatever is pushed meanwhile, then for the
   * place or the state to change (a job: `callHolds`), `PENDING_MS` at most; no
   * refresh is asked, as the integration reads the robot itself, except for a job.
   */
  const sendAction = (call: Extract<ControlCall, { action: 'skip' | 'add_area' | DockTask }>) => {
    const now = latest.current;
    const job = isDockTask(call.action);
    const offered = job
      ? now.dockActions.find((one) => one.key === call.action && !one.running)
      : now.cleanActions.find((one) => one.kind === call.action);
    if (!offered || offered.disabled || othersHold()) {
      return;
    }
    const kind = call.action;
    const mine: Call = { ...now.now, id: ++counter.current, kind, vacuum: now.entityId, sending: true };
    lastAction.current = mine.id;
    started.current.set(mine.id, kind);
    clearFailures();
    setCalls((old) => [...old, mine]);
    // Neither the place nor the area is logged: both tell of the home.
    console.debug(`roborock-dashboard-card: control ${kind}: sending`);
    sendControl(now.hass, now.entityId, call).then((answer) => {
      started.current.delete(mine.id);
      const done = latest.current;
      const notice = actionNotice(answer, done.t, call.action);
      console.debug(`roborock-dashboard-card: control ${kind}: answered %s`, notice ? notice[1] : 'ok');
      if (!mounted.current || (job && done.now.epoch !== mine.epoch)) {
        return;
      }
      if (job && notice === null) {
        askRefresh(mine, now.entityId);
      }
      if (notice === null && call.action === 'add_area' && done.entityId === now.entityId) {
        done.settings.areaTaken?.();
      }
      // The new place was shown before the answer: there is nothing left to wait for.
      const moved = call.action === 'skip' && done.place !== null && done.place !== call.place;
      if (notice === null && !moved) {
        setCalls((old) =>
          old.map((one) =>
            one.id === mine.id ? { ...one, ...(job ? {} : { ...done.now, place: done.place }), sending: false } : one,
          ),
        );
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          drop(mine.id);
        }, PENDING_MS);
        timers.current.add(timer);
        return;
      }
      drop(mine.id);
      // The dock does it by now, or did: there is nothing left to doubt.
      const ran = job && (done.task === call.action || namedJob.current === mine.id);
      if (notice !== null && !ran && done.entityId === now.entityId && lastAction.current === mine.id) {
        setActionFailure({ ...done.now, text: notice[0], ...(isDockTask(call.action) ? { job: call.action } : {}) });
      }
    });
  };

  const logDropped = (dropped: readonly Dropped[]) =>
    dropped.forEach(({ change, reason }) =>
      console.debug('roborock-dashboard-card: control %s: dropped (%s)', change.key, reason),
    );

  /** Tells of a setting, in the place of what was told of it before; the notice goes as the others do. */
  const tellSetting = (row: string, text: string) => {
    if (mounted.current) {
      const failure = { ...latest.current.now, text };
      setSettingFailures((old) => new Map([...old].filter(([one]) => one !== row).concat([[row, failure]])));
    }
  };
  /** `roomsTold`: the answer of a change of the rooms was just told, and nothing is said over it. */
  const tellDropped = (dropped: readonly Dropped[], roomsTold = false) => {
    logDropped(dropped);
    dropped
      .filter(({ change }) => !(roomsTold && change.group === 'rooms'))
      .forEach(({ change, reason }) => tellSetting(rowKey(change), notSent({ change, reason }, latest.current.t)));
  };

  /**
   * Sends the next change of a setting, unless one is on its way or the card
   * reads the settings. Called at a tap, at the end of such a read, at an answer
   * and where the connection or the vacuum changed; never by a timer. Each change
   * was tapped, and is judged again as it goes. `roomsTold` as for `tellDropped`.
   */
  const sendNext = (roomsTold = false) => {
    // Nor between the two steps of a deletion of the settings of the rooms, or beside them.
    if (!mounted.current || waitsRead.current || resettingNow()) {
      return;
    }
    const at = latest.current;
    const { cleaning: shown, last, rooms } = at.settings;
    // As the last answer left it, also before the render that shows it.
    const table = rooms?.now() ?? null;
    const step = next(queue.current, {
      now: Date.now(),
      vacuum: at.entityId,
      epoch: at.now.epoch,
      mode: shown?.mode ?? null,
      offered: (one) =>
        one.group === 'cleaning'
          ? !!shown && choosable(shown, one.key as SettingKey, one.option)
          : one.group === 'rooms'
            ? roomsOfOption(one.option).every(({ id }) => table?.rooms.some((room) => room.id === id))
            : deviceOffers(one.group, one.key, one.option),
      blocked: (one) =>
        at.settingsBlocked(one.group, one.key) || (one.group === 'rooms' && (!table || markOf(table) !== one.map)),
      // Those of the vacuum and its dock, which one of them can change along with itself.
      shows: (one) => one.group !== 'cleaning' && one.group !== 'rooms' && sameShown(shownOf(at.settings, one), one),
      // Not blocked, so the table is there.
      changed: (one) => one.group === 'rooms' && roomsChanged(one, table!, rooms!.modes),
    });
    setQueue(step.queue);
    step.done.forEach(({ key }) => console.debug('roborock-dashboard-card: control %s: already set', key));
    tellDropped(step.dropped, roomsTold);
    const change = step.send;
    if (!change) {
      return;
    }
    if (change.group === 'rooms') {
      const changed = roomsOfOption(change.option);
      const { map, map_rooms_version, version } = table!;
      console.debug('roborock-dashboard-card: control %s: sending (%s room(s))', change.key, changed.length);
      sendChange(change, { action: 'set_room_settings', map, map_rooms_version, settings_version: version, rooms: changed });
      return;
    }
    shownAt.current.set(change.id, shownOf(at.settings, change));
    if (change.group !== 'cleaning') {
      const { group, key: setting, option, time } = change;
      console.debug('roborock-dashboard-card: control %s: sending set_device_setting', setting);
      sendChange(change, { action: 'set_device_setting', group, setting, option, ...(time === undefined ? {} : { time }) });
      return;
    }
    const key = change.key as SettingKey;
    // Built when it goes: a mode sends the values of the last regular mode as the
    // card shows them now (the read may have brought newer ones), not as they were
    // at the tap, and without waiting for the card to have kept them. What the
    // vacuum took in the mode shown counts too, though its value is not shown yet:
    // the mode would set the old one again.
    const taken = new Map(
      step.queue
        .filter((one) => one.stage === 'held' && one.group === 'cleaning' && one.mode === shown?.mode && at.changeHolds(one))
        .map((one) => [one.key, one.option]),
    );
    const call = settingCall(key, change.option, rememberLast(last?.() ?? {}, shown && withTaken(shown, taken)));
    // A step of the water slider (221 to 250) is logged as its number, 1 to 30; no other value.
    const water = key === 'water' ? Number(change.option) - 220 : NaN;
    if (water >= 1 && water <= 30) {
      console.debug('roborock-dashboard-card: control %s: sending set_setting (step %s)', key, water);
    } else {
      console.debug('roborock-dashboard-card: control %s: sending set_setting', key);
    }
    sendChange(change, call);
  };

  /**
   * The settings of the rooms that an answer brought are the ones shown from now on;
   * without them they are not known where they are known to be others, or where the
   * control may have changed them (`unsure`).
   */
  const takeRooms = (answer: ControlAnswer | ControlRejected, call: MapOf, unsure = false) => {
    const { rooms } = latest.current.settings;
    const brought = answer.code === 'rejected' ? undefined : answer.room_settings;
    const taken = brought !== undefined && rooms!.take(brought);
    if (!taken && (unsure || (answer.code === 'refused' && answer.reason === 'settings_changed'))) {
      rooms!.forget(call);
    }
  };

  /**
   * What the answer to a change of the rooms leaves: the settings it brought are the
   * ones shown and the ones the next change names; without them they are not known
   * where the change may have gone through or they are known to be others. What still
   * waits goes on only where it was chosen on the settings there are now. After an ok
   * the queue judges that as it goes, and tells it; else only the log has it, as the
   * notice of the answer stands.
   */
  const settleRooms = (answer: ControlAnswer | ControlRejected, call: Extract<ControlCall, { action: 'set_room_settings' }>) => {
    const { rooms, mapChanged } = latest.current.settings;
    const reason = answer.code === 'refused' ? answer.reason : undefined;
    takeRooms(answer, call, ['ok', 'timeout', 'failed'].includes(answer.code));
    if (reason === 'map_changed') {
      mapChanged?.(call.map_rooms_version);
    }
    const waits = queue.current.find((one) => one.group === 'rooms' && one.stage === 'waiting');
    if (!waits) {
      return;
    }
    const table = rooms!.now();
    // The write is over: from here on a room may only be as it left it.
    const texts = new Map(table?.rooms.map((row) => [row.id, roomText(row, rooms!.modes)]));
    const built = new Map(
      [...waits.built!].map(([id, any]) => [id, any.includes(texts.get(id) ?? '') ? [texts.get(id)!] : any] as const),
    );
    setQueue(queue.current.map((one) => (one === waits ? { ...waits, built } : one)));
    if (answer.code === 'ok') {
      return;
    }
    // One tapped on newer rooms than those of the answer is not of its refusal.
    const same = waits.map === markOf(call);
    const why: DropReason | null =
      !table || markOf(table) !== waits.map || (same && reason === 'map_changed')
        ? 'blocked'
        : (same && reason === 'settings_changed') || roomsChanged(waits, table, rooms!.modes)
          ? 'settings_changed'
          : null;
    if (why) {
      setQueue(withoutWaiting(queue.current, rowKey(waits)));
      logDropped([{ change: waits, reason: why }]);
    }
  };

  /** Sends a change, once, and has the queue go on once it is answered. */
  const sendChange = (change: Change, call: ControlCall) => {
    const at = latest.current;
    const era = eras.current;
    sendControl(at.hass, at.entityId, call).then((answer) => {
      const done = latest.current;
      const notice =
        change.group === 'cleaning'
          ? settingNotice(answer, change.key as SettingKey, done.t, done.hass.language)
          : change.group === 'rooms'
            ? roomSettingsNotice(answer, done.t, change.suggested)
            : deviceNotice(answer, change.key, done.t);
      console.debug('roborock-dashboard-card: control %s: answered %s', change.key, notice ? notice[1] : 'ok');
      // One the connection or the vacuum left behind changes nothing of the queue any more.
      if (!mounted.current || !queue.current.some((one) => one.id === change.id)) {
        shownAt.current.delete(change.id);
        return;
      }
      const ofRooms = call.action === 'set_room_settings';
      if (ofRooms) {
        // Of a vacuum that is no longer shown: the effect of that change clears the queue.
        if (done.entityId !== change.vacuum) {
          return;
        }
        settleRooms(answer, call);
        if (notice === null && change.suggested) {
          done.settings.suggestionSaved?.();
        }
      }
      setQueue(answered(queue.current, change.id, notice === null && !ofRooms).filter(done.changeHolds));
      if (notice === null && !ofRooms) {
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          shownAt.current.delete(change.id);
          setQueue(queue.current.filter((one) => one.id !== change.id));
        }, PENDING_MS);
        timers.current.add(timer);
      } else if (notice !== null) {
        shownAt.current.delete(change.id);
        // Nothing is sent again; the row follows what the vacuum reports. The notice
        // belongs to the moment the change went out: a change of state or connection
        // since (also one that came back), or a newer tap of the setting, hides it. Not
        // that of the rooms: they share a row, and their write may take a minute.
        if (ofRooms || (eras.current === era && lastTap.current.get(rowKey(change)) === change.id)) {
          tellSetting(rowKey(change), notice[0]);
        }
        if (answer.code === 'rejected' && answer.error === 'connection_lost') {
          const { queue: left, dropped } = dropUnsent(queue.current, 'disconnected');
          setQueue(left);
          tellDropped(dropped, ofRooms);
        }
      }
      sendNext(ofRooms && notice !== null);
    });
  };

  /** Whether the row takes this option now, as the payload has it (the integration checks it again). */
  const deviceOffers = (group: DeviceSettingsGroup, key: string, option: string): boolean =>
    deviceRow(latest.current.settings, group, key)?.options.includes(option) ?? false;

  /**
   * Puts a tapped change into the queue, in the place of one of its row that
   * waits. False where the row will be at that value anyway (`already`, where the
   * caller knows it): nothing is sent then.
   */
  const enqueue = (
    tapped: Pick<Change, 'group' | 'key' | 'option' | 'time' | 'mode' | 'map' | 'built' | 'suggested'> & { tappedAt?: number },
    already?: boolean,
  ): boolean => {
    const now = latest.current;
    const out = queue.current.filter(now.changeHolds);
    const change: Change = {
      tappedAt: Date.now(),
      ...tapped,
      id: ++counter.current,
      vacuum: now.entityId,
      epoch: now.now.epoch,
      stage: 'waiting',
    };
    const { key } = change;
    const row = rowKey(change);
    lastTap.current.set(row, change.id);
    setFailure(null);
    setResetFailure(null);
    setActionFailure(null);
    mapSettingFailures((one, of) => (of === row ? null : one));
    // The option the setting will be at anyway sends nothing, as the app's tab of the mode in use does.
    if (already ?? settled(out, change, shownOf(now.settings, change) ?? null)) {
      console.debug('roborock-dashboard-card: control %s: already set', key);
      // The user still wants the one on its way: its answer is told.
      const sending = out.find((one) => one.stage === 'sending' && rowKey(one) === row);
      if (sending) {
        lastTap.current.set(row, sending.id);
      }
      setQueue(withoutWaiting(out, row));
      return false;
    }
    const afterOwn = out.some((one) => one.stage !== 'waiting' && rowKey(one) === row);
    const queued = add(out, afterOwn ? { ...change, afterOwn } : change);
    const waiting = queued.filter((one) => one.stage === 'waiting').length;
    if (queued.length === out.length) {
      console.debug('roborock-dashboard-card: control %s: replaced', key);
    } else if (waiting > 1 || queued.some((one) => one.stage === 'sending')) {
      console.debug('roborock-dashboard-card: control %s: queued (%s waiting)', key, waiting);
    }
    setQueue(queued);
    return true;
  };

  const chooseDevice = (group: DeviceSettingsGroup, key: string, option: string, time?: string) => {
    // A time goes only with the option that takes one, which needs it.
    if (latest.current.settingsBlocked(group, key) || !deviceOffers(group, key, option) || takesTime(key, option) !== (time !== undefined)) {
      return;
    }
    // It waits for no read of the cleaning settings but the one that holds the queue already.
    if (enqueue({ group, key, option, ...(time === undefined ? {} : { time }), mode: null })) {
      sendNext();
    }
  };

  /** `next`: what each room is to be, from what it will be without this tap; null for no change. */
  const changeRooms = (
    ids: readonly number[],
    next: (id: number, before: RoomValues, row: RoomRow) => RoomValues | null,
    suggested = false,
  ): boolean => {
    const now = latest.current;
    const { table, mark, sending, waiting, built: builtOn, tappedAt = Date.now() } = now.roomsOut();
    const { cleaning: shown, rooms } = now.settings;
    // Also a new mode that the vacuum took and that is not shown yet.
    const modeChanges = queue.current.some((one) => one.group === 'cleaning' && one.key === 'mode' && now.changeHolds(one));
    // Also one of this very moment, which no render has shown.
    const starts = stillHolding().some(([, kind]) => kind === 'clean' || kind === 'reset_rooms');
    if (!table || shown?.mode !== 'custom' || now.settingsBlocked('rooms') || modeChanges || starts) {
      return false;
    }
    const changed = new Map(waiting);
    const built = new Map(builtOn);
    let any = false;
    for (const id of ids) {
      const row = table.rooms.find((one) => one.id === id);
      const values = row && next(id, waiting.get(id) ?? sending.get(id) ?? row, row);
      if (!values) {
        continue;
      }
      any = true;
      if (sameRoom(values, sending.get(id) ?? row) && (row.own || sending.has(id) || !suggested)) {
        // It will be at these settings anyway: it is not written.
        changed.delete(id);
      } else {
        changed.set(id, values);
      }
      // From the first tap on the room: a later one does not hide what changed since.
      // The write on its way may go through or not.
      if (!waiting.has(id)) {
        built.set(id, [row, sending.get(id) ?? row].map((one) => roomText(one, rooms!.modes)));
      }
    }
    if (!any) {
      return false;
    }
    // One for the rooms before a change of the map goes, not in silence.
    const old = queue.current.filter((one) => one.group === 'rooms' && one.stage === 'waiting' && one.map !== mark);
    setQueue(queue.current.filter((one) => !old.includes(one)));
    // The tap that waits longest counts: none is sent later than the queue lets one.
    const goes = enqueue(
      { ...ROOM_ROW, option: roomsOption(changed), map: mark, built, mode: 'custom', tappedAt, ...(suggested && { suggested }) },
      changed.size === 0,
    );
    // After `enqueue`, which clears the notice of the row.
    tellDropped(old.map((change) => ({ change, reason: 'blocked' })));
    if (goes) {
      sendNext();
    }
    return goes;
  };

  const chooseRoom = (id: number, key: SettingKey, option: string) => {
    changeRooms([id], (_, before) => {
      const values = withValue(before, key, option, latest.current.settings.rooms!.modes);
      return sameRoom(values, before) ? null : values;
    });
  };

  const chooseRooms = (changes: ReadonlyMap<number, RoomValues>) =>
    changeRooms([...changes.keys()], (id) => changes.get(id)!, true);

  const choose = (key: SettingKey, option: string) => {
    const now = latest.current;
    const shown = now.settings.cleaning;
    const out = queue.current.filter(now.changeHolds);
    if (
      !shown ||
      now.settingsBlocked('cleaning') ||
      !choosable(shown, key, option) ||
      (OF_THE_MODE.has(key) && modeOut(out))
    ) {
      return;
    }
    if (!enqueue({ group: 'cleaning', key, option, mode: shown.mode })) {
      return;
    }
    const reading = waitsRead.current ? null : (now.settings.reading?.() ?? null);
    if (reading) {
      console.debug('roborock-dashboard-card: control %s: waits for the cleaning read', key);
      const wait = {};
      waitsRead.current = wait;
      // Once, when the read settles, whatever its answer.
      const settle = () => {
        if (waitsRead.current !== wait) {
          return;
        }
        waitsRead.current = null;
        // What the read showed already needs no change.
        const at = latest.current;
        const done = queue.current.filter((one) => one.group === 'cleaning' && sameShown(shownOf(at.settings, one), one));
        done.forEach((one) => console.debug('roborock-dashboard-card: control %s: already set', one.key));
        setQueue(queue.current.filter((one) => !done.includes(one)));
        sendNext();
      };
      reading.then(settle, settle);
      return;
    }
    sendNext();
  };

  const resetPart = (part: PartKey) => {
    const now = latest.current;
    const share = now.shareOf(part);
    const waits = now.calls.some(now.callHolds) || othersHold();
    if (share === undefined || waits) {
      console.debug(
        'roborock-dashboard-card: control reset_part: not sent (%s): %s',
        part,
        waits ? 'another control waits' : 'the part is not reported',
      );
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: 'part', part, share, sending: true };
    lastReset.current = mine.id;
    started.current.set(mine.id, 'part');
    clearFailures();
    setCalls((old) => [...old, mine]);
    console.debug('roborock-dashboard-card: control reset_part: sending (%s)', part);
    sendControl(now.hass, now.entityId, { action: 'reset_part', part }).then((answer) => {
      started.current.delete(mine.id);
      const done = latest.current;
      const notice = partNotice(answer, done.t);
      console.debug('roborock-dashboard-card: control reset_part: answered %s', notice ? notice[1] : 'ok');
      if (!mounted.current) {
        return;
      }
      if (notice === null) {
        const at = done.shareOf(part);
        if (typeof at === 'number' && typeof share === 'number' && at > share) {
          // The new share came before the answer.
          drop(mine.id);
          return;
        }
        // It waits for the new share, which core's read brings; a part at 100% keeps its
        // own and one without a share has none, so both wait until the timer.
        setCalls((old) => old.map((one) => (one.id === mine.id ? { ...one, sending: false, share: at ?? share } : one)));
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          drop(mine.id);
        }, PENDING_MS);
        timers.current.add(timer);
        return;
      }
      drop(mine.id);
      // Whatever the vacuum did meanwhile: a counter does not depend on its state.
      // Not for another vacuum, nor after a newer reset; another tap (Pause and the
      // way to the dock stay usable) does not take it away.
      if (done.entityId === now.entityId && lastReset.current === mine.id) {
        // Not confirmed: the counter may have started again all the same, and its share then says so.
        const unsure = answer.code === 'timeout' || (answer.code === 'rejected' && answer.error === 'connection_lost');
        const rise = unsure && typeof share === 'number' ? share : undefined;
        const at = done.shareOf(part);
        if (rise !== undefined && typeof at === 'number' && at > rise) {
          // Not stored: it would show if the share fell back before an update saw it.
          console.debug('roborock-dashboard-card: control reset_part: no notice (%s): its share rose', part);
          return;
        }
        setResetFailure({ ...done.now, text: notice[0], part, ...(rise !== undefined ? { rise } : {}) });
      }
    });
  };

  const saveOrder = (segments: number[]) => {
    const now = latest.current;
    const call = now.settings.order?.call(segments);
    if (!call || now.choiceDisabled || othersHold()) {
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: 'order', saves: now.entityId };
    started.current.set(mine.id, 'order');
    clearFailures();
    setCalls((old) => [...old, mine]);
    console.debug('roborock-dashboard-card: control order: sending (%s room(s))', call.segments.length);
    sendControl(now.hass, now.entityId, call).then((answer) => {
      started.current.delete(mine.id);
      const done = latest.current;
      const [text, why, outcome] = orderNotice(answer, done.t);
      console.debug('roborock-dashboard-card: control order: answered %s', why);
      if (!mounted.current) {
        return;
      }
      drop(mine.id);
      // Nothing of the state changes, so nothing is waited for. Another vacuum hears nothing of it.
      if (done.entityId !== now.entityId) {
        return;
      }
      done.settings.order?.answered(call, outcome);
      if (answer.code === 'refused' && answer.reason === 'map_changed') {
        done.settings.mapChanged?.(call.map_rooms_version);
      }
      if (text !== null) {
        setFailure({ ...done.now, text });
      }
    });
  };

  const tell = (text: string, stays = false) => {
    const { now: at, entityId: vacuum } = latest.current;
    if (stays) {
      setActionFailure({ ...at, text, keeps: vacuum });
    } else {
      setFailure({ ...at, text });
    }
  };

  /**
   * Says what a deletion of the settings of the rooms that did not go through left, by the
   * settings known now. Nothing is said where no room has any, or where the vacuum is in
   * Customize again, which shows them.
   */
  const sayReset = (step: ResetStep) => {
    const at = latest.current;
    const table = at.settings.rooms!.now();
    const mode = at.settings.cleaning?.mode ?? null;
    // Without an answer to the change of the mode only the mode shown tells whether it went through.
    const gone = table !== null && !table.rooms.some(({ own }) => own);
    const again = mode === 'custom' && leftCustomize.current;
    const said = gone || again || (mode === null && step === 'mode_unsure')
      ? null
      : table || step !== 'sent'
        ? 'reset.half'
        : 'reset.unsure';
    console.debug('roborock-dashboard-card: control reset_room_settings: after it: %s', gone ? 'none left' : (said ?? 'nothing to say'));
    if (said) {
      tell(at.t(said), true);
    }
  };

  /** As `sayReset`, where an answer did not tell what is left: reads them once first, and sends nothing else. */
  const tellReset = async (step: ResetStep) => {
    const vacuum = latest.current.entityId;
    await latest.current.settings.rooms!.ask();
    if (mounted.current && latest.current.entityId === vacuum) {
      sayReset(step);
    }
  };

  const resetRooms = (version: string) => {
    const now = latest.current;
    const { cleaning: shown, rooms, last } = now.settings;
    const table = rooms?.now() ?? null;
    if (
      !table ||
      // Before the mode is changed: nobody ends in Vacuum with nothing deleted.
      now.settings.mayReset === false ||
      table.version !== version ||
      shown?.mode !== 'custom' ||
      !choosable(shown, 'mode', 'vacuum') ||
      now.settingsBlocked('cleaning') ||
      now.settingsBlocked('rooms') ||
      othersHold()
    ) {
      return;
    }
    const { map, map_rooms_version } = table;
    const mark = markOf(table);
    const mine: Call = { ...now.now, id: ++counter.current, kind: 'reset_rooms', saves: now.entityId };
    const isHere = () => mounted.current && latest.current.entityId === now.entityId;
    const isConnected = () => latest.current.now.epoch === mine.epoch;
    /** Over: what waited meanwhile goes on. */
    const end = () => {
      started.current.delete(mine.id);
      if (mounted.current) {
        drop(mine.id);
        sendNext();
      }
    };
    /** The connection went, or is back already: what is left is read once it is there. */
    const cut = (step: ResetStep) => {
      if (isConnected()) {
        cutOff.current = step;
      } else {
        void tellReset(step);
      }
    };
    started.current.set(mine.id, 'reset_rooms');
    leftCustomize.current = false;
    clearFailures();
    setCalls((old) => [...old, mine]);

    const deleteThem = async () => {
      const call = { action: 'reset_room_settings', map, map_rooms_version, settings_version: version } as const;
      console.debug('roborock-dashboard-card: control reset_room_settings: sending');
      const answer = await sendControl(now.hass, now.entityId, call);
      const why = answer.code === 'rejected' ? answer.error : answer.code === 'refused' ? answer.reason : '';
      console.debug('roborock-dashboard-card: control reset_room_settings: answered %s', `${answer.code} ${why ?? ''}`.trim());
      if (!isHere()) {
        return;
      }
      const unsure = answer.code === 'timeout' || answer.code === 'failed';
      takeRooms(answer, call, unsure);
      if (answer.code === 'refused' && answer.reason === 'map_changed') {
        latest.current.settings.mapChanged?.(map_rooms_version);
      }
      if (answer.code === 'rejected' && answer.error === 'connection_lost') {
        cut('sent');
      } else if (unsure && !answer.room_settings) {
        await tellReset('sent');
      } else if (answer.code !== 'ok') {
        // Others than the user saw, which it did not bring: as little known as after a silence.
        const unknown = unsure || (answer.code === 'refused' && answer.reason === 'settings_changed');
        sayReset(unknown ? 'sent' : 'mode_changed');
      }
    };

    const leaveCustomize = async () => {
      console.debug('roborock-dashboard-card: control reset_room_settings: the mode first');
      const answer = await sendControl(now.hass, now.entityId, settingCall('mode', 'vacuum', rememberLast(last?.() ?? {}, shown)));
      const at = latest.current;
      const notice = settingNotice(answer, 'mode', at.t, at.hass.language);
      console.debug('roborock-dashboard-card: control mode: answered %s', notice ? notice[1] : 'ok');
      if (notice === null) {
        const table = at.settings.rooms!.now();
        if (isHere() && isConnected() && table && markOf(table) === mark) {
          await deleteThem();
          return;
        }
        console.debug('roborock-dashboard-card: control reset_room_settings: not sent; another page, connection, vacuum or map');
        if (isHere()) {
          if (isConnected()) {
            sayReset('mode_changed');
          } else {
            cut('mode_changed');
          }
        }
      } else if (isHere()) {
        // As every change of the mode that did not go through: nothing was deleted.
        tellSetting(MODE_ROW, notice[0]);
        if (answer.code === 'rejected' && answer.error === 'connection_lost') {
          cut('mode_unsure');
        }
      }
    };
    void leaveCustomize().then(end);
  };

  // The same words of two failures once.
  const textsOf = (all: readonly ({ text: string } | null)[]) => [...new Set(all.flatMap((one) => (one ? [one.text] : [])))];
  const failures = [failedAction, failed, ...failedSettings];
  return {
    saveOrder,
    savingOrder: holding.some((call) => call.kind === 'order'),
    resetRooms,
    resettingRooms: holding.some((call) => call.kind === 'reset_rooms'),
    tell,
    buttons,
    cleanActions,
    act: () => {
      const { place: at } = latest.current;
      if (at !== null) {
        sendAction({ action: 'skip', place: at });
      }
    },
    addArea: (area, map) => sendAction({ action: 'add_area', map, area }),
    dockTask: task,
    dockActions,
    runDockAction: (key) => sendAction({ action: key }),
    station: stationButtons,
    pending: kinds,
    busy,
    blocked: state === 'error' && !isOffline(state, live),
    note: controlNote(state, live),
    routines,
    pendingRoutine: holding.find((call) => call.kind === 'routine')?.routine ?? null,
    pressRoutine,
    notices: textsOf([failedReset, ...failures]),
    otherNotices: textsOf(failures),
    press,
    stop,
    justStopped,
    pendingSettings,
    settingsBlocked,
    disabledSettings,
    choiceDisabled,
    choose,
    chooseDevice,
    chooseRoom,
    chooseRooms,
    roomValues,
    roomPending,
    pendingPart: resetting?.part ?? null,
    partSending: resetting?.sending === true,
    resetNotice: failedReset?.part ? { part: failedReset.part, text: failedReset.text } : null,
    resetPart,
  };
}

/**
 * The name of the current map where the vacuum has several (core registers an
 * image entity for each map of its device), else null: Clean then names only
 * what it cleans. The device's name before the map's, as core builds the
 * entity's name, is left out.
 */
export function mapName(hass: Hass, entityId: string, mapEntity: string | null | undefined): string | null {
  const device = hass.entities[entityId]?.device_id;
  const maps = Object.values(hass.entities).filter(
    (entry) =>
      entry.platform === 'roborock' && entry.entity_id.startsWith('image.') && !!device && entry.device_id === device,
  );
  const name = mapEntity ? hass.states[mapEntity]?.attributes.friendly_name : undefined;
  if (maps.length < 2 || !name) {
    return null;
  }
  return nameOnDevice(hass, entityId, name);
}
