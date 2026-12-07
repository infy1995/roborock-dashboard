// Zooming the map with its buttons, the arrow keys and the mouse: only the loaded
// picture is transformed, within the frame the card gave the map.
import type { Locator, Page } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import { drawn, expect, loadedMap, openDemo, setWidth, shot, sticking, test } from './card';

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
      const requests: string[] = [];
      page.on('request', (request) => requests.push(request.url()));
      await button(card, 'Zoom in').click();
      await button(card, 'Zoom in').click();
      await expect
        .poll(async () => Math.abs((await box(image)).width - first.width * 2.25))
        .toBeLessThanOrEqual(1);
      expect(await placed(card, frame)).toEqual(kept);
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
    });

    test('moves with the arrow keys', async ({ page }) => {
      const card = await openDemo(page, { view });
      await loadedMap(card);
      const image = card.locator('img.map');
      const frame = card.locator('.map-view');
      const first = await box(image);
      await button(card, 'Zoom in').focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width);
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
// buttons are side by side.
test('all buttons stay usable on a very narrow map', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 520 });
  const card = await openDemo(page, { view: 'panel' });
  await loadedMap(card);
  await card.evaluate((element: RoborockDashboardCard) => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="1000">' +
      '<rect width="200" height="1000" fill="teal"/></svg>';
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
  });
  const frame = card.locator('.map-view');
  await expect(frame).toHaveAttribute('style', /--map-w: ?200;/);
  // Narrow enough to matter: three buttons in a row take 112 px with their margin.
  await expect.poll(async () => (await box(frame)).width).toBeLessThan(112);
  const view = await box(frame);
  for (const name of ['Zoom in', 'Zoom out', 'Show the whole map'] as const) {
    const found = await box(button(card, name));
    expect(found.width).toBe(32);
    expect(found.x).toBeGreaterThanOrEqual(view.x);
    expect(found.y).toBeGreaterThanOrEqual(view.y);
    expect(found.x + found.width).toBeLessThanOrEqual(view.x + view.width);
    expect(found.y + found.height).toBeLessThanOrEqual(view.y + view.height);
  }
  const image = card.locator('img.map');
  const first = await box(image);
  await button(card, 'Zoom in').click();
  await expect.poll(async () => (await box(image)).width).toBeGreaterThan(first.width);
  await button(card, 'Zoom out').click();
  await expect.poll(async () => (await box(image)).width).toBe(first.width);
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
    await card.locator('.map-view').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await drawn(page);
    const zoomed = await placed(card, image);
    expect(zoomed.width).toBeGreaterThan(first.width * 2);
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
    const { image, zoomed } = await zoomAndMove(page, card);
    await tab(card, 'History').click();
    await expect(image).toHaveCount(0);
    await tab(card, 'Now').click();
    await loadedMap(card);
    await expect.poll(() => placed(card, image)).toEqual(zoomed);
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
    const { image, frame } = await open(page);
    const first = await box(image);
    const view = await box(frame);
    // A quarter in from the top left, so that "around the pointer" shows.
    const at = { x: view.x + view.width / 4, y: view.y + view.height / 4 };
    /** The point of the picture under the pointer, in fractions of it. */
    const under = async () => {
      const { x, y, width, height } = await box(image);
      return { x: (at.x - x) / width, y: (at.y - y) / height };
    };
    const point = await under();
    await page.mouse.move(at.x, at.y);
    // Downwards on the whole map: nothing to zoom, and not for the browser.
    await turn(page, 100, true);
    expect(await box(image)).toEqual(first);
    await turn(page, -100, true);
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * Math.exp(0.25)))
      .toBeLessThanOrEqual(1);
    expect((await under()).x).toBeCloseTo(point.x, 2);
    expect((await under()).y).toBeCloseTo(point.y, 2);
    // To the most, 5 times, and once more.
    for (let count = 0; count < 7; count += 1) {
      await turn(page, -100, true);
    }
    await expect
      .poll(async () => Math.abs((await box(image)).width - first.width * 5))
      .toBeLessThanOrEqual(1);
    expect(await wheels(page)).toEqual(
      Array.from({ length: 9 }, () => ({ ctrlKey: true, defaultPrevented: true })),
    );
  });

  test('a plain wheel over the map scrolls the page of the card view', async ({ page }) => {
    // Lower than the page, with the middle of the map still in the window.
    await page.setViewportSize({ width: 1440, height: 500 });
    const { image, frame } = await open(page);
    const first = await box(image);
    const { x, y } = await middle(frame);
    await page.mouse.move(x, y);
    await turn(page, 100);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    expect((await box(image)).width).toBe(first.width);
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
