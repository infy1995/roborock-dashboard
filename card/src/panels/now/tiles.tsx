// The blocks of "Now" that say what core's own entities and the live data tell of
// the vacuum and its dock: the clean that runs, the station, the parts and the
// warnings. Only what is there: a value that is not reported is left out, and
// so is a block with nothing in it. What a tap changes on the vacuum (the
// station's buttons, the actions of the clean, a part's counter) goes through the
// `Controls`.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls } from '../../data/controls';
import type { Part, PartKey, VacuumFacts, Warning } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { cleanTarget } from '../../format/labels';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { Translate } from '../../i18n';
import { FactList, isCleaned, PartRow, Stat, StatGrid } from '../../ui/blocks';
import { ActionButton, CleanPills, StationButtons, type AddArea } from '../../ui/controls';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { Section } from '../../ui/section';
import { sayOnChange } from '../../ui/said';
import { WarningList, warningName } from '../../ui/warnings';

/**
 * What heads the clean that runs: the room it cleans, "Zone cleaning" in a zone
 * clean (as the Roborock app does), or else the state of the vacuum. `away`, on a
 * trip to the dock and during the dock's work: the state says it, not the room left.
 */
export function cleanHeadline(live: LivePayload, state: string | null, t: Translate, away = false): string {
  if (away) {
    return state ?? DASH;
  }
  const { kind, room } = cleanTarget(live, t);
  return (kind === 'zone' ? t('now.zone_cleaning') : room) ?? state ?? DASH;
}

/**
 * "This clean": what it cleans now and how far it is, as a share with its bar,
 * and its area and time as tiles. The share only where core reports it, the bar
 * only with its number, and each tile only with its value. Under them the actions
 * of the clean, where the controls offer some, or `area`, the pills of the area
 * being drawn in their place.
 */
export function ThisClean({
  live,
  facts,
  controls,
  state,
  away = false,
  addArea,
  area,
  t,
  language,
}: {
  live: LivePayload;
  facts: VacuumFacts;
  controls?: Controls | null;
  /** The vacuum is away from the place it cleans (`awayFromPlace`), which the headline then does not name. */
  away?: boolean;
  /** The state of the vacuum in words, the headline without a room. */
  state: string | null;
  /** Opens the drawing of an area; no pill for it without. */
  addArea?: AddArea;
  area?: ComponentChildren;
  t: Translate;
  language: string;
}) {
  const stats = [
    live.area_m2 !== null && (
      <Stat key="area" icon="area" label={t('tiles.area')} value={formatArea(live.area_m2, language)} />
    ),
    live.duration_s !== null && (
      <Stat key="time" icon="time" label={t('tiles.time')} value={formatDuration(live.duration_s, t)} />
    ),
  ].filter(Boolean);
  return (
    <Section
      class="this-clean part-this-clean"
      icon="currentClean"
      title={
        live.begin === null
          ? t('tiles.clean')
          : t('now.this_clean_since', { time: formatTime(live.begin) })
      }
    >
      <p class="this-clean-headline">
        <span class="this-clean-room">{cleanHeadline(live, state, t, away)}</span>
        {facts.progress !== null && <span class="this-clean-share">{facts.progress}</span>}
      </p>
      {facts.progressValue !== null && (
        <div
          class="progress-bar"
          aria-hidden="true"
          style={{ '--done': String(Math.min(Math.max(facts.progressValue, 0), 100) / 100) }}
        />
      )}
      {stats.length > 0 && <StatGrid>{stats}</StatGrid>}
      {area ?? (controls && <CleanPills live={live} controls={controls} addArea={addArea} t={t} />)}
    </Section>
  );
}

/**
 * Whether the Dock section has anything to show: the mop drying, the floor
 * cleaning solution missing, or a button of the station.
 */
export const stationShown = (drying: string | null, controls: Controls | null | undefined, fluidEmpty: boolean | null) =>
  drying !== null || fluidEmpty === true || (controls?.station.length ?? 0) > 0;

/**
 * The dock while the vacuum rests: how long the mop still dries, while it does,
 * that the floor cleaning solution is empty or removed, while core says so (a
 * plain row, not a warning), and the buttons of its actions (Empty the bin, Wash the mop, Dry the mop, each
 * with its Stop) where core has their switches and the controls are on.
 */
export function Station({
  drying,
  fluidEmpty,
  controls,
  t,
}: {
  drying: string | null;
  fluidEmpty: boolean | null;
  controls: Controls | null | undefined;
  t: Translate;
}) {
  if (!stationShown(drying, controls, fluidEmpty)) {
    return null;
  }
  const rows: [string, string | null][] = [
    [t('tiles.drying'), drying === null ? null : t('tiles.left', { value: drying })],
    [t('tiles.fluid'), fluidEmpty ? t('tiles.fluid_empty') : null],
  ];
  return (
    <Section class="station part-station" icon="station" title={t('tiles.station')}>
      {rows.some(([, value]) => value !== null) && <FactList rows={rows} />}
      {controls && controls.station.length > 0 && (
        <StationButtons buttons={controls.station} controls={controls} t={t} />
      )}
    </Section>
  );
}

/** The parts that have something to say: a dock part in a unit without a bar has not. */
export const partsToShow = (parts: readonly Part[]) =>
  parts.filter((part) => part.overdue || part.text !== null || part.left !== null);

/**
 * The question before a part's counter starts again, on a tile under its row.
 * While the reset is on its way its pill has the ring and Cancel waits.
 */
function ResetQuestion({
  part,
  controls,
  t,
  onCancel,
}: {
  part: PartKey;
  controls: Controls;
  t: Translate;
  onCancel(): void;
}) {
  const sending = controls.partSending;
  return (
    <div class="part-question" role="group" aria-label={t('part.reset')}>
      <p>{t(isCleaned(part) ? 'part.ask_cleaned' : 'part.ask_replaced')}</p>
      <div class="station-actions">
        <ActionButton
          class="control control-secondary station-action part-reset"
          label={t('part.reset')}
          size={16}
          disabled={controls.busy && !sending}
          pending={sending}
          onPress={() => controls.resetPart(part)}
        />
        <ActionButton
          class="control control-secondary station-action"
          label={t('part.cancel')}
          disabled={sending}
          pending={false}
          onPress={() => !sending && onCancel()}
        />
      </div>
    </div>
  );
}

/**
 * The parts of the vacuum and its dock, while it rests and while it cleans. With
 * controls each row opens the question whether to reset its counter, one row at
 * a time; Cancel, Esc and a second tap close it, and so does the answer of the
 * integration. The focus then stays on the row. A reset that was refused or failed
 * is also said under its row, where the question stood: on a phone the warnings
 * are far above it. An open question takes that place.
 */
export function Parts({
  parts,
  controls,
  t,
  language,
  tray = false,
}: {
  parts: readonly Part[];
  /** None hides the question: the rows only tell. */
  controls: Controls | null | undefined;
  t: Translate;
  language: string;
  /** The dock has a cleaning tray (the live push's `dock_tray`). */
  tray?: boolean;
}) {
  const shown = partsToShow(parts);
  const [open, setOpen] = useState<PartKey | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useRef(new Map<PartKey, HTMLButtonElement>());
  const sending = controls?.partSending === true;
  const wasSending = useRef(false);
  const close = () => {
    if (open !== null) {
      rows.current.get(open)?.focus();
      setOpen(null);
    }
  };
  // The answer closes the question; a focus in it goes back to the row.
  useLayoutEffect(() => {
    if (wasSending.current && !sending) {
      if (open !== null && holdsFocus(rows.current.get(open)!.parentElement)) {
        close();
      }
      setOpen(null);
    }
    wasSending.current = sending;
  }, [sending]);
  // An open row that a push took away closes; a focus lost with a row goes to the first one.
  const focusWasIn = holdsFocus(list.current);
  useLayoutEffect(() => {
    // Not while its reset is sent: the question is back with a row that was gone for a moment.
    if (open !== null && !sending && !shown.some((part) => part.key === open)) {
      setOpen(null);
    }
    const first = list.current?.querySelector<HTMLElement>('button');
    if (focusWasIn && first && focusIfLost(first)) {
      console.debug('roborock-dashboard-card: parts: the focused row went; focus to the first one');
    }
  });
  if (shown.length === 0) {
    return null;
  }
  return (
    <Section class="parts part-parts" icon="parts" title={t('tiles.parts')}>
      <ul
        ref={list}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open !== null && !sending) {
            event.stopPropagation();
            close();
          }
        }}
      >
        {shown.map((part) => {
          const waiting = controls?.pendingPart === part.key;
          const expanded = open === part.key;
          const failed = controls?.resetNotice?.part === part.key ? controls.resetNotice.text : null;
          return (
            <PartRow
              key={part.key}
              part={part}
              t={t}
              language={language}
              tray={tray}
              expanded={expanded}
              waiting={waiting && !sending}
              // The question of a reset on its way stays until the answer.
              disabled={sending || waiting}
              buttonRef={(element) => {
                if (element) rows.current.set(part.key, element);
              }}
              onToggle={controls ? () => (expanded ? close() : setOpen(part.key)) : undefined}
            >
              {controls && expanded && <ResetQuestion part={part.key} controls={controls} t={t} onCancel={close} />}
              {failed !== null && !expanded && (
                // The warnings announce it.
                <div class="part-notice section-warning">
                  <WarningList warnings={[]} notices={[failed]} repeated t={t} />
                </div>
              )}
            </PartRow>
          );
        })}
      </ul>
    </Section>
  );
}

/** The warnings, first in List (above the map on a phone). Nothing without one. */
export function Warnings({
  warnings,
  notices = [],
  t,
  memory,
}: {
  warnings: readonly Warning[];
  /** What a control that was refused or failed may have done (data/controls.ts). */
  notices?: readonly string[];
  t: Translate;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
}) {
  const said = warnings.map(warningName).join(', ') || 'none';
  useEffect(() => {
    sayOnChange(memory, 'roborock-dashboard-card: warnings shown: %s', said);
  }, [said, memory]);
  if (warnings.length === 0 && notices.length === 0) {
    return null;
  }
  return (
    // A named group, not a landmark (the one region of a page is what scrolls), and
    // no live role: a warning that lasts would be announced at every opening.
    <Section class="now-warnings part-warnings" warning role="group" aria-label={t('tiles.warnings')}>
      <WarningList warnings={warnings} notices={notices} t={t} />
    </Section>
  );
}
