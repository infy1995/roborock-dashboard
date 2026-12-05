// The clean in progress: where the robot is, the numbers in a sentence and the steps.
import { useMemo } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { isArea, roomName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { capitalize, DASH, formatArea, formatDuration } from '../../format/values';
import { Timeline } from '../../ui/timeline';

/** The small steps of the current room shown without asking. */
const RECENT_STEPS = 4;

export function CurrentClean({ data, t, language, live }: PanelProps & { live: LivePayload }) {
  const state = capitalize(data.stateText ?? DASH);
  const groups = useMemo(() => groupSteps(live.events), [live.events]);
  const rooms = withAreaNames(live.rooms, live.events, live.room_id, t);
  // In a zone clean the Roborock app heads with the kind of clean, not the area.
  const inArea = live.room_id !== null && isArea(live.room_id, live.rooms);
  const headline = inArea ? t('now.zone_cleaning') : roomName(live.room_id, rooms, t);
  return (
    <>
      <h2>{headline ?? state}</h2>
      <p class="summary">
        {t(live.begin === null ? 'now.summary_without_start' : 'now.summary', {
          state,
          area: formatArea(live.area_m2, language),
          duration: formatDuration(live.duration_s, t),
          time: formatTime(live.begin),
        })}
      </p>
      {!live.supports_live ? (
        <p class="secondary">{t('now.no_live_timeline')}</p>
      ) : groups.length === 0 ? (
        <p class="secondary">{t('now.no_steps')}</p>
      ) : (
        <Timeline
          groups={groups}
          rooms={rooms}
          t={t}
          currentRoom={live.room_id}
          recent={RECENT_STEPS}
        />
      )}
    </>
  );
}
