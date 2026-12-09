// The newest clean of the history, shown while the vacuum does not clean, with
// its steps, the cleans before it and what core counts of all cleans.
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { RecordSummary } from '../../data/types';
import { beganAt, dayLabel, formatTime } from '../../format/dates';
import { formatArea, formatDuration } from '../../format/values';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Section } from '../../ui/section';
import { LastSteps, PreviousCleans, Totals } from './recent';

export function LastClean(props: PanelProps) {
  const { data, t } = props;
  return (
    <>
      <Newest {...props} />
      <Totals totals={data.facts.totals} t={t} language={props.language} />
    </>
  );
}

function Newest({ data, nav, t, language }: PanelProps) {
  const { history } = data;
  if (history.status === 'loading') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  if (history.status === 'error') {
    return <ErrorNotice code={history.code} t={t} />;
  }
  const { records, complete } = history.data;
  if (records.length === 0) {
    return <Notice>{t(complete ? 'history.empty' : 'history.loading_older')}</Notice>;
  }
  // Stable: of cleans that began at the same time, the one listed first.
  const newest = [...records].sort((a, b) => beganAt(b) - beganAt(a));
  return (
    <>
      <LastCleanSection last={newest[0]} data={data} nav={nav} t={t} language={language} />
      <PreviousCleans records={newest} nav={nav} t={t} language={language} />
    </>
  );
}

/** Whether the focus is inside the element, also in a shadow root. */
function holdsFocus(element: Element | null): boolean {
  return !!element && element.contains((element.getRootNode() as Document | ShadowRoot).activeElement);
}

function LastCleanSection({
  last,
  data,
  nav,
  t,
  language,
}: Pick<PanelProps, 'data' | 'nav' | 't' | 'language'> & { last: RecordSummary }) {
  const section = useRef<HTMLElement>(null);
  const details = useRef<HTMLButtonElement>(null);
  const linked = nav.available('history');
  // The steps of another clean replace those shown: if they had the focus, it
  // goes to what stays, as the user did not take it elsewhere. Read while they
  // are still on the page.
  const shown = useRef(last.record_id);
  const refocus = useRef(false);
  if (shown.current !== last.record_id) {
    shown.current = last.record_id;
    refocus.current = holdsFocus(section.current!.querySelector('.last-steps'));
  }
  useLayoutEffect(() => {
    if (!refocus.current) {
      return;
    }
    refocus.current = false;
    const target = details.current ?? section.current!;
    focusIfLost(target);
    console.debug(
      'roborock-dashboard-card: the steps of the last clean with the focus went; focus to %s',
      target === details.current ? 'Details' : 'the last clean',
    );
  }, [last.record_id]);
  return (
    <Section
      class="last-clean"
      title={t('now.last_clean')}
      sectionRef={section}
      // Without Details the focus may come to the section itself, not by Tab.
      tabIndex={linked ? undefined : -1}
    >
      <p>
        {t('clean.area_in_duration', {
          area: formatArea(last.cleaned_area_m2, language),
          duration: formatDuration(last.duration_s, t),
        })}
      </p>
      <p class="secondary">
        {t('now.last_clean_ended', {
          day: dayLabel(last.end ?? last.begin, new Date(), t, language),
          time: formatTime(last.end),
        })}
      </p>
      {linked && (
        <button
          ref={details}
          type="button"
          class="action"
          onClick={() => nav.open('history', last.record_id)}
        >
          {t('now.details')}
        </button>
      )}
      {/* Keyed: another last clean is another record to read. */}
      <LastSteps key={last.record_id} data={data} recordId={last.record_id} t={t} />
    </Section>
  );
}
