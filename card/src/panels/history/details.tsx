// One past clean: its map in Scena; when it began, how it ended, what the robot
// recorded and its steps in Szczegoly. It draws both zones itself (`Zone`), in
// every state of its record, so that a record that comes changes what is in
// them, never the zones.
import { useMemo, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { AWAY } from '../../data/client';
import type { RecordPayload } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { formatError, typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { FactList } from '../../ui/blocks';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Zone, type ZoneScroll } from '../../ui/panel-layout';
import { Section } from '../../ui/section';
import { Timeline } from '../../ui/timeline';
import { PastMap } from './past-map';
import { Result } from './result';

interface DetailsProps extends PanelProps {
  recordId: number;
  /** Whether the integration may ask the robot for what it lacks of the clean. */
  ask: boolean;
  /** The names of what scrolls, from `PanelLayout`. */
  scroll: ZoneScroll;
}

export function Details(props: DetailsProps) {
  const { data, t, language, fixed, preview, recordId, ask, scroll } = props;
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
  // While the record loads or after it failed, its notice stands at the top of
  // Scena, as the line without a map does, and Szczegoly is empty.
  return (
    <>
      <Zone which="scena" scroll={scroll.scena}>
        {record.status === 'loading' ? (
          <Notice>{t('notice.loading')}</Notice>
        ) : record.status === 'error' ? (
          <ErrorNotice code={record.code} record t={t} />
        ) : (
          <PastMap
            record={record.data}
            data={data}
            ask={opening.current === true}
            fixed={!!fixed}
            preview={preview}
            t={t}
          />
        )}
      </Zone>
      <Zone which="szczegoly" scroll={scroll.szczegoly}>
        {record.status === 'ready' && (
          <Clean record={record.data} t={t} language={language} />
        )}
      </Zone>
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
      <Section class="clean-facts">
        <h2>
          {record.begin === null
            ? DASH
            : t('details.headline', {
                day: dayLabel(record.begin, new Date(), t, language),
                time: formatTime(record.begin),
              })}
        </h2>
        <p class="result secondary">
          <Result result={record.result} t={t} />
        </p>
        <FactList rows={facts.map(([label, value]) => [t(label), value])} />
      </Section>
      <PastSteps record={record} t={t} />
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
    <Section class="past-steps" icon="timeline" title={t('details.timeline')}>
      {status === 'ready' && groups.length > 0 ? (
        <Timeline groups={groups} rooms={withAreaNames(record.rooms ?? {}, events!, t)} t={t} />
      ) : (
        <p class="secondary">{t(message)}</p>
      )}
    </Section>
  );
}
