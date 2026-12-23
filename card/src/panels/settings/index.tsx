// "Settings": the settings of the vacuum's dock, a section each for washing the
// mop, emptying the bin and drying the mop, and Maintenance, the jobs the dock can
// be told to do (`DockJobs` of ui/controls.tsx; none with the controls hidden). The rows, their values and what they
// offer come with the live payload (data/device-settings.ts); opening the tab has
// the integration read those that core does not have. A choice is
// `controls.chooseDevice` (data/controls.ts).
import { useEffect, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import {
  DEVICE_SECTIONS,
  deviceName,
  deviceOptions,
  deviceRowStands,
  deviceRowText,
  deviceValue,
  takesTime,
  type DeviceReads,
  type DeviceSection,
} from '../../data/device-settings';
import type { PendingSetting } from '../../data/controls';
import { rowKey } from '../../data/setting-queue';
import type { DeviceSettingRow, DockAction, LivePayload } from '../../data/types';
import { DASH } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { DockJobs } from '../../ui/controls';
import type { Form } from '../../ui/form';
import type { IconName } from '../../ui/icons';
import { ErrorNotice, Notice } from '../../ui/notice';
import { PanelLayout } from '../../ui/panel-layout';
import { Section } from '../../ui/section';
import { SettingList, type ListRow } from '../../ui/setting-list';
import { WarningList } from '../../ui/warnings';

/** The sections: those of the settings, and the jobs of the dock. */
type SettingsSection = DeviceSection | 'maintenance';

const SECTION_ICON: Record<SettingsSection, IconName> = {
  washing: 'mopWash',
  emptying: 'dustEmpty',
  drying: 'mopDry',
  maintenance: 'maintenance',
};

/** The columns of the widest card, each with its sections; a phone has them one after another. */
const COLUMNS: readonly (readonly SettingsSection[])[] = [['washing'], ['emptying', 'drying'], ['maintenance']];
/** Those of a medium card, which has two. */
const TWO_COLUMNS: typeof COLUMNS = [['washing'], ['emptying', 'drying', 'maintenance']];

/** The rows of a section that this vacuum has, in the card's order. */
function rowsOf(live: LivePayload, section: DeviceSection): DeviceSettingRow[] {
  const rows = live.device_settings?.dock?.rows ?? [];
  return DEVICE_SECTIONS[section].flatMap((key) => rows.find((row) => row.key === key) ?? []);
}

/** The jobs the dock can be told to do. */
const jobsOf = (live: LivePayload): readonly DockAction[] => live.device_settings?.dock?.actions ?? [];

/** Why a job may not be done now, in the order in which one reason is told. */
const REASONS = ['not_docked', 'dock_busy', 'dirty_tank'] as const satisfies readonly DockAction['blocked'][];

/** The one line under the jobs: why not now, else what they do to the drying that goes on; null for none. */
function jobsLine(live: LivePayload, drying: boolean): MessageKey | null {
  const reason = REASONS.find((one) => jobsOf(live).some(({ blocked }) => blocked === one));
  return reason ? `device.${reason}` : drying ? 'device.drying_restarts' : null;
}

/** The columns that have something to show, moved up to the left where one before them has not. */
const columnsOf = (live: LivePayload, controls: boolean, form?: Form) =>
  (form === 'medium' ? TWO_COLUMNS : COLUMNS).map((sections) =>
    sections.flatMap((section): { section: SettingsSection; rows: DeviceSettingRow[] }[] => {
      if (section === 'maintenance') {
        return controls && jobsOf(live).length > 0 ? [{ section, rows: [] }] : [];
      }
      const rows = rowsOf(live, section);
      return rows.length > 0 ? [{ section, rows }] : [];
    }),
  ).filter((column) => column.length > 0);

/** Whether there is something to show, a setting or, with the controls, a job: the tab is there only then. */
export const hasSettings = (live: LivePayload, controls: boolean): boolean => columnsOf(live, controls).length > 0;

function listRow(row: DeviceSettingRow, reads: DeviceReads, pending: PendingSetting | null, t: Translate): ListRow {
  const stands = deviceRowStands(row, reads);
  return {
    key: row.key,
    label: deviceName(row.key, t),
    value: stands === 'value' ? deviceRowText(row, t, pending ?? undefined) : stands === 'reading' ? DASH : t('device.unread'),
    stands,
    options: deviceOptions(row, t).map((one) => ({ ...one, timed: takesTime(row.key, one.option) })),
    current: deviceValue(row)?.option ?? null,
    time: pending?.time ?? row.time,
    pending,
  };
}

export function SettingsPanel({ data, t, form }: PanelProps) {
  // Also with the controls hidden: the open tab shows the values, which the integration has to read.
  const reads = data.useDeviceSettings();
  const [open, setOpen] = useState<string | null>(null);
  const controls = data.controls ?? null;
  const notices = controls?.notices ?? [];
  const { live } = data;
  const columns = live.status === 'ready' ? columnsOf(live.data, controls !== null, form) : [];
  const shown = columns.flat().map(({ section }) => section).join(', ');
  useEffect(() => {
    console.debug('roborock-dashboard-card: settings: sections %s', shown || 'none');
  }, [shown]);
  if (live.status === 'error') {
    return <ErrorNotice code={live.code} t={t} />;
  }
  if (live.status !== 'ready' || columns.length === 0) {
    return <Notice>{t(live.status === 'loading' ? 'notice.loading' : 'notice.unavailable')}</Notice>;
  }

  const drying = data.facts.station.some((one) => one.action === 'dry' && one.on);
  const [list, stage, details] = columns.map((column) => ({
    name: column.map(({ section }) => t(`device.section_${section}`)).join(', '),
    sections: column.map(({ section, rows }) => (
      <Section key={section} class={`settings-${section}`} title={t(`device.section_${section}`)} icon={SECTION_ICON[section]}>
        {section === 'maintenance' ? (
          <DockJobs line={jobsLine(live.data, drying)} controls={controls!} t={t} />
        ) : (
          <SettingList
            t={t}
            rows={rows.map((row) =>
              listRow(row, reads, controls?.pendingSettings.get(rowKey({ group: 'dock', key: row.key })) ?? null, t),
            )}
            open={open}
            blocked={controls?.settingsBlocked('dock')}
            plain={controls === null}
            onOpen={setOpen}
            onChoose={(key, option, time) => controls?.chooseDevice('dock', key, option, time)}
            onRetry={reads.retry}
          />
        )}
      </Section>
    )),
  }));
  return (
    <>
      {notices.length > 0 && (
        <Section class="settings-notice" warning role="group" aria-label={t('tiles.warnings')}>
          <WarningList warnings={[]} notices={notices} t={t} />
        </Section>
      )}
      <PanelLayout
        name="settings"
        form={form}
        full={form === 'wide'}
        memory={data.photoChanges}
        scroll={{ list: list.name, stage: stage?.name, details: details?.name }}
        list={list.sections}
        stage={stage?.sections}
        details={details?.sections}
      />
    </>
  );
}
