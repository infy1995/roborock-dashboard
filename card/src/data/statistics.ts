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

/** The day in Home Assistant's zone; in the browser's where that is not known or not a zone. */
function dayAt(zone: string | undefined): string {
  const now = new Date(Date.now() - CLOCK_SLACK_MS);
  return wallTime(zone ?? null, now)?.date ?? now.toDateString();
}

/**
 * The figures of the cleans, subscribed while `wanted` (they are on screen); what
 * came before stays without it. The integration sends them when a clean changes them
 * and not when the day turns, so they are subscribed anew at the first render of
 * another day in Home Assistant's zone, the old ones staying until the answer.
 */
export function useStatistics(
  hass: Hass,
  entityId: string,
  wanted: boolean,
): Loadable<StatisticsPayload> {
  const { connection } = hass;
  const day = dayAt(hass.config.time_zone);
  const days = useRef({ day, turned: 0 });
  if (days.current.day !== day) {
    days.current = { day, turned: days.current.turned + 1 };
  }
  return useLoadable(hass, entityId, {
    command: SUBSCRIBE_STATISTICS,
    subject: entityId,
    detail: 0,
    retries: days.current.turned,
    retryCause: 'the day changed',
    standing: true,
    wanted,
    start: (handlers) => subscribeStatistics(connection, entityId, handlers),
  });
}
