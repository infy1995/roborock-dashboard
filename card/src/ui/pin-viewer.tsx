// The viewer of the obstacles of a pin, on the map of "Now" and on the kept map
// of a past clean. A tap or a step on an obstacle of the current map asks the
// robot for its photo, once; nothing else asks it anything. Whether a photo is
// saved comes from the list of saved photos, subscribed only while the viewer is
// open: a saved one can be starred and deleted here as in Photos.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DashboardData } from '../card/panels';
import type { Loadable } from '../data/hooks';
import type { MapObstacle, PastMapObstacle, Photo, PhotosPayload } from '../data/types';
import { obstacleName } from '../format/labels';
import type { Translate } from '../i18n';
import { type MediaItem, MediaViewer } from './media-viewer';
import { focusBack } from './obstacles';

/** What the viewer of a pin needs of the card. */
export type PinData = Pick<
  DashboardData,
  'obstaclePhoto' | 'usePhotos' | 'starPhoto' | 'deletePhoto' | 'photoChanges'
>;

type PhotoState = 'loading' | 'shown' | 'no_photo' | 'busy' | 'unavailable';

/** What a refusal of the photo command means to the user. */
export function refusalState(code: string): PhotoState {
  if (code === 'busy') {
    return 'busy';
  }
  return code === 'no_photo' || code === 'not_found' ? 'no_photo' : 'unavailable';
}

/** An obstacle of a kept map, which never asks the robot. */
const isPast = (obstacle: MapObstacle): obstacle is PastMapObstacle => 'photo_url' in obstacle;

/** Our uid of the obstacle's photo: a pin of "Now" asks by it, a kept one has it stored. */
const uidOf = (obstacle: MapObstacle): string | null =>
  isPast(obstacle) ? (obstacle.photo_uid ?? null) : obstacle.id;

/**
 * Subscribes to the saved photos while it is mounted (while the view is wanted)
 * and hands what it has up, so that the dialog above it stays in the page.
 */
function SavedPhotos({
  data,
  onPhotos,
}: {
  data: PinData;
  onPhotos(photos: Loadable<PhotosPayload> | null): void;
}) {
  const photos = data.usePhotos();
  const answer = photos.status === 'ready' ? photos.data : photos.status === 'error' ? photos.code : null;
  useLayoutEffect(() => onPhotos(photos), [photos.status, answer]);
  useLayoutEffect(() => () => onPhotos(null), []);
  return null;
}

/**
 * The view of the obstacles of a pin, shown while `shown` is one of them. A
 * native modal dialog, always in the page so that it keeps its state; only a
 * tap or a step asks for a photo (`showing` counts them), once, and an answer is
 * shown only for the showing it was asked for.
 */
export function PinViewer({
  obstacles,
  shown,
  showing,
  onStep,
  onClosed,
  data,
  t,
  language,
}: {
  /** Those the view was opened with that are still on the map. */
  obstacles: MapObstacle[];
  /** The key of the one shown; null while the view is closed. */
  shown: string | null;
  showing: number;
  /** Shows another of them, by its key. */
  onStep(key: string): void;
  /**
   * The dialog closed, however that came: the showing it was shown for (null if
   * none) is to be forgotten, and not a newer one.
   */
  onClosed(showing: number | null): void;
  data: PinData;
  t: Translate;
  language: string;
}) {
  const obstacle = obstacles.find((one) => one.key === shown) ?? null;
  const wanted = obstacle !== null;
  // The key shown last, for the focus when the dialog closes.
  const latest = useRef<string | null>(null);
  if (obstacle) {
    latest.current = obstacle.key;
  }

  // Deleted in this view, by key: they show no photo until it closes, and
  // stepping back to one asks nothing. The pictures of a kept map that did not
  // load, by key.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState<{ showing: number; state: PhotoState; url?: string }>({
    showing: 0,
    state: 'loading',
  });
  const id = obstacle && !isPast(obstacle) ? obstacle.id : null;
  const asks = obstacle !== null && !isPast(obstacle);
  useEffect(() => {
    if (!wanted) {
      return undefined;
    }
    if (!asks) {
      // An obstacle of a kept map never asks the robot, whatever its id.
      console.debug('roborock-dashboard-card: obstacle photo: of a kept map, nothing is asked');
      return undefined;
    }
    if (deleted.has(obstacle!.key)) {
      console.debug('roborock-dashboard-card: obstacle photo: deleted in this view, nothing is asked');
      return undefined;
    }
    if (id === null) {
      console.debug('roborock-dashboard-card: obstacle photo: none, the obstacle has no photo');
      setAnswer({ showing, state: 'no_photo' });
      return undefined;
    }
    let current = true;
    console.debug('roborock-dashboard-card: asking for the photo of an obstacle');
    void data.obstaclePhoto(id).then((result) => {
      if (!current) {
        console.debug(
          'roborock-dashboard-card: obstacle photo: answer dropped, another one is shown',
        );
        return;
      }
      if ('url' in result) {
        console.debug('roborock-dashboard-card: obstacle photo: shown');
        setAnswer({ showing, state: 'shown', url: result.url });
      } else {
        const state = refusalState(result.code);
        console.debug('roborock-dashboard-card: obstacle photo: %s (%s)', state, result.code);
        setAnswer({ showing, state });
      }
    });
    return () => {
      current = false;
    };
  }, [showing, wanted]);

  // The saved photos, while the view is open; unknown while they load, failed
  // or cannot be read, as their absence then proves nothing.
  const [photos, setPhotos] = useState<Loadable<PhotosPayload> | null>(null);
  const known = photos?.status === 'ready' && photos.data.readable ? photos.data : null;
  const changes = data.photoChanges;
  const [, heard] = useState(0);
  useLayoutEffect(() => changes.listen(() => heard((count) => count + 1)), [changes]);
  // A delete on its way whose photo the list no longer has is done.
  useLayoutEffect(() => {
    if (!known) {
      return;
    }
    const done = obstacles.filter((one) => {
      const uid = uidOf(one);
      return (
        uid !== null &&
        !deleted.has(one.key) &&
        changes.sending.get(uid) === 'delete' &&
        !known.photos.some((photo) => photo.uid === uid)
      );
    });
    if (done.length > 0) {
      setDeleted((old) => new Set([...old, ...done.map((one) => one.key)]));
    }
  });

  // The pins whose photo the list has had in this view, to tell a photo deleted
  // elsewhere from one that was never saved.
  const listed = useRef(new Set<string>());
  const itemOf = (one: MapObstacle): MediaItem => {
    const uid = uidOf(one);
    let gone = deleted.has(one.key);
    let vanished = false;
    let photo: Photo | null | undefined;
    if (gone) {
      photo = null;
    } else if (!known || (isPast(one) && uid === null && one.photo_url !== null)) {
      // A pin of an integration older than the stored uid: not known either.
      photo = undefined;
    } else {
      photo = known.photos.find((saved) => saved.uid === uid) ?? null;
      if (photo) {
        listed.current.add(one.key);
      } else if (listed.current.has(one.key) && changes.sending.get(uid!) !== 'delete') {
        // Deleted elsewhere (or by a cleanup) while it was shown: like one deleted
        // here, it has no photo; a delete of ours on its way is answered soon.
        vanished = true;
        gone = true;
      }
    }
    let picture: MediaItem['picture'];
    if (gone) {
      picture = 'none';
    } else if (isPast(one)) {
      if (failed.has(one.key)) {
        picture = 'unavailable';
      } else if (photo) {
        // Also a photo saved after the record was read, which has no link of its own.
        picture = { url: photo.url };
      } else if (photo === null) {
        // Never saved, or deleted: its old link is not shown.
        picture = 'none';
      } else {
        picture = one.photo_url === null ? 'none' : { url: one.photo_url };
      }
    } else if (one.key !== shown) {
      picture = one.id === null ? 'none' : 'loading';
    } else {
      const state: PhotoState =
        answer.showing === showing ? answer.state : one.id === null ? 'no_photo' : 'loading';
      picture =
        state === 'shown'
          ? { url: answer.url! }
          : state === 'no_photo'
            ? 'none'
            : state;
    }
    return {
      key: one.key,
      kind: one.type,
      title: obstacleName(one, t),
      accuracy: one.accuracy,
      seen: photo ? photo.seen : null,
      picture,
      photo,
      thumb: photo ? photo.url : null,
      gone: vanished,
    };
  };
  const items = obstacles.map(itemOf);
  const index = obstacle ? obstacles.indexOf(obstacle) : -1;

  // Whether the photo shown is saved, once per change in a view.
  const said = useRef<string | null>(null);
  const saved = index < 0 ? null : items[index].photo;
  const state =
    index < 0
      ? null
      : saved === undefined
        ? 'unknown'
        : saved === null
          ? items[index].gone
            ? 'deleted elsewhere'
            : 'not saved'
          : 'saved';
  useEffect(() => {
    if (state !== null && state !== said.current) {
      said.current = state;
      console.debug("roborock-dashboard-card: viewer: a pin's photo is %s", state);
    }
  }, [state]);

  return (
    <>
      {wanted && <SavedPhotos data={data} onPhotos={setPhotos} />}
      <MediaViewer
        items={items}
        index={index}
        showing={showing}
        onIndex={(next) => onStep(obstacles[next].key)}
        mode="overlay"
        onClose={(closed, dialog) => {
          // Its refusals go with it, so that they do not show over the photos.
          for (const one of obstacles) {
            const uid = uidOf(one);
            if (uid !== null && changes.refused.has(uid)) {
              changes.refuse(uid, null);
            }
          }
          setDeleted(new Set());
          setFailed(new Set());
          listed.current.clear();
          said.current = null;
          onClosed(closed);
          focusBack(dialog, latest.current);
        }}
        onFail={(item) => {
          // Not the link: it is signed.
          console.debug('roborock-dashboard-card: obstacle photo: the picture did not load');
          const one = obstacles.find((other) => other.key === item.key)!;
          if (isPast(one)) {
            setFailed((old) => new Set(old).add(one.key));
          } else {
            setAnswer({ showing, state: 'unavailable' });
          }
        }}
        actions={{
          star: (uid, starred) => data.starPhoto(uid, starred),
          remove: (uid) => data.deletePhoto(uid),
          onDeleted: (photo) =>
            setDeleted(
              (old) =>
                new Set([
                  ...old,
                  ...obstacles.filter((one) => uidOf(one) === photo.uid).map((one) => one.key),
                ]),
            ),
          changes,
          payload: known,
        }}
        back="map"
        t={t}
        language={language}
      />
    </>
  );
}
