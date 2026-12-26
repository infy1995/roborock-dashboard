import { fakeHass, noFacts, VACUUM } from '../testing/fake-hass';
import { createTranslator } from '../i18n';
import { daysSinceClean, isDrivenByHand, isPatrol, recharging, vacuumFacts as factsOf } from './facts';
import type { Hass, HassEntity } from './hass';

/** The facts as the shell asks for them: whose error is unknown, and the language of the card. */
const vacuumFacts = (hass: Hass, entityId: string, unknown: readonly ('vacuum' | 'dock')[] = [], language = 'en') =>
  factsOf(hass, entityId, unknown, createTranslator(language));

const DUID = 'robot-one';

const devices = (): NonNullable<Hass['devices']> => ({
  robot: { identifiers: [['roborock', DUID]] },
  dock: { identifiers: [['roborock', `${DUID}_dock`]] },
  // Another vacuum and its dock.
  other: { identifiers: [['roborock', 'robot-two']] },
  other_dock: { identifiers: [['roborock', 'robot-two_dock']] },
});

/** A value of core: its translation key, state, unit and device. */
type Value = [key: string, state: string, unit?: string, device?: string, platform?: string];

function home(values: Value[], more: Partial<Hass> = {}): Hass {
  const entities: Hass['entities'] = {
    [VACUUM]: { entity_id: VACUUM, platform: 'roborock', device_id: 'robot' },
  };
  const states: Hass['states'] = {};
  values.forEach(([key, state, unit, device = 'robot', platform = 'roborock'], index) => {
    const id = `sensor.value_${index}`;
    entities[id] = { entity_id: id, platform, device_id: device, translation_key: key };
    states[id] = { entity_id: id, state, attributes: { unit_of_measurement: unit } };
  });
  return fakeHass({
    entities,
    states,
    devices: devices(),
    formatEntityState: ({ state, attributes }: HassEntity) =>
      attributes.unit_of_measurement ? `${state} ${attributes.unit_of_measurement}` : `<${state}>`,
    ...more,
  });
}

const facts = (values: Value[], more?: Partial<Hass>) => vacuumFacts(home(values, more), VACUUM);

/** The parts that ALL has, in the order of the app. */
const SENSORS = ['filter', 'main_brush', 'side_brush', 'sensor', 'dock_brush', 'strainer'];
const ALL: Value[] = [
  ['filter_time_left', '75', 'h'],
  ['main_brush_time_left', '150', 'h'],
  ['side_brush_time_left', '50', 'h'],
  ['sensor_time_left', '30', 'h'],
  ['cleaning_brush_time_left', '60', 'h', 'dock'],
  ['strainer_time_left', '150', 'h', 'dock'],
  ['clean_percent', '45', '%'],
  ['dock_error', 'duct_blockage', undefined, 'dock'],
  ['vacuum_error', 'wheels_jammed'],
  ['mop_drying_remaining_time', '1.5', 'h', 'dock'],
  ['water_shortage', 'on'],
  ['clean_box_empty', 'on', undefined, 'dock'],
  ['dirty_box_full', 'on', undefined, 'dock'],
  ['total_cleaning_count', '321'],
  ['total_cleaning_area', '4567', 'm²'],
  ['total_cleaning_time', '89', 'h'],
];

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logged = (): string[] => (debug.mock.calls as unknown[][]).map((call) => call.join(' '));

/** Core's binary sensor of charging, which has a device class and no translation key. */
function charging(state: string, more: { device?: string; domain?: string; deviceClass?: string } = {}) {
  const { device = 'robot', domain = 'binary_sensor', deviceClass = 'battery_charging' } = more;
  const hass = home([]);
  const id = `${domain}.demo_charging`;
  hass.entities[id] = { entity_id: id, platform: 'roborock', device_id: device };
  hass.states[id] = { entity_id: id, state, attributes: { device_class: deviceClass } };
  return vacuumFacts(hass, VACUUM).charging;
}

describe('charging', () => {
  it('is what core tells of the battery, by the device class of its sensor', () => {
    expect(charging('on')).toBe(true);
    expect(charging('off')).toBe(false);
  });

  it('is not known otherwise', () => {
    expect(charging('unavailable')).toBeNull();
    expect(charging('on', { device: 'dock' })).toBeNull();
    expect(charging('on', { domain: 'sensor' })).toBeNull();
    expect(charging('on', { deviceClass: 'running' })).toBeNull();
    expect(facts([])!.charging).toBeNull();
  });
});

describe('vacuum facts', () => {
  it('reads everything core knows about the vacuum and its dock', () => {
    expect(facts(ALL)).toEqual({
      progress: '45 %',
      progressValue: 45,
      charging: null,
      station: [],
      // The time shows only while core's switch says the dock dries (there is none here).
      drying: null,
      fluidEmpty: null,
      warnings: [
        { key: 'water_shortage' },
        { key: 'clean_water_empty' },
        { key: 'dirty_water_full' },
        { error: 'vacuum', code: 'wheels_jammed', text: 'Wheels jammed' },
        { error: 'dock', code: 'duct_blockage', text: 'Dust duct clogged' },
      ],
      parts: [
        { key: 'filter', percent: 50, used: 75, life: 150, left: 0.5, hoursLeft: 75, text: null, overdue: false, soon: false },
        { key: 'main_brush', percent: 50, used: 150, life: 300, left: 0.5, hoursLeft: 150, text: null, overdue: false, soon: false },
        { key: 'side_brush', percent: 25, used: 150, life: 200, left: 0.25, hoursLeft: 50, text: null, overdue: false, soon: false },
        { key: 'sensor', percent: 100, used: 0, life: 30, left: 1, hoursLeft: 30, text: null, overdue: false, soon: false },
        { key: 'dock_brush', percent: 20, used: null, life: 300, left: 0.2, hoursLeft: null, text: null, overdue: false, soon: true },
        { key: 'strainer', percent: 100, used: null, life: 150, left: 1, hoursLeft: null, text: null, overdue: false, soon: false },
      ],
      partsUnknown: false,
      partsUnread: [],
      totals: { count: '<321>', area: '4567 m²', time: '89 h', hours: 89 },
      currentRoom: null,
    });
  });

  it("takes the room the robot is in from core's sensor of it, its state being the name", () => {
    expect(facts([['current_room', 'Living room']]).currentRoom).toBe('Living room');
    for (const state of ['unknown', 'unavailable', ' ']) {
      expect(facts([['current_room', state]]).currentRoom).toBeNull();
    }
    // Only the vacuum's own sensor.
    expect(facts([['current_room', 'Kitchen', undefined, 'other']]).currentRoom).toBeNull();
  });

  it('has nothing without the values', () => {
    expect(facts([])).toEqual(noFacts());
  });

  it('has nothing for a vacuum that the registry does not have', () => {
    expect(vacuumFacts(home(ALL), 'vacuum.gone')).toEqual(noFacts());
    expect(facts(ALL, { entities: { [VACUUM]: { entity_id: VACUUM } } })).toEqual(noFacts());
  });

  it("ignores another vacuum and another vacuum's dock", () => {
    const values: Value[] = [
      ['filter_time_left', '75', 'h', 'other'],
      ['strainer_time_left', '75', 'h', 'other_dock'],
      ['dock_error', 'duct_blockage', undefined, 'other_dock'],
    ];
    expect(facts(values)).toEqual(noFacts());
  });

  it("takes no other vacuum's dock for a vacuum without one", () => {
    const { robot, other, other_dock } = devices();
    const values: Value[] = [['strainer_time_left', '75', 'h', 'other_dock']];
    expect(facts(values, { devices: { robot, other, other_dock } })).toEqual(noFacts());
    expect(logged()).toContain('roborock-dashboard-card: no dock device of the vacuum');
  });

  it("ignores the entities of other integrations, also the card's own", () => {
    const values: Value[] = [
      ['filter_time_left', '75', 'h', 'robot', 'roborock_dashboard'],
      ['clean_percent', '45', '%', 'dock', 'template'],
    ];
    expect(facts(values)).toEqual(noFacts());
  });

  it('leaves out an entity without a state', () => {
    const hass = home(ALL, { states: {} });
    expect(vacuumFacts(hass, VACUUM)).toEqual({ ...noFacts(), partsUnread: SENSORS });
  });

  it.each(['unknown', 'unavailable'])('leaves out what is %s', (state) => {
    const values = ALL.map(([key, , unit, device]): Value => [key, state, unit, device]);
    expect(facts(values)).toEqual({ ...noFacts(), partsUnread: SENSORS });
  });

  it('knows the state of the parts only while each that has a sensor tells its share', () => {
    const filter: Value = ['filter_time_left', '75', 'h'];
    expect(facts([filter]).partsUnknown).toBe(false);
    for (const [state, unit] of [['unknown', 'h'], ['unavailable', 'h'], ['3', 'items']]) {
      expect(facts([filter, ['strainer_time_left', state, unit, 'dock']]).partsUnknown).toBe(true);
    }
    const missing = facts([filter, ['main_brush_time_left', 'unknown', 'h'], ['sensor_time_left', 'soon', 'h'], ['strainer_time_left', '3', 'items', 'dock']]);
    expect(missing.partsUnread).toEqual(['main_brush', 'sensor']);
    expect(missing.parts.map((part) => part.key)).toEqual(['filter', 'strainer']);
    expect(logged()).toContain('roborock-dashboard-card: parts without a value: %s main_brush, sensor');
    // One that is due is known in any unit.
    expect(facts([filter, ['sensor_time_left', '0', 'items']]).partsUnknown).toBe(false);
  });

  it('warns of nothing while the sensors are off', () => {
    const values: Value[] = [
      ['water_shortage', 'off'],
      ['clean_box_empty', 'off', undefined, 'dock'],
      ['dirty_box_full', 'off', undefined, 'dock'],
    ];
    expect(facts(values).warnings).toEqual([]);
  });

  it('knows that a dock is ok and a vacuum has no error, each in its own word', () => {
    expect(
      facts([
        ['vacuum_error', 'none'],
        ['dock_error', 'ok', undefined, 'dock'],
      ]).warnings,
    ).toEqual([]);
    expect(
      facts([
        ['vacuum_error', 'ok'],
        ['dock_error', 'none', undefined, 'dock'],
      ]).warnings,
    ).toEqual([
      { error: 'vacuum', code: 'ok', text: '<ok>' },
      { error: 'dock', code: 'none', text: '<none>' },
    ]);
  });

  const TANKS = [
    ['water_empty', 'clean_box_empty', 'clean_water_empty', 'Check the clean water tank'],
    ['waste_water_tank_full', 'dirty_box_full', 'dirty_water_full', 'Check the dirty water tank'],
  ] as const;

  it.each(TANKS)('says %s once while its sensor warns of it', (error, sensor, key) => {
    const hass = home([
      ['dock_error', error, undefined, 'dock'],
      [sensor, 'on', undefined, 'dock'],
    ]);
    expect(vacuumFacts(hass, VACUUM).warnings).toEqual([{ key }]);
    vacuumFacts(hass, VACUUM);
    expect(logged().filter((line) => line.includes('dock error'))).toEqual([
      `roborock-dashboard-card: dock error not shown, the %s warning says it ${key}`,
    ]);
  });

  it.each(TANKS)('keeps %s while its sensor does not warn of it', (error, sensor, _key, text) => {
    const dock: Value = ['dock_error', error, undefined, 'dock'];
    const shown = [{ error: 'dock', code: error, text }];
    expect(facts([dock]).warnings).toEqual(shown);
    for (const state of ['off', 'unavailable', 'unknown']) {
      expect(facts([dock, [sensor, state, undefined, 'dock']]).warnings).toEqual(shown);
    }
    expect(logged().filter((line) => line.includes('dock error'))).toEqual([]);
  });

  it('drops no other error for a water warning', () => {
    const warnings = facts([
      ['water_shortage', 'on'],
      ['clean_box_empty', 'on', undefined, 'dock'],
      ['dirty_box_full', 'on', undefined, 'dock'],
      ['vacuum_error', 'water_empty'],
      ['dock_error', 'duct_blockage', undefined, 'dock'],
    ]).warnings;
    expect(warnings.slice(3)).toEqual([
      { error: 'vacuum', code: 'water_empty', text: '<water_empty>' },
      { error: 'dock', code: 'duct_blockage', text: 'Dust duct clogged' },
    ]);
    // Each tank has its own sensor, and a shortage of water is neither.
    expect(
      facts([
        ['water_shortage', 'on'],
        ['dirty_box_full', 'on', undefined, 'dock'],
        ['dock_error', 'water_empty', undefined, 'dock'],
      ]).warnings,
    ).toContainEqual({ error: 'dock', code: 'water_empty', text: 'Check the clean water tank' });
  });

  it('marks the error of a low battery, which has an icon of its own', () => {
    expect(facts([['vacuum_error', 'low_battery']]).warnings).toEqual([
      { error: 'vacuum', code: 'low_battery', text: 'Low battery', low: true },
    ]);
    expect(facts([['vacuum_error', 'wheels_jammed']]).warnings).toEqual([
      { error: 'vacuum', code: 'wheels_jammed', text: 'Wheels jammed' },
    ]);
  });

  it("words an error by the card's own names, whatever Home Assistant says", () => {
    const hass = home([
      ['vacuum_error', 'main_brush_jammed'],
      ['dock_error', 'no_dustbin', undefined, 'dock'],
    ]);
    expect(vacuumFacts(hass, VACUUM).warnings).toEqual([
      { error: 'vacuum', code: 'main_brush_jammed', text: 'Main brush jammed' },
      // The robot's own error of that name is another one ("No dustbin").
      { error: 'dock', code: 'no_dustbin', text: 'Check the dust bag' },
    ]);
    expect(vacuumFacts(hass, VACUUM, [], 'pl').warnings).toEqual([
      { error: 'vacuum', code: 'main_brush_jammed', text: 'Zablokowana szczotka główna' },
      { error: 'dock', code: 'no_dustbin', text: 'Sprawdź worek na kurz' },
    ]);
  });

  it("keeps Home Assistant's words for an error the card has no name for, else its key with spaces", () => {
    const values: Value[] = [['dock_error', 'a_new_dock_error', undefined, 'dock']];
    expect(facts(values).warnings).toEqual([{ error: 'dock', code: 'a_new_dock_error', text: '<a_new_dock_error>' }]);
    expect(facts(values, { formatEntityState: ({ state }) => state }).warnings).toEqual([
      { error: 'dock', code: 'a_new_dock_error', text: 'a new dock error' },
    ]);
  });

  describe('an error the library does not know', () => {
    const UNREAD: Value[] = [
      ['vacuum_error', 'unknown'],
      ['dock_error', 'unknown', undefined, 'dock'],
    ];

    it('warns of none while the errors are only not reported yet', () => {
      expect(vacuumFacts(home(UNREAD), VACUUM).warnings).toEqual([]);
    });

    it.each([
      [['vacuum'], [{ error: 'vacuum', unknown: true }]],
      [['dock'], [{ error: 'dock', unknown: true }]],
      [['vacuum', 'dock'], [{ error: 'vacuum', unknown: true }, { error: 'dock', unknown: true }]],
    ] as const)('warns of %j, with and without the sensors', (unknown, expected) => {
      expect(vacuumFacts(home(UNREAD), VACUUM, unknown).warnings).toEqual(expected);
      expect(vacuumFacts(home([]), VACUUM, unknown).warnings).toEqual(expected);
      expect(vacuumFacts(home([]), 'vacuum.gone', unknown).warnings).toEqual(expected);
    });

    it('never warns of the same error twice: a sensor with a value says it', () => {
      expect(vacuumFacts(home([['vacuum_error', 'wheels_jammed']]), VACUUM, ['vacuum']).warnings).toEqual([
        { error: 'vacuum', code: 'wheels_jammed', text: 'Wheels jammed' },
      ]);
    });
  });

  it.each(['0', '-12.5'])('says that a part with %s time left is overdue', (state) => {
    const parts = facts([
      ['filter_time_left', state, 'h'],
      ['strainer_time_left', state, 'h', 'dock'],
      ['sensor_time_left', state, 'w'],
    ]).parts;
    const over = Number(state);
    expect(parts).toEqual([
      { key: 'filter', percent: 0, used: Math.round(150 - over), life: 150, left: 0, hoursLeft: over, text: null, overdue: true, soon: false },
      { key: 'sensor', percent: 0, used: Math.round(30 - over * 168), life: 30, left: 0, hoursLeft: over * 168, text: null, overdue: true, soon: false },
      { key: 'strainer', percent: 0, used: null, life: 150, left: 0, hoursLeft: null, text: null, overdue: true, soon: false },
    ]);
  });

  // What the Roborock app shows for these: hours used, and the share left rounded up.
  it.each([
    ['filter_time_left', '131.6', 18, 88],
    ['main_brush_time_left', '281.4', 19, 94],
    ['side_brush_time_left', '176.25', 24, 89],
    ['sensor_time_left', '17.3', 13, 58],
  ])('counts %s as the Roborock app does', (key, state, used, percent) => {
    expect(facts([[key, state, 'h']]).parts[0]).toMatchObject({ used, percent });
  });

  // 150 h of a filter: 20% is 30 h, 21% begins above it, 1% is anything above 0.
  it.each([
    ['0', 'h', 0, false],
    ['0.5', 'h', 1, true],
    ['30', 'h', 20, true],
    ['30.1', 'h', 21, false],
    ['2', 'y', null, false],
  ])('a filter with %s %s left has the share %s and is due soon: %s', (state, unit, percent, soon) => {
    expect(facts([['filter_time_left', state, unit]]).parts[0]).toMatchObject({ percent, soon });
  });

  // The dock's parts count uses: the share of the uses left, from those spent, rounded up.
  it.each([
    ['cleaning_brush_time_left', '210', 70],
    ['strainer_time_left', '45', 31],
    ['strainer_time_left', '10.5', 7],
    ['strainer_time_left', '1', 1],
  ])('counts %s of %s left as the Roborock app does', (key, state, percent) => {
    expect(facts([[key, state, 'h', 'dock']]).parts[0].percent).toBe(percent);
  });

  it.each([
    ['ms', '270000000'],
    ['s', '270000'],
    ['min', '4500'],
    ['h', '75'],
    ['d', '3.125'],
  ])('measures the time left in %s', (unit, state) => {
    expect(facts([['filter_time_left', state, unit]]).parts).toEqual([
      { key: 'filter', percent: 50, used: 75, life: 150, left: 0.5, hoursLeft: 75, text: null, overdue: false, soon: false },
    ]);
  });

  it.each([
    // Greek mu, as core writes it.
    ['μs', '270000000000'],
    ['w', '0.44642857142857145'],
  ])('measures the time left in %s too, as core allows it for a duration', (unit, state) => {
    const [part] = facts([['filter_time_left', state, unit]]).parts;
    expect(part).toMatchObject({ percent: 50, used: 75, text: null });
    expect(part!.left).toBeCloseTo(0.5, 9);
  });

  it('keeps the words of Home Assistant, without a share or hours, for another unit', () => {
    expect(facts([['filter_time_left', '2', 'y']]).parts).toEqual([
      { key: 'filter', percent: null, used: null, life: 150, left: null, hoursLeft: null, text: '2 y', overdue: false, soon: false },
    ]);
    expect(facts([['filter_time_left', '2']]).parts).toEqual([
      { key: 'filter', percent: null, used: null, life: 150, left: null, hoursLeft: null, text: '<2>', overdue: false, soon: false },
    ]);
    // The number of a dock part says nothing then.
    expect(facts([['strainer_time_left', '2', 'y', 'dock']]).parts).toEqual([
      { key: 'strainer', percent: null, used: null, life: 150, left: null, hoursLeft: null, text: null, overdue: false, soon: false },
    ]);
  });

  it.each([
    ['89', 'h', 89],
    ['5340', 'min', 89],
    ['0.5', 'h', null],
    ['3', 'y', null],
  ])('counts the time of all cleans of %s %s in whole hours from one hour', (state, unit, hours) => {
    expect(facts([['total_cleaning_time', state, unit]]).totals.hours).toBe(hours);
  });

  it('never fills a bar beyond the full life', () => {
    expect(facts([['sensor_time_left', '31', 'h']]).parts[0].left).toBe(1);
  });

  it('leaves out a part whose state is not a number', () => {
    expect(facts([['filter_time_left', 'soon', 'h']]).parts).toEqual([]);
  });

  it.each(['', ' '])('leaves out a value with the empty state "%s"', (state) => {
    expect(
      facts([
        ['filter_time_left', state, 'h'],
        ['dock_error', state, undefined, 'dock'],
      ]),
    ).toEqual({ ...noFacts(), partsUnread: ['filter'] });
  });

  it('copes with a device registry that has holes', () => {
    const registry = {
      robot: devices().robot,
      gone: undefined,
      bare: {} as NonNullable<Hass['devices']>[string],
      dock: devices().dock,
    };
    expect(
      facts([['strainer_time_left', '75', 'h', 'dock']], { devices: registry }).parts,
    ).toHaveLength(1);
    expect(
      facts([['clean_percent', '45', '%']], {
        devices: { robot: {} as NonNullable<Hass['devices']>[string] },
      }).progress,
    ).toBe('45 %');
  });

  it("progressValue is the sensor's number", () => {
    expect(facts([['clean_percent', '45', '%']]).progressValue).toBe(45);
    expect(facts([['clean_percent', '7.5', '%']]).progressValue).toBe(7.5);
    expect(facts([['clean_percent', 'many', '%']]).progressValue).toBeNull();
    expect(facts([]).progressValue).toBeNull();
  });

  it('says nothing of drying once no time is left', () => {
    expect(facts([['mop_drying_remaining_time', '0', 'h', 'dock']]).drying).toBeNull();
  });

  it('reads the states anew while the registry is the same', () => {
    const hass = home([['clean_percent', '45', '%']]);
    expect(vacuumFacts(hass, VACUUM).progress).toBe('45 %');
    const id = 'sensor.value_0';
    const states = { [id]: { ...hass.states[id]!, state: '46' } };
    expect(vacuumFacts({ ...hass, states }, VACUUM).progress).toBe('46 %');
  });

  it('searches the registry anew only when it changes', () => {
    const hass = home([
      ['clean_percent', '45', '%'],
      ['strainer_time_left', '75', 'h', 'dock'],
    ]);
    expect(vacuumFacts(hass, VACUUM).parts).toHaveLength(1);
    // The same objects are not searched again.
    delete hass.devices!.dock;
    delete hass.entities['sensor.value_0'];
    expect(vacuumFacts(hass, VACUUM).parts).toHaveLength(1);
    expect(vacuumFacts(hass, VACUUM).progress).toBe('45 %');
    // New devices.
    const without = { ...hass, devices: { ...hass.devices } };
    expect(vacuumFacts(without, VACUUM).parts).toEqual([]);
    expect(vacuumFacts(without, VACUUM).progress).toBeNull();
    // New entities, with the same devices.
    const entities = { ...without.entities };
    entities['sensor.value_0'] = {
      entity_id: 'sensor.value_0',
      platform: 'roborock',
      device_id: 'robot',
      translation_key: 'clean_percent',
    };
    expect(vacuumFacts({ ...without, entities }, VACUUM).progress).toBe('45 %');
  });

  it('keeps vacuums that share a registry apart', () => {
    const hass = home([['clean_percent', '45', '%']]);
    hass.entities['vacuum.two'] = { entity_id: 'vacuum.two', device_id: 'other' };
    expect(vacuumFacts(hass, VACUUM).progress).toBe('45 %');
    expect(vacuumFacts(hass, 'vacuum.two').progress).toBeNull();
    expect(vacuumFacts(hass, VACUUM).progress).toBe('45 %');
  });

  it.each([
    ['no device registry', undefined],
    ['no devices', {}],
    ['no dock', { robot: devices().robot }],
  ])("reads the vacuum's values with %s", (_, registry) => {
    const values: Value[] = [
      ['clean_percent', '45', '%'],
      ['strainer_time_left', '75', 'h', 'dock'],
    ];
    const result = facts(values, { devices: registry });
    expect(result.progress).toBe('45 %');
    expect(result.parts).toEqual([]);
    expect(logged()).toContain('roborock-dashboard-card: no dock device of the vacuum');
  });

  it('logs how many values were found, when that changes', () => {
    const hass = home(ALL);
    vacuumFacts(hass, VACUUM);
    vacuumFacts({ ...hass }, VACUUM);
    expect(logged()).toEqual(['roborock-dashboard-card: values of core found: %s of 17 16']);
    vacuumFacts({ ...hass, states: {} }, VACUUM);
    expect(logged().slice(1)).toEqual([
      'roborock-dashboard-card: values of core found: %s of 17 0',
      `roborock-dashboard-card: parts without a value: %s ${SENSORS.join(', ')}`,
    ]);
  });

  it('logs a vacuum that is not in the registry, once until it is back', () => {
    const hass = home([]);
    const gone = { ...hass, entities: {} };
    vacuumFacts(gone, VACUUM);
    vacuumFacts(gone, VACUUM);
    const message =
      'roborock-dashboard-card: no values of core: the vacuum has no device in the registry';
    expect(logged()).toEqual([message]);
    vacuumFacts(hass, VACUUM);
    debug.mockClear();
    vacuumFacts(gone, VACUUM);
    expect(logged()).toEqual([message]);
  });

  it('logs a missing dock device once', () => {
    const hass = home([], { devices: {} });
    vacuumFacts(hass, VACUUM);
    vacuumFacts(hass, VACUUM);
    expect(logged().filter((line) => line.includes('dock'))).toEqual([
      'roborock-dashboard-card: no dock device of the vacuum',
    ]);
  });

  it('logs a unit without a bar when it appears and changes', () => {
    const hass = home([['filter_time_left', '2', 'y']]);
    const bars = () => logged().filter((line) => line.includes('no bar'));
    vacuumFacts(hass, VACUUM);
    vacuumFacts(hass, VACUUM);
    expect(bars()).toEqual(['roborock-dashboard-card: no bar for %s: its unit is %s filter y']);
    const id = 'sensor.value_0';
    const unit = (value: string) => ({
      ...hass,
      states: { [id]: { ...hass.states[id]!, attributes: { unit_of_measurement: value } } },
    });
    vacuumFacts(unit('m'), VACUUM);
    expect(bars()).toHaveLength(2);
    vacuumFacts(unit('h'), VACUUM);
    vacuumFacts(unit('m'), VACUUM);
    expect(bars()).toHaveLength(3);
  });

  it('logs a part without a unit as having none', () => {
    facts([['filter_time_left', '2']]);
    expect(logged()).toContain('roborock-dashboard-card: no bar for %s: its unit is %s filter none');
  });

  it('logs no device id or identifier', () => {
    const hass = home(ALL);
    vacuumFacts(hass, VACUUM);
    vacuumFacts({ ...hass, devices: {} }, VACUUM);
    vacuumFacts({ ...hass, entities: {} }, VACUUM);
    expect(JSON.stringify(debug.mock.calls)).not.toMatch(/robot|sensor\.|vacuum\./);
  });
});

/** A switch of core on the dock (or the vacuum), by translation key. */
function withSwitches(switches: [key: string, state: string, device?: string, domain?: string][], values: Value[] = []) {
  const hass = home(values);
  switches.forEach(([key, state, device = 'dock', domain = 'switch'], index) => {
    const id = `${domain}.dock_switch_${index}`;
    hass.entities[id] = { entity_id: id, platform: 'roborock', device_id: device, translation_key: key };
    hass.states[id] = { entity_id: id, state, attributes: {} };
  });
  return hass;
}

describe('the switches of the station', () => {
  it('are core\'s three dock switches, in the order of the buttons, with what they are doing', () => {
    const hass = withSwitches([
      ['mop_drying', 'on'],
      ['dust_emptying', 'off'],
      ['mop_washing', 'off'],
    ]);
    expect(vacuumFacts(hass, VACUUM).station).toEqual([
      { action: 'empty', entityId: 'switch.dock_switch_1', on: false },
      { action: 'wash', entityId: 'switch.dock_switch_2', on: false },
      { action: 'dry', entityId: 'switch.dock_switch_0', on: true },
    ]);
  });

  it('are only the ones the dock has and that answer', () => {
    const hass = withSwitches([
      ['dust_emptying', 'unavailable'],
      ['mop_washing', 'unknown'],
      ['mop_drying', 'on'],
    ]);
    expect(vacuumFacts(hass, VACUUM).station.map(({ action }) => action)).toEqual(['dry']);
    expect(vacuumFacts(home([]), VACUUM).station).toEqual([]);
  });

  it('are not a sensor of the same key, nor another vacuum\'s', () => {
    const hass = withSwitches([
      ['dust_emptying', 'off', 'dock', 'sensor'],
      ['mop_washing', 'off', 'other_dock'],
      ['mop_drying', 'off', 'robot', 'switch'],
    ]);
    expect(vacuumFacts(hass, VACUUM).station.map(({ action }) => action)).toEqual(['dry']);
  });

  it('are logged once by what they are, without an id', () => {
    const hass = withSwitches([
      ['dust_emptying', 'off'],
      ['mop_drying', 'on'],
    ]);
    vacuumFacts(hass, VACUUM);
    vacuumFacts(hass, VACUUM);
    expect(logged().filter((line) => line.includes('station switches'))).toEqual([
      'roborock-dashboard-card: station switches of core: %s empty, dry',
    ]);
    // A change is logged again.
    const off = { ...hass, states: { ...hass.states, 'switch.dock_switch_1': { entity_id: 'switch.dock_switch_1', state: 'unavailable', attributes: {} } } };
    vacuumFacts(off, VACUUM);
    expect(logged().filter((line) => line.includes('station switches'))).toEqual([
      'roborock-dashboard-card: station switches of core: %s empty, dry',
      'roborock-dashboard-card: station switches of core: %s empty',
    ]);
  });
});

describe('the time of drying', () => {
  const time: Value[] = [['mop_drying_remaining_time', '1.5', 'h', 'dock']];
  const drying = (state: string | null) =>
    vacuumFacts(withSwitches(state === null ? [] : [['mop_drying', state]], time), VACUUM).drying;

  it('shows while the dry switch is on and time is left', () => {
    expect(drying('on')).toBe('1.5 h');
    expect(
      vacuumFacts(withSwitches([['mop_drying', 'on']], [['mop_drying_remaining_time', '0', 'h', 'dock']]), VACUUM).drying,
    ).toBeNull();
  });

  it('does not show while the switch is off, unknown, unavailable or missing', () => {
    for (const state of ['off', 'unknown', 'unavailable', null]) {
      expect(drying(state)).toBeNull();
    }
  });
});

describe('recharging', () => {
  it.each([
    [true, 'charging', 13, true],
    // By either source: core's sensor may be missing or late.
    [null, 'charging', 13, true],
    [true, null, 13, true],
    [false, 'idle', 13, false],
    [null, null, null, false],
    // Full: core's sensor stays on then.
    [true, 'charging_complete', 99, false],
    [true, 'charging', 100, false],
  ])('sensor %s, state %s, battery %s is %s', (sensor, state, battery, expected) => {
    expect(recharging(sensor, { state, battery })).toBe(expected);
  });

  it('goes by the sensor before the live data came', () => {
    expect(recharging(true, null)).toBe(true);
    expect(recharging(null, null)).toBe(false);
  });
});

describe('the floor cleaning solution', () => {
  const sensor = (state: string): Value => ['clean_fluid_empty', state, undefined, 'dock'];

  it.each([
    ['on', true],
    ['off', false],
    ['unavailable', null],
    ['unknown', null],
    [' ', null],
  ])("reads core's sensor of the dock at %j as %s", (state, fluidEmpty) => {
    const result = facts([sensor(state)]);
    expect(result.fluidEmpty).toBe(fluidEmpty);
    // It is no warning, whatever it says.
    expect(result.warnings).toEqual([]);
  });

  it('knows nothing without the sensor, also a disabled one, which the registry does not list', () => {
    expect(facts([]).fluidEmpty).toBeNull();
    const hass = home([sensor('on')]);
    const { [VACUUM]: vacuum } = hass.entities;
    expect(vacuumFacts({ ...hass, entities: { [VACUUM]: vacuum! } }, VACUUM).fluidEmpty).toBeNull();
    // Only the sensor of the vacuum's own dock.
    expect(facts([['clean_fluid_empty', 'on', undefined, 'other_dock']]).fluidEmpty).toBeNull();
  });

  it('logs that it is missing, once', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const hass = home([sensor('on')]);
    vacuumFacts(hass, VACUUM);
    vacuumFacts({ ...hass }, VACUUM);
    const said = debug.mock.calls.filter(([message]) => String(message).includes('cleaning solution'));
    expect(said).toEqual([['roborock-dashboard-card: the floor cleaning solution is empty or removed']]);
    debug.mockRestore();
  });
});

describe('what the robot does that is no clean', () => {
  it.each([
    ['patrol', true, false],
    ['manual_mode', false, true],
    ['remote_control_active', false, true],
    ['cleaning', false, false],
    [null, false, false],
  ])('%s: a patrol %s, driven by hand %s', (state, patrol, byHand) => {
    expect([isPatrol({ state }), isDrivenByHand({ state })]).toEqual([patrol, byHand]);
  });

  it('is nothing without live data', () => {
    expect([isPatrol(null), isDrivenByHand(null)]).toEqual([false, false]);
  });
});

describe('the days since the last clean', () => {
  const HOUR = 3_600_000;
  const now = Date.parse('2026-12-25T12:00:00Z');
  const ended = (hours: number, begin = hours + 1) => ({
    begin: new Date(now - begin * HOUR).toISOString(),
    end: new Date(now - hours * HOUR).toISOString(),
  });

  it('are told in whole days, only past 72 hours', () => {
    expect(daysSinceClean([ended(71.9)], now)).toBeNull();
    expect(daysSinceClean([ended(72)], now)).toBeNull();
    expect(daysSinceClean([ended(72.1)], now)).toBe(3);
    expect(daysSinceClean([ended(95.9)], now)).toBe(3);
    expect(daysSinceClean([ended(96)], now)).toBe(4);
  });

  it('are those of the newest clean, however the list is sorted', () => {
    expect(daysSinceClean([ended(200), ended(100), ended(300)], now)).toBe(4);
    expect(daysSinceClean([ended(200), ended(2)], now)).toBeNull();
  });

  it('count from an end the live timeline has and the list does not', () => {
    const seconds = (hours: number) => (now - hours * HOUR) / 1000;
    expect(daysSinceClean([ended(200)], now, seconds(1))).toBeNull();
    expect(daysSinceClean([ended(200)], now, seconds(100))).toBe(4);
    // An older one, or that of the newest clean, says nothing new.
    expect(daysSinceClean([ended(100)], now, seconds(200))).toBe(4);
    expect(daysSinceClean([ended(100)], now, null)).toBe(4);
  });

  it('go by the newest clean also beside a record without a beginning', () => {
    const blank = { begin: null, end: null };
    for (const list of [[blank, ended(200), ended(2)], [ended(200), blank, ended(2)], [ended(200), ended(2), blank]]) {
      expect(daysSinceClean(list, now)).toBeNull();
    }
    for (const list of [[blank, ended(100)], [ended(100), blank], [ended(200), blank, ended(100)]]) {
      expect(daysSinceClean(list, now)).toBe(4);
    }
  });

  it('are not known without a clean, or without the end of the newest one', () => {
    expect(daysSinceClean([], now)).toBeNull();
    expect(daysSinceClean([ended(200), { ...ended(100), end: null }], now)).toBeNull();
    expect(daysSinceClean([{ begin: null, end: null }], now)).toBeNull();
  });

  it('take the end of the live timeline where the newest record tells none, unless it is of an earlier clean', () => {
    const seconds = (hours: number) => (now - hours * HOUR) / 1000;
    const open = { ...ended(100), end: null };
    expect(daysSinceClean([ended(200), open], now, seconds(99))).toBe(4);
    expect(daysSinceClean([ended(200), open], now, seconds(1))).toBeNull();
    expect(daysSinceClean([ended(200), open], now, seconds(200))).toBeNull();
    expect(daysSinceClean([], now, seconds(100))).toBeNull();
  });
});
