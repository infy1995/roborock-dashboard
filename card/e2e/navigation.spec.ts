// Using the card: its tabs, buttons and keyboard focus, the language and theme.
import { expect, loadedMap, openDemo, setNarrow, setWidth, test } from './card';

test('history shows 20 cleans, then all of them', async ({ page }) => {
  const card = await openDemo(page);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record')).toHaveCount(20);
  await card.getByRole('button', { name: 'Show older', exact: true }).click();
  await expect(card.locator('.record')).toHaveCount(24);
  await expect(card.getByRole('button', { name: 'Show older', exact: true })).toHaveCount(0);
});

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

test('"Details" of the last clean opens it in the history', async ({ page }) => {
  const card = await openDemo(page, { state: 'idle' });
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(card.getByRole('button', { name: 'History', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(card.locator('.clean-facts .stat-label', { hasText: 'Time' })).toBeVisible();
  // The way back gives the focus to the row of the clean that was open: the newest.
  await card.getByRole('button', { name: 'Back to History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeFocused();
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

// Folded on a phone only: the last clean at 390 px.
test('earlier steps of the last clean unfold and fold', async ({ page }) => {
  const card = await openDemo(page, { state: 'long-clean' });
  await setWidth(page, 390);
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  const steps = card.locator('.last-steps .step');
  const toggle = card.locator('.last-steps button.earlier');
  await expect(toggle).toHaveText('Show earlier');
  const short = await steps.count();
  await toggle.click();
  await expect(toggle).toHaveText('Hide earlier');
  expect(await steps.count()).toBeGreaterThan(short);
  await toggle.click();
  await expect(steps).toHaveCount(short);
});

test('speaks Polish and follows the dark theme', async ({ page }) => {
  const card = await openDemo(page, { lang: 'pl', theme: 'dark' });
  await expect(card.getByRole('button', { name: 'Historia', exact: true })).toBeVisible();
  await expect(card.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect(card.locator('.battery')).toHaveCSS('color', 'rgb(155, 155, 155)');
});

test('follows the light theme', async ({ page }) => {
  const card = await openDemo(page);
  await expect(card.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(20, 20, 20)');
});
