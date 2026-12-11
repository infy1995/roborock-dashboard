// The one viewer of photos, for the pins of a map (on "Now" and in "History") and
// for the Photos tab: a photo large with its kind, when it was seen and how sure
// the robot was, steps through the others it was opened with, a strip of them,
// and the star and the delete of a photo Home Assistant saved. Over the card as a
// native modal dialog, or in its place on the page (`inline`). It asks the robot
// for nothing: the caller gives the pictures, and a step asks through it.
import type { ComponentChildren } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Change, PhotoChanges } from '../data/photo-changes';
import { deletedWithoutStar } from '../data/photos';
import type { Photo, PhotosPayload } from '../data/types';
import { dayLabel, formatTime, isoOf } from '../format/dates';
import type { Translate } from '../i18n';
import { IconButton } from './blocks';
import { focusIfLost } from './focus';
import { useWindowMatches } from './form';
import { Icon } from './icon';
import { colourOf } from './kinds';
import { Notice } from './notice';
import { markMore } from './region';

/**
 * How soon after the view opened a press still belongs to the double click or
 * tap whose first click opened it, in milliseconds: the time of a double click.
 */
const QUICK = 500;

/**
 * Where the overlay fills the window, as the stylesheet says it: a modal covers
 * the window, not the card, so the card's forms do not apply to it.
 */
export const FULL_SCREEN = '(max-width: 600px), (max-height: 500px)';

/** The most items the strip shows: on a full screen, and wider. */
const STRIP_FULL_SCREEN = 4;
const STRIP_WIDE = 7;

/** How far a finger moves sideways on the picture to step, in pixels. */
const SWIPE = 48;

/**
 * What a picture shows: the picture, an empty frame that keeps its room while
 * new links are asked for (`retrying`), or what the caller gives in its place
 * once it failed for good.
 */
export type PictureState = 'shown' | 'retrying' | 'failed';

/**
 * The frame of a picture, 4:3: the one picture of the card, in the tiles of
 * Photos, the viewer and its strip. `onFail` hears that the picture did not load.
 */
export function Picture({
  url,
  alt,
  lazy,
  state,
  onFail,
  fallback,
}: {
  url: string;
  alt: string;
  lazy?: boolean;
  state: PictureState;
  onFail(): void;
  /** What a failed picture shows instead of an empty frame. */
  fallback?: ComponentChildren;
}) {
  return (
    <span class="photo-frame">
      {state === 'shown' ? (
        <img src={url} alt={alt} loading={lazy ? 'lazy' : undefined} onError={() => onFail()} />
      ) : (
        state === 'failed' && fallback
      )}
    </span>
  );
}

/** One photo of the viewer, of whatever source. */
export interface MediaItem {
  /** Stays the same for the item while the viewer is open: the strip's keys. */
  key: string;
  /** An obstacle name, as of a photo. */
  kind: string;
  title: string;
  accuracy: number | null;
  /** When it was seen, in seconds; null where nobody knows (a pin's photo not saved). */
  seen: number | null;
  /**
   * The picture, or why there is none: asked for (`loading`), none (`none`), the
   * vacuum busy or the photo not available, new links asked for after it failed
   * (`retrying`, Photos only), or failed with those too (`failed`).
   */
  picture: { url: string } | 'loading' | 'retrying' | 'none' | 'busy' | 'unavailable' | 'failed';
  /** The saved photo; null when it is not saved; undefined while that is not known. */
  photo: Photo | null | undefined;
  /** A link for the strip (a saved photo's), or null for the kind's glyph. */
  thumb: string | null;
  /** The saved photo was deleted elsewhere while it was shown: it says so. */
  gone?: boolean;
}

/** What the viewer changes of a saved photo, and how the caller hears of it. */
export interface MediaActions {
  /** Stars or unstars a photo; resolves to null, or to the code of a refusal. */
  star(uid: string, starred: boolean): Promise<string | null>;
  /** Deletes a photo for good; resolves to null, or to the code of a refusal. */
  remove(uid: string): Promise<string | null>;
  /** Home Assistant answered a delete of the photo. */
  onDeleted(photo: Photo): void;
  /**
   * The changes on their way and the refused ones, kept by the card, so that a
   * change on its way blocks the same photo in every source.
   */
  changes: PhotoChanges;
  /** The list of saved photos, to tell whether removing a star lets it be deleted. */
  payload: PhotosPayload | null;
}

type Question = 'delete' | 'unstar';

/** The kind's glyph in white on a disc of its colour, as the pins of the map draw it. */
function KindMark({ kind }: { kind: string }) {
  return (
    <span class="viewer-kind" style={{ background: colourOf(kind) }}>
      <Icon kind={kind} size={20} />
    </span>
  );
}

/** When the item was seen and how sure the robot was, or the accuracy alone; null for neither. */
function seenLine(item: MediaItem, t: Translate, language: string): string | null {
  // A time beyond the dates of the browser (a store changed by hand) is none.
  const iso = isoOf(item.seen);
  if (iso === null) {
    return item.accuracy === null ? null : t('viewer.accuracy', { accuracy: item.accuracy });
  }
  const day = dayLabel(iso, new Date(), t, language);
  const time = formatTime(item.seen);
  return item.accuracy === null
    ? t('viewer.seen_without_accuracy', { day, time })
    : t('viewer.seen', { day, time, accuracy: item.accuracy });
}

/** The items of the strip around the shown one, `most` at most, and where they start. */
export function stripWindow(count: number, index: number, most: number): [number, number] {
  const start = Math.min(Math.max(0, index - Math.floor((most - 1) / 2)), Math.max(0, count - most));
  return [start, Math.min(count, start + most)];
}

export function MediaViewer({
  items,
  index,
  showing,
  onIndex,
  mode,
  onClose,
  onFail,
  actions,
  back,
  openLarge,
  covered = false,
  t,
  language,
}: {
  /** The items it was opened with that are left. */
  items: MediaItem[];
  /** The one shown; the overlay is open while it is one of `items`. */
  index: number;
  /**
   * Which opening or step this is, counted by the caller: what the guards of
   * the overlay tell apart (a view closed is not shown again for the same one).
   */
  showing: number;
  /** Shows another item, by its place in `items`. */
  onIndex(index: number): void;
  mode: 'overlay' | 'inline';
  /**
   * The overlay closed, however that came: the showing it was shown for (null
   * if none), and its dialog. The browser gave the focus back to what opened it.
   */
  onClose?(showing: number | null, dialog: HTMLDialogElement): void;
  /** The picture of an item did not load; the caller decides what follows. */
  onFail(item: MediaItem): void;
  actions: MediaActions;
  /** Where Back leads on a full screen. */
  back: 'map' | 'photos';
  /** Inline: "Open full view", which shows the item over the card. */
  openLarge?: () => void;
  /**
   * Inline under an open overlay, which shows the refusals and takes them with
   * it: this one neither counts them as seen nor clears them meanwhile.
   */
  covered?: boolean;
  t: Translate;
  language: string;
}) {
  const overlay = mode === 'overlay';
  const item: MediaItem | null = items[index] ?? null;
  const wanted = item !== null;
  const full = useWindowMatches(FULL_SCREEN, false);
  const dialog = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const questionId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const starButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  // The changes on their way and the refused ones: drawn anew as they change.
  const { changes } = actions;
  // The refusals the user saw in the open view, by photo, with their codes: they
  // go with it, so that they do not come back over the page it was opened from.
  const seenRefusals = useRef(new Map<string, string>());
  // For the listener of `close`, which is added once, and the cleanup when the
  // inline viewer goes, which reads whether an overlay covers it by then.
  const latest = useRef({ onClose, changes, covered });
  latest.current.onClose = onClose;
  latest.current.changes = changes;
  latest.current.covered = covered;
  /**
   * The refusals the user saw go: when the overlay closes, and inline when it
   * shows another item or goes. Those refused anew since, which nobody saw, stay.
   */
  const forgetSeen = (why: string) => {
    const { changes: kept } = latest.current;
    let cleared = 0;
    for (const [uid, code] of seenRefusals.current) {
      if (kept.refused.get(uid) === code) {
        kept.refuse(uid, null);
        cleared += 1;
      }
    }
    seenRefusals.current.clear();
    if (cleared > 0) {
      console.debug('roborock-dashboard-card: %s; %s refusals it showed cleared', why, cleared);
    }
  };
  // Inline, the item it showed goes with it; covered by an overlay, the overlay
  // shows its refusals and takes them with it.
  useLayoutEffect(
    () => () => {
      if (!overlay && !latest.current.covered) {
        forgetSeen('viewer: the inline photo went');
      }
    },
    [],
  );
  // A click on the dimmed page closes it: one that began there too, and not a
  // second one of a double click.
  const pressed = useRef(false);
  // A click on a button of the view counts from the keyboard or an assistive
  // tool, or when it was pressed in the open view a while after it opened: not
  // one of the double click or tap whose first click opened it, nor one pressed
  // on the map before it opened. Quick clicks after that all count. `began` is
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
    const element = dialog.current;
    if (!element) {
      return;
    }
    if (!element.open && shownFor.current !== null && closedFor.current === null) {
      closedFor.current = shownFor.current;
      console.debug('roborock-dashboard-card: viewer was closed; not shown again before it says so');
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
        console.debug('roborock-dashboard-card: viewer was not modal; shown again');
        element.close();
        element.showModal();
      }
      // Also a step in the open view.
      shownFor.current = showing;
    } else if (element.open) {
      element.close();
    }
  });
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) {
      return undefined;
    }
    const closed = () => {
      // Shown again since it was closed, as when it was made modal or another
      // showing was opened.
      if (element.open) {
        return;
      }
      const was = shownFor.current;
      shownFor.current = null;
      closedFor.current = null;
      // A question not answered goes with it: opened again, nothing is asked.
      setQuestion(null);
      forgetSeen('viewer closed');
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

  const [, heard] = useState(0);
  useLayoutEffect(() => changes.listen(() => heard((count) => count + 1)), [changes]);

  // The question asked, for the item it was asked of; and what asked it, which
  // gets the focus back when it is answered.
  const [question, setQuestion] = useState<{ key: string; kind: Question } | null>(null);
  const asked = item && question?.key === item.key ? question.kind : null;
  // The question shown at the last draw: the focus moves only when it comes or goes.
  const lastAsked = useRef<Question | null>(null);
  // The item shown last, to hear that it left the items.
  const lastKey = useRef<string | null>(null);
  const open = () => (overlay ? dialog.current!.open : wanted);
  // Whether it was a full screen at the last draw.
  const lastFull = useRef(full);
  useLayoutEffect(() => {
    if (overlay && dialog.current!.open) {
      markMore(dialog.current!);
    }
    const was = lastKey.current;
    lastKey.current = item?.key ?? null;
    const before = lastAsked.current;
    lastAsked.current = asked;
    const crossed = lastFull.current !== full;
    lastFull.current = full;
    if (!overlay && was !== null && was !== (item?.key ?? null)) {
      // Another photo shown from outside (a tap on a tile, a filter): a question
      // open for the one before goes, so that coming back to it asks nothing.
      if (question !== null) {
        setQuestion(null);
      }
      if (!covered) {
        forgetSeen('viewer: another photo shown inline');
      }
    }
    // The refusal shown with the photo is one the user saw.
    const shownRefusal = item?.photo ? (changes.refused.get(item.photo.uid) ?? null) : null;
    if (item?.photo && shownRefusal !== null && open() && !covered) {
      seenRefusals.current.set(item.photo.uid, shownRefusal);
    }
    if (!open()) {
      return;
    }
    // What closes the view: Back on a full screen, else Close.
    const exit = (full ? backButton : closeButton).current;
    // The window crossed the edge of the full screen: the button the focus was
    // on is hidden now, and the browser would drop the focus on the page once it
    // is; it moves to what took its place.
    const hidden = (full ? closeButton : backButton).current;
    if (
      crossed &&
      exit &&
      hidden &&
      (hidden.getRootNode() as Document | ShadowRoot).activeElement === hidden
    ) {
      console.debug(
        'roborock-dashboard-card: viewer: the window crossed the full-screen edge; focus to %s',
        full ? 'Back' : 'Close',
      );
      exit.focus();
      return;
    }
    if (asked !== null && asked !== before) {
      // The question gets the focus, also where a click does not focus the
      // button (Safari).
      cancelButton.current!.focus();
      return;
    }
    if (exit && was !== null && was !== item!.key && !items.some((one) => one.key === was)) {
      // The shown photo left (its delete was done): the focus is on the way out,
      // not on a pill of the photo that took its place.
      console.debug('roborock-dashboard-card: viewer: the shown photo left; focus to %s', 'the way out');
      exit.focus();
      return;
    }
    const pill = (before === 'delete' ? removeButton : starButton).current;
    if (asked === null && before !== null && pill && was === item!.key) {
      // Answered: the pill that asked it gets the focus back (not after a step,
      // which drops the question: the focus stays where the user put it).
      pill.focus();
    } else if (exit) {
      // A pill that went with what it changed (a delete from a pin).
      focusIfLost(exit);
    }
  });

  /** Shows another item; a question open for the one shown is dropped. */
  const go = (next: number) => {
    setQuestion(null);
    onIndex(next);
  };
  const step = (by: 1 | -1) => {
    const next = index + by;
    if (next >= 0 && next < items.length) {
      go(next);
    }
  };
  const close = () => dialog.current?.close();

  // A swipe on the picture with a finger.
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);

  // The link of a thumbnail of the strip that failed, by item: it shows the
  // kind's glyph, and a new link of the item is tried.
  const [thumbFailed, setThumbFailed] = useState<ReadonlyMap<string, string>>(new Map());

  let content: ComponentChildren = null;
  if (item) {
    const { photo, picture } = item;
    const sending = photo ? changes.sending.has(photo.uid) : false;
    const refused = photo ? (changes.refused.get(photo.uid) ?? null) : null;
    /**
     * Runs a change. Any refusal is shown, `not_found` too: the photo was
     * already gone (deleted elsewhere or by a cleanup while the change was on
     * its way); a vacuum that is not loaded is `unavailable`.
     */
    const run = async (
      target: Photo,
      kind: Change,
      change: () => Promise<string | null>,
      done: () => void = () => {},
    ) => {
      changes.send(target.uid, kind);
      let code: string | null;
      try {
        code = await change();
      } catch {
        // The error is not logged: it could hold the photo.
        console.debug('roborock-dashboard-card: a photo change failed without an answer');
        code = 'unknown';
      }
      changes.send(target.uid, null);
      if (code === null) {
        done();
      } else {
        console.debug('roborock-dashboard-card: viewer: refused %s', code);
        // A new refusal, also with the code of one seen before: seen only once
        // it is shown.
        seenRefusals.current.delete(target.uid);
        changes.refuse(target.uid, code);
      }
    };
    const ask = (kind: Question) => {
      setQuestion({ key: item.key, kind });
    };
    /** Whether a change is on its way, which a click then waits for. */
    const waiting = () => {
      if (sending) {
        console.debug('roborock-dashboard-card: a photo change is on its way; click ignored');
      }
      return sending;
    };
    const starTo = (target: Photo, starred: boolean) => {
      console.debug('roborock-dashboard-card: viewer: star %s', starred ? 'on' : 'off');
      void run(target, 'star', () => actions.star(target.uid, starred));
    };
    const deleteNow = (target: Photo) => {
      console.debug('roborock-dashboard-card: viewer: delete');
      void run(target, 'delete', () => actions.remove(target.uid), () => actions.onDeleted(target));
    };
    const toggleStar = (target: Photo) => {
      if (waiting()) {
        return;
      }
      changes.refuse(target.uid, null);
      if (
        target.starred &&
        actions.payload !== null &&
        deletedWithoutStar(target, actions.payload, Date.now())
      ) {
        ask('unstar');
      } else {
        starTo(target, !target.starred);
      }
    };
    const askDelete = (target: Photo) => {
      if (!waiting()) {
        changes.refuse(target.uid, null);
        ask('delete');
      }
    };
    const confirm = (target: Photo) => {
      setQuestion(null);
      if (asked === 'delete') {
        deleteNow(target);
      } else {
        starTo(target, false);
      }
    };
    const blocked = sending ? 'true' : undefined;

    let frame: ComponentChildren;
    if (typeof picture === 'object') {
      frame = (
        <Picture
          key={`${showing} ${item.key}`}
          url={picture.url}
          alt={item.title}
          state="shown"
          onFail={() => onFail(item)}
        />
      );
    } else if (picture === 'retrying' || picture === 'failed') {
      frame = (
        <Picture
          url=""
          alt={item.title}
          state={picture}
          onFail={() => {}}
          fallback={<span class="photo-missing">{t('photos.picture_failed')}</span>}
        />
      );
    } else {
      frame = (
        <p class="viewer-message" role="status">
          {picture === 'loading'
            ? t('notice.loading')
            : t(picture === 'none' ? 'viewer.no_photo' : (`viewer.${picture}` as const))}
        </p>
      );
    }
    const line = seenLine(item, t, language);
    // Inline, beside the grid that it steps through, it has no buttons to step,
    // no position and no strip (the board photos-wide); the arrow keys step.
    const several = overlay && items.length > 1;
    const [from, to] = stripWindow(items.length, index, full ? STRIP_FULL_SCREEN : STRIP_WIDE);
    const title = (
      <div class="viewer-title">
        <h2 id={titleId}>{item.title}</h2>
        {line !== null && <p class="viewer-line">{line}</p>}
      </div>
    );

    /** A thumbnail of the strip: the saved photo's picture, else the kind's glyph. */
    const thumb = (one: MediaItem) => {
      const glyph = <KindMark kind={one.kind} />;
      const own = one.picture;
      if (one.thumb === null) {
        return glyph;
      }
      if (own === 'retrying' || own === 'failed') {
        // The same link as its picture (Photos): what that says.
        return <Picture url="" alt="" state={own} onFail={() => {}} fallback={glyph} />;
      }
      if (typeof own === 'object' && own.url === one.thumb) {
        // One failure, one ask for new links.
        return <Picture url={one.thumb} alt="" lazy state="shown" onFail={() => onFail(one)} />;
      }
      // Another link than its picture (a pin): its glyph once that link failed.
      const link = one.thumb;
      return (
        <Picture
          url={link}
          alt=""
          lazy
          state={thumbFailed.get(one.key) === link ? 'failed' : 'shown'}
          onFail={() => setThumbFailed((old) => new Map(old).set(one.key, link))}
          fallback={glyph}
        />
      );
    };

    content = (
      <div
        class="viewer"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
            return;
          }
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            step(event.key === 'ArrowLeft' ? -1 : 1);
          }
        }}
      >
        {overlay && (
          <div class="viewer-head">
            <IconButton
              icon="previous"
              label={t(back === 'map' ? 'viewer.back_to_map' : 'viewer.back_to_photos')}
              onClick={close}
              class="viewer-back"
              autofocus
              buttonRef={backButton}
            />
            <KindMark kind={item.kind} />
            {title}
            <IconButton
              icon="close"
              label={t('viewer.close')}
              onClick={close}
              class="viewer-close"
              autofocus
              buttonRef={closeButton}
            />
          </div>
        )}
        <div
          class="viewer-frame"
          onPointerDown={(event) => {
            swipe.current =
              event.pointerType === 'touch'
                ? { id: event.pointerId, x: event.clientX, y: event.clientY }
                : null;
          }}
          onPointerCancel={() => {
            swipe.current = null;
          }}
          onPointerUp={(event) => {
            const start = swipe.current;
            swipe.current = null;
            if (!start || start.id !== event.pointerId) {
              return;
            }
            const across = event.clientX - start.x;
            if (Math.abs(across) >= SWIPE && Math.abs(across) > Math.abs(event.clientY - start.y)) {
              step(across < 0 ? 1 : -1);
            }
          }}
        >
          <div class="viewer-picture">{frame}</div>
          {several && (
            <>
              <IconButton
                icon="previous"
                label={t('viewer.previous')}
                onClick={() => step(-1)}
                disabled={index === 0}
                class="viewer-step previous"
              />
              <IconButton
                icon="next"
                label={t('viewer.next')}
                onClick={() => step(1)}
                disabled={index === items.length - 1}
                class="viewer-step next"
              />
              <span class="viewer-position">
                {t('viewer.position', { index: index + 1, count: items.length })}
              </span>
            </>
          )}
          {openLarge && (
            <IconButton icon="openLarge" label={t('viewer.open_large')} onClick={openLarge} class="viewer-open" />
          )}
        </div>
        {/* Inline the title stands under the picture, as the board draws it. */}
        {!overlay && title}
        {(refused !== null || item.gone) && (
          <Notice alert>
            {refused === null || refused === 'not_found'
              ? t('viewer.gone')
              : t('photos.change_failed', { code: refused })}
          </Notice>
        )}
        {asked === null || !photo ? (
          // Always as high as the pills, so that the picture and its buttons stay
          // where they are from one photo to the next (nothing jumps).
          <div key="row" class="viewer-row">
            {photo ? (
              <div class="viewer-actions">
                <button
                  ref={starButton}
                  type="button"
                  class={photo.starred ? 'pill favorite' : 'pill'}
                  aria-disabled={blocked}
                  onClick={() => toggleStar(photo)}
                >
                  <Icon name={photo.starred ? 'favorite' : 'star'} size={20} />
                  {t(photo.starred ? 'photos.unstar' : 'photos.star')}
                </button>
                <button
                  ref={removeButton}
                  type="button"
                  class="pill"
                  aria-disabled={blocked}
                  onClick={() => askDelete(photo)}
                >
                  <Icon name="delete" size={20} />
                  {t('photos.delete')}
                </button>
              </div>
            ) : (
              photo === null &&
              picture !== 'none' && (
                <p class="viewer-line viewer-not-saved">
                  <Icon name="info" size={16} />
                  {t('viewer.not_saved')}
                </p>
              )
            )}
          </div>
        ) : (
          // Named by its text, which a screen reader says as the focus enters it.
          <div key="question" class="viewer-question" role="group" aria-labelledby={questionId}>
            <p id={questionId}>
              {t(asked === 'delete' ? 'photos.delete_question' : 'photos.unstar_question')}
            </p>
            <div class="viewer-actions">
              <button type="button" class="pill danger" onClick={() => confirm(photo)}>
                {t(asked === 'delete' ? 'photos.delete' : 'photos.unstar')}
              </button>
              <button ref={cancelButton} type="button" class="pill" onClick={() => setQuestion(null)}>
                {t('photos.cancel')}
              </button>
            </div>
          </div>
        )}
        {several && (
          <div class="viewer-strip" role="group" aria-label={t('viewer.strip')}>
            {items.slice(from, to).map((one, at) => {
              const place = from + at;
              return (
                <button
                  key={one.key}
                  type="button"
                  class="viewer-strip-item"
                  aria-label={t('viewer.strip_item', {
                    title: one.title,
                    index: place + 1,
                    count: items.length,
                  })}
                  aria-current={place === index ? 'true' : undefined}
                  onClick={() => {
                    if (place !== index) {
                      go(place);
                    }
                  }}
                >
                  {thumb(one)}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (!overlay) {
    return (
      <div ref={root} class="media-viewer inline" aria-labelledby={item ? titleId : undefined}>
        {content}
      </div>
    );
  }
  return (
    <dialog
      ref={dialog}
      class="media-viewer"
      aria-labelledby={titleId}
      data-scroll-name={item?.title}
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
          console.debug('roborock-dashboard-card: viewer: %s ignored', why);
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        if (pressed.current && event.target === event.currentTarget && event.detail === 1) {
          console.debug('roborock-dashboard-card: viewer closed by a click beside it');
          close();
        }
        pressed.current = false;
      }}
    >
      {content}
    </dialog>
  );
}
