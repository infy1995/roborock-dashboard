// "Photos": the saved obstacle photos by day, and one of them opened in their
// place. The grid stays mounted, hidden, under an opened photo, so that its
// pictures stay; the place in the page and the focus come back with "Back".
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { Photo, PhotosPayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import { focusIfLost } from '../../ui/focus';
import { ErrorNotice, Notice } from '../../ui/notice';
import { useScrollRegions } from '../../ui/region';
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
   * Deleted by the user, which Home Assistant answered, so its tile, while the
   * list still has it, does not get the focus back.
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
 * How far below the top of the window the tile is, without the notices over the
 * list, which come and go with an opened photo.
 */
function topOf(root: HTMLElement, tile: HTMLElement): number {
  const notices = root.querySelector('.photo-notices')?.getBoundingClientRect().height ?? 0;
  return tile.getBoundingClientRect().top - notices;
}

/**
 * Scrolls the tile back to where it was. The page, or the panel of a panel view,
 * was shorter while a photo was open, and the browser kept less of its scroll.
 */
function keepPlace(root: HTMLElement, tile: HTMLElement, top: number): void {
  const by = topOf(root, tile) - top;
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
 * The tile of the photo (with `own`) if it is shown; else the next one of
 * `order`, else the one before.
 */
function tileNear(
  root: HTMLElement,
  { uid, order }: { uid: string; order: string[] },
  own: boolean,
): HTMLElement | undefined {
  const tiles = new Map(
    [...root.querySelectorAll<HTMLElement>('.photo-tile')].map((tile) => [tile.dataset.photo, tile]),
  );
  const at = order.indexOf(uid);
  const candidates = [
    ...(own ? [uid] : []),
    ...order.slice(at + 1),
    ...order.slice(0, at).reverse(),
  ];
  return tiles.get(candidates.find((one) => tiles.has(one)));
}

/** Focuses the tile, or without one the first filter, if the focus was lost. */
function focusOn(root: HTMLElement, tile: HTMLElement | undefined): void {
  const target = tile ?? root.querySelector<HTMLElement>('.photo-filters button');
  if (target) {
    focusIfLost(target);
  }
}

/**
 * Gives the focus back to the tile of a closed photo, in its place; if that is
 * gone, to the next one, else the one before, else the first filter.
 */
function returnTo(root: HTMLElement, place: Place): void {
  const tile = tileNear(root, place, !place.deleted);
  if (tile) {
    keepPlace(root, tile, place.top);
  }
  focusOn(root, tile);
}

const ASK = 'asking for new links';
const STOP = 'the new links failed too, not asking again';

export function PhotosPanel({ data, t, language }: PanelProps) {
  // A higher count subscribes anew: the links of the pictures stop working
  // after a day and after a restart of Home Assistant.
  const [retries, setRetries] = useState(0);
  const photos = data.usePhotos(retries);
  const payload = photos.status === 'ready' ? photos.data : null;
  /** The links of the pictures that failed to load, with the list they failed in. */
  const [failures, setFailures] = useState<ReadonlyMap<string, PhotosPayload | null>>(new Map());
  // The list that last made the panel ask anew, and the first one that answered.
  const asked = useRef<{ from: PhotosPayload | null; answer: PhotosPayload | null }>({
    from: null,
    answer: null,
  });
  if (payload && asked.current.from && !asked.current.answer && payload !== asked.current.from) {
    asked.current.answer = payload;
  }
  // Links signed again within the same second are the same: the answer forgets
  // what failed in the list that asked for it, so that its pictures are tried.
  useLayoutEffect(() => {
    const { from, answer } = asked.current;
    if (payload === answer && [...failures.values()].includes(from)) {
      setFailures((old) => new Map([...old].filter(([, list]) => list !== from)));
    }
  }, [payload]);
  const failed: ReadonlySet<string> = new Set(failures.keys());
  /** Those of them that new links did not help: they say so. */
  const [gaveUp, setGaveUp] = useState<ReadonlySet<string>>(new Set());
  const said = useRef<string | null>(null);
  // Once for a list; never for the first one with new links, whose pictures
  // then fail for another reason, so that it does not go on for ever.
  const onFail = (photo: Photo) => {
    setFailures((old) => new Map(old).set(photo.url, payload));
    const reason =
      payload === asked.current.from
        ? 'already asked for this list'
        : payload === asked.current.answer
          ? STOP
          : ASK;
    if (reason === STOP) {
      setGaveUp((old) => new Set(old).add(photo.url));
    }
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
  // The changes on their way and the refused ones, by photo, kept by the card:
  // they outlive the viewer, and the panel while another tab is open. Each
  // refusal is shown with its photo; one whose photo is not open is shown over
  // the photos, until a photo opens or the filter changes. A photo that closes
  // takes its own with it.
  const changes = data.photoChanges;
  const [, heard] = useState(0);
  useLayoutEffect(() => changes.listen(() => heard((count) => count + 1)), [changes]);
  const close = () => {
    changes.refuse(openUid!, null);
    setOpenUid(null);
  };
  // Not that of the photo that is open, or closes in this render.
  const over = [...changes.refused].filter(([uid]) => uid !== openUid);
  // It closes only when it leaves the list, not the filter.
  const viewed = payload?.photos.find((photo) => photo.uid === openUid);
  if (viewed && shown.some((photo) => photo.uid === viewed.uid)) {
    place.current!.order = shown.map((photo) => photo.uid);
  }
  const root = useRef<HTMLDivElement>(null);
  useScrollRegions(root);
  // A photo left with Back while its change was on its way. When its tile goes,
  // as after a delete or a star removed in Favorites, the focus moves on; the
  // page is not scrolled, as the user may have moved on too.
  const left = useRef<{ uid: string; order: string[] } | null>(null);
  useLayoutEffect(() => {
    const was = left.current;
    if (was === null || payload === null) {
      return;
    }
    if (shown.some((photo) => photo.uid === was.uid)) {
      if (!changes.sending.has(was.uid)) {
        left.current = null;
      }
      return;
    }
    left.current = null;
    console.debug(
      'roborock-dashboard-card: a photo left with Back is no longer shown; focus to its neighbour',
    );
    focusOn(root.current!, tileNear(root.current!, was, false));
  });
  useLayoutEffect(() => {
    if (viewed || place.current === null) {
      return;
    }
    if (openUid !== null) {
      // Also the user's own delete: Home Assistant tells the list before it answers.
      console.debug(
        photos.status === 'error'
          ? 'roborock-dashboard-card: the photo list failed; back to the photos'
          : changes.sending.get(openUid) === 'delete'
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
      top: topOf(root.current!, tile),
    };
    left.current = null;
    changes.clearRefused();
    setOpenUid(photo.uid);
  };
  const onFilter = (next: PhotoFilter) => {
    // A tile the filter takes away has not gone with the change.
    left.current = null;
    changes.clearRefused();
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
    const { saving, supported, capture_off: captureOff } = photos.data;
    content = (
      <>
        <div class="photo-grid" hidden={viewed !== undefined}>
          <Filters filter={filter} onFilter={onFilter} t={t} />
          {over.length > 0 && !viewed && (
            // Each names the photo it is about while that is listed.
            <div class="photo-notices">
              {over.map(([uid, code]) => {
                const one = photos.data.photos.find((photo) => photo.uid === uid);
                return (
                  <Notice alert key={uid}>
                    {one
                      ? t('photos.change_failed_of', {
                          name: obstacleName(one, t),
                          time: formatTime(one.seen),
                          code,
                        })
                      : t('photos.change_failed', { code })}
                  </Notice>
                );
              })}
            </div>
          )}
          {photos.data.photos.length === 0 ? (
            // Seen where the tab stays open after the last photo went. Photos are
            // promised only if they can come; else the first reason is named.
            <Notice>
              {t(
                !supported
                  ? 'photos.none'
                  : !saving
                    ? 'photos.saving_off'
                    : captureOff
                      ? 'photos.capture_off'
                      : 'photos.empty',
              )}
            </Notice>
          ) : (
            <Grid
              photos={shown}
              failed={failed}
              gaveUp={gaveUp}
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
            gaveUp={gaveUp}
            onFail={onFail}
            onBack={() => {
              if (changes.sending.has(viewed.uid)) {
                left.current = { uid: viewed.uid, order: place.current!.order };
              }
              close();
            }}
            sending={changes.sending.has(viewed.uid)}
            onSending={(change) => changes.send(viewed.uid, change)}
            onDeleted={() => {
              // The list without it may have closed it already, before the answer.
              if (place.current?.uid === viewed.uid) {
                place.current.deleted = true;
                setOpenUid(null);
              }
            }}
            refused={changes.refused.get(viewed.uid) ?? null}
            onRefused={(code) => changes.refuse(viewed.uid, code)}
            t={t}
            language={language}
          />
        )}
      </>
    );
  }
  return (
    <div class="photos-panel" ref={root} data-scroll-name={t('region.photos')}>
      {content}
    </div>
  );
}
