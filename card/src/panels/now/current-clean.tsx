// The steps of the clean in progress, all of them, in Szczegóły: the one block of
// "Now" that follows the newest step.
import { useMemo, useRef } from 'preact/hooks';
import type { LivePayload } from '../../data/types';
import type { Translate } from '../../i18n';
import { formatTime } from '../../format/dates';
import { withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { Section } from '../../ui/section';
import { type StickMemory, useStickToEnd } from '../../ui/stick';
import { Timeline } from '../../ui/timeline';

/**
 * What changes the steps of the clean: every message of the integration brings
 * a new array, so by their content. A box that follows them stays at the newest.
 */
export const stepsKey = (fixed: boolean | undefined, live: LivePayload) =>
  JSON.stringify([fixed, live.events]);

/** "Timeline": every step of the clean in progress; where it scrolls on its own it stays at the newest. */
export function CleanSteps({
  live,
  t,
  fixed,
  atEnd,
}: {
  live: LivePayload;
  t: Translate;
  fixed?: boolean;
  /** Shared with Szczegóły, which scrolls instead where it does not fit. */
  atEnd: StickMemory;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupSteps(live.events), [live.events]);
  const rooms = withAreaNames(live.rooms, live.events, t);
  const key = useMemo(() => stepsKey(fixed, live), [fixed, live.events]);
  useStickToEnd(listRef, key, true, atEnd);
  const listed = live.supports_live && groups.length > 0;
  return (
    <Section
      class="steps part-steps"
      icon="timeline"
      title={t('details.timeline')}
      note={live.begin === null ? undefined : t('now.timeline_note', { time: formatTime(live.begin) })}
    >
      {/* Its title and note stay in place; only the list scrolls, a region of its own.
          A notice instead of steps is no list: it needs no floor and does not
          scroll. One box for both, which the steps follow. */}
      <div
        class={listed ? 'steps-list' : 'steps-empty'}
        ref={listRef}
        data-scroll-name={listed ? t('details.timeline') : undefined}
      >
        {!live.supports_live ? (
          <p class="secondary">{t('now.no_live_timeline')}</p>
        ) : groups.length === 0 ? (
          <p class="secondary">{t('now.no_steps')}</p>
        ) : (
          <Timeline groups={groups} rooms={rooms} t={t} currentRoom={live.room_id} />
        )}
      </div>
    </Section>
  );
}
