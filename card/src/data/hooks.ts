// The data of one vacuum as Preact hooks. Home Assistant replaces `hass` on
// every state change, so nothing here depends on the object itself: only on its
// connection, on what is asked for and on the signs that asking again is due.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  AWAY,
  RECORD,
  requestRecord,
  requestRecordMap,
  SUBSCRIBE_HISTORY,
  SUBSCRIBE_LIVE,
  SUBSCRIBE_PHOTOS,
  subscribeHistory,
  subscribeLive,
  subscribePhotos,
  type Handlers,
} from './client';
import { entitiesOfDevice, partsUp, watchedEntities, type Hass } from './hass';
import type {
  HistoryPayload,
  LivePayload,
  PastMapPayload,
  PhotosPayload,
  RecordPayload,
} from './types';

export type Loadable<T> =
  | { status: 'loading' }
  | {
      status: 'ready';
      data: T;
      /**
       * Set if a request for more than `data` holds, such as a larger history
       * limit, was rejected with this code. `data` is the smaller answer.
       */
      moreError?: string;
      /**
       * Set by `useRecord` when the record is the one read for a push of the history,
       * not the first read that opening it caused.
       */
      viaPush?: true;
    }
  | { status: 'error'; code: string };

const LOADING = { status: 'loading' } as const;

interface Signals {
  /** Times the connection came back. */
  reconnects: number;
  /** Times a part of the integration came up, as far as `hass` tells. */
  arrivals: number;
}

/** What the data is about in Home Assistant: a vacuum by its entity, or a device. */
export type Target = string | { device: string };

/** Counts what may call for asking again. No timers: only events and `hass`. */
function useSignals(hass: Hass, target: Target): Signals {
  const { connection } = hass;
  const byDevice = typeof target !== 'string';
  const id = byDevice ? target.device : target;
  const [reconnects, setReconnects] = useState(0);
  useEffect(() => {
    const ready = () => setReconnects((count) => count + 1);
    connection.addEventListener('ready', ready);
    return () => connection.removeEventListener('ready', ready);
  }, [connection]);
  const watched = useMemo(
    () => (byDevice ? entitiesOfDevice : watchedEntities)(hass.entities, id),
    [hass.entities, byDevice, id],
  );
  const parts = partsUp(hass, watched);
  const seen = useRef({ parts, arrivals: 0 });
  if (parts.some((part) => !seen.current.parts.includes(part))) {
    seen.current.arrivals += 1;
  }
  seen.current.parts = parts;
  return { reconnects, arrivals: seen.current.arrivals };
}

interface Request<T> {
  /** The websocket command, for the log. */
  command: string;
  /** What the data is about. */
  subject: string;
  /** How much of it. */
  detail: number;
  /**
   * A subscription. A lost connection rejects one that is still on its way, and
   * says nothing to a confirmed one.
   */
  standing: boolean;
  /**
   * Whether it is asked for now; it is, if left out. Without it nothing is asked or
   * subscribed, and what was answered before stays.
   */
  wanted?: boolean;
  /** Times it was asked for again. */
  retries?: number;
  /** Who does that, for the log; the user if left out. */
  retryCause?: string;
  start(handlers: Handlers<T>): () => void;
}

type Answer<T> = Exclude<Loadable<T>, { status: 'loading' }>;

/** An answer, what it answers and the signals as they were when it was asked. */
interface Held<T> extends Signals {
  connection: object;
  subject: string;
  detail: number;
  attempt: number;
  retries: number;
  value: Answer<T>;
  /** The detail that the data of a ready value was asked with. */
  dataDetail: number;
}

/** The code of the rejection an answer reports, if it reports one. */
function rejection<T>(value: Answer<T>): string | undefined {
  return value.status === 'error' ? value.code : value.moreError;
}

/**
 * Runs a request while the component lives and starts it anew when the
 * connection, the subject or the detail changes, and when the user asks again
 * (`retries` grows). It also asks again by itself:
 *
 * - a subscription, each time the connection returned, answered or not: a lost
 *   connection says nothing to a confirmed one (one still on its way it
 *   rejects), and neither is sent again;
 * - a rejected request, once per answer, if the connection returned or a part of
 *   the integration came up since it was sent.
 *
 * Data and errors of the same subject stay until the new answer. While another
 * detail, or the user's new request, is on its way, an error and `moreError` are
 * left out. A rejected request for a larger detail keeps the data of the smaller
 * one and reports the code as `moreError`.
 */
export function useLoadable<T>(hass: Hass, target: Target, request: Request<T>): Loadable<T> {
  const { connection } = hass;
  const { command, subject, detail, standing, wanted = true, retries = 0 } = request;
  const { retryCause = 'the user asked' } = request;
  const signals = useSignals(hass, target);
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<Held<T> | null>(null);
  // The signals as they were when the latest request was sent.
  const sent = useRef({ ...signals, retries });
  useEffect(() => {
    if (!wanted) {
      return undefined;
    }
    if (retries > sent.current.retries) {
      console.debug('roborock-dashboard-card: asking again for %s: %s', command, retryCause);
    }
    sent.current = { ...signals, retries };
    const asked = { ...signals, connection, subject, detail, attempt, retries };
    return request.start({
      data: (data) => setHeld({ ...asked, value: { status: 'ready', data }, dataDetail: detail }),
      error: (code) =>
        setHeld((old) => {
          if (
            old?.connection === connection &&
            old.subject === subject &&
            old.value.status === 'ready' &&
            old.dataDetail < detail
          ) {
            console.debug(
              'roborock-dashboard-card: keeping the shorter list, a longer one failed: %s',
              code,
            );
            const value = { status: 'ready' as const, data: old.value.data, moreError: code };
            return { ...asked, value, dataDetail: old.dataDetail };
          }
          return { ...asked, value: { status: 'error', code }, dataDetail: detail };
        }),
    });
  }, [connection, subject, detail, attempt, retries, wanted]);

  const same = held !== null && held.connection === connection && held.subject === subject;
  const answered = same && held.detail === detail;
  // Whether it also answers what the user asked for last.
  const upToDate = answered && held.retries === retries;
  // The rejected answer to the latest request; null while one is on its way.
  const failure =
    upToDate && held.attempt === attempt && rejection(held.value) !== undefined ? held : null;
  useEffect(() => {
    if (!wanted) {
      return;
    }
    // Counted from the latest request, which a failure answers.
    const returned = (standing || failure !== null) && signals.reconnects > sent.current.reconnects;
    const cause = returned
      ? 'the connection returned'
      : failure !== null && signals.arrivals > sent.current.arrivals
        ? 'the integration came up'
        : null;
    if (cause) {
      console.debug('roborock-dashboard-card: asking again for %s: %s', command, cause);
      setAttempt((count) => count + 1);
    }
  }, [signals.reconnects, signals.arrivals, failure, wanted]);

  if (!same) {
    return LOADING;
  }
  if (upToDate) {
    return held.value;
  }
  if (held.value.status !== 'ready') {
    return LOADING;
  }
  // What failed before says nothing about the request on its way.
  return held.value.moreError === undefined
    ? held.value
    : { status: 'ready', data: held.value.data };
}

export function useLive(hass: Hass, entityId: string): Loadable<LivePayload> {
  const { connection } = hass;
  return useLoadable(hass, entityId, {
    command: SUBSCRIBE_LIVE,
    subject: entityId,
    detail: 0,
    standing: true,
    start: (handlers) => subscribeLive(connection, entityId, handlers),
  });
}

/**
 * The newest `limit` cleans. The old list stays while a new limit loads, and,
 * with `moreError`, if a larger one is rejected. A higher `retries` asks again.
 */
export function useHistory(
  hass: Hass,
  entityId: string,
  limit: number,
  retries = 0,
): Loadable<HistoryPayload> {
  const { connection } = hass;
  return useLoadable(hass, entityId, {
    command: SUBSCRIBE_HISTORY,
    subject: entityId,
    detail: limit,
    retries,
    standing: true,
    start: (handlers) => subscribeHistory(connection, entityId, limit, handlers),
  });
}

/**
 * The saved obstacle photos, subscribed while the component that asks lives, so
 * the links are fresh each time. A higher `retries` subscribes anew, as when a
 * link no longer works.
 */
export function usePhotos(hass: Hass, entityId: string, retries = 0): Loadable<PhotosPayload> {
  const { connection } = hass;
  return useLoadable(hass, entityId, {
    command: SUBSCRIBE_PHOTOS,
    subject: entityId,
    detail: 0,
    retries,
    retryCause: 'the panel asked',
    standing: true,
    start: (handlers) => subscribePhotos(connection, entityId, handlers),
  });
}

/**
 * The record as read for the latest history push that lists it; null until such
 * a read answered, so what is shown meanwhile stays. The push that was there at
 * the start asks nothing: the first read covers it. A push without the record
 * asks nothing either. These reads happen by themselves, so they never let the
 * integration ask the robot. A failed read is not repeated; the next push that
 * lists the record asks again.
 */
function useListedAgain(
  hass: Hass,
  entityId: string,
  recordId: number,
  pushed: HistoryPayload | undefined,
): RecordPayload | null {
  const { connection } = hass;
  const subject = `${entityId} ${recordId}`;
  const latest = useRef(hass);
  latest.current = hass;
  // The latest push, and how many since the start have listed the record.
  const seen = useRef({ connection, subject, pushed, listed: 0 });
  if (seen.current.connection !== connection || seen.current.subject !== subject) {
    seen.current = { connection, subject, pushed, listed: 0 };
  } else if (seen.current.pushed !== pushed) {
    seen.current.pushed = pushed;
    if (
      [pushed?.records, pushed?.patrols?.records].some((list) =>
        list?.some((record) => record.record_id === recordId),
      )
    ) {
      seen.current.listed += 1;
    }
  }
  const { listed } = seen.current;
  const [answer, setAnswer] = useState<{
    connection: object;
    subject: string;
    data: RecordPayload;
  } | null>(null);
  useEffect(() => {
    if (listed === 0) {
      return undefined;
    }
    console.debug(
      'roborock-dashboard-card: asking again for %s: %s',
      RECORD,
      'the history lists it anew',
    );
    const handlers = {
      data: (data: RecordPayload) => setAnswer({ connection, subject, data }),
      error: (code: string) =>
        console.debug(
          'roborock-dashboard-card: keeping what is shown of the record, reading it again failed: %s',
          code,
        ),
    };
    return requestRecord(latest.current, entityId, recordId, handlers, false);
  }, [connection, subject, listed]);
  return answer?.connection === connection && answer.subject === subject ? answer.data : null;
}

/**
 * One record. A stored one can change, as when the integration reads it once
 * more after the dock work or its timeline arrives, so it is read anew with
 * every history push that lists it (`pushed`: the latest one). Otherwise only a
 * failed first read is repeated. The integration may ask the robot only for the
 * first read, and only with `ask`: the user caused it by opening the record. A
 * repetition of it may ask the robot only while the integration has not answered
 * any of them (`AWAY`) and no record is shown. Without `ask`, which must not
 * change while the record is read, no read ever does.
 */
export function useRecord(
  hass: Hass,
  entityId: string,
  recordId: number,
  pushed?: HistoryPayload,
  ask = true,
): Loadable<RecordPayload> {
  const latest = useRef(hass);
  latest.current = hass;
  // A record is its own subject: another one must not show in its place.
  const subject = `${entityId} ${recordId}`;
  const { connection } = hass;
  // Whether the integration has refused a first read of this record.
  const opened = useRef({ connection, subject, refused: false });
  if (opened.current.connection !== connection || opened.current.subject !== subject) {
    opened.current = { connection, subject, refused: false };
  }
  // Whether a read for a push shows the record.
  const shown = useRef(false);
  const first = useLoadable<RecordPayload>(hass, entityId, {
    command: RECORD,
    subject,
    detail: 0,
    standing: false,
    start: (handlers) => {
      const read = opened.current;
      const error = (code: string) => {
        read.refused ||= !AWAY.includes(code);
        handlers.error(code);
      };
      // `start` runs in the effect of a render: `shown` holds that render's value.
      const fetch = ask && !read.refused && !shown.current;
      return requestRecord(
        latest.current,
        entityId,
        recordId,
        { data: handlers.data, error },
        fetch,
      );
    },
  });
  const again = useListedAgain(hass, entityId, recordId, pushed);
  shown.current = again !== null;
  return again ? { status: 'ready', data: again, viaPush: true } : first;
}

/** Why History shows a line in place of the kept map. */
export type PastMapFallback =
  /** The record says pending and nobody asked. */
  | 'not_asked'
  | 'busy'
  | 'refused'
  /** An answer `pending`. */
  | 'later'
  /** The kept picture did not load (panels/history/past-map.tsx). */
  | 'picture'
  | 'unavailable'
  | 'saving_off'
  | 'missing';

/** What the map of a past clean is, as far as the card knows. */
export type PastMapView =
  | { kind: 'ready'; map: Extract<PastMapPayload, { status: 'ready' }> }
  /** `record_map` of the opening is on its way. */
  | { kind: 'loading' }
  | { kind: 'fallback'; reason: PastMapFallback };

/** What `usePastMap` gives. */
export interface PastMapAsked {
  view: PastMapView;
  /** A tap's `record_map` is on its way; the view stays what it was. */
  asking: boolean;
  /** A tap on the button: sends `record_map`, unless one is on its way. */
  load(): void;
}

const fallback = (reason: PastMapFallback): PastMapView => ({ kind: 'fallback', reason });

/** The fallback for a map the integration says it has none of. */
const withoutMap = (past: Extract<PastMapPayload, { status: 'unavailable' }>): PastMapView =>
  fallback(past.reason === 'saving off' ? 'saving_off' : 'unavailable');

/** What a payload of the map says, for a record or an answer; a status not known is no map. */
function fromPayload(past: PastMapPayload | undefined): PastMapView {
  switch (past?.status) {
    case 'ready':
      return { kind: 'ready', map: past };
    case 'pending':
      return fallback('later');
    case 'unavailable':
      return withoutMap(past);
    default:
      return fallback('missing');
  }
}

/** What an answer of `record_map` means. */
function answered(result: PastMapPayload | { code: string }): PastMapView {
  return 'code' in result ? fallback(result.code === 'busy' ? 'busy' : 'refused') : fromPayload(result);
}

/** Whether an answer says that there is no map, which a later read of the record may take back. */
const saysNone = (view: PastMapView): boolean =>
  view.kind === 'fallback' && ['unavailable', 'saving_off', 'missing'].includes(view.reason);

/** What the hook knows of one record, which it keeps for as long as the caller lives. */
interface Known {
  /** Whether the first read of the record that was seen said `pending`. */
  firstPending: boolean;
  /** Whether it was asked for, by the opening or by a tap: the opening asks once. */
  asked: boolean;
  /** What sent the request that is on its way. */
  flight: 'opening' | 'tap' | null;
  answer?: PastMapPayload | { code: string };
  /** The latest `past` seen, and the one that was seen when the answer came. */
  past?: PastMapPayload;
  answeredAt?: PastMapPayload;
}

/**
 * The map of a clean that was read, as `past` (its `past_map`): what the record
 * holds is what is shown, and a record read later with a ready map always wins,
 * but for a link that did not load (`failedPictures`): then an answer with one that
 * did not fail is shown, or one to a tap that says there is no map. With `ask`, which the user's opening of the clean allows, the
 * integration is asked for the map with `record_map` only if the record as first
 * seen said `pending`, and once for each connection, vacuum and record for as long
 * as the caller lives: not when a later read of the record turns to pending, not
 * again after a refusal or an answer without a map, nor after the record is read
 * again for a push of the history. A tap (`load`) sends one more, and takes the
 * link it brings out of `failedPictures`, so that the picture is asked for again.
 * What is known is kept by record for as long as the caller lives, so a record shown
 * again neither asks anew nor loses its answer; another caller starts afresh. Nothing is retried; an answer that there is no map ends when a
 * later read of the record says `pending`.
 */
export function usePastMap(
  hass: Hass,
  entityId: string,
  recordId: number,
  past: PastMapPayload | undefined,
  ask: boolean,
  failedPictures: Set<string>,
): PastMapAsked {
  const { connection } = hass;
  const subject = `${entityId} ${recordId}`;
  const latest = useRef(hass);
  latest.current = hass;
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const [, changed] = useState(0);
  // By record, for one connection: a new connection starts over.
  const memory = useRef<{ connection: object; known: Map<string, Known> }>({
    connection,
    known: new Map(),
  });
  if (memory.current.connection !== connection) {
    memory.current = { connection, known: new Map() };
  }
  const { known } = memory.current;
  let mine = known.get(subject);
  if (!mine) {
    mine = { firstPending: past?.status === 'pending', asked: false, flight: null };
    known.set(subject, mine);
  }
  mine.past = past;
  if (mine.answer && past?.status === 'pending' && mine.answeredAt !== past && saysNone(answered(mine.answer))) {
    mine.answer = undefined;
  }

  const send = (by: 'opening' | 'tap') => {
    const asked = memory.current;
    const here = asked.known.get(subject);
    if (!here || here.flight || (by === 'opening' && here.asked)) {
      return;
    }
    here.asked = true;
    here.flight = by;
    console.debug(`roborock-dashboard-card: asking for the map of a past clean${by === 'tap' ? ' on a tap' : ''}`);
    changed((count) => count + 1);
    void requestRecordMap(latest.current, entityId, recordId).then((result) => {
      here.flight = null;
      if (mounted.current) {
        console.debug(
          'roborock-dashboard-card: the map of a past clean: %s',
          'code' in result ? result.code : result.status,
        );
        here.answer = result;
        here.answeredAt = here.past;
        // The same link may come again: its picture is asked for once more.
        if (by === 'tap' && memory.current === asked && 'status' in result && result.status === 'ready') {
          failedPictures.delete(result.url);
        }
        changed((count) => count + 1);
      }
    });
  };
  const opening = ask && mine.firstPending && past?.status === 'pending';
  useEffect(() => {
    if (opening) {
      send('opening');
    }
  }, [connection, subject, opening]);

  const { answer } = mine;
  let view: PastMapView;
  if (
    past?.status === 'ready' &&
    failedPictures.has(past.url) &&
    answer && 'status' in answer && answer.status === 'ready' && !failedPictures.has(answer.url)
  ) {
    view = { kind: 'ready', map: answer };
  } else if (
    // A tap after a picture that did not load, answered that there is no map.
    past?.status === 'ready' &&
    failedPictures.has(past.url) &&
    mine.answeredAt?.status === 'ready' &&
    answer && saysNone(answered(answer))
  ) {
    view = answered(answer);
  } else if (past?.status !== 'pending') {
    view = fromPayload(past);
  } else if (answer) {
    view = answered(answer);
  } else {
    view = mine.flight === 'opening' || (ask && mine.firstPending && !mine.asked) ? { kind: 'loading' } : fallback('not_asked');
  }
  // Said when it changes.
  const logged = useRef<string | null>(null);
  const reason = view.kind === 'fallback' ? view.reason : null;
  useEffect(() => {
    if (reason !== logged.current) {
      logged.current = reason;
      if (reason !== null) {
        console.debug(
          'roborock-dashboard-card: the kept map of a past clean or patrol is not shown: %s',
          reason === 'later' ? 'pending' : reason,
        );
      }
    }
  }, [reason]);
  return { view, asking: mine.flight === 'tap', load: () => send('tap') };
}
