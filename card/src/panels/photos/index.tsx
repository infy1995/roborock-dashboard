// "Photos": the saved obstacle photos by day, and one of them opened in their
// place. The grid stays mounted, hidden, under an opened photo, so that its
// pictures stay; the place in the page and the focus come back with "Back".
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { Photo, PhotosPayload } from '../../data/types';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { FILTERS, Filters, Grid, newestFirst, type PhotoFilter } from './grid';
import { Viewer } from './viewer';

/** Where an opened photo was in the grid. */
interface Place {
  uid: string;
  /** The photos of the filter when it was last among them, newest first. */
  order: string[];
  /** How far below the top of the window its tile was. */
  top: number;
  /**
   * Deleted by the user, or a delete is on its way, so its tile does not get the
   * focus back; a refused delete clears it.
   */
  deleted?: boolean;
}

/** The element or shadow host an element is in. */
const parentOf = (element: Element): Element | null =>
  element.parentElement ?? (element.getRootNode() as Partial<ShadowRoot>).host ?? null;

/** The nearest box around the element that scrolls; null if the page does. */
function scroller(element: Element): Element | null {
  for (let up = parentOf(element); up; up = parentOf(up)) {
    const { overflowY } = getComputedStyle(up);
    if ((overflowY === 'auto' || overflowY === 'scroll') && up.scrollHeight > up.clientHeight) {
      return up;
    }
  }
  return null;
}

/**
 * Scrolls the tile back to where it was. The page, or the panel of a panel view,
 * was shorter while a photo was open, and the browser kept less of its scroll.
 */
function keepPlace(tile: HTMLElement, top: number): void {
  const by = tile.getBoundingClientRect().top - top;
  if (by === 0) {
    console.debug('roborock-dashboard-card: back to the photos: no scroll needed');
    return;
  }
  const box = scroller(tile);
  if (box) {
    box.scrollTop += by;
  } else {
    window.scrollBy(0, by);
  }
  console.debug(
    'roborock-dashboard-card: back to the photos: scrolled %s by %s px',
    box ? 'the box that holds them' : 'the page',
    by,
  );
}

/**
 * Gives the focus back to the tile of a closed photo; if that is gone, to the
 * next one, else the one before, else the first filter.
 */
function returnTo(root: HTMLElement, place: Place): void {
  const tiles = new Map(
    [...root.querySelectorAll<HTMLElement>('.photo-tile')].map((tile) => [tile.dataset.photo, tile]),
  );
  const at = place.order.indexOf(place.uid);
  const candidates = [
    ...(place.deleted ? [] : [place.uid]),
    ...place.order.slice(at + 1),
    ...place.order.slice(0, at).reverse(),
  ];
  const tile = tiles.get(candidates.find((uid) => tiles.has(uid)));
  if (tile) {
    keepPlace(tile, place.top);
    focusIfLost(tile);
    return;
  }
  const first = root.querySelector<HTMLElement>('.photo-filters button');
  if (first) {
    focusIfLost(first);
  }
}

const ASK = 'asking for new links';

export function PhotosPanel({ data, t, language }: PanelProps) {
  // A higher count subscribes anew: the links of the pictures stop working
  // after a day and after a restart of Home Assistant.
  const [retries, setRetries] = useState(0);
  const photos = data.usePhotos(retries);
  const payload = photos.status === 'ready' ? photos.data : null;
  /** The links of the pictures that failed to load. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  // The list that last made the panel ask anew, and the first one that answered.
  const asked = useRef<{ from: PhotosPayload | null; answer: PhotosPayload | null }>({
    from: null,
    answer: null,
  });
  if (payload && asked.current.from && !asked.current.answer && payload !== asked.current.from) {
    asked.current.answer = payload;
  }
  const said = useRef<string | null>(null);
  // Once for a list; never for the first one with new links, whose pictures
  // then fail for another reason, so that it does not go on for ever.
  const onFail = (photo: Photo) => {
    setFailed((old) => new Set(old).add(photo.url));
    const reason =
      payload === asked.current.from
        ? 'already asked for this list'
        : payload === asked.current.answer
          ? 'the new links failed too, not asking again'
          : ASK;
    if (reason === ASK) {
      asked.current = { from: payload, answer: null };
      setRetries((count) => count + 1);
    }
    if (reason !== said.current || reason === ASK) {
      console.debug('roborock-dashboard-card: a photo did not load: %s', reason);
    }
    said.current = reason;
  };

  const [filter, setFilter] = useState<PhotoFilter>('all');
  const shown = payload ? newestFirst(payload.photos).filter(FILTERS[filter]) : [];
  const [openUid, setOpenUid] = useState<string | null>(null);
  const place = useRef<Place | null>(null);
  // The last refused change. Shown with its photo; an answer that comes after
  // the photo closed is shown over the photos, until a photo opens or the filter
  // changes. A photo that closes takes what was shown with it.
  const [refused, setRefused] = useState<{ uid: string; code: string } | null>(null);
  const close = () => {
    setRefused(null);
    setOpenUid(null);
  };
  // It closes only when it leaves the list, not the filter.
  const viewed = payload?.photos.find((photo) => photo.uid === openUid);
  if (viewed && shown.some((photo) => photo.uid === viewed.uid)) {
    place.current!.order = shown.map((photo) => photo.uid);
  }
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (viewed || place.current === null) {
      return;
    }
    if (openUid !== null) {
      // Also the user's own delete: Home Assistant tells the list before it answers.
      console.debug(
        photos.status === 'error'
          ? 'roborock-dashboard-card: the photo list failed; back to the photos'
          : place.current.deleted
            ? 'roborock-dashboard-card: the deleted photo is no longer listed; back to the photos'
            : 'roborock-dashboard-card: the open photo is no longer listed; back to the photos',
      );
      close();
    }
    returnTo(root.current!, place.current);
    place.current = null;
  });
  const onOpen = (photo: Photo, tile: HTMLElement) => {
    place.current = {
      uid: photo.uid,
      order: shown.map((one) => one.uid),
      top: tile.getBoundingClientRect().top,
    };
    setRefused(null);
    setOpenUid(photo.uid);
  };
  const onFilter = (next: PhotoFilter) => {
    setRefused(null);
    setFilter(next);
  };

  let content;
  if (photos.status === 'loading') {
    content = <Notice>{t('notice.loading')}</Notice>;
  } else if (photos.status === 'error') {
    content = <ErrorNotice code={photos.code} t={t} />;
  } else if (!photos.data.readable) {
    content = <Notice alert>{t('photos.unreadable')}</Notice>;
  } else {
    const { saving } = photos.data;
    content = (
      <>
        <div class="photo-grid" hidden={viewed !== undefined}>
          <Filters filter={filter} onFilter={onFilter} t={t} />
          {refused && !viewed && (
            <Notice alert>{t('photos.change_failed', { code: refused.code })}</Notice>
          )}
          {photos.data.photos.length === 0 ? (
            <Notice>{t(saving ? 'photos.empty' : 'photos.saving_off')}</Notice>
          ) : (
            <Grid
              photos={shown}
              failed={failed}
              onFail={onFail}
              onOpen={onOpen}
              t={t}
              language={language}
            />
          )}
        </div>
        {viewed && (
          <Viewer
            key={viewed.uid}
            photo={viewed}
            payload={photos.data}
            data={data}
            failed={failed}
            onFail={onFail}
            onBack={close}
            onDeleting={(sending) => {
              if (place.current?.uid === viewed.uid) {
                place.current.deleted = sending;
              }
            }}
            onDeleted={() => {
              // The list without it may have closed it already, before the answer.
              if (place.current?.uid === viewed.uid) {
                place.current.deleted = true;
                setOpenUid(null);
              }
            }}
            refused={refused?.uid === viewed.uid ? refused.code : null}
            onRefused={(code) => setRefused(code === null ? null : { uid: viewed.uid, code })}
            t={t}
            language={language}
          />
        )}
      </>
    );
  }
  return (
    <div class="photos-panel" ref={root}>
      {content}
    </div>
  );
}
