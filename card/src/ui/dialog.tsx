// The one modal of the card: a native `<dialog>` that is shown modal while it
// is wanted, shown again as a modal if something showed it otherwise, closed by
// a click on the dimmed page, and deaf to the click that opened it. The photo
// viewer is its user; what stands in it is the caller's.
import type { ComponentChildren, RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { markMore } from './region';

/**
 * How soon after the dialog opened a press still belongs to the double click or
 * tap whose first click opened it, in milliseconds: the time of a double click.
 */
const QUICK = 500;

export function ModalDialog({
  dialogRef,
  name,
  wanted,
  showing,
  onClose,
  class: className,
  labelledBy,
  scrollName,
  children,
}: {
  /** The element, which the caller needs to ask whether it is open and to close it. */
  dialogRef: RefObject<HTMLDialogElement | null>;
  /** What the debug lines call it. */
  name: string;
  /** Whether it is to be open. */
  wanted: boolean;
  /**
   * Which opening or step this is, counted by the caller: a dialog closed is
   * not shown again for the same one, but is for a newer one.
   */
  showing: number;
  /**
   * It closed, however that came: the showing it was shown for (null if none),
   * and its element. The browser gave the focus back to what opened it.
   */
  onClose?(showing: number | null, dialog: HTMLDialogElement): void;
  class?: string;
  labelledBy?: string;
  /** What a scroll container is called for the keyboard (`data-scroll-name`). */
  scrollName?: string;
  children: ComponentChildren;
}) {
  // For the listener of `close`, which is added once.
  const latest = useRef({ onClose });
  latest.current.onClose = onClose;
  // A click on the dimmed page closes it: one that began there too, and not a
  // second one of a double click.
  const pressed = useRef(false);
  // A click on a button of the dialog counts from the keyboard or an assistive
  // tool, or when it was pressed in the open dialog a while after it opened: not
  // one of the double click or tap whose first click opened it, nor one pressed
  // on the page before it opened. Quick clicks after that all count. `began` is
  // when the press of the next click began in it, null for none.
  const opened = useRef(0);
  const began = useRef<number | null>(null);
  // The showing the dialog was shown for, and the one that was closed (by
  // Escape, a button, a click beside it or because it is no longer wanted)
  // while its close event, which comes later, has not told so: a draw before
  // that does not show that showing again, but shows a newer one. Both are
  // forgotten with the close event.
  const shownFor = useRef<number | null>(null);
  const closedFor = useRef<number | null>(null);
  // The element follows what is wanted, from what it is: a dialog shown
  // otherwise than modal is shown again as one.
  useLayoutEffect(() => {
    // Rendered by this component, so there when the effects run.
    const element = dialogRef.current!;
    if (!element.open && shownFor.current !== null && closedFor.current === null) {
      closedFor.current = shownFor.current;
      console.debug(`roborock-dashboard-card: ${name} was closed; not shown again before it says so`);
    }
    if (wanted) {
      if (!element.open) {
        if (closedFor.current === showing) {
          return;
        }
        closedFor.current = null;
        began.current = null;
        opened.current = performance.now();
        element.showModal();
      } else if (!element.matches(':modal')) {
        console.debug(`roborock-dashboard-card: ${name} was not modal; shown again`);
        element.close();
        element.showModal();
      }
      // Also a step in the open dialog.
      shownFor.current = showing;
    } else if (element.open) {
      element.close();
    }
  });
  useLayoutEffect(() => {
    // Rendered by this component, so there when the effects run.
    const element = dialogRef.current!;
    const closed = () => {
      // Shown again since it was closed, as when it was made modal or another
      // showing was opened.
      if (element.open) {
        return;
      }
      const was = shownFor.current;
      shownFor.current = null;
      closedFor.current = null;
      latest.current.onClose?.(was, element);
    };
    // The dialog is the one box that scrolls, in a low window: its bottom edge
    // fades while more lies below.
    const scrolled = () => markMore(element);
    element.addEventListener('close', closed);
    element.addEventListener('scroll', scrolled);
    window.addEventListener('resize', scrolled);
    return () => {
      element.removeEventListener('close', closed);
      element.removeEventListener('scroll', scrolled);
      window.removeEventListener('resize', scrolled);
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      class={className ? `modal-dialog ${className}` : 'modal-dialog'}
      aria-labelledby={labelledBy}
      data-scroll-name={scrollName}
      onPointerDown={(event) => {
        pressed.current = event.target === event.currentTarget;
        began.current = performance.now();
      }}
      onClickCapture={(event) => {
        const pressedAt = began.current;
        began.current = null;
        // A click without a pointer is of the keyboard or of an assistive tool.
        const pointer = (event as unknown as Partial<PointerEvent>).pointerType;
        if (!pointer || !(event.target as Element).closest('button')) {
          return;
        }
        const why =
          pressedAt === null
            ? 'a click that did not begin in it'
            : pressedAt - opened.current < QUICK
              ? 'a click right after it opened'
              : null;
        if (why) {
          console.debug(`roborock-dashboard-card: ${name}: %s ignored`, why);
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        if (pressed.current && event.target === event.currentTarget && event.detail === 1) {
          console.debug(`roborock-dashboard-card: ${name} closed by a click beside it`);
          dialogRef.current?.close();
        }
        pressed.current = false;
      }}
    >
      {children}
    </dialog>
  );
}
