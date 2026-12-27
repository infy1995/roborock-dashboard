// The panels of the card. A new panel is a folder under panels/ and an entry
// here; panels get their data ready and never see `hass`.
import type { FunctionComponent } from 'preact';
import type { AddedArea } from '../data/added-area';
import type { Controls } from '../data/controls';
import type { DeviceReads, SettingsGroup } from '../data/device-settings';
import type { VacuumFacts } from '../data/facts';
import type { Loadable, PastMapAsked } from '../data/hooks';
import type { RecordDrawing } from '../data/record-drawing';
import type { RoomGrid } from '../data/map-rooms';
import type { MapView } from '../data/map-view';
import type { PhotoChanges } from '../data/photo-changes';
import type { ScheduleControls, ScheduleKeep, ScheduleOffer, SchedulePanel, ScheduleReads } from '../data/schedules';
import type {
  CleaningPayload,
  DeviceSettingsGroup,
  HistoryPayload,
  LivePayload,
  PastMapPayload,
  PhotosPayload,
  RecordPayload,
  ScheduleEntry,
  StatisticsPayload,
} from '../data/types';
import type { Routine } from '../data/routines';
import type { MessageKey, Translate } from '../i18n';
import { HistoryPanel } from '../panels/history';
import { NowPanel } from '../panels/now';
import { PhotosPanel } from '../panels/photos';
import { ScheduleTab } from '../panels/schedule';
import { SettingsPanel } from '../panels/settings';
import type { CleanOrder } from '../data/order';
import type { LegendMemory } from '../ui/dirty-places';
import type { MapDrawingState } from '../ui/drawn-map';
import type { Form } from '../ui/form';
import type { Picture, ShapeMemory } from '../ui/map-picture';
import type { Suggestion } from '../ui/room-advice';
import type { RoomChoice } from '../ui/room-choice';
import type { RoomReset } from '../ui/room-reset';
import type { RoomsShown, ZonesShown } from '../ui/room-settings';
import type { IconName } from '../ui/icons';
import type { ZoomMemory } from '../ui/zoom-store';

/**
 * The controls of the vacuum, with the text of Clean (what it cleans, the map
 * where there are several), the cleaning settings to show (null without them or
 * without a state of the vacuum), and where to tell whether they can be seen,
 * which lets the card read the mode.
 */
export type PanelControls = Controls & {
  cleanLabel: string;
  /** The days since the last clean, where the vacuum could start to mop and vacuuming first is worth a word; else null. */
  vacuumFirst?: number | null;
  cleaning: CleaningPayload | null;
  /** The settings of each room, where the card shows them (in Customize); else null. */
  roomSettings: RoomsShown | null;
  /** The settings of the drawn zones, where Clean starts them with their own (in Customize); else null. */
  zoneSettings: ZonesShown | null;
  /** The suggestion for the rooms while it is open. */
  suggestion: Suggestion | null;
  /** The deletion of the settings of the rooms while its page is open. */
  reset: RoomReset | null;
  settingsShown(shown: boolean): void;
  /** A tap on the mode not read yet: the card asks the vacuum once more. */
  askMode(): void;
  /** What Clean cleans: the whole home or the rooms chosen on the map. */
  rooms: RoomChoice;
  /** The rooms a tap on Clean sent, until the robot's own come (`useStartingRooms`). */
  starting: readonly number[];
  /** The routines of the vacuum (`findRoutines`); `routines` of the controls says whether they are offered. */
  routineList: readonly Routine[];
  /** The area being drawn to add to the clean that runs; `send` sends the one shown, once, on a tap. */
  area: AddedArea & { send(): void };
  /** The cleaning order and its editor; `offered` while the editor may be opened. */
  order: CleanOrder & { offered: boolean };
};

export type PanelId = 'now' | 'schedule' | 'history' | 'photos' | 'settings';

/** What the card keeps of the tab Schedule of a vacuum, in memory only. */
export interface ScheduleMemory extends ScheduleKeep {
  /** What the form may offer, as told last; null until then. */
  offer: ScheduleOffer | null;
  /**
   * The clean just saved, until the list has it: it stays open though the answer came first.
   * `entries`: the list as first drawn after the answer; the next one decides.
   */
  saved?: { id: string; entries?: readonly ScheduleEntry[] } | null;
}

export interface DashboardData {
  live: Loadable<LivePayload>;
  history: Loadable<HistoryPayload>;
  /**
   * The state of the vacuum in words, as the pill says it (what the dock does, else Home Assistant's
   * words), but a clean that is open on the dock is only unfinished: the pill says that it is docked.
   */
  stateText: string | null;
  /** A clean that runs is away from its place (a trip to the dock, the dock's work); missing counts as false. */
  away?: boolean;
  /** What core's own entities say about the vacuum and its dock. */
  facts: VacuumFacts;
  /** Adds older cleans to `history`. */
  loadMore(): void;
  /** Asks for `history` again, after older cleans could not be loaded. */
  retryMore(): void;
  /**
   * A hook: call it as one. With `ask` false the integration answers from its
   * history alone; otherwise it may ask the robot, which only a clean that the
   * user opened allows.
   */
  useRecord(recordId: number, ask?: boolean): Loadable<RecordPayload>;
  /**
   * A hook: call it as one. The map of an opened clean, from its `past_map`;
   * the integration is asked for it, which may make it ask the robot, only with
   * `ask` while `past` says pending (once), and on a tap (`load`).
   */
  usePastMap(recordId: number, past: PastMapPayload | undefined, ask: boolean): PastMapAsked;
  /**
   * A hook: call it as one. The kept map of a record as the card draws it, asked once
   * while `wanted`, which says that a map of it is kept; the robot is never asked.
   */
  useRecordDrawing(recordId: number, wanted: boolean): RecordDrawing;
  /** The controls; null (or missing) where the card option `controls: false` hides them. */
  controls?: PanelControls | null;
  /** The vacuum the card shows, which what is kept by clean is kept under. */
  entityId: string;
  /**
   * A hook: call it as one. Has the integration read the settings of the open
   * group that core does not have, once for each group it is given while the panel is
   * `visible`, again as it comes back on screen and on a new connection, and asks
   * for one row on a tap; the values come with `live`.
   */
  useDeviceSettings(group: DeviceSettingsGroup, visible: boolean): DeviceReads;
  /** The group of Settings chosen last, by vacuum, kept for the life of the card. */
  settingsGroups: Map<string, SettingsGroup>;
  /** What `legendRows` keeps of the legend of the dirty places, for the life of the card. */
  legendMemory: LegendMemory;
  /**
   * A hook: call it as one. Has the integration read the schedules while `panel`
   * shows them, null while it does not; they come with `live`.
   */
  useSchedules(panel: SchedulePanel | null): ScheduleReads;
  /** Kept by vacuum for the life of the card; a panel that changes it draws itself again. */
  schedule: ScheduleMemory;
  /** The switches of the schedules and Delete; null where the card option `controls: false` hides them. */
  scheduleControls: ScheduleControls | null;
  /** The rooms of the current map, also with the controls hidden; no grid while they are not known. */
  mapRooms: { grid: RoomGrid | null; names: Record<string, string> };
  /**
   * A hook: call it as one. The list is subscribed while the caller lives; a
   * higher `retries` subscribes anew.
   */
  usePhotos(retries?: number): Loadable<PhotosPayload>;
  /**
   * A hook: call it as one. The figures of the cleans, subscribed while `wanted`; what
   * came before stays without it. It asks the robot for nothing.
   */
  useStatistics(wanted: boolean): Loadable<StatisticsPayload>;
  /** Stars or unstars a photo; resolves to null, or to the code of a refusal. */
  starPhoto(uid: string, starred: boolean): Promise<string | null>;
  /** Deletes a photo for good; resolves to null, or to the code of a refusal. */
  deletePhoto(uid: string): Promise<string | null>;
  /**
   * Asks for the photo of an obstacle on the map, which may make the integration
   * ask the robot: only for a tap of the user. Resolves to a link to show once,
   * or to the code of a refusal.
   */
  obstaclePhoto(uid: string): Promise<{ url: string } | { code: string }>;
  /**
   * Asks for the photos of a patrol at one place of its map, which may make the
   * integration ask the robot: only for a tap of the user. Resolves to their links,
   * or to the code of a refusal.
   */
  patrolPhotos(recordId: number, place: number): Promise<{ urls: string[] } | { code: string }>;
  /** The current map as the card draws it; core's picture (`mapPicture`) only takes its place (ui/drawn-map.tsx: `mapOnPage`). */
  mapDrawing: MapDrawingState;
  /**
   * The picture to show for an image entity; `held` while it must not be asked
   * for but comes back by itself (not connected, states not refreshed yet); null
   * without an entity or a picture.
   */
  mapPicture(entityId: string | null | undefined): Picture | 'held' | null;
  /** The urls of pictures that failed to load, kept for the life of the card. */
  failedPictures: Set<string>;
  /** The shape of the map shown last, kept for the life of the card. */
  mapShape: ShapeMemory;
  /** How far each map is zoomed in, and where, kept for the life of the card. */
  mapZoom: ZoomMemory;
  /** Which layers the map of Now shows, and their switches. */
  mapView: MapView;
  /** The shape of the kept map of a past clean shown last, apart from `mapShape`. */
  pastMapShape: ShapeMemory;
  /** How far the kept maps are zoomed in, in memory only and apart from `mapZoom`. */
  pastMapZoom: ZoomMemory;
  /** The photo changes on their way and the refused ones, kept for the life of the card. */
  photoChanges: PhotoChanges;
}

/** What the panel History shows, chosen by its switch (panels/history/view.tsx). */
export type HistoryView = 'cleans' | 'patrols' | 'statistics';

export interface Nav {
  panel: PanelId;
  recordId: number | null;
  /** The view of History chosen last; it may not be offered any more. */
  view: HistoryView;
  /** Whether the card has the panel. */
  available(panel: PanelId): boolean;
  /**
   * Shows a panel; nothing happens without the panel. A record id opens that
   * record, null closes the opened one, and without the argument it stays. So does
   * the view of History, without `view`.
   */
  open(panel: PanelId, recordId?: number | null, view?: HistoryView): void;
}

export interface PanelProps {
  data: DashboardData;
  nav: Nav;
  t: Translate;
  language: string;
  /** The layout the width of the card has room for. */
  form: Form;
  /** True in a panel view whose columns scroll on their own. */
  fixed?: boolean;
  /** True in a wide card with room for the three columns of "Now" (from 1300 px of content). */
  full?: boolean;
  /** True while the card is shown in the card editor or picker. */
  preview?: boolean;
}

export interface PanelDef {
  id: PanelId;
  titleKey: MessageKey;
  /** The icon before the label of its tab. */
  icon: IconName;
  component: FunctionComponent<PanelProps>;
  /**
   * Whether the card has a tab for it now; always, if left out. The open panel
   * stays, whatever this says.
   */
  shown?(data: DashboardData): boolean;
}

export const PANELS: readonly PanelDef[] = [
  { id: 'now', titleKey: 'panel.now', icon: 'now', component: NowPanel },
  {
    id: 'schedule',
    titleKey: 'panel.schedule',
    icon: 'schedule',
    component: ScheduleTab,
    shown: ({ live }) => live.status === 'ready' && !!live.data.schedules && live.data.schedules.status !== 'app',
  },
  { id: 'history', titleKey: 'panel.history', icon: 'history', component: HistoryPanel },
  {
    id: 'photos',
    titleKey: 'panel.photos',
    icon: 'photos',
    component: PhotosPanel,
    shown: ({ live }) => live.status === 'ready' && live.data.has_photos_tab === true,
  },
  {
    id: 'settings',
    titleKey: 'tab.settings',
    icon: 'settings',
    component: SettingsPanel,
    // Always with something in it: the parts.
    shown: ({ live }) => live.status === 'ready',
  },
];
