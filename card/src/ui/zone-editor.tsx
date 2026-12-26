// The zones of a zone clean, drawn on the map of "Now" (the boards'
// now-docked-zones-*): a drag on the map draws one (at most five), a corner
// handle resizes it, a drag inside it moves it, its × removes it, and Add zone
// puts one in the part of the map on the screen for touch and keyboard, where
// the arrow keys move a zone and Shift with them resizes it. A zone is kept in
// fractions of the map's picture, whatever the zoom, on the edges of the robot's
// cells (data/zones.ts: its maths, as the integration computes it). On a
// phone the zones stand read-only on the tab's map, and Edit zones opens the map
// full screen (`ZonesDialog`) with Done (keep) and Close (drop the changes).
// The one area added to a clean that runs is drawn with the same layer
// (`single`), button and full screen (`MapDialog`), from ui/added-area.tsx.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { middleAcross, type RoomGrid } from '../data/map-rooms';
import type { MapFrame } from '../data/types';
import {
  between,
  MAX_ZONES,
  MM_PER_CELL,
  mmPer,
  onCells,
  placeZone,
  WHOLE,
  zoneProblem,
  zoneSize,
  type Zone,
} from '../data/zones';
import type { Translate } from '../i18n';
import { IconButton } from './blocks';
import { ActionButton } from './controls';
import { ModalDialog } from './dialog';
import { choiceFallbacks, focusFirstIfLost, holdsFocus, useChoiceFocusFallback, type MapEdit } from './focus';
import { MapCut } from './room-choice';
import { STILL } from './zoom-gestures';

/** How far an arrow key moves or resizes a zone, in mm. */
const STEP_MM = 100;

/** The size of a zone in metres, to one decimal in the card's language: "3.6 × 1.8 m". */
export function sizeText(frame: MapFrame, zone: Zone, language: string, t: Translate): string {
  const { width, height } = zoneSize(frame, zone);
  const format = new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return t('zones.size', { width: format.format(width / 1000), height: format.format(height / 1000) });
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/** A zone moved by a distance, kept whole on the picture. */
export function moved(zone: Zone, dx: number, dy: number): Zone {
  const [x1, y1, x2, y2] = zone;
  const x = Math.min(1 - x2, Math.max(-x1, dx));
  const y = Math.min(1 - y2, Math.max(-y1, dy));
  return [x1 + x, y1 + y, x2 + x, y2 + y];
}

/** What an arrow key does to a zone: moves it a step, or with Shift moves its lower right corner. */
export function keyed(frame: MapFrame, zone: Zone, key: string, resize: boolean): Zone | null {
  const per = mmPer(frame);
  const step = { x: STEP_MM / per.x, y: STEP_MM / per.y };
  const by: Record<string, [number, number]> = {
    ArrowLeft: [-step.x, 0],
    ArrowRight: [step.x, 0],
    ArrowUp: [0, -step.y],
    ArrowDown: [0, step.y],
  };
  const delta = by[key];
  if (!delta) {
    return null;
  }
  const [x1, y1, x2, y2] = zone;
  if (!resize) {
    return moved(zone, delta[0], delta[1]);
  }
  // Never smaller than one cell, so that the corner does not cross the other one.
  const least = { x: MM_PER_CELL / per.x, y: MM_PER_CELL / per.y };
  return [x1, y1, clampUnit(Math.max(x1 + least.x, x2 + delta[0])), clampUnit(Math.max(y1 + least.y, y2 + delta[1]))];
}

/** The corners of a zone, by the compass: the one that a handle moves. */
type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];

/** A press on the layer that draws, resizes or moves a zone, until it is let go. */
interface Gesture {
  kind: 'draw' | 'resize' | 'move';
  /** The pointer, or the finger (`touch` and its identifier). */
  by: number | string;
  /** Where it began, on the screen and on the picture. */
  client: { x: number; y: number };
  from: { x: number; y: number };
  /** The zones when it began. */
  origin: Zone[];
  /** For a resize or a move: which zone; for a resize: which corner. */
  index: number;
  corner: Corner;
  /** Whether it strayed from where it began: before then it changes nothing. */
  strayed: boolean;
}

/**
 * The zones over the map, in the layer that a zoom moves (`MapPicture`'s
 * overlay): each a dashed box of the primary colour with its number and size
 * (metres, from the frame), and a zone the integration would refuse in the
 * warning colour with the reason. Editable (`editable`), the layer takes a drag
 * of the mouse or one finger: it draws a zone where it starts on the map, resizes
 * it from a corner's handle (a target of 40 px whatever the zoom) and moves it
 * from inside; a second finger ends that and is the map's (pan and zoom). Each
 * zone is reached with Tab: the arrow keys move it, Shift with them resizes it,
 * Delete removes it, as its × does. Read-only, it takes no tap and no focus.
 * While the settings wait (`disabled`) nothing changes.
 * `single` is for an area added to a clean: there is at most one, without its
 * number and ×, and a drag from the map puts the new one in its place.
 */
export function ZoneLayer({
  zones,
  grid,
  frame,
  editable,
  disabled = false,
  single = false,
  onChange,
  onDragging,
  focusBack,
  language,
  t,
}: {
  zones: readonly Zone[];
  grid: RoomGrid;
  frame: MapFrame;
  editable: boolean;
  disabled?: boolean;
  single?: boolean;
  /** The zones after a change, and what changed them, for the log. */
  onChange?: (zones: Zone[], why: string) => void;
  /** Whether a drag shows other zones than `zones`, until it is let go. */
  onDragging?: (dragging: boolean) => void;
  /** What took the focus of a zone that went, for the zone that comes back to take it again. */
  focusBack?: { current: HTMLElement | null };
  language: string;
  t: Translate;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  // What a gesture shows until it is let go (also in a ref, for its end).
  const [draft, setDraftState] = useState<Zone[] | null>(null);
  const drafted = useRef<Zone[] | null>(null);
  const setDraft = (next: Zone[] | null) => {
    drafted.current = next;
    setDraftState(next);
  };
  const shown = draft ?? zones;
  const middle = useMemo(() => middleAcross(grid), [grid]);
  const dragging = draft !== null;
  useLayoutEffect(() => {
    if (dragging) {
      onDragging?.(true);
      return () => onDragging?.(false);
    }
    return undefined;
  }, [dragging]);
  // Where the focus goes after a change of the keyboard or a removal.
  const refocus = useRef<number | 'add' | null>(null);
  const count = useRef(zones.length);
  const latest = useRef({ zones, editable, disabled, onChange });
  latest.current = { zones, editable, disabled, onChange };
  useLayoutEffect(() => {
    const root = layer.current;
    const grew = zones.length === count.current + 1;
    count.current = zones.length;
    if (!root) {
      return;
    }
    // Add zone of this map was pressed (also by a key): the new zone takes the focus.
    const add = root.closest('.map-view')?.querySelector<HTMLElement>('.map-tool-add') ?? null;
    if (grew && add && holdsFocus(add)) {
      refocus.current = zones.length - 1;
    }
    const wanted = refocus.current;
    refocus.current = null;
    if (wanted === null) {
      return;
    }
    const target = wanted === 'add' ? add : root.querySelector<HTMLElement>(`.map-zone[data-zone="${wanted}"]`);
    target?.focus({ preventScroll: true });
  });
  // A gesture on a map that changed under it ends without a change.
  useLayoutEffect(() => {
    gesture.current = null;
    setDraft(null);
  }, [grid]);
  // Nor is one kept that the settings started to wait under (Clean pressed by a
  // key while dragging), or once the zones are no longer edited.
  useLayoutEffect(() => {
    if ((disabled || !editable) && gesture.current) {
      console.debug('roborock-dashboard-card: zones: a drag was cut off; nothing changed');
      gesture.current = null;
      setDraft(null);
    }
  }, [disabled, editable]);
  // A second finger anywhere on the map (also its margin, outside this layer)
  // leaves the map to pan and zoom: the gesture of the first one ends.
  useEffect(() => {
    const view = layer.current?.closest('.map-view');
    if (!view) {
      return undefined;
    }
    const second = (event: Event) => {
      const press = gesture.current;
      if (press && typeof press.by === 'string' && (event as TouchEvent).touches.length > 1) {
        end(false);
      }
    };
    view.addEventListener('touchstart', second, { capture: true });
    return () => view.removeEventListener('touchstart', second, { capture: true });
  }, []);

  /** A place of the screen on the picture, in fractions of it (zoom included), kept on it. */
  const onPicture = (x: number, y: number) => {
    const image = layer.current?.closest('.map-zoom')?.querySelector('img.map');
    const box = image?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) {
      return null;
    }
    return { x: clampUnit((x - box.left) / box.width), y: clampUnit((y - box.top) / box.height) };
  };
  const change = (changed: Zone[], why: string) => {
    // Kept on the robot's cells, so that what shows is what is sent and computed.
    const next = changed.map((one) => onCells(frame, one));
    console.debug('roborock-dashboard-card: zones: %s; %s drawn', why, next.length);
    latest.current.onChange?.(next, why);
  };
  /** Starts a gesture where a press began; false where it is none (the ×, a full map, no edit). */
  const begin = (target: Element, x: number, y: number, by: number | string): boolean => {
    const now = latest.current;
    if (!now.editable || now.disabled || target.closest('.zone-remove')) {
      return false;
    }
    const at = onPicture(x, y);
    if (!at) {
      return false;
    }
    const box = target.closest<HTMLElement>('.map-zone');
    const handle = target.closest<HTMLElement>('.zone-handle');
    const kind = handle ? 'resize' : box ? 'move' : 'draw';
    if (kind === 'draw' && !single && now.zones.length >= MAX_ZONES) {
      console.debug('roborock-dashboard-card: zones: %s drawn already; no more', MAX_ZONES);
      return false;
    }
    gesture.current = {
      kind,
      by,
      client: { x, y },
      from: at,
      origin: [...now.zones],
      index: box ? Number(box.dataset.zone) : -1,
      corner: (handle?.dataset.corner as Corner | undefined) ?? 'se',
      strayed: false,
    };
    return true;
  };
  const follow = (x: number, y: number) => {
    const press = gesture.current;
    if (!press) {
      return;
    }
    press.strayed ||= Math.hypot(x - press.client.x, y - press.client.y) > STILL;
    const at = press.strayed ? onPicture(x, y) : null;
    if (!at) {
      return;
    }
    const next = single && press.kind === 'draw' ? [] : [...press.origin];
    if (press.kind === 'draw') {
      next.push(between(press.from.x, press.from.y, at.x, at.y));
    } else if (press.kind === 'move') {
      next[press.index] = moved(press.origin[press.index], at.x - press.from.x, at.y - press.from.y);
    } else {
      const [x1, y1, x2, y2] = press.origin[press.index];
      // The corner opposite the handle stays.
      const still = { x: press.corner.endsWith('w') ? x2 : x1, y: press.corner.startsWith('n') ? y2 : y1 };
      next[press.index] = between(still.x, still.y, at.x, at.y);
    }
    setDraft(next);
  };
  /** Ends the gesture: kept where it strayed and `keep`, else as it was. */
  const end = (keep: boolean) => {
    const press = gesture.current;
    const now = drafted.current;
    gesture.current = null;
    setDraft(null);
    if (press && keep && press.strayed && now) {
      change(now, press.kind === 'draw' ? 'drawn' : press.kind === 'move' ? 'moved' : 'resized');
    } else if (press?.strayed) {
      console.debug('roborock-dashboard-card: zones: a drag was cut off; nothing changed');
    }
  };
  const remove = (index: number, focused: boolean) => {
    const next = latest.current.zones.filter((_, at) => at !== index);
    if (focused) {
      refocus.current = next.length > 0 ? Math.min(index, next.length - 1) : 'add';
    }
    change(next, 'removed');
  };
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const now = latest.current;
    if (event.altKey || event.ctrlKey || event.metaKey || now.disabled) {
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(index, true);
      return;
    }
    const next = keyed(frame, now.zones[index], event.key, event.shiftKey);
    if (!next) {
      return;
    }
    // Not the arrows of the map, which would move it.
    event.preventDefault();
    event.stopPropagation();
    refocus.current = index;
    change(
      now.zones.map((zone, at) => (at === index ? next : zone)),
      event.shiftKey ? 'resized by a key' : 'moved by a key',
    );
  };

  const touch = (event: TouchEvent) => {
    const press = gesture.current;
    if (event.type === 'touchstart') {
      // A second finger is the map's: it pans and zooms, and the drawing goes.
      if (event.touches.length !== 1) {
        if (press) {
          end(false);
        }
        return;
      }
      const finger = event.touches[0];
      begin(event.target as Element, finger.clientX, finger.clientY, `touch ${finger.identifier}`);
      return;
    }
    if (!press || typeof press.by === 'number') {
      return;
    }
    if (event.type === 'touchmove') {
      const finger = Array.from(event.touches).find((one) => `touch ${one.identifier}` === press.by);
      if (finger && event.touches.length === 1) {
        // Not for the page, nor the map.
        if (event.cancelable) {
          event.preventDefault();
        }
        follow(finger.clientX, finger.clientY);
      } else {
        end(false);
      }
      return;
    }
    end(event.type === 'touchend');
  };

  return (
    // A zone on the margins of the picture must not widen the page.
    <MapCut zones>
      <div
        ref={layer}
        class={`zone-layer${editable ? ' editing' : ''}`}
        // A finger is for the touch events below, which dispatched touches reach too.
        onPointerDown={(event) => {
          if (event.pointerType === 'touch' || event.button !== 0) {
            return;
          }
          if (begin(event.target as Element, event.clientX, event.clientY, event.pointerId)) {
            // Not a selection, nor a drag of the picture.
            event.preventDefault();
            layer.current!.setPointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          if (gesture.current?.by === event.pointerId) {
            follow(event.clientX, event.clientY);
          }
        }}
        onPointerUp={(event) => {
          if (gesture.current?.by === event.pointerId) {
            end(true);
          }
        }}
        onPointerCancel={(event) => {
          if (gesture.current?.by === event.pointerId) {
            end(false);
          }
        }}
        onTouchStart={touch}
        onTouchMove={touch}
        onTouchEnd={touch}
        onTouchCancel={touch}
      >
        {shown.map((zone, index) => {
          const problem = zoneProblem(grid, frame, zone);
          const size = sizeText(frame, zone, language, t);
          const said = problem
            ? t(problem === 'outside_map' ? 'zones.size_outside' : single ? 'area.size_too_small' : 'zones.size_too_small', { size })
            : size;
          const [x1, y1, x2, y2] = zone;
          const style = {
            '--x1': String(x1),
            '--y1': String(y1),
            '--x2': String(x2),
            '--y2': String(y2),
          };
          return (
            <ZoneBox
              key={index}
              index={index}
              area={single ? 'area' : 'zones'}
              focusBack={focusBack}
              invalid={problem !== null}
              right={(x1 + x2) / 2 > middle}
              style={style}
              attributes={
                editable
                  ? {
                      tabIndex: 0,
                      role: 'group',
                      'aria-label': single
                        ? `${t('format.added_area')}, ${said}`
                        : t('zones.zone', { number: index + 1, size: said }),
                      'aria-description': t(single ? 'area.keys' : 'zones.keys'),
                      onKeyDown: (event: KeyboardEvent) => onKeyDown(event, index),
                    }
                  : { 'aria-hidden': 'true' }
              }
            >
              <span class="zone-label">
                {!single && <span class="zone-number">{index + 1}</span>}
                <span class="zone-size">{said}</span>
              </span>
              {editable &&
                CORNERS.map((corner) => <span key={corner} class="zone-handle" data-corner={corner} aria-hidden="true" />)}
              {editable && !single && (
                <span class="zone-remove-place">
                  <IconButton
                    icon="removeZone"
                    class="zone-remove"
                    label={t('zones.remove', { number: index + 1 })}
                    disabled={disabled}
                    onClick={() => remove(index, holdsFocus(layer.current?.querySelector(`.map-zone[data-zone="${index}"]`) ?? null))}
                  />
                </span>
              )}
            </ZoneBox>
          );
        })}
      </div>
    </MapCut>
  );
}

/**
 * The box of one zone. When it goes while it has the focus (the map or its
 * rooms changed, a clean started, Zones was left, the full screen closed), the
 * focus goes on (`useChoiceFocusFallback`: Zones, the Clean section, the map) instead
 * of to the page. With `focusBack` a box that comes takes the focus that one that went
 * gave away, if the user left it there.
 */
function ZoneBox({
  index,
  area,
  focusBack,
  invalid,
  right,
  style,
  attributes,
  children,
}: {
  index: number;
  area: MapEdit;
  focusBack?: { current: HTMLElement | null };
  invalid: boolean;
  /** In the right half of the map: its label grows to the left, as the map is cut at its edge. */
  right: boolean;
  style: Record<string, string>;
  attributes: Record<string, unknown>;
  children: ComponentChildren;
}) {
  const self = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const kept = focusBack?.current;
    if (kept && holdsFocus(kept)) {
      self.current!.focus({ preventScroll: true });
    }
    if (focusBack) {
      focusBack.current = null;
    }
  }, []);
  useChoiceFocusFallback(self, area, 'zone', (next) => {
    if (focusBack) {
      focusBack.current = next;
    }
  });
  return (
    <div ref={self} class={`map-zone${invalid ? ' invalid' : ''}${right ? ' at-right' : ''}`} data-zone={index} style={style} {...attributes}>
      {children}
    </div>
  );
}

/**
 * The part of the map's picture on the screen, in fractions of it, for the map
 * of this element; the whole picture where it is not known.
 */
export function visiblePart(element: Element | null): Zone {
  const view = element?.closest('.map-view')?.getBoundingClientRect();
  const picture = element?.closest('.map-view')?.querySelector('img.map')?.getBoundingClientRect();
  if (!view || !picture || view.width <= 0 || view.height <= 0 || picture.width <= 0 || picture.height <= 0) {
    return WHOLE;
  }
  const x1 = (Math.max(view.left, picture.left) - picture.left) / picture.width;
  const x2 = (Math.min(view.right, picture.right) - picture.left) / picture.width;
  const y1 = (Math.max(view.top, picture.top) - picture.top) / picture.height;
  const y2 = (Math.min(view.bottom, picture.bottom) - picture.top) / picture.height;
  return x2 > x1 && y2 > y1 ? between(x1, y1, x2, y2) : WHOLE;
}

/**
 * The button of the map that Zones adds in its lower left corner: Add zone
 * where the zones are edited on the map (disabled at five, and while the
 * settings wait), Edit zones on the phone's tab, which opens them full screen.
 * It is pressed with the part of the map on the screen (`visiblePart`). When it
 * goes while it has the focus, the focus goes on as from a zone. With `area` it
 * is Add an area, for the area added to a clean.
 */
export function ZoneTool({
  kind,
  area = 'zones',
  first = false,
  disabled,
  onPress,
  t,
}: {
  kind: 'add' | 'edit';
  area?: 'zones' | 'area';
  /** There is nothing to edit yet: Edit zones reads as what it does then. */
  first?: boolean;
  disabled: boolean;
  onPress(view: Zone): void;
  t: Translate;
}) {
  const self = useRef<HTMLButtonElement>(null);
  const adds = kind === 'add' || first;
  useChoiceFocusFallback(self, area, kind === 'add' ? 'Add zone' : 'Edit zones');
  return (
    <ActionButton
      class={`control map-tool map-tool-${kind}`}
      icon={adds ? 'addZone' : 'editZones'}
      size={20}
      label={t(area === 'area' ? 'area.add' : adds ? 'zones.add' : 'zones.edit')}
      disabled={disabled}
      pending={false}
      buttonRef={self}
      onPress={() => {
        if (!disabled) {
          onPress(visiblePart(self.current));
        }
      }}
    />
  );
}

/**
 * Adds the zone of Add zone to these (`placeZone`: in the part of the map on
 * the screen, clear of the others), if there is room for one more.
 */
export function addZone(grid: RoomGrid, frame: MapFrame, zones: readonly Zone[], view: Zone = WHOLE): Zone[] | null {
  if (zones.length >= MAX_ZONES) {
    return null;
  }
  const next = placeZone(grid, frame, zones, view);
  console.debug('roborock-dashboard-card: zones: added in the part of the map on the screen; %s drawn', zones.length + 1);
  return [...zones, next];
}

/**
 * A map drawn on over the whole window of a phone, in the one modal of the
 * card: its head, the map in all the height left, and what stands under it.
 * What it draws, and what closing it does, are the caller's. However it closed,
 * a focus with nothing to go back to goes on as from what was drawn (`area`).
 */
export function MapDialog({
  dialogRef,
  name,
  area,
  wanted,
  showing,
  onClose,
  head,
  map,
  foot,
}: {
  dialogRef: { current: HTMLDialogElement | null };
  /** What the debug lines call it. */
  name: string;
  area: 'zones' | 'area';
  wanted: boolean;
  showing: number;
  onClose(): void;
  /** The head; its `h2` has the id `<area>-dialog-title`. */
  head: ComponentChildren;
  map: ComponentChildren;
  foot: ComponentChildren;
}) {
  // Gone while it has the focus (a wider card, another map, Zones left): the focus goes on.
  useChoiceFocusFallback(dialogRef, area, 'full screen');
  return (
    <ModalDialog
      dialogRef={dialogRef}
      name={name}
      wanted={wanted}
      showing={showing}
      onClose={(_, element) => {
        onClose();
        // Closed (a button, Escape) with nothing to give the focus back to: it goes on.
        const root = element.getRootNode() as Document | ShadowRoot;
        queueMicrotask(() => focusFirstIfLost(choiceFallbacks(root, area)));
      }}
      class="zones-dialog"
      labelledBy={`${area}-dialog-title`}
    >
      {wanted && (
        <div class="zones-full">
          <div class="sheet-head zones-head">{head}</div>
          <div class="zones-map">{map}</div>
          {foot}
        </div>
      )}
    </ModalDialog>
  );
}

/**
 * The zones full screen on a phone (now-zones-fullscreen-phone): the map over
 * the whole window, in the one modal of the card, with Close (drop the changes
 * of this editing), the count and Done (keep them). The zones are a draft of
 * this opening, from those kept when it opened (`showing`); a second finger pans
 * and zooms. `map` draws the map with the overlay, hint and tools it is given.
 */
export function ZonesDialog({
  dialogRef,
  wanted,
  showing,
  zones,
  grid,
  frame,
  disabled,
  onDone,
  onClose,
  map,
  language,
  t,
}: {
  dialogRef: { current: HTMLDialogElement | null };
  wanted: boolean;
  showing: number;
  zones: readonly Zone[];
  grid: RoomGrid;
  frame: MapFrame;
  disabled: boolean;
  /** Done: the zones drawn, which the card keeps. The dialog closes after it. */
  onDone(zones: Zone[]): void;
  /** It closed, however that came. */
  onClose(): void;
  map: (layer: ComponentChildren, hint: string, tools: ComponentChildren) => ComponentChildren;
  language: string;
  t: Translate;
}) {
  const [draft, setDraft] = useState<{ showing: number; zones: Zone[] }>({ showing, zones: [...zones] });
  // Each opening starts from the zones kept.
  const current = draft.showing === showing ? draft.zones : [...zones];
  const set = (next: Zone[]) => setDraft({ showing, zones: next });
  const full = current.length >= MAX_ZONES;
  return (
    <MapDialog
      dialogRef={dialogRef}
      name="zones"
      area="zones"
      wanted={wanted}
      showing={showing}
      onClose={onClose}
      head={
        <>
          <IconButton icon="close" label={t('zones.close')} onClick={() => dialogRef.current?.close()} autofocus />
          <h2 id="zones-dialog-title">
            {current.length > 0 ? t('zones.tab_count', { count: current.length }) : t('zones.tab')}
          </h2>
          <ActionButton
            class="control control-main zones-done"
            label={t('zones.done')}
            disabled={false}
            pending={false}
            onPress={() => {
              console.debug('roborock-dashboard-card: zones: done; %s kept', current.length);
              onDone(current);
              dialogRef.current?.close();
            }}
          />
        </>
      }
      map={map(
        <ZoneLayer
          zones={current}
          grid={grid}
          frame={frame}
          editable
          disabled={disabled}
          onChange={set}
          language={language}
          t={t}
        />,
        full ? t('zones.hint_full') : t('zones.hint_touch'),
        <ZoneTool kind="add" disabled={disabled || full} onPress={(view) => set(addZone(grid, frame, current, view)!)} t={t} />,
      )}
      foot={<p class="zones-note">{t('zones.note')}</p>}
    />
  );
}
