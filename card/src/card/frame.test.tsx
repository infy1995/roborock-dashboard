import type { Hass } from '../data/hass';
import { fakeHass, settle } from '../testing/fake-hass';
import { CardElement, type Where } from './frame';

/** A card that does nothing besides, as it comes and goes. */
class PlainCard extends CardElement<{ word: string }> {
  protected parse(config: unknown) {
    return config as { word: string };
  }

  protected draw(hass: Hass, { word }: { word: string }, { panel, preview }: Where) {
    return <p>{[word, hass.language, panel && 'panel', preview && 'preview'].filter(Boolean).join(' ')}</p>;
  }
}
customElements.define('plain-card', PlainCard);

/** A card that notes what it is asked, and what it shows at that time. */
class NotingCard extends PlainCard {
  readonly said: string[] = [];

  private note(what: string) {
    this.said.push(`${what}: ${this.shadowRoot!.textContent}`);
  }

  protected override attached() {
    this.note('attached');
  }

  protected override detached() {
    this.note('detached');
  }

  protected override draw(...args: Parameters<PlainCard['draw']>) {
    this.note('draw');
    return super.draw(...args);
  }
}
customElements.define('noting-card', NotingCard);

describe('CardElement', () => {
  it('draws a card only while it is on the page with a configuration and hass', async () => {
    const card = document.createElement('plain-card') as PlainCard;
    const shown = () => card.shadowRoot!.innerHTML;
    await settle(() => document.body.append(card));
    await settle(() => card.setConfig({ word: 'one' }));
    expect(shown()).toBe('');
    await settle(() => (card.hass = fakeHass()));
    expect(shown()).toBe('<p>one en</p>');
    await settle(() => (card.layout = 'panel'));
    expect(shown()).toBe('<p>one en panel</p>');
    await settle(() => (card.preview = true));
    expect(shown()).toBe('<p>one en preview</p>');

    await settle(() => card.remove());
    await settle(() => card.setConfig({ word: 'two' }));
    expect(shown()).toBe('');
    await settle(() => document.body.append(card));
    expect(shown()).toBe('<p>two en preview</p>');
    await settle(() => card.remove());
  });

  // The card of the robot judges in `attached` whether the `hass` it is drawn with is too old.
  it('tells a card that it came before it is drawn, and that it leaves while it still shows', async () => {
    const card = document.createElement('noting-card') as NotingCard;
    await settle(() => {
      card.setConfig({ word: 'one' });
      card.hass = fakeHass();
    });
    expect(card.said).toEqual([]);
    await settle(() => document.body.append(card));
    await settle(() => card.remove());
    await settle(() => document.body.append(card));
    expect(card.said).toEqual(['attached: ', 'draw: ', 'detached: one en', 'attached: ', 'draw: ']);
    await settle(() => card.remove());
  });
});
