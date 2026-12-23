// The settings of the dock: the request that has the integration read those that
// core does not have. The rows and their values come with the live payload
// (`device_settings`), not with the answer.
import { failed } from './client';
import type { ControlRejected } from './controls';
import type { Hass } from './hass';
import type { DeviceSettingsGroup } from './types';

export const DEVICE_SETTINGS = 'roborock_dashboard/device_settings';

/**
 * `ok`: the reads start, run already or are fresh; `busy`: that row was asked a
 * moment ago; `not_offered`: the robot has no such row.
 */
export type DeviceReadCode = 'ok' | 'busy' | 'not_offered' | 'unavailable';

/**
 * Asks for the reads (read-only) of a group, or with `row` for the one of a row
 * that was not read. Resolves to the answer, given before the reads, or to why
 * there was none.
 */
export function requestDeviceSettings(
  hass: Hass,
  entityId: string,
  group: DeviceSettingsGroup,
  row?: string,
): Promise<{ code: DeviceReadCode } | ControlRejected> {
  const message = { type: DEVICE_SETTINGS, entity_id: entityId, group, ...(row === undefined ? {} : { row }) };
  return hass.callWS<{ code: DeviceReadCode }>(message).then(
    (answer) => answer,
    (error: unknown) => ({ code: 'rejected' as const, error: failed(DEVICE_SETTINGS, error) }),
  );
}
