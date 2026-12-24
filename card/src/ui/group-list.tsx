// The list of the groups of settings (the boards settings-*): one element at every
// width, which the stylesheet places beside the sections or above them.
import { useRef } from 'preact/hooks';
import type { DeviceSettingsGroup } from '../data/types';
import type { Translate } from '../i18n';
import { useFocusFallback } from './focus';
import { Icon } from './icon';
import type { IconName } from './icons';

const GROUP_ICON: Record<DeviceSettingsGroup, IconName> = {
  dock: 'station',
  carpet: 'carpets',
  floor: 'floors',
  robot: 'vacuum',
  camera: 'camera',
};

/** Finds the button of the shown group, which takes the focus of what went with another group. */
export const CURRENT_GROUP = '.group-button[aria-current]';

function GroupButton({
  group,
  current,
  onSelect,
  t,
}: {
  group: DeviceSettingsGroup;
  current: boolean;
  onSelect(group: DeviceSettingsGroup): void;
  t: Translate;
}) {
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(
    self,
    (root) => [root.querySelector<HTMLElement>(CURRENT_GROUP), root.querySelector<HTMLElement>('nav button[aria-current="page"]')],
    (next) => [
      'roborock-dashboard-card: settings: the focused group %s went; the focus goes to %s',
      group,
      next ? (next.matches(CURRENT_GROUP) ? 'the current group' : 'the current tab') : 'nothing',
    ],
  );
  return (
    <button
      type="button"
      class="group-button"
      aria-current={current ? 'true' : undefined}
      ref={self}
      onClick={() => onSelect(group)}
    >
      <Icon name={GROUP_ICON[group]} size={20} />
      {t(`device.group_${group}`)}
    </button>
  );
}

/**
 * The groups in their order, the shown one marked; a tap shows another one, and the
 * focus stays on it. A tap on the shown one is a choice too: it may only stand in for
 * one that is not there.
 */
export function GroupList({
  groups,
  current,
  onSelect,
  t,
}: {
  groups: readonly DeviceSettingsGroup[];
  current: DeviceSettingsGroup;
  onSelect(group: DeviceSettingsGroup): void;
  t: Translate;
}) {
  // By its role, not a `nav` element: that is the bar of the tabs, which the stylesheet knows by it.
  return (
    <div class="group-list" role="navigation" aria-label={t('tab.settings')}>
      {groups.map((group) => (
        <GroupButton key={group} group={group} current={group === current} onSelect={onSelect} t={t} />
      ))}
    </div>
  );
}
