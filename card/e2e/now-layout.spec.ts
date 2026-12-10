// The columns of "Now": from 1300 px of content (`full`) the tiles left of the map and the
// clean right of it, in at most 100rem in the middle; below that the map beside
// the clean with the tiles under it, and in a narrow card all stacked. The demo's
// vacuum has values of core for every tile.
import type { Locator, Page } from '@playwright/test';
import {
  drawn,
  expect,
  expectColour,
  expectWarningInk,
  loadedMap,
  openDemo,
  setWidth,
  shot,
  sticking,
  test,
  withoutContainerUnits,
} from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

/** The columns of a wide card: the tiles, the clean beside the map, and the gap. */
const TILES = 288;
const SIDE = 352;
const GAP = 16;
/** The gap of the boards between the header and the tabs, and the tabs and the first block. */
const TOP = 12;

const box = async (found: Locator) => (await found.boundingBox())!;
const clean = (card: Locator) => card.locator('.now-columns > .steps, .now-columns > .beside');
const tiles = (card: Locator) => card.locator('.now-columns > .tiles');
const map = (card: Locator) => card.locator('.now-columns > .map-frame');

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);
const overflows = (region: Locator) =>
  region.evaluate((element) => element.scrollHeight > element.clientHeight);
const sideways = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollWidth > innerWidth);

async function open(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, params);
  await loadedMap(card);
  await expect(tiles(card).locator('.tile').first()).toBeVisible();
  return card;
}

/**
 * Tiles (under the warnings, if any), map and clean side by side in this order,
 * the clean 22rem and the tiles 18rem.
 */
async function expectThreeColumns(card: Locator) {
  await expect(async () => {
    const [left, middle, right] = await Promise.all([box(tiles(card)), box(map(card)), box(clean(card))]);
    const top = await box(card.locator('.now-columns > :is(.now-warnings, .tiles)').first());
    expect(left.width).toBe(TILES);
    expect(right.width).toBe(SIDE);
    expect(Math.abs(middle.x - (left.x + TILES + GAP))).toBeLessThanOrEqual(1);
    expect(Math.abs(right.x - (middle.x + middle.width + GAP))).toBeLessThanOrEqual(1);
    // All three start at the same top.
    expect(Math.abs(top.y - middle.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(middle.y - right.y)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5000 });
}

/** The map left, the clean right of it, and the tiles below the clean in its column. */
async function expectTwoColumns(card: Locator, side: number) {
  await expect(async () => {
    const [frame, beside, under] = await Promise.all([box(map(card)), box(clean(card)), box(tiles(card))]);
    expect(beside.x).toBeGreaterThanOrEqual(frame.x + frame.width);
    expect(Math.abs(beside.width - side)).toBeLessThanOrEqual(1);
    expect(under.x).toBe(beside.x);
    expect(under.width).toBe(beside.width);
    expect(Math.abs(under.y - (beside.y + beside.height + GAP))).toBeLessThanOrEqual(1);
    expect(frame.y + frame.height).toBeGreaterThan(beside.y);
    // The map and the column beside it start at the same top.
    const first = await box(card.locator('.now-columns > :is(.now-warnings, .steps, .beside)').first());
    expect(Math.abs(first.y - frame.y)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5000 });
}

test.describe('three columns on a large panel view', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 2400, height: 1250 } });

  for (const state of ['idle', 'cleaning'] as const) {
    test(`tiles, map and clean, ${state}`, async ({ page }, testInfo) => {
      const card = await open(page, { view: 'panel', state });
      await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
      await expectThreeColumns(card);
      // At most 100rem in the middle of the panel, the heading with it.
      const panel = await box(card.locator('.panel'));
      const columns = await box(card.locator('.now-columns'));
      expect(columns.width).toBe(1600);
      expect(Math.abs(columns.x - panel.x - (panel.width - 1600) / 2)).toBeLessThanOrEqual(1);
      // The heading of a clean in progress (a docked Now has none) is as wide.
      if (state === 'cleaning') {
        expect((await box(card.locator('.panel > h2'))).x).toBe(columns.x);
      }
      // Each scrolls alone; the page does not.
      expect(await pageScrolls(page)).toBe(false);
      await expect(card.getByRole('region', { name: 'Vacuum and dock', exact: true })).toBeVisible();
      expect(await sticking(card)).toEqual([]);
      await shot(card, testInfo, `now-three-columns-${state}`);
    });
  }

  test('the keyboard goes from the map to the clean, then to the tiles', async ({ page }) => {
    const card = await open(page, { view: 'panel', state: 'idle' });
    await expectThreeColumns(card);
    // From the last tab past the warnings, which never scroll on their own, into
    // the map, which is not on the left.
    await expect(warningsOf(card)).toBeVisible();
    await card.getByRole('button', { name: 'History', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect
      .poll(() =>
        card.evaluate((host) => !!host.shadowRoot!.activeElement?.closest('.map-frame')),
      )
      .toBe(true);
    // From the last clean before the last one to the tiles, and back.
    await card.locator('.previous-clean').last().focus();
    await page.keyboard.press('Tab');
    const region = card.getByRole('region', { name: 'Vacuum and dock', exact: true });
    await expect(region).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(card.locator('.previous-clean').last()).toBeFocused();
  });

  test('the pins and the zoom of the map work in the middle', async ({ page }) => {
    const card = await open(page, { view: 'panel', state: 'obstacles' });
    await expectThreeColumns(card);
    const layer = card.locator('.map-zoom');
    const before = await layer.evaluate((element: HTMLElement) => element.style.transform);
    await card.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect
      .poll(() => layer.evaluate((element: HTMLElement) => element.style.transform))
      .not.toBe(before);
    await card.getByRole('button', { name: 'Show the whole map', exact: true }).click();
    await card.locator('.map-pin').and(card.getByRole('button', { name: 'Wire', exact: true })).click();
    const view = card.locator('dialog.obstacle-dialog');
    await expect(view).toBeVisible();
    await expect(view.getByRole('heading', { level: 2 })).toHaveText('Wire');
  });
});

test.describe('the last clean in three columns', { tag: '@desktop' }, () => {
  test('keeps the cleans before it and the totals in place when its steps open', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 1250 });
    const card = await open(page, { view: 'panel', state: 'long-clean' });
    await expectThreeColumns(card);
    const earlier = card.locator('.beside .previous-cleans');
    const totals = card.locator('.beside .totals');
    const before = [await box(earlier), await box(totals)];
    // At the bottom of the column.
    const column = await box(clean(card));
    expect(Math.abs(before[1].y + before[1].height - (column.y + column.height))).toBeLessThanOrEqual(17);
    await card.getByRole('button', { name: 'Show earlier', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Hide earlier', exact: true })).toBeVisible();
    expect([await box(earlier), await box(totals)]).toEqual(before);
    // The steps scroll on their own between them, reached by the keyboard.
    const steps = card.getByRole('region', { name: 'Steps of the last clean', exact: true });
    expect(await overflows(steps)).toBe(true);
    await steps.focus();
    await expect(steps).toBeFocused();
    await steps.hover();
    await page.mouse.wheel(0, 10000);
    await expect(steps.locator('.step').last()).toBeInViewport({ ratio: 1 });
    expect(await pageScrolls(page)).toBe(false);
  });

  test('scrolls as a whole in a low window, with nothing out of reach', async ({ page }) => {
    await page.setViewportSize({ width: 2400, height: 560 });
    const card = await open(page, { view: 'panel', state: 'long-clean' });
    await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
    await card.getByRole('button', { name: 'Show earlier', exact: true }).click();
    // The steps do not scroll on their own; the column scrolls to all of them.
    expect(await overflows(card.locator('.last-steps'))).toBe(false);
    await expect(card.locator('.last-steps')).not.toHaveAttribute('role');
    const totals = card.locator('.beside .totals');
    await totals.scrollIntoViewIfNeeded();
    await expect(totals).toBeInViewport({ ratio: 1 });
    expect(await pageScrolls(page)).toBe(false);
  });
});

/** What scrolls in the card, by its class, and how many of those hold another. */
const scrolling = (card: Locator) =>
  card.evaluate((host) => {
    const all = [...host.shadowRoot!.querySelectorAll('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    });
    return {
      boxes: all.map((element) => [element.className, element.getAttribute('role'), element.getAttribute('aria-label')]),
      nested: all.filter((element) => all.some((other) => other !== element && other.contains(element))).length,
    };
  });

/** Waits until the integration answered the read of the last clean. */
const answered = (page: Page) => expect(page.locator('#log')).toContainText('answered roborock_dashboard/record');

// A low window, and one at the edge of the room the steps of the last clean need.
for (const height of [560, 888]) {
  test.describe(`a window of three columns ${height} px high`, { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 2400, height } });

  for (const state of ['long-clean', 'warnings', 'idle'] as const) {
    test(`has no scrolling area inside another, ${state}`, async ({ page }) => {
      const card = await open(page, { view: 'panel', state });
      await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
      // The steps of the last clean come with its record.
      await expect(card.locator('.last-steps .step').first()).toBeVisible();
      if (state === 'long-clean') {
        await card.getByRole('button', { name: 'Show earlier', exact: true }).click();
      }
      const found = await scrolling(card);
      // At the edge everything may fit.
      if (height === 560) {
        expect(found.boxes.length).toBeGreaterThan(0);
      }
      expect(found.nested, JSON.stringify(found.boxes)).toBe(0);
      // Each is a region with a name the keyboard reaches; the steps are none.
      for (const [name, role, label] of found.boxes) {
        expect([name, role, label !== null]).toEqual([name, 'region', true]);
      }
      if (height === 560) {
        expect(await card.getByRole('region', { name: 'Steps of the last clean', exact: true }).count()).toBe(0);
      }
      const totals = card.locator('.beside .totals');
      await totals.scrollIntoViewIfNeeded();
      await expect(totals).toBeInViewport({ ratio: 1 });
      await tiles(card).locator('.part').last().scrollIntoViewIfNeeded();
      await expect(tiles(card).locator('.part').last()).toBeInViewport({ ratio: 1 });
      expect(await pageScrolls(page)).toBe(false);
    });
  }
  });
}

test('a last clean without steps keeps its height, the cleans before it at the bottom', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 1250 });
  // Its steps come later than the clean itself.
  const card = await open(page, { view: 'panel', state: 'late-timeline' });
  await expectThreeColumns(card);
  await answered(page);
  await expect(card.locator('.beside .last-clean')).toBeVisible();
  await expect(card.locator('.last-steps')).toHaveCount(0);
  const last = await box(card.locator('.beside .last-clean'));
  expect(last.height).toBeLessThan(200);
  const totals = await box(card.locator('.beside .totals'));
  const column = await box(clean(card));
  expect(Math.abs(totals.y + totals.height - (column.y + column.height))).toBeLessThanOrEqual(1);
});

test('a panel of 1184 px keeps two columns, the tiles under the clean', { tag: '@desktop' }, async ({
  page,
}, testInfo) => {
  const card = await open(page, { state: 'idle' });
  await setWidth(page, 1184);
  await expect(card.locator('.shell')).toHaveClass('shell wide');
  await expectTwoColumns(card, SIDE);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'now-1184');
});

test.describe('a medium panel view', { tag: '@desktop' }, () => {
  test.use({ viewport: { width: 900, height: 700 } });

  for (const units of [true, false]) {
    test(`scrolls the column beside the map as one list${units ? '' : ', without container units'}`, async ({
      page,
    }) => {
      const card = await open(page, { view: 'panel', state: 'idle' });
      await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
      // The steps of the last clean come with its record and make the list higher:
      // a wheel turned before they are there stops short of the end of the list.
      await expect(card.locator('.last-steps .step').first()).toBeVisible();
      if (!units) {
        await withoutContainerUnits(card);
      }
      await expectTwoColumns(card, (900 - 32 - GAP) / 2);
      expect(await pageScrolls(page)).toBe(false);
      // One scrolling area: the clean and the tiles do not scroll on their own.
      const columns = card.getByRole('region', { name: 'Now', exact: true });
      await expect(columns).toHaveClass('now-columns');
      expect(await overflows(columns)).toBe(true);
      const region = tiles(card);
      expect(await overflows(region)).toBe(false);
      expect(await overflows(clean(card))).toBe(false);
      await expect(card.getByRole('region')).toHaveCount(1);
      // The map fills its column and stays while the list scrolls.
      const frame = await box(map(card));
      const all = await box(columns);
      if (units) {
        expect(Math.abs(frame.y + frame.height - (all.y + all.height))).toBeLessThanOrEqual(1);
      }
      await columns.hover();
      await page.mouse.wheel(0, 10000);
      await expect(region.locator('.part').last()).toBeInViewport({ ratio: 1 });
      const still = await box(map(card));
      expect(Math.abs(still.y - frame.y)).toBeLessThanOrEqual(1);
      expect(still.height).toBe(frame.height);
      // Back at the top the warnings come first.
      await page.mouse.wheel(0, -10000);
      await expect(warningsOf(card)).toBeInViewport({ ratio: 1 });
      // The keyboard reaches all of it: the list is one stop, down to its end.
      await columns.focus();
      await expect(columns).toBeFocused();
      await page.keyboard.press('End');
      await expect(region.locator('.part').last()).toBeInViewport({ ratio: 1 });
      await expect(map(card)).toBeInViewport();
    });
  }
});

// Low enough that the cap of two columns (45% of them) would cut the tiles short.
test('three columns in a low window give the tiles the whole height', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 1700, height: 700 });
  const card = await open(page, { view: 'panel', state: 'idle' });
  await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
  await expectThreeColumns(card);
  const region = card.getByRole('region', { name: 'Vacuum and dock', exact: true });
  const last = card.getByRole('region', { name: 'Last clean', exact: true });
  // Both end at the bottom of the columns; the warnings above the tiles start at
  // the same top, level with the map and the clean.
  const [tilesBox, lastBox] = [await box(region), await box(last)];
  const warned = await box(card.locator('.now-columns > .now-warnings'));
  expect(Math.abs(tilesBox.y + tilesBox.height - (lastBox.y + lastBox.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(warned.y - lastBox.y)).toBeLessThanOrEqual(1);
});

test('a low panel view scrolls the page down to the tiles', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  const card = await open(page, { view: 'panel', state: 'idle' });
  await expect(card.locator('.shell')).not.toHaveClass(/fixed/);
  await expect(card.getByRole('region')).toHaveCount(0);
  await expect.poll(() => pageScrolls(page)).toBe(true);
  const last = tiles(card).locator('.part').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('a narrow card stacks the map, the clean and the tiles', async ({ page }, testInfo) => {
  const card = await open(page, { state: 'idle' });
  await setWidth(page, 360);
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  const [frame, beside, under] = await Promise.all([box(map(card)), box(clean(card)), box(tiles(card))]);
  expect(beside.y).toBeGreaterThanOrEqual(frame.y + frame.height);
  // With the gap of the card between them.
  expect(Math.abs(under.y - (beside.y + beside.height + GAP))).toBeLessThanOrEqual(1);
  expect(under.x).toBe(beside.x);
  expect(under.width).toBe(beside.width);
  await shot(card, testInfo, 'now-narrow');
});

for (const state of ['idle', 'cleaning'] as const) {
  test(`Polish at 360 px does not scroll sideways, ${state}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const card = await open(page, { lang: 'pl', state });
    await expect(tiles(card).locator('h3').first()).toHaveText(state === 'idle' ? 'Stacja' : 'To sprzątanie');
    expect(await sideways(page)).toBe(false);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `now-pl-360-${state}`);
  });
}

const warningsOf = (card: Locator) => card.locator('.now-columns > .now-warnings');

/** Marks the map, the clean and the tiles, to tell later whether they are the same. */
const mark = (card: Locator) =>
  card.evaluate((host) => {
    for (const found of host.shadowRoot!.querySelectorAll(
      '.now-columns > :is(.map-frame, .steps, .beside, .tiles)',
    )) {
      (found as HTMLElement).dataset.kept = 'yes';
    }
  });
const kept = (card: Locator) =>
  card.evaluate(
    (host) =>
      [
        ...host.shadowRoot!.querySelectorAll(
          '.now-columns > :is(.map-frame, .steps, .beside, .tiles)',
        ),
      ].map((found) => (found as HTMLElement).dataset.kept ?? 'new'),
  );

test.describe('the warnings', () => {
  test('are under the tabs and above the map in a narrow card', async ({ page }) => {
    const card = await open(page, { state: 'idle' });
    await setWidth(page, 360);
    await expect(card.locator('.shell')).toHaveClass('shell narrow');
    const [head, tabs, warned, frame] = await Promise.all([
      box(card.locator('header')),
      box(card.locator('nav')),
      box(warningsOf(card)),
      box(map(card)),
    ]);
    expect(Math.abs(tabs.y - (head.y + head.height + TOP))).toBeLessThanOrEqual(1);
    expect(Math.abs(warned.y - (tabs.y + tabs.height + TOP))).toBeLessThanOrEqual(1);
    // One warning: its block is 16px of padding, one line of 20px, and 16px.
    expect(warned.height).toBe(52);
    expect(Math.abs(frame.y - (warned.y + warned.height + GAP))).toBeLessThanOrEqual(1);
    expect(warned.width).toBe(frame.width);
    // Not among the tiles any more.
    await expect(tiles(card).locator('h3')).toHaveText(['Dock', 'Parts']);
  });

  // A docked vacuum with no map and no warning: the clean is the first block.
  // The demo has no such state: its warning and its map are taken out of the page,
  // or the map is left as a picture that failed (an empty frame).
  for (const failed of [false, true]) {
    test(`the first block is under the tabs with no map and no warning${failed ? ', a failed picture' : ''}`, {
      tag: '@phone',
    }, async ({ page }) => {
      const card = await open(page, { state: 'idle' });
      await setWidth(page, 390);
      await expect(card.locator('.shell')).toHaveClass('shell narrow');
      await card.evaluate((host, empty) => {
        const columns = host.shadowRoot!.querySelector('.now-columns')!;
        columns.querySelector('.now-warnings')?.remove();
        const frame = columns.querySelector('.map-frame')!;
        if (empty) {
          frame.replaceChildren();
        } else {
          frame.remove();
        }
      }, failed);
      const [tabs, first] = await Promise.all([box(card.locator('nav')), box(clean(card))]);
      expect(Math.abs(first.y - (tabs.y + tabs.height + TOP))).toBeLessThanOrEqual(1);
    });
  }

  test('are above the clean beside the map, which keeps its size', { tag: '@desktop' }, async ({
    page,
  }) => {
    const card = await open(page, { state: 'warnings' });
    await setWidth(page, 1184);
    const [frame, warned, beside] = await Promise.all([
      box(map(card)),
      box(warningsOf(card)),
      box(clean(card)),
    ]);
    expect(warned.x).toBe(beside.x);
    expect(warned.width).toBe(beside.width);
    expect(warned.x).toBeGreaterThanOrEqual(frame.x + frame.width);
    expect(Math.abs(beside.y - (warned.y + warned.height + GAP))).toBeLessThanOrEqual(1);
    // Gone after the next update: the map is as large, and nothing was drawn anew.
    await mark(card);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(warningsOf(card)).toHaveCount(0);
    expect(await box(map(card))).toEqual(frame);
    expect(Math.abs((await box(clean(card))).y - warned.y)).toBeLessThanOrEqual(1);
    expect(await kept(card)).toEqual(['yes', 'yes', 'yes']);
  });

  test('are at the top of the left column of three, level with the map', { tag: '@desktop' }, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 2400, height: 1250 });
    const card = await open(page, { view: 'panel', state: 'idle' });
    await expectThreeColumns(card);
    const [warned, under, frame] = await Promise.all([
      box(warningsOf(card)),
      box(tiles(card)),
      box(map(card)),
    ]);
    expect(warned.x).toBe(under.x);
    expect(warned.width).toBe(TILES);
    expect(Math.abs(warned.y - frame.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(under.y - (warned.y + warned.height + GAP))).toBeLessThanOrEqual(1);
    await expect(warningsOf(card)).toBeInViewport({ ratio: 1 });
  });

  test('are above the rest and as wide without a map', { tag: '@desktop' }, async ({ page }) => {
    await page.clock.setFixedTime(NOON);
    const card = await openDemo(page, { state: 'no-map' });
    await expect(tiles(card).locator('.tile').first()).toBeVisible();
    const [columns, warned, beside, under] = await Promise.all([
      box(card.locator('.now-columns')),
      box(warningsOf(card)),
      box(clean(card)),
      box(tiles(card)),
    ]);
    expect(warned.width).toBe(columns.width);
    expect(beside.y).toBeGreaterThanOrEqual(warned.y + warned.height + GAP);
    expect(under.y).toBeGreaterThanOrEqual(warned.y + warned.height + GAP);
  });

  for (const units of [true, false]) {
    test(`many are all in view above the clean beside a map${units ? '' : ', without container units'}`, {
      tag: '@desktop',
    }, async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 700 });
      const card = await open(page, { view: 'panel', state: 'warnings' });
      await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
      if (!units) {
        await withoutContainerUnits(card);
      }
      await expect(warningsOf(card).locator('li')).toHaveCount(5);
      // At the top of the one list beside the map, whole, the clean right below.
      await expect(warningsOf(card)).toBeInViewport({ ratio: 1 });
      expect(await overflows(warningsOf(card))).toBe(false);
      const warned = await box(warningsOf(card));
      const last = await box(clean(card));
      expect(Math.abs(last.y - (warned.y + warned.height + GAP))).toBeLessThanOrEqual(1);
      expect(await pageScrolls(page)).toBe(false);
    });

    test(`many are whole above the tiles, which alone scroll, in three columns${units ? '' : ', without container units'}`, {
      tag: '@desktop',
    }, async ({ page }) => {
      await page.setViewportSize({ width: 1700, height: 700 });
      const card = await open(page, { view: 'panel', state: 'warnings' });
      if (!units) {
        await withoutContainerUnits(card);
      }
      await expect(warningsOf(card).locator('li')).toHaveCount(5);
      await expect(warningsOf(card)).toBeInViewport({ ratio: 1 });
      // One scrolling area in the column: the tiles, not the warnings above them.
      expect(await overflows(warningsOf(card))).toBe(false);
      // A named group, not a region (what scrolls is) and not a live role.
      expect(await warningsOf(card).getAttribute('role')).toBe('group');
      if (units) {
        await expectThreeColumns(card);
        const warned = await box(warningsOf(card));
        const below = await box(tiles(card));
        expect(Math.abs(below.y - (warned.y + warned.height + GAP))).toBeLessThanOrEqual(1);
        expect(below.height).toBeGreaterThanOrEqual(160);
        await tiles(card).hover();
        await page.mouse.wheel(0, 10000);
        await expect(tiles(card).locator('.part').last()).toBeInViewport({ ratio: 1 });
        await expect(warningsOf(card)).toBeInViewport({ ratio: 1 });
      }
      expect(await pageScrolls(page)).toBe(false);
    });
  }
});

// Walked back with the keyboard, the list beside the map brings each stop into
// view below the warnings at its top, never under them.
for (const [width, height] of [
  [900, 520],
  [1184, 520],
  [900, 700],
] as const) {
  test(`many warnings cover no focus in the list beside the map, ${width} x ${height}`, {
    tag: '@desktop',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const card = await open(page, { view: 'panel', state: 'warnings' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    await expect(warningsOf(card).locator('li')).toHaveCount(5);
    await expect(card.locator('.last-steps .step').first()).toBeVisible();
    await card.evaluate((host) => {
      const stops = host.shadowRoot!.querySelectorAll<HTMLElement>(
        '.now-columns > :not(.map-frame, .now-warnings) :is(button, a[href], [tabindex="0"])',
      );
      stops[stops.length - 1].focus();
    });
    const covered: string[] = [];
    let walked = 0;
    for (; walked < 30; walked++) {
      const seen = await card.evaluate((host) => {
        const active = host.shadowRoot!.activeElement;
        if (!active?.closest('.now-columns > :not(.map-frame, .now-warnings)')) {
          return null;
        }
        const warnings = host.shadowRoot!.querySelector('.now-columns > .now-warnings')!.getBoundingClientRect();
        const at = active.getBoundingClientRect();
        return at.top < warnings.bottom - 1 && at.bottom > warnings.top ? `${active.className} at ${at.top}` : '';
      });
      if (seen === null) {
        break;
      }
      if (seen) {
        covered.push(seen);
      }
      await page.keyboard.press('Shift+Tab');
    }
    expect(walked).toBeGreaterThan(3);
    expect(covered).toEqual([]);
  });
}

// The room kept for the warnings is for the list only: walked with the keyboard,
// the pins of the map, which stays where it is, do not move the list beside it
// away from the newest step of the clean.
test('tabbing over the pins of the map keeps the list beside it where it is', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1184, height: 600 });
  const card = await open(page, { view: 'panel', state: 'obstacles' });
  await expect(card.locator('.shell')).toHaveClass('shell wide fixed');
  await expect(warningsOf(card).locator('li')).toHaveCount(1);
  const columns = card.getByRole('region', { name: 'Now', exact: true });
  const top = () => columns.evaluate((element) => element.scrollTop);
  // The list follows the clean: it is scrolled down to its newest step.
  await expect.poll(top).toBeGreaterThan(50);
  await drawn(page);
  const start = await top();
  await card.getByRole('button', { name: 'History', exact: true }).focus();
  const seen: { stop: string; moved: number; out: number; after: number }[] = [];
  for (let pressed = 0; pressed < 30; pressed++) {
    const before = await top();
    await page.keyboard.press('Tab');
    const at = await card.evaluate((host) => {
      const active = host.shadowRoot!.activeElement;
      if (!active?.closest('.map-frame')) {
        return null;
      }
      const list = host.shadowRoot!.querySelector('.now-columns')!;
      const [stop, room] = [active.getBoundingClientRect(), list.getBoundingClientRect()];
      // How far it sticks out of the list, which the browser also scrolls for
      // without any room for the warnings, although the map stays where it is.
      return {
        stop: active.className,
        after: list.scrollTop,
        out: Math.max(0, room.top - stop.top, stop.bottom - room.bottom),
      };
    });
    if (at === null) {
      if (seen.length > 0) {
        break;
      }
      continue;
    }
    seen.push({ ...at, moved: Math.abs(at.after - before) });
  }
  expect(seen.filter(({ stop }) => stop.includes('map-pin')).length).toBeGreaterThan(1);
  // Each stop moves the list at most by how far it sticks out of it (a pin at
  // the top edge of the map: 26 px, with or without the room); with the room
  // as the list's padding, the first pins sent it to its top (229 px to 0).
  expect(
    seen.filter(({ moved, out }) => moved > out + 1),
    JSON.stringify(seen),
  ).toEqual([]);
  // Still near the newest step at the last stop in the map (the list itself,
  // reached next, scrolls its own stop into view).
  expect(start - seen.at(-1)!.after).toBeLessThan(50);
});

// Three columns whose warnings alone grow (a font that loads, text zoomed) until
// what is below them is crowded: the columns scroll as one, without a loop of
// sizes the browser reports as an error.
test('warnings that grow alone crowd three columns without a loop of sizes', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 700 });
  const card = await open(page, { view: 'panel', state: 'warnings' });
  await expectThreeColumns(card);
  await expect(warningsOf(card).locator('li')).toHaveCount(5);
  await page.evaluate(() => {
    (window as { loops?: string[] }).loops = [];
    window.addEventListener('error', (event) => (window as { loops?: string[] }).loops!.push(event.message));
  });
  const columns = card.locator('.now-columns');
  await expect(columns).not.toHaveClass(/crowded/);
  const grow = (size: string) =>
    warningsOf(card).evaluate((element: HTMLElement, value) => {
      element.style.fontSize = value;
    }, size);
  // The block has no title now, so it takes more to leave the columns too little.
  await grow('64px');
  await expect(columns).toHaveClass(/crowded/);
  await drawn(page);
  await grow('');
  await expect(columns).not.toHaveClass(/crowded/);
  await drawn(page);
  expect(await page.evaluate(() => (window as { loops?: string[] }).loops)).toEqual([]);
});

// In three columns the steps of a clean scroll, in two the columns: where the
// user left the one counts for the other when the width changes which scrolls.
// The browser keeps where a box was scrolled while it does not scroll, and
// gives it back when it scrolls again, maybe at its end: while the user is
// away from the end, the card puts it at its top instead, once.
test('a change of width keeps where the user left the steps', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 560 });
  const card = await open(page, { view: 'panel' });
  const steps = card.getByRole('region', { name: 'Steps', exact: true });
  const columns = card.getByRole('region', { name: 'Now', exact: true });
  /** How far the box is from its end, in px. */
  const below = (region: Locator) =>
    region.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
  /** The user scrolls the box to its end, or by that many px. */
  const scroll = async (region: Locator, by: 'end' | number) => {
    await region.evaluate((element, px) => {
      element.scrollTop = px === null ? element.scrollHeight : element.scrollTop + px;
    }, by === 'end' ? null : by);
    await drawn(page);
  };
  const three = async () => {
    await page.setViewportSize({ width: 2400, height: 560 });
    await expectThreeColumns(card);
    await drawn(page);
    await expect(steps).toHaveCount(1);
    await expect(columns).toHaveCount(0);
  };
  const two = async () => {
    await page.setViewportSize({ width: 1184, height: 560 });
    // The map beside the list, whose steps come last, after the tiles.
    await expect(async () => {
      const [frame, last] = await Promise.all([box(map(card)), box(clean(card))]);
      expect(await clean(card).evaluate((element) => getComputedStyle(element).order)).toBe('1');
      expect(last.x).toBeGreaterThanOrEqual(frame.x + frame.width);
    }).toPass({ timeout: 5000 });
    await drawn(page);
    await expect(columns).toHaveCount(1);
    await expect(steps).toHaveCount(0);
  };
  const top = (region: Locator) => region.evaluate((element) => element.scrollTop);
  /** The user opens or closes the earlier steps, without moving the focus or the page. */
  const toggle = async () => {
    await card.locator('button.earlier').evaluate((button: HTMLElement) => button.click());
    await drawn(page);
  };
  const moved: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('the box that scrolls now starts at its top')) {
      moved.push(message.text());
    }
  });
  await three();
  await card.getByRole('button', { name: 'Show earlier', exact: true }).click();
  // "Show earlier" does not scroll; the user goes to the newest step.
  await scroll(steps, 'end');
  expect(await below(steps)).toBeLessThan(4);
  // Left at the end, each box is at its end; the browser keeps where each was.
  await two();
  await expect.poll(() => below(columns)).toBeLessThan(4);
  await three();
  await expect.poll(() => below(steps)).toBeLessThan(4);
  // Scrolled up, the other box, which the browser gives back at its end,
  // starts at its top: from three columns to two ...
  await scroll(steps, -200);
  await two();
  await expect.poll(() => top(columns)).toBe(0);
  expect(await below(columns)).toBeGreaterThan(100);
  // A list that scrolls already stays where the user put it: after the earlier
  // steps were closed and opened, a few px of width move nothing.
  await scroll(columns, 300);
  await toggle();
  await toggle();
  const at = await top(columns);
  expect(at).toBeGreaterThan(0);
  expect(await below(columns)).toBeGreaterThan(100);
  await page.setViewportSize({ width: 1180, height: 560 });
  await drawn(page);
  await drawn(page);
  expect(Math.abs((await top(columns)) - at)).toBeLessThanOrEqual(1);
  // ... and from two columns to three.
  await three();
  await expect.poll(() => top(steps)).toBe(0);
  expect(await below(steps)).toBeGreaterThan(100);
  expect(moved).toHaveLength(2);
  // Back at the end, the other box follows again.
  await scroll(steps, 'end');
  await two();
  await expect.poll(() => below(columns)).toBeLessThan(4);
});

test('three columns stay while a clean has nothing for the tiles yet', { tag: '@desktop' }, async ({
  page,
}) => {
  await page.setViewportSize({ width: 2400, height: 1250 });
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { view: 'panel', state: 'sparse' });
  await loadedMap(card);
  await expect(tiles(card)).toHaveCount(0);
  await expect(warningsOf(card)).toHaveCount(0);
  const columns = await box(card.locator('.now-columns'));
  const [frame, beside] = await Promise.all([box(map(card)), box(clean(card))]);
  // The map where it is with the tiles: right of their column.
  expect(Math.abs(frame.x - (columns.x + TILES + GAP))).toBeLessThanOrEqual(1);
  expect(beside.width).toBe(SIDE);
});

/** The day and time of each row on one line, which its cell holds without spilling. */
async function expectOneLine(rows: Locator) {
  const fits = await rows.evaluateAll((found) =>
    found.map((row) => {
      const time = row.querySelector('time')!;
      const text = row.querySelector('.record-text')!.getBoundingClientRect();
      const box = time.getBoundingClientRect();
      return [
        box.height < 2 * parseFloat(getComputedStyle(time).lineHeight),
        time.scrollWidth <= time.clientWidth,
        box.right <= text.left + 1,
        // What failed, in the message.
        `${time.textContent}: ${box.height}px high, ${time.scrollWidth} of ${time.clientWidth}px`,
      ];
    }),
  );
  expect(
    fits.map((f) => f.slice(0, 3)),
    fits.map((f) => f[3]).join('; '),
  ).toEqual(fits.map(() => [true, true, true]));
}

test('the cleans before the last one keep the result icon on the right of a long day', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  // A week of days, so that every weekday is a day of one of the rows, the widest
  // ones (Polish Sunday, English Wednesday) included.
  const seen: Record<string, string[]> = { pl: [], en: [] };
  for (const lang of ['pl', 'en'] as const) {
    for (let day = 15; day <= 21; day++) {
      await page.clock.setFixedTime(new Date(`2026-06-${day}T12:00:00Z`));
      const card = await openDemo(page, { state: 'idle', lang });
      await loadedMap(card);
      const rows = card.locator('.previous-clean');
      await expect(rows).toHaveCount(3);
      seen[lang].push(...(await rows.locator('time').allTextContents()));
      await expectOneLine(rows);
    }
  }
  expect(seen.pl.some((text) => text.startsWith('nd '))).toBe(true);
  expect(seen.en.some((text) => text.startsWith('Wed '))).toBe(true);
  const card = await open(page, { state: 'idle', lang: 'pl' });
  const rows = card.locator('.previous-clean');
  await expect(rows).toHaveCount(3);
  await expectOneLine(rows);
  const place = await rows.evaluateAll((found) =>
    found.map((row) => {
      const when = row.querySelector('time')!.getBoundingClientRect();
      const what = row.querySelector('.record-text')!.getBoundingClientRect();
      const state = row.querySelector('.record-state')!.getBoundingClientRect();
      const time = row.querySelector('time')!;
      return [
        Math.round(state.right - row.getBoundingClientRect().right),
        what.left >= when.right - 1,
        state.left >= what.right - 1,
        // The day and time on one line that fits its cell.
        when.height < 2 * parseFloat(getComputedStyle(time).lineHeight),
        time.scrollWidth <= time.clientWidth,
      ];
    }),
  );
  // The icon at the right edge, after the day and time and the text, the time on one line.
  expect(place).toEqual(place.map(() => [0, true, true, true, true]));
});

test('the tiles say what is due and what to look at', async ({ page }) => {
  const card = await open(page, { state: 'idle' });
  const parts = tiles(card).locator('.part');
  await expect(parts.locator('.part-name')).toHaveText([
    'Filter',
    'Main brush',
    'Side brush',
    'Sensors',
    'Dock brush',
    'Dock strainer',
  ]);
  // As the Roborock app: the share left and the hours used.
  await expect(parts.locator('.part-left')).toHaveText(['88%', '94%', 'Replace', '58%', '70%', '31%']);
  await expect(parts.locator('.part-used')).toHaveText(['used 18 h of 150 h', 'used 19 h of 300 h', 'used 200 h of 200 h', 'used 13 h of 30 h']);
  // The share level with the middle of the name and the hours, all at the same right edge.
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
  // "Replace" in the warning colour, its bar empty; the others filled by what is left.
  await expectWarningInk(parts.locator('.replace'));
  await expect(parts.nth(2).locator('.part-bar')).toHaveAttribute('style', /--left: ?0;?$/);
  await expect(parts.nth(4).locator('.part-bar')).toHaveAttribute('style', /--left: ?0\.7;?$/);
  // A warning is a tinted block with the icon of a warning, its text in the strong
  // ink (45% of the warning colour with the text colour, #ffa600 and #141414).
  const warnings = warningsOf(card);
  await expect(warnings.locator('li')).toHaveText(['Dirty water tank full']);
  await expect(warnings).toHaveCSS('border-top-width', '0px');
  await expectColour(warnings.locator('li > span'), [
    0.45 * 255 + 0.55 * 20,
    0.45 * 166 + 0.55 * 20,
    0.55 * 20,
  ]);
  await expectWarningInk(warnings.locator('li > svg'));
  await expect(tiles(card).locator('h3')).toHaveText(['Dock', 'Parts']);
  await expect(tiles(card).locator('.station dd')).toHaveText(['40 min left']);
});

test('while cleaning the tiles show how far the clean is, then the parts after it', async ({
  page,
}) => {
  const card = await open(page);
  await expect(tiles(card).locator('h3')).toHaveText(['This clean']);
  await expect(tiles(card).locator('.progress dd')).toHaveText(['45 %', '14 m²', '18 min']);
  // The title above its rows, also in a wide card, whose clean in History is a grid.
  const title = await box(tiles(card).locator('.progress .section-head'));
  const rows = await box(tiles(card).locator('.progress dl'));
  expect(rows.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(rows.x).toBe(title.x);
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(tiles(card).locator('h3')).toHaveText(['Dock', 'Parts']);
  // The last clean with its steps, read without asking the robot.
  await expect(card.locator('.last-clean .step').first()).toBeVisible();
});
