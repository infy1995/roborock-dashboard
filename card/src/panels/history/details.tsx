// One past clean: when it began, how it ended and what the robot recorded.
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { RecordPayload } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { formatError, typeName } from '../../format/labels';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Interrupted } from './result';

export function Details({ data, nav, t, language, recordId }: PanelProps & { recordId: number }) {
  const record = data.useRecord(recordId);
  const back = useRef<HTMLButtonElement>(null);
  // Opening a clean removes the row or button that had the focus.
  useLayoutEffect(() => focusIfLost(back.current!), []);
  return (
    <>
      <button ref={back} type="button" class="back" onClick={() => nav.open('history', null)}>
        {t('details.back')}
      </button>
      {record.status === 'loading' ? (
        <Notice>{t('notice.loading')}</Notice>
      ) : record.status === 'error' ? (
        <ErrorNotice code={record.code} record t={t} />
      ) : (
        <Clean record={record.data} t={t} language={language} />
      )}
    </>
  );
}

function Clean({
  record,
  t,
  language,
}: {
  record: RecordPayload;
  t: Translate;
  language: string;
}) {
  const count = (value: number | null) => (value === null ? DASH : String(value));
  // Without a count the robot only says whether it emptied the dust bin.
  const dust = (value: number | null) =>
    value === null || record.dust_count_supported
      ? count(value)
      : t(value > 0 ? 'details.yes' : 'details.no');
  const facts: [MessageKey, string][] = [
    ['details.area', formatArea(record.cleaned_area_m2, language)],
    ['details.duration', formatDuration(record.duration_s, t)],
    ['details.end', formatTime(record.end)],
    ['details.start_type', typeName('start_type', record.start_type, t, record.raw_start_type)],
    ['details.clean_type', typeName('clean_type', record.clean_type, t, record.raw_clean_type)],
    [
      'details.finish_reason',
      typeName('finish_reason', record.finish_reason, t, record.raw_finish_reason),
    ],
    ['details.passes', count(record.clean_times)],
    ['details.mop_washes', count(record.wash_count)],
    ['details.dust_emptying', dust(record.dust_collection_status)],
    ['details.error', formatError(record.error, t)],
  ];
  return (
    <>
      <h2>
        {record.begin === null
          ? DASH
          : t('details.headline', {
              day: dayLabel(record.begin, new Date(), t, language),
              time: formatTime(record.begin),
            })}
      </h2>
      <p class="result secondary">
        {record.result === 'interrupted' ? <Interrupted t={t} /> : t('clean.completed')}
      </p>
      <dl>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
