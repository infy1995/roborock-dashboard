// One past clean, or a patrol, which has no tiles: its map in Stage;
// when it began, how it ended, what the robot recorded and its steps in Details.
// It draws both zones itself (`Zone`), in every state of its record, so that a
// record that comes changes what is in them, never the zones.
import { useMemo, useRef } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { AWAY } from '../../data/client';
import { gentleSuction } from '../../data/settings';
import type { RecordPayload } from '../../data/types';
import { dayAndTime, formatTime } from '../../format/dates';
import { formatError, typeName, withAreaNames } from '../../format/labels';
import { groupSteps } from '../../format/steps';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { CleanHeadline, FactList, Stat, StatGrid } from '../../ui/blocks';
import type { IconName } from '../../ui/icons';
import { ErrorNotice, Notice } from '../../ui/notice';
import { Zone, type ZoneScroll } from '../../ui/panel-layout';
import { Section } from '../../ui/section';
import { StepsSection, Timeline } from '../../ui/timeline';
import { PastMap } from './past-map';

interface DetailsProps extends PanelProps {
  recordId: number;
  /** Whether the integration may ask the robot for what it lacks of the clean. */
  ask: boolean;
  /** The names of what scrolls, from `PanelLayout`. */
  scroll: ZoneScroll;
}

export function Details(props: DetailsProps) {
  const { data, form, t, language, fixed, preview, recordId, ask, scroll } = props;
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
  // Stage, as the line without a map does, and Details is empty.
  return (
    <>
      <Zone which="stage" scroll={scroll.stage}>
        {record.status === 'loading' ? (
          <Notice>{t('notice.loading')}</Notice>
        ) : record.status === 'error' ? (
          <ErrorNotice code={record.code} record later t={t} />
        ) : (
          <PastMap
            record={record.data}
            data={data}
            ask={opening.current === true}
            fixed={!!fixed}
            phone={form === 'narrow' || form === 'split'}
            preview={preview}
            t={t}
            language={language}
          />
        )}
      </Zone>
      <Zone which="details" scroll={scroll.details}>
        {record.status === 'ready' && (
          <Clean
            record={record.data}
            gentle={data.live.status === 'ready' && gentleSuction(data.live.data.cleaning)}
            t={t}
            language={language}
          />
        )}
      </Zone>
    </>
  );
}

function Clean({
  record,
  gentle,
  t,
  language,
}: {
  record: RecordPayload;
  /** What suction 5 of a step is on this vacuum (`gentleSuction`). */
  gentle: boolean;
  t: Translate;
  language: string;
}) {
  const count = (value: number | null) => (value === null ? DASH : String(value));
  // Without a count the robot only says whether it emptied the dust bin.
  const dust = (value: number | null) =>
    value === null || record.dust_count_supported
      ? count(value)
      : t(value > 0 ? 'details.yes' : 'details.no');
  // How long it took, until when: without an end the duration alone (a dash
  // without either), a dash for a duration not reported.
  const duration = formatDuration(record.duration_s, t);
  const time =
    record.end === null ? duration : t('details.time_until', { duration, end: formatTime(record.end) });
  // A past clean shows what the robot did not report: a dash in its tile.
  const tiles: [IconName, MessageKey, string][] = [
    ['area', 'details.area', formatArea(record.cleaned_area_m2, language)],
    ['time', 'details.time', time],
    ['mopWash', 'details.mop_washes', count(record.wash_count)],
    ['dustEmpty', 'details.dust_emptying', dust(record.dust_collection_status)],
  ];
  const row = (label: MessageKey, value: string): [MessageKey, string] => [label, value];
  const rows = [
    // A patrol cleans nothing, so its time is a row and the rest has no place.
    ...(record.patrol ? [row('details.time', time)] : []),
    row('details.start_type', typeName('start_type', record.start_type, t, record.raw_start_type)),
    row('details.clean_type', typeName('clean_type', record.clean_type, t, record.raw_clean_type)),
    // Why it ended, only where it did not end by itself; an error, only where there was one.
    ...(record.result === 'completed' ? [] : [row('details.finish_reason', typeName('finish_reason', record.finish_reason, t, record.raw_finish_reason))]),
    ...(record.patrol ? [] : [row('details.passes', count(record.clean_times))]),
    ...(record.error === 0 ? [] : [row('details.error', formatError(record.error, t))]),
  ];
  // The heading, the facts, the timeline: blocks of their own, which the
  // stylesheet places (in three columns the heading and the facts under the
  // map, the timeline beside them).
  return (
    <>
      <CleanHeadline class="clean-head" result={record.result} patrol={record.patrol} t={t}>
        <h2>{record.begin === null ? DASH : dayAndTime(record.begin, new Date(), t, language)}</h2>
      </CleanHeadline>
      <Section class="clean-facts">
        {!record.patrol && (
          <StatGrid>
            {tiles.map(([icon, label, value]) => (
              <Stat key={label} icon={icon} label={t(label)} value={value} />
            ))}
          </StatGrid>
        )}
        <FactList rows={rows.map(([label, value]) => [t(label), value])} />
      </Section>
      <PastSteps record={record} gentle={gentle} t={t} />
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
function PastSteps({ record, gentle, t }: { record: RecordPayload; gentle: boolean; t: Translate }) {
  const { timeline_status: status = 'unsupported', events } = record;
  const groups = useMemo(() => groupSteps(events ?? []), [events]);
  const message = status === 'ready' && record.patrol ? 'details.no_steps_patrol' : NO_TIMELINE[status];
  if (message === undefined) {
    return null;
  }
  // A past clean starts at its first step: its steps do not grow.
  const listed = status === 'ready' && groups.length > 0;
  return (
    <StepsSection class="past-steps" listed={listed} t={t}>
      {listed ? (
        <Timeline
          groups={groups}
          rooms={withAreaNames(record.rooms ?? {}, events!, t)}
          t={t}
          gentle={gentle}
        />
      ) : (
        <p class="secondary">{t(message)}</p>
      )}
    </StepsSection>
  );
}
