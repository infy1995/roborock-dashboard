// The card for wet-dry vacuums on a phone, a medium and a wide card: which section stands
// where on the screen, and nothing beyond its edges; the columns of a panel view, and a
// text twice as large; the buttons of the dock and of the parts, and the choices of the
// suction and the water, under a finger.
import type { Locator } from '@playwright/test';
import { expect, openDemo, shot, sticking, test } from './card';

/** The columns of the card from left to right, each with what it shows from top to bottom. */
const columns = (card: Locator): Promise<string[][]> =>
  card.evaluate((host) => {
    const found = new Map<number, { top: number; name: string }[]>();
    for (const block of host.shadowRoot!.querySelectorAll('.panel section, .wet-dry-drawing')) {
      const { left, top, height } = block.getBoundingClientRect();
      if (height > 0) {
        const name = block.querySelector('.section-title')?.textContent ?? (block.getAttribute('aria-label') || 'drawing');
        found.set(Math.round(left), [...(found.get(Math.round(left)) ?? []), { top, name }]);
      }
    }
    return [...found]
      .sort(([one], [other]) => one - other)
      .map(([, blocks]) => blocks.sort((one, other) => one.top - other.top).map(({ name }) => name));
  });

/** The title of the clean that goes on, which names when it began. */
const THIS_CLEAN = expect.stringMatching(/^This clean, since /);

for (const [width, state, wanted] of [
  // The error is over the drawing, as on every width.
  [390, 'wet-dry-error', [['Warnings', 'drawing', 'Dock', 'Last clean', 'Parts']]],
  [900, 'wet-dry-docked', [['drawing', 'Dock', 'Parts'], ['Clean', 'Last clean', 'Earlier']]],
  [1440, 'wet-dry-docked', [['Clean', 'Parts'], ['drawing', 'Dock'], ['Last clean', 'Earlier']]],
] as const) {
  test(`has its sections in the order of the boards, ${width} wide`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const card = await openDemo(page, { state });
    expect(await columns(card)).toEqual(wanted);
    const sideways = await card.evaluate((host) =>
      [host, ...host.shadowRoot!.querySelectorAll('*:not(.visually-hidden)')]
        .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline')
        .map((element) => element.className || element.tagName),
    );
    expect(sideways).toEqual([]);
    await shot(card, testInfo, `wet-dry-${width}`);
  });
}

/** Text of twice its size, as a phone set to 200% shows it. */
const doubleText = (card: Locator) =>
  card.evaluate((host) => {
    const all = [...host.shadowRoot!.querySelectorAll<HTMLElement>('*:not(style, svg, svg *)')];
    const sizes = all.map((element) => {
      const { fontSize, lineHeight } = getComputedStyle(element);
      return [parseFloat(fontSize), parseFloat(lineHeight)];
    });
    all.forEach((element, index) => {
      const [font, line] = sizes[index];
      element.style.fontSize = `${font * 2}px`;
      if (!Number.isNaN(line)) {
        element.style.lineHeight = `${line * 2}px`;
      }
    });
  });

for (const [width, wanted] of [
  [390, [['drawing', THIS_CLEAN, 'Timeline', 'Parts']]],
  [900, [['drawing', THIS_CLEAN, 'Parts'], ['Timeline', 'Earlier']]],
  [1440, [['Parts'], ['drawing', THIS_CLEAN], ['Timeline', 'Earlier']]],
] as const) {
  test(`has the timeline of a clean that goes on in its place, ${width} wide`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const card = await openDemo(page, { state: 'wet-dry-cleaning' });
    expect(await columns(card)).toEqual(wanted);
    await shot(card, testInfo, `wet-dry-cleaning-${width}`);
  });
}

test('keeps the newest step of a high timeline in view in a panel view', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await openDemo(page, { state: 'wet-dry-off-dock', view: 'panel' });
  await doubleText(card);
  // A column of another height, as the window changes: the text alone moves no box.
  await page.setViewportSize({ width: 1440, height: 660 });
  await expect
    .poll(() =>
      card.evaluate((host) => {
        const column = host.shadowRoot!.querySelector('.zone-details')!;
        const timeline = column.querySelector('.wet-dry-timeline')!;
        const under = timeline.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom;
        return [column.scrollTop > 0, under <= 1];
      }),
    )
    .toEqual([true, true]);
});

test('gives its columns the height of a panel view of any wide width', { tag: '@desktop' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  const card = await openDemo(page, { state: 'wet-dry-docked', view: 'panel' });
  const { zones, heights } = await card.evaluate((host) => {
    const box = host.shadowRoot!.querySelector('.zones')!;
    return { zones: box.clientHeight, heights: [...box.children].map((column) => Math.round(column.getBoundingClientRect().height)) };
  });
  expect(zones).toBeGreaterThan(700);
  expect(heights).toEqual([zones, zones, zones]);
  await shot(card, testInfo, 'wet-dry-panel-1100');
});

test('keeps when it was seen above the drawing, however many lines that takes', { tag: '@desktop' }, async ({ page }) => {
  // The vacuum was seen yesterday, which is the longest line.
  await page.clock.setFixedTime(new Date('2026-12-10T00:20:00Z'));
  await page.setViewportSize({ width: 320, height: 900 });
  const card = await openDemo(page, { state: 'wet-dry-not-told', lang: 'pl' });
  await doubleText(card);
  const seen = card.locator('.header-below');
  await expect(seen).toContainText('wczoraj');
  const line = (await seen.boundingBox())!;
  const header = (await card.locator('header').boundingBox())!;
  expect(line.height).toBeGreaterThan(40);
  expect(header.y + header.height).toBeGreaterThanOrEqual(line.y + line.height - 0.5);
});

test('breaks the rows of the dock between words with a large text', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const card = await openDemo(page, { state: 'wet-dry-drying', lang: 'pl' });
  await doubleText(card);
  const broken = await card.locator('.wet-dry-station dt, .wet-dry-station dd').evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const text = cell.firstChild as Text;
      const words = [...text.data.matchAll(/\S+/g)].filter(({ index, 0: word }) => {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        // A word on two lines has two boxes.
        return range.getClientRects().length > 1;
      });
      return [...words.map(([word]) => word), ...(cell.scrollWidth > cell.clientWidth + 1 ? ['too wide'] : [])];
    }),
  );
  expect(broken).toEqual([]);
});

/**
 * The buttons of the dock, of the parts and of the suction and the water that are lower than a finger
 * needs, that cut their words, or that end outside their section; and the strips of choices that do.
 */
const illFitting = (card: Locator): Promise<string[]> =>
  card.evaluate((host) =>
    [...host.shadowRoot!.querySelectorAll(':is(.wet-dry-dock, .wet-dry-rows) :is(button, .setting-options), .wet-dry-parts button')].flatMap((element) => {
      const { left, right, height } = element.getBoundingClientRect();
      const section = element.closest('section')!.getBoundingClientRect();
      const wrong = [
        height < 39.5 ? `${Math.round(height)}px high` : null,
        element.scrollWidth > element.clientWidth + 1 ? 'cut' : null,
        left < section.left - 0.5 || right > section.right + 0.5 ? 'outside its section' : null,
      ].filter((one) => one !== null);
      return wrong.length ? [`${element.textContent}: ${wrong.join(', ')}`] : [];
    }),
  );

for (const width of [390, 900, 1440]) {
  test(`fits the open dock program in its section, ${width} wide`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    // In Polish, whose words are the longer ones.
    const card = await openDemo(page, { state: 'wet-dry-docked', lang: 'pl' });
    await card.locator('button.wet-dry-program').click();
    await expect(card.locator('.wet-dry-choices .setting-options')).toHaveCount(3);
    for (const text of ['as it is', 'twice as large']) {
      if (text === 'twice as large') {
        await doubleText(card);
      }
      expect(await illFitting(card), text).toEqual([]);
      expect(await sticking(card), text).toEqual([]);
    }
    await shot(card, testInfo, `wet-dry-program-${width}`);
  });
}

test('fits the open suction in its section', { tag: '@desktop' }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  const card = await openDemo(page, { state: 'wet-dry-docked', lang: 'pl' });
  await card.locator('button.wet-dry-suction').click();
  await expect(card.locator('.wet-dry-rows .setting-option')).toHaveCount(3);
  for (const text of ['as it is', 'twice as large']) {
    if (text === 'twice as large') {
      await doubleText(card);
    }
    expect(await illFitting(card), text).toEqual([]);
    expect(await sticking(card), text).toEqual([]);
  }
  await shot(card, testInfo, 'wet-dry-suction-390');
});

test('starts the notes of the mode and the water under their names on a medium card', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openDemo(page, { state: 'wet-dry-sponge' });
  const off = await card.locator('.wet-dry-rows .setting-item:has(.setting-line)').evaluateAll((items) =>
    items.map((item) => {
      const note = item.querySelector('.setting-line')!;
      const text = note.getBoundingClientRect().left + parseFloat(getComputedStyle(note).paddingLeft);
      return Math.round(text - item.querySelector('.setting-label')!.getBoundingClientRect().left);
    }),
  );
  expect(off).toEqual([0, 0]);
});

test('brings the choices of the water into view after a tap in a pause', { tag: '@phone' }, async ({ page }) => {
  // Wide enough for the bar of the demo: a page wider than the phone also gets a higher viewport than its screen.
  await page.setViewportSize({ width: 430, height: 500 });
  const card = await openDemo(page, { state: 'wet-dry-off-dock' });
  const row = card.locator('.this-clean button.wet-dry-water');
  await row.evaluate((button) => button.scrollIntoView({ block: 'end' }));
  await row.tap();
  await expect(card.locator('.this-clean .setting-options')).toBeInViewport({ ratio: 0.99 });
});

// Only a browser says whether what opens under the last row of a card is on the screen.
test('brings the question of a part into view after a tap on the last one', { tag: '@phone' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const card = await openDemo(page, { state: 'wet-dry-docked' });
  const row = card.locator('.wet-dry-parts button.part').last();
  await row.evaluate((button) => button.scrollIntoView({ block: 'end' }));
  await row.tap();
  await expect(card.locator('.part-question')).toBeInViewport({ ratio: 0.99 });
});

// The notice comes over the buttons and moves them under the finger: only a browser says what
// a touch then hits. The guard is `useSwapGuard` of src/ui/press.ts.
test('drops a touch on a button that a notice has just moved', { tag: '@phone' }, async ({ page }) => {
  const said: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    // Playwright does not fill in the `%s` of a line: its words follow it.
    if (text.includes('a tap ignored')) {
      said.push('ignored');
    } else if (text.includes('wet-dry control') && text.endsWith('start_self_clean sent')) {
      said.push('sent');
    }
  });
  // The page's own clock, so that the guard's half second is stepped through.
  await page.clock.install();
  const card = await openDemo(page, { state: 'wet-dry-docked' });
  const pill = card.locator('.action-start_self_clean');
  const before = (await pill.boundingBox())!;
  await pill.tap();
  await expect(pill).toHaveAttribute('aria-busy', 'true');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
  // The demo's vacuum confirms nothing: after two seconds the notice says so.
  await page.clock.runFor(2000);
  await expect(card.locator('.wet-dry-notice')).toBeVisible();
  const after = (await pill.boundingBox())!;
  expect(after.y).toBeGreaterThan(before.y + 10);
  // A touch at the coordinates: a locator would wait for frames, which the stopped clock draws none of.
  const touch = () => page.touchscreen.tap(after.x + after.width / 2, after.y + after.height / 2);
  await touch();
  await expect.poll(() => said).toEqual(['sent', 'ignored']);
  await page.clock.runFor(600);
  await touch();
  await expect.poll(() => said).toEqual(['sent', 'ignored', 'sent']);
});
