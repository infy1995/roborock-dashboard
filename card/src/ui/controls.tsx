// The Clean section of "Now": the buttons that start, pause, resume and send the
// vacuum to the dock (data/controls.ts). One tree for every width: on a phone it
// is the row under the map (the stylesheet sets it apart), elsewhere the first
// block of List after the warnings.
import type { ButtonKind, ControlButton, Controls } from '../data/controls';
import type { MessageKey, Translate } from '../i18n';
import { Icon } from './icon';
import type { IconName } from './icons';
import { Section } from './section';

const ICON_OF: Record<ButtonKind, IconName> = {
  clean: 'start',
  resume: 'start',
  pause: 'pause',
  // The dock is the station: the glyph of its section.
  dock: 'station',
  end: 'station',
};

/** A button waits for core's state: a ring that turns where its icon stood. */
function Spinner() {
  return (
    <svg class="icon control-spinner" viewBox="0 0 24 24" width={20} height={20} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="2.5" />
      <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
    </svg>
  );
}

function ControlButtonView({
  button,
  pending,
  label,
  controls,
  t,
}: {
  button: ControlButton;
  pending: boolean;
  label: string;
  controls: Controls;
  t: Translate;
}) {
  const main = button.kind === 'clean' || button.kind === 'resume' || button.kind === 'pause';
  // A button is never `disabled`: that would take the focus away from the one
  // that was just pressed. The tap of a disabled one does nothing.
  return (
    <button
      type="button"
      class={`control ${main ? 'control-main' : 'control-secondary'} control-${button.kind}`}
      aria-disabled={button.disabled || undefined}
      aria-busy={pending || undefined}
      aria-label={button.kind === 'dock' ? t('controls.dock') : undefined}
      onClick={() => controls.press(button.kind)}
    >
      {pending ? <Spinner /> : <Icon name={ICON_OF[button.kind]} size={20} />}
      <span class="control-label">{label}</span>
    </button>
  );
}

/**
 * The buttons; nothing where the state has none (an error, no state). `clean`
 * is the text of Clean, which names what it cleans and the map where there are
 * several.
 */
export function ControlsSection({ controls, clean, t }: { controls: Controls; clean: string; t: Translate }) {
  const { main, dock } = controls.buttons;
  if (!main && !dock) {
    // In an error nothing can start: the section stays, and says when Clean comes back.
    return controls.blocked ? (
      <Section class="controls part-controls" icon="start" title={t('controls.title')}>
        <p class="control-note">{t('controls.error')}</p>
      </Section>
    ) : null;
  }
  const text = (button: ControlButton): string =>
    button.kind === 'clean' ? clean : t(`controls.${button.kind}` satisfies MessageKey);
  return (
    <Section class="controls part-controls" icon="start" title={t('controls.title')}>
      <div class={`control-row${dock ? ` has-${dock.kind === 'dock' ? 'dock' : 'end'}` : ''}`}>
        {main && (
          <ControlButtonView
            key="main"
            button={main}
            pending={controls.pending.has(main.kind)}
            label={text(main)}
            controls={controls}
            t={t}
          />
        )}
        {dock && (
          <ControlButtonView
            key="dock"
            button={dock}
            pending={controls.pending.has(dock.kind)}
            label={text(dock)}
            controls={controls}
            t={t}
          />
        )}
      </div>
    </Section>
  );
}
