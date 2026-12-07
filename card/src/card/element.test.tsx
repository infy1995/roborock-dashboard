import liveActive from '../../../tests/fixtures/websocket/live_active.json';
import { fakeConnection, fakeHass, MAP, settle, texts, VACUUM } from '../testing/fake-hass';
import { CARD_TYPE, RoborockDashboardCard } from './element';

customElements.define(CARD_TYPE, RoborockDashboardCard);

async function add(config: object, hass = fakeHass()) {
  const element = document.createElement(CARD_TYPE) as RoborockDashboardCard;
  await settle(() => {
    element.setConfig(config);
    element.hass = hass;
    document.body.append(element);
  });
  return { element, root: element.shadowRoot! };
}

const config = { type: `custom:${CARD_TYPE}`, entity: VACUUM };

describe('element', () => {
  // Removing a card ends subscriptions that nothing confirmed, which it logs.
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(async () => {
    await settle(() => document.body.replaceChildren());
    vi.restoreAllMocks();
  });

  it('renders an ha-card with its styles in a shadow root', async () => {
    const { element, root } = await add(config);
    expect(root.querySelector('ha-card')).not.toBeNull();
    expect(root.querySelector('style')?.textContent).toContain('--primary-text-color');
    expect(element.childNodes).toHaveLength(0);
    expect(element.getCardSize()).toBe(6);
  });

  it('asks to choose a vacuum without one', async () => {
    const fake = fakeConnection();
    const { root } = await add({ type: config.type }, fakeHass({ connection: fake.connection }));
    expect(texts(root, '[role="status"]')).toEqual(['Choose a vacuum in the card editor.']);
    expect(fake.subscriptions).toHaveLength(0);
  });

  it('says that the entity does not exist', async () => {
    const fake = fakeConnection();
    const { root } = await add(
      { ...config, entity: 'vacuum.gone' },
      fakeHass({ connection: fake.connection }),
    );
    expect(texts(root, '[role="alert"]')).toEqual([
      'vacuum.gone was not found. Choose another vacuum in the card editor.',
    ]);
    expect(fake.subscriptions).toHaveLength(0);
  });

  it('shows the name, the battery, the tabs and the current clean', async () => {
    const fake = fakeConnection();
    const { root } = await add(config, fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').send(liveActive));
    expect(root.querySelector('.name')?.textContent).toBe('Robot');
    expect(root.querySelector('.battery')?.textContent).toBe('Battery 82%');
    expect(texts(root, 'nav button')).toEqual(['Now', 'History']);
    expect(root.querySelector('h2')?.textContent).toBe('Kitchen');
    expect(root.querySelector('.summary')?.textContent).toContain('Cleaning, 14 m² in 18 min');
  });

  it('keeps its subscriptions across hass updates and follows the language', async () => {
    const fake = fakeConnection();
    const { element, root } = await add(config, fakeHass({ connection: fake.connection }));
    for (const language of ['en', 'en', 'pl']) {
      await settle(() => {
        element.hass = fakeHass({ connection: fake.connection, language });
      });
    }
    expect(texts(root, 'nav button')).toEqual(['Teraz', 'Historia']);
    expect(fake.subscriptions).toHaveLength(2);
    expect(element.hass?.language).toBe('pl');
  });

  it('unsubscribes when removed, stays off while detached and resumes when back', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const { element } = await add(config, hass);
    await settle(() => fake.subscriptions.forEach((s) => s.accept()));
    await settle(() => element.remove());
    expect(fake.subscriptions.map((s) => s.unsubscribe.mock.calls.length)).toEqual([1, 1]);
    await settle(() => {
      element.hass = hass;
    });
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => document.body.append(element));
    expect(fake.subscriptions).toHaveLength(4);
  });

  it('does not ask for the map with states kept from before it was detached', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const { element, root } = await add(config, hass);
    await settle(() => fake.latest('live').send(liveActive));
    expect(root.querySelector('img.map')).not.toBeNull();
    await settle(() => element.remove());
    await settle(() => document.body.append(element));
    await settle(() => fake.latest('live').send(liveActive));
    // The token in these states may have rotated while the card was away.
    expect(root.querySelector('img.map')).toBeNull();
    // Home Assistant sends new states: the picture is current.
    const fresh = {
      ...hass.states,
      [MAP]: { ...hass.states[MAP]!, attributes: { entity_picture: '/new?token=2' } },
    };
    await settle(() => {
      element.hass = { ...hass, states: fresh };
    });
    expect(root.querySelector('img.map')?.getAttribute('src')).toContain('/new?token=2');
  });

  it('waits for new states after a reconnect that happened while it was detached', async () => {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const { element, root } = await add(config, hass);
    await settle(() => element.remove());
    const withToken = (token: string) => ({
      ...hass.states,
      [MAP]: { ...hass.states[MAP]!, attributes: { entity_picture: `/map?token=${token}` } },
    });
    // New states while away, then the connection is lost and comes back.
    const later = withToken('later');
    await settle(() => {
      element.hass = { ...hass, states: later, connected: false };
      element.hass = { ...hass, states: later, connected: true };
    });
    await settle(() => document.body.append(element));
    await settle(() => fake.latest('live').send(liveActive));
    expect(root.querySelector('img.map')).toBeNull();
    await settle(() => {
      element.hass = { ...hass, states: withToken('fresh'), connected: true };
    });
    expect(root.querySelector('img.map')?.getAttribute('src')).toContain('token=fresh');
  });

  /** A card showing its map, and the steps of a view switch. */
  async function withMap() {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    const { element, root } = await add(config, hass);
    await settle(() => fake.latest('live').send(liveActive));
    const image = () => root.querySelector<HTMLImageElement>('img.map');
    const detach = () => settle(() => element.remove());
    const attach = async () => {
      await settle(() => document.body.append(element));
      await settle(() => fake.latest('live').send(liveActive));
    };
    /** Home Assistant pushes a new `hass`; without states it holds the same. */
    const push = (states = hass.states) =>
      settle(() => {
        element.hass = { ...hass, states };
      });
    const redrawn = () => ({ ...hass.states, [MAP]: { ...hass.states[MAP]! } });
    return { fake, hass, element, root, image, detach, attach, push, redrawn };
  }

  it('shows the map again with the next hass after a view switch', async () => {
    const card = await withMap();
    await card.detach();
    await card.attach();
    expect(card.image()).toBeNull();
    expect(card.root.querySelector('.map-placeholder')).not.toBeNull();
    // The same image entity object: nothing happened to it while the card was away.
    await card.push();
    expect(card.image()).not.toBeNull();
  });

  it('waits for a new state of the map after the connection was lost while it was away', async () => {
    const card = await withMap();
    await card.detach();
    // Lost and back while away: nothing is pushed to a view that is not shown.
    await settle(() => card.fake.lose());
    await card.attach();
    expect(card.image()).toBeNull();
    await card.push();
    expect(card.image()).toBeNull();
    await card.push(card.redrawn());
    expect(card.image()).not.toBeNull();
  });

  it('remembers the reconnect it saw before a view switch', async () => {
    const card = await withMap();
    await settle(() => card.fake.reconnect());
    await card.detach();
    await card.attach();
    await card.push();
    expect(card.image()).toBeNull();
    await card.push(card.redrawn());
    expect(card.image()).not.toBeNull();
  });

  it('listens for a lost connection only while it is detached', async () => {
    const card = await withMap();
    expect(card.fake.disconnectedListeners.size).toBe(0);
    for (let round = 0; round < 3; round += 1) {
      await card.detach();
      expect(card.fake.disconnectedListeners.size).toBe(1);
      await card.attach();
      expect(card.fake.disconnectedListeners.size).toBe(0);
    }
  });

  it('keeps the failed picture and the proportions of the map across a view switch', async () => {
    const card = await withMap();
    const img = card.image()!;
    Object.defineProperty(img, 'naturalWidth', { value: 600 });
    Object.defineProperty(img, 'naturalHeight', { value: 1000 });
    await settle(() => {
      img.dispatchEvent(new Event('load'));
    });
    await card.detach();
    await card.attach();
    // The placeholder has the proportions before anything is requested.
    const frame = () => card.root.querySelector<HTMLElement>('.map-frame')!;
    expect(frame().style.getPropertyValue('--map-ratio')).toBe('600 / 1000');
    await card.push();
    await settle(() => {
      card.image()!.dispatchEvent(new Event('error'));
    });
    await card.detach();
    await card.attach();
    await card.push();
    expect(card.image()).toBeNull();
  });

  it('moves its subscriptions to another vacuum', async () => {
    const fake = fakeConnection();
    const states = {
      ...fakeHass().states,
      'vacuum.other': { entity_id: 'vacuum.other', state: 'docked', attributes: {} },
    };
    const { element, root } = await add(config, fakeHass({ connection: fake.connection, states }));
    await settle(() => fake.subscriptions.forEach((s) => s.accept()));
    await settle(() => element.setConfig({ ...config, entity: 'vacuum.other' }));
    expect(fake.subscriptions.slice(0, 2).map((s) => s.unsubscribe.mock.calls.length)).toEqual([
      1, 1,
    ]);
    expect(fake.subscriptions.slice(2).map((s) => s.message.entity_id)).toEqual([
      'vacuum.other',
      'vacuum.other',
    ]);
    expect(root.querySelector('.name')?.textContent).toBe('vacuum.other');
  });

  it('renders nothing until it has both a config and hass', async () => {
    const element = document.createElement(CARD_TYPE) as RoborockDashboardCard;
    await settle(() => document.body.append(element));
    expect(element.hass).toBeNull();
    await settle(() => element.setConfig(config));
    expect(element.shadowRoot!.childNodes).toHaveLength(0);
  });

  it('has an editor form and a stub config', () => {
    expect(RoborockDashboardCard.getConfigForm().schema[0].name).toBe('entity');
    expect(RoborockDashboardCard.getStubConfig(fakeHass())).toEqual({ entity: VACUUM });
  });
});
