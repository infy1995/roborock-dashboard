// The file Home Assistant is given: the built bundle, on a page of its own with
// a `hass` made here. Desktop only; see playwright.config.ts.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from './card';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const json = (relative: string) => JSON.parse(readFileSync(path(relative), 'utf8'));

const INTEGRATION = '../../custom_components/roborock_dashboard';
const BUNDLE = path(`${INTEGRATION}/frontend/roborock-dashboard-card.js`);
const CARD = 'roborock-dashboard-card';

test('the built bundle shows a card', async ({ page }) => {
  if (!existsSync(BUNDLE)) {
    throw new Error(`The card bundle is not built (npm run build): ${BUNDLE}`);
  }
  // Listening from before the page loads: the card says its version at once.
  const info: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'info') {
      info.push(message.text());
    }
  });
  await page.route('http://card.test/**', (route) =>
    new URL(route.request().url()).pathname === '/card.js'
      ? route.fulfill({ contentType: 'text/javascript', path: BUNDLE })
      : route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><script type="module" src="/card.js"></script>',
        }),
  );
  await page.goto('http://card.test/');
  await page.waitForFunction((type) => customElements.get(type), CARD);
  await page.evaluate(
    ({ type, live, history }) => {
      const card = document.createElement(type) as HTMLElement & {
        setConfig(config: object): void;
        hass: object;
      };
      card.setConfig({ type: `custom:${type}`, entity: 'vacuum.demo_robot' });
      card.hass = {
        states: {
          'vacuum.demo_robot': { entity_id: 'vacuum.demo_robot', state: 'docked', attributes: {} },
        },
        entities: {},
        config: { components: ['roborock_dashboard'] },
        language: 'en',
        formatEntityState: () => 'Docked',
        callWS: () => Promise.reject(new Error('the card asked for a record')),
        connection: {
          addEventListener: () => {},
          removeEventListener: () => {},
          subscribeMessage: (callback: (message: unknown) => void, message: { type: string }) => {
            const answer = {
              'roborock_dashboard/subscribe_live': live,
              'roborock_dashboard/subscribe_history': history,
            }[message.type];
            setTimeout(() => callback(answer));
            return Promise.resolve(() => Promise.resolve());
          },
        },
      };
      document.body.append(card);
    },
    {
      type: CARD,
      live: json('../../tests/fixtures/websocket/live_idle.json'),
      history: json('../../tests/fixtures/websocket/history.json'),
    },
  );
  const card = page.locator(CARD);
  await expect(card.getByRole('heading', { level: 2, name: 'Docked', exact: true })).toBeVisible();
  await expect(
    card.getByRole('heading', { level: 3, name: 'Last clean', exact: true }),
  ).toBeVisible();
  const listed = await page.evaluate(
    (type) =>
      (window as { customCards?: { type: string }[] }).customCards?.filter(
        (entry) => entry.type === type,
      ).length,
    CARD,
  );
  expect(listed, 'entries in the card picker').toBe(1);
  const { version } = json(`${INTEGRATION}/manifest.json`);
  // Not the whole line: Playwright leaves the `%s` of the message in its text.
  expect(info.find((line) => line.startsWith('Roborock Dashboard card '))).toContain(version);
});
