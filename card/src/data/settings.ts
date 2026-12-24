// The cleaning settings as the card shows and changes them: the rows of the
// Clean section (Mode, Suction, Water, Passes and route), their words, what a
// choice sends and what its answer says, and the read of the robot's cleaning
// sequence while they are on screen. What a tap sends goes through `useControls`
// (data/controls.ts), one change after another; nothing here writes to the vacuum.
import { useEffect, useRef, useState } from 'preact/hooks';
import { isWaterLevel, suctionText, waterStep, waterText } from '../format/labels';
import { capitalize, DASH } from '../format/values';
import { hasMessage, localeFor, type MessageKey, type Translate } from '../i18n';
import { failed } from './client';
import type {
  ControlAnswer,
  ControlCall,
  ControlRejected,
  ControlSetting,
  LastValues,
  SettingKey,
} from './controls';
import type { Hass, HassEntity } from './hass';
import { rowKey } from './setting-queue';
import type { CleaningPayload, LivePayload } from './types';

export const READ_CLEANING = 'roborock_dashboard/read_cleaning';

/** How the integration's read of the robot's cleaning sequence went. */
export type CleaningRead = 'ok' | 'fresh' | 'not_needed' | 'busy' | 'unavailable' | 'timeout' | 'failed';

export interface CleaningReadAnswer {
  read: CleaningRead;
  cleaning: CleaningPayload | null;
}

/**
 * Asks the integration for the cleaning settings with the robot's cleaning
 * sequence, which it reads (read-only) as the card shows the settings. Resolves
 * to its answer, or to why there was none.
 */
export function readCleaning(hass: Hass, entityId: string): Promise<CleaningReadAnswer | ControlRejected> {
  return hass.callWS<CleaningReadAnswer>({ type: READ_CLEANING, entity_id: entityId }).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(READ_CLEANING, error) }),
  );
}

/** The modes that set suction, water, passes and route themselves: SmartPlan and Customize. */
const SELF_SETTING: ReadonlySet<string> = new Set(['smart_mode', 'custom']);
/** The mode that core's status cannot tell from Vac & Mop: the card reads it. */
const VAC_THEN_MOP = 'vac_then_mop';

/** The card's word of each mode of the payload (`flow.*`, as the timeline names them). */
const MODE_WORD: Readonly<Record<string, MessageKey>> = {
  custom: 'flow.custom',
  smart_mode: 'flow.smart',
  vac_then_mop: 'flow.vac_then_mop',
  vacuum: 'flow.vacuum',
  mop: 'flow.mop',
  vac_and_mop: 'flow.vac_mop',
};

/**
 * What is known of the mode: `known` (also one the card has no word for),
 * `unknown` on a robot with Vac followed by Mop whose cleaning sequence was not
 * read yet, `none` where the payload has no mode and nothing will tell it.
 */
export type ModeState = 'known' | 'unknown' | 'none';

/**
 * Settings to show: those of the payload, or those of a room in the same shape
 * (`asCleaning` of data/room-settings.ts), for which no read will tell the mode.
 */
export type ShownCleaning = CleaningPayload & { mode_final?: true };

export function modeState(cleaning: ShownCleaning): ModeState {
  if (cleaning.mode !== null) {
    return 'known';
  }
  return cleaning.modes.includes(VAC_THEN_MOP) && !cleaning.mode_final ? 'unknown' : 'none';
}

/** Whether the robot has Vac followed by Mop, whose mode only a read of the robot tells. */
export const readsMode = (cleaning: CleaningPayload | null | undefined): boolean =>
  !!cleaning && cleaning.modes.includes(VAC_THEN_MOP);

/**
 * Whether suction code 105 is the vacuum's gentlest suction: on one without the
 * mode Mop. On the others it is off, for mopping only, and so it reads too while
 * the payload has no settings.
 */
export const gentleSuction = (cleaning: CleaningPayload | null | undefined): boolean =>
  !!cleaning && !cleaning.modes.includes('mop');

/** Whether a mode is chosen whose settings the robot sets itself. */
const selfSetting = (cleaning: CleaningPayload): boolean => cleaning.mode !== null && SELF_SETTING.has(cleaning.mode);

/** The lower-case word of a code of a group (`suction.4` "max"), or null for a code the card has no word for. */
function word(group: 'suction' | 'route' | 'water', value: number): string | null {
  const key = `${group}.${value}`;
  return hasMessage(key) ? key : null;
}

/**
 * The value of a setting as a row shows it: the mode by the card's word for it
 * (an unknown one by its name), suction and route capitalised ("Max", "MAX+",
 * "Standard"), water by its range and step ("Low, 5") or its name, passes as
 * "×2". A value not reported is a dash; a code without a word is its number.
 * `gentle` as `gentleSuction` tells it.
 */
export function valueText(key: SettingKey, code: number | string | null, t: Translate, gentle = false): string {
  if (code === null) {
    return DASH;
  }
  if (key === 'mode') {
    const name = String(code);
    return name in MODE_WORD ? t(MODE_WORD[name]) : capitalize(name.replaceAll('_', ' '));
  }
  const number = Number(code);
  if (key === 'passes') {
    return t('settings.passes_value', { count: number });
  }
  if (key === 'water') {
    const value = number - 200;
    return isWaterLevel(value) || word('water', value) ? capitalize(waterText(value, t)) : String(number);
  }
  const lower = lowerText(key, number, t, gentle);
  return lower === String(number) ? lower : capitalize(lower);
}

/** The word of a suction or route in lower case (as "×1, standard" has it), else its number. */
function lowerText(key: 'fan' | 'route', code: number, t: Translate, gentle = false): string {
  if (key === 'fan') {
    return word('suction', code - 100) ? suctionText(code - 100, t, gentle) : String(code);
  }
  const found = word('route', code - 300);
  return found ? t(found as MessageKey) : String(code);
}

/** The settings a group can change. */
export type GroupKey = Exclude<SettingKey, 'mode'> | 'mode';

/** One option of a group: what it sends (a code as text, a passes count, a mode) and its words. */
export interface SettingOption {
  value: string;
  text: string;
}

/** One setting's choice: chips, or the water slider. */
export interface SettingGroup {
  key: GroupKey;
  /** Its own label, where a row holds two groups (Passes, Route); else null. */
  label: string | null;
  options: SettingOption[];
  /** The option of the current value; null where none is (not reported, or not one of the options). */
  pressed: string | null;
  /** Whether the vacuum reports a value at all (false: the row shows a dash). */
  reported: boolean;
  /** The value reported, as a code, also outside the options (an old level); null where none is. */
  current: string | null;
  /** The current value as the row would show it, also when it is not one of the options. */
  valueText: string;
  /** No options now: shown, dimmed, and not changed (the mode is not read yet). */
  waiting: boolean;
  /** The robot's water slider of up to 30 steps (codes 221 to 250), not chips. */
  slider: boolean;
}

/** The rows of the Clean section, each opening its choice. */
export type RowId = 'mode' | 'fan' | 'water' | 'passes_route';

export interface SettingRow {
  id: RowId;
  label: string;
  /** The value beside the label. */
  value: string;
  groups: SettingGroup[];
  /** Nothing in it can be changed now: the row is dimmed and does not open. */
  waiting: boolean;
}

export interface SettingsView {
  rows: SettingRow[];
  /** The line under Mode: the mode not read yet, or a mode that sets the rest itself. */
  line: string | null;
  mode: ModeState;
  /** Whether the card may change them; false shows the values only. */
  editable: boolean;
}

/** The value of a setting in the payload as a choice sends it; undefined where the setting is not there. */
export function settingValue(cleaning: CleaningPayload | null | undefined, key: SettingKey): string | null | undefined {
  if (!cleaning) {
    return undefined;
  }
  if (key === 'mode') {
    return cleaning.mode;
  }
  const row = shownRow(cleaning, key);
  return row ? (row.current === null ? null : String(row.current)) : undefined;
}

/** A row of the payload as the card shows it: none in SmartPlan and Customize, no passes the robot does not keep. */
function shownRow(cleaning: CleaningPayload, key: Exclude<SettingKey, 'mode'>) {
  if (selfSetting(cleaning) || (key === 'passes' && !cleaning.passes_stored)) {
    return undefined;
  }
  return cleaning.settings.find((row) => row.key === key);
}

/** Whether an option of a setting can be chosen now, as the rows offer it (the integration checks it again). */
export function choosable(cleaning: CleaningPayload, key: SettingKey, option: string): boolean {
  if (!cleaning.editable) {
    return false;
  }
  if (key === 'mode') {
    return modeState(cleaning) !== 'unknown' && cleaning.modes.includes(option);
  }
  const row = shownRow(cleaning, key);
  return !!row && row.options.some((code) => String(code) === option);
}

function group(
  cleaning: CleaningPayload,
  key: Exclude<SettingKey, 'mode'>,
  label: string | null,
  t: Translate,
): SettingGroup | null {
  const row = shownRow(cleaning, key);
  if (!row) {
    return null;
  }
  const gentle = gentleSuction(cleaning);
  const options = row.options.map((code) => ({ value: String(code), text: valueText(key, code, t, gentle) }));
  const current = row.current === null ? null : String(row.current);
  return {
    key,
    label,
    options,
    pressed: options.some((option) => option.value === current) ? current : null,
    reported: current !== null,
    current,
    valueText: valueText(key, row.current, t, gentle),
    waiting: options.length === 0,
    slider: key === 'water' && row.options.length > 1 && row.options.every((code) => isWaterLevel(code - 200)),
  };
}

/**
 * The value a row shows: the option chosen while its change waits or is not
 * shown yet (`pending`, by `rowKey`), else the value of the payload. `gentle` as
 * `gentleSuction` tells it.
 */
export function rowValue(
  row: SettingRow,
  pending: ReadonlyMap<string, { option: string }>,
  t: Translate,
  gentle: boolean,
): string {
  const chosen = (group: SettingGroup) => pending.get(rowKey({ group: 'cleaning', key: group.key }))?.option;
  if (row.groups.every((group) => chosen(group) === undefined)) {
    return row.value;
  }
  const [first, route] = row.groups;
  const value = chosen(first) ?? first.current;
  if (!route) {
    return valueText(first.key, value, t, gentle);
  }
  const way = chosen(route) ?? route.current;
  return t('settings.passes_route_value', {
    passes: valueText(first.key, value, t),
    route: way === null ? DASH : lowerText('route', Number(way), t),
  });
}

/**
 * The rows of the Clean section for the settings of the payload, as the boards
 * draw them: Mode always; Suction, Water and one row of Passes and Route
 * (or either alone) where the mode offers them, none in SmartPlan and
 * Customize, and no passes the robot does not keep (they come with rooms and
 * zones later). While the mode is not read, Mode and the rows without options
 * wait.
 */
export function settingRows(cleaning: CleaningPayload, t: Translate): SettingsView {
  const mode = modeState(cleaning);
  const modes = cleaning.modes.map((value) => ({ value, text: valueText('mode', value, t) }));
  const modeGroup: SettingGroup = {
    key: 'mode',
    label: null,
    options: modes,
    pressed: cleaning.mode !== null && cleaning.modes.includes(cleaning.mode) ? cleaning.mode : null,
    reported: cleaning.mode !== null,
    current: cleaning.mode,
    valueText: valueText('mode', cleaning.mode, t),
    waiting: mode === 'unknown' || modes.length === 0,
    slider: false,
  };
  const rows: SettingRow[] = [
    { id: 'mode', label: t('settings.mode'), value: modeGroup.valueText, groups: [modeGroup], waiting: modeGroup.waiting },
  ];
  let line: string | null = null;
  if (mode === 'unknown') {
    line = t('settings.mode_unknown');
  } else if (selfSetting(cleaning)) {
    line = t('settings.mode_decides', { mode: modeGroup.valueText });
  }
  const single = (id: 'fan' | 'water', label: MessageKey) => {
    const found = group(cleaning, id, null, t);
    if (found) {
      rows.push({ id, label: t(label), value: found.valueText, groups: [found], waiting: found.waiting });
    }
  };
  single('fan', 'settings.fan');
  single('water', 'settings.water');
  const both = !!shownRow(cleaning, 'passes') && !!shownRow(cleaning, 'route');
  const passes = group(cleaning, 'passes', both ? t('settings.passes') : null, t);
  const route = group(cleaning, 'route', both ? t('settings.route') : null, t);
  const groups = [passes, route].filter((found): found is SettingGroup => found !== null);
  if (groups.length > 0) {
    const routeRow = shownRow(cleaning, 'route');
    rows.push({
      id: 'passes_route',
      label: t(both ? 'settings.passes_route' : passes ? 'settings.passes' : 'settings.route'),
      value:
        passes && route
          ? t('settings.passes_route_value', {
              passes: passes.valueText,
              route: routeRow!.current === null ? DASH : lowerText('route', routeRow!.current, t),
            })
          : groups[0].valueText,
      groups,
      waiting: groups.every((one) => one.waiting),
    });
  }
  return { rows, line, mode, editable: cleaning.editable };
}

/**
 * The settings in one line, for the phone's Settings line: the mode, then the
 * suction, the water (its step on the slider) and the passes, as the board writes
 * it ("Vac & Mop, suction: max, water: 5, ×1"). `withRoute` adds the route, for the
 * settings of a room, which no row beside the line tells.
 */
export function settingsSummary(cleaning: CleaningPayload, t: Translate, withRoute = false): string {
  const parts = [valueText('mode', cleaning.mode, t)];
  const fan = shownRow(cleaning, 'fan');
  if (fan) {
    parts.push(t('settings.summary_suction', { value: fan.current === null ? DASH : lowerText('fan', fan.current, t, gentleSuction(cleaning)) }));
  }
  const water = shownRow(cleaning, 'water');
  if (water) {
    const value = water.current === null ? null : water.current - 200;
    const text =
      value === null ? DASH : isWaterLevel(value) ? String(waterStep(value)) : valueText('water', water.current, t).toLowerCase();
    parts.push(t('settings.summary_water', { value: text }));
  }
  const passes = shownRow(cleaning, 'passes');
  if (passes) {
    parts.push(valueText('passes', passes.current, t));
  }
  const route = withRoute ? shownRow(cleaning, 'route') : undefined;
  if (route) {
    parts.push(route.current === null ? DASH : lowerText('route', route.current, t));
  }
  return parts.join(', ');
}

/** The bounds of the `last` values the integration takes (docs/websocket.md). */
const LAST_BOUNDS: Readonly<Record<keyof LastValues, [number, number]>> = {
  fan: [101, 110],
  water: [200, 250],
  route: [300, 306],
};

/**
 * The values the card keeps of the last regular mode (not SmartPlan, not
 * Customize, not one it cannot tell): the current suction, water and route of
 * the rows present. A mode button sends them as `last`.
 */
export function rememberLast(last: LastValues, cleaning: CleaningPayload | null | undefined): LastValues {
  if (!cleaning || cleaning.mode === null || SELF_SETTING.has(cleaning.mode)) {
    return last;
  }
  const kept: LastValues = { ...last };
  for (const key of Object.keys(LAST_BOUNDS) as (keyof LastValues)[]) {
    const current = cleaning.settings.find((row) => row.key === key)?.current;
    const [low, high] = LAST_BOUNDS[key];
    if (typeof current === 'number' && current >= low && current <= high) {
      kept[key] = current;
    }
  }
  return kept;
}

/** The settings with the options the vacuum took, by the key of their row, that it does not show yet. */
export const withTaken = (cleaning: CleaningPayload, taken: ReadonlyMap<string, string>): CleaningPayload => ({
  ...cleaning,
  settings: cleaning.settings.map((row) => {
    const option = taken.get(row.key);
    return option === undefined ? row : { ...row, current: Number(option) };
  }),
});

/**
 * The control a choice sends: the setting and the option as text; a regular
 * mode with the values kept of the last regular mode, SmartPlan and Customize
 * without them.
 */
export function settingCall(key: SettingKey, option: string, last: LastValues = {}): ControlCall {
  const call: ControlCall = { action: 'set_setting', setting: key, option };
  if (key === 'mode' && !SELF_SETTING.has(option) && Object.keys(last).length > 0) {
    return { ...call, last: { ...last } };
  }
  return call;
}

/** A change that was not sent, by the words of its row. */
export const notSentText = (row: MessageKey, t: Translate): string => t('settings.not_sent', { setting: t(row) });
export const notSentNotice = (key: SettingKey, t: Translate): string => notSentText(`settings.${key}`, t);

/**
 * What the answer to a choice says, as the notice and the reason for the log;
 * null for `ok`. A timeout and a connection lost on the way may have changed the
 * setting; a partial change names what went through and what was not confirmed.
 */
export function settingNotice(
  answer: ControlAnswer | ControlRejected,
  key: SettingKey,
  t: Translate,
  language: string,
): [string, string] | null {
  const unconfirmed = t(`settings.failed_${key}` satisfies MessageKey);
  if (answer.code === 'rejected') {
    return answer.error === 'connection_lost'
      ? [unconfirmed, 'rejected connection_lost']
      : [t('controls.failed_plain'), `rejected ${answer.error}`];
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'partial': {
      const list = new Intl.ListFormat(localeFor(language), { type: 'conjunction' });
      const names = (settings: readonly ControlSetting[] | undefined) =>
        capitalize(list.format((settings ?? []).map((name) => t(`settings.name_${name}` satisfies MessageKey))));
      // A cleaning mode never names a setting of the vacuum: narrowed for the type.
      const ofMode = answer.unconfirmed?.filter((name) => name !== 'carpet_mode');
      return answer.applied && answer.applied.length > 0
        ? [t('settings.partial', { done: names(answer.applied), missing: names(ofMode) }), 'partial']
        : [unconfirmed, 'partial'];
    }
    case 'timeout':
      return [unconfirmed, 'timeout'];
    case 'busy':
      return [t('settings.busy'), 'busy'];
    case 'refused':
      return [
        t('settings.not_changed', { setting: t(`settings.${key}` satisfies MessageKey) }),
        `refused ${answer.reason ?? ''}`.trim(),
      ];
    case 'unavailable':
      return [notSentNotice(key, t), answer.code];
    default:
      return [t('controls.failed_plain'), answer.code];
  }
}

/** The values a read or a push compares: the mode and the current value of each row. */
function valuesKey(cleaning: CleaningPayload | null | undefined): string {
  return cleaning ? JSON.stringify([cleaning.mode, cleaning.settings.map((row) => [row.key, row.current])]) : '';
}

/** The card's own read of the cleaning settings: what to show, and the read in flight, which a tap waits for. */
export interface CleaningView {
  /** The settings to show: the answer of a read until the next live payload, else the live payload's. */
  cleaning: CleaningPayload | null;
  /** The read in flight, if any. */
  reading(): Promise<void> | null;
  /**
   * A user's tap on the mode not read yet: asks once, as a trigger does (not
   * with a call pending, nor where the card reads nothing). A tap while a read
   * is in flight waits for it: if that read brings no mode, the tap asks once
   * when it settles, under the gates of that moment.
   */
  ask(): void;
}

/**
 * Reads the cleaning settings with the robot's cleaning sequence while they are
 * on screen (`visible`), on a robot with Vac followed by Mop only, as core's
 * status cannot tell it from Vac & Mop: once when they come on screen, then on a
 * change of the values of the live payload's settings that the last answer did
 * not bring (so that a read's own push does not read again) or when core's
 * vacuum turns to cleaning (also on a resume from a pause; no other change of
 * its state or attributes reads). A tap on the mode not read yet asks once more (`ask`), under the
 * same gates. Never on a re-render or another live payload with the same values,
 * never while a call of the controls is pending (`busy`), at most one in flight
 * (a change meanwhile is dropped, not read after it; a tap waits for it), and
 * never while `enabled` is false (the controls off, or no state of the vacuum).
 * An answer of another vacuum than the one shown is dropped. It changes nothing
 * of the vacuum.
 */
export function useCleaningRead(
  hass: Hass,
  entityId: string,
  live: LivePayload | null,
  vacuum: HassEntity | undefined,
  visible: boolean,
  enabled: boolean,
  busy: () => boolean,
): CleaningView {
  const liveCleaning = live?.cleaning ?? null;
  const [answer, setAnswer] = useState<{ cleaning: CleaningPayload; live: LivePayload | null; entityId: string } | null>(
    null,
  );
  const inFlight = useRef<Promise<void> | null>(null);
  // The vacuum whose tap on the unread mode waits for the read in flight.
  const tapWaits = useRef<string | null>(null);
  // The vacuum whose clean started while a read was in flight: one more read after it.
  const startWaits = useRef<string | null>(null);
  const latest = useRef({ hass, entityId, live, busy, mounted: true, on: false });
  latest.current = { hass, entityId, live, busy, mounted: true, on: false };
  const seen = useRef<{ on: boolean; key: string; cleaning: boolean; answered: string }>({
    on: false,
    key: '',
    cleaning: false,
    answered: '',
  });
  useEffect(
    () => () => {
      latest.current.mounted = false;
    },
    [],
  );
  const on = visible && enabled && readsMode(liveCleaning);
  const key = valuesKey(liveCleaning);
  // Core's vacuum turning to cleaning (from docked, paused, ...), not any other change of its entity.
  const cleaningNow = vacuum?.state === 'cleaning';
  latest.current.on = on;
  useEffect(() => {
    const before = seen.current;
    const came = on && !before.on;
    const started = cleaningNow && !before.cleaning;
    const changed = (key !== before.key && key !== before.answered) || started;
    seen.current = { ...before, on, key, cleaning: cleaningNow };
    if (on && started && inFlight.current) {
      console.debug('roborock-dashboard-card: cleaning read: a clean started, asks once after the read in flight');
      startWaits.current = latest.current.entityId;
    }
    if (!on || !(came || changed)) {
      return;
    }
    start();
  }, [on, key, cleaningNow, entityId]);

  /** Starts a read, unless one is in flight or a call is pending. */
  function start(): void {
    if (inFlight.current || latest.current.busy()) {
      console.debug('roborock-dashboard-card: cleaning read: dropped (%s)', inFlight.current ? 'one in flight' : 'a call pending');
      return;
    }
    const asked = latest.current.entityId;
    let told = false;
    const read: Promise<void> = readCleaning(latest.current.hass, asked)
      .then((result) => {
        const now = latest.current;
        if (!now.mounted || now.entityId !== asked) {
          console.debug('roborock-dashboard-card: cleaning read: dropped (another vacuum)');
          return;
        }
        if ('read' in result) {
          console.debug('roborock-dashboard-card: cleaning read: %s', result.read);
          if (result.cleaning && ['ok', 'fresh', 'not_needed'].includes(result.read)) {
            seen.current = { ...seen.current, answered: valuesKey(result.cleaning) };
            setAnswer({ cleaning: result.cleaning, live: now.live, entityId: asked });
            told = result.cleaning.mode !== null;
          }
        } else {
          console.debug('roborock-dashboard-card: cleaning read: %s', `rejected ${result.error}`);
        }
      })
      .finally(() => {
        if (inFlight.current === read) {
          inFlight.current = null;
        }
        const tapped = tapWaits.current;
        tapWaits.current = null;
        const now = latest.current;
        // A tap that waited asks once, unless this read told the mode, the card went
        // or shows another vacuum, or it no longer reads (the gates of now).
        if (tapped !== null && !told && now.mounted && now.on && now.entityId === tapped) {
          console.debug('roborock-dashboard-card: cleaning read: asked by a tap, after the read');
          start();
        }
        const started = startWaits.current;
        startWaits.current = null;
        if (started !== null && now.mounted && now.on && now.entityId === started) {
          console.debug('roborock-dashboard-card: cleaning read: asked by the start of a clean, after the read');
          start();
        }
      });
    inFlight.current = read;
  }
  const shown = answer && answer.live === live && answer.entityId === entityId ? answer.cleaning : liveCleaning;
  const ask = () => {
    // Only where the card reads: the rows on screen, a vacuum with Vac followed by Mop, the controls on.
    if (!latest.current.on) {
      return;
    }
    if (inFlight.current) {
      console.debug('roborock-dashboard-card: cleaning read: a tap waits for the read in flight');
      tapWaits.current = latest.current.entityId;
      return;
    }
    console.debug('roborock-dashboard-card: cleaning read: asked by a tap');
    start();
  };
  return { cleaning: shown, reading: () => inFlight.current, ask };
}
