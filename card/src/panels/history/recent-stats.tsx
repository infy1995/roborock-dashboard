// What the cleans of the last days ran into: the most frequent obstacles and errors,
// each with the number of cleans. Several of one kind in a clean count once, so the
// line under them says what the number is of.
import type { StatisticsPayload } from '../../data/types';
import { errorName, obstacleName } from '../../format/labels';
import { formatWhole } from '../../format/values';
import { FigureList, type FigureRow } from '../../ui/blocks';
import { Icon } from '../../ui/icon';
import type { IconName } from '../../ui/icons';
import { Section } from '../../ui/section';
import type { StatisticsPart, Words } from './statistics-part';

const TOO_FEW = 'too few cleans';

function rankedPart(
  { key, icon, title, note }: { key: string; icon: IconName; title: string; note: string },
  rows: FigureRow[],
  line: string,
): StatisticsPart {
  return {
    key,
    title,
    element: (
      <Section key={key} class={`statistics-part ${key}-stats`} icon={icon} title={title} note={note}>
        {rows.length > 0 && <FigureList rows={rows} />}
        <p class={rows.length > 0 ? 'figures-line' : undefined}>{line}</p>
      </Section>
    ),
  };
}

export function obstaclesPart({ obstacles, recent_days }: StatisticsPayload, { t, language }: Words): StatisticsPart {
  const key = 'obstacles';
  if (obstacles === null) {
    return { key, missing: TOO_FEW };
  }
  const { cleans, unnamed, kinds } = obstacles;
  const rows: FigureRow[] = kinds.map(({ kind, type, cleans: count }) => ({
    key: kind,
    label: obstacleName({ type, code: kind }, t),
    value: formatWhole(count, language),
    icon: <Icon kind={type} />,
  }));
  if (unnamed > 0) {
    rows.push({
      key: 'unnamed',
      label: t('statistics.obstacle_unnamed'),
      value: formatWhole(unnamed, language),
      icon: <Icon kind="unknown" />,
    });
  }
  if (rows.length === 0) {
    return { key, missing: 'none seen' };
  }
  return rankedPart(
    { key, icon: 'recognition', title: t('statistics.obstacles'), note: t('statistics.recent', { days: recent_days }) },
    rows,
    t('statistics.obstacles_base', { count: formatWhole(cleans, language) }),
  );
}

export function errorsPart({ errors, recent_days }: StatisticsPayload, { t, language }: Words): StatisticsPart {
  const key = 'errors';
  if (errors === null) {
    return { key, missing: TOO_FEW };
  }
  const { cleans, unnamed, codes } = errors;
  const names = codes.map(({ code }) => errorName(code, t));
  const rows: FigureRow[] = codes.map(({ code, cleans: count }, index) => ({
    key: code,
    // Some errors read alike: their codes tell them apart.
    label:
      names.filter((name) => name === names[index]).length > 1
        ? `${names[index]} (${t('format.code', { code })})`
        : names[index],
    value: formatWhole(count, language),
  }));
  if (unnamed > 0) {
    rows.push({ key: 'unnamed', label: t('error.unknown'), value: formatWhole(unnamed, language) });
  }
  return rankedPart(
    { key, icon: 'errors', title: t('statistics.errors'), note: t('statistics.recent', { days: recent_days }) },
    rows,
    rows.length > 0
      ? t('statistics.errors_base', { count: formatWhole(cleans, language) })
      : cleans === 1
        ? t('statistics.no_errors_one')
        : t('statistics.no_errors', { count: formatWhole(cleans, language) }),
  );
}
