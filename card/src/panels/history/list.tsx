// The past cleans, or the patrols, newest first, in one section, grouped by the day
// they began on.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { AWAY } from '../../data/client';
import type { HistoryPayload, RecordSummary } from '../../data/types';
import { beganAt, dayLabel, formatTime, inDayOrder } from '../../format/dates';
import { typeName } from '../../format/labels';
import { areaInDuration, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { DayGroups, RecordRow } from '../../ui/blocks';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { scrollsOnItsOwn } from '../../ui/region';
import { Section } from '../../ui/section';
import { listOf, type ListView } from './view';

/** What a list says of itself, by what it lists. */
const WORDS: Record<ListView, Record<'empty' | 'loading' | 'failed', MessageKey>> = {
  cleans: {
    empty: 'history.empty',
    loading: 'history.loading_older',
    failed: 'history.more_failed',
  },
  patrols: {
    empty: 'history.empty_patrols',
    loading: 'history.loading_older_patrols',
    failed: 'history.more_failed_patrols',
  },
};

interface ListProps extends PanelProps {
  /** What it lists. */
  view: ListView;
  /** The clean whose row gets the focus back when the list returns. */
  returnTo: number | null;
  /** The clean shown beside the list, whose row is marked. */
  selected: number | null;
}

export function newestFirst(records: RecordSummary[]): RecordSummary[] {
  return [...records].sort((a, b) => beganAt(b) - beganAt(a));
}

export function List(props: ListProps) {
  const { data, t } = props;
  const { history } = data;
  // The code of the refusal that the user asked again after: it stays with its button, and
  // so the focus, until the answer (HistoryPanel then gives that to the first row).
  const [retried, setRetried] = useState<string | null>(null);
  useEffect(() => {
    if (history.status !== 'loading') {
      setRetried(null);
    }
  }, [history.status]);
  const code = history.status === 'error' ? history.code : history.status === 'loading' ? retried : null;
  if (code !== null) {
    const waits = history.status === 'loading';
    return (
      <div class="history">
        <ErrorNotice code={code} t={t} />
        {/* While Home Assistant is away the card asks again by itself. */}
        {!AWAY.includes(code) && (
          <button
            type="button"
            class="action"
            aria-disabled={waits || undefined}
            onClick={() => {
              if (!waits) {
                setRetried(code);
                data.retryMore();
              }
            }}
          >
            {t('history.try_again')}
          </button>
        )}
      </div>
    );
  }
  if (history.status !== 'ready') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  return <Cleans {...props} history={history.data} moreError={history.moreError} />;
}

function Row({
  record,
  t,
  language,
  current,
  onOpen,
}: {
  record: RecordSummary;
  t: Translate;
  language: string;
  current: boolean;
  onOpen(): void;
}) {
  const time = formatTime(record.begin);
  const duration = formatDuration(record.duration_s, t);
  const start = typeName('start_type', record.start_type, t, record.raw_start_type);
  // A patrol cleans nothing: its kind stands in place of the area.
  const [title, source] = record.patrol
    ? [
        typeName('clean_type', record.clean_type, t, record.raw_clean_type),
        t('history.duration_and_start', { duration, start }),
      ]
    : [
        areaInDuration(record, t, language),
        start,
      ];
  return (
    <RecordRow
      record={record}
      t={t}
      when={time}
      title={title}
      source={source}
      state={record.result}
      current={current}
      onOpen={onOpen}
      // Shown only where the clean replaces the list (a phone).
      chevron
    />
  );
}

function Cleans({
  data,
  nav,
  t,
  language,
  view,
  returnTo,
  selected,
  history,
  moreError,
}: ListProps & { history: HistoryPayload; moreError: string | undefined }) {
  const { complete } = history;
  const { records, total } = listOf(history, view);
  const words = WORDS[view];
  // In the order of the list on the screen, which `rows()` is indexed by.
  const sorted = inDayOrder(newestFirst(records), (record) => record.begin);
  const older = moreError !== undefined || records.length < total;
  const root = useRef<HTMLDivElement>(null);
  const rows = () => root.current!.querySelectorAll<HTMLButtonElement>('.record');
  // The box that scrolls the list: the one around it in the zone List, below the
  // totals, where the stylesheet lets it scroll; on a phone none, as the page
  // scrolls it.
  const scroller = () => {
    const box = root.current?.closest<HTMLElement>('.history-scroll');
    return box && scrollsOnItsOwn(box) ? box : null;
  };
  useLayoutEffect(() => {
    const row = root.current!.querySelector<HTMLElement>(`[data-record="${returnTo}"]`);
    if (row) {
      focusIfLost(row);
    }
  }, []);
  // A list that comes with a clean beside it, as when the tab is opened again,
  // shows the row of that clean. Not `scrollIntoView`, which also moves the page.
  useLayoutEffect(() => {
    const list = scroller();
    const row = list?.querySelector(`[data-record="${selected}"]`);
    if (list && row) {
      const below = row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
      if (below > 0) {
        list.scrollTop += below;
      }
    }
  }, []);
  // A clean that arrives must not move what a scrolled list shows, wherever it
  // belongs in it. Not left to the browser: Safari has no scroll anchoring. The
  // first row in sight and its distance from the top of the list are read here,
  // before this render changes the list.
  const sight = () => {
    const list = scroller();
    if (!list || !(list.scrollTop > 0)) {
      return null;
    }
    const edge = list.getBoundingClientRect().top;
    for (const row of rows()) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom > edge) {
        return { id: row.dataset.record, offset: top - edge };
      }
    }
    return null;
  };
  const before = sight();
  useLayoutEffect(() => {
    const list = scroller();
    const row = before && list?.querySelector(`[data-record="${before.id}"]`);
    if (list && row) {
      const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += offset - before.offset;
    }
  });
  // The oldest clean shown when older ones were asked for.
  const oldest = useRef<number | null>(null);
  useLayoutEffect(() => {
    const next = sorted.findIndex((record) => record.record_id === oldest.current) + 1;
    if (oldest.current !== null && next < sorted.length) {
      oldest.current = null;
      // With nothing older left the button is gone, and with it the focus.
      if (!older) {
        focusIfLost(rows()[next]);
      }
    }
  }, [records]);
  const askForOlder = () => {
    oldest.current = sorted.at(-1)?.record_id ?? null;
    if (moreError === undefined) {
      data.loadMore();
    } else {
      data.retryMore();
    }
  };
  const now = new Date();

  return (
    <div class="history" ref={root}>
      {!complete && <Notice>{t(words.loading)}</Notice>}
      {complete && records.length === 0 && <Notice>{t(words.empty)}</Notice>}
      {sorted.length > 0 && (
        // One section; each day a group named by its quiet label, not a heading.
        <Section class="cleans">
          <DayGroups
            items={sorted}
            timeOf={(record) => record.begin}
            label={(first) => dayLabel(first.begin, now, t, language)}
            itemKey={(record) => record.record_id}
          >
            {(record) => (
              <Row
                record={record}
                t={t}
                language={language}
                current={record.record_id === selected}
                onOpen={() => nav.open('history', record.record_id, view)}
              />
            )}
          </DayGroups>
        </Section>
      )}
      {moreError !== undefined && <Notice alert>{t(words.failed)}</Notice>}
      {older && (
        // One button for both, so that it keeps the focus when a request fails.
        <button type="button" class="action" onClick={askForOlder}>
          {t(moreError === undefined ? 'history.show_older' : 'history.try_again')}
        </button>
      )}
    </div>
  );
}
