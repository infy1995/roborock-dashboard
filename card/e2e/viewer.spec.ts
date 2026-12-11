// The photo viewer, the one overlay of a photo for the pins of a map and the
// Photos tab: what only a browser shows of it (a swipe, the strip in its box,
// the dialog that scrolls as one) and its pictures. The demo's photos are
// drawings.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, openDemo, test } from './card';

// The demo dates its photos from now: with the date fixed, so are the days.
const NOON = new Date('2026-06-15T12:00:00Z');

async function openPhotos(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { state: 'photos', ...params });
  await card.getByRole('button', { name: 'Photos', exact: true }).click();
  return card;
}

const tiles = (card: Locator) => card.locator('.photo-tile');
const viewer = (card: Locator) => card.locator('dialog.media-viewer');

/**
 * Opens the viewer from a tile and waits for its picture. A click on a button
 * right after it opened is taken for one of the double click that opened it
 * (`QUICK` of media-viewer.tsx) and ignored: its buttons are used from the
 * keyboard here.
 */
async function open(card: Locator, index: number) {
  await tiles(card).nth(index).click();
  // In three columns a tap shows the photo beside the grid; "Open full view"
  // opens it over the window.
  if ((await card.locator('.shell.full').count()) > 0) {
    await card.locator('.zone-details').getByRole('button', { name: 'Open full view' }).click();
  }
  const dialog = viewer(card);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.viewer-picture img')).toHaveJSProperty('complete', true);
  return dialog;
}

/** The elements of the dialog that scroll on their own (it, or one inside it). */
const scrolling = (dialog: Locator) =>
  dialog.evaluate((element) =>
    [element, ...element.querySelectorAll('*')]
      .filter((one) => {
        const { overflowX, overflowY } = getComputedStyle(one);
        const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
        return (
          (scrolls(overflowY) && one.scrollHeight > one.clientHeight + 1) ||
          (scrolls(overflowX) && one.scrollWidth > one.clientWidth + 1)
        );
      })
      .map((one) => one.tagName.toLowerCase() + (one.className ? `.${one.className}` : '')),
  );

test('a swipe steps on a phone, a vertical drag does not', { tag: '@phone' }, async ({ page }) => {
  const card = await openPhotos(page);
  const dialog = await open(card, 0);
  await expect(dialog.locator('.viewer-position')).toHaveText('1 of 42');
  const session = await page.context().newCDPSession(page);
  const drag = async (from: [number, number], by: [number, number]) => {
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    await send('touchStart', [from]);
    for (let step = 1; step <= 8; step += 1) {
      await send('touchMove', [[from[0] + (by[0] * step) / 8, from[1] + (by[1] * step) / 8]]);
    }
    await send('touchEnd', []);
    await drawn(page);
  };
  const frame = (await dialog.locator('.viewer-picture').boundingBox())!;
  const middle: [number, number] = [frame.x + frame.width / 2, frame.y + frame.height / 2];
  // To the left: the next photo.
  await drag(middle, [-120, 10]);
  await expect(dialog.locator('.viewer-position')).toHaveText('2 of 42');
  // Down: nothing.
  await drag(middle, [10, 120]);
  await expect(dialog.locator('.viewer-position')).toHaveText('2 of 42');
  // To the right: back.
  await drag(middle, [120, 0]);
  await expect(dialog.locator('.viewer-position')).toHaveText('1 of 42');
});

for (const [project, most] of [
  ['phone', 4],
  ['desktop', 7],
] as const) {
  test(`the strip fits the overlay and nothing in it scrolls, ${most} at most`, {
    tag: `@${project}`,
  }, async ({ page }) => {
    const card = await openPhotos(page);
    const dialog = await open(card, 10);
    const strip = dialog.locator('.viewer-strip');
    await expect(strip.locator('.viewer-strip-item')).toHaveCount(most);
    await expect(strip.locator('[aria-current="true"]')).toHaveAccessibleName(/, 11 of 42$/);
    expect(await scrolling(dialog)).toEqual(
      (await dialog.evaluate((element) => element.scrollHeight > element.clientHeight + 1))
        ? ['dialog.media-viewer']
        : [],
    );
    // Every item inside the strip, and the strip inside the dialog.
    const outer = (await dialog.boundingBox())!;
    const room = (await strip.boundingBox())!;
    expect(room.x).toBeGreaterThanOrEqual(outer.x);
    expect(room.x + room.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
    for (const item of await strip.locator('.viewer-strip-item').all()) {
      const one = (await item.boundingBox())!;
      expect(one.x).toBeGreaterThanOrEqual(room.x - 0.5);
      expect(one.x + one.width).toBeLessThanOrEqual(room.x + room.width + 0.5);
      expect(one.width).toBeGreaterThan(40);
    }
  });
}

test('a low window scrolls the dialog as one, in a box in the middle', { tag: '@desktop' }, async ({
  page,
}) => {
  // Lower than the viewer is high (the card's text is in pixels, so the root font
  // does not make it higher; a low window or a browser zoom does).
  await page.setViewportSize({ width: 1280, height: 560 });
  const card = await openPhotos(page);
  const dialog = await open(card, 1);
  // The box in the middle, not the full screen, and higher than the window leaves it.
  const box = (await dialog.boundingBox())!;
  expect(box.width).toBeLessThan(1280);
  expect(box.x + box.width / 2).toBeCloseTo(1280 / 2, 0);
  expect(await scrolling(dialog)).toEqual(['dialog.media-viewer']);
  // Named by its title, and fading while more lies below.
  await expect(dialog).toHaveAttribute('aria-labelledby', /.+/);
  await expect(dialog).toHaveAttribute('data-scroll-name', 'Cords/wires');
  // The frame of the picture fills the box that holds it.
  const holder = (await dialog.locator('.viewer-picture').boundingBox())!;
  const frame = (await dialog.locator('.viewer-picture > .photo-frame').boundingBox())!;
  expect(frame.width).toBeCloseTo(holder.width, 0);
  expect(frame.height).toBeCloseTo(holder.height, 0);
  await expect(dialog).toHaveAttribute('data-more', '');
  const strip = dialog.locator('.viewer-strip');
  await strip.scrollIntoViewIfNeeded();
  await expect(strip).toBeInViewport();
  await dialog.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(dialog).not.toHaveAttribute('data-more');
});

test('keeps the focus in the viewer when the window crosses the full-screen edge', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const card = await openPhotos(page);
  const dialog = await open(card, 1);
  const focused = () =>
    card.evaluate(
      (host) => host.shadowRoot!.activeElement?.getAttribute('aria-label') ?? null,
    );
  await dialog.getByRole('button', { name: 'Close' }).focus();
  expect(await focused()).toBe('Close');
  // Close is hidden on a full screen, and Back takes its place: the browser would
  // drop the focus on the page, as it does for any element that is hidden.
  await page.setViewportSize({ width: 500, height: 800 });
  await expect(dialog.getByRole('button', { name: 'Back to photos' })).toBeVisible();
  await expect.poll(focused).toBe('Back to photos');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect.poll(focused).toBe('Close');
});

for (const theme of ['light', 'dark'] as const) {
  test(`pictures of the viewer and its questions, ${theme}`, { tag: '@desktop' }, async ({
    page,
  }, testInfo) => {
    const name = (what: string) =>
      `e2e-screenshots/${testInfo.project.name}-viewer-${theme}-${what}.png`;
    const card = await openPhotos(page, { theme });
    let dialog = await open(card, 1);
    await drawn(page);
    await page.screenshot({ path: name('saved') });
    await dialog.getByRole('button', { name: 'Delete', exact: true }).press('Enter');
    await expect(dialog.locator('.viewer-question')).toBeVisible();
    await page.screenshot({ path: name('delete-question') });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Twelve days old, beyond the keeping time of a week: removing its star asks.
    dialog = await open(card, 41);
    await dialog.getByRole('button', { name: 'Remove from favorites', exact: true }).press('Enter');
    await expect(dialog.locator('.viewer-question p')).toHaveText(
      'Outside favorites, this photo will be deleted. Remove it from favorites?',
    );
    await page.screenshot({ path: name('unstar-question') });
  });
}
