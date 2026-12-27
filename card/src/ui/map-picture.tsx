// The map in its frame, with its zoom: the drawing of the card (ui/drawn-map.tsx), or core's
// picture, which is requested only while the card can be seen.
import type { ComponentChildren, RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import { PICTURE_CELL } from '../map/outline';
import { Icon } from './icon';
import { mapShape, type Box, type MapShape, type Whole } from './map-shape';
import { readMapShape, writeMapShape, type Proportions, type ProportionsMemory } from './map-shape-store';
import { roomOf, useSize, type Size } from './room';
import { useVisible } from './visible';
import {
  clamp,
  INSET,
  isWhole,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  same,
  step,
  STEP,
  transform,
  WHOLE,
  type Point,
  type Room,
  type Zoom,
} from './zoom';
import { STILL, useZoomGestures } from './zoom-gestures';
import { readZoom, writeZoom, type ZoomMemory } from './zoom-store';

export interface Picture {
  url: string;
  name: string;
}

/** A map that the card draws, in place of a picture of it. */
export interface DrawnPicture {
  /** The size of its grid and the part of it that holds the map, in cells. */
  width: number;
  height: number;
  box: Area;
  /** The element of the class `map`. */
  floor: ComponentChildren;
}

/** What is remembered of the picture, for as long as the card lives. */
export interface ShapeMemory extends ProportionsMemory {
  /** The shape of the picture that loaded last. */
  current?: MapShape;
  /** The entity id of the map of that picture. */
  entity?: string;
  /** Why that picture is shown whole, to log the reason when it changes. */
  whole?: Whole;
  /** The URL of that picture; none once a later one did not load. */
  url?: string;
  /** The first grid that picture was seen with (`usePictureOfGrid` of ui/added-area.tsx). */
  grid?: string;
}

/** A fraction to six decimals: 0.27500000000000004 is 0.275. */
const rounded = (fraction: number) => String(Math.round(fraction * 1e6) / 1e6);

/**
 * The style of a spot of the picture on the layer over it (a pin, a room's
 * name; the stylesheet's `.map-spot` places it): `x` and `y` are fractions of
 * the picture.
 */
export const spotStyle = (x: number, y: number) => ({ '--x': rounded(x), '--y': rounded(y) });

/** The surface that is shown: its size, in its own units, and the part of it that holds the map. */
interface MapSource {
  width: number;
  height: number;
  box: Box;
}

/** A box, by its edges. */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * What a layer over the loaded picture, such as its obstacles, needs to know.
 * The layer has the box of the whole map and is zoomed with it; the stylesheet
 * places a point of the picture in it by the picture's box (`--img-*`).
 */
export interface OverlayPlace {
  /** The size of the loaded picture, in its own pixels. */
  natural: Size;
  /** How large the whole picture is shown, in pixels; null until measured. */
  shown: Size | null;
  /** How large the whole map is shown, in pixels; null until measured. */
  whole: Size | null;
  /** How far the map is zoomed in, below 1 out; what is drawn at a constant size undoes it. */
  scale: number;
  /** The same as the last gesture left it: what comes and goes with the zoom does so once it ends. */
  settled: number;
  /** What the view shows, also beside the map, in fractions of the picture; the whole map until measured. */
  view: Area;
  /** What it shows while the map is whole in the middle. */
  wholeView: Area;
  /**
   * Whether a point of the picture, in fractions of it, is in what is seen: where
   * the view cuts the map off, which it does not while the map is whole in the middle.
   */
  seen(x: number, y: number): boolean;
  /**
   * The buttons over the whole map (those of the zoom, the one of the layers), in fractions
   * of the picture: what is written on it keeps clear of them. None once the map is
   * zoomed or moved: it can be moved from under them.
   */
  taken: readonly Area[];
  /** The frame of the map, which holds its buttons. */
  frame: HTMLElement;
}

/** The pill of the three buttons of the zoom and the button of the layers, as the stylesheet sizes them, and how far they are from the edge. */
const ZOOM_PILL: Size = { width: 124, height: 44 };
const LAYERS_BUTTON: Size = { width: 44, height: 44 };
const FROM_EDGE = 8;

/** The proportions of a map that no picture was ever seen of, as in the stylesheet. */
const FIRST_SHAPE: Proportions = { w: 4, h: 3 };

/** How an arrow key moves the map: what is seen goes a tenth of the view its way. */
const ARROWS: Record<string, Point | undefined> = {
  ArrowLeft: { x: 0.1, y: 0 },
  ArrowRight: { x: -0.1, y: 0 },
  ArrowUp: { x: 0, y: 0.1 },
  ArrowDown: { x: 0, y: -0.1 },
};

/**
 * The map of the vacuum: `picture` is what `mapPicture` of the
 * dashboard data gave. Home Assistant refuses an old token of the picture URL,
 * and counts a request for a picture it does not have, as during a restart, as
 * a failed login. So the image is in the page only while the card can be seen,
 * always with the URL of the latest state, and a picture that failed is not
 * asked for again until its URL changes. Zooming only transforms the layer that
 * holds the loaded image. `drawn` takes the place of the picture, which is not in the page
 * then: it needs no request, so it stays there while the card is out of sight, with all that
 * lies over it. While fingers or the wheel move it nothing of it changes: what came
 * meanwhile is drawn once they end.
 */
export function MapPicture({
  picture,
  drawn,
  ...rest
}: {
  /** `held` keeps the frame, without an image, until there is a picture again. */
  picture: Picture | 'held' | null;
  drawn?: DrawnPicture | null;
  /** The urls that failed to load, held by the card; this adds to it. */
  failed: Set<string>;
  shape: ShapeMemory;
  /** The entity id of the map, under which its zoom is kept. */
  entity: string;
  zoom: ZoomMemory;
  /** True in a panel view whose columns scroll on their own. */
  fixed: boolean;
  /** Drawn over the loaded picture, in a layer of its own that a zoom moves too. */
  overlay?: (place: OverlayPlace) => ComponentChildren;
  /**
   * The picture that was shown left the page because the card cannot be seen
   * (out of view, a hidden tab) or the picture is held; not for one never shown.
   */
  onHidden?: () => void;
  /** A picture that was shown did not load; it is in `failed` by then. */
  onFailed?: () => void;
  /** A picture loaded; `shape` is its shape by then. */
  onLoaded?: () => void;
  /**
   * A tap on the map that hits nothing drawn on it (a pin, a room's name, a
   * button), at a spot of the picture in fractions of it from its top left
   * corner; not a press that strayed (a drag). With it, one finger moves the map
   * only once it strayed.
   */
  onTap?: (x: number, y: number) => void;
  /** A short line over the top left corner of the loaded map. */
  hint?: string;
  /** The button of the layers in its top right corner (ui/map-layers.tsx), which does not move with a zoom. */
  layers?: ComponentChildren;
  /**
   * Buttons in the lower left corner of the loaded map, which do not move with
   * a zoom (Add zone, Edit zones).
   */
  tools?: ComponentChildren;
  t: Translate;
}) {
  if (picture === null && !drawn) {
    return null;
  }
  // Another map is another frame: a drag or a pinch of the last one ends there,
  // stored under that map, and does not move the new one.
  return <Frame key={rest.entity} picture={picture ?? 'held'} drawn={drawn ?? null} {...rest} />;
}

/**
 * The proportions of the frame of a map, from its first draw: of its drawing or its picture that
 * loaded, else those the browser remembers of it, else of the map shown before it. They
 * say nothing of whether a picture loaded: only `shape.current` does.
 */
function proportionsOf(shape: ShapeMemory, entity: string): { of: Proportions; stored: boolean } | null {
  const last = shape.current && { of: { w: shape.current.box.width, h: shape.current.box.height }, stored: false };
  if (last && shape.entity === entity) {
    return last;
  }
  const stored = readMapShape(shape, entity);
  return stored ? { of: stored, stored: true } : (last ?? null);
}

const proportionsStyle = ({ w, h }: Proportions): Record<string, string> => ({ '--map-w': String(w), '--map-h': String(h) });

/**
 * Where the whole picture lies relative to the shown area, as custom properties
 * only, so that the stylesheet decides the size.
 */
function pictureStyle({ width, height, box }: MapShape): Record<string, string> {
  const percent = (part: number, of: number) => `${(part / of) * 100}%`;
  return {
    '--img-width': percent(width, box.width),
    '--img-height': percent(height, box.height),
    '--img-left': percent(-box.x, box.width),
    '--img-top': percent(-box.y, box.height),
  };
}

/** The shape of a drawing: as large as core's picture of the same map, so that all that is kept or placed by that holds. */
const shapeOf = ({ width, height, box }: DrawnPicture): MapShape => ({
  width: width * PICTURE_CELL,
  height: height * PICTURE_CELL,
  box: {
    x: box.x0 * PICTURE_CELL,
    y: box.y0 * PICTURE_CELL,
    width: (box.x1 - box.x0) * PICTURE_CELL,
    height: (box.y1 - box.y0) * PICTURE_CELL,
  },
});

function Frame({
  picture,
  drawn: drawnNow,
  failed,
  shape,
  entity,
  zoom: memory,
  fixed,
  overlay: overlayNow,
  onHidden,
  onFailed,
  onLoaded,
  onTap,
  hint,
  layers,
  tools,
  t,
}: {
  picture: Picture | 'held';
  drawn: DrawnPicture | null;
  failed: Set<string>;
  shape: ShapeMemory;
  entity: string;
  zoom: ZoomMemory;
  fixed: boolean;
  overlay?: (place: OverlayPlace) => ComponentChildren;
  onHidden?: () => void;
  onFailed?: () => void;
  onLoaded?: () => void;
  onTap?: (x: number, y: number) => void;
  hint?: string;
  layers?: ComponentChildren;
  tools?: ComponentChildren;
  t: Translate;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const reset = useRef<HTMLButtonElement>(null);
  /** What is drawn as the map, the element of the class `map`. */
  const surface = () => frame.current?.querySelector('.map-clip > .map') ?? null;
  // Whether a gesture moves the map now: only then is it a layer of its own.
  const moving = useRef(false);
  // The drawing with all that lies over it, as the start of a gesture found them.
  const latest = useRef({ drawn: drawnNow, overlay: overlayNow });
  if (!moving.current || !latest.current.drawn) {
    latest.current = { drawn: drawnNow, overlay: overlayNow };
  }
  const { drawn, overlay } = latest.current;
  if (drawn) {
    // No picture is there: neither its URL nor the grid it was of.
    Object.assign(shape, { current: shapeOf(drawn), entity, whole: undefined, url: undefined, grid: undefined });
  }
  const visible = useVisible(frame);
  // Draws again once the card learned something about the picture, or the zoom
  // changed.
  const [, setDrawn] = useState(0);
  const redraw = () => setDrawn((count) => count + 1);
  const shown = !drawn && picture !== 'held' && visible ? picture : null;
  // What lies over a drawing needs the frame it is in.
  useLayoutEffect(() => {
    if (drawn) {
      redraw();
    }
  }, [drawn !== null]);
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    if (shown || drawn) {
      wasShown.current = true;
    } else if (wasShown.current) {
      wasShown.current = false;
      onHidden?.();
    }
  });
  // The view fills its frame, so it may be wider or higher than the map. Its size
  // only changes what is seen of the zoom that is kept, which stays as it is.
  const viewSize = useSize(view);
  const proportions = proportionsOf(shape, entity);
  const { w: width, h: height } = proportions?.of ?? FIRST_SHAPE;
  useLayoutEffect(() => {
    if (drawn) {
      writeMapShape(shape, entity, { w: width, h: height });
    }
  }, [drawn !== null, width, height]);
  const measured = roomOf(viewSize, { width, height });
  // The buttons stand at the bottom of the box the view fits the map in, in its middle.
  const room: Room = viewSize
    ? { ...measured, lift: (measured.y - 1 / INSET) / 2 + ((FROM_EDGE + ZOOM_PILL.height) * measured.y) / viewSize.height }
    : measured;
  // The button of the layers is wider where it says what is hidden.
  const layersButton = useMemo(
    () => ({
      get current() {
        return frame.current?.querySelector<HTMLElement>('.map-layers-button') ?? null;
      },
    }),
    [],
  );
  const layersSize = useSize(layersButton);
  /** The zoom as it is seen, which every change starts from. */
  const current = () => clamp(readZoom(memory, entity), room);
  const set = (next: Zoom, store = true) => {
    const before = current();
    // Nothing is written then: a second card or tab of this map may have stored
    // another zoom since.
    if (same(next, before)) {
      return;
    }
    if (isWhole(next) !== isWhole(before)) {
      console.debug(
        isWhole(next)
          ? 'roborock-dashboard-card: the map is whole again'
          : 'roborock-dashboard-card: the map is zoomed or moved',
      );
    }
    // The whole map in the middle cannot hold the focus (the view has no tab stop
    // then), so its button takes it over, if it is there: a double click can come
    // before the picture loaded. `matches` and not `activeElement`, which in a
    // shadow root is not seen from outside.
    // No view: a touch can end because the map left the page.
    if (isWhole(next) && view.current?.matches(':focus')) {
      reset.current?.focus({ preventScroll: true });
    }
    writeZoom(memory, entity, next, { store });
    redraw();
  };
  // A drag or a pinch is stored where its last move left the map, also when the
  // view has changed its size since, which alone changes nothing stored.
  const store = () => writeZoom(memory, entity, readZoom(memory, entity));
  const onGesture = (active: boolean) => {
    moving.current = active;
    redraw();
  };
  useZoomGestures(view, current, set, store, fixed, room, !!onTap, onGesture);
  // Where the last press began, and whether it ever strayed (also one that came back).
  const pressed = useRef<{ x: number; y: number; strayed: boolean; early: boolean } | null>(null);
  // A tap means what is on the screen. While the map moves that is what `latest` holds back, with the
  // handlers of then, which may be of other rooms than those of now: no tap counts, nor one that
  // was pressed then (`early`; a key, whose click has no `detail`, was not). The buttons of the zoom and the layers are not of the map.
  const onClickCapture = (event: MouseEvent) => {
    const early = event.detail > 0 && !!pressed.current?.early;
    if (pressed.current) {
      // Of that one click only: a screen reader may click without a press.
      pressed.current.early = false;
    }
    if ((moving.current || early) && !(event.target as Element).closest('.map-controls, .map-layers')) {
      console.debug('roborock-dashboard-card: the map moves; a tap is ignored');
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onClick = (event: MouseEvent) => {
    const map = surface();
    // What is drawn on the map takes its own taps, a pin first; nothing before
    // the picture loaded (`place` says so once its shape is the loaded one).
    if (!onTap || !map || place() === null || (event.target as Element).closest('.map-pin, .map-room, .map-controls, .map-tools, .map-layers, .zone-layer.editing')) {
      return;
    }
    const from = pressed.current;
    if (from && (from.strayed || Math.hypot(event.clientX - from.x, event.clientY - from.y) > STILL)) {
      return;
    }
    // The box of the map as drawn, with the zoom.
    const box = map.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) {
      onTap((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
    }
  };
  const zoom = current();
  const settled = useRef(zoom.scale);
  if (!moving.current) {
    settled.current = zoom.scale;
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const by = ARROWS[event.key];
    // Not the keys of the buttons, nor those of the browser, as Alt and Left.
    const own = event.target === event.currentTarget;
    if (by && own && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      // A tenth of the view, which is wider or higher than the map by its room.
      set(panBy(current(), { x: by.x * room.x, y: by.y * room.y }, room));
    }
  };
  // Zoomed or moved: only then the keyboard and one finger move the map, and the
  // view may cut it off.
  const moved = !isWhole(zoom);
  const keyboard =
    (shown || drawn) && moved
      ? ({ tabIndex: 0, role: 'group', 'aria-label': t('map.zoomed'), onKeyDown } as const)
      : {};
  /** The surface to draw on; null while there is no drawing nor a loaded picture. */
  const source = (): MapSource | null => {
    const image = surface() as HTMLImageElement | null;
    const found = shape.current;
    if (drawn) {
      return image && found!;
    }
    // The shape is of the picture that loaded last, which this one is once it
    // loaded: the image keeps its last picture until the next one has loaded. The
    // picture of another floor may have the same size, known before it loaded.
    if (
      !image ||
      !found ||
      shape.entity !== entity ||
      image.naturalWidth !== found.width ||
      image.naturalHeight !== found.height
    ) {
      return null;
    }
    return found;
  };
  /** What the overlay is told; null while there is nothing to draw on. */
  const place = (): OverlayPlace | null => {
    const drawn = source();
    if (!drawn) {
      return null;
    }
    const { width, height, box } = drawn;
    // The whole map is as large as the view leaves it, by its room.
    const whole = viewSize && {
      width: viewSize.width / room.x,
      height: viewSize.height / room.y,
    };
    /** What the view shows at a zoom, which counts in fractions of the map. */
    const viewAt = ({ scale, x, y }: Zoom): Area => {
      const [across, down] = [room.x / (2 * scale), room.y / (2 * scale)];
      return {
        x0: (box.x + (x - across) * box.width) / width,
        y0: (box.y + (y - down) * box.height) / height,
        x1: (box.x + (x + across) * box.width) / width,
        y1: (box.y + (y + down) * box.height) / height,
      };
    };
    const seen = viewAt(zoom);
    /** A box at the right edge of the layer of the buttons, which is `1 / INSET` of the whole map. */
    const atRight = (size: Size, top: boolean) => {
      const across = (px: number) => (box.x + box.width * (0.5 + 0.5 / INSET - px / whole!.width)) / width;
      const down = (px: number) => (box.y + box.height * (0.5 + (top ? -1 : 1) * (0.5 / INSET - px / whole!.height))) / height;
      const [near, far] = [down(FROM_EDGE), down(FROM_EDGE + size.height)];
      return { x0: across(FROM_EDGE + size.width), x1: across(FROM_EDGE), y0: Math.min(near, far), y1: Math.max(near, far) };
    };
    return {
      natural: { width, height },
      shown: whole && {
        width: (whole.width * width) / box.width,
        height: (whole.height * height) / box.height,
      },
      whole,
      scale: zoom.scale,
      settled: settled.current,
      taken: whole && !moved ? [atRight(ZOOM_PILL, false), ...(layers ? [atRight(layersSize ?? LAYERS_BUTTON, true)] : [])] : [],
      view: seen,
      wholeView: viewAt(WHOLE),
      // Nothing cuts off the whole map, which has a margin.
      seen: (x, y) => !moved || (x >= seen.x0 && x <= seen.x1 && y >= seen.y0 && y <= seen.y1),
      // Drawn: the picture in it has loaded.
      frame: frame.current!,
    };
  };
  return (
    // The proportions here too, for a frame that is only as high as the map in it.
    <div
      class="map-frame"
      ref={frame}
      style={proportions ? proportionsStyle(proportions.of) : undefined}
    >
      {!drawn && picture !== 'held' && failed.has(picture.url) ? null : (
        // The proportions are there before the picture, also for the placeholder that
        // holds its room while it is not requested.
        <div
          class={`map-view${(shown || drawn) && moved ? ' zoomed' : ''}${zoom.scale > 1 ? ' enlarged' : ''}`}
          ref={view}
          style={
            proportions
              ? { ...proportionsStyle(proportions.of), ...(shape.current && !proportions.stored && pictureStyle(shape.current)) }
              : undefined
          }
          {...keyboard}
          onPointerDown={(event) => {
            pressed.current = { x: event.clientX, y: event.clientY, strayed: false, early: moving.current };
          }}
          onPointerMove={(event) => {
            const from = pressed.current;
            if (from && !from.strayed && Math.hypot(event.clientX - from.x, event.clientY - from.y) > STILL) {
              from.strayed = true;
            }
          }}
          onClickCapture={onClickCapture}
          onClick={onClick}
        >
          {shown || drawn ? (
            <Loaded
              ready={drawn !== null}
              controls={
                // The box of the whole map, outside the layer a zoom transforms.
                <div class="map-whole">
                  {(hint || layers) && (
                    <div class="map-head">
                      {hint && <span class="map-hint">{hint}</span>}
                      {layers}
                    </div>
                  )}
                  {tools && <div class="map-tools">{tools}</div>}
                  <div class="map-controls">
                    <Control
                      label={t('map.zoom_in')}
                      off={zoom.scale === MAX_SCALE}
                      onClick={() => set(step(current(), STEP, room))}
                    >
                      <Icon name="zoomIn" size={20} />
                    </Control>
                    <Control
                      label={t('map.zoom_out')}
                      off={zoom.scale === MIN_SCALE}
                      onClick={() => set(step(current(), 1 / STEP, room))}
                    >
                      <Icon name="zoomOut" size={20} />
                    </Control>
                    <Control
                      label={t('map.zoom_reset')}
                      off={!moved}
                      onClick={() => set(WHOLE)}
                      button={reset}
                      name="map-reset"
                    >
                      <Icon name="zoomFit" size={20} />
                    </Control>
                  </div>
                </div>
              }
            >
              {(onLoad) => {
                const over = overlay && place();
                return (
                  <div class={`map-zoom${moving.current ? ' moving' : ''}`} style={{ transform: transform(zoom) }}>
                    {/* The map has round corners, but for an enlarged one, which cut off
                        the picture but not what is drawn over it. */}
                    <div class="map-clip" style={{ '--unzoom': String(1 / zoom.scale) }}>
                      {drawn ? (
                        drawn.floor
                      ) : (
                        <img
                          class="map"
                          src={shown!.url}
                          alt={t('map.alt', { name: shown!.name })}
                          // Else the browser drags the picture instead of the map.
                          draggable={false}
                          onLoad={(event) => {
                            onLoad();
                            const image = event.currentTarget;
                            if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                              const { shape: found, whole } = mapShape(image);
                              shape.current = found;
                              shape.entity = entity;
                              writeMapShape(shape, entity, { w: found.box.width, h: found.box.height });
                              if (whole && whole !== shape.whole) {
                                console.debug(
                                  'roborock-dashboard-card: the map is shown whole: %s',
                                  whole,
                                );
                              }
                              shape.whole = whole;
                              if (shape.url !== shown!.url) {
                                shape.url = shown!.url;
                                shape.grid = undefined;
                              }
                              redraw();
                              onLoaded?.();
                            }
                          }}
                          onError={() => {
                            // Not the URL: it holds the access token.
                            console.debug(
                              'roborock-dashboard-card: the map picture could not be loaded',
                            );
                            failed.add(shown!.url);
                            shape.url = undefined;
                            redraw();
                            onFailed?.();
                          }}
                        />
                      )}
                    </div>
                    {over && (
                      <div class="map-over" style={{ '--unzoom': String(1 / over.scale) }}>
                        {overlay(over)}
                      </div>
                    )}
                  </div>
                );
              }}
            </Loaded>
          ) : (
            <div class="map-placeholder" />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A map and its controls, which appear with a drawing (`ready`) or once the image loaded. It
 * lives as long as the map: a new picture in the same image, or a picture in the place of a
 * drawing, keeps the controls and their focus, and the image that comes back after a
 * placeholder starts without them.
 */
function Loaded({
  ready,
  controls,
  children,
}: {
  ready: boolean;
  controls: ComponentChildren;
  children: (onLoad: () => void) => ComponentChildren;
}) {
  const [loaded, setLoaded] = useState(ready);
  useLayoutEffect(() => {
    if (ready) {
      setLoaded(true);
    }
  }, [ready]);
  return (
    <>
      {children(() => setLoaded(true))}
      {loaded && controls}
    </>
  );
}

/** A button on the map. */
function Control({
  label,
  off,
  onClick,
  button,
  name,
  children,
}: {
  label: string;
  /** It would change nothing. Not `disabled`, which would lose the focus. */
  off: boolean;
  onClick: () => void;
  button?: RefObject<HTMLButtonElement | null>;
  /** A class, for what looks for this button. */
  name?: string;
  children: ComponentChildren;
}) {
  return (
    <button
      type="button"
      ref={button}
      class={name}
      aria-label={label}
      aria-disabled={off ? 'true' : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
