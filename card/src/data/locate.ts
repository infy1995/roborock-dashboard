// Find the vacuum: core's `vacuum.locate`, on a tap only. It stands outside the
// pending of the controls (data/controls.ts): it changes nothing of the robot's
// work, so no button waits for it, and no refresh of ours follows it, as core
// reads the robot's state itself after the command.
import { useRef, useState } from 'preact/hooks';
import type { Hass } from './hass';

/** Makes the robot say where it is; the frontend's own toast is not asked for. */
export function callLocate(hass: Hass, entityId: string): Promise<unknown> {
  return hass.callService('vacuum', 'locate', {}, { entity_id: entityId }, false);
}

export interface Locate {
  /** Whether the call has not settled yet (core's refresh is inside it): no second one is sent. */
  pending: boolean;
  /** Whether the last call was rejected, until the next one or `clear`. */
  failed: boolean;
  press(): void;
  clear(): void;
}

/** The find of one vacuum; another vacuum starts anew. */
export function useLocate(hass: Hass, entityId: string): Locate {
  // Of which vacuum they are, so that another one has neither.
  const [state, setState] = useState({ entityId, pending: false, failed: false });
  const own = state.entityId === entityId ? state : { entityId, pending: false, failed: false };
  // The vacuums with a call on its way, set at once: a second tap before the next render finds it.
  const sending = useRef(new Set<string>());
  const latest = useRef({ hass, entityId });
  latest.current = { hass, entityId };

  const press = () => {
    const { hass: at, entityId: vacuum } = latest.current;
    if (sending.current.has(vacuum)) {
      return;
    }
    sending.current.add(vacuum);
    setState({ entityId: vacuum, pending: true, failed: false });
    console.debug('roborock-dashboard-card: find: calling vacuum.locate');
    const settled = (failed: boolean) => {
      sending.current.delete(vacuum);
      // Unless a tap on another vacuum has taken the state meanwhile.
      setState((old) => (old.entityId === vacuum ? { entityId: vacuum, pending: false, failed } : old));
    };
    callLocate(at, vacuum).then(
      () => {
        console.debug('roborock-dashboard-card: find: answered');
        settled(false);
      },
      () => {
        // Core's words are not logged, only that it was not confirmed.
        console.debug('roborock-dashboard-card: find: not confirmed');
        settled(true);
      },
    );
  };
  const clear = () => setState((old) => (old.failed ? { ...old, failed: false } : old));
  return { pending: own.pending, failed: own.failed, press, clear };
}
