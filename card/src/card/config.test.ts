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

  it('offers a Roborock vacuum selector in the editor', () => {
    expect(configForm().schema).toEqual([
      {
        name: 'entity',
        required: true,
        selector: { entity: { domain: 'vacuum', integration: 'roborock' } },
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
    expect(computeLabel()).toBe('Robot');
    document.documentElement.lang = '';
  });

  it('starts a new card with the first Roborock vacuum', () => {
    expect(stubConfig(fakeHass())).toEqual({ entity: 'vacuum.robot' });
    expect(stubConfig(fakeHass({ entities: {} }))).toEqual({});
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
    expect(schema[1]).toEqual({ name: 'controls', selector: { boolean: {} } });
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
