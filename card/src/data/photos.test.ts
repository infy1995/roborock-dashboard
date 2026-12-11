import type { Photo, PhotosPayload } from './types';
import { deletedWithoutStar } from './photos';

const DAY = 86_400;
const NOW = 1_800_000_000;
const photo = (uid: string, more: Partial<Photo> = {}): Photo => ({
  uid,
  type: 'pet',
  code: 49,
  seen: NOW - 3600,
  accuracy: 80,
  starred: true,
  url: '',
  ...more,
});
const payload = (photos: Photo[], more: Partial<PhotosPayload> = {}): PhotosPayload => ({
  supported: true,
  saving: true,
  capture_off: false,
  readable: true,
  keep_days: 7,
  max_unstarred: 500,
  photos,
  ...more,
});

describe('whether the next cleanup would delete a photo without its star', () => {
  it('says so within a day of the end of the keeping time, the day a margin for the clock', () => {
    const early = photo('a', { seen: NOW - 6 * DAY + 60 });
    const late = photo('a', { seen: NOW - 6 * DAY - 60 });
    expect(deletedWithoutStar(early, payload([early]), NOW * 1000)).toBe(false);
    expect(deletedWithoutStar(late, payload([late]), NOW * 1000)).toBe(true);
  });

  it('says so when as many newer unstarred photos are kept as may be, counted by their place in the list', () => {
    const starred = photo('s');
    const list = [photo('n', { starred: false }), starred, photo('o', { starred: false })];
    expect(deletedWithoutStar(starred, payload(list, { max_unstarred: 1 }), NOW * 1000)).toBe(true);
    expect(deletedWithoutStar(starred, payload(list, { max_unstarred: 2 }), NOW * 1000)).toBe(false);
  });
});
