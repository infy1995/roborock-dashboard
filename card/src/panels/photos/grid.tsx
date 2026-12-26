// The saved photos by day, newest first, and the filters that choose them.
import type { Photo } from '../../data/types';
import { dayLabel, formatTime, isoOf } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import { localeFor, type Translate } from '../../i18n';
import { DayGroups } from '../../ui/blocks';
import { Icon } from '../../ui/icon';
import { Picture, type PictureState } from '../../ui/media-viewer';
import { Notice } from '../../ui/notice';
import { Section } from '../../ui/section';

/** All photos, the starred ones, or those of one kind (`kindOf`). */
export type PhotoFilter = 'all' | 'starred' | { kind: string };

/** The kind of the filter that holds the obstacles the robot did not name. */
export const OTHER = 'other';

/** The kind of the one filter for a cable and for several, which the robot tells apart and a person does not. */
const CABLES = 'cables';

/** The kind of a photo for its filter: an obstacle that the robot did not name is Other. */
export const kindOf = (photo: Photo): string =>
  photo.type === 'wire' || photo.type === 'cords' ? CABLES : photo.type === 'obstacle' || photo.type === 'unknown' ? OTHER : photo.type;

/** Whether the filter keeps the photo. */
export function keeps(filter: PhotoFilter, photo: Photo): boolean {
  if (filter === 'all') {
    return true;
  }
  return filter === 'starred' ? photo.starred : kindOf(photo) === filter.kind;
}

/** Whether two filters are the same. */
export const sameFilter = (a: PhotoFilter, b: PhotoFilter): boolean =>
  typeof a === 'object' && typeof b === 'object' ? a.kind === b.kind : a === b;

/** The filter of a kind: its name and how many photos it holds. */
export interface Kind {
  kind: string;
  name: string;
  count: number;
}

/**
 * The kinds of the photos, each once with its count, by name in the language of
 * the card, Other last: a button never moves as photos come.
 */
export function kindsOf(photos: Photo[], t: Translate, language: string): Kind[] {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    counts.set(kindOf(photo), (counts.get(kindOf(photo)) ?? 0) + 1);
  }
  const collator = new Intl.Collator(localeFor(language));
  return [...counts]
    .map(([kind, count]) => ({
      kind,
      name:
        kind === OTHER
          ? t('photos.filter_other')
          : kind === CABLES
            ? t('photos.filter_cables')
            : obstacleName({ type: kind, code: null }, t),
      count,
    }))
    .sort((a, b) => Number(a.kind === OTHER) - Number(b.kind === OTHER) || collator.compare(a.name, b.name));
}

export function newestFirst(photos: Photo[]): Photo[] {
  return [...photos].sort((a, b) => b.seen - a.seen);
}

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

/** One filter: a row of List, on a phone a chip; its count in its name ("Cables, 5"). */
function FilterButton({
  name,
  count,
  pressed,
  star,
  onClick,
  t,
}: {
  name: string;
  count: number;
  pressed: boolean;
  star?: boolean;
  onClick(): void;
  t: Translate;
}) {
  return (
    <button
      type="button"
      class="photo-filter"
      aria-pressed={pressed ? 'true' : 'false'}
      aria-label={t('photos.filter_count', { filter: name, count })}
      onClick={onClick}
    >
      <span class="photo-filter-name">
        {star && <Icon name="favorite" size={16} />}
        {/* A chip too narrow for "Fabric/paper balls" breaks it after its slash. */}
        {name.split('/').flatMap((part, at) => (at === 0 ? [part] : ['/', <wbr />, part]))}
      </span>
      <span class="photo-filter-count">{count}</span>
    </button>
  );
}

/**
 * The section "Show" of List: All and Favorites, then a filter per kind that
 * has a photo, under the label "Obstacle type"; under them, while photos are
 * listed, the one line that says why no new ones come.
 */
export function Filters({
  filter,
  onFilter,
  photos,
  kinds,
  line,
  t,
}: {
  filter: PhotoFilter;
  onFilter(filter: PhotoFilter): void;
  /** All the photos listed. */
  photos: Photo[];
  kinds: Kind[];
  /** Why no new photos come, while photos are listed; null for nothing to say. */
  line: string | null;
  t: Translate;
}) {
  const button = (one: PhotoFilter, name: string, count: number, star = false) => (
    <FilterButton
      key={typeof one === 'object' ? `kind:${one.kind}` : one}
      name={name}
      count={count}
      pressed={sameFilter(one, filter)}
      star={star}
      onClick={() => onFilter(one)}
      t={t}
    />
  );
  return (
    <Section class="photo-filters" icon="photos" title={t('region.filters')}>
      <div class="photo-filter-list">
        {button('all', t('photos.filter_all'), photos.length)}
        {button('starred', t('photos.filter_starred'), photos.filter((photo) => photo.starred).length, true)}
      </div>
      {kinds.length > 0 && (
        <>
          <p class="photo-filter-kinds">{t('photos.filter_kinds')}</p>
          <div class="photo-filter-list">
            {kinds.map((one) => button({ kind: one.kind }, one.name, one.count))}
          </div>
        </>
      )}
      {line !== null && <p class="photo-line">{line}</p>}
    </Section>
  );
}

export function Grid({
  photos,
  shown,
  failed,
  gaveUp,
  onFail,
  onOpen,
  t,
  language,
}: {
  /** The photos of the filter, newest first. */
  photos: Photo[];
  /** The photo shown beside the grid, ringed; null where none is. */
  shown: string | null;
  failed: ReadonlySet<string>;
  gaveUp: ReadonlySet<string>;
  onFail(photo: Photo): void;
  onOpen(photo: Photo): void;
  t: Translate;
  language: string;
}) {
  if (photos.length === 0) {
    return <Notice>{t('photos.filter_empty')}</Notice>;
  }
  const now = new Date();
  return (
    <DayGroups
      items={photos}
      timeOf={(photo) => photo.seen}
      label={(first) => dayLabel(isoOf(first.seen), now, t, language)}
      itemKey={(photo) => photo.uid}
    >
      {(photo) => {
        const name = obstacleName(photo, t);
        const time = formatTime(photo.seen);
        // A time beyond the dates of the browser has none to show.
        const seen = isoOf(photo.seen);
        const tile =
          photo.accuracy === null
            ? t('photos.tile_without_accuracy', { name, time })
            : t('photos.tile', { name, accuracy: photo.accuracy, time });
        // The star is drawn; the name says it.
        const named = photo.starred ? t('photos.tile_favorite', { tile }) : tile;
        const label = gaveUp.has(photo.url) ? t('photos.tile_failed', { tile: named }) : named;
        return (
          <button
            type="button"
            class="photo-tile"
            data-photo={photo.uid}
            aria-label={label}
            aria-current={photo.uid === shown ? 'true' : undefined}
            onClick={() => onOpen(photo)}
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
              {seen !== null && <time dateTime={seen}>{time}</time>}
            </span>
          </button>
        );
      }}
    </DayGroups>
  );
}
