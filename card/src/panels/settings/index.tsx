// "Settings": the settings of the vacuum and its dock, one group at a time (the dock,
// carpets, floors, the vacuum itself, its camera; `GroupList`), each in its sections; of the dock also Maintenance,
// the jobs it can be told to do (`DockJobs` of ui/controls.tsx; none with the controls
// hidden). The rows, their values and what they offer come with the live payload
// (data/device-settings.ts); opening a group has the integration read those of it that
// core does not have, as it comes on screen and on every return to the page.
// A choice is `controls.chooseDevice` (data/controls.ts).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import {
  DEVICE_GROUPS,
  DEVICE_SECTIONS,
  deviceBlockText,
  deviceName,
  deviceNote,
  deviceOptions,
  deviceRowStands,
  deviceRowText,
  deviceValue,
  isSlider,
  isSwitch,
  nearestStep,
  saysItself,
  timedForm,
  type DeviceReads,
  type DeviceSection,
} from '../../data/device-settings';
import type { PendingSetting } from '../../data/controls';
import { rowKey } from '../../data/setting-queue';
import type { DeviceSettingRow, DeviceSettingsGroup, DockAction, LivePayload } from '../../data/types';
import { DASH } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { DockJobs } from '../../ui/controls';
import type { Form } from '../../ui/form';
import { GroupList } from '../../ui/group-list';
import type { IconName } from '../../ui/icons';
import { ErrorNotice, Notice } from '../../ui/notice';
import { PanelLayout } from '../../ui/panel-layout';
import { Section } from '../../ui/section';
import { SettingList, type ListRow } from '../../ui/setting-list';
import { useVisible } from '../../ui/visible';
import { TabNotices } from '../../ui/warnings';

/** The sections: those of the settings, and the jobs of the dock. */
type SettingsSection = DeviceSection | 'maintenance';

const SECTION_ICON: Record<SettingsSection, IconName> = {
  washing: 'mopWash',
  emptying: 'dustEmpty',
  drying: 'mopDry',
  maintenance: 'maintenance',
  carpets: 'carpets',
  vacuuming: 'vacuumCarpets',
  driving: 'driving',
  thorough: 'thorough',
  avoiding: 'avoiding',
  sound: 'sound',
  buttons: 'buttons',
  battery: 'battery',
  quiet: 'quiet',
  recognition: 'recognition',
  camera_photos: 'photos',
};

type Columns = readonly (readonly SettingsSection[])[];

/** The columns of each group, each with its sections; a phone has them one after another. */
const COLUMNS: Record<DeviceSettingsGroup, Columns> = {
  dock: [['washing'], ['emptying', 'drying'], ['maintenance']],
  carpet: [['carpets'], ['vacuuming']],
  floor: [['driving'], ['thorough', 'avoiding']],
  // The quiet hours last: they grow as they are turned on, and move nothing else.
  robot: [['sound', 'buttons', 'battery'], ['quiet']],
  camera: [['recognition'], ['camera_photos']],
};
/** Those of the dock on a medium card, which has two. */
const DOCK_MEDIUM: Columns = [['washing'], ['emptying', 'drying', 'maintenance']];
/** Those of the dock on a wide card, two beside the list of groups. */
const DOCK_BESIDE_LIST: Columns = [['washing', 'maintenance'], ['emptying', 'drying']];

function columnsAt(group: DeviceSettingsGroup, form: Form | undefined, listed: boolean): Columns {
  if (group === 'dock' && form === 'medium') {
    return DOCK_MEDIUM;
  }
  return group === 'dock' && form === 'wide' && listed ? DOCK_BESIDE_LIST : COLUMNS[group];
}

/** The rows of a section that this vacuum has, in the card's order. */
function rowsOf(live: LivePayload, group: DeviceSettingsGroup, section: DeviceSection): DeviceSettingRow[] {
  const rows = live.device_settings?.[group]?.rows ?? [];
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
const columnsOf = (live: LivePayload, group: DeviceSettingsGroup, controls: boolean, form?: Form, listed = false) =>
  columnsAt(group, form, listed).map((sections) =>
    sections.flatMap((section): { section: SettingsSection; rows: DeviceSettingRow[] }[] => {
      if (section === 'maintenance') {
        return controls && jobsOf(live).length > 0 ? [{ section, rows: [] }] : [];
      }
      const rows = rowsOf(live, group, section);
      return rows.length > 0 ? [{ section, rows }] : [];
    }),
  ).filter((column) => column.length > 0);

/** The groups that have something to show, a setting or, with the controls, a job of the dock. */
const groupsOf = (live: LivePayload, controls: boolean): DeviceSettingsGroup[] =>
  DEVICE_GROUPS.filter((group) => columnsOf(live, group, controls).length > 0);

/** Whether a group has something to show: the tab is there only then. */
export const hasSettings = (live: LivePayload, controls: boolean): boolean => groupsOf(live, controls).length > 0;

/**
 * The group shown: the one chosen last for this vacuum, the first at first and where
 * the chosen one is not there. While there is none at all the last one stays, so that
 * its return asks for nothing again.
 */
function useGroup(data: PanelProps['data'], groups: readonly DeviceSettingsGroup[]) {
  const [, redraw] = useState(0);
  const chosen = data.settingsGroups.get(data.entityId) ?? DEVICE_GROUPS[0];
  const last = useRef(chosen);
  last.current = groups.includes(chosen) ? chosen : (groups[0] ?? last.current);
  const choose = (group: DeviceSettingsGroup) => {
    data.settingsGroups.set(data.entityId, group);
    redraw((count) => count + 1);
  };
  return [last.current, choose] as const;
}

/** Whether a row waits for something: not one that only shows its value, which nobody changes here. */
const waits = ({ blocked, value, options }: DeviceSettingRow) => !!blocked && (value === null || options.length > 0);

/** Whether only administrators may change these rows: said once, above all the sections. */
const forAdminsOnly = (rows: readonly DeviceSettingRow[]) => rows.some((row) => row.blocked === 'admins_only' && waits(row));

/** Why rows of a section wait, as its first one that does says; null where none does, or where it is said above the sections or at the row. */
function blockLine(rows: readonly DeviceSettingRow[], t: Translate): string | null {
  const first = rows.find((row) => waits(row) && !saysItself(row));
  return first && !forAdminsOnly(rows) ? deviceBlockText(first, t) : null;
}

/** What another choice of "On carpets" does to the rows that are there only with this one; null where it cannot be changed. */
function carpetsLine(live: LivePayload, t: Translate): string | null {
  const [mode] = rowsOf(live, 'carpet', 'carpets');
  const hides =
    mode?.value === 'vacuum' && !mode.blocked && deviceOptions(mode, t).length > 0 && rowsOf(live, 'carpet', 'vacuuming').length > 0;
  return hides ? t('device.carpet_mode_hides') : null;
}

function listRow(row: DeviceSettingRow, others: readonly DeviceSettingRow[], reads: DeviceReads, pending: PendingSetting | null, plain: boolean, t: Translate): ListRow {
  const stands = deviceRowStands(row, reads);
  return {
    key: row.key,
    kind: isSwitch(row.key) ? 'switch' : isSlider(row.key) ? 'slider' : 'list',
    label: deviceName(row.key, t),
    note: deviceNote(row.key, t, others),
    value: stands === 'value' ? deviceRowText(row, t, pending ?? undefined) : stands === 'reading' ? DASH : t('device.unread'),
    stands,
    options: deviceOptions(row, t).map((one) => ({ ...one, timed: timedForm(row.key, one.option) })),
    current: deviceValue(row)?.option ?? null,
    start: isSlider(row.key) ? nearestStep(row) : undefined,
    time: pending?.time ?? row.time,
    pending,
    blocked: !plain && waits(row),
    line: !plain && waits(row) && saysItself(row) ? deviceBlockText(row, t) : null,
  };
}

export function SettingsPanel(props: PanelProps) {
  const { live } = props.data;
  if (live.status === 'error') {
    return <ErrorNotice code={live.code} t={props.t} />;
  }
  if (live.status !== 'ready') {
    return <Notice>{props.t('notice.loading')}</Notice>;
  }
  return <Settings {...props} live={live.data} />;
}

/**
 * The groups and their columns in one box, always there, so that it tells whether the
 * tab is on screen: only then are the values asked for.
 */
function Settings({ data, t, form, live }: PanelProps & { live: LivePayload }) {
  const [open, setOpen] = useState<string | null>(null);
  const controls = data.controls ?? null;
  const notices = controls?.notices ?? [];
  const groups = groupsOf(live, controls !== null);
  const [group, choose] = useGroup(data, groups);
  const listed = groups.length > 1;
  // Also with the controls hidden: the open group shows the values, which the integration has to read.
  const body = useRef<HTMLDivElement>(null);
  const reads = data.useDeviceSettings(group, useVisible(body));
  const columns = columnsOf(live, group, controls !== null, form, listed);
  const all = columns.flat().flatMap(({ rows }) => rows);
  const shown = columns.flat().map(({ section }) => section).join(', ');
  useEffect(() => {
    console.debug('roborock-dashboard-card: settings: group %s, sections %s', group, shown || 'none');
  }, [group, shown]);
  // Not with the controls hidden: nobody changes anything there.
  const locked = controls !== null && forAdminsOnly(all);
  // Then the rows are read, not dimmed, as those of a card without the controls.
  const plain = controls === null || locked;
  useEffect(() => {
    if (locked) {
      console.debug('roborock-dashboard-card: settings: group %s: only an administrator may change it', group);
    }
  }, [group, locked]);
  // The open row goes with its group, and is closed when that one is shown again.
  useEffect(() => setOpen(null), [group]);
  // A group begins at its top, wherever the one before it was scrolled to.
  const zones = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    [...(zones.current?.children ?? [])].forEach((zone) => (zone.scrollTop = 0));
  }, [group]);

  const drying = data.facts.station.some((one) => one.action === 'dry' && one.on);
  const [list, stage, details] = columns.map((column) => ({
    name: column.map(({ section }) => t(`device.section_${section}`)).join(', '),
    sections: column.map(({ section, rows }) => (
      <Section key={section} class={`settings-${section}`} title={t(`device.section_${section}`)} icon={SECTION_ICON[section]}>
        {section === 'maintenance' ? (
          <DockJobs line={jobsLine(live, drying)} controls={controls!} t={t} />
        ) : (
          <SettingList
            t={t}
            rows={rows.map((row) =>
              listRow(row, all, reads, controls?.pendingSettings.get(rowKey({ group, key: row.key })) ?? null, plain, t),
            )}
            open={open}
            blocked={controls?.settingsBlocked(group)}
            line={controls ? blockLine(rows, t) : null}
            footer={controls && section === 'carpets' && !controls.settingsBlocked(group) ? carpetsLine(live, t) : null}
            plain={plain}
            // One not read can still be asked for by whoever may not change it.
            asks={controls !== null}
            onOpen={setOpen}
            onChoose={(key, option, time) => controls?.chooseDevice(group, key, option, time)}
            onRetry={reads.retry}
          />
        )}
      </Section>
    )),
  }));
  return (
    <>
      <TabNotices notices={notices} t={t} />
      <div ref={body} class={['settings-body', listed && 'grouped', locked && 'locked'].filter(Boolean).join(' ')}>
        {listed && <GroupList groups={groups} current={group} onSelect={choose} t={t} />}
        {locked && <p class="control-note">{t('device.admins_only')}</p>}
        {list ? (
          <PanelLayout
            name="settings"
            form={form}
            full={form === 'wide' && !listed}
            equal
            zonesRef={zones}
            memory={data.photoChanges}
            scroll={{ list: list.name, stage: stage?.name, details: details?.name }}
            list={list.sections}
            stage={stage?.sections}
            details={details?.sections}
          />
        ) : (
          <Notice>{t('notice.unavailable')}</Notice>
        )}
      </div>
    </>
  );
}
