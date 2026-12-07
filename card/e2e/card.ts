// What the browser tests of the card share: opening the demo page and looking at
// the card on it. Specs take `test` and `expect` from here.
import { expect, test as base, type Locator, type Page, type TestInfo } from '@playwright/test';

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
  state: string;
  lang: 'en' | 'pl';
  theme: 'light' | 'dark';
}

/** Opens the demo page, by default on a clean in progress, and returns the card. */
export async function openDemo(page: Page, params: Partial<DemoParams> = {}): Promise<Locator> {
  const query = new URLSearchParams({
    state: 'cleaning',
    lang: 'en',
    theme: 'light',
    width: '100%',
    ...params,
  });
  await page.goto(`/?${query}`);
  return page.locator('roborock-dashboard-card');
}

/** Sets the width the page gives the card. */
export async function setWidth(page: Page, px: number): Promise<void> {
  await page.locator('#stage').evaluate((stage: HTMLElement, width) => {
    stage.style.width = `${width}px`;
  }, px);
}

/**
 * Waits for the map of the demo and for the card to draw again with the
 * proportions of the picture, so that it can be measured. Returns its frame.
 */
export async function loadedMap(card: Locator): Promise<Locator> {
  await expect(card.locator('img.map')).toHaveJSProperty('naturalWidth', 392);
  const frame = card.locator('.map-frame');
  await expect(frame).toHaveAttribute('style', /392 \/ 400/);
  return frame;
}

/** Saves a picture of the card, to be looked at; nothing is compared with it. */
export async function shot(card: Locator, testInfo: TestInfo, name: string): Promise<void> {
  await card.screenshot({ path: `e2e-screenshots/${testInfo.project.name}-${name}.png` });
}
