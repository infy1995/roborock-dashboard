// The clean in progress: where the robot is, the numbers in a sentence and the
// steps. "Now" places them in its columns with the map and the tiles.
import { useMemo, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { LivePayload } from '../../data/types';
import type { Translate } from '../../i18n';
import { formatTime } from '../../format/dates';
import { isArea, roomName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { capitalize, DASH, formatArea, formatDuration } from '../../format/values';
import { Section } from '../../ui/section';
import { type StickMemory, useStickToEnd } from '../../ui/stick';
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

/** The heading of the clean in progress: the room, or the state, and the summary. */
export function CleanHeading(props: PanelProps & { live: LivePayload }) {
  const { data, t, live } = props;
  const state = capitalize(data.stateText ?? DASH);
  const rooms = withAreaNames(live.rooms, live.events, t);
  // In a zone clean the Roborock app heads with the kind of clean, not the area.
  const inArea = live.room_id !== null && isArea(live.room_id, live.rooms);
  const headline = inArea ? t('now.zone_cleaning') : roomName(live.room_id, rooms, t);
  const title = headline ?? state;
  const summary = summaryText(props, state);
  return (
    <>
      <h2>{title}</h2>
      {summary !== title && <p class="summary">{summary}</p>}
    </>
  );
}

/**
 * What changes the steps of the clean: every message of the integration brings
 * a new array, so by their content. A box that follows them stays at the newest.
 */
export const stepsKey = (fixed: boolean | undefined, live: LivePayload) =>
  JSON.stringify([fixed, live.events]);

/** The steps of the clean in progress; where they scroll on their own they stay at the newest. */
export function CleanSteps({
  live,
  t,
  fixed,
  atEnd,
}: {
  live: LivePayload;
  t: Translate;
  fixed?: boolean;
  /** Shared with the columns, which scroll instead in two columns. */
  atEnd: StickMemory;
}) {
  const groups = useMemo(() => groupSteps(live.events), [live.events]);
  const rooms = withAreaNames(live.rooms, live.events, t);
  const column = useRef<HTMLElement>(null);
  const key = useMemo(() => stepsKey(fixed, live), [fixed, live.events]);
  useStickToEnd(column, key, true, atEnd);
  return (
    <Section class="steps" sectionRef={column} data-scroll-name={t('region.steps')}>
      {!live.supports_live ? (
        <p class="secondary">{t('now.no_live_timeline')}</p>
      ) : groups.length === 0 ? (
        <p class="secondary">{t('now.no_steps')}</p>
      ) : (
        <Timeline groups={groups} rooms={rooms} t={t} currentRoom={live.room_id} recent={RECENT_STEPS} />
      )}
    </Section>
  );
}
