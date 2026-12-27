import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { nextModel } from '../map/model';
import { MAP_DRAWING_STYLES } from '../styles/map-drawing';
import { drawingOf, rows } from '../testing/maps';
import { MapHome } from './map-drawing';
import { MapDock, MapRobot, MapRoute, MapTask } from './map-moving';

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
  it('is a ramp under the robot and a tower behind it, turned as it stands, with a bolt that stays upright', () => {
    draw(<MapDock drawing={drawingOf(MAP, { dock: POSE })} />);
    expect(style(find('.map-dock'), '--x', '--y', '--across')).toEqual(['0.25', '0.4', '0.07']);
    const box = (part: string) => ['x', 'y', 'width', 'height'].map((name) => find(part).getAttribute(name));
    expect([box('.dock-ramp'), box('.dock-tower')]).toEqual([['-1.2', '-0.95', '1.5', '1.9'], ['-2.1', '-1.25', '1.1', '2.5']]);
    const turned = find('.dock-tower').parentElement!;
    const bolt = () => find('.dock-bolt').getAttribute('transform')!.match(/-?[\d.]+/g)!.slice(0, 2).map((one) => Number(one) + 0.48);
    const near = (at: number[], to: number[]) => at.forEach((one, index) => expect(one).toBeCloseTo(to[index]));
    expect(turned.getAttribute('transform')).toBe('rotate(-90)');
    // It heads up, so its tower is below; the bolt is moved there, not turned.
    near(bolt(), [0, 1.55]);
    expect(find('.dock-bolt').getAttribute('transform')).not.toContain('rotate');
    expect(find('.map-dock').getAttribute('aria-hidden')).toBe('true');
    draw(<MapDock drawing={drawingOf(MAP, { dock: { ...POSE, angle: null } })} />);
    expect(turned.getAttribute('transform')).toBe('rotate(0)');
    near(bolt(), [-1.55, 0]);
  });
});

describe('the way', () => {
  const route = { points: [[10000, 7500], [10500, 7500], [11000, 7500], [11500, 7500]] as const, flags: [0, 1, 0, 8] };
  const paths = () => [...page.querySelectorAll('path')].map((one) => [one.getAttribute('class'), one.getAttribute('d')]);

  it('has the trail of the mop on the floors only, and a band under the dots of a drive', () => {
    draw(<MapHome.Provider value="home"><svg><MapRoute model={nextModel(null, drawingOf(MAP, {}, route))} /></svg></MapHome.Provider>);
    expect(paths()).toEqual([['map-mop', 'M0 0L10 0'], ['map-way', 'M0 0L10 0L20 0'], ['map-drive edge', 'M20 0L30 0'], ['map-drive', 'M20 0L30 0']]);
    expect(find('.map-mop').parentElement!.getAttribute('clip-path')).toBe('url(#home)');
    // WebKit cuts the group at the box of its fills: one as large as the map keeps the width of the trail.
    const box = find('.map-mop').parentElement!.querySelector('rect')!;
    expect(['width', 'height', 'fill'].map((name) => box.getAttribute(name))).toEqual(['100%', '100%', 'none']);
  });

  it('is drawn again for another route, and for another grid', () => {
    draw(<svg><MapRoute model={nextModel(null, drawingOf(MAP, {}, { points: route.points }))} /></svg>);
    const short = drawingOf(MAP, {}, { points: route.points.slice(0, 2) });
    draw(<svg><MapRoute model={nextModel(null, short)} /></svg>);
    expect(paths()).toEqual([['map-way', 'M0 0L10 0']]);
    // The points stay the same object where only the map grew.
    draw(<svg><MapRoute model={nextModel(null, { ...short, payload: { ...short.payload, left: 190 } })} /></svg>);
    expect(paths()).toEqual([['map-way', 'M10 0L20 0']]);
    // At the top it grows by rows alone: `top` is that of the lowest one.
    const { height } = short.payload;
    draw(<svg><MapRoute model={nextModel(null, { ...short, payload: { ...short.payload, left: 190, height: height + 3 } })} /></svg>);
    expect(paths()).toEqual([['map-way', 'M10 3L20 3']]);
  });
});

describe('the job', () => {
  const ZONE = [[10500, 7000], [11500, 7000], [11500, 6000], [10500, 6000]];
  const TURNED = [[12000, 7000], [12500, 7500], [13000, 7000], [12500, 6500]];

  it('has its zones as they were drawn, a turned one turned, for no screen reader', () => {
    draw(<MapTask drawing={drawingOf(MAP, { task_zones: [ZONE, TURNED] })} pin={32} />);
    const map = find('.map-task');
    expect(['viewBox', 'preserveAspectRatio', 'aria-hidden'].map((name) => map.getAttribute(name))).toEqual(['0 0 100 50', 'none', 'true']);
    expect([...map.children].map((one) => one.getAttribute('d'))).toEqual(['M10 10L30 10L30 30L10 30Z', 'M40 10L50 0L60 10L50 20Z']);
    expect(find('.map-target')).toBeNull();
    // Dashed as the zones that the user draws, as wide at every size and zoom.
    const rule = MAP_DRAWING_STYLES.match(/\.map-task path \{([^}]*)\}/)![1];
    for (const part of ['vector-effect: non-scaling-stroke;', 'stroke-dasharray: calc(', 'stroke-width: calc(3px * var(--unzoom, 1));']) {
      expect(rule).toContain(part);
    }
  });

  it('has a pin with its tip on the place that the robot was sent to', () => {
    draw(<MapTask drawing={drawingOf(MAP, { target: [11250, 6500] })} pin={40} />);
    const pin = find('.map-target');
    expect(pin.classList.contains('map-spot')).toBe(true);
    expect(style(pin, '--x', '--y', '--pin')).toEqual(['0.25', '0.4', '40px']);
    expect(pin.getAttribute('aria-hidden')).toBe('true');
    expect(MAP_DRAWING_STYLES).toMatch(/\.map-spot\.map-target \{[^}]*--spot-y: 100%;/);
    expect(find('.map-task')).toBeNull();
  });
});

describe('a map without them', () => {
  it('draws nothing where there is none, nor on a map that is held', () => {
    for (const drawing of [drawingOf(MAP), drawingOf(MAP, { task_zones: [] }), drawingOf(MAP, { held: true, robot: POSE, target: [11250, 6500], task_zones: [[[10500, 7000], [11500, 7000], [11500, 6000]]] }, { points: [[10000, 7500], [11000, 7500]] })]) {
      draw(<><svg class="in"><MapRoute model={nextModel(null, drawing)} /></svg><MapTask drawing={drawing} pin={32} /><MapDock drawing={drawing} /><MapRobot drawing={drawing} cleaning min={24} /></>);
      expect(page.innerHTML).toBe('<svg class="in"></svg>');
    }
  });

  it('has the dock also on one that is held, as that does not move', () => {
    draw(<MapDock drawing={drawingOf(MAP, { held: true, dock: POSE })} />);
    expect(find('.map-dock')).not.toBeNull();
  });
});
