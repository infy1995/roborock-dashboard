// The zones of a panel and where the card is fixed: below `TALL` (a window of
// 650px) a panel view is not fixed and the page scrolls, as a card does; above it
// the zones scroll and the page does not. "Now" is on the zones: they stand as
// the boards draw them (docs/design/card/), compared by the widths of the side
// columns, the gaps and the order of the blocks, not by absolute positions.
import type { Locator, Page } from '@playwright/test';
import { CORE_MAP, drawn, expect, highSteps, loadedMap, openDemo, openParts, openTab, setWidth, test, withoutContainerUnits } from './card';

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);

/** The boxes inside the card that scroll on their own now, and how many sit in another. */
const scrolling = (page: Page) =>
  page.locator('roborock-dashboard-card').evaluate((host) => {
    const all = [...host.shadowRoot!.querySelectorAll('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    });
    return {
      boxes: all.map((element) => element.className),
      // A box that scrolls and is not a named region the keyboard reaches.
      unnamed: all
        .filter((element) => element.getAttribute('role') !== 'region' || !element.getAttribute('aria-label'))
        .map((element) => element.className),
      nested: all.filter((element) => all.some((other) => other !== element && other.contains(element))).length,
    };
  });

const box = async (locator: Locator) => (await locator.boundingBox())!;

test.describe('where a panel view is fixed', { tag: '@desktop' }, () => {
  test('a low panel view is not fixed and scrolls the page', async ({ page }) => {
    // Below `TALL`: the card grows with its content, the page scrolls. The
    // resting state with a long last clean, as the cleaning one would fit there.
    await page.setViewportSize({ width: 1440, height: 620 });
    const card = await openDemo(page, { view: 'panel', state: 'long-clean' });
    await expect(card.locator('.shell')).toHaveClass('shell wide full');
    await loadedMap(card);
    await expect.poll(() => pageScrolls(page)).toBe(true);
    // The card is taller than the window: nothing cuts it to the window.
    const card_ = await box(card.locator('ha-card'));
    expect(card_.height).toBeGreaterThan(620 - 56);
    // And nothing inside scrolls on its own.
    expect((await scrolling(page)).boxes).toEqual([]);
  });

  test('a panel view just above it is fixed and nothing scrolls inside another', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 680 });
    const card = await openDemo(page, { view: 'panel', state: 'cleaning' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    expect(await pageScrolls(page)).toBe(false);
    // The page does not scroll; what does not fit does, and never inside another.
    expect((await scrolling(page)).nested).toBe(0);
  });
});

/** The blocks of each zone of a panel, and its phone order as the boards draw it. */
const BLOCKS = {
  // "Now" while cleaning.
  now: {
    list: '.this-clean',
    stage: '.map-frame',
    details: ['.steps'],
    phone: ['section-warning', 'map-frame', 'controls', 'this-clean', 'controls-settings', 'steps', 'station', 'previous-cleans'],
  },
  // History with a clean opened: on a phone the way back stands in List, and
  // the heading of the clean above its map.
  history: {
    list: '.history-scroll',
    stage: '.past-map',
    details: ['.clean-head', '.clean-facts', '.past-steps'],
    phone: ['back', 'clean-headline', 'past-map', 'clean-facts', 'past-steps'],
  },
  // Photos: the filters, the grid, and in three columns only the photo beside it.
  photos: {
    list: '.photo-filters',
    stage: '.photo-grid',
    details: ['.media-viewer.inline'],
    phone: ['photo-filters', 'photo-grid'],
  },
} as const;

/**
 * The zones of a panel as the boards draw them: three columns (the side ones
 * 340 px, 20 px apart), or the side column (a third of the width between 280
 * and 340 px, Stage above Details), or one column (the boards' phone order).
 * Each zone holds its blocks.
 */
async function expectZones(card: Locator, columns: 'three' | 'side' | 'one', gap: number, panel: keyof typeof BLOCKS = 'now') {
  const of = card.locator(`.zones-${panel}`);
  const [list, stage, zones] = await Promise.all(
    ['> .zone-list', '> .zone-stage', ''].map((selector) =>
      box(selector ? of.locator(`:scope ${selector}`) : of),
    ),
  );
  // History's three columns (the board): Details has no box; its timeline is
  // the third column, its heading and facts stand under the map, 12px apart.
  const own = await of.locator(':scope > .zone-details').boundingBox();
  const details =
    own ?? (columns === 'three' ? await box(of.locator(':scope > .zone-details > .past-steps')) : null)!;
  const blocks = BLOCKS[panel];
  if (columns === 'three' && own === null) {
    let above = stage;
    for (const part of ['.clean-head', '.clean-facts']) {
      const under = await box(of.locator(`:scope > .zone-details > ${part}`));
      expect([under.x, under.width]).toEqual([stage.x, stage.width]);
      expect(under.y - (above.y + above.height)).toBeCloseTo(12, 0);
      above = under;
    }
  }
  if (columns === 'three') {
    expect([list.width, details.width]).toEqual([340, 340]);
    expect(stage.x - (list.x + list.width)).toBeCloseTo(gap, 0);
    expect(details.x - (stage.x + stage.width)).toBeCloseTo(gap, 0);
    expect([stage.y, details.y]).toEqual([list.y, list.y]);
    expect(details.x + details.width).toBeCloseTo(zones.x + zones.width, 0);
  } else if (columns === 'side' && panel === 'photos') {
    // Stage has the whole right column; Details is there but has no room.
    expect(own).toBeNull();
    expect(list.width).toBeCloseTo(Math.min(340, Math.max(280, (zones.width - gap) * 0.3)), 0);
    expect(stage.x - (list.x + list.width)).toBeCloseTo(gap, 0);
    expect(stage.y).toBe(list.y);
    expect(stage.x + stage.width).toBeCloseTo(zones.x + zones.width, 0);
    expect(stage.height).toBeCloseTo(zones.height, 0);
  } else if (columns === 'side') {
    expect(list.width).toBeCloseTo(Math.min(340, Math.max(280, (zones.width - gap) * 0.3)), 0);
    expect(stage.x - (list.x + list.width)).toBeCloseTo(gap, 0);
    expect(details.x).toBe(stage.x);
    expect(details.y - (stage.y + stage.height)).toBeCloseTo(gap, 0);
  } else {
    // No box of their own: the blocks are one column, in the order of the phone board.
    const order = await of
      .locator(':scope > * > *')
      .evaluateAll((found) =>
        found
          .map((block) => ({ y: block.getBoundingClientRect().y, name: block.classList[block.classList[0] === 'section' ? 1 : 0] }))
          .sort((a, b) => a.y - b.y)
          .map((block) => block.name),
      );
    expect(order).toEqual(blocks.phone);
  }
  if (columns !== 'one' || panel !== 'history') {
    await expect(of.locator(`:scope > .zone-list > ${blocks.list}`)).toHaveCount(1);
  }
  await expect(of.locator(`:scope > .zone-stage > ${blocks.stage}`)).toHaveCount(1);
  for (const block of panel === 'photos' && columns !== 'three' ? [] : blocks.details) {
    await expect(of.locator(`:scope > .zone-details > ${block}`)).toHaveCount(1);
  }
}

test.describe('the zones stand as the boards draw them', { tag: '@desktop' }, () => {
  test('a panel of a 2560 x 1440 screen: three columns, at most 100rem and in the middle', async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    const card = await openDemo(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
    await loadedMap(card);
    await expectZones(card, 'three', 20);
    const zones = await box(card.locator('.zones'));
    const header = await box(card.locator('header'));
    const outer = await box(card.locator('ha-card'));
    expect(zones.width).toBe(1600);
    expect([zones.x, zones.width]).toEqual([header.x, header.width]);
    expect(zones.x - outer.x).toBeCloseTo(outer.x + outer.width - (zones.x + zones.width), 0);
    // The map as wide as its column and no higher, in its proportions.
    const stage = await box(card.locator('.zone-stage'));
    const map = await box(card.locator('.map-zoom'));
    expect(stage.width).toBe(1600 - 2 * 340 - 2 * 20);
    expect(map.height).toBeLessThanOrEqual(stage.height);
    expect(Math.abs(map.x + map.width / 2 - (stage.x + stage.width / 2))).toBeLessThanOrEqual(1);
  });

  for (const units of [true, false]) {
    test(`a panel of 1440 x 900: three columns${units ? '' : ', without container units'}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const card = await openDemo(page, { view: 'panel' });
      await loadedMap(card);
      if (!units) {
        await withoutContainerUnits(card);
      }
      await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
      await expectZones(card, 'three', 20);
    });
  }

  // The map of a past clean is as high as its frame allows, not as its width.
  test('History, a panel of 900 x 700 without container units: the map stays inside its frame', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    const card = await openDemo(page, { view: 'panel', state: 'past-map' });
    await openTab(card, 'History');
    await expect(card.locator('.past-map img.map')).toHaveJSProperty('naturalWidth', CORE_MAP.width);
    await withoutContainerUnits(card);
    const frame = await box(card.locator('.past-map > .map-frame'));
    const map = await box(card.locator('.past-map .map-zoom'));
    expect(map.y + map.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
    expect(await pageScrolls(page)).toBe(false);
  });

  test('a card 1200 px wide in a 900 px window: the side column, the page scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const card = await openDemo(page);
    await setWidth(page, 1200);
    await loadedMap(card);
    await expect(card.locator('.shell')).toHaveClass('shell wide');
    await expectZones(card, 'side', 20);
    expect(await pageScrolls(page)).toBe(true);
    expect((await scrolling(page)).boxes).toEqual([]);
  });

  test('a panel of 900 x 1000: the side column, the columns scroll', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1000 });
    const card = await openDemo(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass('shell medium fixed');
    await loadedMap(card);
    await expectZones(card, 'side', 16);
    expect(await pageScrolls(page)).toBe(false);
    // The zones fill the panel: List and Details reach its bottom.
    const zones = await box(card.locator('.zones'));
    for (const zone of ['.zone-list', '.zone-details']) {
      const found = await box(card.locator(zone));
      expect(found.y + found.height).toBeCloseTo(zones.y + zones.height, 0);
    }
  });

  test('a card 390 px wide: one column', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const card = await openDemo(page);
    await expect(card.locator('.shell')).toHaveClass('shell narrow');
    await loadedMap(card);
    await expectZones(card, 'one', 12);
  });

  // History on the same zones: the list, the map of the clean, its facts and steps.
  for (const [size, view, shell, columns, gap] of [
    [{ width: 1440, height: 900 }, 'panel', 'shell wide full fixed', 'three', 20],
    [{ width: 900, height: 1000 }, 'panel', 'shell medium fixed', 'side', 16],
    [{ width: 390, height: 844 }, 'card', 'shell narrow', 'one', 12],
  ] as const) {
    test(`History, ${view} of ${size.width} x ${size.height}: ${columns === 'one' ? 'one column' : columns === 'side' ? 'the side column' : 'three columns'}`, async ({ page }) => {
      await page.setViewportSize(size);
      const card = await openDemo(page, { view, state: 'past-map' });
      await openTab(card, 'History');
      if (columns === 'one') {
        await card.locator('.record').first().click();
      }
      await expect(card.locator('.shell')).toHaveClass(shell);
      await expect(card.locator('.past-map img.map')).toHaveJSProperty('naturalWidth', CORE_MAP.width);
      await drawn(page);
      await expectZones(card, columns, gap, 'history');
    });
  }

  // Photos: the filters, the grid and the photo beside it; Stage takes the whole
  // right column of the side column.
  for (const [size, view, shell, columns, gap] of [
    [{ width: 1440, height: 900 }, 'panel', 'shell wide full fixed', 'three', 20],
    [{ width: 900, height: 1000 }, 'panel', 'shell medium fixed', 'side', 16],
    [{ width: 390, height: 844 }, 'card', 'shell narrow', 'one', 12],
  ] as const) {
    test(`Photos, ${view} of ${size.width} x ${size.height}: ${columns === 'one' ? 'one column' : columns === 'side' ? 'the side column' : 'three columns'}`, async ({ page }) => {
      await page.setViewportSize(size);
      const card = await openDemo(page, { view, state: 'photos' });
      await openTab(card, 'Photos');
      await expect(card.locator('.shell')).toHaveClass(shell);
      await expect(card.locator('.photo-tile').first()).toBeVisible();
      await drawn(page);
      await expectZones(card, columns, gap, 'photos');
    });
  }
});

test.describe('what scrolls in a fixed view', { tag: '@desktop' }, () => {
  for (const size of [
    { width: 900, height: 1000 },
    { width: 1440, height: 900 },
  ]) {
    test(`in a fixed view List and the timeline scroll on their own and the map stays (${size.width} x ${size.height})`, async ({ page }) => {
      await page.setViewportSize(size);
      await highSteps(page);
      const card = await openDemo(page, { view: 'panel' });
      await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
      const frame = await loadedMap(card);
      const list = card.locator('.zone-list');
      const timeline = card.locator('.zone-details .steps-list');
      // Each is a region the keyboard reaches; Details itself is not.
      await expect(list).toHaveAttribute('role', 'region');
      await expect(timeline).toHaveAttribute('role', 'region');
      await expect(card.locator('.zone-details')).not.toHaveAttribute('role');
      const { boxes, nested } = await scrolling(page);
      expect(nested).toBe(0);
      expect(boxes).toEqual(expect.arrayContaining(['zone-list', 'steps-list']));
      // The map fills Stage and stays while the others scroll.
      const map = await box(frame);
      const stage = await box(card.locator('.zone-stage'));
      expect(map.height).toBeGreaterThan(stage.height - 1);
      await list.evaluate((element) => element.scrollBy(0, 200));
      await timeline.evaluate((element) => element.scrollBy(0, -200));
      await drawn(page);
      expect(await box(frame)).toEqual(map);
      expect(await pageScrolls(page)).toBe(false);
      // On the medium zones the map gives way to the timeline last: both keep their floors.
      if (size.width < 1300) {
        expect(map.height).toBeGreaterThanOrEqual(256);
        expect((await box(timeline)).height).toBeGreaterThanOrEqual(160);
      }
    });
  }
});

test.describe('the fade at the bottom edge of a box that scrolls', { tag: '@desktop' }, () => {
  const fade = (box: Locator) =>
    box.evaluate((element) => ({
      more: element.hasAttribute('data-more'),
      mask: getComputedStyle(element).maskImage,
      end: element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
    }));

  test('List and the timeline fade while more lies below, not at their end, nor where all fits', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 860 });
    const card = await openDemo(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    await loadedMap(card);
    for (const selector of ['.zone-list', '.zone-details .steps-list']) {
      const box = card.locator(selector);
      await box.evaluate((element) => element.scrollTo(0, 0));
      await drawn(page);
      const start = await fade(box);
      expect(start.more, selector).toBe(true);
      expect(start.mask, selector).toContain('linear-gradient');
      // What lies in the faded strip still takes the click: a row, scrolled
      // to 6 px above the bottom edge while more lies below, gets it.
      const at = await box.evaluate((element) => {
        const bottom = element.getBoundingClientRect().bottom - 6;
        const rows = [...element.querySelectorAll<HTMLElement>('.previous-clean, .step')];
        const row = rows.find((found) => {
          const { top, height } = found.getBoundingClientRect();
          return top + height / 2 > bottom;
        })!;
        const rect = row.getBoundingClientRect();
        element.scrollTop += rect.top + rect.height / 2 - bottom;
        const now = row.getBoundingClientRect();
        Object.assign(window, { clicked: false });
        // A clean would open in History.
        row.addEventListener(
          'click',
          (event) => {
            event.stopImmediatePropagation();
            Object.assign(window, { clicked: true });
          },
          { once: true, capture: true },
        );
        return { x: now.left + Math.min(now.width / 2, 40), y: now.top + now.height / 2 };
      });
      await drawn(page);
      expect((await fade(box)).more, selector).toBe(true);
      await page.mouse.click(at.x, at.y);
      expect(await page.evaluate(() => (window as unknown as { clicked: boolean }).clicked), selector).toBe(true);
      await box.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await drawn(page);
      expect(await fade(box), selector).toEqual({ more: false, mask: 'none', end: true });
      await box.evaluate((element) => element.scrollTo(0, 0));
      await drawn(page);
      expect((await fade(box)).more, selector).toBe(true);
    }
    // Where everything fits nothing scrolls, so nothing fades.
    await page.setViewportSize({ width: 2560, height: 1440 });
    await drawn(page);
    await expect(card.locator('[data-more]')).toHaveCount(0);
  });
});

test.describe('a large text in a low window', { tag: '@desktop' }, () => {
  for (const [width, shell] of [
    [1280, 'shell wide fixed'],
    [1440, 'shell wide full fixed'],
  ] as const) {
    test(`Photos, ${width} x 700 with a root font of 20px: every box that scrolls is named, none inside another`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      const card = await openDemo(page, { view: 'panel', state: 'photos' });
      await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
      await openTab(card, 'Photos');
      await expect(card.locator('.shell')).toHaveClass(shell);
      await expect(card.locator('.photo-tile').first()).toBeVisible();
      await drawn(page);
      const { boxes, nested, unnamed } = await scrolling(page);
      // The grid and the filters scroll on their own, each a named region.
      expect(boxes).toEqual(expect.arrayContaining(['zone-list', 'zone-stage']));
      expect(nested).toBe(0);
      expect(unnamed).toEqual([]);
      expect(await pageScrolls(page)).toBe(false);
    });
  }

  test('1280 x 700 with a root font of 20px: the zones scroll, nothing in a box that is not named; with 40px the map gives way', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    const card = await openDemo(page, { view: 'panel' });
    await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    await expect(card.locator('.zone-details')).toHaveClass(/cramped/);
    await drawn(page);
    // The panel itself does not scroll (the zones are as high as it), so no
    // scrolling box sits in another and every one is a named region.
    const { nested, unnamed } = await scrolling(page);
    expect(nested).toBe(0);
    expect(unnamed).toEqual([]);
    expect(await pageScrolls(page)).toBe(false);
    // Twice that text in a window just high enough: 16rem of map alone would be
    // more than the zones, so the map gives way and Details keeps 45% of them.
    await page.setViewportSize({ width: 1280, height: 650 });
    await page.addStyleTag({ content: 'html { font-size: 40px !important; }' });
    await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    await drawn(page);
    const zones = await box(card.locator('.zones'));
    await expect.poll(async () => (await box(card.locator('.zone-details'))).height).toBeGreaterThan(0.4 * zones.height);
    expect((await box(card.locator('.zone-stage'))).height).toBeGreaterThan(0.5 * zones.height);
    expect(await pageScrolls(page)).toBe(false);
  });

  test('History, the same: the clean scrolls as the region "Clean", nothing in a box that is not named; with 40px the map gives way', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    const card = await openDemo(page, { view: 'panel', state: 'past-map' });
    await openTab(card, 'History');
    await expect(card.locator('.past-map img.map')).toHaveJSProperty('naturalWidth', CORE_MAP.width);
    await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
    await expect(card.locator('.shell')).toHaveClass('shell wide fixed');
    await drawn(page);
    const clean = card.getByRole('region', { name: 'Clean', exact: true });
    await expect(clean).toHaveClass('zone-details');
    const { nested, unnamed, boxes } = await scrolling(page);
    expect(boxes).toContain('zone-details');
    expect(nested).toBe(0);
    expect(unnamed).toEqual([]);
    expect(await pageScrolls(page)).toBe(false);
    await page.setViewportSize({ width: 1280, height: 650 });
    await page.addStyleTag({ content: 'html { font-size: 40px !important; }' });
    await expect(card.locator('.shell')).toHaveClass('shell wide fixed');
    await drawn(page);
    const zones = await box(card.locator('.zones'));
    await expect.poll(async () => (await box(card.locator('.zone-details'))).height).toBeGreaterThan(0.4 * zones.height);
    await expect(card.locator('.zones')).toHaveAttribute('style', /--map-floor/);
    expect(await pageScrolls(page)).toBe(false);
  });

  test('History in three columns with a root font of 20px: the map keeps 16rem, the clean scrolls beside it, every box that scrolls is named', async ({ page }) => {
    // 1440 x 720 (zones about 537 px): with a root font of 20px the map's 16rem
    // are 320 px, and with the heading and the facts under it (their px sizes
    // stay) they do not fit the middle column, so History is cramped; with 16px
    // (256 px of map) the same window is not.
    await page.setViewportSize({ width: 1440, height: 720 });
    const card = await openDemo(page, { view: 'panel', state: 'past-map' });
    await openTab(card, 'History');
    await expect(card.locator('.past-map img.map')).toHaveJSProperty('naturalWidth', CORE_MAP.width);
    await expect(card.locator('.zones-history > .zone-details')).toHaveClass('zone-details');
    // The larger text before the tab is opened again: in History it changes the
    // size of no box (its text is in px), so only a new arrangement reads it.
    await openTab(card, 'Now');
    await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
    await openTab(card, 'History');
    await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
    await expect(card.locator('.zones-history > .zone-details')).toHaveClass('zone-details cramped');
    await drawn(page);
    expect((await box(card.locator('.zone-stage'))).height).toBeGreaterThanOrEqual(16 * 20);
    const { nested, unnamed } = await scrolling(page);
    expect(nested).toBe(0);
    expect(unnamed).toEqual([]);
    expect(await pageScrolls(page)).toBe(false);
  });

  test('History in three columns, a clean without a timeline, with 40px: the map gives way, Details keeps a usable height', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    // The made state: the recordings have no clean without a past timeline.
    const card = await openDemo(page, { view: 'panel', state: 'idle' });
    await page.addStyleTag({ content: 'html { font-size: 40px !important; }' });
    await openTab(card, 'History');
    // The sixth row of the demo is a clean whose record is there, with no past timeline.
    await card.locator('.record').nth(5).click();
    await expect(card.locator('.clean-head')).toBeVisible();
    await expect(card.locator('.past-steps')).toHaveCount(0);
    await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
    await expect(card.locator('.zones-history > .zone-details')).toHaveClass('zone-details cramped');
    await drawn(page);
    await expect(card.locator('.zones')).toHaveAttribute('style', /--map-floor/);
    const zones = await box(card.locator('.zones'));
    await expect.poll(async () => (await box(card.locator('.zone-details'))).height).toBeGreaterThan(0.4 * zones.height);
    expect(await pageScrolls(page)).toBe(false);
  });
});

test.describe('the head of a block that scrolls',{ tag: '@desktop' }, () => {
  // Its title and note stay in place at the top of the section; only the list
  // of steps scrolls below them, as the one region, while it follows the newest step.
  for (const size of [
    { width: 900, height: 1000 },
    { width: 1440, height: 900 },
  ]) {
    test(`the title of the timeline stays in view while the steps follow the newest (${size.width} x ${size.height})`, async ({ page }) => {
      await page.setViewportSize(size);
      await highSteps(page);
      const card = await openDemo(page, { view: 'panel', state: 'more-steps' });
      await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
      await loadedMap(card);
      const section = card.locator('.zone-details > .steps');
      const list = section.locator('.steps-list');
      const longer = await list.evaluate((element) => element.scrollHeight - element.clientHeight);
      expect(longer, 'the steps are longer than their box').toBeGreaterThan(0);
      // Following the newest step: the list is at its end.
      await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
      // The title and its note in the section's own first lines, in view, above the list.
      const title = await box(section.locator('h3'));
      const note = await box(section.locator('.section-note'));
      const frame = await box(section);
      const steps = await box(list);
      expect(title.y).toBeGreaterThanOrEqual(frame.y);
      expect(title.y + title.height).toBeLessThanOrEqual(steps.y);
      expect(note.y + note.height).toBeLessThanOrEqual(steps.y);
      await expect(section.locator('h3')).toBeInViewport({ ratio: 1 });
      // The section does not scroll; the list is the one region, with the title's name.
      expect(await section.evaluate((element) => element.scrollTop)).toBe(0);
      await expect(section).not.toHaveAttribute('role');
      await expect(card.getByRole('region', { name: 'Timeline', exact: true })).toHaveCount(1);
      await expect(list).toHaveAttribute('role', 'region');
      expect((await scrolling(page)).nested).toBe(0);
    });
  }
});

/**
 * Rows of a label and a value in the zones of "Now", each as the boxes that must
 * not meet: a tile's label and value, a part's name or hours and its share, a clean's
 * time, text and result.
 */
const ROWS: [row: string, parts: string[]][] = [
  ['.stat', ['.stat-label', '.stat-value']],
  ['.part', ['.part-name', '.part-left']],
  ['.part', ['.part-used', '.part-left']],
  ['.clean-facts dl > div', ['dt', 'dd']],
  ['.cleans .record', ['time', '.record-text', '.record-state']],
  ['.previous-clean', ['time', '.record-text', '.record-state']],
];

/** What overlaps or leaves its row, in every row of the zones, as sentences. */
const crowded = (card: Locator) =>
  card.locator('.zones').evaluate((zones, rows) => {
    const found: string[] = [];
    for (const [row, names] of rows) {
      for (const element of zones.querySelectorAll(row)) {
        const area = element.getBoundingClientRect();
        // The box of what is written, not of its element: text that does not fit
        // runs out of its box.
        const written = (found: Element | null) => {
          if (!found) {
            return undefined;
          }
          const range = document.createRange();
          range.selectNodeContents(found);
          const own = found.getBoundingClientRect();
          const text = range.getBoundingClientRect();
          return text.width === 0 ? own : new DOMRect(Math.min(own.left, text.left), own.top, Math.max(own.right, text.right) - Math.min(own.left, text.left), own.height);
        };
        const boxes = names.map((name) => ({ name, box: written(element.querySelector(name)) }));
        for (const [index, { name, box }] of boxes.entries()) {
          if (!box) {
            continue;
          }
          if (box.left < area.left - 1 || box.right > area.right + 1) {
            found.push(`${row}: ${name} leaves its row`);
          }
          for (const other of boxes.slice(index + 1)) {
            const apart =
              box.right <= other.box!.left + 1 ||
              other.box!.right <= box.left + 1 ||
              box.bottom <= other.box!.top + 1 ||
              other.box!.bottom <= box.top + 1;
            if (other.box && !apart) {
              found.push(`${row}: ${name} overlaps ${other.name}`);
            }
          }
        }
      }
    }
    return found;
  }, ROWS);

/** The elements of `selector` whose text runs over more than one line, by their text. */
const brokenLines = (card: Locator, selector: string) =>
  card.locator('.zones').evaluate((zones, query) => {
    const broken: string[] = [];
    for (const element of zones.querySelectorAll(query)) {
      const range = document.createRange();
      range.selectNodeContents(element);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      if (tops.size > 1) {
        broken.push(`${element.textContent} (${tops.size} lines)`);
      }
    }
    return broken;
  }, selector);

test.describe('labels and values in the narrowest zone', { tag: '@desktop' }, () => {
  // 900 px is the side column at its narrowest (List 280 px), where the longest
  // Polish labels ("Powierzchnia", "zużyte 118 h z 200 h", "Wczoraj 17:41") meet
  // their values.
  for (const state of ['cleaning', 'long-clean'] as const) {
    test(`at 900 px in Polish no label overlaps its value (${state})`, async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 1000 });
      const card = await openDemo(page, { view: 'panel', state, lang: 'pl' });
      await loadedMap(card);
      expect((await box(card.locator('.zone-list'))).width).toBe(280);
      await expect(card.locator('.stat, .previous-clean')).not.toHaveCount(0);
      expect(await crowded(card)).toEqual([]);
    });
  }

  test('at 900 px and on the smallest phone in Polish no name or hours of a part break or meet its share', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1000 });
    const card = await openDemo(page, { view: 'panel', lang: 'pl' });
    await openParts(card);
    await expect(card.locator('.part.due')).toHaveCount(1);
    for (const width of [900, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(card.locator('.shell')).toHaveClass(width === 900 ? /medium/ : /narrow/);
      expect(await crowded(card), `${width} px`).toEqual([]);
      expect(await brokenLines(card, '.part-name, .part-used, .part-left'), `${width} px`).toEqual([]);
    }
  });

  test('at 900 px in Polish no label overlaps its value (History: the totals, the list, the tiles and the rows of a clean)', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1000 });
    const card = await openDemo(page, { view: 'panel', state: 'past-map', lang: 'pl' });
    await openTab(card, 'Historia');
    await expect(card.locator('.clean-facts dt').first()).toBeVisible();
    expect((await box(card.locator('.zone-list'))).width).toBe(280);
    await expect(card.locator('.totals .stat')).toHaveCount(3);
    await expect(card.locator('.clean-facts .stat')).toHaveCount(4);
    expect(await crowded(card)).toEqual([]);
    // A column too narrow for its text does not overlap anything: the text breaks
    // anywhere and runs down one character a line. Each time of the list and each
    // value of the tiles stays on one line.
    await expect(card.locator('.cleans .record time').first()).toBeVisible();
    expect(await brokenLines(card, '.cleans .record time, .totals .stat-label, .totals .stat-value, .clean-facts .stat-value')).toEqual([]);
  });
});

test.describe('the phone order of a docked Now', { tag: '@desktop' }, () => {
  test('a card 390 px wide, docked: warnings, map, controls, routines, last clean, station, before that', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const card = await openDemo(page, { state: 'idle' });
    await expect(card.locator('.shell')).toHaveClass('shell narrow');
    await loadedMap(card);
    await expect(card.locator('.last-clean')).toBeVisible();
    const order = await card.locator('.zones > * > *').evaluateAll((blocks) =>
      blocks
        .map((block) => ({ y: block.getBoundingClientRect().y, name: [...block.classList].find((c) => c.startsWith('part-') || c === 'previous-cleans') ?? block.classList[0] }))
        .sort((a, b) => a.y - b.y)
        .map((block) => block.name),
    );
    expect(order).toEqual(['part-warnings', 'map-frame', 'part-controls', 'part-settings', 'part-routines', 'part-last-clean', 'part-station', 'previous-cleans']);
  });
});
