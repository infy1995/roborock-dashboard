import { mount } from '../testing/fake-hass';
import { Header } from './header';

afterEach(() => document.body.replaceChildren());

describe('Header', () => {
  it('has the name and the state, and a box at the right end only with something in it', async () => {
    const root = await mount(<Header name="Robot" pill={<i>Docked</i>} end={false} />);
    expect(root.innerHTML).toBe('<header><div class="name">Robot</div><i>Docked</i></header>');
  });

  it('has the line below after what stands at the right end', async () => {
    const root = await mount(<Header name="Robot" pill={<i>Docked</i>} end="82%" below={<p>Last seen</p>} />);
    expect([...root.querySelector('header')!.children].map((child) => child.textContent)).toEqual([
      'Robot',
      'Docked',
      '82%',
      'Last seen',
    ]);
    expect(root.querySelector('.header-end')!.textContent).toBe('82%');
  });
});
