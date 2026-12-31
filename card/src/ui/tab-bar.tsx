// The tabs of a card: one button for each, with its icon and its name.
import type { JSX } from 'preact';
import type { MessageKey, Translate } from '../i18n';
import { Icon } from './icon';
import type { IconName } from './icons';

export interface Tab<K extends string> {
  key: K;
  icon: IconName;
  titleKey: MessageKey;
}

/** The tabs in their order; `current` is the open one. */
export function TabBar<K extends string>({
  tabs,
  current,
  onSelect,
  t,
}: {
  tabs: readonly Tab<K>[];
  current: K;
  onSelect(key: K): void;
  t: Translate;
}): JSX.Element {
  return (
    <nav>
      {tabs.map(({ key, titleKey, icon }) => (
        <button key={key} type="button" aria-current={key === current ? 'page' : undefined} onClick={() => onSelect(key)}>
          <Icon name={icon} />
          <span class="tab-label">{t(titleKey)}</span>
        </button>
      ))}
    </nav>
  );
}
