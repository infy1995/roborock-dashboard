import { createTranslator } from '../i18n';
import {
  button,
  fakeConnection,
  fakeHass,
  mount,
  settle,
  texts,
  VACUUM,
} from '../testing/fake-hass';
import { PANELS, type PanelDef, type PanelProps } from './panels';
import { MapPicture } from '../ui/map-picture';
import { Shell } from './shell';

function History({ data, nav }: PanelProps) {
  const record = data.useRecord(7);
  return (
    <div>
      <p>
        history {String(nav.recordId)} {record.status}
      </p>
      <button onClick={data.loadMore}>more</button>
      <button onClick={() => nav.open('now')}>back</button>
      <button onClick={() => nav.open('history', null)}>close</button>
    </div>
  );
}

function Now({ nav }: PanelProps) {
  return (
    <div>
      <p>
        now {String(nav.available('history'))} {String(nav.recordId)}
      </p>
      <button onClick={() => nav.open('history', 7)}>details</button>
    </div>
  );
}

const both: PanelDef[] = [
  { id: 'now', titleKey: 'panel.now', component: Now },
  { id: 'history', titleKey: 'panel.history', component: History },
];

async function show(panels: readonly PanelDef[]) {
  const fake = fakeConnection();
  const calls: object[] = [];
  const hass = fakeHass({
    connection: fake.connection,
    callWS: <T,>(message: object) => {
      calls.push(message);
      return Promise.resolve({} as T);
    },
  });
  const root = await mount(
    <Shell
      hass={hass}
      entityId={VACUUM}
      name="Robot"
      stateText="Cleaning"
      panels={panels}
      t={createTranslator('en')}
    />,
  );
  return { root, fake, calls };
}

describe('shell', () => {
  it('has the Now and History panels', () => {
    expect(PANELS.map((p) => p.id)).toEqual(['now', 'history']);
  });

  it('shows a tab per panel and switches between them', async () => {
    const { root, calls } = await show(both);
    expect(texts(root, 'nav button')).toEqual(['Now', 'History']);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Now');
    await settle(() => button(root, 'History')!.click());
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('History');
    expect(root.textContent).toContain('history null ready');
    expect(calls).toEqual([{ type: 'roborock_dashboard/record', entity_id: VACUUM, record_id: 7 }]);
    await settle(() => button(root, 'back')!.click());
    expect(root.textContent).toContain('now true null');
  });

  it('opens a record in another panel', async () => {
    const { root } = await show(both);
    await settle(() => button(root, 'details')!.click());
    expect(root.textContent).toContain('history 7');
  });

  it('keeps the opened record across tabs until it is closed', async () => {
    const { root } = await show(both);
    await settle(() => button(root, 'details')!.click());
    await settle(() => button(root, 'Now')!.click());
    expect(root.textContent).toContain('now true 7');
    await settle(() => button(root, 'History')!.click());
    expect(root.textContent).toContain('history 7');
    await settle(() => button(root, 'close')!.click());
    expect(root.textContent).toContain('history null');
  });

  it('stays when asked for a panel it does not have', async () => {
    const { root } = await show(both.slice(0, 1));
    await settle(() => button(root, 'details')!.click());
    expect(root.textContent).toContain('now false null');
  });

  it('asks for 20 more cleans at a time, up to 1000', async () => {
    // Nothing confirms the subscriptions, which the card says as it ends them.
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const { root, fake } = await show(both);
    expect(fake.latest('history').message.limit).toBe(20);
    await settle(() => button(root, 'History')!.click());
    await settle(() => button(root, 'more')!.click());
    expect(fake.latest('history').message.limit).toBe(40);
    for (let i = 0; i < 50; i += 1) {
      await settle(() => button(root, 'more')!.click());
    }
    expect(fake.latest('history').message.limit).toBe(1000);
    debug.mockRestore();
  });

  it('shows the battery the live data reports, and a dash without one', async () => {
    const { root, fake } = await show(both);
    expect(root.querySelector('.name')?.textContent).toBe('Robot');
    expect(root.querySelector('.battery')).toBeNull();
    await settle(() => fake.latest('live').send({ battery: 82 }));
    expect(root.querySelector('.battery')?.textContent).toBe('Battery 82%');
    await settle(() => fake.latest('live').send({ battery: null }));
    expect(root.querySelector('.battery')?.textContent).toBe('Battery –');
  });
});

describe('shell and the map', () => {
  const imageState = (id: string, token: string) => ({
    entity_id: id,
    state: '2026-12-06',
    attributes: { entity_picture: `/api/image_proxy/${id}?token=${token}` },
  });

  /** A Now panel and a History panel that each show a map of an image entity. */
  const panels: PanelDef[] = [
    {
      id: 'now',
      titleKey: 'panel.now',
      component: ({ data, t }) => (
        <MapPicture picture={data.mapPicture('image.now')} t={t} />
      ),
    },
    {
      id: 'history',
      titleKey: 'panel.history',
      component: ({ data, t }) => (
        <MapPicture picture={data.mapPicture('image.history')} t={t} />
      ),
    },
  ];

  async function card(
    connected?: boolean,
    staleOf?: (hass: ReturnType<typeof fakeHass>) => ReturnType<typeof fakeHass>['states'],
  ) {
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection });
    hass.states['image.now'] = imageState('image.now', 'a');
    hass.states['image.history'] = imageState('image.history', 'b');
    hass.connected = connected;
    const element = (current: typeof hass) => (
      <Shell
        hass={current}
        entityId={VACUUM}
        name="Robot"
        stateText="Cleaning"
        panels={panels}
        t={createTranslator('en')}
        stale={staleOf?.(hass)}
      />
    );
    const root = await mount(element(hass));
    return { root, hass, element, fake };
  }

  const sources = (root: ParentNode) =>
    [...root.querySelectorAll('img.map')].map((image) => image.getAttribute('src'));

  it('gives the panels the picture of the state in hass', async () => {
    const { root } = await card();
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
  });

  it('mounts only the open panel, so the map of another panel is not requested', async () => {
    const { root } = await card();
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
    await settle(() => button(root, 'History')!.click());
    expect(sources(root)).toEqual(['/api/image_proxy/image.history?token=b&_=2026-12-06']);
    await settle(() => button(root, 'Now')!.click());
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
  });

  it('shows no map while Home Assistant is disconnected, and the map again when it is back', async () => {
    const { root, hass, element } = await card(false);
    expect(sources(root)).toEqual([]);
    await mount(element({ ...hass, connected: true }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=a&_=2026-12-06']);
  });

  it('asks for no picture after a reconnect until the states are new', async () => {
    const { root, hass, element, fake } = await card();
    expect(sources(root)).toHaveLength(1);
    // The connection is back and `connected` is true, but the states are the old ones.
    await settle(() => fake.reconnect());
    expect(sources(root)).toEqual([]);
    await mount(element({ ...hass, connected: true }), root);
    expect(sources(root)).toEqual([]);
    // Home Assistant refreshed the states: the token may have changed.
    const states = { ...hass.states, 'image.now': imageState('image.now', 'd') };
    await mount(element({ ...hass, states, connected: true }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=d&_=2026-12-06']);
  });

  it('forgets the states of an earlier reconnect at the next one', async () => {
    const { root, hass, element, fake } = await card();
    await settle(() => fake.reconnect());
    const states = { ...hass.states, 'image.now': imageState('image.now', 'd') };
    await mount(element({ ...hass, states }), root);
    expect(sources(root)).toHaveLength(1);
    await settle(() => fake.reconnect());
    expect(sources(root)).toEqual([]);
  });

  it('stops listening for the connection when it ends', async () => {
    const { root, fake } = await card();
    expect(fake.readyListeners.size).toBeGreaterThan(0);
    await mount(null, root);
    expect(fake.readyListeners.size).toBe(0);
  });

  it('asks for no picture of states that are kept from before it was detached', async () => {
    const kept = await card(undefined, (hass) => hass.states);
    expect(sources(kept.root)).toEqual([]);
    // Home Assistant sends other objects for the entity: the picture is current.
    const states = { ...kept.hass.states, 'image.now': imageState('image.now', 'e') };
    await mount(kept.element({ ...kept.hass, states }), kept.root);
    expect(sources(kept.root)).toEqual(['/api/image_proxy/image.now?token=e&_=2026-12-06']);
    const other = await card(undefined, () => ({ 'image.now': imageState('image.now', 'a') }));
    expect(sources(other.root)).toHaveLength(1);
  });

  it('follows a rotated token and a new image', async () => {
    const { root, hass, element } = await card();
    const states = { ...hass.states, 'image.now': { ...imageState('image.now', 'c'), state: 'new' } };
    await mount(element({ ...hass, states }), root);
    expect(sources(root)).toEqual(['/api/image_proxy/image.now?token=c&_=new']);
  });
});
