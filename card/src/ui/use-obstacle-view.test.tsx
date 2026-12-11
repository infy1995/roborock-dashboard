import { act } from 'preact/test-utils';
import type { MapObstacles } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, settle } from '../testing/fake-hass';
import type { OverlayPlace } from './map-picture';
import type { PinData } from './pin-viewer';
import { useObstacleView, type ObstacleViewParts } from './use-obstacle-view';

const t = createTranslator('en');
const place: OverlayPlace = {
  natural: { width: 800, height: 600 },
  shown: null,
  whole: null,
  scale: 1,
  seen: () => true,
  frame: document.body,
};
const obstacles: MapObstacles = {
  width: 800,
  height: 600,
  items: [{ key: 'k', id: null, type: 'pet', code: 49, accuracy: 80, x: 0.5, y: 0.5 }],
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the state around the pins of a map', () => {
  it('keeps the pin with the focus for each map apart', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const parts: ObstacleViewParts[] = [];
    function Two() {
      const data = { obstaclePhoto: vi.fn() } as unknown as PinData;
      const props = { obstacles, data, preview: false, t, language: 'en' };
      parts[0] = useObstacleView(props);
      parts[1] = useObstacleView(props);
      return (
        <>
          <div class="first">{parts[0].overlay(place)}</div>
          <div class="second">{parts[1].overlay(place)}</div>
        </>
      );
    }
    const root = await mount(<Two />);
    const [first, second] = parts;
    expect(first.focused).not.toBe(second.focused);
    const pin = (which: string) => root.querySelector<HTMLElement>(`.${which} .map-pin`)!;
    await settle(() => pin('first').focus());
    expect(first.focused.current?.pin).toBe(pin('first'));
    expect(second.focused.current).toBeNull();
    // The other map's pin takes it: the first forgets it, the second remembers.
    await act(() => pin('second').focus());
    await settle();
    expect(second.focused.current?.pin).toBe(pin('second'));
    expect(first.focused.current).toBeNull();
  });
});
