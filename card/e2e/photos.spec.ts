// The obstacle photos on the zones: the filters in List, the grid by day in
// Stage and, in three columns, the photo beside it in Details; a photo opened
// in the viewer over the card, the delete, and coming back to the same place.
// The demo's pictures are drawings.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, openDemo, setWidth, shot, sticking, test } from './card';

// The demo dates its photos from now: with the date fixed, so are the days.
const NOON = new Date('2026-06-15T12:00:00Z');
/** Forty over the last six days and two older ones with a star. */
const ALL = 42;

/**
 * Opens the Photos tab. A card of the desktop window is made 1100 px wide (the
 * side column), where a tap opens the viewer over the card, unless `three`
 * keeps the three columns, where a tap shows the photo beside the grid.
 */
async function openPhotos(page: Page, params: Parameters<typeof openDemo>[1] = {}, three = false) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'photos', ...params });
  if (!three && (params.view ?? 'card') === 'card' && page.viewportSize()!.width > 1100) {
    await setWidth(page, 1100);
  }
  await card.getByRole('button', { name: params.lang === 'pl' ? 'Zdjęcia' : 'Photos' }).click();
  return card;
}

const tiles = (card: Locator) => card.locator('.photo-tile');
/** A text as it reads inside a regular expression: each special character escaped. */
const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
/** A filter by its name; its count follows in its accessible name ("Wire, 5"). */
const filter = (card: Locator, name: string) =>
  card.locator('.photo-filters').getByRole('button', {
    name: new RegExp(`^${literal(name)}, \\d+$`),
  });
const pageY = (page: Page) => page.evaluate(() => scrollY);
const viewer = (card: Locator) => card.locator('dialog.media-viewer');
/** The photo beside the grid, in three columns. */
const inline = (card: Locator) => card.locator('.zone-details .media-viewer.inline');
/** The value a custom property of the card gives a colour, as the browser computes it. */
const colourOf = (element: Locator, variable: string) =>
  element.evaluate((node, name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    node.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, variable);

/**
 * Longer than a click right after the viewer opened is taken for one of the
 * double click that opened it (`QUICK` of media-viewer.tsx), and ignored.
 */
const afterOpening = (page: Page) => page.waitForTimeout(600);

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

test('the photos are by day, newest first, with their filters', async ({ page }, testInfo) => {
  const card = await openPhotos(page);
  await expect(tiles(card)).toHaveCount(ALL);
  const days = card.locator('.photo-grid .day-label');
  await expect(days.nth(0)).toHaveText('Today');
  await expect(days.nth(1)).toHaveText('Yesterday');
  // The quiet label of History, on the zone: the secondary text colour.
  await expect(days.nth(0)).toHaveCSS('color', await colourOf(days.nth(0), '--secondary-text-color'));
  await expect(tiles(card).nth(0)).toHaveAccessibleName('Pet, 62%, 11:00');
  await expect(tiles(card).nth(1)).toHaveAccessibleName('Cords/wires, 75%, 07:30, favorite');
  // No accuracy reported.
  await expect(tiles(card).nth(3)).toHaveAccessibleName('Plastic bag, 00:30');
  // The star on its dark disc.
  await expect(card.locator('.photo-tile .photo-star')).toHaveCount(5);
  await expect(card.locator('.photo-star').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.55)');
  // Tiles side by side: 4:3 wider, square on a phone.
  const frame = (await tiles(card).nth(0).locator('.photo-frame').boundingBox())!;
  const proportions = testInfo.project.name === 'phone' ? 1 : 4 / 3;
  expect(Math.abs(frame.width / frame.height - proportions)).toBeLessThan(0.02);
  const second = (await tiles(card).nth(1).boundingBox())!;
  expect(second.y).toBe((await tiles(card).nth(0).boundingBox())!.y);
  await expect(tiles(card).nth(0).locator('img')).toHaveAttribute('loading', 'lazy');
  await expect.poll(() => loaded(tiles(card).nth(0).locator('img'))).toBe(true);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'photos-grid');

  // All and Favorites, then the kinds of the demo by name, Other last.
  expect(await card.locator('.photo-filters button').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).toEqual([
    `All, ${ALL}`,
    'Favorites, 5',
    'Cords/wires, 4',
    'Fabric, 3',
    'Footwear, 7',
    'Pet, 9',
    'Plastic bag, 4',
    'Power strip, 3',
    'Scale, 3',
    'Wire, 3',
    'Other, 6',
  ]);
  await expect(filter(card, 'All')).toHaveAttribute('aria-pressed', 'true');
  await filter(card, 'Footwear').click();
  await expect(filter(card, 'Footwear')).toHaveAttribute('aria-pressed', 'true');
  await expect(filter(card, 'All')).toHaveAttribute('aria-pressed', 'false');
  // A kind's filter holds as many tiles as it counts.
  await expect(tiles(card)).toHaveCount(7);
  await filter(card, 'Other').click();
  await expect(tiles(card)).toHaveCount(6);
  await filter(card, 'Favorites').click();
  await expect(tiles(card)).toHaveCount(5);
  await expect(card.locator('.photo-tile:not(:has(.photo-star))')).toHaveCount(0);
  await filter(card, 'All').click();
  await expect(tiles(card)).toHaveCount(ALL);
});

test('a photo opens over the grid, steps, and closing it focuses the tile of the photo shown last in the same place', { tag: '@desktop' }, async ({
  page,
}, testInfo) => {
  const card = await openPhotos(page);
  // One column of the page, which scrolls; the window is wide, so the viewer is
  // the box in the middle, not the full screen.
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

  const dialog = viewer(card);
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText(name.split(',')[0]);
  await expect(dialog.locator('.viewer-line')).toHaveText('Friday 12 June, 13:00, accuracy 63%');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  const shown = (await dialog.boundingBox())!;
  expect(shown.width).toBeLessThan(1440 - 40);
  // The grid is not hidden under it.
  await expect(card.locator('.photo-grid')).toBeVisible();
  const picture = dialog.locator('.viewer-picture img');
  await expect.poll(() => loaded(picture)).toBe(true);
  // Its picture is 8:3, not the 16:9 of its frame, and shown whole.
  const natural = await picture.evaluate(
    (element: HTMLImageElement) => element.naturalWidth / element.naturalHeight,
  );
  expect(natural).toBeCloseTo(8 / 3);
  expect(await whole(picture)).toBe(true);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'photo-viewer');

  // A step, then Close: the browser gives the focus back to the tile that
  // opened it, and the card moves it to the tile of the photo shown last.
  await afterOpening(page);
  await dialog.getByRole('button', { name: 'Next photo', exact: true }).click();
  await expect(dialog.locator('.viewer-position')).toHaveText(`22 of ${ALL}`);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(tiles(card).nth(21)).toBeFocused();
  expect(Math.abs((await pageY(page)) - before)).toBeLessThanOrEqual(1);
  // The grid stayed under the photo: its pictures are the same elements.
  expect(await image!.evaluate((element) => element.isConnected)).toBe(true);
});

for (const lang of ['en', 'pl'] as const) {
  test(`in a card narrower than a tile the tiles and the filters fit it, ${lang}`, async ({ page }) => {
    const card = await openPhotos(page, { lang });
    // Less than the 9.5rem (152 px) of a tile is left inside the card.
    await setWidth(page, 160);
    await drawn(page);
    const list = card.locator('.photo-grid ul').first();
    const room = (await list.boundingBox())!;
    expect(room.width).toBeLessThan(152);
    const tile = (await tiles(card).nth(0).boundingBox())!;
    expect(tile.x).toBeGreaterThanOrEqual(room.x - 0.5);
    expect(tile.x + tile.width).toBeLessThanOrEqual(room.x + room.width + 0.5);
    // Every filter stays inside the content of the section "Show", its name and
    // its count shown whole, no word of the name broken over two lines.
    const misfits = await card.locator('.photo-filters').evaluate((section) => {
      const style = getComputedStyle(section);
      const box = section.getBoundingClientRect();
      const left = box.left + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.paddingRight);
      return [...section.querySelectorAll<HTMLElement>('.photo-filter')].flatMap((chip) => {
        const name = chip.querySelector<HTMLElement>('.photo-filter-name')!;
        const count = chip.querySelector<HTMLElement>('.photo-filter-count')!;
        const outer = chip.getBoundingClientRect();
        const inner = [name, count].map((part) => part.getBoundingClientRect());
        const texts = [...name.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
        const whole = texts.every((text) =>
          [...text.textContent!.matchAll(/[^\s/]+/g)].every((word) => {
            const range = document.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return range.getClientRects().length === 1;
          }),
        );
        const fits =
          outer.left >= left - 0.5 &&
          outer.right <= right + 0.5 &&
          inner.every((part) => part.left >= outer.left - 0.5 && part.right <= outer.right + 0.5) &&
          name.scrollWidth <= name.clientWidth + 0.5 &&
          count.scrollWidth <= count.clientWidth + 0.5 &&
          whole;
        return fits ? [] : [chip.getAttribute('aria-label')];
      });
    });
    expect(misfits).toEqual([]);
  });
}

test('in a panel of the side column the grid is the region "Photos" and keeps its scroll under the viewer', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openPhotos(page, { view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
  // The photos scroll in Stage, which has the whole right column.
  const stage = card.getByRole('region', { name: 'Photos', exact: true });
  await expect(stage).toHaveClass('zone-stage');
  const opened = tiles(card).nth(34);
  await opened.scrollIntoViewIfNeeded();
  const before = await stage.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  const image = await opened.locator('img').elementHandle();
  await opened.click();
  await expect(viewer(card).getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  expect(await stage.evaluate((element) => element.scrollTop)).toBe(before);
  expect(await sticking(card)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(opened).toBeFocused();
  expect(
    Math.abs((await stage.evaluate((element) => element.scrollTop)) - before),
  ).toBeLessThanOrEqual(1);
  expect(await image!.evaluate((element) => element.isConnected)).toBe(true);
});

test('a delete asks first, then the viewer shows the next photo', async ({ page }) => {
  const card = await openPhotos(page);
  await tiles(card).nth(2).click();
  await afterOpening(page);
  const dialog = viewer(card);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  const question = dialog.locator('.viewer-question');
  await expect(question.locator('p')).toHaveText('Delete this photo?');
  await expect(dialog.getByRole('group', { name: 'Delete this photo?' })).toBeVisible();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await question.getByRole('button', { name: 'Delete' }).click();
  // The next photo, in its place among those that are left, the focus on Close.
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Plastic bag');
  await expect(dialog.locator('.viewer-position')).toHaveText(`3 of ${ALL - 1}`);
  // Close, or Back where the viewer fills the screen.
  await expect(dialog.locator('.viewer-head .icon-button:visible')).toBeFocused();
  await expect(tiles(card)).toHaveCount(ALL - 1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(tiles(card).nth(2)).toHaveAccessibleName('Plastic bag, 00:30');
  await expect(tiles(card).nth(2)).toBeFocused();
});

test('a refusal that comes after the viewer closed is shown over the photos', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(0).click();
  // Both clicks at once, before the answer comes.
  await viewer(card).evaluate((dialog) => {
    dialog.querySelector<HTMLButtonElement>('.viewer-actions button')!.click();
    dialog.querySelector<HTMLButtonElement>('.viewer-close')!.click();
  });
  await expect(viewer(card)).toBeHidden();
  const notice = card.locator('.photo-notices').getByRole('alert');
  // It names the photo it is about.
  await expect(notice).toHaveText(
    /^The change to the photo “.+, \d\d:\d\d” could not be saved \(unavailable\)\.$/,
  );
  // With a gap to the first day.
  const below = (await notice.boundingBox())!;
  const heading = (await card.locator('.photo-grid .day-label').first().boundingBox())!;
  expect(heading.y - (below.y + below.height)).toBeGreaterThanOrEqual(12);
  await filter(card, 'Favorites').click();
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('the focus moves on when a photo closed while its delete was on its way is deleted', async ({ page }) => {
  const card = await openPhotos(page);
  await tiles(card).nth(2).click();
  await afterOpening(page);
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  // Both clicks at once, before the answer comes.
  await viewer(card).evaluate((dialog) => {
    dialog.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click();
    dialog.querySelector<HTMLButtonElement>('.viewer-close')!.click();
  });
  await expect(tiles(card)).toHaveCount(ALL - 1);
  await expect(tiles(card).nth(2)).toHaveAccessibleName('Plastic bag, 00:30');
  await expect(tiles(card).nth(2)).toBeFocused();
});

test('closing while a delete is on its way returns to the photo’s own tile', async ({ page }) => {
  const card = await openPhotos(page, { state: 'photos-refused' });
  await tiles(card).nth(2).click();
  await afterOpening(page);
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  // Both clicks at once, before the answer comes.
  await viewer(card).evaluate((dialog) => {
    dialog.querySelector<HTMLButtonElement>('.viewer-question .danger')!.click();
    dialog.querySelector<HTMLButtonElement>('.viewer-close')!.click();
  });
  await expect(tiles(card).nth(2)).toBeFocused();
  await expect(card.locator('.photo-notices').getByRole('alert')).toContainText(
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
  await expect(viewer(card).locator('.viewer-picture .photo-missing')).toHaveText(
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
    await afterOpening(page);
    await card.getByRole('button', { name: 'Delete', exact: true }).click();
    await card.locator('.viewer-question').getByRole('button', { name: 'Delete' }).click();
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
  await expect(card.locator('.day-label').nth(0)).toHaveText('Dzisiaj');
  await expect(tiles(card).nth(0)).toHaveAccessibleName('Zwierzę, 62%, 11:00');
  // The pressed one: a tinted row in the strong primary ink, as the shown clean
  // of History; the others in the text colour on the section.
  const pressed = filter(card, 'Wszystkie');
  await expect(pressed).toHaveCSS('color', await colourOf(pressed, '--rr-primary-ink-strong'));
  await expect(pressed.locator('.photo-filter-count')).toHaveCSS('color', await colourOf(pressed, '--rr-primary-ink-strong'));
  await expect(pressed).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(filter(card, 'Zwierzę')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect(filter(card, 'Zwierzę')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => loaded(tiles(card).nth(0).locator('img'))).toBe(true);
  await shot(card, testInfo, 'photos-pl-dark');
  await expect(tiles(card).nth(1)).toHaveAccessibleName('Przewody/kable, 75%, 07:30, ulubione');
  await expect(filter(card, 'Ulubione')).toBeVisible();
  await tiles(card).nth(1).click();
  await expect(
    card.getByRole('button', { name: 'Usuń z ulubionych', exact: true }),
  ).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await expect(viewer(card).locator('.viewer-line')).toHaveText('Dzisiaj, 07:30, pewność 75%');
  await expect.poll(() => loaded(viewer(card).locator('.viewer-picture img'))).toBe(true);
  await shot(card, testInfo, 'photo-viewer-pl-dark');
});

test('on full a tile shows its photo beside the grid, Open full view opens it over the window, and narrowing closes it and focuses its tile', { tag: '@desktop' }, async ({ page }) => {
  const card = await openPhotos(page, { view: 'panel' }, true);
  await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
  // The newest photo by itself.
  await expect(inline(card).getByRole('heading', { level: 2 })).toHaveText('Pet');
  const tile = tiles(card).nth(3);
  await tile.click();
  await expect(inline(card).getByRole('heading', { level: 2 })).toHaveText('Plastic bag');
  await expect(tile).toHaveAttribute('aria-current', 'true');
  await expect(tile).toBeFocused();
  await expect(viewer(card)).toBeHidden();
  // The picture fills the width of Details, in 4:3, with its button in a corner.
  const frame = (await inline(card).locator('.viewer-picture').boundingBox())!;
  expect(frame.width).toBe(340);
  expect(Math.abs(frame.width / frame.height - 4 / 3)).toBeLessThan(0.02);
  const large = inline(card).getByRole('button', { name: 'Open full view' });
  const corner = (await large.boundingBox())!;
  expect(frame.x + frame.width - (corner.x + corner.width)).toBeCloseTo(8, 0);
  expect(frame.y + frame.height - (corner.y + corner.height)).toBeCloseTo(8, 0);
  await large.click();
  await expect(viewer(card).getByRole('heading', { level: 2 })).toHaveText('Plastic bag');
  await page.keyboard.press('Escape');
  await expect(viewer(card)).toBeHidden();
  await expect(large).toBeFocused();
  // Narrower than three columns: the photo beside the grid goes, and the
  // focus that was in it goes to its tile.
  await inline(card).getByRole('button', { name: 'Delete', exact: true }).focus();
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(card.locator('.shell')).toHaveClass('shell wide fixed');
  await expect(inline(card)).toHaveCount(0);
  await expect(tile).toBeFocused();
});

test('in a card the grid scrolls on its own beside its photo only in three columns', { tag: '@desktop' }, async ({ page }) => {
  const card = await openPhotos(page, {}, true);
  await expect(card.locator('.shell')).toHaveClass('shell wide full');
  // Capped as History's list, at the window less 14rem, and a named region.
  const stage = card.getByRole('region', { name: 'Photos', exact: true });
  await expect(stage).toHaveClass('zone-stage');
  expect((await stage.boundingBox())!.height).toBeCloseTo(900 - 14 * 16, 0);
  await stage.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await drawn(page);
  // The photo beside it stays in view.
  await expect(inline(card).locator('.viewer-picture')).toBeInViewport({ ratio: 1 });
  expect(await pageY(page)).toBe(0);
  // The side column: the grid as tall as its tiles, the page scrolls.
  await setWidth(page, 1200);
  await expect(card.locator('.shell')).toHaveClass('shell wide');
  await drawn(page);
  await expect(card.getByRole('region', { name: 'Photos', exact: true })).toHaveCount(0);
  const grid = card.locator('.zone-stage');
  expect(await grid.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(true);
});

test('in a card of three columns the keyboard focus of a tile is drawn inside it, on the ringed one inside its ring', { tag: '@desktop' }, async ({ page }) => {
  const card = await openPhotos(page, {}, true);
  await expect(card.locator('.shell')).toHaveClass('shell wide full');
  const stage = card.getByRole('region', { name: 'Photos', exact: true });
  // The first tile stands at the left edge of the grid that scrolls, ringed.
  const ringed = tiles(card).first();
  await expect(ringed).toHaveAttribute('aria-current', 'true');
  const plain = tiles(card).nth(4);
  /** How far the focus outline lies inside the tile (from its edge to the outline's outer edge). */
  const inside = (tile: Locator) =>
    tile.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        visible: element.matches(':focus-visible') && style.outlineStyle !== 'none',
        inset: -(parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth)),
      };
    });
  // The keyboard's focus: Tab, then on the tiles.
  await page.keyboard.press('Tab');
  for (const tile of [plain, ringed]) {
    await tile.focus();
    const { visible, inset } = await inside(tile);
    expect(visible).toBe(true);
    // Not cut off by the edge of the grid that scrolls.
    expect(inset).toBeGreaterThanOrEqual(0);
    const box = (await tile.boundingBox())!;
    const edge = (await stage.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(edge.x - 0.5);
  }
  // On the ringed tile it is inside the 3px ring, with the photo between them,
  // and the tile looks other than without the focus.
  expect((await inside(ringed)).inset).toBeGreaterThanOrEqual(5);
  await expect.poll(() => loaded(ringed.locator('img'))).toBe(true);
  await drawn(page);
  const focused = await ringed.screenshot();
  await ringed.evaluate((element) => (element as HTMLElement).blur());
  expect(focused.equals(await ringed.screenshot())).toBe(false);
});

test('on a dark card the keyboard focus of a tile is white, apart from the ring', { tag: '@desktop' }, async ({ page }) => {
  const card = await openPhotos(page, { theme: 'dark' }, true);
  const ringed = tiles(card).first();
  await expect(ringed).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Tab');
  for (const tile of [ringed, tiles(card).nth(4)]) {
    await tile.focus();
    await expect(tile).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
  }
});

test('on a phone the tiles are square, three in a row, and the filters wrap without scrolling', { tag: '@phone' }, async ({ page }) => {
  const card = await openPhotos(page);
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  await expect(tiles(card)).toHaveCount(ALL);
  const row = await tiles(card).evaluateAll((all) =>
    all.slice(0, 4).map((tile) => {
      const { x, y, width, height } = tile.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  expect(Math.abs(row[0].width - row[0].height)).toBeLessThanOrEqual(1);
  expect([row[1].y, row[2].y]).toEqual([row[0].y, row[0].y]);
  expect(row[3].y).toBeGreaterThan(row[0].y);
  // The chips wrap onto lines of their own, inside the card, and nothing scrolls.
  const filters = card.locator('.photo-filters');
  const box = (await filters.boundingBox())!;
  for (const chip of await filters.locator('button').all()) {
    const one = (await chip.boundingBox())!;
    expect(one.height).toBeGreaterThanOrEqual(40);
    expect(one.x + one.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  }
  expect(await filters.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  const lines = new Set(
    await filters.locator('.photo-filter-list').last().locator('button').evaluateAll((all) =>
      all.map((chip) => Math.round(chip.getBoundingClientRect().top)),
    ),
  );
  expect(lines.size).toBeGreaterThan(1);
});
