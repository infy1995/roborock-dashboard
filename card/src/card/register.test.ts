import { registerCard } from './register';

class First extends HTMLElement {}
class Second extends HTMLElement {}

describe('registerCard', () => {
  afterEach(() => {
    window.customCards = undefined;
    vi.restoreAllMocks();
  });

  it('registers a card once, however often it is asked, and another card beside it', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    registerCard('first-card', First, 'First', 'One.');
    // As a resource that is loaded again: a class of its own, which must not be defined anew.
    registerCard('first-card', class extends HTMLElement {}, 'First', 'One.');
    registerCard('second-card', Second, 'Second', 'Two.');

    expect(customElements.get('first-card')).toBe(First);
    expect(customElements.get('second-card')).toBe(Second);
    expect(window.customCards).toEqual([
      { type: 'first-card', name: 'First', description: 'One.' },
      { type: 'second-card', name: 'Second', description: 'Two.' },
    ]);
    expect(debug.mock.calls).toEqual([['first-card: already in the card picker']]);
  });
});
