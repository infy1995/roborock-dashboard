// The websocket commands of the integration (docs/websocket.md).
import type { Hass, HassConnection } from './hass';
import type {
  HistoryPayload,
  LivePayload,
  PastMapPayload,
  PhotosPayload,
  RecordPayload,
  StatisticsPayload,
} from './types';

export const SUBSCRIBE_LIVE = 'roborock_dashboard/subscribe_live';
export const SUBSCRIBE_HISTORY = 'roborock_dashboard/subscribe_history';
export const SUBSCRIBE_STATISTICS = 'roborock_dashboard/subscribe_statistics';
export const RECORD = 'roborock_dashboard/record';
export const SUBSCRIBE_PHOTOS = 'roborock_dashboard/subscribe_photos';
export const PHOTO_UPDATE = 'roborock_dashboard/photo_update';
export const PHOTO_DELETE = 'roborock_dashboard/photo_delete';
export const OBSTACLE_PHOTO = 'roborock_dashboard/obstacle_photo';
export const PATROL_PHOTOS = 'roborock_dashboard/patrol_photos';
export const RECORD_MAP = 'roborock_dashboard/record_map';

export interface Handlers<T> {
  data(payload: T): void;
  error(code: string): void;
}

/** The code reported for a command that a lost connection rejected. */
export const CONNECTION_LOST = 'connection_lost';
/** `ERR_CONNECTION_LOST` of home-assistant-js-websocket. */
const ERR_CONNECTION_LOST = 3;
/**
 * Codes that say Home Assistant was not there to answer: the integration is not
 * loaded, or the connection was lost.
 */
export const AWAY: readonly string[] = ['unknown_command', CONNECTION_LOST];

/**
 * The code of a rejected command; messages are not shown or logged. Home
 * Assistant's rejection is `{ code }`. For a lost connection
 * home-assistant-js-websocket makes up a whole result, `{ error: { code } }`,
 * or rejects with the bare number.
 */
function errorCode(error: unknown): string {
  const rejection = error as { code?: unknown; error?: { code?: unknown } } | null | undefined;
  const code = typeof error === 'number' ? error : (rejection?.code ?? rejection?.error?.code);
  if (code === ERR_CONNECTION_LOST) {
    return CONNECTION_LOST;
  }
  return typeof code === 'string' || typeof code === 'number' ? String(code) : 'unknown';
}

/** Logs a rejected command and returns its code. */
export function failed(command: string, error: unknown): string {
  const code = errorCode(error);
  console.debug('roborock-dashboard-card: %s failed: %s', command, code);
  return code;
}

/**
 * Subscribes until the returned function is called, which also ends a
 * subscription that Home Assistant has not confirmed yet. Nothing is delivered
 * after that.
 *
 * The connection is told not to renew the subscription after it was lost: a
 * renewal that Home Assistant rejects, as it does while the integration is not
 * loaded yet, would be dropped without a word. The hooks subscribe anew.
 */
export function subscribe<T>(
  connection: HassConnection,
  message: { type: string; limit?: number } & ({ entity_id: string } | { device_id: string }),
  handlers: Handlers<T>,
): () => void {
  let ended = false;
  let answered = false;
  const subscription = connection.subscribeMessage<T>(
    (payload) => {
      if (!ended) {
        handlers.data(payload);
      }
    },
    message,
    { resubscribe: false },
  );
  subscription.then(
    () => {
      answered = true;
    },
    (error: unknown) => {
      answered = true;
      if (!ended) {
        handlers.error(failed(message.type, error));
      }
    },
  );
  return () => {
    ended = true;
    if (!answered) {
      // It is ended once Home Assistant confirms it. A lost connection rejects it
      // instead, and then there is nothing to end.
      console.debug('roborock-dashboard-card: ending %s before it was confirmed', message.type);
    }
    // A rejected subscription has nothing to end.
    subscription.then(
      (unsubscribe) =>
        unsubscribe().catch((error: unknown) => {
          console.debug(
            'roborock-dashboard-card: unsubscribing %s failed: %s',
            message.type,
            errorCode(error),
          );
        }),
      () => {},
    );
  };
}

export function subscribeLive(
  connection: HassConnection,
  entityId: string,
  handlers: Handlers<LivePayload>,
): () => void {
  return subscribe(connection, { type: SUBSCRIBE_LIVE, entity_id: entityId }, handlers);
}

export function subscribeHistory(
  connection: HassConnection,
  entityId: string,
  limit: number,
  handlers: Handlers<HistoryPayload>,
): () => void {
  return subscribe(connection, { type: SUBSCRIBE_HISTORY, entity_id: entityId, limit }, handlers);
}

export function subscribeStatistics(
  connection: HassConnection,
  entityId: string,
  handlers: Handlers<StatisticsPayload>,
): () => void {
  return subscribe(connection, { type: SUBSCRIBE_STATISTICS, entity_id: entityId }, handlers);
}

export function subscribePhotos(
  connection: HassConnection,
  entityId: string,
  handlers: Handlers<PhotosPayload>,
): () => void {
  return subscribe(connection, { type: SUBSCRIBE_PHOTOS, entity_id: entityId }, handlers);
}

/**
 * Sends a change of one photo. Resolves to null once it is made, else to the
 * code it was refused with; the photo is not logged.
 */
function change(
  hass: Hass,
  message: { type: string; entity_id: string; uid: string; starred?: boolean },
): Promise<string | null> {
  return hass.callWS(message).then(
    () => null,
    (error: unknown) => failed(message.type, error),
  );
}

export function updatePhoto(
  hass: Hass,
  entityId: string,
  uid: string,
  starred: boolean,
): Promise<string | null> {
  return change(hass, { type: PHOTO_UPDATE, entity_id: entityId, uid, starred });
}

export function deletePhoto(hass: Hass, entityId: string, uid: string): Promise<string | null> {
  return change(hass, { type: PHOTO_DELETE, entity_id: entityId, uid });
}

/**
 * Asks for the photo of an obstacle on the map. Resolves to its link, or to the
 * code the command was refused with; neither is logged.
 */
export function requestObstaclePhoto(
  hass: Hass,
  entityId: string,
  uid: string,
): Promise<{ url: string } | { code: string }> {
  return hass.callWS<{ url: string }>({ type: OBSTACLE_PHOTO, entity_id: entityId, uid }).then(
    ({ url }) => ({ url }),
    (error: unknown) => ({ code: failed(OBSTACLE_PHOTO, error) }),
  );
}

/**
 * Asks for the photos of a patrol at one place of its map, by the place's position
 * in `photos` of the map. Resolves to their links, or to the code the command was
 * refused with; neither is logged, nor the patrol or the place.
 */
export function requestPatrolPhotos(
  hass: Hass,
  entityId: string,
  recordId: number,
  place: number,
): Promise<{ urls: string[] } | { code: string }> {
  return hass
    .callWS<{ urls: string[] }>({ type: PATROL_PHOTOS, entity_id: entityId, record: recordId, point: place })
    .then(
      ({ urls }) => ({ urls }),
      (error: unknown) => ({ code: failed(PATROL_PHOTOS, error) }),
    );
}

/**
 * Asks for one record. The returned function drops the answer. With `fetch` the
 * integration may read what it lacks from the robot, and answers only then;
 * without it, it answers from its history alone.
 */
export function requestRecord(
  hass: Hass,
  entityId: string,
  recordId: number,
  handlers: Handlers<RecordPayload>,
  fetch = true,
): () => void {
  let ended = false;
  const message = {
    type: RECORD,
    entity_id: entityId,
    record_id: recordId,
    // Left out when true, which is the default of the command.
    ...(fetch ? {} : { fetch: false }),
  };
  hass.callWS<RecordPayload>(message).then(
    (payload) => {
      if (!ended) {
        handlers.data(payload);
      }
    },
    (error: unknown) => {
      if (!ended) {
        handlers.error(failed(RECORD, error));
      }
    },
  );
  return () => {
    ended = true;
  };
}

/**
 * Asks for the map of a past clean. With `fetch` the integration may read it
 * from the robot, which only a clean that the user opened allows; without it,
 * it answers from what it keeps. Resolves to the map's status as the record
 * holds it, or to the code the command was refused with; the clean is not logged.
 */
export function requestRecordMap(
  hass: Hass,
  entityId: string,
  recordId: number,
  fetch = true,
): Promise<PastMapPayload | { code: string }> {
  const message = {
    type: RECORD_MAP,
    entity_id: entityId,
    record_id: recordId,
    // Left out when true, which is the default of the command.
    ...(fetch ? {} : { fetch: false }),
  };
  return hass.callWS<PastMapPayload>(message).then(
    (payload) => payload,
    (error: unknown) => ({ code: failed(RECORD_MAP, error) }),
  );
}
