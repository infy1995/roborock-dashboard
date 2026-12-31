// The weeks or months of the statistics as bars, and the chosen one in figures: of the
// cleans of a robot, and of a wet-dry vacuum.
import type { ComponentChildren } from 'preact';
import { dayText, isCurrent, periodDates, periodLabel, periodRange, periodTitle, type PeriodUnit } from '../format/statistics';
import type { Translate } from '../i18n';
import { Bars } from './bars';
import { RadioTabs } from './radio-tabs';

/** The period the user chose; the panel keeps it, as the section may go and come back. */
export interface Picked {
  unit: PeriodUnit;
  /** Its first day, so that it stays as newer periods come; null for the one that goes on. */
  start: string | null;
}

/** Nothing where the chosen unit has no period: what stands there then is the caller's. */
export function PeriodChart<P extends { start: string; end: string }>({
  weeks,
  months,
  today,
  since,
  picked,
  onPick,
  valueOf,
  textOf,
  children,
  t,
  language,
}: {
  /** Oldest first, eight at most, as the months. */
  weeks: readonly P[];
  months: readonly P[];
  /** The day of Home Assistant, on which a period goes on. */
  today: string;
  /** The first day that is counted. */
  since: string;
  picked: Picked;
  onPick(picked: Picked): void;
  /** How high its bar is; null where it is not known. */
  valueOf(period: P): number | null;
  /** The same in words, for a screen reader. */
  textOf(period: P): string;
  /** The figures of the chosen one, under the bars. */
  children(period: P): ComponentChildren;
  t: Translate;
  language: string;
}) {
  const { unit } = picked;
  const periods = unit === 'week' ? weeks : months;
  const newest = periods[periods.length - 1];
  if (newest === undefined) {
    return null;
  }
  const period = periods.find(({ start }) => start === picked.start) ?? newest;
  const range = periodRange(period, today, t, language);
  // A week needs the room of two for its label: the chosen one has its label always, its two
  // neighbours then none, and else every second one from the last.
  const chosen = periods.indexOf(period);
  const labelled = (index: number) =>
    index === chosen || (Math.abs(index - chosen) > 1 && (periods.length - 1 - index) % 2 === 0);
  return (
    <>
      <RadioTabs
        label={t('statistics.period')}
        tabs={[
          { value: 'week', label: t('statistics.week') },
          { value: 'month', label: t('statistics.month') },
        ]}
        chosen={unit}
        onChoose={(next) => {
          if (next !== unit) {
            onPick({ unit: next, start: null });
          }
        }}
      />
      <Bars
        label={t(unit === 'week' ? 'statistics.weeks' : 'statistics.months')}
        items={periods.map((one, index) => ({
          key: one.start,
          value: valueOf(one),
          label: unit === 'month' || labelled(index) ? periodLabel(unit, one, language) : null,
          name: `${periodDates(unit, one, today, language)}: ${textOf(one)}`,
          open: isCurrent(one, today),
        }))}
        selected={period.start}
        onSelect={(start) => onPick({ unit, start: start === newest.start ? null : start })}
      />
      <div>
        <div class="period-title">{periodTitle(unit, period, today, t, language)}</div>
        {range !== null && <div class="period-days">{range}</div>}
        {period.start <= since && since <= period.end && (
          <div class="period-days">{t('statistics.since', { date: dayText(since, today, language) })}</div>
        )}
      </div>
      {children(period)}
    </>
  );
}
