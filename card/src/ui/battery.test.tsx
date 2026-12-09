import { mount } from '../testing/fake-hass';
import { BatteryIcon } from './battery';

afterEach(() => document.body.replaceChildren());

const icon = async (level: number | null, charging = false) =>
  (await mount(<BatteryIcon level={level} charging={charging} />)).querySelector('svg')!;
const level = (svg: SVGElement) => svg.querySelector('.battery-level');

describe('the battery icon', () => {
  it('is filled as far as the level, and only decoration', async () => {
    const svg = await icon(82);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('class')).toBe('battery-icon');
    expect(Number(level(svg)!.getAttribute('height'))).toBeCloseTo(15 * 0.82);
    expect(Number(level(svg)!.getAttribute('y'))).toBeCloseTo(20.5 - 15 * 0.82);
    expect(svg.querySelector('.battery-bolt')).toBeNull();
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

  it('has a bolt while it charges', async () => {
    expect((await icon(50, true)).querySelector('.battery-bolt')).not.toBeNull();
  });
});
