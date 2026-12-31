// The tab History of a wet-dry vacuum: the cleans that Home Assistant recorded, with the self-cleans
// and the dryings that belong to them, and the one that was opened. A medium or wide card shows the
// newest beside the list until one is opened; on a phone an opened one takes the place of the list.
// It only shows, and nothing of it is asked of the vacuum.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Hass } from '../data/hass';
import type { WetDryState } from '../data/wet-dry';
import { recordMark, useWetDryHistory, type WetDryEntry, type WetDryHistory } from '../data/wet-dry-history';
import { dayLabel, inDayOrder, isoOf } from '../format/dates';
import { cleanError, cleanFigures, entryHeadline, entryWords, recordedSince, startOf, type CleanFigure, type EntryWords } from '../format/wet-dry-history';
import type { Translate } from '../i18n';
import { Back } from '../ui/back';
import { DayGroups, FactList, Stat, StatGrid } from '../ui/blocks';
import { EntryRow } from '../ui/entry-row';
import type { Form } from '../ui/form';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { useListPlace, useOlderFocus, useShownEntry } from '../ui/list-place';
import { ErrorNotice, Notice } from '../ui/notice';
import { PanelLayout } from '../ui/panel-layout';
import { SCROLL_NAME } from '../ui/region';
import { sayOnChange } from '../ui/said';
import { Section } from '../ui/section';
import { StepsSection } from '../ui/timeline';
import { useVisible } from '../ui/visible';
import { WetDrySteps } from './steps';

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
  ...words
}: Words & {
  hass: Hass;
  device: string;
  state: WetDryState;
  /** The box of the tab, which tells whether it is on the screen. */
  place: RefObject<HTMLElement | null>;
  form: Form;
  memory: object;
}) {
  const { t, now, language } = words;
  const { history, loadOlder, olderFailed } = useWetDryHistory(hass, device, recordMark(state), useVisible(place));
  const [chosen, setChosen] = useState<string | null>(null);
  const zones = useRef<HTMLDivElement>(null);
  const said = history.status === 'ready' ? stateOf(history.data) : history.status === 'error' ? `not there (${history.code})` : null;
  useEffect(() => {
    if (said !== null) {
      sayOnChange(memory, 'roborock-dashboard-card: wet-dry history: %s', said);
    }
  }, [said, memory]);
  // In the order of the screen, which is that of the days.
  const entries = history.status === 'ready' && history.data.readable ? inDayOrder(history.data.entries, startOf) : [];
  const phone = form === 'narrow' || form === 'split';
  const { shown, seen } = useShownEntry(zones, {
    // One that the record no longer has is closed.
    opened: entries.some(({ key }) => key === chosen) ? chosen : null,
    ids: entries.map(({ key }) => key),
    beside: !phone && entries.length > 0,
    phone,
    said: 'showing the newest clean of the wet-dry vacuum',
  });
  if (history.status === 'loading') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  if (history.status === 'error') {
    return <ErrorNotice code={history.code} later t={t} />;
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
        {recorded !== null && <p class="recorded-since">{recorded}</p>}
      </Section>
    );
  }
  const entry = entries.find(({ key }) => key === shown);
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
          <Back text={t('panel.history')} label={t('details.back')} onBack={() => setChosen(null)} />
        ) : (
          <div class="history-scroll" {...{ [SCROLL_NAME]: listName }}>
            <List
              entries={entries}
              older={older}
              olderFailed={olderFailed}
              loadOlder={loadOlder}
              recorded={recorded}
              selected={phone ? null : shown}
              returnTo={seen.current}
              onOpen={setChosen}
              {...words}
            />
          </div>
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
  onOpen(key: string): void;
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
                title={said.title}
                source={<Source {...said} />}
                label={said.label}
                current={entry.key === selected}
                onOpen={() => onOpen(entry.key)}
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
