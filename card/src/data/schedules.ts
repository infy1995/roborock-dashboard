// What the vacuum starts by itself: the requests that have the integration read it, and those that
// turn a schedule on or off, delete or save it. The schedules come with the live payload (`schedules`),
// not with an answer. Below them the draft of the form: what a choice makes of it, why it cannot
// be saved, the request that saves it, and what the answer leaves of it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MessageKey, Translate } from '../i18n';
import { failed } from './client';
import { sendControl, type ControlAnswer, type ControlCall, type ControlRejected, type SettingKey } from './controls';
import type { Hass } from './hass';
import type { RoomGrid } from './map-rooms';
import { toggled } from './order';
import { markOf, sameRoom, zoneChoice, zoneValues } from './room-settings';
import type { RoomModeSettings, RoomValues, ScheduleEntry, ScheduleReadAnswer, SchedulesPayload, ScheduleStatus } from './types';

export const SCHEDULES = 'roborock_dashboard/schedules';

/** The part of the card that shows them: the integration reads them less often for Now. */
export type SchedulePanel = 'schedule' | 'now';

/** Asks for the reads (read-only). Resolves to the answer, given before the reads, or to why there was none. */
function requestSchedules(
  hass: Hass,
  entityId: string,
  panel: SchedulePanel,
): Promise<ScheduleReadAnswer | ControlRejected> {
  return hass.callWS<ScheduleReadAnswer>({ type: SCHEDULES, entity_id: entityId, panel }).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(SCHEDULES, error) }),
  );
}

/** What the form of a schedule may offer, as the integration says with the answer to an ask. */
export interface ScheduleOffer {
  /** Whether the vacuum lets a schedule be made or changed here, whoever asks. */
  saves: boolean;
  /** Whether one may be of chosen rooms. */
  takesRooms: boolean;
  modes: readonly RoomModeSettings[];
}

/** The card's own requests for the schedules, while a panel that shows them is on screen. */
export interface ScheduleReads {
  /** Whether a request of this card is not answered yet. */
  asking: boolean;
  /** A user's tap on "Try again"; nothing while a request is out. */
  retry(): void;
}

/**
 * How the schedules stand: a list (also an empty one, and while they are read
 * again), being read, not read, or kept in the app. `unasked` only means that
 * nobody asked: without entries it is being read while a request of this card is
 * out, else not read, so that a request that brought nothing leaves no panel
 * waiting for ever.
 */
export function schedulesStand(schedules: SchedulesPayload, reads: ScheduleReads): 'list' | 'reading' | 'unread' | 'app' {
  const { status, entries } = schedules;
  if (status === 'app') {
    return 'app';
  }
  if (status === 'ready' || entries.length > 0) {
    return 'list';
  }
  return status === 'reading' || reads.asking ? 'reading' : 'unread';
}

/**
 * Has the integration read the schedules: once as a panel that shows them comes on
 * screen (`panel`, null while none is), on a new connection, for another vacuum and as
 * core has the vacuum back (`available`), and once more each time their `status` turns to
 * `unasked` meanwhile. No timer, and nothing on any other push.
 */
export function useSchedules(
  hass: Hass,
  entityId: string,
  panel: SchedulePanel | null,
  status: ScheduleStatus | null,
  available: boolean,
  epoch: number,
  /** Hears what the form may offer, of the vacuum that was asked. */
  onOffer?: (offer: ScheduleOffer) => void,
): ScheduleReads {
  const latest = useRef({ hass, onOffer });
  latest.current = { hass, onOffer };
  // What is asked for; a new one asks again, and what an older one still waits for no longer counts.
  const wanted = panel !== null && available ? `${entityId} ${panel} ${epoch}` : null;
  const [answered, setAnswered] = useState<string | null>(null);
  // The latest request that is not answered yet, and whether the one before brought no reads.
  const out = useRef<object | null>(null);
  const missed = useRef(false);

  const ask = (why: string) => {
    if (panel === null) {
      return;
    }
    const mine = {};
    out.current = mine;
    missed.current = false;
    setAnswered(null);
    console.debug('roborock-dashboard-card: schedules for %s: asking, %s', panel, why);
    const { hass: asked, onOffer: learn } = latest.current;
    requestSchedules(asked, entityId, panel).then((answer) => {
      const { code } = answer;
      console.debug('roborock-dashboard-card: schedules for %s: asked, %s', panel, code);
      // An answer without them says nothing new of the vacuum.
      if ('modes' in answer && answer.modes) {
        learn?.({ saves: answer.can_save === true, takesRooms: answer.takes_rooms === true, modes: answer.modes });
      }
      if (out.current === mine) {
        out.current = null;
        missed.current = code !== 'ok';
        setAnswered(wanted);
      }
    });
  };

  // A connection that Home Assistant hands over ready says no `ready`, so no `epoch` tells of it.
  const { connection } = hass;
  useEffect(() => {
    if (wanted === null) {
      return undefined;
    }
    ask('on screen');
    return () => {
      out.current = null;
      setAnswered(null);
    };
  }, [wanted, connection]);

  const last = useRef({ wanted, status });
  useEffect(() => {
    const before = last.current;
    last.current = { wanted, status };
    // `unasked` as the panel opens belongs to the request above. So does the first status that
    // comes after it, unless the integration was not there yet to answer that request.
    const turned = before.status === null ? missed.current : before.status !== 'unasked';
    if (wanted !== null && before.wanted === wanted && status === 'unasked' && turned) {
      ask('in doubt');
    }
  }, [wanted, status]);

  return {
    asking: wanted !== null && answered !== wanted,
    retry: () => {
      if (wanted !== null && out.current === null) {
        ask('the user asked');
      }
    },
  };
}

/** A change of one schedule. */
export type ScheduleCall = Extract<ControlCall, { action: 'switch_schedule' | 'delete_schedule' | 'save_schedule' }>;

/** The changes of the schedules, one at a time: none waits for its turn, and none is sent again. */
export interface ScheduleControls {
  /** The entry whose call is out, or null. */
  sending: { id: string; action: ScheduleCall['action'] } | null;
  /**
   * What the last call has to say, and of which clean: until the next call, a new connection or the
   * entry's next version. What a Save left to say comes back after that of another clean, and stays
   * with its draft until the next Save, a change of that clean here, or `forget`; without a draft
   * until its entry is another one. `differs`: it is of what the vacuum has in place of the draft.
   */
  notice: { id: string; text: string; differs?: boolean } | null;
  /**
   * Sends one change on a user's tap; `busy`, and nothing sent, while another one is out.
   * `answered` hears its answer before anything is drawn with it, also after another tab.
   */
  send(call: ScheduleCall, answered?: (answer: ControlAnswer | ControlRejected) => void): Promise<ControlAnswer | ControlRejected>;
  /** Takes away what was said of a clean, as with the draft that it was of. */
  forget(id: string): void;
}

/** Whether this turns something on: only that may be refused for what the entry is. */
const turnsOn = (call: ScheduleCall): boolean => call.action === 'switch_schedule' && call.on;

/** Who may turn on an entry that only some may. */
const adminsOnly = (kind: ScheduleEntry['kind']): MessageKey =>
  kind === 'patrol' ? 'schedule.admins_patrol' : 'schedule.admins_other';

/** What only the answer to a Save says; undefined for what it says as any other change. */
function saveNotice(answer: ControlAnswer | ControlRejected, t: Translate): string | null | undefined {
  if (answer.code === 'rejected') {
    return t('schedule.unconfirmed');
  }
  const { code, reason, differs, schedule } = answer;
  const state = schedule?.state ?? null;
  const isOff = state === 'off' || state === 'disable';
  switch (code) {
    case 'ok':
      return state === 'off' ? t('schedule.saved_off') : state === 'disable' ? t('schedule.saved_refused') : null;
    case 'saved_differently':
      if (differs === 'settings') {
        return t(isOff ? 'schedule.saved_settings_off' : 'schedule.saved_settings');
      }
      // An entry whose content cannot be read may be on; without one nobody knows what the vacuum has.
      return differs && t(!schedule ? 'schedule.unconfirmed' : isOff ? 'schedule.saved_elsewhere' : 'schedule.saved_elsewhere_on');
    case 'refused':
      switch (reason) {
        case 'settings_changed':
          return t(schedule === null ? 'schedule.save_gone' : 'schedule.save_changed');
        case 'time_passed':
          return t('schedule.save_passed');
        case 'too_many':
          return t('schedule.full');
      }
  }
  return undefined;
}

/**
 * What the answer to a change of an entry says, by what the entry is now; null where there is
 * nothing to say: it went through, or what was to be turned off is gone, as its row then is.
 */
export function scheduleNotice(
  call: ScheduleCall,
  answer: ControlAnswer | ControlRejected,
  t: Translate,
  { kind = 'clean', state, blocked }: Partial<Pick<ScheduleEntry, 'kind' | 'state' | 'blocked'>> = {},
): string | null {
  const ofSave = call.action === 'save_schedule' ? saveNotice(answer, t) : undefined;
  if (ofSave !== undefined) {
    return ofSave;
  }
  switch (answer.code) {
    case 'ok':
      return null;
    case 'timeout':
      return t('schedule.unconfirmed');
    case 'busy':
      return t('controls.robot_busy');
    case 'rejected':
      return t(answer.error === 'connection_lost' ? 'schedule.unconfirmed' : 'controls.failed_plain');
    case 'refused':
      switch (answer.reason) {
        case 'map_changed':
          return t('rooms.failed_map_changed');
        case 'settings_changed':
          // Not of one that is on by now: turning it "on again" would turn it off.
          return turnsOn(call) && state === 'off' && blocked === null ? t('schedule.changed') : null;
        case 'time_passed':
          return t('schedule.date_passed');
        case 'admins_only':
          return t(turnsOn(call) && kind !== 'clean' ? adminsOnly(kind) : 'schedule.admins_only');
        case 'robot_busy':
          return t('controls.robot_busy');
      }
      break;
    case 'saved_differently':
      return t('schedule.unconfirmed');
  }
  return t('controls.failed_plain');
}

/**
 * Why an entry that is off cannot be turned on, where nothing else in its row says it (a room
 * that is gone, and what the vacuum does not accept, have lines of their own); null for no
 * reason and for one of a newer integration.
 */
export function blockText({ state, kind, blocked }: ScheduleEntry, t: Translate): string | null {
  if (state !== 'off') {
    return null;
  }
  return blocked === 'zone_unknown'
    ? t('schedule.zone_unknown')
    : blocked === 'admins_only'
      ? t(adminsOnly(kind))
      : null;
}

/** What a call left to say. `version`: that of its entry, whose next one takes it away. */
interface Said {
  /** The clean it is of: the entry of the call, or the new clean that the draft became as that was gone. */
  id: string;
  call: ScheduleCall;
  answer: ControlAnswer | ControlRejected;
  kind: ScheduleEntry['kind'] | undefined;
  version: string | null;
}

/** What the changes of a vacuum's schedules leave, through another tab, another vacuum and a reconnect. */
export interface ScheduleKeep {
  /** The clean the user opened, by its id; null for none. */
  open: string | null;
  /** The clean being set in the form, also while another tab is open; null without one. */
  draft: HeldDraft | null;
  /** The call that waits for its answer. */
  out?: ScheduleCall | null;
  /** What the last Save left to say. `list`: the entries as it was answered; the next list read in full decides whether its clean is there. */
  said?: (Said & { list?: readonly ScheduleEntry[] }) | null;
  /** The card that shows this vacuum now, which hears the answer, also of a call sent before it was put back; none while it shows another. */
  card?: { latest: { current: Shown }; setSaid(said: SaidHere | null): void; redraw(): void };
}

/** What was said on one connection. */
type SaidHere = Said & { entityId: string; epoch: number };

/** What the card is drawn with. */
interface Shown {
  hass: Hass;
  entityId: string;
  epoch: number;
  schedules: SchedulesPayload | null;
  kept: ScheduleKeep;
  grid: RoomGrid | null;
}

/**
 * Opens a clean of the list, or the list (null). A form without changes goes, and so does what a Save
 * of another clean had to say; one with changes, or whose Save is out, stays with it.
 */
export function openClean(kept: ScheduleKeep, id: string | null, controls: Pick<ScheduleControls, 'forget'> | null): void {
  const { draft: held, out, said } = kept;
  const isOut = out?.action === 'save_schedule' && out.schedule === held?.draft.id;
  const stays = held !== null && (isOut || changed(held.draft, held.from));
  if (said && said.id !== id && !(stays && said.id === held.draft.id)) {
    controls?.forget(said.id);
  }
  kept.open = id;
  if (!stays) {
    kept.draft = null;
  }
}

/** Whether the read of an answer is of a clean that the vacuum had, or stored, otherwise. */
const isOtherwise = (answer: ControlAnswer | ControlRejected): boolean =>
  answer.code !== 'rejected' &&
  ((answer.code === 'refused' && answer.reason === 'settings_changed' && answer.schedule !== null) ||
    (answer.code === 'saved_differently' && answer.differs === 'time_or_place' && !!answer.schedule));

/** Whether the vacuum may have stored a Save all the same. */
const isUnsure = (answer: ControlAnswer | ControlRejected): boolean =>
  answer.code === 'rejected' || answer.code === 'timeout' || answer.code === 'failed' ||
  (answer.code === 'saved_differently' && answer.differs === 'time_or_place' && !answer.schedule);

/** Whether a draft holds something of the user's: a new clean, or changes. */
const isOwn = ({ draft, from }: HeldDraft): boolean => draft.version === null || changed(draft, from);

/** Whether what is said of an entry goes on with its next version: the change it told of may be shown after it. */
function toldOf({ call, answer, version }: Said, next: string): boolean {
  if (answer.code !== 'rejected' && answer.schedule) {
    return answer.schedule.version === next;
  }
  return (
    version === null ||
    (answer.code === 'refused' && answer.reason === 'settings_changed' && call.action !== 'delete_schedule' && call.version === version)
  );
}

/**
 * Turns schedules on and off, deletes and saves them, on a user's tap only. The entries themselves
 * move with the live payload; a change that was not confirmed is not sent again. What a Save left
 * to say stays with its draft, else with its entry (`kept`, of this vacuum); the rest goes with the connection.
 */
export function useScheduleControls(
  hass: Hass,
  entityId: string,
  epoch: number,
  schedules: SchedulesPayload | null,
  kept: ScheduleKeep,
  grid: RoomGrid | null,
  t: Translate,
): ScheduleControls {
  const entryOf = (from: SchedulesPayload | null, id: string) => from?.entries.find((entry) => entry.id === id);
  const latest = useRef<Shown>({ hass, entityId, epoch, schedules, kept, grid });
  latest.current = { hass, entityId, epoch, schedules, kept, grid };
  const [, setDrawn] = useState(0);
  const redraw = useCallback(() => setDrawn((count) => count + 1), []);
  const [said, setSaid] = useState<SaidHere | null>(null);
  useLayoutEffect(() => {
    const card = { latest, setSaid, redraw };
    kept.card = card;
    return () => {
      if (kept.card === card) {
        delete kept.card;
      }
    };
  }, [kept]);

  const entry = said ? entryOf(schedules, said.id) : undefined;
  // Only a list read in full says that it is gone.
  const gone = !entry && schedules?.status === 'ready';
  const over = said !== null && (said.entityId !== entityId || said.epoch !== epoch || gone);
  const version = entry?.version ?? null;
  useLayoutEffect(() => {
    if (over) {
      setSaid(null);
    } else if (said && version !== null && version !== said.version) {
      setSaid(toldOf(said, version) ? { ...said, version } : null);
    }
  }, [said, over, version]);

  // A Save without an answer may be shown later: then its draft is done. One that runs once on the date that was sent.
  const drafted = kept.draft && entryOf(schedules, kept.draft.draft.id);
  const wasSaved = !!drafted && kept.said?.id === drafted.id && isUnsure(kept.said.answer);
  // The answer may come before the list: an entry that the Save was sent for is the one of before.
  const saving = kept.said?.call;
  const isBefore = !!drafted && saving?.action === 'save_schedule' && saving.schedule === drafted.id && saving.version === drafted.version;
  const isUsers = kept.draft !== null && (wasSaved || isOwn(kept.draft));
  const dateNow = () =>
    (saving?.action === 'save_schedule' && saving.schedule === drafted?.id && saving.date) ||
    nearestDate(kept.draft!.draft, wallTime(schedules?.zone ?? null, new Date()));
  if (kept.draft && drafted && kept.out?.schedule !== drafted.id && isUsers && !isBefore && isStored(kept.draft, drafted, grid, dateNow())) {
    console.debug('roborock-dashboard-card: schedule: the vacuum has what the form holds; the form is done');
    kept.draft = null;
    kept.open = drafted.id;
    kept.said = kept.said?.id === drafted.id
      ? { ...kept.said, answer: { code: 'ok', schedule: drafted }, version: drafted.version }
      : kept.said;
  }
  const savedEntry = kept.said ? entryOf(schedules, kept.said.id) : undefined;
  if (kept.said) {
    const stays = kept.draft?.draft.id === kept.said.id && isOwn(kept.draft);
    const next = savedEntry?.version ?? null;
    if (next !== null && next !== kept.said.version) {
      kept.said = stays || toldOf(kept.said, next) ? { ...kept.said, version: next } : null;
    } else if (!stays && !savedEntry && schedules?.status === 'ready' && (kept.said.version !== null || schedules.entries !== kept.said.list)) {
      // A new one may come with the next list.
      kept.said = null;
    }
  }

  const send: ScheduleControls['send'] = (call, answered) => {
    const now = latest.current;
    const { kept: mine } = now;
    if (mine.out) {
      console.debug('roborock-dashboard-card: control %s: not sent: another change is out', call.action);
      return Promise.resolve({ code: 'busy' });
    }
    const before = entryOf(now.schedules, call.schedule);
    const isSave = call.action === 'save_schedule';
    mine.out = call;
    if (isSave || mine.said?.id === call.schedule) {
      mine.said = null;
    }
    setSaid(null);
    redraw();
    console.debug(
      'roborock-dashboard-card: control %s: sending%s',
      call.action,
      call.action !== 'switch_schedule' ? '' : call.on ? ' (on)' : ' (off)',
    );
    return sendControl(now.hass, now.entityId, call).then((got) => {
      const why = got.code === 'rejected' ? got.error : (got.reason ?? got.differs);
      console.debug('roborock-dashboard-card: control %s: answered %s', call.action, why ? `${got.code} ${why}` : got.code);
      // The card may have been put back since, or show another vacuum.
      const { card } = mine;
      const done = card?.latest.current;
      const held = isSave && mine.draft?.draft.id === call.schedule ? mine.draft : null;
      const answer = held ? asStored(held, got, (done ?? now).grid, isSave ? call.date : undefined) : got;
      answered?.(answer);
      mine.out = null;
      const shown = done && entryOf(done.schedules, call.schedule);
      // Of the version that the answer read, unless the list is still the one of before.
      const read = answer.code === 'rejected' ? undefined : answer.schedule?.version;
      const version = shown ? (shown.version === before?.version ? shown.version : (read ?? shown.version)) : null;
      const left = { id: call.schedule, call, answer, kind: (shown ?? before)?.kind, version };
      if (isSave) {
        mine.said = { ...left, id: (held && mine.draft?.draft.id) ?? left.id, list: done?.schedules?.entries };
      } else if (card && done) {
        card.setSaid({ ...left, entityId: done.entityId, epoch: done.epoch });
      }
      card?.redraw();
      return answer;
    });
  };

  const noticeOf = (one: Said | null | undefined, its: ScheduleEntry | undefined): ScheduleControls['notice'] => {
    const text = one ? scheduleNotice(one.call, one.answer, t, its ?? { kind: one.kind }) : null;
    return text === null ? null : { id: one!.id, text, ...(one === kept.said && isOtherwise(one!.answer) && { differs: true }) };
  };
  return {
    sending: kept.out ? { id: kept.out.schedule, action: kept.out.action } : null,
    notice: (over ? null : noticeOf(said, entry)) ?? noticeOf(kept.said, savedEntry),
    send,
    forget: (id) => {
      if (said?.id === id) {
        setSaid(null);
      }
      if (kept.said?.id === id) {
        kept.said = null;
        redraw();
      }
    },
  };
}

/** A time on the clock of a zone. */
export interface WallTime {
  /** `2026-12-25`. */
  date: string;
  /** `17:30`. */
  time: string;
  /** 0 is Sunday. */
  weekday: number;
  /** Of that minute, with its fraction. */
  second: number;
}

/** The wall time in a zone; null for a zone the browser does not know. */
export function wallTime(zone: string | null, now: Date): WallTime | null {
  if (zone === null) {
    return null;
  }
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return null;
  }
  const parts = Object.fromEntries(format.formatToParts(now).map(({ type, value }) => [type, value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: weekdayOf(date), second: (now.getTime() % 60_000) / 1000 };
}

/** A clean as the form of the schedule sets it. Nothing here writes to the vacuum. */
export interface ScheduleDraft {
  /** That of the entry; of a new one thirteen digits, made as the form opened, so that a second Save is of the same clean. */
  id: string;
  /** The `version` of the entry that was shown; null for a new one. */
  version: string | null;
  /** `17:30`; empty until chosen. */
  time: string;
  /** Whether it runs once, on the nearest date with that time (`nearestDate`), not on days of the week. */
  once: boolean;
  /** 0 is Sunday; also while `once`, so that going there and back loses none. */
  days: readonly number[];
  whole: boolean;
  /** In the order they were chosen; also while `whole`, so that going there and back loses none. */
  rooms: readonly number[];
  /** The map and the version of its rooms that they were chosen on (`gridMark`); null for none. */
  grid: string | null;
  values: RoomValues;
  /** `time`: only when it runs may be changed. */
  only: 'time' | null;
}

/** The draft with the state it came from: that of the entry, or of the empty form. */
export interface HeldDraft {
  draft: ScheduleDraft;
  from: ScheduleDraft;
}

/**
 * Why a draft cannot be saved: its entry cannot be edited any more, as after a change to another
 * map (the entry says why); one that runs once while the clock of the vacuum is not known; no
 * time or no day; no room; as many schedules as the vacuum holds; another clean at that time,
 * with the days of both; or rooms of another map or version of it than the current one, also
 * while that is not known.
 */
export type DraftProblem = 'not_editable' | 'zone' | 'when' | 'rooms' | 'full' | { overlaps: readonly number[] } | 'grid' | null;

export type SaveCall = Extract<ControlCall, { action: 'save_schedule' }>;

/** How many schedules the vacuum holds, its patrols not counted (const.py: MAX_SCHEDULES). */
const MAX_SCHEDULES = 10;

const SMART: string = 'smart_mode';

const placeOf = ({ payload }: RoomGrid) => ({ map: payload.map, map_rooms_version: payload.version });
const gridMark = (grid: RoomGrid): string => markOf(placeOf(grid));

const rising = (numbers: readonly number[]): number[] => [...numbers].sort((one, other) => one - other);
const sameNumbers = (one: readonly number[], other: readonly number[]): boolean =>
  rising(one).join() === rising(other).join();

/** The modes that a schedule of the whole home, or of rooms, may have: SmartPlan is only for the whole home. */
export const modesFor = (whole: boolean, modes: readonly RoomModeSettings[]): readonly RoomModeSettings[] =>
  whole ? modes : modes.filter(({ mode }) => mode !== SMART);

/** The draft of a new clean: the whole home, by the defaults. Only for a vacuum whose modes are known. */
export function newDraft(modes: readonly RoomModeSettings[], now: number): ScheduleDraft {
  const values = zoneValues(undefined, modes);
  if (!values) {
    throw new Error('the modes of a schedule are not known');
  }
  return { id: String(now), version: null, time: '', once: false, days: [], whole: true, rooms: [], grid: null, values, only: null };
}

/** The rooms of a clean on the current map; none for one the vacuum no longer accepts, whose rooms are of an older map. */
export function roomsOnMap({ state, map, rooms }: ScheduleEntry, grid: RoomGrid | null): number[] {
  if (!rooms || state === 'disable' || !grid || grid.payload.map !== map) {
    return [];
  }
  const there = new Set(grid.payload.labels.map(({ id }) => id));
  return rooms.filter(({ id, on_map }) => on_map !== false && there.has(id)).map(({ id }) => id);
}

/** The rooms of an entry as those of a draft; without a mark while none of them is on the map of `grid`. */
function roomsIn(entry: ScheduleEntry, grid: RoomGrid | null): Pick<ScheduleDraft, 'rooms' | 'grid'> {
  const rooms = roomsOnMap(entry, grid);
  return { rooms, grid: grid && rooms.length > 0 ? gridMark(grid) : null };
}

/**
 * The draft of an entry that may be edited (`edit`). Of its rooms those that are still on the
 * current map: none before that map is known, see `withEntryRooms`.
 */
export function draftOf(entry: ScheduleEntry, grid: RoomGrid | null): ScheduleDraft {
  const { id, version, time, date, days, rooms, values, edit } = entry;
  if (edit === 'none' || time === null || rooms === null || values === null) {
    throw new Error('this schedule cannot be edited');
  }
  return {
    id,
    version,
    time,
    once: date !== null,
    days: days ?? [],
    whole: rooms.length === 0,
    ...roomsIn(entry, grid),
    values,
    only: edit === 'time' ? 'time' : null,
  };
}

/**
 * The draft with the rooms of its entry, where the map was not known as it was made; the same
 * one once it has rooms, or had some chosen, and for another version of the entry. For the
 * state it came from too, so that this is no change of the user's.
 */
export function withEntryRooms(draft: ScheduleDraft, entry: ScheduleEntry, grid: RoomGrid | null): ScheduleDraft {
  if (draft.grid !== null || draft.id !== entry.id || draft.version !== entry.version) {
    return draft;
  }
  const found = roomsIn(entry, grid);
  return found.grid === null ? draft : { ...draft, ...found };
}

/**
 * The draft of an entry with what the list and the map say now; the same one when that is
 * nothing new. One the user did not change is made anew, so that neither another version of the
 * entry nor a redrawn map asks for anything; a changed one stays, but for rooms not known before.
 */
export function heldNow(held: HeldDraft, entry: ScheduleEntry, grid: RoomGrid | null): HeldDraft {
  const { draft, from } = held;
  if (entry.id !== draft.id || entry.edit === 'none') {
    return held;
  }
  if (changed(draft, from)) {
    const next = { draft: withEntryRooms(draft, entry, grid), from: withEntryRooms(from, entry, grid) };
    return next.draft === draft && next.from === from ? held : next;
  }
  const anew = draftOf(entry, grid);
  const same = anew.version === from.version && anew.grid === from.grid && sameNumbers(anew.rooms, from.rooms);
  return same ? held : { draft: anew, from: anew };
}

/** The rooms chosen on the grid of now; none of another map or version of its rooms. */
export const draftRooms = ({ rooms, grid: on }: ScheduleDraft, grid: RoomGrid | null): readonly number[] =>
  grid !== null && gridMark(grid) === on ? rooms : [];

/** The draft with a room of this grid chosen, or no longer; rooms chosen on another one are gone then. */
export const withRoom = (draft: ScheduleDraft, id: number, grid: RoomGrid): ScheduleDraft =>
  draft.only === 'time'
    ? draft
    : { ...draft, rooms: toggled(draftRooms(draft, grid), id), grid: gridMark(grid) };

/** The modes that go once over the floor, whatever the vacuum keeps. */
const ONCE: ReadonlySet<string | null> = new Set([SMART, 'vac_then_mop']);

/**
 * The settings with the passes the entry has (`from`) where the vacuum offers none: it keeps
 * them, though they cannot be chosen, so no change of the mode loses them.
 */
function withPassesOf(values: RoomValues, from: ScheduleDraft, modes: readonly RoomModeSettings[]): RoomValues {
  const passes = modes.find(({ mode }) => mode === values.mode)?.settings.find(({ key }) => key === 'passes');
  return passes?.options.length === 0 && !ONCE.has(values.mode) ? { ...values, passes: from.values.passes } : values;
}

/** The draft after a choice of the mode or of a setting. `from`: the state it came from. */
export function withSetting(
  draft: ScheduleDraft,
  from: ScheduleDraft,
  key: SettingKey,
  option: string,
  modes: readonly RoomModeSettings[],
): ScheduleDraft {
  if (draft.only === 'time' || modes.length === 0) {
    return draft;
  }
  const values = zoneChoice(draft.values, key, option, modesFor(draft.whole, modes));
  return { ...draft, values: withPassesOf(values, from, modes) };
}

/**
 * The draft for the whole home or for rooms, which leave SmartPlan for the mode a new clean
 * begins in; without such a mode it stays the whole home.
 */
export function withPlace(
  draft: ScheduleDraft,
  from: ScheduleDraft,
  whole: boolean,
  modes: readonly RoomModeSettings[],
): ScheduleDraft {
  if (draft.only === 'time') {
    return draft;
  }
  if (whole || draft.values.mode !== SMART) {
    return { ...draft, whole };
  }
  const values = zoneValues(draft.values, modesFor(false, modes));
  return values ? { ...draft, whole, values: withPassesOf(values, from, modes) } : draft;
}

/** Whether a draft holds another clean than the state it came from. */
export const changed = (draft: ScheduleDraft, from: ScheduleDraft): boolean =>
  draft.time !== from.time ||
  draft.once !== from.once ||
  (!draft.once && !sameNumbers(draft.days, from.days)) ||
  draft.whole !== from.whole ||
  (!draft.whole && !sameNumbers(draft.rooms, from.rooms)) ||
  !sameRoom(draft.values, from.values);

/**
 * Whether an entry is what a draft was to make of it, as the form shows it: another version than
 * the draft was made of, with the same time, days, place and settings. One that was only to be
 * turned on has to be on, and one that runs once has to be of the date `asked` for.
 */
function isStored({ draft, from }: HeldDraft, entry: ScheduleEntry, grid: RoomGrid | null, asked: string | null | undefined): boolean {
  const { version, edit, time, date, rooms, values, state } = entry;
  if (version === draft.version || edit === 'none' || time === null || rooms === null || values === null) {
    return false;
  }
  if (date !== null && date !== asked?.slice(5)) {
    return false;
  }
  const now = draftOf(entry, grid);
  // A room that the map does not have is not in the form, so it cannot be compared.
  const isWhole = now.whole || (now.rooms.length === rooms.length && draft.grid === now.grid);
  return isWhole && !changed(draft, now) && (state === 'on' || isOwn({ draft, from }));
}

/** The answer to a Save, or `ok` where its read shows that the vacuum has it, though it was not confirmed or refused as another version. */
function asStored(
  held: HeldDraft,
  answer: ControlAnswer | ControlRejected,
  grid: RoomGrid | null,
  asked: string | undefined,
): ControlAnswer | ControlRejected {
  if (answer.code === 'rejected' || !answer.schedule || !isStored(held, answer.schedule, grid, asked)) {
    return answer;
  }
  const { code, reason, schedule } = answer;
  const isOpen = code === 'timeout' || code === 'failed' || (code === 'refused' && reason === 'settings_changed');
  return isOpen ? { code: 'ok', schedule } : answer;
}

/** The days of the week on which another clean runs; that of a clean that runs once, while it is still to come. */
function daysOf({ days, date, time }: ScheduleEntry, now: WallTime | null): readonly number[] {
  const ahead = date === null || now === null ? null : daysAhead(date, now);
  return days ?? (ahead === null || (ahead === 0 && time! <= now!.time) ? [] : [(now!.weekday + ahead) % 7]);
}

/**
 * The first thing that keeps a draft from being saved. The entry of the draft itself is no other
 * clean, also where a new one was stored without an answer. `now`: the clock of the vacuum.
 */
export function problemOf(
  draft: ScheduleDraft,
  entries: readonly ScheduleEntry[],
  grid: RoomGrid | null,
  now: WallTime | null = null,
): DraftProblem {
  const own = entries.find(({ id, version }) => id === draft.id && version === draft.version);
  if (own?.edit === 'none') {
    return 'not_editable';
  }
  if (draft.once && now === null) {
    return 'zone';
  }
  if (draft.time === '' || (!draft.once && draft.days.length === 0)) {
    return 'when';
  }
  if (!draft.whole && draft.rooms.length === 0) {
    return 'rooms';
  }
  const others = entries.filter(({ id, kind }) => id !== draft.id && kind !== 'patrol');
  const taken = new Set(others.filter(({ time }) => time === draft.time).flatMap((entry) => daysOf(entry, now)));
  const wanted = draft.once ? [weekdayOf(nearestDate(draft, now)!)] : draft.days;
  const overlaps = rising(wanted).filter((day) => taken.has(day));
  if (overlaps.length > 0) {
    return { overlaps };
  }
  if (draft.version === null && others.length >= MAX_SCHEDULES) {
    return 'full';
  }
  return !draft.whole && draftRooms(draft, grid).length === 0 ? 'grid' : null;
}

/**
 * The control that saves a draft. It throws for one with a problem of its own, so that rooms
 * without one never become the whole home; the other schedules are for `problemOf` to check.
 * `now`: the clock of the vacuum as the form was drawn with it, so that the date is the one shown.
 */
export function saveCall(draft: ScheduleDraft, grid: RoomGrid | null, now: WallTime | null = null): SaveCall {
  const smartRooms = !draft.whole && draft.values.mode === SMART;
  if (smartRooms || problemOf(draft, [], grid, now) !== null) {
    throw new Error('this schedule cannot be saved yet');
  }
  const { id, version, time, once, days, whole, rooms, values } = draft;
  return {
    action: 'save_schedule',
    schedule: id,
    version,
    time,
    ...(once ? { date: nearestDate(draft, now)! } : { days: rising(days) }),
    place: whole ? { kind: 'whole_home' } : { kind: 'rooms', ...placeOf(grid!), segments: [...rooms] },
    values,
  };
}

/** When a draft runs. */
const whenOf = ({ time, once, days }: ScheduleDraft): Pick<ScheduleDraft, 'time' | 'once' | 'days'> => ({ time, once, days });

/**
 * A draft over what the vacuum has of its clean now: with all that was set, but for what that
 * entry cannot take. The next Save is a change of that very version.
 */
function overEntry({ draft, from }: HeldDraft, entry: ScheduleEntry, modes: readonly RoomModeSettings[], grid: RoomGrid | null): HeldDraft {
  const { version, edit, time, rooms, values } = entry;
  if (edit === 'none' || time === null || rooms === null || values === null) {
    return { draft: { ...draft, version }, from };
  }
  const now = draftOf(entry, grid);
  // The place and the settings of a clean in Customize are not the user's, nor for another one.
  return draft.only === 'time' || now.only === 'time'
    ? { draft: { ...now, ...whenOf(draft) }, from: now }
    : { draft: { ...draft, version, values: withPassesOf(draft.values, now, modes) }, from: now };
}

/**
 * What the answer to its Save leaves of a draft; null once it is saved, as its entry is shown
 * then. A read that came with `timeout` or `failed` may be from before the write, so the draft
 * stays the same clean, and a second Save makes no second one.
 */
export function afterSave(
  held: HeldDraft,
  answer: ControlAnswer | ControlRejected,
  modes: readonly RoomModeSettings[],
  grid: RoomGrid | null,
  now: number,
): HeldDraft | null {
  if (answer.code === 'rejected') {
    return held;
  }
  const { code, reason, differs, schedule } = answer;
  if (code === 'ok' || (code === 'saved_differently' && differs === 'settings')) {
    return null;
  }
  const { draft } = held;
  if (code === 'refused' && reason === 'map_changed') {
    // The mark of the grid stays: without it the rooms of the entry would come back.
    return { ...held, draft: { ...draft, rooms: [] } };
  }
  const isAnother = code === 'refused' && reason === 'settings_changed';
  if (schedule && isAnother && draft.version !== null && !changed(draft, held.from) && schedule.edit !== 'none') {
    // The user had changed nothing: another Save must not undo what somebody else did.
    const from = draftOf(schedule, grid);
    return { draft: from, from };
  }
  if (schedule && (isAnother || (code === 'saved_differently' && differs === 'time_or_place'))) {
    return overEntry(held, schedule, modes, grid);
  }
  if (!isAnother || schedule === undefined) {
    return held;
  }
  // Its entry is gone, so it is a new clean, without what only that entry could have.
  const from = newDraft(modes, now);
  return {
    draft:
      draft.only === 'time'
        ? { ...from, ...whenOf(draft) }
        : { ...draft, id: from.id, version: null, values: withPassesOf(draft.values, from, modes) },
    from,
  };
}

/** The day of the week of a date (`2026-12-25`); 0 is Sunday. */
const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The date so many days after that of a clock. */
const dateAfter = ({ date }: WallTime, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * How far away the date of a schedule that runs once is (`12-25`): 0 is today, 1 tomorrow; null
 * for any other, which counts as passed: it has no year. One still to come is further away only
 * in the last 2 minutes of a day, when one right after midnight is set for the day after
 * tomorrow (`onceAhead`): until midnight that one counts as passed too.
 */
export const daysAhead = (date: string, now: WallTime): 0 | 1 | null =>
  ([0, 1] as const).find((days) => dateAfter(now, days).slice(5) === date) ?? null;

/** How long before its time a schedule that runs once can still be saved: `SCHEDULE_MARGIN_SECONDS` of the integration. */
const ONCE_MARGIN_SECONDS = 120;

/** The first day, counted from today, on which that time is far enough away for one that runs once: right before midnight it may be 2. */
function onceAhead(time: string, now: WallTime): number {
  const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
  const wait = (minutes(time) - minutes(now.time)) * 60 - now.second;
  return Math.max(0, Math.ceil((ONCE_MARGIN_SECONDS - wait) / 86_400));
}

/**
 * The date on which a draft runs next (`2026-12-25`), by the vacuum's clock: a time that is now
 * has passed. One that runs once does on the first date that is far enough away to save it, as the
 * integration says too. Null without a time, a day or that clock.
 */
export function nearestDate({ time, once, days }: Pick<ScheduleDraft, 'time' | 'once' | 'days'>, now: WallTime | null): string | null {
  if (now === null || time === '' || (!once && days.length === 0)) {
    return null;
  }
  const ahead = once
    ? onceAhead(time, now)
    : Math.min(...days.map((day) => (day - now.weekday + 7) % 7 || (time > now.time ? 0 : 7)));
  return dateAfter(now, ahead);
}
