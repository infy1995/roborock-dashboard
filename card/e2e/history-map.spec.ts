// The map of a past clean in History, in the panel view of Home Assistant and in
// a narrow card: in a panel view it fills Stage and stays in view while the clean
// scrolls beside or under it, and the wheel over it zooms, as on "Now"; in a
// narrow card it is above the facts, the page scrolls and Ctrl with the wheel
// zooms; a tap on a pin hits the pin. Conditions of what it shows (which map,
// which reason) are unit tests.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, loadedMap, openDemo, openTab, RECORDED_AT, setNarrow, sticking, test, mapOf } from './card';

/**
 * The row of the demo, newest first, of the clean with obstacles on its map: the
 * whole home, the day before the newest.
 */
const ROW = 1;
/** One whose map the demo has as a picture only, as every map from before 0.22.0. */
const OLD_ROW = 4;

type Where = 'panel' | 'narrow';

/** Opens a clean of the demo's `past-map` scenario in History and waits for its map. */
async function openClean(page: Page, where: Where) {
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page, {
    state: 'past-map',
    view: where === 'panel' ? 'panel' : 'card',
  });
  if (where === 'narrow') {
    await setNarrow(page, card);
  }
  await openTab(card, 'History');
  await card.locator('.record').nth(ROW).click();
  await loadedMap(card.locator('.past-map'));
  // Its seven obstacles, three of which lie close enough to share a pin.
  await expect(card.locator('.past-map .map-pin')).toHaveCount(5);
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

/** The box that scrolls the clean in a panel view: the zone Details. */
const cleanBox = (card: Locator) => card.locator('.zones-history > .zone-details');

const zoomOf = (card: Locator) =>
  card.locator('.past-map .map-zoom').evaluate((layer: HTMLElement) => layer.style.transform);

test('in a fixed view the map stays in view while the clean scrolls, the wheel over it zooms', {
  tag: '@desktop',
}, async ({ page }) => {
  // Low enough that the heading and the facts do not fit under the map: they
  // scroll with the timeline in the third column (cramped).
  await page.setViewportSize({ width: 1440, height: 700 });
  const card = await openClean(page, 'panel');
  const view = card.locator('.past-map .map-view');
  await expect(view).toBeInViewport({ ratio: 1 });
  // No box that scrolls holds the map; the clean is the region "Clean" beside it.
  expect(await scrollBoxes(card)).toEqual([]);
  const clean = card.getByRole('region', { name: 'Clean', exact: true });
  await expect(clean).toHaveClass('zone-details cramped');
  expect(await clean.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  const map = (await view.boundingBox())!;
  // The wheel over the clean scrolls it; the map does not move.
  const facts = (await card.locator('.clean-facts').boundingBox())!;
  await page.mouse.move(facts.x + facts.width / 2, facts.y + 40);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => cleanBox(card).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await view.boundingBox()).toEqual(map);
  // The wheel over the map zooms it, as on "Now"; the clean stays where it was.
  const at = await cleanBox(card).evaluate((element) => element.scrollTop);
  const whole = await zoomOf(card);
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
  await page.mouse.wheel(0, -200);
  await expect.poll(() => zoomOf(card)).not.toBe(whole);
  expect(await cleanBox(card).evaluate((element) => element.scrollTop)).toBe(at);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('the map of a new clean is drawn, that of an old one is its picture, and nothing moves between them', {
  tag: '@desktop',
}, async ({ page }) => {
  const card = await openClean(page, 'panel');
  const map = mapOf(card.locator('.past-map'));
  await expect(map).toHaveJSProperty('tagName', 'svg');
  // Where the frame is in every picture that the browser paints of a clean. Stage is not as high
  // for each clean, so each is looked at by itself.
  const watch = () =>
    card.evaluate((host) => {
      const seen = new Set<string>();
      const left = host.shadowRoot!.querySelector('.clean-head')!.textContent;
      const painted = () => {
        const past = host.shadowRoot!.querySelector('.past-map');
        if (past && host.shadowRoot!.querySelector('.clean-head')?.textContent !== left) {
          const { x, y, width, height } = past.querySelector('.map-frame')?.getBoundingClientRect() ?? new DOMRect();
          seen.add([x, y, width, height].map(Math.round).join(' '));
        }
        requestAnimationFrame(() => setTimeout(painted));
      };
      painted();
      Object.assign(window, { seen });
    });
  const places = () => page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]);
  await watch();
  // The clean that is older than those whose files hold a plan.
  await card.locator('.record').nth(OLD_ROW).click();
  await expect(map).toHaveJSProperty('tagName', 'IMG');
  await loadedMap(card.locator('.past-map'));
  await drawn(page);
  expect(await places()).toHaveLength(1);
  await watch();
  await card.locator('.record').nth(0).click();
  await expect(map).toHaveJSProperty('tagName', 'svg');
  await drawn(page);
  expect(await places()).toHaveLength(1);
});

test('on a phone nothing below the map of a clean moves as its drawing comes with a legend', { tag: '@phone' }, async ({ page }) => {
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page, { state: 'past-map' });
  await setNarrow(page, card);
  await openTab(card, 'History');
  // Another map first: the shape of the first one of the page is not known before it.
  await card.locator('.record').nth(0).click();
  await loadedMap(card.locator('.past-map'));
  await card.locator('.back').click();
  await card.evaluate((host) => {
    const seen = new Set<string>();
    const painted = () => {
      const [head, map] = ['.clean-head', '.past-map'].map((one) => host.shadowRoot!.querySelector(one)?.getBoundingClientRect());
      if (head && map) {
        seen.add([head.top - map.top, map.height].map(Math.round).join(' '));
      }
      requestAnimationFrame(() => setTimeout(painted));
    };
    painted();
    Object.assign(window, { seen });
  });
  await card.locator('.record').nth(ROW).click();
  await expect(card.locator('.past-map > .map-legend')).toBeVisible();
  await drawn(page);
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toHaveLength(1);
  // The legend stands under the map, not on it.
  const view = await card.locator('.past-map .map-view').evaluate((one) => one.getBoundingClientRect().top + one.clientHeight);
  expect((await card.locator('.past-map > .map-legend').boundingBox())!.y).toBeCloseTo(view + 8, 0);
});

// The map fills Stage: in three columns and in the side column it touches its
// top and bottom (or, where it is wider than high, its sides); without a map
// frame the line stands at the top of Stage and the clean takes its place.
for (const size of [
  { width: 1440, height: 900 },
  { width: 900, height: 1000 },
]) {
  test(`the map fills Stage without an empty band, or its line stands at the top of it (${size.width} x ${size.height})`, {
    tag: '@desktop',
  }, async ({ page }) => {
    await page.setViewportSize(size);
    // Not by its pins: on a map that does not fill Stage they join into fewer.
    await page.clock.setFixedTime(RECORDED_AT);
    const card = await openDemo(page, { state: 'past-map', view: 'panel' });
    await openTab(card, 'History');
    await loadedMap(card.locator('.past-map'));
    await drawn(page);
    const stage = (await card.locator('.zone-stage').boundingBox())!;
    // Its content: in the side column 8 px at the right are kept for the pins.
    const inner = await card
      .locator('.zone-stage')
      .evaluate((element) => element.clientWidth - Number.parseFloat(getComputedStyle(element).paddingInlineEnd));
    const view = (await card.locator('.past-map .map-view').boundingBox())!;
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    // The view of the map is the whole of Stage, in both directions.
    expect(
      [near(view.x, stage.x), near(view.y, stage.y), near(view.width, inner), near(view.height, stage.height)],
      JSON.stringify({ stage, inner, view }),
    ).toEqual([true, true, true, true]);
    // A clean without a kept map: only the line, at the top.
    await page.clock.setFixedTime(RECORDED_AT);
    const none = await openDemo(page, { state: 'no-map', view: 'panel' });
    await openTab(none, 'History');
    await expect(none.locator('.clean-facts')).toBeVisible();
    const line = (await none.locator('.zone-stage > .past-map').boundingBox())!;
    const lineZone = (await none.locator('.zone-stage').boundingBox())!;
    expect(near(line.y, lineZone.y)).toBe(true);
    expect(line.height).toBeLessThan(80);
    // The clean right under the line, with no empty band between them: Details
    // in the side column; in three columns the heading (Details has no box),
    // then the facts, as high as their content, not stretched over the rest of
    // the column.
    if (size.width === 900) {
      const details = (await none.locator('.zone-details').boundingBox())!;
      expect(details.y - (lineZone.y + lineZone.height)).toBeCloseTo(16, 0);
      expect(lineZone.height).toBeLessThan(80);
    } else {
      const head = (await none.locator('.zone-details > .clean-head').boundingBox())!;
      expect(head.y - (line.y + line.height)).toBeCloseTo(12, 0);
      const facts = none.locator('.zone-details > .clean-facts');
      const filled = await facts.evaluate(
        (section) =>
          section.lastElementChild!.getBoundingClientRect().bottom +
          Number.parseFloat(getComputedStyle(section).paddingBottom) -
          section.getBoundingClientRect().bottom,
      );
      expect(Math.abs(filled)).toBeLessThanOrEqual(1);
    }
  });
}

test('the map of a clean in a narrow card is in view, the page scrolls, the wheel scrolls it and Ctrl zooms', {
  tag: '@desktop',
}, async ({ page }) => {
  const scrolled = () => page.evaluate(() => window.scrollY);
  const card = await openClean(page, 'narrow');
  await expect(card.locator('.past-map .map-view')).toBeInViewport({ ratio: 1 });
  // The map is not a box that scrolls: the page is.
  expect(await scrollBoxes(card)).toEqual([]);
  const before = await scrolled();
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(true);
  const view = (await card.locator('.past-map .map-view').boundingBox())!;
  const whole = await zoomOf(card);
  // The wheel over the map, near its top: it scrolls and does not zoom, and what
  // is under the pointer stays the map.
  await page.mouse.move(view.x + view.width / 2, view.y + 80);
  await page.mouse.wheel(0, 120);
  await expect.poll(scrolled).toBeGreaterThan(before);
  expect(await zoomOf(card)).toBe(whole);
  // With Ctrl it zooms in, and the page stays where it was.
  const at = await scrolled();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(card)).not.toBe(whole);
  expect(await scrolled()).toBe(at);
});

for (const where of ['panel', 'narrow'] as const) {
  test.describe(`the map of a clean in ${where === 'panel' ? 'the panel view' : 'a narrow card'}`, {
    tag: '@desktop',
  }, () => {

    test('a tap on a pin hits the pin and shows its saved photo with star and delete, or says there is none', async ({
      page,
    }) => {
      const card = await openClean(page, where);
      const dialog = card.locator('dialog.media-viewer');
      const pin = (name: RegExp) =>
        card.locator('.past-map .map-pin').and(card.getByRole('button', { name }));
      // `click` waits until the pin is what the click would reach.
      await pin(/^Fabric/).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading')).toHaveText('Fabric');
      const photo = dialog.locator('.viewer-picture img');
      await expect(photo).toHaveJSProperty('complete', true);
      expect(await photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      // Its photo is saved: it can be starred and deleted here as in Photos.
      await expect(dialog.getByRole('button', { name: 'Add to favorites' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Delete' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await pin(/^Power strip/).click();
      await expect(dialog.locator('.viewer-message')).toHaveText('No photo');
      await expect(dialog.locator('.viewer-actions')).toHaveCount(0);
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
    const pin = card.locator('.past-map .map-pin').and(card.getByRole('button', { name: /^Plant/ }));
    await expect(pin).toHaveCount(1);
    // The map fills Stage now, so no pin of the demo lies at its edge: this one
    // is moved to the top left corner of the picture, a little beyond the whole map.
    await pin.evaluate((element: HTMLElement) => {
      element.style.setProperty('--x', '0');
      element.style.setProperty('--y', '0');
    });
    await drawn(page);
    const box = (await pin.boundingBox())!;
    const picture = (await mapOf(card.locator('.past-map')).boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - picture.x)).toBeLessThanOrEqual(2);
    // What is at the left of the head and at its top, where the panel (which
    // scrolls in a fixed view) or the card would cut the pin off, is the pin.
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

// Low enough that the heading and the facts do not fit under the map: the clean
// scrolls beside the map, and nothing, the buttons on the map included, is cut off.
test.describe('a low wide panel view with a map', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 1440, height: 660 } });

  test('keeps the whole map and its buttons in view, and the clean scrolls beside it', async ({ page }) => {
    const card = await openClean(page, 'panel');
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(
      false,
    );
    // No box that scrolls around the map; the list and the clean are the regions.
    expect(await scrollBoxes(card)).toEqual([]);
    await expect(card.getByRole('region')).toHaveCount(2);
    await expect(card.getByRole('region', { name: 'List of cleans', exact: true })).toHaveCount(1);
    await expect(card.getByRole('region', { name: 'Clean', exact: true })).toHaveClass('zone-details cramped');
    expect(await cleanBox(card).evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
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

// The line and its button stand in Stage over the heading of the clean: the layout of the fixed view measures them.
test('a past map that is not loaded yet has its button over the clean in a panel view, and keeps the focus as the map comes', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page, { state: 'past-map-pending', view: 'panel' });
  await openTab(card, 'History');
  // The newest clean is shown by itself, so nobody asked for its map.
  const button = card.getByRole('button', { name: 'Load the map' });
  const line = card.locator('.zone-stage .no-map');
  await expect(line).toHaveText('The map of this clean is not loaded yet.');
  await drawn(page);
  const boxes = async () => Promise.all([line, button, card.locator('.zone-details > .clean-head')].map(async (one) => (await one.boundingBox())!));
  const [words, pill, head] = await boxes();
  expect(pill.y).toBeGreaterThanOrEqual(words.y + words.height);
  expect(head.y).toBeGreaterThanOrEqual(pill.y + pill.height + 8);
  expect(pill.width).toBeLessThan(words.width);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(card.locator('.past-map img.map')).toBeVisible();
  await expect(card.locator('.past-map .map-view')).toBeFocused();
});
