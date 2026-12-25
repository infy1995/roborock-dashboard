import example from '../../../../tests/fixtures/websocket/statistics.json';
import type { StatisticsMap, StatisticsPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { roomsPart } from './room-stats';

const figures: StatisticsPayload = example;
const [ground, upstairs] = figures.maps;
type Room = StatisticsMap['rooms'][number];

/** A room cleaned once, on the day before `today`. */
const room = (name: string | null, change: Partial<Room> = {}): Room => ({
  room: 16,
  name,
  since: '2026-11-11',
  restarted: false,
  last: '2026-12-24T08:00:00+00:00',
  last_day: '2026-12-24',
  times: 1,
  seconds: null,
  cells: 500,
  ...change,
});
const on = (day: string): Partial<Room> => ({ last: `${day}T08:00:00+00:00`, last_day: day });
const NEVER: Partial<Room> = { last: null, last_day: null, times: 0 };
/** A map whose cleans all say their rooms. */
const mapOf = (rooms: Room[], change: Partial<StatisticsMap> = {}): StatisticsMap => ({
  ...ground,
  untold: 0,
  untold_last: null,
  untold_last_day: null,
  zones: { times: 0, last: null, last_day: null },
  rooms: rooms.map((one, index) => ({ ...one, room: 16 + index })),
  ...change,
});

async function show(maps: StatisticsMap[], language = 'en') {
  document.body.replaceChildren();
  const part = roomsPart({ ...figures, maps }, { t: createTranslator(language), language });
  return mount(<>{part.missing === undefined && part.element}</>);
}
/** Each row as its texts. */
const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.figures > li')].map((row) => texts(row, '.figure-label, .figure-value, .figure-note'));
const lines = (root: ParentNode) => texts(root, '.figures-line');

afterEach(() => document.body.replaceChildren());

describe('the rooms', () => {
  it('stand with the one cleaned longest ago first, those never cleaned last by name', async () => {
    const root = await show([
      mapOf([
        room('Kitchen', { ...on('2026-12-25'), times: 21, seconds: 540 }),
        room('Study', NEVER),
        room('Office', { ...on('2026-12-16'), times: 3, seconds: 660 }),
        room('Attic', NEVER),
        room('Hallway', { times: 2 }),
      ]),
    ]);
    expect(rows(root)).toEqual([
      ['Office', '9 days ago', '3 times, usually 11 min'],
      ['Hallway', 'yesterday', '2 times'],
      ['Kitchen', 'today', '21 times, usually 9 min'],
      ['Attic', 'not once since 11 November'],
      ['Study', 'not once since 11 November'],
    ]);
    expect(texts(root, '.section-title, .section-note')).toEqual(['Rooms', 'last 30\u00a0days']);
    expect(root.querySelector('.section-head path')!.getAttribute('d')).toBe(ICONS.roomStats);
    expect(lines(root)).toEqual([]);
    expect(root.querySelector('.day-label')).toBeNull();
  });

  it('go by the time within a day, and by the name within a clean', async () => {
    const at = (time: string) => ({ ...on('2026-12-25'), last: `2026-12-25T${time}:00+00:00` });
    const root = await show([
      mapOf([room('Late', at('18:00')), room('Second', at('09:00')), room('First', at('09:00'))]),
    ]);
    expect(texts(root, '.figure-label')).toEqual(['First', 'Second', 'Late']);
  });

  it('count from the day in Home Assistant\'s zone, not from the time', async () => {
    // Two days apart, which no zone of a browser makes of this time.
    const apart = { last: '2026-12-23T08:00:00+00:00', last_day: '2026-12-25' };
    expect(rows(await show([mapOf([room('Kitchen', apart)])]))).toEqual([['Kitchen', 'today', 'once']]);
  });

  it('show only the day of a room that was not cleaned in the last days', async () => {
    const root = await show([mapOf([room('Office', { ...on('2026-11-12'), times: 0 })])]);
    expect(rows(root)).toEqual([['Office', '43 days ago']]);
  });

  it('say since when a room is counted that was split', async () => {
    const split = { restarted: true, since: '2026-11-26' };
    const root = await show([mapOf([room('Bedroom', { ...split, times: 3 }), room('Office', { ...split, ...NEVER })])]);
    expect(rows(root)).toEqual([
      ['Bedroom', 'yesterday', '3 times', 'counted since 26 November'],
      ['Office', 'not once since 26 November'],
    ]);
  });

  it('never say that a room was not cleaned where nobody knows', async () => {
    const untold = { untold_last: '2026-11-13T08:00:00+00:00', untold_last_day: '2026-11-13' };
    expect(rows(await show([mapOf([room('Wardrobe', NEVER)], untold)]))).toEqual([['Wardrobe', 'no data']]);
    const counted = room('Wardrobe', { ...NEVER, restarted: true, since: '2026-11-26' });
    expect(rows(await show([mapOf([counted], untold)]))).toEqual([['Wardrobe', 'no data', 'counted since 26 November']]);
    // The day of a split that only the current map shows is not known.
    const split = room('Wardrobe', { ...NEVER, restarted: true, since: null });
    expect(rows(await show([mapOf([split])]))).toEqual([['Wardrobe', 'no data']]);
  });

  it('name a room without a name by its number', async () => {
    const root = await show([mapOf([room(null), room('')])]);
    expect(texts(root, '.figure-label')).toEqual(['Room 16', 'Room 17']);
  });
});

describe('the zones', () => {
  it('are the last row, without a time', async () => {
    const zones = { times: 4, last: '2026-12-10T08:00:00+00:00', last_day: '2026-12-10' };
    const root = await show([mapOf([room('Kitchen')], { zones })]);
    expect(rows(root)).toEqual([
      ['Kitchen', 'yesterday', 'once'],
      ['Zones', '15 days ago', '4 times'],
    ]);
    const older = { times: 0, last: '2026-11-15T08:00:00+00:00', last_day: '2026-11-15' };
    expect(rows(await show([mapOf([], { zones: older })]))).toEqual([['Zones', '40 days ago']]);
  });
});

describe('the cleans that named no room', () => {
  const untold = (count: number, day = '2026-12-20') => ({
    untold: count,
    untold_last: `${day}T08:00:00+00:00`,
    untold_last_day: day,
  });

  it.each([
    [1, '1 clean did not say which rooms, so some dates may be too old.', 'Przy 1 sprzątaniu robot'],
    [2, '2 cleans did not say which rooms, so some dates may be too old.', 'Przy 2 sprzątaniach robot'],
    [22, '22 cleans did not say which rooms, so some dates may be too old.', 'Przy 22 sprzątaniach robot'],
  ])('are counted in one line (%s)', async (count, english, polish) => {
    const maps = [mapOf([room('Kitchen', on('2026-12-19'))], untold(count))];
    expect(lines(await show(maps))).toEqual([english]);
    expect(lines(await show(maps, 'pl'))[0]).toContain(polish);
  });

  it.each([
    [2, '2026-12-20'],
    [0, '2026-11-13'],
  ])('are not named when each room was cleaned after them (%s in the last days)', async (count, day) => {
    expect(lines(await show([mapOf([room('Kitchen'), room('Office')], untold(count, day))]))).toEqual([]);
  });

  it('are named beside a room without a clean, which may have been in them', async () => {
    const rooms = [room('Kitchen'), room('Attic', NEVER)];
    expect(lines(await show([mapOf(rooms, untold(1))]))).toHaveLength(1);
    expect(lines(await show([mapOf(rooms, untold(0, '2026-11-13'))]))).toHaveLength(1);
  });

  it('are named without a number where they are older', async () => {
    const line = 'Some earlier cleans did not say which rooms, so some dates may be too old.';
    const office = room('Office', { ...on('2026-10-20'), times: 0 });
    expect(lines(await show([mapOf([office], untold(0, '2026-11-13'))]))).toEqual([line]);
  });
});

describe('more than one map', () => {
  it('has the rooms of each under its name, with a line of its own', async () => {
    const root = await show([ground, upstairs]);
    expect(texts(root, '.day-label')).toEqual(['Ground floor', 'Map 1']);
    const groups = [...root.querySelectorAll('[role="group"]')];
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Ground floor', 'Map 1']);
    expect(groups.map((group) => texts(group, '.figure-label'))).toEqual([
      ['Living room', 'Kitchen', 'Room 18', 'Zones'],
      ['Bedroom'],
    ]);
    expect(groups.map((group) => lines(group).length)).toEqual([1, 0]);
  });

  it('keeps the name of a map beside one without a room, which is left out', async () => {
    expect(texts(await show([ground, mapOf([])]), '.day-label')).toEqual(['Ground floor']);
  });
});

it('without a room there is no section, and the log can say why', () => {
  const part = roomsPart({ ...figures, maps: [mapOf([])] }, { t: createTranslator('en'), language: 'en' });
  expect(part).toEqual({ key: 'rooms', missing: 'no room known' });
});

it.each([
  [1, null, '1 raz'],
  [2, null, '2 razy'],
  [5, 480, '5 razy, zwykle 8 min'],
  [22, 3900, '22 razy, zwykle 1 godz. 5 min'],
])('reads in Polish (%s)', async (times, seconds, text) => {
  const root = await show([mapOf([room('Kuchnia', { ...on('2026-12-03'), times, seconds }), room('Biuro', NEVER)])], 'pl');
  expect(rows(root)).toEqual([
    ['Kuchnia', '22 dni temu', text],
    ['Biuro', 'ani razu od 11 listopada'],
  ]);
});
