import example from '../../../../tests/fixtures/websocket/statistics.json';
import type { StatisticsPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, texts } from '../../testing/fake-hass';
import { errorsPart, obstaclesPart } from './recent-stats';
import type { StatisticsPart } from './statistics-part';

const figures: StatisticsPayload = example;
const words = (language: string) => ({ t: createTranslator(language), language });
const obstacles = (change: Partial<StatisticsPayload['obstacles']>, language = 'en') =>
  obstaclesPart({ ...figures, obstacles: { cleans: 25, unnamed: 0, kinds: [], ...change } }, words(language));
const errors = (change: Partial<StatisticsPayload['errors']>, language = 'en') =>
  errorsPart({ ...figures, errors: { cleans: 25, unnamed: 0, codes: [], ...change } }, words(language));

async function show(part: StatisticsPart) {
  document.body.replaceChildren();
  return mount(<>{part.missing === undefined && part.element}</>);
}
const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.figures > li')].map((row) => texts(row, '.figure-label, .figure-value, .figure-note'));
const line = (root: ParentNode) => texts(root, 'p');

afterEach(() => document.body.replaceChildren());

describe('the obstacles', () => {
  const kinds = [
    { kind: 48, type: 'cords', cleans: 9 },
    { kind: 2, type: 'shoe', cleans: 4 },
  ];

  it('stand in the order they came, each with its glyph and the number of cleans', async () => {
    const root = await show(obstacles({ kinds }));
    expect(texts(root, '.section-title, .section-note')).toEqual(['Most frequent obstacles', 'last 30\u00a0days']);
    expect(rows(root)).toEqual([
      ['Cords/wires', '9'],
      ['Footwear', '4'],
    ]);
    const glyphs = [...root.querySelectorAll('.figures svg path')].map((path) => path.getAttribute('d'));
    expect(new Set(glyphs).size).toBe(2);
    expect(line(root)).toEqual(['Number of cleans (of 25) in which the vacuum saw them.']);
  });

  it('of no known kind have a row of their own, the last one', async () => {
    const root = await show(obstacles({ kinds: kinds.slice(0, 1), unnamed: 12 }));
    expect(rows(root)).toEqual([
      ['Cords/wires', '9'],
      ['Obstacle of an unknown kind', '12'],
    ]);
    expect(rows(await show(obstacles({ unnamed: 3 }, 'pl')))).toEqual([['Przeszkoda nieznanego rodzaju', '3']]);
  });

  it('are left out without any, and where too few cleans tell them', () => {
    expect(obstacles({})).toEqual({ key: 'obstacles', missing: 'none seen' });
    const none = obstaclesPart({ ...figures, obstacles: null }, words('en'));
    expect(none).toEqual({ key: 'obstacles', missing: 'too few cleans' });
  });
});

describe('the errors', () => {
  it('stand by their names, with the number of cleans', async () => {
    const codes = [
      { code: 8, cleans: 2 },
      { code: 5, cleans: 1 },
    ];
    const root = await show(errors({ codes }));
    expect(texts(root, '.section-title, .section-note')).toEqual(['Errors', 'last 30\u00a0days']);
    expect(rows(root)).toEqual([
      ['Vacuum trapped', '2'],
      ['Main brush jammed', '1'],
    ]);
    expect(line(root)).toEqual(['Number of cleans (of 25) in which they came up.']);
    expect(line(await show(errors({ codes }, 'pl')))).toEqual(['Liczba sprzątań (z 25), w których wystąpiły.']);
  });

  it('that read alike are told apart by their codes', async () => {
    const root = await show(errors({ codes: [14, 8, 51].map((code) => ({ code, cleans: 1 })) }));
    expect(texts(root, '.figure-label')).toEqual([
      'Temperature protection (code 14)',
      'Vacuum trapped',
      'Temperature protection (code 51)',
    ]);
  });

  it('are none only when no clean had one that nobody knows', async () => {
    const none = await show(errors({}));
    expect(none.querySelector('.figures')).toBeNull();
    expect(line(none)).toEqual(['No errors in 25 cleans.']);
    const unknown = await show(errors({ unnamed: 2 }));
    expect(rows(unknown)).toEqual([['Unknown error', '2']]);
    expect(line(unknown)).toEqual(['Number of cleans (of 25) in which they came up.']);
  });

  it.each([
    [1, 'No errors in 1 clean.', 'Brak błędów w 1 sprzątaniu.'],
    [3, 'No errors in 3 cleans.', 'Brak błędów w 3 sprzątaniach.'],
    [22, 'No errors in 22 cleans.', 'Brak błędów w 22 sprzątaniach.'],
  ])('say of how many cleans there were none (%s)', async (cleans, english, polish) => {
    expect(line(await show(errors({ cleans })))).toEqual([english]);
    expect(line(await show(errors({ cleans }, 'pl')))).toEqual([polish]);
  });

  it('are left out where too few cleans tell them', () => {
    const none = errorsPart({ ...figures, errors: null }, words('en'));
    expect(none).toEqual({ key: 'errors', missing: 'too few cleans' });
  });
});
