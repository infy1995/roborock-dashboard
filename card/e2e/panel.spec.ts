// The panel view: in a medium or wide card the columns scroll on their own and
// the page does not; narrow, on a low window and in other views the page does.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import { expect, loadedMap, openDemo, sticking, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** The row of the demo, newest first, of a clean with a long timeline. */
const LONG = 6;

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);

const overflows = (region: Locator) =>
  region.evaluate((element) => element.scrollHeight > element.clientHeight);

const scrolled = (region: Locator) => region.evaluate((element) => element.scrollTop);

const fromEnd = (region: Locator) =>
  region.evaluate(
    (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
  );

/** Scrolls with the wheel, as a user does: `overflow: hidden` would not. */
async function wheel(page: Page, region: Locator, by: number) {
  const before = await scrolled(region);
  await region.hover();
  await page.mouse.wheel(0, by);
  await expect.poll(() => scrolled(region)).not.toBe(before);
}

async function openPanel(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  return openDemo(page, { view: 'panel', ...params });
}

const tab = (card: Locator, name: 'Now' | 'History') =>
  card.getByRole('button', { name, exact: true });

/**
 * The page does not scroll, the card fills the window below the header of 56 px,
 * and nothing of it is cut off: what does not fit scrolls inside.
 */
async function expectStill(page: Page, card: Locator) {
  await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
  expect(await pageScrolls(page)).toBe(false);
  const high = page.viewportSize()!.height;
  const box = (await card.locator('ha-card').boundingBox())!;
  expect(box.y).toBe(56);
  expect(box.height).toBe(high - 56);
  const panel = card.locator('.panel');
  expect(await overflows(panel)).toBe(false);
  const { y, height } = (await panel.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual(high);
  expect(await sticking(card)).toEqual([]);
}

/**
 * The view of the map fills its column, in the window, and the whole map lies in
 * its middle, at 0.8 of what one side of the column allows.
 */
async function expectMapInside(page: Page, card: Locator) {
  const view = (await card.locator('.map-view').boundingBox())!;
  const map = (await card.locator('.map-zoom').boundingBox())!;
  const frame = (await card.locator('.map-frame').boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(view.x).toBeGreaterThanOrEqual(0);
  expect(view.x + view.width).toBeLessThanOrEqual(width);
  expect(view.y).toBeGreaterThanOrEqual(56);
  expect(view.y + view.height).toBeLessThanOrEqual(height);
  expect(Math.abs(view.width - frame.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(view.height - frame.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(map.width / map.height - 408 / 416)).toBeLessThan(0.01);
  // The map is drawn at 0.8 of the largest box with its shape that the view holds
  // (the number is written out here), a margin of a tenth of that box all round
  // on the side that fits.
  const fit = Math.min(view.width, (view.height * 408) / 416);
  expect(Math.abs(map.width - 0.8 * fit)).toBeLessThanOrEqual(1);
  expect(Math.abs(map.height - (0.8 * fit * 416) / 408)).toBeLessThanOrEqual(1);
  expect(Math.abs(map.x + map.width / 2 - (view.x + view.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(map.y + map.height / 2 - (view.y + view.height / 2))).toBeLessThanOrEqual(1);
}

for (const screen of [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
]) {
  const size = `${screen.width} x ${screen.height}`;
  test.describe(`the panel view at ${size}`, { tag: '@desktop' }, () => {
    test.use({ viewport: screen });

    test('while cleaning, with all steps', async ({ page }) => {
      const card = await openPanel(page);
      await loadedMap(card);
      await card.locator('button.earlier').click();
      await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
      await expectStill(page, card);
      await expectMapInside(page, card);
    });

    test('between cleans', async ({ page }) => {
      const card = await openPanel(page, { state: 'idle' });
      await loadedMap(card);
      await expect(card.locator('.beside .last-clean')).toBeVisible();
      await expectStill(page, card);
      await expectMapInside(page, card);
    });

    test('the history with all its cleans, and a long timeline', async ({ page }) => {
      const card = await openPanel(page);
      await tab(card, 'History').click();
      await card.getByRole('button', { name: 'Show older', exact: true }).click();
      await expect(card.locator('.record')).toHaveCount(24);
      await expectStill(page, card);
      const list = card.locator('.history');
      expect(await overflows(list)).toBe(true);
      // "Show older" left the list at the first of the new cleans.
      await wheel(page, list, -10000);
      await expect.poll(() => scrolled(list)).toBe(0);
      await wheel(page, list, 10000);
      expect(await fromEnd(list)).toBeLessThan(1);
      await expect(card.locator('.record').last()).toBeInViewport({ ratio: 1 });
      await card.locator('.record').nth(LONG).click();
      await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
      await expectStill(page, card);
    });
  });
}

// Low enough that the facts of a clean do not fit either. The cleans here have no
// map ('no-map'): under a map the whole clean scrolls as one (history-map.spec.ts).
test.describe('the columns of a low panel view', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 1440, height: 660 } });

  test('list, facts and timeline each scroll alone', async ({ page }) => {
    const card = await openPanel(page, { state: 'no-map' });
    await tab(card, 'History').click();
    await card.locator('.record').nth(LONG).click();
    await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
    await expectStill(page, card);
    const regions = ['.history', '.clean-facts', '.past-steps'].map((name) => card.locator(name));
    for (const region of regions) {
      expect(await overflows(region)).toBe(true);
    }
    for (const region of regions) {
      const others = regions.filter((other) => other !== region);
      const look = () =>
        Promise.all(
          others.map(async (other) => [await other.boundingBox(), await scrolled(other)]),
        );
      const before = await look();
      await wheel(page, region, 100);
      expect(await look()).toEqual(before);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
  });

  test('the regions are named and scroll with the keyboard', async ({ page }) => {
    const card = await openPanel(page, { state: 'no-map' });
    await tab(card, 'History').click();
    await card.locator('.record').nth(LONG).click();
    await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
    for (const name of ['List of cleans', 'Clean', 'Timeline']) {
      const region = card.getByRole('region', { name, exact: true });
      await region.focus();
      await expect(region).toBeFocused();
      await page.keyboard.press('End');
      await expect.poll(() => fromEnd(region)).toBeLessThan(1);
    }
    // Reached with Tab, the outline is inside the region, which would cut it off.
    const timeline = card.getByRole('region', { name: 'Timeline', exact: true });
    await card.getByRole('region', { name: 'Clean', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(timeline).toBeFocused();
    await expect(timeline).toHaveCSS('outline-offset', '-2px');
    await expect(timeline).toHaveCSS('outline-style', 'solid');
  });

  test('without a map the steps share the card with the tiles and scroll', async ({ page }) => {
    const card = await openPanel(page, { state: 'no-map' });
    await card.locator('button.earlier').click();
    await expectStill(page, card);
    const steps = card.locator('.steps');
    expect(await overflows(steps)).toBe(true);
    // Each half of the card, the tiles left of the steps, as from 1300 px of content.
    const half = (1440 - 32 - 16) / 2;
    expect((await steps.boundingBox())!.width).toBe(half);
    const tiles = (await card.locator('.tiles').boundingBox())!;
    expect(tiles.width).toBe(half);
    expect(tiles.x + half + 16).toBe((await steps.boundingBox())!.x);
    await wheel(page, steps, 10000);
    await expect(card.locator('.step').last()).toBeInViewport({ ratio: 1 });
  });

  test('a card that becomes fixed shows the newest step', async ({ page }) => {
    await page.clock.setFixedTime(NOON);
    const card = await openDemo(page);
    await card.locator('button.earlier').click();
    await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
    await page.locator('#view').selectOption('panel');
    await expectStill(page, card);
    const steps = card.locator('.steps');
    expect(await overflows(steps)).toBe(true);
    await expect.poll(() => fromEnd(steps)).toBeLessThan(4);
    expect(await scrolled(steps)).toBeGreaterThan(0);
  });

  test('"Show earlier" does not jump', async ({ page }) => {
    const card = await openPanel(page);
    await loadedMap(card);
    const steps = card.locator('.steps');
    // Where a click would bring it: the steps start at their newest one.
    await card.locator('button.earlier').scrollIntoViewIfNeeded();
    const before = [await scrolled(steps), (await card.locator('button.earlier').boundingBox())!.y];
    await card.locator('button.earlier').click();
    await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
    expect(await overflows(steps)).toBe(true);
    // The earlier steps open below the button, which stays where it was.
    expect([await scrolled(steps), (await card.locator('button.earlier').boundingBox())!.y]).toEqual(
      before,
    );
    await expect(card.locator('button.earlier')).toBeInViewport({ ratio: 1 });
  });
});

test.describe('the steps of a running clean in the panel view', { tag: '@desktop' }, () => {
  async function openSteps(page: Page) {
    const card = await openPanel(page, { state: 'more-steps' });
    await loadedMap(card);
    await card.locator('button.earlier').click();
    const steps = card.locator('.steps');
    expect(await overflows(steps)).toBe(true);
    await wheel(page, steps, 10000);
    await expect.poll(() => fromEnd(steps)).toBeLessThan(1);
    const count = await card.locator('.step').count();
    return { card, steps, count };
  }

  test('follow the next step from their end', async ({ page }) => {
    const { card, steps, count } = await openSteps(page);
    const before = await scrolled(steps);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.step')).toHaveCount(count + 1);
    await expect.poll(() => fromEnd(steps)).toBeLessThan(4);
    expect(await scrolled(steps)).toBeGreaterThan(before);
  });

  test('stay at their end in a window that gets lower', async ({ page }) => {
    const { steps } = await openSteps(page);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: size.height - 200 });
    await expect.poll(() => fromEnd(steps)).toBeLessThan(4);
  });

  test('stay put after a scroll up', async ({ page }) => {
    const { card, steps, count } = await openSteps(page);
    await wheel(page, steps, -100);
    const before = await scrolled(steps);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.step')).toHaveCount(count + 1);
    expect(await scrolled(steps)).toBe(before);
  });
});

test.describe('the list beside the map of two columns while a clean runs', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 900, height: 700 } });

  async function openList(page: Page) {
    const card = await openPanel(page, { state: 'more-steps' });
    await loadedMap(card);
    await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
    await card.locator('button.earlier').click();
    const list = card.getByRole('region', { name: 'Now', exact: true });
    expect(await overflows(list)).toBe(true);
    // The tiles above the steps, which end the list, under the warnings.
    await list.evaluate((element) => element.scrollTo(0, 0));
    const order = await card.locator('.now-columns > :is(.now-warnings, .tiles, .steps)').evaluateAll((found) =>
      found
        .map((element) => [element.className.split(' ').at(-1), element.getBoundingClientRect().top] as const)
        .sort((a, b) => a[1] - b[1])
        .map(([name]) => name),
    );
    expect(order.join(' ')).toBe('now-warnings tiles steps');
    await wheel(page, list, 10000);
    await expect.poll(() => fromEnd(list)).toBeLessThan(1);
    return { card, list, count: await card.locator('.step').count() };
  }

  test('follows the newest step', async ({ page }) => {
    const { card, list, count } = await openList(page);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.step')).toHaveCount(count + 1);
    await expect(card.locator('.step').last()).toBeInViewport({ ratio: 1 });
    await expect.poll(() => fromEnd(list)).toBeLessThan(4);
    // The warnings stay in view at the top of the list.
    await expect(card.locator('.now-warnings')).toBeInViewport({ ratio: 1 });
  });

  test('stays where the user is after a scroll up', async ({ page }) => {
    const { card, list, count } = await openList(page);
    await wheel(page, list, -100);
    const before = await scrolled(list);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.step')).toHaveCount(count + 1);
    expect(await scrolled(list)).toBe(before);
  });
});

test('at 900 px the facts and timeline of a clean scroll as one', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const card = await openPanel(page);
  await tab(card, 'History').click();
  await card.locator('.record').nth(LONG).click();
  await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
  await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
  await expectStill(page, card);
  const clean = card.getByRole('region', { name: 'Clean', exact: true });
  await expect(clean).toHaveClass('clean');
  await expect(card.getByRole('region', { name: 'Timeline' })).toHaveCount(0);
  expect(await overflows(clean)).toBe(true);
  expect(await overflows(card.locator('.clean-facts'))).toBe(false);
  expect(await overflows(card.locator('.past-steps'))).toBe(false);
  const list = (await card.locator('.history').boundingBox())!;
  await wheel(page, clean, 10000);
  await expect(card.locator('.past-steps .step').last()).toBeInViewport({ ratio: 1 });
  expect(await card.locator('.history').boundingBox()).toEqual(list);
});

// A low window with columns (700 px: the fixed view needs 650). No state of the
// demo is long enough there to leave the columns less than their floor, so the
// card is given a state that is, long enough for this window's room.
test('under a very long state the header wraps and the columns keep 12rem', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const card = await openPanel(page, { state: 'idle' });
  await loadedMap(card);
  await card.evaluate((element: RoborockDashboardCard) => {
    element.hass = {
      ...element.hass!,
      formatEntityState: () => 'a very long state '.repeat(200),
    };
  });
  const pill = card.locator('.state-pill');
  await expect(pill).toContainText('a very long state');
  // The header wraps: the pill takes lines of its own and is never cut, so it
  // is as tall as its text and stays inside the card.
  const [header, cut, name, battery] = await Promise.all([
    card.locator('header').boundingBox(),
    pill.evaluate((element) => element.scrollHeight - element.clientHeight),
    card.locator('header .name').boundingBox(),
    card.locator('header .battery').boundingBox(),
  ]);
  expect(cut).toBeLessThanOrEqual(0);
  expect((await pill.boundingBox())!.height).toBeGreaterThan(26 * 2);
  expect(header!.height).toBeGreaterThan(name!.height + 26);
  expect(battery!.x + battery!.width).toBeLessThanOrEqual(header!.x + header!.width + 1);
  await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
  const columns = card.locator('.now-columns');
  await expect.poll(async () => (await columns.boundingBox())!.height).toBe(12 * 16);
  const panel = card.locator('.panel');
  expect(await overflows(panel)).toBe(true);
  expect(await pageScrolls(page)).toBe(false);
  // The wheel in the 16px above the columns, which are not what scrolls there (a
  // wheel over the map zooms it, over the list beside it scrolls that).
  const before = await scrolled(panel);
  const above = (await panel.boundingBox())!;
  await page.mouse.move(above.x + above.width / 2, above.y + 8);
  await page.mouse.wheel(0, 10000);
  await expect.poll(() => scrolled(panel)).not.toBe(before);
  // What the header leaves the panel is less than 12rem here: it scrolls to the
  // end of the columns, which keep their height.
  await expect
    .poll(async () => {
      const [list, area] = await Promise.all([columns.boundingBox(), panel.boundingBox()]);
      return Math.abs(list!.y + list!.height - (area!.y + area!.height));
    })
    .toBeLessThanOrEqual(1);
  expect((await columns.boundingBox())!.height).toBe(12 * 16);
});

/** The page scrolls to the end of what it holds, and the card cuts nothing off. */
async function expectPageScrolls(page: Page, card: Locator, last: Locator) {
  await expect(card.locator('.shell')).not.toHaveClass(/fixed/);
  await expect.poll(() => pageScrolls(page)).toBe(true);
  expect(await overflows(card.locator('ha-card'))).toBe(false);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(card.getByRole('region')).toHaveCount(0);
}

for (const { name, view, height } of [
  { name: 'a low panel view', view: 'panel', height: 480 },
  { name: 'a view other than the panel view', view: 'card', height: 900 },
] as const) {
  test(`${name} scrolls the page`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height });
    const card = await openPanel(page, { view });
    await loadedMap(card);
    await card.locator('button.earlier').click();
    await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
    await expectPageScrolls(page, card, card.locator('.step').last());
  });
}

test('a narrow panel view scrolls the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openPanel(page);
  await loadedMap(card);
  await card.locator('button.earlier').click();
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  await expectPageScrolls(page, card, card.locator('.step').last());
  await tab(card, 'History').click();
  await expect(card.locator('.record')).toHaveCount(20);
  await expectPageScrolls(page, card, card.getByRole('button', { name: 'Show older' }));
});
