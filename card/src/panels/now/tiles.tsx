// The tiles of "Now": what core's own entities say about the vacuum and its dock,
// and while it cleans, how far the clean is. Only what is there: a value core
// does not give is left out, and so is a tile with nothing in it. Nothing here
// changes anything on the vacuum.
import { useEffect } from 'preact/hooks';
import type { VacuumFacts, Warning } from '../../data/facts';
import type { LivePayload } from '../../data/types';
import { formatArea, formatDuration } from '../../format/values';
import type { MessageKey, Translate } from '../../i18n';
import { FactList, PartRow } from '../../ui/blocks';
import { Icon } from '../../ui/icon';
import { Section } from '../../ui/section';
import { sayOnChange } from './said';

interface TilesProps {
  facts: VacuumFacts;
  live: LivePayload;
  t: Translate;
  language: string;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
}

/** Rows of a label and a value; those without a value are left out. */
function Rows({ rows, t }: { rows: [MessageKey, string | null][]; t: Translate }) {
  return <FactList rows={rows.map(([label, value]) => [t(label), value])} />;
}

function warningText(warning: Warning, t: Translate): string {
  return 'key' in warning
    ? t(`warning.${warning.key}`)
    : t(`warning.${warning.error}_error`, { error: warning.text });
}

export function Tiles({ facts, live, t, language, memory }: TilesProps) {
  const cleaning = live.active;
  // Area and time of the clean come from its own data, as in the summary.
  const clean: [MessageKey, string | null][] = cleaning
    ? [
        ['tiles.progress', facts.progress],
        ['tiles.area', live.area_m2 === null ? null : formatArea(live.area_m2, language)],
        ['tiles.time', live.duration_s === null ? null : formatDuration(live.duration_s, t)],
      ]
    : [];
  // A dock part in a unit without a bar has nothing to say.
  const parts = cleaning
    ? []
    : facts.parts.filter((part) => part.overdue || part.text !== null || part.left !== null);
  const shown = [
    clean.some(([, value]) => value !== null) && 'clean',
    facts.drying !== null && 'station',
    parts.length > 0 && 'parts',
  ].filter((name): name is string => name !== false);
  const said = shown.join(', ') || 'none';
  // Once for each change, also when Now is opened again.
  useEffect(() => {
    sayOnChange(memory, 'roborock-dashboard-card: tiles shown: %s', said);
  }, [said, memory]);
  if (shown.length === 0) {
    return null;
  }
  return (
    <div class="tiles" data-scroll-name={t('region.tiles')}>
      {shown.includes('clean') && (
        <Section class="tile progress" icon="currentClean" title={t('tiles.clean')}>
          <Rows rows={clean} t={t} />
        </Section>
      )}
      {facts.drying !== null && (
        <Section class="tile station" icon="station" title={t('tiles.station')}>
          <Rows rows={[['tiles.drying', t('tiles.left', { value: facts.drying })]]} t={t} />
        </Section>
      )}
      {parts.length > 0 && (
        <Section class="tile parts" icon="parts" title={t('tiles.parts')}>
          <ul>
            {parts.map((part) => (
              <PartRow key={part.key} part={part} t={t} language={language} />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** What a warning is in the log: its key, or which error it is. */
const warningName = (warning: Warning) => ('key' in warning ? warning.key : `${warning.error} error`);

/**
 * The warnings, above the map and the clean: under the heading, at the top of
 * the column of the clean, or of the tiles in three columns. Nothing without one.
 */
export function Warnings({
  warnings,
  t,
  memory,
}: {
  warnings: readonly Warning[];
  t: Translate;
  /** What the card keeps of the vacuum, with which what was logged is kept. */
  memory: object;
}) {
  const said = warnings.map(warningName).join(', ') || 'none';
  useEffect(() => {
    sayOnChange(memory, 'roborock-dashboard-card: warnings shown: %s', said);
  }, [said, memory]);
  if (warnings.length === 0) {
    return null;
  }
  return (
    // A named group, not a landmark (the one region of a page is what scrolls), and
    // no live role: a warning that lasts would be announced at every opening.
    <Section class="now-warnings" warning role="group" aria-label={t('tiles.warnings')}>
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
      </ul>
    </Section>
  );
}
