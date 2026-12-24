// What the card decides of the saved photos from their list and the live data.
import type { Loadable } from './hooks';
import type { LivePayload, Photo, PhotosPayload } from './types';

const DAY_S = 86_400;

/** Whether this user may delete photos, as the integration says; it judges each request itself. */
export const mayDeletePhotos = (live: Loadable<LivePayload>): boolean =>
  live.status !== 'ready' || live.data.can_delete_photos !== false;

/**
 * Whether the next cleanup would delete the photo without its star: the keeping
 * time ends within `margin` seconds, or as many newer unstarred photos are kept
 * as may be. The margin of a day, for the question before it, is for the
 * browser's clock, which may be behind; without one it is the integration's own
 * rule, by which it refuses who may not delete. The list is
 * in the order the cleanup keeps them, newest first: the newer ones are those
 * listed before it, also one seen at the same time.
 */
export function deletedWithoutStar(photo: Photo, payload: PhotosPayload, now: number, margin = DAY_S): boolean {
  const at = payload.photos.findIndex((other) => other.uid === photo.uid);
  const newer = payload.photos.slice(0, at).filter((other) => !other.starred);
  const age = now / 1000 - photo.seen;
  return age + margin > payload.keep_days * DAY_S || newer.length >= payload.max_unstarred;
}
