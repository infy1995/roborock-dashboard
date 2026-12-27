// The newest clean of the history, shown in Details while the vacuum does not
// clean: when and how much, how it ended, and its steps.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { RecordSummary } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { formatArea, formatDuration } from '../../format/values';
import type { Translate } from '../../i18n';
import { CleanHeadline } from '../../ui/blocks';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Section } from '../../ui/section';
import { LastSteps, newestFirst, StepsWait } from './recent';

interface StepsPlace {
  /** Whether something stands under the last clean that its steps would move. */
  under: boolean;
  /** Whether "Now" is on the screen. */
  visible: boolean;
}

/**
 * The last clean, or what the history says instead of it: that it loads, could
 * not be read, or holds no clean yet.
 */
export function LastClean(props: PanelProps & StepsPlace) {
  const { data, t } = props;
  const { history } = data;
  // One wait that was too long draws what is under the last clean: it is not left out again for its steps.
  const [slow, setSlow] = useState(false);
  if (history.status === 'loading') {
    return (
      <>
        <Notice>{t('notice.loading')}</Notice>
        {!slow && <StepsWait onSlow={setSlow} />}
      </>
    );
  }
  if (history.status === 'error') {
    return <ErrorNotice code={history.code} t={t} />;
  }
  const { records, complete } = history.data;
  if (records.length === 0) {
    return <Notice>{t(complete ? 'history.empty' : 'history.loading_older')}</Notice>;
  }
  return <LastCleanSection {...props} last={newestFirst(records)[0]} slow={slow} onSlow={setSlow} />;
}

/**
 * When the last clean began, and how much it did in how long: a dash for one of
 * the two not reported, and the time alone without either.
 */
export function lastHeadline(last: RecordSummary, t: Translate, language: string): string {
  const at = last.begin ?? last.end;
  const when = { day: dayLabel(at, new Date(), t, language), time: formatTime(at) };
  if (last.cleaned_area_m2 === null && last.duration_s === null) {
    return t('now.last_clean_when', when);
  }
  return t('now.last_clean_headline', {
    ...when,
    area: formatArea(last.cleaned_area_m2, language),
    duration: formatDuration(last.duration_s, t),
  });
}

function LastCleanSection({ last, data, nav, t, language, form, under, visible, slow, onSlow }: PanelProps & StepsPlace & { last: RecordSummary; slow: boolean; onSlow: (slow: boolean) => void }) {
  const section = useRef<HTMLElement>(null);
  const details = useRef<HTMLButtonElement>(null);
  const headline = useRef<HTMLDivElement>(null);
  const linked = nav.available('history');
  // The steps of another clean replace those shown, and a wider card unfolds
  // them, which takes away "Show earlier": if they had the focus and lose it, it
  // goes to what stays, as the user did not take it elsewhere. Read while they
  // are still on the page.
  const fold = form === 'narrow' || form === 'split';
  const shown = useRef(`${last.record_id} ${fold}`);
  const refocus = useRef(false);
  if (shown.current !== `${last.record_id} ${fold}`) {
    shown.current = `${last.record_id} ${fold}`;
    refocus.current = holdsFocus(section.current!.querySelector('.last-steps'));
  }
  useLayoutEffect(() => {
    if (!refocus.current) {
      return;
    }
    refocus.current = false;
    const target = details.current ?? headline.current!;
    // Unfolded, the steps keep a focus that was not on "Show earlier".
    if (focusIfLost(target)) {
      console.debug(
        'roborock-dashboard-card: the steps of the last clean with the focus went; focus to %s',
        target === details.current ? 'Details' : 'the last clean',
      );
    }
  }, [last.record_id, fold]);
  const result = last.result === 'completed' ? 'completed' : 'interrupted';
  return (
    <Section
      class="last-clean part-last-clean"
      icon="finish"
      title={t('now.last_clean')}
      sectionRef={section}
      // Where a clean of "Before that" that became the last one sends its focus (panels/now).
      data-record={last.record_id}
      action={
        linked
          ? { label: t('now.details'), onClick: () => nav.open('history', last.record_id, 'cleans'), ref: details }
          : undefined
      }
    >
      {/* Without Details the focus may come to the headline, not by Tab: the
          steps' own tab stop is the one of a region that scrolls. */}
      <CleanHeadline
        class="last-clean-headline"
        result={result}
        t={t}
        headRef={headline}
        tabIndex={linked ? undefined : -1}
      >
        <span class="headline">{lastHeadline(last, t, language)}</span>
      </CleanHeadline>
      {/* Keyed: another last clean is another record to read. */}
      <LastSteps
        key={last.record_id}
        data={data}
        recordId={last.record_id}
        fold={fold}
        under={under}
        visible={visible}
        slow={slow}
        onSlow={onSlow}
        t={t}
      />
    </Section>
  );
}
