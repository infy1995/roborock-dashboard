// The Clean section of "Now": the buttons that start, pause, resume and send the
// vacuum to the dock (data/controls.ts). One tree for every width: on a phone it
// is the row under the map (the stylesheet sets it apart), elsewhere the first
// block of List after the warnings, with the setting rows (ui/settings.tsx)
// above the buttons; on a phone the rows give way to the Settings line, the row of
// a Clean section of its own after the buttons, which opens the settings sheet
// (ui/settings-sheet.tsx): one tree, the stylesheet shows the rows or that section. The station's
// buttons (empty, wash, dry and their Stop) and the actions of a clean that runs
// (skip, emptying, washing, back to cleaning) are drawn by the same button, as the
// same pills, in the Dock section and in "This clean". While the cleaning order is edited, its section
// (ui/order-section.tsx) stands in the place of Clean, as does what Room settings open (ui/room-page.tsx:
// the suggestion for the rooms, the deletion of their settings) but on a phone, where the sheet holds it. The jobs of the dock (its tray, the
// vacuum's tank), each with what it does, are the same pills in Maintenance of Settings.
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusFirstIfLost, focusIfLost, held, holdsFocus, sectionFallbacks, useChoiceFocusFallback, useFocusFallback } from './focus';
import { HALTS, type ButtonKind, type ControlButton, type Controls, type StationAction, type StationButton } from '../data/controls';
import type { CleanAction } from '../data/clean-actions';
import type { CleaningPayload, LivePayload } from '../data/types';
import { cleanTarget, DOCK_TASK_WORDS } from '../format/labels';
import type { MessageKey, Translate } from '../i18n';
import { CURRENT_GROUP } from './group-list';
import { Icon, Spinner } from './icon';
import type { IconName } from './icons';
import { InfoLine } from './no-map-line';
import { onceHeld, usePress, useSwapGuard } from './press';
import { Section } from './section';
import { roomSettingsRow, startNote, zoneSettingsRow, type RoomsShown, type ZonesShown } from './room-settings';
import { suggestionPage, type Suggestion } from './room-advice';
import { RoomPageSection } from './room-page';
import { resetPage, type RoomReset } from './room-reset';
import { SettingRows, SettingsLine } from './settings';
import { RoomTabs, type RoomChoice } from './room-choice';
import { SettingsSheet } from './settings-sheet';
import type { Form } from './form';

const ICON_OF: Record<ButtonKind, IconName> = {
  clean: 'start',
  resume: 'start',
  pause: 'pause',
  dock: 'toDock',
  end: 'toDock',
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
  autofocus,
  halts = false,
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
  /** It takes the focus as its dialog opens. */
  autofocus?: boolean;
  /** It stops, pauses or sends the vacuum home: `useSwapGuard` (ui/press.ts) never drops its tap. */
  halts?: boolean;
  onPress(event: MouseEvent): void;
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
      autofocus={autofocus}
      data-halts={halts || undefined}
      onKeyDown={onceHeld}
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
  // It goes when the vacuum goes on patrol, is driven by hand or goes offline: a focus it had
  // goes to the section, which says so, never to another button, which a second Enter would press.
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(self, sectionFallbacks, (next) => [
    'roborock-dashboard-card: controls: the focused button went; the focus goes to %s',
    next ? (next.matches('.map-view') ? 'the map' : 'the Clean section') : 'nothing',
  ]);
  // Back to cleaning stands in Resume's place; as a pill of This clean it is no button of this kind.
  const main = button.kind === 'clean' || button.kind === 'resume' || button.kind === 'pause' || button.kind === 'back';
  return (
    <ActionButton
      class={`control ${main ? 'control-main' : 'control-secondary'} control-${button.kind}`}
      icon={ICON_OF[button.kind]}
      label={label}
      disabled={button.disabled}
      pending={pending}
      name={button.kind === 'dock' ? t('controls.dock') : undefined}
      buttonRef={self}
      halts={HALTS[button.kind]}
      onPress={() => controls.press(button.kind)}
    />
  );
}

const STATION_ICON: Record<StationAction, IconName> = { empty: 'dustEmpty', wash: 'mopWash', dry: 'mopDry' };

/** One pill of an action: of the dock, of the clean that runs, or of a wet-dry vacuum. */
export interface Pill {
  key: string;
  icon?: IconName;
  label: string;
  /** The Stop of what runs, or Clean this area: it takes the look of a pressed chip. */
  stop?: boolean;
  /** Whether it stops what runs. Never left out: a tap on such a pill always counts (`halts` of `ActionButton`). */
  halts: boolean;
  disabled: boolean;
  pending: boolean;
  /** Whether it was a Stop a moment ago, so that a press of it starts nothing. */
  justStopped?(): boolean;
  onPress(): void;
}

/**
 * A pill of a clean that runs, which may go while it has the focus (Skip with
 * no place known, the way back once the robot cleans): the focus then goes to
 * the first pill left, else to the main button.
 */
function CleanPill(props: Omit<Parameters<typeof ActionButton>[0], 'buttonRef'>) {
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(
    self,
    (root) => [
      ...root.querySelectorAll<HTMLElement>('.this-clean .station-action'),
      root.querySelector<HTMLElement>('.control-main'),
      ...sectionFallbacks(root),
    ],
    (next) => [
      'roborock-dashboard-card: controls: the focused action went; the focus goes to %s',
      next ? (next.classList.contains('station-action') ? 'the next action' : 'the controls') : 'nothing',
    ],
  );
  return <ActionButton {...props} buttonRef={self} />;
}

/** A pill of the area being drawn, whose focus goes on as from the area (`choiceFallbacks`). */
function AreaPill(props: Omit<Parameters<typeof ActionButton>[0], 'buttonRef'>) {
  const self = useRef<HTMLButtonElement>(null);
  useChoiceFocusFallback(self, 'area', 'pill');
  return <ActionButton {...props} buttonRef={self} />;
}

/**
 * A pill of a job of the dock, which goes with the job or as its section moves to
 * another column: its focus goes to itself where it is again, else to the other
 * job, else to the shown group of settings, else to the open tab.
 */
function JobPill(props: Omit<Parameters<typeof ActionButton>[0], 'buttonRef'>) {
  const self = useRef<HTMLButtonElement>(null);
  const own = props.class.split(' ').find((name) => name.startsWith('action-'))!;
  useFocusFallback(
    self,
    (root) => [
      root.querySelector<HTMLElement>(`.dock-jobs .${own}`),
      root.querySelector<HTMLElement>('.dock-jobs .station-action'),
      root.querySelector<HTMLElement>(CURRENT_GROUP),
      root.querySelector<HTMLElement>('nav button[aria-current="page"]'),
    ],
    (next) => [
      'roborock-dashboard-card: settings: the focused job went; the focus goes to %s',
      next
        ? next.classList.contains('station-action')
          ? 'a job'
          : next.matches(CURRENT_GROUP)
            ? 'the current group'
            : 'the current tab'
        : 'nothing',
    ],
  );
  return <ActionButton {...props} buttonRef={self} />;
}

/**
 * A pill of the dock of a wet-dry vacuum, which goes as what the dock does changes: its
 * focus goes to the first button of the same section, else to the row of the dock program,
 * where that is no button.
 */
function WetDryPill(props: Omit<Parameters<typeof ActionButton>[0], 'buttonRef'>) {
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(
    self,
    (root) => [
      root.querySelector<HTMLElement>('.wet-dry-dock button'),
      held(root, '.wet-dry-dock .wet-dry-program:not(button)'),
    ],
    (next) => [
      'roborock-dashboard-card: controls: the focused button of the dock went; the focus goes to %s',
      next ? (next.matches('.wet-dry-program') ? 'the dock program' : 'the first button') : 'nothing',
    ],
  );
  return <ActionButton {...props} buttonRef={self} />;
}

/** What draws a pill, by what it is of; all but those of the robot's dock keep the focus when they go. */
const PILL_VIEW = { dock: ActionButton, clean: CleanPill, area: AreaPill, job: JobPill, wetDry: WetDryPill };

/** One pill, drawn by what it is of. Its taps go through the `useStopGuard` of what holds it. */
function PillView({ pill, of }: { pill: Pill; of: keyof typeof PILL_VIEW }) {
  const View = PILL_VIEW[of];
  const { key, stop, halts, icon, label, disabled, pending, onPress } = pill;
  return (
    <View
      class={`control control-secondary station-action action-${key}${stop ? ' station-stop' : ''}`}
      size={18}
      {...{ icon, label, halts, disabled, pending, onPress }}
    />
  );
}

/**
 * A pill turns from an action into its Stop and back under the finger, so a tap
 * counts for what the pill was as it went down: a click of a pill that changed
 * since is ignored, and so are the second click of a double tap on a Stop (also
 * where another pill took its place) and a key that repeats. A press just after
 * the Stop went starts nothing either (`justStopped` of the controls, which know it
 * wherever the pill stands now).
 */
function useStopGuard(pills: readonly Pill[]) {
  const justStopped = (button: Element) =>
    !isStop(button) && pills.find((one) => button.classList.contains(`action-${one.key}`))?.justStopped?.() === true;
  const stopped = useRef(false);
  const isStop = (button: Element) => button.classList.contains('station-stop');
  const { handlers, pressed } = usePress((button) => ({ stop: isStop(button), early: justStopped(button) }));
  return {
    ...handlers,
    onClickCapture: (event: MouseEvent) => {
      const own = pressed(event)?.was ?? null;
      const button = (event.target as Element).closest('button');
      if (!button) {
        return;
      }
      const stop = isStop(button);
      const changed = own !== null && own.stop !== stop;
      const early = own ? own.early : justStopped(button);
      const again = event.detail > 1 && stopped.current;
      if (event.detail <= 1) {
        stopped.current = changed ? own.stop : stop;
      }
      const why = changed ? 'its button changed' : again ? 'a second one after Stop' : early ? 'its Stop just went' : null;
      if (why) {
        console.debug('roborock-dashboard-card: controls: a tap ignored (%s)', why);
        event.stopPropagation();
      }
    },
  };
}

/** The wrapping row of the pills of actions. */
export function ActionPills({ pills, of }: { pills: readonly Pill[]; of: keyof typeof PILL_VIEW }) {
  const guard = useStopGuard(pills);
  return (
    <div class="station-actions" {...guard}>
      {pills.map((pill) => (
        <PillView key={pill.key} pill={pill} of={of} />
      ))}
    </div>
  );
}

/** The pill of a dock action, its Stop while the dock does it; that of a wash which is a job of the dock's own says only Stop. */
function dockPill(action: StationAction, running: boolean, disabled: boolean, controls: Controls, t: Translate): Pill {
  return {
    key: action,
    icon: running ? 'stop' : STATION_ICON[action],
    label: t(
      running && action === 'wash' && controls.dockTask
        ? 'controls.stop'
        : (`controls.${running ? 'stop_' : ''}${action}` satisfies MessageKey),
    ),
    stop: running,
    halts: running,
    disabled,
    pending: controls.pending.has(action),
    justStopped: () => controls.justStopped(action),
    onPress: () => (running ? controls.stop(action) : controls.press(action)),
  };
}

/**
 * The station's buttons: Empty the bin, Wash the mop, Dry the mop, each turning
 * into its Stop while the dock does it. Placed by the Dock section of Now.
 */
export function StationButtons({ buttons, controls, t }: { buttons: readonly StationButton[]; controls: Controls; t: Translate }) {
  return (
    <ActionPills
      of="dock"
      pills={buttons.map((button) => dockPill(button.action, button.running, button.disabled, controls, t))}
    />
  );
}

/**
 * The jobs of the dock, each with what it does over its button, which is Stop
 * while the dock does it, under what happens then; `line` stands under them all.
 * One guard for all of them: a job may come under the finger as a Stop goes.
 */
export function DockJobs({ line, controls, t }: { line: MessageKey | null; controls: Controls; t: Translate }) {
  // Whichever of them it was the Stop of.
  const justStopped = () => controls.dockActions.some(({ key }) => controls.justStopped(key));
  const pills = controls.dockActions.map(({ key, running, disabled }) => ({
    key,
    icon: running ? ('stop' as const) : undefined,
    label: t(running ? 'controls.stop' : (`device.${key}` satisfies MessageKey)),
    stop: running,
    halts: running,
    disabled,
    pending: controls.pending.has(running ? 'wash' : key),
    justStopped,
    onPress: () => (running ? controls.stop('wash') : controls.runDockAction(key)),
  }));
  const guard = useStopGuard(pills);
  return (
    <div class="dock-jobs" {...guard}>
      {pills.map((pill) => (
        <div key={pill.key} class="dock-job">
          {pill.stop && <p>{t(DOCK_TASK_WORDS[pill.key])}</p>}
          <p class="control-note">{t(`device.${pill.key}_note` satisfies MessageKey)}</p>
          <PillView pill={pill} of="job" />
        </div>
      ))}
      {line && <p class="control-note">{t(line)}</p>}
    </div>
  );
}

/** What Skip says, by the place the vacuum is at. */
function skipLabel(live: LivePayload, t: Translate): string {
  const { kind, room } = cleanTarget(live, t);
  if (kind === 'zone') {
    return t('controls.skip_zone');
  }
  return kind === 'added' ? t('controls.skip_added') : t('controls.skip_room', { room: room! });
}

/** How Add an area opens its drawing: dimmed while the map cannot take one (its rooms are read, or it has no picture). */
export interface AddArea {
  disabled: boolean;
  open(): void;
}

/** The pill of an action of the clean; none for Add an area where the caller cannot draw one. */
function cleanPill(
  one: CleanAction & { disabled: boolean },
  live: LivePayload,
  controls: Controls,
  addArea: AddArea | undefined,
  t: Translate,
): Pill | null {
  switch (one.kind) {
    case 'add_area': {
      const disabled = one.disabled || !addArea || addArea.disabled;
      return addArea
        ? {
            key: one.kind,
            icon: 'addZone',
            label: t('area.add'),
            halts: false,
            disabled,
            pending: controls.pending.has(one.kind),
            onPress: () => {
              if (!disabled) {
                addArea.open();
              }
            },
          }
        : null;
    }
    case 'skip':
      return {
        key: one.kind,
        icon: 'skip',
        label: skipLabel(live, t),
        halts: false,
        disabled: one.disabled,
        pending: controls.pending.has(one.kind),
        onPress: () => controls.act('skip'),
      };
    case 'back':
      return {
        key: one.kind,
        icon: ICON_OF.back,
        label: t('controls.back'),
        halts: HALTS.back,
        disabled: one.disabled,
        pending: controls.pending.has(one.kind),
        onPress: () => controls.press('back'),
      };
    default:
      return dockPill(one.kind, one.running === true, one.disabled, controls, t);
  }
}

/**
 * The actions of the clean that runs, in "This clean", and, under Skip of the
 * only room of the clean, that the clean will end. Nothing without one.
 */
export function CleanPills({ live, controls, addArea, t }: { live: LivePayload; controls: Controls; addArea?: AddArea; t: Translate }) {
  const pills = controls.cleanActions.flatMap((one) => cleanPill(one, live, controls, addArea, t) ?? []);
  if (pills.length === 0) {
    return null;
  }
  const rooms = live.task_rooms;
  const only =
    pills.some((pill) => pill.key === 'skip') &&
    rooms?.length === 1 &&
    rooms[0] === live.room_id &&
    cleanTarget(live, t).kind === 'room';
  return (
    <>
      <ActionPills of="clean" pills={pills} />
      {only && <p class="control-note">{t('controls.only_room')}</p>}
    </>
  );
}

/**
 * The setting rows, the buttons and the note under them; on patrol and driven by hand a
 * sentence in place of the buttons, over the rows, which wait; nothing without a state,
 * and only the note for a vacuum core cannot reach, whatever settings are still
 * held. In an error the rows stay, dimmed.
 * `clean` is the text of Clean, which names what it cleans and the map where
 * there are several; `cleaning` the settings to show, and `onShown` hears
 * whether their rows can be seen, `onAskMode` a tap on the mode not read yet.
 * `roomSettings` are the settings of each room, where the mode uses them: a row after the others,
 * and a note under Clean of the rooms without; `zoneSettings` those of the drawn zones, in its place.
 * `vacuumFirst` are the days since the last clean, where mopping alone is worth a word over the buttons.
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
  roomSettings = null,
  zoneSettings = null,
  onShown,
  onAskMode,
  form = 'narrow',
  rooms = null,
  quietHours = null,
  vacuumFirst = null,
  order,
  editor,
  suggestion = null,
  reset = null,
}: {
  controls: Controls;
  clean: string;
  t: Translate;
  cleaning?: CleaningPayload | null;
  roomSettings?: RoomsShown | null;
  zoneSettings?: ZonesShown | null;
  onShown?: (shown: boolean) => void;
  onAskMode?: () => void;
  /** The card's form: the sheet and its line are for the phone forms only. */
  form?: Form;
  rooms?: RoomChoice | null;
  /** The hours of do not disturb, in which the vacuum may not go on with an unfinished clean by itself. */
  quietHours?: readonly [from: string, to: string] | null;
  vacuumFirst?: number | null;
  order?: { disabled: boolean; pending?: boolean; open(): void };
  editor?: (main: Ref<HTMLElement>, settings: Ref<HTMLElement>) => ComponentChildren;
  /** The open suggestion for the rooms: in the place of the section, on a phone of what the sheet holds. */
  suggestion?: Suggestion | null;
  /** The open deletion of the settings of the rooms, in the same place. */
  reset?: RoomReset | null;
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
  // What stands in the place of the section.
  const page = suggestion ? suggestionPage(suggestion, t) : reset ? resetPage(reset, t) : null;
  const editing = editor ? 'order' : page && !phone ? page.id : null;
  // Clean stands where the buttons of these did, on a phone also in the sheet, and theirs where the row was that opened them.
  useSwapGuard(editor ? 'order' : (page?.id ?? 'clean'), () => section.current ?? settingsSection.current);
  // Noted in a layout effect, in the commit that closes the dialog: its close event
  // can come before a passive effect, and `onClose` must find the note.
  useLayoutEffect(() => {
    // No sheet any more (read-only, unavailable): its dialog goes without a close event
    // that `onClose` would hear, so the note must not outlive it.
    // Nor where something else takes the place of the rows, which takes the focus itself.
    widened.current = editing === null && sheet && ((open && !phone) || widened.current);
  });
  useEffect(() => {
    // Nor under what takes the place of the section.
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
    // An open page of the rooms goes by their settings, as the rows do.
    report.current?.(rowsOn || sheetOpen || (editing !== null && editing !== 'order'));
  }, [rowsOn, sheetOpen, editing]);
  const wasEditing = useRef(editing);
  // Read while the editor is still on the page: the root it stands in, if the focus
  // leaves with it. The section may draw nothing afterwards.
  const leaving = useRef<ShadowRoot | null>(null);
  // The rows come back with the row open that the page was opened from.
  const back = useRef<'rooms' | null>(null);
  const openedFrom = useRef('.section-action');
  if (page) {
    openedFrom.current = page.from;
  }
  if (wasEditing.current && !editing) {
    back.current = wasEditing.current === 'order' ? null : 'rooms';
    const held = [section.current, settingsSection.current].find((one) => holdsFocus(one));
    leaving.current = held ? (held.getRootNode() as ShadowRoot) : null;
  }
  useLayoutEffect(() => {
    if (wasEditing.current === editing) {
      return;
    }
    const left = wasEditing.current;
    wasEditing.current = editing;
    // The one the form shows: on a phone the head of the other is hidden.
    const visible = phone ? settingsSection.current : section.current;
    if (editing) {
      if (visible) {
        visible.tabIndex = -1;
        focusIfLost(visible);
      }
    } else if (leaving.current) {
      const action = visible?.querySelector<HTMLElement>(left === 'order' ? '.section-action' : openedFrom.current);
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
    <RoomTabs choice={rooms} disabled={controls.choiceDisabled} t={t} />
  );
  const own =
    cleaning &&
    ((roomSettings && roomSettingsRow(roomSettings, controls, cleaning.editable, t)) ||
      (zoneSettings && zoneSettingsRow(zoneSettings, controls, t)));
  // Not in an error, whose start is core's.
  const start = main?.kind === 'clean' && !controls.blocked && roomSettings && startNote(roomSettings, rooms, controls.roomValues, t);
  const startLine = start && <p class="control-note">{start}</p>;
  // Over the buttons, and in the sheet over the settings: the mode is chosen there.
  const advice = vacuumFirst !== null && (
    <p class="control-note control-advice">{t('controls.vacuum_first', { n: vacuumFirst })}</p>
  );
  const rows = cleaning && (
    <SettingRows cleaning={cleaning} controls={controls} own={own} startOpen={back.current} t={t} onShown={setRowsOn} onAskMode={onAskMode} />
  );
  const line = cleaning && (
    <>
      <SettingsLine
        cleaning={cleaning}
        t={t}
        disabled={controls.settingsBlocked('cleaning')}
        suggesting={suggestion !== null}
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
          own={own}
          page={page}
          note={startLine}
          advice={advice}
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
      icon="cleaning"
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
  if (page && !phone) {
    return <RoomPageSection page={page} sectionRef={section} />;
  }
  // On a phone the section of the Settings line carries the title, where there is one:
  // the hidden one of the buttons would be read as a second section of the same name.
  const head = phone && settings ? {} : ({ icon: 'cleaning', title: t('controls.title') } as const);
  if (controls.note === 'patrol' || controls.note === 'by_hand') {
    return (
      <>
        <Section class="controls part-controls" {...head} sectionRef={section}>
          <InfoLine>{t(`controls.note_${controls.note}`)}</InfoLine>
          {rows}
        </Section>
        {settings}
      </>
    );
  }
  const note = controls.note && (
    <p class="control-note">
      {controls.note === 'unfinished_charging' && quietHours
        ? t('controls.note_unfinished_quiet', { from: quietHours[0], to: quietHours[1] })
        : t(`controls.note_${controls.note}` satisfies MessageKey)}
    </p>
  );
  if (!main && !dock) {
    return note ? (
      <Section class="controls part-controls" icon="cleaning" title={t('controls.title')} sectionRef={section}>
        {note}
      </Section>
    ) : null;
  }
  const text = (button: ControlButton): string =>
    button.kind === 'clean' ? clean : t(`controls.${button.kind}` satisfies MessageKey);
  return (
    <>
      <Section class="controls part-controls" {...head} action={phone ? undefined : action} sectionRef={section}>
        {tabs}
        {rows}
        {advice}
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
        {startLine}
        {note}
      </Section>
      {settings}
    </>
  );
}
