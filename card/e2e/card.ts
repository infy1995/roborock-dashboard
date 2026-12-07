// What the browser tests of the card share: opening the demo page and looking at
// the card on it. Specs take `test` and `expect` from here.
import { expect, test as base, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { Scenario } from '../demo/fake-hass';

export { expect };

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
      expect(errors, 'errors on the page').toEqual([]);
    },
    { auto: true },
  ],
});

interface DemoParams {
  state: Scenario;
  lang: 'en' | 'pl';
  theme: 'light' | 'dark';
}

/** Opens the demo page, by default on a clean in progress, and returns the card. */
export async function openDemo(page: Page, params: Partial<DemoParams> = {}): Promise<Locator> {
  const wanted: DemoParams = { state: 'cleaning', lang: 'en', theme: 'light', ...params };
  await page.goto(`/?${new URLSearchParams({ ...wanted, width: '100%' })}`);
  // The page keeps its default for a value it does not take.
  for (const [name, value] of Object.entries(wanted)) {
    await expect(page.locator(`#${name}`)).toHaveValue(value);
  }
  return page.locator('roborock-dashboard-card');
}

/** Sets the width the page gives the card. */
export async function setWidth(page: Page, px: number): Promise<void> {
  await page.locator('#stage').evaluate((stage: HTMLElement, width) => {
    stage.style.width = `${width}px`;
  }, px);
}

/**
 * Waits for the map of the demo and for the card to draw again with the area it
 * shows of the picture, so that it can be measured. Returns its frame.
 */
export async function loadedMap(card: Locator): Promise<Locator> {
  await expect(card.locator('img.map')).toHaveJSProperty('naturalWidth', 520);
  const view = card.locator('.map-view');
  await expect(view).toHaveAttribute('style', /--map-w: ?408;/);
  await expect(view).toHaveAttribute('style', /--map-h: ?416;/);
  return card.locator('.map-frame');
}

/**
 * `tag.class` of every element of the card that ends right of the card itself,
 * looked for in its shadow roots and in those below them. What an ancestor cuts
 * off (`hidden` or `clip`, not what can be scrolled to) does not count: the
 * picture of the map is wider than the view that shows it.
 */
export function sticking(card: Locator): Promise<string[]> {
  return card.evaluate((host) => {
    const limit = host.getBoundingClientRect().right + 0.5;
    const found: string[] = [];
    const look = (root: ShadowRoot) => {
      for (const element of root.querySelectorAll('*')) {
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

/** Saves a picture of the card, to be looked at; nothing is compared with it. */
export async function shot(card: Locator, testInfo: TestInfo, name: string): Promise<void> {
  await card.screenshot({ path: `e2e-screenshots/${testInfo.project.name}-${name}.png` });
}
