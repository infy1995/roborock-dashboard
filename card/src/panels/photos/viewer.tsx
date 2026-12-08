// One photo, large, with its star and a way to delete it. A delete, and a star
// removed where that lets the next cleanup delete the photo, ask first, inline.
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DashboardData } from '../../card/panels';
import type { Photo, PhotosPayload } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import type { Translate } from '../../i18n';
import { Notice } from '../../ui/notice';
import { Picture, seenAt, Star } from './grid';

const DAY_S = 86_400;

/**
 * Whether the next cleanup would delete the photo without its star: the keeping
 * time ends within a day, or as many newer unstarred photos are kept as may be.
 * The day is a margin for the browser's clock, which may be behind.
 */
export function deletedWithoutStar(photo: Photo, payload: PhotosPayload, now: number): boolean {
  const newer = payload.photos.filter((other) => !other.starred && other.seen > photo.seen);
  const age = now / 1000 - photo.seen;
  return age + DAY_S > payload.keep_days * DAY_S || newer.length >= payload.max_unstarred;
}

type Question = 'delete' | 'unstar';

export function Viewer({
  photo,
  payload,
  data,
  failed,
  onFail,
  onBack,
  onDeleting,
  onDeleted,
  refused,
  onRefused,
  t,
  language,
}: {
  photo: Photo;
  payload: PhotosPayload;
  data: DashboardData;
  failed: ReadonlySet<string>;
  onFail(photo: Photo): void;
  onBack(): void;
  /**
   * A delete is sent (true), or was refused (false). Home Assistant tells the
   * list without the photo before it answers, so the panel learns it first.
   */
  onDeleting(sending: boolean): void;
  /** The photo was deleted. */
  onDeleted(): void;
  /** The code of the last change of this photo that was refused. */
  refused: string | null;
  /**
   * A change was refused (its code), or a new one starts (null). The panel keeps
   * it, to show it over the photos when the answer comes after this one closed.
   */
  onRefused(code: string | null): void;
  t: Translate;
  language: string;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  // While a change is on its way, no other is sent: a double click would take
  // back what the first click did, once the list tells the first one.
  const [busy, setBusy] = useState(false);
  const questionId = useId();
  const back = useRef<HTMLButtonElement>(null);
  const star = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // What asked the last question, which gets the focus back when it is answered.
  const asker = useRef<Question | null>(null);
  // Only the user opens a photo. The tile that did is hidden, but the browser
  // may still count it as focused, so the focus is moved, not only restored.
  useLayoutEffect(() => back.current!.focus(), []);
  // The user asked or answered, also where a click does not focus the button
  // (Safari): the question gets the focus, and the button that asked it back.
  useLayoutEffect(() => {
    if (question !== null) {
      cancel.current!.focus();
    } else if (asker.current !== null) {
      (asker.current === 'delete' ? remove : star).current!.focus();
      asker.current = null;
    }
  }, [question]);

  /**
   * Runs a change. Any refusal is shown, `not_found` too: the vacuum is not
   * loaded, or the photo was already gone (deleted elsewhere or by a cleanup
   * while the change was on its way); the list without it closes it anyway.
   */
  const run = async (
    change: () => Promise<string | null>,
    done: () => void = () => {},
    refusedThen: () => void = () => {},
  ) => {
    setBusy(true);
    let code: string | null;
    try {
      code = await change();
    } catch {
      // The error is not logged: it could hold the photo.
      console.debug('roborock-dashboard-card: a photo change failed without an answer');
      code = 'unknown';
    }
    setBusy(false);
    if (code === null) {
      done();
    } else {
      refusedThen();
      onRefused(code);
    }
  };
  const ask = (asked: Question) => {
    asker.current = asked;
    setQuestion(asked);
  };
  /** Whether a change is on its way, which a click then waits for. */
  const waiting = () => {
    if (busy) {
      console.debug('roborock-dashboard-card: a photo change is on its way; click ignored');
    }
    return busy;
  };
  const toggleStar = () => {
    if (waiting()) {
      return;
    }
    onRefused(null);
    if (photo.starred && deletedWithoutStar(photo, payload, Date.now())) {
      ask('unstar');
    } else {
      void run(() => data.starPhoto(photo.uid, !photo.starred));
    }
  };
  const askDelete = () => {
    if (!waiting()) {
      onRefused(null);
      ask('delete');
    }
  };
  const confirm = () => {
    setQuestion(null);
    if (question === 'delete') {
      onDeleting(true);
      void run(() => data.deletePhoto(photo.uid), onDeleted, () => onDeleting(false));
    } else {
      void run(() => data.starPhoto(photo.uid, false));
    }
  };
  const blocked = busy ? 'true' : undefined;

  const name = obstacleName(photo, t);
  return (
    <div class="photo-viewer">
      <button ref={back} type="button" class="back" onClick={onBack}>
        {t('photos.back')}
      </button>
      <div class="photo-view">
        <Picture photo={photo} alt={name} failed={failed} onFail={onFail} />
        <div class="photo-facts">
          <h2>{name}</h2>
          <p class="secondary">
            {t('photos.headline', {
              day: dayLabel(seenAt(photo), new Date(), t, language),
              time: formatTime(photo.seen),
            })}
          </p>
          {photo.accuracy !== null && (
            <p class="secondary">{t('photos.accuracy', { accuracy: photo.accuracy })}</p>
          )}
          {refused !== null && <Notice alert>{t('photos.change_failed', { code: refused })}</Notice>}
          {question === null ? (
            <div class="photo-actions">
              <button
                ref={star}
                type="button"
                class={photo.starred ? 'starred' : undefined}
                aria-disabled={blocked}
                onClick={toggleStar}
              >
                <Star />
                {t(photo.starred ? 'photos.unstar' : 'photos.star')}
              </button>
              <button ref={remove} type="button" aria-disabled={blocked} onClick={askDelete}>
                {t('photos.delete')}
              </button>
            </div>
          ) : (
            // Named by its text, which a screen reader says as the focus enters it.
            <div class="photo-question" role="group" aria-labelledby={questionId}>
              <p id={questionId}>
                {t(question === 'delete' ? 'photos.delete_question' : 'photos.unstar_question')}
              </p>
              <div class="photo-actions">
                <button type="button" class="danger" onClick={confirm}>
                  {t(question === 'delete' ? 'photos.delete' : 'photos.unstar')}
                </button>
                <button ref={cancel} type="button" onClick={() => setQuestion(null)}>
                  {t('photos.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
