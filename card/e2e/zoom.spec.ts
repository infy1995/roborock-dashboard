// Zooming the map with its buttons, the arrow keys and the mouse: only the loaded
// picture is transformed, within the frame the card gave the map.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import {
  drawn,
  expect,
  loadedMap,
  openDemo,
  setWidth,
  shot,
  sticking,
  test,
  withoutContainerUnits,
} from './card';

const box = async (found: Locator) => (await found.boundingBox())!;

/**
 * Where something lies on the card: a click or a picture of the card may scroll
 * the page, which moves both alike.
 */
const placed = async (card: Locator, found: Locator) => {
  const [{ x, y, width, height }, host] = [await box(found), await box(card)];
  return { x: x - host.x, y: y - host.y, width, height };
};

const button = (card: Locator, name: 'Zoom in' | 'Zoom out' | 'Show the whole map') =>
  card.getByRole('button', { name, exact: true });

/**
 * Gives the map entity of the demo an opaque picture of `width` x `height`, which
 * the card shows whole, and waits until the card has its shape.
 */
async function showPicture(card: Locator, width: number, height: number) {
  await card.evaluate(
    (element: RoborockDashboardCard, [wide, high]) => {
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${high}">` +
        `<rect width="${wide}" height="${high}" fill="teal"/></svg>`;
      const states = Object.entries(element.hass!.states).map(([id, state]) => [
        id,
        id.startsWith('image.')
          ? {
              ...state,
              attributes: {
                ...state!.attributes,
                entity_picture: `data:image/svg+xml,${encodeURIComponent(svg)}#`,
              },
            }
          : state,
      ]);
      element.hass = { ...element.hass!, states: Object.fromEntries(states) };
    },
    [width, height],
  );
  const shape = new RegExp(`--map-w: ?${width};`);
  await expect(card.locator('.map-view')).toHaveAttribute('style', shape);
}

/**
 * Counts from now on what the card asks of Home Assistant: commands and
 * subscriptions, on the objects it has, as a new `hass` would draw the card anew.
 */
async function countHassCalls(card: Locator) {
  await card.evaluate((element: RoborockDashboardCard) => {
    const hass = element.hass!;
    const calls: string[] = [];
    Object.assign(window, { hassCalls: calls });
    const { connection } = hass;
    const callWS = hass.callWS.bind(hass);
    const subscribeMessage = connection.subscribeMessage.bind(connection);
    const typeOf = (message: object) => (message as { type: string }).type;
    hass.callWS = ((message: object) => {
      calls.push(`callWS ${typeOf(message)}`);
      return callWS(message);
    }) as typeof callWS;
    connection.subscribeMessage = ((...args: Parameters<typeof subscribeMessage>) => {
      calls.push(`subscribeMessage ${typeOf(args[1])}`);
      return subscribeMessage(...args);
    }) as typeof subscribeMessage;
  });
}

/** What the card asked of Home Assistant since `countHassCalls`. */
const hassCalls = (card: Locator) =>
  card.page().evaluate(() => (window as unknown as { hassCalls: string[] }).hassCalls);

/** The sides of a box on the page. */
const sides = async (found: Locator) => {
  const { x, y, width, height } = await box(found);
  return { left: x, top: y, right: x + width, bottom: y + height, width, height };
};

/**
 * How far the whole map, or the layer of a zoomed one, lies from where it
 * should: within the view on each axis where it is larger, up to the edges,
 * and in the middle where it is not. 0 where all is right.
 */
async function misplaced(card: Locator) {
  const view = await sides(card.locator('.map-view'));
  const layer = await sides(card.locator('.map-zoom'));
  const axis = (start: 'left' | 'top', end: 'right' | 'bottom', size: 'width' | 'height') =>
    layer[size] > view[size] + 0.5
      ? Math.max(0, layer[start] - view[start], view[end] - layer[end])
      : Math.abs(layer[start] + layer[end] - view[start] - view[end]) / 2;
  return Math.max(axis('left', 'right', 'width'), axis('top', 'bottom', 'height'));
}

/** Presses a key on the focused view as often as given, and lets the card draw. */
async function pressMany(card: Locator, key: string, times: number) {
  for (let count = 0; count < times; count += 1) {
    await card.page().keyboard.press(key);
  }
  await drawn(card.page());
}

for (const view of ['card', 'panel'] as const) {
  test.describe(`the zoom of the map in the ${view} view`, () => {
    test('enlarges the loaded picture within its frame, and back', async ({ page }, testInfo) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      const image = card.locator('img.map');
      const frame = card.locator('.map-view');
      const first = await placed(card, image);
      const kept = await placed(card, frame);
      const src = await image.getAttribute('src');
      await image.evaluate((element) => Object.assign(element, { seenBefore: true }));
      // The picture of the whole map has the round corners of the view, which is
      // wider than it.
      const corners = () =>
        card.locator('.map-clip').evaluate((layer) => {
          const { borderTopLeftRadius, overflow } = getComputedStyle(layer);
          return [borderTopLeftRadius, overflow];
        });
      await expect.poll(corners).toEqual(['8px', 'clip']);
      const requests: string[] = [];
      page.on('request', (request) => requests.push(request.url()));
      // The demo answers Home Assistant in the page, which the browser does not
      // see: what the card asks of it is counted where it is asked.
      await countHassCalls(card);
      await button(card, 'Zoom in').click();
      await button(card, 'Zoom in').click();
      await expect
        .poll(async () => Math.abs((await box(image)).width - first.width * 2.25))
        .toBeLessThanOrEqual(1);
      expect(await placed(card, frame)).toEqual(kept);
      // Zoomed, only the view clips.
      await expect.poll(corners).toEqual(['0px', 'visible']);
      // The same element with the same `src`: that is what shows that the picture
      // is not asked for again, as the demo's is a data: URL, which makes no
      // request to hear of. Nothing else is asked for either.
      await expect(image).toHaveJSProperty('seenBefore', true);
      expect(await image.getAttribute('src')).toBe(src);
      expect(requests).toEqual([]);
      expect(await sticking(card)).toEqual([]);
      await shot(card, testInfo, `zoomed-${view}`);
      await button(card, 'Show the whole map').click();
      await expect.poll(() => placed(card, image)).toEqual(first);
      await expect.poll(corners).toEqual(['8px', 'clip']);
      expect(await hassCalls(card)).toEqual([]);
      // What is counted: a clean of the history asks for its record.
      await card.getByRole('button', { name: 'History', exact: true }).click();
      await card.locator('button.record').nth(1).click();
      await expect.poll(async () => (await hassCalls(card)).length).toBeGreaterThan(0);
    });

    test('moves with the arrow keys', async ({ page }) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      const image = card.locator('img.map');
      const frame = card.locator('.map-view');
      const first = await box(image);
      await button(card, 'Zoom in').focus();
      // Three times, so that the map is wider than the view, which may be wider
      // than it, by more than a tenth of the view (the map is drawn at 0.8 of the
      // box the view fits it in).
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await box(image)).width)
        .toBeGreaterThan(first.width * 3.3);
      // The view stands before its buttons in the order of the Tab key.
      await page.keyboard.press('Shift+Tab');
      await expect(frame).toBeFocused();
      await expect(frame).toHaveAccessibleName('Map, zoomed');
      // Its outline is drawn over the picture.
      expect(
        await frame.evaluate((element) => getComputedStyle(element, '::after').borderTopWidth),
      ).toBe('2px');
      const before = await box(image);
      await page.keyboard.press('ArrowRight');
      const tenth = (await box(frame)).width / 10;
      await expect
        .poll(async () => Math.abs(before.x - (await box(image)).x - tenth))
        .toBeLessThanOrEqual(1);
      expect((await box(image)).y).toBe(before.y);
      // Back to the whole map, the view cannot hold the focus any more.
      await button(card, 'Show the whole map').dispatchEvent('click');
      await expect(button(card, 'Show the whole map')).toBeFocused();
      await expect(frame).not.toHaveAttribute('tabindex');
    });

    test('keeps the focus on "Zoom out" when the map is whole again', async ({ page }) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      await button(card, 'Zoom in').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await expect(button(card, 'Zoom out')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(card.locator('.map-view')).not.toHaveAttribute('tabindex');
      await expect(button(card, 'Zoom out')).toHaveAttribute('aria-disabled', 'true');
      await expect(button(card, 'Zoom out')).toBeFocused();
    });
  });
}

// A browser may scroll what is only `hidden`, for example while text is selected,
// and would then show the map where the zoom does not have it.
test('the view of the map cannot be scrolled', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  await button(card, 'Zoom in').click();
  const scrolled = await card.locator('.map-view').evaluate((view) => {
    view.scrollTo(100, 100);
    return [view.scrollLeft, view.scrollTop];
  });
  expect(scrolled).toEqual([0, 0]);
});

// A very tall map in a low window of the panel view is narrower than the three
// buttons are side by side; they wrap inside the full box the map is fitted in (the
// layer of the buttons), which is that narrow.
test('all buttons stay usable on a very narrow map', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 520 });
  const card = await openDemo(page, { view: 'panel' });
  await loadedMap(card);
  await showPicture(card, 200, 1000);
  const frame = card.locator('.map-view');
  // Narrow enough to matter: three buttons in a row take 120 px with the margin of
  // their layer, which has the box the whole map would fill (the map is drawn
  // smaller in it, so still narrower).
  await expect.poll(async () => (await box(card.locator('.map-whole'))).width).toBeLessThan(120);
  const view = await box(frame);
  expect(Math.abs(view.width - (await box(card.locator('.map-frame'))).width)).toBeLessThan(1);
  const map = await sides(card.locator('.map-whole'));
  let right = 0;
  let bottom = 0;
  for (const name of ['Zoom in', 'Zoom out', 'Show the whole map'] as const) {
    const found = await box(button(card, name));
    expect(found.width).toBe(32);
    expect(found.x).toBeGreaterThanOrEqual(view.x);
    expect(found.y).toBeGreaterThanOrEqual(view.y);
    expect(found.x + found.width).toBeLessThanOrEqual(view.x + view.width);
    expect(found.y + found.height).toBeLessThanOrEqual(view.y + view.height);
    right = Math.max(right, found.x + found.width);
    bottom = Math.max(bottom, found.y + found.height);
  }
  // Wrapped inside the fit box (the layer of the buttons), at its lower right corner.
  expect(map.right - right).toBeGreaterThanOrEqual(-1);
  expect(map.right - right).toBeLessThanOrEqual(9);
  expect(map.bottom - bottom).toBeGreaterThanOrEqual(-1);
  expect(map.bottom - bottom).toBeLessThanOrEqual(9);
  const image = card.locator('img.map');
  const first = await box(image);
  await button(card, 'Zoom in').click();
  await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width);
  await button(card, 'Zoom out').click();
  await expect.poll(async () => (await box(image)).width).toBe(first.width);
});

// A map forty times as wide as high would make a view lower than the buttons in
// its corner: the view is high enough for them, and the map keeps its shape in
// its middle.
for (const view of ['card', 'panel'] as const) {
  test(`all buttons stay usable on a very low map in the ${view} view`, async ({
    page,
  }, testInfo) => {
    const card = await openDemo(page, { view });
    await loadedMap(card);
    await showPicture(card, 2000, 50);
    const frame = card.locator('.map-view');
    const seen = await box(frame);
    const whole = await sides(card.locator('.map-whole'));
    let right = 0;
    for (const name of ['Zoom in', 'Zoom out', 'Show the whole map'] as const) {
      const found = await box(button(card, name));
      expect(found.height).toBe(32);
      expect(found.y).toBeGreaterThanOrEqual(seen.y);
      expect(found.y + found.height).toBeLessThanOrEqual(seen.y + seen.height);
      // The map is lower than the layer of the buttons, which has a minimum.
      expect(found.y + found.height - whole.bottom).toBeLessThanOrEqual(24);
      right = Math.max(right, found.x + found.width);
    }
    expect(whole.right - right).toBeGreaterThanOrEqual(-1);
    expect(whole.right - right).toBeLessThanOrEqual(9);
    const map = await box(card.locator('.map-zoom'));
    expect(Math.abs(map.width / map.height - 40)).toBeLessThan(1);
    expect(await misplaced(card)).toBeLessThan(1);
    await shot(card, testInfo, `low-map-${view}`);
  });
}

for (const view of ['card', 'panel'] as const) {
  test(`without container units the map fits its view in the ${view} view`, async ({
    page,
  }, testInfo) => {
    const card = await openDemo(page, { view });
    await loadedMap(card);
    if (view === 'panel' && testInfo.project.name === 'desktop') {
      await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
    }
    await withoutContainerUnits(card);
    const frame = card.locator('.map-view');
    const layer = card.locator('.map-zoom');
    for (const [width, height] of [
      [408, 416],
      [2000, 50],
    ]) {
      if (width !== 408) {
        await showPicture(card, width, height);
      }
      await drawn(page);
      const seen = await box(frame);
      const map = await box(layer);
      expect(seen.width).toBeGreaterThan(40);
      expect(seen.height).toBeGreaterThanOrEqual(48);
      expect(Math.abs(map.width / map.height - width / height)).toBeLessThan(width / height / 50);
      expect(await misplaced(card)).toBeLessThan(1);
      const reset = await box(button(card, 'Show the whole map'));
      expect(reset.y + reset.height).toBeLessThanOrEqual(seen.y + seen.height);
      // The picture is drawn in the layer: in the middle of the view, it is hit.
      const middle = { x: map.x + map.width / 4, y: map.y + map.height / 2 };
      const there = await card.evaluate(
        (host, { x, y }) => host.shadowRoot!.elementFromPoint(x, y)?.className ?? null,
        middle,
      );
      expect(there).toBe('map');
    }
    await shot(card, testInfo, `no-container-units-${view}`);
    // Zoomed, the view clips the map: just outside it, the map is not there.
    await showPicture(card, 408, 416);
    // Three presses: the map is drawn at 0.8 of the view, so 2.25 times it does
    // not yet reach twice the view.
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await expect
      .poll(async () => (await box(layer)).height)
      .toBeGreaterThan((await box(frame)).height * 2);
    await frame.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await drawn(page);
    const seen = await box(frame);
    const map = await box(layer);
    const high = page.viewportSize()!.height;
    const outside = [
      { x: seen.x + seen.width / 2, y: seen.y + seen.height + 2 },
      { x: seen.x + seen.width / 2, y: seen.y - 2 },
    ].filter(({ y }) => y > map.y && y < map.y + map.height && y > 0 && y < high);
    expect(outside.length).toBeGreaterThan(0);
    const hit = await card.evaluate(
      (host, points) =>
        points.map(({ x, y }) => host.shadowRoot!.elementFromPoint(x, y)?.className ?? null),
      outside,
    );
    expect(hit.filter((name) => name === 'map' || name === 'map-zoom')).toEqual([]);
    expect(await sticking(card)).toEqual([]);
  });
}

test('the view of an ordinary map is as high as the box the map is drawn in', async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  const seen = await box(card.locator('.map-view'));
  const whole = await box(card.locator('.map-whole'));
  expect(Math.abs(seen.height - whole.height)).toBeLessThan(1);
});

test('the buttons lie inside the map of a narrow card', async ({ page }, testInfo) => {
  const card = await openDemo(page);
  await setWidth(page, 280);
  await loadedMap(card);
  await button(card, 'Zoom in').click();
  const frame = await box(card.locator('.map-view'));
  for (const name of ['Zoom in', 'Zoom out', 'Show the whole map'] as const) {
    const found = await box(button(card, name));
    expect(found.width).toBe(32);
    expect(found.height).toBe(32);
    expect(found.x).toBeGreaterThanOrEqual(frame.x);
    expect(found.y).toBeGreaterThanOrEqual(frame.y);
    expect(found.x + found.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(found.y + found.height).toBeLessThanOrEqual(frame.y + frame.height);
  }
  expect(await sticking(card)).toEqual([]);
  await shot(card, testInfo, 'zoomed-narrow');
});

const NAMES = ['Zoom in', 'Zoom out', 'Show the whole map'] as const;

/** The shape of the map of the demo, the proportions of its view in the card view. */
const MAP_SHAPE = 408 / 416;

/**
 * The whole map is drawn at 0.8 of what the view fits it in, in the middle, with a
 * margin; the layer of the buttons keeps the full box. The numbers are written
 * out, not taken from the card: the box the view fits the map in is worked out
 * from the view alone, and the layer of the buttons must be that box, the map
 * 0.8 of it about the same centre. Measured while the map is whole.
 */
async function expectDrawnInMargin(card: Locator, label: string) {
  const view = await sides(card.locator('.map-view'));
  const map = await sides(card.locator('.map-zoom'));
  const whole = await sides(card.locator('.map-whole'));
  const fitWidth = Math.min(view.width, view.height * MAP_SHAPE);
  const fitHeight = fitWidth / MAP_SHAPE;
  near(whole.width, fitWidth, label);
  near(whole.height, fitHeight, label);
  near(map.width, 0.8 * fitWidth, label);
  near(map.height, 0.8 * fitHeight, label);
  // The layer of the buttons is the map's box divided by 0.8, about its centre.
  near(whole.width, map.width / 0.8, label);
  near(whole.height, map.height / 0.8, label);
  const centre = (found: typeof map) => [
    (found.left + found.right) / 2,
    (found.top + found.bottom) / 2,
  ];
  for (const [index, at] of centre(map).entries()) {
    // In the middle of the view, and of the layer of the buttons.
    near(at, centre(view)[index]!, label);
    near(at, centre(whole)[index]!, label);
  }
}

/** Within a pixel. */
function near(found: number, wanted: number, label: string) {
  expect.soft(Math.abs(found - wanted), `${label}: ${found} is not ${wanted}`).toBeLessThan(1);
}

// The whole map is drawn smaller than the view fits it, in its middle, and the
// buttons lie at the lower right corner of the box it would fill, not of the
// view (larger than it in a wide window or a tall column) and not of the map.
test(
  'the map is drawn with a margin and the buttons lie at the corner of its full box',
  { tag: '@desktop' },
  async ({ page }) => {
    const cases: {
      view: 'card' | 'panel';
      width: number;
      height: number;
      shell?: RegExp;
      lang?: 'en' | 'pl';
      theme?: 'light' | 'dark';
    }[] = [
      { view: 'panel', width: 1440, height: 900 },
      { view: 'panel', width: 768, height: 1024, shell: /medium.* fixed/ },
      { view: 'panel', width: 2560, height: 1440 },
      { view: 'card', width: 390, height: 844 },
      { view: 'card', width: 768, height: 1024 },
      { view: 'card', width: 1440, height: 900 },
    ];
    for (const { view, width, height, shell, lang, theme } of cases) {
      await page.setViewportSize({ width, height });
      const card = await openDemo(page, {
        view,
        ...(lang ? { lang } : {}),
        ...(theme ? { theme } : {}),
      });
      await loadedMap(card);
      if (shell) {
        await expect(card.locator('.shell')).toHaveClass(shell);
      }
      await drawn(page);
      const label = `${view} ${width}x${height} ${lang ?? 'en'} ${theme ?? 'light'}`;
      await expectDrawnInMargin(card, label);
      const full = await sides(card.locator('.map-whole'));
      let right = 0;
      let bottom = 0;
      await expect(card.locator('.map-controls button')).toHaveCount(3);
      for (const index of [0, 1, 2]) {
        const found = await sides(card.locator('.map-controls button').nth(index));
        expect.soft(found.left, label).toBeGreaterThanOrEqual(full.left - 1);
        expect.soft(found.top, label).toBeGreaterThanOrEqual(full.top - 1);
        expect.soft(found.right, label).toBeLessThanOrEqual(full.right + 1);
        expect.soft(found.bottom, label).toBeLessThanOrEqual(full.bottom + 1);
        right = Math.max(right, found.right);
        bottom = Math.max(bottom, found.bottom);
      }
      expect.soft(full.right - right, label).toBeGreaterThanOrEqual(7);
      expect.soft(full.right - right, label).toBeLessThanOrEqual(9);
      expect.soft(full.bottom - bottom, label).toBeGreaterThanOrEqual(7);
      expect.soft(full.bottom - bottom, label).toBeLessThanOrEqual(9);
    }
  },
);

test('the map is drawn with a margin on a phone too', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page);
  await loadedMap(card);
  await drawn(page);
  await expectDrawnInMargin(card, 'phone');
});

// Without container units the view is the box the map is fitted in.
for (const view of ['card', 'panel'] as const) {
  test(`without container units the map keeps a margin in the ${view} view`, async ({ page }) => {
    const card = await openDemo(page, { view });
    await loadedMap(card);
    await withoutContainerUnits(card);
    const seen = await sides(card.locator('.map-view'));
    const map = await sides(card.locator('.map-zoom'));
    const whole = await sides(card.locator('.map-whole'));
    near(map.width, 0.8 * seen.width, view);
    near(map.height, 0.8 * seen.height, view);
    near((map.left + map.right) / 2, (seen.left + seen.right) / 2, view);
    near((map.top + map.bottom) / 2, (seen.top + seen.bottom) / 2, view);
    // The layer of the buttons fills the view.
    near(whole.width, seen.width, view);
    near(whole.height, seen.height, view);
  });
}

test('the buttons do not move with a zoom', async ({ page }) => {
  const card = await openDemo(page, { view: 'panel' });
  await loadedMap(card);
  const image = card.locator('img.map');
  const first = await box(image);
  const where = async () =>
    Promise.all(NAMES.map((name) => placed(card, button(card, name))));
  const before = await where();
  await button(card, 'Zoom in').click();
  await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width * 1.2);
  const after = await where();
  for (const [index, found] of after.entries()) {
    expect(Math.abs(found.x - before[index].x)).toBeLessThanOrEqual(1);
    expect(Math.abs(found.y - before[index].y)).toBeLessThanOrEqual(1);
  }
});

test(
  'a press between the buttons does not drag a zoomed map',
  { tag: '@desktop' },
  async ({ page }) => {
    const card = await openDemo(page, { view: 'panel' });
    await loadedMap(card);
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await expect(card.locator('.map-view')).toHaveClass(/zoomed/);
    const layer = card.locator('.map-zoom');
    const moved = async (x: number, y: number) => {
      const before = await layer.getAttribute('style');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 40, y, { steps: 4 });
      await page.mouse.up();
      await drawn(page);
      return (await layer.getAttribute('style')) !== before;
    };
    // A control: a press in the middle of the view drags the map, so that "does
    // not" below is not a drag that never works.
    const view = await box(card.locator('.map-view'));
    expect(await moved(view.x + view.width / 2, view.y + view.height / 2)).toBe(true);
    // The drag moved the map, not the buttons.
    const first = await box(button(card, 'Zoom in'));
    const second = await box(button(card, 'Zoom out'));
    const gap = (first.x + first.width + second.x) / 2;
    expect(await moved(gap, first.y + first.height / 2)).toBe(false);
  },
);

/**
 * Opens the demo with obstacles, and lets the test put one obstacle, and only
 * that one, at a place of the whole map: the live data of the demo is caught on
 * its way to the card, and `placeOne` pushes it again with that one obstacle.
 */
async function openForCornerPin(page: Page, view: 'card' | 'panel') {
  await page.addInitScript(() => {
    const type = 'roborock_dashboard/subscribe_live';
    const real = customElements.define.bind(customElements);
    type Subscribe = (callback: (payload: object) => void, message: { type: string }) => unknown;
    customElements.define = (
      name: string,
      constructor: CustomElementConstructor,
      options?: ElementDefinitionOptions,
    ) => {
      if (name === 'roborock-dashboard-card') {
        const own = Object.getOwnPropertyDescriptor(constructor.prototype, 'hass')!;
        Object.defineProperty(constructor.prototype, 'hass', {
          ...own,
          set(this: HTMLElement, hass: { connection: Record<string, unknown> }) {
            const { connection } = hass;
            if (!connection.caught) {
              connection.caught = true;
              const subscribe = (connection.subscribeMessage as Subscribe).bind(connection);
              connection.subscribeMessage = ((callback, message) =>
                message.type === type
                  ? subscribe((payload) => {
                      Object.assign(window, { liveCallback: callback, livePayload: payload });
                      callback(payload);
                    }, message)
                  : subscribe(callback, message)) as Subscribe;
            }
            own.set!.call(this, hass);
          },
        });
      }
      real(name, constructor, options);
    };
  });
  const card = await openDemo(page, { state: 'obstacles', view });
  await loadedMap(card);
  await expect(card.locator('.map-pin')).not.toHaveCount(0);
  /** One obstacle, a wire, with its tip at `at`: fractions of the whole map. */
  const placeOne = async (at: { x: number; y: number }) => {
    const view = card.locator('.map-view');
    const style = (await view.getAttribute('style'))!;
    const percent = (name: string) =>
      Number(new RegExp(`--${name}: ?(-?[\\d.]+)%`).exec(style)![1]) / 100;
    // The picture is placed in the map's box by these; a point of the map is
    // `left + width * (a fraction of the picture)` of it.
    const picture = {
      x: (at.x - percent('img-left')) / percent('img-width'),
      y: (at.y - percent('img-top')) / percent('img-height'),
    };
    await card.evaluate((_host, place) => {
      const live = window as unknown as {
        liveCallback: (payload: object) => void;
        livePayload: { obstacles: { items: object[] } };
      };
      const item = { key: 'k-corner', id: null, type: 'wire', code: 0, accuracy: null, ...place };
      live.liveCallback({
        ...live.livePayload,
        obstacles: { ...live.livePayload.obstacles, items: [item] },
      });
    }, picture);
    await expect(card.locator('.map-pin')).toHaveCount(1);
    await drawn(card.page());
    return card.locator('.map-pin');
  };
  return { card, placeOne };
}

// With the margin, the lower right corner of the map lies clear of the buttons:
// a pin whose tip is there is not under one at the start. The pin is put by map
// fractions, its tip at 0.95 across and 0.98 down the whole map (at a large panel
// the pin is larger, so its middle is higher above its tip and only a tip in the
// lowest few pixels of the old box put it under a button: there 0.995), on a map
// whose fit box is high enough for the margin to clear the buttons (they span 40
// to 8 px above that box's bottom, the margin is a tenth of it).
for (const [name, width, height, down] of [
  ['laptop', 1440, 900, 0.98],
  ['large panel', 2560, 1440, 0.995],
] as const) {
  test(
    `a pin at the lower right corner of the map is not under a button at the start, at ${name}`,
    { tag: '@desktop' },
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { card, placeOne } = await openForCornerPin(page, 'panel');
      const pin = await placeOne({ x: 0.95, y: down });
      const fit = await sides(card.locator('.map-whole'));
      expect(fit.height).toBeGreaterThanOrEqual(380);
      const map = await sides(card.locator('.map-zoom'));
      const found = await sides(pin);
      // Its tip is where it was asked to be on the map that is drawn.
      near((found.left + found.right) / 2, map.left + 0.95 * map.width, name);
      near(found.bottom, map.top + down * map.height, name);
      // The middle of the pin is not on a button, nor on the layer of them.
      const under = await card.evaluate(
        (host, point) => {
          const element = host.shadowRoot!.elementFromPoint(point.x, point.y);
          return (element?.closest('.map-controls') ?? null) !== null;
        },
        { x: (found.left + found.right) / 2, y: (found.top + found.bottom) / 2 },
      );
      expect(under, 'the middle of the pin is under the buttons').toBe(false);
      // The same spot of the full box would be under them: the buttons are there.
      const buttons = await sides(card.locator('.map-controls'));
      expect(buttons.bottom).toBeGreaterThan(found.bottom);
      expect(buttons.left).toBeLessThan(found.right);
    },
  );
}

// A map twice as high as wide is higher than the view of the card: the view
// still fills the width of its frame, and in the panel view its height too.
for (const view of ['card', 'panel'] as const) {
  test.describe(`a tall map in the ${view} view`, () => {
    async function open(page: Page) {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      await showPicture(card, 300, 600);
      return card;
    }

    test('lies whole in the middle of a view that fills its frame, and fills it zoomed', async ({
      page,
    }, testInfo) => {
      const card = await open(page);
      const frame = await sides(card.locator('.map-frame'));
      const seen = await sides(card.locator('.map-view'));
      expect(Math.abs(seen.width - frame.width)).toBeLessThan(1);
      if (view === 'panel' && testInfo.project.name === 'desktop') {
        await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
        expect(Math.abs(seen.height - frame.height)).toBeLessThan(1);
      }
      // Whole, the map is 0.8 of the view's height, in its middle, and keeps its shape.
      const map = await sides(card.locator('.map-zoom'));
      expect(Math.abs(map.height - 0.8 * seen.height)).toBeLessThan(1);
      expect(Math.abs(map.width - map.height / 2)).toBeLessThan(1);
      expect(map.width).toBeLessThan(seen.width - 10);
      expect(await misplaced(card)).toBeLessThan(1);
      // At 5 times the box it was fitted in (the largest zoom) it is wider than the
      // view and covers it: five presses, the fifth is the last.
      const fit = await sides(card.locator('.map-whole'));
      for (let count = 0; count < 4; count += 1) {
        await button(card, 'Zoom in').click();
      }
      await expect(button(card, 'Zoom in')).not.toHaveAttribute('aria-disabled');
      await button(card, 'Zoom in').click();
      await expect(button(card, 'Zoom in')).toHaveAttribute('aria-disabled', 'true');
      await drawn(page);
      expect(Math.abs((await sides(card.locator('.map-zoom'))).height - 5 * fit.height)).toBeLessThan(
        1.5,
      );
      // Measured again: a click may have scrolled the page.
      const layer = await sides(card.locator('.map-zoom'));
      const zoomed = await sides(card.locator('.map-view'));
      expect(layer.left).toBeLessThanOrEqual(zoomed.left + 0.5);
      expect(layer.top).toBeLessThanOrEqual(zoomed.top + 0.5);
      expect(layer.right).toBeGreaterThanOrEqual(zoomed.right - 0.5);
      expect(layer.bottom).toBeGreaterThanOrEqual(zoomed.bottom - 0.5);
      expect(await sticking(card)).toEqual([]);
      await shot(card, testInfo, `tall-zoomed-${view}`);
    });

    test('moves only as far as the view lets it, and not where it is narrower', async ({
      page,
    }, testInfo) => {
      // A desktop below the three columns of a large panel, whose middle one is narrower.
      if (testInfo.project.name === 'desktop') {
        await page.setViewportSize({ width: 1300, height: 900 });
      }
      const card = await open(page);
      const frame = card.locator('.map-view');
      const layer = card.locator('.map-zoom');
      await button(card, 'Zoom in').click();
      await button(card, 'Zoom in').click();
      await frame.focus();
      await drawn(page);
      // At 2.25 times the map is narrower than the view of a wide card, and wider
      // than that of a phone; it is higher than either.
      const narrower = (await box(layer)).width < (await box(frame)).width;
      expect(narrower).toBe(testInfo.project.name === 'desktop');
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
        await pressMany(card, key, 15);
        expect(await misplaced(card), key).toBeLessThan(1);
      }
      /** How far an edge of the map is from that of the view; a click may scroll both. */
      const apart = async (side: 'left' | 'top' | 'right' | 'bottom') =>
        Math.abs((await sides(layer))[side] - (await sides(frame))[side]);
      // Up to the edges, and so as far as the map goes.
      expect(await apart('bottom')).toBeLessThan(1);
      await pressMany(card, 'ArrowUp', 15);
      expect(await apart('top')).toBeLessThan(1);
      // Wider than the view at 5 times: up to its edges.
      await button(card, 'Zoom in').click();
      await button(card, 'Zoom in').click();
      await frame.focus();
      await pressMany(card, 'ArrowLeft', 30);
      expect(await apart('left')).toBeLessThan(1);
      await pressMany(card, 'ArrowRight', 30);
      expect(await apart('right')).toBeLessThan(1);
    });
  });
}

// Each test has a browser context of its own, so none sees what another stored.
test.describe('the zoom that is remembered', () => {
  const tab = (card: Locator, name: 'Now' | 'History') =>
    card.getByRole('button', { name, exact: true });

  /** Zooms in and moves the map off the middle; returns where the image lies. */
  async function zoomAndMove(page: Page, card: Locator) {
    const image = card.locator('img.map');
    const first = await placed(card, image);
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await expect
      .poll(async () => (await placed(card, image)).width)
      .toBeGreaterThan(first.width * 2);
    await card.locator('.map-view').focus();
    await drawn(page);
    const centred = await placed(card, image);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await drawn(page);
    const zoomed = await placed(card, image);
    // The map moved against the arrows, so this is not where any zoom would be.
    expect(zoomed.x).toBeLessThan(centred.x - 1);
    expect(zoomed.y).toBeLessThan(centred.y - 1);
    return { image, first, zoomed };
  }

  test('survives a reload and a look at the history, until the whole map', async ({ page }) => {
    const card = await openDemo(page);
    await loadedMap(card);
    const { image, first, zoomed } = await zoomAndMove(page, card);
    await page.reload();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(zoomed);
    await tab(card, 'History').click();
    await expect(image).toHaveCount(0);
    await tab(card, 'Now').click();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(zoomed);
    await button(card, 'Show the whole map').click();
    await expect.poll(() => placed(card, image)).toEqual(first);
    await page.reload();
    await loadedMap(card);
    await expect(button(card, 'Show the whole map')).toHaveAttribute('aria-disabled', 'true');
    expect(await placed(card, image)).toEqual(first);
  });

  test('works without a storage, until the page is left', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('The storage is off', 'SecurityError');
        },
      });
    });
    const card = await openDemo(page);
    await loadedMap(card);
    const { image, first, zoomed } = await zoomAndMove(page, card);
    await tab(card, 'History').click();
    await expect(image).toHaveCount(0);
    await tab(card, 'Now').click();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(zoomed);
    // Still without a storage, a reload shows the whole map.
    await page.reload();
    await loadedMap(card);
    await expect(button(card, 'Show the whole map')).toHaveAttribute('aria-disabled', 'true');
    await expect.poll(() => placed(card, image)).toEqual(first);
    expect(await page.evaluate(() => {
      try {
        return typeof window.localStorage;
      } catch (error) {
        return (error as Error).name;
      }
    })).toBe('SecurityError');
  });
});

// Touches go through the DevTools protocol, so that the browser itself decides
// whether they scroll the page, as it does for a finger.
test.describe('fingers on the map', { tag: '@phone' }, () => {
  type At = [x: number, y: number];

  async function open(page: Page) {
    const card = await openDemo(page);
    await loadedMap(card);
    const frame = card.locator('.map-view');
    // Room to scroll to both sides of the map.
    await page.evaluate(() => {
      document.body.style.paddingBlock = '600px';
    });
    await frame.evaluate((view) => view.scrollIntoView({ block: 'center' }));
    const session = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', fingers: At[]) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: fingers.map(([x, y], id) => ({ x, y, id })),
      });
    /** Puts the fingers down, moves them in steps and lifts them. */
    const swipe = async (from: At[], to: At[]) => {
      await send('touchStart', from);
      for (let step = 1; step <= 10; step += 1) {
        await send(
          'touchMove',
          from.map(([x, y], id) => [
            x + ((to[id]![0] - x) * step) / 10,
            y + ((to[id]![1] - y) * step) / 10,
          ]),
        );
      }
      await send('touchEnd', []);
      await drawn(page);
    };
    const { x, y, width, height } = await box(frame);
    return {
      card,
      frame,
      image: card.locator('img.map'),
      swipe,
      /** The middle of the view, away from the buttons. */
      middle: { x: x + width / 2, y: y + height / 2 },
    };
  }

  const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

  test('one finger over the whole map scrolls the page', async ({ page }) => {
    const { image, swipe, middle } = await open(page);
    const { width } = await box(image);
    const before = await scrolled(page);
    await swipe([[middle.x, middle.y]], [[middle.x, middle.y - 100]]);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(before + 50);
    expect((await box(image)).width).toBe(width);
  });

  test('one finger over a map zoomed less than the view holds it scrolls the page', async ({
    page,
  }) => {
    const { frame, image, swipe, middle } = await open(page);
    const first = await box(image);
    const { x, y } = middle;
    // The fingers spread by 1.2: the map is larger than whole, but still smaller
    // than the view, so there is nothing to move.
    await swipe(
      [
        [x - 40, y],
        [x + 40, y],
      ],
      [
        [x - 48, y],
        [x + 48, y],
      ],
    );
    await expect
      .poll(async () => Math.abs((await box(image)).width / first.width - 1.2))
      .toBeLessThan(0.03);
    await expect(frame).not.toHaveClass(/zoomed/);
    const small = await box(image);
    const before = await scrolled(page);
    await swipe([[x, y]], [[x, y - 100]]);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(before + 50);
    expect((await box(image)).width).toBe(small.width);
  });

  test('a pinch zooms the map, and neither zooms nor scrolls the page', async ({ page }) => {
    const { image, swipe, middle } = await open(page);
    const first = await box(image);
    const before = await scrolled(page);
    // In the capture phase: the card keeps these events from what is above it.
    await page.evaluate(() => {
      const heard: Event[] = [];
      Object.assign(window, { moves: heard });
      window.addEventListener('touchmove', (event) => heard.push(event), { capture: true });
    });
    const { x, y } = middle;
    await swipe(
      [
        [x - 40, y],
        [x + 40, y],
      ],
      [
        [x - 80, y],
        [x + 80, y],
      ],
    );
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 2))
      .toBeLessThan(4);
    const prevented = await page.evaluate(() =>
      (window as unknown as { moves: Event[] }).moves.map((event) => event.defaultPrevented),
    );
    expect(prevented.length).toBeGreaterThan(0);
    expect(prevented).not.toContain(false);
    expect(await scrolled(page)).toBe(before);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
  });

  test('one finger moves a zoomed map, and not the page', async ({ page }) => {
    const { card, frame, image, swipe, middle } = await open(page);
    await button(card, 'Zoom in').tap();
    await button(card, 'Zoom in').tap();
    await expect(frame).toHaveClass('map-view zoomed');
    const before = await placed(card, image);
    const page0 = await scrolled(page);
    await swipe([[middle.x, middle.y]], [[middle.x - 40, middle.y - 40]]);
    await expect
      .poll(async () => Math.abs((await placed(card, image)).x - before.x + 40))
      .toBeLessThan(1);
    expect(Math.abs((await placed(card, image)).y - before.y + 40)).toBeLessThan(1);
    expect(await scrolled(page)).toBe(page0);
    // The move is stored as the finger is lifted.
    const moved = await placed(card, image);
    await page.reload();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(moved);
  });

  test('a double tap does not show the whole map again', async ({ page }) => {
    const { card, image, swipe, middle } = await open(page);
    const first = await box(image);
    await button(card, 'Zoom in').tap();
    const at: At = [middle.x, middle.y];
    await swipe([at], [at]);
    await swipe([at], [at]);
    // The next press goes on from where the map was, so a reset would show.
    await button(card, 'Zoom in').tap();
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 2.25))
      .toBeLessThanOrEqual(1);
  });
});

test.describe('the mouse on the map', { tag: '@desktop' }, () => {
  /** What the page heard of the wheel, after the card did. */
  const wheels = (page: Page) =>
    page.evaluate(() => (window as unknown as { wheels: unknown[] }).wheels);

  async function open(page: Page, view: 'card' | 'panel' = 'card') {
    const card = await openDemo(page, { view });
    await loadedMap(card);
    await page.evaluate(() => {
      const heard: unknown[] = [];
      Object.assign(window, { wheels: heard });
      document.addEventListener('wheel', ({ ctrlKey, defaultPrevented }) =>
        heard.push({ ctrlKey, defaultPrevented }),
      );
    });
    return { card, image: card.locator('img.map'), frame: card.locator('.map-view') };
  }

  /** The middle of the view, away from the buttons. */
  const middle = async (frame: Locator) => {
    const { x, y, width, height } = await box(frame);
    return { x: x + width / 2, y: y + height / 2 };
  };

  async function turn(page: Page, deltaY: number, ctrl = false, deltaX = 0) {
    const before = (await wheels(page)).length;
    if (ctrl) {
      await page.keyboard.down('Control');
    }
    await page.mouse.wheel(deltaX, deltaY);
    // The wheel is still on its way when `wheel` returns.
    await expect.poll(async () => (await wheels(page)).length).toBe(before + 1);
    if (ctrl) {
      await page.keyboard.up('Control');
    }
    await drawn(page);
  }

  test('Ctrl and the wheel zoom around the pointer, and the page not', async ({ page }) => {
    const { card, image, frame } = await open(page);
    const first = await box(image);
    const view = await box(frame);
    // A quarter in from the top left, so that "around the pointer" shows.
    const at = { x: view.x + view.width / 4, y: view.y + view.height / 4 };
    /** The point of the picture under the pointer, in fractions of it. */
    const under = async () => {
      const { x, y, width, height } = await box(image);
      return { x: (at.x - x) / width, y: (at.y - y) / height };
    };
    await page.mouse.move(at.x, at.y);
    // Downwards on the whole map: nothing to zoom, and not for the browser.
    await turn(page, 100, true);
    expect(await box(image)).toEqual(first);
    // Zoomed in so far that the map is larger than the view, which is wider than
    // the whole map: else it stays in the middle of the view.
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 2.25))
      .toBeLessThanOrEqual(1);
    await page.mouse.move(at.x, at.y);
    const point = await under();
    await turn(page, -100, true);
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 2.25 * Math.exp(0.25)))
      .toBeLessThanOrEqual(1);
    expect((await under()).x).toBeCloseTo(point.x, 2);
    expect((await under()).y).toBeCloseTo(point.y, 2);
    // To the most, 6.25 times the map as drawn (5 times the box it was fitted in),
    // and once more.
    for (let count = 0; count < 5; count += 1) {
      await turn(page, -100, true);
    }
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 6.25))
      .toBeLessThanOrEqual(1);
    expect(await wheels(page)).toEqual(
      Array.from({ length: 7 }, () => ({ ctrlKey: true, defaultPrevented: true })),
    );
  });

  test('the wheel and a double click work beside the whole map too', async ({ page }) => {
    const { card, image, frame } = await open(page, 'panel');
    const first = await placed(card, image);
    const map = await box(card.locator('.map-zoom'));
    const view = await box(frame);
    // The view is wider than the map, and the pointer between their left edges.
    expect(map.x - view.x).toBeGreaterThan(40);
    const at = { x: view.x + 20, y: view.y + view.height / 2 };
    await page.mouse.move(at.x, at.y);
    await turn(page, -100);
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * Math.exp(0.25)))
      .toBeLessThanOrEqual(1);
    await page.mouse.dblclick(at.x, at.y);
    await expect.poll(() => placed(card, image)).toEqual(first);
  });

  test('a plain wheel over the map scrolls the page of the card view', async ({ page }) => {
    // Lower than the page, with the middle of the map still in the window.
    await page.setViewportSize({ width: 1440, height: 500 });
    const { card, image, frame } = await open(page);
    const first = await box(image);
    // Zoomed, where turning the wheel down could zoom out.
    await button(card, 'Zoom in').click();
    const zoomed = first.width * 1.5;
    await expect.poll(async () => Math.abs((await box(image)).width - zoomed)).toBeLessThanOrEqual(1);
    // The click may have scrolled the page; from the top there is room to scroll.
    await page.evaluate(() => window.scrollTo(0, 0));
    await drawn(page);
    const before = await page.evaluate(() => window.scrollY);
    const { x, y } = await middle(frame);
    await page.mouse.move(x, y);
    await turn(page, 100);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    expect(Math.abs((await box(image)).width - zoomed)).toBeLessThanOrEqual(1);
    await expect(button(card, 'Show the whole map')).not.toHaveAttribute('aria-disabled');
    expect(await wheels(page)).toEqual([{ ctrlKey: false, defaultPrevented: false }]);
  });

  test('a plain wheel zooms the map of the panel view', async ({ page }) => {
    const { image, frame } = await open(page, 'panel');
    const first = await box(image);
    const { x, y } = await middle(frame);
    await page.mouse.move(x, y);
    await turn(page, -100);
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * Math.exp(0.25)))
      .toBeLessThanOrEqual(1);
    expect(await wheels(page)).toEqual([{ ctrlKey: false, defaultPrevented: true }]);
  });

  test('a sideways wheel over the map of the panel view is not taken', async ({ page }) => {
    const { image, frame } = await open(page, 'panel');
    const first = await box(image);
    const { x, y } = await middle(frame);
    await page.mouse.move(x, y);
    await turn(page, 0, false, 100);
    await turn(page, -20, false, 100);
    expect(await box(image)).toEqual(first);
    expect(await wheels(page)).toEqual(
      Array.from({ length: 2 }, () => ({ ctrlKey: false, defaultPrevented: false })),
    );
  });

  test('drags a zoomed map, within its frame, until the button is released', async ({ page }) => {
    const { card, image, frame } = await open(page);
    await button(card, 'Zoom in').click();
    await button(card, 'Zoom in').click();
    await expect(frame).toHaveCSS('cursor', 'grab');
    const { x, y } = await middle(frame);
    const before = await box(image);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(frame).toHaveCSS('cursor', 'grabbing');
    await page.mouse.move(x + 40, y + 25, { steps: 5 });
    await expect.poll(async () => Math.abs((await box(image)).x - before.x - 40)).toBeLessThan(1);
    expect(Math.abs((await box(image)).y - before.y - 25)).toBeLessThan(1);
    // Far past the edge, and out of the map: the area with the map still fills
    // the view.
    await page.mouse.move(x + 1000, y + 1000, { steps: 5 });
    const layer = card.locator('.map-zoom');
    const view = await box(frame);
    await expect.poll(async () => Math.abs((await box(layer)).x - view.x)).toBeLessThan(1);
    expect(Math.abs((await box(layer)).y - view.y)).toBeLessThan(1);
    await page.mouse.up();
    // Released out there, the map follows no longer.
    const released = await box(image);
    await page.mouse.move(x - 100, y - 100, { steps: 5 });
    await drawn(page);
    expect(await box(image)).toEqual(released);
    // The drag is stored as the button is released.
    const dragged = await placed(card, image);
    await page.reload();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(dragged);
  });

  // The map is drawn at 0.8 of the box the view fits it in, so a map zoomed by 1.2
  // is still no larger than the view: there is nothing to move yet.
  test('does not drag a map that is still smaller than the view', async ({ page }) => {
    const { image, frame } = await open(page);
    const first = await box(image);
    const { x, y } = await middle(frame);
    await page.mouse.move(x, y);
    // A turn of 18 is a zoom by 1.2, below the 1.25 at which the map reaches the view.
    await turn(page, -18, true);
    await expect
      .poll(async () => Math.abs((await box(image)).width / first.width - Math.exp(0.18)))
      .toBeLessThan(0.01);
    await expect(frame).not.toHaveClass(/zoomed/);
    await expect(frame).toHaveCSS('cursor', 'auto');
    await expect(frame).not.toHaveAttribute('tabindex');
    const small = await box(image);
    // A drag that starts captures the pointer; the map itself would stay in the
    // middle where it cannot move, so the capture is what shows the difference.
    await page.evaluate(() => {
      const captures: number[] = [];
      Object.assign(window, { captures });
      const real = Element.prototype.setPointerCapture;
      Element.prototype.setPointerCapture = function (id: number) {
        captures.push(id);
        return real.call(this, id);
      };
    });
    const captured = () =>
      page.evaluate(() => (window as unknown as { captures: number[] }).captures.length);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 25, { steps: 5 });
    await page.mouse.up();
    await drawn(page);
    expect(await box(image)).toEqual(small);
    expect(await captured()).toBe(0);
    // A little more and it reaches the view: dragged, with a grab cursor.
    await turn(page, -18, true);
    await turn(page, -18, true);
    await expect(frame).toHaveClass(/zoomed/);
    await expect(frame).toHaveCSS('cursor', 'grab');
    await expect(frame).toHaveAttribute('tabindex', '0');
    await page.mouse.down();
    await page.mouse.move(x - 40, y - 25, { steps: 5 });
    await page.mouse.up();
    expect(await captured()).toBeGreaterThan(0);
  });

  test('a double click shows the whole map again', async ({ page }) => {
    const { card, image, frame } = await open(page);
    const first = await placed(card, image);
    await button(card, 'Zoom in').click();
    await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width);
    const { x, y } = await middle(frame);
    await page.mouse.dblclick(x, y);
    await expect.poll(() => placed(card, image)).toEqual(first);
  });
});
