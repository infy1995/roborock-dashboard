// Test helpers: a stand-in for the parts of Home Assistant the card uses.
import type { PastMapView } from '../data/hooks';
import { render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { vi } from 'vitest';
import type { DashboardData } from '../card/panels';
import type { VacuumFacts } from '../data/facts';
import type { Hass, HassConnection } from '../data/hass';

export interface FakeSubscription {
  message: Record<string, unknown>;
  options: { resubscribe?: boolean } | undefined;
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<void>>>;
  /** Home Assistant confirms the subscription. */
  accept(): void;
  reject(error: unknown): void;
  /** Confirms the subscription and delivers a message. */
  send(data: unknown): void;
}

export function fakeConnection() {
  const subscriptions: FakeSubscription[] = [];
  const readyListeners = new Set<() => void>();
  const disconnectedListeners = new Set<() => void>();
  const listeners = { ready: readyListeners, disconnected: disconnectedListeners };
  const connection: HassConnection = {
    addEventListener: (type, listener) => {
      listeners[type].add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners[type].delete(listener);
    },
    subscribeMessage<T>(
      callback: (message: T) => void,
      message: object,
      options?: { resubscribe?: boolean },
    ) {
      const unsubscribe = vi.fn<() => Promise<void>>(() => Promise.resolve());
      return new Promise<() => Promise<void>>((resolve, reject) => {
        subscriptions.push({
          message: message as Record<string, unknown>,
          options,
          unsubscribe,
          accept: () => resolve(unsubscribe),
          reject,
          send: (data) => {
            resolve(unsubscribe);
            callback(data as T);
          },
        });
      });
    },
  };
  /** The newest subscription of a command. */
  const latest = (command: 'live' | 'history' | 'photos' | 'statistics'): FakeSubscription => {
    const type = `roborock_dashboard/subscribe_${command}`;
    return subscriptions.filter((s) => s.message.type === type).at(-1)!;
  };
  /** The connection came back after it was lost. */
  const reconnect = () => readyListeners.forEach((listener) => listener());
  /** The connection is lost. */
  const lose = () => disconnectedListeners.forEach((listener) => listener());
  return {
    connection,
    subscriptions,
    latest,
    reconnect,
    readyListeners,
    lose,
    disconnectedListeners,
  };
}

export const VACUUM = 'vacuum.robot';
/** The image entity of a map, as core's Roborock integration registers it. */
export const MAP = 'image.saros_10r_downstairs';

export function fakeHass(overrides: Partial<Hass> = {}): Hass {
  return {
    states: {
      [VACUUM]: { entity_id: VACUUM, state: 'cleaning', attributes: { friendly_name: 'Robot' } },
      [MAP]: {
        entity_id: MAP,
        // An image entity's state is the time of its last image.
        state: '2026-12-06T10:00:00+00:00',
        attributes: {
          friendly_name: 'Downstairs',
          entity_picture: `/api/image_proxy/${MAP}?token=test`,
        },
      },
    },
    entities: { [VACUUM]: { entity_id: VACUUM, platform: 'roborock' } },
    devices: {},
    config: { components: ['roborock_dashboard'] },
    language: 'en',
    formatEntityState: ({ state }) => state.charAt(0).toUpperCase() + state.slice(1),
    // Only the refresh of the state is answered by itself (the card sends it after a call); any other command is the test's.
    callWS: vi.fn((message: object) =>
      (message as { type?: string }).type === 'roborock_dashboard/refresh' ? Promise.resolve({ code: 'ok' }) : undefined,
    ) as unknown as Hass['callWS'],
    callService: vi.fn(() => Promise.resolve()) as Hass['callService'],
    connection: fakeConnection().connection,
    ...overrides,
  };
}

/** Of a vacuum core tells nothing about. */
export function noFacts(): VacuumFacts {
  return {
    progress: null,
    progressValue: null,
    charging: null,
    station: [],
    drying: null,
    fluidEmpty: null,
    warnings: [],
    parts: [],
    partsUnknown: true,
    partsUnread: [],
    totals: { count: null, area: null, time: null, hours: null },
    currentRoom: null,
  };
}

/** What a panel gets of the schedules on a vacuum without them, and of the map where core's picture is all there is. */
export const noSchedules = (): Pick<DashboardData, 'useSchedules' | 'schedule' | 'scheduleControls' | 'mapRooms' | 'mapDrawing'> => ({
  useSchedules: () => ({ asking: false, retry: () => {} }),
  schedule: { open: null, draft: null, offer: null },
  scheduleControls: null,
  mapRooms: { grid: null, names: {} },
  mapDrawing: { model: null, fallback: true, name: '' },
});

/** Renders into an element of the document and flushes the effects. */
export async function mount(node: ComponentChild, container?: HTMLElement): Promise<HTMLElement> {
  const target = container ?? document.body.appendChild(document.createElement('div'));
  await act(() => render(node, target));
  return target;
}

/** Runs a change, then lets promises and effects finish. */
export async function settle(change: () => void = () => {}): Promise<void> {
  await act(async () => {
    change();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * Gives every element a width of `width` px, which jsdom does not lay out, and
 * stands in for `ResizeObserver`; `set` changes the width and reports it. The
 * test undoes it with `vi.restoreAllMocks` and `vi.unstubAllGlobals`.
 */
export function stubWidth(width: number) {
  let current = width;
  const observing = new Set<() => void>();
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => current);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: () => void) {}
      observe() {
        observing.add(this.report);
      }
      disconnect() {
        observing.delete(this.report);
      }
    },
  );
  return {
    async set(next: number): Promise<void> {
      current = next;
      await act(() => observing.forEach((report) => report()));
    },
  };
}

export function texts(root: ParentNode, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((node) => node.textContent!);
}

export function button(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((node) => node.textContent === text);
}

/** One command sent with `callWS`, which the test answers when it likes. */
export interface PendingCall {
  message: Record<string, unknown>;
  resolve(data: unknown): void;
  reject(error: unknown): void;
}

/**
 * A `callWS` that answers nothing by itself: each command waits in `calls` for
 * the test to resolve or reject it, so that an answer to `record_map` (or any
 * other command) comes when the test says.
 */
export function pendingWS() {
  const calls: PendingCall[] = [];
  const callWS = <T,>(message: object) =>
    new Promise<T>((resolve, reject) => {
      calls.push({
        message: message as Record<string, unknown>,
        resolve: (data) => resolve(data as T),
        reject,
      });
    });
  return { calls, callWS: callWS as Hass['callWS'] };
}

/** What `usePastMap` gives a panel; nothing is on its way and a tap does nothing, unless `more` says so. */
export const pastMapOf = (view: PastMapView, more: { asking?: boolean; load?(): void } = {}) => ({
  view,
  asking: false,
  load: () => {},
  ...more,
});
