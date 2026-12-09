// The map of a past clean, above its facts: the map as it was kept, with the
// obstacles the robot saw, or, where none is kept, today's map of the floor it
// was made on, or just the reason there is none. It is not a section.
import { useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { PastMapFallback, PastMapView } from '../../data/hooks';
import type { RecordPayload } from '../../data/types';
import type { Translate } from '../../i18n';
import { MapPicture, type Picture } from '../../ui/map-picture';
import { useObstacleView } from '../../ui/use-obstacle-view';

type Data = PanelProps['data'];

/** What there is to show of the map of a clean. */
export interface PastMapShown {
  view: PastMapView;
  /** Today's map of the floor, where the kept one is not shown; null for none. */
  floor: Picture | 'held' | null;
  /** Whether a frame of a map is in the page, which the layout needs to know. */
  framed: boolean;
  /** Tells that the picture of the kept map did not load, so that it is left out. */
  failed(): void;
}

/**
 * A hook: what there is to show of the map of the clean. Only with `ask`, which
 * the user's opening of the clean allows, may the integration be asked for it.
 */
export function usePastMapShown(data: Data, record: RecordPayload, ask: boolean): PastMapShown {
  const [, redraw] = useState(0);
  const asked = data.usePastMap(record.record_id, record.past_map, ask);
  // A picture that did not load counts as no map: the floor map or the reason shows in
  // its place, not an empty frame. Its link stays the same, so it stays failed until
  // the integration signs a new one.
  const view: PastMapView =
    asked.kind === 'ready' && data.failedPictures.has(asked.map.url)
      ? { kind: 'fallback', reason: 'unavailable' }
      : asked;
  const floor =
    view.kind === 'fallback' && record.map_entity ? data.mapPicture(record.map_entity) : null;
  return {
    view,
    floor,
    framed: view.kind !== 'fallback' || floor !== null,
    failed: () => redraw((count) => count + 1),
  };
}

/** What there is to say where no map is shown at all. */
function nothingBecause(reason: PastMapFallback, t: Translate): string {
  return t(reason === 'saving_off' ? 'details.map_saving_off' : 'details.map_none');
}

export function PastMap({
  record,
  shown,
  data,
  preview,
  t,
}: Pick<PanelProps, 'data' | 'preview' | 't'> & {
  record: RecordPayload;
  shown: PastMapShown;
}) {
  const { view, floor } = shown;
  const kept = view.kind === 'ready' ? view.map : null;
  const {
    view: obstacleView,
    overlay,
    onHidden,
  } = useObstacleView({
    // The pins of another map are not those of today's.
    obstacles: kept?.obstacles ?? null,
    data,
    preview: !!preview,
    t,
  });
  // The wheel over it scrolls the clean, in a panel view too: it is not a column of
  // its own. Ctrl with the wheel zooms.
  const common = { failed: data.failedPictures, fixed: false, t };
  let body;
  if (view.kind === 'fallback') {
    body = floor ? (
      <>
        <MapPicture
          picture={floor}
          shape={data.mapShape}
          entity={record.map_entity!}
          zoom={data.mapZoom}
          {...common}
        />
        <p class="past-map-note secondary">{t('details.map_floor')}</p>
      </>
    ) : (
      <p class="past-map-note secondary">{nothingBecause(view.reason, t)}</p>
    );
  } else {
    // One element for the kept map and for the room that holds its place, so that
    // the map comes into the frame that was there.
    const picture: Picture | 'held' = kept
      ? { url: kept.url, name: t('details.map_name') }
      : 'held';
    body = (
      <>
        <MapPicture
          picture={picture}
          shape={data.pastMapShape}
          entity={`past:${data.entityId}:${record.record_id}`}
          zoom={data.pastMapZoom}
          {...common}
          overlay={kept ? overlay : undefined}
          onHidden={onHidden}
          onFailed={shown.failed}
        />
        {!kept && (
          <p class="past-map-note secondary" role="status">
            {t('notice.loading')}
          </p>
        )}
      </>
    );
  }
  return (
    <div class="past-map">
      {body}
      {obstacleView}
    </div>
  );
}
