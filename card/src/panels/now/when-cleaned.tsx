// Under the map while its layer When cleaned is on: what the colours mean, and the button
// that chooses in Rooms those not cleaned for 7 days or more.
import { useRef } from 'preact/hooks';
import type { Loadable } from '../../data/hooks';
import type { StatisticsPayload } from '../../data/types';
import type { AgeStep } from '../../format/room-age';
import type { Translate } from '../../i18n';
import { ActionButton } from '../../ui/controls';
import { useSectionFocusFallback } from '../../ui/focus';
import { ErrorNotice } from '../../ui/notice';
import { AGE_COLOURS, NO_AGE_COLOURS } from '../../ui/room-choice';

const STEPS: readonly AgeStep[] = [0, 1, 2, 3];
const rgb = (colour: readonly number[]) => `rgb(${colour.join(' ')})`;
const [DARK, LIGHT] = NO_AGE_COLOURS.map(rgb);

/** `select`: what the button chooses; null where it is not offered. */
export function WhenCleaned({
  figures,
  select,
  t,
}: {
  figures: Loadable<StatisticsPayload>;
  select: { count: number; onPress(): void } | null;
  t: Translate;
}) {
  if (figures.status === 'error') {
    return <ErrorNotice code={figures.code} later t={t} />;
  }
  if (figures.status !== 'ready' || !figures.data.readable) {
    return (
      <p class="control-note map-note" role={figures.status === 'loading' ? undefined : 'alert'}>
        {t(figures.status === 'loading' ? 'notice.loading' : 'statistics.unreadable')}
      </p>
    );
  }
  return (
    <div class="when-cleaned">
      <div class="when-legend" role="group" aria-label={t('map.layer_cleaned')}>
        <span class="when-steps">
          {STEPS.map((step) => (
            <span key={step}>
              <i style={{ background: rgb(AGE_COLOURS[step]) }} />
              {t(`cleaned.step_${step}`)}
            </span>
          ))}
        </span>
        <span>
          <i style={{ background: `repeating-linear-gradient(135deg, ${DARK} 0 5px, ${LIGHT} 5px 9px)` }} />
          {t('statistics.no_data')}
        </span>
      </div>
      {select && <SelectButton {...select} t={t} />}
    </div>
  );
}

function SelectButton({ count, onPress, t }: { count: number; onPress(): void; t: Translate }) {
  const self = useRef<HTMLButtonElement>(null);
  useSectionFocusFallback(self, 'the button that selects the rooms not cleaned for 7 days');
  return (
    <ActionButton
      class="control control-secondary when-select"
      icon="chosen"
      label={t('cleaned.select', { count })}
      disabled={false}
      pending={false}
      buttonRef={self}
      onPress={onPress}
    />
  );
}
