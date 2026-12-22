// What core counts of all cleans, at the top of the list of History.
import type { VacuumFacts } from '../../data/facts';
import { formatWhole } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { Stat, StatGrid } from '../../ui/blocks';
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
