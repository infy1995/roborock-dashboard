// Where the card puts its map, and the steps or the last clean beside or below
// it, at the widths it is given, and that nothing of it is wider than the card.
import type { Locator } from '@playwright/test';
import type { Form } from '../src/ui/form';
import {
  expect,
  expectColumns,
  loadedMap,
  openDemo,
  resize,
  setWidth,
  shot,
  sticking,
  test,
} from './card';
import { WIDTHS } from './widths';

// The card shows 408 x 416 of the demo's picture of 520 x 480: the drawing and
// a margin around it.

/**
 * The side column of a wide card, the column of the tiles left of the map from
 * 1300 px of content, the most "Now" takes of the width (100rem) and the gap
 * between two columns, in px.
 */
const SIDE = 352;
const TILES = 288;
const MOST = 1600;
const THREE = 1300;
const GAP = 16;

/** The room of the map in a wide card: beside the clean, and from 1300 px also the tiles. */
const wideRoom = (content: number) =>
  content >= THREE ? Math.min(content, MOST) - TILES - SIDE - 2 * GAP : content - SIDE - GAP;

/** What stands beside the map or below it: the steps, or the last clean. */
const BESIDE = '.now-columns > .steps, .now-columns > .beside';

/**
 * The box the whole map is fitted in is as wide as its room, but no wider than
 * the cap of its height allows, and has the proportions of the shown area; the
 * whole map is drawn at 0.8 of it (the number is written out here, not taken
 * from the card). The view around it is as wide as the room and as high as that
 * box, and the map lies in its middle. The cap is 28rem (448 px), in a medium or
 * wide card the window less 14rem (224 px) if that is more.
 */
async function expectProportions(card: Locator, form: Form) {
  const view = card.locator('.map-view');
  const map = card.locator('.map-zoom');
  const high = card.page().viewportSize()!.height;
  const cap = form === 'medium' || form === 'wide' ? Math.max(448, high - 224) : 448;
  await expect
    .poll(async () => {
      // `ha-card` has 16 px of padding and 1 px of border on each side.
      const content = (await card.boundingBox())!.width - 34;
      const room =
        form === 'narrow' ? content : form === 'wide' ? wideRoom(content) : (content - GAP) / 2;
      const outer = (await view.boundingBox())!;
      const inner = (await map.boundingBox())!;
      const width = Math.min(room, (cap * 408) / 416);
      return Math.max(
        Math.abs(inner.width - 0.8 * width),
        Math.abs(inner.height - (0.8 * width * 416) / 408),
        Math.abs(outer.width - room),
        Math.abs(outer.height - inner.height / 0.8),
        Math.abs(inner.x + inner.width / 2 - (outer.x + outer.width / 2)),
        Math.abs(inner.y + inner.height / 2 - (outer.y + outer.height / 2)),
      );
    })
    .toBeLessThanOrEqual(1);
}

/**
 * Tried until it holds: the card learns its width only after it was drawn. A
 * wide card has the three columns of "Now" (the shell's class `full`, the tiles
 * left of the map) exactly when `full` says so.
 */
async function expectForm(card: Locator, form: Form, full = false) {
  await expect(async () => {
    const classes = (await card.locator('.shell').getAttribute('class'))!.split(' ');
    expect(classes.includes('full')).toBe(full);
    const content = (await card.boundingBox())!.width - 34;
    const map = (await card.locator('.map-frame').boundingBox())!;
    const beside = (await card.locator(BESIDE).boundingBox())!;
    if (form === 'narrow') {
      expect(beside.y).toBeGreaterThanOrEqual(map.y + map.height);
      expect(Math.abs(beside.width - content)).toBeLessThanOrEqual(1);
    } else {
      expect(beside.x).toBeGreaterThanOrEqual(map.x + map.width);
      // The frame has a margin of 16 px above, the column (the warnings, if any,
      // then the clean) starts with its row.
      const top = (await card.locator('.now-columns > :is(.now-warnings, .steps, .beside)').first().boundingBox())!;
      expect(Math.abs(map.y - top.y)).toBeLessThanOrEqual(20);
      const width = form === 'wide' ? SIDE : (content - GAP) / 2;
      expect(Math.abs(beside.width - width)).toBeLessThanOrEqual(1);
      if (full) {
        const tiles = (await card.locator('.now-columns > .tiles').boundingBox())!;
        expect(tiles.x + tiles.width).toBeLessThanOrEqual(map.x);
      }
    }
  }).toPass({ timeout: 5000 });
}

/** The map of a monitor is well above 28rem and leaves room for what is above it. */
async function expectMonitorMap(card: Locator, high: number) {
  const { height } = (await card.locator('.map-view').boundingBox())!;
  expect(height).toBeGreaterThan(600);
  expect(height).toBeLessThanOrEqual(high - 224 + 0.5);
}

for (const { layout, width, form, full } of WIDTHS) {
  test(`cleaning in the ${layout} layout`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    const card = await openDemo(page);
    await setWidth(page, width);
    await loadedMap(card);
    await expectProportions(card, form);
    await expectForm(card, form, full);
    if (form !== 'narrow') {
      // The columns start 16 px below what heads the clean: its summary (the demo's
      // clean has one) as much as its heading.
      await expect(card.locator('.panel > .summary')).toHaveCount(1);
      const lead = (await card.locator('.panel > .summary').boundingBox())!;
      const columns = (await card.locator('.now-columns').boundingBox())!;
      expect(Math.abs(columns.y - (lead.y + lead.height + 16))).toBeLessThanOrEqual(1);
    }
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `layout-${layout}`);
  });
}

// The card pads its content by 16 px and has a border of 1 px, so its content is
// 34 px less than the width set here. A form is left only 24 px below the width
// it is entered at. `full` is a wide card with the three columns.
const BOUNDARIES: readonly { name: string; steps: readonly [number, Form | 'full'][] }[] = [
  {
    name: 'side by side from 560 px of content, and stacked again below 536 px',
    steps: [
      [592, 'narrow'],
      [596, 'split'],
      [580, 'split'],
      [560, 'narrow'],
    ],
  },
  {
    name: 'wide from 1000 px of content, and medium again below 976 px',
    steps: [
      [1032, 'medium'],
      [1036, 'wide'],
      [1020, 'wide'],
      [1000, 'medium'],
    ],
  },
  {
    name: 'three columns from 1300 px of content, and the side column again below 1276 px',
    steps: [
      [1330, 'wide'],
      [1334, 'full'],
      [1314, 'full'],
      [1304, 'wide'],
    ],
  },
];
for (const { name, steps } of BOUNDARIES) {
  test(name, { tag: '@desktop' }, async ({ page }) => {
    const card = await openDemo(page);
    await setWidth(page, 280);
    await loadedMap(card);
    await expectForm(card, 'narrow');
    for (const [width, step] of steps) {
      const full = step === 'full';
      const form = full ? 'wide' : step;
      await resize(page, width);
      await expectForm(card, form, full);
      // The one place where a medium card is measured: its map may be taller.
      if (form === 'medium') {
        await expectProportions(card, form);
      }
    }
  });
}

// A wide card below 1300 px of content keeps the side column, the tiles below
// the clean.
test('a card 1200 px wide keeps the side column', { tag: '@desktop' }, async ({ page }) => {
  const card = await openDemo(page);
  await setWidth(page, 1200);
  await loadedMap(card);
  await expect(card.locator('.shell')).toHaveClass('shell wide');
  await expectForm(card, 'wide');
});

test('cleaning at full width', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const phone = testInfo.project.name === 'phone';
  const form = phone ? 'narrow' : 'wide';
  await expectProportions(card, form);
  // The window of 1440 px gives the card 1374 px of content: three columns.
  await expectForm(card, form, !phone);
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'full-width');
});

// The panel view gives the card the screen without the side menu of Home
// Assistant, which takes 256 px.
for (const screen of [
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
]) {
  const size = `${screen.width} x ${screen.height}`;
  test(`the panel layout on a ${size} screen`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize(screen);
    const card = await openDemo(page);
    await setWidth(page, screen.width - 256);
    await loadedMap(card);
    // The page caps the width of the card at that of the window.
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    await card.locator('button.earlier').click();
    await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
    await expectProportions(card, 'wide');
    await expectForm(card, 'wide', true);
    await expectMonitorMap(card, screen.height);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}`);

    // The history in three columns in the content width of the card, which has
    // 16 px of padding and 1 px of border on each side: at most 100rem, in the
    // middle.
    const inside = screen.width - 256 - 34;
    const content = Math.min(inside, 1600);
    await card.getByRole('button', { name: 'History', exact: true }).click();
    await expect(card.locator('.record').filter({ visible: true })).toHaveCount(20);
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    await expectColumns(card, 'wide');
    const outer = (await card.boundingBox())!;
    const panel = (await card.locator('.history-panel').boundingBox())!;
    expect(panel.width).toBe(content);
    expect(panel.x).toBe(outer.x + 17 + (inside - content) / 2);
    // The list of 18rem and two gaps; the facts and the timeline share the rest.
    const half = (content - 288 - 32) / 2;
    for (const column of ['.clean-facts', '.past-steps']) {
      const box = (await card.locator(column).boundingBox())!;
      expect(Math.abs(box.width - half)).toBeLessThanOrEqual(1);
    }
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-history`);

    // The newest clean: the map of the clean over its facts and its steps.
    await card.locator('.record').first().click();
    await expect(card.locator('dt').filter({ visible: true })).toHaveCount(10);
    await expect(card.locator('dl > div', { hasText: 'Duration' }).locator('dd')).toHaveText(
      '15 min',
    );
    await expect(card.locator('.past-steps .step').filter({ visible: true })).toHaveCount(2);
    await expect(card.locator('.past-map .map-frame')).toHaveCount(1);
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    await expectColumns(card, 'wide');
    // The facts fill their column, and a value stays near its label however
    // wide that is: at most 16rem and the gap of 12 px from where it starts.
    const facts = (await card.locator('.clean-facts').boundingBox())!;
    expect((await card.locator('dl').boundingBox())!.width).toBe(facts.width - 32);
    const label = (await card.locator('dt').first().boundingBox())!;
    const value = (await card.locator('dd').first().boundingBox())!;
    expect(value.x - label.x).toBeLessThanOrEqual(268);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-clean`);
  });

  const idle = `idle in the panel layout on a ${size} screen`;
  test(idle, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize(screen);
    const card = await openDemo(page, { state: 'idle' });
    await setWidth(page, screen.width - 256);
    await loadedMap(card);
    await expect(card.locator('.beside .last-clean')).toBeVisible();
    await expectProportions(card, 'wide');
    await expectForm(card, 'wide', true);
    await expectMonitorMap(card, screen.height);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-idle`);
  });
}

test('the map shows its content, not the margins of the picture', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const view = (await card.locator('.map-zoom').boundingBox())!;
  const image = (await card.locator('img.map').boundingBox())!;
  // The picture is 520 wide, of which the whole map shows 408, from 56, 32.
  expect(Math.abs(image.width - (view.width * 520) / 408)).toBeLessThanOrEqual(1);
  expect(Math.abs(image.x - (view.x - (view.width * 56) / 408))).toBeLessThanOrEqual(1);
  expect(Math.abs(image.y - (view.y - (view.height * 32) / 416))).toBeLessThanOrEqual(1);
});

// Above about 473 px of card the cap of 28rem hides the ratio.
test('a narrow card keeps the proportions of the shown area', async ({ page }) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await expectProportions(card, 'narrow');
});

test('idle shows the map in its proportions above the last clean', async ({ page }, testInfo) => {
  const card = await openDemo(page, { state: 'idle' });
  await setWidth(page, 280);
  const frame = await loadedMap(card);
  await expectProportions(card, 'narrow');
  const section = card.locator('.last-clean');
  await expect(section).toBeVisible();
  const map = (await frame.boundingBox())!;
  expect((await section.boundingBox())!.y).toBeGreaterThanOrEqual(map.y + map.height);
  await shot(card, testInfo, 'idle-280');
});

test('nothing sticks out at 280 px', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await card.locator('button.earlier').click();
  await expect(card.locator('button.earlier')).toHaveText('Hide earlier');
  await expect(card.locator('.step').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-now');
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-history');
  await card.locator('.record').first().click();
  await expect(card.locator('dt').first()).toBeVisible();
  await expect(card.locator('.past-steps .step').first()).toBeVisible();
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'narrow-clean');
});
