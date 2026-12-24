// What the vacuum starts by itself: the requests that have the integration read it. The schedules
// come with the live payload (`schedules`), not with the answer.
import { useEffect, useRef, useState } from 'preact/hooks';
import { failed } from './client';
import type { ControlRejected } from './controls';
import type { Hass } from './hass';
import type { ScheduleReadCode, SchedulesPayload, ScheduleStatus } from './types';

export const SCHEDULES = 'roborock_dashboard/schedules';

/** The part of the card that shows them: the integration reads them less often for Now. */
export type SchedulePanel = 'schedule' | 'now';

/** Asks for the reads (read-only). Resolves to the answer, given before the reads, or to why there was none. */
function requestSchedules(
  hass: Hass,
  entityId: string,
  panel: SchedulePanel,
): Promise<{ code: ScheduleReadCode } | ControlRejected> {
  return hass.callWS<{ code: ScheduleReadCode }>({ type: SCHEDULES, entity_id: entityId, panel }).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(SCHEDULES, error) }),
  );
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
): ScheduleReads {
  const latest = useRef(hass);
  latest.current = hass;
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
    requestSchedules(latest.current, entityId, panel).then(({ code }) => {
      console.debug('roborock-dashboard-card: schedules for %s: asked, %s', panel, code);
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

/** A time on the clock of a zone. */
export interface WallTime {
  /** `2026-12-25`. */
  date: string;
  /** `17:30`. */
  time: string;
  /** 0 is Sunday. */
  weekday: number;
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
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
}
