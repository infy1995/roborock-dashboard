// Where the card puts the map in Stage, and List and Details beside or below
// it, at the widths it is given, and that nothing of it is wider than the card.
import type { Locator } from '@playwright/test';
import type { Form } from '../src/ui/form';
import {
  expect,
  expectColumns,
  loadedMap,
  CORE_MAP,
  DRAWN_MAP,
  openDemo,
  resize,
  setWidth,
  shot,
  sticking,
  test,
} from './card';
import { WIDTHS } from './widths';

// The card shows the whole of core's picture of the recordings, 736 x 496; of
// the drawn picture of the made states, 520 x 480, the drawing and a margin
// around it, 408 x 416.

/**
 * The side columns of three (`full`), the most "Now" takes of the width (100rem)
 * and the gaps of the zones in a wide and a medium card, in px.
 */
const SIDE = 340;
const MOST = 1600;
const WIDE_GAP = 20;
const MEDIUM_GAP = 16;

/** List beside Stage: a third of the width of the zones, from 280 to 340 px. */
const list = (content: number) => Math.min(340, Math.max(280, 0.3 * content));

/** The width of Stage, which the map fills, in the content width of the card. */
function stageWidth(content: number, form: Form, full: boolean): number {
  if (form === 'narrow' || form === 'split') {
    return content;
  }
  if (full) {
    return Math.min(content, MOST) - 2 * SIDE - 2 * WIDE_GAP;
  }
  return content - list(content) - (form === 'wide' ? WIDE_GAP : MEDIUM_GAP);
}

/**
 * The box the whole map is fitted in is as wide as Stage, but no wider than the
 * cap of its height allows, and has the proportions of the shown area; the
 * whole map is drawn at 0.8 of it (the number is written out here, not taken
 * from the card). The view around it is as wide as Stage and as high as that
 * box, and the map lies in its middle. The cap is 28rem (448 px) on a phone,
 * 30rem (480 px) beside List in a card, and in three columns the window less
 * 14rem (224 px) if that is more than 28rem.
 */
async function expectProportions(card: Locator, form: Form, full = false, shape = CORE_MAP) {
  const view = card.locator('.map-view');
  const map = card.locator('.map-zoom');
  const high = card.page().viewportSize()!.height;
  const cap = form === 'narrow' || form === 'split' ? 448 : full ? Math.max(448, high - 224) : 480;
  await expect
    .poll(async () => {
      // `ha-card` has 16 px of padding and 1 px of border on each side.
      const content = (await card.boundingBox())!.width - 34;
      const room = stageWidth(content, form, full);
      const outer = (await view.boundingBox())!;
      const inner = (await map.boundingBox())!;
      const width = Math.min(room, (cap * shape.width) / shape.height);
      return Math.max(
        Math.abs(inner.width - 0.8 * width),
        Math.abs(inner.height - (0.8 * width * shape.height) / shape.width),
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
 * wide card has the three columns of "Now" (the shell's class `full`) exactly
 * when `full` says so: List, Stage and Details side by side; below that
 * List beside Stage with Details under it; on a phone one column, the map
 * above the clean.
 */
async function expectForm(card: Locator, form: Form, full = false) {
  await expect(async () => {
    const classes = (await card.locator('.shell').getAttribute('class'))!.split(' ');
    expect(classes.includes('full')).toBe(full);
    const content = (await card.boundingBox())!.width - 34;
    const map = (await card.locator('.map-frame').boundingBox())!;
    const clean = (await card.locator('.zone-details > :is(.steps, .last-clean)').boundingBox())!;
    if (form === 'narrow' || form === 'split') {
      expect(clean.y).toBeGreaterThanOrEqual(map.y + map.height);
      expect(Math.abs(clean.width - content)).toBeLessThanOrEqual(1);
      return;
    }
    const side = (await card.locator('.zone-list').boundingBox())!;
    const gap = form === 'wide' ? WIDE_GAP : MEDIUM_GAP;
    expect(Math.abs(map.width - stageWidth(content, form, full))).toBeLessThanOrEqual(1);
    expect(Math.abs(map.x - (side.x + side.width + gap))).toBeLessThanOrEqual(1);
    expect(Math.abs(map.y - side.y)).toBeLessThanOrEqual(1);
    if (full) {
      expect([side.width, clean.width]).toEqual([SIDE, SIDE]);
      expect(Math.abs(clean.x - (map.x + map.width + gap))).toBeLessThanOrEqual(1);
      expect(Math.abs(clean.y - map.y)).toBeLessThanOrEqual(1);
    } else {
      expect(Math.abs(side.width - list(content))).toBeLessThanOrEqual(1);
      expect(clean.x).toBe(map.x);
      expect(Math.abs(clean.y - (map.y + map.height + gap))).toBeLessThanOrEqual(1);
    }
  }).toPass({ timeout: 5000 });
}

/** The map of a monitor is well above 28rem and leaves room for what is above it. */
async function expectMonitorMap(card: Locator, high: number, least = 600) {
  const { height } = (await card.locator('.map-view').boundingBox())!;
  expect(height).toBeGreaterThan(least);
  expect(height).toBeLessThanOrEqual(high - 224 + 0.5);
}

for (const { layout, width, form, full } of WIDTHS) {
  test(`cleaning in the ${layout} layout`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    const card = await openDemo(page);
    await setWidth(page, width);
    await loadedMap(card);
    await expectProportions(card, form, full);
    await expectForm(card, form, full);
    if (form !== 'narrow') {
      // The zones start 12 px under the tabs: nothing heads them.
      const tabs = (await card.locator('nav').boundingBox())!;
      const zones = (await card.locator('.zones').boundingBox())!;
      expect(Math.abs(zones.y - (tabs.y + tabs.height + 12))).toBeLessThanOrEqual(1);
    }
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `layout-${layout}`);
  });
}

// The card pads its content by 16 px and has a border of 1 px, so its content is
// 34 px less than the width set here. A form is left only 24 px below the width
// it is entered at. `full` is a wide card with the three columns. (From 560 px
// the form is `split`, which "Now" lays out as a phone: form.test.tsx pins it.)
const BOUNDARIES: readonly { name: string; steps: readonly [number, Form | 'full'][] }[] = [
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
test('cleaning at full width', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const phone = testInfo.project.name === 'phone';
  const form = phone ? 'narrow' : 'wide';
  await expectProportions(card, form, !phone);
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
    await expectProportions(card, 'wide', true);
    await expectForm(card, 'wide', true);
    // Core's picture is wider than it is high: on the smallest of these screens
    // the width of Stage holds it, at 593 px.
    await expectMonitorMap(card, screen.height, 590);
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
    await expectColumns(card, 'full');
    const outer = (await card.boundingBox())!;
    const panel = (await card.locator('.zones').boundingBox())!;
    expect(panel.width).toBe(content);
    expect(panel.x).toBe(outer.x + 17 + (inside - content) / 2);
    // The timeline is the third column of 340 px; the heading and the facts are
    // under the map, as wide as it (expectColumns).
    const steps = (await card.locator('.zone-details > .past-steps').boundingBox())!;
    expect(Math.abs(steps.width - 340)).toBeLessThanOrEqual(1);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-history`);

    // The newest clean: the map of the clean over its heading and facts, its steps beside them.
    await card.locator('.record').first().click();
    await expect(card.locator('dt').filter({ visible: true })).toHaveCount(5);
    await expect(card.locator('.clean-facts .stat', { hasText: 'Time' }).locator('.stat-value')).toHaveText(
      /^5 min, until \d\d:\d\d$/,
    );
    await expect(card.locator('.past-steps .step').filter({ visible: true })).toHaveCount(8);
    await expect(card.locator('.past-map .map-frame')).toHaveCount(1);
    expect((await card.boundingBox())!.width).toBe(screen.width - 256);
    await expectColumns(card, 'full');
    // The facts fill their column, and a value stays near its label however
    // wide that is: at most 16rem and the gap of 12 px from where it starts.
    const facts = (await card.locator('.clean-facts').boundingBox())!;
    expect((await card.locator('dl').boundingBox())!.width).toBe(facts.width - 32);
    const label = (await card.locator('dt').first().boundingBox())!;
    const value = (await card.locator('dd').first().boundingBox())!;
    expect(value.x - label.x).toBeLessThanOrEqual(268);
    // Under the map the rows stand in two columns: the second beside the first.
    const second = (await card.locator('dt').nth(1).boundingBox())!;
    expect(Math.abs(second.y - label.y)).toBeLessThanOrEqual(1);
    expect(second.x).toBeGreaterThan(label.x + facts.width / 3);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-clean`);
  });

  const idle = `idle in the panel layout on a ${size} screen`;
  test(idle, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize(screen);
    const card = await openDemo(page, { state: 'idle' });
    await setWidth(page, screen.width - 256);
    await loadedMap(card);
    await expect(card.locator('.zone-details > .last-clean')).toBeVisible();
    await expectProportions(card, 'wide', true, DRAWN_MAP);
    await expectForm(card, 'wide', true);
    await expectMonitorMap(card, screen.height);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `monitor-${screen.width}x${screen.height}-idle`);
  });
}

test('the map shows its content, not the margins of the picture', async ({ page }) => {
  // The drawn map of a made state: core's picture of the recordings has none.
  const card = await openDemo(page, { state: 'idle' });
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
  await expectProportions(card, 'narrow', false, DRAWN_MAP);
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
