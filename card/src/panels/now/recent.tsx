// Beside the last clean while the vacuum rests: its steps, the three cleans
// before it and what core counts of all cleans.
import { useEffect, useMemo } from 'preact/hooks';
import type { DashboardData, Nav } from '../../card/panels';
import type { VacuumFacts } from '../../data/facts';
import type { RecordSummary } from '../../data/types';
import { formatTime, shortDayLabel } from '../../format/dates';
import { typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { formatArea, formatDuration, formatWhole } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { FactList, RecordRow } from '../../ui/blocks';
import { Section } from '../../ui/section';
import { Timeline } from '../../ui/timeline';
import { sayOnChange } from './said';

/** The small steps of the last room shown without asking, as while cleaning. */
const RECENT_STEPS = 4;
/** The cleans listed before the last one. */
const PREVIOUS = 3;

/**
 * The steps of the last clean. The user did not open it, so it is read as the
 * newest clean of the history is: the robot is never asked (`ask` false). While
 * it loads nothing more is shown, and without steps nothing either.
 */
export function LastSteps({
  data,
  recordId,
  t,
}: {
  data: DashboardData;
  recordId: number;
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
    // Where the stylesheet lets them scroll between the head and the cleans before.
    <div class="last-steps" data-scroll-name={t('region.last_steps')}>
      <Timeline
        groups={groups}
        rooms={withAreaNames(ready.rooms ?? {}, events!, t)}
        t={t}
        recent={RECENT_STEPS}
      />
    </div>
  );
}

/** The cleans before the last one, newest first; each opens its details in History. */
export function PreviousCleans({
  records,
  nav,
  t,
  language,
}: {
  /** Newest first, the last clean included. */
  records: RecordSummary[];
  nav: Nav;
  t: Translate;
  language: string;
}) {
  const previous = records.slice(1, 1 + PREVIOUS);
  if (previous.length === 0) {
    return null;
  }
  const now = new Date();
  const linked = nav.available('history');
  return (
    <Section
      class="previous-cleans"
      icon="history"
      title={t('now.previous_cleans')}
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
        {previous.map((record) => (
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
    <Section class="totals" icon="totals" title={t('now.totals')}>
      <FactList rows={shown.map(([label, value]) => [t(label), value])} />
    </Section>
  );
}
