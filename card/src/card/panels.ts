// The panels of the card. A new panel is a folder under panels/ and an entry
// here; panels get their data ready and never see `hass`.
import type { FunctionComponent } from 'preact';
import type { Loadable } from '../data/hooks';
import type { HistoryPayload, LivePayload, RecordPayload } from '../data/types';
import type { MessageKey, Translate } from '../i18n';
import { HistoryPanel } from '../panels/history';
import { NowPanel } from '../panels/now';
import type { Form } from '../ui/form';
import type { Picture, ShapeMemory } from '../ui/map-picture';
import type { ZoomMemory } from '../ui/zoom-store';

export type PanelId = 'now' | 'history';

export interface DashboardData {
  live: Loadable<LivePayload>;
  history: Loadable<HistoryPayload>;
  /** The state of the vacuum in Home Assistant's words. */
  stateText: string | null;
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
}

export interface Nav {
  panel: PanelId;
  recordId: number | null;
  /** Whether the card has the panel. */
  available(panel: PanelId): boolean;
  /**
   * Shows a panel; nothing happens without the panel. A record id opens that
   * record, null closes the opened one, and without the argument it stays.
   */
  open(panel: PanelId, recordId?: number | null): void;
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
}

export interface PanelDef {
  id: PanelId;
  titleKey: MessageKey;
  component: FunctionComponent<PanelProps>;
}

export const PANELS: readonly PanelDef[] = [
  { id: 'now', titleKey: 'panel.now', component: NowPanel },
  { id: 'history', titleKey: 'panel.history', component: HistoryPanel },
];
