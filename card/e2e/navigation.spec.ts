// Using the card: the focus when a clean opens and closes in place of the list,
// the map after another tab, and the colours of the theme.
import { expect, loadedMap, openDemo, setNarrow, test } from './card';

test('a clean opens with the map of that clean and gives the focus back', async ({ page }) => {
  const card = await openDemo(page);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  // Not the first row, so that giving just any row the focus back is not enough.
  const row = card.locator('.record').nth(3);
  const id = await row.getAttribute('data-record');
  await row.click();
  await expect(card.getByRole('button', { name: 'Back to History', exact: true })).toBeFocused();
  await expect(card.locator('.clean-facts .stat-label', { hasText: 'Time' })).toBeVisible();
  await expect(card.locator('.past-map .map-frame')).toHaveCount(1);
  await card.getByRole('button', { name: 'Back to History', exact: true }).click();
  await expect(card.locator(`.record[data-record="${id}"]`)).toBeFocused();
});

test('the map is back after a look at the history', async ({ page }) => {
  const card = await openDemo(page);
  const frame = await loadedMap(card);
  const before = (await frame.boundingBox())!.height;
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeVisible();
  await card.getByRole('button', { name: 'Now', exact: true }).click();
  await loadedMap(card);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
});

test('follows the light and the dark theme', async ({ page }) => {
  const light = await openDemo(page);
  await expect(light.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(20, 20, 20)');
  const dark = await openDemo(page, { theme: 'dark' });
  await expect(dark.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect(dark.locator('.battery')).toHaveCSS('color', 'rgb(155, 155, 155)');
});
