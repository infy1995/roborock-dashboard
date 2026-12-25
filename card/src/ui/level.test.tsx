import { mount } from '../testing/fake-hass';
import { Level } from './level';

afterEach(() => document.body.replaceChildren());

it('fills as many bars as its level, says it in words, and is marked where it changes', async () => {
  const root = await mount(<Level icon="suction" level={3} of={4} name="Suction: Turbo" />);
  const level = root.querySelector('.level')!;
  expect([level.getAttribute('role'), level.getAttribute('aria-label'), level.className]).toEqual(['img', 'Suction: Turbo', 'level']);
  expect([...level.querySelectorAll('.level-bars > span')].map((bar) => bar.className)).toEqual(['on', 'on', 'on', '']);
  const other = await mount(<Level icon="water" level={0} of={3} changed name="Water: Off (now Mild)" />);
  expect(other.querySelector('.level')!.className).toBe('level changed');
  expect(other.querySelectorAll('.level-bars > .on')).toHaveLength(0);
});
