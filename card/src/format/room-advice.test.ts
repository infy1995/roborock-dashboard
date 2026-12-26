import type { DraftRoom } from '../data/room-advice';
import type { AdviceReason, RoomRow } from '../data/types';
import { createTranslator } from '../i18n';
import { changeLines, changeText, reasonText, suctionBars, waterBars, whyLines } from './room-advice';

const en = createTranslator('en');
const pl = createTranslator('pl');
const NOW: RoomRow = { id: 1, own: true, mode: 'mop', fan: 105, water: 202, route: 304, passes: 1 };
const VALUES = { mode: 'vac_and_mop', fan: 103, water: 201, route: 300, passes: 2 };
const room = (more: Partial<DraftRoom> = {}): DraftRoom => ({
  id: 1, now: NOW, values: VALUES,
  reasons: [{ code: 'kind', fan: 103, water: 201 }, { code: 'often', passes: 2, days: 3 }],
  kind: 'bedroom', floor: 'wood', by: 'advice', fixed: false, differs: new Set(['mode', 'fan', 'water', 'route', 'passes']), ...more,
});
/** A room that has settings already, those of `VALUES` but for what is given. */
const has = (more: Partial<RoomRow> = {}): Pick<DraftRoom, 'now'> => ({ now: { id: 1, own: true, ...VALUES, ...more } });
const reason = (one: AdviceReason, more: Partial<DraftRoom> = {}) => [
  reasonText(one, room(more), en, 'en'),
  reasonText(one, room(more), pl, 'pl'),
];

describe('why a room gets what is suggested', () => {
  it.each<[AdviceReason, Partial<DraftRoom>, string, string]>([
    [{ code: 'kind', fan: 103, water: 201 }, {}, 'Turbo suction and little water: bedroom', 'Ssanie turbo i mało wody: sypialnia'],
    [{ code: 'kind', water: 203 }, { kind: 'bathroom' }, 'A lot of water: bathroom', 'Dużo wody: łazienka'],
    [{ code: 'kind', water: 235 }, { kind: 'dining' }, 'Medium water: dining room', 'Średnio wody: jadalnia'],
    [{ code: 'floor', water: 202 }, {}, 'Medium water at most: wooden floor', 'Woda najwyżej średnia: drewniana podłoga'],
    [
      { code: 'floor', water: 202 }, { floor: null },
      'Medium water at most: the vacuum did not say what floor it is', 'Woda najwyżej średnia: robot nie podał rodzaju podłogi',
    ],
    [{ code: 'often', passes: 2, days: 3 }, {}, '2 passes: cleaned about every 3 days', '2 przejazdy: sprzątany co ok. 3 dni'],
    [{ code: 'dry' }, {}, 'No mopping: the vacuum only vacuums here', 'Bez mopowania: robot tu tylko odkurza'],
    [{ code: 'own', passes: 2 }, has(), 'Passes: as set for this room until now', 'Przejazdy: tak jak dotąd w tym pokoju'],
    [{ code: 'own', water: 201 }, has(), 'Water: as set for this room until now', 'Woda: tak jak dotąd w tym pokoju'],
    [
      { code: 'own', passes: 2, route: 300, fan: 103 }, has(),
      'Suction, route, and passes: as set for this room until now', 'Ssanie, trasa i przejazdy: tak jak dotąd w tym pokoju',
    ],
    [{ code: 'usual' }, {}, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', fan: 103, water: 201, route: 300 }, {}, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', fan: 103, passes: 1 }, { values: { ...VALUES, water: 200 } }, 'As usual in this home', 'Tak jak zwykle w domu'],
    // What the past cleans did not tell is not claimed.
    [{ code: 'usual', fan: 103, water: 201 }, {}, 'Suction and water: as usual in this home', 'Ssanie i woda: tak jak zwykle w domu'],
    // A robot without routes has no more to tell.
    [{ code: 'usual', fan: 103, water: 201 }, { values: { ...VALUES, route: null } }, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', passes: 1 }, {}, 'Passes: as usual in this home', 'Przejazdy: tak jak zwykle w domu'],
    [{ code: 'basic' }, {}, 'Basic settings', 'Ustawienia podstawowe'],
  ])('%o', (one, more, english, polish) => {
    expect(reason(one, more)).toEqual([english, polish]);
  });

  it('is left out where the card does not know it', () => {
    expect(reason({ code: 'pet' })).toEqual([null, null]);
    expect(reason({ code: 'own' }, has())).toEqual([null, null]);
    expect(reason({ code: 'kind', fan: 103 }, { kind: null })).toEqual([null, null]);
    expect(whyLines(room({ reasons: [{ code: 'pet' }, { code: 'dry' }] }), false, en, 'en')).toEqual([
      'No mopping: the vacuum only vacuums here',
    ]);
  });

  it('names of what a room keeps only what it still has', () => {
    const own = { code: 'own', fan: 103, water: 201, passes: 2 };
    expect(reason(own, has({ fan: 101 }))[0]).toBe('Water and passes: as set for this room until now');
    expect(reason(own, has({ fan: 101, water: 203, passes: 1 }))).toEqual([null, null]);
    expect(reason(own, has({ own: false }))).toEqual([null, null]);
  });

  it('calls no setting basic in a room that has or keeps all of its own', () => {
    const lines = (reasons: AdviceReason[], more: Partial<DraftRoom> = {}) =>
      whyLines(room({ reasons: [...reasons, { code: 'basic' }], ...more }), true, en, 'en');
    const all = 'Suction, water, and route: as set for this room until now';
    expect(lines([{ code: 'own', fan: 103, water: 201, route: 300 }], has())).toEqual([all]);
    // Also where no reason names them, but not in a room that had none.
    expect(lines([{ code: 'usual', passes: 1 }], has())).toEqual(['Passes: as usual in this home']);
    expect(lines([], has({ own: false }))).toEqual(['Basic settings']);
    expect(lines([], has({ route: 304 }))).toEqual(['Basic settings']);
    // Only the settings that its mode and the robot have.
    const dry = { values: { ...VALUES, mode: 'vacuum', water: 200 } };
    expect(lines([{ code: 'usual', passes: 1 }], { ...dry, ...has({ water: 203, route: 304 }) })).toEqual(['Passes: as usual in this home']);
    const noRoutes = { values: { ...VALUES, route: null } };
    expect(lines([{ code: 'own', fan: 103, water: 201 }], { ...noRoutes, ...has() })).toEqual([
      'Suction and water: as set for this room until now',
    ]);
    // What it kept and has no more is no basic setting either.
    expect(lines([{ code: 'own', fan: 103 }], has({ fan: 101 }))).toEqual([]);
    expect(lines([{ code: 'own', passes: 2 }], has({ fan: 101 }))).toEqual(['Passes: as set for this room until now', 'Basic settings']);
  });

  it('says of a room without a reason only that nothing changes, where that is so', () => {
    const lines = (more: Partial<DraftRoom>) => [false, true].map((open) => whyLines(room({ reasons: [], ...more }), open, en, 'en'));
    expect(lines({ ...has(), differs: new Set() })).toEqual([['No change'], ['No change']]);
    expect(lines({ ...has({ fan: 101 }), differs: new Set(['fan']) })).toEqual([[], []]);
    expect(lines({ ...has({ own: false }), differs: new Set() })).toEqual([[], []]);
  });

  it('is one line of a closed room and all of an open one, or who decided instead', () => {
    expect(whyLines(room(), false, en, 'en')).toEqual(['Turbo suction and little water: bedroom']);
    expect(whyLines(room(), true, en, 'en')).toHaveLength(2);
    expect(whyLines(room({ by: 'user' }), true, en, 'en')).toEqual(['Changed by you']);
    expect(whyLines(room({ by: 'kept' }), true, en, 'en')).toEqual(['No change']);
  });
});

it('tells in words what no indicator shows: a room without settings, another mode and another route', () => {
  expect(changeLines(room(), en)).toEqual(['Mode: Vac & Mop (now Mop)', 'Route: Standard (now Fast)']);
  expect(changeLines(room({ differs: new Set(['fan']), now: { ...NOW, own: false } }), en)).toEqual(['No settings until now']);
  expect(changeLines(room({ by: 'kept', differs: new Set(), now: { ...NOW, own: false } }), en)).toEqual([]);
  expect(changeText(room(), 'passes', en, false)).toBe('Passes: ×2 (now ×1)');
});

it('gives each code its bars, and none to a code that is no amount', () => {
  expect([101, 102, 103, 104, 105, 108, 106, 110].map(suctionBars)).toEqual([1, 2, 3, 4, 1, 4, 0, 0]);
  expect([200, 201, 202, 203, 204, 209].map(waterBars)).toEqual([0, 1, 2, 3, 0, 0]);
  // The slider's 1 to 30.
  expect([221, 230, 231, 240, 241, 250].map(waterBars)).toEqual([1, 1, 2, 2, 3, 3]);
});
