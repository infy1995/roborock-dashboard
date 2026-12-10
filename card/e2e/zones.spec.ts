// The zones of a panel and where the card is fixed: below `TALL` (a window of
// 650px) a panel view is not fixed and the page scrolls, as a card does; above it
// the zones scroll and the page does not. "Now" is on the zones: they stand as
// the boards draw them (docs/design/card/), compared by the widths of the side
// columns, the gaps and the order of the blocks, not by absolute positions.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, loadedMap, openDemo, setWidth, test, withoutContainerUnits } from './card';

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

/**
 * The zones of "Now" while cleaning, as the boards draw them: three columns (the
 * side ones 340 px, 20 px apart), or the side column (a third of the width
 * between 280 and 340 px, Scena above Szczegoly), or one column (the boards'
 * phone order). Each zone holds its blocks.
 */
async function expectZones(card: Locator, columns: 'three' | 'side' | 'one', gap: number) {
  const [lista, scena, szczegoly, zones] = await Promise.all(
    ['.zone-lista', '.zone-scena', '.zone-szczegoly', '.zones'].map((selector) => box(card.locator(selector))),
  );
  if (columns === 'three') {
    expect([lista.width, szczegoly.width]).toEqual([340, 340]);
    expect(scena.x - (lista.x + lista.width)).toBeCloseTo(gap, 0);
    expect(szczegoly.x - (scena.x + scena.width)).toBeCloseTo(gap, 0);
    expect([scena.y, szczegoly.y]).toEqual([lista.y, lista.y]);
    expect(szczegoly.x + szczegoly.width).toBeCloseTo(zones.x + zones.width, 0);
  } else if (columns === 'side') {
    expect(lista.width).toBeCloseTo(Math.min(340, Math.max(280, (zones.width - gap) * 0.3)), 0);
    expect(scena.x - (lista.x + lista.width)).toBeCloseTo(gap, 0);
    expect(szczegoly.x).toBe(scena.x);
    expect(szczegoly.y - (scena.y + scena.height)).toBeCloseTo(gap, 0);
  } else {
    // No box of their own: the blocks are one column, in the order of the phone board.
    const order = await card
      .locator('.zones > * > *')
      .evaluateAll((blocks) =>
        blocks
          .map((block) => ({ y: block.getBoundingClientRect().y, name: block.classList[block.classList[0] === 'section' ? 1 : 0] }))
          .sort((a, b) => a.y - b.y)
          .map((block) => block.name),
      );
    expect(order).toEqual(['section-warning', 'map-frame', 'this-clean', 'steps', 'previous-cleans', 'parts', 'totals']);
  }
  await expect(card.locator('.zone-lista > .this-clean')).toHaveCount(1);
  await expect(card.locator('.zone-scena > .map-frame')).toHaveCount(1);
  await expect(card.locator('.zone-szczegoly > .steps')).toHaveCount(1);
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
    const scena = await box(card.locator('.zone-scena'));
    const map = await box(card.locator('.map-zoom'));
    expect(scena.width).toBe(1600 - 2 * 340 - 2 * 20);
    expect(map.height).toBeLessThanOrEqual(scena.height);
    expect(Math.abs(map.x + map.width / 2 - (scena.x + scena.width / 2))).toBeLessThanOrEqual(1);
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
    // The zones fill the panel: Lista and Szczegoly reach its bottom.
    const zones = await box(card.locator('.zones'));
    for (const zone of ['.zone-lista', '.zone-szczegoly']) {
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
});

test.describe('what scrolls in a fixed view', { tag: '@desktop' }, () => {
  for (const size of [
    { width: 900, height: 1000 },
    { width: 1440, height: 900 },
  ]) {
    test(`in a fixed view Lista and the timeline scroll on their own and the map stays (${size.width} x ${size.height})`, async ({ page }) => {
      await page.setViewportSize(size);
      const card = await openDemo(page, { view: 'panel' });
      await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
      const frame = await loadedMap(card);
      const lista = card.locator('.zone-lista');
      const timeline = card.locator('.zone-szczegoly > .steps');
      // Each is a region the keyboard reaches; Szczegoly itself is not.
      await expect(lista).toHaveAttribute('role', 'region');
      await expect(timeline).toHaveAttribute('role', 'region');
      await expect(card.locator('.zone-szczegoly')).not.toHaveAttribute('role');
      const { boxes, nested } = await scrolling(page);
      expect(nested).toBe(0);
      expect(boxes).toEqual(expect.arrayContaining(['zone-lista', 'section steps part-steps']));
      // The map fills Scena and stays while the others scroll.
      const map = await box(frame);
      const scena = await box(card.locator('.zone-scena'));
      expect(map.height).toBeGreaterThan(scena.height - 1);
      await lista.evaluate((element) => element.scrollBy(0, 200));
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
