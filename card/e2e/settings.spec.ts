// The Settings tab: which sections share a column at each form.
import type { Locator } from '@playwright/test';
import { expect, openDemo, test } from './card';

/** The titles of the sections, by the left edge they begin at, from the left; and the widths of the columns. */
const columns = (card: Locator) =>
  card.locator('.zones-settings section').evaluateAll((sections) => {
    const boxes = sections
      .map((section) => ({ title: section.querySelector('.section-title')!.textContent!, box: section.getBoundingClientRect() }))
      .sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top);
    const lefts = [...new Set(boxes.map(({ box }) => Math.round(box.left)))];
    return {
      titles: lefts.map((left) => boxes.filter(({ box }) => Math.round(box.left) === left).map(({ title }) => title)),
      widths: [...new Set(boxes.map(({ box }) => Math.round(box.width)))],
      tops: [...new Set(lefts.map((left) => Math.round(boxes.find(({ box }) => Math.round(box.left) === left)!.box.top)))],
    };
  });

for (const { form, width, height, titles, share } of [
  // The third column is free: what comes there later moves nothing.
  { form: 'wide', width: 1440, height: 900, titles: [['Mop washing'], ['Emptying the bin', 'Mop drying']], share: 1 / 3 },
  { form: 'medium', width: 900, height: 1000, titles: [['Mop washing'], ['Emptying the bin', 'Mop drying']], share: 1 / 2 },
  { form: 'narrow', width: 390, height: 844, titles: [['Mop washing', 'Emptying the bin', 'Mop drying']], share: 1 },
]) {
  test(`the settings stand in their columns, ${form}`, { tag: '@desktop' }, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const card = await openDemo(page, { state: 'dock-settings', view: 'panel' });
    await expect(card.locator('.shell')).toHaveClass(new RegExp(form));
    await card.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(card.locator('.settings-drying')).toBeVisible();
    const found = await columns(card);
    expect(found.titles).toEqual(titles);
    // Of one width and beginning at one height.
    expect(found.widths).toHaveLength(1);
    expect(found.tops).toHaveLength(1);
    const gap = 20;
    const whole = (await card.locator('.zones-settings').boundingBox())!.width;
    expect(Math.abs(found.widths[0] - whole * share)).toBeLessThan(gap);
  });
}
