// The part of Home Assistant's `hass` object the card uses.

export interface HassEntity {
  entity_id: string;
  state: string;
  /** When its state or attributes last changed (ISO text), as Home Assistant gives it. */
  last_updated?: string;
  attributes: {
    friendly_name?: string;
    entity_picture?: string;
    unit_of_measurement?: string;
    device_class?: string;
  };
}

export interface HassConnection {
  subscribeMessage<T>(
    callback: (message: T) => void,
    message: object,
    options?: { resubscribe?: boolean },
  ): Promise<() => Promise<void>>;
  /** `disconnected` fires when the connection is lost, `ready` each time it is back. */
  addEventListener(type: 'ready' | 'disconnected', listener: () => void): void;
  removeEventListener(type: 'ready' | 'disconnected', listener: () => void): void;
}

export interface Hass {
  states: Record<string, HassEntity | undefined>;
  /** The entity registry, as far as the frontend gets it. */
  entities: Record<
    string,
    {
      entity_id: string;
      platform?: string;
      device_id?: string;
      translation_key?: string;
      /** The entity's own name, without the device's. */
      name?: string | null;
      /** Whether the user or the integration hid it. */
      hidden?: boolean;
      /** `config` or `diagnostic`; missing for a plain entity. */
      entity_category?: string | null;
    }
  >;
  /** The device registry, by device id. */
  devices?: Record<string, { identifiers: [string, string][]; name?: string | null; name_by_user?: string | null } | undefined>;
  /** `time_zone` is that of Home Assistant, by its name (`Europe/Warsaw`). */
  config: { components: string[]; time_zone?: string };
  language: string;
  /** The theme in use; `darkMode` is what the user (or the system) chose. */
  themes?: { darkMode?: boolean };
  formatEntityState(state: HassEntity): string;
  callWS<T>(message: object): Promise<T>;
  /**
   * Calls a service, as the frontend's own `callService` (its fifth argument,
   * `notifyOnError`, set to false keeps the frontend's own toast away). The
   * promise rejects with Home Assistant's error, `{ code, message }`.
   */
  callService(
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: { entity_id: string | string[] },
    notifyOnError?: boolean,
    returnResponse?: boolean,
  ): Promise<unknown>;
  connection: HassConnection;
  /** False while the frontend has lost its connection; missing counts as connected. */
  connected?: boolean;
}

/**
 * The name of an entity of a vacuum's device without the device's name in front,
 * as core builds the friendly name; the vacuum's own name is the device's.
 */
export function nameOnDevice(hass: Hass, vacuumId: string, name: string): string {
  const own = hass.states[vacuumId]?.attributes.friendly_name;
  return own && name.startsWith(`${own} `) && name.length > own.length + 1 ? name.slice(own.length + 1) : name;
}

/** The first vacuum of the core Roborock integration. */
export function findVacuum(hass: Hass): string | undefined {
  return Object.values(hass.entities).find(
    ({ entity_id, platform }) => platform === 'roborock' && entity_id.startsWith('vacuum.'),
  )?.entity_id;
}

/**
 * The vacuum entity that core's Roborock integration has on a device; core makes
 * none for a wet-dry vacuum. It reads the whole registry, so keep the result
 * while `entities` is the same.
 */
export function vacuumOfDevice(entities: Hass['entities'], deviceId: string): string | undefined {
  return Object.values(entities).find(
    ({ entity_id, platform, device_id }) =>
      device_id === deviceId && platform === 'roborock' && entity_id.startsWith('vacuum.'),
  )?.entity_id;
}

const DOMAIN = 'roborock_dashboard';

/**
 * The entities whose state tells about the integration for a vacuum: the vacuum
 * entity and the integration's entities on its device. It reads the whole
 * registry, so keep the result while `entities` is the same.
 */
export function watchedEntities(entities: Hass['entities'], entityId: string): string[] {
  const device = entities[entityId]?.device_id;
  const own = Object.values(entities).filter(
    ({ platform, device_id }) => platform === DOMAIN && device && device_id === device,
  );
  return [entityId, ...own.map((entry) => entry.entity_id)];
}

/** The entities of a device, whoever made them: what `watchedEntities` is for a card of a device. */
export function entitiesOfDevice(entities: Hass['entities'], deviceId: string): string[] {
  return Object.values(entities).flatMap(({ entity_id, device_id }) => (device_id === deviceId ? [entity_id] : []));
}

/**
 * What of the integration is up for a vacuum: the loaded component, and those
 * of the watched entities that are not unavailable. Something new in this list
 * is the sign that a command which failed may work now. The component alone is
 * not enough: it counts as loaded while its setup is still being retried.
 */
export function partsUp(hass: Hass, watched: string[]): string[] {
  const up = watched.filter((id) => {
    const state = hass.states[id]?.state;
    return state !== undefined && state !== 'unavailable';
  });
  return hass.config.components.includes(DOMAIN) ? [DOMAIN, ...up] : up;
}

const NOT_CONNECTED = 'not connected';
const WAITING = 'waiting for a new state after a reconnect or a reattach';

/** Whether a reason of `mapSkipReason` passes by itself, so the map comes back. */
export function isTemporary(reason: string): boolean {
  return reason === NOT_CONNECTED || reason === WAITING;
}

/**
 * Why the picture of an image entity must not be requested now, in words for
 * the log, or null if it may. Not while the connection is lost: Home Assistant
 * is then restarting or reloading, the state is frozen, and a request for a
 * picture it does not have yet counts as a failed login there. `stale` is the
 * `states` the card held while disconnected, when the connection came back or
 * when it was detached: `connected` is true again before the states are
 * refreshed, so an entity that is still the same object there may not exist
 * yet and holds an old token.
 */
export function mapSkipReason(
  hass: Hass,
  entityId: string | null | undefined,
  stale?: Hass['states'],
): string | null {
  if (hass.connected === false) {
    return NOT_CONNECTED;
  }
  if (!entityId) {
    return 'no map entity named';
  }
  const entity = hass.states[entityId];
  if (!entity) {
    return 'the map entity is not in Home Assistant';
  }
  if (stale?.[entityId] === entity) {
    return WAITING;
  }
  if (entity.state === 'unavailable' || entity.state === 'unknown') {
    return 'the map entity is unavailable';
  }
  return entity.attributes.entity_picture ? null : 'the map entity has no picture';
}

/**
 * The picture of an image entity, to be requested now, or null (see
 * `mapSkipReason`). The url carries the entity's state (the time of its last
 * image), because `entity_picture` changes only when the access token rotates.
 */
export function mapPicture(
  hass: Hass,
  entityId: string | null | undefined,
  stale?: Hass['states'],
): { url: string; name: string } | null {
  if (mapSkipReason(hass, entityId, stale) !== null) {
    return null;
  }
  // Without a reason to skip, the entity and its picture are there.
  const { state, attributes } = hass.states[entityId!]!;
  const picture = attributes.entity_picture!;
  const url = `${picture}${picture.includes('?') ? '&' : '?'}_=${encodeURIComponent(state)}`;
  return { url, name: attributes.friendly_name || entityId! };
}

/** What the card shows of the vacuum entity; null if there is no such entity. */
export function vacuumView(
  hass: Hass,
  entityId: string,
): { name: string; state: string; stateText: string } | null {
  const entity = hass.states[entityId];
  if (!entity) {
    return null;
  }
  return {
    name: entity.attributes.friendly_name || entityId,
    state: entity.state,
    stateText: hass.formatEntityState(entity),
  };
}
