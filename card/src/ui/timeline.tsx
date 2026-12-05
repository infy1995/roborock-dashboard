// The steps of a clean as a vertical time line that runs down in time: the oldest
// on top, each big step with the small ones under it.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { TimelineEvent } from '../data/types';
import { formatTime } from '../format/dates';
import { eventLabel, roomName, stepDetail } from '../format/labels';
import { isWarning, type StepGroup } from '../format/steps';
import type { Translate } from '../i18n';

interface TimelineProps {
  /** Oldest first, as `groupSteps` returns them. */
  groups: StepGroup[];
  rooms: Record<string, string>;
  t: Translate;
  /** The room being cleaned: its latest start is marked. */
  currentRoom?: number | null;
  /** Show only the newest group with this many small steps, until asked for all. */
  recent?: number;
}

function Step({
  event,
  kind,
  current,
  rooms,
  t,
}: {
  event: TimelineEvent;
  kind: 'big' | 'small';
  current: boolean;
  rooms: Record<string, string>;
  t: Translate;
}) {
  const detail = stepDetail(event, t);
  const classes = ['step', kind, isWarning(event) && 'warning', current && 'current'];
  return (
    <div class={classes.filter(Boolean).join(' ')} aria-current={current ? 'step' : undefined}>
      <time dateTime={new Date(event.time * 1000).toISOString()}>{formatTime(event.time)}</time>
      <span class="marker" aria-hidden="true" />
      <span class="text">
        <span class="step-label">
          {current
            ? t('now.room_in_progress', { room: roomName(event.values['2'], rooms, t)! })
            : eventLabel(event, rooms, t)}
        </span>
        {detail && <span class="step-detail">{detail}</span>}
      </span>
    </div>
  );
}

// `currentRoom` defaults to null, which no room number of an event equals.
export function Timeline({ groups, rooms, t, currentRoom = null, recent }: TimelineProps) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  // "Show earlier" removes itself; the focus goes on to the topmost of what it
  // revealed: the oldest group, or the oldest small step of the only group.
  useLayoutEffect(() => {
    if (all) {
      const items = list.current!.children;
      const target = (
        items.length > 1 ? items[0] : items[0].querySelector(':scope > ol > li')
      ) as HTMLElement;
      target.tabIndex = -1;
      target.focus();
    }
  }, [all]);
  const current = groups
    .map((group) => group.head)
    .filter((head) => head?.type === 'segment_clean_start' && head.values['2'] === currentRoom)
    .at(-1);

  const limit = all ? undefined : recent;
  const hidden =
    limit !== undefined && (groups.length > 1 || (groups.at(-1)?.steps.length ?? 0) > limit);
  // Groups and steps are keyed by their position from the oldest, which stays.
  const shown = groups
    .map((group, index) => ({ ...group, index }))
    .slice(limit === undefined ? 0 : -1);

  return (
    <>
      {hidden && (
        <button type="button" class="action earlier" onClick={() => setAll(true)}>
          {t('now.show_earlier')}
        </button>
      )}
      <ol class="timeline" ref={list}>
        {shown.map(({ head, steps, index }) => {
          const small = steps
            .map((event, position) => ({ event, position }))
            .slice(limit === undefined ? 0 : Math.max(steps.length - limit, 0));
          return (
            <li key={index}>
              {head && (
                <Step event={head} kind="big" current={head === current} rooms={rooms} t={t} />
              )}
              {small.length > 0 && (
                <ol>
                  {small.map(({ event, position }) => (
                    <li key={position}>
                      <Step event={event} kind="small" current={false} rooms={rooms} t={t} />
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
