// The parts of the vacuum and its dock in the group Maintenance of Settings: what is left
// of each, how to clean it and the reset of its counter. The row Maintenance of "Now"
// (panels/now/tiles.tsx) says in one line whether one of them is due.
import type { Controls } from '../../data/controls';
import type { Part, PartKey } from '../../data/facts';
import type { Translate } from '../../i18n';
import { isCleaned, PART_HINTS, PartRow } from '../../ui/blocks';
import { PartList } from '../../ui/part-list';
import { Section } from '../../ui/section';

/** What a part needs: 0 when it is due, 1 soon, 2 when nobody knows, 3 nothing. */
const needOf = (part: Part) => (part.overdue ? 0 : part.soon ? 1 : part.percent === null ? 2 : 3);

/** A part whose sensor has no value. */
const unreadPart = (key: PartKey): Part => ({
  key, percent: null, used: null, life: 0, left: null, hoursLeft: null, text: null, overdue: false, soon: false,
});

/**
 * The parts in the order of the list: those that are due first, then those due soon, those
 * without a share, the rest; `unread`, whose sensors have no value, only beside one that has.
 */
export const partsToShow = (parts: readonly Part[], unread: readonly PartKey[] = []) =>
  parts.length === 0 ? [] : [...parts, ...unread.map(unreadPart)].sort((a, b) => needOf(a) - needOf(b));

/**
 * The parts of the vacuum and its dock, while it rests and while it cleans. Each
 * row opens how to clean the part, and with controls also the question whether to
 * reset its counter, one row at a time; Cancel, Esc and a second tap close it, and
 * so does the answer of the integration. The focus then stays on the row. A reset that was refused or failed
 * is said under its row, where the question stood, and nowhere else in the group. An open question takes that place.
 * A part without a value has its hint alone: its counter is not known to be there.
 * Without a part to show the section says that Home Assistant tells none.
 */
export function Parts({
  parts,
  unread = [],
  controls,
  t,
  language,
  tray = false,
}: {
  parts: readonly Part[];
  /** Those whose sensor has no value. */
  unread?: readonly PartKey[];
  /** None hides the question: a row then opens only how to clean the part. */
  controls: Controls | null | undefined;
  t: Translate;
  language: string;
  /** The dock has a cleaning tray (the live push's `dock_tray`). */
  tray?: boolean;
}) {
  const shown = partsToShow(parts, unread);
  const sending = controls?.partSending === true;
  // A part without a value has no question, but one whose reset is on its way keeps it.
  const asks = (key: PartKey) => !!controls && (sending || !unread.includes(key));
  return (
    <Section class="parts" icon="parts" title={t('tiles.parts')}>
      {shown.length === 0 && <p class="control-note">{t('maintenance.no_parts')}</p>}
      <PartList
        parts={shown}
        pending={controls?.pendingPart ?? null}
        sending={sending}
        notice={controls?.resetNotice ?? null}
        t={t}
        row={(part, state) => <PartRow part={part} t={t} language={language} tray={tray} {...state} />}
        about={({ key }) => (
          <>
            <p>{t(PART_HINTS[key])}</p>
            {asks(key) && !isCleaned(key) && <p class="part-keep">{t('part.keep_counter')}</p>}
          </>
        )}
        ask={({ key }) =>
          asks(key)
            ? {
                name: t('part.reset'),
                text: t(isCleaned(key) ? 'part.ask_cleaned' : 'part.ask_replaced'),
                confirm: t('part.reset'),
                cancel: t('part.cancel'),
                busy: controls!.busy,
                onConfirm: () => controls!.resetPart(key),
              }
            : null
        }
      />
    </Section>
  );
}
