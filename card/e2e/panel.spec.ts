// The panel view: in a medium or wide card the columns scroll on their own and
// the page does not; narrow, on a low window and in other views the page does.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import { CORE_MAP, DRAWN_MAP, expect, focusUnder, highSteps, loadedMap, openDemo, openTab, settled, sticking, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** The row of the demo, newest first, of a clean with a long timeline. */
const LONG = 1;
/** A row of a clean with a long timeline in the made state `idle`. */
const MADE_LONG = 6;

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);

const overflows = (region: Locator) =>
  region.evaluate((element) => element.scrollHeight > element.clientHeight);

const scrolled = (region: Locator) => region.evaluate((element) => element.scrollTop);

const fromEnd = (region: Locator) =>
  region.evaluate(
    (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
  );

/**
 * Scrolls with the wheel, as a user does: `overflow: hidden` would not. Returns
 * once the box has moved and stopped. A wheel event sent right after the page
 * changed is now and then lost, so it is sent again while the box stays.
 */
async function wheel(page: Page, region: Locator, by: number) {
  const before = await settled(page, () => scrolled(region));
  await expect(async () => {
    // A late scroll of the event before counts too: nothing more is sent then.
    if ((await scrolled(region)) === before) {
      await region.hover();
      await page.mouse.wheel(0, by);
    }
    await expect
      .poll(() => scrolled(region), {
        message: `the box stayed at ${before} after a wheel of ${by}`,
        timeout: 1000,
      })
      .not.toBe(before);
  }).toPass({ timeout: 5000 });
  await settled(page, () => scrolled(region));
}

async function openPanel(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  return openDemo(page, { view: 'panel', ...params });
}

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
async function expectMapInside(page: Page, card: Locator, shape = CORE_MAP) {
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
  expect(Math.abs(map.width / map.height - shape.width / shape.height)).toBeLessThan(0.01);
  // The map is drawn at 0.8 of the largest box with its shape that the view holds
  // (the number is written out here), a margin of a tenth of that box all round
  // on the side that fits.
  const fit = Math.min(view.width, (view.height * shape.width) / shape.height);
  expect(Math.abs(map.width - 0.8 * fit)).toBeLessThanOrEqual(1);
  expect(Math.abs(map.height - (0.8 * fit * shape.height) / shape.width)).toBeLessThanOrEqual(1);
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
      await expectStill(page, card);
      await expectMapInside(page, card);
    });

    test('between cleans', async ({ page }) => {
      const card = await openPanel(page, { state: 'idle' });
      await loadedMap(card);
      await expect(card.locator('.zone-details > .last-clean')).toBeVisible();
      await expectStill(page, card);
      await expectMapInside(page, card, DRAWN_MAP);
    });

    test('the history with all its cleans, and a long timeline', async ({ page }) => {
      // The made state: the recorded cleans are too few to scroll on a 4K screen.
      const card = await openPanel(page, { state: 'idle' });
      await openTab(card, 'History');
      await card.getByRole('button', { name: 'Show older', exact: true }).click();
      await expect(card.locator('.record')).toHaveCount(24);
      await expectStill(page, card);
      // The box that scrolls the list, in the zone List below the totals.
      const list = card.locator('.zones-history .history-scroll');
      expect(await overflows(list)).toBe(true);
      // The list scrolls with the wheel both ways; where its rows nearly fit,
      // "Show older" may leave it at its top, so down first.
      await wheel(page, list, 10000);
      expect(await fromEnd(list)).toBeLessThan(1);
      await expect(card.locator('.record').last()).toBeInViewport({ ratio: 1 });
      await wheel(page, list, -10000);
      await expect.poll(() => scrolled(list)).toBe(0);
      await card.locator('.record').nth(MADE_LONG).click();
      await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
      await expectStill(page, card);
    });
  });
}

// Low enough that the cleans do not fit List. The cleans here have no map
// ('no-map'), so the heading and the facts fit under the line that there is no map and the
// steps of the timeline stand beside them; with a map they would not fit under
// it (cramped, history-map.spec.ts). The recorded steps of such a clean fit
// their column: that they scroll, and leave List alone, is pinned with a map
// (history-wide.spec.ts).
test.describe('the columns of a low panel view', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 1440, height: 660 } });

  test('the list scrolls alone beside the timeline', async ({ page }) => {
    const card = await openPanel(page, { state: 'no-map' });
    await openTab(card, 'History');
    await card.locator('.record').nth(LONG).click();
    await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
    await expectStill(page, card);
    // The list, and the steps of the timeline below its head that stays.
    const regions = [card.locator('.zones-history .history-scroll'), card.locator('.past-steps > .steps-list')];
    for (const part of ['.clean-facts', '.past-steps']) {
      expect(await overflows(card.locator(part))).toBe(false);
    }
    expect(await overflows(regions[0]!)).toBe(true);
    expect(await overflows(regions[1]!)).toBe(false);
    const [list, steps] = regions;
    const look = async () => [await steps!.boundingBox(), await scrolled(steps!)];
    const before = await look();
    await wheel(page, list!, 100);
    expect(await look()).toEqual(before);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  // At 1440 x 900 the steps of the timeline are a region below its head (those of
  // the recorded clean without a map fit it, so only List is scrolled there); at
  // 1440 x 660 with a map the heading and the facts do not fit under it, and the
  // clean scrolls as a whole in the third column (cramped).
  for (const [height, state, names] of [
    [900, 'no-map', ['List of cleans', 'Timeline']],
    [660, 'past-map', ['List of cleans', 'Clean']],
  ] as const) {
    test(`the regions are named and scroll with the keyboard (${height} high, ${state})`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height });
      const card = await openPanel(page, { state });
      await openTab(card, 'History');
      await card.locator('.record').nth(LONG).click();
      await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
      // Two regions, and none inside another.
      await expect(card.getByRole('region')).toHaveCount(2);
      for (const name of names) {
        const region = card.getByRole('region', { name, exact: true });
        await region.focus();
        await expect(region).toBeFocused();
        if (state === 'no-map' && name === 'Timeline') {
          continue;
        }
        await page.keyboard.press('End');
        await expect.poll(() => fromEnd(region)).toBeLessThan(1);
      }
      if (state === 'no-map') {
        // Tab from the last button of the list (Stage holds only the line "No
        // map", the heading and the facts nothing to use) reaches the steps;
        // the outline is inside them, which would cut it off.
        const steps = card.getByRole('region', { name: 'Timeline', exact: true });
        await card.locator('.zone-list button').last().focus();
        await page.keyboard.press('Tab');
        await expect(steps).toBeFocused();
        await expect(steps).toHaveCSS('outline-offset', '-2px');
        await expect(steps).toHaveCSS('outline-style', 'solid');
      }
    });
  }

  test('a card that becomes fixed shows the newest step', async ({ page }) => {
    // High enough for three columns to fit their timeline, which then scrolls.
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.clock.setFixedTime(NOON);
    const card = await openDemo(page);
    await page.locator('#view').selectOption('panel');
    await expectStill(page, card);
    const steps = card.locator('.steps-list');
    expect(await overflows(steps)).toBe(true);
    await expect.poll(() => fromEnd(steps)).toBeLessThan(4);
    expect(await scrolled(steps)).toBeGreaterThan(0);
  });
});

// Folded on a phone only, where the page scrolls: the earlier steps of the last
// clean open below the button, which stays where it was.
test('"Show earlier" does not jump', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openPanel(page, { state: 'long-clean', view: 'card' });
  await loadedMap(card);
  const toggle = card.locator('.last-steps button.earlier');
  await toggle.scrollIntoViewIfNeeded();
  const before = [await page.evaluate(() => window.scrollY), (await toggle.boundingBox())!.y];
  await toggle.click();
  await expect(toggle).toHaveText('Hide earlier');
  expect([await page.evaluate(() => window.scrollY), (await toggle.boundingBox())!.y]).toEqual(before);
  await expect(toggle).toBeInViewport({ ratio: 1 });
});

test.describe('the steps of a running clean in the panel view', { tag: '@desktop' }, () => {
  async function openSteps(page: Page) {
    await highSteps(page);
    const card = await openPanel(page, { state: 'more-steps' });
    await loadedMap(card);
    const steps = card.locator('.steps-list');
    expect(await overflows(steps)).toBe(true);
    // They start at their newest step.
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

test.describe('the timeline under the map of the side column while a clean runs', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 900, height: 700 } });

  async function openTimeline(page: Page) {
    const card = await openPanel(page, { state: 'more-steps' });
    await loadedMap(card);
    await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
    // Below the map, in its own scrolling box, with room for its steps.
    await expect(card.locator('.zone-details')).not.toHaveClass(/cramped/);
    const timeline = card.getByRole('region', { name: 'Timeline', exact: true });
    expect(await overflows(timeline)).toBe(true);
    const map = (await card.locator('.zone-stage').boundingBox())!;
    expect((await timeline.boundingBox())!.y).toBeGreaterThan(map.y + map.height);
    await expect.poll(() => fromEnd(timeline)).toBeLessThan(1);
    return { card, timeline, count: await card.locator('.steps .step').count() };
  }

  test('the timeline under the map follows the newest step and stays after a scroll up', async ({ page }) => {
    const { card, timeline, count } = await openTimeline(page);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.steps .step')).toHaveCount(count + 1);
    await expect(card.locator('.steps .step').last()).toBeInViewport({ ratio: 1 });
    await expect.poll(() => fromEnd(timeline)).toBeLessThan(4);
    // Away from the end, the step that arrives moves nothing (the demo has one).
    const again = await openTimeline(page);
    await wheel(page, again.timeline, -100);
    const before = await scrolled(again.timeline);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(again.card.locator('.steps .step')).toHaveCount(again.count + 1);
    expect(await scrolled(again.timeline)).toBe(before);
  });
});

// The last row of each column of the statistics, in a window too low for them.
for (const [width, last] of [
  [900, ['Main brush', 'Wire']],
  [1440, ['Patrols', 'Wire', 'Main brush']],
] as const) {
  test(`each column of the statistics scrolls to its end (${width} px)`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 660 });
    const card = await openPanel(page, { state: 'statistics' });
    await openTab(card, 'History');
    await card.getByRole('radio', { name: 'Statistics', exact: true }).click();
    await expect(card.locator('.part-dates')).toBeVisible();
    await expectStill(page, card);
    const columns = card.locator('.zones-statistics').getByRole('region');
    await expect(columns).toHaveCount(last.length);
    for (const [index, name] of last.entries()) {
      const column = columns.nth(index);
      if (await overflows(column)) {
        await wheel(page, column, 10000);
      }
      await expect(column.getByText(name, { exact: true }).last()).toBeInViewport({ ratio: 1 });
      expect(await column.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  });
}

test('at 900 px the facts and timeline of a clean scroll as one', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const card = await openPanel(page);
  await openTab(card, 'History');
  await card.locator('.record').nth(LONG).click();
  await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
  await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
  await expectStill(page, card);
  const clean = card.getByRole('region', { name: 'Clean', exact: true });
  await expect(clean).toHaveClass('zone-details');
  await expect(card.getByRole('region', { name: 'Timeline' })).toHaveCount(0);
  expect(await overflows(clean)).toBe(true);
  expect(await overflows(card.locator('.clean-facts'))).toBe(false);
  expect(await overflows(card.locator('.past-steps'))).toBe(false);
  // The map above it keeps its row, at least 16rem with its legend and the gap between them, and does not move.
  const map = card.locator('.zone-stage .map-frame');
  const scene = (await map.boundingBox())!;
  const legend = (await card.locator('.zone-stage .map-legend').boundingBox())!;
  expect((await card.locator('.zone-stage').boundingBox())!.height).toBeGreaterThanOrEqual(256);
  expect(scene.height).toBeGreaterThanOrEqual(256 - legend.height - 8);
  const list = (await card.locator('.history').boundingBox())!;
  await wheel(page, clean, 10000);
  await expect(card.locator('.past-steps .step').last()).toBeInViewport({ ratio: 1 });
  expect(await card.locator('.history').boundingBox()).toEqual(list);
  expect(await map.boundingBox()).toEqual(scene);
});

// A low window with the zones (700 px: the fixed view needs 650). No state of the
// demo is long enough there to leave the zones less than their floor, so the
// card is given a state that is, long enough for this window's room.
test('under a very long state the header wraps and the map and the details keep their floors', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const card = await openPanel(page, { state: 'idle' });
  await loadedMap(card);
  await card.evaluate((element: RoborockDashboardCard) => {
    // Core's words for the state, which the card gives of one like "Returning".
    const hass = element.hass!;
    element.hass = {
      ...hass,
      entities: { 'vacuum.demo_robot': hass.entities['vacuum.demo_robot'] },
      states: { ...hass.states, 'vacuum.demo_robot': { ...hass.states['vacuum.demo_robot']!, state: 'returning' } },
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
  // The map keeps its 16rem and Details 10rem, which then scrolls as a whole.
  const zones = card.locator('.zones');
  await expect(card.locator('.zone-details')).toHaveClass(/cramped/);
  await expect.poll(async () => (await card.locator('.zone-stage').boundingBox())!.height).toBeGreaterThanOrEqual(16 * 16);
  expect((await card.locator('.zone-details').boundingBox())!.height).toBeGreaterThanOrEqual(10 * 16);
  const panel = card.locator('.panel');
  expect(await overflows(panel)).toBe(true);
  expect(await pageScrolls(page)).toBe(false);
  // The wheel in the 12px above the zones, which are not what scrolls there (a
  // wheel over the map zooms it, over List scrolls that).
  const before = await scrolled(panel);
  const above = (await panel.boundingBox())!;
  await page.mouse.move(above.x + above.width / 2, above.y + 6);
  await page.mouse.wheel(0, 10000);
  await expect.poll(() => scrolled(panel)).not.toBe(before);
  // What the header leaves the panel is less than that here: it scrolls to the
  // end of the zones, which keep their height.
  await expect
    .poll(async () => {
      const [list, area] = await Promise.all([zones.boundingBox(), panel.boundingBox()]);
      return Math.abs(list!.y + list!.height - (area!.y + area!.height));
    })
    .toBeLessThanOrEqual(1);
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

for (const { name, view, height, end } of [
  // What ends lowest: the steps of the timeline in one column of the low panel,
  // the row Maintenance of the dock in List in the card view.
  { name: 'a low panel view', view: 'panel', height: 480, end: '.step' },
  { name: 'a view other than the panel view', view: 'card', height: 600, end: '.maintenance' },
] as const) {
  test(`${name} scrolls the page`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height });
    const card = await openPanel(page, { view });
    await loadedMap(card);
    await expectPageScrolls(page, card, card.locator(end).last());
  });
}

test('a narrow panel view scrolls the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openPanel(page);
  await loadedMap(card);
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  await expectPageScrolls(page, card, card.locator('.step').last());
  await openTab(card, 'History');
  await expect(card.locator('.record')).toHaveCount(20);
  await expectPageScrolls(page, card, card.getByRole('button', { name: 'Show older' }));
});

test('Clean stays in view while the room settings are open, and the legend of When cleaned under the map', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let card = await openDemo(page, { state: 'room-settings', view: 'panel' });
  await loadedMap(card);
  await card.getByRole('button', { name: /^Room settings/ }).click();
  await expect(card.locator('.room-rows')).toBeVisible();
  await expect(card.locator('.zone-list .control-clean')).toBeInViewport({ ratio: 1 });
  // What the keyboard reaches comes into view above it.
  expect(await focusUnder(card, card.locator('.part-controls'), card.locator('.part-controls > .control-row'))).toEqual([]);
  card = await openDemo(page, { state: 'when-cleaned', view: 'panel' });
  await loadedMap(card);
  await card.locator('.map-layers-button').click();
  await card.getByRole('switch', { name: 'When cleaned' }).click();
  const legend = card.locator('.when-cleaned');
  await expect(legend).toBeVisible();
  // Under the lower edge of the map's box, where its buttons stand, not at the end of a high column.
  const buttons = (await card.locator('.map-controls').boundingBox())!;
  const under = (await legend.boundingBox())!.y - (buttons.y + buttons.height);
  expect(under).toBeGreaterThanOrEqual(0);
  expect(under).toBeLessThan(40);
});
