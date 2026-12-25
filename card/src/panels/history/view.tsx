// What History shows, chosen by the switch at the top of its first column: the
// cleans or the patrols. A new view is an entry of `HistoryView` and `NAMES`, and
// a line in `viewsOf`.
import type { HistoryView } from '../../card/panels';
import type { HistoryPayload, RecordSummary } from '../../data/types';
import type { MessageKey, Translate } from '../../i18n';
import { RadioTabs } from '../../ui/radio-tabs';

const NAMES: Record<HistoryView, MessageKey> = {
  cleans: 'history.cleans',
  patrols: 'history.patrols',
};

/** The views there is something for, in the order of the switch; without a history the cleans, which say so. */
export function viewsOf(history: HistoryPayload | null): HistoryView[] {
  return history?.patrols?.total ? ['cleans', 'patrols'] : ['cleans'];
}

/** The records of a view, as many as were read, and how many there are. */
export function listOf(history: HistoryPayload, view: HistoryView): { records: RecordSummary[]; total: number } {
  return view === 'patrols' && history.patrols ? history.patrols : history;
}

/** The switch of the views; none where there is one only. */
export function HistoryViews({
  views,
  view,
  onView,
  t,
}: {
  views: readonly HistoryView[];
  view: HistoryView;
  onView(view: HistoryView): void;
  t: Translate;
}) {
  if (views.length < 2) {
    return null;
  }
  return (
    <RadioTabs
      label={t('panel.history')}
      tabs={views.map((value) => ({ value, label: t(NAMES[value]) }))}
      chosen={view}
      onChoose={onView}
    />
  );
}
