// The parts of the vacuum and its dock in the group Maintenance of Settings: what is left
// of each, how to clean it and the reset of its counter. The row Maintenance of "Now"
// (panels/now/tiles.tsx) says in one line whether one of them is due.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controls } from '../../data/controls';
import type { Part, PartKey } from '../../data/facts';
import type { Translate } from '../../i18n';
import { isCleaned, PART_HINTS, PartRow } from '../../ui/blocks';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { Question } from '../../ui/question';
import { Section } from '../../ui/section';
import { WarningList } from '../../ui/warnings';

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
  // What has the focus before this render: a row that moves in the order may lose it.
  const focusWasIn = holdsFocus(list.current);
  const focusWasInOpen = open !== null && holdsFocus(rows.current.get(open)?.parentElement ?? null);
  const focused = focusWasIn ? ((list.current!.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement) : null;
  // The answer closes the question; a focus in it goes back to the row.
  useLayoutEffect(() => {
    if (wasSending.current && !sending) {
      if (focusWasInOpen) {
        close();
      }
      setOpen(null);
    }
    wasSending.current = sending;
  }, [sending]);
  // An open row that a push took away closes. A focus lost as its row moved goes back to where it was,
  // one lost with a row to the first one, and one lost with the question alone (the controls went) to its row.
  useLayoutEffect(() => {
    // Not while its reset is sent: the question is back with a row that was gone for a moment.
    if (open !== null && !sending && !shown.some((part) => part.key === open)) {
      setOpen(null);
    }
    if (focused && list.current?.contains(focused)) {
      if (focusIfLost(focused)) {
        console.debug('roborock-dashboard-card: parts: the focused row moved; it keeps the focus');
      }
      return;
    }
    const kept = focusWasInOpen && shown.some((part) => part.key === open) ? rows.current.get(open!) : undefined;
    const next = kept ?? list.current?.querySelector<HTMLElement>('button');
    if (focusWasIn && next && focusIfLost(next)) {
      console.debug(
        kept
          ? 'roborock-dashboard-card: parts: the focused question went; focus to its row'
          : 'roborock-dashboard-card: parts: the focused row went; focus to the first one',
      );
    }
  });
  return (
    <Section class="parts" icon="parts" title={t('tiles.parts')}>
      {shown.length === 0 && <p class="control-note">{t('maintenance.no_parts')}</p>}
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
              // Its ring stands in the question while that is open.
              waiting={waiting && !(sending && expanded)}
              // The question of a reset on its way stays until the answer.
              disabled={sending || waiting}
              buttonRef={(element) => {
                if (element) rows.current.set(part.key, element);
              }}
              onToggle={() => (expanded ? close() : setOpen(part.key))}
            >
              {expanded && (
                <div class="part-tile">
                  <p>{t(PART_HINTS[part.key])}</p>
                  {controls && (sending || !unread.includes(part.key)) && (
                    <>
                      {!isCleaned(part.key) && <p class="part-keep">{t('part.keep_counter')}</p>}
                      <Question
                        about={part.key}
                        name={t('part.reset')}
                        text={t(isCleaned(part.key) ? 'part.ask_cleaned' : 'part.ask_replaced')}
                        confirm={t('part.reset')}
                        cancel={t('part.cancel')}
                        busy={controls.busy}
                        sending={sending}
                        onConfirm={() => controls.resetPart(part.key)}
                        onCancel={close}
                      />
                    </>
                  )}
                </div>
              )}
              {failed !== null && !expanded && (
                <div class="part-notice section-warning">
                  <WarningList warnings={[]} notices={[failed]} t={t} />
                </div>
              )}
            </PartRow>
          );
        })}
      </ul>
    </Section>
  );
}
