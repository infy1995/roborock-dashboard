// The obstacle photos: the grid by day with its filters, a photo opened in its
// place, the star and the delete, and coming back to the same place. The demo's
// pictures are drawings.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, openDemo, setWidth, shot, sticking, test } from './card';

// The demo dates its photos from now: with the date fixed, so are the days.
const NOON = new Date('2026-06-15T12:00:00Z');
/** Forty over the last six days and two older ones with a star. */
const ALL = 42;

async function openPhotos(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'photos', ...params });
  await card.getByRole('button', { name: params.lang === 'pl' ? 'Zdjęcia' : 'Photos' }).click();
  return card;
}

const tiles = (card: Locator) => card.locator('.photo-tile');
const filter = (card: Locator, name: string) =>
  card.locator('.photo-filters').getByRole('button', { name, exact: true });
const pageY = (page: Page) => page.evaluate(() => scrollY);

/** Whether the picture of an element has loaded and is drawn. */
const loaded = (image: Locator) =>
  image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0);

/**
 * Whether the whole of a loaded picture is drawn: its box lies inside its
 * frame, which cuts off what is outside, and the picture is fitted into the box
 * or the box has its proportions.
 */
const whole = (image: Locator) =>
  image.evaluate((element: HTMLImageElement) => {
    const fit = getComputedStyle(element).objectFit;
    const box = element.getBoundingClientRect();
    const frame = element.closest('.photo-frame')!.getBoundingClientRect();
    const inside =
      box.left >= frame.left - 0.5 &&
      box.top >= frame.top - 0.5 &&
      box.right <= frame.right + 0.5 &&
      box.bottom <= frame.bottom + 0.5;
    const same =
      Math.abs(box.width / box.height - element.naturalWidth / element.naturalHeight) < 0.01;
    return inside && (fit === 'contain' || fit === 'scale-down' || same);
  });

test('the photos are by day, newest first, with filters', async ({ page }, testInfo) => {
  const card = await openPhotos(page);
  await expect(tiles(card)).toHaveCount(ALL);
  await expect(card.locator('.photo-day h3').nth(0)).toHaveText('Today');
  await expect(card.locator('.photo-day h3').nth(1)).toHaveText('Yesterday');
  await expect(tiles(card).nth(0)).toHaveAccessibleName('Pet, 62%, 11:00');
  await expect(tiles(card).nth(1)).toHaveAccessibleName('Cords/wires, 75%, 07:30, favorite');
  // No accuracy reported.
  await expect(tiles(card).nth(3)).toHaveAccessibleName('Plastic bag, 00:30');
  await expect(card.locator('.photo-tile .photo-star')).toHaveCount(5);
  // Tiles of 4:3, side by side.
  const frame = (await tiles(card).nth(0).locator('.photo-frame').boundingBox())!;
  expect(Math.abs(frame.width / frame.height - 4 / 3)).toBeLessThan(0.02);
  const second = (await tiles(card).nth(1).boundingBox())!;
  expect(second.y).toBe((await tiles(card).nth(0).boundingBox())!.y);
  await expect(tiles(card).nth(0).locator('img')).toHaveAttribute('loading', 'lazy');
  await expect.poll(() => loaded(tiles(card).nth(0).locator('img'))).toBe(true);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'photos-grid');

  await expect(filter(card, 'All')).toHaveAttribute('aria-pressed', 'true');
  await filter(card, 'Pets').click();
  await expect(filter(card, 'Pets')).toHaveAttribute('aria-pressed', 'true');
  await expect(filter(card, 'All')).toHaveAttribute('aria-pressed', 'false');
  await expect(tiles(card)).toHaveCount(9);
  await filter(card, 'Obstacles').click();
  await expect(tiles(card)).toHaveCount(ALL - 9);
  await filter(card, 'Favorites').click();
  await expect(tiles(card)).toHaveCount(5);
  await expect(card.locator('.photo-tile:not(:has(.photo-star))')).toHaveCount(0);
  await filter(card, 'All').click();
  await expect(tiles(card)).toHaveCount(ALL);
});

test('a photo opens in the place of the grid, and Back returns to the same place', async ({
  page,
}, testInfo) => {
  const card = await openPhotos(page);
  // One column of the page, which scrolls.
  await setWidth(page, 500);
  await drawn(page);
  const opened = tiles(card).nth(20);
  await opened.scrollIntoViewIfNeeded();
  await expect.poll(() => loaded(opened.locator('img'))).toBe(true);
  const before = await pageY(page);
  expect(before).toBeGreaterThan(0);
  const name = (await opened.getAttribute('aria-label'))!;
  const image = await opened.locator('img').elementHandle();
  await opened.click();

  const viewer = card.locator('.photo-viewer');
  await expect(viewer.getByRole('heading', { level: 2 })).toHaveText(name.split(',')[0]);
  await expect(viewer.locator('.photo-facts .secondary')).toHaveText([
    'Friday 12 June, 13:00',
    'Accuracy 63%',
  ]);
  await expect(card.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
  await expect(card.locator('.photo-grid')).toBeHidden();
  await expect.poll(() => loaded(viewer.locator('img'))).toBe(true);
  // Its picture is 8:3, not the 4:3 of its frame, and shown whole.
  const natural = await viewer
    .locator('img')
    .evaluate((element: HTMLImageElement) => element.naturalWidth / element.naturalHeight);
  expect(natural).toBeCloseTo(8 / 3);
  expect(await whole(viewer.locator('img'))).toBe(true);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'photo-viewer');

  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(viewer).toHaveCount(0);
  await expect(opened).toBeFocused();
  expect(Math.abs((await pageY(page)) - before)).toBeLessThanOrEqual(1);
  // The grid stayed under the photo: its pictures are the same elements.
  expect(await image!.evaluate((element) => element.isConnected)).toBe(true);
});

test('in a card narrower than a tile the tiles fit it', async ({ page }) => {
  const card = await openPhotos(page);
  // Less than the 9.5rem (152 px) of a tile is left inside the card.
  await setWidth(page, 160);
  await drawn(page);
  const list = card.locator('.photo-day ul').first();
  const room = (await list.boundingBox())!;
  expect(room.width).toBeLessThan(152);
  const tile = (await tiles(card).nth(0).boundingBox())!;
  expect(tile.x).toBeGreaterThanOrEqual(room.x - 0.5);
  expect(tile.x + tile.width).toBeLessThanOrEqual(room.x + room.width + 0.5);
});

test('in the panel view the list keeps its place too @desktop', async ({ page }) => {
  const card = await openPhotos(page, { view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
  // The photos scroll in their own region, under the tabs.
  const panel = card.getByRole('region', { name: 'Photos', exact: true });
  await expect(panel).toHaveClass('photos-panel');
  const opened = tiles(card).nth(34);
  await opened.scrollIntoViewIfNeeded();
  const before = await panel.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  const image = await opened.locator('img').elementHandle();
  await opened.click();
  await expect(card.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
  expect(await sticking(card)).toEqual([]);
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(opened).toBeFocused();
  expect(
    Math.abs((await panel.evaluate((element) => element.scrollTop)) - before),
  ).toBeLessThanOrEqual(1);
  expect(await image!.evaluate((element) => element.isConnected)).toBe(true);
});

test('a star is added, and removing an old one asks first', async ({ page }, testInfo) => {
  const card = await openPhotos(page);
  await tiles(card).nth(0).click();
  await card.getByRole('button', { name: 'Add to favorites', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Remove from favorites', exact: true })).toBeFocused();
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(tiles(card).nth(0).locator('.photo-star')).toHaveCount(1);

  // Twelve days old, beyond the keeping time of a week.
  await tiles(card).last().click();
  await expect(card.locator('.photo-facts .secondary').first()).toHaveText(
    'Wednesday 3 June, 10:30',
  );
  await card.getByRole('button', { name: 'Remove from favorites', exact: true }).click();
  const question = card.locator('.photo-question');
  const text = 'Outside favorites, this photo will be deleted. Remove it from favorites?';
  await expect(question.locator('p')).toHaveText(text);
  // Named by its text, which a screen reader says as the focus enters it.
  await expect(card.getByRole('group', { name: text })).toBeVisible();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'photo-unstar-question');
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Remove from favorites', exact: true })).toBeFocused();
  await card.getByRole('button', { name: 'Remove from favorites', exact: true }).click();
  await question.getByRole('button', { name: 'Remove from favorites' }).click();
  await expect(card.getByRole('button', { name: 'Add to favorites', exact: true })).toBeVisible();
});

test('a delete asks first, and the focus goes to the next photo', async ({ page }) => {
  const card = await openPhotos(page);
  await tiles(card).nth(2).click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  const question = card.locator('.photo-question');
  await expect(question.locator('p')).toHaveText('Delete this photo?');
  await expect(card.getByRole('group', { name: 'Delete this photo?' })).toBeVisible();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(card.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(card.locator('.photo-viewer')).toHaveCount(0);
  await expect(tiles(card)).toHaveCount(ALL - 1);
  await expect(tiles(card).nth(2)).toHaveAccessibleName('Plastic bag, 00:30');
  await expect(tiles(card).nth(2)).toBeFocused();
});

test('a change that cannot be saved says so and changes nothing', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(0).click();
  await card.getByRole('button', { name: 'Add to favorites', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('The change could not be saved (unavailable).');
  await expect(card.getByRole('button', { name: 'Add to favorites', exact: true })).toBeVisible();
  // Back takes the notice with the photo.
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a refusal that comes after Back is shown over the photos', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(0).click();
  // Both clicks at once, before the answer comes.
  await card.locator('.photo-viewer').evaluate((viewer) => {
    viewer.querySelector<HTMLButtonElement>('.photo-actions button')!.click();
    viewer.querySelector<HTMLButtonElement>('.back')!.click();
  });
  await expect(card.locator('.photo-viewer')).toHaveCount(0);
  const notice = card.locator('.photo-grid').getByRole('alert');
  // It names the photo it is about.
  await expect(notice).toHaveText(
    /^The change to the photo “.+, \d\d:\d\d” could not be saved \(unavailable\)\.$/,
  );
  // With a gap to the first day.
  const below = (await notice.boundingBox())!;
  const heading = (await card.locator('.photo-day h3').first().boundingBox())!;
  expect(heading.y - (below.y + below.height)).toBeGreaterThanOrEqual(12);
  await card.locator('.photo-filters button').nth(1).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a change on its way and its refusal outlast another tab', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(0).click();
  // The star, and another tab at once, before the answer comes.
  await card.locator('.photo-viewer').evaluate((viewer) => {
    viewer.querySelector<HTMLButtonElement>('.photo-actions button')!.click();
    viewer.closest('.shell')!.querySelector<HTMLButtonElement>('nav button')!.click();
  });
  await expect(card.locator('.photo-viewer')).toHaveCount(0);
  await card.getByRole('button', { name: 'Photos' }).click();
  await expect(card.locator('.photo-grid').getByRole('alert')).toContainText(
    'could not be saved (unavailable)',
  );
});

test('the focus moves on when a photo left with Back is deleted', async ({ page }) => {
  const card = await openPhotos(page);
  await tiles(card).nth(2).click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  // Both clicks at once, before the answer comes.
  await card.locator('.photo-viewer').evaluate((viewer) => {
    viewer.querySelector<HTMLButtonElement>('.photo-question .danger')!.click();
    viewer.querySelector<HTMLButtonElement>('.back')!.click();
  });
  await expect(tiles(card)).toHaveCount(ALL - 1);
  await expect(tiles(card).nth(2)).toHaveAccessibleName('Plastic bag, 00:30');
  await expect(tiles(card).nth(2)).toBeFocused();
});

test('Back while a delete is on its way returns to the photo’s own tile', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(2).click();
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  // Both clicks at once, before the answer comes.
  await card.locator('.photo-viewer').evaluate((viewer) => {
    viewer.querySelector<HTMLButtonElement>('.photo-question .danger')!.click();
    viewer.querySelector<HTMLButtonElement>('.back')!.click();
  });
  await expect(tiles(card).nth(2)).toBeFocused();
  await expect(card.locator('.photo-grid').getByRole('alert')).toContainText(
    'could not be saved (unavailable)',
  );
  await expect(tiles(card).nth(2)).toBeFocused();
});

test('a picture that does not load says so', async ({ page }, testInfo) => {
  const card = await openPhotos(page, { state: 'photos-broken' });
  await expect(tiles(card).nth(0).locator('.photo-missing')).toHaveText(
    'The picture could not be loaded',
  );
  await expect(tiles(card).nth(0)).toHaveAccessibleName(/, picture not loaded$/);
  await expect(tiles(card).nth(3)).not.toHaveAccessibleName(/not loaded/);
  await shot(card, testInfo, 'photos-not-loaded');
  await tiles(card).nth(0).click();
  await expect(card.locator('.photo-viewer .photo-missing')).toHaveText(
    'The picture could not be loaded',
  );
});

// Each with one photo left, where no more can come: the open tab stays and says
// why, and is gone once another tab is chosen.
for (const [state, text] of [
  ['photos-unsupported', 'No photos are saved. This vacuum does not send obstacle photos.'],
  [
    'photos-off',
    'Saving is off. Turn on “Save obstacle photos” in the options of the Roborock ' +
      'Dashboard integration.',
  ],
  ['photos-app-off', 'No photos are saved. Obstacle photos are off in the Roborock app.'],
] as const) {
  test(`the tab says why there are no more photos, then goes: ${state}`, async ({ page }) => {
    const card = await openPhotos(page, { state });
    await tiles(card).nth(0).click();
    await card.getByRole('button', { name: 'Delete', exact: true }).click();
    await card.locator('.photo-question').getByRole('button', { name: 'Delete' }).click();
    await expect(card.getByRole('status')).toHaveText(text);
    await expect(card.getByRole('button', { name: 'Photos' })).toBeVisible();
    await card.getByRole('button', { name: 'Now' }).click();
    await expect(card.getByRole('button', { name: 'Photos' })).toHaveCount(0);
  });
}

test('pictures whose links expired come back with new links', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-expired' });
  for (const index of [0, 1, 2]) {
    await expect.poll(() => loaded(tiles(card).nth(index).locator('img'))).toBe(true);
  }
  await expect(tiles(card).locator('img').first()).toHaveAttribute('src', /#2$/);
});

test('the photos say why there are none', async ({ page }) => {
  // Everything on: they are to come.
  const none = await openPhotos(page, { state: 'photos-none' });
  await expect(none.getByRole('status')).toHaveText(
    'No photos yet. They appear after a clean in which the vacuum saw an obstacle.',
  );
  await expect(filter(none, 'All')).toBeVisible();
  const card = await openPhotos(page, { state: 'photos-unreadable' });
  await expect(card.getByRole('alert')).toHaveText(
    'The photos cannot be read. See the log of Home Assistant.',
  );
  await expect(card.locator('.photo-filters')).toHaveCount(0);
});

test('the photos in Polish and the dark theme', async ({ page }, testInfo) => {
  const card = await openPhotos(page, { lang: 'pl', theme: 'dark' });
  await expect(card.locator('.photo-day h3').nth(0)).toHaveText('Dzisiaj');
  await expect(tiles(card).nth(0)).toHaveAccessibleName('Zwierzę, 62%, 11:00');
  // The pressed one: the text colour on a tint, with the theme's blue as its border.
  await expect(filter(card, 'Wszystkie')).toHaveCSS('border-top-color', 'rgb(0, 154, 199)');
  await expect(filter(card, 'Wszystkie')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect(filter(card, 'Zwierzęta')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect.poll(() => loaded(tiles(card).nth(0).locator('img'))).toBe(true);
  await shot(card, testInfo, 'photos-pl-dark');
  await expect(tiles(card).nth(1)).toHaveAccessibleName('Przewody/kable, 75%, 07:30, ulubione');
  await expect(filter(card, 'Ulubione')).toBeVisible();
  await tiles(card).nth(1).click();
  await expect(
    card.getByRole('button', { name: 'Usuń z ulubionych', exact: true }),
  ).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await expect(card.locator('.photo-facts .secondary')).toHaveText([
    'Dzisiaj, 07:30',
    'Pewność 75%',
  ]);
  await expect.poll(() => loaded(card.locator('.photo-viewer img'))).toBe(true);
  await shot(card, testInfo, 'photo-viewer-pl-dark');
});
