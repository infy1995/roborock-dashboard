import { STYLES } from '../styles/styles';
import { mount } from '../testing/fake-hass';
import { BatteryIcon } from './battery';
import { ownBatteryCharging } from './own-icons';

afterEach(() => document.body.replaceChildren());

const icon = async (level: number | null, charging = false) =>
  (await mount(<BatteryIcon level={level} charging={charging} />)).querySelector('svg')!;
const level = (svg: SVGElement) => svg.querySelector('.battery-level');

describe('the battery icon', () => {
  it('fills what it draws, also while it charges, with the colour of the text, not with black', () => {
    const [, selectors] = /([^{}]*\.battery-level[^{}]*)\{\s*fill: currentColor;/.exec(STYLES)!;
    expect(selectors.split(',').map((one) => one.trim())).toEqual(['.battery-cap', '.battery-level', '.battery-charging']);
  });

  it('is filled as far as the level, and only decoration', async () => {
    const svg = await icon(82);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('class')).toBe('battery-icon');
    expect(Number(level(svg)!.getAttribute('height'))).toBeCloseTo(15 * 0.82);
    expect(Number(level(svg)!.getAttribute('y'))).toBeCloseTo(20.5 - 15 * 0.82);
    expect(svg.querySelector('.battery-charging')).toBeNull();
  });

  it('is full at most, and empty without a level or at none', async () => {
    expect(level(await icon(130))!.getAttribute('height')).toBe('15');
    expect(level(await icon(null))).toBeNull();
    expect(level(await icon(0))).toBeNull();
    expect((await icon(null)).getAttribute('class')).toBe('battery-icon');
  });

  it('takes the colour of a warning at 20% and below', async () => {
    expect((await icon(20)).getAttribute('class')).toBe('battery-icon low');
    expect((await icon(21)).getAttribute('class')).toBe('battery-icon');
  });

  it('has a bolt beside a slimmer outline while it charges, filled to the level too', async () => {
    const svg = await icon(50, true);
    expect(svg.querySelector('.battery-charging')!.getAttribute('d')).toBe(ownBatteryCharging);
    expect(svg.querySelector('.battery-shell, .battery-cap')).toBeNull();
    const box = ['x', 'y', 'width', 'height'].map((name) => Number(level(svg)!.getAttribute(name)));
    expect(box).toEqual([5, 12.5, 5, 6.5]);
    expect(level(await icon(0, true))).toBeNull();
    expect((await icon(20, true)).getAttribute('class')).toBe('battery-icon low');
  });
});
