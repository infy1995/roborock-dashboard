// The history and one clean of it in a narrow card: their look as the browser
// computes it, and the focus of "Try again"; history-wide.spec.ts has the
// columns. What they say in each state is pinned by the unit tests of History.
import type { Page } from '@playwright/test';
import { expect, expectColour, expectWarningInk, openDemo, openTab, setNarrow, setWidth, shot, sticking, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the days.
const NOON = new Date('2026-06-15T12:00:00Z');

/** The row of the demo, newest first, of an interrupted clean. */
const INTERRUPTED = 5;

async function openHistory(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, params);
  await setNarrow(page, card);
  await openTab(card, 'History');
  return card;
}

test('the day labels are quiet, and a divider stands above every day but the first', async ({ page }) => {
  const card = await openHistory(page);
  const rows = card.locator('.record');
  await expect(rows).toHaveCount(20);
  // Quiet 12px group labels in the secondary colour of a section, as the
  // times of the rows; one section, a divider above every day but the first.
  const label = card.locator('.day-label').first();
  await expect(label).toHaveCSS('font-size', '12px');
  const colour = (element: typeof label) => element.evaluate((node) => getComputedStyle(node).color);
  expect(await colour(label)).toBe(await colour(rows.first().locator('time')));
  await expect(card.locator('.day').first()).toHaveCSS('border-top-style', 'none');
  await expect(card.locator('.day').nth(1)).toHaveCSS('border-top-style', 'solid');
});

test('an interrupted clean is marked in the warning colour', async ({ page }) => {
  const card = await openHistory(page);
  const mark = card.locator('.record').nth(INTERRUPTED).locator('.record-state.interrupted');
  await expect(mark).toBeVisible();
  await expectWarningInk(mark);
});

test('"Try again" keeps the focus of "Show older" and gives it to the first clean it added', async ({ page }) => {
  const card = await openHistory(page, { state: 'older-fails' });
  await card.getByRole('button', { name: 'Show older', exact: true }).focus();
  await page.keyboard.press('Enter');
  // The same button, so the focus stays on it.
  const again = card.getByRole('button', { name: 'Try again', exact: true });
  await expect(again).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.locator('.record')).toHaveCount(24);
  await expect(card.locator('.record').nth(20)).toBeFocused();
});

test('the patrols have a list of their own, and the way back gives the focus to the row', async ({ page }) => {
  const card = await openHistory(page, { state: 'patrols' });
  await card.getByRole('radio', { name: 'Patrols', exact: true }).click();
  const rows = card.locator('.record');
  await expect(rows).toHaveCount(4);
  await expect(card.locator('.totals .section-title')).toHaveText('Recorded patrols');
  await expect(card.locator('.totals .stat-value')).toHaveText(['4', '24 min']);
  await rows.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(card.getByRole('img', { name: 'Map: this patrol', exact: true })).toBeVisible();
  await expect(card.locator('.past-map-note')).toHaveText('The recorded route of a patrol may be incomplete.');
  const back = card.getByRole('button', { name: 'Back to History', exact: true });
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows.nth(1)).toBeFocused();
  await expect(card.getByRole('radio', { name: 'Patrols', exact: true })).toBeChecked();
});

test('the photos of a patrol come at a tap, under a map that stays where it is', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'patrols', view: 'panel' });
  await openTab(card, 'History');
  await card.getByRole('radio', { name: 'Patrols', exact: true }).click();
  await card.locator('.record').first().click();
  const map = card.getByRole('img', { name: 'Map: this patrol', exact: true });
  await expect(map).toBeVisible();
  const show = card.getByRole('button', { name: 'Show photos (2)', exact: true });
  await expect(show).toBeVisible();
  const before = await map.boundingBox();

  await show.focus();
  await page.keyboard.press('Enter');
  const photos = card.getByRole('group', { name: 'Photos', exact: true }).getByRole('button');
  await expect(photos).toHaveCount(2);
  await expect(photos.first()).toBeFocused();
  expect(await map.boundingBox()).toEqual(before);
  const [first, second] = [await photos.first().boundingBox(), await photos.last().boundingBox()];
  expect(second!.y).toBe(first!.y);
  expect(second!.x).toBeGreaterThan(first!.x + first!.width);

  await page.keyboard.press('Enter');
  const viewer = card.locator('.patrol-photos dialog');
  await expect(viewer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(photos.first()).toBeFocused();
});

for (const [width, height] of [
  [1440, 900],
  [900, 1000],
]) {
  test(`many photos of a patrol scroll in one row, and the map keeps its size (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(NOON);
    const card = await openDemo(page, { state: 'patrols', view: 'panel' });
    await openTab(card, 'History');
    await card.getByRole('radio', { name: 'Patrols', exact: true }).click();
    await card.locator('.record').first().click();
    const map = card.getByRole('img', { name: 'Map: this patrol', exact: true });
    await expect(map).toBeVisible();
    const before = await map.boundingBox();
    await card.getByRole('button', { name: 'Show photos (2)', exact: true }).click();
    const strip = card.locator('.patrol-photos .viewer-strip');
    await expect(strip.getByRole('button')).toHaveCount(2);
    // The recorded patrol has two: the rest are copies of one.
    await strip.evaluate((row) => {
      for (let more = 0; more < 28; more += 1) {
        row.append(row.firstElementChild!.cloneNode(true));
      }
    });
    expect(await map.boundingBox()).toEqual(before);

    const region = card.getByRole('region', { name: 'Photos', exact: true });
    await region.focus();
    await expect(region).toBeFocused();
    await page.keyboard.press('End');
    await expect(strip.getByRole('button').last()).toBeInViewport({ ratio: 0.99 });
  });
}

for (const width of [320, 1440]) {
  test(`a tap on a low bar of the statistics shows its week, and nothing overflows (${width} px)`, async ({ page }) => {
    await page.clock.setFixedTime(NOON);
    const card = await openDemo(page, { state: 'statistics' });
    await setWidth(page, width);
    await openTab(card, 'History');
    await card.getByRole('radio', { name: 'Statistics', exact: true }).click();
    const bars = card.locator('.bar');
    await expect(bars).toHaveCount(8);
    // At the top of its place, where the bar itself is not: the whole height takes the tap.
    const place = (await card.locator('.bars').boundingBox())!;
    const low = (await bars.nth(3).boundingBox())!;
    await page.mouse.click(low.x + 4, place.y + 4);
    await expect(bars.nth(3)).toBeChecked();
    await expect(card.locator('.period-title')).toHaveText('9–15 November');
    await expect(card.locator('.over-time .stat-value')).toHaveText(['4', '64 m²']);
    const last = (await bars.last().boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(place.x + place.width + 0.5);
    expect(await sticking(card)).toEqual([]);
  });
}

test('the three parts of History are whole words in Polish on the smallest phone', async ({ page }) => {
  const card = await openDemo(page, { state: 'statistics', lang: 'pl' });
  // A window of 320 px, less the margins of a dashboard.
  await setWidth(page, 288);
  await openTab(card, 'Historia');
  const parts = card.locator('.zone-list > .clean-tabs .clean-tab');
  await expect(parts).toHaveText(['Sprzątania', 'Patrole', 'Statystyki']);
  const lines = await parts.evaluateAll((all) =>
    all.map((part) => {
      const text = document.createRange();
      text.selectNodeContents(part);
      return text.getClientRects().length;
    }),
  );
  expect(lines).toEqual([1, 1, 1]);
});

test('the history and a clean in the dark theme', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { lang: 'pl', theme: 'dark' });
  const primary = 'rgb(225, 225, 225)';
  const muted = [183, 183, 183] as const;
  await setNarrow(page, card);
  await openTab(card, 'Historia');
  const row = card.locator('.record').first();
  // The secondary text on a section is 60% of it mixed towards the primary one
  // (183 of 155 and 225), as it must hold 4.5:1: the day labels are in it, quiet.
  await expectColour(card.locator('.day-label').first(), muted, 'day');
  await expect(row).toHaveCSS('color', primary);
  await expectColour(row.locator('time'), muted, 'time');
  await shot(card, testInfo, 'history-pl-dark');
  await row.click();
  await expect(card.locator('dt')).toHaveCount(5);
  await expectColour(card.locator('dt').first(), muted, 'label');
  await expect(card.locator('dd').first()).toHaveCSS('color', primary);
  await shot(card, testInfo, 'clean-pl-dark');
});
