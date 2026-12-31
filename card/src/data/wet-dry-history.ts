// What Home Assistant recorded of a wet-dry vacuum (docs/websocket.md): its cleans with what
// the dock did after each, a page at a time, and the figures of them. Read from Home Assistant
// alone: nothing here asks the vacuum.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed } from './client';
import type { Hass } from './hass';
import { useLoadable, type Loadable } from './hooks';
import { useDayTurns } from './statistics';
import { fieldsOf, listOf, numberOf, sessionOf, within, wordOf, type Fields, type WetDrySession, type WetDryState } from './wet-dry';

export const WET_DRY_HISTORY = 'roborock_dashboard/wet_dry_history';
export const WET_DRY_STATISTICS = 'roborock_dashboard/wet_dry_statistics';

const STATES = ['done', 'stopped', 'later', 'waiting', 'none', 'unknown'] as const;

/** What is known of the self-clean or the drying after a clean. */
export type StepState = (typeof STATES)[number];

export interface WetDryRecorded extends WetDrySession {
  /** Of a clean: its settings were changed meanwhile, and those told are the last ones. */
  changed: boolean;
  error: number | null;
  battery_start: number | null;
  battery_end: number | null;
  /** Of a self-clean: it ended before its end. False also where that is not known. */
  stopped: boolean;
}

export interface WetDryEntry {
  key: string;
  /** Null for a self-clean or a drying that belongs to no clean. */
  clean: WetDryRecorded | null;
  /** The oldest first; at least one without a clean. The last one may still go on. */
  steps: WetDryRecorded[];
  /** Null without a clean. */
  self_clean: StepState | null;
  drying: StepState | null;
  /** From then on `waiting` is `none`; null when nobody knows. */
  waits_until: number | null;
}

export interface WetDryHistory {
  readable: boolean;
  since: number | null;
  older: boolean;
  /** The newest first. */
  entries: WetDryEntry[];
}

export interface WetDryPeriodFigures {
  start: string;
  end: string;
  cleans: number;
  seconds: number;
  /** The seconds are a minimum; without a clean nobody knows whether there was one. */
  partial: boolean;
}

export interface WetDryStatistics {
  readable: boolean;
  today: string;
  since: string | null;
  recent_days: number;
  weeks: WetDryPeriodFigures[];
  months: WetDryPeriodFigures[];
  recent: { cleans: number; average: number | null; without: number; known: number; unknown: number } | null;
  total: { cleans: number; seconds: number; partial: boolean; self_cleans: number } | null;
}

function recordedOf(value: unknown): WetDryRecorded | null {
  const session = sessionOf(value);
  const fields = fieldsOf(value);
  return session && {
    ...session,
    changed: fields!.changed === true,
    error: numberOf(fields!.error),
    battery_start: numberOf(fields!.battery_start),
    battery_end: numberOf(fields!.battery_end),
    stopped: fields!.stopped === true,
  };
}

function entryOf(value: unknown): WetDryEntry | null {
  const fields = fieldsOf(value);
  if (typeof fields?.key !== 'string') {
    return null;
  }
  const clean = recordedOf(fields.clean);
  const steps = listOf(fields.steps, recordedOf);
  // A clean that cannot be read is not a self-clean that ran alone.
  if (clean ? clean.kind !== 'clean' : fields.clean !== null || steps.length === 0) {
    return null;
  }
  const state = (word: unknown): StepState | null =>
    clean && (wordOf('state of a self-clean or a drying', word, STATES) ?? 'unknown');
  return {
    key: fields.key,
    clean,
    steps,
    self_clean: state(fields.self_clean),
    drying: state(fields.drying),
    waits_until: numberOf(fields.waits_until),
  };
}

/** An answer to `wet_dry_history`; null while the integration waits for the vacuum. */
export function parseWetDryHistory(raw: unknown): WetDryHistory | null {
  const fields = fieldsOf(raw);
  if (fields?.state !== 'ready') {
    return null;
  }
  const entries = listOf(fields.entries, entryOf);
  // Entries of which nothing can be read do not say that nothing was recorded.
  const lost = entries.length === 0 && Array.isArray(fields.entries) && fields.entries.length > 0;
  return { readable: fields.readable === true && !lost, since: numberOf(fields.since), older: fields.older === true, entries };
}

const dayOf = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;

function periodOf(value: unknown): WetDryPeriodFigures | null {
  const fields = fieldsOf(value);
  const [start, end] = [fields?.start, fields?.end].map(dayOf);
  const [cleans, seconds] = [fields?.cleans, fields?.seconds].map(numberOf);
  return start === null || end === null || cleans === null || seconds === null
    ? null
    : { start, end, cleans, seconds, partial: fields!.partial === true };
}

function recentOf(fields: Fields): WetDryStatistics['recent'] {
  const [cleans, without, known, unknown] = [fields.cleans, fields.without, fields.known, fields.unknown].map(numberOf);
  return cleans === null || without === null || known === null || unknown === null
    ? null
    : { cleans, average: numberOf(fields.average), without, known, unknown };
}

function totalOf(fields: Fields): WetDryStatistics['total'] {
  const [cleans, seconds, selfCleans] = [fields.cleans, fields.seconds, fields.self_cleans].map(numberOf);
  return cleans === null || seconds === null || selfCleans === null
    ? null
    : { cleans, seconds, partial: fields.partial === true, self_cleans: selfCleans };
}

/** An answer to `wet_dry_statistics`; null while the integration waits for the vacuum. */
export function parseWetDryStatistics(raw: unknown): WetDryStatistics | null {
  const fields = fieldsOf(raw);
  if (fields?.state !== 'ready') {
    return null;
  }
  const today = dayOf(fields.today);
  return {
    // Without its day nothing could be said of the figures.
    readable: fields.readable === true && today !== null,
    today: today ?? '',
    since: dayOf(fields.since),
    recent_days: numberOf(fields.recent_days) ?? 30,
    weeks: listOf(fields.weeks, periodOf),
    months: listOf(fields.months, periodOf),
    recent: within(fields.recent, recentOf),
    total: within(fields.total, totalOf),
  };
}

const markOf = (session: WetDrySession | null) => session && [session.kind, session.start, session.end];

/**
 * What of the state tells that the record may read otherwise: its sessions, a gap, and what is
 * said of the self-clean of the last clean; also whether one is on, as one first seen paused is no
 * session. Not the times that count on, which come with every
 * message. Null while there is no state.
 */
export function recordMark(state: WetDryState | null): string | null {
  return state && JSON.stringify([
    markOf(state.session),
    [state.last, ...state.earlier].map((one) => one && [markOf(one.clean), one.steps.map(markOf)]),
    state.gap,
    state.phase === 'self_cleaning' || state.phase === 'self_clean_paused',
    state.self_clean && [state.self_clean.kind, state.self_clean.from],
  ]);
}

/**
 * That of the figures, which also count a clean as one without a self-clean once the wait for it is
 * over. By the time of the render, as the words of the list: there is no timer.
 */
export const figuresMark = (state: WetDryState | null, now: number): string | null =>
  state && `${recordMark(state)}${state.self_clean && state.self_clean.from <= now ? ' over' : ''}`;

/**
 * A new first page over what is held. Where its last entry is a held one, those behind that
 * stay; else nobody knows what lies between, and the list ends with the page.
 */
export function withFirst(held: WetDryHistory, first: WetDryHistory): WetDryHistory {
  const last = first.entries.at(-1);
  const at = held.entries.findIndex(({ key }) => key === last?.key);
  if (!first.older || at < 0) {
    return first;
  }
  const keys = new Set(first.entries.map(({ key }) => key));
  const behind = held.entries.slice(at + 1).filter(({ key }) => !keys.has(key));
  return { ...first, older: held.older, entries: [...first.entries, ...behind] };
}

/** One request to Home Assistant; nothing is delivered once the returned function was called. */
function ask<T>(hass: Hass, message: { type: string; device_id: string; before?: string }, handlers: {
  data(answer: T): void;
  error(code: string): void;
}, read: (raw: unknown) => T): () => void {
  let ended = false;
  hass.callWS<unknown>(message).then(
    (raw) => {
      if (!ended) {
        handlers.data(read(raw));
      }
    },
    (error: unknown) => {
      const code = failed(message.type, error);
      if (!ended) {
        handlers.error(code);
      }
    },
  );
  return () => {
    ended = true;
  };
}

/**
 * The answer to a command of the record while it is `wanted`: asked for as that begins, at
 * another `mark` (but not as it goes), at another count of `days` or of the user's `retries`, and on a reconnect. The one
 * before stays until the next. `waiting` is no answer: it stays "loading", and what was there
 * before stays, until the mark comes back with the state.
 */
function useRecord<T extends object>(
  hass: Hass,
  device: string,
  { command, mark, wanted, retries, read, days, asked }: {
    command: string;
    mark: string | null;
    wanted: boolean;
    retries: number;
    read(raw: unknown): T | null;
    days?: { turned: number; cause: string };
    asked?(): void;
  },
): Loadable<T> {
  const { connection } = hass;
  const day = days?.turned ?? 0;
  const turns = useRef({ mark, day, retries, count: 0, cause: '' });
  const before = turns.current;
  if (before.mark !== mark || before.day !== day || before.retries !== retries) {
    const due = mark !== null && before.mark !== mark;
    const again = before.retries !== retries;
    turns.current = {
      mark,
      day,
      retries,
      count: before.count + (due || again || before.day !== day ? 1 : 0),
      cause: due ? 'the record changed' : again ? 'the user asked' : (days?.cause ?? before.cause),
    };
  }
  const answer = useLoadable<T | null>(hass, { device }, {
    command,
    subject: device,
    detail: 0,
    // Asked anew each time the connection returned, as nothing pushes what changed meanwhile.
    standing: true,
    wanted,
    retries: turns.current.count,
    retryCause: turns.current.cause,
    start: (handlers) => {
      asked?.();
      return ask(hass, { type: command, device_id: device }, handlers, read);
    },
  });
  const last = useRef<{ connection: object; device: string; value: Loadable<T> } | null>(null);
  if (answer.status !== 'ready') {
    return answer;
  }
  if (answer.data !== null) {
    if (last.current?.value.status !== 'ready' || last.current.value.data !== answer.data) {
      last.current = { connection, device, value: { status: 'ready', data: answer.data } };
    }
    return last.current.value;
  }
  return last.current?.connection === connection && last.current.device === device ? last.current.value : { status: 'loading' };
}

/** The entries held, with the first page that they were last read with. */
interface Held {
  connection: object;
  device: string;
  first: WetDryHistory;
  all: WetDryHistory;
}

/** The recorded cleans, and the older ones that the user asked for. */
export function useWetDryHistory(hass: Hass, device: string, mark: string | null, wanted: boolean, retries = 0): {
  history: Loadable<WetDryHistory>;
  /** Asks for the next page, also after one that failed. */
  loadOlder(): void;
  olderFailed: boolean;
} {
  const { connection } = hass;
  const held = useRef<Held | null>(null);
  // The place in the list went from the record, so what is held goes with the next first page.
  const [lost, setLost] = useState<{ turned: number; cause: string }>({ turned: 0, cause: '' });
  const gone = useRef(false);
  const [, redraw] = useState(0);
  const pending = useRef<Held | null>(null);
  const [refused, setRefused] = useState<Held | null>(null);
  const answer = useRecord(hass, device, { command: WET_DRY_HISTORY, mark, wanted, retries, read: parseWetDryHistory, days: lost });
  if (answer.status === 'ready' && held.current?.first !== answer.data) {
    const same = !gone.current && held.current?.connection === connection && held.current.device === device;
    gone.current = false;
    held.current = {
      connection,
      device,
      first: answer.data,
      all: same ? withFirst(held.current!.all, answer.data) : answer.data,
    };
  }
  // Nothing more is asked for a card that is gone.
  useEffect(() => () => void (held.current = null), []);
  // Once more for a tap whose answer belongs to a list that was read anew meanwhile (`again`).
  const load = (again: boolean) => {
    const from = held.current;
    const last = from?.all.entries.at(-1);
    if (!from || !last || !from.all.older || pending.current === from) {
      return;
    }
    pending.current = from;
    setRefused(null);
    const isHeld = () => {
      if (held.current === from) {
        pending.current = null;
        return true;
      }
      const more = !again && held.current?.connection === connection && held.current.device === device && held.current.all.older;
      console.debug(
        'roborock-dashboard-card: wet-dry history: older cleans dropped, as the list was read anew meanwhile%s',
        more ? '; asking once more' : '',
      );
      if (more) {
        load(true);
      }
      return false;
    };
    ask(hass, { type: WET_DRY_HISTORY, device_id: device, before: last.key }, {
      data: (page) => {
        if (!isHeld()) {
          return;
        }
        if (!page?.readable) {
          setRefused(from);
        } else if (page.entries.length === 0) {
          gone.current = true;
          setLost(({ turned }) => ({ turned: turned + 1, cause: 'the last clean of the list is gone' }));
        } else {
          const keys = new Set(from.all.entries.map(({ key }) => key));
          const entries = [...from.all.entries, ...page.entries.filter(({ key }) => !keys.has(key))];
          held.current = { ...from, all: { ...from.all, older: page.older, entries } };
          redraw((count) => count + 1);
        }
      },
      error: () => {
        if (isHeld()) {
          setRefused(from);
        }
      },
    }, parseWetDryHistory);
  };
  return {
    history: answer.status === 'ready' ? { status: 'ready', data: held.current!.all } : answer,
    loadOlder: () => load(false),
    olderFailed: refused !== null && refused === held.current,
  };
}

/** The figures of the recorded cleans, asked for also as a day begins in Home Assistant's zone. */
export function useWetDryStatistics(
  hass: Hass,
  device: string,
  mark: string | null,
  wanted: boolean,
  retries = 0,
): Loadable<WetDryStatistics> {
  const days = useDayTurns(hass);
  const figures = useRecord(hass, device, {
    command: WET_DRY_STATISTICS,
    mark,
    wanted,
    retries,
    read: parseWetDryStatistics,
    days,
    asked: days.asked,
  });
  days.told(figures.status === 'ready' && figures.data.readable ? figures.data.today : null);
  return figures;
}
