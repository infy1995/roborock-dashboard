import example from '../../../../tests/fixtures/websocket/statistics.json';
import type { Part } from '../../data/facts';
import type { StatisticsPayload } from '../../data/types';
import { createTranslator } from '../../i18n';
import { mount, texts } from '../../testing/fake-hass';
import { ICONS } from '../../ui/icons';
import { partDatesPart } from './part-dates';

// Half an hour of cleaning per day.
const figures: StatisticsPayload = { ...example, today: '2026-12-25', pace: 1800 };
const part = (key: Part['key'], hoursLeft: number | null): Part => ({
  key,
  percent: 50,
  used: 75,
  life: 150,
  left: 0.5,
  hoursLeft,
  text: null,
  overdue: false,
  soon: false,
});
const PARTS = [part('filter', 40), part('main_brush', 300), part('side_brush', -2), part('sensor', 5), part('strainer', null)];

async function show(language: string) {
  document.body.replaceChildren();
  const shown = partDatesPart(figures, PARTS, { t: createTranslator(language), language });
  return mount(<>{shown.missing === undefined && shown.element}</>);
}
const rows = (root: ParentNode) =>
  [...root.querySelectorAll('.figures > li')].map((row) => texts(row, '.figure-label, .figure-value, .figure-note'));

afterEach(() => document.body.replaceChildren());

it('the parts of the vacuum stand by when they are due, the soonest first', async () => {
  const root = await show('en');
  expect(texts(root, '.section-title, .section-note')).toEqual(['When to replace parts', 'estimate']);
  expect(rows(root)).toEqual([
    ['Side brush', 'now'],
    ['Sensors', 'to clean within 2 weeks'],
    ['Filter', 'around March'],
    ['Main brush', 'in over a year'],
  ]);
  const glyphs = [...root.querySelectorAll('.figures svg path')].map((path) => path.getAttribute('d'));
  expect(glyphs).toEqual([ICONS.sideBrush, ICONS.sensor, ICONS.filter, ICONS.mainBrush]);
});

it('reads in Polish', async () => {
  const notes = texts(await show('pl'), '.figure-note');
  expect(notes).toEqual(['już teraz', 'do wyczyszczenia w ciągu 2 tygodni', 'ok. marca', 'za ponad rok']);
});

it('is left out without a pace, and without the hours of any part', () => {
  const words = { t: createTranslator('en'), language: 'en' };
  expect(partDatesPart({ ...figures, pace: null }, PARTS, words)).toEqual({ key: 'parts', missing: 'no pace yet' });
  const dock = partDatesPart(figures, [part('strainer', null)], words);
  expect(dock).toEqual({ key: 'parts', missing: 'no hours of a part' });
});
