// The map of a past clean or of a patrol, in Stage: the map as it was kept, drawn by the
// card where the integration has what that takes (from 0.22.0 on), else its picture, with
// the obstacles the robot saw in a clean, or, where none is kept, today's map of the
// floor the clean was made on (never for a patrol, which cleaned nothing on it), or
// just the reason there is none. It is not a section.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import type { PastMapFallback, PastMapView } from '../../data/hooks';
import type { MapObstacles, RecordPayload } from '../../data/types';
import type { Translate } from '../../i18n';
import type { MapModel } from '../../map/model';
import { PICTURE_CELL } from '../../map/outline';
import { clearAreas, drawnPicture, robotMin, UnderNames, useObstaclesOn } from '../../ui/drawn-map';
import { DirtyLegend, dirtySaid, rowsOf } from '../../ui/dirty-places';
import { EVERYTHING } from '../../ui/map-drawing';
import { MapDock, MapRobot } from '../../ui/map-moving';
import { MapPicture, type Area, type OverlayPlace, type Picture } from '../../ui/map-picture';
import { NoMapLine } from '../../ui/no-map-line';
import { shownPins } from '../../ui/obstacles';
import { OWN_CHOICE, RoomLayer } from '../../ui/room-choice';
import { useObstacleView } from '../../ui/use-obstacle-view';
import { PatrolPhotos } from './patrol-photos';

type Data = PanelProps['data'];

/** What there is to show of the map of a clean. */
interface PastMapShown {
  view: PastMapView;
  /** The kept map as the card draws it; null for its picture. */
  model: MapModel | null;
  /** Whether the kept map is drawn is not known yet: its frame is kept. */
  waiting: boolean;
  /** Today's map of the floor, where the kept one is not shown; null for none. */
  floor: Picture | 'held' | null;
  /** Whether a frame of a map is in the page, which the layout needs to know. */
  framed: boolean;
  /** Tells that the picture of the kept map did not load, so that it is left out. */
  failed(): void;
}

/** No room has a ring: it is the one of the robot, or a chosen one, and this clean is over. */
const NO_RING: ReadonlySet<number> = new Set();

/**
 * Whether the kept picture is of the grid of the drawing, by its size, so that its pins stand
 * on the drawing as on it. Of a patrol, which has no pins, the size is not told.
 */
function isOfDrawing({ drawing: { payload } }: MapModel, pins: MapObstacles | null): boolean {
  return !pins || (pins.width === payload.width * PICTURE_CELL && pins.height === payload.height * PICTURE_CELL);
}

/**
 * A hook: what there is to show of the map of the clean. Only with `ask`, which
 * the user's opening of the clean allows, may the integration be asked for it.
 */
function usePastMapShown(data: Data, record: RecordPayload, ask: boolean): PastMapShown {
  const [, redraw] = useState(0);
  const asked = data.usePastMap(record.record_id, record.past_map, ask);
  const drawing = data.useRecordDrawing(record.record_id, asked.kind === 'ready');
  const pins = asked.kind === 'ready' ? asked.map.obstacles : null;
  const drawn = drawing.status === 'ready' ? drawing.model : null;
  const model = drawn && isOfDrawing(drawn, pins) ? drawn : null;
  const other = drawn !== model;
  useEffect(() => {
    if (other) {
      console.debug('roborock-dashboard-card: the drawing of a past map: not of the size of its picture, which is shown');
    }
  }, [other]);
  const dirty = model && dirtySaid(model);
  useEffect(() => {
    if (dirty) {
      console.debug('roborock-dashboard-card: dirty places of a past map: %s', dirty);
    }
  }, [dirty]);
  // A picture that did not load counts as no map: the floor map or the reason shows in
  // its place, not an empty frame. Its link stays the same, so it stays failed until
  // the integration signs a new one.
  const view: PastMapView =
    asked.kind === 'ready' && !model && data.failedPictures.has(asked.map.url)
      ? { kind: 'fallback', reason: 'unavailable' }
      : asked;
  const floor =
    view.kind === 'fallback' && record.map_entity && !record.patrol ? data.mapPicture(record.map_entity) : null;
  return {
    view,
    model,
    waiting: view.kind === 'loading' || (view.kind === 'ready' && drawing.status === 'waiting'),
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

/** The rooms of a clean of rooms, the only ones that have their colours, as on Now while it ran; null for all. */
function roomsOf({ drawing: { payload } }: MapModel): ReadonlySet<number> | null {
  return payload.task_rooms && new Set(payload.task_rooms);
}

/**
 * What lies on a drawn map of the past: the names of its rooms, the furniture, the dirty places, the zones of a
 * clean of zones, the dock, the pins (`children`) and the robot where it stood at the end.
 */
function OnDrawing({ model, record, obstacles, place, phone, preview, children, t }: {
  model: MapModel;
  record: RecordPayload;
  obstacles: MapObstacles | null;
  place: OverlayPlace;
  phone: boolean;
  preview: boolean;
  children: ComponentChildren;
  t: Translate;
}) {
  const { drawing } = model;
  const shown = roomsOf(model);
  const { pins, width: pin } = shownPins(obstacles, place, preview);
  const under = (names: Area[]) => <UnderNames model={model} shown={shown} limits={null} place={place} names={names} pins={pins} pin={pin} layers={EVERYTHING} />;
  return (
    <>
      <RoomLayer
        choice={{ ...OWN_CHOICE, grid: drawing.grid, names: record.rooms ?? {} }}
        place={place}
        disabled
        mode="read"
        pins={pins}
        pin={pin}
        drawn={{ model, shown, route: true, clear: clearAreas(model, place, pin, { ...EVERYTHING, zones: false, least: robotMin(phone), still: true }) }}
        under={under}
        t={t}
      />
      <MapDock drawing={drawing} />
      {children}
      <MapRobot drawing={drawing} cleaning={false} min={robotMin(phone)} />
    </>
  );
}

export function PastMap({
  record,
  data,
  ask,
  fixed,
  phone,
  preview,
  t,
  language,
}: Pick<PanelProps, 'data' | 'preview' | 't' | 'language'> & {
  record: RecordPayload;
  /** Whether the integration may be asked for the map: the user opened the record. */
  ask: boolean;
  /** A fixed view, where the map fills Stage and the wheel over it zooms, as on Now. */
  fixed: boolean;
  /** The card is as narrow as a phone. */
  phone: boolean;
}) {
  const patrol = !!record.patrol;
  const shown = usePastMapShown(data, record, ask);
  const { view, model, waiting, floor } = shown;
  const kept = view.kind === 'ready' ? view.map : null;
  const obstacles = useObstaclesOn(model, kept?.obstacles ?? null) ?? null;
  const {
    view: obstacleView,
    overlay,
    onHidden,
  } = useObstacleView({
    // The pins of another map are not those of today's.
    obstacles,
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
    const name = t(patrol ? 'details.map_name_patrol' : 'details.map_name');
    const picture: Picture | 'held' = kept && !waiting && !model ? { url: kept.url, name } : 'held';
    body = (
      <>
        <MapPicture
          picture={picture}
          drawn={drawnPicture(
            { model, fallback: !model, name },
            { shown: model && roomsOf(model), ring: NO_RING, aged: null, route: true, layers: EVERYTHING },
            t,
          )}
          shape={data.pastMapShape}
          entity={`past:${data.entityId}:${record.record_id}`}
          zoom={data.pastMapZoom}
          {...common}
          overlay={
            model
              ? (place) => (
                  <OnDrawing model={model} record={record} obstacles={obstacles} place={place} phone={phone} preview={!!preview} t={t}>
                    {overlay(place)}
                  </OnDrawing>
                )
              : kept
                ? overlay
                : undefined
          }
          onHidden={onHidden}
          onFailed={shown.failed}
        />
        {model && <DirtyLegend rows={rowsOf(model.dirty)} t={t} />}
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
