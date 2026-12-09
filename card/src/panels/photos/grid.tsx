// The saved photos by day, newest first, and the filters above them.
import type { Photo } from '../../data/types';
import { dayLabel, formatTime } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import type { Translate } from '../../i18n';
import { Notice } from '../../ui/notice';
import { Section } from '../../ui/section';

export type PhotoFilter = 'all' | 'pets' | 'obstacles' | 'starred';

/** Which photos each filter keeps, in the order of the buttons. */
export const FILTERS: Record<PhotoFilter, (photo: Photo) => boolean> = {
  all: () => true,
  pets: (photo) => photo.type === 'pet',
  obstacles: (photo) => photo.type !== 'pet',
  starred: (photo) => photo.starred,
};

export function newestFirst(photos: Photo[]): Photo[] {
  return [...photos].sort((a, b) => b.seen - a.seen);
}

/** The time a photo was saved, as ISO text. */
export const seenAt = (photo: Photo) => new Date(photo.seen * 1000).toISOString();

/** A star, filled or drawn as an outline. */
export function Star() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.2l2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.5l-5.4 2.9 1.2-5.9-4.4-4.1 6-.7z" />
    </svg>
  );
}

/**
 * The frame of a picture, 4:3. A picture that failed to load leaves it empty
 * until its link changes, and says so once new links did not help either.
 */
export function Picture({
  photo,
  alt,
  lazy,
  failed,
  gaveUp,
  onFail,
  t,
}: {
  photo: Photo;
  alt: string;
  lazy?: boolean;
  failed: ReadonlySet<string>;
  gaveUp: ReadonlySet<string>;
  onFail(photo: Photo): void;
  t: Translate;
}) {
  return (
    <span class="photo-frame">
      {failed.has(photo.url) ? (
        gaveUp.has(photo.url) && <span class="photo-missing">{t('photos.picture_failed')}</span>
      ) : (
        <img
          src={photo.url}
          alt={alt}
          loading={lazy ? 'lazy' : undefined}
          onError={() => onFail(photo)}
        />
      )}
    </span>
  );
}

export function Filters({
  filter,
  onFilter,
  t,
}: {
  filter: PhotoFilter;
  onFilter(filter: PhotoFilter): void;
  t: Translate;
}) {
  return (
    <div class="photo-filters">
      {(Object.keys(FILTERS) as PhotoFilter[]).map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={name === filter ? 'true' : 'false'}
          onClick={() => onFilter(name)}
        >
          {t(`photos.filter_${name}`)}
        </button>
      ))}
    </div>
  );
}

/** The photos, newest first, under the day each was saved on. */
function byDay(photos: Photo[]) {
  const days: { key: string; photos: Photo[] }[] = [];
  for (const photo of photos) {
    const key = new Date(photo.seen * 1000).toDateString();
    if (days.at(-1)?.key !== key) {
      days.push({ key, photos: [] });
    }
    days.at(-1)!.photos.push(photo);
  }
  return days;
}

export function Grid({
  photos,
  failed,
  gaveUp,
  onFail,
  onOpen,
  t,
  language,
}: {
  /** The photos of the filter, newest first. */
  photos: Photo[];
  failed: ReadonlySet<string>;
  gaveUp: ReadonlySet<string>;
  onFail(photo: Photo): void;
  onOpen(photo: Photo, tile: HTMLElement): void;
  t: Translate;
  language: string;
}) {
  if (photos.length === 0) {
    return <Notice>{t('photos.filter_empty')}</Notice>;
  }
  const now = new Date();
  return (
    <>
      {byDay(photos).map((day) => (
        <Section class="photo-day" key={day.key} title={dayLabel(seenAt(day.photos[0]), now, t, language)}>
          <ul>
            {day.photos.map((photo) => {
              const name = obstacleName(photo, t);
              const time = formatTime(photo.seen);
              const tile =
                photo.accuracy === null
                  ? t('photos.tile_without_accuracy', { name, time })
                  : t('photos.tile', { name, accuracy: photo.accuracy, time });
              // The star is drawn; the name says it.
              const named = photo.starred ? t('photos.tile_favorite', { tile }) : tile;
              const label = gaveUp.has(photo.url)
                ? t('photos.tile_failed', { tile: named })
                : named;
              return (
                <li key={photo.uid}>
                  <button
                    type="button"
                    class="photo-tile"
                    data-photo={photo.uid}
                    aria-label={label}
                    onClick={(event) => onOpen(photo, event.currentTarget)}
                  >
                    <Picture
                      photo={photo}
                      alt=""
                      lazy
                      failed={failed}
                      gaveUp={gaveUp}
                      onFail={onFail}
                      t={t}
                    />
                    {photo.starred && (
                      <span class="photo-star">
                        <Star />
                      </span>
                    )}
                    <span class="photo-caption">
                      <span class="photo-name">{name}</span>
                      <time dateTime={seenAt(photo)}>{time}</time>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      ))}
    </>
  );
}
