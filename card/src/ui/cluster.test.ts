import { cluster, REACH } from './cluster';

const size = { width: 400, height: 300 };

describe('cluster', () => {
  it('keeps markers apart that do not cover each other', () => {
    const spots = [
      { key: 'a', x: 0.1, y: 0.1 },
      { key: 'b', x: 0.5, y: 0.5 },
    ];
    expect(cluster(spots, size, 1)).toEqual([
      { keys: ['a'], x: 0.1, y: 0.1 },
      { keys: ['b'], x: 0.5, y: 0.5 },
    ]);
    expect(cluster([], size, 1)).toEqual([]);
  });

  it('merges markers nearer than a pin into one at their mean position', () => {
    // 20 px apart on a picture shown 400 px wide.
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.55, y: 0.5 },
    ];
    expect(cluster(spots, size, 1)).toEqual([{ keys: ['a', 'b'], x: 0.525, y: 0.5 }]);
  });

  it('separates them again when zoomed in far enough', () => {
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.55, y: 0.5 },
    ];
    // 20 px at 1, 40 px at 2.
    expect(cluster(spots, size, 1.5)).toHaveLength(1);
    expect(cluster(spots, size, 2)).toHaveLength(2);
  });

  it('counts the distance in both directions, by the size shown', () => {
    const spots = [
      { key: 'a', x: 0.5, y: 0.5 },
      { key: 'b', x: 0.5, y: 0.6 },
    ];
    // 30 px apart on 300 px, 60 px on 600 px.
    expect(cluster(spots, size, 1)).toHaveLength(1);
    expect(cluster(spots, { width: 400, height: 600 }, 1)).toHaveLength(2);
    expect(cluster(spots, size, 1, 20)).toHaveLength(2);
    expect(REACH).toBe(32);
  });

  it('merges the closest first and weighs a group by its obstacles', () => {
    // At 100 px: a and b are 10 px apart, c is 25 px from b and 35 px from a.
    const spots = [
      { key: 'c', x: 0.6, y: 0 },
      { key: 'a', x: 0.25, y: 0 },
      { key: 'b', x: 0.35, y: 0 },
      { key: 'far', x: 1, y: 0 },
    ];
    const groups = cluster(spots, { width: 100, height: 100 }, 1);
    // a and b first, at 30; then c, 30 px from them, joins: (0.25 + 0.35 + 0.6) / 3.
    expect(groups).toHaveLength(2);
    expect(groups[0].keys).toEqual(['c', 'a', 'b']);
    expect(groups[0].x).toBeCloseTo(0.4);
    expect(groups[1]).toEqual({ keys: ['far'], x: 1, y: 0 });
  });

  it('merges the closest pair, not the last one found near enough', () => {
    // At 100 px: a and b 20 px apart, b and c 25 px; merged at 10, a and b are
    // then 35 px from c.
    const spots = [
      { key: 'a', x: 0, y: 0 },
      { key: 'b', x: 0.2, y: 0 },
      { key: 'c', x: 0.45, y: 0 },
    ];
    expect(cluster(spots, { width: 100, height: 100 }, 1).map((group) => group.keys)).toEqual([
      ['a', 'b'],
      ['c'],
    ]);
  });

  it('keeps markers exactly as far apart as the reach', () => {
    const spots = [
      { key: 'a', x: 0, y: 0 },
      { key: 'b', x: 0.32, y: 0 },
    ];
    expect(cluster(spots, { width: 100, height: 100 }, 1)).toHaveLength(2);
    expect(cluster(spots, { width: 100, height: 100 }, 1, 32.5)).toHaveLength(1);
  });

  it('lists the obstacles of a marker in the order they came', () => {
    // a and c merge first; b, given between them, joins them later.
    const spots = [
      { key: 'a', x: 0, y: 0 },
      { key: 'b', x: 0.3, y: 0 },
      { key: 'c', x: 0.1, y: 0 },
    ];
    expect(cluster(spots, { width: 100, height: 100 }, 1)[0].keys).toEqual(['a', 'b', 'c']);
  });
});
