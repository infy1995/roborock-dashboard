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
 * Whether the next cleanup would delete the photo without its star: it is older
 * than the keeping time, or as many newer unstarred photos are kept as may be.
 */
export function deletedWithoutStar(photo: Photo, payload: PhotosPayload, now: number): boolean {
  const newer = payload.photos.filter((other) => !other.starred && other.seen > photo.seen);
  return now / 1000 - photo.seen > payload.keep_days * DAY_S || newer.length >= payload.max_unstarred;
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
  /** The photo was deleted, or was gone already. */
  onDeleted(): void;
  t: Translate;
  language: string;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  /** The code of the last change that was refused. */
  const [refused, setRefused] = useState<string | null>(null);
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

  /** Runs a change; a photo that is gone already counts as done. */
  const run = async (
    change: () => Promise<string | null>,
    done: () => void = () => {},
    refusedThen: () => void = () => {},
  ) => {
    setBusy(true);
    const code = await change();
    setBusy(false);
    if (code === 'not_found') {
      console.debug('roborock-dashboard-card: a photo change found the photo gone; taken as done');
    }
    if (code === null || code === 'not_found') {
      done();
    } else {
      refusedThen();
      setRefused(code);
    }
  };
  const ask = (asked: Question) => {
    asker.current = asked;
    setQuestion(asked);
  };
  const toggleStar = () => {
    if (busy) {
      return;
    }
    setRefused(null);
    if (photo.starred && deletedWithoutStar(photo, payload, Date.now())) {
      ask('unstar');
    } else {
      void run(() => data.starPhoto(photo.uid, !photo.starred));
    }
  };
  const askDelete = () => {
    if (!busy) {
      setRefused(null);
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
