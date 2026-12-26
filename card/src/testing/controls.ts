import { controlState, stationState, type Controls, type StationAction } from '../data/controls';

/** The controls of a docked vacuum whose switches are on or off as given (by action). */
export function stationControls(on: StationAction[] = [], more: Partial<Controls> = {}): Controls {
  const live = { state: null, active: false };
  const switches = (['empty', 'wash', 'dry'] as const).map((action) => ({
    action,
    entityId: `switch.${action}`,
    on: on.includes(action),
  }));
  return {
    buttons: controlState('docked', live),
    station: stationState('docked', live, switches),
    pending: new Set(),
    busy: false,
    blocked: false,
    note: null,
    notices: [],
    press: vi.fn(),
    stop: vi.fn(), justStopped: () => false, dockTask: null, dockActions: [], runDockAction: vi.fn(), pendingSettings: new Map(), disabledSettings: new Set(),
    settingsBlocked: () => false, choiceDisabled: false,
    choose: vi.fn(), chooseDevice: vi.fn(), chooseRoom: vi.fn(), chooseRooms: vi.fn(), roomValues: new Map(), roomPending: () => null,
    pendingPart: null,
    partSending: false,
    resetNotice: null,
    otherNotices: [],
    resetPart: vi.fn(), cleanActions: [], act: vi.fn(), addArea: vi.fn(),
    saveOrder: vi.fn(),
    savingOrder: false, resetRooms: vi.fn(), resettingRooms: false,
    tell: vi.fn(),
    routines: 'hidden',
    pendingRoutine: null,
    pressRoutine: vi.fn(),
    ...more,
  };
}
