// The controls of the vacuum on the first path of the writes: start, pause,
// resume and the way to the dock, as calls of core's own vacuum services. Only
// a tap or a key sends anything (`press`); a mount, a re-render, a push or a
// reconnect never does, and nothing is sent again by itself.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Translate } from '../i18n';
import type { Hass } from './hass';

export type Service = 'start' | 'pause' | 'return_to_base';
/** What a button is: Clean and Resume start, End and go to the dock and To the dock return. */
export type ButtonKind = 'clean' | 'pause' | 'resume' | 'dock' | 'end';

export interface ControlButton {
  kind: ButtonKind;
  disabled: boolean;
}

/** The two places of the controls: the main action and the way to the dock. */
export interface ControlButtons {
  main: ControlButton | null;
  dock: ControlButton | null;
}

/** The service each button calls; these three are all the card calls on this path. */
export const SERVICE_OF: Readonly<Record<ButtonKind, Service>> = {
  clean: 'start',
  resume: 'start',
  pause: 'pause',
  dock: 'return_to_base',
  end: 'return_to_base',
};

/** How long a button stays pending after its call ended, if the state does not change. */
export const PENDING_MS = 10_000;

/** What of the robot's finer state the card tells apart, and whether a clean is open. */
export interface LiveState {
  /** The robot's own state name (`updating`, `emptying_the_bin`, ...); null if unknown. */
  state: string | null;
  /** Whether a clean is in progress. */
  active: boolean;
}

/** The states in which the robot works at its dock: Clean and To the dock wait. */
const DOCK_WORK = new Set([
  'emptying_the_bin',
  'washing_the_mop',
  'washing_the_mop_2',
  'attaching_the_mop',
  'detaching_the_mop',
  'back_to_dock_washing_duster',
]);

const clean = (disabled = false): ControlButton => ({ kind: 'clean', disabled });
const pause = (): ControlButton => ({ kind: 'pause', disabled: false });
const resume = (): ControlButton => ({ kind: 'resume', disabled: false });
const dock = (disabled = false): ControlButton => ({ kind: 'dock', disabled });
const end = (): ControlButton => ({ kind: 'end', disabled: false });

/**
 * The buttons core's state of the vacuum (and the robot's finer state, and
 * whether a clean is open) gives, by the gates of the Roborock app: no Clean or
 * Resume while the robot updates, or works at its dock; Pause and the way to
 * the dock where the state has them; none in an error or without a state.
 * Pending calls are applied by `useControls`.
 */
export function controlState(vacuum: string, live: LiveState): ControlButtons {
  const name = live.state;
  // No button where nothing can start, and none for a vacuum core cannot reach,
  // whatever stale live state is still held.
  if (vacuum === 'error' || vacuum === 'unavailable') {
    return { main: null, dock: null };
  }
  // Building a map can be paused, and nothing else.
  if (name === 'mapping') {
    return { main: pause(), dock: null };
  }
  // On its way to wash the mop it runs on: the running form, with Pause and no Resume.
  if (name === 'going_to_wash_the_mop') {
    return { main: pause(), dock: end() };
  }
  if (name === 'updating' || (name !== null && DOCK_WORK.has(name))) {
    return { main: clean(true), dock: dock(true) };
  }
  switch (vacuum) {
    case 'docked':
      return { main: clean(), dock: dock(true) };
    case 'idle':
      return { main: clean(), dock: dock() };
    case 'cleaning':
      return { main: pause(), dock: end() };
    case 'paused':
      // Core reports a paused return as paused as well; without a clean open
      // there is nothing to end, and Resume goes on to the dock.
      return { main: resume(), dock: live.active ? end() : null };
    case 'returning':
      return { main: pause(), dock: null };
    default:
      return { main: null, dock: null };
  }
}

/** Calls one of core's vacuum services on a vacuum; the frontend's own toast is not asked for. */
export function callVacuum(hass: Hass, entityId: string, service: Service): Promise<unknown> {
  return hass.callService('vacuum', service, {}, { entity_id: entityId }, false);
}

export interface Controls {
  /** The buttons with the pending calls applied. */
  buttons: ControlButtons;
  /** The buttons whose call waits for core's state. */
  pending: ReadonlySet<ButtonKind>;
  /** Whether any call is pending. */
  busy: boolean;
  /** Whether the vacuum is in an error: no button, and the section says when Clean comes back. */
  blocked: boolean;
  /** What a refused, failed or unconfirmed call may have done, until the state changes, the connection is ready again, or the next tap. */
  notice: string | null;
  /** The tap of a button: ignored where the button is not there or is disabled. */
  press(kind: ButtonKind): void;
}

/** Core's own answer to a robot that did not confirm: "Error while calling ...". */
const UNCONFIRMED = /^Error while calling/;
/** The code with which the websocket library rejects a call over a lost connection. */
const CONNECTION_LOST = 3;

const FAILED_KEY = {
  clean: 'controls.failed_start',
  resume: 'controls.failed_start',
  pause: 'controls.failed_pause',
  dock: 'controls.failed_dock',
  end: 'controls.failed_dock',
} as const;

/**
 * What a rejected call says. A robot that did not confirm and a connection that
 * was lost while the call was in flight may both have carried it out: the
 * notice says so. Any other error is a plain failure, without core's English
 * words; the kind of it goes to the log.
 */
function noticeOf(error: unknown, kind: ButtonKind, t: Translate): [string, string] {
  const { message, error: inner } = (error ?? {}) as { message?: unknown; error?: { code?: unknown } };
  if (typeof message === 'string' && UNCONFIRMED.test(message)) {
    return [t(FAILED_KEY[kind]), 'unconfirmed'];
  }
  if (inner?.code === CONNECTION_LOST || (typeof message === 'string' && /connection lost/i.test(message))) {
    return [t(FAILED_KEY[kind]), 'connection lost'];
  }
  return [t('controls.failed_plain'), typeof message === 'string' && message !== '' ? 'refused' : 'no reason'];
}

/** The state a call or a failure was made in: it belongs to it until core's state changes or the connection is ready again. */
interface Moment {
  state: string;
  /** The robot's finer state, '' while the live payload has not come (it may still fill in). */
  live: string;
  epoch: number;
}

interface Call extends Moment {
  id: number;
  kind: ButtonKind;
}

/** Whether the moment still holds: the same core state and connection, and the same finer state unless it was not yet known. */
function holds(moment: Moment, now: Moment): boolean {
  return (
    moment.state === now.state && moment.epoch === now.epoch && (moment.live === '' || moment.live === now.live)
  );
}

/**
 * The controls of one vacuum. A button stays pending until the state of the
 * vacuum changes, or `PENDING_MS` after its call ended; while any call is
 * pending Clean and Resume are disabled, and Pause and the way to the dock stay
 * enabled except the one whose own call is pending. Each call has its own
 * pending, its own timer and its own failure, so that two calls in flight
 * never hide one another. It lives in memory only.
 */
export function useControls(
  hass: Hass,
  entityId: string,
  state: string,
  live: LiveState,
  t: Translate,
  epoch = 0,
): Controls {
  // The state the pending calls and the notice belong to: when core's state
  // changes, or the connection is ready again, they go; a live payload that only
  // fills in the same state does not end them.
  const now: Moment = { state, live: live.state ?? '', epoch };
  const [calls, setCalls] = useState<Call[]>([]);
  const [failure, setFailure] = useState<(Moment & { text: string }) | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const counter = useRef(0);
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );
  const moment = `${now.state}/${now.live}/${now.epoch}`;
  useEffect(() => {
    // What no longer holds goes for good, so that it does not come back with the state.
    setCalls((old) => (old.every((call) => holds(call, now)) ? old : old.filter((call) => holds(call, now))));
    setFailure((old) => (old && !holds(old, now) ? null : old));
    // The robot's finer state that fills in after a call was made is adopted once, so that a later change of it ends the call.
    if (now.live !== '') {
      setCalls((old) =>
        old.some((call) => call.live === '')
          ? old.map((call) => (call.live === '' && holds(call, now) ? { ...call, live: now.live } : call))
          : old,
      );
      setFailure((old) => (old && old.live === '' && holds(old, now) ? { ...old, live: now.live } : old));
    }
  }, [moment]);

  const kinds = new Set(calls.filter((call) => holds(call, now)).map((call) => call.kind));
  const base = controlState(state, live);
  const busy = kinds.size > 0;
  const buttons: ControlButtons = {
    main: base.main && {
      ...base.main,
      disabled: base.main.kind === 'pause' ? kinds.has('pause') : base.main.disabled || busy,
    },
    dock: base.dock && {
      ...base.dock,
      disabled: base.dock.disabled || kinds.has('dock') || kinds.has('end'),
    },
  };

  const latest = useRef({ buttons, hass, entityId, now, t, calls });
  latest.current = { buttons, hass, entityId, now, t, calls };

  const press = (pressed: ButtonKind) => {
    const now = latest.current;
    const there = [now.buttons.main, now.buttons.dock].find((button) => button?.kind === pressed);
    if (!there || there.disabled) {
      return;
    }
    const mine: Call = { ...now.now, id: ++counter.current, kind: pressed };
    setFailure(null);
    setCalls((old) => [...old, mine]);
    const service = SERVICE_OF[pressed];
    console.debug('roborock-dashboard-card: control %s: calling vacuum.%s', pressed, service);
    const drop = () => setCalls((old) => old.filter((call) => call.id !== mine.id));
    callVacuum(now.hass, now.entityId, service).then(
      () => {
        console.debug('roborock-dashboard-card: control %s: answered', pressed);
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          drop();
        }, PENDING_MS);
        timers.current.add(timer);
      },
      (error: unknown) => {
        const [text, why] = noticeOf(error, pressed, now.t);
        console.debug('roborock-dashboard-card: control %s: failed (%s)', pressed, why);
        // Nothing is sent again; the buttons follow core's state.
        const alive = latest.current.calls.some((call) => call.id === mine.id);
        drop();
        // Only where it was made: a call that was dropped meanwhile (the vacuum left
        // its state, or the connection came back) says nothing now.
        if (alive) {
          setFailure({ ...mine, text });
        }
      },
    );
  };

  return {
    buttons,
    pending: kinds,
    busy,
    blocked: state === 'error',
    notice: failure && holds(failure, now) ? failure.text : null,
    press,
  };
}

/**
 * The name of the current map where the vacuum has several (core registers an
 * image entity for each map of its device), else null: Clean then names only
 * what it cleans. The device's name before the map's, as core builds the
 * entity's name, is left out.
 */
export function mapName(hass: Hass, entityId: string, mapEntity: string | null | undefined): string | null {
  const device = hass.entities[entityId]?.device_id;
  const maps = Object.values(hass.entities).filter(
    (entry) =>
      entry.platform === 'roborock' && entry.entity_id.startsWith('image.') && !!device && entry.device_id === device,
  );
  const name = mapEntity ? hass.states[mapEntity]?.attributes.friendly_name : undefined;
  if (maps.length < 2 || !name) {
    return null;
  }
  const own = hass.states[entityId]?.attributes.friendly_name;
  return own && name.startsWith(`${own} `) && name.length > own.length + 1 ? name.slice(own.length + 1) : name;
}
