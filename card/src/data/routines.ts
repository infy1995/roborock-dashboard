// The routines of the Roborock app, as core has them: a button of each on the
// vacuum's device, which `useControls` presses on a tap. Core's button runs the
// routine through Roborock's cloud; the card only presses it.
import { controlState, type LiveState } from './controls';
import { nameOnDevice, type Hass } from './hass';

export interface Routine {
  entityId: string;
  /** The routine's name, as Home Assistant has it. */
  name: string;
}

/**
 * The routines of one vacuum, in the registry's order: core's buttons on its
 * device that have neither a translation key nor a category, which every other
 * button of core's has. A hidden one, one without a state and an unavailable one
 * (as a routine deleted in the app is) are left out; a state `unknown` only says
 * that the button was never pressed.
 */
export function findRoutines(hass: Hass, vacuumId: string): Routine[] {
  const device = hass.entities[vacuumId]?.device_id;
  if (!device) {
    return [];
  }
  return Object.values(hass.entities).flatMap((entry) => {
    const { entity_id: entityId } = entry;
    const state = hass.states[entityId];
    if (
      entry.platform !== 'roborock' ||
      !entityId.startsWith('button.') ||
      entry.device_id !== device ||
      entry.translation_key ||
      entry.entity_category ||
      entry.hidden ||
      !state ||
      state.state === 'unavailable'
    ) {
      return [];
    }
    const name = entry.name || nameOnDevice(hass, vacuumId, state.attributes.friendly_name || entityId);
    return [{ entityId, name }];
  });
}

/** Whether the routines are offered, and whether they wait. */
export type RoutinesState = 'hidden' | 'enabled' | 'disabled';

/**
 * Offered where Clean offers What to clean: the vacuum docked or idle with no
 * clean open. They wait where Clean waits for the robot's work (the dock, an
 * update, a map being built); a call that is pending is added by `useControls`.
 */
export function routinesState(vacuum: string, live: LiveState): RoutinesState {
  const { main } = controlState(vacuum, live);
  // None for a vacuum that cannot be reached, nor in an error (another state).
  if ((vacuum !== 'docked' && vacuum !== 'idle') || live.open || !main) {
    return 'hidden';
  }
  return main.kind === 'clean' && !main.disabled ? 'enabled' : 'disabled';
}

/** Presses a routine's button; the frontend's own toast is not asked for. */
export function callRoutine(hass: Hass, entityId: string): Promise<unknown> {
  return hass.callService('button', 'press', {}, { entity_id: entityId }, false);
}
