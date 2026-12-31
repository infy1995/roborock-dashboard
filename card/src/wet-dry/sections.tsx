// The sections of the card of a wet-dry vacuum. They show its state; the dock has buttons and its
// program, and the counter of a part can be reset. What is not known has no row, and a section
// without a row is left out.
import type { Ref } from 'preact';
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
  dryLabel,
  errorText,
  lastCleanTitle,
  lastErrorLabel,
  modeLine,
  modeName,
  partName,
  programChoice,
  programLine,
  programSetting,
  runLabel,
  selfCleanLabel,
  suctionText,
  thisCleanTitle,
  timeText,
  waterText,
  workedSeconds,
  type Labelled,
} from '../format/wet-dry';
import type { MessageKey, Translate } from '../i18n';
import { FactList, PartItem, Stat, StatGrid } from '../ui/blocks';
import { Choice } from '../ui/choice';
import { ActionPills, type Pill } from '../ui/controls';
import { focusable, focusIfLost, holdsFocus, useWetDryFocusFallback } from '../ui/focus';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { PartList } from '../ui/part-list';
import { onceHeld, useSwapGuard } from '../ui/press';
import { Section } from '../ui/section';
import { StepsSection } from '../ui/timeline';
import { NoticeRow, WarningList, WarningRow } from '../ui/warnings';
import { isAway } from './scene';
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

/** What a request left to say, at its place in the dock. */
const DockNotice = ({ text, t }: { text: string; t: Translate }) => (
  <div class="wet-dry-notice">
    <WarningList warnings={[]} notices={[text]} t={t} />
  </div>
);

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
          <div key={setting} class={['setting-group', off && 'off', waits && 'pending'].filter(Boolean).join(' ')}>
            <span class="setting-group-label">{label}</span>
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
          </div>,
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

/** Whether the row of the program is open, and what opens and closes it. */
export interface OpenProgram {
  /** Whether the row opens now: something of the program may be changed. */
  opens: boolean;
  open: boolean;
  setOpen(open: boolean): void;
}

/**
 * The open program, kept above the zones: the dock moves from one to another as the card takes another
 * width. It closes once nothing may be changed, or the row or the dock (`hasDock`) went.
 */
export function useOpenProgram(state: WetDryState, controls: WetDryCommands | null, hasDock: boolean, t: Translate): OpenProgram {
  const [open, setOpen] = useState(false);
  const opens =
    hasDock && controls !== null && shownProgram(state, t) !== null && offeredSettings(state).some(({ editable }) => editable);
  useLayoutEffect(() => {
    if (open && !opens) {
      console.debug('roborock-dashboard-card: controls: the open dock program closed (nothing to change now)');
      setOpen(false);
    }
  }, [open, opens]);
  return { opens, open: open && opens, setOpen };
}

/**
 * The program of the dock: its row, which opens the choices under itself while something of it may
 * be changed, else plain text. It stays open after a choice (`useOpenProgram`).
 */
function DockProgram({
  state,
  controls,
  program: { opens, open, setOpen },
  line,
  notice,
  t,
}: {
  state: WetDryState;
  controls: WetDryCommands | null;
  program: OpenProgram;
  /** What it is set to. */
  line: string;
  /** What the last change left to say. */
  notice: string | null;
  t: Translate;
}) {
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLElement>(null);
  // What had the focus may go: a choice as the row closes, the row as it becomes plain text or a button again.
  const focusWasIn = holdsFocus(box.current);
  useLayoutEffect(() => {
    if (focusWasIn) {
      focusIfLost(focusable(row.current!));
    }
  });
  useWetDryFocusFallback(box, 'dock program');
  // What stands under it moves as it opens and closes.
  useSwapGuard(String(open), () => box.current, true);
  return (
    <div
      class="wet-dry-program-box"
      ref={box}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          row.current!.focus();
          setOpen(false);
        }
      }}
    >
      <SetRow
        class="wet-dry-program"
        icon="dockProgram"
        label={t('wet_dry.program')}
        value={line}
        open={open}
        rowRef={row}
        onTap={opens ? () => setOpen(!open) : undefined}
      />
      {notice !== null && <DockNotice text={notice} t={t} />}
      {open && <ProgramChoices state={state} controls={controls!} t={t} />}
    </div>
  );
}

/**
 * What the dock does or how the last drying ended, the error of before, its buttons with what the
 * last press left to say over them and why one waits under them (once where two wait for the same),
 * and the program of the dock with what its last change left to say.
 */
export function DockSection({
  state,
  controls,
  program: opened,
  now,
  t,
  language,
}: Shown & { controls: WetDryCommands | null; program: OpenProgram }) {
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
  const said = controls?.notice ?? null;
  const ofProgram = said?.at === 'program' ? said.text : null;
  // That of the program stands here too where its row went.
  const notice = said?.at === 'dock' ? said.text : program === null ? ofProgram : null;
  const reasons = [...new Set(buttons.map((button) => whyOf(button, t)).filter((why) => why !== null))];
  return rows.length === 0 && program === null && buttons.length === 0 && notice === null ? null : (
    <Section class="station wet-dry-station wet-dry-dock" icon="station" title={t('tiles.station')}>
      {/* A run without its time or percent keeps its name. */}
      {rows.length > 0 && <FactList rows={rows.map(({ label, value }) => [label, value ?? ''])} />}
      {percent !== null && (
        <div class="progress-bar" aria-hidden="true" style={{ '--done': String(Math.min(Math.max(percent, 0), 100) / 100) }} />
      )}
      {notice !== null && <DockNotice text={notice} t={t} />}
      {controls && buttons.length > 0 && <ActionPills of="wetDry" pills={dockPills(controls, reasons, t)} />}
      {reasons.map((why, index) => (
        <p key={why} id={whyId(index)} class="control-note">{why}</p>
      ))}
      {program !== null && <DockProgram state={state} controls={controls} program={opened} line={program} notice={ofProgram} t={t} />}
    </Section>
  );
}

/** The clean that goes on: its mode with the time worked, and the suction and the water where they can be chosen. */
export function ThisCleanSection({ state, now, t }: Shown) {
  const session = state.session!;
  const time = timeText(session, workedSeconds(state, now), t);
  const mode = modeName(session.mode, t);
  const suction = state.model.adjustable ? suctionText(session.suction, state.model, t) : null;
  const water = state.model.adjustable ? waterText(session.water, t) : null;
  // A title without a time or a row under it would say nothing.
  if (session.start_unknown && [mode, time, suction, water].every((text) => text === null)) return null;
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

/** The mode of the next clean, as it is set on the vacuum. */
export function ModeSection({ state, t }: Shown) {
  const mode = modeLine(state.mode, state.model, t);
  return mode && (
    <Section icon="cleaning" title={t('region.clean')}>
      <SetRow icon="cleaningMode" {...mode} />
    </Section>
  );
}

/** The clean with the steps after it that are over; the one that goes on is what the dock does. */
const stepsOf = ({ clean, steps }: WetDryClean): WetDrySession[] => [clean, ...steps.filter((step) => step.end !== null)];

export function LastCleanSection({ state, now, t, language }: Shown) {
  const { last } = state;
  const missing = last && selfCleanLabel(state.self_clean, now, t);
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
