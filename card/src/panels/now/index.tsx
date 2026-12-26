// "Now": the clean in progress while the vacuum cleans, otherwise the last one, on
// the three zones of the card (ui/panel-layout.tsx). List holds the warnings,
// "This clean", the station with the row Maintenance and "Before that" below three columns;
// Stage the map; Details the timeline, or the next and the last clean, and "Before
// that" in three columns.
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PanelProps } from '../../card/panels';
import { isDrivenByHand, isPatrol } from '../../data/facts';
import type { RecordSummary } from '../../data/types';
import { focusIfLost, holdsFocus } from '../../ui/focus';
import { AreaDialog, AreaPills, useAreaView, usePictureOfGrid } from '../../ui/added-area';
import { ControlsSection } from '../../ui/controls';
import { Routines } from '../../ui/routines';
import { MapLayers, type MapLayer } from '../../ui/map-layers';
import { hasLimits, LimitsLayer, LimitsLegend, limitsSaid } from '../../ui/map-limits';
import { MapPicture, type ShapeMemory } from '../../ui/map-picture';
import { MapNote, NoMapLine } from '../../ui/no-map-line';
import { ErrorNotice, Notice } from '../../ui/notice';
import { DETAILS_FLOOR as FLOOR, fitMap, PanelLayout, px, sceneLine } from '../../ui/panel-layout';
import { ringRoom, type RoomGrid } from '../../data/map-rooms';
import { longUncleaned, roomAges } from '../../format/room-age';
import { numbers, toggled } from '../../data/order';
import { OrderSection } from '../../ui/order-section';
import { RoomLayer, RoomTint, tapRoom, TaskRoomLayer, type RoomChoice } from '../../ui/room-choice';
import { MAX_ZONES } from '../../data/zones';
import { addZone, ZoneLayer, ZonesDialog, ZoneTool } from '../../ui/zone-editor';
import type { ZoomMemory } from '../../ui/zoom-store';
import type { OverlayPlace } from '../../ui/map-picture';
import { shownPins } from '../../ui/obstacles';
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
    return block.lastElementChild!.getBoundingClientRect().bottom - top + below;
  }
  // The head stays in place (only the list scrolls), so no scroll is added.
  return steps.getBoundingClientRect().top - top + floor + below;
}

/** Where "Before that" is: in Details in three columns, else at the end of List. */
type Place = 'details' | 'list';

export function NowPanel(props: PanelProps) {
  const { data, t } = props;
  const { live } = data;
  const obstacles = live.status === 'ready' ? live.data.obstacles : undefined;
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
      <NowZones {...props} live={live.data} atEnd={atEnd} follow={follow} overlay={overlay} onHidden={onHidden} />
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
    atEnd: StickMemory;
    follow: string;
    overlay: ObstacleViewParts['overlay'];
    onHidden: () => void;
  },
) {
  const { data, t, live, atEnd, follow, overlay, onHidden, language } = props;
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
  const picture = data.mapPicture(live.map_entity);
  const failed = picture !== null && picture !== 'held' && data.failedPictures.has(picture.url);
  const noMap = picture === null || failed;
  const phone = props.form === 'narrow' || props.form === 'split';
  // On a phone the area is drawn full screen, on a picture that loads by itself: each
  // opening has a memory of its own, with the size of the tab's until then.
  const areaFull = phone && controls?.area.drawing === true;
  const areaShape = useMemo<ShapeMemory>(
    () => (areaFull ? { current: data.mapShape.current, entity: data.mapShape.entity, whole: data.mapShape.whole } : data.mapShape),
    [areaFull, data.mapShape],
  );
  // The area being drawn to add to the clean, only on a picture of the grid it is
  // placed by; then nothing else is chosen on the map.
  const area = useAreaView(
    controls,
    usePictureOfGrid(areaShape, noMap || picture === 'held' ? null : picture.url, controls?.rooms.grid ?? null),
    live,
    language,
    t,
  );
  const areaHere = phone ? null : area;
  const robotRooms = live.task_rooms ?? [];
  const taskRooms = robotRooms.length > 0 ? robotRooms : (controls?.starting ?? []);
  const taskGrid = taskRooms.length > 0 ? (controls?.rooms.grid ?? null) : null;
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
  const ring = taskGrid ? ringRoom(taskRooms, live.rooms, data.facts.currentRoom) : null;
  const taskSaid = !taskGrid
    ? 'none'
    : `${taskRooms.length}${robotRooms.length > 0 ? '' : ' sent'}, ring: ${ring!.room !== null ? 'the room the robot is in' : `none (${ring!.why})`}`;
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
  // The layers of the map, which the user turns on and off by its button; none on patrol,
  // whose map nothing may be placed on.
  const { mapView } = data;
  const layered = !isPatrol(live);
  const layerGrid = layered && !noMap ? (controls?.rooms.grid ?? null) : null;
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
  // The no-go zones and the walls need only the picture; without any their switch is not there.
  const found = layered && !noMap && hasLimits(live.map_limits) ? live.map_limits : null;
  const limits = mapView.limits ? found : null;
  const limitsNow = layered ? limitsSaid(live.map_limits) : 'none on patrol';
  useEffect(() => {
    sayOnChange(data.photoChanges, 'roborock-dashboard-card: no-go zones and walls of the map: %s', limitsNow);
  }, [limitsNow, data.photoChanges]);
  // In Rooms and in the editor of the order the names are the buttons: they stay.
  const names = mapView.names || !!choosing || !!ordered;
  // Then every tap is for a room: a pin would take it, and stand on the names.
  const pinless = choosing?.rooms.grid ? 'the rooms are being chosen' : ordered?.grid ? 'the order is being edited' : null;
  const layers: MapLayer[] = [
    { key: 'names', label: t('map.layer_names'), on: mapView.names, set: mapView.setNames },
    { key: 'obstacles', label: t('map.layer_obstacles'), on: mapView.obstacles, set: mapView.setObstacles },
    { key: 'cleaned', label: t('map.layer_cleaned'), on: mapView.cleaned, extra: true, set: mapView.setCleaned },
    { key: 'limits', label: t('map.layer_limits'), on: mapView.limits, extra: true, set: mapView.setLimits },
  ].filter(({ key }) => (key === 'limits' ? found : key === 'obstacles' ? pinless === null : layerGrid));
  const hidden = [
    ...(layerGrid && !names ? [t('map.layer_names')] : []),
    ...(mapView.obstacles || pinless !== null ? [] : [t('map.layer_obstacles')]),
  ];
  // Otherwise, with the rooms of the map known, their names stand on it, read only
  // (also while the zones are drawn).
  const named = !choosing && !ordered && controls?.rooms.grid ? controls.rooms : null;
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
    const { pins, width: pin } = shownPins(drawn ? live.obstacles : null, place, !!props.preview);
    // Over the colours of the rooms, under their names.
    const under = limits && <LimitsLayer limits={limits} place={place} />;
    return (
      <>
        {ages ? <RoomTint grid={layerGrid!} ages={ages} /> : null}
        {taskGrid ? <TaskRoomLayer grid={taskGrid} rooms={taskRooms} ring={ring!.room} dimmed={!ages} /> : null}
        {choosing ? (
          <RoomLayer
            choice={choosing.rooms}
            place={place}
            disabled={choosing.choiceDisabled}
            numbers={numbers(choosing.order.segments, choosing.rooms.chosen)}
            ages={ages}
            today={today}
            language={language}
            pins={pins}
            pin={pin}
            under={under}
            t={t}
          />
        ) : ordered ? (
          <RoomLayer
            choice={ordered}
            place={place}
            disabled={saving}
            mode="order"
            numbers={numbers(draft!, null)}
            ages={ages}
            today={today}
            language={language}
            pins={pins}
            pin={pin}
            under={under}
            t={t}
          />
        ) : named && (names || ages) ? (
          <RoomLayer
            choice={named}
            place={place}
            disabled
            mode="read"
            lit={taskGrid ? taskRooms : undefined}
            ages={ages}
            today={today}
            bare={!names}
            language={language}
            pins={pins}
            pin={pin}
            under={under}
            t={t}
          />
        ) : (
          under
        )}
        {areaHere ? areaHere.layer : zoneLayer(!phone)}
        {overlay(place, pinless)}
      </>
    );
  };
  // The map full screen on a phone, with what is drawn there over it.
  const fullScreen = (shape: ShapeMemory, layer: ComponentChildren, hint: string | undefined, tools: ComponentChildren) => (
    <MapPicture
      picture={picture}
      failed={data.failedPictures}
      shape={shape}
      entity={live.map_entity ?? ''}
      zoom={dialogZoom}
      fixed
      overlay={(place) => (
        <>
          {limits && <LimitsLayer limits={limits} place={place} />}
          {named && mapView.names && <RoomLayer choice={named} place={place} disabled mode="read" t={t} />}
          {layer}
        </>
      )}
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
            failed={data.failedPictures}
            shape={data.mapShape}
            entity={live.map_entity ?? ''}
            zoom={data.mapZoom}
            fixed={!!props.fixed}
            overlay={roomsOverlay}
            onTap={
              choosing || ordered
                ? (x, y) => {
                    if (ordered ? !saving : !choosing!.choiceDisabled) {
                      tapRoom(ordered ?? choosing!.rooms, x, y);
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
          {!noMap && <MapNote live={live} t={t} />}
          {limits && <LimitsLegend limits={limits} t={t} />}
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
            <LastClean {...props} />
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
