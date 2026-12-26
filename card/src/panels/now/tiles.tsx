// The blocks of "Now" that say what core's own entities and the live data tell of
// the vacuum and its dock: the clean that runs, the station with the way to the parts, and the
// warnings. Only what is there: a value that is not reported is left out, and
// so is a block with nothing in it. What a tap changes on the vacuum (the
// station's buttons, the actions of the clean) goes through the
// `Controls`.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Controls } from '../../data/controls';
import type { VacuumFacts, Warning } from '../../data/facts';
import type { LiveNotes, LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { cleanTarget } from '../../format/labels';
import { DASH, formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { FactList, isCleaned, Stat, StatGrid } from '../../ui/blocks';
import { CleanPills, StationButtons, type AddArea } from '../../ui/controls';
import { focusTapped, useFocusFallback } from '../../ui/focus';
import { CURRENT_GROUP } from '../../ui/group-list';
import { Section } from '../../ui/section';
import { sayOnChange } from '../../ui/said';
import { SettingRow } from '../../ui/setting-list';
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
 * only with its number, and each tile only with its value. Under them when the
 * vacuum may end the clean, while it is paused and tells it, and the actions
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
  const pause = live.notes?.pause_minutes ?? null;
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
        {facts.progress !== null && (
          <>
            <span class="this-clean-share">{facts.progress}</span>
            <span class="this-clean-of">{t('now.of_clean')}</span>
          </>
        )}
      </p>
      {facts.progressValue !== null && (
        <div
          class="progress-bar"
          aria-hidden="true"
          style={{ '--done': String(Math.min(Math.max(facts.progressValue, 0), 100) / 100) }}
        />
      )}
      {stats.length > 0 && <StatGrid>{stats}</StatGrid>}
      {pause !== null && (
        <p class="control-note">{pause > 0 ? t('now.pause_ends', { n: pause }) : t('now.pause_ends_soon')}</p>
      )}
      {area ?? (controls && <CleanPills live={live} controls={controls} addArea={addArea} t={t} />)}
    </Section>
  );
}

const MAP_NOTES = { dock_moved: 'now.map_dock_moved', map_changed: 'now.map_changed' } as const;

/** What the vacuum says of its map; none for a note this card does not know. */
export const mapNote = (notes: LiveNotes | undefined): MessageKey | null =>
  (notes?.map && MAP_NOTES[notes.map]) || null;

/** Whether and since when it charges to full, while it waits for off-peak hours; null while it does not wait. */
export function offPeakText(notes: LiveNotes | undefined, t: Translate): string | null {
  if (!notes?.off_peak) {
    return null;
  }
  return notes.off_peak_from === null ? t('tiles.charging_off_peak') : t('tiles.charging_from', { time: notes.off_peak_from });
}

/** What the row Maintenance tells of the parts: the first of these that applies. */
export type MaintenanceState = 'due' | 'soon' | 'unknown' | 'fine';

/** The state of the parts and the words of it: how many are to be replaced and how many cleaned, those that are due before those due soon. */
export function maintenance({ parts, partsUnknown }: VacuumFacts, t: Translate): { state: MaintenanceState; text: string } {
  for (const state of ['due', 'soon'] as const) {
    const all = parts.filter((part) => (state === 'due' ? part.overdue : part.soon));
    const clean = all.filter((part) => isCleaned(part.key)).length;
    const replace = all.length - clean;
    if (all.length > 0) {
      const key = replace === 0 ? 'clean' : clean === 0 ? 'replace' : 'both';
      return { state, text: t(`maintenance.${state}_${key}` satisfies MessageKey, { replace, clean }) };
    }
  }
  const state = partsUnknown ? 'unknown' : 'fine';
  return { state, text: t(`maintenance.${state}`) };
}

/**
 * The way to the parts and to the jobs of the dock (the group Maintenance of Settings), with one
 * line of the state of the parts; it stands out only while one is due.
 */
export function MaintenanceRow({ facts, onOpen, t }: { facts: VacuumFacts; onOpen: () => void; t: Translate }) {
  const self = useRef<HTMLElement>(null);
  // It goes with "Now" as it opens Settings: the keyboard goes on in the group it opened.
  useFocusFallback(
    self,
    (root) => [root.querySelector<HTMLElement>(CURRENT_GROUP), root.querySelector<HTMLElement>('nav button[aria-current="page"]')],
    (next) => [
      'roborock-dashboard-card: maintenance: the row went with the focus; the focus goes to %s',
      next ? (next.matches(CURRENT_GROUP) ? 'the current group' : 'the current tab') : 'nothing',
    ],
  );
  const { state, text } = maintenance(facts, t);
  const due = state === 'due';
  return (
    <SettingRow
      class={due ? 'maintenance due' : 'maintenance'}
      icon={due ? 'warning' : 'maintenance'}
      label={t('device.group_maintenance')}
      note={text}
      end="next"
      rowRef={self}
      onTap={() => {
        focusTapped(self.current);
        onOpen();
      }}
    />
  );
}

/**
 * The dock. While the vacuum rests: when it charges to full, while it waits for
 * off-peak hours (`charging`), how long the mop still dries, while it does,
 * that the floor cleaning solution is empty or removed, while core says so (a
 * plain row, not a warning, as the others are), and the buttons of its actions (Empty the bin, Wash the mop, Dry the mop, each
 * with its Stop) where core has their switches and the controls are on. Always, also while a
 * clean runs, the row Maintenance under them (`children`).
 */
export function Station({
  drying,
  fluidEmpty,
  charging = null,
  controls,
  children,
  t,
}: {
  drying: string | null;
  fluidEmpty: boolean | null;
  /** `offPeakText`. */
  charging?: string | null;
  controls: Controls | null | undefined;
  children?: ComponentChildren;
  t: Translate;
}) {
  const rows: [string, string | null][] = [
    [t('tiles.charging'), charging],
    [t('tiles.drying'), drying === null ? null : t('tiles.left', { value: drying })],
    [t('tiles.fluid'), fluidEmpty ? t('tiles.fluid_empty') : null],
  ];
  return (
    <Section class="station part-station" icon="station" title={t('tiles.station')}>
      {rows.some(([, value]) => value !== null) && <FactList rows={rows} />}
      {controls && controls.station.length > 0 && (
        <StationButtons buttons={controls.station} controls={controls} t={t} />
      )}
      {children}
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
