// The steps of a clean of a wet-dry vacuum down a line, the oldest on top: the clean with its
// pauses, then the self-cleans and the dryings that belong to it. In the look of the robot's
// timeline.
import type { WetDrySession } from '../data/wet-dry';
import { formatTime, isoOf } from '../format/dates';
import { cleanStepLabel, cleanSteps, modeOfAll, stepLabel, type CleanStep, type Labelled, type WetDryStep } from '../format/wet-dry';
import type { Translate } from '../i18n';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

interface Row extends Labelled {
  key: string;
  /** Null for a start that nobody saw, which is no time to give. */
  time: number | null;
  icon: IconName;
  /** A cleaning, which the line tints as a start. */
  cleans: boolean;
}

const STEP_ICONS: Record<WetDrySession['kind'] | CleanStep['kind'], IconName> = {
  clean: 'cleaning', self_clean: 'mopWash', drying: 'mopDry', lifted: 'station', cleaning: 'cleaning', pause: 'pause',
};

const rowOf = (kind: keyof typeof STEP_ICONS, start: number, startUnknown: boolean, said: Labelled): Row => ({
  key: `${kind}-${start}`,
  time: startUnknown ? null : start,
  icon: STEP_ICONS[kind],
  cleans: kind === 'clean' || kind === 'cleaning',
  ...said,
});

/**
 * A clean that goes on, or one that was lifted off the dock or paused, by its parts; any
 * other session in one row. A clean that is over says its mode, unless that was changed
 * meanwhile, and that its end is not known; one that goes on tells its mode in "This clean".
 */
function rowsOf(session: WetDryStep, now: number, worked: number | null, t: Translate): Row[] {
  const { kind, end, lifted, pauses } = session;
  const open = end === null;
  if (kind !== 'clean' || (!open && lifted === null && pauses.length === 0)) {
    return [rowOf(kind, session.start, session.start_unknown, stepLabel(session, t))];
  }
  const steps = cleanSteps(session, now, worked);
  const first = steps.find((step) => step.kind === 'cleaning');
  return steps.map((step) => {
    const mode = step === first && !open ? modeOfAll(session, t) : null;
    const unknown = step.endUnknown ? t('wet_dry.end_unknown') : null;
    const value = [mode, unknown].filter((part) => part !== null).join(', ') || null;
    return rowOf(step.kind, step.start, step.startUnknown, { label: cleanStepLabel(step, t), value });
  });
}

export function WetDrySteps({
  steps,
  now,
  worked = null,
  t,
}: {
  steps: readonly WetDryStep[];
  /** The time at Home Assistant, in Unix seconds. */
  now: number;
  /** The time worked of a clean that goes on. */
  worked?: number | null;
  t: Translate;
}) {
  return (
    <ol class="timeline wet-dry-steps">
      {steps
        .flatMap((session) => rowsOf(session, now, worked, t))
        .map(({ key, time, icon, cleans, label, value }, index) => (
          // A clock set back may give two steps of one kind the same start.
          <li key={`${index}-${key}`}>
            <div class="step big">
              {time === null ? <span /> : <time dateTime={isoOf(time)!}>{formatTime(time)}</time>}
              <span class="marker" aria-hidden="true">
                <span class={cleans ? 'node start' : 'node other'}>
                  <Icon name={icon} size={16} />
                </span>
              </span>
              <span class="text">
                <span class="step-label">{label}</span>
                {value !== null && <span class="step-detail">{value}</span>}
              </span>
            </div>
          </li>
        ))}
    </ol>
  );
}
