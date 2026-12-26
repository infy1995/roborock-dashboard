// The settings of the vacuum and its dock, by group: their words, and the requests that have the
// integration read those that core does not have. The rows and their values come with the live payload
// (`device_settings`), not with the answer.
import { useEffect, useRef, useState } from 'preact/hooks';
import { DASH, formatDuration } from '../format/values';
import { hasMessage, type MessageKey, type Translate } from '../i18n';
import { failed } from './client';
import type { ControlAnswer, ControlRejected } from './controls';
import type { Hass } from './hass';
import type { DeviceBlock, DeviceSettingRow, DeviceSettingsGroup } from './types';

export const DEVICE_SETTINGS = 'roborock_dashboard/device_settings';

/**
 * `ok`: the reads start, run already or are fresh; `busy`: that row was asked a
 * moment ago; `not_offered`: the robot has no such row.
 */
export type DeviceReadCode = 'ok' | 'busy' | 'not_offered' | 'unavailable';

/**
 * Asks for the reads (read-only) of a group, or with `row` for the one of a row
 * that was not read. Resolves to the answer, given before the reads, or to why
 * there was none.
 */
export function requestDeviceSettings(
  hass: Hass,
  entityId: string,
  group: DeviceSettingsGroup,
  row?: string,
): Promise<{ code: DeviceReadCode } | ControlRejected> {
  const message = { type: DEVICE_SETTINGS, entity_id: entityId, group, ...(row === undefined ? {} : { row }) };
  return hass.callWS<{ code: DeviceReadCode }>(message).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(DEVICE_SETTINGS, error) }),
  );
}

/** The groups of the tab Settings: those with settings of the vacuum, and Maintenance, which asks it for nothing. */
export type SettingsGroup = DeviceSettingsGroup | 'maintenance';

/** The groups with settings, in the order of their list. */
export const DEVICE_GROUPS: readonly DeviceSettingsGroup[] = ['dock', 'carpet', 'floor', 'robot', 'camera'];

/** The rows the card knows, by section, in their order; a row of a newer integration is not shown. */
export const DEVICE_SECTIONS = {
  washing: ['smart_wash', 'wash_towel_mode', 'wash_water_temperature', 'cleaning_fluid'],
  emptying: ['dust_collection_switch', 'dust_collection_mode'],
  drying: ['dry_status', 'dry_time'],
  carpets: ['carpet_mode'],
  vacuuming: ['carpet_first', 'carpet_boost', 'carpet_deep_clean', 'carpet_side_brush', 'carpet_wires'],
  driving: ['clean_direction', 'remove_mop', 'side_brush_reach', 'mop_reach'],
  thorough: ['gap_clean', 'mop_again', 'heavy_dirt', 'pet_things'],
  avoiding: ['collision'],
  sound: ['volume', 'voice_assistant', 'assistant_light'],
  buttons: ['child_lock', 'button_light', 'status_light'],
  battery: ['off_peak', 'offline_map'],
  quiet: ['dnd', 'dnd_vol', 'dnd_led', 'dnd_dust', 'dnd_dry', 'dnd_resume'],
  recognition: ['obstacle_recognition', 'pet_care', 'fill_light'],
  camera_photos: ['obstacle_photos', 'pet_photos'],
} as const;
export type DeviceSection = keyof typeof DEVICE_SECTIONS;
export type DeviceRowKey = (typeof DEVICE_SECTIONS)[DeviceSection][number];

/** The settings that are on (`1`) or off (`0`). */
const SWITCHES: ReadonlySet<string> = new Set<DeviceRowKey>([
  ...DEVICE_SECTIONS.vacuuming,
  'remove_mop',
  'side_brush_reach',
  'mop_reach',
  ...DEVICE_SECTIONS.thorough,
  'voice_assistant',
  'assistant_light',
  ...DEVICE_SECTIONS.buttons,
  'offline_map',
  'dnd_vol',
  'dnd_led',
  'dnd_dust',
  'dnd_dry',
  'dnd_resume',
  ...DEVICE_SECTIONS.recognition,
  ...DEVICE_SECTIONS.camera_photos,
]);
export const isSwitch = (key: string): boolean => SWITCHES.has(key);

/** The setting whose options are the steps of a slider. */
export const isSlider = (key: string): boolean => key === 'volume';

/** The step a slider starts from: the nearest one to the value, the lower of two; undefined without a value. */
export function nearestStep({ value, options }: DeviceSettingRow): string | undefined {
  const away = (option: string) => Math.abs(Number(option) - Number(value));
  return value === null ? undefined : [...options].sort((a, b) => away(a) - away(b) || Number(a) - Number(b))[0];
}

/** What an option goes with: a time of day, or a period. */
export type TimedForm = 'time' | PeriodForm;
/** A period (`22:00-07:00`; an end before the start is the next day). */
export interface PeriodForm {
  /** The ends to start from while the vacuum tells none. */
  from: string;
  to: string;
  /** The shortest one, in minutes. */
  atLeast: number;
}

/** The settings with an option that goes with a time of day or a period, and that option. */
const TIMED: ReadonlyMap<string, { option: string; form: TimedForm }> = new Map([
  ['dry_status', { option: '2', form: 'time' }],
  ['dnd', { option: '1', form: { from: '22:00', to: '07:00', atLeast: 1 } }],
  ['off_peak', { option: '1', form: { from: '22:00', to: '06:00', atLeast: 6 * 60 } }],
]);

/** What this option of a setting goes with; undefined for none. */
export function timedForm(key: string, option: string): TimedForm | undefined {
  const timed = TIMED.get(key);
  return timed?.option === option ? timed.form : undefined;
}

/** Whether this option of a setting goes with a time of day or a period. */
export const takesTime = (key: string, option: string): boolean => timedForm(key, option) !== undefined;

/** A value of a setting, with the time of day or the period where it takes one. */
export interface DeviceValue {
  option: string;
  time?: string;
}

/** What a row is set to; null while it is not known. A stored time that is not used is none of it. */
export function deviceValue(row: DeviceSettingRow): DeviceValue | null {
  if (row.value === null) {
    return null;
  }
  return row.time !== null && takesTime(row.key, row.value)
    ? { option: row.value, time: row.time }
    : { option: row.value };
}

/** The name of a setting, as its row and its notices have it. */
export const deviceName = (key: string, t: Translate): string => {
  const name = `device.${key}`;
  return hasMessage(name) ? t(name) : key;
};

/** The part of the message keys of an option: `collision` has another first level where the robot has only two. */
const optionKey = ({ key, options }: DeviceSettingRow, option: string): string =>
  key === 'collision' && option === '1' && options.includes('1') && !options.includes('0')
    ? 'device.collision_1_of_2'
    : `device.${key}_${option}`;

/**
 * The words of an option as the list has them: a number stays a number where the
 * card has no word for it, and any other code without a word gives null.
 */
function optionText(row: DeviceSettingRow, option: string, t: Translate): string | null {
  const { key } = row;
  const name = optionKey(row, option);
  if (hasMessage(name)) {
    return t(name);
  }
  if (isSwitch(key) && (option === '0' || option === '1')) {
    return t(option === '1' ? 'device.on' : 'device.off');
  }
  // Off, or on in a period, which has the same words for each setting.
  if (typeof timedForm(key, '1') === 'object' && (option === '0' || option === '1')) {
    return t(option === '1' ? 'device.set_hours' : 'device.off');
  }
  if (isSlider(key)) {
    return `${option}%`;
  }
  const seconds = Number(option);
  if (seconds > 0 && key === 'smart_wash') {
    return t('device.smart_wash_every', { n: Math.round(seconds / 60) });
  }
  if (seconds > 0 && key === 'dry_time') {
    const hours = seconds / 3600;
    return Number.isInteger(hours) ? t('device.dry_time_hours', { n: hours }) : formatDuration(seconds, t);
  }
  return Number.isNaN(seconds) ? null : option;
}

/** What a row says: its value, or the one chosen for it; a dash for a code the card has no word for. */
export function deviceRowText(row: DeviceSettingRow, t: Translate, value: DeviceValue | null = deviceValue(row)): string {
  if (!value) {
    return DASH;
  }
  if (value.time === undefined) {
    return optionText(row, value.option, t) ?? DASH;
  }
  return timedForm(row.key, value.option) === 'time'
    ? t('device.dry_status_daily', { time: value.time })
    : value.time.replace('-', '–');
}

/** What may be chosen for a row now, each with its note where it has one; a code without a word is left out. */
export function deviceOptions(row: DeviceSettingRow, t: Translate): { option: string; label: string; note?: string }[] {
  return row.options.flatMap((option) => {
    const label = optionText(row, option, t);
    const note = `${optionKey(row, option)}_note`;
    return label === null ? [] : [{ option, label, ...(hasMessage(note) ? { note: t(note) } : {}) }];
  });
}

/** The options of the camera that take another one with them as they are turned off, that one, and the words. */
const TURNS_OFF: ReadonlyMap<string, { other: DeviceRowKey; says: MessageKey }> = new Map<string, { other: DeviceRowKey; says: MessageKey }>([
  ['obstacle_recognition', { other: 'obstacle_photos', says: 'device.turns_off_photos' }],
  ['pet_care', { other: 'pet_photos', says: 'device.turns_off_pet_photos' }],
  ['obstacle_photos', { other: 'pet_photos', says: 'device.turns_off_pet_photos' }],
]);

/**
 * What a setting does, under its name; undefined where the name says it. What turning it
 * off turns off too is told where the vacuum has that one, among the `rows` of the group.
 */
export function deviceNote(key: string, t: Translate, rows: readonly DeviceSettingRow[] = []): string | undefined {
  const note = `device.${key}_note`;
  const more = TURNS_OFF.get(key);
  const said = [
    hasMessage(note) && t(note),
    more && rows.some((row) => row.key === more.other) && t(more.says),
  ].filter(Boolean);
  return said.length > 0 ? said.join(' ') : undefined;
}

/** The words of each reason; one of a newer integration has none. */
const BLOCKS = new Map<string | null | undefined, MessageKey>(
  Object.entries({
    map_not_saved: 'device.map_not_saved',
    recognition_off: 'device.recognition_off',
    task_running: 'device.task_running',
    app_only: 'device.app_only',
    camera_busy: 'device.camera_busy',
    pet_care_off: 'device.pet_care_off',
    photos_off: 'device.photos_off',
    admins_only: 'device.admins_only',
  } satisfies Record<DeviceBlock, MessageKey>),
);

const isCameraPhotos = (key: string): boolean => (DEVICE_SECTIONS.camera_photos as readonly string[]).includes(key);

/** Whether the words for why a row waits are of that row alone ("This can be changed only..."), so that they stand at it. */
export const saysItself = ({ key, blocked }: Pick<DeviceSettingRow, 'key' | 'blocked'>): boolean =>
  blocked === 'app_only' && !isCameraPhotos(key);

/** When a row that is blocked can be changed again, or who may; null where it is not, and for a reason of a newer integration. */
export function deviceBlockText({ key, blocked }: { key: string; blocked?: string | null }, t: Translate): string | null {
  if (blocked === 'app_only' && isCameraPhotos(key)) {
    return t('device.app_only_photos');
  }
  if (blocked === 'recognition_off' && key === 'pet_care') {
    return t('device.recognition_off_pet_care');
  }
  const words = BLOCKS.get(blocked);
  return words ? t(words) : null;
}

/** What is said of a change that was not sent. */
export const deviceNotSent = (key: string, t: Translate): string =>
  t('settings.not_sent', { setting: deviceName(key, t) });

/**
 * What the answer to a change says, as the notice and the reason for the log;
 * null for `ok`. A timeout and a connection lost on the way may have changed the
 * setting, as may the first of two commands (`partial`); `unavailable` is a read
 * before the change that was not answered. A refusal for what blocks the row says so.
 */
export function deviceNotice(
  answer: ControlAnswer | ControlRejected,
  key: string,
  t: Translate,
): [string, string] | null {
  const setting = deviceName(key, t);
  if (answer.code === 'rejected') {
    return [
      answer.error === 'connection_lost' ? t('device.unconfirmed', { setting }) : t('controls.failed_plain'),
      `rejected ${answer.error}`,
    ];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
    case 'partial':
      return [t('device.unconfirmed', { setting }), answer.code];
    case 'busy':
      return [t('settings.busy'), 'busy'];
    case 'unavailable':
      return [deviceNotSent(key, t), 'unavailable'];
    case 'refused':
    case 'failed': {
      const why = deviceBlockText({ key, blocked: answer.reason }, t);
      return [
        [t('settings.not_changed', { setting }), why].filter(Boolean).join(' '),
        `${answer.code} ${answer.reason ?? ''}`.trim(),
      ];
    }
    default:
      return [t('controls.failed_plain'), answer.code];
  }
}

/** The card's own requests for the values, while Settings is on screen. */
export interface DeviceReads {
  /** A user's tap on a row that was not read: asks for that row, once until it is answered. */
  retry(row: string): void;
  /** Whether the request made as the group came on screen is not answered yet. */
  opening: boolean;
  /** The rows whose retry is not answered yet. */
  retrying: ReadonlySet<string>;
}

/**
 * How a row stands: its value, being read, or not read. The payload says it,
 * but `unasked` only means that nobody asked: it is being read while a request
 * of this card is out, else not read, so that a request that brought nothing
 * leaves no row waiting for ever.
 */
export function deviceRowStands(row: DeviceSettingRow, reads: DeviceReads): 'value' | 'reading' | 'unread' {
  if (row.status === 'ready' || row.value !== null) {
    return 'value';
  }
  const asked = reads.retrying.has(row.key) || (row.status === 'unasked' && reads.opening);
  return row.status === 'reading' || asked ? 'reading' : 'unread';
}

/** How often a request that brought nothing is made again: the first push after a reload can still be that of before. */
const MAX_MISSED = 2;

/**
 * Has the integration read the values of the open group that core does not have,
 * once as the group comes on screen (`open`: the tab is there and can be seen), on every
 * return to it, as the connection is ready again or replaced with it open, and for another
 * vacuum. The integration reads a group at most once every 10 s, however often it is
 * asked. Another group, or leaving the screen, ends the retries of the one before.
 * Once more when rows of the open group turn to `unasked`, as after a reload of the
 * integration, which forgets what it read; and, when a request was not answered `ok` (the
 * integration was not there yet), as a later live payload still has such rows, at most
 * `MAX_MISSED` times. No timer, and nothing on any other push.
 * The values come with the live payload.
 */
export function useDeviceSettings(
  hass: Hass,
  entityId: string,
  group: DeviceSettingsGroup,
  open: boolean,
  epoch: number,
  /** Whether nobody asked for some row of the group, by the live payload. */
  unasked = false,
  /** The latest live payload. */
  live: object | null = null,
): DeviceReads {
  const latest = useRef({ hass, live });
  latest.current = { hass, live };
  // What the open tab asks for; a new one asks again, and what an older one still waits for no longer counts.
  const wanted = `${entityId} ${group} ${epoch}`;
  const [answered, setAnswered] = useState<string | null>(null);
  const retries = useRef(new Set<string>());
  const [, redraw] = useState(0);
  // A connection that Home Assistant hands over ready says no `ready`, so no `epoch` tells of it.
  const { connection } = hass;
  const [attempt, setAttempt] = useState(0);
  // Rows that are `unasked` as the group opens belong to that request.
  const before = useRef({ wanted, open, unasked });
  // The live payload that a request went with that was not answered `ok`.
  const [missed, setMissed] = useState<{ live: object | null } | null>(null);
  const askedAgain = useRef(0);
  useEffect(() => {
    askedAgain.current = 0;
  }, [wanted, open]);
  useEffect(() => {
    const last = before.current;
    before.current = { wanted, open, unasked };
    if (!open || !last.open || last.wanted !== wanted || !unasked) {
      return;
    }
    const forgotten = !last.unasked;
    if (!forgotten) {
      if (missed === null || live === null || live === missed.live || askedAgain.current >= MAX_MISSED) {
        return;
      }
      askedAgain.current += 1;
    } else {
      askedAgain.current = 0;
    }
    console.debug(
      forgotten
        ? 'roborock-dashboard-card: settings of %s: not asked for any more, as after a reload'
        : 'roborock-dashboard-card: settings of %s: asked once more, the first request brought nothing',
      group,
    );
    setMissed(null);
    setAttempt((count) => count + 1);
  }, [wanted, open, unasked, missed, live]);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let current = true;
    const { hass: asked, live: sentWith } = latest.current;
    console.debug('roborock-dashboard-card: settings of %s: asking for the values', group);
    requestDeviceSettings(asked, entityId, group).then(({ code }) => {
      console.debug('roborock-dashboard-card: settings of %s: asked, %s', group, code);
      if (current) {
        setAnswered(wanted);
        setMissed(code === 'ok' ? null : { live: sentWith });
      }
    });
    return () => {
      current = false;
      setAnswered(null);
      setMissed(null);
    };
  }, [wanted, open, connection, attempt]);
  // A repeated request of the group leaves the retries that wait for their answer.
  useEffect(
    () => () => {
      retries.current = new Set();
    },
    [wanted, open, connection],
  );
  return {
    // Also before it is seen: it asks then, so until then nothing is said to have failed.
    opening: answered !== wanted,
    retrying: retries.current,
    retry: (row) => {
      const out = retries.current;
      if (!open || out.has(row)) {
        return;
      }
      out.add(row);
      redraw((count) => count + 1);
      console.debug('roborock-dashboard-card: settings of %s: asking for %s', group, row);
      requestDeviceSettings(latest.current.hass, entityId, group, row).then(({ code }) => {
        console.debug('roborock-dashboard-card: settings of %s: asked for %s, %s', group, row, code);
        out.delete(row);
        redraw((count) => count + 1);
      });
    },
  };
}
