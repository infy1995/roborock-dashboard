// The zones of a panel and where the card is fixed: below `TALL` (a window of
// 650px) a panel view is not fixed and the page scrolls, as a card does; above it
// the zones scroll and the page does not.
import type { Page } from '@playwright/test';
import { expect, loadedMap, openDemo, test } from './card';

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);

/** The boxes inside the card that scroll on their own now, and how many sit in another. */
const scrolling = (page: Page) =>
  page.locator('roborock-dashboard-card').evaluate((host) => {
    const all = [...host.shadowRoot!.querySelectorAll('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    });
    return {
      boxes: all.map((element) => element.className),
      nested: all.filter((element) => all.some((other) => other !== element && other.contains(element))).length,
    };
  });

test.describe('where a panel view is fixed', { tag: '@desktop' }, () => {
  test('a low panel view is not fixed and scrolls the page', async ({ page }) => {
    // Below `TALL`: the card grows with its content, the page scrolls.
    await page.setViewportSize({ width: 1440, height: 620 });
    const card = await openDemo(page, { view: 'panel', state: 'long-clean' });
    await expect(card.locator('.shell')).toHaveClass('shell wide full');
    await loadedMap(card);
    await expect.poll(() => pageScrolls(page)).toBe(true);
    // The card is taller than the window: nothing cuts it to the window.
    const box = (await card.locator('ha-card').boundingBox())!;
    expect(box.height).toBeGreaterThan(620 - 56);
    // And nothing inside scrolls on its own.
    expect((await scrolling(page)).boxes).toEqual([]);
  });

  test('a panel view just above it is fixed and nothing scrolls inside another', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 680 });
    const card = await openDemo(page, { view: 'panel', state: 'cleaning' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    expect(await pageScrolls(page)).toBe(false);
    // The page does not scroll; what does not fit does, and never inside another.
    expect((await scrolling(page)).nested).toBe(0);
  });
});
