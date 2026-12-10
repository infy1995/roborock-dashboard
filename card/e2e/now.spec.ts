// What the card shows of the vacuum now: a clean in progress and what follows
// it, the map, and what it says when there is nothing to show.
import type { Locator } from '@playwright/test';
import { expect, expectWarningInk, loadedMap, openDemo, shot, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/**
 * Without a map the steps share the width of the card (less 16 px of padding and
 * 1 px of border on each side) with the tiles beside them; in a narrow card they
 * have it all, with the tiles below.
 */
async function expectStepsWithoutMap(card: Locator) {
  await expect
    .poll(async () => {
      const content = (await card.boundingBox())!.width - 34;
      const narrow = (await card.locator('.shell').getAttribute('class'))!.includes('narrow');
      const steps = (await card.locator('.steps').boundingBox())!.width;
      return narrow ? content - steps : (content - 16) / 2 - steps;
    })
    .toBe(0);
}

test('a clean in progress names the robot, the room and its numbers', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page);
  await expect(card.locator('.name')).toHaveText('Demo robot');
  await expect(card.locator('.summary')).toHaveText('Cleaning, 14 m² in 18 min, started at 11:41');
  await expect(card.getByRole('img', { name: 'Map: Downstairs' })).toBeVisible();
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Kitchen, in progress');
  const toggle = card.getByRole('button', { name: 'Show earlier', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(card.locator('button.earlier')).toHaveAttribute('aria-expanded', 'true');
  // A problem is marked by its colour and the icon of its node, not underlined;
  // a room the map has no name for goes by its number.
  const skipped = card.getByText('Room skipped: Room 18');
  await expect(skipped).toHaveCSS('text-decoration-line', 'none');
  await expectWarningInk(skipped);
  await expect(card.locator('.step.warning .node.warning svg.icon').first()).toBeVisible();
});

test('the toggle of the earlier steps keeps the focus', async ({ page }) => {
  const card = await openDemo(page);
  const toggle = card.locator('button.earlier');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('Hide earlier');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('Show earlier');
  await expect(toggle).toBeFocused();
});

test('a zone clean is headed by what it is', async ({ page }) => {
  const card = await openDemo(page, { state: 'zone' });
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Zone cleaning');
  // Without a start the summary names none.
  await expect(card.locator('.summary')).toHaveText('Cleaning, 14 m² in 18 min');
  // A single zone has no number.
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Area, in progress');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Area 2, in progress');
});

test('a robot that reports little gets no made-up numbers', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'sparse' });
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Cleaning');
  // The summary would only repeat the heading.
  await expect(card.locator('.summary')).toHaveCount(0);
  await expect(card.locator('.battery')).toHaveText('Battery –');
  await expect(card.getByText('No steps reported yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.summary')).toHaveText('Cleaning, started at 11:41');
});

test('the card follows the vacuum to the end of its clean', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page);
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Kitchen');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Docked');
  await expect(card.locator('.now-columns > .steps')).toHaveCount(0);
  await expect(card.locator('.last-clean > p')).toHaveText([
    '25 m² in 15 min',
    'Today, ended at 09:00',
  ]);
  await expect(card.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
});

// The steps of the last clean are those of another record when a newer clean
// arrives: the focus in them goes to Details, which stays.
test('the focus in the steps of the last clean goes to Details for a newer clean', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'new-clean' });
  const details = card.getByRole('button', { name: 'Details', exact: true });
  const ended = card.locator('.last-clean > p.secondary');
  await expect(ended).toHaveText('Today, ended at 09:00');
  const toggle = card.locator('.last-steps button.earlier');
  await toggle.focus();
  await expect(toggle).toBeFocused();
  // Not a click, which would take the focus from the card.
  await page.getByRole('button', { name: 'Next update' }).evaluate((next: HTMLElement) => next.click());
  await expect(ended).toHaveText('Today, ended at 10:00');
  await expect(details).toBeFocused();
});

test('without a map the steps share the card with the tiles', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'no-map' });
  await expect(card.locator('.step').first()).toBeVisible();
  await expect(card.locator('.map-frame')).toHaveCount(0);
  await expectStepsWithoutMap(card);
  await shot(card, testInfo, 'no-map');
});

test('a map picture that cannot be loaded gives its room back', async ({ page }) => {
  let failures = 0;
  page.on('console', (message) => {
    if (message.text().includes('the map picture could not be loaded')) {
      failures += 1;
    }
  });
  const card = await openDemo(page, { state: 'broken-map' });
  const frame = card.locator('.map-frame');
  // The failure first: before it there may be no frame, which counts as hidden.
  await expect.poll(() => failures).toBe(1);
  await expect(frame).toHaveCount(1);
  await expect(frame).toBeHidden();
  await expect(card.locator('img.map')).toHaveCount(0);
  await expectStepsWithoutMap(card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeVisible();
  // Notes whether the frame that comes with "Now" ever holds anything: a picture
  // that failed is not asked for again.
  await card.evaluate((host) => {
    const seen = window as { filled?: boolean };
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((change) => [...change.addedNodes])) {
        if (node instanceof Element) {
          const frames = [...node.querySelectorAll('.map-frame'), node.closest('.map-frame')];
          seen.filled ||= [...frames, node].some(
            (found) => found?.classList.contains('map-frame') && found.childElementCount > 0,
          );
        }
      }
    }).observe(host.shadowRoot!, { childList: true, subtree: true });
  });
  await card.getByRole('button', { name: 'Now', exact: true }).click();
  await expect(frame).toHaveCount(1);
  await expect(frame).toBeHidden();
  expect(await page.evaluate(() => (window as { filled?: boolean }).filled ?? false)).toBe(false);
  expect(failures).toBe(1);
  // A picture with a new address is asked for.
  await page.getByRole('button', { name: 'Next update' }).click();
  await loadedMap(card);
});

test('the keyboard reaches the tabs, and shows where it is', async ({ page }) => {
  const card = await openDemo(page);
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Kitchen');
  // From the last switch of the page into the card.
  await page.getByRole('button', { name: 'Next update' }).focus();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Now', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const history = card.getByRole('button', { name: 'History', exact: true });
  await expect(history).toBeFocused();
  await expect(history).toHaveCSS('outline-style', 'solid');
  await expect(history).toHaveCSS('outline-width', '2px');
  await expect(history).toHaveCSS('outline-color', 'rgb(0, 154, 199)');
  await page.keyboard.press('Enter');
  await expect(card.locator('.record').first()).toBeVisible();
});

test('a card without a vacuum asks for one', async ({ page }) => {
  const card = await openDemo(page, { state: 'no-entity' });
  await expect(card.getByRole('status')).toHaveText('Choose a vacuum in the card editor.');
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('data that is not available says so', async ({ page }) => {
  const card = await openDemo(page, { state: 'unavailable' });
  await expect(card.getByRole('alert')).toHaveText(
    'The data is not available right now. Try again later.',
  );
});

test('a request that failed names its code', async ({ page }) => {
  const card = await openDemo(page, { state: 'failed' });
  await expect(card.getByRole('alert')).toHaveText(
    'The data could not be loaded (unknown_error). Reload the page.',
  );
});

test('an integration that comes up is asked again by the card', async ({ page }) => {
  const card = await openDemo(page, { state: 'no-integration' });
  await expect(card.getByRole('alert')).toHaveText(
    'The data could not be loaded (unknown_command). The card waits for Home Assistant and ' +
      'asks again by itself.',
  );
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Docked');
  await expect(card.locator('.last-clean h3')).toHaveText('Last clean');
  await expect(card.getByRole('alert')).toHaveCount(0);
});
