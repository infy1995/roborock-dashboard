// The history in a medium or wide card, on the zones: the list in List, the
// map of the shown clean in Stage, its facts and its timeline in Details.
import type { Locator, Page } from '@playwright/test';
import {
  expect,
  expectColumns,
  openDemo,
  RECORDED_AT,
  resize,
  setWidth,
  shot,
  sticking,
  test,
} from './card';

/**
 * Rows of the demo, newest first: a drawn zone clean, and, in the made state
 * `idle`, an older clean without a past timeline (the recordings have none).
 */
const ROW = { zones: 2, noTimeline: 5 };

/** The box that scrolls the list, in the zone List below the totals. */
const listOf = (card: Locator) => card.locator('.zones-history .history-scroll');

/** No background: a row that is not the shown one, on its section. */
const CLEAR = 'rgba(0, 0, 0, 0)';

async function openHistory(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page, params);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  return card;
}

const back = (card: Locator) => card.getByRole('button', { name: 'Back to History', exact: true });
/** A way back, whatever its name: none beside the list. */
const noWayBack = (card: Locator) => expect(card.locator('button.back')).toHaveCount(0);
const marked = (card: Locator) => card.locator('.record[aria-current="true"]');
const heading = (card: Locator) => card.getByRole('heading', { level: 2 });

// The card is as wide as the page: wide on the desktop's 1440 px.
test.describe('in columns', { tag: '@desktop' }, () => {
  test('the newest clean is shown beside the list', async ({ page }, testInfo) => {
    const card = await openHistory(page);
    await expect(heading(card)).toHaveText('Today, 08:30');
    await expect(card.locator('.past-steps .step')).toHaveCount(8);
    await expectColumns(card, 'full');
    await expect(card.locator('.record')).toHaveCount(20);
    await expect(marked(card)).toHaveCount(1);
    await expect(card.locator('.record').first()).toHaveAttribute('aria-current', 'true');
    await expect(card.locator('.record').first()).not.toHaveCSS('background-color', CLEAR);
    await expect(card.locator('.record').nth(1)).toHaveCSS('background-color', CLEAR);
    await noWayBack(card);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, 'history-wide');
  });

  test('a row opened with the keyboard keeps the focus', async ({ page }) => {
    const card = await openHistory(page);
    const row = card.locator('.record').nth(ROW.zones);
    await row.focus();
    await page.keyboard.press('Enter');
    await expect(card.locator('.past-steps .step-label').first()).toHaveText(
      'Zone cleaning started',
    );
    await expect(row).toBeFocused();
    // The outline stays inside the row, which the list would else cut off.
    await expect(row).toHaveCSS('outline-offset', '-2px');
  });

  test('the list scrolls by itself, also with older cleans', async ({ page }) => {
    const card = await openHistory(page);
    const list = listOf(card);
    await expect(heading(card)).toHaveText('Today, 08:30');
    await card.getByRole('button', { name: 'Show older', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(card.locator('.record')).toHaveCount(22);
    await expect(card.locator('.record').nth(20)).toBeFocused();
    // As high as the window of 900 px leaves, 14rem less, and no higher.
    const zone = card.locator('.zones-history > .zone-list');
    await expect.poll(async () => (await zone.boundingBox())!.height).toBe(900 - 224);
    const facts = (await card.locator('.clean-facts').boundingBox())!;
    const scrollY = await page.evaluate(() => window.scrollY);
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect((await card.locator('.clean-facts').boundingBox())!.y).toBe(facts.y);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  });

  test('the totals stay above the list while it scrolls under them', async ({ page }) => {
    const card = await openHistory(page, { view: 'panel' });
    await expect(card.locator('.record')).toHaveCount(20);
    const list = listOf(card);
    const totals = card.locator('.totals');
    await expect(totals).toBeVisible();
    await expect(list.locator('.totals')).toHaveCount(0);
    const place = (await totals.boundingBox())!;
    const first = card.locator('.record').first();
    const top = (await first.boundingBox())!.y;
    await list.evaluate((element) => (element.scrollTop = 300));
    expect(await list.evaluate((element) => element.scrollTop)).toBe(300);
    expect(await totals.boundingBox()).toEqual(place);
    expect((await first.boundingBox())!.y).toBeCloseTo(top - 300, 0);
  });

  test('the list is no taller than a low window', async ({ page }) => {
    // A phone on its side, lower than the 28rem the list may else be.
    await page.setViewportSize({ width: 844, height: 390 });
    const card = await openHistory(page);
    await expect(card.locator('.shell')).toHaveClass('shell medium');
    await expect(card.locator('.record')).toHaveCount(20);
    const list = listOf(card);
    const zone = card.locator('.zones-history > .zone-list');
    await expect.poll(async () => (await zone.boundingBox())!.height).toBe(390);
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
      true,
    );
  });

  test('a newer clean does not move a scrolled list', async ({ page }) => {
    const card = await openHistory(page, { state: 'new-clean' });
    const list = listOf(card);
    await expect(heading(card)).toHaveText('Today, 08:30');
    // The ten cleans of the recording scroll by little more than this.
    await list.evaluate((element) => (element.scrollTop = 200));
    expect(await list.evaluate((element) => element.scrollTop)).toBe(200);
    const row = card.locator('.record').nth(8);
    const id = await row.getAttribute('data-record');
    const kept = card.locator(`.record[data-record="${id}"]`);
    const before = (await row.boundingBox())!.y;
    await page.getByRole('button', { name: 'Next update' }).click();
    // The newer clean is on top, and the row is one further down the list.
    await expect(card.locator('.record').nth(9)).toHaveAttribute('data-record', id!);
    expect(Math.abs((await kept.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
    // The shown clean is still the one that was the newest.
    await expect(heading(card)).toHaveText('Today, 08:30');
    await expect(card.locator('.record').nth(1)).toHaveAttribute('aria-current', 'true');
  });

  // A card of 800 px is medium: the side column, the clean under its map.
  test('in the side column the clean is under its map', async ({ page }, testInfo) => {
    const card = await openHistory(page);
    await setWidth(page, 800);
    await expect(card.locator('.shell')).toHaveClass('shell medium');
    await expect(card.locator('.past-steps .step')).toHaveCount(8);
    await expectColumns(card, 'side');
    const facts = (await card.locator('.zone-details > .clean-facts').boundingBox())!;
    const steps = (await card.locator('.zone-details > .past-steps').boundingBox())!;
    expect(steps.y).toBeGreaterThanOrEqual(facts.y + facts.height);
    await noWayBack(card);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, 'history-side-800');
  });

  test('without a past timeline the clean takes the right part', async ({ page }, testInfo) => {
    const card = await openHistory(page, { state: 'idle' });
    await card.locator('.record').nth(ROW.noTimeline).click();
    await expect(card.locator('.clean-head')).toBeVisible();
    await expect(card.locator('.past-steps')).toHaveCount(0);
    await expect(async () => {
      const zones = (await card.locator('.zones').boundingBox())!;
      const list = (await card.locator('.zone-list').boundingBox())!;
      const stage = (await card.locator('.zone-stage').boundingBox())!;
      // Two columns: the list, and the clean in all the rest, not an empty third.
      expect(Math.abs(stage.x - (list.x + list.width + 20))).toBeLessThanOrEqual(1);
      expect(Math.abs(stage.x + stage.width - (zones.x + zones.width))).toBeLessThanOrEqual(1);
      let above = stage;
      for (const part of ['.clean-head', '.clean-facts']) {
        const under = (await card.locator(`.zone-details > ${part}`).boundingBox())!;
        expect(Math.abs(under.x - stage.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(under.width - stage.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(under.y - (above.y + above.height + 12))).toBeLessThanOrEqual(1);
        above = under;
      }
    }).toPass({ timeout: 5000 });
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, 'history-no-timeline');
  });

  test('"Back to History" gets the focus when the list that had it leaves', async ({ page }) => {
    const card = await openHistory(page);
    const row = card.locator('.record').nth(ROW.zones);
    await row.click();
    await row.focus();
    await setWidth(page, 500);
    await expect(card.locator('.record')).toHaveCount(0);
    await expect(back(card)).toBeFocused();
  });

  test('a reopened history shows the row of the opened clean', async ({ page }) => {
    // Low, so that the list reaches below the window: the page must not move.
    await page.setViewportSize({ width: 1440, height: 400 });
    const card = await openHistory(page);
    const list = listOf(card);
    const row = card.locator('.record').nth(15);
    await row.click();
    await expect(row).toHaveAttribute('aria-current', 'true');
    await card.getByRole('button', { name: 'Now', exact: true }).click();
    await expect(list).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await card.getByRole('button', { name: 'History', exact: true }).click();
    await expect(row).toHaveAttribute('aria-current', 'true');
    const frame = (await list.boundingBox())!;
    const box = (await row.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(frame.y);
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  // The content of the card is 34 px less than the width set here.
  test('columns from 700 px of content, and one again below 676 px', async ({ page }) => {
    await page.clock.setFixedTime(RECORDED_AT);
    const card = await openDemo(page);
    await setWidth(page, 280);
    await expect(card.locator('.shell')).toHaveClass('shell narrow');
    await card.getByRole('button', { name: 'History', exact: true }).click();
    await expect(card.locator('.record')).toHaveCount(20);
    for (const [width, columns] of [
      [732, false],
      [736, true],
      [710, true],
      [708, false],
    ] as const) {
      await resize(page, width);
      if (columns) {
        await expect(card.locator('.past-steps .step')).toHaveCount(8);
        await expectColumns(card, 'side');
      } else {
        await expect(card.locator('.clean-facts')).toHaveCount(0);
        const row = (await card.locator('.record').first().boundingBox())!;
        // In the frame of its day: the card's 34 and the section's 32 (no border).
        expect(row.width).toBe(width - 34 - 32);
      }
      expect(await sticking(card)).toEqual([]);
    }
  });

  // A notice and an error in place of the list, and a notice in the list of an
  // empty history; one still being filled shows its notice there too (unit tests).
  for (const [state, role, text] of [
    ['history-loading', 'status', 'Loading…'],
    ['empty-history', 'status', 'No cleans yet. They appear here after the vacuum finishes one.'],
    ['history-unavailable', 'alert', 'The data is not available right now. Try again later.'],
  ] as const) {
    test(`state ${state} uses the full width`, async ({ page }) => {
      const card = await openHistory(page, { state });
      // By its text: until the history answers, "Loading…" is there instead.
      const notice = card.getByRole(role).filter({ hasText: text });
      await expect(notice).toBeVisible();
      await expect(card.locator('.shell')).toHaveClass('shell wide full');
      const content = (await card.boundingBox())!.width - 34;
      expect((await notice.boundingBox())!.width).toBe(content);
      // The notice alone, without zones, while no clean is shown.
      await expect(card.locator('.zones')).toHaveCount(0);
      await expect(card.locator('.clean-facts')).toHaveCount(0);
    });
  }
});

// The panel view of three columns: the map with the heading and the facts under
// it, the timeline alone beside them; in a lower window the heading and the
// facts go above the timeline, which then scrolls with them.
test.describe('in a panel view of three columns', { tag: '@desktop' }, () => {
  /** The row of the demo, newest first, of a clean with a long timeline: the whole home. */
  const LONG = 1;
  const box = async (part: Locator) => (await part.boundingBox())!;
  const fromEnd = (region: Locator) =>
    region.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);

  test("in three columns the timeline's head stays while only its steps scroll", async ({ page }) => {
    const card = await openHistory(page, { view: 'panel' });
    await card.locator('.record').nth(LONG).click();
    await expect.poll(() => card.locator('.past-steps .step').count()).toBeGreaterThan(5);
    await expectColumns(card, 'full');
    // Only the list of steps is a region, and no "Clean" around it.
    const steps = card.getByRole('region', { name: 'Timeline', exact: true });
    await expect(steps).toHaveClass('steps-list');
    await expect(card.getByRole('region', { name: 'Clean', exact: true })).toHaveCount(0);
    expect(await steps.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    const title = card.locator('.past-steps .section-title');
    const still = [title, card.locator('.zone-stage'), card.locator('.clean-facts')];
    // List too, which could scroll: neither moved nor scrolled.
    const list = listOf(card);
    const look = async () => [
      await Promise.all([...still, list].map(box)),
      await list.evaluate((element) => element.scrollTop),
    ];
    const before = await look();
    await steps.focus();
    await page.keyboard.press('End');
    await expect.poll(() => fromEnd(steps)).toBeLessThan(1);
    await expect(title).toBeInViewport({ ratio: 1 });
    expect(await look()).toEqual(before);
  });

  test('in a lower window the heading and the facts move beside the map, and come back', async ({ page }) => {
    // The card area of a window 700 px high leaves the map less than 16rem
    // with the heading and the facts under it.
    await page.setViewportSize({ width: 1440, height: 700 });
    const card = await openHistory(page, { view: 'panel' });
    await expect(card.locator('.clean-head')).toBeVisible();
    const details = card.locator('.zones-history > .zone-details');
    await expect(details).toHaveClass('zone-details cramped');
    await expect(card.getByRole('region', { name: 'Clean', exact: true })).toHaveCount(1);
    await expect(card.getByRole('region', { name: 'Timeline', exact: true })).toHaveCount(0);
    // The map alone in the middle column; the heading and the facts in the third.
    const zones = await box(card.locator('.zones'));
    const stage = await box(card.locator('.zone-stage'));
    const third = await box(details);
    expect(Math.abs(stage.height - zones.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(third.width - 340)).toBeLessThanOrEqual(1);
    for (const part of ['.clean-head', '.clean-facts', '.past-steps']) {
      expect(Math.abs((await box(details.locator(`> ${part}`))).x - third.x)).toBeLessThanOrEqual(1);
    }
    // A window that grows takes them back under the map.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(details).toHaveClass('zone-details');
    await expectColumns(card, 'full');
    await expect(card.getByRole('region', { name: 'Clean', exact: true })).toHaveCount(0);
  });
});
