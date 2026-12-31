/// <reference types="vite/client" />
// The demo of the card for wet-dry vacuums: its recorded scenarios (scenarios/wet-dry-*,
// see the README there), moved to the demo's time, and the fake `hass` that sends them.
import type { Hass, HassConnection } from '../src/data/hass';
import { LOST_MS } from './fake-hass';

interface Snapshot {
  /** The name of the vacuum in Home Assistant. */
  vacuum: string;
  /** What the integration sent, one payload per frame. */
  frames: { now: number }[];
  /** What it answered to the two commands for the recorded cleans. */
  history: object;
  statistics: object;
}

const FRAMES = import.meta.glob<Snapshot>('./scenarios/wet-dry-*/frames.json', { eager: true, import: 'default' });

/** The label of each by its folder. */
export const WET_DRY_SCENARIOS = {
  'wet-dry-docked': 'Wet-dry: docked',
  'wet-dry-sponge': 'Wet-dry: docked, the sponge mode',
  'wet-dry-standby': 'Wet-dry: off the dock without a clean',
  'wet-dry-cleaning': 'Wet-dry: cleaning',
  'wet-dry-off-dock': 'Wet-dry: off the dock in a clean',
  'wet-dry-asleep': 'Wet-dry: asleep in a pause',
  'wet-dry-self-clean': 'Wet-dry: self-cleaning',
  'wet-dry-drying': 'Wet-dry: drying',
  'wet-dry-after-break': 'Wet-dry: after a break',
  'wet-dry-not-told': 'Wet-dry: back after a break, its state not told yet',
  'wet-dry-no-connection': 'Wet-dry: no connection',
  'wet-dry-error': 'Wet-dry: an error',
  'wet-dry-no-clean': 'Wet-dry: no clean yet',
  'wet-dry-no-self-clean': 'Wet-dry: no self-clean after the clean',
  'wet-dry-schedule': 'Wet-dry: a schedule waits after the clean',
  'wet-dry-self-clean-unknown': 'Wet-dry: self-clean not known',
  'wet-dry-history': 'Wet-dry: ten weeks of cleans',
  'wet-dry-timed': 'Wet-dry: a model without suction and water',
  'wet-dry-unknown-model': 'Wet-dry: a model the card does not know',
  'wet-dry-by-hand': 'Wet-dry: used by hand',
} as const;
export type WetDryScenario = keyof typeof WET_DRY_SCENARIOS;
export const isWetDry = (name: string): name is WetDryScenario => Object.hasOwn(WET_DRY_SCENARIOS, name);

/** The recorded folders, which are these scenarios. */
export const RECORDED_WET_DRY = Object.keys(FRAMES).map((path) => path.split('/')[2]);

/**
 * The fields that hold a time, in seconds; `mode` and the like are numbers too. The days of the
 * statistics are text of the same names, and stay as they were recorded.
 */
const TIMES = ['now', 'last_seen', 'phase_since', 'at', 'from', 'start', 'end', 'lifted', 'since', 'waits_until', 'planned'];

/** A copy of a payload with its times `by` seconds later. */
function moved(value: unknown, by: number, field = ''): unknown {
  // The value of a setting: the hours of the screen are no times.
  if (field === 'value') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => moved(item, by));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moved(item, by, key)]));
  }
  return typeof value === 'number' && TIMES.includes(field) ? value + by : value;
}

export const WET_DRY_DEVICE = 'demo-wet-dry';
/** How long the demo waits for a vacuum that confirms nothing. */
const SILENT_MS = 2000;

export function createFakeWetDry(scenario: WetDryScenario, report: (text: string) => void) {
  const { vacuum, frames, history, statistics } = FRAMES[`./scenarios/${scenario}/frames.json`];
  // So that the first frame is that of now.
  const by = Math.round(Date.now() / 1000) - frames[0].now;
  let frame = 0;
  let lost = false;
  /** How many first messages are on their way. */
  let coming = 0;
  const pushes = new Set<() => void>();
  const listeners = { ready: new Set<() => void>(), disconnected: new Set<() => void>() };

  const connection: HassConnection = {
    addEventListener: (type, listener) => void listeners[type].add(listener),
    removeEventListener: (type, listener) => void listeners[type].delete(listener),
    subscribeMessage: <T,>(callback: (message: T) => void, message: object) => {
      report(JSON.stringify(message));
      if (lost) {
        return Promise.reject({ error: { code: 3 } });
      }
      const push = () => callback(moved(frames[frame], by) as T);
      pushes.add(push);
      coming += 1;
      setTimeout(() => {
        coming -= 1;
        push();
      });
      return Promise.resolve(() => {
        pushes.delete(push);
        return Promise.resolve();
      });
    },
  };

  /** What it asks of the record: that of the first frame, all in one page. */
  const recorded: Record<string, object> = {
    'roborock_dashboard/wet_dry_devices': { devices: [WET_DRY_DEVICE] },
    'roborock_dashboard/wet_dry_history': history,
    'roborock_dashboard/wet_dry_statistics': statistics,
  };

  /**
   * The card may ask only which vacuums there are and what is recorded of one, and ask something of the dock or change a
   * setting, which the vacuum never confirms here.
   */
  const callWS = <T,>(message: object): Promise<T> => {
    const { type } = message as { type: string };
    return Object.hasOwn(recorded, type)
      ? Promise.resolve(moved(recorded[type], by) as T)
      : type === 'roborock_dashboard/wet_dry_control'
      ? new Promise((resolve) => {
          report(JSON.stringify(message));
          setTimeout(() => resolve({ code: 'timeout' } as T), SILENT_MS);
        })
      : Promise.reject(new Error(`the card for wet-dry vacuums asked ${type}`));
  };
  const hass = (language: string): Hass => ({
    states: {},
    entities: {},
    devices: { [WET_DRY_DEVICE]: { identifiers: [], name: vacuum } },
    config: { components: ['roborock', 'roborock_dashboard'] },
    language,
    formatEntityState: ({ state }) => state,
    callWS,
    callService: (domain, service) => Promise.reject(new Error(`the card for wet-dry vacuums called ${domain}.${service}`)),
    connection,
  });

  function next(): void {
    frame = Math.min(frame + 1, frames.length - 1);
    pushes.forEach((push) => push());
  }

  function loseConnection(returned: () => void): void {
    lost = true;
    pushes.clear();
    report(`connection lost; back in ${LOST_MS / 1000} s`);
    listeners.disconnected.forEach((listener) => listener());
    setTimeout(() => {
      lost = false;
      report('connection back (ready)');
      listeners.ready.forEach((listener) => listener());
      returned();
    }, LOST_MS);
  }

  return { hass, next, loseConnection, coming: () => coming };
}
