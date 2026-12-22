import { describe, expect, it } from 'vitest';
import { gridOf } from '../data/map-rooms';
import { HOUSE } from '../testing/zones';
import { pictureFits } from './added-area';

describe('whether a picture is of the size of a grid', () => {
  const square = (cells: number) =>
    gridOf({ ...HOUSE, width: cells, height: cells, cells: `a${cells * cells}` })!;
  const picture = (width: number, height = width) => ({ width, height, box: { x: 0, y: 0, width, height } });

  it.each([
    ['4 pixels for each cell', 200, picture(800), true],
    ['a grid that grew alike on both sides', 220, picture(800), false],
    ['not a whole number of pixels for a cell', 200, picture(900), false],
    ['another number of pixels down than across', 200, picture(800, 400), false],
    ['smaller than the grid', 200, picture(100), false],
    ['none loaded yet', 200, undefined, false],
  ])('%s', (_, cells, shape, fits) => {
    expect(pictureFits(shape, square(cells))).toBe(fits);
  });
});
