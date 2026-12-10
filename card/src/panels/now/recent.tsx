// The history in "Now": the steps of the last clean, the cleans before it ("Before
// that") and what core counts of all cleans.
import type { Ref } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import type { DashboardData, Nav } from '../../card/panels';
import type { VacuumFacts } from '../../data/facts';
import type { RecordSummary } from '../../data/types';
import { beganAt, formatTime, shortDayLabel } from '../../format/dates';
import { typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { formatArea, formatDuration, formatWhole } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { FactList, RecordRow } from '../../ui/blocks';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';
import { Timeline } from '../../ui/timeline';

/** The small steps of the last room shown without asking, on a phone. */
const RECENT_STEPS = 4;
/** The cleans listed in "Before that". */
const PREVIOUS = 3;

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
 * it loads nothing more is shown, and without steps nothing either. On a phone
 * (`fold`) the steps of the last room only, the rest behind "Show earlier".
 */
export function LastSteps({
  data,
  recordId,
  fold,
  t,
}: {
  data: DashboardData;
  recordId: number;
  fold: boolean;
  t: Translate;
}) {
  const record = data.useRecord(recordId, false);
  const ready = record.status === 'ready' ? record.data : null;
  const status = ready?.timeline_status ?? 'unsupported';
  const events = ready?.events;
  const groups = useMemo(() => groupSteps(events ?? []), [events]);
  const reason =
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
  place,
}: {
  /** What `earlierCleans` chose; nothing is shown without one. */
  records: readonly RecordSummary[];
  nav: Nav;
  t: Translate;
  language: string;
  /** Where the focus that was in it goes when it moves (panels/now). */
  sectionRef?: Ref<HTMLElement>;
  /** Which of its places in "Now" it is in, for the order of a phone. */
  place?: string;
}) {
  if (records.length === 0) {
    return null;
  }
  const now = new Date();
  const linked = nav.available('history');
  return (
    <Section
      class={place === undefined ? 'previous-cleans' : `previous-cleans part-earlier-${place}`}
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
              onClick: () => nav.open('history', null),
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
              when={t('details.headline', {
                day: shortDayLabel(record.begin, now, t, language),
                time: formatTime(record.begin),
              })}
              title={t('clean.area_in_duration', {
                area: formatArea(record.cleaned_area_m2, language),
                duration: formatDuration(record.duration_s, t),
              })}
              source={typeName('start_type', record.start_type, t)}
              state={record.result}
              onOpen={linked ? () => nav.open('history', record.record_id) : undefined}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** What core counts of all cleans; left out without any of it. */
export function Totals({
  totals,
  t,
  language,
}: {
  totals: VacuumFacts['totals'];
  t: Translate;
  language: string;
}) {
  // In whole hours, as the Roborock app counts them, from one hour on.
  const time =
    totals.hours === null ? totals.time : t('totals.hours', { hours: formatWhole(totals.hours, language) });
  const rows: [MessageKey, string | null][] = [
    ['totals.count', totals.count],
    ['totals.area', totals.area],
    ['totals.time', time],
  ];
  const shown = rows.filter(([, value]) => value !== null);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Section class="totals part-totals" icon="totals" title={t('now.totals')}>
      <FactList rows={shown.map(([label, value]) => [t(label), value])} />
    </Section>
  );
}
