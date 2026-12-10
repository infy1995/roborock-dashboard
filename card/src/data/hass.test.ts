import { fakeHass, VACUUM } from '../testing/fake-hass';
import { findVacuum, mapPicture, mapSkipReason, partsUp, vacuumView, watchedEntities, type Hass } from './hass';

const up = (hass: Hass) => partsUp(hass, watchedEntities(hass.entities, VACUUM));

describe('hass', () => {
  it('finds the first vacuum of the Roborock integration', () => {
    const hass = fakeHass({
      entities: {
        'sensor.battery': { entity_id: 'sensor.battery', platform: 'roborock' },
        'vacuum.other': { entity_id: 'vacuum.other', platform: 'demo' },
        'vacuum.first': { entity_id: 'vacuum.first', platform: 'roborock' },
        'vacuum.second': { entity_id: 'vacuum.second', platform: 'roborock' },
      },
    });
    expect(findVacuum(hass)).toBe('vacuum.first');
  });

  it('finds nothing without such a vacuum', () => {
    expect(findVacuum(fakeHass({ entities: {} }))).toBeUndefined();
  });

  it('reads the name and the translated state of a vacuum', () => {
    expect(vacuumView(fakeHass(), VACUUM)).toMatchObject({ name: 'Robot', stateText: 'Cleaning' });
  });

  it('vacuumView gives the raw state', () => {
    expect(vacuumView(fakeHass(), VACUUM)).toEqual({
      name: 'Robot',
      state: 'cleaning',
      stateText: 'Cleaning',
    });
  });

  it('names a vacuum without a friendly name by its entity id', () => {
    const hass = fakeHass({
      states: { [VACUUM]: { entity_id: VACUUM, state: 'docked', attributes: {} } },
    });
    expect(vacuumView(hass, VACUUM)?.name).toBe(VACUUM);
  });

  it('knows nothing about a missing entity', () => {
    expect(vacuumView(fakeHass(), 'vacuum.gone')).toBeNull();
  });

  it('lists what of the integration is up for a vacuum', () => {
    const entry = (entity_id: string, platform: string, device_id?: string) => ({
      [entity_id]: { entity_id, platform, device_id },
    });
    const state = (entity_id: string, value: string) => ({
      [entity_id]: { entity_id, state: value, attributes: {} },
    });
    const hass = fakeHass({
      entities: {
        ...entry(VACUUM, 'roborock', 'one'),
        ...entry('sensor.last', 'roborock_dashboard', 'one'),
        ...entry('sensor.gone', 'roborock_dashboard', 'one'),
        ...entry('event.restored', 'roborock_dashboard', 'one'),
        ...entry('sensor.other', 'roborock_dashboard', 'two'),
        ...entry('sensor.core', 'roborock', 'one'),
      },
      states: {
        ...state(VACUUM, 'docked'),
        ...state('sensor.last', 'unknown'),
        ...state('event.restored', 'unavailable'),
        ...state('sensor.other', '1'),
        ...state('sensor.core', '1'),
      },
    });
    expect(watchedEntities(hass.entities, VACUUM)).toEqual([
      VACUUM,
      'sensor.last',
      'sensor.gone',
      'event.restored',
    ]);
    expect(up(hass)).toEqual(['roborock_dashboard', VACUUM, 'sensor.last']);
  });

  it('counts no entities for a vacuum without a device', () => {
    const hass = fakeHass({
      config: { components: [] },
      entities: {
        'sensor.loose': { entity_id: 'sensor.loose', platform: 'roborock_dashboard' },
      },
      states: { 'sensor.loose': { entity_id: 'sensor.loose', state: '1', attributes: {} } },
    });
    expect(up(hass)).toEqual([]);
  });
});

describe('mapPicture', () => {
  const MAP = 'image.map';
  const PICTURE = '/api/image_proxy/image.map?token=abc';
  const withMap = (
    state: string,
    attributes: Record<string, string> = {},
    extra: Partial<Hass> = {},
  ) =>
    fakeHass({
      states: { ...fakeHass().states, [MAP]: { entity_id: MAP, state, attributes } },
      ...extra,
    });

  it('gives the picture and the name of the entity', () => {
    const hass = withMap('2026-12-06T10:00:00+00:00', {
      entity_picture: PICTURE,
      friendly_name: 'Downstairs',
    });
    expect(mapPicture(hass, MAP)).toEqual({
      url: `${PICTURE}&_=2026-12-06T10%3A00%3A00%2B00%3A00`,
      name: 'Downstairs',
    });
  });

  it('starts the query with ? when the picture has none, and names it by its id', () => {
    const hass = withMap('2026', { entity_picture: '/local/map.png' });
    expect(mapPicture(hass, MAP)).toEqual({ url: '/local/map.png?_=2026', name: MAP });
  });

  it('changes the url with the state, so that a new image under one token shows', () => {
    const first = mapPicture(withMap('one', { entity_picture: PICTURE }), MAP);
    const second = mapPicture(withMap('two', { entity_picture: PICTURE }), MAP);
    expect(first!.url).not.toBe(second!.url);
  });

  it.each([
    ['no id', undefined, withMap('1', { entity_picture: PICTURE })],
    ['a null id', null, withMap('1', { entity_picture: PICTURE })],
    ['an empty id', '', withMap('1', { entity_picture: PICTURE })],
    ['a missing state', 'image.gone', withMap('1', { entity_picture: PICTURE })],
    ['an unavailable entity', MAP, withMap('unavailable', { entity_picture: PICTURE })],
    ['an unknown entity', MAP, withMap('unknown', { entity_picture: PICTURE })],
    ['no picture', MAP, withMap('1')],
    ['an empty picture', MAP, withMap('1', { entity_picture: '' })],
    ['a lost connection', MAP, withMap('1', { entity_picture: PICTURE }, { connected: false })],
  ])('gives nothing for %s', (_name, id, hass) => {
    expect(mapPicture(hass, id)).toBeNull();
  });

  it.each([
    ['not connected', MAP, withMap('1', { entity_picture: PICTURE }, { connected: false })],
    ['no map entity named', null, withMap('1', { entity_picture: PICTURE })],
    ['the map entity is not in Home Assistant', 'image.gone', withMap('1')],
    ['the map entity is unavailable', MAP, withMap('unavailable', { entity_picture: PICTURE })],
    ['the map entity is unavailable', MAP, withMap('unknown', { entity_picture: PICTURE })],
    ['the map entity has no picture', MAP, withMap('1')],
    [null, MAP, withMap('1', { entity_picture: PICTURE })],
  ])('tells why there is no picture: %s', (reason, id, hass) => {
    expect(mapSkipReason(hass, id)).toBe(reason);
  });

  it('tells that it waits for a new state', () => {
    const hass = withMap('1', { entity_picture: PICTURE });
    expect(mapSkipReason(hass, MAP, hass.states)).toBe(
      'waiting for a new state after a reconnect or a reattach',
    );
  });

  it('counts a missing connected as connected', () => {
    const hass = withMap('1', { entity_picture: PICTURE });
    expect(hass.connected).toBeUndefined();
    expect(mapPicture(hass, MAP)).not.toBeNull();
  });

  it('gives nothing while the state is the one kept from before a reconnect', () => {
    const before = withMap('1', { entity_picture: PICTURE });
    const stale = before.states;
    expect(mapPicture({ ...before, connected: true }, MAP, stale)).toBeNull();
    // The state of another entity or a new object of this one is fresh.
    const fresh = withMap('1', { entity_picture: `${PICTURE}2` });
    expect(mapPicture(fresh, MAP, stale)).not.toBeNull();
    expect(mapPicture(before, MAP, { ...stale, [MAP]: undefined })).not.toBeNull();
  });
});
