// The tab History of a wet-dry vacuum: the cleans that Home Assistant recorded, with the self-cleans
// and the dryings that belong to them, and the one that was opened. A medium or wide card shows the
// newest beside the list until one is opened; on a phone an opened one takes the place of the list.
// A switch over the list shows the statistics instead (statistics.tsx).
// It only shows, and nothing of it is asked of the vacuum.
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Hass } from '../data/hass';
import type { WetDryState } from '../data/wet-dry';
import { figuresMark, recordMark, useWetDryHistory, useWetDryStatistics, type WetDryEntry, type WetDryHistory } from '../data/wet-dry-history';
import { dayLabel, inDayOrder, isoOf } from '../format/dates';
import { cleanError, cleanFigures, entryHeadline, entryWords, recordedSince, startOf, type CleanFigure, type EntryWords } from '../format/wet-dry-history';
import type { Translate } from '../i18n';
import { Back } from '../ui/back';
import { DayGroups, FactList, Stat, StatGrid } from '../ui/blocks';
import { EntryRow } from '../ui/entry-row';
import { holdsFocus } from '../ui/focus';
import type { Form } from '../ui/form';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { focusList, useListPlace, useOlderFocus, useShownEntry } from '../ui/list-place';
import { Notice } from '../ui/notice';
import { PanelLayout } from '../ui/panel-layout';
import { usePeriodFocus, type Picked } from '../ui/period-chart';
import { RadioTabs } from '../ui/radio-tabs';
import { useRefusal } from '../ui/refusal';
import { SCROLL_NAME } from '../ui/region';
import { sayOnChange } from '../ui/said';
import { Section } from '../ui/section';
import { StepsSection } from '../ui/timeline';
import { useVisible } from '../ui/visible';
import { CleansOverTime, figuresState, figureSections, RecordRefusal } from './statistics';
import { WetDrySteps } from './steps';

type View = 'list' | 'statistics';

/** Where the user is in the tab. The card holds it, so that it stays through another tab and a reload of the integration. */
export interface HistoryPlace {
  view: View;
  /** The opened entry as it was then, as the list may come back without its older pages. */
  opened: WetDryEntry | null;
  picked: Picked;
}
export const HISTORY_START: HistoryPlace = { view: 'list', opened: null, picked: { unit: 'week', start: null } };

/** What every part of the tab is drawn with. */
interface Words {
  /** The time at Home Assistant, in Unix seconds. */
  now: number;
  t: Translate;
  language: string;
}

/** What the log says of the record: states and counts, never a time. */
const stateOf = ({ readable, entries, older }: WetDryHistory): string =>
  !readable ? 'not readable' : entries.length === 0 ? 'nothing recorded' : `${entries.length} shown${older ? ', older ones left' : ''}`;

export function WetDryHistoryPanel({
  hass,
  device,
  state,
  place,
  form,
  memory,
  went,
  at: { view, opened: chosen, picked },
  onMove,
  ...words
}: Words & {
  hass: Hass;
  device: string;
  state: WetDryState;
  /** The box of the tab, which tells whether it is on the screen. */
  place: RefObject<HTMLElement | null>;
  form: Form;
  memory: object;
  /** Whether the panel had the focus as the state of the vacuum went; until the list is back. */
  went: { current: boolean };
  at: HistoryPlace;
  onMove(changes: Partial<HistoryPlace>): void;
}) {
  const { t, now, language } = words;
  const [retries, setRetries] = useState({ list: 0, statistics: 0 });
  const retry = () => setRetries((old) => ({ ...old, [view]: old[view] + 1 }));
  const visible = useVisible(place);
  const { history, loadOlder, olderFailed } = useWetDryHistory(hass, device, recordMark(state), visible && view === 'list', retries.list);
  const figures = useWetDryStatistics(hass, device, figuresMark(state, now), visible && view === 'statistics', retries.statistics);
  const refusal = useRefusal(history, retry);
  const zones = useRef<HTMLDivElement>(null);
  const said = history.status === 'ready' ? stateOf(history.data) : history.status === 'error' ? `not there (${history.code})` : null;
  useEffect(() => {
    if (said !== null) {
      sayOnChange(memory, 'roborock-dashboard-card: wet-dry history: %s', said);
    }
  }, [said, memory]);
  const counted = view === 'statistics' ? figuresState(figures) : null;
  useEffect(() => {
    if (counted !== null) {
      sayOnChange(memory, 'roborock-dashboard-card: wet-dry statistics: %s', counted);
    }
  }, [counted, memory]);
  // The first list of the tab with an opened entry takes only a focus that the panel had.
  const first = useRef(true);
  usePeriodFocus(zones, view === 'statistics' && first.current && went.current);
  // The list goes as a whole for what says why there is none, and the other way round: both hand on the focus.
  const hadFocus = holdsFocus(place.current);
  const hadNone = zones.current === null;
  useLayoutEffect(() => {
    if (hadFocus && (hadNone || !zones.current)) {
      focusList(place.current);
    }
  });
  const quiet = first.current && !went.current && !(hadFocus && hadNone);
  useLayoutEffect(() => {
    if (zones.current) {
      first.current = went.current = false;
    }
  });
  // In the order of the screen, which is that of the days.
  const entries = history.status === 'ready' && history.data.readable ? inDayOrder(history.data.entries, startOf) : [];
  // One that the record no longer has is closed; one from before what is listed, of an older page that is not read again, stays.
  const last = history.status === 'ready' && history.data.older ? entries.at(-1) : undefined;
  const further = chosen && last && startOf(chosen) < startOf(last) ? chosen : null;
  const kept = entries.find(({ key }) => key === chosen?.key) ?? further;
  const phone = form === 'narrow' || form === 'split';
  const { shown, seen } = useShownEntry(zones, {
    opened: kept?.key ?? null,
    ids: entries.map(({ key }) => key),
    beside: view === 'list' && !phone && entries.length > 0,
    phone,
    said: 'showing the newest clean of the wet-dry vacuum',
  });
  // It keeps its element, and so its focus, whatever is under it.
  const choice = (
    <RadioTabs
      key="views"
      label={t('panel.history')}
      tabs={[
        { value: 'list', label: t('wet_dry.view_list') },
        { value: 'statistics', label: t('history.statistics') },
      ]}
      chosen={view}
      onChoose={(next) => {
        if (next !== view) {
          // The list comes back without an opened entry, whose row would take the focus.
          seen.current = null;
          onMove({ view: next, opened: null });
        }
      }}
    />
  );
  if (view === 'statistics') {
    const sections = figureSections(figures, words);
    // Three columns on a wide card; else the two beside the bars stand under each other.
    const [stage, details] = form === 'wide' ? [sections.slice(0, 1), sections.slice(1)] : [sections, []];
    const nameOf = (parts: typeof sections) => parts.map(({ title }) => title).join(', ') || undefined;
    const name = t('history.statistics');
    return (
      <PanelLayout
        // The columns are those of the statistics of a robot; the element is that of the list.
        name="statistics"
        form={form}
        full={form === 'wide'}
        equal
        memory={memory}
        zonesRef={zones}
        scroll={{ list: { inner: true, name }, stage: nameOf(stage), details: nameOf(details) }}
        list={
          <>
            {choice}
            <div key={view} class="statistics-scroll" {...{ [SCROLL_NAME]: name }}>
              <CleansOverTime figures={figures} onRetry={retry} picked={picked} onPick={(next) => onMove({ picked: next })} t={t} language={language} />
            </div>
          </>
        }
        stage={stage.map(({ element }) => element)}
        details={details.map(({ element }) => element)}
      />
    );
  }
  if (refusal) {
    return <RecordRefusal refusal={refusal} t={t} />;
  }
  if (history.status !== 'ready') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  const { readable, since, older } = history.data;
  if (!readable) {
    return <Notice alert>{t('wet_dry.history_unreadable')}</Notice>;
  }
  const recorded = recordedSince(since, now, t, language);
  if (entries.length === 0) {
    return (
      <Section class="wet-dry-unrecorded">
        <Icon name="info" />
        <p>{t('wet_dry.nothing_recorded')}</p>
        <p class="recorded-since">{t('wet_dry.no_clean')}</p>
      </Section>
    );
  }
  const entry = entries.find(({ key }) => key === shown) ?? kept;
  const opened = entry && openedParts(entry, state, words);
  const listName = t('region.list');
  return (
    <PanelLayout
      name="wet-dry-history"
      form={form}
      full={form === 'wide'}
      equal
      memory={memory}
      zonesRef={zones}
      scroll={
        form === 'wide'
          ? { list: { inner: true, name: listName }, stage: t('region.clean'), details: t('details.timeline') }
          : { list: { inner: true, name: listName }, details: t('region.clean') }
      }
      list={
        phone && entry ? (
          <Back text={t('panel.history')} label={t('details.back')} quiet={quiet} onBack={() => onMove({ opened: null })} />
        ) : (
          <>
            {choice}
            <div key={view} class="history-scroll" {...{ [SCROLL_NAME]: listName }}>
              <List
                entries={entries}
                older={older}
                olderFailed={olderFailed}
                loadOlder={loadOlder}
                recorded={recorded}
                selected={phone ? null : shown}
                // The first row for one that is not in the list.
                returnTo={quiet ? null : seen.current === null || entries.some(({ key }) => key === seen.current) ? seen.current : entries[0].key}
                onOpen={(one) => onMove({ opened: one })}
                {...words}
              />
            </div>
          </>
        )
      }
      // Keyed by the entry, so that another one begins at its top.
      stage={form === 'wide' ? <div class="wet-dry-opened" key={shown}>{opened?.facts}</div> : null}
      details={
        opened && (
          <div class="wet-dry-opened" key={shown}>
            {form !== 'wide' && opened.facts}
            {opened.steps}
          </div>
        )
      }
    />
  );
}

function List({
  entries,
  older,
  olderFailed,
  loadOlder,
  recorded,
  selected,
  returnTo,
  onOpen,
  now,
  t,
  language,
}: Words & {
  entries: WetDryEntry[];
  older: boolean;
  olderFailed: boolean;
  loadOlder(): void;
  /** Since when cleans are recorded, at the end of the list. */
  recorded: string | null;
  selected: string | null;
  returnTo: string | null;
  onOpen(entry: WetDryEntry): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useListPlace(root, { selected, returnTo });
  const olderAsked = useOlderFocus(root, entries.map(({ key }) => key), older);
  return (
    <div class="history" ref={root}>
      <Section class="cleans">
        <DayGroups
          items={entries}
          timeOf={startOf}
          label={(first) => dayLabel(isoOf(startOf(first)), new Date(now * 1000), t, language)}
          itemKey={({ key }) => key}
        >
          {(entry) => {
            const said = entryWords(entry, now, t);
            return (
              <EntryRow
                id={entry.key}
                class={entry.clean ? undefined : 'runs-alone'}
                at={isoOf(startOf(entry))}
                when={said.when}
                title={entry.clean ? said.title : <Runs entry={entry} title={said.title} />}
                source={<Source {...said} />}
                label={said.label}
                current={entry.key === selected}
                onOpen={() => onOpen(entry)}
                chevron
              />
            );
          }}
        </DayGroups>
      </Section>
      {olderFailed && <Notice alert>{t('history.more_failed')}</Notice>}
      {older ? (
        // One button for both, so that it keeps the focus when a request fails.
        <button
          type="button"
          class="action"
          onClick={() => {
            olderAsked();
            loadOlder();
          }}
        >
          {t(olderFailed ? 'history.try_again' : 'history.show_older')}
        </button>
      ) : (
        recorded !== null && <p class="recorded-since">{recorded}</p>
      )}
    </div>
  );
}

const STEP_ICONS = { self_clean: 'mopWash', drying: 'mopDry' } as const;

/** Under the time of a clean: its mode, then what the dock did after it, each by its icon and a word. */
function Source({ mode, steps }: EntryWords) {
  return (
    <>
      {mode}
      {steps.length > 0 && (
        <span class="entry-steps">
          {steps.map(({ step, state, word }) => (
            <span key={step} class={`entry-step ${state}`}>
              <Icon name={STEP_ICONS[step]} size={16} />
              {word}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

/** What ran without a clean, by the icon of its first step. */
const Runs = ({ entry, title }: { entry: WetDryEntry; title: string }) => (
  <span class="entry-step">
    <Icon name={STEP_ICONS[entry.steps[0]!.kind === 'drying' ? 'drying' : 'self_clean']} size={16} />
    {title}
  </span>
);

const FIGURE_ICONS: Record<CleanFigure, IconName> = {
  time: 'time', mode: 'cleaningMode', suction: 'suction', water: 'water', battery: 'battery', pauses: 'pause',
};

/** An opened entry: its heading with what is known of the clean, and its steps. */
function openedParts(entry: WetDryEntry, state: WetDryState, { now, t, language }: Words) {
  const { clean, steps } = entry;
  const figures = clean ? cleanFigures(clean, state.model, t) : [];
  const error = clean && cleanError(clean, t);
  return {
    facts: (
      <>
        <div class="clean-headline clean-head">
          <h2>{entryHeadline(entry, now, t, language)}</h2>
        </div>
        {(figures.length > 0 || error !== null) && (
          <Section class="clean-facts" icon="finish" title={t('region.clean')}>
            {figures.length > 0 && (
              <StatGrid>
                {figures.map(({ key, label, value }) => (
                  <Stat key={key} icon={FIGURE_ICONS[key]} label={label} value={value} />
                ))}
              </StatGrid>
            )}
            {error !== null && <FactList rows={[[t('details.error'), error]]} />}
          </Section>
        )}
      </>
    ),
    steps: (
      <StepsSection class="wet-dry-timeline" listed t={t}>
        <WetDrySteps steps={clean ? [clean, ...steps] : steps} now={now} t={t} />
      </StepsSection>
    ),
  };
}
