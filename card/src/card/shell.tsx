// The card of one vacuum: its name and battery, the tabs and the open panel.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useAddedArea } from '../data/added-area';
import { deletePhoto, requestObstaclePhoto, requestPatrolPhotos, updatePhoto } from '../data/client';
import { CLEAN_OVER_MS, awayFromPlace, cleanActions, taskEnd } from '../data/clean-actions';
import type { LivePayload, RoomValues } from '../data/types';
import { areaMm } from '../data/zones';
import { controlState, mapName, roomShown, useControls, type LastValues, type SettingKey } from '../data/controls';
import { useDeviceSettings, type SettingsGroup } from '../data/device-settings';
import { useCleanOrder } from '../data/order';
import { useRoomAdvice } from '../data/room-advice';
import { mayResetRooms, useRoomSettings, zoneChoice, zoneValues } from '../data/room-settings';
import { rememberLast, useCleaningRead } from '../data/settings';
import { daysSinceClean, isPatrol, recharging, vacuumFacts } from '../data/facts';
import { isTemporary, mapPicture, mapSkipReason, type Hass } from '../data/hass';
import { useHistory, useLive, usePastMap, usePhotos, useRecord } from '../data/hooks';
import { type DrawnRecords, useRecordDrawing } from '../data/record-drawing';
import { useLocate, type Locate } from '../data/locate';
import { mapRoomsOf, useMapDrawing } from '../data/map-drawing';
import { useMapRooms, type MapRoomsState } from '../data/map-rooms';
import { PhotoChanges } from '../data/photo-changes';
import { findRoutines } from '../data/routines';
import { useScheduleControls, useSchedules } from '../data/schedules';
import { newMapViewMemory, useMapView, type MapViewMemory } from '../data/map-view';
import { useStatistics } from '../data/statistics';
import { cleanTarget, stateLabel } from '../format/labels';
import { formatPercent } from '../format/values';
import type { Translate } from '../i18n';
import { modelOf, newModelMemory, type ModelMemory } from '../map/model';
import { BatteryIcon, LOW_BATTERY } from '../ui/battery';
import { Chip, IconButton } from '../ui/blocks';
import { useFocusFallback } from '../ui/focus';
import type { LegendMemory } from '../ui/dirty-places';
import { useForm, useTall } from '../ui/form';
import { Icon } from '../ui/icon';
import type { ShapeMemory } from '../ui/map-picture';
import { choiceTarget, roomsLabel, useRoomChoice, useStartingRooms, type RoomChoice } from '../ui/room-choice';
import { useRoomReset } from '../ui/room-reset';
import { Section } from '../ui/section';
import { useTapGuard } from '../ui/taps';
import { WarningList } from '../ui/warnings';
import { useVisible } from '../ui/visible';
import type { ZoomMemory } from '../ui/zoom-store';
import type { DashboardData, HistoryView, Nav, PanelDef, PanelId, ScheduleMemory } from './panels';

/** Cleans asked for at first, and with every step back in time. */
const HISTORY_PAGE = 20;
/** The most the integration serves. */
const HISTORY_MAX = 1000;

/** Something that said a clean was over: since when, and the last live push that was judged by it. */
interface OverMark {
  at: number;
  live?: LivePayload;
}

/**
 * An End of the card: `left`, once the state was not cleaning since; `void`, once
 * it was refused or the vacuum cleaned again after it had left; `before`, the one it
 * took the place of, which counts again where this one was refused.
 */
interface EndMark extends OverMark {
  left: boolean;
  void?: boolean;
  before?: EndMark;
}

/** Tells an End, and each one before it, which may count again, whether the vacuum cleans now. */
function followState(end: EndMark, cleaning: boolean): void {
  for (let one: EndMark | undefined = end; one; one = one.before) {
    if (!cleaning) {
      one.left = true;
    } else if (one.left) {
      one.void = true;
    }
  }
}

const FORGOTTEN = 'roborock-dashboard-card: controls: the clean is still open long after %s, which no longer says it is over';

/** Whether this is a new push, `CLEAN_OVER_MS` or later, that still says the clean is open. */
function outlived(mark: OverMark, live: LivePayload): boolean {
  const fresh = live !== mark.live;
  mark.live = live;
  return fresh && live.clean_open === true && Date.now() - mark.at >= CLEAN_OVER_MS;
}

/** What a card keeps of its map for as long as its element lives. */
export interface CardMemory {
  /** The `states` of a time without a connection; see `mapSkipReason`. */
  stale?: Hass['states'];
  /** So that a picture that failed is not asked for again, also on another view. */
  failedPictures: Set<string>;
  /** The shape of the map that was shown last. */
  mapShape: ShapeMemory;
  /** How far each map is zoomed in, and where. */
  mapZoom: ZoomMemory;
  /** What the card draws of each vacuum's map. */
  mapModels: Map<string, ModelMemory>;
  /** The layers of the map that are on, by vacuum. */
  mapView: MapViewMemory;
  /** The shape of the kept map of a past clean shown last, apart from the one of Now. */
  pastMapShape: ShapeMemory;
  /** How far the kept maps of past cleans are zoomed in, in memory only. */
  pastMapZoom: ZoomMemory;
  /** The last kept maps of past cleans and patrols that the card drew, in memory only. */
  drawnRecords: DrawnRecords;
  /**
   * The photo changes on their way and the refused ones, by vacuum, also while
   * another tab is open or the card shows another vacuum.
   */
  photoChanges: Map<string, PhotoChanges>;
  /** The suction, water and route of the last regular mode, by vacuum, in memory only: a mode button sends them. */
  last: Map<string, LastValues>;
  /**
   * The vacuums whose clean the card ended, in memory only, until the
   * integration shows that.
   */
  ended: Map<string, EndMark>;
  /** The task end of the timeline last seen, by vacuum; `old` once it says nothing any more. */
  finished: Map<string, OverMark & { time: number; old?: boolean }>;
  /** The settings of the zones chosen in Customize, by vacuum, in memory only; none yet are the defaults. */
  zoneSettings: Map<string, RoomValues>;
  /** The group of Settings chosen last, by vacuum, in memory only; none yet is the first. */
  settingsGroups: Map<string, SettingsGroup>;
  /** The height of the legend of the dirty places on Now, by vacuum, in memory only. */
  legendMemory: LegendMemory;
  /** What the tab Schedule keeps, by vacuum, in memory only. */
  schedules: Map<string, ScheduleMemory>;
}

export const newCardMemory = (): CardMemory => ({
  failedPictures: new Set(),
  mapShape: {},
  mapZoom: { places: new Map() },
  mapModels: new Map(),
  mapView: newMapViewMemory(),
  pastMapShape: { volatile: true },
  pastMapZoom: { places: new Map(), volatile: true },
  drawnRecords: new Map(),
  photoChanges: new Map(),
  last: new Map(),
  ended: new Map(),
  finished: new Map(),
  zoneSettings: new Map(),
  settingsGroups: new Map(),
  legendMemory: new Map(),
  schedules: new Map(),
});

/** States of the vacuum without the settings: none is known, or core cannot reach it. */
const NO_STATE: ReadonlySet<string> = new Set(['unavailable', 'unknown', '']);
/** Rooms that are not asked for. */
const NOT_ASKED: MapRoomsState = { status: 'none' };
/** No names of rooms, the same each time. */
const NO_ROOMS: Record<string, string> = {};
/** No unknown error. */
const NO_ERRORS: readonly ('vacuum' | 'dock')[] = [];
/** No rooms of the clean: one array, so that the rooms sent see no change. */
const NO_TASK_ROOMS: readonly number[] = [];

/** What is kept of one vacuum, new the first time. */
function keptOf<T>(kept: Map<string, T>, entityId: string, create: () => T): T {
  let value = kept.get(entityId);
  if (value === undefined) {
    value = create();
    kept.set(entityId, value);
  }
  return value;
}

/**
 * What the state pill says by its colour: the primary colour while the vacuum
 * works, the warning colour for an error, quiet for the rest (docked, idle, and
 * a state the card does not know).
 */
export function toneOf(state: string): 'primary' | 'warning' | 'neutral' {
  if (state === 'cleaning' || state === 'returning') {
    return 'primary';
  }
  return state === 'error' ? 'warning' : 'neutral';
}

/** Find the vacuum in the header; going while it has the focus, it gives it to the open tab. */
function FindButton({ find, t }: { find: Locate; t: Translate }) {
  const self = useRef<HTMLButtonElement>(null);
  useFocusFallback(
    self,
    (root) => [root.querySelector<HTMLElement>('nav button[aria-current="page"]')],
    (next) => [
      'roborock-dashboard-card: find: the focused button went; the focus goes to %s',
      next ? 'the current tab' : 'nothing',
    ],
  );
  return (
    <IconButton
      buttonRef={self}
      class="find-robot"
      icon="find"
      size={22}
      label={t('header.find')}
      title={t('header.find')}
      pending={find.pending}
      onClick={find.press}
    />
  );
}

export function Shell(props: {
  hass: Hass;
  entityId: string;
  name: string;
  /** The raw state of the vacuum entity, by which the pill is toned. */
  state: string;
  /** Home Assistant's words for it. */
  stateText: string;
  panels: readonly PanelDef[];
  t: Translate;
  /** Kept by the element, so that it outlives the shell; else the shell's own. */
  memory?: CardMemory;
  /** True while `hass` is the one held when the card was detached. */
  held?: boolean;
  /** False hides every control (the card option `controls: false`); shown by default. */
  controls?: boolean;
  /** True where the card is the whole of a panel view. */
  panel?: boolean;
  /** True while the card is shown in the card editor or picker. */
  preview?: boolean;
}) {
  const { hass, entityId, panels, t } = props;
  const own = useRef<CardMemory>(null);
  const memory = props.memory ?? (own.current ??= newCardMemory());
  // The states of the time without a connection: Home Assistant says `connected`
  // before it has refreshed them, and a picture asked for from them may not
  // exist yet, which counts as a failed login. They are kept while disconnected
  // and when `ready` is heard, so the card is safe whichever of that and a
  // connected render comes first.
  if (hass.connected === false) {
    memory.stale = hass.states;
  }
  const skipped = useRef<string | null>(null);
  // The wrapper of all the shell draws, so its width is that of the content.
  const wrapper = useRef<HTMLDivElement>(null);
  const { form, full } = useForm(wrapper);
  useTapGuard(wrapper);
  const tall = useTall();
  // The card is then as high as the window, and its columns scroll on their own.
  const fixed = !!props.panel && (form === 'medium' || form === 'wide') && tall;
  const wasFixed = useRef(false);
  useLayoutEffect(() => {
    if (fixed !== wasFixed.current) {
      wasFixed.current = fixed;
      console.debug(
        fixed
          ? 'roborock-dashboard-card: the columns of the panel view scroll on their own'
          : 'roborock-dashboard-card: the page scrolls',
      );
    }
  }, [fixed]);
  const latest = useRef(hass);
  latest.current = hass;
  // How often the connection was ready again or replaced. One that Home Assistant hands
  // over ready says no `ready`, so it is counted as it is drawn: nothing of the one before
  // it is shown or acts on it, not even once.
  const [readies, reconnected] = useState(0);
  const links = useRef({ connection: hass.connection, count: 0 });
  if (links.current.connection !== hass.connection) {
    links.current = { connection: hass.connection, count: links.current.count + 1 };
  }
  const epoch = readies + links.current.count;
  useEffect(() => {
    const onReady = () => {
      memory.stale = latest.current.states;
      reconnected((count) => count + 1);
    };
    hass.connection.addEventListener('ready', onReady);
    return () => hass.connection.removeEventListener('ready', onReady);
  }, [hass.connection]);
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [retries, setRetries] = useState(0);
  const [position, setPosition] = useState<{ panel: PanelId; recordId: number | null; view: HistoryView }>({
    panel: panels[0].id,
    recordId: null,
    view: 'cleans',
  });
  const live = useLive(hass, entityId);
  const history = useHistory(hass, entityId, limit, retries);
  const ready = live.status === 'ready' ? live.data : null;
  // As core's sensors, which have no error while it cannot reach the vacuum, whatever live data is held.
  const unknownErrors = props.state === 'unavailable' ? NO_ERRORS : (ready?.unknown_errors ?? NO_ERRORS);
  const facts = vacuumFacts(hass, entityId, unknownErrors, t);
  // The room of the clean's current step, the one "This clean" names: only while a clean is open and
  // the vacuum cleans or is paused (not after the clean ended), and none in a zone clean.
  // Away from the place (a trip to the dock, the dock's work) no room is named; core may say cleaning
  // while a finer state of before still holds.
  const away = props.state !== 'cleaning' && !!ready && awayFromPlace(ready);
  const room = ready && !away && roomShown(props.state, ready) ? cleanTarget(ready, t).room : null;
  const open = ready?.clean_open === true;
  const charging = recharging(facts.charging, ready);
  // One label for the pill and for the headline of "This clean": what the dock does while it works.
  const label = stateLabel(
    props.state,
    props.stateText,
    ready,
    { drying: facts.station.some((one) => one.action === 'dry' && one.on), open, charging },
    t,
  );
  const pillText = room ? t('header.state_room', { state: label.text, room }) : label.text;
  // The cleaning settings: none with the controls off, and none, nor a read,
  // while the vacuum has no state or core cannot reach it.
  const controlsOn = props.controls !== false;
  // On patrol core has no word for what the vacuum does: its settings are shown, but not asked for.
  const patrol = props.state !== 'unavailable' && isPatrol(ready);
  const stated = patrol || !NO_STATE.has(props.state);
  const [settingsOnScreen, setSettingsOnScreen] = useState(false);
  const busy = useRef(false);
  const read = useCleaningRead(
    hass,
    entityId,
    ready,
    hass.states[entityId],
    settingsOnScreen,
    controlsOn && stated && !patrol && props.state !== 'error',
    () => busy.current,
  );
  const cleaning = stated ? read.cleaning : null;
  // The rooms of the current map, asked as their version changes, and what Clean cleans. Schedule
  // shows its rooms on them also where the controls are hidden.
  const roomsWanted = stated && (controlsOn || position.panel === 'schedule');
  // The drawing of that map, which holds the rooms too, is asked for while the card can be seen, also where Now
  // or Schedule shows it without controls or while core cannot reach the vacuum. The rooms alone only where there is none.
  const visible = useVisible(wrapper);
  const mapShown = position.panel === 'now' || position.panel === 'schedule';
  const drawingState = useMapDrawing(hass, entityId, ready?.map_drawing, visible && (roomsWanted || mapShown), epoch, ready);
  const drawing = drawingState.status === 'ready' ? drawingState.drawing : drawingState.status === 'none' ? null : drawingState.last;
  let models = memory.mapModels.get(entityId);
  if (!models) {
    models = newModelMemory();
    memory.mapModels.set(entityId, models);
  }
  const model = drawing && modelOf(models, drawing);
  const roomsDrawn = mapRoomsOf(drawingState, ready?.map_rooms_version);
  const roomsAsked = useMapRooms(hass, entityId, ready?.map_rooms_version, roomsWanted && !roomsDrawn, epoch, ready);
  const mapRooms = roomsWanted ? (roomsDrawn ?? roomsAsked) : NOT_ASKED;
  const choice = useRoomChoice(mapRooms, ready?.rooms ?? NO_ROOMS, ready?.map_rooms_version);
  // In an error Clean is always the whole home (the integration refuses rooms and zones then):
  // the one value for what it sends, its name and What to clean; the choice comes back after it.
  const offered: RoomChoice = props.state === 'error' ? { ...choice, area: 'whole' } : choice;
  // The rooms a tap on Clean sent, shown until the robot's own come (display only).
  const starting = useStartingRooms(choice.grid, {
    entityId,
    state: props.state,
    active: ready?.active ?? false,
    taskRooms: ready?.task_rooms ?? NO_TASK_ROOMS,
    epoch,
  });
  useEffect(() => {
    memory.last.set(entityId, rememberLast(memory.last.get(entityId) ?? {}, cleaning));
  }, [cleaning, entityId]);
  // The clean is known over by an End of the card, or by a task end of the
  // timeline, though core may still report it open: its status comes with a poll.
  // Neither counts for good (`outlived`). An End also goes with a push that shows
  // no open clean, or one that runs again after the state had left cleaning.
  const end = memory.ended.get(entityId);
  const finished = ready ? taskEnd(ready.events) : null;
  if (ready) {
    if (end) {
      const old = outlived(end, ready);
      if (old) {
        console.debug(FORGOTTEN, 'the End of the card');
      }
      followState(end, props.state === 'cleaning');
      if (old || ready.clean_open === false || end.void) {
        memory.ended.delete(entityId);
      }
    }
    const seen = memory.finished.get(entityId);
    if (finished === null || ready.clean_open === false) {
      memory.finished.delete(entityId);
    } else if (seen?.time !== finished) {
      memory.finished.set(entityId, { time: finished, at: Date.now(), live: ready });
    } else if (outlived(seen, ready) && !seen.old) {
      seen.old = true;
      console.debug(FORGOTTEN, 'the task end');
    }
  }
  const ended = memory.ended.has(entityId) || (finished !== null && !memory.finished.get(entityId)?.old);
  const actions = controlsOn && ready ? cleanActions(props.state, ready, facts.station, ended) : [];
  const liveState = {
    state: ready?.state ?? null,
    active: ready?.active ?? false,
    open,
    returning: ready?.returning === true,
    charging,
    ended,
    unread: ready === null,
    place: ready?.room_id ?? null,
  };
  // Mopping alone, days after the last clean, where the vacuum could start it now: worth a word over Clean.
  const start = controlState(props.state, liveState).main;
  const vacuumFirst =
    start?.kind === 'clean' && !start.disabled && props.state !== 'error' && cleaning?.mode === 'mop' && history.status === 'ready'
      ? daysSinceClean(history.data.records, Date.now(), finished)
      : null;
  // Whether Clean is offered and no clean's rooms stand on the map: Rooms and the order need both.
  const clean =
    controlsOn &&
    stated &&
    controlState(props.state, liveState).main?.kind === 'clean' &&
    !ready?.task_rooms?.length &&
    starting.rooms.length === 0;
  // The order is edited only while the robot is free: docked or idle, with no clean begun.
  const orderAllowed =
    clean &&
    ready?.control_features?.order === true &&
    (props.state === 'docked' || props.state === 'idle') &&
    !ready.active;
  // Set below, once the controls are there: the order says what happened to it in their notices.
  const tell = useRef<(text: string, stays?: boolean) => void>(() => {});
  const order = useCleanOrder(hass, entityId, {
    wanted: clean && offered.area === 'rooms' && position.panel === 'now',
    supported: ready?.control_features?.order === true,
    grid: choice.grid,
    epoch,
    allowed: orderAllowed,
    version: ready?.map_rooms_version,
    place: `${position.panel} ${offered.area}`,
    onMapChanged: () => tell.current(t('rooms.failed_map_changed')),
  });
  // The settings of each room: only in Customize, while the settings are on screen (not
  // where Zones is chosen, which they are not for) or while Clean would start chosen rooms
  // with them, or zones, whose settings are of the modes that come with them.
  const zonesChosen = offered.area === 'zones' && controlState(props.state, liveState).main?.kind === 'clean';
  // Without a grid that could still come (a turned map, no rooms in it) they cannot be
  // read: no row then, as What to clean says that the rooms are not known.
  const hasRooms = choice.grid !== null || mapRooms.status === 'loading';
  const customStart = cleaning?.mode === 'custom' && ready?.control_features?.custom_start === true;
  const roomsShown = cleaning?.mode === 'custom' && ready?.control_features?.room_settings === true && !zonesChosen;
  const roomSettings = useRoomSettings(hass, entityId, {
    wanted:
      controlsOn &&
      cleaning?.mode === 'custom' &&
      ((settingsOnScreen && roomsShown) ||
        (offered.area !== 'whole' && position.panel === 'now' && customStart)),
    // From the live data, whose end is pushed; an answer to a read of the mode may be older.
    withheld: ready?.cleaning?.room_settings_withheld === true,
    supported: ready?.control_features?.room_settings === true,
    grid: choice.grid,
    epoch,
  });
  // The suggestion for the rooms, only over Room settings and with no clean open; its draft
  // stays while another tab is shown.
  const advice = useRoomAdvice(hass, entityId, roomSettings, {
    grid: choice.grid,
    version: ready?.map_rooms_version,
    epoch,
    allowed: !ready || !cleaning?.mode ? null : roomsShown && !open,
    onChanged: () => tell.current(t('suggest.changed')),
  });
  // One set for all the zones: it changes nothing of the vacuum, and goes with their start.
  const [, redraw] = useState(0);
  const zoneSettings = zoneValues(memory.zoneSettings.get(entityId), roomSettings.modes);
  const chooseZones = (key: SettingKey, option: string) => {
    memory.zoneSettings.set(entityId, zoneChoice(zoneSettings!, key, option, roomSettings.modes));
    console.debug('roborock-dashboard-card: zone settings: %s chosen', key);
    redraw((count) => count + 1);
  };
  const custom = customStart
    ? { version: roomSettings.version, zones: zoneSettings, order: order.segments }
    : null;
  // The area drawn to add to the clean: kept while the clean is open, also paused
  // or at the dock, and while the live data is missing for a moment. A task end or
  // an End closes it only once the vacuum no longer takes an area.
  const added = useAddedArea(
    choice.grid,
    choice.frame,
    ready === null || (open && (!ended || actions.some((one) => one.kind === 'add_area'))),
  );
  const buttons = useControls(
    hass,
    entityId,
    props.state,
    liveState,
    t,
    epoch,
    facts.station,
    {
      cleaning,
      device: ready?.device_settings,
      rooms: roomSettings,
      mayReset: mayResetRooms(ready),
      suggestionSaved: advice.close,
      dockActions: ready?.device_settings?.dock?.actions,
      dockTask: ready?.dock_task,
      reading: read.reading,
      last: () => memory.last.get(entityId) ?? {},
      // In an error Clean is core's start, as the integration refuses ours then.
      target: () => (props.state === 'error' ? null : choiceTarget(offered, cleaning, custom)),
      actions,
      ends: {
        sent: (vacuum) => {
          const mark: EndMark = { left: false, at: Date.now(), before: memory.ended.get(vacuum) };
          memory.ended.set(vacuum, mark);
          return mark;
        },
        // Only its own: a newer End has a mark of its own, which stays, and an older
        // one that still counts (it may have ended the clean) comes back.
        refused: (vacuum, sent) => {
          const mark = sent as EndMark;
          mark.void = true;
          if (memory.ended.get(vacuum) !== mark) {
            return;
          }
          let before = mark.before;
          while (before?.void) {
            before = before.before;
          }
          if (before) {
            memory.ended.set(vacuum, before);
          } else {
            memory.ended.delete(vacuum);
          }
        },
      },
      mapChanged: (version) => choice.clear(version),
      roomsSent: (call, answer) => (answer === undefined ? starting.sent(call) : starting.answered(call, answer)),
      areaTaken: added.cancel,
      order: {
        call: (segments) =>
          choice.grid && {
            action: 'order',
            map: choice.grid.payload.map,
            map_rooms_version: choice.grid.payload.version,
            segments,
          },
        answered: (call, outcome) => {
          if (outcome === 'stored') {
            order.stored(call);
          } else if (outcome === 'unknown') {
            order.forget(call);
          }
        },
      },
    },
    facts.parts,
  );
  // The deletion of the settings of all rooms: a robot without Vacuum could not leave Customize for it.
  const reset = useRoomReset(
    roomSettings,
    roomsShown && cleaning.editable && cleaning.modes.includes('vacuum'),
    buttons,
    { names: choice.names, language: hass.language },
    mayResetRooms(ready),
  );
  busy.current = buttons.busy;
  tell.current = buttons.tell;
  useEffect(() => {
    if (added.closed) {
      tell.current(t(`area.failed_${added.closed}`), added.closed === 'clean_ended');
    }
  }, [added.closed]);
  // What is shown is what is sent: the mm of the area on the grid of this drawing.
  const sendArea = () => {
    if (added.zone && !added.problem) {
      buttons.addArea(areaMm(choice.frame!, added.zone), choice.grid!.payload.map);
    }
  };
  const find = useLocate(hass, entityId);
  // Core cannot reach the vacuum, or the robot itself says so: there is nothing to find it by.
  const findShown =
    controlsOn && props.state !== 'unavailable' && !(props.state === 'error' && ready?.state === 'device_offline');
  const map = mapName(hass, entityId, ready?.map_entity);

  // Here, so that a call and what it has to say outlive a change of the tab.
  const scheduleMemory = keptOf<ScheduleMemory>(memory.schedules, entityId, () => ({ open: null, draft: null, offer: null }));
  const scheduleControls = useScheduleControls(hass, entityId, epoch, ready?.schedules ?? null, scheduleMemory, choice.grid, t);

  const mapView = useMapView(entityId, memory.mapView);

  const data: DashboardData = {
    live,
    history,
    stateText: label.unfinished ? t('now.unfinished') : label.text,
    away,
    facts,
    loadMore: () => setLimit((old) => Math.min(old + HISTORY_PAGE, HISTORY_MAX)),
    retryMore: () => setRetries((old) => old + 1),
    useRecord: (recordId, ask) => {
      const pushed = history.status === 'ready' ? history.data : undefined;
      return useRecord(hass, entityId, recordId, pushed, ask);
    },
    usePastMap: (recordId, past, ask) => usePastMap(hass, entityId, recordId, past, ask, memory.failedPictures),
    useRecordDrawing: (recordId, wanted) => useRecordDrawing(hass, entityId, recordId, wanted, epoch, memory.drawnRecords),
    useDeviceSettings: (group, visible) => {
      const unasked = ready?.device_settings?.[group]?.rows.some((row) => row.status === 'unasked');
      return useDeviceSettings(hass, entityId, group, visible, epoch, unasked, ready);
    },
    settingsGroups: memory.settingsGroups,
    legendMemory: memory.legendMemory,
    useSchedules: (panel) =>
      useSchedules(hass, entityId, panel, ready?.schedules?.status ?? null, stated, epoch, (offer) => {
        scheduleMemory.offer = offer;
      }),
    schedule: scheduleMemory,
    scheduleControls: props.controls === false ? null : scheduleControls,
    mapRooms: { grid: choice.grid, names: choice.names },
    mapDrawing: {
      model,
      fallback: drawingState.status === 'none' || (drawing !== null && !model),
      name: String(hass.states[ready?.map_entity ?? '']?.attributes.friendly_name ?? props.name),
    },
    usePhotos: (photoRetries) => usePhotos(hass, entityId, photoRetries),
    useStatistics: (wanted) => useStatistics(hass, entityId, wanted),
    starPhoto: (uid, starred) => updatePhoto(hass, entityId, uid, starred),
    deletePhoto: (uid) => deletePhoto(hass, entityId, uid),
    obstaclePhoto: (uid) => requestObstaclePhoto(hass, entityId, uid),
    patrolPhotos: (recordId, place) => requestPatrolPhotos(hass, entityId, recordId, place),
    mapPicture: (id) => {
      // Logged here, once for each change of the reason.
      const stale = props.held ? hass.states : memory.stale;
      const reason = mapSkipReason(hass, id, stale);
      if (reason !== skipped.current && reason !== null) {
        console.debug('roborock-dashboard-card: no map: %s', reason);
      }
      skipped.current = reason;
      // A map that comes back by itself keeps its room.
      return id && reason !== null && isTemporary(reason) ? 'held' : mapPicture(hass, id, stale);
    },
    failedPictures: memory.failedPictures,
    mapShape: memory.mapShape,
    mapZoom: memory.mapZoom,
    mapView,
    pastMapShape: memory.pastMapShape,
    pastMapZoom: memory.pastMapZoom,
    entityId,
    controls:
      props.controls === false
        ? null
        : {
            ...buttons,
            cleanLabel: roomsLabel(offered, t) ?? (map === null ? t('controls.clean') : t('controls.clean_map', { map })),
            vacuumFirst,
            rooms: offered,
            starting: starting.rooms,
            cleaning,
            roomSettings: roomsShown && hasRooms
              ? {
                  ...roomSettings,
                  map: choice.grid?.payload.map ?? null,
                  names: choice.names,
                  language: hass.language,
                  starts: customStart,
                  suggest: { asking: advice.state === 'asking', failed: advice.state === 'failed', open: advice.open },
                  reset: reset.offered ? { open: reset.open, denied: !mayResetRooms(ready) } : undefined,
                }
              : null,
            suggestion:
              advice.state === 'open'
                ? {
                    ...advice,
                    names: choice.names,
                    language: hass.language,
                    modes: roomSettings.modes,
                    status: roomSettings.status,
                    read: roomSettings.read,
                    known: roomSettings.rooms.length > 0,
                    // The button that opened it waits for any other change of the rooms.
                    saving: buttons.roomValues.size > 0,
                    blocked: buttons.settingsBlocked('rooms'),
                    save: () => {
                      if (
                        advice.tooMany === 0 &&
                        roomSettings.version === roomSettings.now()?.version &&
                        buttons.chooseRooms(advice.changes)
                      ) {
                        advice.sent();
                      }
                    },
                  }
                : null,
            reset: reset.page,
            zoneSettings:
              customStart && zonesChosen && hasRooms
                ? { status: roomSettings.status, modes: roomSettings.modes, read: roomSettings.read, values: zoneSettings, choose: chooseZones }
                : null,
            settingsShown: setSettingsOnScreen,
            askMode: read.ask,
            routineList: findRoutines(hass, entityId),
            area: { ...added, send: sendArea },
            order: { ...order, offered: orderAllowed },
          },
    photoChanges: keptOf(memory.photoChanges, entityId, () => new PhotoChanges()),
  };
  // The open panel is never taken away from the user.
  const tabs = panels.filter(
    (panel) => panel.id === position.panel || (panel.shown?.(data) ?? true),
  );
  const available = (id: PanelId) => tabs.some((panel) => panel.id === id);
  // What was logged last of each tab that comes and goes.
  const logged = useRef(new Map<PanelId, boolean>());
  useEffect(() => {
    // Until the live data answers, nothing is known about them; a failure hides them.
    if (live.status === 'loading') {
      return;
    }
    for (const panel of panels.filter((one) => one.shown)) {
      const there = available(panel.id);
      if (logged.current.get(panel.id) !== there) {
        logged.current.set(panel.id, there);
        console.debug(
          'roborock-dashboard-card: the %s tab is %s',
          panel.id,
          there ? 'shown' : 'hidden',
        );
      }
    }
  });
  const nav: Nav = {
    ...position,
    available,
    open: (panel, recordId, view) => {
      if (available(panel)) {
        // The notice of Find the vacuum stays on its tab only.
        if (panel !== position.panel) {
          find.clear();
        }
        setPosition((old) => ({
          panel,
          recordId: recordId === undefined ? old.recordId : recordId,
          view: view ?? old.view,
        }));
      }
    },
  };
  // Only available panels are opened.
  const Panel = tabs.find((panel) => panel.id === position.panel)!.component;

  return (
    <div class={`shell ${form}${full ? ' full' : ''}${fixed ? ' fixed' : ''}`} ref={wrapper}>
      <header>
        <div class="name">{props.name}</div>
        <Chip class="state-pill" tone={label.work ? 'primary' : toneOf(props.state)}
          dot={props.state === 'docked' && !label.work ? 'success' : true} title={pillText}>
          <span class="pill-text">{pillText}</span>
        </Chip>
        {(findShown || live.status === 'ready') && (
          <div class="header-end">
            {findShown && <FindButton find={find} t={t} />}
            {live.status === 'ready' && (
              <div
                class={
                  live.data.battery !== null && live.data.battery <= LOW_BATTERY ? 'battery low' : 'battery'
                }
              >
                <BatteryIcon level={live.data.battery} charging={data.facts.charging === true} />
                {/* The word is for assistive technology; the percent is what shows. */}
                <span class="visually-hidden">{t('header.battery_label')} </span>
                {formatPercent(live.data.battery)}
              </div>
            )}
          </div>
        )}
      </header>
      <nav>
        {tabs.map(({ id, titleKey, icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === position.panel ? 'page' : undefined}
            onClick={() => nav.open(id)}
          >
            <Icon name={icon} />
            <span class="tab-label">{t(titleKey)}</span>
          </button>
        ))}
      </nav>
      {/* Under the tabs, on whichever is open, and not among the warnings of "Now". */}
      {findShown && find.failed && (
        <Section class="find-notice" warning role="group" aria-label={t('header.find')}>
          <WarningList warnings={[]} notices={[t('header.find_unconfirmed')]} t={t} />
        </Section>
      )}
      <div class="panel">
        {/* Keyed, because each panel has hooks of its own. */}
        <Panel
          key={position.panel}
          data={data}
          nav={nav}
          t={t}
          language={hass.language}
          form={form}
          fixed={fixed}
          full={full}
          preview={!!props.preview}
        />
      </div>
    </div>
  );
}
