import { mount } from '../testing/fake-hass';
import { STYLES } from '../styles/styles';
import { Header, StatePill } from './header';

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

  it('gives that line a place of its own, across the card', async () => {
    const root = await mount(<Header name="Robot" pill={<i>Docked</i>} below="Last seen" />);
    expect(root.querySelector('header')!.lastElementChild!.className).toBe('header-below');
    expect(STYLES).toMatch(/\n\.header-below \{[^}]*flex-basis: 100%/);
    expect(STYLES).toMatch(/\n:is\(\.narrow, \.split\) header > \.header-below \{[^}]*grid-area: 3 \/ 1 \/ auto \/ span 2/);
  });
});

describe('StatePill', () => {
  it('has the state in words, also whole where the pill cuts it', async () => {
    const root = await mount(<StatePill text="Docked" tone="neutral" dot="success" />);
    expect(root.innerHTML).toBe(
      '<span class="chip chip-neutral state-pill" title="Docked">' +
        '<span class="chip-dot success" aria-hidden="true"></span><span class="pill-text">Docked</span></span>',
    );
  });

  it('has a dot in the colour of its tone unless told another', async () => {
    const root = await mount(<StatePill text="Cleaning" tone="primary" />);
    expect(root.querySelector('.chip-dot')!.className).toBe('chip-dot');
  });
});
