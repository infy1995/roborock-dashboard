// The map of a past clean or of a patrol, in Stage: the map as it was kept, with the
// obstacles the robot saw in a clean, or, where none is kept, today's map of the
// floor the clean was made on (never for a patrol, which cleaned nothing on it), or
// just the reason there is none. It is not a section.
import { useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { PastMapFallback, PastMapView } from '../../data/hooks';
import type { RecordPayload } from '../../data/types';
import type { Translate } from '../../i18n';
import { MapPicture, type Picture } from '../../ui/map-picture';
import { NoMapLine } from '../../ui/no-map-line';
import { useObstacleView } from '../../ui/use-obstacle-view';
import { PatrolPhotos } from './patrol-photos';

type Data = PanelProps['data'];

/** What there is to show of the map of a clean. */
interface PastMapShown {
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
function usePastMapShown(data: Data, record: RecordPayload, ask: boolean): PastMapShown {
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
    view.kind === 'fallback' && record.map_entity && !record.patrol ? data.mapPicture(record.map_entity) : null;
  return {
    view,
    floor,
    framed: view.kind !== 'fallback' || floor !== null,
    failed: () => redraw((count) => count + 1),
  };
}

/** What there is to say where no map is shown at all. */
function nothingBecause(reason: PastMapFallback, patrol: boolean, t: Translate): string {
  if (reason === 'saving_off') {
    return t('details.map_saving_off');
  }
  return t(patrol ? 'details.map_none_patrol' : 'details.map_none');
}

export function PastMap({
  record,
  data,
  ask,
  fixed,
  preview,
  t,
  language,
}: Pick<PanelProps, 'data' | 'preview' | 't' | 'language'> & {
  record: RecordPayload;
  /** Whether the integration may be asked for the map: the user opened the record. */
  ask: boolean;
  /** A fixed view, where the map fills Stage and the wheel over it zooms, as on Now. */
  fixed: boolean;
}) {
  const patrol = !!record.patrol;
  const shown = usePastMapShown(data, record, ask);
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
    language,
  });
  // In a fixed view the wheel over it zooms; elsewhere it scrolls the page, and
  // Ctrl with the wheel zooms.
  const common = { failed: data.failedPictures, fixed, t };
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
      <NoMapLine>{nothingBecause(view.reason, patrol, t)}</NoMapLine>
    );
  } else {
    // One element for the kept map and for the room that holds its place, so that
    // the map comes into the frame that was there.
    const picture: Picture | 'held' = kept
      ? { url: kept.url, name: t(patrol ? 'details.map_name_patrol' : 'details.map_name') }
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
        {kept && patrol && <p class="past-map-note control-note">{t('details.map_route_patrol')}</p>}
        {/* A tap may ask the vacuum: not in the editor of the card, as the pins. */}
        {kept?.photos && patrol && !preview && (
          <PatrolPhotos
            key={record.record_id}
            record={record}
            counts={kept.photos}
            data={data}
            t={t}
            language={language}
          />
        )}
      </>
    );
  }
  // Without a frame only its line stands, at the top of Stage (`no-frame`, which
  // the stylesheet and `sceneLine` of ui/panel-layout read).
  return (
    <div class={shown.framed ? 'past-map' : 'past-map no-frame'}>
      {body}
      {obstacleView}
    </div>
  );
}
