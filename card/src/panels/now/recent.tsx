// The history in "Now": the steps of the last clean and the cleans before it
// ("Before that").
import type { Ref } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DashboardData, Nav } from '../../card/panels';
import { gentleSuction } from '../../data/settings';
import type { RecordSummary } from '../../data/types';
import { beganAt, dayAndTime } from '../../format/dates';
import { typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { areaInDuration } from '../../format/values';
import type { Translate } from '../../i18n';
import { RecordRow } from '../../ui/blocks';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';
import { Timeline } from '../../ui/timeline';

/** The small steps of the last room shown without asking, on a phone. */
const RECENT_STEPS = 4;
/** The cleans listed in "Before that". */
const PREVIOUS = 3;

/** How long what is under the last clean waits, not drawn, for the place that the steps leave it. */
export const STEPS_WAIT_MS = 2000;

/**
 * Has the stylesheet leave out what is under the last clean, for as long as this is on
 * the page: it is drawn once its place is known, so that no tap falls on a row that moves.
 * It takes no room itself.
 */
export function StepsWait({ onSlow }: { onSlow: (slow: true) => void }) {
  const [waits, setWaits] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => {
      console.debug('roborock-dashboard-card: no answer for the last clean after %s ms', STEPS_WAIT_MS);
      setWaits(false);
      onSlow(true);
    }, STEPS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return waits ? <span class="steps-wait" aria-hidden="true" /> : null;
}

/** The cleans of the history, newest first; of cleans that began together, the one listed first. */
export const newestFirst = (records: readonly RecordSummary[]) =>
  [...records].sort((a, b) => beganAt(b) - beganAt(a));

/**
 * The cleans of "Before that", newest first. At rest (`running` undefined) those
 * after the last clean, which "Now" shows itself. While a clean runs those that
 * began before it (`running`, in seconds; every clean without it), the newest
 * finished one included, as the running one is not in the history yet.
 */
export function earlierCleans(
  records: readonly RecordSummary[],
  running?: number | null,
): RecordSummary[] {
  const newest = newestFirst(records);
  if (running === undefined) {
    return newest.slice(1, 1 + PREVIOUS);
  }
  const before = running === null ? newest : newest.filter((record) => beganAt(record) < running * 1000);
  return before.slice(0, PREVIOUS);
}

/**
 * The steps of the last clean. The user did not open it, so it is read as the
 * newest clean of the history is: the robot is never asked (`ask` false). While
 * it loads what is under it waits (`StepsWait`), and without steps nothing is shown.
 * Steps that come after the user saw the card without them would push down what is
 * `under` them: they wait until "Now" is off the screen (`visible`) or opened again. On a phone
 * (`fold`) the steps of the last room only, the rest behind "Show earlier".
 */
export function LastSteps({
  data,
  recordId,
  fold,
  under,
  visible,
  slow,
  onSlow,
  t,
}: {
  data: DashboardData;
  recordId: number;
  fold: boolean;
  /** Whether something stands under the steps that they would move. */
  under: boolean;
  /** Whether "Now" is on the screen. */
  visible: boolean;
  /** Whether the wait for the last clean, or its history before, is over without an answer. */
  slow: boolean;
  onSlow: (slow: boolean) => void;
  t: Translate;
}) {
  const record = data.useRecord(recordId, false);
  const ready = record.status === 'ready' ? record.data : null;
  const status = ready?.timeline_status ?? 'unsupported';
  const events = ready?.events;
  const groups = useMemo(() => groupSteps(events ?? []), [events]);
  const missing =
    record.status === 'error'
      ? `the record could not be read (${record.code})`
      : ready === null
        ? null
        : status !== 'ready'
          ? `the timeline is ${status}`
          : groups.length === 0
            ? 'the timeline has no steps'
            : null;
  const known = record.status !== 'loading';
  // Whether the user saw what is under the steps drawn without them, also as an answer took too long.
  const without = useRef(false);
  const late = (without.current || slow) && visible && under;
  useEffect(() => {
    // Kept in `without` from here on: the next last clean may wait anew.
    if (known && slow) {
      onSlow(false);
    }
    without.current = visible && (late || (known ? missing !== null : slow));
  }, [visible, late, known, missing, slow, onSlow]);
  const reason = missing ?? (late && known ? 'they came late, and would move what is under them' : null);
  useEffect(() => {
    // While it loads nothing is known yet: what was said stays.
    if (known) {
      sayOnChange(
        data.photoChanges,
        'roborock-dashboard-card: the steps of the last clean are not shown: %s',
        reason,
      );
    }
  }, [known, reason, data.photoChanges]);
  if (!known) {
    return slow ? null : <StepsWait onSlow={onSlow} />;
  }
  if (ready === null || reason !== null) {
    return null;
  }
  return (
    <div class="last-steps" data-scroll-name={t('now.last_clean')}>
      <Timeline
        groups={groups}
        rooms={withAreaNames(ready.rooms ?? {}, events!, t)}
        t={t}
        recent={fold ? RECENT_STEPS : undefined}
        gentle={data.live.status === 'ready' && gentleSuction(data.live.data.cleaning)}
      />
    </div>
  );
}

/** "Before that": the cleans given, newest first; each opens its details in History. */
export function PreviousCleans({
  records,
  nav,
  t,
  language,
  sectionRef,
}: {
  /** What `earlierCleans` chose; nothing is shown without one. */
  records: readonly RecordSummary[];
  nav: Nav;
  t: Translate;
  language: string;
  /** Where the focus that was in it goes when it moves (panels/now). */
  sectionRef?: Ref<HTMLElement>;
}) {
  if (records.length === 0) {
    return null;
  }
  const now = new Date();
  const linked = nav.available('history');
  return (
    <Section
      class="previous-cleans"
      icon="history"
      title={t('now.previous_cleans')}
      sectionRef={sectionRef}
      // The focus may come to the section itself when it moves, not by Tab.
      tabIndex={-1}
      action={
        linked
          ? {
              label: t('panel.history'),
              name: t('now.all_cleans'),
              onClick: () => nav.open('history', null, 'cleans'),
            }
          : undefined
      }
    >
      <ul>
        {records.map((record) => (
          <li key={record.record_id}>
            <RecordRow
              record={record}
              t={t}
              class="previous-clean"
              when={dayAndTime(record.begin, now, t, language, true)}
              title={areaInDuration(record, t, language)}
              source={typeName('start_type', record.start_type, t, record.raw_start_type)}
              state={record.result}
              onOpen={linked ? () => nav.open('history', record.record_id, 'cleans') : undefined}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}
