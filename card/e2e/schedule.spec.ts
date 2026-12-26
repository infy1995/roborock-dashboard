// The tab Schedule: the focus and the order of an opened clean on a phone, the two targets of a
// row, Save at the bottom of a phone and a form that does not move, rooms by touch and the form by
// keyboard, the question of Delete, and the columns of a wide card in the panel view. What the rows
// say is in its unit tests.
import type { Locator, Page } from '@playwright/test';
import { expect, focusUnder, loadedMap, openDemo, openTab, RECORDED_AT, setNarrow, settled, sticking, swapped, test } from './card';

async function openSchedule(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page, { state: 'schedules', ...params });
  await openTab(card, 'Schedule');
  return card;
}

/** Waits for the map under the form, whose picture is asked for only once it is in the window, and goes back to the top. */
async function mapBelow(page: Page, card: Locator) {
  await card.locator('.map-view').scrollIntoViewIfNeeded();
  await loadedMap(card);
  await page.evaluate(() => scrollTo(0, 0));
}

/** The row of the clean of two rooms that are on the current map; not the first one. */
const rooms = (card: Locator) => card.locator('.entries li').nth(1);

test('on a phone a row opens its clean, the map below, and Back gives the focus back', { tag: '@phone' }, async ({ page }) => {
  const card = await openSchedule(page);
  await setNarrow(page, card);
  // The whole row opens it, also where its text is not.
  const box = (await rooms(card).boundingBox())!;
  await rooms(card).click({ position: { x: box.width - 10, y: box.height - 6 } });
  const back = card.getByRole('button', { name: 'Back to Schedule', exact: true });
  await expect(back).toBeFocused();
  // The form, once the vacuum's modes are known.
  await expect(card.locator('.schedule-save')).toBeVisible();
  await mapBelow(page, card);
  const tops = [];
  for (const part of [back, card.locator('.schedule-head'), card.locator('.schedule-when'), card.locator('.schedule-what'), card.locator('.map-view')]) {
    tops.push((await part.boundingBox())!.y);
  }
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  expect(await sticking(card)).toEqual([]);
  await back.click();
  await expect(rooms(card).getByRole('button')).toBeFocused();
});

test('on a phone Save stays at the bottom of the window and leaves the last thing of the form clear', { tag: '@phone' }, async ({ page }) => {
  const card = await openSchedule(page);
  await setNarrow(page, card);
  await rooms(card).getByRole('button').click();
  const save = card.locator('.schedule-save');
  await expect(save).toBeVisible();
  await mapBelow(page, card);
  // A second quick tap must not miss: neither the first change nor what Save waits for moves anything of the form.
  const day = card.locator('.schedule-days button');
  const places = async () =>
    Promise.all([day.first(), card.locator('.map-view'), save].map(async (part) => (await part.boundingBox())!));
  const before = await places();
  await day.first().tap();
  await expect(save).toContainText('Save or cancel the changes first.');
  expect(await places()).toEqual(before);
  // Nor does the choice of how often it runs, there and back.
  for (const [name, date] of [['Once', 'Next: Tuesday, 8 December'], ['Chosen days', 'Next: ']]) {
    await card.getByRole('radio', { name, exact: true }).tap();
    await expect(card.locator('.schedule-nearest')).toContainText(date);
    await expect(day.first()).toBeVisible({ visible: name !== 'Once' });
    expect(await places()).toEqual(before);
  }
  for (const at of [0, 5, 6]) {
    await day.nth(at).tap();
  }
  await expect(save).toContainText('Choose a time and at least one day.');
  expect(await places()).toEqual(before);
  const height = page.viewportSize()!.height;
  await page.evaluate(() => scrollTo(0, 0));
  const top = (await save.boundingBox())!;
  expect(Math.abs(top.y + top.height - height)).toBeLessThanOrEqual(1);
  await page.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
  const [foot, last] = [(await save.boundingBox())!, (await card.getByRole('button', { name: 'Delete', exact: true }).boundingBox())!];
  expect(last.y + last.height).toBeLessThanOrEqual(foot.y);
});

test('on a low phone taps on the map of the form choose rooms, and Save stays in the window all the way down', { tag: '@phone' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  const card = await openSchedule(page);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'Add', exact: true }).tap();
  const save = card.locator('.schedule-save');
  await expect(save).toBeVisible();
  await card.locator('.schedule-what .clean-tab', { hasText: 'Rooms' }).tap();
  await loadedMap(card);
  const kitchen = card.locator('.schedule-what .map-room').first();
  await kitchen.scrollIntoViewIfNeeded();
  await kitchen.tap();
  await expect(kitchen).toHaveAttribute('aria-pressed', 'true');
  const whole = async () => {
    const box = (await save.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(650 + 1);
    return box;
  };
  const end = await page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight);
  expect(end).toBeGreaterThan(0);
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((top) => scrollTo(0, top), end * part);
    await whole();
  }
  const last = (await card.locator('.schedule-what .setting-row').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual((await whole()).y);
});

test('the keyboard goes through a new clean from Add to Save, and a Save stored elsewhere keeps the form', { tag: '@desktop' }, async ({ page }) => {
  const card = await openSchedule(page, { state: 'schedules-elsewhere', view: 'panel' });
  await loadedMap(card);
  const add = card.getByRole('button', { name: 'Add', exact: true });
  await expect(add).not.toHaveAttribute('aria-disabled', 'true');
  await add.focus();
  await page.keyboard.press('Enter');
  const time = card.locator('.schedule-time input');
  await expect(time).toBeFocused();
  // The letter is for a browser that shows 12 hours.
  await page.keyboard.type('0610a');
  await expect(time).toHaveValue('06:10');
  /** Tab, or Shift and Tab, until the part has the focus. */
  const reach = async (part: Locator, key = 'Tab') => {
    for (let presses = 0; presses < 40; presses += 1) {
      if (await part.evaluate((element) => (element.getRootNode() as ShadowRoot).activeElement === element)) {
        return;
      }
      await page.keyboard.press(key);
    }
    await expect(part).toBeFocused();
  };
  await reach(card.getByRole('button', { name: 'Tuesday', exact: true }));
  await page.keyboard.press('Space');
  const rooms = card.locator('.schedule-what .clean-tab', { hasText: 'Rooms' });
  await reach(card.locator('.schedule-what .clean-tab', { hasText: 'Whole home' }));
  await page.keyboard.press('ArrowRight');
  await expect(rooms).toHaveAttribute('aria-checked', 'true');
  // The map stands before the form.
  const room = card.locator('.zone-stage .map-room').last();
  await reach(room, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(room).toHaveAttribute('aria-pressed', 'true');
  const save = card.locator('.schedule-save .control-main');
  await reach(save);
  await page.keyboard.press('Enter');
  await expect(card.getByText('so the card turned this clean off')).toBeVisible();
  await expect(save).toBeFocused();
  await expect(save).toHaveText('Save and turn on');
  await expect(room).toHaveAttribute('aria-pressed', 'true');
});

test('on a phone the switch and the rest of a row are two targets', { tag: '@phone' }, async ({ page }) => {
  const card = await openSchedule(page);
  await setNarrow(page, card);
  const row = rooms(card);
  const flip = row.getByRole('switch');
  const [whole, target] = [(await row.boundingBox())!, (await flip.boundingBox())!];
  expect(whole.height).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  expect(target.width).toBeGreaterThanOrEqual(44);
  // Inside its own row, so that it lies over no part of the next one.
  expect(target.y).toBeGreaterThanOrEqual(whole.y);
  expect(target.y + target.height).toBeLessThanOrEqual(whole.y + whole.height);
  const before = await flip.getAttribute('aria-checked');
  const after = before === 'true' ? 'false' : 'true';
  // At its corner: what opens the row lies under the whole of it.
  await row.tap({ position: { x: target.x - whole.x + 3, y: target.y - whole.y + 3 } });
  await expect(flip).toHaveAttribute('aria-checked', after);
  await expect(card.locator('.schedule-what')).toHaveCount(0);
  // Right beside it the row opens, and nothing is switched.
  await row.tap({ position: { x: target.x - whole.x - 6, y: whole.height / 2 } });
  await expect(card.locator('.schedule-what')).toBeVisible();
  await card.getByRole('button', { name: 'Back to Schedule', exact: true }).click();
  await expect(flip).toHaveAttribute('aria-checked', after);
});

test('Delete asks with the focus on Cancel, and gives it to the next row', { tag: '@desktop' }, async ({ page }) => {
  const card = await openSchedule(page, { view: 'panel' });
  await rooms(card).getByRole('button').click();
  await expect(card.locator('.schedule-save')).toBeVisible();
  const remove = card.getByRole('button', { name: 'Delete', exact: true });
  const cancel = card.locator('.schedule-delete').getByRole('button', { name: 'Cancel', exact: true });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(cancel).toHaveCount(0);
  await expect(remove).toBeFocused();
  const count = await card.locator('.entries li').count();
  const next = await card.locator('.entries li').nth(2).getAttribute('data-entry');
  await swapped(page);
  await page.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(card.locator('.entries li')).toHaveCount(count - 1);
  await expect(card.locator(`[data-entry="${next}"]`).getByRole('button')).toBeFocused();
});

test('on a medium card Save, Cancel and Delete stay in view under the long form', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  const card = await openSchedule(page);
  await rooms(card).getByRole('button').click();
  await loadedMap(card);
  await page.evaluate(() => scrollTo(0, 0));
  const actions = card.locator('.schedule-actions');
  for (const name of ['Save', 'Cancel', 'Delete']) {
    await expect(actions.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  // The question of Delete comes there too: nothing scrolls away under the user, also as it goes.
  await actions.getByRole('button', { name: 'Delete', exact: true }).click();
  const no = actions.locator('.schedule-delete').getByRole('button', { name: 'Cancel', exact: true });
  await expect(no).toBeFocused();
  await expect(no).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(no).toHaveCount(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // At the end of the tab they are its last thing and cover nothing of the form.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const what = (await card.locator('.schedule-what').boundingBox())!;
  expect((await actions.boundingBox())!.y).toBeGreaterThanOrEqual(what.y + what.height);
  // What the keyboard reaches comes into view above them, where the page scrolls and where the column does.
  await page.setViewportSize({ width: 900, height: 500 });
  expect(await focusUnder(card, card.locator('.schedule-when'), actions)).toEqual([]);
  await page.setViewportSize({ width: 1100, height: 700 });
  const panel = await openSchedule(page, { view: 'panel' });
  await expect(panel.locator('.shell')).toHaveClass(/ fixed$/);
  await rooms(panel).getByRole('button').click();
  await loadedMap(panel);
  expect(await focusUnder(panel, panel.locator('.schedule-when'), panel.locator('.schedule-actions'))).toEqual([]);
});

test('in the panel view the three columns stand side by side, and each scrolls on its own', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const card = await openSchedule(page, { view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
  await loadedMap(card);
  // More than the demo's vacuum has: enough for both columns to scroll.
  await card.locator('.schedule-list, .schedule-what').evaluateAll((sections) =>
    sections.forEach((section) => ((section as HTMLElement).style.minHeight = '1200px')),
  );
  const [list, stage, details] = ['list', 'stage', 'details'].map((zone) => card.locator(`.zones-schedule > .zone-${zone}`));
  const boxes = await Promise.all([list, stage, details].map(async (zone) => (await zone.boundingBox())!));
  expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
  expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x);
  const scrolled = (zone: Locator) => zone.evaluate((element) => element.scrollTop);
  for (const [moved, other] of [[list, details], [details, list]]) {
    const before = await scrolled(other);
    await moved.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => scrolled(moved)).toBeGreaterThan(0);
    await settled(page, () => scrolled(moved));
    expect(await scrolled(other)).toBe(before);
    expect((await stage.boundingBox())!).toEqual(boxes[1]);
  }
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
});
