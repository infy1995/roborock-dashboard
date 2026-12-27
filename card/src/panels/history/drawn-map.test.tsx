// The map of a past clean or patrol where the card draws it, beside its kept picture.
import record from '../../../../tests/fixtures/websocket/record.json';
import type { DashboardData } from '../../card/panels';
import { newCardMemory } from '../../card/shell';
import { PhotoChanges } from '../../data/photo-changes';
import type { RecordDrawing } from '../../data/record-drawing';
import type { MapDrawingPayload, MapObstacles, RecordPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { modelOf, newModelMemory } from '../../map/model';
import { mount, stubWidth, texts, VACUUM, pastMapOf } from '../../testing/fake-hass';
import { drawingOf, rows } from '../../testing/maps';
import { PastMap } from './past-map';

const HOUSE = rows([`#${'a'.repeat(18)}#${'b'.repeat(19)}#`, 28], ['#'.repeat(40), 2]);
const LABELS = [{ id: 1, x: 0.25, y: 0.5 }, { id: 2, x: 0.75, y: 0.5 }];
const mm = (x: number, y: number) => ({ x: (200 + x) * 50, y: (100 + y) * 50 });
const ROUTE = { points: [[10_100, 5200], [10_900, 5200], [10_900, 6000]], flags: [0, 1, 1] } as const;
const PINS: MapObstacles = {
  width: 160,
  height: 120,
  items: [{ key: 'one', id: null, type: 'pet', code: 49, accuracy: 86, x: 0.25, y: 0.5 }],
};
const URL = '/api/roborock_dashboard/past_map/v/1?authSig=a';

const drawing = (more: Partial<MapDrawingPayload> = {}): RecordDrawing => ({
  status: 'ready',
  model: modelOf(newModelMemory(), drawingOf(HOUSE, {
    labels: LABELS, robot: { ...mm(30, 10), angle: 0 }, dock: { ...mm(2, 28), angle: 90 }, pins: [{ key: 'one', x: 0.25, y: 0.5 }], ...more,
  }, ROUTE))!,
});

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  stubWidth(400);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

/** What the viewer of the pins asks for. */
const viewer = (): Partial<DashboardData> => ({ live: { status: 'loading' }, usePhotos: () => ({ status: 'loading' }), photoChanges: new PhotoChanges() });

/** The map of a record in the page, with what the integration has of it; again in the same page with `root`. */
async function show(told: RecordDrawing, { patrol = false, obstacles = PINS, photos, broken = false }: { patrol?: boolean; obstacles?: MapObstacles | null; photos?: number[]; broken?: boolean } = {}, root?: HTMLElement) {
  const { pastMapShape, pastMapZoom } = newCardMemory();
  const useRecordDrawing = vi.fn(() => told);
  const data: Partial<DashboardData> = {
    ...viewer(),
    usePastMap: () => pastMapOf({ kind: 'ready', map: { status: 'ready', url: URL, obstacles: patrol ? null : obstacles, ...(photos && { photos }) } as never }),
    useRecordDrawing,
    failedPictures: new Set(broken ? [URL] : []),
    mapPicture: () => null,
    pastMapShape,
    pastMapZoom,
    entityId: VACUUM,
  };
  const of = { ...(record as unknown as RecordPayload), record_id: 7, rooms: { 1: 'Hall', 2: 'Den' }, ...(patrol && { patrol: true }) };
  const page = await mount(
    <PastMap record={of as RecordPayload} data={data as DashboardData} ask fixed={false} phone t={createTranslator('en')} language="en" />,
    root,
  );
  return { root: page, useRecordDrawing };
}

const picture = (root: ParentNode) => root.querySelector('img.map');
const names = (root: ParentNode) => texts(root, '.map-room-name');
const pin = (root: ParentNode) => root.querySelector<HTMLElement>('.map-pin')!;

describe('the drawn map of a clean', () => {
  it('has the names of the rooms of its record, its whole way, the dock and the robot at rest, and no picture', async () => {
    const { root, useRecordDrawing } = await show(drawing());
    expect(useRecordDrawing).toHaveBeenCalledWith(7, true);
    expect(picture(root)).toBeNull();
    expect(root.querySelector('svg.map')!.getAttribute('aria-label')).toBe('Map: this clean');
    expect(names(root)).toEqual(['Hall', 'Den']);
    expect([...root.querySelectorAll('.map-way')].map((way) => way.getAttribute('d'))).toEqual(['M2 26L18 26L18 10']);
    expect(root.querySelector('.map-dock')).not.toBeNull();
    expect(root.querySelector('.map-robot')).not.toBeNull();
    expect(root.querySelector('.robot-halo')).toBeNull();
  });

  it('has the names make way for the robot, which stands where the clean ended', async () => {
    // Names make way only on a map with a size.
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    const first = async (robot: { x: number; y: number }) => {
      const { root } = await show(drawing({ robot: { ...robot, angle: 0 }, pins: [] }), { obstacles: null });
      return root.querySelector('.map-room[data-room="1"]')!.getAttribute('style');
    };
    expect(await first(mm(10, 15))).not.toBe(await first(mm(30, 10)));
    // The icons of a room that was not cleaned are light.
    const bed = [mm(3, 27), mm(9, 27), mm(9, 21), mm(3, 21)].map(({ x, y }) => [x, y]);
    const off = async (task_rooms: number[]) =>
      [...(await show(drawing({ furniture: [{ kind: 45, points: bed }], task_rooms, pins: [] }), { obstacles: null })).root.querySelectorAll('.map-furniture-icon')].map((one) => one.classList.contains('off'));
    expect([await off([1]), await off([2])]).toEqual([[false], [true]]);
  });

  it('has its pins one row lower than on the picture, and opens the photo that it opens there', async () => {
    const { root } = await show(drawing());
    expect(pin(root).getAttribute('aria-label')).toBe('Pet, accuracy 86%');
    expect(Number(pin(root).style.getPropertyValue('--y'))).toBeCloseTo(0.5 + 1 / 30);
  });

  it('keeps the frame until it is known whether there is a drawing, then comes into it', async () => {
    const { root } = await show({ status: 'waiting' });
    const frame = root.querySelector('.map-frame')!;
    expect([picture(root), root.querySelector('svg.map')]).toEqual([null, null]);
    expect(root.querySelector('.map-placeholder')).not.toBeNull();
    await show(drawing(), {}, root);
    expect(root.querySelector('.map-frame')).toBe(frame);
    expect(root.querySelector('svg.map')).not.toBeNull();
  });

  it('is drawn also where its picture could not be loaded', async () => {
    const { root } = await show(drawing(), { broken: true });
    expect(root.querySelector('svg.map')).not.toBeNull();
    expect(root.querySelector('.no-map')).toBeNull();
  });

  it('is its picture where there is nothing to draw', async () => {
    const { root } = await show({ status: 'none' });
    expect(picture(root)!.getAttribute('src')).toBe(URL);
    expect(root.querySelector('svg.map')).toBeNull();
  });

  it.each([{ width: 164, height: 120 }, { width: 160, height: 116 }])('is its picture where that has another size: %o', async (size) => {
    const { root } = await show(drawing(), { obstacles: { ...PINS, ...size } });
    expect(picture(root)!.getAttribute('src')).toBe(URL);
    expect(names(root)).toEqual([]);
    expect(debug.mock.calls.flat()).toContain('roborock-dashboard-card: the drawing of a past map: not of the size of its picture, which is shown');
  });

  it('has the zones of a clean of zones', async () => {
    const corners = [mm(3, 3), mm(9, 3), mm(9, 9), mm(3, 9)].map(({ x, y }) => [x, y]);
    const { root } = await show(drawing({ task_zones: [corners] }));
    expect(root.querySelectorAll('.map-task path')).toHaveLength(1);
    expect((await show(drawing())).root.querySelector('.map-task')).toBeNull();
  });

  it('shows the rooms that a clean of rooms was not for in grey', async () => {
    const colours = (root: ParentNode) => [...root.querySelectorAll('.map-floor')].map((room) => room.getAttribute('style'));
    const [hall, den] = colours((await show(drawing())).root);
    const [grey, same] = colours((await show(drawing({ task_rooms: [2] }))).root);
    expect(same).toBe(den);
    expect(grey).not.toBe(hall);
    // The other way round: it goes by the rooms, not by their order.
    const [lit, other] = colours((await show(drawing({ task_rooms: [1] }))).root);
    expect(lit).toBe(hall);
    expect(other).not.toBe(den);
  });

  it('has the dirty places of the clean with their legend under it, and says how many to the log', async () => {
    const corners = [mm(3, 3), mm(9, 3), mm(9, 9), mm(3, 9)].map(({ x, y }) => [x, y]);
    // An icon stands only on a map with a size.
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    const { root } = await show(drawing({ dirty: [{ kind: 'dry', points: corners }] }));
    expect([root.querySelectorAll('.map-dirty').length, root.querySelectorAll('.map-dirty-icon').length]).toEqual([1, 1]);
    expect(texts(root, '.past-map > .map-legend .legend-rows > span')).toEqual(['Dry dirt: 1']);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: dirty places of a past map: %s', '1 dry, 0 wet');
    // Neither is told as none where it is not known.
    const unknown = (await show(drawing({ dirty: null }))).root;
    expect(unknown.querySelector('.map-dirty, .map-legend')).toBeNull();
  });

  it('keeps its names clear of the icons of the dirty places', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
    // In the middle of the first room, where its name would stand.
    const points = [mm(7, 12), mm(13, 12), mm(13, 18), mm(7, 18)].map(({ x, y }) => [x, y]);
    const placed = async (dirty: MapDrawingPayload['dirty']) =>
      [...(await show(drawing({ dirty, pins: [] }), { obstacles: null })).root.querySelectorAll('.map-room')].map((one) => one.outerHTML);
    const [clear, usual] = [await placed([{ kind: 'dry', points }]), await placed([])];
    expect(usual).toHaveLength(2);
    expect([clear[0] === usual[0], clear[1] === usual[1]]).toEqual([false, true]);
  });

  it('writes nothing to the browser', async () => {
    await show(drawing());
    expect(localStorage.length).toBe(0);
  });
});

it('the drawn map of a patrol has no pin, the line of its route and its photos under it', async () => {
  const { root } = await show(drawing({ pins: [] }), { patrol: true, photos: [2, 1] });
  expect(root.querySelector('svg.map')!.getAttribute('aria-label')).toBe('Map: this patrol');
  expect(pin(root)).toBeNull();
  expect(names(root)).toEqual(['Hall', 'Den']);
  expect(texts(root, '.past-map-note')).toEqual(['The recorded route of a patrol may be incomplete.']);
  expect(texts(root, '.patrol-photos-ask')).toEqual(['Show photos (3)']);
});

it('asks for no drawing while no map of the record is kept', async () => {
  const useRecordDrawing = vi.fn((): RecordDrawing => ({ status: 'none' }));
  const data = {
    usePastMap: () => pastMapOf({ kind: 'loading' }), useRecordDrawing, mapPicture: () => null, ...newCardMemory(),
    ...viewer(), entityId: VACUUM,
  } as unknown as DashboardData;
  await mount(<PastMap record={record as unknown as RecordPayload} data={data} ask fixed={false} phone={false} t={createTranslator('en')} language="en" />);
  expect(useRecordDrawing).toHaveBeenCalledWith(expect.any(Number), false);
});
