// The card has one content width: on a large panel view the header, the tabs and
// what each tab shows are at most 100rem wide, in the middle, with the same edges.
import type { Locator } from '@playwright/test';
import { expect, openDemo, shot, tabNames, test } from './card';

const NOON = new Date('2026-06-15T12:00:00Z');

/** The left and right edges of what is shown of each element, rounded. */
const edges = (found: Locator) =>
  found.evaluateAll((elements) =>
    elements
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => [Math.round(rect.left), Math.round(rect.right)]),
  );

for (const state of ['photos', 'obstacles'] as const) {
test(`every tab lines up with the header and the tabs on a large panel view, ${state}`, { tag: '@desktop' }, async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 2400, height: 1250 });
  await page.clock.setFixedTime(NOON);
  // A vacuum with saved photos: every tab there is; with pins on the map.
  const card = await openDemo(page, { view: 'panel', state, lang: 'pl' });
  const tabs = card.locator('nav button');
  const names = await tabNames(card);
  if (state === 'photos') {
    expect(names).toContain('Zdjęcia');
  }
  const [header] = await edges(card.locator('.shell > header'));
  expect(header[1] - header[0]).toBe(1600);
  // The battery with its icon at the right edge of that width.
  const battery = card.locator('.battery');
  await expect(battery).toHaveText(/^Bateria \d+%$/);
  await expect(battery.locator('svg.battery-icon .battery-level')).toBeVisible();
  const [[, right]] = await edges(battery);
  expect(right).toBe(header[1]);
  expect(await edges(card.locator('.shell > nav'))).toEqual([header]);
  // Every tab, also one added later, without naming them here.
  for (const name of names) {
    await tabs.filter({ hasText: name }).click();
    await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-current', 'page');
    const content = card.locator('.panel > :not(dialog)');
    await expect(content.first()).toBeVisible();
    const shown = await edges(content);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown, name).toEqual(shown.map(() => header));
    await shot(card, testInfo, `width-2400-${state}-${name}`);
  }
});
}
