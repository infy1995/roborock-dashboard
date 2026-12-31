import commands from '../../../tests/fixtures/websocket/commands.json';
import recorded from '../../../tests/fixtures/websocket/live_active.json';
import wetDry from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import wetDryHistory from '../../../tests/fixtures/websocket/wet_dry_history.json';
import type { Hass } from '../data/hass';
import {
  fakeConnection,
  fakeHass,
  MAP,
  settle,
  stubWidth,
  texts,
  VACUUM,
} from '../testing/fake-hass';
import { WET_DRY_STYLES } from '../styles/wet-dry';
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

  it('has an editor form and a stub config', async () => {
    expect(RoborockDashboardCard.getConfigForm().schema.map(({ name }) => name)).toEqual(['device', 'entity', 'controls', 'room_colors']);
    expect(await RoborockDashboardCard.getStubConfig(fakeHass())).toEqual({ entity: VACUUM });
  });
});

describe('the vacuum of a device', () => {
  const DEVICE = commands.wet_dry.requests.subscribe_wet_dry.device_id;
  const byDevice = { type: `custom:${CARD_TYPE}`, device: DEVICE };
  let fake: ReturnType<typeof fakeConnection>;
  /** A `hass` in which the device has these entities. */
  const hassWith = (entities: Hass['entities'] = {}, more: Partial<Hass> = {}) =>
    fakeHass({ connection: fake.connection, entities, ...more });
  const ofDevice = (entity_id: string, platform = 'roborock', device_id = DEVICE): Hass['entities'] => ({
    [entity_id]: { entity_id, platform, device_id },
  });
  const sent = () => fake.subscriptions.map(({ message }) => message as { entity_id?: string; device_id?: string });
  const said = (root: ParentNode) => texts(root, '.notice')[0];
  const styled = (root: ShadowRoot) => root.querySelector('style')!.textContent!.includes(WET_DRY_STYLES);
  const shownAs = 'roborock-dashboard-card: the chosen device is shown as: %s';

  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    stubWidth(390);
    fake = fakeConnection();
  });
  afterEach(async () => {
    await settle(() => document.body.replaceChildren());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is shown as a robot, by the vacuum entity of the device', async () => {
    const { root } = await add(byDevice, hassWith(ofDevice(VACUUM)));
    expect(sent().map(({ entity_id }) => entity_id)).toEqual([VACUUM, VACUUM]);
    expect(root.querySelector('.name')?.textContent).toBe('Robot');
    expect(texts(root, 'nav button')).toContain('History');
    expect(styled(root)).toBe(false);
    expect(console.debug).toHaveBeenCalledWith(shownAs, 'a robot');
  });

  it.each([
    ['nothing', {}],
    ['another domain', ofDevice('sensor.battery')],
    ['another platform', ofDevice(VACUUM, 'demo')],
    ['another device', ofDevice(VACUUM, 'roborock', 'other')],
  ])('is shown as a wet-dry vacuum where the device has %s', async (_what, entities) => {
    const { root } = await add(byDevice, hassWith(entities as Hass['entities']));
    expect(sent()).toEqual([expect.objectContaining({ device_id: DEVICE })]);
    expect(texts(root, 'nav button')).toEqual(['Now', 'History']);
    expect(styled(root)).toBe(true);
    expect(console.debug).toHaveBeenCalledWith(shownAs, 'a wet-dry vacuum');
  });

  it('gives way to the entity', async () => {
    const { root } = await add({ ...byDevice, entity: 'vacuum.gone' }, hassWith(ofDevice(VACUUM)));
    expect(said(root)).toBe('vacuum.gone was not found. Choose another vacuum in the card editor.');
    expect(sent()).toEqual([]);
  });

  it('is looked for in the registry once, not at every change of a state', async () => {
    let scans = 0;
    const entities = new Proxy(ofDevice('sensor.battery'), {
      ownKeys: (target) => {
        scans += 1;
        return Reflect.ownKeys(target);
      },
    });
    const { element } = await add(byDevice, hassWith(entities));
    await settle(() => (element.hass = hassWith(entities)));
    const settled = scans;
    expect(settled).toBeGreaterThan(0);
    await settle(() => (element.hass = hassWith(entities)));
    expect(scans).toBe(settled);
  });

  it('follows the registry: a robot once its vacuum entity is there', async () => {
    const { element, root } = await add(byDevice, hassWith({}));
    await settle(() => fake.subscriptions[0].accept());
    await settle(() => (element.hass = hassWith(ofDevice(VACUUM))));
    expect(root.querySelector('nav')).not.toBeNull();
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalled();
  });

  it.each([[{}], [{ device: '' }], [{ device: 7 }]])('is asked for with %o, and nothing else', async (config) => {
    const { root } = await add({ type: byDevice.type, ...config }, hassWith());
    expect(said(root)).toBe('Choose a vacuum in the card editor.');
    expect(sent()).toEqual([]);
  });

  it('starts afresh from a robot to a wet-dry vacuum and back', async () => {
    const hass = hassWith(ofDevice(VACUUM, 'roborock', 'robot-device'));
    const { element, root } = await add({ ...byDevice, device: 'robot-device' }, hass);
    const accept = () => settle(() => fake.subscriptions.forEach((subscription) => subscription.accept()));
    const ended = () => fake.subscriptions.map((subscription) => subscription.unsubscribe.mock.calls.length);
    await accept();
    expect(ended()).toEqual([0, 0]);

    await settle(() => element.setConfig(byDevice));
    await accept();
    expect(ended()).toEqual([1, 1, 0]);
    expect(sent()[2]).toMatchObject({ device_id: DEVICE });
    expect(styled(root)).toBe(true);
    await settle(() => fake.subscriptions[2].send(wetDry));
    expect(texts(root, '.state-pill')).toEqual(['Docked']);

    await settle(() => element.setConfig({ ...byDevice, device: 'robot-device' }));
    expect(ended()).toEqual([1, 1, 1, 0, 0]);
    expect(styled(root)).toBe(false);
    expect(root.querySelector('nav')).not.toBeNull();
  });

  it('starts afresh for another wet-dry vacuum', async () => {
    const { element, root } = await add(byDevice, hassWith());
    await settle(() => fake.subscriptions[0].accept());
    await settle(() => fake.subscriptions[0].send(wetDry));
    await settle(() => element.setConfig({ ...byDevice, device: 'other' }));
    expect(sent().map(({ device_id }) => device_id)).toEqual([DEVICE, 'other']);
    expect(said(root)).toBe('Loading…');
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalled();
  });

  it('begins its History anew for another wet-dry vacuum', async () => {
    const { element, root } = await add(byDevice, hassWith({}, { callWS: vi.fn().mockResolvedValue(wetDryHistory) }));
    const openHistory = async () => {
      await settle(() => fake.subscriptions.at(-1)!.send(wetDry));
      await settle(() => root.querySelectorAll<HTMLElement>('nav button')[1].click());
      await settle(() => {});
    };
    const clean = () => root.querySelector<HTMLElement>('[data-record]');
    await openHistory();
    await settle(() => clean()!.click());
    expect([clean(), root.querySelector('.back')]).toEqual([null, expect.anything()]);
    await settle(() => element.setConfig({ ...byDevice, device: 'other' }));
    await openHistory();
    expect([clean(), root.querySelector('.back')]).toEqual([expect.anything(), null]);
  });

  describe('with the tab Settings of a wet-dry vacuum open', () => {
    const current = (root: ParentNode) => texts(root, 'nav [aria-current="page"]');
    const inSettings = async (hass = hassWith()) => {
      const { element, root } = await add(byDevice, hass);
      await settle(() => fake.subscriptions[0].send(wetDry));
      await settle(() => root.querySelectorAll<HTMLElement>('nav button')[2].click());
      expect(current(root)).toEqual(['Settings']);
      return { element, root };
    };

    it('begins at Now for another vacuum, wet-dry or a robot', async () => {
      const { element, root } = await inSettings(hassWith(ofDevice(VACUUM, 'roborock', 'robot-device')));
      await settle(() => element.setConfig({ ...byDevice, device: 'other' }));
      expect([texts(root, 'nav button'), current(root)]).toEqual([['Now', 'History'], ['Now']]);
      await settle(() => fake.subscriptions[1].send(wetDry));
      expect(current(root)).toEqual(['Now']);
      await settle(() => element.setConfig({ ...byDevice, device: 'robot-device' }));
      await settle(() => element.setConfig(byDevice));
      expect([texts(root, 'nav button'), current(root)]).toEqual([['Now', 'History'], ['Now']]);
      await settle(() => fake.subscriptions.at(-1)!.send(wetDry));
      expect(current(root)).toEqual(['Now']);
    });

    it('keeps it through a change of another option, and goes to Now without the controls', async () => {
      const { element, root } = await inSettings();
      await settle(() => element.setConfig({ ...byDevice, room_colors: 'vivid' }));
      expect(current(root)).toEqual(['Settings']);
      await settle(() => element.setConfig({ ...byDevice, controls: false }));
      expect([texts(root, 'nav button'), current(root)]).toEqual([['Now', 'History'], ['Now']]);
      await settle(() => element.setConfig(byDevice));
      expect(current(root)).toEqual(['Now']);
    });
  });

  it('shows a wet-dry vacuum by the name the user gave it, else by its own', async () => {
    const named = (device: object) => hassWith({}, { devices: { [DEVICE]: { identifiers: [], ...device } } });
    const { element, root } = await add(byDevice, named({ name: 'F25 Ultra', name_by_user: 'Mop' }));
    expect(texts(root, 'header .name')[0]).toBe('Mop');
    await settle(() => (element.hass = named({ name: 'F25 Ultra', name_by_user: null })));
    expect(texts(root, 'header .name')[0]).toBe('F25 Ultra');
    await settle(() => (element.hass = named({})));
    expect(texts(root, 'header .name')[0]).toBe('Vacuum');
  });

  // The suction, the water, self-clean, Dry, the dock program and two parts.
  it.each([[undefined, 7], [true, 7], [false, 0]])('has the buttons of a wet-dry vacuum with controls: %s', async (controls, count) => {
    const { root } = await add({ ...byDevice, controls }, hassWith());
    await settle(() => fake.subscriptions[0].send(wetDry));
    expect(root.querySelectorAll('.panel button')).toHaveLength(count);
  });

  it('says that it loads, then that it waits for the vacuum, and heals by itself', async () => {
    const { root } = await add(byDevice, hassWith());
    expect(said(root)).toBe('Loading…');
    await settle(() => fake.subscriptions[0].send(commands.wet_dry.waiting));
    expect(said(root)).toMatch(/^Waiting for/);
    await settle(() => fake.subscriptions[0].send(wetDry));
    expect(said(root)).toBeUndefined();
    expect(texts(root, '.state-pill')).toEqual(['Docked']);
    // The vacuum went away under the open card.
    await settle(() => fake.subscriptions[0].send(commands.wet_dry.waiting));
    expect(said(root)).toMatch(/^Waiting for/);
  });

  it.each([
    ['not_wet_dry', /cannot show this device/],
    ['not_found', /was not found/],
    ['unknown_command', /integration/i],
    ['forbidden', /forbidden/],
  ])('says why there is nothing to show of a wet-dry vacuum: %s', async (code, words) => {
    const { root } = await add(byDevice, hassWith());
    await settle(() => fake.subscriptions[0].reject({ code }));
    expect(said(root)).toMatch(words);
    expect(root.querySelector('.panel button')).toBeNull();
  });

  it('subscribes to a wet-dry vacuum again after Home Assistant was reloaded', async () => {
    const { root } = await add(byDevice, hassWith());
    await settle(() => fake.subscriptions[0].send(wetDry));
    await settle(() => fake.lose());
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => fake.subscriptions[1].send({ ...wetDry, phase: 'scheduled', code: 12 }));
    expect(texts(root, '.state-pill')).toEqual(['Scheduled']);
  });
});
