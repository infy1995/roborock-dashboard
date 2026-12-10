// What the card shows of the vacuum now: a clean in progress and what follows
// it, the map, and what it says when there is nothing to show.
import type { Locator } from '@playwright/test';
import { expect, expectWarningInk, loadedMap, openDemo, setNarrow, shot, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** Scena says that there is no map, and Szczegoly takes the rest of its column. */
async function expectNoMap(card: Locator) {
  await expect(card.locator('.zone-scena > .no-map')).toHaveText('No map');
  await expect(card.locator('img.map')).toHaveCount(0);
  await expect(card.locator('.zone-szczegoly > .steps .step').first()).toBeVisible();
}

test('a clean in progress names the robot, the room and its numbers', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page);
  await expect(card.locator('.name')).toHaveText('Demo robot');
  const clean = card.locator('.this-clean');
  await expect(clean.locator('h3')).toHaveText('This clean, since 11:41');
  await expect(clean.locator('.this-clean-headline > span')).toHaveText(['Kitchen', '45 %']);
  await expect(clean.locator('.stat')).toHaveText(['Area14 m²', 'Time18 min']);
  await expect(card.getByRole('img', { name: 'Map: Downstairs' })).toBeVisible();
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Kitchen, in progress');
  // Every step of the running clean, without a button for the earlier ones.
  await expect(card.locator('.steps .section-note')).toHaveText('since 11:41, all steps');
  await expect(card.locator('button.earlier')).toHaveCount(0);
  // A problem is marked by its colour and the icon of its node, not underlined;
  // a room the map has no name for goes by its number.
  const skipped = card.getByText('Room skipped: Room 18');
  await expect(skipped).toHaveCSS('text-decoration-line', 'none');
  await expectWarningInk(skipped);
  await expect(card.locator('.step.warning .node.warning svg.icon').first()).toBeVisible();
});

test('the toggle of the earlier steps of the last clean keeps the focus on a phone', async ({ page }) => {
  const card = await openDemo(page, { state: 'long-clean' });
  await setNarrow(page, card);
  const toggle = card.locator('.last-steps button.earlier');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('Hide earlier');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('Show earlier');
  await expect(toggle).toBeFocused();
});

test('a zone clean is headed by what it is, and its areas follow', async ({ page }) => {
  const card = await openDemo(page, { state: 'zone' });
  await expect(card.locator('.this-clean-room')).toHaveText('Zone cleaning');
  // A single zone has no number.
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Area, in progress');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('[aria-current="step"] .step-label')).toHaveText('Area 2, in progress');
});

test('a robot that reports little gets no made-up numbers', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'sparse' });
  await expect(card.locator('.this-clean-room')).toHaveText('Cleaning');
  await expect(card.locator('.this-clean :is(.progress-bar, .stat)')).toHaveCount(0);
  await expect(card.locator('.battery')).toHaveText('Battery –');
  await expect(card.getByText('No steps reported yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.this-clean h3')).toHaveText('This clean, since 11:41');
});

test('the card follows the vacuum to the end of its clean', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page);
  await expect(card.locator('.this-clean-room')).toHaveText('Kitchen');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(card.locator('.steps')).toHaveCount(0);
  await expect(card.locator('.last-clean-headline > span')).toHaveText([
    'Today 08:45, 25 m² in 15 min',
    'Completed',
  ]);
  await expect(card.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
  await expectParts(card);
});

// What a unit test cannot hold: the rows of the parts sit as the Roborock app
// draws them (the share level with the middle of the name and the hours, one
// right edge for all), a due part is in the warning ink and its bar is empty.
async function expectParts(card: Locator) {
  const parts = card.locator('.parts .part');
  await expect(parts.locator('.part-name')).toHaveText([
    'Filter',
    'Main brush',
    'Side brush',
    'Sensors',
    'Dock brush',
    'Dock strainer',
  ]);
  await expect(parts.locator('.part-left')).toHaveText(['88%', '94%', 'Replace', '58%', '70%', '31%']);
  await expect(async () => {
    const level = await parts.evaluateAll((rows) =>
      rows.map((row) => {
        const text = row.querySelector('.part-text')!.getBoundingClientRect();
        const left = row.querySelector('.part-left')!.getBoundingClientRect();
        return [Math.round(left.top + left.height / 2 - (text.top + text.height / 2)), Math.round(left.right)];
      }),
    );
    expect(level.every(([middle]) => Math.abs(middle) <= 1)).toBe(true);
    expect(new Set(level.map(([, right]) => right)).size).toBe(1);
  }).toPass({ timeout: 5000 });
  await expectWarningInk(parts.locator('.replace'));
  await expect(parts.nth(2).locator('.part-bar')).toHaveAttribute('style', /--left: ?0;?$/);
  await expect(parts.nth(4).locator('.part-bar')).toHaveAttribute('style', /--left: ?0\.7;?$/);
}

// The steps of the last clean are those of another record when a newer clean
// arrives: the focus in them goes to Details, which stays. On a phone, where
// they are folded behind their toggle.
test('the focus in the steps of the last clean goes to Details for a newer clean', async ({ page }) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'new-clean' });
  await setNarrow(page, card);
  const details = card.getByRole('button', { name: 'Details', exact: true });
  const headline = card.locator('.last-clean-headline .headline');
  await expect(headline).toHaveText('Today 08:45, 25 m² in 15 min');
  const toggle = card.locator('.last-steps button.earlier');
  await toggle.focus();
  await expect(toggle).toBeFocused();
  // Not a click, which would take the focus from the card.
  await page.getByRole('button', { name: 'Next update' }).evaluate((next: HTMLElement) => next.click());
  await expect(headline).not.toHaveText('Today 08:45, 25 m² in 15 min');
  await expect(details).toBeFocused();
});

test('Scena says No map', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openDemo(page, { state: 'no-map', view: 'panel' });
  await expectNoMap(card);
  // The timeline takes the column the map would share.
  const notice = (await card.locator('.no-map').boundingBox())!;
  const timeline = (await card.locator('.zone-szczegoly > .steps').boundingBox())!;
  const zones = (await card.locator('.zones').boundingBox())!;
  expect(timeline.y - (notice.y + notice.height)).toBeCloseTo(16, 0);
  expect(timeline.y + timeline.height).toBeCloseTo(zones.y + zones.height, 0);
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
  await expectNoMap(card);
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
  await expect(card.locator('.this-clean-room')).toHaveText('Kitchen');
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
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(card.locator('.last-clean h3')).toHaveText('Last clean');
  await expect(card.getByRole('alert')).toHaveCount(0);
});
