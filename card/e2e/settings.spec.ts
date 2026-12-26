// The Settings tab: which sections share a column at each form, and where the list of groups stands.
import type { Locator } from '@playwright/test';
import { expect, openDemo, openTab, shot, swapped, test } from './card';

/** The titles of the sections, by the left edge they begin at, from the left; and the widths of the columns. */
const columns = (card: Locator) =>
  card.locator('.zones-settings section').evaluateAll((sections) => {
    const boxes = sections
      .map((section) => ({ title: section.querySelector('.section-title')!.textContent!, box: section.getBoundingClientRect() }))
      .sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
    const lefts = [...new Set(boxes.map(({ box }) => Math.round(box.left)))];
    return {
      titles: lefts.map((left) => boxes.filter(({ box }) => Math.round(box.left) === left).map(({ title }) => title)),
      widths: [...new Set(boxes.map(({ box }) => Math.round(box.width)))],
      tops: [...new Set(lefts.map((left) => Math.round(boxes.find(({ box }) => Math.round(box.left) === left)!.box.top)))],
    };
  });

const openSettings = async (card: Locator) => {
  await openTab(card, 'Settings');
  await expect(card.locator('.settings-drying')).toBeVisible();
};

for (const { form, state, width, height, titles, share } of [
  { form: 'wide', state: 'device-settings', width: 1440, height: 900, titles: [['Mop washing'], ['Emptying the bin', 'Mop drying']], share: 1 / 2 },
  { form: 'medium', state: 'device-settings', width: 900, height: 1000, titles: [['Mop washing'], ['Emptying the bin', 'Mop drying']], share: 1 / 2 },
  { form: 'narrow', state: 'device-settings', width: 390, height: 844, titles: [['Mop washing', 'Emptying the bin', 'Mop drying']], share: 1 },
] as const) {
  test(`the settings stand in their columns, ${form}, ${state}`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const card = await openDemo(page, { state, view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(new RegExp(form));
    await openSettings(card);
    const found = await columns(card);
    expect(found.titles).toEqual(titles);
    // Of one width and beginning at one height.
    expect(found.widths).toHaveLength(1);
    expect(found.tops).toHaveLength(1);
    const gap = 20;
    const whole = (await card.locator('.zones-settings').boundingBox())!.width;
    expect(Math.abs(found.widths[0] - whole * share)).toBeLessThan(gap);
  });
}

test('the list of groups stands beside the sections on a wide card and above them on others, one element', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'device-settings', view: 'panel' });
  await openSettings(card);
  const list = card.locator('.group-list');
  const floors = list.getByRole('button', { name: 'Floors', exact: true });
  await floors.click();
  await expect(card.locator('.settings-driving')).toBeVisible();
  await expect(card.locator('.settings-drying')).toHaveCount(0);
  await expect(floors).toHaveAttribute('aria-current', 'true');
  await expect(floors).toBeFocused();
  const boxes = async () => ({
    list: (await list.boundingBox())!,
    zones: (await card.locator('.zones-settings').boundingBox())!,
    buttons: await list.getByRole('button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height)),
  });
  const wide = await boxes();
  expect(wide.list.width).toBe(240);
  expect(wide.zones.x - (wide.list.x + wide.list.width)).toBe(20);
  expect(wide.zones.y).toBe(wide.list.y);
  expect(wide.buttons).toEqual([44, 44, 44, 44, 44, 44]);
  for (const [width, height] of [[900, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(card.locator('.shell')).toHaveClass(width === 900 ? /medium/ : /narrow/);
    // The same button, still with the focus.
    await expect(floors).toBeFocused();
    const above = await boxes();
    expect(above.buttons, `${width} px`).toEqual([40, 40, 40, 40, 40, 40]);
    expect(above.zones.y, `${width} px`).toBeGreaterThanOrEqual(above.list.y + above.list.height + 12);
    expect(above.zones.x, `${width} px`).toBe(above.list.x);
  }
  await list.getByRole('button', { name: 'Carpets', exact: true }).click();
  await expect(card.locator('.settings-vacuuming')).toBeVisible();
});

test('on a phone the groups stand in rows inside the card, and the last one can be tapped', { tag: '@phone' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await openDemo(page, { state: 'device-settings', view: 'card' });
  await openSettings(card);
  const groups = card.locator('.group-list').getByRole('button');
  const outer = (await card.locator('.panel').boundingBox())!;
  const boxes = await groups.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBeGreaterThan(1);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(outer.x);
    expect(box.right).toBeLessThanOrEqual(outer.x + outer.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(groups).toHaveCount(6);
  await groups.last().tap();
  await expect(groups.last()).toHaveAttribute('aria-current', 'true');
  await expect(card.locator('.parts')).toBeVisible();
});

test('the volume dragged in its row goes once, on release, and the row stays open', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let sent = 0;
  page.on('console', (message) => {
    sent += message.text().includes('sending set_device_setting') ? 1 : 0;
  });
  const card = await openDemo(page, { state: 'device-settings', view: 'panel' });
  await openSettings(card);
  await card.locator('.group-list').getByRole('button', { name: 'Vacuum', exact: true }).click();
  const row = card.locator('button.setting-row', { hasText: 'Volume' });
  await row.click();
  const slider = card.locator('.setting-slider input');
  await expect(slider).toHaveAttribute('aria-valuetext', '50%');
  // Each mark on one line, also the last one, at the end of the slider.
  const marks = await card.locator('.setting-marks span').evaluateAll((all) => all.map((one) => [one.textContent, one.getClientRects()[0].height < 20]));
  expect(marks).toEqual([['10%', true], ['100%', true]]);
  const { x, y, width, height } = (await slider.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  for (const part of [0.6, 0.7, 0.8]) {
    await page.mouse.move(x + width * part, y + height / 2, { steps: 3 });
  }
  // The row tells the step under the thumb, and nothing went yet.
  await expect(row).not.toContainText('50%');
  const chosen = (await slider.getAttribute('aria-valuetext'))!;
  await expect(row).toContainText(chosen);
  expect(sent).toBe(0);
  await page.mouse.up();
  await expect.poll(() => sent).toBe(1);
  await expect(row).not.toHaveAttribute('aria-busy', 'true');
  await expect(row).toContainText(chosen);
  await expect(slider).toHaveAttribute('aria-valuetext', chosen);
  expect(sent).toBe(1);
});

test('who may change the group is told above both columns, which still scroll to their last row', { tag: '@desktop' }, async ({ page }) => {
  // Just high enough for a view that does not scroll, so that the columns are higher than it.
  await page.setViewportSize({ width: 1440, height: 660 });
  const card = await openDemo(page, { state: 'settings-admins', view: 'panel' });
  await openSettings(card);
  await expect(card.locator('.shell')).toHaveClass(/\bfixed\b/);
  await card.locator('.group-list').getByRole('button', { name: 'Vacuum', exact: true }).click();
  await expect(card.locator('.settings-drying')).toHaveCount(0);
  const line = (await card.getByText('Only a Home Assistant administrator can change these settings.', { exact: true }).boundingBox())!;
  const list = (await card.locator('.group-list').boundingBox())!;
  const columnsOf = card.locator('.zone-list, .zone-stage');
  await expect(columnsOf).toHaveCount(2);
  for (const column of await columnsOf.all()) {
    expect(line.y + line.height).toBeLessThanOrEqual((await column.boundingBox())!.y);
  }
  expect(line.x).toBeGreaterThanOrEqual(list.x + list.width);
  expect(line.y).toBe(list.y);
  // The columns scroll, not the panel.
  expect(await columnsOf.first().evaluate((column) => column.scrollHeight - column.clientHeight)).toBeGreaterThan(0);
  expect(await card.locator('.panel').evaluate((panel) => panel.scrollHeight - panel.clientHeight)).toBeLessThanOrEqual(0);
  for (const column of await columnsOf.all()) {
    const last = column.locator('.setting-row').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
});

test('a switch changes by click and by keyboard, and a double click ends where it began', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'device-settings', view: 'panel' });
  await openSettings(card);
  await card.locator('.group-list').getByRole('button', { name: 'Floors', exact: true }).click();
  const gaps = card.getByRole('switch', { name: 'Narrow gaps' });
  const done = async (on: boolean) => {
    await expect(gaps).toBeChecked({ checked: on });
    await expect(gaps).not.toHaveAttribute('aria-busy', 'true');
    await expect(gaps).toBeChecked({ checked: on });
  };
  await done(false);
  // Anywhere on the row, also far from its track.
  await gaps.click({ position: { x: 5, y: 20 } });
  await done(true);
  await expect(gaps).toBeFocused();
  await page.keyboard.press('Space');
  await done(false);
  // Held, with an even number of clicks if each repeat gave one.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('Enter');
    await expect(gaps).toBeChecked();
  }
  await page.keyboard.up('Enter');
  await done(true);
  await gaps.dblclick();
  await done(true);
});

test('a room is opened and changed in a narrow column, and stays open', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openDemo(page, { state: 'dock-settings', view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass(/medium/);
  await card.locator('.setting-rows').getByRole('button', { name: /^Mode/ }).click();
  await card.getByRole('button', { name: 'Customize', exact: true }).click();
  // It may come to where Customize was.
  await swapped(page);
  await card.getByRole('button', { name: /^Room settings/ }).click();
  const rooms = card.getByRole('group', { name: 'Room settings', exact: true });
  const hallway = rooms.getByRole('button', { name: /^Hallway/ });
  await hallway.click();
  const choices = rooms.getByRole('group', { name: 'Hallway', exact: true });
  const wanted = choices.locator('.setting-option[aria-pressed="false"]').filter({ hasText: /^×/ });
  const text = (await wanted.textContent())!;
  // Nothing of an open room is wider than the column.
  const [outer, inner] = [(await rooms.boundingBox())!, (await choices.boundingBox())!];
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
  expect(await rooms.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0);
  await wanted.click();
  await expect(choices.getByRole('button', { name: text, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(hallway).toContainText(text);
  await expect(hallway).toHaveAttribute('aria-expanded', 'true');
});

test('the rooms scroll in the sheet between its head and Clean, which stay in view', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'dock-settings', view: 'panel' });
  const sheet = card.locator('dialog.settings-sheet');
  const rooms = sheet.getByRole('button', { name: /^Room settings/ });
  // A click while the first data of the page moves the line can be lost (see
  // `openTab`), and the sheet takes no tap right after it opened.
  await expect(async () => {
    if (!(await sheet.isVisible())) {
      await card.locator('.settings-line').click({ timeout: 1000 });
    }
    await sheet.getByRole('button', { name: 'Customize', exact: true }).click({ timeout: 1000 });
    await expect(rooms).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await rooms.click();
  const last = sheet.locator('.room-rows .setting-row:not(.room-reset-start)').last();
  const clean = sheet.locator('.sheet-clean');
  const head = sheet.getByRole('button', { name: 'Close', exact: true });
  const inView = async () => {
    const box = (await sheet.boundingBox())!;
    const [top, bottom] = [(await head.boundingBox())!, (await clean.boundingBox())!];
    expect(top.y).toBeGreaterThanOrEqual(box.y);
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(box.y + box.height);
  };
  await sheet.locator('.room-rows .setting-row').first().click();
  await inView();
  // Nothing the keyboard moves to, down and back up, is left under Clean or the head.
  const covered = await sheet.evaluate(async (box) => {
    const parts = [...box.querySelectorAll<HTMLElement>('.room-rows button')];
    const edge = (part: string) => box.querySelector(part)!.getBoundingClientRect();
    const left: string[] = [];
    for (const part of [...parts, ...[...parts].reverse()]) {
      part.focus();
      // WebKit scrolls to the focus in the next frame.
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      const { top, bottom } = part.getBoundingClientRect();
      const [head, foot] = [edge('.sheet-top').bottom, edge('.sheet-foot').top];
      if (top < head || bottom > foot) {
        left.push(`${part.textContent}: ${top} to ${bottom}, not in ${head} to ${foot}`);
      }
    }
    return left;
  });
  expect(covered).toEqual([]);
  await last.click();
  await sheet.evaluate((box) => box.scrollTo(0, box.scrollHeight));
  await expect(sheet).not.toHaveAttribute('data-more');
  await inView();
  // The end of the last room stands above Clean.
  const end = (await sheet.locator('.room-rows').boundingBox())!;
  expect(end.y + end.height).toBeLessThanOrEqual((await clean.boundingBox())!.y);
});

test('settings for all rooms are suggested in the sheet and saved at once', { tag: '@phone' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const card = await openDemo(page, { state: 'room-settings', view: 'panel' });
  await card.locator('.settings-line').click();
  const sheet = card.locator('dialog.settings-sheet');
  const start = sheet.getByRole('button', { name: 'Suggest settings', exact: true });
  // The sheet takes no tap right after it opened.
  await expect(async () => {
    await start.click({ timeout: 1000 });
    await expect(sheet.getByRole('heading', { name: 'Suggestion for the rooms' })).toBeFocused({ timeout: 1000 });
  }).toPass();
  await swapped(page);
  const rows = sheet.locator('.suggest-room');
  await rows.first().click();
  await sheet.getByRole('radio', { name: /^More thorough/ }).click();
  await expect(sheet.getByRole('img', { name: /^Passes: ×2/ })).toHaveCount(await rows.count());
  // Nothing to tap or to read of a room stands past an edge (the sheet cuts it off, so its
  // scroll width does not tell), and Save and Cancel are in view.
  const past = await sheet.evaluate((box) => {
    const edge = box.getBoundingClientRect();
    return [...box.querySelectorAll('button:not(.sheet-back), .suggest-room .icon, .suggest-levels > *')]
      .filter((one) => {
        const { left, right } = one.getBoundingClientRect();
        return left < edge.left + 16 || right > edge.right - 16;
      })
      .map((one) => one.outerHTML.slice(0, 80));
  });
  expect(past).toEqual([]);
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
  await shot(card, testInfo, 'room-suggestion-phone');
  await save.click();
  // The focus is back on the button it began with, and the rooms have what was saved.
  await expect(start).toBeFocused();
  // A tap right after the one on Save is taken for its second one.
  await expect(async () => {
    await sheet.getByRole('button', { name: /^Room settings/ }).click();
    await expect(sheet.locator('.room-rows .setting-option-note').first()).toContainText('×2', { timeout: 1000 });
  }).toPass();
  await expect(page.locator('#log')).toContainText(/answered roborock_dashboard\/control set_room_settings( \d+)+/);
});

test('a user who may not delete the settings of all rooms is told so under the row, which opens nothing', { tag: '@phone' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const card = await openDemo(page, { state: 'room-settings-admins', view: 'panel' });
  await card.locator('.settings-line').click();
  const sheet = card.locator('dialog.settings-sheet');
  const row = sheet.getByRole('button', { name: 'Delete the room settings…', exact: true });
  // The sheet takes no tap right after it opened.
  await expect(async () => {
    await sheet.getByRole('button', { name: /^Room settings/ }).click();
    await expect(row).toBeVisible({ timeout: 1000 });
  }).toPass();
  await swapped(page);
  const why = sheet.getByText('Only a Home Assistant administrator can delete the settings of all rooms.', { exact: true });
  await why.scrollIntoViewIfNeeded();
  await expect(why).toBeInViewport({ ratio: 1 });
  await expect(row).toHaveAttribute('aria-disabled', 'true');
  const [button, line] = [(await row.boundingBox())!, (await why.boundingBox())!];
  expect(line.y).toBeGreaterThanOrEqual(button.y + button.height);
  await shot(card, testInfo, 'room-reset-admins-phone');
  // A finger that lands on it all the same.
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(sheet.getByText('Delete the settings of all rooms?')).toHaveCount(0);
  await expect(row).toBeVisible();
});

test('deleting the settings of all rooms asks in the sheet: Cancel has the focus, the switch wakes the red button in view', { tag: '@phone' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const card = await openDemo(page, { state: 'room-settings', view: 'panel' });
  await card.locator('.settings-line').click();
  const sheet = card.locator('dialog.settings-sheet');
  const row = sheet.getByRole('button', { name: 'Delete the room settings…', exact: true });
  // The sheet takes no tap right after it opened.
  await expect(async () => {
    await sheet.getByRole('button', { name: /^Room settings/ }).click();
    await expect(row).toBeVisible({ timeout: 1000 });
  }).toPass();
  await swapped(page);
  await row.click();
  await expect(sheet.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await expect(sheet.getByText('Delete the settings of all rooms?')).toBeInViewport({ ratio: 1 });
  const red = sheet.getByRole('button', { name: 'Delete the settings', exact: true });
  await expect(red).toBeInViewport({ ratio: 1 });
  await expect(red).toHaveAttribute('aria-disabled', 'true');
  // Nor does the page right after it came.
  await expect(() => sheet.getByRole('switch', { name: 'I understand that this cannot be undone' }).setChecked(true, { timeout: 1000 })).toPass();
  await expect(red).not.toHaveAttribute('aria-disabled');
  await shot(card, testInfo, 'room-reset-phone');
  await red.click();
  // Both steps went: the page is gone with Room settings, and the focus stays in the sheet.
  await expect(row).toHaveCount(0);
  await expect(sheet.getByRole('heading', { name: 'How to clean' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await expect(page.locator('#log')).toContainText('answered roborock_dashboard/control reset_room_settings');
});
