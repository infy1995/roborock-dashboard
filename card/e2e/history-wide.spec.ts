// The history in a medium or wide card: the list, the shown clean and its
// timeline side by side.
import type { Locator, Page } from '@playwright/test';
import {
  expect,
  expectColumns,
  openDemo,
  resize,
  setWidth,
  shot,
  sticking,
  test,
} from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** Rows of the demo, newest first. */
const ROW = { completed: 0, zones: 3, noTimeline: 5 };

/** The primary colour of the demo's theme. */
const PRIMARY = /rgb\(0, 154, 199\)/;

async function openHistory(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, params);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  return card;
}

const back = (card: Locator) => card.getByRole('button', { name: 'Back', exact: true });
const marked = (card: Locator) => card.locator('.record[aria-current="true"]');
const heading = (card: Locator) => card.getByRole('heading', { level: 2 });

// The card is as wide as the page: wide on the desktop's 1440 px.
test.describe('in columns', { tag: '@desktop' }, () => {
  test('the newest clean is shown beside the list', async ({ page }, testInfo) => {
    const card = await openHistory(page);
    await expect(heading(card)).toHaveText('Today, 08:45');
    await expect(card.locator('.past-steps .step')).toHaveCount(2);
    await expectColumns(card, 'wide');
    await expect(card.locator('.record')).toHaveCount(20);
    await expect(marked(card)).toHaveCount(1);
    await expect(card.locator('.record').first()).toHaveAttribute('aria-current', 'true');
    await expect(card.locator('.record').first()).toHaveCSS('box-shadow', PRIMARY);
    await expect(card.locator('.record').nth(1)).toHaveCSS('box-shadow', 'none');
    await expect(back(card)).toHaveCount(0);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, 'history-wide');
  });

  test('another clean is shown and marked by clicking its row', async ({ page }) => {
    const card = await openHistory(page);
    const row = card.locator('.record').nth(ROW.zones);
    await row.click();
    await expect(card.locator('.past-steps .step-label').first()).toHaveText(
      'Zone cleaning started',
    );
    await expect(row).toHaveAttribute('aria-current', 'true');
    await expect(row).toHaveCSS('box-shadow', PRIMARY);
    await expect(marked(card)).toHaveCount(1);
    await expect(back(card)).toHaveCount(0);
    await expectColumns(card, 'wide');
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
    const list = card.locator('.history');
    await expect(heading(card)).toHaveText('Today, 08:45');
    await card.getByRole('button', { name: 'Show older', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(card.locator('.record')).toHaveCount(24);
    await expect(card.locator('.record').nth(20)).toBeFocused();
    // As high as the window of 900 px leaves, 14rem less, and no higher.
    await expect.poll(async () => (await list.boundingBox())!.height).toBe(900 - 224);
    const facts = (await card.locator('.clean-facts').boundingBox())!;
    const scrollY = await page.evaluate(() => window.scrollY);
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect((await card.locator('.clean-facts').boundingBox())!.y).toBe(facts.y);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  });

  test('the list is no taller than a low window', async ({ page }) => {
    // A phone on its side, lower than the 28rem the list may else be.
    await page.setViewportSize({ width: 844, height: 390 });
    const card = await openHistory(page);
    await expect(card.locator('.shell')).toHaveClass('shell medium');
    await expect(card.locator('.record')).toHaveCount(20);
    const list = card.locator('.history');
    await expect.poll(async () => (await list.boundingBox())!.height).toBe(390);
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
      true,
    );
  });

  test('a newer clean does not move a scrolled list', async ({ page }) => {
    const card = await openHistory(page, { state: 'new-clean' });
    const list = card.locator('.history');
    await expect(heading(card)).toHaveText('Today, 08:45');
    await list.evaluate((element) => (element.scrollTop = 300));
    const row = card.locator('.record').nth(8);
    const id = await row.getAttribute('data-record');
    const kept = card.locator(`.record[data-record="${id}"]`);
    const before = (await row.boundingBox())!.y;
    await page.getByRole('button', { name: 'Next update' }).click();
    // The newer clean is on top, and the row is one further down the list.
    await expect(card.locator('.record').nth(9)).toHaveAttribute('data-record', id!);
    expect(Math.abs((await kept.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
    // The shown clean is still the one that was the newest.
    await expect(heading(card)).toHaveText('Today, 08:45');
    await expect(card.locator('.record').nth(1)).toHaveAttribute('aria-current', 'true');
    // The one that arrived can be opened.
    await card.locator('.record').first().click();
    await expect(heading(card)).toHaveText('Today, 09:45');
    await expect(card.locator('dt')).toHaveCount(10);
  });

  test('a clean of a robot without past timelines has two columns', async ({ page }) => {
    const card = await openHistory(page);
    await card.locator('.record').nth(ROW.noTimeline).click();
    await expect(card.locator('.past-steps')).toHaveCount(0);
    await expect(card.locator('dt')).toHaveCount(10);
    const panel = (await card.locator('.history-panel').boundingBox())!;
    const facts = (await card.locator('.clean-facts').boundingBox())!;
    expect(facts.x).toBe(panel.x + 288 + 16);
    // As wide as beside a timeline.
    expect(Math.abs(facts.width - (panel.width - 288 - 32) / 2)).toBeLessThanOrEqual(1);
  });

  // 976 px of content is the narrowest a wide card gets, on its way down.
  test('three columns stand beside each other in a narrower wide card', async ({ page }) => {
    const card = await openHistory(page);
    await expect(card.locator('.past-steps .step')).toHaveCount(2);
    for (const width of [1300, 1100, 1034, 1010]) {
      await resize(page, width);
      await expect(card.locator('.shell')).toHaveClass('shell wide');
      const facts = (await card.locator('.clean-facts').boundingBox())!;
      const steps = (await card.locator('.past-steps').boundingBox())!;
      expect(Math.abs(steps.x - (facts.x + facts.width + 16))).toBeLessThanOrEqual(1);
      expect(Math.abs(steps.y - facts.y)).toBeLessThanOrEqual(1);
      expect(facts.width).toBeGreaterThanOrEqual(320);
      expect(steps.width).toBeGreaterThanOrEqual(320);
      expect(Math.abs(steps.width - facts.width)).toBeLessThanOrEqual(1);
      expect(await sticking(card)).toEqual([]);
    }
  });

  test('"Back" gets the focus when the list that had it leaves', async ({ page }) => {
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
    const list = card.locator('.history');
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

  test('at 800 px the timeline is below the facts', async ({ page }, testInfo) => {
    const card = await openHistory(page);
    await setWidth(page, 800);
    await expect(card.locator('.shell')).toHaveClass('shell medium');
    await expect(card.locator('.past-steps .step')).toHaveCount(2);
    await expectColumns(card, 'medium');
    await expect(back(card)).toHaveCount(0);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, 'history-medium');
  });

  // The content of the card is 34 px less than the width set here.
  test('columns from 700 px of content, and one again below 676 px', async ({ page }) => {
    await page.clock.setFixedTime(NOON);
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
        await expect(card.locator('.past-steps .step')).toHaveCount(2);
        await expectColumns(card, 'medium');
      } else {
        await expect(card.locator('.clean')).toHaveCount(0);
        const row = (await card.locator('.record').first().boundingBox())!;
        // In the frame of its day: the card's 34 and the section's 32 (no border).
        expect(row.width).toBe(width - 34 - 32);
      }
      expect(await sticking(card)).toEqual([]);
    }
  });

  for (const [state, role, text] of [
    ['history-loading', 'status', 'Loading…'],
    ['empty-history', 'status', 'No cleans yet. They appear here after the vacuum finishes one.'],
    ['filling-empty', 'status', 'Loading older cleans'],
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
      await expect(card.locator('.history-panel')).not.toHaveClass(/columns/);
      await expect(card.locator('.clean')).toHaveCount(0);
    });
  }
});
