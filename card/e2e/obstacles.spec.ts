// The obstacles on the map of "Now": a pin on the spot of each, which keeps its
// size at any zoom, and the view of one with its photo, which a tap opens. The
// demo's obstacles lie at made-up places of the drawn map; their photos are
// drawings.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import { drawn, expect, loadedMap, openDemo, resize, test } from './card';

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
  chair: 'Easily trapped furniture, accuracy 58%',
  hanger: 'Hanger, accuracy 61%',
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

/** Where on the page a spot of the picture is drawn. */
async function spot(card: Locator, at: { x: number; y: number }) {
  const image = await box(card.locator('img.map'));
  return { x: image.x + (at.x / 520) * image.width, y: image.y + (at.y / 480) * image.height };
}

/**
 * The clean ends, and core tells nothing of the vacuum: without tiles the map of
 * a large panel has all but the column of the last clean, as large as it gets.
 */
async function withoutTiles(page: Page, card: Locator) {
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await card.evaluate((element: RoborockDashboardCard) => {
    const hass = element.hass!;
    element.hass = { ...hass, entities: { 'vacuum.demo_robot': hass.entities['vacuum.demo_robot'] } };
  });
  await expect(card.locator('.this-clean, .station, .parts')).toHaveCount(0);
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
    expect(Math.abs((await glyphPart()) - part)).toBeLessThan(0.01);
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
  await past.getByRole('button', { name: 'History', exact: true }).click();
  await expect(past.locator('.past-map .map-pin').first()).toBeVisible();
  expect(await reach(past)).toBe('-16px');
  const none = await openDemo(page, { state: 'no-map', view: 'panel' });
  await none.getByRole('button', { name: 'History', exact: true }).click();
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
  const scale = pin(card, 'scale');
  await scale.evaluate((element: HTMLElement, at) => {
    const root = element.getRootNode() as ShadowRoot;
    const picture = root.querySelector('img.map')!.getBoundingClientRect();
    // Its tip a little below the middle of the button, its head over it.
    element.style.setProperty('--x', String((at.x - picture.x) / picture.width));
    element.style.setProperty('--y', String((at.y + 10 - picture.y) / picture.height));
  }, middle);
  await scale.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  expect(await focused(card)).toBe(NAMES.scale);
  const there = await card.evaluate(
    (host, at) => host.shadowRoot!.elementFromPoint(at.x, at.y)?.closest('button')?.getAttribute(
      'aria-label',
    ),
    middle,
  );
  expect(there).toBe('Show the whole map');
});

test('obstacles close together share a pin until the map is zoomed in', async ({ page }) => {
  const card = await openObstacles(page);
  await expect(pin(card, 'both')).toHaveCount(1);
  await expect(pin(card, 'both')).toHaveText('3');
  await expect(pin(card, 'pet')).toHaveCount(0);
  for (let press = 0; press < 4; press += 1) {
    await zoomIn(card);
  }
  await expect(pin(card, 'pet')).toHaveCount(1);
  await expect(pin(card, 'waste')).toHaveCount(1);
  await expect(pin(card, 'hanger')).toHaveCount(1);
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

  test('steps through the obstacles of a shared pin', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'both').click();
    const dialog = view(card);
    await expect(dialog.getByRole('heading')).toHaveText('Pet');
    await expect(dialog.locator('.viewer-position')).toHaveText('1 of 3');
    await afterOpening(page);
    await dialog.getByRole('button', { name: 'Next photo' }).click();
    await expect(dialog.getByRole('heading')).toHaveText('Pet waste');
    await expect(dialog.locator('.viewer-position')).toHaveText('2 of 3');
    await expect(dialog.locator('.viewer-picture img')).toHaveJSProperty('complete', true);
    // Quick clicks one after another all count, also those the browser counts
    // as a double click.
    await dialog.getByRole('button', { name: 'Previous photo' }).click();
    await dialog.getByRole('button', { name: 'Next photo' }).dblclick();
    await expect(dialog.getByRole('heading')).toHaveText('Hanger');
    await expect(dialog.locator('.viewer-position')).toHaveText('3 of 3');
  });

  test('the second click of a double click that opened the view does nothing in it', async ({
    page,
  }) => {
    await page.clock.install();
    const card = await openObstacles(page);
    const dialog = view(card);
    await pause(page);
    // The second click comes where the button is, before the view opened long.
    await pin(card, 'both').click();
    const next = await box(dialog.getByRole('button', { name: 'Next photo' }));
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    await expect(dialog.locator('.viewer-position')).toHaveText('1 of 3');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await pin(card, 'both').click();
    const close = await box(dialog.getByRole('button', { name: 'Close' }));
    await page.mouse.click(close.x + close.width / 2, close.y + close.height / 2);
    await expect(dialog).toBeVisible();
    // A while later, a click counts (where the button is then: the answers that
    // came meanwhile may have moved it).
    await page.clock.runFor(PAST_QUICK);
    const later = await box(dialog.getByRole('button', { name: 'Next photo' }));
    await page.mouse.click(later.x + later.width / 2, later.y + later.height / 2);
    await expect(dialog.locator('.viewer-position')).toHaveText('2 of 3');
  });

  test('a pin with the focus keeps it when it moves above the others', async ({ page }) => {
    const card = await openObstacles(page);
    const update = () =>
      page.locator('#next').evaluate((next: HTMLButtonElement) => next.click());
    // The clean ends; the one after has the wire further up, on the same map.
    await update();
    await expect(card.locator('.state-pill')).toHaveText('Docked');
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
    await expect(card.locator('.state-pill')).toHaveText('Docked');
    await loadedMap(card);
    await expect.poll(() => focused(card)).toBe(NAMES.wire);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });

  test('a pin with the focus does not take it back after the card was scrolled away', async ({
    page,
  }) => {
    const card = await openObstacles(page);
    // Room below the card to scroll it out of view.
    await page.evaluate(() => {
      const room = document.body.appendChild(document.createElement('div'));
      room.style.height = '4000px';
    });
    await pin(card, 'wire').focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(card.locator('img.map')).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await loadedMap(card);
    await expect(pin(card, 'wire')).toHaveCount(1);
    await drawn(page);
    expect(await focused(card)).toBeNull();
  });

  test('a pin with the focus does not take it back after the tab was hidden', async ({
    page,
  }) => {
    const card = await openObstacles(page);
    await pin(card, 'wire').focus();
    const tab = (state: 'hidden' | 'visible') =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', { value, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await tab('hidden');
    await expect(card.locator('img.map')).toHaveCount(0);
    await tab('visible');
    await loadedMap(card);
    await expect(pin(card, 'wire')).toHaveCount(1);
    await drawn(page);
    expect(await focused(card)).toBeNull();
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

  test('a pin with the focus that another takes in gives it to that one', async ({ page }) => {
    const card = await openObstacles(page);
    for (let press = 0; press < 4; press += 1) {
      await zoomIn(card);
    }
    await expect(pin(card, 'waste')).toHaveCount(1);
    await pin(card, 'waste').focus();
    // The whole map again, without moving the focus: the pet's pin takes in the
    // waste, whose own pin goes.
    await card
      .getByRole('button', { name: 'Show the whole map', exact: true })
      .dispatchEvent('click');
    await expect(pin(card, 'both')).toHaveCount(1);
    await expect.poll(() => focused(card)).toBe(NAMES.both);
  });

  test('a pin the user left does not take the focus back when it goes', async ({ page }) => {
    const card = await openObstacles(page);
    for (let press = 0; press < 4; press += 1) {
      await zoomIn(card);
    }
    await pin(card, 'waste').focus();
    // A click beside the card leaves the pin.
    await page.mouse.click(5, 300);
    expect(await focused(card)).toBeNull();
    await card
      .getByRole('button', { name: 'Show the whole map', exact: true })
      .dispatchEvent('click');
    await expect(pin(card, 'both')).toHaveCount(1);
    await drawn(page);
    expect(await focused(card)).toBeNull();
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
    await expect(card.locator('.state-pill')).toHaveText('Docked');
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

  test('stays closed when new data comes before it says it closed', async ({ page }) => {
    const card = await openObstacles(page);
    await pin(card, 'wire').click();
    await expect(view(card)).toBeVisible();
    // Closed, and the switch of the demo at once: the card is drawn again before
    // the dialog's close event comes.
    await card.evaluate((host) => {
      host.shadowRoot!.querySelector('dialog')!.close();
      document.querySelector<HTMLButtonElement>('#next')!.click();
    });
    await expect(card.locator('.state-pill')).toHaveText('Docked');
    await drawn(page);
    await expect(view(card)).toBeHidden();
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
    // With the focus on a pin, to see its ring.
    await pin(card, 'scale').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const map = await box(card.locator('.map-view'));
    // With room above the map and beside it, where the pins at its edges stand.
    const left = Math.max(0, map.x - 24);
    const around = {
      x: left,
      y: map.y - 48,
      width: Math.min(map.width + 48, page.viewportSize()!.width - left),
      height: map.height + 56,
    };
    await page.screenshot({ path: name('pins'), clip: around });
    for (let press = 0; press < 3; press += 1) {
      await zoomIn(card);
    }
    await drawn(page);
    await page.screenshot({ path: name('pins-zoomed'), clip: around });
    await card.getByRole('button', { name: 'Show the whole map', exact: true }).click();
    await pin(card, 'both').click();
    await expect(view(card).locator('.viewer-picture img')).toHaveJSProperty('complete', true);
    // A saved photo, with its pills, and the strip of the three.
    await expect(view(card).getByRole('button', { name: 'Add to favorites' })).toBeVisible();
    await drawn(page);
    await page.screenshot({ path: name('view') });
    await page.keyboard.press('Escape');
    await pin(card, 'shoe').click();
    await expect(view(card).locator('.viewer-message')).toHaveText(
      'The vacuum is busy, try again',
    );
    await page.screenshot({ path: name('view-busy') });
  });
}

test.describe('pictures of the pins by the size of the map', { tag: '@desktop' }, () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`in a card as wide as a section and on a wide panel, ${theme}`, async ({
      page,
    }, testInfo) => {
      const name = (what: string) =>
        `e2e-screenshots/${testInfo.project.name}-obstacles-${theme}-${what}.png`;
      const card = await openObstacles(page, { theme });
      await resize(page, 500);
      await expect.poll(async () => (await box(pin(card, 'wire'))).width).toBe(32);
      const map = await box(card.locator('.map-view'));
      await page.screenshot({
        path: name('section'),
        clip: { x: map.x - 24, y: map.y - 48, width: map.width + 48, height: map.height + 56 },
      });
      await page.setViewportSize({ width: 2560, height: 1300 });
      const panel = await openObstacles(page, { theme, view: 'panel' });
      await withoutTiles(page, panel);
      await expect
        .poll(async () => (await box(pin(panel, 'wire'))).width)
        .toBeGreaterThan(40);
      await page.screenshot({ path: name('panel-2560') });
    });
  }
});
