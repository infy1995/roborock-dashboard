// The websocket commands of the integration (docs/websocket.md).
import type { Hass, HassConnection } from './hass';
import type { HistoryPayload, LivePayload, RecordPayload } from './types';

export const SUBSCRIBE_LIVE = 'roborock_dashboard/subscribe_live';
export const SUBSCRIBE_HISTORY = 'roborock_dashboard/subscribe_history';
export const RECORD = 'roborock_dashboard/record';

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

function failed(command: string, error: unknown, handlers: Handlers<never>): void {
  const code = errorCode(error);
  console.debug('roborock-dashboard-card: %s failed: %s', command, code);
  handlers.error(code);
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
function subscribe<T>(
  connection: HassConnection,
  message: { type: string; entity_id: string; limit?: number },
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
        failed(message.type, error, handlers);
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
        failed(RECORD, error, handlers);
      }
    },
  );
  return () => {
    ended = true;
  };
}
