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
const reason = (one: AdviceReason, more: Partial<DraftRoom> = {}) => [
  reasonText(one, room(more), en, 'en'),
  reasonText(one, room(more), pl, 'pl'),
];

describe('why a room gets what is suggested', () => {
  it.each<[AdviceReason, Partial<DraftRoom>, string, string]>([
    [{ code: 'kind', fan: 103, water: 201 }, {}, 'Turbo and little water: bedroom', 'Turbo i mało wody: sypialnia'],
    [{ code: 'kind', water: 203 }, { kind: 'bathroom' }, 'A lot of water: bathroom', 'Dużo wody: łazienka'],
    [{ code: 'kind', water: 235 }, { kind: 'dining' }, 'Medium water: dining room', 'Średnio wody: jadalnia'],
    [{ code: 'floor', water: 202 }, {}, 'Medium water at most: wooden floor', 'Woda najwyżej średnia: drewniana podłoga'],
    [
      { code: 'floor', water: 202 }, { floor: null },
      'Medium water at most: the vacuum did not say what floor it is', 'Woda najwyżej średnia: robot nie podał rodzaju podłogi',
    ],
    [{ code: 'often', passes: 2, days: 3 }, {}, '2 passes: cleaned about every 3 days', '2 przejazdy: sprzątany co ok. 3 dni'],
    [{ code: 'dry' }, {}, 'No mopping: the vacuum only vacuums here', 'Bez mopowania: robot tu tylko odkurza'],
    [{ code: 'own', passes: 2 }, {}, 'Passes: as set for this room until now', 'Przejazdy: tak jak dotąd w tym pokoju'],
    [{ code: 'own', water: 201 }, {}, 'Water: as set for this room until now', 'Woda: tak jak dotąd w tym pokoju'],
    [
      { code: 'own', passes: 2, route: 300, fan: 103 }, {},
      'Suction, route, and passes: as set for this room until now', 'Moc ssania, trasa i przejazdy: tak jak dotąd w tym pokoju',
    ],
    [{ code: 'usual' }, {}, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', fan: 103, water: 201, route: 300 }, {}, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', fan: 103, passes: 1 }, { values: { ...VALUES, water: 200 } }, 'As usual in this home', 'Tak jak zwykle w domu'],
    // What the past cleans did not tell is not claimed.
    [{ code: 'usual', fan: 103, water: 201 }, {}, 'Suction and water: as usual in this home', 'Moc ssania i woda: tak jak zwykle w domu'],
    // A robot without routes has no more to tell.
    [{ code: 'usual', fan: 103, water: 201 }, { values: { ...VALUES, route: null } }, 'As usual in this home', 'Tak jak zwykle w domu'],
    [{ code: 'usual', passes: 1 }, {}, 'Passes: as usual in this home', 'Przejazdy: tak jak zwykle w domu'],
    [{ code: 'basic' }, {}, 'Basic settings', 'Ustawienia podstawowe'],
  ])('%o', (one, more, english, polish) => {
    expect(reason(one, more)).toEqual([english, polish]);
  });

  it('is left out where the card does not know it', () => {
    expect(reason({ code: 'pet' })).toEqual([null, null]);
    expect(reason({ code: 'own' })).toEqual([null, null]);
    expect(reason({ code: 'kind', fan: 103 }, { kind: null })).toEqual([null, null]);
    expect(whyLines(room({ reasons: [{ code: 'pet' }, { code: 'dry' }] }), false, en, 'en')).toEqual([
      'No mopping: the vacuum only vacuums here',
    ]);
  });

  it('calls no setting basic in a room that keeps all of its own', () => {
    const lines = (own: AdviceReason, more: Partial<DraftRoom> = {}) =>
      whyLines(room({ reasons: [own, { code: 'basic' }], ...more }), true, en, 'en').slice(1);
    expect(lines({ code: 'own', fan: 103, water: 201, route: 300 })).toEqual([]);
    expect(lines({ code: 'own', fan: 103 }, { values: { ...VALUES, mode: 'vacuum', water: 200 } })).toEqual([]);
    expect(lines({ code: 'own', fan: 103, water: 201 }, { values: { ...VALUES, route: null } })).toEqual([]);
    expect(lines({ code: 'own', fan: 103, water: 201 })).toEqual(['Basic settings']);
    expect(lines({ code: 'own', passes: 2 })).toEqual(['Basic settings']);
  });

  it('is one line of a closed room and all of an open one, or who decided instead', () => {
    expect(whyLines(room(), false, en, 'en')).toEqual(['Turbo and little water: bedroom']);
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
