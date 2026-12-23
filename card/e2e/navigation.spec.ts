// Using the card: the focus when a clean opens and closes in place of the list,
// the map after another tab, the colours of the theme and the bar of the tabs.
import type { Locator } from '@playwright/test';
import { expect, loadedMap, openDemo, resize, setNarrow, setWidth, tabNames, test } from './card';

test('a clean opens with the map of that clean and gives the focus back', async ({ page }) => {
  const card = await openDemo(page);
  await setNarrow(page, card);
  await card.getByRole('button', { name: 'History', exact: true }).click();
  // Not the first row, so that giving just any row the focus back is not enough.
  const row = card.locator('.record').nth(3);
  const id = await row.getAttribute('data-record');
  await row.click();
  await expect(card.getByRole('button', { name: 'Back to History', exact: true })).toBeFocused();
  await expect(card.locator('.clean-facts .stat-label', { hasText: 'Time' })).toBeVisible();
  await expect(card.locator('.past-map .map-frame')).toHaveCount(1);
  await card.getByRole('button', { name: 'Back to History', exact: true }).click();
  await expect(card.locator(`.record[data-record="${id}"]`)).toBeFocused();
});

test('the map is back after a look at the history', async ({ page }) => {
  const card = await openDemo(page);
  const frame = await loadedMap(card);
  const before = (await frame.boundingBox())!.height;
  await card.getByRole('button', { name: 'History', exact: true }).click();
  await expect(card.locator('.record').first()).toBeVisible();
  await card.getByRole('button', { name: 'Now', exact: true }).click();
  await loadedMap(card);
  expect((await frame.boundingBox())!.height).toBeCloseTo(before, 0);
});

test('follows the light and the dark theme', async ({ page }) => {
  const light = await openDemo(page);
  await expect(light.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(20, 20, 20)');
  const dark = await openDemo(page, { theme: 'dark' });
  await expect(dark.locator('.this-clean-headline')).toHaveCSS('color', 'rgb(225, 225, 225)');
  await expect(dark.locator('.battery')).toHaveCSS('color', 'rgb(155, 155, 155)');
});

/** The tabs as laid out: each button, its icon and its label. */
const tabBoxes = (card: Locator) =>
  card.locator('nav button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = (element: Element) => {
        const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
      };
      const label = button.querySelector('.tab-label')!;
      return {
        name: label.textContent,
        cut: label.scrollWidth > label.clientWidth + 1 || button.scrollWidth > button.clientWidth,
        button: box(button),
        icon: box(button.querySelector('svg')!),
        label: box(label),
      };
    }),
  );

/** Copies the last tab under a name, for a bar with more tabs than the demo's vacuum has. */
const addTab = (card: Locator, name: string) =>
  card.locator('nav').evaluate((nav, text) => {
    const tab = nav.lastElementChild!.cloneNode(true) as HTMLElement;
    tab.querySelector('.tab-label')!.textContent = text;
    nav.append(tab);
  }, name);

// The Polish names, the longest; the fifth is of a later stage (the board `tabs-phone`).
test('a phone has the icon of a tab above its name, also with five tabs', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'photos', lang: 'pl' });
  const names = await tabNames(card);
  if (!names.includes('Ustawienia')) {
    await addTab(card, 'Ustawienia');
  }
  for (const count of [4, 5]) {
    if (count === 5) {
      await addTab(card, 'Statystyka');
    }
    for (const width of [320, 390]) {
      await resize(page, width);
      const what = `${count} tabs at ${width} px`;
      const tabs = await tabBoxes(card);
      const nav = (await card.locator('nav').boundingBox())!;
      expect(tabs, what).toHaveLength(count);
      for (const [index, tab] of tabs.entries()) {
        expect(tab.button.height, `${what}: ${tab.name}`).toBe(52);
        expect(tab.icon.width, `${what}: ${tab.name}`).toBe(20);
        expect(tab.icon.bottom, `${what}: ${tab.name}`).toBeLessThanOrEqual(tab.label.top);
        expect(tab.cut, `${what}: ${tab.name} is cut`).toBe(false);
        // One line of its 16px.
        expect(tab.label.height, `${what}: ${tab.name}`).toBe(16);
        if (index > 0) {
          expect(tab.label.left, `${what}: ${tab.name}`).toBeGreaterThan(tabs[index - 1].label.right);
        }
      }
      expect(tabs.at(-1)!.button.right, what).toBeLessThanOrEqual(nav.x + nav.width + 0.5);
      if (count === 4) {
        for (const tab of tabs) {
          expect(Math.abs(tab.button.width - nav.width / 4), `${what}: ${tab.name}`).toBeLessThanOrEqual(1);
        }
      }
    }
  }
});

test('from the medium width a tab is one line of 44px', { tag: '@desktop' }, async ({ page }) => {
  const card = await openDemo(page, { state: 'photos', lang: 'pl' });
  await tabNames(card);
  await setWidth(page, 768);
  await expect(card.locator('.shell')).toHaveClass(/medium/);
  for (const tab of await tabBoxes(card)) {
    expect(tab.button.height, tab.name!).toBe(44);
    expect(tab.icon.right, tab.name!).toBeLessThanOrEqual(tab.label.left);
  }
});
