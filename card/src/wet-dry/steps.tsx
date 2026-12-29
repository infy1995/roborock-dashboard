// The steps of a clean of a wet-dry vacuum down a line, the oldest on top: the clean, then
// the self-cleans and the dryings that belong to it. In the look of the robot's timeline.
import type { WetDrySession } from '../data/wet-dry';
import { formatTime, isoOf } from '../format/dates';
import { stepLabel } from '../format/wet-dry';
import type { Translate } from '../i18n';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

const STEP_ICONS: Record<WetDrySession['kind'], IconName> = { clean: 'cleaning', self_clean: 'mopWash', drying: 'mopDry' };

export function WetDrySteps({ steps, t }: { steps: readonly WetDrySession[]; t: Translate }) {
  return (
    <ol class="timeline wet-dry-steps">
      {steps.map((step) => {
        const { label, value } = stepLabel(step, t);
        return (
          <li key={`${step.kind}-${step.start}`}>
            <div class="step big">
              {/* The start that nobody saw is no time to give. */}
              {step.start_unknown ? <span /> : <time dateTime={isoOf(step.start)!}>{formatTime(step.start)}</time>}
              <span class="marker" aria-hidden="true">
                <span class={step.kind === 'clean' ? 'node start' : 'node other'}>
                  <Icon name={STEP_ICONS[step.kind]} size={16} />
                </span>
              </span>
              <span class="text">
                <span class="step-label">{label}</span>
                {value !== null && <span class="step-detail">{value}</span>}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
