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
 * dashboard data gave. The picture URL carries a token that Home Assistant
 * rotates, and a request with an old token counts there as a failed login. So
 * the image is in the page only while the card can be seen, always with the
 * URL of the latest state, and a picture that failed is not asked for again
 * until its URL changes.
 */
export function MapPicture({
  picture,
  t,
}: {
  picture: Picture | null;
  t: Translate;
}) {
  if (picture === null) {
    return null;
  }
  return <Frame picture={picture} t={t} />;
}

function Frame({ picture, t }: { picture: Picture; t: Translate }) {
  const frame = useRef<HTMLDivElement>(null);
  const visible = useVisible(frame);
  const [failed, setFailed] = useState<string | null>(null);
  // The proportions of the last picture that loaded, for the frame and for the
  // placeholder that holds its room while the picture is not requested.
  const [ratio, setRatio] = useState<string | null>(null);
  return (
    <div
      class="map-frame"
      ref={frame}
      style={ratio === null ? undefined : ({ '--map-ratio': ratio } as Record<string, string>)}
    >
      {failed === picture.url ? null : visible ? (
        <img
          class="map"
          src={picture.url}
          alt={t('map.alt', { name: picture.name })}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            if (width > 0 && height > 0) {
              setRatio(`${width} / ${height}`);
            }
          }}
          onError={() => {
            // Not the URL: it holds the access token.
            console.debug('roborock-dashboard-card: the map picture could not be loaded');
            setFailed(picture.url);
          }}
        />
      ) : (
        <div class="map-placeholder" />
      )}
    </div>
  );
}
