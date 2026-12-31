// The settings of a wet-dry vacuum: what it does by itself.
import { settingName } from '../format/wet-dry';
import { FactList } from '../ui/blocks';
import { Section } from '../ui/section';
import type { WetDryCommands } from '../data/wet-dry-controls';
import type { PanelProps } from './panel';
import { ErrorSection } from './sections';

export function WetDrySettings(props: PanelProps & { controls: WetDryCommands }) {
  const { state, t } = props;
  return (
    <>
      <ErrorSection {...props} notice={null} />
      <Section title={t('tab.settings')} icon="settings">
        <FactList
          rows={(state.controls?.settings?.rows ?? []).map(({ key, value }) => [
            settingName(key, t),
            value === null ? '–' : typeof value === 'number' ? String(value) : t(value.on ? 'device.on' : 'device.off'),
          ])}
        />
      </Section>
    </>
  );
}
