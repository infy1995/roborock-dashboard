// The blocks of "Now" that say what core's own entities and the live data tell of
// the vacuum and its dock: the clean that runs, the station, the parts and the
// warnings. Only what is there: a value that is not reported is left out, and
// so is a block with nothing in it. Nothing here changes anything on the vacuum.
import { useEffect } from 'preact/hooks';
import type { Controls } from '../../data/controls';
import type { Part, VacuumFacts, Warning } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { isArea, roomName, withAreaNames } from '../../format/labels';
import { capitalize, DASH, formatArea, formatDuration } from '../../format/values';
import type { Translate } from '../../i18n';
import { FactList, PartRow, Stat, StatGrid } from '../../ui/blocks';
import { StationButtons } from '../../ui/controls';
import { Icon } from '../../ui/icon';
import { Section } from '../../ui/section';
import { sayOnChange } from '../../ui/said';

/**
 * What heads the clean that runs: the room it cleans, "Zone cleaning" in a zone
 * clean (as the Roborock app does), or else the state of the vacuum.
 */
export function cleanHeadline(live: LivePayload, state: string | null, t: Translate): string {
  const rooms = withAreaNames(live.rooms, live.events, t);
  const inArea = live.room_id !== null && isArea(live.room_id, live.rooms);
  const headline = inArea ? t('now.zone_cleaning') : roomName(live.room_id, rooms, t);
  return headline ?? capitalize(state ?? DASH);
}

/**
 * "This clean": what it cleans now and how far it is, as a share with its bar,
 * and its area and time as tiles. The share only where core reports it, the bar
 * only with its number, and each tile only with its value.
 */
export function ThisClean({
  live,
  facts,
  state,
  t,
  language,
}: {
  live: LivePayload;
  facts: VacuumFacts;
  /** The state of the vacuum in words, the headline without a room. */
  state: string | null;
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
        <span class="this-clean-room">{cleanHeadline(live, state, t)}</span>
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
    </Section>
  );
}

/** Whether the Dock section has anything to show: the mop drying, or a button of the station. */
export const stationShown = (drying: string | null, controls: Controls | null | undefined) =>
  drying !== null || (controls?.station.length ?? 0) > 0;

/**
 * The dock while the vacuum rests: how long the mop still dries, while it does,
 * and the buttons of its actions (Empty the bin, Wash the mop, Dry the mop, each
 * with its Stop) where core has their switches and the controls are on.
 */
export function Station({
  drying,
  controls,
  t,
}: {
  drying: string | null;
  controls: Controls | null | undefined;
  t: Translate;
}) {
  if (!stationShown(drying, controls)) {
    return null;
  }
  return (
    <Section class="station part-station" icon="station" title={t('tiles.station')}>
      {drying !== null && <FactList rows={[[t('tiles.drying'), t('tiles.left', { value: drying })]]} />}
      {controls && controls.station.length > 0 && (
        <StationButtons buttons={controls.station} controls={controls} t={t} />
      )}
    </Section>
  );
}

/** The parts that have something to say: a dock part in a unit without a bar has not. */
export const partsToShow = (parts: readonly Part[]) =>
  parts.filter((part) => part.overdue || part.text !== null || part.left !== null);

/** The parts of the vacuum and its dock, while it rests and while it cleans. */
export function Parts({ parts, t, language }: { parts: readonly Part[]; t: Translate; language: string }) {
  const shown = partsToShow(parts);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Section class="parts part-parts" icon="parts" title={t('tiles.parts')}>
      <ul>
        {shown.map((part) => (
          <PartRow key={part.key} part={part} t={t} language={language} />
        ))}
      </ul>
    </Section>
  );
}

function warningText(warning: Warning, t: Translate): string {
  return 'key' in warning
    ? t(`warning.${warning.key}`)
    : t(`warning.${warning.error}_error`, { error: warning.text });
}

/** What a warning is in the log: its key, or which error it is. */
const warningName = (warning: Warning) => ('key' in warning ? warning.key : `${warning.error} error`);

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
      <ul>
        {warnings.map((warning) => {
          const text = warningText(warning, t);
          return (
            <li key={text}>
              <Icon name={'low' in warning ? 'lowBattery' : 'warning'} size={20} />
              <span>{text}</span>
            </li>
          );
        })}
        {notices.map((text) => (
          <li key={text} role="status">
            <Icon name="warning" size={20} />
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
