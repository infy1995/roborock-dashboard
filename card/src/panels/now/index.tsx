// "Now": the current clean while the vacuum cleans, otherwise the last one.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { capitalize, DASH } from '../../format/values';
import { MapPicture, type OverlayPlace } from '../../ui/map-picture';
import { ErrorNotice, Notice } from '../../ui/notice';
import { scrollRegion } from '../../ui/region';
import { CurrentClean } from './current-clean';
import { LastClean } from './last-clean';
import { type FocusedPin, forgetPin, ObstaclePins, ObstacleView } from './obstacles';

/** The obstacles the view was opened with, the one it shows, and which showing that is. */
interface Opened {
  keys: string[];
  key: string;
  showing: number;
}

export function NowPanel(props: PanelProps) {
  const { data, t } = props;
  const { live, stateText } = data;
  // Above the switch between a clean and the last one, so that a clean that
  // starts or ends keeps the view open.
  const [opened, setOpened] = useState<Opened | null>(null);
  const showings = useRef(0);
  const logged = useRef<string | null>(null);
  // Above the switch too, so that a pin with the focus outlives its map.
  const focusedPin = useRef<FocusedPin | null>(null);
  // Not past the panel: it stops listening for the user going elsewhere.
  useEffect(() => () => forgetPin(focusedPin), []);
  // The map left the page as the card cannot be seen: who comes back to it
  // comes from elsewhere.
  const onHidden = () => forgetPin(focusedPin, 'the map is not shown');
  const obstacles = live.status === 'ready' ? live.data.obstacles : undefined;
  const items = obstacles?.items ?? [];
  // Those of the view that are still on the map; it closes when its own leaves.
  const left = opened ? opened.keys.filter((key) => items.some((item) => item.key === key)) : [];
  const shown = opened && left.includes(opened.key) ? opened.key : null;
  const obstacle = items.find((item) => item.key === shown) ?? null;
  const gone = useRef<Opened | null>(null);
  useLayoutEffect(() => {
    if (opened && !shown) {
      // Once, until the dialog tells it closed.
      if (gone.current !== opened) {
        gone.current = opened;
        console.debug('roborock-dashboard-card: the obstacle of the view left the map; closing it');
      }
    } else if (opened && left.length < opened.keys.length) {
      // Gone for good: one that comes back is not stepped to.
      setOpened({ ...opened, keys: left });
    }
  });
  const view = (
    <ObstacleView
      key="obstacle-view"
      obstacle={obstacle}
      index={shown ? left.indexOf(shown) : 0}
      count={left.length}
      showing={opened?.showing ?? 0}
      onStep={(by) =>
        setOpened({
          ...opened!,
          key: left[left.indexOf(shown!) + by],
          showing: (showings.current += 1),
        })
      }
      // A view opened since then stays.
      onClosed={(closed) => setOpened((now) => (now && now.showing !== closed ? now : null))}
      data={data}
      t={t}
    />
  );
  if (live.status === 'loading') {
    return (
      <>
        <Notice>{t('notice.loading')}</Notice>
        {view}
      </>
    );
  }
  if (live.status === 'error') {
    return (
      <>
        <ErrorNotice code={live.code} t={t} />
        {view}
      </>
    );
  }
  const overlay = (place: OverlayPlace) => (
    <ObstaclePins
      obstacles={obstacles}
      place={place}
      preview={!!props.preview}
      onOpen={(keys) => {
        console.debug('roborock-dashboard-card: obstacle view opened, %s obstacles', keys.length);
        setOpened({ keys, key: keys[0], showing: (showings.current += 1) });
      }}
      logged={logged}
      focused={focusedPin}
      t={t}
    />
  );
  return (
    <>
      {live.data.active ? (
        <CurrentClean {...props} live={live.data} overlay={overlay} onHidden={onHidden} />
      ) : (
        <>
          <h2>{capitalize(stateText ?? DASH)}</h2>
          {/* As while cleaning, with the last clean where the steps are. */}
          <div class="now-columns">
            <MapPicture
              picture={data.mapPicture(live.data.map_entity)}
              failed={data.failedPictures}
              shape={data.mapShape}
              entity={live.data.map_entity ?? ''}
              zoom={data.mapZoom}
              fixed={!!props.fixed}
              overlay={overlay}
              onHidden={onHidden}
              t={t}
            />
            <div class="beside" {...scrollRegion(props.fixed, t('now.last_clean'))}>
              <LastClean {...props} />
            </div>
          </div>
        </>
      )}
      {view}
    </>
  );
}
