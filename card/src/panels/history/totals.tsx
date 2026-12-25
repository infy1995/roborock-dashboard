// What stands at the top of a list of History: what core counts of all cleans, and what
// the integration recorded of the patrols, which is no "in total" as the vacuum counts
// them for itself.
import { useEffect } from 'preact/hooks';
import type { VacuumFacts } from '../../data/facts';
import type { Loadable } from '../../data/hooks';
import type { StatisticsPayload } from '../../data/types';
import { atLeast, dayText } from '../../format/statistics';
import { DASH, formatDuration, formatWhole } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { Stat, StatGrid } from '../../ui/blocks';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';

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
  const tiles: [MessageKey, string | null][] = [
    ['totals.count', totals.count],
    ['totals.area', totals.area],
    ['totals.time', time],
  ];
  const shown = tiles.filter((tile): tile is [MessageKey, string] => tile[1] !== null);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Section class="totals" icon="totals" title={t('now.totals')}>
      <StatGrid>
        {shown.map(([label, value]) => (
          <Stat key={label} label={t(label)} value={value} />
        ))}
      </StatGrid>
    </Section>
  );
}

/** What the log says of the recorded patrols; null while it is not known. */
function recordedState(figures: Loadable<StatisticsPayload>): string | null {
  if (figures.status === 'loading') {
    return null;
  }
  if (figures.status === 'error') {
    return `not there (${figures.code})`;
  }
  return !figures.data.readable ? 'not readable' : figures.data.patrols === null ? 'none' : 'shown';
}

/** The number and the time of the patrols there are figures of; left out without any. */
export function RecordedPatrols({
  figures,
  memory,
  t,
  language,
}: {
  figures: Loadable<StatisticsPayload>;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
  t: Translate;
  language: string;
}) {
  const state = recordedState(figures);
  useEffect(() => {
    if (state !== null) {
      sayOnChange(memory, 'roborock-dashboard-card: recorded patrols: %s', state);
    }
  }, [state, memory]);
  if (figures.status !== 'ready' || figures.data.patrols === null) {
    return null;
  }
  const { patrols, today } = figures.data;
  const { count, duration, since, partial } = patrols;
  return (
    <Section
      class="totals"
      icon="totals"
      title={t('patrols.recorded')}
      note={t('patrols.since', { date: dayText(since, today, language) })}
    >
      <StatGrid>
        <Stat label={t('patrols.count')} value={formatWhole(count, language)} />
        <Stat
          label={t('patrols.time')}
          value={duration === null ? DASH : atLeast(formatDuration(duration, t), partial, t)}
        />
      </StatGrid>
    </Section>
  );
}
