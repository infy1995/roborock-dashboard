// One past clean: when it began, how it ended, what the robot recorded and its
// steps. A wide card puts the steps beside the rest.
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { DashboardData, PanelProps } from '../../card/panels';
import { AWAY } from '../../data/client';
import type { RecordPayload } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { formatError, typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { scrollRegion } from '../../ui/region';
import { Section } from '../../ui/section';
import { Timeline } from '../../ui/timeline';
import { PastMap, usePastMapShown } from './past-map';
import { Interrupted } from './result';

interface DetailsProps extends PanelProps {
  recordId: number;
  /** Whether the integration may ask the robot for what it lacks of the clean. */
  ask: boolean;
  /** Whether there is a way back to the list, which is not beside the clean. */
  back: boolean;
}

export function Details(props: DetailsProps) {
  const { data, nav, t, language, form, fixed, preview, recordId, ask, back } = props;
  const record = data.useRecord(recordId, ask);
  // Only the read that opening the clean caused may make the integration ask the robot
  // for its map: not a record that came from a read for a push, as after a first read
  // that failed. Decided once, when the first answer comes: not by a first read that the
  // integration did not answer (`AWAY`), which `useRecord` repeats with the permission to
  // ask the robot, so that its repeat may be the opening read.
  const opening = useRef<boolean | null>(null);
  if (opening.current === null) {
    if (record.status === 'ready') {
      opening.current = ask && !record.viaPush;
    } else if (record.status === 'error' && !AWAY.includes(record.code)) {
      opening.current = false;
    }
  }
  const button = useRef<HTMLButtonElement>(null);
  // Opening a clean in one column removes the row or button that had the focus,
  // and so does a card that becomes too narrow for the list.
  useLayoutEffect(() => {
    if (button.current) {
      focusIfLost(button.current);
    }
  }, [back]);
  return (
    <>
      {back && (
        <button ref={button} type="button" class="back" onClick={() => nav.open('history', null)}>
          {t('details.back')}
        </button>
      )}
      {record.status === 'loading' ? (
        <Notice>{t('notice.loading')}</Notice>
      ) : record.status === 'error' ? (
        <ErrorNotice code={record.code} record t={t} />
      ) : (
        <Clean
          record={record.data}
          data={data}
          ask={opening.current === true}
          preview={preview}
          t={t}
          language={language}
          // A wide card scrolls the facts and the timeline apart, else as one.
          apart={fixed && form === 'wide'}
          together={fixed && form === 'medium'}
        />
      )}
    </>
  );
}

function Clean({
  record,
  data,
  ask,
  preview,
  t,
  language,
  apart,
  together,
}: {
  record: RecordPayload;
  data: DashboardData;
  ask: boolean;
  preview?: boolean;
  t: Translate;
  language: string;
  apart?: boolean;
  together?: boolean;
}) {
  const past = usePastMapShown(data, record, ask);
  // Under a map the facts and the steps scroll with it, also in a wide card: the wheel
  // over the map then scrolls them, and it stays in view at the top.
  const asOne = together || (apart && past.framed);
  const separately = apart && !past.framed;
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
    <div class="clean" {...scrollRegion(asOne, t('region.clean'))}>
      <PastMap record={record} shown={past} data={data} preview={preview} t={t} />
      <Section class="clean-facts" {...scrollRegion(separately, t('region.clean'))}>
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
      </Section>
      <PastSteps record={record} t={t} apart={separately} />
    </div>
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
function PastSteps({
  record,
  t,
  apart,
}: {
  record: RecordPayload;
  t: Translate;
  apart?: boolean;
}) {
  const { timeline_status: status = 'unsupported', events } = record;
  const groups = useMemo(() => groupSteps(events ?? []), [events]);
  const message = NO_TIMELINE[status];
  if (message === undefined) {
    return null;
  }
  return (
    <Section
      class="past-steps"
      title={t('details.timeline')}
      {...scrollRegion(apart, t('details.timeline'))}
    >
      {status === 'ready' && groups.length > 0 ? (
        <Timeline groups={groups} rooms={withAreaNames(record.rooms ?? {}, events!, t)} t={t} />
      ) : (
        <p class="secondary">{t(message)}</p>
      )}
    </Section>
  );
}
