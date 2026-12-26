// The steps of a clean as a vertical time line that runs down in time: the oldest
// on top, each big step with the small ones under it.
import type { ComponentChildren, Ref } from 'preact';
import { useState } from 'preact/hooks';
import type { TimelineEvent } from '../data/types';
import { formatTime } from '../format/dates';
import { eventLabel, roomName, startDetail, stepDetail } from '../format/labels';
import { type NamedSettings, startSettings } from '../format/starts';
import { isWarning, stepIcon, type StepGroup } from '../format/steps';
import type { Translate } from '../i18n';
import { Icon } from './icon';
import type { IconName } from './icons';
import { Section } from './section';

interface TimelineProps {
  /** Oldest first, as `groupSteps` returns them. */
  groups: StepGroup[];
  rooms: Record<string, string>;
  t: Translate;
  /** The room being cleaned: its latest start is marked. */
  currentRoom?: number | null;
  /**
   * Show only the newest group with this many small steps. A button above the
   * list shows all of them and folds them again.
   */
  recent?: number;
  /** Suction 5 of a step is the vacuum's gentlest suction, not off (`gentleSuction`). */
  gentle?: boolean;
}

/** How a node is tinted: a room start, a finish and a problem have a colour each. */
function nodeKind(icon: IconName): 'start' | 'finish' | 'warning' | 'other' {
  switch (icon) {
    case 'start':
    case 'finish':
    case 'warning':
      return icon;
    case 'lowBattery':
      return 'warning';
    default:
      return 'other';
  }
}

function Step({
  event,
  kind,
  current,
  rooms,
  t,
  gentle,
  said,
}: {
  event: TimelineEvent;
  kind: 'big' | 'small';
  current: boolean;
  rooms: Record<string, string>;
  t: Translate;
  gentle: boolean;
  /** What a start says of its settings; undefined for any other step. */
  said?: NamedSettings | 'unknown' | null;
}) {
  const detail = said === undefined ? stepDetail(event, t, gentle) : startDetail(said, t, gentle);
  const icon = stepIcon(event);
  const classes = ['step', kind, isWarning(event) && 'warning', current && 'current'];
  return (
    <div class={classes.filter(Boolean).join(' ')} aria-current={current ? 'step' : undefined}>
      <time dateTime={new Date(event.time * 1000).toISOString()}>{formatTime(event.time)}</time>
      <span class="marker" aria-hidden="true">
        <span class={`node ${nodeKind(icon)}`}>
          <Icon name={icon} size={16} />
        </span>
      </span>
      <span class="text">
        <span class="step-label">
          {current
            ? t('now.room_in_progress', { room: roomName(event.values['2'], rooms, t)! })
            : eventLabel(event, rooms, t, gentle)}
        </span>
        {detail && <span class="step-detail">{detail}</span>}
      </span>
    </div>
  );
}

// `currentRoom` defaults to null, which no room number of an event equals.
export function Timeline({ groups, rooms, t, currentRoom = null, recent, gentle = false }: TimelineProps) {
  const [all, setAll] = useState(false);
  const current = groups
    .map((group) => group.head)
    .filter((head) => head?.type === 'segment_clean_start' && head.values['2'] === currentRoom)
    .at(-1);

  const limit = all ? undefined : recent;
  // Whether the short view leaves something out, also while all is shown.
  const foldable =
    recent !== undefined && (groups.length > 1 || (groups.at(-1)?.steps.length ?? 0) > recent);
  // Alone in the short view, a start has nothing above it that said the settings.
  const said = startSettings(groups, limit === undefined ? current : groups.at(-1)?.head, gentle);
  // Groups and steps are keyed by their position from the oldest, which stays.
  const shown = groups
    .map((group, index) => ({ ...group, index }))
    .slice(limit === undefined ? 0 : -1);

  return (
    <>
      {foldable && (
        <button
          type="button"
          class="action earlier"
          aria-expanded={all}
          data-toggle="earlier"
          onClick={() => setAll(!all)}
        >
          {t(all ? 'now.hide_earlier' : 'now.show_earlier')}
        </button>
      )}
      <ol class="timeline">
        {shown.map(({ head, steps, index }) => {
          const small = steps
            .map((event, position) => ({ event, position }))
            .slice(limit === undefined ? 0 : Math.max(steps.length - limit, 0));
          return (
            <li key={index}>
              {head && (
                <Step event={head} kind="big" current={head === current} rooms={rooms} t={t} gentle={gentle} said={said.get(head)} />
              )}
              {small.length > 0 && (
                <ol>
                  {small.map(({ event, position }) => (
                    <li key={position}>
                      <Step event={event} kind="small" current={false} rooms={rooms} t={t} gentle={gentle} />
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

/**
 * The section "Timeline" of a clean: its head (the title, and a note where it
 * has one), then its steps (`listed`: a list with its own name, which the
 * stylesheet lets scroll on its own where the head stays in place) or a line
 * that says why there are none (no list, nothing to scroll). The clean in
 * progress on "Now" and a past clean in History.
 */
export function StepsSection({
  class: name,
  note,
  listed,
  listRef,
  t,
  children,
}: {
  /** What the section is, for the stylesheet. */
  class: string;
  note?: string;
  /** Whether it holds steps, or only a line in their place. */
  listed: boolean;
  /** The box of the steps, for a panel that follows the newest. */
  listRef?: Ref<HTMLDivElement>;
  t: Translate;
  children: ComponentChildren;
}) {
  const title = t('details.timeline');
  return (
    <Section class={name} icon="timeline" title={title} note={note}>
      <div
        class={listed ? 'steps-list' : 'steps-empty'}
        ref={listRef}
        data-scroll-name={listed ? title : undefined}
      >
        {children}
      </div>
    </Section>
  );
}
