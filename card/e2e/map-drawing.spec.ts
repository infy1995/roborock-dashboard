// The map that the card draws itself: what only a browser shows of it. That a drag, the wheel
// and a pinch move it, and the page not, is in zoom.spec.ts, whose demo has the drawing; the
// zones on it are in obstacles.spec.ts and controls.spec.ts.
import type { Locator, Page } from '@playwright/test';
import { chooseArea, expect, loadedMap, openDemo, ready, swapped, test } from './card';

/** The names of the rooms that are chosen. */
const chosen = (card: Locator) => card.locator('button.map-room[aria-pressed="true"]');

test('a tap on the robot chooses the room under it', async ({ page }) => {
  const card = await openDemo(page, { state: 'dock-settings' });
  await loadedMap(card);
  await chooseArea(card, 'Rooms');
  await swapped(page);
  const robot = card.locator('.map-robot');
  await robot.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await robot.boundingBox())!;
  // Its middle: what is under the pointer there is the map, not the robot over it.
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(chosen(card)).toHaveCount(1);
  await expect(chosen(card)).toHaveAccessibleName(/^Hallway/);
});

/**
 * What becomes of the answers with a drawing from now on: unpacked as ever, held until this
 * changes, or damaged. Set before the page loads, it holds from the first answer.
 */
type Answers = 'good' | 'held' | 'damaged';
const answers = (page: Page, now: Answers) => page.evaluate((mode) => void Object.assign(window, { drawings: mode }), now);

test('nothing below the map moves as the drawing comes, nor as the picture of core takes its place', async ({ page }) => {
  await page.addInitScript(() => {
    const own = window as { drawings?: Answers };
    own.drawings = localStorage.getItem('test-drawings') ? 'held' : 'good';
    const { arrayBuffer } = Response.prototype;
    Response.prototype.arrayBuffer = async function (this: Response) {
      while (own.drawings === 'held') {
        await new Promise(requestAnimationFrame);
      }
      if (own.drawings === 'damaged') {
        throw new TypeError('damaged');
      }
      return arrayBuffer.call(this);
    };
  });
  const card = await openDemo(page, { state: 'cleaning' });
  await loadedMap(card);
  // The browser knows the shape of the map from then on.
  await page.evaluate(() => localStorage.setItem('test-drawings', 'held'));
  await page.reload();
  await expect(card.locator('.map-placeholder')).toBeVisible();
  await ready(card);
  /** How high the frame of the map is, and how far under its top the first section below it stands. */
  const place = () =>
    card.evaluate((host) => {
      const root = host.shadowRoot!;
      const frame = root.querySelector('.map-frame')!;
      const next = [...root.querySelectorAll('.section')].find((one) => frame.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING)!;
      const { top, height } = frame.getBoundingClientRect();
      return [height, next.getBoundingClientRect().top - top].map(Math.round);
    });
  const waiting = await place();
  // Never the picture while a drawing is on its way.
  await expect(card.locator('img.map')).toHaveCount(0);
  await answers(page, 'good');
  await expect(card.locator('svg.map-drawing')).toBeVisible();
  await loadedMap(card);
  expect(await place()).toEqual(waiting);
  // The next update has more to say below the map: it stands before its drawing is unpacked.
  await answers(page, 'held');
  await page.getByRole('button', { name: 'Next update' }).click();
  await ready(card);
  const updated = await place();
  await answers(page, 'damaged');
  await expect(card.locator('img.map')).toBeVisible();
  await expect(card.locator('svg.map-drawing')).toHaveCount(0);
  await loadedMap(card);
  expect(await place()).toEqual(updated);
});

test('a press on a name that begins while the wheel moves the map chooses nothing', { tag: '@desktop' }, async ({ page }) => {
  await page.clock.install();
  const card = await openDemo(page, { state: 'dock-settings' });
  await loadedMap(card);
  await chooseArea(card, 'Rooms');
  await swapped(page);
  const name = card.locator('button.map-room').filter({ hasText: 'Kitchen' });
  const middle = async () => {
    const { x, y, width, height } = (await name.boundingBox())!;
    return [x + width / 2, y + height / 2] as const;
  };
  await page.mouse.move(...(await middle()));
  // The clock stands, so that the wheel does not come to rest before the press on a slow machine.
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 50)));
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -60);
  await page.keyboard.up('Control');
  await expect(card.locator('.map-zoom.moving')).toHaveCount(1);
  await page.mouse.move(...(await middle()));
  await page.mouse.down();
  await page.clock.runFor(300);
  await expect(card.locator('.map-zoom.moving')).toHaveCount(0);
  await page.mouse.up();
  await page.clock.resume();
  await expect(chosen(card)).toHaveCount(0);
  await name.click();
  await expect(chosen(card)).toHaveCount(1);
});

for (const [where, width] of [['a phone', 390], ['a wide card', 1280]] as const) {
  test(`the icon of a dirty place stays in the middle of its area and clear of the names on ${where}`, { tag: width === 390 ? '@phone' : '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const card = await openDemo(page, { state: 'obstacles', view: width > 1000 ? 'panel' : 'card' });
    await loadedMap(card);
    /** The areas and icons in the order of the vacuum, and the names, in pixels of the screen. */
    const boxes = () =>
      card.evaluate((host) => {
        const of = (what: string) =>
          [...host.shadowRoot!.querySelectorAll(what)].map((one) => {
            const { x, y, width: wide, height: high } = one.getBoundingClientRect();
            return { x, y, wide, high };
          });
        return { areas: of('.map-dirty'), icons: of('.map-dirty-icon'), names: of('.map-room-name') };
      });
    const check = async () => {
      const { areas, icons, names } = await boxes();
      expect([areas.length, icons.length, names.length]).toEqual([2, 2, 7]);
      icons.forEach((icon, index) => {
        const area = areas[index];
        expect(Math.abs(icon.x + icon.wide / 2 - area.x - area.wide / 2)).toBeLessThan(1);
        expect(Math.abs(icon.y + icon.high / 2 - area.y - area.high / 2)).toBeLessThan(1);
        for (const name of names) {
          const apart = name.x >= icon.x + icon.wide || icon.x >= name.x + name.wide || name.y >= icon.y + icon.high || icon.y >= name.y + name.high;
          expect(apart, 'a name lies on an icon').toBe(true);
        }
      });
      return { area: areas[0].wide, icon: icons[0].wide };
    };
    const before = await check();
    await card.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await swapped(page);
    const after = await check();
    expect(after.area).toBeGreaterThan(before.area * 1.2);
    expect(Math.abs(after.icon - before.icon)).toBeLessThan(0.5);
  });
}

test('the option of the card gives the rooms the vivid colours, in both themes', { tag: '@desktop' }, async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    const card = await openDemo(page, { state: 'dock-settings', theme });
    const fill = () => card.locator('.map-floor').first().evaluate((floor) => getComputedStyle(floor).fill);
    const calm = await fill();
    await page.locator('#colors').selectOption('vivid');
    await expect.poll(fill).not.toBe(calm);
    await page.locator('#colors').selectOption('calm');
    await expect.poll(fill).toBe(calm);
  }
});
