// The layers of the map as a user who touched none has them, for the tests of the panels.
import { vi } from 'vitest';
import type { MapView } from '../data/map-view';

export const mapViewOf = (more: Partial<MapView> = {}): MapView => ({
  names: true,
  obstacles: true,
  furniture: true,
  floors: true,
  dirty: true,
  cleaned: false,
  limits: false,
  setNames: vi.fn(),
  setObstacles: vi.fn(),
  setFurniture: vi.fn(),
  setFloors: vi.fn(),
  setDirty: vi.fn(),
  setCleaned: vi.fn(),
  setLimits: vi.fn(),
  ...more,
});
