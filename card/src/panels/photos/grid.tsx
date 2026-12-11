// The saved photos by day, newest first, and the filters above them.
import type { Photo } from '../../data/types';
import { byDay, dayLabel, formatTime } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import type { Translate } from '../../i18n';
import { Icon } from '../../ui/icon';
import { Picture, type PictureState } from '../../ui/media-viewer';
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

/**
 * What the picture of a photo shows: an empty frame after it failed, until its
 * link changes, and that it failed once new links did not help either.
 */
export function pictureState(
  photo: Photo,
  failed: ReadonlySet<string>,
  gaveUp: ReadonlySet<string>,
): PictureState {
  if (!failed.has(photo.url)) {
    return 'shown';
  }
  return gaveUp.has(photo.url) ? 'failed' : 'retrying';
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
      {byDay(photos, (photo) => new Date(photo.seen * 1000)).map((day) => (
        <Section class="photo-day" key={day.key} title={dayLabel(seenAt(day.items[0]), now, t, language)}>
          <ul>
            {day.items.map((photo) => {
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
                      url={photo.url}
                      alt=""
                      lazy
                      state={pictureState(photo, failed, gaveUp)}
                      onFail={() => onFail(photo)}
                      fallback={<span class="photo-missing">{t('photos.picture_failed')}</span>}
                    />
                    {photo.starred && (
                      <span class="photo-star">
                        <Icon name="favorite" size={16} />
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
