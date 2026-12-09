// The map of a past clean in History, in the panel view of Home Assistant and in
// a narrow card: in view above the facts, in one scrolling box with them, the
// wheel scrolling that box and Ctrl with the wheel zooming, a tap on a pin hitting
// the pin. Conditions of what it shows (which map, which reason) are unit tests.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, openDemo, setNarrow, sticking, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** The row of the demo, newest first, that a narrow card opens. */
const ROW = 3;

type Where = 'panel' | 'narrow';

/** Opens a clean of the demo's `past-map` scenario in History and waits for its map. */
async function openClean(page: Page, where: Where) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, {
    state: 'past-map',
    view: where === 'panel' ? 'panel' : 'card',
  });
  if (where === 'narrow') {
    await setNarrow(page, card);
  }
  await card.getByRole('button', { name: 'History', exact: true }).click();
  if (where === 'narrow') {
    await card.locator('.record').nth(ROW).click();
  }
  // The clean in the panel view is the newest one, shown without being opened.
  await expect(card.locator('.past-map img.map')).toHaveJSProperty('naturalWidth', 800);
  await expect(card.locator('.past-map .map-pin')).toHaveCount(4);
  await drawn(page);
  return card;
}

/** The boxes around the map that have a scrollbar: what the wheel can move. */
const scrollBoxes = (card: Locator) =>
  card.evaluate((host) => {
    const found: string[] = [];
    // Up the card from the map (all of it is in one shadow root).
    for (
      let element = host.shadowRoot!.querySelector('.past-map')!.parentElement;
      element;
      element = element.parentElement
    ) {
      const style = getComputedStyle(element);
      if (['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight) {
        found.push(element.className);
      }
    }
    return found;
  });

/** Where the page or the box that scrolls the clean is scrolled to. */
const scrolled = (page: Page, card: Locator, where: Where) =>
  where === 'panel'
    ? card.locator('.clean').evaluate((element) => element.scrollTop)
    : page.evaluate(() => window.scrollY);

const zoomOf = (card: Locator) =>
  card.locator('.past-map .map-zoom').evaluate((layer: HTMLElement) => layer.style.transform);

for (const where of ['panel', 'narrow'] as const) {
  test.describe(`the map of a clean in ${where === 'panel' ? 'the panel view' : 'a narrow card'}`, {
    tag: '@desktop',
  }, () => {
    test('is in view, has one scrolling box, the wheel scrolls it and Ctrl zooms', async ({
      page,
    }) => {
      const card = await openClean(page, where);
      await expect(card.locator('.past-map .map-view')).toBeInViewport({ ratio: 1 });
      // The map is not a box that scrolls: in the panel view the clean is the one,
      // in a narrow card the page is.
      expect(await scrollBoxes(card)).toEqual(where === 'panel' ? ['clean'] : []);
      const before = await scrolled(page, card, where);
      expect(
        where === 'panel'
          ? await card.locator('.clean').evaluate((e) => e.scrollHeight > e.clientHeight)
          : await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight),
      ).toBe(true);
      const view = (await card.locator('.past-map .map-view').boundingBox())!;
      const whole = await zoomOf(card);
      // The wheel over the map, near its top: it scrolls and does not zoom, and what
      // is under the pointer stays the map.
      await page.mouse.move(view.x + view.width / 2, view.y + 80);
      await page.mouse.wheel(0, 120);
      await expect.poll(() => scrolled(page, card, where)).toBeGreaterThan(before);
      expect(await zoomOf(card)).toBe(whole);
      // With Ctrl it zooms in, and the clean stays where it was.
      const at = await scrolled(page, card, where);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -200);
      await page.keyboard.up('Control');
      await expect.poll(() => zoomOf(card)).not.toBe(whole);
      expect(await scrolled(page, card, where)).toBe(at);
    });

    test('a tap on a pin hits the pin and shows its photo or says there is none', async ({
      page,
    }) => {
      const card = await openClean(page, where);
      const dialog = card.locator('dialog.obstacle-dialog');
      const pin = (name: RegExp) =>
        card.locator('.past-map .map-pin').and(card.getByRole('button', { name }));
      // `click` waits until the pin is what the click would reach.
      await pin(/^Pet/).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading')).toHaveText('Pet');
      const photo = dialog.locator('.obstacle-frame img');
      await expect(photo).toHaveJSProperty('complete', true);
      expect(await photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await pin(/^Wire/).click();
      await expect(dialog.locator('.obstacle-message')).toHaveText('No photo');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });
  });
}

for (const where of ['panel', 'narrow'] as const) {
  test(`a pin at the edge of the map is not cut off in ${where === 'panel' ? 'the panel view' : 'a narrow card'}`, {
    tag: '@desktop',
  }, async ({ page }) => {
    const card = await openClean(page, where);
    const pin = card.locator('.past-map .map-pin').and(card.getByRole('button', { name: /^Plastic bag|^Obstacle/ }));
    await expect(pin).toHaveCount(1);
    const box = (await pin.boundingBox())!;
    // What is at the left of the head and at its top, where the box that scrolls the
    // clean would cut the pin off, is the pin.
    const hits = await pin.evaluate(
      (element, at) => {
        const root = element.getRootNode() as ShadowRoot;
        return at.map(([x, y]) => root.elementFromPoint(x, y)?.closest('.map-pin') === element);
      },
      [
        [box.x + 3, box.y + (box.height * 16) / 42],
        [box.x + box.width / 2, box.y + 3],
      ],
    );
    expect(hits).toEqual([true, true]);
  });
}

// Low enough that the facts and the timeline do not fit under the map: the clean
// scrolls as one box and nothing, the buttons on the map included, is cut off.
test.describe('a low wide panel view with a map', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 1440, height: 540 } });

  test('has one scrolling box and the whole map with its buttons in view', async ({ page }) => {
    const card = await openClean(page, 'panel');
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(
      false,
    );
    expect(await scrollBoxes(card)).toEqual(['clean']);
    await expect(card.getByRole('region')).toHaveCount(2);
    await expect(card.getByRole('region', { name: 'Clean', exact: true })).toHaveCount(1);
    await expect(card.locator('.past-map .map-view')).toBeInViewport({ ratio: 1 });
    // The three zoom buttons: a loop over none would pass without checking anything.
    const controls = card.locator('.past-map .map-controls button');
    await expect(controls).toHaveCount(3);
    for (const button of await controls.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    expect(await sticking(card)).toEqual([]);
  });
});
