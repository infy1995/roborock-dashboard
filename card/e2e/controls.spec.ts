// The cleaning settings where only a browser can tell: how often the water
// slider sends, by a drag of a real pointer and by real keys. What each row holds
// and what a choice sends is in the unit tests (src/ui/settings.test.tsx).
import type { Locator, Page } from '@playwright/test';
import { expect, keepLog, openDemo, resize, test } from './card';

/** Counts the controls that reach the demo's integration, by the line it writes when it answers one. */
async function countSends(page: Page): Promise<() => Promise<number>> {
  const lines = await keepLog(page);
  return async () => (await lines()).filter((line) => line.startsWith('answered roborock_dashboard/control ')).length;
}

/** The step the slider shows, from its value text ("Medium, 15"). */
const step = async (slider: Locator) => Number((await slider.getAttribute('aria-valuetext'))!.split(', ').pop());

/** The keys' wait of the slider (KEY_WAIT_MS of src/ui/settings.tsx, which the browser tests do not import). */
const KEY_WAIT_MS = 1000;

/** Stops the page's timers a moment from now: from there they run only as the test steps them. */
async function pause(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
}

/** Waits until the choice sent before is no longer pending. */
const settled = (slider: Locator) => expect(slider).not.toHaveAttribute('aria-disabled', 'true');

test('the water slider sends once: on release, and once after arrow keys', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const sent = await countSends(page);
  // The page's own clock, so that the keys' wait is stepped through, not waited for.
  await page.clock.install();
  const card = await openDemo(page, { state: 'settings' });
  const row = card.locator('button.setting-row', { hasText: 'Water' });
  await row.click();
  const slider = card.locator('.setting-slider input');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Low, 5');

  // A drag sends one, on release, whatever it passed on the way.
  const { x, y, width, height } = (await slider.boundingBox())!;
  const at = (index: number) => x + 12 + ((width - 24) * index) / 29;
  await page.mouse.move(at(4), y + height / 2);
  await page.mouse.down();
  for (const index of [6, 9, 12, 14]) {
    await page.mouse.move(at(index), y + height / 2, { steps: 3 });
  }
  expect(await sent()).toBe(0);
  await page.mouse.up();
  await expect.poll(sent).toBe(1);
  await settled(slider);
  const dropped = await step(slider);
  expect(dropped).toBeGreaterThan(5);

  // Three arrow keys move it here and send one, a second after the last.
  await slider.focus();
  await pause(page);
  for (let index = 0; index < 3; index += 1) {
    await page.keyboard.press('ArrowRight');
  }
  await page.clock.runFor(KEY_WAIT_MS - 100);
  expect(await sent()).toBe(1);
  await page.clock.runFor(100);
  await page.clock.resume();
  await expect.poll(sent).toBe(2);
  await settled(slider);
  expect(await step(slider)).toBe(dropped + 3);

  // Enter sends at once; leaving it then sends nothing more.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect.poll(sent).toBe(3);
  await settled(slider);
  await pause(page);
  await page.clock.runFor(KEY_WAIT_MS * 2);
  expect(await sent()).toBe(3);
  expect(await step(slider)).toBe(dropped + 2);
});

for (const [layout, px] of [
  ['wide', 1440],
  ['medium', 800],
] as const) {
  test(`while dragged the water slider shows its step over the thumb, unclipped, in a ${layout} card`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const card = await openDemo(page, { state: 'settings' });
    await resize(page, px);
    await expect(card.locator('.shell')).toHaveClass(new RegExp(`\\b${layout}\\b`));
    await card.locator('button.setting-row', { hasText: 'Water' }).click();
    const slider = card.locator('.setting-slider input');
    const { x, y, width, height } = (await slider.boundingBox())!;
    const at = (index: number) => x + 12 + ((width - 24) * index) / 29;
    await page.mouse.move(at(4), y + height / 2);
    await page.mouse.down();
    await page.mouse.move(at(14), y + height / 2, { steps: 4 });
    const bubble = card.locator('.setting-bubble');
    await expect(bubble).toHaveText('Medium, 15');
    await expect(card.locator('button.setting-row', { hasText: 'Water' }).locator('.setting-value')).toHaveText('Medium, 15');
    const box = (await bubble.boundingBox())!;
    // Over the thumb: centred on it, above the track.
    expect(Math.abs(box.x + box.width / 2 - at(14))).toBeLessThan(2);
    expect(box.y + box.height).toBeLessThanOrEqual(y + height / 2 - 12);
    // Whole: nothing of the card cuts it, and it is drawn over the row above.
    const section = (await card.locator('.setting-rows').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(section.x);
    expect(box.x + box.width).toBeLessThanOrEqual(section.x + section.width);
    expect(
      await bubble.evaluate((element) => {
        const { left, top, width: w, height: h } = element.getBoundingClientRect();
        const root = element.getRootNode() as ShadowRoot;
        element.style.pointerEvents = 'auto';
        const hit = root.elementFromPoint(left + w / 2, top + h / 2);
        element.style.pointerEvents = '';
        return hit === element;
      }),
    ).toBe(true);
    await page.mouse.up();
    await expect(bubble).toHaveCount(0);
  });
}
