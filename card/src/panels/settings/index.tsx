// "Settings": the settings of the vacuum and its dock, one group at a time (the dock,
// carpets, floors, the vacuum itself, its camera; `GroupList`), each in its sections, and as the last group
// Maintenance, on every vacuum: its parts (parts.tsx) and the jobs its dock can be told to do (`DockJobs` of
// ui/controls.tsx; none with the controls hidden). The rows, their values and what they offer come with the live payload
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
  type SettingsGroup,
} from '../../data/device-settings';
import type { PendingSetting } from '../../data/controls';
import { rowKey } from '../../data/setting-queue';
import type { DeviceSettingRow, DockAction, LivePayload } from '../../data/types';
import { DASH } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { DockJobs } from '../../ui/controls';
import { GroupList } from '../../ui/group-list';
import type { IconName } from '../../ui/icons';
import { ErrorNotice, Notice } from '../../ui/notice';
import { PanelLayout } from '../../ui/panel-layout';
import { Section } from '../../ui/section';
import { SettingList, type ListRow } from '../../ui/setting-list';
import { useVisible } from '../../ui/visible';
import { TabNotices } from '../../ui/warnings';
import { Parts, partsToShow } from './parts';

/** The sections: those of the settings, and the two of Maintenance. */
type SettingsSection = DeviceSection | 'parts' | 'dock_jobs';

const SECTION_ICON: Record<Exclude<SettingsSection, 'parts'>, IconName> = {
  washing: 'mopWash',
  emptying: 'dustEmpty',
  drying: 'mopDry',
  dock_jobs: 'station',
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

/** The two columns of each group, each with its sections; a phone has them one after another. */
const COLUMNS: Record<SettingsGroup, Columns> = {
  dock: [['washing'], ['emptying', 'drying']],
  carpet: [['carpets'], ['vacuuming']],
  floor: [['driving'], ['thorough', 'avoiding']],
  // The quiet hours last: they grow as they are turned on, and move nothing else.
  robot: [['sound', 'buttons', 'battery'], ['quiet']],
  camera: [['recognition'], ['camera_photos']],
  maintenance: [['parts'], ['dock_jobs']],
};

/** The rows of a section that this vacuum has, in the card's order. */
function rowsOf(live: LivePayload, group: SettingsGroup, section: DeviceSection): DeviceSettingRow[] {
  const rows = (group !== 'maintenance' && live.device_settings?.[group]?.rows) || [];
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

/** The columns that have something to show, moved up to the left where one before them has not. The parts always have: also that they are not known. */
const columnsOf = (live: LivePayload, group: SettingsGroup, controls: boolean) =>
  COLUMNS[group].map((sections) =>
    sections.flatMap((section): { section: SettingsSection; rows: DeviceSettingRow[] }[] => {
      if (section === 'parts' || section === 'dock_jobs') {
        return section === 'parts' || (controls && jobsOf(live).length > 0) ? [{ section, rows: [] }] : [];
      }
      const rows = rowsOf(live, group, section);
      return rows.length > 0 ? [{ section, rows }] : [];
    }),
  ).filter((column) => column.length > 0);

/** The groups that have something to show: those with a setting, and always Maintenance. */
const groupsOf = (live: LivePayload, controls: boolean): SettingsGroup[] =>
  [...DEVICE_GROUPS, 'maintenance' as const].filter((group) => columnsOf(live, group, controls).length > 0);

/**
 * The group shown: the one chosen last for this vacuum, the first at first and where
 * the chosen one is not there.
 */
function useGroup(data: PanelProps['data'], groups: readonly SettingsGroup[]) {
  const [, redraw] = useState(0);
  const chosen = data.settingsGroups.get(data.entityId);
  const choose = (group: SettingsGroup) => {
    data.settingsGroups.set(data.entityId, group);
    redraw((count) => count + 1);
  };
  return [chosen && groups.includes(chosen) ? chosen : groups[0]!, choose] as const;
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
function Settings({ data, t, language, form, live }: PanelProps & { live: LivePayload }) {
  const [open, setOpen] = useState<string | null>(null);
  const controls = data.controls ?? null;
  const groups = groupsOf(live, controls !== null);
  const [group, choose] = useGroup(data, groups);
  const listed = groups.length > 1;
  // Also with the controls hidden: the open group shows the values, which the integration has to read.
  const body = useRef<HTMLDivElement>(null);
  const visible = useVisible(body);
  // Maintenance asks the vacuum for nothing: the parts are core's.
  const asked = group === 'maintenance' ? DEVICE_GROUPS[0]! : group;
  const reads = data.useDeviceSettings(asked, visible && group !== 'maintenance');
  // A reset that did not go through is said once, at the row of its part.
  const failed = group === 'maintenance' ? controls?.resetNotice?.part : undefined;
  const atRow = failed !== undefined && partsToShow(data.facts.parts, data.facts.partsUnread).some((part) => part.key === failed);
  const notices = (atRow ? controls?.otherNotices : controls?.notices) ?? [];
  const columns = columnsOf(live, group, controls !== null);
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

  const titleOf = (section: SettingsSection) => t(section === 'parts' ? 'tiles.parts' : `device.section_${section}`);
  const drying = data.facts.station.some((one) => one.action === 'dry' && one.on);
  const [list, stage] = columns.map((column) => ({
    name: column.map(({ section }) => titleOf(section)).join(', '),
    sections: column.map(({ section, rows }) => section === 'parts' ? (
      <Parts key={section} parts={data.facts.parts} unread={data.facts.partsUnread} controls={controls} t={t} language={language} tray={live.dock_tray === true} />
    ) : (
      <Section key={section} class={`settings-${section}`} title={titleOf(section)} icon={SECTION_ICON[section]}>
        {section === 'dock_jobs' ? (
          <DockJobs line={jobsLine(live, drying)} controls={controls!} t={t} />
        ) : (
          <SettingList
            t={t}
            rows={rows.map((row) =>
              listRow(row, all, reads, controls?.pendingSettings.get(rowKey({ group: asked, key: row.key })) ?? null, plain, t),
            )}
            open={open}
            blocked={controls?.settingsBlocked(asked)}
            line={controls ? blockLine(rows, t) : null}
            footer={controls && section === 'carpets' && !controls.settingsBlocked(asked) ? carpetsLine(live, t) : null}
            plain={plain}
            // One not read can still be asked for by whoever may not change it.
            asks={controls !== null}
            onOpen={setOpen}
            onChoose={(key, option, time) => controls?.chooseDevice(asked, key, option, time)}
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
        <PanelLayout
          name="settings"
          form={form}
          equal
          zonesRef={zones}
          memory={data.photoChanges}
          scroll={{ list: list!.name, stage: stage?.name }}
          list={list!.sections}
          stage={stage?.sections}
          details={null}
        />
      </div>
    </>
  );
}
