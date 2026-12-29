// What the browser tests of the card share: opening the demo page and looking at
// the card on it. Specs take `test` and `expect` from here.
import { expect, test as base, type CDPSession, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { Scenario } from '../demo/fake-hass';
import type { WetDryScenario } from '../demo/wet-dry';

export { expect };

// Only a notice: the browser does the rest of a change of size in the next frame.
// WebKit reports it as an error of the page, Chromium does not.
const RESIZE_NOTICE = 'ResizeObserver loop completed with undelivered notifications.';

/** Playwright's `test`, which also fails for any error the page reports. */
export const test = base.extend<{ noPageErrors: void }>({
  noPageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          errors.push(message.text());
        }
      });
      await use();
      expect(
        errors.filter((error) => !error.endsWith(RESIZE_NOTICE)),
        'errors on the page',
      ).toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Chromium's own protocol, for touches that move and for two fingers, which
 * Playwright cannot make. Another browser has none, so the test is skipped there.
 */
export async function touchSession(page: Page): Promise<CDPSession> {
  test.skip(page.context().browser()!.browserType().name() !== 'chromium', 'made touches need Chromium');
  return page.context().newCDPSession(page);
}

interface DemoParams {
  /** Of the robot, or of a wet-dry vacuum with its own card. */
  state: Scenario | WetDryScenario;
  lang: 'en' | 'pl';
  theme: 'light' | 'dark';
  /** `panel`: the card as the panel view of Home Assistant gives it. */
  view: 'card' | 'panel';
}

/**
 * Waits until the card stands still: the demo has given all its answers, the pictures are
 * there or have failed, and five drawn frames in a row have the same elements and every
 * button in the same place. The live data, the history and the map picture each move the
 * card, and a click in that moment is pressed on one element and released on another, so
 * it is lost. Counted in frames, not in time: a busy browser draws few. Not while the
 * page's clock is paused, as it then draws none; and lazy pictures are not waited for.
 */
export async function ready(card: Locator): Promise<void> {
  await card.evaluate(async (element) => {
    const root = element.shadowRoot!;
    const { answersComing } = window as unknown as { answersComing: () => number };
    const look = () => {
      // A lazy picture out of view loads only when it comes into view.
      const loading = [...root.querySelectorAll('img')].filter((img) => !img.complete && img.loading !== 'lazy').length;
      const places = [...root.querySelectorAll('button')].map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height].map(Math.round).join(' ');
      });
      return { waits: `${answersComing()} answers, ${loading} pictures`, seen: `${root.querySelectorAll('*').length}: ${places.join(', ')}` };
    };
    const until = performance.now() + 10_000;
    let before = '';
    for (let same = 0; same < 5; ) {
      await new Promise(requestAnimationFrame);
      const { waits, seen } = look();
      same = waits === '0 answers, 0 pictures' && seen === before ? same + 1 : 0;
      before = seen;
      if (performance.now() > until) {
        throw new Error(`the card still loads or moves: waits for ${waits}`);
      }
    }
  });
}

/**
 * Opens the demo page, by default on a clean in progress, and returns the card once it
 * stands still. `wait: false` is for a test of what the card shows until then.
 */
export async function openDemo(
  page: Page,
  params: Partial<DemoParams> = {},
  { wait = true }: { wait?: boolean } = {},
): Promise<Locator> {
  const wanted: DemoParams = {
    state: 'cleaning',
    lang: 'en',
    theme: 'light',
    view: 'card',
    ...params,
  };
  await page.goto(`/?${new URLSearchParams({ ...wanted, width: '100%' })}`);
  // The page keeps its default for a value it does not take.
  for (const [name, value] of Object.entries(wanted)) {
    await expect(page.locator(`#${name}`)).toHaveValue(value);
  }
  const card = page.locator(wanted.state.startsWith('wet-dry-') ? 'roborock-dashboard-wet-dry-card' : 'roborock-dashboard-card');
  if (wait) {
    await ready(card);
  }
  return card;
}

/**
 * The names of the tabs of a card opened on "Now", once its live data is there:
 * that tells whether the Photos tab is, which a name taken before would miss.
 */
export async function tabNames(card: Locator): Promise<string[]> {
  await expect(card.locator('.zones')).toBeVisible();
  return card.locator('nav button').allTextContents();
}

/**
 * Says that the text colour of an element is the warning colour as the card
 * uses it for text and icons, in the demo's theme: on a light card 55% of it
 * mixed with the text colour (#ffa600 and #141414), on a dark card the theme's
 * own #ffa600. Compared in sRGB, 0 to 1, whatever the form the browser reports.
 */
export async function expectWarningInk(
  element: Locator,
  theme: 'light' | 'dark' = 'light',
): Promise<void> {
  const seen = await element.evaluate((node) => {
    const [first, ...rest] = getComputedStyle(node).color.match(/[\d.]+/g)!.map(Number);
    const scale = getComputedStyle(node).color.startsWith('rgb') ? 255 : 1;
    return [first, ...rest.slice(0, 2)].map((value) => value / scale);
  });
  const wanted =
    theme === 'light'
      ? [0.55 * 1 + 0.45 * (20 / 255), 0.55 * (166 / 255) + 0.45 * (20 / 255), 0.45 * (20 / 255)]
      : [1, 166 / 255, 0];
  seen.forEach((value, index) =>
    expect(Math.abs(value - wanted[index]), `${theme} warning ink: ${seen.join(' ')}`).toBeLessThan(
      0.01,
    ),
  );
}

/**
 * Says that the text colour of an element is the given sRGB colour (0 to 255 per
 * channel), whatever the form the browser reports it in (`rgb()`, or `color()`
 * for a mixed one), to within a hundredth.
 */
export async function expectColour(
  element: Locator,
  wanted: readonly [number, number, number],
  what = 'colour',
): Promise<void> {
  const seen = await element.evaluate((node) => {
    const [first, ...rest] = getComputedStyle(node).color.match(/[\d.]+/g)!.map(Number);
    const scale = getComputedStyle(node).color.startsWith('rgb') ? 255 : 1;
    return [first, ...rest.slice(0, 2)].map((value) => value / scale);
  });
  seen.forEach((value, index) =>
    expect(Math.abs(value - wanted[index] / 255), `${what}: ${seen.join(' ')}`).toBeLessThan(0.01),
  );
}

/** Sets the width the page gives the card. */
export async function setWidth(page: Page, px: number): Promise<void> {
  await page.locator('#stage').evaluate((stage: HTMLElement, width) => {
    stage.style.width = `${width}px`;
  }, px);
}

/**
 * Lets two frames pass, so that the card has drawn what it was told: what is to
 * stay would else be looked at before it could change.
 */
export async function drawn(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

/**
 * Waits until a scroll position is not moving right now (two reads two frames
 * apart are equal) and returns it. A move that starts later is not seen.
 */
export async function settled(page: Page, read: () => Promise<number>): Promise<number> {
  let value = 0;
  await expect(async () => {
    value = await read();
    await drawn(page);
    expect(await read(), 'the scroll position still moves').toBe(value);
  }).toPass({ timeout: 5000 });
  return value;
}

/** Sets the width and waits until the card has seen it and has drawn. */
export async function resize(page: Page, px: number): Promise<void> {
  await setWidth(page, px);
  await drawn(page);
}

/**
 * Makes the card narrow, for the tests of the flow in one column, and waits until
 * the card has seen it: a history opened before would read a clean by itself.
 */
export async function setNarrow(page: Page, card: Locator): Promise<void> {
  await setWidth(page, 500);
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
}

/**
 * Opens a tab and waits until it stands still. Clicked until it is open, as new data
 * may move the tabs also later.
 */
export async function openTab(card: Locator, name: string): Promise<void> {
  const tab = card.getByRole('navigation').getByRole('button', { name, exact: true });
  await expect(async () => {
    await tab.click({ timeout: 1000 });
    await expect(tab).toHaveAttribute('aria-current', 'page', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await ready(card);
}

/** Opens the parts by the row Maintenance of "Now". */
export async function openParts(card: Locator): Promise<void> {
  await card.locator('.maintenance').click();
  await expect(card.locator('.parts .part').first()).toBeVisible();
  await ready(card);
}

/**
 * The zones of the open tab as the boards place them: `side`, List at the
 * left (280 to 340 px), Stage right of it and Details under Stage; `full`,
 * three columns of 340 px, the rest and 340 px, 20 px apart. In History's three
 * columns (the board history-wide) Details has no box: its timeline is the third
 * column, and its heading and facts stand under the map in the middle one.
 * Tried until it holds, as the card learns its width only after it was drawn.
 */
export async function expectColumns(card: Locator, zones: 'side' | 'full'): Promise<void> {
  await expect(async () => {
    const box = async (selector: string) => (await card.locator(`.zones > ${selector}`).boundingBox())!;
    const list = await box('.zone-list');
    const stage = await box('.zone-stage');
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    if (zones === 'full') {
      const own = await card.locator('.zones > .zone-details').boundingBox();
      const details = own ?? (await box('.zone-details > .past-steps'));
      near(list.width, 340);
      near(details.width, 340);
      near(stage.x, list.x + list.width + 20);
      near(details.x, stage.x + stage.width + 20);
      near(stage.y, list.y);
      near(details.y, list.y);
      if (own === null) {
        let above = stage;
        for (const part of ['.clean-head', '.clean-facts']) {
          const under = await box(`.zone-details > ${part}`);
          near(under.x, stage.x);
          near(under.width, stage.width);
          near(under.y, above.y + above.height + 12);
          above = under;
        }
      }
    } else {
      const details = await box('.zone-details');
      expect(list.width).toBeGreaterThanOrEqual(280);
      expect(list.width).toBeLessThanOrEqual(340);
      expect(stage.x).toBeGreaterThan(list.x + list.width);
      near(stage.y, list.y);
      near(details.x, stage.x);
      near(details.width, stage.width);
      expect(details.y).toBeGreaterThan(stage.y + stage.height);
    }
  }).toPass({ timeout: 5000 });
}

/**
 * The instant of the recordings the demo serves (card/demo/scenarios/). A page
 * whose clock is fixed here shows their times as they were recorded.
 */
export const RECORDED_AT = new Date('2026-12-07T19:30:00Z');

/**
 * The area the card shows of the demo's maps, in pixels of core's picture (four for a cell of
 * the map that the card draws): the recordings have no margins to leave out, and of the drawn one of the made states it is
 * the part that is not margin.
 */
export const CORE_MAP = { width: 736, height: 496 };
export const DRAWN_MAP = { width: 408, height: 416 };
/** The pictures themselves, where the card has no drawing: that of the made states is 520 wide. */
const PICTURES = new Map([
  [736, CORE_MAP],
  [520, DRAWN_MAP],
]);

/**
 * What is drawn as the map (the drawing, or core's picture where there is none), in a card or in a part of it. Not every
 * `.map`: the ring of a chosen room has that class too.
 */
export const mapOf = (scope: Page | Locator): Locator => scope.locator('.map-clip > .map');

/**
 * Waits for a map of the demo and for the card to draw again with the area it
 * shows of the picture, so that it can be measured. Returns its frame.
 */
export async function loadedMap(card: Locator): Promise<Locator> {
  const map = mapOf(card);
  /** The width of a loaded picture, 0 of one that did not load yet, and null of the drawing. */
  const width = () => map.evaluate((shown) => (shown instanceof HTMLImageElement ? shown.naturalWidth : null));
  await expect.poll(width).not.toBe(0);
  const picture = await width();
  const shown = picture === null ? CORE_MAP : PICTURES.get(picture)!;
  const view = card.locator('.map-view');
  await expect(view).toHaveAttribute('style', new RegExp(`--map-w: ?${shown.width};`));
  await expect(view).toHaveAttribute('style', new RegExp(`--map-h: ?${shown.height};`));
  // Not only the proportions, which the browser remembers of a map before its picture loaded.
  await expect(view).toHaveAttribute('style', /--img-width: /);
  return card.locator('.map-frame');
}

/**
 * Chooses what to clean, once the card can: a click before the rooms of the map came is
 * tried again by Playwright, which then scrolls the page, and a map out of view is not drawn.
 */
export async function chooseArea(card: Locator, name: 'Rooms' | 'Zones'): Promise<void> {
  const area = card.getByRole('radio', { name });
  await expect(area).toBeEnabled();
  await area.click();
}

/** Before the card is opened: makes each step of its timeline higher, as a clean of the demo is short and is to scroll here. */
export async function highSteps(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
      const root = attach.call(this, init);
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('.steps-list .step { min-height: 76px; }');
      root.adoptedStyleSheets = [sheet];
      return root;
    };
  });
}

/**
 * Makes the photo of a tile a favorite, as a user would: the recordings have
 * none. From the keyboard, as a click right after the viewer opened is ignored.
 */
export async function addFavorite(
  card: Locator,
  index: number,
  [add, added] = ['Add to favorites', 'Remove from favorites'],
): Promise<void> {
  await card.locator('.photo-tile').nth(index).click();
  await card.getByRole('button', { name: add, exact: true }).press('Enter');
  await expect(card.getByRole('button', { name: added, exact: true })).toBeVisible();
  const dialog = card.locator('dialog.media-viewer');
  if (await dialog.isVisible()) {
    await card.page().keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
}

/**
 * `tag.class` of every element of the card that ends right of the card itself,
 * looked for in its shadow roots and in those below them. What an ancestor cuts
 * off (`hidden` or `clip`, not what can be scrolled to) does not count: the
 * picture of the map is wider than the view that shows it. The photo viewer, a
 * modal dialog over the window, is not in the card and does not count.
 */
export function sticking(card: Locator): Promise<string[]> {
  return card.evaluate((host) => {
    const limit = host.getBoundingClientRect().right + 0.5;
    const found: string[] = [];
    const look = (root: ShadowRoot) => {
      for (const element of root.querySelectorAll('*')) {
        // The photo viewer over the card stands over the window, not in the card.
        if (element.closest('dialog:modal')) {
          continue;
        }
        const { width, right } = element.getBoundingClientRect();
        let shown = right;
        for (let up = element.parentElement; up; up = up.parentElement) {
          if (['hidden', 'clip'].includes(getComputedStyle(up).overflowX)) {
            shown = Math.min(shown, up.getBoundingClientRect().right);
          }
        }
        if (width > 0 && shown > limit) {
          found.push([element.tagName.toLowerCase(), ...element.classList].join('.'));
        }
        if (element.shadowRoot) {
          look(element.shadowRoot);
        }
      }
    };
    look(host.shadowRoot!);
    return found;
  });
}

/**
 * Goes with Tab through `content` into the buttons that stay at the bottom of the view
 * (`bar`) and back with Shift+Tab, and returns what had the focus under them, in part or
 * whole. The first thing of `content` starts it.
 */
export async function focusUnder(card: Locator, content: Locator, bar: Locator): Promise<string[]> {
  const { keyboard } = card.page();
  const under: string[] = [];
  /** Where the focus is, noted where the bar covers it. */
  const step = async (way: string) => {
    const part = await bar.evaluate((foot) => {
      const at = (foot.getRootNode() as ShadowRoot).activeElement!;
      const { bottom } = at.getBoundingClientRect();
      const covered = bottom - foot.getBoundingClientRect().top;
      return { inBar: foot.contains(at), covered, name: at.getAttribute('aria-label') ?? at.textContent! };
    });
    if (!part.inBar && part.covered > 0.5) {
      under.push(`${way} ${part.name}: ${Math.round(part.covered)}px`);
    }
    return part.inBar;
  };
  await content.locator('button, input').first().focus();
  let steps = 0;
  while (!(await step('Tab'))) {
    await keyboard.press('Tab');
    steps += 1;
    expect(steps).toBeLessThan(60);
  }
  // Else nothing was gone through.
  expect(steps).toBeGreaterThan(5);
  for (; steps > 0; steps -= 1) {
    await keyboard.press('Shift+Tab');
    await step('Shift+Tab');
  }
  return under;
}

/** Saves a picture of the card, to be looked at; nothing is compared with it. */
export async function shot(card: Locator, testInfo: TestInfo, name: string): Promise<void> {
  await card.screenshot({ path: `e2e-screenshots/${testInfo.project.name}-${name}.png` });
}

/**
 * Makes the stylesheet of the card what a browser without container units uses:
 * without what it does not know (container units, containers, so that no
 * container query holds, and `clip`) and with the rules it has for itself.
 */
export async function withoutContainerUnits(card: Locator) {
  const left = await card.evaluate((host) => {
    const style = [...host.shadowRoot!.querySelectorAll('style')].find((found) =>
      found.textContent!.includes('@supports not (width: 1cqw)'),
    )!;
    // The text itself, which the card would not write again.
    const text = style.firstChild as Text;
    text.data = text.data
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace('@supports not (width: 1cqw)', '@supports (width: 1cqw)')
      .replace(/[^;{}]*(\dcq(w|h|i|b|min|max)\b|container-type|\bcontainer:|overflow: clip)[^;{}]*;/g, '');
    // Nothing of that is left but the condition of the rules for such a browser.
    const rest = text.data.replace('@supports (width: 1cqw)', '');
    return /\dcq|container-type|\bcontainer:|clip;|@supports/.exec(rest)?.[0] ?? null;
  });
  expect(left).toBeNull();
  await drawn(card.page());
}

/**
 * Keeps every line of the demo's log, which shows only the latest (a read of the
 * cleaning settings may answer after the record), and returns them. The demo
 * writes a line where it answers a call of the card. Called before the page opens.
 */
export async function keepLog(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const lines: string[] = [];
    (window as { logLines?: string[] }).logLines = lines;
    document.addEventListener('DOMContentLoaded', () => {
      const log = document.getElementById('log')!;
      // What it already shows, then each change (also the same line again).
      lines.push(log.textContent ?? '');
      new MutationObserver(() => lines.push(log.textContent ?? '')).observe(log, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
  });
  return () => page.evaluate(() => (window as { logLines?: string[] }).logLines ?? []);
}

/**
 * Waits until what just took the place of Clean, or Clean in its place, or came where the page was
 * just tapped, takes a tap: it drops one right after it came (`useSwapGuard` of src/ui/press.ts,
 * src/ui/taps.ts), which nothing on the page shows.
 */
export const swapped = (page: Page): Promise<void> => page.waitForTimeout(600);
