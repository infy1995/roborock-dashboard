import commands from '../../../tests/fixtures/websocket/commands.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import type { Hass } from '../data/hass';
import { fakeConnection, fakeHass, settle, stubWidth, texts } from '../testing/fake-hass';
import { RoborockWetDryCard, WET_DRY_CARD_TITLE, WET_DRY_CARD_TYPE } from './element';

const DEVICE = commands.wet_dry.requests.subscribe_wet_dry.device_id;

customElements.define(WET_DRY_CARD_TYPE, RoborockWetDryCard);

let card: RoborockWetDryCard;
let fake: ReturnType<typeof fakeConnection>;
let hass: Hass;
beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  stubWidth(390);
  fake = fakeConnection();
  hass = fakeHass({ connection: fake.connection });
});
afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.lang = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(config: object = { device: DEVICE }): Promise<ShadowRoot> {
  card = document.createElement(WET_DRY_CARD_TYPE) as RoborockWetDryCard;
  card.setConfig({ type: `custom:${WET_DRY_CARD_TYPE}`, ...config });
  card.hass = hass;
  await settle(() => document.body.append(card));
  return card.shadowRoot!;
}
const said = (root: ParentNode) => texts(root, '.notice')[0];

describe('the card of a wet-dry vacuum', () => {
  it('has its name in the picker and a size', () => {
    expect(WET_DRY_CARD_TITLE).toBe('Roborock Dashboard: wet-dry vacuum');
    expect(new RoborockWetDryCard().getCardSize()).toBeGreaterThan(0);
  });

  it('asks for the device in its form, in the language of the page', () => {
    document.documentElement.lang = 'pl';
    const { schema, computeLabel } = RoborockWetDryCard.getConfigForm();
    expect(schema).toEqual([{ name: 'device', required: true, selector: { device: { integration: 'roborock' } } }]);
    expect(computeLabel()).toBe('Odkurzacz na mokro');
  });

  it('begins with the first vacuum there is, or none', async () => {
    const callWS = vi.fn().mockResolvedValueOnce({ devices: ['one', 'two'] }).mockResolvedValueOnce({ devices: [] });
    const asked = fakeHass({ callWS });
    expect(await RoborockWetDryCard.getStubConfig(asked)).toEqual({ device: 'one' });
    expect(await RoborockWetDryCard.getStubConfig(asked)).toEqual({});
  });

  it.each([[{}], [{ device: '' }], [{ device: 7 }]])('asks for a vacuum and nothing else with %o', async (config) => {
    expect(said(await show(config))).toBe('Choose a wet-dry vacuum in the card editor.');
    expect(fake.subscriptions).toEqual([]);
  });

  it('stands a configuration with nothing in it', async () => {
    const root = await show();
    await settle(() => card.setConfig(null));
    expect(said(root)).toBe('Choose a wet-dry vacuum in the card editor.');
  });

  it('shows the vacuum by the name the user gave it, else by its own', async () => {
    const named = (device: object) => ({ ...hass, devices: { [DEVICE]: { identifiers: [], ...device } } }) as Hass;
    hass = named({ name: 'F25 Ultra', name_by_user: 'Mop' });
    const root = await show();
    expect(texts(root, 'header .name')[0]).toBe('Mop');
    await settle(() => (card.hass = named({ name: 'F25 Ultra', name_by_user: null })));
    expect(texts(root, 'header .name')[0]).toBe('F25 Ultra');
    await settle(() => (card.hass = named({})));
    expect(texts(root, 'header .name')[0]).toBe('Wet-dry vacuum');
  });

  it('says that it loads, then that it waits for the vacuum, and heals by itself', async () => {
    const root = await show();
    expect(said(root)).toBe('Loading…');
    await settle(() => fake.subscriptions[0].send(commands.wet_dry.waiting));
    expect(said(root)).toMatch(/^Waiting for/);
    await settle(() => fake.subscriptions[0].send(docked));
    expect(said(root)).toBeUndefined();
    expect(texts(root, '.state-pill')).toEqual(['Docked']);
    // The vacuum went away under the open card.
    await settle(() => fake.subscriptions[0].send(commands.wet_dry.waiting));
    expect(said(root)).toMatch(/^Waiting for/);
  });

  it.each([
    ['not_wet_dry', /wet-dry/],
    ['not_found', /./],
    ['unknown_command', /integration/i],
    ['forbidden', /forbidden/],
  ])('says why there is nothing to show: %s', async (code, words) => {
    const root = await show();
    await settle(() => fake.subscriptions[0].reject({ code }));
    expect(said(root)).toMatch(words);
    expect(root.querySelector('.panel button')).toBeNull();
  });

  it('subscribes again after Home Assistant was reloaded', async () => {
    const root = await show();
    await settle(() => fake.subscriptions[0].send(docked));
    await settle(() => fake.lose());
    await settle(() => fake.reconnect());
    expect(fake.subscriptions).toHaveLength(2);
    await settle(() => fake.subscriptions[1].send({ ...docked, phase: 'scheduled', code: 12 }));
    expect(texts(root, '.state-pill')).toEqual(['Scheduled']);
  });

  it('starts afresh for another vacuum', async () => {
    const root = await show();
    await settle(() => fake.subscriptions[0].send(docked));
    await settle(() => card.setConfig({ type: 'x', device: 'other' }));
    expect(fake.subscriptions.map(({ message }) => message.device_id)).toEqual([DEVICE, 'other']);
    expect(said(root)).toBe('Loading…');
    expect(fake.subscriptions[0].unsubscribe).toHaveBeenCalled();
  });
});
