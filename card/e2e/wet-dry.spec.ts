// The card for wet-dry vacuums on a phone, a medium and a wide card: which section stands
// where on the screen, and nothing beyond its edges.
import type { Locator } from '@playwright/test';
import { expect, openDemo, shot, test } from './card';

/** The columns of the card from left to right, each with what it shows from top to bottom. */
const columns = (card: Locator): Promise<string[][]> =>
  card.evaluate((host) => {
    const found = new Map<number, { top: number; name: string }[]>();
    for (const block of host.shadowRoot!.querySelectorAll('.panel section, .wet-dry-drawing')) {
      const { left, top, height } = block.getBoundingClientRect();
      if (height > 0) {
        const name = block.querySelector('.section-title')?.textContent ?? (block.getAttribute('aria-label') || 'drawing');
        found.set(Math.round(left), [...(found.get(Math.round(left)) ?? []), { top, name }]);
      }
    }
    return [...found]
      .sort(([one], [other]) => one - other)
      .map(([, blocks]) => blocks.sort((one, other) => one.top - other.top).map(({ name }) => name));
  });

for (const [width, state, wanted] of [
  // The error is over the drawing, as on every width.
  [390, 'wet-dry-error', [['Warnings', 'drawing', 'Dock', 'Last clean', 'Parts']]],
  [900, 'wet-dry-docked', [['drawing', 'Dock', 'Parts'], ['Clean', 'Last clean', 'Earlier']]],
  [1440, 'wet-dry-docked', [['Clean', 'Parts'], ['drawing', 'Dock'], ['Last clean', 'Earlier']]],
] as const) {
  test(`has its sections in the order of the boards, ${width} wide`, { tag: '@desktop' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const card = await openDemo(page, { state });
    expect(await columns(card)).toEqual(wanted);
    const sideways = await card.evaluate((host) =>
      [host, ...host.shadowRoot!.querySelectorAll('*:not(.visually-hidden)')]
        .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline')
        .map((element) => element.className || element.tagName),
    );
    expect(sideways).toEqual([]);
    await shot(card, testInfo, `wet-dry-${width}`);
  });
}
