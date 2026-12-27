import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { newMapViewMemory, useMapView, type MapView, type MapViewMemory } from './map-view';

const VACUUM = 'vacuum.demo';
const KEY = 'roborock-dashboard-card:map-view:vacuum.demo';

let view: MapView;
let debug: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
const lines = () => debug.mock.calls.map((call) => call.join(' '));

function Probe({ entity, memory }: { entity: string; memory: MapViewMemory }) {
  view = useMapView(entity, memory);
  return null;
}
const show = (memory = newMapViewMemory(), entity = VACUUM) => mount(<Probe entity={entity} memory={memory} />);
const on = () => ({ names: view.names, obstacles: view.obstacles, furniture: view.furniture, floors: view.floors, dirty: view.dirty, cleaned: view.cleaned, limits: view.limits });
/** What the browser keeps, as it is until the user says otherwise. */
const KEPT = { names: true, obstacles: true, furniture: true, floors: true, dirty: true, limits: false };
const USUAL = { ...KEPT, cleaned: false };

beforeEach(() => {
  localStorage.clear();
  debug = vi.fn<(...args: unknown[]) => void>();
  vi.spyOn(console, 'debug').mockImplementation(debug);
});
afterEach(() => vi.restoreAllMocks());

describe('the layers of the map', () => {
  it('are all but When cleaned and the zones until the user says otherwise', async () => {
    await show();
    expect(on()).toEqual(USUAL);
    expect(localStorage).toHaveLength(0);
  });

  it('stay hidden after a reload, by vacuum', async () => {
    await show();
    await act(() => view.setObstacles(false));
    expect(on()).toEqual({ ...USUAL, obstacles: false });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ ...KEPT, obstacles: false });
    expect(lines()).toEqual(['roborock-dashboard-card: map layers: %s %s obstacles off']);
    await show();
    expect(view.obstacles).toBe(false);
    await show(newMapViewMemory(), 'vacuum.other');
    expect(view.obstacles).toBe(true);
  });

  it.each([
    ['furniture', 'setFurniture'],
    ['floors', 'setFloors'],
    ['dirty', 'setDirty'],
  ] as const)('keep the switch of the %s in the browser', async (layer, set) => {
    await show();
    await act(() => view[set](false));
    expect(on()).toEqual({ ...USUAL, [layer]: false });
    expect(lines()).toEqual([`roborock-dashboard-card: map layers: %s %s ${layer} off`]);
    await show();
    expect(on()).toEqual({ ...USUAL, [layer]: false });
  });

  it('show what a choice kept by an older version says nothing of', async () => {
    localStorage.setItem(KEY, '{"names":false,"obstacles":true,"limits":true}');
    await show();
    expect(on()).toEqual({ ...USUAL, names: false, limits: true });
  });

  it('leave nothing in the storage once all are as usual again', async () => {
    await show();
    await act(() => view.setNames(false));
    await act(() => view.setNames(true));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(view.names).toBe(true);
  });

  it('keep what another card of the same vacuum hid or showed meanwhile', async () => {
    const memory = newMapViewMemory();
    await show(memory);
    const first = view;
    await show();
    const second = view;
    await act(() => first.setNames(false));
    await act(() => second.setObstacles(false));
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ ...KEPT, names: false, obstacles: false });
    // Shown again by the second one: the first one, which hid them, does not hide them again.
    await act(() => second.setNames(true));
    await act(() => second.setObstacles(true));
    expect(localStorage).toHaveLength(0);
    await act(() => second.setLimits(true));
    await act(() => first.setObstacles(false));
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ ...KEPT, obstacles: false, limits: true });
    await show(memory);
    expect(on()).toEqual({ ...USUAL, obstacles: false, limits: true });
  });

  it('keep what was hidden here when the storage has no room for it', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('no', 'QuotaExceededError');
    });
    await show();
    await act(() => view.setNames(false));
    await act(() => view.setObstacles(false));
    expect(on()).toEqual({ ...USUAL, names: false, obstacles: false });
  });

  it('keep the no-go zones and walls on once the user turned them on', async () => {
    await show();
    await act(() => view.setLimits(true));
    expect(lines()).toEqual(['roborock-dashboard-card: map layers: %s %s limits on']);
    await show();
    expect(on()).toEqual({ ...USUAL, limits: true });
    // What an earlier version of the card stored says nothing of them.
    localStorage.setItem(KEY, '{"names":false,"obstacles":true}');
    await show();
    expect(on()).toEqual({ ...USUAL, names: false });
  });

  it('do not keep When cleaned: off after a reload, on for another tab of the card', async () => {
    const memory = newMapViewMemory();
    await show(memory);
    await act(() => view.setCleaned(true));
    expect(localStorage).toHaveLength(0);
    await show(memory);
    expect(view.cleaned).toBe(true);
    await act(() => view.setCleaned(false));
    expect(view.cleaned).toBe(false);
    await act(() => view.setCleaned(true));
    await show();
    expect(view.cleaned).toBe(false);
  });

  it.each([
    ['no JSON', '{', true, true],
    ['null', 'null', true, true],
    ['a list', '[false]', true, true],
    ['a switch of another type', '{"names":"off","obstacles":false}', true, false],
    ['one it lacks', '{"names":false}', false, true],
  ])('take a damaged value as the usual one: %s', async (_, stored, names, obstacles) => {
    localStorage.setItem(KEY, stored);
    await show();
    expect(on()).toEqual({ ...USUAL, names, obstacles });
  });

  it('stay in memory where the browser has no storage, which is logged once', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    const memory = newMapViewMemory();
    await show(memory);
    await act(() => view.setObstacles(false));
    await show(memory);
    expect(view.obstacles).toBe(false);
    expect(lines().filter((line) => line.includes('cannot be stored'))).toEqual([
      'roborock-dashboard-card: the choice of the map layers cannot be stored: %s SecurityError',
    ]);
  });
});
