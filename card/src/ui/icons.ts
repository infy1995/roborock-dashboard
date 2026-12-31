// The icons of the card: one glyph for each meaning, of Material Design Icons or, where
// it has no good one, drawn by us (`own-icons.ts`), so that the same thing looks the same
// wherever it appears. The glyphs of the obstacle kinds (`kinds.ts`) are not used here for
// anything else, but for the cone, which is an obstacle in general in both. Only the paths
// imported here reach the bundle.
import {
  mdiAirFilter,
  mdiAlertCircleOutline,
  mdiAlertOutline,
  mdiAutoFix,
  mdiBatteryAlertVariantOutline,
  mdiBatteryClockOutline,
  mdiCalendarClock,
  mdiCameraOutline,
  mdiChartBar,
  mdiCheck,
  mdiCheckCircleOutline,
  mdiChevronDown,
  mdiChevronLeft,
  mdiChevronRight,
  mdiCircleMedium,
  mdiClockOutline,
  mdiClose,
  mdiCloseThick,
  mdiCogOutline,
  mdiDebugStepOver,
  mdiDeleteOutline,
  mdiDoorOpen,
  mdiEyeOutline,
  mdiFitToScreenOutline,
  mdiFormatListNumbered,
  mdiFullscreen,
  mdiGestureTapButton,
  mdiFlagCheckered,
  mdiHistory,
  mdiGrain,
  mdiHomeImportOutline,
  mdiImageMultipleOutline,
  mdiInformationOutline,
  mdiLayersOutline,
  mdiLightningBolt,
  mdiMapMarker,
  mdiMapMarkerRadius,
  mdiMinus,
  mdiPause,
  mdiPencil,
  mdiPlay,
  mdiPlayCircleOutline,
  mdiPlaylistPlay,
  mdiPlus,
  mdiPlusThick,
  mdiRefresh,
  mdiReplay,
  mdiShapeRectanglePlus,
  mdiRobotVacuum,
  mdiRobotVacuumVariant,
  mdiShimmer,
  mdiSigma,
  mdiSkipNext,
  mdiSofaOutline,
  mdiSprayBottle,
  mdiStar,
  mdiStarOutline,
  mdiSteering,
  mdiStop,
  mdiTextureBox,
  mdiTimerOutline,
  mdiToolboxOutline,
  mdiTrafficCone,
  mdiTuneVariant,
  mdiTuneVerticalVariant,
  mdiVacuum,
  mdiVacuumOutline,
  mdiVectorSquare,
  mdiVolumeHigh,
  mdiWater,
  mdiWaterOff,
  mdiWaterOutline,
  mdiWeatherNight,
  mdiWrenchClock,
  mdiWrenchOutline,
} from '@mdi/js';
import {
  ownCarpets,
  ownDockBrush,
  ownDustEmpty,
  ownFloors,
  ownMainBrush,
  ownMopDry,
  ownMopWash,
  ownRoute,
  ownSideBrush,
  ownStation,
  ownStrainer,
  ownTimeline,
  ownTray,
  ownWetDry,
} from './own-icons';

/** The glyph of each meaning; no two meanings share one. */
export const ICONS = {
  // Tabs, and the sections they open.
  now: mdiRobotVacuum,
  schedule: mdiCalendarClock,
  timeOfDay: mdiClockOutline,
  history: mdiHistory,
  photos: mdiImageMultipleOutline,
  settings: mdiCogOutline,
  // The header's button that makes the robot say where it is, and the section of
  // the app's routines.
  find: mdiMapMarkerRadius,
  target: mdiMapMarker,
  bolt: mdiLightningBolt,
  routines: mdiPlaylistPlay,
  // What a clean has.
  currentClean: mdiPlayCircleOutline,
  // What a clean does: the section Clean, and What of a scheduled one. The triangle of
  // `start` stands only on what starts the vacuum, and at the step of a start.
  cleaning: mdiSprayBottle,
  start: mdiPlay,
  pause: mdiPause,
  area: mdiTextureBox,
  time: mdiTimerOutline,
  timeline: ownTimeline,
  mopWash: ownMopWash,
  dustEmpty: ownDustEmpty,
  // Leaving the place being cleaned for the next one, also as a step of the timeline, as `pause`.
  skip: mdiSkipNext,
  // The station's third action, and the Stop of each of its actions.
  mopDry: ownMopDry,
  stop: mdiStop,
  station: ownStation,
  // The wet-dry vacuum itself: its tab and what it has of its own (the glyphs of a vacuum cleaner are `suction` and `vacuumCarpets`).
  wetDryVacuum: ownWetDry,
  // On the way to the dock: To the dock, and End and go to the dock. The dock itself is `station`.
  toDock: mdiHomeImportOutline,
  warning: mdiAlertOutline,
  // A specific case of a warning (FRONTEND rule 11), in the warning colour.
  lowBattery: mdiBatteryAlertVariantOutline,
  completed: mdiCheckCircleOutline,
  finish: mdiFlagCheckered,
  // A plain notice where something is not there, as "No map".
  info: mdiInformationOutline,
  // A step of the timeline that has no icon of its own.
  step: mdiCircleMedium,
  totals: mdiSigma,
  // The cleans of each week or month (panels/history/statistics.tsx).
  overTime: mdiChartBar,
  // When each room was cleaned, not its settings (`rooms`).
  roomStats: mdiSofaOutline,
  // The errors of many cleans, not one that is there now (`warning`).
  errors: mdiAlertCircleOutline,
  // When the parts are due, not what is left of them (`parts`).
  partDates: mdiWrenchClock,
  // The parts of the robot and of its dock.
  parts: mdiWrenchOutline,
  filter: mdiAirFilter,
  mainBrush: ownMainBrush,
  sideBrush: ownSideBrush,
  sensor: mdiEyeOutline,
  dockBrush: ownDockBrush,
  strainer: ownStrainer,
  // The tray that a dock has in the place of the strainer.
  tray: ownTray,
  // The viewer and the map.
  zoomIn: mdiPlus,
  zoomOut: mdiMinus,
  zoomFit: mdiFitToScreenOutline,
  // The action "Add to favorites"; `favorite`, filled, is the mark of a starred
  // photo and of the Favorites filter (FRONTEND rule 11).
  star: mdiStarOutline,
  favorite: mdiStar,
  // Opens the photo shown beside the grid in the large viewer.
  openLarge: mdiFullscreen,
  delete: mdiDeleteOutline,
  close: mdiClose,
  // Directions: back to the previous (the way back of an opened clean, the
  // previous photo), on to the next (a row that opens, the next photo).
  previous: mdiChevronLeft,
  next: mdiChevronRight,
  // A setting row that is open: a tap closes its choice.
  collapse: mdiChevronDown,
  // The cleaning settings of the Clean section: the mode, the suction, the mop
  // water (not a wash of the mop, `mopWash`), and the passes and the route.
  cleaningMode: mdiTuneVariant,
  // The program of the dock of a wet-dry vacuum: its self-clean and its drying.
  dockProgram: mdiTuneVerticalVariant,
  suction: mdiVacuumOutline,
  water: mdiWaterOutline,
  route: ownRoute,
  // The settings of each room (ui/room-settings.tsx), not the area of a clean (`area`).
  rooms: mdiDoorOpen,
  // What the card suggests for them (ui/room-advice.tsx).
  suggest: mdiAutoFix,
  // The one set of settings of the drawn zones (ui/room-settings.tsx), not the drawing of them.
  zoneSettings: mdiVectorSquare,
  // A setting that was not read: a tap on its row asks for it again.
  readAgain: mdiRefresh,
  // The jobs of the dock that look after itself and the vacuum (Maintenance).
  maintenance: mdiToolboxOutline,
  // The groups of Settings beside the dock (`station`), and their sections: vacuuming
  // carpets (not the suction, `suction`), driving, thorough cleaning, avoiding obstacles.
  carpets: ownCarpets,
  floors: ownFloors,
  vacuumCarpets: mdiVacuum,
  driving: mdiSteering,
  thorough: mdiShimmer,
  avoiding: mdiDebugStepOver,
  // The group of the vacuum itself (not the tab "Now", `now`), and its sections: sound
  // and voice, buttons and lights, the battery (its charge is ui/battery.tsx), quiet hours.
  vacuum: mdiRobotVacuumVariant,
  sound: mdiVolumeHigh,
  buttons: mdiGestureTapButton,
  battery: mdiBatteryClockOutline,
  quiet: mdiWeatherNight,
  // The group of the camera, and its section of recognizing obstacles, which is also the one of the
  // obstacles of the last cleans: an obstacle in general, as in `kinds.ts` (FRONTEND rule 11). Its
  // photos have the icon of the tab, `photos`.
  camera: mdiCameraOutline,
  recognition: mdiTrafficCone,
  // A room chosen on the map that has no place in the cleaning order
  // (ui/room-choice.tsx), what is kept (Save of the order), and the value a setting
  // has in its list (ui/setting-list.tsx).
  chosen: mdiCheck,
  // The layers of the map (ui/map-layers.tsx).
  layers: mdiLayersOutline,
  // Where the vacuum may not mop (ui/map-limits.tsx).
  noMop: mdiWaterOff,
  // A dirty place on the map and in its legend (ui/dirty-places.tsx).
  dryDirt: mdiGrain,
  wetDirt: mdiWater,
  // A new thing of a list; the thin plus is that of the zoom.
  add: mdiPlusThick,
  // The cleaning order of the rooms (ui/order-section.tsx), and starting it over.
  order: mdiFormatListNumbered,
  restart: mdiReplay,
  // The zones of a zone clean (ui/zone-editor.tsx): a new zone, the editing of the
  // zones on a phone (full screen), and the removal of one zone, which is not the
  // Close of a dialog.
  addZone: mdiShapeRectanglePlus,
  editZones: mdiPencil,
  removeZone: mdiCloseThick,
} as const satisfies Record<string, string>;

/** What an icon can mean. */
export type IconName = keyof typeof ICONS;
