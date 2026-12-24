// "Photos": the saved obstacle photos on the three zones of the card
// (ui/panel-layout.tsx): the filters in List, the photos by day in Stage and, in
// three columns, the photo shown beside them in Details. Below three columns a
// tap opens the photo in the viewer over the card, and so does "Open full view"
// in three columns. The grid stays as it is under the viewer, so it keeps its
// scroll; closing gives the focus to the tile of the photo shown last.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { mayDeletePhotos } from '../../data/photos';
import type { Photo, PhotosPayload } from '../../data/types';
import { formatTime, inDayOrder } from '../../format/dates';
import { obstacleName } from '../../format/labels';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { type MediaItem, MediaViewer, refusalText } from '../../ui/media-viewer';
import { ErrorNotice, Notice } from '../../ui/notice';
import { PanelLayout } from '../../ui/panel-layout';
import { Filters, Grid, keeps, kindsOf, newestFirst, pictureState, type PhotoFilter } from './grid';

/**
 * The viewer over the card: the photos it was opened with, the one it shows,
 * which showing that is, and what opened it (a tile, or "Open full view").
 */
interface Opened {
  uids: string[];
  uid: string;
  showing: number;
  from: 'tile' | 'large';
}

/** Where the photo shown last is in the grid: the photos of the filter, newest first. */
interface Place {
  uid: string;
  order: string[];
}

/** The tile of a photo, if it is shown. */
const tileOf = (root: HTMLElement | null, uid: string | null) =>
  root?.querySelector<HTMLElement>(`.photo-tile[data-photo="${uid}"]`) ?? undefined;

/** The first filter, All: where the focus goes where no tile can take it. */
const firstFilter = (root: HTMLElement | null) =>
  root?.querySelector<HTMLElement>('.photo-filters button') ?? null;

/**
 * The tile of the photo (with `own`) if it is shown; else the next one of
 * `order`, else the one before.
 */
function tileNear(root: HTMLElement | null, { uid, order }: Place, own: boolean): HTMLElement | undefined {
  const tiles = new Map(
    [...(root?.querySelectorAll<HTMLElement>('.photo-tile') ?? [])].map((tile) => [tile.dataset.photo, tile]),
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
function targetOf(root: HTMLElement | null, tile: HTMLElement | undefined): HTMLElement | null {
  return tile ?? firstFilter(root);
}

/** The photo after `uid` in `order` that `keep` holds, else the one before; none if `uid` was not in it. */
function nearest(uid: string, order: readonly string[], keep: (uid: string) => boolean): string | undefined {
  const at = order.indexOf(uid);
  if (at < 0) {
    return undefined;
  }
  return [...order.slice(at + 1), ...order.slice(0, at).reverse()].find(keep);
}

const ASK = 'asking for new links';
const STOP = 'the new links failed too, not asking again';

export function PhotosPanel({ data, t, language, form, full }: PanelProps) {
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
  // Deleted here, which Home Assistant answered: they go, also while the list
  // still has them.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  // Only a list that can be read is shown.
  const readable = payload?.readable === true;
  // Newest first, in the order of the grid's days (`inDayOrder`): what steps
  // and finds a neighbour goes as the screen does.
  const seenAt = (photo: Photo) => photo.seen;
  const newest = readable ? newestFirst(payload.photos).filter((photo) => !deleted.has(photo.uid)) : [];
  const listed = inDayOrder(newest, seenAt);
  const byUid = new Map(listed.map((photo) => [photo.uid, photo]));
  const kinds = kindsOf(listed, t, language);
  // A kind's filter never empties: once its last photo went, it goes and All is
  // shown (decided only on a list that can be read).
  const lost = readable && typeof filter === 'object' && !kinds.some((one) => one.kind === filter.kind);
  const chosen: PhotoFilter = lost ? 'all' : filter;
  const shown = inDayOrder(newest.filter((photo) => keeps(chosen, photo)), seenAt);
  const inFilter = new Set(shown.map((photo) => photo.uid));
  // The orders of All and of the filter at the last draw: where a photo that went
  // stood among the others.
  const orders = useRef<{ all: string[]; shown: string[] }>({ all: [], shown: [] });
  // The changes on their way and the refused ones, by photo, kept by the card:
  // they outlive the viewer, and the panel while another tab is open. Each
  // refusal is shown with its photo; one whose photo is not shown is shown over
  // the photos, until a photo opens or the filter changes. A viewer takes those
  // it showed with it when it closes or shows another photo.
  const changes = data.photoChanges;
  const [, heard] = useState(0);
  useLayoutEffect(() => changes.listen(() => heard((count) => count + 1)), [changes]);

  const [opened, setOpened] = useState<Opened | null>(null);
  const showings = useRef(0);
  // The photos the overlay was opened with that are left: those of the filter,
  // and the one shown also when it left the filter (a star removed in
  // Favorites) until the user steps from it. A photo added meanwhile is not one
  // of them; once the filter of a kind went with its last photo, All's are.
  const present = (uid: string) => !deleted.has(uid) && inFilter.has(uid);
  const kept = (uid: string) => !deleted.has(uid) && byUid.has(uid);
  const openedUids = opened && lost ? orders.current.all : (opened?.uids ?? []);
  // The shown photo that left the list after its delete here gives its place to
  // the next one, else the one before, in the same draw, so that the viewer
  // stays open (Home Assistant tells the list without it before it answers).
  const own = opened !== null && !kept(opened.uid) && (deleted.has(opened.uid) || changes.sending.get(opened.uid) === 'delete');
  let current = opened?.uid;
  if (opened && own) {
    current = nearest(opened.uid, openedUids, present);
  }
  const items: Photo[] = openedUids
    .filter((uid) => present(uid) || (uid === current && kept(uid)))
    .map((uid) => byUid.get(uid)!);
  const index = items.findIndex((photo) => photo.uid === current);

  // The one photo shown: in the overlay while it is open, and in three columns
  // beside the grid, its tile ringed. The user's choice while it is in the
  // filter; when it left (deleted, its star removed in Favorites) the next one of
  // the filter, else the one before; otherwise, as when the tab opens or the
  // filter changes, the newest of the filter.
  const [pick, setPick] = useState<string | null>(null);
  // The photo shown last in the overlay and the grid's order then, for the focus
  // when it closes: the last order that holds it, also once it left the filter
  // (a star removed in Favorites), so that its neighbour is found.
  const place = useRef<Place | null>(null);
  if (index >= 0 && (inFilter.has(current!) || place.current?.uid !== current)) {
    place.current = { uid: current!, order: shown.map((photo) => photo.uid) };
  }
  // The last order of the filter that held the photo chosen: that of the last
  // draw, or the overlay's while it showed the photo after it left (a star
  // removed there), so that the ring, the photo beside the grid and the focus
  // all go to the same neighbour.
  const held =
    pick !== null && !orders.current.shown.includes(pick) && place.current?.uid === pick
      ? place.current.order
      : orders.current.shown;
  const fallback = pick !== null && !lost ? nearest(pick, held, present) : undefined;
  const selected: string | null =
    opened && index >= 0
      ? current!
      : pick !== null && present(pick)
        ? pick
        : (fallback ?? shown.find((photo) => present(photo.uid))?.uid ?? null);
  // Beside the grid: the photos of the filter, to step through with the arrow
  // keys; or the overlay's photo where it left the filter.
  const besides = shown.filter((photo) => present(photo.uid));
  const inline = selected !== null && !present(selected) && kept(selected) ? [byUid.get(selected)!] : besides;

  const zones = useRef<HTMLDivElement>(null);
  // Read while the inline photo is still on the page: whether the focus is in it.
  const detailsHadFocus = holdsFocus(zones.current?.querySelector(':scope > .zone-details') ?? null);
  const wasFull = useRef(full);
  const narrowed = wasFull.current === true && !full;
  wasFull.current = full;
  useLayoutEffect(() => {
    const root = zones.current;
    if (narrowed && selected !== null) {
      console.debug('roborock-dashboard-card: photos: the inline photo hides below three columns');
      // Its tile takes the focus it had.
      const tile = tileOf(root, selected);
      if (detailsHadFocus && tile) {
        focusIfLost(tile);
      }
    }
    if (selected === pick) {
      return;
    }
    setPick(selected);
    if (!full || opened) {
      return;
    }
    if (pick === null) {
      console.debug('roborock-dashboard-card: photos: the newest photo of the filter shown beside the grid');
      return;
    }
    console.debug(
      'roborock-dashboard-card: photos: the photo shown beside the grid left; %s',
      selected === null ? 'none left' : 'another one shown',
    );
    // The focus was on what acted on the photo that left: it goes to the tile of
    // the photo shown now, else to the first filter.
    if (detailsHadFocus) {
      targetOf(root, tileOf(root, selected))?.focus();
    }
  });
  // The kind's filter that went: All instead, and a focus it had goes there.
  useLayoutEffect(() => {
    if (!lost) {
      return;
    }
    console.debug("roborock-dashboard-card: photos: the filter's kind has no photo left; showing all");
    setFilter('all');
    const all = firstFilter(zones.current);
    if (all) {
      focusIfLost(all);
    }
  });

  // The shown photo left the list: deleted here, the next one is shown (kept
  // here), else it closes; otherwise (deleted elsewhere or by a cleanup, the
  // list failed or cannot be read) it closes.
  useLayoutEffect(() => {
    if (!opened || (current === opened.uid && index >= 0 && !lost)) {
      return;
    }
    if (index >= 0) {
      console.debug('roborock-dashboard-card: the deleted photo is no longer listed; the next one shown');
      setOpened({ ...opened, uids: openedUids.filter((uid) => uid !== opened.uid), uid: current! });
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
    const target = targetOf(zones.current, tileNear(zones.current, was, false));
    if (target) {
      focusIfLost(target);
    }
  });
  // The orders of this draw, for the next one.
  orders.current = { all: listed.map((photo) => photo.uid), shown: shown.map((photo) => photo.uid) };

  const openOverlay = (uid: string, from: Opened['from']) => {
    console.debug('roborock-dashboard-card: viewer: opened from %s, %s items', 'photos', shown.length);
    setOpened({
      uids: shown.map((one) => one.uid),
      uid,
      showing: (showings.current += 1),
      from,
    });
  };
  const onOpen = (photo: Photo) => {
    left.current = null;
    changes.clearRefused();
    if (full) {
      // Beside the grid: shown there, and the focus stays on the tile.
      setPick(photo.uid);
      return;
    }
    openOverlay(photo.uid, 'tile');
  };
  const onClose = (closed: number | null) => {
    // Set from its first draw, before it opened.
    const was = place.current!;
    const from = opened?.from;
    // A viewer opened since then stays.
    setOpened((now) => (now && now.showing !== closed ? now : null));
    // The viewer took the refusals it showed with it; one that came for a photo
    // that was not shown shows over the photos.
    if (changes.sending.has(was.uid)) {
      left.current = was;
    }
    // The browser gave the focus back to what opened it. Opened by "Open full
    // view" in three columns, that is still right where the photo shown last is
    // shown beside the grid; otherwise the focus goes to the tile of the photo
    // shown last, else its neighbour, else the first filter.
    const root = zones.current;
    const own = !deleted.has(was.uid) && byUid.has(was.uid);
    const large =
      from === 'large' && full && own && inFilter.has(was.uid)
        ? (root?.querySelector<HTMLElement>('.zone-details .viewer-open') ?? undefined)
        : undefined;
    const target = large ?? targetOf(root, tileNear(root, was, own));
    if (target) {
      target.focus();
    }
    console.debug(
      'roborock-dashboard-card: viewer closed; focus to %s',
      target === null
        ? 'nothing'
        : large
          ? 'Open full view'
          : target.classList.contains('photo-tile')
            ? 'a tile'
            : 'the first filter',
    );
  };
  const onFilter = (next: PhotoFilter) => {
    // A tile the filter takes away has not gone with the change.
    left.current = null;
    changes.clearRefused();
    setFilter(next);
    // The newest photo of the filter is shown beside the grid.
    setPick(null);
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
  const actions = {
    canDelete: mayDeletePhotos(data.live),
    star: (uid: string, starred: boolean) => data.starPhoto(uid, starred),
    remove: (uid: string) => data.deletePhoto(uid),
    onDeleted: (photo: Photo) => setDeleted((old) => new Set(old).add(photo.uid)),
    changes,
    payload,
  };

  const overlay = (
    <MediaViewer
      key="viewer"
      items={items.map(itemOf)}
      index={index}
      showing={opened?.showing ?? 0}
      onIndex={(next) => setOpened({ ...opened!, uid: items[next].uid, showing: (showings.current += 1) })}
      mode="overlay"
      onClose={onClose}
      onFail={(item) => onFail(byUid.get(item.key)!)}
      actions={actions}
      back="photos"
      t={t}
      language={language}
    />
  );

  if (photos.status !== 'ready' || !photos.data.readable) {
    // Nothing is known of any photo: the notice alone across the panel, without
    // zones, as on "Now" and History while they load.
    return (
      <>
        {photos.status === 'loading' ? (
          <Notice key="notice">{t('notice.loading')}</Notice>
        ) : photos.status === 'error' ? (
          <ErrorNotice key="notice" code={photos.code} t={t} />
        ) : (
          <Notice key="notice" alert>
            {t('photos.unreadable')}
          </Notice>
        )}
        {overlay}
      </>
    );
  }
  const { saving, supported, capture_off: captureOff } = photos.data;
  // Not those of the photos a viewer shows.
  // The refusal for want of rights names no photo, so it is said once.
  const over = opened
    ? []
    : [...changes.refused]
        .filter(([uid]) => !(full && uid === selected))
        .filter(([, code], index, all) => code !== 'admins_only' || all.findIndex(([, other]) => other === code) === index);
  // Why no new photos come, while some are listed: one line under the filters.
  const line = listed.length === 0 ? null : !saving ? t('photos.saving_off') : captureOff ? t('photos.capture_off_listed') : null;
  const inlineIndex = inline.findIndex((photo) => photo.uid === selected);
  return (
    <>
      <PanelLayout
        key="zones"
        name="photos"
        form={form}
        full={full}
        memory={changes}
        zonesRef={zones}
        scroll={{ list: t('region.filters'), stage: t('region.photos'), details: t('region.photo') }}
        list={<Filters filter={chosen} onFilter={onFilter} photos={listed} kinds={kinds} line={line} t={t} />}
        stage={
          <>
            {over.length > 0 && (
              // Each names the photo it is about while that is listed.
              <div class="photo-notices">
                {over.map(([uid, code]) => {
                  const one = photos.data.photos.find((photo) => photo.uid === uid);
                  return (
                    <Notice alert key={uid}>
                      {refusalText(code, t) ??
                        (one
                          ? t('photos.change_failed_of', {
                              name: obstacleName(one, t),
                              time: formatTime(one.seen),
                              code,
                            })
                          : t('photos.change_failed', { code }))}
                    </Notice>
                  );
                })}
              </div>
            )}
            <div class="photo-grid">
              {listed.length === 0 ? (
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
                  shown={full ? selected : null}
                  failed={failed}
                  gaveUp={gaveUp}
                  onFail={onFail}
                  onOpen={onOpen}
                  t={t}
                  language={language}
                />
              )}
            </div>
          </>
        }
        details={
          // In three columns only: the photo shown, beside the grid.
          full && (
            <MediaViewer
              items={inline.map(itemOf)}
              index={inlineIndex}
              showing={0}
              onIndex={(next) => setPick(inline[next].uid)}
              mode="inline"
              onFail={(item) => onFail(byUid.get(item.key)!)}
              actions={actions}
              back="photos"
              openLarge={() => openOverlay(selected!, 'large')}
              covered={opened !== null}
              t={t}
              language={language}
            />
          )
        }
      />
      {overlay}
    </>
  );
}
