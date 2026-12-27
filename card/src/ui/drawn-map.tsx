// The map as the card draws it, for the panels that show one (Now, Schedule and the full
// screens): which map stands in the frame, the drawing or core's picture; the floors for the
// frame (`MapPicture`), and what lies over them. The names, the zones and the pins are the
// layers that lie over a picture too; here are only those that a drawing needs besides.
import { useMemo, useRef } from 'preact/hooks';
import type { DashboardData } from '../card/panels';
import { cellOf } from '../data/map-drawing';
import type { RingRoom } from '../data/map-rooms';
import type { LivePayload, MapObstacle, MapObstacles } from '../data/types';
import type { MapModel } from '../map/model';
import { PICTURE_CELL } from '../map/outline';
import { keepClear, ROBOT_RADIUS, roomAtRobot } from '../map/places';
import { ROBOT_MIN } from '../styles/map-drawing';
import type { Translate } from '../i18n';
import { FurnitureIcons, wideIcons } from './furniture';
import { DirtyIcons, dirtyIcons } from './dirty-places';
import { MapFloor, type FloorLook, type PlanLayers } from './map-drawing';
import { LimitsLayer, SIGN_FROM, type DrawnLimits } from './map-limits';
import { MapRoute, MapTask } from './map-moving';
import type { Area, DrawnPicture, OverlayPlace, Picture } from './map-picture';
import { PIN_RATIO } from './obstacles';

/** The map of a vacuum as the card draws it. */
export interface MapDrawingState {
  /** What to draw; null while none came yet, and where core's picture takes its place. */
  model: MapModel | null;
  /** There is surely nothing to draw: core's picture is shown. Never while a drawing is on its way. */
  fallback: boolean;
  /** What the map is called, for a screen reader. */
  name: string;
}

/** What stands in the frame of the current map. */
export interface MapOnPage {
  model: MapModel | null;
  /** Core's picture, only as the fallback; `held` keeps the frame until there is something to show. */
  picture: Picture | 'held' | null;
  /** There is no map to show: neither a drawing nor a picture. */
  noMap: boolean;
  /** What the zoom and the proportions are kept by: core's entity of the map, else the vacuum and the map. */
  entity: string;
}

export function mapOnPage(data: Pick<DashboardData, 'mapDrawing' | 'mapPicture' | 'failedPictures' | 'entityId'>, live: LivePayload): MapOnPage {
  const { model, fallback } = data.mapDrawing;
  const flag = model?.drawing.payload.map ?? live.map_drawing?.map;
  const entity = live.map_entity ?? (fallback || flag === undefined ? '' : `${data.entityId} map ${flag}`);
  if (model) {
    return { model, picture: null, noMap: false, entity };
  }
  const picture = data.mapPicture(live.map_entity);
  if (fallback) {
    const failed = picture !== null && picture !== 'held' && data.failedPictures.has(picture.url);
    return { model, picture, noMap: picture === null || failed, entity };
  }
  // A drawing is on its way: its frame is kept, never with the picture. Where neither is told
  // of, there is no map until it comes.
  const noMap = picture === null && !live.map_drawing;
  return { model, picture: noMap ? null : 'held', noMap, entity };
}

/** The drawing for the frame of the map; null without one. */
export function drawnPicture({ model, name }: MapDrawingState, { route, ...look }: FloorLook & { route: boolean }, t: Translate): DrawnPicture | null {
  if (!model) {
    return null;
  }
  const { width, height } = model.drawing.payload;
  return {
    width,
    height,
    box: model.box,
    floor: (
      <MapFloor model={model} {...look} label={t('map.alt', { name })}>
        {route && <MapRoute model={model} />}
      </MapFloor>
    ),
  };
}

/** The room to ring in a clean on a drawn map: where the robot is, of a clean of rooms only one of them (`task`). */
export function ringOf(model: MapModel, task: readonly number[]): RingRoom {
  const room = roomAtRobot(model.drawing);
  if (room === null) {
    return { room, why: 'no room' };
  }
  return task.length === 0 || task.includes(room) ? { room } : { room: null, why: 'not of the clean' };
}

/** The least size of the robot, on a phone and elsewhere. */
export const robotMin = (phone: boolean) => (phone ? ROBOT_MIN.narrow : ROBOT_MIN.wide);

/** Half of the sign of a zone with a little air, and the least half of a threshold, in pixels. */
const HALF_SIGN = 9;
const HALF_SILL = 6;
/** Half of a wall with a little air, and how far apart the places along it are that stand for it. */
const HALF_WALL = 5;

/**
 * What the names on a drawn map keep clear of besides the pins and the buttons, in fractions
 * of the grid: the dock, the icons of the furniture that always stand (`furniture`), those of the
 * dirty places (`dirty`), the place that the vacuum is sent to, and with the zones shown (`zones`) their
 * signs, the walls and the thresholds. The robot, drawn at least `least` pixels large, only while it stands
 * `still`: a name does not run from one that moves.
 */
export function clearAreas(
  model: MapModel,
  place: OverlayPlace,
  pin: number,
  { furniture, dirty, zones, least, still }: Pick<PlanLayers, 'furniture' | 'dirty'> & { zones: boolean; least: number; still: boolean },
): Area[] {
  const { shown, scale, settled } = place;
  if (!shown) {
    return [];
  }
  const { drawing, limits } = model;
  const { width, height, target, held } = drawing.payload;
  const [wide, high] = [shown.width * scale, shown.height * scale];
  const around = ({ x0, y0, x1, y1 }: Area, by: number): Area => ({ x0: x0 - by / wide, y0: y0 - by / high, x1: x1 + by / wide, y1: y1 + by / high });
  const cell = wide / width;
  const { dock, robot, signs } = keepClear(drawing, { radius: Math.max(ROBOT_RADIUS, least / 2 / cell), signed: SIGN_FROM / cell });
  const inGrid = ({ x0, y0, x1, y1 }: Area): Area => ({ x0: x0 / width, y0: y0 / height, x1: x1 / width, y1: y1 / height });
  const sills = (limits?.thresholds ?? []).map((corners): Area => {
    const [xs, ys] = [0, 1].map((axis) => corners.map((corner) => corner[axis]));
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  const walls = (limits?.walls ?? []).flatMap(([[x0, y0], [x1, y1]]): Area[] => {
    const steps = Math.ceil(Math.hypot((x1 - x0) * wide, (y1 - y0) * high) / HALF_WALL) || 1;
    return Array.from({ length: steps + 1 }, (_, at) => {
      const [x, y] = [x0 + ((x1 - x0) * at) / steps, y0 + ((y1 - y0) * at) / steps];
      return around({ x0: x, y0: y, x1: x, y1: y }, HALF_WALL);
    });
  });
  const pinOf = ([x, y]: readonly number[]): Area => {
    const [across, down] = cellOf(drawing.payload, x, y);
    return { x0: across / width - pin / 2 / wide, y0: down / height - (pin * PIN_RATIO) / high, x1: across / width + pin / 2 / wide, y1: down / height };
  };
  return [
    ...(dock ? [inGrid(dock)] : []),
    ...(robot && still && !held ? [inGrid(robot)] : []),
    ...(target && !held ? [pinOf(target)] : []),
    ...(furniture ? wideIcons(drawing, wide, high, pin, shown.width * settled) : []),
    ...(dirty ? dirtyIcons(model, place, pin).map(({ area }) => area) : []),
    ...(zones ? [...signs.map((one) => around(inGrid(one), HALF_SIGN)), ...sills.map((one) => around(one, HALF_SILL)), ...walls] : []),
  ];
}

/**
 * What lies on the floors under the names: the zones and walls (`limits`, also over a picture),
 * and on a drawn map the icons of the dirty places, the zones of the clean, the place that the
 * vacuum was sent to and the icons of the furniture, which give way to the names and to those of
 * the dirty places. `layers`: which of these icons are shown.
 */
export function UnderNames({ model, limits, place, names, pins, pin, layers, shown }: {
  model: MapModel | null;
  /** The rooms that are not grey; null for all. */
  shown: ReadonlySet<number> | null;
  limits: DrawnLimits | null;
  place: OverlayPlace;
  names: readonly Area[];
  pins: readonly { x: number; y: number }[];
  pin: number;
  layers: Pick<PlanLayers, 'furniture' | 'dirty'>;
}) {
  return (
    <>
      {limits && <LimitsLayer limits={limits} place={place} />}
      {model && layers.dirty && <DirtyIcons model={model} place={place} pin={pin} />}
      {model && <MapTask drawing={model.drawing} pin={pin} />}
      {model && layers.furniture && !model.drawing.payload.held && (
        <FurnitureIcons
          drawing={model.drawing}
          outline={model.outline}
          place={place}
          rooms={shown}
          names={names}
          pins={pins}
          pin={pin}
          dirty={layers.dirty ? dirtyIcons(model, place, pin).map(({ area }) => area) : []}
        />
      )}
    </>
  );
}

/** What a pin is of whose obstacle the live payload does not have: its kind as last told, and no photo. */
const withoutPhoto = (known: MapObstacle | undefined): Omit<MapObstacle, 'key' | 'x' | 'y'> => ({
  id: null,
  type: known?.type ?? 'unknown',
  code: known?.code ?? null,
  accuracy: known?.accuracy ?? null,
});

/**
 * The obstacles of the live payload at their places on the drawing, whose pins say which are
 * on it: both name them by the same `key`. A pin the payload does not have yet or any more is drawn all
 * the same, without a photo. Over a picture (no `model`) they are as told.
 */
export function useObstaclesOn(model: MapModel | null, told: MapObstacles | null | undefined): MapObstacles | null | undefined {
  const known = useRef<ReadonlyMap<string, MapObstacle>>(new Map());
  return useMemo(() => {
    const items = new Map(told?.items.map((item) => [item.key, item]));
    if (!model) {
      return told;
    }
    const { pins, width, height } = model.drawing.payload;
    if (pins.length === 0 && !told) {
      return told;
    }
    const drawn = pins.map(({ key, x, y }): MapObstacle => ({
      ...(items.get(key) ?? withoutPhoto(known.current.get(key))),
      key,
      x,
      // The payload has them one row higher than the robot tells them (`cellOf`).
      y: y + 1 / height,
    }));
    known.current = new Map(drawn.map((item) => [item.key, item]));
    return { width: width * PICTURE_CELL, height: height * PICTURE_CELL, items: drawn };
  }, [model?.drawing.payload.pins, model?.drawing.payload.width, model?.drawing.payload.height, model === null, told]);
}
