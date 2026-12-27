// The card out of view, off the page and without a connection: what happens to
// core's picture of the map, which is requested only while it can be seen.
import { expect, loadedMap, openDemo, setWidth, test, mapOf } from './card';

// The tests that compare heights use a card of 360 px, where the frame is below
// its cap, so that a placeholder without the remembered ratio would differ. The
// frame of core's picture, wider than it is high, is about 219 px there.

test('the picture leaves the page while the card is out of view', async ({ page }) => {
  const card = await openDemo(page, { state: 'cleaning-rooms-picture' });
  await setWidth(page, 360);
  const frame = await loadedMap(card);
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(210);
  const before = (await frame.boundingBox())!.height;
  await page.locator('#stage').evaluate((stage: HTMLElement) => (stage.style.marginTop = '3000px'));
  await expect(mapOf(card)).toHaveCount(0);
  await expect(card.locator('.map-placeholder')).toHaveCount(1);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
  // The map, near the top of a card that is longer than the window.
  await card.locator('.map-frame').scrollIntoViewIfNeeded();
  await loadedMap(card);
});

test('a card taken off the page and put back shows the map again', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  await card.evaluate((element) => {
    const parent = element.parentElement!;
    element.remove();
    parent.append(element);
  });
  await expect(card.locator('.this-clean-room')).toHaveText('Hallway');
  await loadedMap(card);
});

test('a lost connection holds the room of the map and keeps every step of the timeline', async ({
  page,
}) => {
  // The clock is the test's, so that it need not wait for the connection.
  await page.clock.install();
  const card = await openDemo(page, { state: 'cleaning-rooms-picture' });
  await setWidth(page, 360);
  const frame = await loadedMap(card);
  const steps = await card.locator('.steps .step').count();
  expect(steps).toBeGreaterThan(2);
  const before = (await frame.boundingBox())!.height;
  // Paused, so that the connection cannot return while its loss is looked at.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.getByRole('button', { name: 'Lose connection' }).click();
  // Nothing comes over a lost connection, also not from the demo's switch.
  const next = page.getByRole('button', { name: 'Next update' });
  await expect(next).toBeDisabled();
  await expect(card.locator('.map-placeholder')).toHaveCount(1);
  await expect(mapOf(card)).toHaveCount(0);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
  // The demo brings it back after 5 s.
  await page.clock.runFor(5000);
  await page.clock.resume();
  await expect(next).toBeEnabled();
  // The demo's battery is one lower after a return: the new data has arrived.
  await expect(card.getByText(/Battery 64\s?%/)).toBeVisible();
  await loadedMap(card);
  await expect(card.locator('.steps .step')).toHaveCount(steps);
});
