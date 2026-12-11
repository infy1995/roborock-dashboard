// What the card decides from the list of saved photos alone.
import type { Photo, PhotosPayload } from './types';

const DAY_S = 86_400;

/**
 * Whether the next cleanup would delete the photo without its star: the keeping
 * time ends within a day, or as many newer unstarred photos are kept as may be.
 * The day is a margin for the browser's clock, which may be behind. The list is
 * in the order the cleanup keeps them, newest first: the newer ones are those
 * listed before it, also one seen at the same time.
 */
export function deletedWithoutStar(photo: Photo, payload: PhotosPayload, now: number): boolean {
  const at = payload.photos.findIndex((other) => other.uid === photo.uid);
  const newer = payload.photos.slice(0, at).filter((other) => !other.starred);
  const age = now / 1000 - photo.seen;
  return age + DAY_S > payload.keep_days * DAY_S || newer.length >= payload.max_unstarred;
}
