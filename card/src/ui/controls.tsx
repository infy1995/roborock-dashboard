// The Clean section of "Now": the buttons that start, pause, resume and send the
// vacuum to the dock (data/controls.ts). One tree for every width: on a phone it
// is the row under the map (the stylesheet sets it apart), elsewhere the first
// block of List after the warnings, with the setting rows (ui/settings.tsx)
// above the buttons; on a phone the rows give way to the Settings line, the row of
// a Clean section of its own after the buttons, which opens the settings sheet
// (ui/settings-sheet.tsx): one tree, the stylesheet shows the rows or that section. The station's
// buttons (empty, wash, dry and their Stop) are drawn by the same button, in the
// Dock section. While the cleaning order is edited, its section
// (ui/order-section.tsx) stands in the place of Clean.
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusFirstIfLost, focusIfLost, holdsFocus, sectionFallbacks } from './focus';
import type { ButtonKind, ControlButton, Controls, StationAction, StationButton } from '../data/controls';
import type { CleaningPayload } from '../data/types';
import type { MessageKey, Translate } from '../i18n';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';
import { Section } from './section';
import { SettingRows, SettingsLine } from './settings';
import { RoomTabs, type RoomChoice } from './room-choice';
import { SettingsSheet } from './settings-sheet';
import type { Form } from './form';

const ICON_OF: Record<ButtonKind, IconName> = {
  clean: 'start',
  resume: 'start',
  pause: 'pause',
  // The dock is the station: the glyph of its section.
  dock: 'station',
  end: 'station',
  // It goes on with the clean, as Resume does.
  back: 'start',
};


/** The one button of the card's controls: its icon (a ring while it waits; none for Done of the zones), its name, and what a tap does. */
export function ActionButton({
  class: className,
  icon,
  size = 20,
  label,
  disabled,
  pending,
  name,
  buttonRef,
  onPress,
}: {
  class: string;
  icon?: IconName;
  size?: number;
  label: string;
  disabled: boolean;
  pending: boolean;
  /** A name of its own where the label is hidden (To the dock on a phone). */
  name?: string;
  /** The button, for one that keeps the focus when it goes (ui/zone-editor.tsx: ZoneTool). */
  buttonRef?: Ref<HTMLButtonElement>;
  onPress(): void;
}) {
  // A button is never `disabled`: that would take the focus away from the one
  // that was just pressed. The tap of a disabled one does nothing.
  return (
    <button
      ref={buttonRef}
      type="button"
      class={className}
      aria-disabled={disabled || undefined}
      aria-busy={pending || undefined}
      aria-label={name}
      onClick={onPress}
    >
      {pending ? <Spinner size={size} /> : icon && <Icon name={icon} size={size} />}
      <span class="control-label">{label}</span>
    </button>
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
  return (
    <ActionButton
      class={`control ${main ? 'control-main' : 'control-secondary'} control-${button.kind}`}
      icon={ICON_OF[button.kind]}
      label={label}
      disabled={button.disabled}
      pending={pending}
      name={button.kind === 'dock' ? t('controls.dock') : undefined}
      onPress={() => controls.press(button.kind)}
    />
  );
}

const STATION_ICON: Record<StationAction, IconName> = { empty: 'dustEmpty', wash: 'mopWash', dry: 'mopDry' };

/**
 * The station's buttons: Empty the bin, Wash the mop, Dry the mop, each turning
 * into its Stop while the dock does it. Placed by the Dock section of Now.
 */
export function StationButtons({ buttons, controls, t }: { buttons: readonly StationButton[]; controls: Controls; t: Translate }) {
  return (
    <div class="station-actions">
      {buttons.map((button) => (
        <ActionButton
          key={button.action}
          class={`control control-secondary station-action${button.running ? ' station-stop' : ''}`}
          icon={button.running ? 'stop' : STATION_ICON[button.action]}
          size={18}
          label={t(`controls.${button.running ? 'stop_' : ''}${button.action}` satisfies MessageKey)}
          disabled={button.disabled}
          pending={controls.pending.has(button.action)}
          onPress={() => controls.press(button.action)}
        />
      ))}
    </div>
  );
}

/**
 * The setting rows, the buttons and the note under them; nothing without a state,
 * and only the note for a vacuum core cannot reach, whatever settings are still
 * held. In an error the rows stay, dimmed.
 * `clean` is the text of Clean, which names what it cleans and the map where
 * there are several; `cleaning` the settings to show, and `onShown` hears
 * whether their rows can be seen, `onAskMode` a tap on the mode not read yet.
 * `rooms` is what Clean cleans: What to clean stands above the rows while the
 * vacuum can start a clean (on a phone in the section of the Settings line).
 * `order` is the action Order in the head of that section; `editor` draws the
 * editor of the order in the place of all of it, which takes the focus as it
 * opens and gives it back to Order as it closes.
 */
export function ControlsSection({
  controls,
  clean,
  t,
  cleaning = null,
  onShown,
  onAskMode,
  form = 'narrow',
  rooms = null,
  order,
  editor,
}: {
  controls: Controls;
  clean: string;
  t: Translate;
  cleaning?: CleaningPayload | null;
  onShown?: (shown: boolean) => void;
  onAskMode?: () => void;
  /** The card's form: the sheet and its line are for the phone forms only. */
  form?: Form;
  rooms?: RoomChoice | null;
  order?: { disabled: boolean; pending?: boolean; open(): void };
  editor?: (main: Ref<HTMLElement>, settings: Ref<HTMLElement>) => ComponentChildren;
}) {
  const { main, dock } = controls.buttons;
  // Whether the rows (wide and medium) can be seen; the open sheet counts as on screen too.
  const [rowsOn, setRowsOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [showing, setShowing] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const section = useRef<HTMLElement>(null);
  const settingsSection = useRef<HTMLElement>(null);
  // The Settings line is drawn in the phone forms only: a card that left them closes the sheet.
  const phone = form === 'narrow' || form === 'split';
  const widened = useRef(false);
  // The sheet is only for a vacuum whose settings can be changed, in a section that is shown.
  const sheet = !!cleaning && cleaning.editable && (!!main || !!dock);
  // A card that left the phone forms closes the sheet: the open state alone would keep it.
  const sheetOpen = open && sheet && phone;
  const editing = !!editor;
  // Noted in a layout effect, in the commit that closes the dialog: its close event
  // can come before a passive effect, and `onClose` must find the note.
  useLayoutEffect(() => {
    // No sheet any more (read-only, unavailable): its dialog goes without a close event
    // that `onClose` would hear, so the note must not outlive it.
    widened.current = open && sheet && !phone ? true : sheet ? widened.current : false;
  });
  useEffect(() => {
    // Nor under the editor of the order, which takes the place of the section.
    if (open && (!sheet || editing)) {
      setOpen(false);
    } else if (open && !phone) {
      // What opened it is gone from the page: the focus goes where its place is now, the rows.
      console.debug('roborock-dashboard-card: settings sheet: the card is wide now; closed');
      setOpen(false);
    }
  }, [open, sheet, phone, editing]);
  const report = useRef(onShown);
  report.current = onShown;
  useEffect(() => {
    report.current?.(rowsOn || sheetOpen);
  }, [rowsOn, sheetOpen]);
  const wasEditing = useRef(editing);
  // Read while the editor is still on the page: the root it stands in, if the focus
  // leaves with it. The section may draw nothing afterwards.
  const leaving = useRef<ShadowRoot | null>(null);
  if (wasEditing.current && !editing) {
    const held = [section.current, settingsSection.current].find((one) => holdsFocus(one));
    leaving.current = held ? (held.getRootNode() as ShadowRoot) : null;
  }
  useLayoutEffect(() => {
    if (wasEditing.current === editing) {
      return;
    }
    wasEditing.current = editing;
    // The one the form shows: on a phone the head of the other is hidden.
    const visible = phone ? settingsSection.current : section.current;
    if (editing) {
      if (visible) {
        visible.tabIndex = -1;
        focusIfLost(visible);
      }
    } else if (leaving.current) {
      const action = visible?.querySelector<HTMLElement>('.section-action');
      if (action) {
        action.focus();
      } else {
        focusFirstIfLost(sectionFallbacks(leaving.current));
      }
    }
  }, [editing]);
  useEffect(() => () => report.current?.(false), []);
  // What to clean, only where Clean is offered (not while a clean is open); dimmed in an error.
  const tabs = rooms && main?.kind === 'clean' && (
    <RoomTabs choice={rooms} disabled={controls.settingsDisabled} t={t} />
  );
  const rows = cleaning && <SettingRows cleaning={cleaning} controls={controls} t={t} onShown={setRowsOn} onAskMode={onAskMode} />;
  const line = cleaning && (
    <>
      <SettingsLine
        cleaning={cleaning}
        t={t}
        disabled={controls.settingsDisabled}
        onOpen={() => {
          setShowing((count) => count + 1);
          setOpen(true);
        }}
      />
      {sheet && (
        <SettingsSheet
          dialogRef={dialog}
          wanted={sheetOpen}
          showing={showing}
          onClose={() => {
            setOpen(false);
            if (widened.current) {
              widened.current = false;
              section.current?.querySelector<HTMLElement>('button.setting-row')?.focus();
            }
          }}
          cleaning={cleaning}
          controls={controls}
          onAskMode={onAskMode}
          clean={
            // In an error the start is the section's alone, beside its note.
            main?.kind === 'clean' && !controls.blocked
              ? {
                  label: clean,
                  disabled: main.disabled,
                  pending: controls.pending.has('clean'),
                  press: () => controls.press('clean'),
                }
              : null
          }
          t={t}
        />
      )}
    </>
  );
  // On a phone the Settings line is the row of a Clean section of its own, framed as the
  // other sections, after the action row (the stylesheet hides it elsewhere, where the
  // rows are in the first section).
  // What to clean alone makes that section only where it is shown, on a phone.
  // Order stands over What to clean, in whichever section shows that.
  const action =
    tabs && order
      ? { label: t('order.title'), disabled: order.disabled, pending: order.pending, onClick: order.open }
      : undefined;
  const settings = (line || (tabs && phone)) && (
    <Section
      class="controls-settings part-settings"
      icon="start"
      title={t('controls.title')}
      action={phone ? action : undefined}
      sectionRef={settingsSection}
    >
      {tabs}
      {tabs && line && <hr class="clean-choice-divider" />}
      {line}
    </Section>
  );
  if (editor) {
    return <>{editor(section, settingsSection)}</>;
  }
  const note = controls.note && (
    <p class="control-note">{t(`controls.note_${controls.note}` satisfies MessageKey)}</p>
  );
  if (!main && !dock) {
    return note ? (
      <Section class="controls part-controls" icon="start" title={t('controls.title')} sectionRef={section}>
        {note}
      </Section>
    ) : null;
  }
  const text = (button: ControlButton): string =>
    button.kind === 'clean' ? clean : t(`controls.${button.kind}` satisfies MessageKey);
  return (
    <>
      <Section
        class="controls part-controls"
        icon="start"
        title={t('controls.title')}
        action={phone ? undefined : action}
        sectionRef={section}
      >
        {tabs}
        {rows}
        <div class={`control-row${main && dock ? ` has-${dock.kind === 'dock' ? 'dock' : 'end'}` : ''}`}>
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
        {note}
      </Section>
      {settings}
    </>
  );
}
