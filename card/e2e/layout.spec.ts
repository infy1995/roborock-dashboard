// Where the card puts its map and steps at the widths it is given, and that
// nothing of it is wider than the card.
import type { Locator } from '@playwright/test';
import { expect, loadedMap, openDemo, setWidth, shot, sticking, test } from './card';
import { WIDTHS } from './widths';

// The card shows 408 x 416 of the demo's picture of 520 x 480: the drawing and
// a margin around it.

/** The width of that area at the cap of 28rem (448 px) of height. */
const CAPPED_WIDTH = (448 * 408) / 416;

/**
 * The view of the map is as wide as its room, but no wider than the cap allows,
 * and has the proportions of the shown area, capped at 28rem.
 */
async function expectProportions(card: Locator, form: 'stacked' | 'beside') {
  const view = card.locator('.map-view');
  await expect
    .poll(async () => {
      // `ha-card` has 16 px of padding and 1 px of border on each side; beside
      // the steps, the map has one of two columns, 16 px apart.
      const content = (await card.boundingBox())!.width - 34;
      const room = form === 'beside' ? (content - 16) / 2 : content;
      const { width } = (await view.boundingBox())!;
      return Math.abs(width - Math.min(room, CAPPED_WIDTH));
    })
    .toBeLessThanOrEqual(1);
  await expect
    .poll(async () => {
      const { width, height } = (await view.boundingBox())!;
      return Math.abs(height - Math.min((width * 416) / 408, 448));
    })
    .toBeLessThanOrEqual(1);
}

async function expectForm(card: Locator, form: 'stacked' | 'beside') {
  const map = (await card.locator('.map-frame').boundingBox())!;
  const steps = (await card.locator('.steps').boundingBox())!;
  if (form === 'beside') {
    expect(steps.x).toBeGreaterThanOrEqual(map.x + map.width);
    // The frame has a margin of 16 px above, the steps start with their row.
    expect(Math.abs(map.y - steps.y)).toBeLessThanOrEqual(20);
  } else {
    expect(steps.y).toBeGreaterThanOrEqual(map.y + map.height);
  }
}

for (const { layout, width, form } of WIDTHS) {
  test(`cleaning in the ${layout} layout`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    const card = await openDemo(page);
    await setWidth(page, width);
    await loadedMap(card);
    await expectProportions(card, form);
    await expectForm(card, form);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `layout-${layout}`);
  });
}

test('the form changes at 560 px of content', { tag: '@desktop' }, async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  // The card pads its content by 16 px and has a border of 1 px: 558 and 562.
  await setWidth(page, 592);
  await expectForm(card, 'stacked');
  await setWidth(page, 596);
  await expectForm(card, 'beside');
});

test('cleaning at full width', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const form = testInfo.project.name === 'phone' ? 'stacked' : 'beside';
  await expectProportions(card, form);
  await expectForm(card, form);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'full-width');
});

// The panel view gives the card the screen without the side menu of Home
// Assistant, which takes 256 px.
for (const screen of [
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
]) {
  const size = `${screen.width} x ${screen.height}`;
  test(`the panel layout on a ${size} screen`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize(screen);
    const card = await openDemo(page);
    await setWidth(page, screen.width - 256);
    await loadedMap(card);
    // The page caps the width of the card at that of the window.
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    await card.locator('button.earlier').click();
    await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
    await expectProportions(card, 'beside');
    await expectForm(card, 'beside');
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}`);

    // The history, as wide as the card: 16 px of padding and 1 px of border on
    // each side.
    const content = screen.width - 256 - 34;
    const width = async (selector: string) =>
      (await card.locator(selector).first().boundingBox())!.width;
    await card.getByRole('button', { name: 'History', exact: true }).click();
    await expect(card.locator('.record').filter({ visible: true })).toHaveCount(20);
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    expect(await width('.record')).toBe(content);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-history`);

    // The newest clean: its facts and its steps, without a map.
    await card.locator('.record').first().click();
    await expect(card.locator('dt').filter({ visible: true })).toHaveCount(10);
    await expect(card.locator('dl > div', { hasText: 'Duration' }).locator('dd')).toHaveText(
      '15 min',
    );
    await expect(card.locator('.past-steps .step').filter({ visible: true })).toHaveCount(2);
    await expect(card.locator('.map-frame')).toHaveCount(0);
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    expect(await width('dl')).toBe(content);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-clean`);
  });
}

test('the map shows its content, not the margins of the picture', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const view = (await card.locator('.map-view').boundingBox())!;
  const image = (await card.locator('img.map').boundingBox())!;
  // The picture is 520 wide, of which the view shows 408, from 56, 32.
  expect(Math.abs(image.width - (view.width * 520) / 408)).toBeLessThanOrEqual(1);
  expect(Math.abs(image.x - (view.x - (view.width * 56) / 408))).toBeLessThanOrEqual(1);
  expect(Math.abs(image.y - (view.y - (view.height * 32) / 416))).toBeLessThanOrEqual(1);
});

// Above about 473 px of card the cap of 28rem hides the ratio.
test('a narrow card keeps the proportions of the shown area',async ({ page }) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await expectProportions(card, 'stacked');
});

test('idle shows the map in its proportions above the last clean', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'idle' });
  await setWidth(page, 280);
  const frame = await loadedMap(card);
  await expectProportions(card, 'stacked');
  const section = card.locator('section');
  await expect(section).toBeVisible();
  const map = (await frame.boundingBox())!;
  expect((await section.boundingBox())!.y).toBeGreaterThanOrEqual(map.y + map.height);
  await shot(card, testInfo, 'idle-280');
});

test('nothing sticks out at 280 px', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await card.locator('button.earlier').click();
  await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
  await expect(card.locator('.step').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-now');
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-history');
  await card.locator('.record').first().click();
  await expect(card.locator('dt').first()).toBeVisible();
  await expect(card.locator('.past-steps .step').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-clean');
});
