// The sections of the card of a wet-dry vacuum. They show its state, and only the dock has
// buttons. What is not known has no row, and a section without a row is left out.
import { useRef } from 'preact/hooks';
import type { WetDryButton, WetDryClean, WetDryPart, WetDrySession, WetDryState } from '../data/wet-dry';
import { batteryText, type WetDryCommands } from '../data/wet-dry-controls';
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
  programLine,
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
import { FactList, PartLine, Stat, StatGrid } from '../ui/blocks';
import { ActionPills, type Pill } from '../ui/controls';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { useSwapGuard } from '../ui/press';
import { Section } from '../ui/section';
import { StepsSection } from '../ui/timeline';
import { WarningList, WarningRow } from '../ui/warnings';
import { isAway } from './scene';
import { WetDrySteps } from './steps';

interface Shown {
  state: WetDryState;
  /** The time at Home Assistant, in Unix seconds. */
  now: number;
  t: Translate;
  language: string;
}

/** What is wrong now and what to do; it goes with the error. */
export function ErrorSection({ state, t }: Shown) {
  const text = isAway(state) ? null : errorText(state.error?.code ?? null, t);
  return text && (
    <Section class="now-warnings part-warnings" warning role="group" aria-label={t('tiles.warnings')}>
      <ul>
        <WarningRow icon="warning" text={text.title} advice={text.advice ?? undefined} />
      </ul>
    </Section>
  );
}

/** A setting that is only shown: its icon, its name and under it what it is set to. */
function SetRow({ icon, label, value, class: name }: Labelled & { icon: IconName; class?: string }) {
  return (
    <div class={name ? `wet-dry-set ${name}` : 'wet-dry-set'}>
      <Icon name={icon} size={24} />
      <div>
        <div class="wet-dry-set-name">{label}</div>
        {value !== null && <div class="wet-dry-set-value">{value}</div>}
      </div>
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

/** The pills of the dock: one that is blocked waits, as all of them do while a request is on its way. */
const dockPills = ({ buttons, pending, send }: WetDryCommands, t: Translate): Pill[] =>
  buttons.map(({ action, blocked }) => {
    const { label, ...look } = BUTTONS[action];
    const disabled = pending !== null || blocked !== null;
    return {
      key: action,
      ...look,
      label: t(label),
      disabled,
      pending: pending?.action === action,
      onPress: () => {
        if (!disabled) {
          send({ action });
        }
      },
    };
  });

/**
 * What the dock does or how the last drying ended, the error of before, its buttons with what the
 * last press left to say over them and why one waits under them, and the program of the dock.
 */
export function DockSection({ state, controls, now, t, language }: Shown & { controls: WetDryCommands | null }) {
  const section = useRef<HTMLElement>(null);
  const buttons = controls?.buttons ?? [];
  // Pause and Stop come where a start was pressed, and get its focus: a second press is not for them.
  useSwapGuard(buttons.map(({ action }) => action).join(' '), () => section.current, true);
  const notice = controls?.notice?.at === 'dock' ? controls.notice.text : null;
  const { phase, run } = state;
  const away = isAway(state);
  const does = away ? null : runLabel(state, now, t);
  const rows = [
    does ?? dryLabel(state.dry, now, t, language),
    away ? lastErrorLabel(state.error, now, t, language) : null,
  ].filter((row) => row !== null);
  const percent = does && run ? run.percent : null;
  const program = !away && phase === 'drying' ? null : programLine(state.program, t);
  return rows.length === 0 && program === null && buttons.length === 0 && notice === null ? null : (
    <Section class="station wet-dry-station wet-dry-dock" icon="station" title={t('tiles.station')} sectionRef={section}>
      {/* A run without its time or percent keeps its name. */}
      {rows.length > 0 && <FactList rows={rows.map(({ label, value }) => [label, value ?? ''])} />}
      {percent !== null && (
        <div class="progress-bar" aria-hidden="true" style={{ '--done': String(Math.min(Math.max(percent, 0), 100) / 100) }} />
      )}
      {notice !== null && (
        <div class="wet-dry-notice">
          <WarningList warnings={[]} notices={[notice]} t={t} />
        </div>
      )}
      {controls && buttons.length > 0 && <ActionPills of="wetDry" pills={dockPills(controls, t)} />}
      {buttons.map(({ action, blocked, needs }) => blocked && (
        <p key={action} class="control-note">{batteryText(action, blocked, needs, t)}</p>
      ))}
      {program !== null && <SetRow class="wet-dry-program" icon="dockProgram" label={t('wet_dry.program')} value={program} />}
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

export function PartsSection({ state, t, language }: Shown) {
  return state.parts.length === 0 ? null : (
    <Section class="wet-dry-parts" icon="parts" title={t('tiles.parts')}>
      <ul>
        {state.parts.map(({ key, left_hours: left, life_hours: life, percent }) => {
          const due = percent <= 0;
          const soon = !due && percent <= SOON_PERCENT;
          return (
            <li key={key} class={due ? 'part due' : soon ? 'part soon' : 'part'}>
              <PartLine
                icon={PART_ICONS[key]}
                name={partName(key, t)}
                detail={t('part.left_of', { left: formatWhole(left, language), life: formatWhole(life, language) })}
                soon={soon ? t('part.replace_soon') : null}
                due={due}
                share={due ? t('part.replace') : formatPercent(percent)}
                left={Math.min(Math.max(percent, 0), 100) / 100}
              />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
