// The past cleans, newest first, in one section, grouped by the day they began on.
import { useId, useLayoutEffect, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { HistoryPayload, RecordSummary } from '../../data/types';
import { beganAt, dayLabel, formatTime } from '../../format/dates';
import { typeName } from '../../format/labels';
import { formatArea, formatDuration } from '../../format/values';
import type { Translate } from '../../i18n';
import { RecordRow } from '../../ui/blocks';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { scrollsOnItsOwn } from '../../ui/region';
import { Section } from '../../ui/section';

interface ListProps extends PanelProps {
  /** The clean whose row gets the focus back when the list returns. */
  returnTo: number | null;
  /** The clean shown beside the list, whose row is marked. */
  selected: number | null;
}

export function newestFirst(records: RecordSummary[]): RecordSummary[] {
  return [...records].sort((a, b) => beganAt(b) - beganAt(a));
}

export function List(props: ListProps) {
  const { history } = props.data;
  if (history.status === 'loading') {
    return <Notice>{props.t('notice.loading')}</Notice>;
  }
  if (history.status === 'error') {
    return <ErrorNotice code={history.code} t={props.t} />;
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
  const clean = t('clean.area_in_duration', {
    area: formatArea(record.cleaned_area_m2, language),
    duration: formatDuration(record.duration_s, t),
  });
  return (
    <RecordRow
      record={record}
      t={t}
      when={time}
      title={clean}
      source={typeName('start_type', record.start_type, t)}
      state={record.result}
      current={current}
      onOpen={onOpen}
      // Shown only where the clean replaces the list (a phone).
      chevron
    />
  );
}

/**
 * The cleans, newest first, under the day each began on, with an id of the day
 * that is one word (`aria-labelledby` reads a list of ids): its local date, or
 * `none` for the cleans without a begin.
 */
function byDay(records: RecordSummary[]) {
  const days: { key: string; id: string; records: RecordSummary[] }[] = [];
  for (const record of records) {
    const date = new Date(beganAt(record));
    const key = date.toDateString();
    if (days.at(-1)?.key !== key) {
      const id =
        record.begin === null ? 'none' : `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
      days.push({ key, id, records: [] });
    }
    days.at(-1)!.records.push(record);
  }
  return days;
}

function Cleans({
  data,
  nav,
  t,
  language,
  returnTo,
  selected,
  history,
  moreError,
}: ListProps & { history: HistoryPayload; moreError: string | undefined }) {
  const { records, total, complete } = history;
  const sorted = newestFirst(records);
  const older = moreError !== undefined || records.length < total;
  const root = useRef<HTMLDivElement>(null);
  // The ids of the day labels, apart from those of another card on the page.
  const ids = useId();
  const rows = () => root.current!.querySelectorAll<HTMLButtonElement>('.record');
  // The box that scrolls the list: the zone List around it, where the
  // stylesheet lets it scroll; on a phone none, as the page scrolls it.
  const scroller = () => {
    const zone = root.current?.closest<HTMLElement>('.zone-list');
    return zone && scrollsOnItsOwn(zone) ? zone : null;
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
    oldest.current = sorted.at(-1)!.record_id;
    if (moreError === undefined) {
      data.loadMore();
    } else {
      data.retryMore();
    }
  };
  const now = new Date();

  return (
    <div class="history" ref={root}>
      {!complete && <Notice>{t('history.loading_older')}</Notice>}
      {complete && records.length === 0 && <Notice>{t('history.empty')}</Notice>}
      {sorted.length > 0 && (
        // One section; each day a group named by its quiet label, not a heading.
        <Section class="cleans">
          {byDay(sorted).map((day) => (
            <div class="day" key={day.key} role="group" aria-labelledby={`${ids}-${day.id}`}>
              <span class="day-label" id={`${ids}-${day.id}`}>
                {dayLabel(day.records[0].begin, now, t, language)}
              </span>
              <ul>
                {day.records.map((record) => (
                  <li key={record.record_id}>
                    <Row
                      record={record}
                      t={t}
                      language={language}
                      current={record.record_id === selected}
                      onOpen={() => nav.open('history', record.record_id)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Section>
      )}
      {moreError !== undefined && <Notice alert>{t('history.more_failed')}</Notice>}
      {older && (
        // One button for both, so that it keeps the focus when a request fails.
        <button type="button" class="action" onClick={askForOlder}>
          {t(moreError === undefined ? 'history.show_older' : 'history.try_again')}
        </button>
      )}
    </div>
  );
}
