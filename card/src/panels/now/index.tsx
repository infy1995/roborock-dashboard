// "Now": the clean in progress while the vacuum cleans, otherwise the last one, on
// the three zones of the card (ui/panel-layout.tsx). List holds the warnings,
// "This clean", the station with the row Maintenance and "Before that" below three columns;
// Stage the map; Details the timeline, or the next and the last clean, and "Before
// that" in three columns.
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { standsStill } from '../../data/clean-actions';
import { isDrivenByHand, isPatrol } from '../../data/facts';
import type { MapObstacles, RecordSummary } from '../../data/types';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { AreaDialog, AreaPills, useAreaView, usePictureOfGrid } from '../../ui/added-area';
import { ControlsSection } from '../../ui/controls';
import { Routines } from '../../ui/routines';
import { MapLayers, type MapLayer } from '../../ui/map-layers';
import { DirtyLegend, dirtySaid, legendRows } from '../../ui/dirty-places';
import { type DrawnLimits, hasLimits, LimitsLegend, limitsSaid } from '../../ui/map-limits';
import { MapPicture, type ShapeMemory } from '../../ui/map-picture';
import { MapNote, NoMapLine } from '../../ui/no-map-line';
import { ErrorNotice, Notice } from '../../ui/notice';
import { DETAILS_FLOOR as FLOOR, fitMap, PanelLayout, px, sceneLine } from '../../ui/panel-layout';
import { ringRoom, type RoomGrid } from '../../data/map-rooms';
import { ageStep, longUncleaned, roomAges } from '../../format/room-age';
import { numbers, toggled } from '../../data/order';
import { OrderSection } from '../../ui/order-section';
import { RoomLayer, RoomTint, tapRoom, TaskRoomLayer, type RoomChoice } from '../../ui/room-choice';
import { MAX_ZONES } from '../../data/zones';
import { addZone, ZoneLayer, ZonesDialog, ZoneTool } from '../../ui/zone-editor';
import type { ZoomMemory } from '../../ui/zoom-store';
import type { Area, OverlayPlace } from '../../ui/map-picture';
import { clearAreas, drawnPicture, mapOnPage, ringOf, robotMin, UnderNames, useObstaclesOn } from '../../ui/drawn-map';
import { hasFloors, type FloorLook, type PlanLayers, type ShownAge } from '../../ui/map-drawing';
import { MapDock, MapRobot } from '../../ui/map-moving';
import { NEAR } from '../../map/places';
import { pinWidth, shownPins } from '../../ui/obstacles';
import { sayOnChange } from '../../ui/said';
import { forClean, type StickMemory, useStickToEnd } from '../../ui/stick';
import { type ObstacleViewParts, useObstacleView } from '../../ui/use-obstacle-view';
import { useVisible } from '../../ui/visible';
import { CleanSteps, stepsKey } from './current-clean';
import { LastClean } from './last-clean';
import { NextClean, nextShown } from './next-clean';
import { earlierCleans, PreviousCleans } from './recent';
import { maintenance, MaintenanceRow, mapNote, offPeakText, Station, ThisClean, Warnings } from './tiles';
import { WhenCleaned } from './when-cleaned';

/** No room has a ring, and no pin is there: the same each time. */
const NO_RING: ReadonlySet<number> = new Set();
const NO_PINS: readonly { x: number; y: number }[] = [];

/**
 * Tells the stylesheet, from the sizes of the boxes, what it cannot know itself,
 * in a fixed view only (elsewhere the page scrolls and it takes it all away):
 * - on List, the room the warnings take at its top (`--warnings-room`), which
 *   what the keyboard reaches in it gets as its `scroll-margin-top`, so that it
 *   is not hidden under them; and `crowded` where the warnings leave it less than
 *   its floor: then they scroll with it;
 * - on `.zones` of the medium zones, `--map-floor` where the map gives way below
 *   16rem so that Details keeps a usable height (`fitMap` of ui/panel-layout);
 * - on Details, `cramped` where its block (the timeline or the last clean) does
 *   not get the floor of its steps, or without steps its own height: on the medium zones below the map's floor (or the line "No map"), in
 *   three columns above "Before that", and under the next clean where it is there. Then the zone scrolls as a whole and the
 *   block does not; otherwise `.zones` gets the least height of that block, with the
 *   next clean above it, as `--details-floor`, so that the map gives way to it first.
 * None of what it measures depends on what it sets: the height of the zones (the
 * panel's), of List and of the warnings, the head of the block above its steps
 * and its padding below them, the next clean, "Before that" and the root font. Returns whether
 * Details is cramped, for the log, in a fixed view only.
 */
export function arrange(zones: HTMLElement): string | undefined {
  const list = zones.querySelector<HTMLElement>(':scope > .zone-list');
  const details = zones.querySelector<HTMLElement>(':scope > .zone-details');
  const fixed = zones.closest('.fixed') !== null;
  const floor = FLOOR * px(getComputedStyle(document.documentElement).fontSize);
  const warnings = list?.querySelector<HTMLElement>(':scope > .now-warnings') ?? null;
  const listGap = list ? px(getComputedStyle(list).rowGap) : 0;
  const crowded = fixed && !!list && !!warnings && list.clientHeight - warnings.offsetHeight - listGap < floor;
  list?.classList.toggle('crowded', crowded);
  if (fixed && list && warnings && !crowded) {
    list.style.setProperty('--warnings-room', `${warnings.offsetHeight + listGap}px`);
  } else {
    list?.style.removeProperty('--warnings-room');
  }
  const block = fixed && details ? blockFloor(details, floor) : null;
  /** What a section beside the block takes of Details, with the gap to it. */
  const taken = (name: string) => {
    const section = details?.querySelector<HTMLElement>(`:scope > ${name}`);
    return section ? section.offsetHeight + px(getComputedStyle(details!).rowGap) : 0;
  };
  const least = block === null ? null : taken('.next-clean') + block;
  const full = zones.closest('.full') !== null;
  const none = sceneLine(zones);
  const gap = px(getComputedStyle(zones).rowGap);
  // On the medium zones the map stands above Details: 16rem, or less where
  // that would leave Details too little (see `fitMap`); or the line "No map".
  const map = fitMap(zones);
  let cramped = false;
  if (least !== null && details) {
    if (full) {
      cramped = zones.clientHeight < least + taken('.previous-cleans');
    } else {
      cramped = zones.clientHeight < (none ? none.offsetHeight : map!) + gap + least;
    }
  }
  details?.classList.toggle('cramped', cramped);
  if (least !== null && !cramped) {
    zones.style.setProperty('--details-floor', `${Math.ceil(least)}px`);
  } else {
    zones.style.removeProperty('--details-floor');
  }
  return fixed ? (cramped ? 'cramped' : 'not cramped') : undefined;
}

/**
 * The least height of the block of Details that scrolls on its own: its head
 * above the steps, their floor and its padding below; without steps, where
 * nothing in it scrolls, the height of what it holds. Null without the block.
 * Measured from the top of its content, so that a scroll of it changes nothing.
 */
function blockFloor(details: HTMLElement, floor: number): number | null {
  const block = details.querySelector<HTMLElement>(':scope > .steps, :scope > .last-clean');
  const steps = block?.querySelector<HTMLElement>(':scope > .steps-list, :scope > .last-steps');
  if (!block) {
    return null;
  }
  const { top } = block.getBoundingClientRect();
  const below = px(getComputedStyle(block).paddingBottom);
  if (!steps) {
    // Not the mark of the wait for the steps, which takes no room.
    const last = [...block.children].filter((child) => !child.classList.contains('steps-wait')).at(-1)!;
    return last.getBoundingClientRect().bottom - top + below;
  }
  // The head stays in place (only the list scrolls), so no scroll is added.
  return steps.getBoundingClientRect().top - top + floor + below;
}

/** Where "Before that" is: in Details in three columns, else at the end of List. */
type Place = 'details' | 'list';

export function NowPanel(props: PanelProps) {
  const { data, t } = props;
  const { live } = data;
  // None lies on the map that is kept through a patrol.
  const drawnOn = live.status === 'ready' && !isPatrol(live.data) && !data.mapDrawing.model?.drawing.payload.held ? data.mapDrawing.model : null;
  const obstacles = useObstaclesOn(drawnOn, live.status === 'ready' ? live.data.obstacles : undefined);
  // Above the switch between a clean and the last one, so that a clean that
  // starts or ends keeps the view open, and a pin with the focus outlives its map.
  const { view, overlay, onHidden } = useObstacleView({
    obstacles,
    off: !data.mapView.obstacles && live.status === 'ready' && !isPatrol(live.data),
    data,
    preview: !!props.preview,
    t,
    language: props.language,
  });
  // Where the user left the steps, whichever box scrolled them: the height of
  // the window decides whether the timeline or Details scrolls. Above the
  // switch and the zones, which go while the live data loads or fails.
  const [atEnd] = useState<StickMemory>(() => ({ current: true }));
  const follow = useMemo(
    () => (live.status === 'ready' && live.data.active ? stepsKey(props.fixed, live.data) : ''),
    [live, props.fixed],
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
  const cleaning = live.data.active;
  // Another clean than the one the user scrolled starts at its newest step,
  // also one that began while the zones were not there. Before the steps
  // follow, which they do as they come.
  if (cleaning) {
    forClean(atEnd, live.data.begin);
  }
  return (
    <>
      <NowZones {...props} live={live.data} obstacles={obstacles} atEnd={atEnd} follow={follow} overlay={overlay} onHidden={onHidden} />
      {view}
    </>
  );
}

/** The cleans of "Before that": none while the history loads, failed or is empty. */
function earlierOf(props: PanelProps, running: number | null | undefined): RecordSummary[] {
  const { history } = props.data;
  return history.status === 'ready' ? earlierCleans(history.data.records, running) : [];
}

function NowZones(
  props: PanelProps & {
    live: Extract<PanelProps['data']['live'], { status: 'ready' }>['data'];
    /** Those that the pins stand for, at their places on the map that is shown. */
    obstacles: MapObstacles | null | undefined;
    atEnd: StickMemory;
    follow: string;
    overlay: ObstacleViewParts['overlay'];
    onHidden: () => void;
  },
) {
  const { data, t, live, obstacles, atEnd, follow, overlay, onHidden, language } = props;
  const cleaning = live.active;
  // Details scrolls as a whole where its block does not fit (cramped): the
  // steps are followed there too, with the same memory, to their own end, not
  // to "Before that" below them in three columns, which the user scrolls to.
  const details = useRef<HTMLDivElement>(null);
  useStickToEnd(details, follow, cleaning, atEnd, () => details.current!.querySelector(':scope > .steps'));
  // A picture that fails is added to `failedPictures`, and one that loads gives
  // `mapShape`; "Now" draws again to say so.
  const [, setPictures] = useState(0);
  const redraw = () => setPictures((count) => count + 1);
  // Also while no next clean is shown: only a request has the schedules read. Not on a
  // vacuum without a list of them.
  const zones = useRef<HTMLDivElement>(null);
  const visible = useVisible(zones);
  data.useSchedules(visible && live.schedules ? 'now' : null);
  const earlier = earlierOf(props, cleaning ? live.begin : undefined);
  const place: Place = props.full && props.form === 'wide' ? 'details' : 'list';
  const earlierRef = useRef<HTMLElement>(null);
  useEarlierFocus(earlierRef, place, details);
  const before = (where: Place) =>
    earlier.length > 0 && place === where ? (
      <PreviousCleans
        key={where}
        records={earlier}
        nav={props.nav}
        t={t}
        language={language}
        sectionRef={earlierRef}
      />
    ) : null;

  // While a room clean is open (also paused, or back on the dock mid-clean), its
  // rooms stand out on the map, read-only, on the grid of the same map (the
  // integration gives them only for it), and no choice is drawn over them. From a
  // tap on Clean in Rooms until the robot's own come, the rooms sent stand so.
  const controls = data.controls;
  const { model, picture, noMap, entity } = mapOnPage(data, live);
  // Nothing may be placed on the map of a patrol.
  const layered = !isPatrol(live) && !model?.drawing.payload.held;
  const on = layered ? model : null;
  const phone = props.form === 'narrow' || props.form === 'split';
  // On a phone the area is drawn full screen, on a picture that loads by itself: each
  // opening has a memory of its own, with the size of the tab's until then.
  const areaFull = phone && controls?.area.drawing === true;
  const areaShape = useMemo<ShapeMemory>(
    () => (areaFull ? { current: data.mapShape.current, entity: data.mapShape.entity, whole: data.mapShape.whole } : data.mapShape),
    [areaFull, data.mapShape],
  );
  // The area being drawn to add to the clean, only on a drawing or a picture of the grid it is
  // placed by; then nothing else is chosen on the map.
  const pictureOfGrid = usePictureOfGrid(areaShape, noMap || picture === null || picture === 'held' ? null : picture.url, controls?.rooms.grid ?? null);
  const area = useAreaView(
    controls,
    model ? model.drawing.grid !== null && model.drawing.grid === controls?.rooms.grid : pictureOfGrid,
    live,
    language,
    t,
  );
  const areaHere = phone ? null : area;
  const robotRooms = live.task_rooms ?? [];
  const taskRooms = robotRooms.length > 0 ? robotRooms : (controls?.starting ?? []);
  // The rooms of the map to read: of a drawing also while those of a newer one are on their way.
  const readGrid = controls?.rooms.grid ?? on?.drawing.grid ?? null;
  const taskGrid = taskRooms.length > 0 ? readGrid : null;
  // While the cleaning order is edited, the map holds its numbers and takes its
  // taps, whatever is chosen in What to clean.
  const draft = (taskRooms.length === 0 && controls?.order.draft) || null;
  const ordered: RoomChoice | null =
    draft && controls
      ? { ...controls.rooms, chosen: draft, toggle: (id) => controls.order.set(toggled(draft, id)) }
      : null;
  const saving = controls?.savingOrder === true;
  // Nor while a page of Room settings stands in the place of Clean: it chooses nothing.
  const paged = !phone && !!(controls?.suggestion ?? controls?.reset);
  // Where the rooms can be chosen, by hand or by the button of When cleaned.
  const choosable =
    !draft && !area && !paged && taskRooms.length === 0 && controls && controls.buttons.main?.kind === 'clean' ? controls : null;
  // Else in Rooms, while Clean is offered, the rooms stand on the map and a tap chooses one.
  const choosing = choosable?.rooms.area === 'rooms' ? choosable : null;
  // The room that the robot is in: by its place on a drawing, also in a clean of the whole home,
  // but not away from the clean nor in one of zones; on a picture by core's word for it.
  const inClean = on && cleaning && !data.away && !on.drawing.payload.task_zones?.length ? on : null;
  const ring = on ? (inClean && ringOf(inClean, taskRooms)) : taskGrid ? ringRoom(taskRooms, live.rooms, data.facts.currentRoom) : null;
  const ringSaid = ring?.room != null ? 'the room the robot is in' : `none (${ring ? (ring as { why: string }).why : 'not in the clean'})`;
  const taskSaid = !taskGrid
    ? `none${ring?.room != null ? ', ring: the room the robot is in' : ''}`
    : `${taskRooms.length}${robotRooms.length > 0 ? '' : ' sent'}, ring: ${ringSaid}`;
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: the rooms of the clean on the map: %s', taskSaid);
  }, [taskSaid, data.photoChanges]);
  // Or in Zones, while Clean is offered, on a grid with a frame: the zones stand on
  // the map, editable there on wide and medium cards; on a phone read-only, and
  // Edit zones opens the map full screen to draw them.
  const zoning =
    !draft &&
    !area &&
    taskRooms.length === 0 &&
    controls &&
    controls.buttons.main?.kind === 'clean' &&
    controls.rooms.area === 'zones' &&
    controls.rooms.grid &&
    controls.rooms.frame
      ? { controls, grid: controls.rooms.grid, frame: controls.rooms.frame, zones: controls.rooms.zones }
      : null;
  const zonesDialog = useRef<HTMLDialogElement>(null);
  // The grid the full screen was opened on, and which opening it is.
  const [editing, setEditing] = useState<{ grid: RoomGrid; showing: number } | null>(null);
  const openings = useRef(0);
  const [dialogZoom] = useState<ZoomMemory>(() => ({ places: new Map(), volatile: true }));
  // A full screen of another map (or none), a wide card, or Zones gone: it closes, its draft dropped.
  const editingWanted = !!editing && !!zoning && phone && zoning.grid === editing.grid;
  useEffect(() => {
    if (editing && !editingWanted) {
      console.debug('roborock-dashboard-card: zones: the full screen closed; the map, the card or the choice changed');
      setEditing(null);
    }
  }, [editing, editingWanted]);
  // The layers of the map, which the user turns on and off by its button; none on patrol.
  const { mapView } = data;
  const layerGrid = layered && !noMap && controls ? readGrid : null;
  const cleanedOn = mapView.cleaned && layerGrid !== null;
  const figures = data.useStatistics(cleanedOn && visible);
  const known = cleanedOn && figures.status === 'ready' && figures.data.readable ? figures.data : null;
  const ages = useMemo(() => known && roomAges(known, layerGrid!), [known, layerGrid]);
  const today = known?.today;
  const long = ages ? longUncleaned(ages) : [];
  // Not either while a clean that core does not show yet is on, though Clean is offered then.
  const selects = choosable !== null && long.length > 0 && !cleaning && !choosable.choiceDisabled;
  const agesSaid = !cleanedOn
    ? 'off'
    : ages
      ? `${[...ages.values()].filter((age) => age !== null).length} of ${ages.size} rooms known, ${long.length} of 7 days or more`
      : figures.status === 'ready'
        ? 'the figures cannot be read'
        : `the figures: ${figures.status}`;
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: when cleaned on the map: %s', agesSaid);
  }, [agesSaid, data.photoChanges]);
  // The no-go zones and the walls need only the map; without any their switch is not there.
  const told: DrawnLimits | null | undefined = on ? on.limits : live.map_limits;
  const found = layered && !noMap && hasLimits(told) ? told : null;
  const limits = mapView.limits ? found : null;
  const limitsNow = layered ? limitsSaid(told) : 'none on patrol';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: no-go zones and walls of the map: %s', limitsNow);
  }, [limitsNow, data.photoChanges]);
  const dirtyNow = layered ? dirtySaid(on) : 'none on patrol';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: dirty places of the map: %s', dirtyNow);
  }, [dirtyNow, data.photoChanges]);
  // In Rooms and in the editor of the order the names are the buttons: they stay.
  const names = mapView.names || !!choosing || !!ordered;
  // Then every tap is for a room: a pin would take it, and stand on the names.
  const pinless = choosing?.rooms.grid ? 'the rooms are being chosen' : ordered?.grid ? 'the order is being edited' : null;
  // What only a drawing has, each with a switch only where this one has some of it.
  const plan: PlanLayers = { furniture: mapView.furniture, floors: mapView.floors, dirty: mapView.dirty };
  const planLayers = [
    { key: 'furniture', label: t('map.layer_furniture'), on: plan.furniture, set: mapView.setFurniture, there: !!on && on.pieces.length > 0 },
    { key: 'floors', label: t('map.layer_floors'), on: plan.floors, set: mapView.setFloors, there: !!on && hasFloors(on) },
    { key: 'dirty', label: t('map.layer_dirty'), on: plan.dirty, set: mapView.setDirty, there: !!on && on.dirty.length > 0 },
  ].filter(({ there }) => there);
  const layers: MapLayer[] = [
    { key: 'names', label: t('map.layer_names'), on: mapView.names, set: mapView.setNames },
    { key: 'obstacles', label: t('map.layer_obstacles'), on: mapView.obstacles, set: mapView.setObstacles },
    ...planLayers,
    { key: 'cleaned', label: t('map.layer_cleaned'), on: mapView.cleaned, extra: true, set: mapView.setCleaned },
    { key: 'limits', label: t('map.layer_limits'), on: mapView.limits, extra: true, set: mapView.setLimits },
  ].filter(({ key }) => (key === 'limits' ? found : key === 'obstacles' ? pinless === null : key === 'names' || key === 'cleaned' ? layerGrid : true));
  const hidden = [
    ...(layerGrid && !names ? [t('map.layer_names')] : []),
    ...(mapView.obstacles || pinless !== null ? [] : [t('map.layer_obstacles')]),
    ...planLayers.filter((layer) => !layer.on).map(({ label }) => label),
  ];
  // Otherwise, with the rooms of the map known, their names stand on it, read only
  // (also while the zones are drawn).
  const named = !choosing?.rooms.grid && !ordered?.grid && layerGrid ? { ...controls!.rooms, grid: layerGrid } : null;
  // What a drawing says of the rooms besides their names; over a picture layers do.
  const chosen = choosing?.rooms.grid && choosing.rooms.chosen.length > 0 ? new Set(choosing.rooms.chosen) : null;
  const shown = ages ? null : (chosen ?? (taskGrid ? new Set(taskRooms) : null));
  const aged = ages && new Map([...ages].map(([room, age]): [number, ShownAge] => [room, age ? ageStep(age.days) : 'none']));
  // The way of the robot is of the last clean until the next one: shown while one is on, or a drive to a place.
  const route = !!on && !ages && (cleaning || !!on.drawing.payload.target);
  const floor = (look: Pick<FloorLook, 'shown' | 'ring'>) => drawnPicture(data.mapDrawing, { aged: null, route, layers: plan, ...look }, t);
  /** What stands and lies in the rooms: nothing under the days of When cleaned, whose colours mean them. */
  const underAges: PlanLayers = ages ? { furniture: false, floors: false, dirty: false } : plan;
  // The legend is gone already while the days load, so that nothing below moves as they come.
  const dirtyRows = layered
    ? legendRows(data.legendMemory, {
        vacuum: data.entityId,
        map: model?.drawing.payload.map ?? live.map_drawing?.map,
        clean: cleaning ? (live.begin ?? 0) : null,
        spots: on ? on.dirty : data.mapDrawing.fallback ? null : 'waiting',
      })
    : [];
  const hasLegend = underAges.dirty && !(cleanedOn && figures.status === 'loading');
  const drawnNames = (place: OverlayPlace, pin: number, grey: ReadonlySet<number> | null, icons: PlanLayers) =>
    on && { model: on, shown: grey, route, clear: clearAreas(on, place, pin, { ...icons, zones: !!limits, least: robotMin(phone), still: standsStill(live) }) };
  const robot = on && <MapRobot drawing={on.drawing} cleaning={cleaning} min={robotMin(phone)} />;
  const zoneLayer = (editable: boolean) =>
    zoning && (
      <ZoneLayer
        zones={zoning.zones}
        grid={zoning.grid}
        frame={zoning.frame}
        editable={editable}
        disabled={zoning.controls.choiceDisabled}
        onChange={(next) => zoning.controls.rooms.setZones(next)}
        language={language}
        t={t}
      />
    );
  // Always the same shape (the rooms, the names, the pins), so that the pins are
  // not drawn anew when the grid comes or goes.
  const roomsOverlay = (place: OverlayPlace) => {
    // What is drawn of the obstacles (not the raw items), which the names keep clear of.
    const drawn = pinless === null && (mapView.obstacles || !layered);
    const { pins, width: pin } = shownPins(drawn ? obstacles : null, place, !!props.preview);
    // Over the colours of the rooms, under their names.
    const under = (areas: Area[]) => <UnderNames model={on} shown={shown} limits={limits} place={place} names={areas} pins={pins} pin={pin} layers={underAges} />;
    const layerProps = { pins, pin, under, drawn: drawnNames(place, pin, shown, underAges), ages, today, language, place, t };
    return (
      <>
        {ages && !on ? <RoomTint grid={layerGrid!} ages={ages} /> : null}
        {taskGrid && !on ? <TaskRoomLayer grid={taskGrid} rooms={taskRooms} ring={ring!.room} dimmed={!ages} /> : null}
        {choosing?.rooms.grid ? (
          <RoomLayer choice={choosing.rooms} disabled={choosing.choiceDisabled} numbers={numbers(choosing.order.segments, choosing.rooms.chosen)} {...layerProps} />
        ) : ordered?.grid ? (
          <RoomLayer choice={ordered} disabled={saving} mode="order" numbers={numbers(draft!, null)} {...layerProps} />
        ) : named && (names || ages) ? (
          <RoomLayer choice={named} disabled mode="read" lit={taskGrid ? taskRooms : undefined} bare={!names} {...layerProps} />
        ) : (
          under([])
        )}
        {areaHere ? areaHere.layer : zoneLayer(!phone)}
        {model && <MapDock drawing={model.drawing} />}
        {overlay(place, pinless)}
        {robot}
      </>
    );
  };
  // The map full screen on a phone, with what is drawn there over it.
  const fullScreen = (shape: ShapeMemory, layer: ComponentChildren, hint: string | undefined, tools: ComponentChildren) => (
    <MapPicture
      picture={picture}
      drawn={floor({ shown: null, ring: NO_RING })}
      failed={data.failedPictures}
      shape={shape}
      entity={entity}
      zoom={dialogZoom}
      fixed
      overlay={(place) => {
        const pin = pinWidth(place.whole);
        const under = (areas: Area[]) => <UnderNames model={on} shown={null} limits={limits} place={place} names={areas} pins={NO_PINS} pin={pin} layers={plan} />;
        return (
          <>
            {named && mapView.names ? (
              <RoomLayer choice={named} place={place} disabled mode="read" pin={pin} drawn={drawnNames(place, pin, null, plan)} under={under} t={t} />
            ) : (
              under([])
            )}
            {layer}
            {on && <MapDock drawing={on.drawing} />}
            {robot}
          </>
        );
      }}
      hint={hint}
      tools={tools}
      onFailed={redraw}
      onLoaded={redraw}
      t={t}
    />
  );
  const zoneTool = zoning ? (
    phone ? (
      <ZoneTool
        kind="edit"
        first={zoning.zones.length === 0}
        disabled={zoning.controls.choiceDisabled}
        onPress={() => {
          openings.current += 1;
          console.debug('roborock-dashboard-card: zones: editing full screen');
          setEditing({ grid: zoning.grid, showing: openings.current });
        }}
        t={t}
      />
    ) : (
      <ZoneTool
        kind="add"
        disabled={zoning.controls.choiceDisabled || zoning.zones.length >= MAX_ZONES}
        onPress={(view) => zoning.controls.rooms.setZones(addZone(zoning.grid, zoning.frame, zoning.zones, view)!)}
        t={t}
      />
    )
  ) : undefined;

  const orderAction = controls?.order.offered
    ? {
        disabled: controls.choiceDisabled || !controls.rooms.grid,
        pending: controls.order.opening,
        open: () =>
          void controls.order.open().then((ok) => {
            if (!ok) {
              controls.tell(t('order.failed_read'));
            }
          }),
      }
    : undefined;
  const editor =
    draft && controls
      ? (main: Ref<HTMLElement>, settings: Ref<HTMLElement>) => (
          <OrderSection
            draft={draft}
            rooms={controls.rooms.grid?.payload.labels.map(({ id }) => id) ?? null}
            saving={saving}
            disabled={controls.choiceDisabled || !controls.rooms.grid}
            onSave={() => controls.saveOrder([...draft])}
            onRestart={() => controls.order.set([])}
            onCancel={() => controls.order.cancel()}
            main={main}
            settings={settings}
            t={t}
          />
        )
      : undefined;

  const routines =
    data.controls && data.controls.routines !== 'hidden' && data.controls.routineList.length > 0;
  // What the vacuum says that is no fault: plain text, never among the warnings.
  const aboutMap = mapNote(live.notes);
  const charging = offPeakText(live.notes, t);
  const shows = [
    isPatrol(live) && 'patrol',
    isDrivenByHand(live) && 'driven by hand',
    (data.controls?.vacuumFirst ?? null) !== null && 'vacuum first',
    routines && 'routines',
    aboutMap && 'map note',
    cleaning && 'this clean',
    `station (maintenance ${maintenance(data.facts, t).state})`,
    !cleaning && nextShown(live.schedules) && 'next clean',
    earlier.length > 0 && 'before that',
    noMap && 'no map',
  ].filter((name): name is string => typeof name === 'string');
  const said = shows.join(', ') || 'none';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: Now shows: %s', said);
  }, [said, data.photoChanges]);

  return (
    <PanelLayout
      name="now"
      form={props.form}
      full={props.full}
      memory={data.photoChanges}
      detailsRef={details}
      zonesRef={zones}
      arrange={arrange}
      scroll={{ list: t('region.now'), details: { inner: true, name: t('region.details') } }}
      list={
        <>
          {/* Always there, so that a warning that comes or goes moves nothing after it in the tree. */}
          <Warnings
            warnings={data.facts.warnings}
            notices={data.controls?.notices}
            t={t}
            memory={data.photoChanges}
          />
          {aboutMap && <p class="control-note map-note part-map-note">{t(aboutMap)}</p>}
          {data.controls && (
            <ControlsSection
              controls={data.controls}
              clean={data.controls.cleanLabel}
              cleaning={data.controls.cleaning}
              roomSettings={data.controls.roomSettings}
              zoneSettings={data.controls.zoneSettings}
              onShown={data.controls.settingsShown}
              onAskMode={data.controls.askMode}
              quietHours={live.notes?.quiet_hours}
              vacuumFirst={data.controls.vacuumFirst}
              form={props.form}
              rooms={data.controls.rooms}
              order={orderAction}
              editor={editor}
              suggestion={data.controls.suggestion}
              reset={data.controls.reset}
              t={t}
            />
          )}
          {data.controls && <Routines routines={data.controls.routineList} controls={data.controls} t={t} />}
          {cleaning && (
            <ThisClean
              live={live}
              facts={data.facts}
              controls={data.controls}
              state={data.stateText}
              away={data.away}
              addArea={controls ? { disabled: noMap || !controls.rooms.frame, open: controls.area.start } : undefined}
              area={areaHere && <AreaPills view={areaHere} onCancel={controls!.area.cancel} t={t} />}
              t={t}
              language={language}
            />
          )}
          {/* While it cleans the row Maintenance alone: the actions of the dock are in This clean. */}
          <Station
            drying={cleaning ? null : data.facts.drying}
            fluidEmpty={cleaning ? null : data.facts.fluidEmpty}
            charging={cleaning ? null : charging}
            controls={cleaning ? null : data.controls}
            t={t}
          >
            <MaintenanceRow
              facts={data.facts}
              onOpen={() => {
                data.settingsGroups.set(data.entityId, 'maintenance');
                props.nav.open('settings');
              }}
              t={t}
            />
          </Station>
          {before('list')}
        </>
      }
      stage={
        <>
          {noMap && <NoMapLine>{t('now.no_map')}</NoMapLine>}
          <MapPicture
            picture={picture}
            drawn={drawnPicture(data.mapDrawing, { shown, ring: chosen ?? (ring?.room != null ? new Set([ring.room]) : NO_RING), aged, route, layers: plan }, t)}
            failed={data.failedPictures}
            shape={data.mapShape}
            entity={entity}
            zoom={data.mapZoom}
            fixed={!!props.fixed}
            overlay={roomsOverlay}
            onTap={
              choosing || ordered
                ? (x, y) => {
                    if (ordered ? !saving : !choosing!.choiceDisabled) {
                      tapRoom(ordered ?? choosing!.rooms, x, y, model ? NEAR : 0);
                    }
                  }
                : undefined
            }
            hint={
              areaHere
                ? areaHere.hint
                : ordered?.grid
                ? t('order.hint')
                : choosing?.rooms.grid
                ? // Said until it was done, as on a phone it can lie over a room.
                  choosing.rooms.chosen.length === 0
                  ? t('rooms.hint')
                  : undefined
                : zoning && !phone
                  ? t(zoning.zones.length >= MAX_ZONES ? 'zones.hint_full' : 'zones.hint')
                  : undefined
            }
            layers={layered ? <MapLayers items={layers} hidden={hidden} t={t} /> : undefined}
            tools={areaHere ? areaHere.tool : zoneTool}
            onHidden={onHidden}
            onFailed={redraw}
            onLoaded={redraw}
            t={t}
          />
          {!noMap && <MapNote live={live} held={model?.drawing.payload.held} t={t} />}
          {limits && <LimitsLegend limits={limits} t={t} />}
          {hasLegend && <DirtyLegend rows={dirtyRows} t={t} />}
          {cleanedOn && (
            <WhenCleaned
              figures={figures}
              select={selects ? { count: long.length, onPress: () => choosable.rooms.select(long) } : null}
              t={t}
            />
          )}
          {phone && area && (
            <AreaDialog
              view={area}
              notices={controls!.notices}
              onCancel={controls!.area.cancel}
              map={(view) => fullScreen(areaShape, view.layer, view.hint, view.tool)}
              t={t}
            />
          )}
          {zoning && phone && (
            <ZonesDialog
              dialogRef={zonesDialog}
              wanted={editingWanted}
              showing={editing?.showing ?? 0}
              zones={zoning.zones}
              grid={zoning.grid}
              frame={zoning.frame}
              disabled={zoning.controls.choiceDisabled}
              onDone={(next) => zoning.controls.rooms.setZones(next)}
              onClose={() => setEditing(null)}
              map={(layer, hint, tools) => fullScreen(data.mapShape, layer, hint, tools)}
              language={language}
              t={t}
            />
          )}
        </>
      }
      details={
        <>
          {!cleaning && <NextClean data={data} nav={props.nav} t={t} language={language} />}
          {cleaning ? (
            <CleanSteps live={live} t={t} fixed={props.fixed} atEnd={atEnd} />
          ) : (
            // On a phone the dock is under it; in three columns "Before that", which a fixed view keeps at the bottom.
            <LastClean {...props} visible={visible} under={phone || (place === 'details' && earlier.length > 0 && !props.fixed)} />
          )}
          {before('details')}
        </>
      }
    />
  );
}

/**
 * Keeps the focus that was in "Before that" when it loses it. "Before that"
 * moves between its places when the form crosses three columns, and so is drawn anew; and a clean of it that became the last
 * clean (a clean ended before the history had it) leaves it, with "Before that"
 * itself where it was the only one. The focus goes to the same clean where it
 * is still listed, else to the section itself, else to the Details of that
 * clean as the last clean. Read while the old one
 * is still on the page, at every render.
 */
function useEarlierFocus(ref: { current: HTMLElement | null }, place: Place, details: { current: HTMLElement | null }) {
  const last = useRef(place);
  const moved = last.current !== place;
  last.current = place;
  // The record of the row that had the focus, or null for the section itself.
  let wanted: { record: string | null; moved: boolean } | null = null;
  const old = ref.current;
  if (old && holdsFocus(old)) {
    const active = (old.getRootNode() as Document | ShadowRoot).activeElement;
    wanted = { record: active?.closest('[data-record]')?.getAttribute('data-record') ?? null, moved };
  }
  const pending = useRef(wanted);
  pending.current = wanted;
  useLayoutEffect(() => {
    const was = pending.current;
    pending.current = null;
    if (!was) {
      return;
    }
    const section = ref.current;
    const found = earlierTarget(section, details.current, was.record);
    if (found && focusIfLost(found[0])) {
      console.debug(
        was.moved && section
          ? 'roborock-dashboard-card: Earlier moved with the focus; focus to %s'
          : 'roborock-dashboard-card: a clean of Before that with the focus went; focus to %s',
        found[1],
      );
    }
  });
}

/** Where the focus of "Before that" goes (see `useEarlierFocus`), with its name for the log. */
function earlierTarget(
  section: HTMLElement | null,
  details: HTMLElement | null,
  record: string | null,
): [HTMLElement, string] | null {
  const key = record === null ? null : `[data-record="${CSS.escape(record)}"]`;
  const row = key === null ? null : section?.querySelector<HTMLElement>(key);
  if (row) {
    return [row, 'the same clean'];
  }
  if (section) {
    return [section, 'Before that'];
  }
  // A row has the focus only where it opens History, as do the Details of the last clean.
  const action = key === null ? null : details?.querySelector<HTMLElement>(`.last-clean${key} .section-action`);
  return action ? [action, 'Details'] : null;
}
