// The history and one clean of it, in every state a person can see them, in a
// narrow card; history-wide.spec.ts has the columns.
import type { Locator, Page } from '@playwright/test';
import { expect, expectColour, expectWarningInk, openDemo, setNarrow, shot, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the days.
const NOON = new Date('2026-06-15T12:00:00Z');

// The rows of the demo, newest first. The cleans after the three of the example
// are two days apart.
const ROW = {
  completed: 0,
  interrupted: 1,
  withoutNumbers: 2,
  zones: 3,
  noSteps: 4,
  noTimeline: 5,
  emptied: 6,
  notEmptied: 7,
};

async function openHistory(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, params);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  return card;
}

async function openClean(page: Page, row: number, params: Parameters<typeof openDemo>[1] = {}) {
  const card = await openHistory(page, params);
  await card.locator('.record').nth(row).click();
  return card;
}

test('the day sections of the list are 12px apart', async ({ page }) => {
  const card = await openHistory(page);
  const first = (await card.locator('.day').nth(0).boundingBox())!;
  const second = (await card.locator('.day').nth(1).boundingBox())!;
  expect(second.y - (first.y + first.height)).toBeCloseTo(12, 0);
});

/** The value beside a label of the facts of a clean. */
const fact = (card: Locator, label: string) =>
  card.locator('dl > div').filter({ has: card.page().getByText(label, { exact: true }) }).locator('dd');

test('the history lists the cleans under their days', async ({ page }) => {
  const card = await openHistory(page);
  const rows = card.locator('.record');
  await expect(rows).toHaveCount(20);
  await expect(card.locator('.day h3').nth(0)).toHaveText('Today');
  await expect(card.locator('.day h3').nth(1)).toHaveText('Yesterday');
  await expect(card.locator('.day h3').nth(2)).toHaveText('Saturday 13 June');
  const completed = rows.nth(ROW.completed);
  await expect(completed.locator('time')).toHaveText('08:45');
  await expect(completed.locator('.record-line')).toHaveText([
    '25 m² in 15 min',
    'Button on the robot',
  ]);
  await expect(completed.locator('.record-state svg')).toHaveAttribute('aria-label', 'Completed');
  await expect(completed).toHaveAccessibleName(
    '08:45, 25 m² in 15 min, Button on the robot, Completed',
  );
  await expect(rows.nth(ROW.withoutNumbers).locator('.record-line')).toHaveText(['– in –', '–']);
  await expect(rows.nth(ROW.emptied).locator('.record-line').first()).toHaveText('10 m² in 1 h');
  await expect(rows.nth(ROW.notEmptied).locator('.record-line').first()).toHaveText(
    '25 m² in 1 h 30 min',
  );
});

test('an interrupted clean is marked in the list', async ({ page }) => {
  const card = await openHistory(page);
  const row = card.locator('.record').nth(ROW.interrupted);
  // An icon with the name of the result, in the warning colour.
  const mark = row.locator('.record-state.interrupted');
  await expect(mark.locator('svg')).toHaveAttribute('aria-label', 'Interrupted');
  await expect(mark).toBeVisible();
  await expectWarningInk(mark);
  await expect(row).toHaveAccessibleName('09:45, 10 m² in 7 min, Unknown, Interrupted');
});

test('a completed clean shows all its facts and its steps', async ({ page }, testInfo) => {
  const card = await openClean(page, ROW.completed);
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Today, 08:45');
  await expect(card.locator('.result')).toHaveText('Completed');
  // A little room below the headline.
  await expect(card.locator('.result')).toHaveCSS('margin-top', '4px');
  await expect(card.locator('dt')).toHaveText([
    'Area',
    'Duration',
    'End',
    'Started from',
    'Type',
    'Finish reason',
    'Passes',
    'Mop washes',
    'Dust emptying',
    'Error',
  ]);
  await expect(card.locator('dd')).toHaveText([
    '25 m²',
    '15 min',
    '09:00',
    'Button on the robot',
    'Unknown (0)',
    'Unknown (1)',
    '1',
    '1',
    '1',
    'None',
  ]);
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('Timeline');
  await expect(card.locator('.past-steps .step-label')).toHaveText([
    'Start: Kitchen',
    'Unknown step (99)',
  ]);
  // All the steps of a past clean are there: nothing to unfold.
  await expect(card.locator('button.earlier')).toHaveCount(0);
  await shot(card, testInfo, 'clean');
});

test('an interrupted clean says so, and that its timeline is not read yet', async ({ page }) => {
  const card = await openClean(page, ROW.interrupted);
  await expect(card.locator('.result .interrupted')).toHaveText('Interrupted');
  await expect(card.locator('.past-steps p')).toHaveText('The timeline has not been read yet.');
  await expect(card.locator('.step')).toHaveCount(0);
});

test('a clean without numbers shows dashes and no timeline to be had', async ({ page }) => {
  const card = await openClean(page, ROW.withoutNumbers);
  await expect(fact(card, 'Area')).toHaveText('–');
  await expect(fact(card, 'Duration')).toHaveText('–');
  await expect(fact(card, 'Mop washes')).toHaveText('–');
  await expect(card.locator('.past-steps p')).toHaveText('The timeline is not available.');
});

test('a zone clean names its areas', async ({ page }) => {
  const card = await openClean(page, ROW.zones);
  await expect(card.locator('.past-steps .step-label')).toHaveText([
    'Zone cleaning started',
    'Start: Area 1',
    'Start: Area 2',
    'Cleaning finished',
  ]);
});

test('a clean for which the robot recorded no steps says so', async ({ page }) => {
  const card = await openClean(page, ROW.noSteps);
  await expect(card.locator('.past-steps p')).toHaveText(
    'The robot recorded no steps for this clean.',
  );
  await expect(card.locator('.step')).toHaveCount(0);
});

test('a robot without past timelines shows no timeline', async ({ page }) => {
  const card = await openClean(page, ROW.noTimeline);
  await expect(fact(card, 'Area')).toHaveText('25 m²');
  await expect(card.locator('.past-steps')).toHaveCount(0);
  await expect(card.getByText('Timeline')).toHaveCount(0);
});

test('a clean shows its error, and whether the dust bin was emptied', async ({ page }) => {
  const card = await openClean(page, ROW.emptied);
  await expect(fact(card, 'Duration')).toHaveText('1 h');
  await expect(fact(card, 'Error')).toHaveText('Main brush jammed');
  await expect(fact(card, 'Dust emptying')).toHaveText('Yes');
  await expect(fact(card, 'Started from')).toHaveText('App');
  await expect(fact(card, 'Type')).toHaveText('Selected rooms');
  await expect(fact(card, 'Finish reason')).toHaveText('Stopped manually');
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await card.locator('.record').nth(ROW.notEmptied).click();
  await expect(fact(card, 'Duration')).toHaveText('1 h 30 min');
  await expect(fact(card, 'Dust emptying')).toHaveText('No');
});

/** Stops the clock of the page: from then on time passes only by `runFor`. */
async function pause(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

/** The history, with the clock of the test, which stands still. */
async function openHistoryPaused(page: Page, params: Parameters<typeof openDemo>[1]) {
  await page.clock.install({ time: NOON });
  const card = await openDemo(page, params);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record')).toHaveCount(20);
  await pause(page);
  return card;
}

// The same wait twice: it is long enough for an answer, as the first test shows.
test('a clean is there a second after it was opened', async ({ page }) => {
  const card = await openHistoryPaused(page, { state: 'idle' });
  await card.locator('.record').nth(ROW.completed).click();
  await page.clock.runFor(1000);
  await expect(card.locator('dl')).toHaveCount(1);
});

test('a clean being read says that it is loading', async ({ page }) => {
  const card = await openHistoryPaused(page, { state: 'record-loading' });
  await card.locator('.record').nth(ROW.completed).click();
  await page.clock.runFor(1000);
  await expect(card.getByRole('status')).toHaveText('Loading…');
  await expect(card.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await expect(card.locator('dl')).toHaveCount(0);
});

test('a clean opened without a connection is read when it returns', async ({ page }) => {
  const card = await openHistoryPaused(page, { state: 'idle' });
  await page.getByRole('button', { name: 'Lose connection' }).click();
  await card.locator('.record').nth(ROW.completed).click();
  await page.clock.runFor(1000);
  await expect(card.getByRole('alert')).toHaveText(
    'The data could not be loaded (connection_lost). The card waits for Home Assistant and ' +
      'asks again by itself.',
  );
  await expect(card.locator('dl')).toHaveCount(0);
  // The demo brings the connection back after 5 s.
  await page.clock.runFor(5000);
  await expect(fact(card, 'Area')).toHaveText('25 m²');
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a clean that is not found says so and leads back', async ({ page }) => {
  const card = await openClean(page, ROW.interrupted, { state: 'record-gone' });
  await expect(card.getByRole('alert')).toHaveText(
    'This clean was not found. The vacuum may no longer have it.',
  );
  await expect(card.locator('dl')).toHaveCount(0);
  await card.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(card.locator('.record').nth(ROW.interrupted)).toBeFocused();
});

test('a timeline that arrives while the clean is open replaces the note', async ({ page }) => {
  const card = await openClean(page, ROW.completed, { state: 'late-timeline' });
  await expect(card.locator('.past-steps p')).toHaveText('The timeline has not been read yet.');
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.past-steps .step-label').first()).toHaveText('Start: Kitchen');
  await expect(card.getByText('The timeline has not been read yet.')).toHaveCount(0);
});

test('"Show older" gives the focus to the first clean it added', async ({ page }) => {
  const card = await openHistory(page);
  await card.getByRole('button', { name: 'Show older', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(card.locator('.record')).toHaveCount(24);
  await expect(card.locator('.record').nth(20)).toBeFocused();
});

test('older cleans that fail to load can be asked for again', async ({ page }) => {
  const card = await openHistory(page, { state: 'older-fails' });
  await card.getByRole('button', { name: 'Show older', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(card.getByRole('alert')).toHaveText(
    'Older cleans could not be loaded. This list may be out of date.',
  );
  await expect(card.locator('.record')).toHaveCount(20);
  // The same button, so the focus stays on it.
  const again = card.getByRole('button', { name: 'Try again', exact: true });
  await expect(again).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.locator('.record')).toHaveCount(24);
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(again).toHaveCount(0);
  await expect(card.locator('.record').nth(20)).toBeFocused();
});

test('the history says that it is loading, on both tabs', async ({ page }) => {
  const card = await openDemo(page, { state: 'history-loading' });
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(card.getByRole('status')).toHaveText('Loading…');
  const history = card.getByRole('button', { name: 'History', exact: true });
  await history.click();
  await expect(history).toHaveAttribute('aria-current', 'page');
  await expect(card.getByRole('status')).toHaveText('Loading…');
  await expect(card.locator('.record')).toHaveCount(0);
});

test('a history that is not available says so, on both tabs', async ({ page }) => {
  const card = await openDemo(page, { state: 'history-unavailable' });
  const message = 'The data is not available right now. Try again later.';
  await expect(card.locator('.state-pill')).toHaveText('Docked');
  await expect(card.getByRole('alert')).toHaveText(message);
  const history = card.getByRole('button', { name: 'History', exact: true });
  await history.click();
  await expect(history).toHaveAttribute('aria-current', 'page');
  await expect(card.getByRole('alert')).toHaveText(message);
});

test('a first fill with nothing yet says that cleans are loading', async ({ page }) => {
  const card = await openDemo(page, { state: 'filling-empty' });
  await expect(card.getByRole('status')).toHaveText('Loading older cleans');
  const history = card.getByRole('button', { name: 'History', exact: true });
  await history.click();
  await expect(history).toHaveAttribute('aria-current', 'page');
  await expect(card.getByRole('status')).toHaveText('Loading older cleans');
  await expect(card.getByText('No cleans yet')).toHaveCount(0);
});

test('an empty history says so in the list', async ({ page }) => {
  const card = await openHistory(page, { state: 'empty-history' });
  const history = card.getByRole('button', { name: 'History', exact: true });
  await expect(history).toHaveAttribute('aria-current', 'page');
  await expect(card.getByRole('status')).toHaveText(
    'No cleans yet. They appear here after the vacuum finishes one.',
  );
  await expect(card.locator('.record')).toHaveCount(0);
});

test('a clean of which nothing is known shows dashes', async ({ page }) => {
  const card = await openHistory(page, { state: 'sparse' });
  await expect(card.locator('.day h3')).toHaveText('–');
  await expect(card.locator('.record time')).toHaveText('–');
  await card.locator('.record').click();
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('–');
  await expect(card.locator('dd')).toHaveText(Array(10).fill('–'));
});

test('the history and a clean in Polish and the dark theme', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, { lang: 'pl', theme: 'dark' });
  const primary = 'rgb(225, 225, 225)';
  const muted = [183, 183, 183] as const;
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'Historia', exact: true }).click();
  await expect(card.locator('.day h3').nth(0)).toHaveText('Dzisiaj');
  await expect(card.locator('.day h3').nth(1)).toHaveText('Wczoraj');
  await expect(card.locator('.day h3').nth(2)).toHaveText('Sobota, 13 czerwca');
  const row = card.locator('.record').first();
  await expect(row.locator('.record-line')).toHaveText(['25 m² w 15 min', 'Przycisk na robocie']);
  await expect(card.locator('.record-state.interrupted svg').first()).toHaveAttribute('aria-label', 'Przerwane');
  await expect(card.getByRole('button', { name: 'Pokaż starsze', exact: true })).toBeVisible();
  // A section's title is in the primary text colour; the secondary text on a section is
  // 60% of it mixed towards the primary one (183 of 155 and 225), as it must hold 4.5:1.
  await expect(card.locator('.day h3').first()).toHaveCSS('color', primary);
  await expect(row).toHaveCSS('color', primary);
  await expectColour(row.locator('time'), muted, 'time');
  await shot(card, testInfo, 'history-pl-dark');
  await row.click();
  await expect(card.getByRole('button', { name: 'Wstecz', exact: true })).toBeVisible();
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Dzisiaj, 08:45');
  await expect(card.locator('.result')).toHaveText('Ukończone');
  await expect(card.locator('dt')).toHaveText([
    'Powierzchnia',
    'Czas',
    'Koniec',
    'Uruchomione z',
    'Rodzaj',
    'Powód zakończenia',
    'Przejścia',
    'Mycia mopa',
    'Opróżnianie kurzu',
    'Błąd',
  ]);
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('Przebieg');
  await expectColour(card.locator('dt').first(), muted, 'label');
  await expect(card.locator('dd').first()).toHaveCSS('color', primary);
  await shot(card, testInfo, 'clean-pl-dark');
});
