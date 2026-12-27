// The obstacles on the map of "Now": a pin on the spot of each, which keeps its
// size at any zoom, and the view of one with its photo, which a tap opens. The
// obstacles are those of the recording `obstacles`, on the map that the card
// draws; their photos are drawings.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import { chooseArea, CORE_MAP, drawn, expect, loadedMap, openDemo, openTab, resize, test, touchSession, mapOf } from './card';

/** Where the recording has its obstacles, in pixels of its map picture of 736 x 496. */
const SPOTS = {
  wire: { x: 104, y: 412 },
  plant: { x: 480, y: 12 },
} as const;

const NAMES = {
  pet: 'Pet, accuracy 86%',
  waste: 'Pet waste, accuracy 72%',
  wire: 'Wire, accuracy 80%',
  shoe: 'Footwear, accuracy 91%',
  strip: 'Power strip, accuracy 77%',
  plant: 'Plant, accuracy 64%',
  fabric: 'Fabric, accuracy 69%',
  both: '3 obstacles',
} as const;

const box = async (found: Locator) => (await found.boundingBox())!;

/**
 * Waits as long as a click right after the view opened is taken for one of the
 * double click or tap that opened it (`QUICK` of media-viewer.tsx), and ignored.
 */
const afterOpening = (page: Page) => page.waitForTimeout(500);

/**
 * Stops the clock of the page, which the test installed: from then on its time
 * passes only by `runFor`, so a slow runner cannot move a click that is to come
 * right after the view opened past `QUICK`.
 */
async function pause(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

/** Longer than `QUICK` of media-viewer.tsx, by the clock of the page. */
const PAST_QUICK = 600;

async function openObstacles(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  const card = await openDemo(page, { state: 'obstacles', ...params });
  await loadedMap(card);
  return card;
}

const pin = (card: Locator, name: keyof typeof NAMES) =>
  card.locator('.map-pin').and(card.getByRole('button', { name: NAMES[name], exact: true }));
const view = (card: Locator) => card.locator('dialog.media-viewer');
const zoomIn = (card: Locator) =>
  card.getByRole('button', { name: 'Zoom in', exact: true }).click();
const transformOf = (card: Locator) =>
  card.locator('.map-zoom').evaluate((layer: HTMLElement) => layer.style.transform);

/**
 * Where on the page a spot of core's picture is on the map that the card draws: one cell
 * (four pixels of the picture) lower, as the picture has every place one cell too high.
 */
async function spot(card: Locator, at: { x: number; y: number }) {
  const image = await box(mapOf(card));
  return {
    x: image.x + (at.x / CORE_MAP.width) * image.width,
    y: image.y + ((at.y + 4) / CORE_MAP.height) * image.height,
  };
}

/**
 * The clean ends, and core tells nothing of the vacuum: without tiles the map of
 * a large panel has all but the column of the last clean, as large as it gets.
 */
async function withoutTiles(page: Page, card: Locator) {
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.state-pill')).toHaveText('Docked · drying');
  await card.evaluate((element: RoborockDashboardCard) => {
    const hass = element.hass!;
    element.hass = { ...hass, entities: { 'vacuum.demo_robot': hass.entities['vacuum.demo_robot'] } };
  });
  await expect(card.locator('.this-clean, .station .station-action')).toHaveCount(0);
  await loadedMap(card);
}

/**
 * How wide a pin is to be: a twentieth of the box the whole map is fitted in (the
 * map is drawn at 0.8 of it, which keeps the pins as large as they were), from
 * 32 to 56 px.
 */
async function pinWidth(card: Locator) {
  const { width } = await box(card.locator('.map-whole'));
  return Math.min(56, Math.max(32, width / 20));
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
  const wanted = await pinWidth(card);
  for (let press = 0; press < 2; press += 1) {
    const [at, want] = [await tip(wire), await spot(card, SPOTS.wire)];
    expect(Math.abs(at.x - want.x)).toBeLessThan(1);
    expect(Math.abs(at.y - want.y)).toBeLessThan(1);
    const { width, height } = await box(wire);
    expect(Math.abs(width - wanted)).toBeLessThan(0.5);
    expect(Math.abs(height - (wanted * 42) / 32)).toBeLessThan(0.5);
    await zoomIn(card);
    await expect.poll(() => transformOf(card)).not.toBe('');
    await drawn(page);
  }
});

test.describe('the size of a pin', { tag: '@desktop' }, () => {
  test('is 32 px in a card as wide as a section', async ({ page }) => {
    const card = await openObstacles(page);
    await resize(page, 500);
    await expect.poll(async () => (await box(pin(card, 'wire'))).width).toBe(32);
    expect((await box(pin(card, 'wire'))).height).toBe(42);
  });

  test('grows with a large map, up to 56 px', async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1300 });
    const card = await openObstacles(page, { view: 'panel' });
    await withoutTiles(page, card);
    const wanted = await pinWidth(card);
    // Stage of three columns in at most 100rem: 880 px at the default text size.
    expect(wanted).toBeGreaterThan(40);
    await expect
      .poll(async () => Math.abs((await box(pin(card, 'wire'))).width - wanted))
      .toBeLessThan(0.5);
    // Its glyph grows with it, as large a part of it as on the smallest.
    const glyphPart = async () =>
      (await box(pin(card, 'wire').locator('.pin-glyph path'))).width /
      (await box(pin(card, 'wire'))).width;
    const part = await glyphPart();
    // Larger text widens the 100rem of the zones, and so the map.
    await page.evaluate(() => (document.documentElement.style.fontSize = '24px'));
    await page.setViewportSize({ width: 2560 * 2, height: 1300 * 2 });
    await expect.poll(async () => (await box(pin(card, 'wire'))).width).toBe(56);
    expect(Math.abs((await glyphPart()) - part)).toBeLessThan(0.01);
    await page.evaluate(() => (document.documentElement.style.fontSize = ''));
    await page.setViewportSize({ width: 600, height: 1300 });
    await expect.poll(async () => (await box(pin(card, 'wire'))).width).toBe(32);
    // On a phone the pin is drawn smaller than the button, which stays 32 px for the tap.
    expect(Math.abs((await glyphPart()) - (part * 26) / 32)).toBeLessThan(0.01);
  });
});

test('a pin at the top of the whole map stands out of it, not cut off', async ({ page }) => {
  const card = await openObstacles(page);
  const plant = pin(card, 'plant');
  // The edge of the whole map, which the view lies beyond by the margin.
  const top = (await box(card.locator('.map-zoom'))).y;
  const head = await box(plant);
  expect(head.y).toBeLessThan(top - 4);
  const at = await tip(plant);
  const want = await spot(card, SPOTS.plant);
  expect(Math.abs(at.y - want.y)).toBeLessThan(1);
  // The part above the map is there to be tapped, and the keyboard reaches it.
  expect(await hit(card, { x: head.x + head.width / 2, y: head.y + 6 })).toBe(NAMES.plant);
  await expect(plant).toHaveAttribute('tabindex', '0');
});

test('a shaky click on a pin that stands out of the frame opens it', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const card = await openObstacles(page);
  const head = await box(pin(card, 'plant'));
  const frame = await box(card.locator('.map-view'));
  // On the part above the frame, which a map that moves would cut off.
  const from = { x: head.x + head.width / 2 + 3, y: (head.y + frame.y) / 2 + 3 };
  expect(from.y).toBeLessThan(frame.y);
  expect(await hit(card, from)).toBe(NAMES.plant);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 6, from.y, { steps: 3 });
  await page.mouse.up();
  await expect(view(card)).toBeVisible();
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

test('a pin at the right edge of a map as wide as its column is whole in the panel view', {
  tag: '@desktop',
}, async ({ page }) => {
  // High enough that the map fills the width of Stage, which is at the right
  // edge of the card, whose scrolling panel cuts off what stands out of it.
  await page.setViewportSize({ width: 900, height: 1300 });
  const card = await openObstacles(page, { view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass(/fixed/);
  const stage = await card
    .locator('.zone-stage')
    .evaluate((element) => element.clientWidth - Number.parseFloat(getComputedStyle(element).paddingInlineEnd));
  expect((await box(card.locator('.map-whole'))).width).toBeCloseTo(stage, 0);
  // A pin at the very edge of the picture, which is a little beyond the whole map.
  const fabric = pin(card, 'fabric');
  await fabric.evaluate((element: HTMLElement) => element.style.setProperty('--x', '1'));
  await drawn(page);
  const edge = await box(fabric);
  const column = await box(card.locator('.panel'));
  expect(edge.x + edge.width).toBeLessThanOrEqual(column.x + column.width);
  // Its right edge is there to be tapped.
  const head = { x: edge.x + edge.width - 2, y: edge.y + edge.width / 2 };
  expect(await hit(card, head)).toBe(NAMES.fabric);
  // A map with its pins reaches over the padding of the card: on "Now", and on
  // History once the pins of the past map are drawn; without pins none does.
  const reach = (of: Locator) =>
    of.locator('.panel').evaluate((panel) => getComputedStyle(panel).marginLeft);
  expect(await reach(card)).toBe('-16px');
  const past = await openDemo(page, { state: 'past-map', view: 'panel' });
  await openTab(past, 'History');
  // The clean with obstacles, the whole home: the newest one has none.
  await past.locator('.record').nth(1).click();
  await expect(past.locator('.past-map .map-pin').first()).toBeVisible();
  expect(await reach(past)).toBe('-16px');
  const none = await openDemo(page, { state: 'no-map', view: 'panel' });
  await openTab(none, 'History');
  await expect(none.locator('.clean-facts')).toBeVisible();
  expect(await reach(none)).toBe('0px');
  const plain = await openDemo(page, { view: 'panel' });
  await loadedMap(plain);
  expect(await reach(plain)).toBe('0px');
});

test('the buttons of the map stay over a pin with the focus', { tag: '@desktop' }, async ({
  page,
}) => {
  const card = await openObstacles(page);
  const reset = card.getByRole('button', { name: 'Show the whole map', exact: true });
  // The buttons are in the bottom corner of the map, which may be below the window.
  await reset.scrollIntoViewIfNeeded();
  const button = await box(reset);
  const middle = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
  // A pin moved under the button, as an obstacle there would have it.
  const fabric = pin(card, 'fabric');
  await fabric.evaluate((element: HTMLElement, at) => {
    const root = element.getRootNode() as ShadowRoot;
    const picture = root.querySelector('.map-clip > .map')!.getBoundingClientRect();
    // Its tip a little below the middle of the button, its head over it.
    element.style.setProperty('--x', String((at.x - picture.x) / picture.width));
    element.style.setProperty('--y', String((at.y + 10 - picture.y) / picture.height));
  }, middle);
  await fabric.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  expect(await focused(card)).toBe(NAMES.fabric);
  const there = await card.evaluate(
    (host, at) => host.shadowRoot!.elementFromPoint(at.x, at.y)?.closest('button')?.getAttribute(
      'aria-label',
    ),
    middle,
  );
  expect(there).toBe('Show the whole map');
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
    // Its photo is saved: when it was seen, and the pills.
    await expect(dialog.locator('.viewer-line')).toHaveText(/, accuracy 69%$/);
    await expect(dialog.getByRole('button', { name: 'Add to favorites' })).toBeVisible();
    const image = dialog.locator('.viewer-picture img');
    await expect(image).toHaveJSProperty('complete', true);
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    // A box in the middle, not the whole screen.
    const shown = await box(dialog);
    expect(shown.width).toBeLessThan(1440 - 40);
    expect(Math.abs(shown.x + shown.width / 2 - 720)).toBeLessThan(2);
    expect(await focused(card)).toBe('Close');
    await expect(dialog.getByRole('button', { name: 'Back to the map' })).toBeHidden();
    await afterOpening(page);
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

  test('a pin with the focus keeps it when it moves above the others', async ({ page }) => {
    const card = await openObstacles(page);
    const update = () =>
      page.locator('#next').evaluate((next: HTMLButtonElement) => next.click());
    // The clean ends; the one after has the wire further up, on the same map.
    await update();
    await expect(card.locator('.state-pill')).toHaveText('Docked · drying');
    await loadedMap(card);
    const wire = pin(card, 'wire');
    await wire.focus();
    const before = (await box(wire)).y;
    await update();
    await expect.poll(async () => (await box(wire)).y).toBeLessThan(before - 100);
    await drawn(page);
    expect(await focused(card)).toBe(NAMES.wire);
  });

  test('a pin with the focus gets it back on the map after the clean ended', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'wire').focus();
    const scrolled = await page.evaluate(() => window.scrollY);
    // The switch of the demo, without taking the focus: the map of the clean
    // goes, and that of the last clean comes with its pins.
    await page.locator('#next').evaluate((next: HTMLButtonElement) => next.click());
    await expect(card.locator('.state-pill')).toHaveText('Docked · drying');
    await loadedMap(card);
    await expect.poll(() => focused(card)).toBe(NAMES.wire);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });

  test('the wheel over the view does not zoom the map under it', async ({ page }) => {
    // The panel view, where the wheel alone zooms the map.
    const card = await openObstacles(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(/fixed/);
    await pin(card, 'fabric').click();
    const shown = await box(view(card));
    // Not in the map, which would hear the wheel.
    expect(await view(card).evaluate((dialog) => dialog.closest('.map-view'))).toBeNull();
    const at = { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
    // What the wheel turns over is the view.
    expect(
      await card.evaluate(
        (host, point) =>
          host.shadowRoot!.elementFromPoint(point.x, point.y)?.closest('dialog') !== null,
        at,
      ),
    ).toBe(true);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -200);
    await drawn(page);
    expect(await transformOf(card)).toBe('');
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
  });

  test('a drag from a pin moves the map and opens nothing; a double click on it keeps the zoom', async ({
    page,
  }) => {
    const card = await openObstacles(page);
    await zoomIn(card);
    const before = await transformOf(card);
    const start = await box(pin(card, 'wire'));
    const from = { x: start.x + start.width / 2, y: start.y + start.width / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 30, from.y - 20, { steps: 6 });
    await page.mouse.up();
    await drawn(page);
    await expect(view(card)).toBeHidden();
    const after = await transformOf(card);
    expect(after).not.toBe(before);
    // A click that does not move, after which a double click would show the
    // whole map; it opens the view.
    await pin(card, 'wire').click();
    await expect(view(card)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
    // The double click itself: with the mouse, the first click opens the view,
    // which takes the second.
    const now = await box(pin(card, 'wire'));
    await pin(card, 'wire').dispatchEvent('dblclick', {
      bubbles: true,
      composed: true,
      clientX: now.x + now.width / 2,
      clientY: now.y + now.width / 2,
    });
    await drawn(page);
    expect(await transformOf(card)).toBe(after);
    await expect(view(card)).toBeHidden();
  });

  test('the keyboard opens a pin and comes back to it', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'fabric').focus();
    await page.keyboard.press('Enter');
    await expect(view(card)).toBeVisible();
    expect(await focused(card)).toBe('Close');
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
    expect(await focused(card)).toBe(NAMES.fabric);
  });

  test('the keyboard works the buttons of the view', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'both').click();
    const dialog = view(card);
    await dialog.getByRole('button', { name: 'Next photo' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('heading')).toHaveText('Pet waste');
    await dialog.getByRole('button', { name: 'Previous photo' }).focus();
    await page.keyboard.press('Space');
    await expect(dialog.getByRole('heading')).toHaveText('Pet');
    await dialog.getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
  });

  test('stays open, as the same dialog, when the clean ends', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'wire').click();
    await expect(view(card)).toBeVisible();
    // The element itself: a view that was mounted anew would pass every check of
    // what it shows.
    const dialog = await view(card).elementHandle();
    // The switch of the demo, behind the dialog.
    await page.locator('#next').evaluate((next: HTMLButtonElement) => next.click());
    await expect(card.locator('.state-pill')).toHaveText('Docked · drying');
    await expect(view(card)).toBeVisible();
    await expect(view(card).getByRole('heading')).toHaveText('Wire');
    expect(await dialog!.evaluate((element) => element.isConnected)).toBe(true);
    expect(await view(card).evaluate((element, was) => element === was, dialog)).toBe(true);
    // Still modal, with the focus kept in it.
    expect(await view(card).evaluate((element) => element.matches(':modal'))).toBe(true);
    expect(await focused(card)).toBe('Close');
  });

  test('a view whose pin was drawn anew under it gives the focus to the pin that holds its obstacle', async ({
    page,
  }) => {
    // The plan's case, a clean that ends under the view, keeps the demo's pins:
    // the same map is shown and each pin keeps its element. A pin that another
    // takes in does go: the pet waste, on a pin of its own while the map is
    // zoomed in, joins the pet's when the whole map is shown again.
    const card = await openObstacles(page);
    for (let press = 0; press < 4; press += 1) {
      await zoomIn(card);
    }
    await expect(pin(card, 'waste')).toHaveCount(1);
    const opener = await pin(card, 'waste').elementHandle();
    // Opened from the keyboard: on a zoomed map the pin may be partly cut off.
    await pin(card, 'waste').focus();
    await page.keyboard.press('Enter');
    await expect(view(card)).toBeVisible();
    await expect(view(card).getByRole('heading')).toHaveText('Pet waste');
    // The whole map again, behind the dialog.
    await card
      .getByRole('button', { name: 'Show the whole map', exact: true })
      .dispatchEvent('click');
    await expect(pin(card, 'both')).toHaveCount(1);
    // The pin that opened it is gone: the browser cannot give the focus back to it.
    await expect.poll(() => opener!.evaluate((element) => element.isConnected)).toBe(false);
    await expect(view(card)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view(card)).toBeHidden();
    await expect.poll(() => focused(card)).toBe(NAMES.both);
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
    await afterOpening(page);
    await dialog.getByRole('button', { name: 'Back to the map' }).tap();
    await expect(dialog).toBeHidden();
    expect(await transformOf(card)).toBe(zoomed);
    expect(await focused(card)).toBe(NAMES.wire);
  });

  test('the second tap of a double tap that opened the view does nothing in it', async ({
    page,
  }) => {
    await page.clock.install();
    const card = await openObstacles(page);
    const dialog = view(card);
    await pause(page);
    await pin(card, 'both').tap();
    await expect(dialog).toBeVisible();
    // A finger counts it as a tap of its own, pressed in the view.
    for (const name of ['Next photo', 'Back to the map']) {
      const button = await box(dialog.getByRole('button', { name }));
      await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
    }
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.viewer-position')).toHaveText('1 of 3');
    // A while later, a tap counts.
    await page.clock.runFor(PAST_QUICK);
    await dialog.getByRole('button', { name: 'Next photo' }).tap();
    await expect(dialog.locator('.viewer-position')).toHaveText('2 of 3');
  });

  test('fills a landscape screen too, and scrolls as one box', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const card = await openObstacles(page);
    await pin(card, 'both').tap();
    const dialog = view(card);
    await expect(dialog).toBeVisible();
    expect(await box(dialog)).toEqual({ x: 0, y: 0, width: 844, height: 390 });
    await expect(dialog.getByRole('button', { name: 'Back to the map' })).toBeVisible();
    expect(await focused(card)).toBe('Back to the map');
    await expect(dialog.locator('.viewer-picture img')).toHaveJSProperty('complete', true);
    // The picture takes at most 60% of the window's height.
    expect((await box(dialog.locator('.viewer-picture'))).height).toBeLessThanOrEqual(390 * 0.6 + 0.5);
    // The dialog is the one box that scrolls, named by its title; nothing in it scrolls.
    const scrolling = await dialog.evaluate((element) =>
      [element, ...element.querySelectorAll('*')]
        .filter((one) => {
          const { overflowX, overflowY } = getComputedStyle(one);
          const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
          return (
            (scrolls(overflowY) && one.scrollHeight > one.clientHeight + 1) ||
            (scrolls(overflowX) && one.scrollWidth > one.clientWidth + 1)
          );
        })
        .map((one) => one.tagName),
    );
    expect(scrolling).toEqual(['DIALOG']);
    await expect(dialog).toHaveAttribute('data-scroll-name', 'Pet');
    // It fades while more lies below; the pills are reached by scrolling it.
    await expect(dialog).toHaveAttribute('data-more', '');
    const pill = dialog.getByRole('button', { name: 'Add to favorites' });
    await pill.scrollIntoViewIfNeeded();
    await expect(pill).toBeInViewport();
    await dialog.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect(dialog).not.toHaveAttribute('data-more');
  });

  test('a finger taps a pin open, and a swipe from it moves the zoomed map', async ({ page }) => {
    const card = await openObstacles(page);
    await card.getByRole('button', { name: 'Zoom in', exact: true }).tap();
    await expect.poll(() => transformOf(card)).not.toBe('');
    const session = await touchSession(page);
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

test('a tap where an obstacle lies chooses the room while rooms are chosen; hidden in the menu of the layers the pins stay away after a reload', { tag: '@desktop' }, async ({ page }) => {
  const layers = (card: Locator) => card.getByRole('button', { name: /^Map layers/ });
  const card = await openObstacles(page);
  await page.getByRole('button', { name: 'Next update' }).click();
  await chooseArea(card, 'Rooms');
  const at = await spot(card, SPOTS.wire);
  // Above the tip, where the pin is drawn.
  const tap = () => page.mouse.click(at.x, at.y - 10);
  const kitchen = card.locator('.map-room').filter({ hasText: 'Kitchen' });
  await expect(card.locator('.map-pin')).toHaveCount(0);
  await layers(card).click();
  await expect(card.getByRole('switch', { name: 'Room names' })).toBeVisible();
  // The first tap only closes the menu.
  await tap();
  await expect(card.getByRole('switch', { name: 'Room names' })).toHaveCount(0);
  await expect(kitchen).toHaveAttribute('aria-pressed', 'false');
  await tap();
  await expect(kitchen).toHaveAttribute('aria-pressed', 'true');
  await expect(view(card)).toBeHidden();
  await card.getByRole('radio', { name: 'Whole home' }).click();
  await expect(card.locator('.map-pin')).not.toHaveCount(0);
  await layers(card).click();
  await card.getByRole('switch', { name: 'Obstacles' }).click();
  await expect(card.locator('.map-pin')).toHaveCount(0);
  await page.reload();
  await loadedMap(card);
  await expect(layers(card)).toHaveAccessibleName('Map layers. Hidden: obstacles');
  await expect(card.locator('.map-pin')).toHaveCount(0);
});

test('the press that closes the menu of the layers neither moves nor resets a zoomed map', { tag: '@desktop' }, async ({ page }) => {
  const card = await openObstacles(page);
  const menu = card.getByRole('switch', { name: 'Obstacles' });
  const open = async () => {
    await card.getByRole('button', { name: 'Map layers' }).click();
    await expect(menu).toBeVisible();
  };
  await zoomIn(card);
  const zoomed = await transformOf(card);
  const map = await box(card.locator('.map-view'));
  // A spot without a pin or a name, in the lower half, clear of the menu.
  const at = { x: map.x + map.width * 0.3, y: map.y + map.height * 0.6 };
  const drag = async () => {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 20, { steps: 4 });
    await page.mouse.up();
  };
  await open();
  await drag();
  await expect(menu).toHaveCount(0);
  expect(await transformOf(card)).toBe(zoomed);
  await open();
  await page.mouse.dblclick(at.x, at.y);
  await expect(menu).toHaveCount(0);
  expect(await transformOf(card)).toBe(zoomed);
  // The next ones are for the map again.
  await drag();
  expect(await transformOf(card)).not.toBe(zoomed);
  await page.mouse.dblclick(at.x, at.y);
  expect(await transformOf(card)).not.toContain('scale(1.5)');
});

test('the names and days of the rooms keep clear of the buttons on a phone map', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'when-cleaned' });
  await loadedMap(card);
  await card.locator('.map-layers-button').click();
  await card.getByRole('switch', { name: 'When cleaned' }).click();
  await page.keyboard.press('Escape');
  await expect(card.locator('.map-room').filter({ hasText: 'no data' })).toBeVisible();
  const boxes = (found: Locator) => found.evaluateAll((all) => all.map((one) => ({ text: one.textContent, box: one.getBoundingClientRect().toJSON() as DOMRect })));
  const taken = [...(await boxes(card.locator('.map-controls'))), ...(await boxes(card.locator('.map-layers-button')))];
  expect(taken).toHaveLength(2);
  const covered = (await boxes(card.locator('.map-room'))).filter(({ box }) =>
    taken.some(({ box: other }) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top),
  );
  expect(covered.map(({ text }) => text)).toEqual([]);
});

test('the words of When cleaned leave each room its own taps on a narrow map', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'when-cleaned' });
  await loadedMap(card);
  await chooseArea(card, 'Rooms');
  await card.getByRole('button', { name: 'Map layers' }).click();
  await card.getByRole('switch', { name: 'When cleaned' }).click();
  await card.getByRole('button', { name: 'Map layers' }).click();
  const rooms = card.locator('button.map-room');
  // Not before the figures came, with the words.
  await expect(rooms.locator('.map-room-words')).toHaveCount(7);
  const boxes = await Promise.all((await rooms.all()).map(box));
  boxes.forEach((one, i) => {
    for (const other of boxes.slice(i + 1)) {
      const apart =
        one.x + one.width <= other.x + 0.5 || other.x + other.width <= one.x + 0.5 ||
        one.y + one.height <= other.y + 0.5 || other.y + other.height <= one.y + 0.5;
      expect(apart).toBe(true);
    }
  });
  // The lowest part of a name whose words take the most room.
  const hallway = rooms.filter({ hasText: 'Hallway' });
  const at = await box(hallway);
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height * 0.9);
  await expect(hallway).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('button.map-room[aria-pressed="true"]')).toHaveCount(1);
});

test('a tap on a no-go zone drawn on the map chooses the room under it', { tag: '@desktop' }, async ({ page }) => {
  const card = await openObstacles(page);
  await page.getByRole('button', { name: 'Next update' }).click();
  await chooseArea(card, 'Rooms');
  const layers = card.getByRole('button', { name: 'Map layers' });
  await layers.click();
  await card.getByRole('switch', { name: 'No-go zones and walls' }).click();
  await layers.click();
  // It stands where the simulated house has it, in the bedroom, over its colours.
  const zone = await box(card.locator('.limit.no_go > .limit-line').first());
  const from = await spot(card, { x: 592, y: 12 });
  const to = await spot(card, { x: 672, y: 88 });
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  expect(Math.abs(zone.x + zone.width / 2 - middle.x)).toBeLessThan(1);
  expect(Math.abs(zone.y + zone.height / 2 - middle.y)).toBeLessThan(1);
  // Its box counts the line too.
  expect(Math.abs(zone.width - (to.x - from.x))).toBeLessThan(10);
  const bedroom = card.locator('.map-room').filter({ hasText: 'Bedroom' });
  // On its sign, where the pointer meets the map, not the drawing.
  expect(await card.evaluate((element, at) => element.shadowRoot!.elementFromPoint(at.x, at.y)!.closest('.map-limits'), middle)).toBeNull();
  await page.mouse.click(middle.x, middle.y);
  await expect(bedroom).toHaveAttribute('aria-pressed', 'true');
});

test('zones past the map are drawn to the edge of its frame and widen nothing', { tag: '@phone' }, async ({ page }) => {
  /** The drawing has the box of the view, and the page is no wider than the screen. */
  const expectInFrame = async (map: Locator) => {
    await expect
      .poll(async () => {
        const [drawing, view] = [await box(map.locator('.map-limits')), await box(map.locator('.map-view'))];
        return Math.max(
          Math.abs(drawing.x - view.x),
          Math.abs(drawing.y - view.y),
          Math.abs(drawing.width - view.width),
          Math.abs(drawing.height - view.height),
        );
      })
      .toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  };
  await page.setViewportSize({ width: 320, height: 700 });
  const card = await openDemo(page, { state: 'limits-past-map' });
  const layers = card.getByRole('button', { name: 'Map layers' });
  await layers.click();
  await card.getByRole('switch', { name: 'No-go zones and walls' }).click();
  await layers.click();
  const map = card.locator('.map-frame');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await expectInFrame(map);
  }
  // The zone that ends at 1.15 of the picture stands past it.
  const zone = map.locator('.limit.no_go').nth(2);
  const [line, picture] = [await box(zone.locator('.limit-line')), await box(mapOf(map))];
  expect(line.x + line.width).toBeGreaterThan(picture.x + picture.width + 10);
  await card.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await card.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expectInFrame(map);
  // Full screen, where zones are drawn.
  await chooseArea(card, 'Zones');
  await card.getByRole('button', { name: 'Add zone' }).click();
  await expectInFrame(card.getByRole('dialog').locator('.map-frame'));
});
