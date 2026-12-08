// The clean in progress: where the robot is, the numbers in a sentence and the steps.
import type { ComponentChildren } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { isArea, roomName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { capitalize, DASH, formatArea, formatDuration } from '../../format/values';
import { MapPicture, type OverlayPlace } from '../../ui/map-picture';
import { scrollRegion } from '../../ui/region';
import { useStickToEnd } from '../../ui/stick';
import { Timeline } from '../../ui/timeline';

/** The small steps of the current room shown without asking. */
const RECENT_STEPS = 4;

/** The summary line. Without both numbers, as at the start of a clean, it names none. */
function summaryText({ t, language, live }: PanelProps & { live: LivePayload }, state: string) {
  const time = formatTime(live.begin);
  if (live.area_m2 === null && live.duration_s === null) {
    return live.begin === null ? state : t('now.summary_without_numbers', { state, time });
  }
  return t(live.begin === null ? 'now.summary_without_start' : 'now.summary', {
    state,
    area: formatArea(live.area_m2, language),
    duration: formatDuration(live.duration_s, t),
    time,
  });
}

export function CurrentClean(
  props: PanelProps & {
    live: LivePayload;
    /** Drawn over the map: its obstacles. */
    overlay?: (place: OverlayPlace) => ComponentChildren;
    /** The map that was shown left the page as the card cannot be seen. */
    onHidden?: () => void;
  },
) {
  const { data, t, live } = props;
  const state = capitalize(data.stateText ?? DASH);
  const groups = useMemo(() => groupSteps(live.events), [live.events]);
  const rooms = withAreaNames(live.rooms, live.events, t);
  // In a zone clean the Roborock app heads with the kind of clean, not the area.
  const inArea = live.room_id !== null && isArea(live.room_id, live.rooms);
  const headline = inArea ? t('now.zone_cleaning') : roomName(live.room_id, rooms, t);
  const title = headline ?? state;
  const summary = summaryText(props, state);
  const picture = data.mapPicture(live.map_entity);
  // Where the steps scroll on their own they stay at the newest one. By their
  // content, as every message of the integration brings a new array.
  const column = useRef<HTMLDivElement>(null);
  const key = useMemo(() => JSON.stringify([props.fixed, live.events]), [props.fixed, live.events]);
  useStickToEnd(column, key);
  const steps = !live.supports_live ? (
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
  );
  return (
    <>
      <h2>{title}</h2>
      {summary !== title && <p class="summary">{summary}</p>}
      {/* The map beside the steps in a wide card, above them in a narrow one.
          The same tree with and without a map and in every form, so the steps
          keep their state; the stylesheet places it. */}
      <div class="now-columns">
        <MapPicture
          picture={picture}
          failed={data.failedPictures}
          shape={data.mapShape}
          entity={live.map_entity ?? ''}
          zoom={data.mapZoom}
          fixed={!!props.fixed}
          overlay={props.overlay}
          onHidden={props.onHidden}
          t={t}
        />
        <div class="steps" ref={column} {...scrollRegion(props.fixed, t('region.steps'))}>
          {steps}
        </div>
      </div>
    </>
  );
}
