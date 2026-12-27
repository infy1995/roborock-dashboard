// The area added to a clean that runs, while it is drawn: kept in the robot's
// mm, so that a new grid of the same map leaves it in its place of the home.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { mount } from '../testing/fake-hass';
import { EMPTY_ZONE, HOUSE, HOUSE_FRAME, houseGrid, ROOM_ZONE, THIN_ZONE } from '../testing/zones';
import { useAddedArea, type AddedArea } from './added-area';
import { gridOf, type RoomGrid } from './map-rooms';
import type { MapFrame } from './types';
import { areaMm, zoneFrame, zoneOfMm, zoneSize, type Zone } from './zones';

/** The house once the map grew by 1 m to the left and 0.5 m at the top: the same cells, moved. */
const GROWN_FRAME: MapFrame = { a: 9000, b: 0, c: 19000, d: 0, e: -6500, f: 26550 };
const ROW = 'a20' + 'b80a80';
const GROWN = gridOf({
  ...HOUSE,
  version: 'v2',
  width: 180,
  height: 130,
  cells: 'a1800' + ROW.repeat(60) + 'a20c160'.repeat(60),
  frame: GROWN_FRAME,
})!;
/** Another floor. */
const UPSTAIRS = gridOf({ ...HOUSE, map: 1, version: 'v9' })!;

describe('an area in the robot’s mm', () => {
  it('is the cells of the zone, and back again', () => {
    expect(areaMm(HOUSE_FRAME, ROOM_ZONE)).toEqual([20800, 23100, 22800, 25500]);
    for (const zone of [ROOM_ZONE, EMPTY_ZONE, THIN_ZONE, [0, 0, 1, 1]] as Zone[]) {
      const back = zoneOfMm(HOUSE_FRAME, areaMm(HOUSE_FRAME, zone))!;
      back.forEach((edge, index) => expect(edge).toBeCloseTo(zone[index], 9));
    }
  });

  it('stands in the same place of the home on another frame', () => {
    const mm = areaMm(HOUSE_FRAME, ROOM_ZONE);
    const zone = zoneOfMm(GROWN_FRAME, mm)!;
    expect(zone).not.toEqual(ROOM_ZONE);
    expect(areaMm(GROWN_FRAME, zone)).toEqual(mm);
    expect(zoneSize(GROWN_FRAME, zone)).toEqual({ width: 2000, height: 2400 });
  });

  it('is cut to the picture, and none off it', () => {
    expect(areaMm(HOUSE_FRAME, zoneOfMm(HOUSE_FRAME, [19000, 23100, 22000, 27000])!)).toEqual([20000, 23100, 22000, 26100]);
    expect(zoneOfMm(HOUSE_FRAME, [18000, 23100, 20000, 25500])).toBeNull();
    expect(zoneOfMm(HOUSE_FRAME, [20800, 26100, 22800, 27000])).toBeNull();
  });
});

describe('useAddedArea', () => {
  let area: AddedArea;
  let root: HTMLElement;
  function Probe({ grid = houseGrid, open = true }: { grid?: RoomGrid | null; open?: boolean }) {
    area = useAddedArea(grid, zoneFrame(grid), open);
    return null;
  }
  const again = (props: Parameters<typeof Probe>[0] = {}) => act(() => render(<Probe {...props} />, root));
  const lines = () => vi.mocked(console.debug).mock.calls.map((call) => call.join(' '));
  const MM = [20800, 23100, 22800, 25500];

  beforeEach(async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    root = await mount(<Probe />);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });
  const drawn = async (zone: Zone = ROOM_ZONE) => {
    await act(() => area.start());
    await act(() => area.set(zone));
  };

  it('draws nothing until it is started, then one zone, until it is cancelled', async () => {
    expect([area.drawing, area.ready, area.zone, area.closed]).toEqual([false, false, null, null]);
    await act(() => area.set(ROOM_ZONE));
    expect(area.drawing).toBe(false);
    await act(() => area.start());
    expect([area.drawing, area.ready, area.zone]).toEqual([true, true, null]);
    await act(() => area.set(ROOM_ZONE));
    expect(areaMm(HOUSE_FRAME, area.zone!)).toEqual(MM);
    await act(() => area.set(null));
    expect([area.drawing, area.zone]).toEqual([true, null]);
    await act(() => area.cancel());
    expect([area.drawing, area.closed]).toEqual([false, null]);
    await act(() => area.start());
    expect(area.zone).toBeNull();
  });

  it('takes no zone that was drawn on the grid of before', async () => {
    await drawn();
    const { set } = area;
    await again({ grid: GROWN });
    const shown = area.zone;
    await act(() => set(EMPTY_ZONE));
    expect(area.zone).toEqual(shown);
    await act(() => area.set(EMPTY_ZONE));
    expect(area.zone).not.toEqual(shown);
  });

  it('does not start without the grid or its frame', async () => {
    for (const grid of [null, gridOf({ ...HOUSE, frame: { ...HOUSE_FRAME, a: 0 } })]) {
      await again({ grid });
      await act(() => area.start());
      expect(area.drawing).toBe(false);
    }
  });

  it('says why the integration would refuse it', async () => {
    await drawn();
    expect(area.problem).toBeNull();
    await act(() => area.set(THIN_ZONE));
    expect(area.problem).toBe('too_small');
    await act(() => area.set(EMPTY_ZONE));
    expect(area.problem).toBe('outside_map');
  });

  it('covers the same mm on a new version with another frame', async () => {
    await drawn();
    const before = area.zone;
    await again({ grid: GROWN });
    expect(area.zone).not.toEqual(before);
    expect(areaMm(GROWN_FRAME, area.zone!)).toEqual(MM);
    expect([area.ready, area.problem]).toEqual([true, null]);
  });

  it('draws nothing while the grid is missing, and has the area again with the new one', async () => {
    await drawn();
    await again({ grid: null });
    expect([area.drawing, area.ready, area.zone, area.problem]).toEqual([true, false, null, null]);
    // Nor is one taken then: its place would be a guess.
    await act(() => area.set(THIN_ZONE));
    await again({ grid: GROWN });
    expect([area.ready, areaMm(GROWN_FRAME, area.zone!)]).toEqual([true, MM]);
  });

  it('closes on another map, already in that drawing, and says so until the next start', async () => {
    await drawn();
    await again({ grid: null });
    await again({ grid: UPSTAIRS });
    expect([area.drawing, area.ready, area.zone, area.closed]).toEqual([false, false, null, 'map_changed']);
    await again({ grid: houseGrid });
    expect([area.drawing, area.closed]).toEqual([false, 'map_changed']);
    await act(() => area.start());
    expect([area.drawing, area.zone, area.closed]).toEqual([true, null, null]);
    expect(lines()).toContain('roborock-dashboard-card: added area: the drawing closed; %s another map');
  });

  it('closes as the clean ends, also without the grid', async () => {
    await drawn();
    await again({ grid: null, open: false });
    expect([area.drawing, area.closed]).toEqual([false, 'clean_ended']);
    await again();
    expect(area.drawing).toBe(false);
    expect(lines()).toContain('roborock-dashboard-card: added area: the drawing closed; %s the clean has ended');
  });

  it('logs its opening, its waiting and its closing, and no place', async () => {
    await drawn();
    await again({ grid: null });
    await again();
    await act(() => area.cancel());
    const said = lines().filter((line) => line.includes('added area'));
    expect(said).toEqual([
      'roborock-dashboard-card: added area: the drawing opened',
      'roborock-dashboard-card: added area: waits for the rooms of the map; nothing is drawn',
      'roborock-dashboard-card: added area: the rooms of the map are there',
      'roborock-dashboard-card: added area: the drawing closed; %s cancelled or taken',
    ]);
  });
});
