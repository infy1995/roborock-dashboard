// Every state of the demo page: what a person reads in the card.
import { expect, loadedMap, openDemo, shot, test } from './card';

test('state cleaning', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await expect(card.getByRole('heading', { level: 2, name: 'Kitchen', exact: true })).toBeVisible();
  await expect(card.getByText(/Battery 82\s?%/)).toBeVisible();
  await loadedMap(card);
  await shot(card, testInfo, 'cleaning');
});

test('state idle', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'idle' });
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(
    card.getByRole('heading', { level: 3, name: 'Last clean', exact: true }),
  ).toBeVisible();
  await expect(card.getByText(/Battery 100\s?%/)).toBeVisible();
  await loadedMap(card);
  await shot(card, testInfo, 'idle');
});

test('state no-live', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'no-live' });
  await expect(card.getByText('This model does not report cleaning steps.')).toBeVisible();
  await expect(card.locator('.step')).toHaveCount(0);
  await loadedMap(card);
  await shot(card, testInfo, 'no-live');
});

test('state loading', async ({ page }, testInfo) => {
  // The clock is the test's, so the time every other state needs to answer in
  // (150 ms) has surely passed.
  await page.clock.install();
  const card = await openDemo(page, { state: 'loading' });
  await page.clock.runFor(1000);
  await expect(card.getByRole('status')).toHaveText('Loading…');
  // No section yet: what the loading tabs show is a notice. The state pill is the header's.
  await expect(card.locator('.panel section')).toHaveCount(0);
  await shot(card, testInfo, 'loading');
});

// The control of the test above: with the same clock, a state that answers has.
test('another state answers in the time the loading test lets pass', async ({ page }) => {
  await page.clock.install();
  const card = await openDemo(page, { state: 'idle' });
  await page.clock.runFor(1000);
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(card.getByRole('heading', { level: 3, name: 'Last clean', exact: true })).toBeVisible();
});

test('state empty-history', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'empty-history' });
  await expect(
    card.getByText('No cleans yet. They appear here after the vacuum finishes one.'),
  ).toBeVisible();
  await loadedMap(card);
  await shot(card, testInfo, 'empty-history');
});

test('state first-fill', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'first-fill' });
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.getByText('Loading older cleans')).toBeVisible();
  await expect(card.locator('.record')).toHaveCount(3);
  await shot(card, testInfo, 'first-fill');
});

test('state missing-entity', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'missing-entity' });
  await expect(card.getByRole('alert')).toHaveText(
    'vacuum.no_such_robot was not found. Choose another vacuum in the card editor.',
  );
  await shot(card, testInfo, 'missing-entity');
});

test('state other-vacuum', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'other-vacuum' });
  await expect(card.getByRole('alert')).toContainText(
    'Roborock Dashboard has no data for this vacuum yet.',
  );
  await shot(card, testInfo, 'other-vacuum');
});

test('state no-integration', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'no-integration' });
  await expect(card.getByRole('alert')).toContainText('(unknown_command)');
  await shot(card, testInfo, 'no-integration');
});
