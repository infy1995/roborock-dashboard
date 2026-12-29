// The file Home Assistant is given: the built bundle, on a page of its own with
// a `hass` made here. Desktop only; see playwright.config.ts.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConsoleMessage } from '@playwright/test';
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
  const info: ConsoleMessage[] = [];
  page.on('console', (message) => {
    if (message.type() === 'info') {
      info.push(message);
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
      const asked = window as { requests?: object[] };
      asked.requests = [];
      card.hass = {
        states: {
          'vacuum.demo_robot': { entity_id: 'vacuum.demo_robot', state: 'docked', attributes: {} },
        },
        entities: {},
        config: { components: ['roborock_dashboard'] },
        language: 'en',
        formatEntityState: () => 'Docked',
        // Commands asked for this way: the last clean on "Now", and the read of
        // the cleaning settings, which "Now" shows.
        callWS: (message: object) => {
          asked.requests!.push(message);
          return new Promise(() => {});
        },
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
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(
    card.getByRole('heading', { level: 3, name: 'Last clean', exact: true }),
  ).toBeVisible();
  // What Home Assistant's card picker and card editor are given to show.
  const listed = await page.evaluate(
    (type) =>
      (window as { customCards?: { type: string }[] }).customCards?.filter(
        (entry) => entry.type === type,
      ),
    CARD,
  );
  expect(listed, 'entries in the card picker').toEqual([
    { type: CARD, name: 'Roborock Dashboard', description: 'Dashboard for Roborock robot vacuums and wet-dry vacuums.' },
  ]);
  const labels = await page.evaluate((type) => {
    const element = customElements.get(type) as unknown as {
      getConfigForm(): { computeLabel(): string };
    };
    return ['en', 'pl'].map((language) => {
      document.documentElement.lang = language;
      return element.getConfigForm().computeLabel();
    });
  }, CARD);
  expect(labels, 'label of the editor field').toEqual(['Vacuum', 'Odkurzacz']);
  const { version } = json(`${INTEGRATION}/manifest.json`);
  // The argument, not the text: Playwright leaves the `%s` of the message in it.
  const said = info.find((message) => message.text().startsWith('Roborock Dashboard card '));
  expect(await said?.args()[1]?.jsonValue(), 'the version in the console').toBe(version);
  // The last clean was not opened: the robot must not be asked for it. A smoke
  // check: by the time it is checked, nothing but that record, the read of the
  // cleaning settings and the drawing of the map (which asks the robot for nothing) has
  // been asked, no control among them.
  expect(
    await page.evaluate(() =>
      (window as { requests?: { type: string }[] }).requests!.filter(
        (request) => !['roborock_dashboard/read_cleaning', 'roborock_dashboard/map_drawing'].includes(request.type),
      ),
    ),
    'commands asked for',
  ).toEqual([
    {
      type: 'roborock_dashboard/record',
      entity_id: 'vacuum.demo_robot',
      record_id: json('../../tests/fixtures/websocket/history.json').records[0].record_id,
      fetch: false,
    },
  ]);
});
