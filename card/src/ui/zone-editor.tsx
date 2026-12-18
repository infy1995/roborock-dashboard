// The zones of a zone clean, drawn on the map of "Now" (the boards'
// now-docked-zones-*): a drag on the map draws one (at most five), a corner
// handle resizes it, a drag inside it moves it, its × removes it, and Add zone
// puts one in the middle for touch and keyboard, where the arrow keys move a
// zone and Shift with them resizes it. A zone is kept in fractions of the map's
// picture, whatever the zoom, and sent as such: the integration turns it into the
// robot's millimetres through the frame of the room grid (`map_rooms`), as this
// file does only to show its size and to tell a zone it would refuse. On a
// phone the zones stand read-only on the tab's map, and Edit zones opens the map
// full screen (`ZonesDialog`) with Done (keep) and Close (drop the changes).
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ZonesCall } from '../data/controls';
import type { RoomGrid } from '../data/map-rooms';
import type { CleaningPayload, MapFrame } from '../data/types';
import type { Translate } from '../i18n';
import { IconButton } from './blocks';
import { ActionButton } from './controls';
import { ModalDialog } from './dialog';
import { holdsFocus } from './focus';
import { STILL } from './zoom-gestures';

/** A zone: its left, top, right and bottom edges, in fractions of the picture (left < right, top < bottom). */
export type Zone = readonly [number, number, number, number];

/** The most zones one clean takes, as the integration and the Roborock app. */
export const MAX_ZONES = 5;
/** The shortest side the integration takes, in mm (control.py: MIN_ZONE_MM). */
const MIN_ZONE_MM = 500;
/** The robot's cell, in mm: a zone's edges are on its edges. */
const MM_PER_CELL = 50;
/** How far an arrow key moves or resizes a zone, in mm. */
const STEP_MM = 100;
/** The side of a zone that Add zone puts on the map, in mm. */
const NEW_ZONE_MM = 2000;
/** How far each zone that Add zone puts on the map lies from the one before, in fractions of the picture. */
const CASCADE = 0.08;

/**
 * The frame of the grid where it can place a zone: six finite numbers that do
 * not flatten the picture; null without a grid, or for one that is no frame.
 */
export function zoneFrame(grid: RoomGrid | null): MapFrame | null {
  const frame = grid?.payload.frame;
  if (!frame) {
    return null;
  }
  const { a, b, c, d, e, f } = frame;
  return [a, b, c, d, e, f].every(Number.isFinite) && a * e - b * d !== 0 ? frame : null;
}

/** A place of the picture in the robot's mm (the frame of `map_rooms`). */
const toMm = (frame: MapFrame, x: number, y: number) => [frame.a * x + frame.b * y + frame.c, frame.d * x + frame.e * y + frame.f];

/** A place in mm in whole cells, rounded half away from zero (control.py: _to_cells). */
function toCells(mm: number): number {
  const cells = mm / MM_PER_CELL;
  return Math.sign(cells) * Math.floor(Math.abs(cells) + 0.5);
}

/**
 * A zone in the robot's cells, its left, bottom, right and top edges, as the
 * integration computes it (control.py: _zone_cells): each edge rounded to whole
 * cells, the robot's y one cell above the frame's place.
 */
export function zoneCells(frame: MapFrame, zone: Zone): [number, number, number, number] {
  const [ax, ay] = toMm(frame, zone[0], zone[1]);
  const [bx, by] = toMm(frame, zone[2], zone[3]);
  const [x1, x2] = [toCells(ax), toCells(bx)].sort((p, q) => p - q);
  const [y1, y2] = [toCells(ay + MM_PER_CELL), toCells(by + MM_PER_CELL)].sort((p, q) => p - q);
  return [x1, y1, x2, y2];
}

/** The width and the height of a zone in mm, as the robot gets it. */
export function zoneSize(frame: MapFrame, zone: Zone): { width: number; height: number } {
  const [x1, y1, x2, y2] = zoneCells(frame, zone);
  return { width: (x2 - x1) * MM_PER_CELL, height: (y2 - y1) * MM_PER_CELL };
}

/** Why the integration would refuse a zone (its reasons `too_small`, `outside_map`). */
export type ZoneProblem = 'too_small' | 'outside_map';

/**
 * Why the integration would refuse this zone, or null: a side under 500 mm
 * after the rounding, or, on a map with rooms, no cell of a room in it
 * (control.py: _covers_a_room), so that Clean is disabled before it is sent.
 */
export function zoneProblem(grid: RoomGrid, frame: MapFrame, zone: Zone): ZoneProblem | null {
  const { width, height } = zoneSize(frame, zone);
  if (Math.min(width, height) < MIN_ZONE_MM) {
    return 'too_small';
  }
  if (grid.payload.labels.length === 0) {
    return null;
  }
  // The picture in cells: its left and top edges; the grid's rows go down from the top.
  const [left, , , top] = zoneCells(frame, [0, 0, 1, 1]);
  const [x1, y1, x2, y2] = zoneCells(frame, zone);
  const { width: across, height: down } = grid.payload;
  for (let row = Math.max(0, top - y2); row < Math.min(down, top - y1); row += 1) {
    for (let column = Math.max(0, x1 - left); column < Math.min(across, x2 - left); column += 1) {
      if (grid.cells[row * across + column] !== 0) {
        return null;
      }
    }
  }
  return 'outside_map';
}

/** A fraction to six decimals, as a place of the picture is sent. */
const rounded = (fraction: number) => Math.round(fraction * 1e6) / 1e6;

/**
 * The control that cleans these zones of this grid: the map's flag, the grid's
 * version, the zones in fractions of the picture and the robot's live passes,
 * else one; one in vac then mop.
 */
export function zonesCall(grid: RoomGrid, zones: readonly Zone[], cleaning: CleaningPayload | null | undefined): ZonesCall {
  const passes = cleaning?.settings.find((row) => row.key === 'passes')?.current ?? null;
  const repeat = cleaning && cleaning.mode !== 'vac_then_mop' && passes !== null ? passes : 1;
  return {
    action: 'zones',
    map: grid.payload.map,
    map_rooms_version: grid.payload.version,
    zones: zones.map((zone) => zone.map(rounded) as [number, number, number, number]),
    repeat,
  };
}

/** The first problem of the zones, if one has any. */
export function zonesProblem(grid: RoomGrid, frame: MapFrame, zones: readonly Zone[]): ZoneProblem | null {
  for (const zone of zones) {
    const problem = zoneProblem(grid, frame, zone);
    if (problem) {
      return problem;
    }
  }
  return null;
}

/** The text of Clean in Zones: what to do first, why it cannot, or what it cleans. */
export function zonesLabel(zones: readonly Zone[], problem: ZoneProblem | null, t: Translate): string {
  if (zones.length === 0) {
    return t('zones.draw');
  }
  if (problem) {
    return t(problem === 'too_small' ? 'zones.label_too_small' : 'zones.label_outside');
  }
  return zones.length === 1 ? t('zones.clean_one') : t('zones.clean_count', { count: zones.length });
}

/** The size of a zone in metres, to one decimal in the card's language: "3.6 × 1.8 m". */
export function sizeText(frame: MapFrame, zone: Zone, language: string, t: Translate): string {
  const { width, height } = zoneSize(frame, zone);
  const format = new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return t('zones.size', { width: format.format(width / 1000), height: format.format(height / 1000) });
}

/** How many mm one whole fraction of the picture is, across and down. */
function mmPer(frame: MapFrame): { x: number; y: number } {
  return { x: Math.hypot(frame.a, frame.d), y: Math.hypot(frame.b, frame.e) };
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/** The zone between two corners, on the picture. */
export function between(x1: number, y1: number, x2: number, y2: number): Zone {
  const [left, right] = [clampUnit(x1), clampUnit(x2)].sort((p, q) => p - q);
  const [top, bottom] = [clampUnit(y1), clampUnit(y2)].sort((p, q) => p - q);
  return [left, top, right, bottom];
}

/** A zone moved by a distance, kept whole on the picture. */
export function moved(zone: Zone, dx: number, dy: number): Zone {
  const [x1, y1, x2, y2] = zone;
  const x = Math.min(1 - x2, Math.max(-x1, dx));
  const y = Math.min(1 - y2, Math.max(-y1, dy));
  return [x1 + x, y1 + y, x2 + x, y2 + y];
}

/**
 * The zone Add zone puts on the map: 2 m square (or as much of the picture as
 * there is), in the middle, each one more a little lower right than the one
 * before, so that it does not hide it.
 */
export function newZone(frame: MapFrame, count: number): Zone {
  const per = mmPer(frame);
  const half = { x: Math.min(0.5, NEW_ZONE_MM / per.x) / 2, y: Math.min(0.5, NEW_ZONE_MM / per.y) / 2 };
  const middle = 0.5 + CASCADE * count;
  return moved([0.5 - half.x, 0.5 - half.y, 0.5 + half.x, 0.5 + half.y], middle - 0.5, middle - 0.5);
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
 */
export function ZoneLayer({
  zones,
  grid,
  frame,
  editable,
  disabled = false,
  onChange,
  language,
  t,
}: {
  zones: readonly Zone[];
  grid: RoomGrid;
  frame: MapFrame;
  editable: boolean;
  disabled?: boolean;
  /** The zones after a change, and what changed them, for the log. */
  onChange?: (zones: Zone[], why: string) => void;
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

  /** A place of the screen on the picture, in fractions of it (zoom included), kept on it. */
  const onPicture = (x: number, y: number) => {
    const image = layer.current?.closest('.map-zoom')?.querySelector('img.map');
    const box = image?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) {
      return null;
    }
    return { x: clampUnit((x - box.left) / box.width), y: clampUnit((y - box.top) / box.height) };
  };
  const change = (next: Zone[], why: string) => {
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
    if (kind === 'draw' && now.zones.length >= MAX_ZONES) {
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
    const next = [...press.origin];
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
          ? t(problem === 'too_small' ? 'zones.size_too_small' : 'zones.size_outside', { size })
          : size;
        const [x1, y1, x2, y2] = zone;
        const style = {
          '--x1': String(x1),
          '--y1': String(y1),
          '--x2': String(x2),
          '--y2': String(y2),
        };
        return (
          <div
            key={index}
            class={`map-zone${problem ? ' invalid' : ''}`}
            data-zone={index}
            style={style}
            {...(editable
              ? {
                  tabIndex: 0,
                  role: 'group',
                  'aria-label': t('zones.zone', { number: index + 1, size: said }),
                  'aria-description': t('zones.keys'),
                  onKeyDown: (event: KeyboardEvent) => onKeyDown(event, index),
                }
              : { 'aria-hidden': 'true' })}
          >
            <span class="zone-label">
              <span class="zone-number">{index + 1}</span>
              <span class="zone-size">{said}</span>
            </span>
            {editable &&
              CORNERS.map((corner) => <span key={corner} class="zone-handle" data-corner={corner} aria-hidden="true" />)}
            {editable && (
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
          </div>
        );
      })}
    </div>
  );
}

/**
 * The button of the map that Zones adds in its lower left corner: Add zone
 * where the zones are edited on the map (disabled at five, and while the
 * settings wait), Edit zones on the phone's tab, which opens them full screen.
 */
export function ZoneTool({
  kind,
  disabled,
  onPress,
  t,
}: {
  kind: 'add' | 'edit';
  disabled: boolean;
  onPress(): void;
  t: Translate;
}) {
  return (
    <ActionButton
      class={`control map-tool map-tool-${kind}`}
      icon={kind === 'add' ? 'addZone' : 'editZones'}
      size={20}
      label={t(kind === 'add' ? 'zones.add' : 'zones.edit')}
      disabled={disabled}
      pending={false}
      onPress={() => {
        if (!disabled) {
          onPress();
        }
      }}
    />
  );
}

/** Adds the zone of Add zone to these, if there is room for one more. */
export function addZone(frame: MapFrame, zones: readonly Zone[]): Zone[] | null {
  return zones.length < MAX_ZONES ? [...zones, newZone(frame, zones.length)] : null;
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
    <ModalDialog
      dialogRef={dialogRef}
      name="zones"
      wanted={wanted}
      showing={showing}
      onClose={onClose}
      class="zones-dialog"
      labelledBy="zones-dialog-title"
    >
      {wanted && (
        <div class="zones-full">
          <div class="zones-head">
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
          </div>
          <div class="zones-map">
            {map(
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
              <ZoneTool kind="add" disabled={disabled || full} onPress={() => set(addZone(frame, current)!)} t={t} />,
            )}
          </div>
          <p class="zones-note">{t('zones.note')}</p>
        </div>
      )}
    </ModalDialog>
  );
}
