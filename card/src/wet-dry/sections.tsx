// The sections of the card of a wet-dry vacuum. They show its state; the dock has buttons and its
// program, the suction and the water can be chosen, and the counter of a part can be reset.
// What is not known has no row, and a section without a row is left out.
import type { ComponentChildren, Ref } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  SETTINGS,
  type DryingName,
  type WetDryButton,
  type WetDryClean,
  type WetDryPart,
  type WetDrySession,
  type WetDryState,
} from '../data/wet-dry';
import { batteryText, type WetDryCommands, type WetDryRequest } from '../data/wet-dry-controls';
import { dayAndTime, isoOf } from '../format/dates';
import { capitalize, formatPercent, formatWhole } from '../format/values';
import {
  cleanHeadline,
  cleaningChoice,
  cleaningRows,
  cleaningSetting,
  dockMayStart,
  dryLabel,
  errorText,
  isFixedMode,
  lastCleanTitle,
  lastErrorLabel,
  modeLine,
  modeName,
  partName,
  programChoice,
  programLine,
  programSetting,
  runLabel,
  scheduleLine,
  selfCleanLabel,
  suctionText,
  thisCleanTitle,
  timeText,
  waterText,
  workedSeconds,
  type CleaningSetting,
  type Labelled,
} from '../format/wet-dry';
import type { MessageKey, Translate } from '../i18n';
import { FactList, PartItem, Stat, StatGrid } from '../ui/blocks';
import { Choice, ChoiceGroup } from '../ui/choice';
import { ActionPills, type Pill } from '../ui/controls';
import { CLEANING_PLACES, DOCK_PLACES, focusable, focusIfLost, holdsFocus, useWetDryFocusFallback } from '../ui/focus';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { PartList } from '../ui/part-list';
import { onceHeld } from '../ui/press';
import { Section } from '../ui/section';
import { SettingRow } from '../ui/setting-list';
import { StepsSection } from '../ui/timeline';
import { NoticeRow, WarningList, WarningRow } from '../ui/warnings';
import { isAway, isPaused, sceneOf } from './scene';
import { WetDrySteps } from './steps';

interface Shown {
  state: WetDryState;
  /** The time at Home Assistant, in Unix seconds. */
  now: number;
  t: Translate;
  language: string;
}

/**
 * What is wrong now and what to do, which goes with the error, and the `notice` of a request
 * whose own place is not on the card now.
 */
export function ErrorSection({ state, notice, t }: Shown & { notice: string | null }) {
  const text = isAway(state) ? null : errorText(state.error?.code ?? null, t);
  return text === null && notice === null ? null : (
    <Section class="now-warnings part-warnings" warning role="group" aria-label={t('tiles.warnings')}>
      <ul>
        {text && <WarningRow icon="warning" text={text.title} advice={text.advice ?? undefined} />}
        {notice !== null && <NoticeRow text={notice} />}
      </ul>
    </Section>
  );
}

/** A setting: its icon, its name and under it what it is set to. With `onTap` a button that opens it, else plain text. */
function SetRow({
  icon,
  label,
  value,
  class: name,
  open = false,
  rowRef,
  onTap,
}: Labelled & { icon: IconName; class?: string; open?: boolean; rowRef?: Ref<HTMLElement>; onTap?: () => void }) {
  const classes = name ? `wet-dry-set ${name}` : 'wet-dry-set';
  const head = (
    <>
      <Icon name={icon} size={24} />
      <span>
        <span class="wet-dry-set-name">{label}</span>
        {value !== null && <span class="wet-dry-set-value">{value}</span>}
      </span>
    </>
  );
  return onTap ? (
    <button ref={rowRef as Ref<HTMLButtonElement>} type="button" class={classes} aria-expanded={open} onKeyDown={onceHeld} onClick={onTap}>
      {head}
      <Icon name={open ? 'collapse' : 'next'} size={20} />
    </button>
  ) : (
    <div ref={rowRef as Ref<HTMLDivElement>} class={classes}>
      {head}
    </div>
  );
}

/** What a request left to say, at the place that it was tapped. */
const PlaceNotice = ({ text, t }: { text: string; t: Translate }) => (
  <div class="wet-dry-notice">
    <WarningList warnings={[]} notices={[text]} t={t} />
  </div>
);

/** The rows that open what stands under them: which of them do now, which one is open, and what opens another or closes it. */
export interface OpenRow<K extends string> {
  opens: readonly K[];
  open: K | null;
  setOpen(open: K | null): void;
}

/**
 * The open row, kept above the zones: its section moves from one to another as the card takes another
 * width. It closes once it does not open any more, or what it was opened for (`of`) changed.
 */
function useOpenRow<K extends string>(opens: readonly K[], nameOf: (row: K) => string, of = ''): OpenRow<K> {
  const [opened, setOpened] = useState<{ row: K; of: string } | null>(null);
  const open = opened && opened.of === of && opens.includes(opened.row) ? opened.row : null;
  useLayoutEffect(() => {
    if (opened && open === null) {
      console.debug('roborock-dashboard-card: controls: the open %s closed (nothing to change now)', nameOf(opened.row));
      setOpened(null);
    }
  }, [opened, open]);
  return { opens, open, setOpen: (row) => setOpened(row && { row, of }) };
}

/**
 * A row that opens what stands under itself while it `opens`, else plain text, with what the last
 * change left to say between the two. It stays open after a choice; a second tap and Esc close it. As it
 * opens it is scrolled into view where it is not whole in it, at once and no further than that.
 * A tap on what it moves is judged by the guard of the panel.
 */
function OpeningRow<K extends string>({
  class: name,
  id,
  what,
  places,
  rows: { opens, open, setOpen },
  row,
  notice,
  children,
  t,
}: {
  class: string;
  id: K;
  /** Its name in the log. */
  what: string;
  /** Where its focus goes once the row went. */
  places: Parameters<typeof useWetDryFocusFallback>[2];
  rows: OpenRow<K>;
  /** The row itself. Without `onTap` it is plain text. */
  row(state: { open: boolean; rowRef: Ref<HTMLElement>; onTap?: () => void }): ComponentChildren;
  notice: string | null;
  children: ComponentChildren;
  t: Translate;
}) {
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const isOpen = open === id;
  // What had the focus may go: a choice as the row closes, the row as it becomes plain text or a button again.
  const focusWasIn = holdsFocus(box.current);
  useLayoutEffect(() => {
    if (focusWasIn) {
      focusIfLost(focusable(head.current!));
    }
  });
  useWetDryFocusFallback(box, what, places);
  // What opens may be under the edge of the screen. Not once more as it is drawn in another zone.
  const wasOpen = useRef(isOpen);
  useLayoutEffect(() => {
    if (isOpen && !wasOpen.current) {
      // Not in jsdom.
      box.current!.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }
    wasOpen.current = isOpen;
  }, [isOpen]);
  return (
    <div
      class={name}
      ref={box}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isOpen) {
          event.stopPropagation();
          head.current!.focus();
          setOpen(null);
        }
      }}
    >
      {row({ open: isOpen, rowRef: head, onTap: opens.includes(id) ? () => setOpen(isOpen ? null : id) : undefined })}
      {notice !== null && <PlaceNotice text={notice} t={t} />}
      {children}
    </div>
  );
}

/** How each button of the dock looks. What `halts` ends or holds what runs; a `stop` also has the look of one. */
const BUTTONS: Record<WetDryButton['action'], { label: MessageKey; icon: IconName; halts: boolean; stop?: boolean }> = {
  start_self_clean: { label: 'wet_dry.self_clean', icon: 'mopWash', halts: false },
  pause_self_clean: { label: 'controls.pause', icon: 'pause', halts: true },
  resume_self_clean: { label: 'controls.resume', icon: 'start', halts: false },
  stop_self_clean: { label: 'controls.stop', icon: 'stop', halts: true, stop: true },
  start_drying: { label: 'wet_dry.dry', icon: 'mopDry', halts: false },
  stop_drying: { label: 'controls.stop_dry', icon: 'stop', halts: true, stop: true },
};

const whyId = (index: number) => `wet-dry-why-${index}`;

/** Why the battery holds the button back; null for one that it does not. */
const whyOf = ({ action, blocked, needs }: WetDryButton, t: Translate): string | null =>
  blocked && batteryText(action, blocked, needs, t);

/**
 * The pills of the dock: one that is blocked waits, described by its sentence among the `reasons`,
 * as all of them do while a request is on its way.
 */
const dockPills = ({ buttons, pending, send }: WetDryCommands, reasons: readonly string[], t: Translate): Pill[] =>
  buttons.map((button) => {
    const { action, blocked } = button;
    const { label, ...look } = BUTTONS[action];
    const disabled = pending !== null || blocked !== null;
    return {
      key: action,
      ...look,
      label: t(label),
      disabled,
      describedBy: blocked ? whyId(reasons.indexOf(whyOf(button, t)!)) : undefined,
      pending: pending?.action === action,
      onPress: () => {
        if (!disabled) {
          send({ action });
        }
      },
    };
  });

/** The settings of the dock program that this model lets choose from, each with its values and whether it may be changed now. */
function offeredSettings({ controls }: WetDryState) {
  const program = controls?.program;
  return SETTINGS.map((setting) => ({
    setting,
    values: (program?.choices[setting] ?? []) as readonly (number | DryingName)[],
    editable: program?.editable.includes(setting) === true,
  })).filter(({ values }) => values.length > 0);
}

const PROGRAM_WHY = 'wet-dry-why-program';

/**
 * The open program: each setting with its choices, and what a change is for. One that cannot be changed in
 * what the dock does now waits, with the reason under the last of them. A user who may not change
 * the program gets that sentence alone.
 */
function ProgramChoices({ state, controls, t }: { state: WetDryState; controls: WetDryCommands; t: Translate }) {
  const { locked, next_time: nextTime } = state.controls!.program;
  if (locked) {
    return (
      <div class="wet-dry-choices">
        <p class="control-note">{t('wet_dry.admins_only')}</p>
      </div>
    );
  }
  const { pending } = controls;
  const offered = offeredSettings(state);
  const lastHeld = nextTime ? offered.filter(({ editable }) => !editable).at(-1) : undefined;
  return (
    <div class="wet-dry-choices">
      {offered.map(({ setting, values, editable }) => {
        const held = state.program?.[setting] ?? null;
        const off = pending !== null || !editable;
        const waits = pending?.action === 'set_program' && pending.setting === setting ? pending : null;
        const label = programSetting(setting, t);
        return [
          <ChoiceGroup key={setting} label={label} off={off} pending={waits !== null}>
            <Choice
              // A drying is an object, so each value goes by its JSON.
              options={values.map((value) => ({ value: JSON.stringify(value), text: programChoice(setting, value, t) }))}
              pressed={held === null ? null : JSON.stringify(held)}
              name={label}
              off={off}
              pending={waits && { option: JSON.stringify(waits.value), sending: true }}
              describedBy={lastHeld && !editable ? PROGRAM_WHY : undefined}
              onChoose={(chosen) => {
                if (chosen !== JSON.stringify(held)) {
                  // The value is one of this setting, which its type does not tell here.
                  controls.send({ action: 'set_program', setting, value: JSON.parse(chosen), seen: held } as WetDryRequest);
                }
              }}
            />
          </ChoiceGroup>,
          lastHeld?.setting === setting && (
            <p key="why" id={PROGRAM_WHY} class="control-note">
              {t('wet_dry.next_time_only')}
            </p>
          ),
        ];
      })}
      {/* The drying after this self-clean may go by a new value already. */}
      {(!nextTime || offered.some(({ setting, editable }) => editable && setting !== 'drying')) && (
        <p class="control-note">{t(nextTime ? 'wet_dry.next_time' : 'wet_dry.also_used')}</p>
      )}
    </div>
  );
}

/** What the program is set to; null where its row does not stand: nothing is known of it, or the vacuum dries. */
const shownProgram = (state: WetDryState, t: Translate): string | null =>
  !isAway(state) && state.phase === 'drying' ? null : programLine(state.program, t);

/** Whether the row of the program is open: only while something may be changed, and the row and the dock (`hasDock`) stand. */
export function useOpenProgram(state: WetDryState, controls: WetDryCommands | null, hasDock: boolean, t: Translate): OpenRow<'program'> {
  const opens =
    hasDock && controls !== null && shownProgram(state, t) !== null && offeredSettings(state).some(({ editable }) => editable);
  return useOpenRow(opens ? ['program'] : [], () => 'dock program');
}

/**
 * The program of the dock: its row, which opens the choices under itself while something of it may
 * be changed, else plain text. It stays open after a choice (`useOpenProgram`).
 */
function DockProgram({
  state,
  controls,
  program,
  line,
  notice,
  t,
}: {
  state: WetDryState;
  controls: WetDryCommands | null;
  program: OpenRow<'program'>;
  /** What it is set to. */
  line: string;
  /** What the last change left to say. */
  notice: string | null;
  t: Translate;
}) {
  return (
    <OpeningRow
      class="wet-dry-program-box"
      id="program"
      what="dock program"
      places={DOCK_PLACES}
      rows={program}
      row={(head) => <SetRow class="wet-dry-program" icon="dockProgram" label={t('wet_dry.program')} value={line} {...head} />}
      notice={notice}
      t={t}
    >
      {program.open !== null && <ProgramChoices state={state} controls={controls!} t={t} />}
    </OpeningRow>
  );
}

/**
 * What the dock does or how the last drying ended, the error of before, its buttons with what the
 * last press left to say over them and why one waits under them (once where two wait for the same),
 * the schedule of the app while it is on, which this card only shows, and the program of the dock
 * with what its last change left to say.
 */
export function DockSection({
  state,
  controls,
  program: opened,
  now,
  t,
  language,
}: Shown & { controls: WetDryCommands | null; program: OpenRow<'program'> }) {
  const buttons = controls?.buttons ?? [];
  const { run } = state;
  const away = isAway(state);
  const does = away ? null : runLabel(state, now, t);
  const rows = [
    does ?? dryLabel(state.dry, now, t, language),
    away ? lastErrorLabel(state.error, now, t, language) : null,
  ].filter((row) => row !== null);
  const percent = does && run ? run.percent : null;
  const program = shownProgram(state, t);
  const schedule = scheduleLine(state.schedule, t, language);
  const said = controls?.notice ?? null;
  const ofProgram = said?.at === 'program' ? said.text : null;
  // That of the program stands here too where its row went.
  const notice = said?.at === 'dock' ? said.text : program === null ? ofProgram : null;
  const reasons = [...new Set(buttons.map((button) => whyOf(button, t)).filter((why) => why !== null))];
  return rows.length === 0 && program === null && schedule === null && buttons.length === 0 && notice === null ? null : (
    <Section class="station wet-dry-station wet-dry-dock" icon="station" title={t('tiles.station')}>
      {/* A run without its time or percent keeps its name. */}
      {rows.length > 0 && <FactList rows={rows.map(({ label, value }) => [label, value ?? ''])} />}
      {percent !== null && (
        <div class="progress-bar" aria-hidden="true" style={{ '--done': String(Math.min(Math.max(percent, 0), 100) / 100) }} />
      )}
      {notice !== null && <PlaceNotice text={notice} t={t} />}
      {controls && buttons.length > 0 && <ActionPills of="wetDry" pills={dockPills(controls, reasons, t)} />}
      {reasons.map((why, index) => (
        <p key={why} id={whyId(index)} class="control-note">{why}</p>
      ))}
      {schedule !== null && (
        <div class="wet-dry-schedule">
          <SetRow icon="schedule" label={t('wet_dry.schedule')} value={schedule} />
        </div>
      )}
      {program !== null && <DockProgram state={state} controls={controls} program={opened} line={program} notice={ofProgram} t={t} />}
    </Section>
  );
}

/** The rows of the suction and the water, and which of them is open. */
export interface OpenCleaning extends OpenRow<CleaningSetting> {
  /** The section that has them, or tells that they are fixed: Clean, or This clean in a pause; null where they do not stand. */
  place: 'clean' | 'this_clean' | null;
  /** The mode they belong to, where it has a row: in Clean, and in a pause of a clean that was in another mode. */
  mode: number | null;
  /** Nobody can choose them in this mode, which its row says. */
  fixed: boolean;
}

/**
 * Where the suction and the water stand as rows, under which mode, and which one is open. An
 * integration that knows no settings does not say why there are none. A row closes once it cannot be changed, with
 * another mode, to which its choice did not belong, or as the rows move to the other section.
 */
export function useOpenCleaning(state: WetDryState, controls: WetDryCommands | null): OpenCleaning {
  const told = controls && state.model.adjustable ? state.controls : null;
  const cleaning = told?.cleaning ?? null;
  const now = cleaning?.mode ?? state.mode?.mode ?? null;
  const inClean = sceneOf(state).mode;
  // The mode can be changed on the handle in a pause, while the headline has that of the clean.
  const differs = isPaused(state) && now !== null && now !== state.session!.mode;
  const fixed = cleaning === null && isFixedMode(now);
  const stands = cleaning !== null || (told?.settings != null && (inClean ? fixed : differs));
  const place = !stands ? null : inClean ? 'clean' : isPaused(state) ? 'this_clean' : null;
  const opens =
    cleaning === null || place === null
      ? []
      : cleaningRows(cleaning).flatMap(({ setting, fixed }) => (!fixed && cleaning.editable.includes(setting) ? [setting] : []));
  return {
    place,
    mode: place === 'clean' || (place !== null && differs) ? now : null,
    fixed: place !== null && fixed,
    ...useOpenRow(opens, (setting) => setting, `${place} ${cleaning?.mode}`),
  };
}

/** Whether the notice of a change of the suction or the water has its row on the card. */
export const hasCleaningRow = ({ controls }: WetDryState, { place }: OpenCleaning, setting: string | undefined): boolean =>
  place !== null && controls!.cleaning !== null && cleaningRows(controls!.cleaning).some((row) => row.setting === setting);

/** The mode where it has a row, then its suction and water, each with its choices under it while it is open. */
function CleaningRows({ state, controls, cleaning: rows, t }: Pick<Shown, 'state' | 't'> & { controls: WetDryCommands; cleaning: OpenCleaning }) {
  const { cleaning } = state.controls!;
  const { pending, notice } = controls;
  const off = pending !== null;
  return (
    <div class="wet-dry-rows">
      {rows.mode !== null && (
        <div class="setting-item">
          <SettingRow icon="cleaningMode" label={t('settings.mode')} value={modeName(rows.mode, t)} />
          <p class="setting-line">
            {t('wet_dry.mode_on_handle')}
            {rows.fixed && <br />}
            {rows.fixed && t('wet_dry.mode_fixed')}
          </p>
        </div>
      )}
      {cleaning && cleaningRows(cleaning).map(({ setting, value, choices, fixed }) => {
        const label = cleaningSetting(setting, t);
        const sending = pending?.action === 'set_cleaning' && pending.setting === setting ? String(pending.value) : null;
        return (
          <OpeningRow
            key={setting}
            class="setting-item"
            id={setting}
            what={setting}
            places={CLEANING_PLACES}
            rows={rows}
            row={({ open, rowRef, onTap }) => (
              <SettingRow
                class={`wet-dry-${setting}`}
                icon={setting}
                label={label}
                value={cleaningChoice(setting, value, state.model, t)}
                rowRef={rowRef}
                {...(onTap && {
                  open,
                  end: open ? 'collapse' : 'next',
                  off,
                  dim: off && sending === null,
                  // Its ring stands in the choice while that is open.
                  pending: sending !== null && !open ? { sending: true } : null,
                  onTap: () => {
                    if (!off) {
                      onTap();
                    }
                  },
                })}
              />
            )}
            notice={notice?.at === 'cleaning' && notice.setting === setting ? notice.text : null}
            t={t}
          >
            {fixed && <p class="setting-line">{t('wet_dry.sponge_water')}</p>}
            {rows.open === setting && (
              <div class="setting-choice">
                <ChoiceGroup off={off} pending={sending !== null}>
                  <Choice
                    options={choices.map((choice) => ({ value: String(choice), text: cleaningChoice(setting, choice, state.model, t) }))}
                    pressed={value === null ? null : String(value)}
                    name={label}
                    off={off}
                    pending={sending === null ? null : { option: sending, sending: true }}
                    onChoose={(chosen) => {
                      if (Number(chosen) !== value) {
                        controls.send({ action: 'set_cleaning', setting, value: Number(chosen), seen: value, mode: cleaning.mode });
                      }
                    }}
                  />
                </ChoiceGroup>
              </div>
            )}
          </OpeningRow>
        );
      })}
    </div>
  );
}

/** While the vacuum cleans: when the suction and the water can be changed, where they can be at all. */
const FinishNote = ({ state, controls, t }: Pick<Shown, 'state' | 't'> & { controls: WetDryCommands | null }) =>
  controls && state.controls?.cleaning && !isAway(state) && state.phase === 'cleaning' ? (
    <p class="control-note">{t('wet_dry.after_finish')}</p>
  ) : null;

/**
 * The clean that goes on: its mode with the time worked, and the suction and the water where they can be
 * chosen, in a pause as rows. The rows change the mode that is on, which they name where it is another one.
 */
export function ThisCleanSection({
  state,
  controls,
  cleaning,
  now,
  t,
}: Shown & { controls: WetDryCommands | null; cleaning: OpenCleaning }) {
  const session = state.session!;
  const time = timeText(session, workedSeconds(state, now), t);
  const mode = modeName(session.mode, t);
  const rows = cleaning.place === 'this_clean';
  const tiles = !rows && state.model.adjustable;
  const suction = tiles ? suctionText(session.suction, state.model, t) : null;
  const water = tiles ? waterText(session.water, t) : null;
  // A title without a time or a row under it would say nothing.
  if (!rows && session.start_unknown && [mode, time, suction, water].every((text) => text === null)) return null;
  return (
    <Section class="this-clean" icon="currentClean" title={thisCleanTitle(session, t)}>
      {(mode !== null || time !== null) && (
        <p class="this-clean-headline">
          {mode !== null && <span class="this-clean-room">{mode}</span>}
          {time !== null && <span class="this-clean-share">{time}</span>}
        </p>
      )}
      {(suction !== null || water !== null) && (
        <StatGrid>
          {suction !== null && <Stat icon="suction" label={t('settings.fan')} value={capitalize(suction)} />}
          {water !== null && <Stat icon="water" label={t('settings.water')} value={capitalize(water)} />}
        </StatGrid>
      )}
      {rows && <CleaningRows state={state} controls={controls!} cleaning={cleaning} t={t} />}
      <FinishNote state={state} controls={controls} t={t} />
    </Section>
  );
}

/** The time line of the clean that goes on. */
export function TimelineSection({ state, now, t }: Shown) {
  return (
    <StepsSection class="wet-dry-timeline" listed t={t}>
      <WetDrySteps steps={[state.session!]} now={now} worked={workedSeconds(state, now)} t={t} />
    </StepsSection>
  );
}

/** The mode of the next clean, as it is set on the vacuum, with its suction and water where they can be chosen. */
export function ModeSection({ state, controls, cleaning, t }: Shown & { controls: WetDryCommands | null; cleaning: OpenCleaning }) {
  if (cleaning.place === 'clean') {
    return (
      <Section class="wet-dry-clean" icon="cleaning" title={t('region.clean')}>
        <CleaningRows state={state} controls={controls!} cleaning={cleaning} t={t} />
        <FinishNote state={state} controls={controls} t={t} />
      </Section>
    );
  }
  const mode = modeLine(state.mode, state.model, t);
  return mode && (
    <Section icon="cleaning" title={t('region.clean')}>
      <SetRow icon="cleaningMode" {...mode} />
    </Section>
  );
}

/** The clean with the steps after it that are over; the one that goes on is what the dock does. */
const stepsOf = ({ clean, steps }: WetDryClean): WetDrySession[] => [clean, ...steps.filter((step) => step.end !== null)];

export function LastCleanSection({ state, now, zone, t, language }: Shown & { zone: string | null }) {
  const { last } = state;
  const missing = last && (selfCleanLabel(state.self_clean, now, t) ?? dockMayStart(state, now, zone, t));
  return (
    <Section class="wet-dry-last" icon="finish" title={lastCleanTitle(state, t)}>
      {last === null ? (
        <p class="wet-dry-line">{t('wet_dry.no_clean')}</p>
      ) : (
        <>
          <p class="last-clean-headline">{cleanHeadline(last.clean, now, t, language)}</p>
          <WetDrySteps steps={stepsOf(last)} now={now} t={t} />
          {missing && <p class="wet-dry-line">{capitalize(missing)}</p>}
        </>
      )}
    </Section>
  );
}

/** The cleans before the last one: when, how long and in which mode. */
export function EarlierSection({ state, now, t, language }: Shown) {
  return state.earlier.length === 0 ? null : (
    <Section class="wet-dry-earlier" icon="history" title={t('wet_dry.earlier')}>
      <ul>
        {state.earlier.map(({ clean }) => {
          const [time, mode] = [timeText(clean, clean.seconds, t), modeName(clean.mode, t)];
          return (
            <li key={clean.start}>
              <time dateTime={isoOf(clean.start)!}>{capitalize(dayAndTime(isoOf(clean.start), new Date(now * 1000), t, language, true))}</time>
              <div>
                {time !== null && <div class="wet-dry-set-name">{time}</div>}
                {mode !== null && <div class="wet-dry-earlier-mode">{mode}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The share left from which a part is due soon. */
const SOON_PERCENT = 20;
const PART_ICONS: Record<WetDryPart['key'], IconName> = { filter: 'filter', brush: 'mainBrush' };

/**
 * The parts with what is left of them. With controls, and while the vacuum can be asked, a row opens the
 * question whether to reset its counter; what came of that stands under the row.
 */
export function PartsSection({ state, controls, t, language }: Shown & { controls: WetDryCommands | null }) {
  const pending = controls?.pending ?? null;
  const reset = pending?.action === 'reset_part' ? pending.part : null;
  const said = controls?.notice ?? null;
  return state.parts.length === 0 ? null : (
    <Section class="wet-dry-parts" icon="parts" title={t('tiles.parts')}>
      <PartList
        parts={state.parts}
        guarded
        reveals
        // The question of a reset on its way stays until the answer.
        opens={controls !== null && (reset !== null || state.controls?.parts === true)}
        pending={reset}
        sending={reset !== null}
        notice={said && (said.at === 'filter' || said.at === 'brush') ? { part: said.at, text: said.text, id: said.id } : null}
        t={t}
        row={({ key, left_hours: left, life_hours: life, percent }, row) => {
          const due = percent <= 0;
          const soon = !due && percent <= SOON_PERCENT;
          return (
            <PartItem
              look={due ? 'part due' : soon ? 'part soon' : 'part'}
              icon={PART_ICONS[key]}
              name={partName(key, t)}
              detail={t('part.left_of', { left: formatWhole(left, language), life: formatWhole(life, language) })}
              soon={soon ? t('part.replace_soon') : null}
              due={due}
              share={due ? t('part.replace') : formatPercent(percent)}
              left={Math.min(Math.max(percent, 0), 100) / 100}
              {...row}
            />
          );
        }}
        ask={({ key }) => ({
          name: t('part.reset'),
          text: t('part.ask_replaced'),
          confirm: t('part.reset'),
          cancel: t('part.cancel'),
          busy: pending !== null,
          onConfirm: () => controls!.send({ action: 'reset_part', part: key }),
        })}
      />
    </Section>
  );
}
