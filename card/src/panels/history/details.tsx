// One past clean: when it began, how it ended, what the robot recorded and its
// steps.
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { RecordPayload } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { formatError, typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { focusIfLost } from '../../ui/focus';
import { MapPicture } from '../../ui/map-picture';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Timeline } from '../../ui/timeline';
import { Interrupted } from './result';

/** The map flag of a record that was made without a map. */
const NO_MAP = 63;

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
        <Clean data={data} record={record.data} t={t} language={language} />
      )}
    </>
  );
}

/**
 * Whether the clean was made on a real map the card has no picture of: the
 * integration names no entity (an explicit null, as it also does for a record
 * without a map). An older integration sends no field and shows nothing.
 */
function mapMissing(record: RecordPayload): boolean {
  const { map_flag: flag } = record;
  return record.map_entity === null && typeof flag === 'number' && flag >= 0 && flag !== NO_MAP;
}

function Clean({
  data,
  record,
  t,
  language,
}: {
  data: PanelProps['data'];
  record: RecordPayload;
  t: Translate;
  language: string;
}) {
  const picture = data.mapPicture(record.map_entity);
  const map = <MapPicture picture={picture} missing={mapMissing(record)} t={t} />;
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
      {/* The map beside the steps in a wide card, above them in a narrow one. */}
      {picture ? (
        <div class="with-map">
          {map}
          <PastSteps record={record} t={t} />
        </div>
      ) : (
        <>
          {map}
          <PastSteps record={record} t={t} />
        </>
      )}
    </>
  );
}

/** What the timeline of a record that has no steps to show says instead. */
const NO_TIMELINE: Partial<Record<string, MessageKey>> = {
  ready: 'details.no_steps',
  pending: 'details.steps_pending',
  unavailable: 'details.steps_unavailable',
};

/**
 * The steps of the clean, all of them. Nothing for a robot without timelines of
 * past cleans, and for a status this card does not know.
 */
function PastSteps({ record, t }: { record: RecordPayload; t: Translate }) {
  const { timeline_status: status = 'unsupported', events } = record;
  const groups = useMemo(() => groupSteps(events ?? []), [events]);
  const message = NO_TIMELINE[status];
  if (message === undefined) {
    return null;
  }
  return (
    <div class="past-steps">
      <h3>{t('details.timeline')}</h3>
      {status === 'ready' && groups.length > 0 ? (
        <Timeline groups={groups} rooms={withAreaNames(record.rooms ?? {}, events!, t)} t={t} />
      ) : (
        <p class="secondary">{t(message)}</p>
      )}
    </div>
  );
}
