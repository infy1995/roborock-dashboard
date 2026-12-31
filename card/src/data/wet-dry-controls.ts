// What the user asks of a wet-dry vacuum and its dock (`roborock_dashboard/wet_dry_control`,
// docs/websocket.md). Only a tap sends: one request, once. Nothing is sent again after silence,
// a rejection or a lost connection, and nothing waits for its turn. The integration judges the
// vacuum's state itself; the answer says what came of it.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { formatPercent } from '../format/values';
import { cleaningSetting, settingName } from '../format/wet-dry';
import { createTranslator, type Translate } from '../i18n';
import { CONNECTION_LOST, failed } from './client';
import type { Hass, HassConnection } from './hass';
import type {
  WetDryButton,
  WetDryCleaning,
  WetDryPart,
  WetDryPeriod,
  WetDryProgram,
  WetDrySetting,
  WetDrySettingKey,
  WetDryState,
} from './wet-dry';

export const WET_DRY_CONTROL = 'roborock_dashboard/wet_dry_control';

/** A change of one setting of the dock program: `seen` is the value that the user saw. */
type ProgramRequest = {
  [K in WetDrySetting]: { action: 'set_program'; setting: K; value: NonNullable<WetDryProgram[K]>; seen: WetDryProgram[K] };
}[WetDrySetting];
/** A change of the suction or the water of the cleaning mode that the user saw, `mode`. */
type CleaningRequest = {
  action: 'set_cleaning';
  setting: WetDryCleaning['editable'][number];
  value: number;
  seen: number | null;
  mode: number;
};
/** A change of one setting of what the vacuum does by itself. */
export type SettingRequest = {
  action: 'set_setting';
  setting: WetDrySettingKey;
  value: number | WetDryPeriod;
  seen: number | WetDryPeriod | null;
};
export type WetDryRequest =
  | { action: WetDryButton['action'] }
  | ProgramRequest
  | CleaningRequest
  | SettingRequest
  | { action: 'reset_part'; part: WetDryPart['key'] };

/** What came of a request: the `code` of the integration, or `rejected` with the code of the error as its `reason`. */
export interface WetDryAnswer {
  code: string;
  reason: string | null;
  needs: number | null;
}

/** Sends one request, once. It always resolves. */
export function requestWetDry(hass: Hass, device: string, request: WetDryRequest): Promise<WetDryAnswer> {
  return hass.callWS<Partial<WetDryAnswer> | null>({ type: WET_DRY_CONTROL, device_id: device, ...request }).then(
    // Without a code nobody knows what became of it.
    (answer) => ({ code: answer?.code ?? 'no code', reason: answer?.reason ?? null, needs: answer?.needs ?? null }),
    (error: unknown) => ({ code: 'rejected', reason: failed(WET_DRY_CONTROL, error), needs: null }),
  );
}

/** Why the battery holds a start back. */
export function batteryText(
  action: WetDryRequest['action'],
  reason: NonNullable<WetDryButton['blocked']>,
  needs: number | null,
  t: Translate,
): string {
  if (reason === 'battery_unknown') {
    return t('wet_dry.battery_unknown');
  }
  return reason === 'battery' && needs !== null
    ? t(action === 'start_drying' ? 'wet_dry.battery_drying' : 'wet_dry.battery_self_clean', { needs: formatPercent(needs) })
    : t('wet_dry.battery_vacuum');
}

/** That the vacuum did not confirm it: it may have done it all the same. */
function unconfirmedText(request: WetDryRequest, t: Translate): string {
  switch (request.action) {
    case 'start_self_clean':
    case 'start_drying':
      return t('wet_dry.unconfirmed_start');
    case 'set_program':
      return t('wet_dry.unconfirmed_change');
    case 'set_cleaning':
      return t('wet_dry.unconfirmed_setting', { name: cleaningSetting(request.setting, t) });
    case 'set_setting':
      return t('wet_dry.unconfirmed_setting', { name: settingName(request.setting, t) });
    case 'reset_part':
      return t('wet_dry.unconfirmed_reset');
    default:
      return t('wet_dry.unconfirmed');
  }
}

/** What an answer says; null for a request that was done. */
export function wetDryNotice(request: WetDryRequest, { code, reason, needs }: WetDryAnswer, t: Translate): string | null {
  // The dock program has words of its own for what it shares with the other settings.
  const ofSetting = settingOf(request) !== undefined;
  switch (code) {
    case 'ok':
      return null;
    case 'busy':
      return t('wet_dry.busy');
    case 'unavailable':
      return t('wet_dry.unavailable');
    case 'refused':
      switch (reason) {
        case 'admins_only':
          return t(ofSetting ? 'device.admins_only' : 'wet_dry.admins_only');
        case 'settings_changed':
          return t(ofSetting ? 'wet_dry.setting_changed' : 'wet_dry.settings_changed');
        case 'state_changed':
        case 'not_offered':
        case 'not_known':
        case 'next_time_only':
          return t(`wet_dry.${reason}`);
        case 'battery':
        case 'battery_vacuum':
        case 'battery_unknown':
          return batteryText(request.action, reason, needs, t);
        default:
          return t('controls.failed_plain');
      }
    case 'rejected':
      switch (reason) {
        // The integration is not loaded, or does not have the vacuum yet.
        case 'unknown_command':
        case 'not_found':
          return t('wet_dry.unavailable');
        case 'not_wet_dry':
        case 'invalid_format':
          return t('wet_dry.not_offered');
      }
  }
  // Silence, a lost connection, and what this card does not know: it may have been done.
  return unconfirmedText(request, t);
}

/** Where a request was tapped, and where its notice stands. */
type Place = 'dock' | 'program' | 'cleaning' | 'settings' | WetDryPart['key'];
function placeOf(request: WetDryRequest): Place {
  switch (request.action) {
    case 'set_program':
      return 'program';
    case 'set_cleaning':
      return 'cleaning';
    case 'set_setting':
      return 'settings';
    case 'reset_part':
      return request.part;
    default:
      return 'dock';
  }
}

/** The value of a setting as text, whatever order its hours come in. */
const valueSign = (value: number | WetDryPeriod | null): string =>
  JSON.stringify(typeof value === 'object' && value ? [value.on, value.from, value.to] : value);

/** What takes a notice away as it changes: what the vacuum does, and what the request was to change. */
function signOf({ phase, program, parts, controls }: WetDryState, request: WetDryRequest): string {
  switch (request.action) {
    case 'set_program':
      return JSON.stringify([phase, program]);
    case 'set_cleaning': {
      const cleaning = controls?.cleaning;
      return JSON.stringify([phase, cleaning?.mode, cleaning?.suction.value, cleaning?.water?.value]);
    }
    case 'set_setting': {
      // These do not go by what the vacuum does. A value that becomes known is a change too.
      const row = controls?.settings?.rows.find(({ key }) => key === request.setting);
      return valueSign(row?.known ? row.value : null);
    }
    case 'reset_part':
      return JSON.stringify([phase, parts.find(({ key }) => key === request.part)?.left_hours]);
    default:
      return JSON.stringify([phase]);
  }
}

/**
 * Whether what an answer says of the vacuum does not hold any more: that it was not known what it does,
 * that the battery held the button back, or that the vacuum had not told what a change needs, which
 * any message after it may have told. Of any other answer this tells nothing.
 */
function isPast({ action }: WetDryRequest, { code, reason }: WetDryAnswer, hass: Hass, state: WetDryState): boolean {
  if (code === 'unavailable' || (code === 'rejected' && (reason === 'unknown_command' || reason === 'not_found'))) {
    return hass.connected !== false && state.fresh && state.phase !== null;
  }
  return (
    code === 'refused' &&
    (reason === 'not_known' ||
      ((reason === 'battery' || reason === 'battery_vacuum' || reason === 'battery_unknown') &&
        state.controls?.buttons.find((button) => button.action === action)?.blocked === null))
  );
}

/** How long it stays that something was not known: the vacuum may answer the query at once, before the words are read. */
const NOT_KNOWN_READ_MS = 10_000;

export interface WetDryCommands {
  /** The request on its way: one at a time, and everything else waits for it. */
  pending: WetDryRequest | null;
  /** The buttons of the dock: while a request is on its way those of the tap. */
  buttons: readonly WetDryButton[];
  /**
   * What the last request left to say, and where: until the next one, or a change that answers it. That a
   * change was not sent beside another request is told also once that one is done. Each request has its own `id`.
   */
  notice: {
    at: Place;
    /** The setting of `cleaning` or `settings` that it was to change, whose row has the notice. */
    setting?: CleaningRequest['setting'] | WetDrySettingKey;
    text: string;
    id: number;
  } | null;
  /** The last change of a setting that never went out, and never will: its row is open to a tap while another request is on its way. */
  unsent: Unsent | null;
  /** Sends a request on a user's tap; nothing while another one is on its way. */
  send(request: WetDryRequest): void;
}

/** A change of a setting that was not sent: another request was on its way, or there was no connection. */
export interface Unsent {
  id: number;
  request: SettingRequest;
  why: 'busy' | 'unavailable';
}
/**
 * With the vacuum and the connection of then, and `signOf` as it was tapped. `expected` is that of the value
 * which the request on its way asked for the same setting: its coming says nothing of this change.
 */
type Dropped = Unsent & Pick<Sent, 'device' | 'connection' | 'sign'> & { expected: string | null };

/** `Dropped.expected`. */
const expectedOf = (waiting: WetDryRequest | undefined, { setting }: SettingRequest): string | null =>
  waiting?.action === 'set_setting' && waiting.setting === setting ? valueSign(waiting.value) : null;

/** A request with what the card showed as it went, and its answer once there is one. */
interface Sent {
  id: number;
  device: string;
  connection: HassConnection;
  request: WetDryRequest;
  buttons: readonly WetDryButton[];
  answer: WetDryAnswer | null;
  /** When the answer came, by the clock of this browser. */
  answeredAt?: number;
  /** `signOf` as the answer came. */
  sign: string | null;
  /** The last message of the vacuum by then, where the card did not see what the answer says (`isPast`); else undefined. */
  unseen?: number | null;
}

const settingOf = (request: WetDryRequest) =>
  request.action === 'set_cleaning' || request.action === 'set_setting' ? request.setting : undefined;

function say(request: WetDryRequest, what: string): void {
  const setting = settingOf(request);
  console.debug('roborock-dashboard-card: wet-dry control %s: %s', setting ? `${request.action} ${setting}` : request.action, what);
}

/** The requests to one wet-dry vacuum, in memory only: another vacuum or connection starts anew. */
export function useWetDryControls(hass: Hass, device: string, state: WetDryState | null): WetDryCommands {
  const [sent, setSent] = useState<Sent | null>(null);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  // The one that waits for its answer, set at once: a second tap before the next render finds it.
  const out = useRef<Sent | null>(null);
  const count = useRef(0);
  // The last state that there was: the integration may be away as an answer comes.
  const latest = useRef({ hass, device, state });
  latest.current = { hass, device, state: state ?? latest.current.state };
  const isOwn = (one: Pick<Sent, 'device' | 'connection'> | null) => one !== null && one.device === device && one.connection === hass.connection;

  const own = isOwn(sent) ? sent : null;
  const waits = own !== null && own.answer === null;
  const isUnread = own?.answer?.reason === 'not_known' && Date.now() - (own.answeredAt ?? 0) < NOT_KNOWN_READ_MS;
  const over =
    own?.answer &&
    state &&
    (signOf(state, own.request) !== own.sign ||
      (isPast(own.request, own.answer, hass, state) && state.last_seen !== own.unseen && !isUnread))
      ? own
      : null;
  useEffect(() => {
    // Gone for good, also when the vacuum comes back to where it was.
    if (over) {
      setSent((now) => (now === over ? null : now));
    }
  }, [over]);
  const droppedSign = dropped && state && signOf(state, dropped.request);
  const unsent =
    dropped &&
    isOwn(dropped) &&
    !(
      state &&
      ((droppedSign !== dropped.sign && droppedSign !== dropped.expected) ||
        isPast(dropped.request, { code: dropped.why, reason: null, needs: null }, hass, state))
    )
      ? dropped
      : null;
  useEffect(() => {
    if (dropped && !unsent) {
      setDropped((now) => (now === dropped ? null : now));
    }
  }, [dropped, unsent]);
  // Another vacuum or connection forgets it, also for when the card comes back: a late answer then says nothing.
  // The change that never went out goes as `unsent` above.
  useLayoutEffect(
    () => () => {
      out.current = null;
      setSent(null);
    },
    [device, hass.connection],
  );

  const send = (request: WetDryRequest) => {
    const { hass: at, device: to, state: seen } = latest.current;
    const waiting = out.current;
    /** A setting that does not go out says so, as its row takes the tap; everything else waits, dimmed, and stays silent. */
    const drop = (why: Unsent['why']) => {
      if (request.action === 'set_setting') {
        setDropped({
          id: ++count.current,
          request,
          why,
          device: to,
          connection: at.connection,
          sign: seen && signOf(seen, request),
          expected: why === 'busy' ? expectedOf(waiting?.request, request) : null,
        });
      }
    };
    if (waiting && waiting.device === to && waiting.connection === at.connection) {
      say(request, 'not sent, another one is on its way');
      drop('busy');
      return;
    }
    const mine: Sent = {
      id: ++count.current,
      device: to,
      connection: at.connection,
      request,
      buttons: seen?.controls?.buttons ?? [],
      answer: null,
      sign: null,
    };
    const settle = (answer: WetDryAnswer) => {
      const { hass: by, state: now } = latest.current;
      // One that is done leaves word of a change that was not sent beside it, as nothing else tells of that.
      if (answer.code !== 'ok') {
        setDropped(null);
      }
      setSent({
        ...mine,
        answer,
        answeredAt: Date.now(),
        sign: now && signOf(now, request),
        unseen: now && isPast(request, answer, by, now) ? now.last_seen : undefined,
      });
    };
    // The frontend may keep a message until the connection is back, and send it then.
    if (at.connected === false) {
      say(request, `not sent, ${CONNECTION_LOST}`);
      if (request.action === 'set_setting') {
        // What the request before it left to say goes with this tap.
        setSent(null);
        drop('unavailable');
      } else {
        settle({ code: 'unavailable', reason: null, needs: null });
      }
      return;
    }
    out.current = mine;
    setSent(mine);
    setDropped(null);
    say(request, 'sent');
    void requestWetDry(at, to, request).then((answer) => {
      say(request, answer.reason === null ? answer.code : `${answer.code} (${answer.reason})`);
      // Unless another vacuum has taken its place.
      if (out.current === mine) {
        out.current = null;
        settle(answer);
      }
    });
  };

  // What was not sent just now stands before what an earlier request left to say.
  const told = unsent ?? (own?.answer && !over ? own : null);
  const t = createTranslator(hass.language);
  const text = unsent
    ? t(unsent.why === 'busy' ? 'wet_dry.not_sent' : 'wet_dry.unavailable')
    : told && wetDryNotice(told.request, own!.answer!, t);
  return {
    pending: waits ? own.request : null,
    buttons: waits ? own.buttons : (state?.controls?.buttons ?? []),
    notice: text === null ? null : { at: placeOf(told!.request), setting: settingOf(told!.request), text, id: told!.id },
    unsent,
    send,
  };
}
