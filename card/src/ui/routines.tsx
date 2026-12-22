// The Routines section of "Now", under Clean: a pill for each routine of the
// Roborock app (data/routines.ts). A tap is a call like Clean's (`useControls`):
// its ring, the other pills waiting, and no question first, as the pill names
// what it starts.
import { useRef } from 'preact/hooks';
import type { Controls } from '../data/controls';
import type { Routine } from '../data/routines';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';
import { sectionFallbacks, useFocusFallback } from './focus';
import { Section } from './section';

/** A pill that stays, else the Clean section, else the map. */
function pillFallbacks(root: Document | ShadowRoot): (HTMLElement | null)[] {
  return [...root.querySelectorAll<HTMLElement>('button.routine'), ...sectionFallbacks(root)];
}

/** One routine; going, alone or with the section, it hands on a focus it holds. */
function Pill({ entityId, name, controls }: Routine & { controls: Controls }) {
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(self, pillFallbacks, (next) => [
    'roborock-dashboard-card: routines: the focused routine went; the focus goes to %s',
    next
      ? next.classList.contains('routine')
        ? 'another routine'
        : next.classList.contains('map-view')
          ? 'the map'
          : 'the Clean section'
      : 'nothing',
  ]);
  return (
    <ActionButton
      buttonRef={self}
      class="control control-secondary routine"
      icon="start"
      size={18}
      label={name}
      disabled={controls.routines === 'disabled'}
      pending={controls.pendingRoutine === entityId}
      onPress={() => controls.pressRoutine(entityId)}
    />
  );
}

/** Nothing without routines, or where they are not offered: no empty frame. */
export function Routines({
  routines,
  controls,
  t,
}: {
  routines: readonly Routine[];
  controls: Controls;
  t: Translate;
}) {
  if (controls.routines === 'hidden' || routines.length === 0) {
    return null;
  }
  return (
    <Section class="routines part-routines" icon="routines" title={t('routines.title')}>
      <div class="station-actions">
        {routines.map(({ entityId, name }) => (
          <Pill key={entityId} entityId={entityId} name={name} controls={controls} />
        ))}
      </div>
    </Section>
  );
}
