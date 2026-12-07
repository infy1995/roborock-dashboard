// The card out of view, off the page and without a connection: what happens to
// the map, whose picture is requested only while it can be seen.
import { expect, loadedMap, openDemo, test } from './card';

// The height checks guard the remembered ratio only on the phone, where the
// frame is not capped.
test('the picture leaves the page while the card is out of view', async ({ page }) => {
  const card = await openDemo(page);
  const frame = await loadedMap(card);
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(300);
  const before = (await frame.boundingBox())!.height;
  await page.locator('#stage').evaluate((stage: HTMLElement) => (stage.style.marginTop = '3000px'));
  await expect(card.locator('img.map')).toHaveCount(0);
  await expect(card.locator('.map-placeholder')).toHaveCount(1);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('img.map')).toHaveCount(1);
});

test('a card taken off the page and put back shows the map again', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  await card.evaluate((element) => {
    const parent = element.parentElement!;
    element.remove();
    parent.append(element);
  });
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Kitchen');
  await expect(card.locator('img.map')).toHaveCount(1);
});

test('a lost connection holds the room of the map and keeps the steps unfolded', async ({
  page,
}) => {
  // The clock is the test's, so that it need not wait for the connection.
  await page.clock.install();
  const card = await openDemo(page);
  const frame = await loadedMap(card);
  await card.locator('button.earlier').click();
  await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
  const unfolded = await card.locator('.step').count();
  const before = (await frame.boundingBox())!.height;
  await page.getByRole('button', { name: 'Lose connection' }).click();
  await expect(card.locator('.map-placeholder')).toHaveCount(1);
  await expect(card.locator('img.map')).toHaveCount(0);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
  // The demo brings it back after 5 s.
  await page.clock.runFor(5000);
  await expect(card.locator('img.map')).toHaveCount(1);
  await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
  await expect(card.locator('.step')).toHaveCount(unfolded);
});
