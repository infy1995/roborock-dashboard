import recorded from '../../../tests/fixtures/websocket/live_active.json';
import {
  fakeConnection,
  fakeHass,
  MAP,
  settle,
  stubWidth,
  texts,
  VACUUM,
} from '../testing/fake-hass';
import { CARD_TYPE, RoborockDashboardCard } from './element';

/** Without a drawing of the map: core's picture is shown. */
const liveActive = { ...recorded, map_drawing: undefined };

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
    vi.unstubAllGlobals();
  });

  it('has the dark attribute while the theme of Home Assistant is dark, and follows it', async () => {
    const { element } = await add(config);
    expect(element.hasAttribute('dark')).toBe(false);
    await settle(() => {
      element.hass = fakeHass({ themes: { darkMode: true } });
    });
    expect(element.hasAttribute('dark')).toBe(true);
    await settle(() => {
      element.hass = fakeHass({ themes: { darkMode: false } });
    });
    expect(element.hasAttribute('dark')).toBe(false);
    await settle(() => {
      element.hass = fakeHass({ themes: { darkMode: true } });
    });
    await settle(() => {
      // A `hass` that says nothing of themes is a light one.
      element.hass = fakeHass();
    });
    expect(element.hasAttribute('dark')).toBe(false);
  });

  it('has the vivid attribute while the card is set to the vivid colours of the rooms', async () => {
    const { element } = await add(config);
    expect(element.hasAttribute('vivid')).toBe(false);
    await settle(() => element.setConfig({ ...config, room_colors: 'vivid' }));
    expect(element.hasAttribute('vivid')).toBe(true);
    await settle(() => element.setConfig(config));
    expect(element.hasAttribute('vivid')).toBe(false);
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
    expect(texts(root, 'nav button')).toEqual(['Now', 'History', 'Settings']);
    expect(root.querySelector('.this-clean-room')?.textContent).toBe('Kitchen');
    expect(texts(root, '.this-clean .stat-value')).toEqual(['14 m²', '18 min']);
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

  describe('the map across a view switch', () => {
    const MINUTE = 60_000;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** A card showing its map, and the steps of a view switch. */
    async function withMap(fake = fakeConnection()) {
      const hass = fakeHass({ connection: fake.connection });
      const { element, root } = await add(config, hass);
      await settle(() => fake.latest('live').send(liveActive));
      const image = () => root.querySelector<HTMLImageElement>('img.map');
      const detach = () => settle(() => element.remove());
      /** Back after `away`; Home Assistant pushes nothing by itself. */
      const attach = async (away = 0) => {
        vi.setSystemTime(Date.now() + away);
        await settle(() => document.body.append(element));
        await settle(() => fake.latest('live').send(liveActive));
      };
      /** Home Assistant pushes a new `hass`; without states it holds the same. */
      const push = (states = hass.states) =>
        settle(() => {
          element.hass = { ...hass, states };
        });
      const redrawn = () => ({ ...hass.states, [MAP]: { ...hass.states[MAP]! } });
      return { fake, root, image, detach, attach, push, redrawn };
    }

    it('shows the map at once after a short absence', async () => {
      const card = await withMap();
      await card.detach();
      await card.attach(4 * MINUTE);
      expect(card.image()).not.toBeNull();
    });

    it('asks for nothing with a hass kept for long, until a new one arrives', async () => {
      const card = await withMap();
      await card.detach();
      await card.attach(4 * MINUTE + 1);
      // The token may have been rotated twice by now.
      expect(card.image()).toBeNull();
      expect(card.root.querySelector('.map-placeholder')).not.toBeNull();
      // The same image entity object: nothing happened to it.
      await card.push();
      expect(card.image()).not.toBeNull();
    });

    it('counts the age of a hass from the first time the card left with it', async () => {
      const card = await withMap();
      await card.detach();
      await card.attach(3 * MINUTE);
      await card.detach();
      await card.attach(3 * MINUTE);
      expect(card.image()).toBeNull();
    });

    it('waits for a new state of the map after the connection was lost while away', async () => {
      const card = await withMap();
      await card.detach();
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
      expect(card.image()).toBeNull();
      await card.push(card.redrawn());
      expect(card.image()).not.toBeNull();
    });

    it('listens once to a connection, however many cards come and go', async () => {
      const fake = fakeConnection();
      const first = await withMap(fake);
      const second = await withMap(fake);
      for (let round = 0; round < 3; round += 1) {
        await first.detach();
        await second.detach();
        await first.attach();
        await second.attach();
      }
      await first.detach();
      expect(fake.disconnectedListeners.size).toBe(1);
    });

    it('keeps the failed picture and the proportions of the map', async () => {
      const card = await withMap();
      const img = card.image()!;
      Object.defineProperty(img, 'naturalWidth', { value: 600 });
      Object.defineProperty(img, 'naturalHeight', { value: 1000 });
      await settle(() => {
        img.dispatchEvent(new Event('load'));
      });
      await card.detach();
      await card.attach(5 * MINUTE);
      // The placeholder has the proportions before anything is requested.
      const frame = card.root.querySelector<HTMLElement>('.map-frame')!;
      const view = frame.querySelector<HTMLElement>('.map-view')!;
      expect(view.style.getPropertyValue('--map-w')).toBe('600');
      expect(view.style.getPropertyValue('--map-h')).toBe('1000');
      await card.push();
      await settle(() => {
        card.image()!.dispatchEvent(new Event('error'));
      });
      await card.detach();
      await card.attach();
      expect(card.image()).toBeNull();
    });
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

  it('is fixed in the panel view only, and not while it is previewed', async () => {
    stubWidth(1200);
    const { element, root } = await add(config);
    const shell = () => root.querySelector('.shell')!.className;
    const tell = (change: Partial<Pick<RoborockDashboardCard, 'layout' | 'preview'>>) =>
      settle(() => Object.assign(element, change));
    expect(shell()).toBe('shell wide');
    await tell({ layout: 'panel' });
    expect(shell()).toBe('shell wide fixed');
    // The card editor.
    await tell({ preview: true });
    expect(shell()).toBe('shell wide');
    await tell({ preview: false });
    expect(shell()).toBe('shell wide fixed');
    await tell({ layout: 'grid' });
    expect(shell()).toBe('shell wide');
    await tell({ layout: undefined });
    expect(shell()).toBe('shell wide');
  });

  it('draws no obstacle on the map while it is previewed', async () => {
    const fake = fakeConnection();
    const { element, root } = await add(config, fakeHass({ connection: fake.connection }));
    await settle(() => fake.latest('live').send(liveActive));
    await settle(() => {
      const img = root.querySelector<HTMLImageElement>('img.map')!;
      Object.defineProperty(img, 'naturalWidth', { value: 1024, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 768, configurable: true });
      img.dispatchEvent(new Event('load'));
    });
    expect(root.querySelectorAll('.map-pin')).toHaveLength(2);
    await settle(() => {
      element.preview = true;
    });
    expect(root.querySelectorAll('.map-pin')).toHaveLength(0);
  });

  it('takes the layout before it has anything to show', async () => {
    stubWidth(800);
    const element = document.createElement(CARD_TYPE) as RoborockDashboardCard;
    element.layout = 'panel';
    element.preview = undefined;
    await settle(() => {
      element.setConfig(config);
      element.hass = fakeHass();
      document.body.append(element);
    });
    expect(element.shadowRoot!.querySelector('.shell')!.className).toBe('shell medium fixed');
  });

  it('has an editor form and a stub config', () => {
    expect(RoborockDashboardCard.getConfigForm().schema[0].name).toBe('entity');
    expect(RoborockDashboardCard.getStubConfig(fakeHass())).toEqual({ entity: VACUUM });
  });
});
