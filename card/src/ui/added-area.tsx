// The area added to a clean that runs, as the user draws it (the boards'
// now-add-area-*): one rectangle in the zone layer of the map
// (ui/zone-editor.tsx, `single`), kept by data/added-area.ts. On a wide or
// medium card it is drawn on the map in its place, and its note and two pills
// take the place of the actions in "This clean"; on a phone the map opens over
// the whole window, with them under it.
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PanelControls } from '../card/panels';
import type { RoomGrid } from '../data/map-rooms';
import type { LivePayload, MapFrame } from '../data/types';
import { cleanTarget } from '../format/labels';
import type { Translate } from '../i18n';
import { ActionButton, ActionPills } from './controls';
import type { ShapeMemory } from './map-picture';
import type { MapShape } from './map-shape';
import { Section } from './section';
import { WarningList } from './warnings';
import { addZone, MapDialog, ZoneLayer, ZoneTool } from './zone-editor';

/**
 * Whether the loaded picture is of the size of this grid: core draws each cell
 * as a square of a whole number of pixels, with no border, trim or rotation
 * (python-roborock's map parser; core's scale is 4).
 */
export function pictureFits(shape: MapShape | undefined, grid: RoomGrid): boolean {
  if (!shape) {
    return false;
  }
  const { width, height } = grid.payload;
  const pixels = shape.width / width;
  return pixels >= 1 && Number.isInteger(pixels) && shape.height === height * pixels;
}

/**
 * Whether the picture on the page is of this grid: an area placed by the grid of
 * one cut of the map on the picture of another would stand in another place of
 * the home. `url` is the picture there is now (null for none), which carries the
 * time of core's image entity, so another picture has another URL. While that one
 * loads, the picture before it is on the page: it counts for the grid it was
 * first seen with, and for no newer one. A loaded picture with the URL of now is
 * taken for the grid of now, also a new grid, as core may keep its URL.
 */
export function usePictureOfGrid(memory: ShapeMemory, url: string | null, grid: RoomGrid | null): boolean {
  const key = grid && `${grid.payload.map} ${grid.payload.version}`;
  const fits = url !== null && memory.url !== undefined && grid !== null && pictureFits(memory.current, grid);
  const current = memory.url === url;
  useLayoutEffect(() => {
    if (fits && current && key) {
      memory.grid ??= key;
    }
  });
  return fits && (current || memory.grid === key);
}

/** What the drawing of an area shows, on the map and beside it. */
export interface AreaView {
  /** The zone layer; null while there is no grid that fits the picture. */
  layer: ComponentChildren;
  /** Add an area, for touch and the keyboard, while nothing is drawn. */
  tool: ComponentChildren;
  hint: string | undefined;
  /** What the area does, and that it replaces the one under way. */
  notes: readonly string[];
  /** Clean this area, or why it cannot. */
  clean: { label: string; disabled: boolean; pending: boolean; press(): void };
}

/**
 * The drawing of an area, while there is one (null without). `seen`: the map's
 * picture on the page is of the grid (`usePictureOfGrid`). Nothing is drawn or taken, and Clean
 * this area waits, while it is not; the latter also while the vacuum cannot take
 * an area (paused, on its way to the dock) and during a drag, whose rectangle is
 * not the one that would be sent.
 */
export function useAreaView(
  controls: PanelControls | null | undefined,
  seen: boolean,
  live: LivePayload,
  language: string,
  t: Translate,
): AreaView | null {
  const [dragging, setDragging] = useState(false);
  const focusBack = useRef<HTMLElement | null>(null);
  if (!controls?.area.drawing) {
    return null;
  }
  const { area, rooms } = controls;
  const pending = controls.pending.has('add_area');
  const on: { grid: RoomGrid; frame: MapFrame } | null =
    area.ready && seen && rooms.grid && rooms.frame ? { grid: rooms.grid, frame: rooms.frame } : null;
  const offered = controls.cleanActions.find((one) => one.kind === 'add_area');
  const disabled = !on || !area.zone || area.problem !== null || dragging || !offered || offered.disabled;
  return {
    layer: on && (
      <ZoneLayer
        zones={area.zone ? [area.zone] : []}
        grid={on.grid}
        frame={on.frame}
        editable
        disabled={pending}
        single
        onChange={(next) => area.set(next[0] ?? null)}
        onDragging={setDragging}
        focusBack={focusBack}
        language={language}
        t={t}
      />
    ),
    tool: on && !area.zone && !dragging && (
      <ZoneTool
        kind="add"
        area="area"
        disabled={pending}
        onPress={(view) => area.set(addZone(on.grid, on.frame, [], view)![0])}
        t={t}
      />
    ),
    hint: on && !area.zone && !dragging ? t('area.hint') : undefined,
    notes: [t('area.note'), ...(cleanTarget(live, t).kind === 'added' ? [t('area.replaces')] : [])],
    clean: {
      label: t(
        on && area.problem ? (area.problem === 'too_small' ? 'area.label_too_small' : 'area.label_outside') : 'area.clean',
      ),
      disabled,
      pending,
      press: () => {
        if (!disabled) {
          area.send();
        }
      },
    },
  };
}

const Notes = ({ notes }: { notes: readonly string[] }) => notes.map((note) => <p key={note} class="control-note">{note}</p>);

/** In "This clean", in the place of its actions: the notes, Clean this area in the primary tint, and Cancel. */
export function AreaPills({ view, onCancel, t }: { view: AreaView; onCancel(): void; t: Translate }) {
  const { label, disabled, pending, press } = view.clean;
  return (
    <>
      <Notes notes={view.notes} />
      <ActionPills
        of="area"
        pills={[
          { key: 'area_clean', icon: 'start', label, stop: !disabled || pending, halts: false, disabled, pending, onPress: press },
          { key: 'area_cancel', icon: 'close', label: t('order.cancel'), halts: false, disabled: false, pending: false, onPress: onCancel },
        ]}
      />
    </>
  );
}

/**
 * The drawing over the whole window of a phone, there as long as the drawing is,
 * also without a grid. Cancel and Escape drop the area; a card that widened does
 * not (the dialog goes unheard). `map` draws the map with what it is given.
 * What the controls say stands here too: the warnings of the tab are under it.
 */
export function AreaDialog({
  view,
  notices,
  onCancel,
  map,
  t,
}: {
  view: AreaView;
  notices: readonly string[];
  onCancel(): void;
  map: (view: AreaView) => ComponentChildren;
  t: Translate;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <MapDialog
      dialogRef={dialog}
      name="added area"
      area="area"
      wanted
      showing={1}
      onClose={onCancel}
      head={<h2 id="area-dialog-title">{t('area.add')}</h2>}
      map={map(view)}
      foot={
        <div class="area-foot">
          {notices.length > 0 && (
            <Section class="sheet-notice" warning role="group" aria-label={t('tiles.warnings')}>
              <WarningList warnings={[]} notices={notices} t={t} />
            </Section>
          )}
          <Notes notes={view.notes} />
          <ActionButton
            class="control control-main action-area_clean"
            icon="start"
            label={view.clean.label}
            disabled={view.clean.disabled}
            pending={view.clean.pending}
            onPress={view.clean.press}
          />
          <ActionButton
            class="control control-secondary"
            icon="close"
            label={t('order.cancel')}
            disabled={false}
            pending={false}
            autofocus
            onPress={onCancel}
          />
        </div>
      }
    />
  );
}
