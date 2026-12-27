// What of "Now" needs a real browser: the rows of the parts that its row Maintenance opens, as
// the app draws them, where Stage and Details stand without a map, the room a map picture that
// failed gives back, and the keyboard on the tabs. What each block says, in each
// state, is in the unit tests.
import type { Locator } from '@playwright/test';
import { expect, expectWarningInk, loadedMap, openDemo, openParts, RECORDED_AT, shot, swapped, test, mapOf } from './card';

/** Stage says that there is no map, and Details takes the rest of its column. */
async function expectNoMap(card: Locator) {
  await expect(card.locator('.zone-stage > .no-map')).toHaveText('No map. It appears here once Home Assistant provides it.');
  await expect(mapOf(card)).toHaveCount(0);
  await expect(card.locator('.zone-details > .steps .step').first()).toBeVisible();
}

test('the card follows the vacuum to the end of its clean', async ({ page }) => {
  await page.clock.setFixedTime(RECORDED_AT);
  const card = await openDemo(page);
  await expect(card.locator('.this-clean-room')).toHaveText('Hallway');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.state-pill')).toHaveText('Docked · drying');
  await expect(card.locator('.steps')).toHaveCount(0);
  await expect(card.locator('.last-clean-headline > span')).toHaveText([
    'Today, 18:22, 33 m² in 55 min',
    'Completed',
  ]);
  await expect(card.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
  await openParts(card);
  await expectParts(card);
});

// What stands under the steps of the last clean: on a phone the dock with its row Maintenance and
// "Before that", in three columns that scroll with the page "Before that".
for (const { name, tag, size, shell, under } of [
  { name: 'on a phone', tag: '@phone', size: null, shell: 'shell narrow', under: '.part-station, .previous-cleans' },
  { name: 'in three columns', tag: '@desktop', size: { width: 1600, height: 480 }, shell: 'shell wide full', under: '.previous-cleans' },
]) {
  test(`what is under the steps of the last clean does not move as they come, ${name}`, { tag }, async ({ page }) => {
    if (size) {
      await page.setViewportSize(size);
    }
    await page.clock.setFixedTime(RECORDED_AT);
    const card = await openDemo(page, { view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(shell);
    await expect(card.locator('.this-clean-room')).toHaveText('Hallway');
    // In every frame from the end of the clean on: where each block can be seen or tapped.
    await card.evaluate((host, blocks) => {
      const root = host.shadowRoot!;
      const places: Record<string, number[]> = {};
      Object.assign(window, { places });
      const look = () => {
        if (root.querySelector('.last-clean')) {
          for (const block of root.querySelectorAll(blocks)) {
            const { opacity, pointerEvents } = getComputedStyle(block);
            if (opacity !== '0' || pointerEvents !== 'none') {
              (places[block.className] ??= []).push(Math.round(block.getBoundingClientRect().top + scrollY));
            }
          }
        }
        requestAnimationFrame(look);
      };
      look();
    }, under);
    await page.getByRole('button', { name: 'Next update' }).click();
    await expect(card.locator('.last-steps .step').first()).toBeVisible();
    await swapped(page);
    const places = await page.evaluate(() => (window as unknown as { places: Record<string, number[]> }).places);
    expect(Object.keys(places)).toHaveLength(under.split(',').length);
    for (const [block, tops] of Object.entries(places)) {
      expect(tops.length, block).toBeGreaterThan(5);
      expect([...new Set(tops)], block).toHaveLength(1);
    }
    // What holds the keyboard is drawn also during the wait, here put back by hand.
    const block = card.locator('.previous-cleans');
    await card.locator('.last-clean').evaluate((last) => last.append(Object.assign(document.createElement('span'), { className: 'steps-wait' })));
    await expect(block).toHaveCSS('opacity', '0');
    await page.keyboard.press('Tab');
    await block.getByRole('button').first().focus();
    await expect(block).toHaveCSS('opacity', '1');
  });
}

// What a unit test cannot hold: the rows of the parts sit as the Roborock app
// draws them (the share level with the middle of the name and the hours, in a
// narrow card the word of a due one with its name, one right edge for all), a due
// part is in the warning ink and its bar is empty.
async function expectParts(card: Locator) {
  const parts = card.locator('.parts .part');
  // What is due comes first.
  await expect(parts.locator('.part-name')).toHaveText([
    'Sensors',
    'Filter',
    'Main brush',
    'Side brush',
    'Dock brush',
    'Dock strainer',
  ]);
  await expect(parts.locator('.part-left')).toHaveText(['Needs cleaning', '72%', '64%', '41%', '78%', '57%']);
  await expect(async () => {
    const level = await parts.evaluateAll((rows) =>
      rows.map((row) => {
        const beside = getComputedStyle(row.querySelector('.part-text')!).display === 'contents' ? '.part-name' : '.part-text';
        const text = row.querySelector(beside)!.getBoundingClientRect();
        const left = row.querySelector('.part-left')!.getBoundingClientRect();
        return [Math.round(left.top + left.height / 2 - (text.top + text.height / 2)), Math.round(left.right)];
      }),
    );
    expect(level.every(([middle]) => Math.abs(middle) <= 1)).toBe(true);
    expect(new Set(level.map(([, right]) => right)).size).toBe(1);
  }).toPass({ timeout: 5000 });
  await expectWarningInk(parts.locator('.replace'));
  await expect(parts.nth(0).locator('.part-bar')).toHaveAttribute('style', /--left: ?0;?$/);
  await expect(parts.nth(4).locator('.part-bar')).toHaveAttribute('style', /--left: ?0\.78;?$/);
}

test('Stage says No map', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openDemo(page, { state: 'no-map', view: 'panel' });
  await expectNoMap(card);
  // The timeline takes the column the map would share.
  const notice = (await card.locator('.no-map').boundingBox())!;
  const timeline = (await card.locator('.zone-details > .steps').boundingBox())!;
  const zones = (await card.locator('.zones').boundingBox())!;
  expect(timeline.y - (notice.y + notice.height)).toBeCloseTo(16, 0);
  expect(timeline.y + timeline.height).toBeCloseTo(zones.y + zones.height, 0);
  await shot(card, testInfo, 'no-map');
});

// Core says nothing of a vacuum on patrol, nor of its map: the last one stays, and nothing starts a clean.
test('on patrol the last map stays with its line under it, and no button of a clean is there', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'patrol' });
  await loadedMap(card);
  await expect(card.locator('.state-pill')).toHaveText('Patrol');
  const note = card.locator('.zone-stage > .map-note');
  await expect(note).toBeVisible();
  const map = (await card.locator('.zone-stage > .map-frame').boundingBox())!;
  const line = (await note.boundingBox())!;
  const sentence = (await card.locator('.part-controls > .info-line').boundingBox())!;
  expect(line.y).toBeGreaterThanOrEqual(map.y + map.height);
  // On a phone the sentence follows the map; elsewhere it stands beside it.
  expect(sentence.y >= line.y + line.height || sentence.x + sentence.width <= map.x).toBe(true);
  await expect(card.locator('.control, .clean-tabs, .map-room, .map-pin')).toHaveCount(0);
  await expect(card.locator('.find-robot')).toBeVisible();
  await shot(card, testInfo, 'patrol');
});

// That a failed picture is not asked for again, also after another tab, and that
// a new address is, is in the unit tests (shell.test.tsx, map-picture.test.tsx).
test('a map picture that cannot be loaded gives its room back', async ({ page }) => {
  let failures = 0;
  page.on('console', (message) => {
    if (message.text().includes('the map picture could not be loaded')) {
      failures += 1;
    }
  });
  const card = await openDemo(page, { state: 'broken-map' });
  const frame = card.locator('.map-frame');
  // The failure first: before it there may be no frame, which counts as hidden.
  await expect.poll(() => failures).toBe(1);
  await expect(frame).toHaveCount(1);
  await expect(frame).toBeHidden();
  await expect(mapOf(card)).toHaveCount(0);
  await expectNoMap(card);
});

// Real focus: the unit tests move it by hand.
test('Esc closes the question of a part and gives the focus back to its row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page);
  await openParts(card);
  const row = card.locator('button.part').nth(1);
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  // From the row before it, as the keyboard comes to it.
  await card.locator('button.part').first().focus();
  await page.keyboard.press('Tab');
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  const question = card.getByRole('group', { name: 'Reset the counter' });
  await expect(question).toHaveText(/^Part replaced\?/);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(row).toBeFocused();
});

// As the tile above closes, the list moves up under a finger that taps twice.
test('two quick taps on a part never reset its counter unread', { tag: '@phone' }, async ({ page }) => {
  await page.clock.install();
  const card = await openDemo(page, { state: 'parts-soon' });
  await openParts(card);
  const [first, second] = [card.locator('button.part').nth(0), card.locator('button.part').nth(1)];
  const reset = card.getByRole('button', { name: 'Reset the counter' });
  const box = async (of: Locator) => (await of.boundingBox())!;
  // The first part opened, the second one near the middle of the screen.
  const start = async () => {
    await first.click();
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await second.evaluate((row) => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
  };
  // Once slowly, to see where the button comes to.
  await start();
  const row = await box(second);
  // It was scrolled to where the first one was tapped.
  await swapped(page);
  await second.click();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  const button = await box(reset);
  const [from, to] = [Math.max(row.y, button.y), Math.min(row.y + row.height, button.y + button.height)];
  expect(to - from, 'the button comes to where the row was').toBeGreaterThan(8);
  const tap = () => page.touchscreen.tap(button.x + button.width / 2, (from + to) / 2);
  await start();
  // The clock stands still between the taps, so that the second one is always quick.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await tap();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await tap();
  const sent = card.locator('.part-reset[aria-busy="true"]');
  await expect(reset).toBeVisible();
  await expect(sent).toHaveCount(0);
  // A while later the same tap counts.
  await page.clock.runFor(600);
  await tap();
  await expect(sent).toHaveCount(1);
});

test('the keyboard reaches the tabs, and shows where it is', async ({ page }) => {
  const card = await openDemo(page);
  await expect(card.locator('.this-clean-room')).toHaveText('Hallway');
  // From the last switch of the page into the card.
  await page.getByRole('button', { name: 'Next update' }).focus();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Find the vacuum' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Now', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const history = card.getByRole('button', { name: 'History', exact: true });
  await expect(history).toBeFocused();
  await expect(history).toHaveCSS('outline-style', 'solid');
  await expect(history).toHaveCSS('outline-width', '2px');
  await expect(history).toHaveCSS('outline-color', 'rgb(0, 154, 199)');
  await page.keyboard.press('Enter');
  await expect(card.locator('.record').first()).toBeVisible();
});

// The narrowest the pills of This clean get: the List column of 280 px (900 px in
// the panel view) and a phone. A unit test has no boxes to measure.
test('the pills of This clean stay inside it, with a long room name too', { tag: '@desktop' }, async ({ page }, testInfo) => {
  for (const [width, view] of [
    [900, 'panel'],
    [320, 'card'],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    const card = await openDemo(page, { state: 'long-room', view, lang: 'pl' });
    const section = card.locator('.this-clean');
    const pills = section.locator('.station-action');
    await expect(pills).toHaveText([
      "Pomiń: Children's room with the big wardrobe and the desk",
      'Dodaj obszar',
      'Opróżnij pojemnik',
      'Umyj mop',
    ]);
    const inside = () =>
      section.evaluate((node) => {
        const right = node.getBoundingClientRect().right - parseFloat(getComputedStyle(node).paddingRight);
        return [...node.querySelectorAll<HTMLElement>('.station-action')].map(
          (pill) =>
            pill.getBoundingClientRect().right <= right + 0.5 &&
            pill.scrollWidth <= pill.clientWidth &&
            pill.scrollHeight <= pill.clientHeight,
        );
      });
    await expect.poll(inside, { message: `at ${width} px` }).toEqual([true, true, true, true]);
    await shot(card, testInfo, `clean-pills-${width}`);
  }
});

// Two plain lines of the vacuum's own: one in This clean, one that stands alone in the column.
test('what a paused vacuum says fits a phone, under the warnings and the figures', { tag: '@desktop' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const card = await openDemo(page, { state: 'notes-paused', lang: 'pl' });
  const map = card.locator('.map-note');
  const pause = card.locator('.this-clean .control-note');
  await expect(map).toContainText('stacja stoi w innym miejscu');
  await expect(pause).toHaveText('Za ok. 25 min robot może zakończyć wstrzymane sprzątanie.');
  await expect(async () => {
    const box = async (part: string) => (await card.locator(part).first().boundingBox())!;
    const [warnings, note] = [await box('.now-warnings'), await box('.map-note')];
    const [picture, clean] = [await box('.map-frame'), await box('.this-clean')];
    // The order of the phone: the warnings, the note at the gap of the blocks, the map, This clean.
    expect(note.y - warnings.y - warnings.height).toBeCloseTo(12, 0);
    expect(note.y + note.height).toBeLessThanOrEqual(picture.y);
    expect(picture.y + picture.height).toBeLessThan(clean.y);
    const line = (await pause.boundingBox())!;
    const [figures, actions] = [await box('.this-clean .stat-grid'), await box('.this-clean .station-actions')];
    expect(line.y).toBeGreaterThanOrEqual(figures.y + figures.height);
    expect(line.y + line.height).toBeLessThanOrEqual(actions.y);
    expect(await card.locator('.zones').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    for (const text of [map, pause]) {
      expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
  }).toPass({ timeout: 5000 });
  await shot(card, testInfo, 'notes-paused-320');
});
