// The figures of the cleans as the integration works them out (docs/websocket.md).
import { useRef } from 'preact/hooks';
import { SUBSCRIBE_STATISTICS, subscribeStatistics } from './client';
import type { Hass } from './hass';
import { useLoadable, type Loadable } from './hooks';
import { wallTime } from './schedules';
import type { StatisticsPayload } from './types';

/**
 * How long after midnight the day counts as new here: Home Assistant's clock may be
 * a little behind, and would still answer with the day before.
 */
const CLOCK_SLACK_MS = 60_000;

/** The least time between two requests while the answer is of the day before. */
const BEHIND_MS = 5 * 60_000;

/**
 * Counts the days in Home Assistant's zone, by which figures are asked for anew: a day that
 * began here, and an answer still of the day before (the clock here is ahead), for which it is
 * at a later render, not sooner than `BEHIND_MS` after the last request.
 */
export function useDayTurns(hass: Hass): {
  turned: number;
  /** Why it counted last, for the log. */
  cause: string;
  /** To be called as the figures are asked for. */
  asked(): void;
  /** The day of what is shown; null for nothing. */
  told(today: string | null): void;
} {
  const now = new Date(Date.now() - CLOCK_SLACK_MS);
  const home = wallTime(hass.config.time_zone ?? null, now)?.date;
  // The browser's day where the zone is not known or not a zone.
  const day = home ?? now.toDateString();
  const days = useRef({ day, turned: 0, cause: '' });
  // When it was asked last, and the day of what is shown.
  const asked = useRef(0);
  const told = useRef<string | null>(null);
  const turn = (cause: string) => {
    days.current = { day, turned: days.current.turned + 1, cause };
  };
  if (days.current.day !== day) {
    turn('the day changed');
  } else if (
    home !== undefined &&
    told.current !== null &&
    told.current < home &&
    Date.now() - asked.current >= BEHIND_MS
  ) {
    turn('the answer was of the day before');
  }
  return {
    turned: days.current.turned,
    cause: days.current.cause,
    asked: () => (asked.current = Date.now()),
    told: (today) => (told.current = today),
  };
}

/**
 * The figures of the cleans, subscribed while `wanted` (they are on screen); what
 * came before stays without it. The integration sends them when a clean changes them
 * and not when the day turns, so they are subscribed anew at the first render of
 * another day (`useDayTurns`), the old ones staying until the answer.
 */
export function useStatistics(
  hass: Hass,
  entityId: string,
  wanted: boolean,
): Loadable<StatisticsPayload> {
  const { connection } = hass;
  const days = useDayTurns(hass);
  const figures = useLoadable<StatisticsPayload>(hass, entityId, {
    command: SUBSCRIBE_STATISTICS,
    subject: entityId,
    detail: 0,
    retries: days.turned,
    retryCause: days.cause,
    standing: true,
    wanted,
    start: (handlers) => {
      days.asked();
      return subscribeStatistics(connection, entityId, handlers);
    },
  });
  days.told(figures.status === 'ready' ? figures.data.today : null);
  return figures;
}
