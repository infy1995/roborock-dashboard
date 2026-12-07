// The picture of a map, requested only while the card can be seen.
import { useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { useVisible } from './visible';

export interface Picture {
  url: string;
  name: string;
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
  ratio,
  t,
}: {
  /** `held` keeps the frame, without an image, until there is a picture again. */
  picture: Picture | 'held' | null;
  /** The urls that failed to load, held by the card; this adds to it. */
  failed: Set<string>;
  ratio: { current?: string };
  t: Translate;
}) {
  if (picture === null) {
    return null;
  }
  return <Frame picture={picture} failed={failed} ratio={ratio} t={t} />;
}

function Frame({
  picture,
  failed,
  ratio,
  t,
}: {
  picture: Picture | 'held';
  failed: Set<string>;
  ratio: { current?: string };
  t: Translate;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const visible = useVisible(frame);
  // Draws again once the card learned something about the picture.
  const [, setLearned] = useState(0);
  const learned = () => setLearned((count) => count + 1);
  return (
    <div
      class="map-frame"
      ref={frame}
      // The proportions of the last picture that loaded, also for the placeholder
      // that holds its room while the picture is not requested.
      style={ratio.current ? ({ '--map-ratio': ratio.current } as Record<string, string>) : undefined}
    >
      {picture !== 'held' && failed.has(picture.url) ? null : picture !== 'held' && visible ? (
        <img
          class="map"
          src={picture.url}
          alt={t('map.alt', { name: picture.name })}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            if (width > 0 && height > 0) {
              ratio.current = `${width} / ${height}`;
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
  );
}
