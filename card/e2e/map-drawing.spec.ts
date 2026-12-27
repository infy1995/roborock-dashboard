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
  // The rooms are asked for on their own then; a line says so until they come.
  await ready(card);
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
