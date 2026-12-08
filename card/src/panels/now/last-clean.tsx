// The newest clean of the history, shown while the vacuum does not clean, with
// its steps, the cleans before it and what core counts of all cleans.
import type { PanelProps } from '../../card/panels';
import { beganAt, dayLabel, formatTime } from '../../format/dates';
import { formatArea, formatDuration } from '../../format/values';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Section } from '../../ui/section';
import { LastSteps, PreviousCleans, Totals } from './recent';

export function LastClean(props: PanelProps) {
  const { data, t } = props;
  return (
    <>
      <Newest {...props} />
      <Totals totals={data.facts.totals} t={t} language={props.language} />
    </>
  );
}

function Newest({ data, nav, t, language }: PanelProps) {
  const { history } = data;
  if (history.status === 'loading') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  if (history.status === 'error') {
    return <ErrorNotice code={history.code} t={t} />;
  }
  const { records, complete } = history.data;
  if (records.length === 0) {
    return <Notice>{t(complete ? 'history.empty' : 'history.loading_older')}</Notice>;
  }
  // Stable: of cleans that began at the same time, the one listed first.
  const newest = [...records].sort((a, b) => beganAt(b) - beganAt(a));
  const last = newest[0];
  return (
    <>
      <Section class="last-clean" title={t('now.last_clean')}>
        <p>
          {t('clean.area_in_duration', {
            area: formatArea(last.cleaned_area_m2, language),
            duration: formatDuration(last.duration_s, t),
          })}
        </p>
        <p class="secondary">
          {t('now.last_clean_ended', {
            day: dayLabel(last.end ?? last.begin, new Date(), t, language),
            time: formatTime(last.end),
          })}
        </p>
        {nav.available('history') && (
          <button type="button" class="action" onClick={() => nav.open('history', last.record_id)}>
            {t('now.details')}
          </button>
        )}
        {/* Keyed: another last clean is another record to read. */}
        <LastSteps key={last.record_id} data={data} recordId={last.record_id} t={t} />
      </Section>
      <PreviousCleans records={newest} nav={nav} t={t} language={language} />
    </>
  );
}
