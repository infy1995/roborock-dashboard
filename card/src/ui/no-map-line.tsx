// The plain line with the info icon that stands in the place of something: of the
// buttons while the vacuum patrols or is driven by hand (ui/controls.tsx), and, as
// `NoMapLine`, in Stage where there is no map: "No map" of Now and "No map of this
// clean is kept" of History, as the boards draw them. And the line under the map
// that is there on patrol, of Now and Schedule alike.
import type { ComponentChildren } from 'preact';
import type { LivePayload } from '../data/types';
import type { Translate } from '../i18n';
import { Icon } from './icon';

export function InfoLine({ class: more = '', children }: { class?: string; children: ComponentChildren }) {
  return (
    <p class={`info-line ${more}`.trim()}>
      <Icon name="info" size={20} />
      <span>{children}</span>
    </p>
  );
}

export function NoMapLine({ children }: { children: ComponentChildren }) {
  return <InfoLine class="no-map">{children}</InfoLine>;
}

/** Under the picture of the map from before a patrol, for as long as the integration keeps it, also after the patrol. */
export function MapNote({ live, t }: { live: Pick<LivePayload, 'map_before_patrol'>; t: Translate }) {
  return live.map_before_patrol ? <p class="control-note map-note">{t('now.map_before_patrol')}</p> : null;
}
