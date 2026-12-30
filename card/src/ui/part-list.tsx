// The list of the parts whose rows open: how to clean a part and the question whether to reset
// its counter, under its row. Which row is open, Esc, the focus and the notice of a failed
// reset are kept here; what a row, its tile and its question say comes from the caller, so
// that nothing here knows whose parts they are (panels/settings/parts.tsx).
import { Fragment, type ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { focusable, focusIfLost, holdsFocus } from './focus';
import { useSwapGuard } from './press';
import { Question } from './question';
import { WarningList } from './warnings';

/** What the caller draws a row with (`PartItem` of ui/blocks.tsx): an `li` with the row, a button where it opens, and `children` after it. */
export interface PartRowState {
  /** Whether the row opens; plain text where it does not. */
  opens: boolean;
  /** Whether what stands under the row is open. */
  expanded: boolean;
  /** The row waits for its new value. */
  waiting: boolean;
  /** A tap does nothing now. */
  disabled: boolean;
  /** For the button of the row, or its plain text. */
  buttonRef(element: HTMLElement | null): void;
  onToggle(): void;
  /** What stands under the row: its open tile, or the notice of a failed reset. */
  children: ComponentChildren;
}

/** The words of the question of a reset, whether it waits for another control, and what Yes does. */
export type PartAsk = Pick<Parameters<typeof Question>[0], 'name' | 'text' | 'confirm' | 'cancel' | 'busy' | 'onConfirm'>;

/**
 * The parts, one row open at a time; Cancel, Esc and a second tap close it, and so does the
 * answer of a reset. The focus then stays on the row. A reset that was refused or failed is
 * said under its row, where the question stood; an open question takes that place.
 * Where no row `opens` they are plain text: an open one closes, and its focus goes to that text.
 */
export function PartList<P extends { readonly key: string }>({
  parts,
  opens = true,
  guarded = false,
  reveals = false,
  pending,
  sending,
  notice,
  row,
  about,
  ask,
  t,
}: {
  /** In the order of the list. */
  parts: readonly P[];
  /** Whether the rows open now. */
  opens?: boolean;
  /** A quick press after a row opened or closed is dropped, as that moves what is under it (`useSwapGuard`, strict). */
  guarded?: boolean;
  /**
   * The tile of a row that opens is scrolled into view where it is not whole in it, at once and no
   * further than that. It moves what is under a finger, so it goes with `guarded`.
   */
  reveals?: boolean;
  /** The part whose reset is on its way, or whose new value has not come. */
  pending: P['key'] | null;
  /** A reset is on its way: its question stays and no other row opens. */
  sending: boolean;
  /**
   * Why a reset did not go through, said under its row. One with a new `id` closes that row, which would
   * hide it: a reset that was never on its way has no answer that does.
   */
  notice: { part: P['key']; text: string; id?: number } | null;
  row(part: P, state: PartRowState): ComponentChildren;
  /** What the open tile says over the question, if anything. */
  about?(part: P): ComponentChildren;
  /** The question of an open row; none leaves the tile with `about` alone. */
  ask(part: P): PartAsk | null;
  t: Translate;
}) {
  const [open, setOpen] = useState<P['key'] | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useRef(new Map<P['key'], HTMLElement>());
  const wasSending = useRef(false);
  useSwapGuard(guarded ? String(open) : '', () => list.current, true);
  useLayoutEffect(() => {
    if (reveals && open !== null) {
      // `nearest` moves nothing that is in view already; `instant`, so there is no motion to reduce.
      rows.current.get(open)?.parentElement!.querySelector('.part-tile')?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }
  }, [open]);
  const close = () => {
    if (open !== null) {
      const row = rows.current.get(open);
      if (row) {
        focusable(row).focus();
      }
      setOpen(null);
    }
  };
  // What has the focus before this render: a row that moves in the order may lose it.
  const focusWasIn = holdsFocus(list.current);
  const focusedRow = [...rows.current].find(([, element]) => holdsFocus(element.parentElement))?.[0] ?? null;
  const focusWasInOpen = open !== null && focusedRow === open;
  const focused = focusWasIn ? ((list.current!.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement) : null;
  // The answer closes the question; a focus in it goes back to the row.
  const settle = () => {
    if (focusWasInOpen) {
      close();
    }
    setOpen(null);
  };
  useLayoutEffect(() => {
    if (wasSending.current && !sending) {
      settle();
    }
    wasSending.current = sending;
  }, [sending]);
  useLayoutEffect(() => {
    if (notice?.id !== undefined && notice.part === open) {
      settle();
    }
  }, [notice?.id]);
  // An open row that a push took away, or that does not open any more, closes. A focus lost as its row
  // moved goes back to where it was, one lost with a row to the first one, and one lost with the question
  // alone (the controls went), or as the row became plain text or a button again, to its row.
  useLayoutEffect(() => {
    // Not while its reset is sent: the question is back with a row that was gone for a moment.
    if (open !== null && !sending && !(opens && parts.some((part) => part.key === open))) {
      setOpen(null);
    }
    if (focused && list.current?.contains(focused)) {
      if (focusIfLost(focused)) {
        console.debug('roborock-dashboard-card: parts: the focused row moved; it keeps the focus');
      }
      return;
    }
    const kept = focusedRow !== null && parts.some((part) => part.key === focusedRow) ? rows.current.get(focusedRow) : undefined;
    const next = kept ?? (parts.length > 0 ? rows.current.get(parts[0].key) : undefined);
    if (focusWasIn && next && focusIfLost(focusable(next))) {
      console.debug(
        kept
          ? 'roborock-dashboard-card: parts: the focused question went; focus to its row'
          : 'roborock-dashboard-card: parts: the focused row went; focus to the first one',
      );
    }
  });
  return (
    <ul
      ref={list}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open !== null && !sending) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {parts.map((part) => {
        const key: P['key'] = part.key;
        const waiting = pending === key;
        const expanded = opens && open === key;
        const failed = notice?.part === key ? notice.text : null;
        const question = expanded ? ask(part) : null;
        return (
          <Fragment key={key}>
            {row(part, {
              opens,
              expanded,
              // Its ring stands in the question while that is open.
              waiting: waiting && !(sending && expanded),
              // The question of a reset on its way stays until the answer.
              disabled: sending || waiting,
              buttonRef: (element) => {
                if (element) rows.current.set(key, element);
              },
              onToggle: () => (expanded ? close() : setOpen(key)),
              children: (
                <>
                  {expanded && (
                    <div class="part-tile">
                      {about?.(part)}
                      {question && <Question about={key} {...question} sending={sending} onCancel={close} />}
                    </div>
                  )}
                  {failed !== null && !expanded && (
                    <div class="part-notice section-warning">
                      <WarningList warnings={[]} notices={[failed]} t={t} />
                    </div>
                  )}
                </>
              ),
            })}
          </Fragment>
        );
      })}
    </ul>
  );
}
