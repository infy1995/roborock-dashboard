// About when each part of the vacuum is due, from its hours left and how much the
// vacuum cleans per day. An estimate, so it names a month at best and never a day.
// The parts of the dock count uses, for which there is no pace.
import type { Part } from '../../data/facts';
import type { StatisticsPayload } from '../../data/types';
import { dueText, partDue } from '../../format/statistics';
import { FigureList, isCleaned, partLook } from '../../ui/blocks';
import { Icon } from '../../ui/icon';
import { Section } from '../../ui/section';
import type { StatisticsPart, Words } from './statistics-part';

export function partDatesPart({ pace, today }: StatisticsPayload, parts: Part[], { t, language }: Words): StatisticsPart {
  const key = 'parts';
  if (pace === null) {
    return { key, missing: 'no pace yet' };
  }
  const rows = parts
    .flatMap((part) => (part.hoursLeft === null ? [] : [{ key: part.key, left: part.hoursLeft }]))
    .sort((a, b) => a.left - b.left)
    .map((part) => {
      const when = dueText(partDue(part.left, pace, today), today, t, language);
      // Never the strainer, whose place a tray may take: it has no hours (above).
      const { name, icon } = partLook(part.key, false);
      return {
        key: part.key,
        label: t(name),
        notes: [isCleaned(part.key) ? t('statistics.to_clean', { when }) : when],
        icon: <Icon name={icon} />,
      };
    });
  if (rows.length === 0) {
    return { key, missing: 'no hours of a part' };
  }
  const title = t('statistics.part_dates');
  return {
    key,
    title,
    element: (
      <Section
        key={key}
        class="statistics-part part-dates"
        icon="partDates"
        title={title}
        note={t('statistics.estimate')}
      >
        <FigureList rows={rows} />
      </Section>
    ),
  };
}
