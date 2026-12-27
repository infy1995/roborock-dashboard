import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { drawingOf, rows } from '../testing/maps';
import { MapHome } from './map-drawing';
import { MapDock, MapRobot, MapRoute } from './map-moving';

/** 100 x 50 cells; their top left corner is x 10000 mm, y 7500 mm. */
const MAP = rows(['a'.repeat(100), 50]);
const POSE = { x: 11250, y: 6500, angle: 90 };

let page: HTMLElement;
beforeEach(() => {
  page = document.createElement('div');
  document.body.append(page);
});
afterEach(() => {
  render(null, page);
  page.remove();
});
const draw = (what: ComponentChildren) => act(() => render(what, page));
const find = (selector: string) => page.querySelector<SVGElement>(selector)!;
const style = (of: SVGElement, ...names: string[]) => names.map((name) => of.style.getPropertyValue(name));

describe('the robot', () => {
  it('is 35 cm wide at its place, but never under the least size', () => {
    draw(<MapRobot drawing={drawingOf(MAP, { robot: POSE })} cleaning={false} min={19} />);
    const robot = find('.map-robot');
    // 7 of 100 cells.
    expect(style(robot, '--x', '--y', '--across', '--least')).toEqual(['0.25', '0.4', '0.07', '19px']);
    expect(robot.getAttribute('aria-hidden')).toBe('true');
    expect(MAP_DRAWING_STYLES).toContain('width: max(calc(var(--least) * var(--unzoom, 1)), calc(var(--img-width, 100%) * var(--across)));');
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-robot, \.map-dock \{\n {2}position: absolute;[^}]*pointer-events: none;/);
  });

  it('turns its bumper to where it heads, and has none where that is not known', () => {
    draw(<MapRobot drawing={drawingOf(MAP, { robot: POSE })} cleaning={false} min={24} />);
    expect(find('.robot-bumper').parentElement!.getAttribute('transform')).toBe('rotate(-90)');
    draw(<MapRobot drawing={drawingOf(MAP, { robot: { ...POSE, angle: null } })} cleaning={false} min={24} />);
    expect([find('.robot-bumper'), find('.robot-body') !== null, find('.robot-turret') !== null]).toEqual([null, true, true]);
    draw(<MapRobot drawing={drawingOf(MAP, { robot: { ...POSE, angle: 0 } })} cleaning={false} min={24} />);
    expect(find('.robot-bumper')).not.toBeNull();
  });

  it('has a halo during a clean only', () => {
    draw(<MapRobot drawing={drawingOf(MAP, { robot: POSE })} cleaning min={24} />);
    expect([...find('.map-robot').children].map((one) => one.getAttribute('class'))).toEqual(['robot-halo', 'robot-rim', 'robot-body', null]);
    draw(<MapRobot drawing={drawingOf(MAP, { robot: POSE })} cleaning={false} min={24} />);
    expect(find('.robot-halo')).toBeNull();
  });
});

describe('the dock', () => {
  it('is a plate behind a robot on it, turned as it stands', () => {
    draw(<MapDock drawing={drawingOf(MAP, { dock: POSE })} />);
    expect(style(find('.map-dock'), '--x', '--y', '--across')).toEqual(['0.25', '0.4', '0.07']);
    const plate = find('.map-dock rect');
    expect(['x', 'y', 'width', 'height', 'transform'].map((name) => plate.getAttribute(name))).toEqual(['-1.3', '-1.3', '1.15', '2.6', 'rotate(-90)']);
    expect(find('.map-dock').getAttribute('aria-hidden')).toBe('true');
    draw(<MapDock drawing={drawingOf(MAP, { dock: { ...POSE, angle: null } })} />);
    expect(plate.getAttribute('transform')).toBe('rotate(0)');
  });
});

describe('the way', () => {
  const route = { points: [[10000, 7500], [10500, 7500], [11000, 7500], [11500, 7500]] as const, flags: [0, 1, 0, 8] };
  const paths = () => [...page.querySelectorAll('path')].map((one) => [one.getAttribute('class'), one.getAttribute('d')]);

  it('has the trail of the mop on the floors only, and its last part during a clean', () => {
    const drawing = drawingOf(MAP, {}, route);
    draw(<MapHome.Provider value="home"><svg><MapRoute drawing={drawing} cleaning /></svg></MapHome.Provider>);
    expect(paths()).toEqual([['map-mop', 'M0 0L10 0'], ['map-way', 'M0 0L10 0L20 0'], ['map-drive', 'M20 0L30 0'], ['map-tail', 'M30 0L20 0L10 0L0 0']]);
    expect(find('.map-mop').parentElement!.getAttribute('clip-path')).toBe('url(#home)');
    draw(<svg><MapRoute drawing={drawing} cleaning={false} /></svg>);
    expect(paths().map(([name]) => name)).toEqual(['map-mop', 'map-way', 'map-drive']);
  });

  it('is drawn again for another route, and for another grid', () => {
    draw(<svg><MapRoute drawing={drawingOf(MAP, {}, { points: route.points })} cleaning={false} /></svg>);
    const short = drawingOf(MAP, {}, { points: route.points.slice(0, 2) });
    draw(<svg><MapRoute drawing={short} cleaning={false} /></svg>);
    expect(paths()).toEqual([['map-way', 'M0 0L10 0']]);
    // The points stay the same object where only the map grew.
    draw(<svg><MapRoute drawing={{ ...short, payload: { ...short.payload, left: 190 } }} cleaning={false} /></svg>);
    expect(paths()).toEqual([['map-way', 'M10 0L20 0']]);
    // At the top it grows by rows alone: `top` is that of the lowest one.
    const { height } = short.payload;
    draw(<svg><MapRoute drawing={{ ...short, payload: { ...short.payload, left: 190, height: height + 3 } }} cleaning={false} /></svg>);
    expect(paths()).toEqual([['map-way', 'M10 3L20 3']]);
  });
});

describe('a map without them', () => {
  it('draws nothing where there is none, nor on a map that is held', () => {
    for (const drawing of [drawingOf(MAP), drawingOf(MAP, { held: true, robot: POSE, dock: POSE }, { points: [[10000, 7500], [11000, 7500]] })]) {
      draw(<><svg class="in"><MapRoute drawing={drawing} cleaning /></svg><MapDock drawing={drawing} /><MapRobot drawing={drawing} cleaning min={24} /></>);
      expect(page.innerHTML).toBe('<svg class="in"></svg>');
    }
  });
});
