import { fakeHass } from '../testing/fake-hass';
import { configForm, parseConfig, stubConfig } from './config';

describe('config', () => {
  it('reads the vacuum and ignores keys it does not know', () => {
    expect(parseConfig({ type: 'custom:x', entity: 'vacuum.robot', panels: ['map'] })).toEqual({
      type: 'custom:x',
      entity: 'vacuum.robot',
    });
  });

  it.each([{ type: 'x' }, { entity: '' }, { entity: 5 }, null, 'x'])(
    'has no vacuum in %j',
    (config) => {
      expect(parseConfig(config).entity).toBeUndefined();
    },
  );

  it('reads the device of a vacuum, beside the entity too', () => {
    expect(parseConfig({ type: 'x', device: 'one' })).toEqual({ type: 'x', device: 'one' });
    expect(parseConfig({ type: 'x', entity: 'vacuum.robot', device: 'one' })).toEqual({
      type: 'x',
      entity: 'vacuum.robot',
      device: 'one',
    });
    for (const device of ['', 7, null, undefined]) {
      expect(parseConfig({ type: 'x', device })).toEqual({ type: 'x' });
    }
  });

  it('offers in the editor the device while there is no entity, and the entity only while there is one', () => {
    expect(configForm().schema).toEqual([
      {
        name: 'device',
        selector: { device: { integration: 'roborock' } },
        visible: { field: 'entity', operator: 'not_exists' },
      },
      {
        name: 'entity',
        selector: { entity: { domain: 'vacuum', integration: 'roborock' } },
        visible: { field: 'entity', operator: 'exists' },
      },
      { name: 'controls', selector: { boolean: {} } },
      {
        name: 'room_colors',
        selector: { select: { mode: 'dropdown', options: [{ value: 'calm', label: 'Calm' }, { value: 'vivid', label: 'Vivid' }] } },
      },
    ]);
  });

  it('labels the field in the language of the page', () => {
    const { computeLabel } = configForm();
    expect(computeLabel()).toBe('Vacuum');
    document.documentElement.lang = 'pl';
    expect(computeLabel()).toBe('Odkurzacz');
    expect(computeLabel({ name: 'device' })).toBe('Odkurzacz');
    document.documentElement.lang = '';
  });

  it('says below the settings of a robot that they are of robots only', () => {
    const { computeHelper } = configForm();
    for (const name of ['controls', 'room_colors']) {
      expect(computeHelper({ name })).toBe('Only for robot vacuums.');
    }
    for (const name of ['device', 'entity']) {
      expect(computeHelper({ name })).toBeUndefined();
    }
    document.documentElement.lang = 'pl';
    expect(computeHelper({ name: 'controls' })).toBe('Tylko dla robotów.');
    document.documentElement.lang = '';
  });

  it('starts a new card with the device of the first robot, and asks nothing', async () => {
    const callWS = vi.fn();
    const hass = fakeHass({
      callWS,
      entities: { 'vacuum.robot': { entity_id: 'vacuum.robot', platform: 'roborock', device_id: 'robot' } },
    });
    expect(await stubConfig(hass)).toEqual({ device: 'robot' });
    expect(callWS).not.toHaveBeenCalled();
  });

  it('starts a new card with the entity of a robot that has no device', async () => {
    expect(await stubConfig(fakeHass())).toEqual({ entity: 'vacuum.robot' });
  });

  it('starts a new card without a robot with the first wet-dry vacuum, or with nothing', async () => {
    const callWS = vi.fn().mockResolvedValueOnce({ devices: ['one', 'two'] }).mockResolvedValueOnce({ devices: [] });
    const hass = fakeHass({ callWS, entities: {} });
    expect(await stubConfig(hass)).toEqual({ device: 'one' });
    expect(await stubConfig(hass)).toEqual({});
  });
});

describe('the controls option', () => {
  it('is kept only when it is false', () => {
    expect(parseConfig({ type: 'x', entity: 'vacuum.robot', controls: false })).toEqual({
      type: 'x',
      entity: 'vacuum.robot',
      controls: false,
    });
    for (const controls of [true, 'false', 0, null, undefined]) {
      expect(parseConfig({ type: 'x', controls })).toEqual({ type: 'x' });
    }
  });

  it('is offered in the editor with a label in the language of the page', () => {
    const { schema, computeLabel } = configForm();
    expect(schema[2]).toEqual({ name: 'controls', selector: { boolean: {} } });
    expect(computeLabel({ name: 'controls' })).toBe('Show the controls');
    document.documentElement.lang = 'pl';
    expect(computeLabel({ name: 'controls' })).toBe('Pokaż przyciski sterowania');
    document.documentElement.lang = '';
  });
});

describe('the colours of the rooms', () => {
  it('are kept only when they are the vivid ones', () => {
    expect(parseConfig({ type: 'x', room_colors: 'vivid' })).toEqual({ type: 'x', room_colors: 'vivid' });
    for (const roomColors of ['calm', 'Vivid', true, null, undefined]) {
      expect(parseConfig({ type: 'x', room_colors: roomColors })).toEqual({ type: 'x' });
    }
  });

  it('are offered in the editor in the language of the page', () => {
    document.documentElement.lang = 'pl';
    const { schema, computeLabel } = configForm();
    expect(computeLabel({ name: 'room_colors' })).toBe('Kolory pokoi');
    expect(schema.at(-1)!.selector.select!.options.map(({ label }) => label)).toEqual(['Spokojne', 'Mocne']);
    document.documentElement.lang = '';
  });
});
