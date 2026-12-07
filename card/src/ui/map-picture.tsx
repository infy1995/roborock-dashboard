// The picture of a map, requested only while the card can be seen.
import { useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { mapShape, type MapShape, type Whole } from './map-shape';
import { useVisible } from './visible';

export interface Picture {
  url: string;
  name: string;
}

/** What is remembered of the picture, for as long as the card lives. */
export interface ShapeMemory {
  /** The shape of the picture that loaded last. */
  current?: MapShape;
  /** Why that picture is shown whole, to log the reason when it changes. */
  whole?: Whole;
}

/**
 * The map of the vacuum: `picture` is what `mapPicture` of the
 * dashboard data gave. Home Assistant refuses an old token of the picture URL,
 * and counts a request for a picture it does not have, as during a restart, as
 * a failed login. So the image is in the page only while the card can be seen,
 * always with the URL of the latest state, and a picture that failed is not
 * asked for again until its URL changes.
 */
export function MapPicture({
  picture,
  failed,
  shape,
  t,
}: {
  /** `held` keeps the frame, without an image, until there is a picture again. */
  picture: Picture | 'held' | null;
  /** The urls that failed to load, held by the card; this adds to it. */
  failed: Set<string>;
  shape: ShapeMemory;
  t: Translate;
}) {
  if (picture === null) {
    return null;
  }
  return <Frame picture={picture} failed={failed} shape={shape} t={t} />;
}

/**
 * The size of the shown area and where the whole picture lies relative to it,
 * as custom properties only, so that the stylesheet decides the size.
 */
function shapeStyle({ width, height, box }: MapShape): Record<string, string> {
  const percent = (part: number, of: number) => `${(part / of) * 100}%`;
  return {
    '--map-w': String(box.width),
    '--map-h': String(box.height),
    '--img-width': percent(width, box.width),
    '--img-height': percent(height, box.height),
    '--img-left': percent(-box.x, box.width),
    '--img-top': percent(-box.y, box.height),
  };
}

function Frame({
  picture,
  failed,
  shape,
  t,
}: {
  picture: Picture | 'held';
  failed: Set<string>;
  shape: ShapeMemory;
  t: Translate;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const visible = useVisible(frame);
  // Draws again once the card learned something about the picture.
  const [, setLearned] = useState(0);
  const learned = () => setLearned((count) => count + 1);
  return (
    <div class="map-frame" ref={frame}>
      {picture !== 'held' && failed.has(picture.url) ? null : (
        // The shape of the last picture that loaded, also for the placeholder
        // that holds its room while the picture is not requested.
        <div class="map-view" style={shape.current && shapeStyle(shape.current)}>
          {picture !== 'held' && visible ? (
            <img
              class="map"
              src={picture.url}
              alt={t('map.alt', { name: picture.name })}
              onLoad={(event) => {
                const image = event.currentTarget;
                if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                  const { shape: found, whole } = mapShape(image);
                  shape.current = found;
                  if (whole && whole !== shape.whole) {
                    console.debug('roborock-dashboard-card: the map is shown whole: %s', whole);
                  }
                  shape.whole = whole;
                  learned();
                }
              }}
              onError={() => {
                // Not the URL: it holds the access token.
                console.debug('roborock-dashboard-card: the map picture could not be loaded');
                failed.add(picture.url);
                learned();
              }}
            />
          ) : (
            <div class="map-placeholder" />
          )}
        </div>
      )}
    </div>
  );
}
