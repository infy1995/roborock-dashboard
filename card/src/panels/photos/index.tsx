// "Photos": the saved obstacle photos by day, and one of them opened in the photo
// viewer over them. The grid stays as it is under the viewer, so it keeps its
// scroll; closing gives the focus to the tile of the photo shown last.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { Photo, PhotosPayload } from '../../data/types';
import { formatTime } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import { focusIfLost } from '../../ui/focus';
import { type MediaItem, MediaViewer } from '../../ui/media-viewer';
import { ErrorNotice, Notice } from '../../ui/notice';
import { useScrollRegions } from '../../ui/region';
import { FILTERS, Filters, Grid, newestFirst, pictureState, type PhotoFilter } from './grid';

/** The photos the viewer was opened with, the one it shows, and which showing that is. */
interface Opened {
  uids: string[];
  uid: string;
  showing: number;
}

/** Where the photo shown last is in the grid: the photos of the filter, newest first. */
interface Place {
  uid: string;
  order: string[];
}

/**
 * The tile of the photo (with `own`) if it is shown; else the next one of
 * `order`, else the one before.
 */
function tileNear(root: HTMLElement, { uid, order }: Place, own: boolean): HTMLElement | undefined {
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

/** The tile, or without one the first filter; null if neither is there. */
function targetOf(root: HTMLElement, tile: HTMLElement | undefined): HTMLElement | null {
  return tile ?? root.querySelector<HTMLElement>('.photo-filters button');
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
  // Only a list that can be read is shown.
  const listed = payload?.readable ? newestFirst(payload.photos) : [];
  const byUid = new Map(listed.map((photo) => [photo.uid, photo]));
  const shown = listed.filter(FILTERS[filter]);
  const inFilter = new Set(shown.map((photo) => photo.uid));
  // The changes on their way and the refused ones, by photo, kept by the card:
  // they outlive the viewer, and the panel while another tab is open. Each
  // refusal is shown with its photo; one whose photo is not open is shown over
  // the photos, until a photo opens or the filter changes. A viewer that closes
  // takes those of its photos with it.
  const changes = data.photoChanges;
  const [, heard] = useState(0);
  useLayoutEffect(() => changes.listen(() => heard((count) => count + 1)), [changes]);

  const [opened, setOpened] = useState<Opened | null>(null);
  const showings = useRef(0);
  // Deleted from the viewer, which Home Assistant answered: they leave it, also
  // while the list still has them.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  // The photos it was opened with that are left: those of the filter, and the
  // one shown also when it left the filter (a star removed in Favorites) until
  // the user steps from it. A photo added meanwhile is not one of them.
  const present = (uid: string) => !deleted.has(uid) && inFilter.has(uid);
  const kept = (uid: string) => !deleted.has(uid) && byUid.has(uid);
  // The shown photo that left the list after its delete here gives its place to
  // the next one, else the one before, in the same draw, so that the viewer
  // stays open (Home Assistant tells the list without it before it answers).
  const own = opened !== null && !kept(opened.uid) && (deleted.has(opened.uid) || changes.sending.get(opened.uid) === 'delete');
  let current = opened?.uid;
  if (opened && own) {
    const at = opened.uids.indexOf(opened.uid);
    current = [...opened.uids.slice(at + 1), ...opened.uids.slice(0, at).reverse()].find(present);
  }
  const items: Photo[] = opened
    ? opened.uids
        .filter((uid) => present(uid) || (uid === current && kept(uid)))
        .map((uid) => byUid.get(uid)!)
    : [];
  const index = items.findIndex((photo) => photo.uid === current);
  const root = useRef<HTMLDivElement>(null);
  useScrollRegions(root);
  // The photo shown last and the grid's order then, for the focus when it closes:
  // the last order that holds it, also once it left the filter (a star removed
  // in Favorites), so that its neighbour is found.
  const place = useRef<Place | null>(null);
  if (index >= 0 && (inFilter.has(current!) || place.current?.uid !== current)) {
    place.current = { uid: current!, order: shown.map((photo) => photo.uid) };
  }
  // The shown photo left the list: deleted here, the next one is shown (kept
  // here), else it closes; otherwise (deleted elsewhere or by a cleanup, the
  // list failed or cannot be read) it closes.
  useLayoutEffect(() => {
    if (!opened || (current === opened.uid && index >= 0)) {
      return;
    }
    if (index >= 0) {
      console.debug('roborock-dashboard-card: the deleted photo is no longer listed; the next one shown');
      setOpened({ ...opened, uids: opened.uids.filter((uid) => uid !== opened.uid), uid: current! });
      return;
    }
    console.debug(
      photos.status === 'error'
        ? 'roborock-dashboard-card: the photo list failed; back to the photos'
        : payload !== null && !payload.readable
          ? 'roborock-dashboard-card: the photo list cannot be read; back to the photos'
          : own
            ? 'roborock-dashboard-card: the deleted photo is no longer listed; back to the photos'
            : 'roborock-dashboard-card: the open photo is no longer listed; back to the photos',
    );
    setOpened(null);
  });
  // A photo closed while its change was on its way. When its tile goes, as
  // after a delete or a star removed in Favorites, the focus moves on; the
  // page is not scrolled, as the user may have moved on too.
  const left = useRef<Place | null>(null);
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
      'roborock-dashboard-card: a photo closed with its change on its way is no longer shown; focus to its neighbour',
    );
    const target = targetOf(root.current!, tileNear(root.current!, was, false));
    if (target) {
      focusIfLost(target);
    }
  });
  const onOpen = (photo: Photo) => {
    left.current = null;
    changes.clearRefused();
    console.debug('roborock-dashboard-card: viewer: opened from %s, %s items', 'photos', shown.length);
    setDeleted(new Set());
    setOpened({
      uids: shown.map((one) => one.uid),
      uid: photo.uid,
      showing: (showings.current += 1),
    });
  };
  const onClose = (closed: number | null) => {
    // Set from its first draw, before it opened.
    const was = place.current!;
    // A viewer opened since then stays.
    setOpened((now) => (now && now.showing !== closed ? now : null));
    // The viewer took the refusals it showed with it; one that came for a photo
    // that was not shown shows over the photos.
    if (changes.sending.has(was.uid)) {
      left.current = was;
    }
    // The browser gave the focus back to the tile that opened it: it goes to the
    // tile of the photo shown last, else its neighbour, else the first filter.
    const own = !deleted.has(was.uid) && byUid.has(was.uid);
    const target = targetOf(root.current!, tileNear(root.current!, was, own));
    if (target) {
      target.focus();
    }
    console.debug(
      'roborock-dashboard-card: viewer closed; focus to %s',
      target === null ? 'nothing' : target.classList.contains('photo-tile') ? 'a tile' : 'the first filter',
    );
  };
  const onFilter = (next: PhotoFilter) => {
    // A tile the filter takes away has not gone with the change.
    left.current = null;
    changes.clearRefused();
    setFilter(next);
  };

  const itemOf = (photo: Photo): MediaItem => {
    const state = pictureState(photo, failed, gaveUp);
    return {
      key: photo.uid,
      kind: photo.type,
      title: obstacleName(photo, t),
      accuracy: photo.accuracy,
      seen: photo.seen,
      picture: state === 'shown' ? { url: photo.url } : state,
      photo,
      thumb: photo.url,
    };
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
    // Not those of the photos the viewer has open.
    const over = opened ? [] : [...changes.refused];
    content = (
      <div class="photo-grid">
        <Filters filter={filter} onFilter={onFilter} t={t} />
        {over.length > 0 && (
          // Each names the photo it is about while that is listed.
          <div class="photo-notices">
            {over.map(([uid, code]) => {
              const one = photos.data.photos.find((photo) => photo.uid === uid);
              return (
                <Notice alert key={uid}>
                  {code === 'not_found'
                    ? t('viewer.gone')
                    : one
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
    );
  }
  return (
    <div class="photos-panel" ref={root} data-scroll-name={t('region.photos')}>
      {content}
      <MediaViewer
        items={items.map(itemOf)}
        index={index}
        showing={opened?.showing ?? 0}
        onIndex={(next) =>
          setOpened({ ...opened!, uid: items[next].uid, showing: (showings.current += 1) })
        }
        mode="overlay"
        onClose={onClose}
        onFail={(item) => onFail(byUid.get(item.key)!)}
        actions={{
          star: (uid, starred) => data.starPhoto(uid, starred),
          remove: (uid) => data.deletePhoto(uid),
          onDeleted: (photo) => setDeleted((old) => new Set(old).add(photo.uid)),
          changes,
          payload,
        }}
        back="photos"
        t={t}
        language={language}
      />
    </div>
  );
}
