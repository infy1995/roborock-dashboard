// The statistics of a wet-dry vacuum: the figures that the integration worked out of the recorded
// cleans. A period nobody can tell the cleans of has no data, and one of which a part was not seen
// says "at least".
import type { Loadable } from '../data/hooks';
import type { WetDryStatistics } from '../data/wet-dry-history';
import { averageText, countOf, recentTitle, recordedSinceDay, timeOf, unknownText, withoutText } from '../format/wet-dry-history';
import { formatWhole } from '../format/values';
import type { Translate } from '../i18n';
import { FactList, Stat, StatGrid } from '../ui/blocks';
import { ErrorNotice, Notice } from '../ui/notice';
import { PeriodChart, type Picked } from '../ui/period-chart';
import { RefusalNotice, useRefusal, type Refusal } from '../ui/refusal';
import { Section } from '../ui/section';

interface Words {
  t: Translate;
  language: string;
}

/** What the log says of the figures: what is shown, never a figure. */
export const figuresState = (figures: Loadable<WetDryStatistics>): string | null =>
  figures.status === 'loading'
    ? null
    : figures.status === 'error'
      ? `not there (${figures.code})`
      : !figures.data.readable
        ? 'not readable'
        : figures.data.since === null
          ? 'nothing recorded'
          : 'shown';

/**
 * Why there is no list or no figure, with "Try again". An integration that has the vacuum but not the
 * command is older than the card, as after an update without a restart.
 */
export const RecordRefusal = ({ refusal, t }: { refusal: Refusal; t: Translate }) => (
  <RefusalNotice refusal={refusal} t={t}>
    {refusal.code === 'unknown_command' ? (
      <Notice alert>{t('wet_dry.restart_needed')}</Notice>
    ) : (
      <ErrorNotice code={refusal.code} later t={t} />
    )}
  </RefusalNotice>
);

/** The weeks or months as bars of the time cleaned, with the figures of the chosen one, or why there are none. */
export function CleansOverTime({ figures, onRetry, picked, onPick, t, language }: Words & {
  figures: Loadable<WetDryStatistics>;
  /** Asks for them again after a refusal. */
  onRetry(): void;
  picked: Picked;
  onPick(picked: Picked): void;
}) {
  const refusal = useRefusal(figures, onRetry);
  if (refusal) {
    return <RecordRefusal refusal={refusal} t={t} />;
  }
  if (figures.status !== 'ready') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  const { readable, since, today, weeks, months } = figures.data;
  if (!readable) {
    return <Notice alert>{t('wet_dry.history_unreadable')}</Notice>;
  }
  if (since === null) {
    return <Notice>{t('wet_dry.nothing_recorded')}</Notice>;
  }
  return (
    <Section class="over-time" icon="overTime" title={t('statistics.over_time')}>
      <PeriodChart
        weeks={weeks}
        months={months}
        today={today}
        since={since}
        picked={picked}
        onPick={onPick}
        // Without a clean in a period of which a part was not seen nobody knows how high.
        valueOf={({ cleans, seconds, partial }) => (cleans === 0 && partial ? null : seconds)}
        textOf={(period) =>
          period.cleans === 0 ? countOf(period, t, language) : `${t('totals.count')} ${countOf(period, t, language)}, ${timeOf(period, t)}`
        }
        t={t}
        language={language}
      >
        {(period) => (
          <StatGrid>
            <Stat label={t('totals.count')} value={countOf(period, t, language)} />
            <Stat label={t('totals.time')} value={timeOf(period, t)} />
          </StatGrid>
        )}
      </PeriodChart>
      <p class="recorded-since">{recordedSinceDay(since, today, t, language)}</p>
    </Section>
  );
}

/** The sections beside the bars, each with what it is; none until there is a clean to count. */
export function figureSections(figures: Loadable<WetDryStatistics>, { t, language }: Words) {
  if (figures.status !== 'ready' || !figures.data.readable || figures.data.since === null) {
    return [];
  }
  const { recent, total } = figures.data;
  const unknown = recent && unknownText(recent, t);
  const title = recentTitle(figures.data, t, language);
  return [
    recent && {
      title,
      element: (
        <Section key="recent" class="statistics-part" icon="finish" title={title}>
          <FactList
            rows={[
              [t('wet_dry.average_time'), averageText(recent, t)],
              [t('wet_dry.without_self_clean'), withoutText(recent, t, language)],
            ]}
          />
          {unknown !== null && <p class="recorded-since">{unknown}</p>}
        </Section>
      ),
    },
    total && {
      title: t('wet_dry.since_first'),
      element: (
        <Section key="total" class="statistics-part" icon="history" title={t('wet_dry.since_first')}>
          <FactList
            rows={[
              [t('totals.count'), countOf(total, t, language)],
              [t('totals.time'), timeOf(total, t)],
              [t('wet_dry.self_cleans'), formatWhole(total.self_cleans, language)],
            ]}
          />
        </Section>
      ),
    },
  ].filter((one) => one !== null);
}
