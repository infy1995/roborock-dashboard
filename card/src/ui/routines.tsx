// The Routines section of "Now", under Clean: a pill for each routine of the
// Roborock app (data/routines.ts). A tap is a call like Clean's (`useControls`):
// its ring, the other pills waiting, and no question first, as the pill names
// what it starts.
import type { Controls } from '../data/controls';
import type { Routine } from '../data/routines';
import type { Translate } from '../i18n';
import { ActionButton } from './controls';
import { Section } from './section';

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
          <ActionButton
            key={entityId}
            class="control control-secondary routine"
            icon="start"
            size={18}
            label={name}
            disabled={controls.routines === 'disabled'}
            pending={controls.pendingRoutine === entityId}
            onPress={() => controls.pressRoutine(entityId)}
          />
        ))}
      </div>
    </Section>
  );
}
