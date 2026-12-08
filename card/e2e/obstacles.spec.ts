// The obstacles on the map of "Now": a pin on the spot of each, which keeps its
// size at any zoom, and the view of one with its photo, which a tap opens. The
// demo's obstacles lie at made-up places of the drawn map; their photos are
// drawings.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, loadedMap, openDemo, test } from './card';

/** Where the demo puts its obstacles, in pixels of its map picture of 520 x 480. */
const SPOTS = {
  wire: { x: 354, y: 140 },
  plant: { x: 364, y: 50 },
} as const;

const NAMES = {
  pet: 'Pet, accuracy 86%',
  waste: 'Pet waste, accuracy 72%',
  wire: 'Wire',
  shoe: 'Footwear, accuracy 91%',
  strip: 'Power strip, accuracy 77%',
  plant: 'Greenery, accuracy 64%',
  fabric: 'Fabric, accuracy 69%',
  scale: 'Scale',
  both: '2 obstacles',
} as const;

const box = async (found: Locator) => (await found.boundingBox())!;

async function openObstacles(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  const card = await openDemo(page, { state: 'obstacles', ...params });
  await loadedMap(card);
  return card;
}

const pin = (card: Locator, name: keyof typeof NAMES) =>
  card.locator('.map-pin').and(card.getByRole('button', { name: NAMES[name], exact: true }));
const view = (card: Locator) => card.locator('dialog.obstacle-dialog');
const zoomIn = (card: Locator) =>
  card.getByRole('button', { name: 'Zoom in', exact: true }).click();
const transformOf = (card: Locator) =>
  card.locator('.map-zoom').evaluate((layer: HTMLElement) => layer.style.transform);

/** Where on the page a spot of the picture is drawn. */
async function spot(card: Locator, at: { x: number; y: number }) {
  const image = await box(card.locator('img.map'));
  return { x: image.x + (at.x / 520) * image.width, y: image.y + (at.y / 480) * image.height };
}

/** The tip of a pin: the middle of its lower edge. */
async function tip(found: Locator) {
  const { x, y, width, height } = await box(found);
  return { x: x + width / 2, y: y + height };
}

/** The element the card has at a point of the page. */
const hit = (card: Locator, at: { x: number; y: number }) =>
  card.evaluate(
    (host, point) => host.shadowRoot!.elementFromPoint(point.x, point.y)?.closest('.map-pin')
      ?.getAttribute('aria-label') ?? null,
    at,
  );

/** The name of the element that has the focus in the card. */
const focused = (card: Locator) =>
  card.evaluate(
    (host) =>
      host.shadowRoot!.activeElement?.getAttribute('aria-label') ??
      host.shadowRoot!.activeElement?.textContent ??
      null,
  );

test('a pin stands on the spot of its obstacle, whole and zoomed, at the same size', async ({
  page,
}) => {
  const card = await openObstacles(page);
  const wire = pin(card, 'wire');
  for (let press = 0; press < 2; press += 1) {
    const [at, want] = [await tip(wire), await spot(card, SPOTS.wire)];
    expect(Math.abs(at.x - want.x)).toBeLessThan(1);
    expect(Math.abs(at.y - want.y)).toBeLessThan(1);
    const { width, height } = await box(wire);
    expect(Math.round(width)).toBe(32);
    expect(Math.round(height)).toBe(40);
    await zoomIn(card);
    await expect.poll(() => transformOf(card)).not.toBe('');
    await drawn(page);
  }
});

test('a pin at the top of the whole map stands out of it, not cut off', async ({ page }) => {
  const card = await openObstacles(page);
  const plant = pin(card, 'plant');
  const top = (await box(card.locator('.map-view'))).y;
  const head = await box(plant);
  expect(head.y).toBeLessThan(top - 4);
  const at = await tip(plant);
  const want = await spot(card, SPOTS.plant);
  expect(Math.abs(at.y - want.y)).toBeLessThan(1);
  // The part above the map is there to be tapped.
  expect(await hit(card, { x: head.x + head.width / 2, y: head.y + 6 })).toBe(NAMES.plant);
});

test('the layer of the pins does not widen the page', async ({ page }) => {
  // The picture is larger than the whole map; only the picture is cut to it.
  await openObstacles(page);
  const widths = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    page: document.documentElement.clientWidth,
  }));
  expect(widths.content).toBe(widths.page);
});

test('obstacles close together share a pin until the map is zoomed in', async ({ page }) => {
  const card = await openObstacles(page);
  await expect(pin(card, 'both')).toHaveCount(1);
  await expect(pin(card, 'both')).toHaveText('2');
  await expect(pin(card, 'pet')).toHaveCount(0);
  for (let press = 0; press < 4; press += 1) {
    await zoomIn(card);
  }
  await expect(pin(card, 'pet')).toHaveCount(1);
  await expect(pin(card, 'waste')).toHaveCount(1);
  await expect(pin(card, 'both')).toHaveCount(0);
});

test('no pin where the picture has another size than the obstacles', async ({ page }) => {
  // The clean of the examples places its obstacles on a picture of 1024 x 768.
  const card = await openDemo(page, { state: 'cleaning' });
  await loadedMap(card);
  await drawn(page);
  await expect(card.locator('.map-pin')).toHaveCount(0);
});

test.describe('the view of an obstacle on a large screen', { tag: '@desktop' }, () => {
  test('opens over the dimmed page with its photo, and closes with X, Escape or beside it', async ({
    page,
  }) => {
    const card = await openObstacles(page);
    await pin(card, 'fabric').click();
    const dialog = view(card);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading')).toHaveText('Fabric');
    await expect(dialog).toContainText('Accuracy 69%');
    const image = dialog.locator('.obstacle-frame img');
    await expect(image).toHaveJSProperty('complete', true);
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    // A box in the middle, not the whole screen.
    const shown = await box(dialog);
    expect(shown.width).toBeLessThan(1440 - 40);
    expect(Math.abs(shown.x + shown.width / 2 - 720)).toBeLessThan(2);
    expect(await focused(card)).toBe('Close');
    await expect(dialog.getByRole('button', { name: 'Back' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    expect(await focused(card)).toBe(NAMES.fabric);
    await pin(card, 'fabric').click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await pin(card, 'fabric').click();
    // Inside it does nothing; beside it closes it.
    await dialog.getByRole('heading').click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(20, 880);
    await expect(dialog).toBeHidden();
  });

  test('says what there is instead of a photo', async ({ page }) => {
    const card = await openObstacles(page);
    const dialog = view(card);
    for (const [name, text] of [
      ['wire', 'No photo'],
      ['plant', 'No photo'],
      ['shoe', 'The vacuum is busy, try again'],
      ['strip', 'The photo is not available now'],
    ] as const) {
      await pin(card, name).click();
      await expect(dialog.locator('.obstacle-message')).toHaveText(text);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });

  test('steps through the obstacles of a shared pin', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'both').click();
    const dialog = view(card);
    await expect(dialog.getByRole('heading')).toHaveText('Pet');
    await expect(dialog.locator('.obstacle-steps span')).toHaveText('1 of 2');
    await dialog.getByRole('button', { name: 'Next' }).click();
    await expect(dialog.getByRole('heading')).toHaveText('Pet waste');
    await expect(dialog.locator('.obstacle-steps span')).toHaveText('2 of 2');
    await expect(dialog.locator('.obstacle-frame img')).toHaveJSProperty('complete', true);
  });

  test('the wheel over the view does not zoom the map under it', async ({ page }) => {
    // The panel view, where the wheel alone zooms the map.
    const card = await openObstacles(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(/fixed/);
    await pin(card, 'fabric').click();
    const shown = await box(view(card));
    await page.mouse.move(shown.x + shown.width / 2, shown.y + shown.height / 2);
    await page.mouse.wheel(0, -200);
    await drawn(page);
    expect(await transformOf(card)).toBe('');
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
  });

  test('a drag from a pin moves the map and opens nothing; a double click keeps the zoom', async ({
    page,
  }) => {
    const card = await openObstacles(page);
    await zoomIn(card);
    const before = await transformOf(card);
    const start = await box(pin(card, 'wire'));
    const from = { x: start.x + 16, y: start.y + 16 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 30, from.y - 20, { steps: 6 });
    await page.mouse.up();
    await drawn(page);
    await expect(view(card)).toBeHidden();
    const after = await transformOf(card);
    expect(after).not.toBe(before);
    await pin(card, 'wire').dblclick();
    await expect(view(card)).toBeVisible();
    expect(await transformOf(card)).toBe(after);
  });

  test('the keyboard opens a pin and comes back to it', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'scale').focus();
    await page.keyboard.press('Enter');
    await expect(view(card)).toBeVisible();
    expect(await focused(card)).toBe('Close');
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
    expect(await focused(card)).toBe(NAMES.scale);
    // Out of sight, a pin is out of the tab order.
    for (let press = 0; press < 3; press += 1) {
      await zoomIn(card);
    }
    await expect(pin(card, 'plant')).toHaveAttribute('tabindex', '-1');
    await expect(pin(card, 'scale')).toHaveAttribute('tabindex', '0');
  });

  test('stays open when the clean ends', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'wire').click();
    await expect(view(card)).toBeVisible();
    // The switch of the demo, behind the dialog.
    await page.locator('#next').evaluate((next: HTMLButtonElement) => next.click());
    await expect(card.locator('h2').first()).toHaveText('Docked');
    await expect(view(card)).toBeVisible();
    await expect(view(card).getByRole('heading')).toHaveText('Wire');
  });
});

test.describe('the view of an obstacle on a phone', { tag: '@phone' }, () => {
  test('fills the screen over a zoomed map, and Back returns to it', async ({ page }) => {
    const card = await openObstacles(page);
    await card.getByRole('button', { name: 'Zoom in', exact: true }).tap();
    await expect.poll(() => transformOf(card)).not.toBe('');
    const zoomed = await transformOf(card);
    await pin(card, 'wire').tap();
    const dialog = view(card);
    await expect(dialog).toBeVisible();
    const shown = await box(dialog);
    expect(shown).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Back' }).tap();
    await expect(dialog).toBeHidden();
    expect(await transformOf(card)).toBe(zoomed);
    expect(await focused(card)).toBe(NAMES.wire);
  });

  test('fills a landscape screen too', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const card = await openObstacles(page);
    await pin(card, 'fabric').tap();
    const dialog = view(card);
    await expect(dialog).toBeVisible();
    expect(await box(dialog)).toEqual({ x: 0, y: 0, width: 844, height: 390 });
    await expect(dialog.getByRole('button', { name: 'Back' })).toBeVisible();
    expect(await focused(card)).toBe('Back');
  });

  test('a finger taps a pin open, and a swipe from it moves the zoomed map', async ({ page }) => {
    const card = await openObstacles(page);
    await card.getByRole('button', { name: 'Zoom in', exact: true }).tap();
    await expect.poll(() => transformOf(card)).not.toBe('');
    const session = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const start = await box(pin(card, 'wire'));
    const [x, y] = [start.x + 16, start.y + 16];
    const before = await transformOf(card);
    await send('touchStart', [[x, y]]);
    // Down and to the right, so that the pin stays in what is seen.
    for (let step = 1; step <= 8; step += 1) {
      await send('touchMove', [[x + step * 5, y + step * 4]]);
    }
    await send('touchEnd', []);
    await drawn(page);
    await expect(view(card)).toBeHidden();
    expect(await transformOf(card)).not.toBe(before);
    // A tap.
    const moved = await box(pin(card, 'wire'));
    await page.touchscreen.tap(moved.x + 16, moved.y + 16);
    await expect(view(card)).toBeVisible();
    await expect(view(card).getByRole('heading')).toHaveText('Wire');
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`pictures of the pins and of the view, ${theme}`, async ({ page }, testInfo) => {
    const card = await openObstacles(page, { theme });
    const name = (what: string) =>
      `e2e-screenshots/${testInfo.project.name}-obstacles-${theme}-${what}.png`;
    const map = await box(card.locator('.map-view'));
    // With room above the map, where the pins at its top stand.
    const around = { x: map.x - 8, y: map.y - 48, width: map.width + 16, height: map.height + 56 };
    await page.screenshot({ path: name('pins'), clip: around });
    for (let press = 0; press < 3; press += 1) {
      await zoomIn(card);
    }
    await drawn(page);
    await page.screenshot({ path: name('pins-zoomed'), clip: around });
    await card.getByRole('button', { name: 'Show the whole map', exact: true }).click();
    await pin(card, 'both').click();
    await expect(view(card).locator('.obstacle-frame img')).toHaveJSProperty('complete', true);
    await drawn(page);
    await page.screenshot({ path: name('view') });
    await page.keyboard.press('Escape');
    await pin(card, 'shoe').click();
    await expect(view(card).locator('.obstacle-message')).toHaveText(
      'The vacuum is busy, try again',
    );
    await page.screenshot({ path: name('view-busy') });
  });
}
