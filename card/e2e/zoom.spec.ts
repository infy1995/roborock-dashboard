// Zooming the map with its buttons and the arrow keys: only the loaded picture
// is transformed, within the frame the card gave the map.
import type { Locator } from '@playwright/test';
import { expect, loadedMap, openDemo, setWidth, shot, sticking, test } from './card';

const box = async (found: Locator) => (await found.boundingBox())!;

const button = (card: Locator, name: 'Zoom in' | 'Zoom out' | 'Show the whole map') =>
  card.getByRole('button', { name, exact: true });

for (const view of ['card', 'panel'] as const) {
  test.describe(`the zoom of the map in the ${view} view`, () => {
    test('enlarges the loaded picture within its frame, and back', async ({ page }, testInfo) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      const image = card.locator('img.map');
      const frame = card.locator('.map-view');
      // Where something lies on the card: a click or a picture of the card may
      // scroll the page, which moves both alike.
      const placed = async (found: Locator) => {
        const [{ x, y, width, height }, host] = [await box(found), await box(card)];
        return { x: x - host.x, y: y - host.y, width, height };
      };
      const first = await placed(image);
      const kept = await placed(frame);
      const src = await image.getAttribute('src');
      await image.evaluate((element) => Object.assign(element, { seenBefore: true }));
      const requests: string[] = [];
      page.on('request', (request) => requests.push(request.url()));
      await button(card, 'Zoom in').click();
      await button(card, 'Zoom in').click();
      await expect
        .poll(async () => Math.abs((await box(image)).width - first.width * 2.25))
        .toBeLessThanOrEqual(1);
      expect(await placed(frame)).toEqual(kept);
      // The same element with the same picture, and nothing asked for.
      await expect(image).toHaveJSProperty('seenBefore', true);
      expect(await image.getAttribute('src')).toBe(src);
      expect(requests).toEqual([]);
      expect(await sticking(card)).toEqual([]);
      await shot(card, testInfo, `zoomed-${view}`);
      await button(card, 'Show the whole map').click();
      await expect.poll(() => placed(image)).toEqual(first);
    });

    test('moves with the arrow keys', async ({ page }) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      const image = card.locator('img.map');
      const frame = card.locator('.map-view');
      const first = await box(image);
      await button(card, 'Zoom in').focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width);
      // The view stands before its buttons in the order of the Tab key.
      await page.keyboard.press('Shift+Tab');
      await expect(frame).toBeFocused();
      await expect(frame).toHaveAccessibleName('Map, zoomed');
      // Its outline is drawn over the picture.
      expect(
        await frame.evaluate((element) => getComputedStyle(element, '::after').borderTopWidth),
      ).toBe('2px');
      const before = await box(image);
      await page.keyboard.press('ArrowRight');
      const tenth = (await box(frame)).width / 10;
      await expect
        .poll(async () => Math.abs(before.x - (await box(image)).x - tenth))
        .toBeLessThanOrEqual(1);
      expect((await box(image)).y).toBe(before.y);
      // Back to the whole map, the view cannot hold the focus any more.
      await button(card, 'Show the whole map').dispatchEvent('click');
      await expect(button(card, 'Show the whole map')).toBeFocused();
      await expect(frame).not.toHaveAttribute('tabindex');
    });
  });
}

test('the buttons lie inside the map of a narrow card', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await button(card, 'Zoom in').click();
  const frame = await box(card.locator('.map-view'));
  for (const name of ['Zoom in', 'Zoom out', 'Show the whole map'] as const) {
    const found = await box(button(card, name));
    expect(found.width).toBe(32);
    expect(found.height).toBe(32);
    expect(found.x).toBeGreaterThanOrEqual(frame.x);
    expect(found.y).toBeGreaterThanOrEqual(frame.y);
    expect(found.x + found.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(found.y + found.height).toBeLessThanOrEqual(frame.y + frame.height);
  }
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'zoomed-narrow');
});
