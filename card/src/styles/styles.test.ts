import { describe, expect, it } from 'vitest';
import { MAP_DRAWING_STYLES } from './map-drawing';
import { STYLES } from './styles';

describe('the styles of the card', () => {
  it('hold those of the map it draws', () => {
    expect(STYLES).toContain(MAP_DRAWING_STYLES);
  });

  it('give the zones the colours of the drawing over the drawing only', () => {
    const rules = [...MAP_DRAWING_STYLES.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const edge = rules.find(([, name]) => name.includes('.limit-edge'))![1].trim();
    document.body.innerHTML = ['<svg class="map map-drawing"/>', '<img class="map">']
      .map((map) => `<div class="map-view">${map}<svg><g class="limit no_go"><path class="limit-edge"/></g></svg></div>`)
      .join('');
    expect([...document.querySelectorAll('.limit-edge')].map((one) => one.matches(edge))).toEqual([true, false]);
  });
});
