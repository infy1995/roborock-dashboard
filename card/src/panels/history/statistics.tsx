// The statistics of History: what the integration counted of the cleans it kept. A figure
// it does not know is a dash, never 0, and one that some cleans do not tell is a minimum.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import type { Part } from '../../data/facts';
import type { Loadable } from '../../data/hooks';
import type { StatisticsPayload, StatisticsPeriod } from '../../data/types';
import {
  atLeast,
  dayText,
  isCurrent,
  periodDates,
  periodLabel,
  periodRange,
  periodTitle,
  type PeriodUnit,
} from '../../format/statistics';
import { DASH, formatArea, formatDuration, formatWhole } from '../../format/values';
import { Bars } from '../../ui/bars';
import { FactList, Stat, StatGrid } from '../../ui/blocks';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { RadioTabs } from '../../ui/radio-tabs';
import { sayOnChange } from '../../ui/said';
import { Section } from '../../ui/section';
import { partDatesPart } from './part-dates';
import { errorsPart, obstaclesPart } from './recent-stats';
import { roomsPart } from './room-stats';
import type { StatisticsPart, Words } from './statistics-part';

/** The period the user chose; the panel keeps it, as the section may go and come back. */
export interface Picked {
  unit: PeriodUnit;
  /** Its first day, so that it stays as newer periods come; null for the one that goes on. */
  start: string | null;
}

interface Choice {
  picked: Picked;
  onPick(picked: Picked): void;
}

/** The figures of a period that some of its cleans may not tell. */
type Figure = 'interrupted' | 'area' | 'duration' | 'mop_washes' | 'emptyings' | 'avoided';

/** A figure of a period in words. */
function figure(period: StatisticsPeriod, name: Figure, { t, language }: Words): string {
  const value = period[name];
  if (value === null) {
    return DASH;
  }
  const text =
    name === 'area' ? formatArea(value, language) : name === 'duration' ? formatDuration(value, t) : formatWhole(value, language);
  return atLeast(text, period.partial.includes(name), t);
}

/** The rows of a period; without a clean only that of the patrols, which stands only where there was one. */
function rowsOf(period: StatisticsPeriod, words: Words): [string, string | null][] {
  const { t, language } = words;
  const patrols: [string, string | null] = [
    t('history.patrols'),
    period.patrols > 0 ? formatWhole(period.patrols, language) : null,
  ];
  if (period.cleans === 0) {
    return [patrols];
  }
  return [
    [t('totals.time'), figure(period, 'duration', words)],
    [t('statistics.interrupted'), figure(period, 'interrupted', words)],
    [t('details.mop_washes'), figure(period, 'mop_washes', words)],
    [t('statistics.emptyings'), figure(period, 'emptyings', words)],
    [t('statistics.avoided'), figure(period, 'avoided', words)],
    patrols,
  ];
}

/** The weeks or months as bars of the cleaned area, and the figures of the chosen one. */
function CleansOverTime({ figures, picked, onPick, ...words }: { figures: StatisticsPayload } & Choice & Words) {
  const { t, language } = words;
  const { today, since } = figures;
  const { unit } = picked;
  const periods = unit === 'week' ? figures.weeks : figures.months;
  const newest = periods[periods.length - 1];
  if (since === null || newest === undefined) {
    return <Notice>{t('statistics.empty')}</Notice>;
  }
  const period = periods.find(({ start }) => start === picked.start) ?? newest;
  const range = periodRange(period, today, t, language);
  const rows = rowsOf(period, words);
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
          value: one.area,
          label: unit === 'month' || labelled(index) ? periodLabel(unit, one, language) : null,
          name: `${periodDates(unit, one, today, language)}: ${
            one.area === null ? t('statistics.no_data') : figure(one, 'area', words)
          }`,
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
      <StatGrid>
        <Stat label={t('totals.count')} value={formatWhole(period.cleans, language)} />
        <Stat label={t('totals.area')} value={figure(period, 'area', words)} />
      </StatGrid>
      {rows.some(([, value]) => value !== null) && <FactList rows={rows} />}
    </>
  );
}

/** What the log says of the figures: what is shown, never a figure. */
function stateOf(figures: Loadable<StatisticsPayload>): string | null {
  if (figures.status === 'loading') {
    return null;
  }
  if (figures.status === 'error') {
    return `not there (${figures.code})`;
  }
  return !figures.data.readable ? 'not readable' : figures.data.since === null ? 'no clean yet' : 'shown';
}

/** The sections beside the cleans over time, by the column of a wide card. */
export interface StatisticsParts {
  stage: StatisticsPart[];
  details: StatisticsPart[];
}

/** None until there is a clean to count. */
export function statisticsParts(
  figures: Loadable<StatisticsPayload>,
  parts: Part[],
  words: Words,
): StatisticsParts {
  if (figures.status !== 'ready' || !figures.data.readable || figures.data.since === null) {
    return { stage: [], details: [] };
  }
  const { data } = figures;
  return {
    stage: [roomsPart(data, words), obstaclesPart(data, words)],
    details: [errorsPart(data, words), partDatesPart(data, parts, words)],
  };
}

/** What the log says of the parts: which stand there, and why another does not. */
export function partsState({ stage, details }: StatisticsParts): string | null {
  const parts = [...stage, ...details];
  return parts.length === 0
    ? null
    : parts.map((part) => (part.missing === undefined ? part.key : `no ${part.key} (${part.missing})`)).join(', ');
}

/** The first column of the statistics, with `children` under the cleans over time. */
export function Statistics({
  figures,
  memory,
  zones,
  picked,
  onPick,
  children,
  ...words
}: {
  figures: Loadable<StatisticsPayload>;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
  /** The zones of the panel, in which a focus may be lost. */
  zones: RefObject<HTMLElement | null>;
  children?: ComponentChildren;
} & Choice & Words) {
  const { t } = words;
  const state = stateOf(figures);
  useEffect(() => {
    if (state !== null) {
      sayOnChange(memory, 'roborock-dashboard-card: statistics: %s', state);
    }
  }, [state, memory]);
  // What had the focus may go with this render (a section or a notice in place of the
  // other, a bar older than the eight): read while it is still on the page.
  const hadFocus = holdsFocus(zones.current);
  useLayoutEffect(() => {
    const list = hadFocus && zones.current?.querySelector('.zone-list');
    if (!list) {
      return;
    }
    const bar = list.querySelector<HTMLElement>('.bar[aria-checked="true"]');
    const next = bar ?? list.querySelector<HTMLElement>('.notice');
    if (next) {
      if (!bar) {
        next.tabIndex = -1;
      }
      focusIfLost(next);
    }
  });
  if (figures.status === 'loading') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  if (figures.status === 'error') {
    return <ErrorNotice code={figures.code} later t={t} />;
  }
  if (!figures.data.readable) {
    return <Notice alert>{t('statistics.unreadable')}</Notice>;
  }
  return (
    <>
      <Section class="over-time" icon="overTime" title={t('statistics.over_time')}>
        <CleansOverTime figures={figures.data} picked={picked} onPick={onPick} {...words} />
      </Section>
      {children}
    </>
  );
}
