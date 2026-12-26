// The cleaning settings where only a browser can tell: how often the water
// slider sends, by a drag of a real pointer and by real keys. What each row holds
// and what a choice sends is in the unit tests (src/ui/settings.test.tsx), and the
// sheet of a phone, which needs a real modal dialog.
import type { Locator, Page } from '@playwright/test';
import { chooseArea, drawn, expect, keepLog, loadedMap, openDemo, openTab, resize, test, touchSession, swapped, mapOf } from './card';

/**
 * Counts the controls the card sends, by its debug line at the moment it sends one
 * (the demo answers 150 ms later: a count of the answers would let an early send
 * pass), and the answers, by the line the demo writes then.
 */
async function countControls(page: Page): Promise<{ sent: () => number; answered: () => Promise<number> }> {
  let sent = 0;
  page.on('console', (message) => {
    if (message.text().includes('sending set_setting')) {
      sent += 1;
    }
  });
  const lines = await keepLog(page);
  return {
    sent: () => sent,
    answered: async () => (await lines()).filter((line) => line.startsWith('answered roborock_dashboard/control ')).length,
  };
}

/** Waits for a round trip to the page, so that its console lines before now have arrived. */
const flushed = (page: Page) => page.evaluate(() => undefined);

/** The step the slider shows, from its value text ("Medium, 15"). */
const step = async (slider: Locator) => Number((await slider.getAttribute('aria-valuetext'))!.split(', ').pop());

/** The keys' wait of the slider (KEY_WAIT_MS of src/ui/step-slider.tsx, which the browser tests do not import). */
const KEY_WAIT_MS = 1000;

/** Stops the page's timers a moment from now: from there they run only as the test steps them. */
async function pause(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
}

/** Waits until the choice sent before is no longer pending. */
const settled = (slider: Locator) => expect(slider).not.toHaveAttribute('aria-disabled', 'true');

test('the water slider sends once: on release, and once after arrow keys', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { sent, answered } = await countControls(page);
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
  await flushed(page);
  expect(sent()).toBe(0);
  await page.mouse.up();
  await expect.poll(sent).toBe(1);
  await expect.poll(answered).toBe(1);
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
  await flushed(page);
  expect(sent()).toBe(1);
  await page.clock.runFor(100);
  await expect.poll(sent).toBe(2);
  await page.clock.resume();
  await expect.poll(answered).toBe(2);
  await settled(slider);
  expect(await step(slider)).toBe(dropped + 3);

  // Enter sends at once; leaving it then sends nothing more.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect.poll(sent).toBe(3);
  await expect.poll(answered).toBe(3);
  await settled(slider);
  await pause(page);
  await page.clock.runFor(KEY_WAIT_MS * 2);
  await flushed(page);
  expect(sent()).toBe(3);
  expect(await step(slider)).toBe(dropped + 2);
});

// Polish has the longest words ("Bardzo duży, 30"), at the end of the slider.
for (const [layout, px, lang] of [
  ['wide', 1440, 'en'],
  ['medium', 800, 'pl'],
] as const) {
  test(`while dragged the water slider shows its step over the thumb, unclipped, in a ${layout} card (${lang})`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const card = await openDemo(page, { state: 'settings', lang });
    await resize(page, px);
    await expect(card.locator('.shell')).toHaveClass(new RegExp(`\\b${layout}\\b`));
    // The Settings section of a phone is not there: the rows are in the first section.
    await expect(card.locator('section.part-settings')).toBeHidden();
    const row = card.locator('button.setting-row').nth(2);
    await row.click();
    const slider = card.locator('.setting-slider input');
    const { x, y, width, height } = (await slider.boundingBox())!;
    const at = (index: number) => x + 12 + ((width - 24) * index) / 29;
    await page.mouse.move(at(4), y + height / 2);
    await page.mouse.down();
    await page.mouse.move(at(14), y + height / 2, { steps: 4 });
    const bubble = card.locator('.setting-bubble');
    await expect(bubble).toHaveText(/, 15$/);
    await expect(row.locator('.setting-value')).toHaveText((await bubble.textContent())!);
    const box = (await bubble.boundingBox())!;
    // Over the thumb: about its centre (its point slides from its left to its right edge along the slider), above the track.
    expect(Math.abs(box.x + box.width / 2 - at(14))).toBeLessThan(4);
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
    // At either end it stays within the rows.
    for (const end of [0, 29]) {
      await page.mouse.move(at(end), y + height / 2, { steps: 4 });
      await expect(bubble).toHaveText(new RegExp(`, ${end + 1}$`));
      const edge = (await bubble.boundingBox())!;
      expect(edge.x).toBeGreaterThanOrEqual(section.x);
      expect(edge.x + edge.width).toBeLessThanOrEqual(section.x + section.width);
    }
    await page.mouse.up();
    await expect(bubble).toHaveCount(0);
  });
}

// A phone shows the Settings line instead of the rows; it opens the sheet, a modal
// dialog: the focus starts on Close, Tab stays inside it, Esc closes it and the
// focus goes back to the line. The water slider is the same one as in the rows,
// and its bubble is not cut by the sheet that scrolls.
test('the settings sheet keeps the focus and closes with Esc', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'settings' });
  const line = card.locator('button.settings-line');
  await expect(line).toBeVisible();
  await expect(card.locator('.setting-rows')).toBeHidden();
  // The line is the row of a framed Clean section under the action row, not a section of its own look.
  const own = card.locator('section.part-settings');
  await expect(own.locator('.section-title')).toHaveText('Clean');
  await expect(own.locator('button.settings-line')).toBeVisible();
  expect(await own.evaluate((element) => getComputedStyle(element).paddingTop)).toBe('16px');
  const buttons = (await card.locator('.control-row').boundingBox())!;
  expect((await own.boundingBox())!.y).toBeGreaterThanOrEqual(buttons.y + buttons.height);
  const sheet = card.locator('dialog.settings-sheet');
  await expect(sheet).toBeHidden();
  await line.focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  // Modal: the page behind it is inert, which a dialog shown otherwise is not.
  expect(await sheet.evaluate((dialog) => dialog.matches(':modal'))).toBe(true);
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  // Tab goes round inside the sheet (or out to the browser), never to the card behind it.
  const behind = () =>
    sheet.evaluate((dialog) => {
      const active = (dialog.getRootNode() as ShadowRoot).activeElement;
      return active !== null && !dialog.contains(active);
    });
  const count = await sheet.locator('button, input').count();
  for (let key = 0; key < count + 2; key += 1) {
    await page.keyboard.press('Tab');
    expect(await behind()).toBe(false);
  }
  // The sheet from the bottom, the width of the window and no higher than it.
  const box = (await sheet.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.width).toBe(view.width);
  expect(box.y + box.height).toBe(view.height);
  expect(box.height).toBeLessThanOrEqual(view.height);
  // Its slider shows the bubble whole while it is dragged.
  const slider = sheet.locator('.setting-slider input');
  await slider.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await slider.boundingBox())!;
  const at = (index: number) => x + 12 + ((width - 24) * index) / 29;
  await page.mouse.move(at(4), y + height / 2);
  await page.mouse.down();
  await page.mouse.move(at(29), y + height / 2, { steps: 4 });
  const bubble = sheet.locator('.setting-bubble');
  await expect(bubble).toHaveText(/, 30$/);
  const shown = (await bubble.boundingBox())!;
  const around = (await sheet.boundingBox())!;
  expect(shown.x).toBeGreaterThanOrEqual(around.x);
  expect(shown.x + shown.width).toBeLessThanOrEqual(around.x + around.width);
  expect(shown.y).toBeGreaterThanOrEqual(around.y);
  await page.mouse.move(at(4), y + height / 2, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(line).toBeFocused();
  // Open again, and the card becomes wide: the line is gone, the sheet closes and the
  // focus goes to the Mode row, which took its place.
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  // With the line scrolled out of the viewport behind the sheet (it still has its box then).
  await page.evaluate(() => document.scrollingElement!.scrollTo(0, 1e6));
  await expect.poll(async () => (await line.boundingBox())!.y).toBeLessThan(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(sheet).toBeHidden();
  await expect(card.locator('button.setting-row').first()).toBeFocused();
});

// The buttons of an unfinished clean and of an error on a phone: which element a tap
// hits and where the note stands need a real browser. Which button each state has
// and its words are in the unit tests (src/data/controls.test.tsx, src/ui/controls.test.tsx).
test('a phone resumes an unfinished clean and starts out of an error, under its note', { tag: '@phone' }, async ({ page }) => {
  /** The button in the middle of the action row is the one a tap there hits, and the note is below it. */
  async function tapped(card: Locator, name: RegExp, note: RegExp): Promise<void> {
    const button = card.locator('.control-row').getByRole('button', { name });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await expect(card.locator('.control-note')).toHaveText(note);
    // Measured in one go: what loads meanwhile above them moves both.
    const seen = await button.evaluate((node) => {
      const root = node.getRootNode() as ShadowRoot;
      const { x, y, width, height, bottom } = node.getBoundingClientRect();
      return {
        hit: node.contains(root.elementFromPoint(x + width / 2, y + height / 2)),
        below: root.querySelector('.control-note')!.getBoundingClientRect().top >= bottom,
      };
    });
    expect(seen, 'a tap in the middle of the button hits it, the note is below it').toEqual({ hit: true, below: true });
    await button.click();
    await expect(card.locator('.control-row').getByRole('button', { name: 'Pause' })).toBeVisible();
  }
  await tapped(await openDemo(page, { state: 'unfinished' }), /^Resume$/, /^Tap “Resume” to continue this clean\./);
  await tapped(await openDemo(page, { state: 'error' }), /^Clean: whole home/, /^Fix the problem first, then tap “Clean”\.$/);
});

// Choosing rooms on the map: which element a tap hits needs a real browser. The
// rooms' names and the dimming are in the unit tests (src/ui/room-choice.test.tsx).
test('a tap inside a room chooses it', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'past-map' });
  await loadedMap(card);
  // With Whole home the names are on the map already, read only: a tap on one
  // goes through it to the map.
  const read = card.locator('.map-room.read');
  await expect(read).not.toHaveCount(0);
  const readBox = (await read.first().boundingBox())!;
  expect(
    await card.evaluate(
      (host, point) => !!host.shadowRoot!.elementFromPoint(point.x, point.y)?.closest('.map-room'),
      { x: readBox.x + readBox.width / 2, y: readBox.y + readBox.height / 2 },
    ),
  ).toBe(false);
  await chooseArea(card, 'Rooms');
  const names = card.locator('.map-room');
  await expect(names).not.toHaveCount(0);
  await expect(card.locator('.map-hint')).toHaveText('Tap rooms to choose them');
  // A tap a little above a tab, on the edge of its track, hits it too.
  expect(
    await card.getByRole('radio', { name: 'Rooms' }).evaluate((tab) => {
      const { x, y, width } = tab.getBoundingClientRect();
      return (tab.getRootNode() as ShadowRoot).elementFromPoint(x + width / 2, y - 3) === tab;
    }),
  ).toBe(true);
  // A spot of the picture beside a name, where the tap hits the map itself:
  // neither a name nor a pin.
  const name = names.first();
  const { x, y, width, height } = (await name.boundingBox())!;
  const at = { x: x + width / 2, y: y + height + 4 };
  expect(
    await card.evaluate(
      (host, point) => host.shadowRoot!.elementFromPoint(point.x, point.y)?.matches('.map-clip > .map') ?? false,
      at,
    ),
  ).toBe(true);
  await page.mouse.click(at.x, at.y);
  // The tap chose the room under it, whichever it is.
  const chosen = card.locator('.map-room[aria-pressed="true"]');
  await expect(chosen).toHaveCount(1);
  const label = (await chosen.textContent())!;
  await expect(card.getByRole('radio', { name: 'Rooms (1)' })).toBeChecked();
  await expect(card.locator('.control-clean .control-label')).toHaveText(`Clean: ${label}`);
});

// The cleaning order: that a tap on a room of the picture, under its name and
// disc, numbers it needs a real browser. Each state of the editor is in the unit
// tests (src/panels/now/now.test.tsx, src/ui/order-section.test.tsx).
test('taps on two rooms in Order number them 1 and 2, and Save sends that order', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = await keepLog(page);
  const card = await openDemo(page, { state: 'past-map' });
  await loadedMap(card);
  await card.getByRole('button', { name: 'Order', exact: true }).click();
  await expect(card.locator('.map-hint')).toHaveText('Tap the rooms in cleaning order');
  const rooms = card.locator('button.map-room');
  const picked: string[] = [];
  for (const index of [1, 0]) {
    const room = rooms.nth(index);
    picked.push((await room.getAttribute('data-room'))!);
    await room.click();
    await expect(room.locator('.map-room-check')).toHaveText(String(picked.length));
  }
  await swapped(page);
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(async () => (await lines()).filter((line) => line.startsWith('answered roborock_dashboard/control order')))
    .toEqual([`answered roborock_dashboard/control order ${picked.join(' ')}`]);
});

// Where the focus goes as the editor of the order opens and closes: the stylesheet
// hides one of its two sections, and only a browser says which one can take it.
for (const [form, width, shown] of [
  ['wide', 1440, '.part-controls'],
  ['narrow', 390, '.part-settings'],
] as const) {
  test(`the focus follows the editor of the order in a ${form} card`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const card = await openDemo(page, { state: 'past-map' });
    await loadedMap(card);
    const order = card.getByRole('button', { name: 'Order', exact: true });
    await order.click();
    await expect(card.locator(shown)).toBeFocused();
    await swapped(page);
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(order).toBeFocused();
  });
}

// Clean stands right where Cancel was, so the second tap of a double tap hits it: only a
// browser says what lies under the finger. The guard is `useSwapGuard` of src/ui/press.ts.
for (const [place, state] of [
  ['the editor of the order', 'past-map'],
  ['the suggestion for the rooms', 'room-settings'],
] as const) {
  test(`a double tap on Cancel of ${place} does not start a clean`, { tag: '@phone' }, async ({ page }) => {
    const lines = await keepLog(page);
    const ignored: string[] = [];
    page.on('console', (message) => {
      if (message.text().includes('a tap ignored')) {
        ignored.push(message.text());
      }
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const card = await openDemo(page, { state, view: 'panel' });
    await loadedMap(card);
    const start = card.getByRole('button', { name: 'Suggest settings', exact: true });
    if (state === 'past-map') {
      await card.getByRole('button', { name: 'Order', exact: true }).tap();
    } else {
      await card.locator('.settings-line').tap();
      // The sheet takes no tap right after it opened.
      await expect(async () => {
        await card.getByRole('button', { name: /^Room settings/ }).tap();
        await expect(start).toBeVisible({ timeout: 1000 });
      }).toPass();
      await swapped(page);
      await start.tap();
    }
    const cancel = card.getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await swapped(page);
    const box = (await cancel.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.touchscreen.tap(x, y);
    await expect(cancel).toBeHidden();
    await page.touchscreen.tap(x, y);
    // The second tap came, whatever it did.
    const starts = async () => (await lines()).filter((line) => /whole_home|vacuum\.start/.test(line));
    await expect.poll(async () => ignored.length + (await starts()).length).toBeGreaterThan(0);
    await flushed(page);
    expect(await starts()).toEqual([]);
  });
}

// The sheet hangs from the bottom of the window, so a room that opens in it pushes what stands
// over it up, and its choices come under the finger (ui/taps.ts).
test('a double tap on a room in the sheet changes nothing of it', { tag: '@phone' }, async ({ page }) => {
  const lines = await keepLog(page);
  const ignored: string[] = [];
  page.on('console', (message) => void (message.text().includes('a tap ignored') && ignored.push(message.text())));
  await page.setViewportSize({ width: 390, height: 1300 });
  const card = await openDemo(page, { state: 'room-settings', view: 'panel' });
  await loadedMap(card);
  await card.locator('.settings-line').tap();
  const room = card.locator('dialog .room-rows .setting-row:not(.room-reset-start)').last();
  // The sheet takes no tap right after it opened.
  await expect(async () => {
    await card.locator('dialog').getByRole('button', { name: /^Room settings/ }).tap();
    await expect(room).toBeVisible({ timeout: 1000 });
  }).toPass();
  await swapped(page);
  // Once slowly, to see which other choice comes to where the row was.
  const row = (await room.boundingBox())!;
  await room.tap();
  await expect(room).toHaveAttribute('aria-expanded', 'true');
  const at = await card.locator('dialog .room-rows .setting-option[aria-pressed="false"]').evaluateAll((all, { y, height }) => {
    const boxes = all.map((one) => one.getBoundingClientRect());
    const over = boxes.map((box) => ({ x: box.x + box.width / 2, from: Math.max(box.y, y), to: Math.min(box.bottom, y + height) }));
    return over.sort((one, other) => other.to - other.from - (one.to - one.from))[0];
  }, row);
  expect(at.to - at.from, 'a choice comes to where the row was').toBeGreaterThan(8);
  await swapped(page);
  await room.tap();
  await expect(room).toHaveAttribute('aria-expanded', 'false');
  await swapped(page);
  const [x, y] = [at.x, (at.from + at.to) / 2];
  await page.touchscreen.tap(x, y);
  await expect(room).toHaveAttribute('aria-expanded', 'true');
  await page.touchscreen.tap(x, y);
  const written = async () => (await lines()).filter((line) => line.includes('set_room_settings'));
  // The second tap came, whatever it did.
  await expect.poll(async () => ignored.length + (await written()).length).toBeGreaterThan(0);
  expect(await written()).toEqual([]);
});

// The dimming and the ring have the box of the picture, which is larger than the
// whole map where the picture has margins. WebKit then let a finger move the page.
test('the rooms of a clean, chosen or running, do not widen the page where the picture has wide margins', { tag: '@phone' }, async ({ page }) => {
  for (const [state, layer] of [
    ['cleaning-rooms', 'svg.map-room-ring'],
    ['past-map', 'canvas.map-rooms-dim'],
    // The form of a clean of the schedule, which chooses rooms on the same layer.
    ['schedules', 'canvas.map-rooms-dim'],
  ] as const) {
    const card = await openDemo(page, { state });
    if (state === 'schedules') {
      await openTab(card, 'Schedule');
      await card.locator('.entries li').nth(1).getByRole('button').click();
      await expect(card.locator('.schedule-save')).toBeVisible();
      await card.locator('.map-view').scrollIntoViewIfNeeded();
    }
    await loadedMap(card);
    if (state === 'past-map') {
      await expect(card.locator('.map-room.read')).not.toHaveCount(0);
      await chooseArea(card, 'Rooms');
    }
    await expect(card.locator(layer)).toBeVisible();
    const measure = () => card.evaluate((host, layer) => {
      const root = host.shadowRoot!;
      // The picture of the demo has no margins: as large as one that has.
      const holder = [...root.querySelectorAll<HTMLElement>('*')].find((element) => element.style.getPropertyValue('--img-width'))!;
      holder.style.setProperty('--img-left', '-40%');
      holder.style.setProperty('--img-width', '180%');
      // Names and pins lie on the map itself, never on the margins this moves them to.
      for (const spot of root.querySelectorAll<HTMLElement>('.map-over > :not(.map-cut, .map-rooms-dim, .map-rooms-shade, .map-room-ring)')) {
        spot.style.display = 'none';
      }
      const { left, right } = root.querySelector('.map-clip > .map')!.getBoundingClientRect();
      const drawn = root.querySelector(layer)!.getBoundingClientRect();
      return {
        beyond: right > document.documentElement.clientWidth,
        together: Math.abs(drawn.left - left) < 0.5 && Math.abs(drawn.right - right) < 0.5,
        wider: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, layer);
    // Again when the card drew the map anew meanwhile.
    await expect(async () => {
      expect(await measure(), state).toEqual({ beyond: true, together: true, wider: 0 });
    }).toPass({ timeout: 5000 });
  }
});

/**
 * Moves the only zone of a map to a place of its picture, the picture as wide as one with
 * margins where `margins`, and says how much wider than its box the page (or `box`) then is.
 */
const zoneAt = (map: Locator, place: Record<'--x1' | '--y1' | '--x2' | '--y2', string>, margins: boolean, box?: string) =>
  map.evaluate(
    (view: HTMLElement, [at, wide, name]) => {
      view.style.setProperty('--img-left', wide ? '-40%' : '0%');
      view.style.setProperty('--img-width', wide ? '180%' : '100%');
      // Names and pins lie on the map itself, never on the margins this moves them to.
      for (const spot of view.querySelectorAll<HTMLElement>('.map-over > :not(.map-cut, .zone-layer)')) {
        spot.style.display = 'none';
      }
      const zone = view.querySelector<HTMLElement>('.map-zone')!;
      for (const [side, value] of Object.entries(at)) {
        zone.style.setProperty(side, value);
      }
      const holder = name ? view.closest<HTMLElement>(name)! : document.documentElement;
      return {
        beyond: zone.getBoundingClientRect().right > view.getBoundingClientRect().right,
        wider: holder.scrollWidth - holder.clientWidth,
      };
    },
    [place, margins, box] as const,
  );

/** Whether a press on the outer side of the × and of the right handles of the only zone reaches them. */
const edgesHit = (map: Locator) =>
  map.evaluate((view) => {
    const root = view.getRootNode() as ShadowRoot;
    return ['.zone-remove', '.zone-handle[data-corner="ne"]', '.zone-handle[data-corner="se"]'].map((name) => {
      const target = view.querySelector(name)!;
      const { right, top, height } = target.getBoundingClientRect();
      return target.contains(root.elementFromPoint(right - 5, top + height / 2));
    });
  });
/** How far the label of the only zone reaches beyond the cut of the map, and beside its zone, on the right. */
const labelBeyond = (map: Locator) =>
  map.evaluate((view) => {
    const right = (name: string) => view.querySelector(name)!.getBoundingClientRect().right;
    return { cut: Math.max(0, right('.zone-size') - right('.map-cut.zones-cut')), zone: Math.max(0, right('.zone-label') - right('.map-zone')) };
  });
const ALL_HIT = [true, true, true];
/** On the margin of a picture that has one, and at the right and the upper edge of the whole map. */
const ON_MARGIN = { '--x1': '0.7', '--y1': '0.4', '--x2': '1', '--y2': '0.6' };
const AT_EDGE = { '--x1': '0.6', '--y1': '0.3', '--x2': '1', '--y2': '0.6' };
const AT_TOP = { '--x1': '0.2', '--y1': '0', '--x2': '0.5', '--y2': '0.4' };

test('a zone on the margin of the picture does not widen the page', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'past-map' });
  await loadedMap(card);
  await chooseArea(card, 'Zones');
  await card.getByRole('button', { name: 'Add zone' }).click();
  // Full screen the × and the handles at the edge of the map stay whole and can be pressed.
  const dialog = card.locator('dialog.zones-dialog');
  await swapped(page);
  await dialog.getByRole('button', { name: 'Add zone' }).click();
  await expect(dialog.locator('.map-zone')).toHaveCount(1);
  await expect(async () => {
    for (const place of [AT_EDGE, AT_TOP]) {
      await zoneAt(dialog.locator('.map-view'), place, false);
      expect(await edgesHit(dialog.locator('.map-view'))).toEqual(ALL_HIT);
    }
  }).toPass({ timeout: 5000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  const map = card.locator('.map-view');
  await expect(map.locator('.map-zone')).toHaveCount(1);
  // Again when the card drew the map anew meanwhile.
  await expect(async () => {
    expect(await zoneAt(map, ON_MARGIN, true)).toEqual({ beyond: true, wider: 0 });
  }).toPass({ timeout: 5000 });
});

test('a zone on the margin of the picture does not widen a panel of two columns, and its edges can be pressed', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  const card = await openDemo(page, { state: 'past-map', view: 'panel' });
  await expect(card.locator('.shell')).toHaveClass(/ medium/);
  await loadedMap(card);
  await chooseArea(card, 'Zones');
  await card.getByRole('button', { name: 'Add zone' }).click();
  const map = card.locator('.map-view');
  await expect(map.locator('.map-zone')).toHaveCount(1);
  await expect(async () => {
    expect(await zoneAt(map, ON_MARGIN, true, '.panel')).toEqual({ beyond: true, wider: 0 });
    for (const place of [AT_EDGE, AT_TOP]) {
      await zoneAt(map, place, false);
      expect(await edgesHit(map)).toEqual(ALL_HIT);
    }
  }).toPass({ timeout: 5000 });
  // A narrow zone drawn at the right edge of the map keeps its size in sight.
  await map.locator('.zone-remove').click();
  await expect(map.locator('.map-zone')).toHaveCount(0);
  const { x, y, width, height } = (await map.locator('.map-over').boundingBox())!;
  await page.mouse.move(x + width - 12, y + height * 0.4);
  await page.mouse.down();
  await page.mouse.move(x + width - 8, y + height * 0.5);
  await page.mouse.move(x + width - 2, y + height * 0.6);
  await page.mouse.up();
  await expect(map.locator('.zone-size')).toContainText('too small');
  expect(await labelBeyond(map)).toEqual({ cut: 0, zone: 0 });
  expect(await edgesHit(map)).toEqual(ALL_HIT);
});

// The rooms of a room clean that runs: that the dimming and the ring are drawn
// over the picture itself, at its size and place, needs a real browser. Which
// rooms dim and which is ringed is in the unit tests (src/panels/now/now.test.tsx).
test('a room clean dims the other rooms on the map and rings the room the robot is in', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'cleaning-rooms', view: 'panel' });
  await loadedMap(card);
  const dim = card.locator('canvas.map-rooms-dim');
  const ring = card.locator('svg.map-room-ring');
  await expect(dim).toBeVisible();
  await expect(ring).toBeVisible();
  // The dimming takes the colour out of the picture (a saturation blend) and
  // darkens it lightly; the blend reaches the picture only if no layer between
  // them is isolated: .map-zoom is the isolating ancestor of both, .map-over is not.
  const blend = await card.evaluate((host) => {
    const root = host.shadowRoot!;
    const desaturate = root.querySelector<HTMLElement>('canvas.map-rooms-dim')!;
    const shade = root.querySelector<HTMLElement>('canvas.map-rooms-shade');
    const zoom = root.querySelector<HTMLElement>('.map-zoom')!;
    const over = root.querySelector<HTMLElement>('.map-over')!;
    return {
      mode: getComputedStyle(desaturate).mixBlendMode,
      shade: shade ? getComputedStyle(shade).opacity : null,
      shadeMode: shade ? getComputedStyle(shade).mixBlendMode : null,
      zoom: getComputedStyle(zoom).isolation,
      over: getComputedStyle(over).isolation,
      together: zoom.contains(desaturate) && zoom.contains(root.querySelector('.map-clip > .map')),
      isolating: [...root.querySelectorAll<HTMLElement>('*')].filter(
        (element) => element.contains(desaturate) && getComputedStyle(element).isolation === 'isolate',
      ).every((element) => element.contains(root.querySelector('.map-clip > .map'))),
    };
  });
  expect(blend).toEqual({
    mode: 'saturation',
    shade: '0.38',
    shadeMode: 'normal',
    zoom: 'isolate',
    over: 'auto',
    together: true,
    isolating: true,
  });
  await expect(card.locator('.map-hint')).toHaveCount(0);
  // No name to choose: the names are read only.
  await expect(card.locator('button.map-room')).toHaveCount(0);
  await expect(card.locator('.map-room.read')).not.toHaveCount(0);
  const drawing = await card.evaluate((host) => {
    const root = host.shadowRoot!;
    const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
    const canvas = root.querySelector<HTMLCanvasElement>('canvas.map-rooms-dim')!;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const dimmed = pixels.filter((value, index) => index % 4 === 3 && value > 0).length;
    const line = root.querySelector<SVGPathElement>('.map-room-ring-line')!;
    return {
      img: box('.map-clip > .map').toJSON() as DOMRect,
      dim: box('canvas.map-rooms-dim').toJSON() as DOMRect,
      ring: box('svg.map-room-ring').toJSON() as DOMRect,
      path: line.getBoundingClientRect().toJSON() as DOMRect,
      colour: getComputedStyle(line).stroke.match(/\d+/g)!.slice(0, 3).map(Number),
      dimmed,
      cells: canvas.width * canvas.height,
    };
  });
  // The dimming and the ring lie exactly over the picture.
  for (const layer of [drawing.dim, drawing.ring]) {
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(layer[side] - drawing.img[side]), side).toBeLessThanOrEqual(1);
    }
  }
  // Some cells are dimmed, not all; the ring is inside the picture.
  expect(drawing.dimmed).toBeGreaterThan(0);
  expect(drawing.dimmed).toBeLessThan(drawing.cells);
  expect(drawing.path.width).toBeGreaterThan(10);
  expect(drawing.path.x).toBeGreaterThanOrEqual(drawing.img.x);
  expect(drawing.path.x + drawing.path.width).toBeLessThanOrEqual(drawing.img.x + drawing.img.width);
  // The line is drawn about 3 px wide on screen, not 3 units of the grid, which
  // the map scales up, and stays so when the map is zoomed in.
  const before = await strokePixels(card, drawing.colour);
  expect(before).toBeGreaterThanOrEqual(2);
  expect(before).toBeLessThanOrEqual(5);
  // Zoomed in step by step, to well over twice the size: a line that grew with
  // the zoom would be 6 px or more; a pixel either way is the rounding of an
  // edge that no longer falls on a whole pixel.
  const zoom = card.locator('.map-zoom');
  for (let step = 0; step < 3; step += 1) {
    const transform = await zoom.evaluate((layer: HTMLElement) => layer.style.transform);
    await card.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(() => zoom.evaluate((layer: HTMLElement) => layer.style.transform)).not.toBe(transform);
  }
  await drawn(page);
  expect(Math.abs((await strokePixels(card, drawing.colour)) - before)).toBeLessThanOrEqual(1);
});

/**
 * The pixels of the ring line's colour across its top edge on screen, in a
 * column just inside the part of the ring the map shows (clear of its left
 * edge and of the robot's icon in the middle).
 */
async function strokePixels(card: Locator, [r, g, b]: number[]): Promise<number> {
  const page = card.page();
  const path = await card.locator('.map-room-ring-line').evaluate((line) => line.getBoundingClientRect().toJSON() as DOMRect);
  const view = await card.locator('.map-view').evaluate((box) => box.getBoundingClientRect().toJSON() as DOMRect);
  const x = Math.round(Math.max(path.x, view.x) + 30);
  const y = Math.round(path.y);
  const shot = await page.screenshot({ clip: { x, y: y - 15, width: 1, height: 30 } });
  return page.evaluate(
    async ([data, colour]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.abs(pixels[i] - colour[0]) + Math.abs(pixels[i + 1] - colour[1]) + Math.abs(pixels[i + 2] - colour[2]) < 30) {
          count += 1;
        }
      }
      return count;
    },
    [shot.toString('base64'), [r, g, b]] as const,
  );
}

// Zones on the map: which element a press hits, that a drag of the mouse draws
// instead of moving a zoomed map, and that a finger draws on a phone's full
// screen and hits a corner's handle need a real browser. What a zone is, what
// Clean sends and what clears the zones are in the unit tests
// (src/ui/zone-editor.test.tsx, src/ui/room-choice.test.tsx).
const middleOf = async (found: Locator) => {
  const { x, y, width, height } = (await found.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
};

test('a drag draws instead of panning in Zones mode', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'long-clean', view: 'panel' });
  await loadedMap(card);
  const zoom = card.locator('.map-zoom');
  const transform = () => zoom.evaluate((layer: HTMLElement) => layer.style.transform);
  const drag = async (from: { x: number; y: number }, by: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 5; step += 1) {
      await page.mouse.move(from.x + (by * step) / 5, from.y + (by * step) / 5);
    }
    await page.mouse.up();
    await drawn(page);
  };
  // Zoomed in, a drag of the map moves it: with Whole home it does.
  await card.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(transform).not.toBe('');
  const middle = await middleOf(card.locator('.map-view'));
  const zoomed = await transform();
  await drag(middle, 60);
  await expect.poll(transform).not.toBe(zoomed);
  // In Zones the same drag draws a zone, and the map stays.
  await chooseArea(card, 'Zones');
  await expect(card.locator('.zone-layer.editing')).toBeVisible();
  const still = await transform();
  await drag(middle, 60);
  await expect(card.locator('.map-zone')).toHaveCount(1);
  expect(await transform()).toBe(still);
  await expect(card.getByRole('radio', { name: 'Zones (1)' })).toBeChecked();
  // Drawn where the drag went: its corners under the pointer's start and end.
  const zone = (await card.locator('.map-zone').boundingBox())!;
  expect(Math.abs(zone.x - middle.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(zone.y - middle.y)).toBeLessThanOrEqual(4);
  expect(Math.abs(zone.width - 60)).toBeLessThanOrEqual(6);
  // A drag from inside moves it, not the map.
  await drag({ x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 }, 20);
  const moved = (await card.locator('.map-zone').boundingBox())!;
  expect(moved.x - zone.x).toBeGreaterThan(14);
  expect(await transform()).toBe(still);
});

// The area is placed by the grid of the map, which is renewed while the vacuum
// cleans: a browser says where the drag, the grid and the rectangle on the page
// meet. What a grid does to the drawing otherwise is in src/data/added-area.test.tsx.
test('an area drawn during a clean stays in its place of the home with a new grid, and that is sent', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = await keepLog(page);
  const card = await openDemo(page, { state: 'new-grid', view: 'panel' });
  await loadedMap(card);
  await card.getByRole('button', { name: 'Add an area', exact: true }).click();
  await expect(card.locator('.map-hint')).toHaveText('Drag on the map to draw an area');
  const image = (await mapOf(card).boundingBox())!;
  // From a quarter to 40% of the picture each way.
  const at = (part: number) => [image.x + part * image.width, image.y + part * image.height] as const;
  await page.mouse.move(...at(0.25));
  await page.mouse.down();
  await page.mouse.move(...at(0.33));
  await page.mouse.move(...at(0.4));
  await page.mouse.up();
  const zone = card.locator('.map-zone');
  await expect(zone).toHaveCount(1);
  const before = (await zone.boundingBox())!;
  expect(Math.abs(before.x - at(0.25)[0])).toBeLessThanOrEqual(4);
  expect(Math.abs(before.y - at(0.25)[1])).toBeLessThanOrEqual(4);
  // The next grid begins 4 of its 184 columns further to the right.
  await page.locator('#next').click();
  const column = image.width / 184;
  await expect.poll(async () => Math.round((await zone.boundingBox())!.x - before.x)).toBe(Math.round(-4 * column));
  const after = (await zone.boundingBox())!;
  expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
  await card.getByRole('button', { name: 'Clean this area', exact: true }).click();
  await expect(zone).toHaveCount(0);
  // The first grid: 184 columns from 20000 mm, 124 rows down from 26150 mm, 50 mm each;
  // the robot's y is one cell above.
  expect((await lines()).filter((line) => line.includes('/control add_area'))).toEqual([
    'answered roborock_dashboard/control add_area 22300 23700 23700 24650',
  ]);
});

test('drawing with a finger on the phone happens full screen and its handles are hit', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'long-clean' });
  await loadedMap(card);
  await chooseArea(card, 'Zones');
  // On the tab's map the zones are read-only: Add zone, Edit zones once there is one, opens them full screen.
  await expect(card.locator('.zone-layer')).not.toHaveClass(/editing/);
  await card.getByRole('button', { name: 'Add zone' }).click();
  const dialog = card.locator('dialog.zones-dialog');
  await expect(dialog).toBeVisible();
  const viewport = page.viewportSize()!;
  const full = (await dialog.boundingBox())!;
  expect([full.x, full.y, full.width, full.height]).toEqual([0, 0, viewport.width, viewport.height]);
  const image = dialog.locator('img.map');
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(dialog.locator('.zone-layer.editing')).toBeVisible();
  await drawn(page);
  const session = await touchSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', fingers: [number, number][]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: fingers.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (from: [number, number], to: [number, number]) => {
    await send('touchStart', [from]);
    for (let step = 1; step <= 8; step += 1) {
      await send('touchMove', [[from[0] + ((to[0] - from[0]) * step) / 8, from[1] + ((to[1] - from[1]) * step) / 8]]);
    }
    await send('touchEnd', []);
    await drawn(page);
  };
  const picture = (await image.boundingBox())!;
  const start: [number, number] = [picture.x + picture.width * 0.3, picture.y + picture.height * 0.3];
  const scroll = await page.evaluate(() => window.scrollY);
  await swipe(start, [start[0] + 80, start[1] + 60]);
  const zones = dialog.locator('.map-zone');
  await expect(zones).toHaveCount(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await expect(dialog.locator('h2')).toHaveText('Zones (1)');
  // Its lower right handle: a target of at least 40 px, which a finger on it hits.
  const handle = zones.locator('.zone-handle[data-corner="se"]');
  const target = (await handle.boundingBox())!;
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(40);
  const corner = await middleOf(handle);
  // A finger a little off the corner, still on the handle.
  const off: [number, number] = [corner.x + 12, corner.y + 12];
  expect(
    await card.evaluate((host, [x, y]) => host.shadowRoot!.elementFromPoint(x, y)?.matches('.zone-handle[data-corner="se"]') ?? false, off),
  ).toBe(true);
  const before = (await zones.boundingBox())!;
  await swipe(off, [off[0] + 50, off[1] + 40]);
  const after = (await zones.boundingBox())!;
  expect(after.width - before.width).toBeGreaterThan(40);
  expect(after.height - before.height).toBeGreaterThan(30);
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
  await expect(zones).toHaveCount(1);
  // Done keeps it on the tab's map.
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.locator('.map-zone')).toHaveCount(1);
  await expect(card.getByRole('radio', { name: 'Zones (1)' })).toBeChecked();
});

test('a double tap of a finger on a Stop of the dock, whose switch goes off between, only stops', { tag: '@phone' }, async ({ page }) => {
  const switched: string[] = [];
  const ignored: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.includes('calling switch.')) {
      switched.push(text.match(/turn_\w+/)![0]);
    } else if (text.includes('a tap ignored')) {
      ignored.push(text);
    }
  });
  const card = await openDemo(page, { state: 'idle' });
  const pill = card.locator('.action-dry');
  await expect(pill).toHaveText('Stop drying');
  // Each a touch at its middle, once it stands still: what loads above moves it down.
  await pill.tap();
  // The switch went off, and the same place now starts the drying.
  await expect(pill).toHaveText('Dry the mop');
  await expect(pill).not.toHaveAttribute('aria-disabled', 'true');
  await pill.tap();
  // The second tap reached the pill, and was not taken for a start.
  await expect.poll(() => ignored.length).toBe(1);
  await flushed(page);
  expect(switched).toEqual(['turn_off']);
});
