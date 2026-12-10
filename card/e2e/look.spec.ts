// Every section of every tab is the card's one section: the same frame, padding
// and title, no frame inside a frame; only the warnings have their own colour.
// The tabs are walked by their buttons, so that one added later is checked too.
import { drawn, expect, expectWarningInk, openDemo, tabNames, test } from './card';

/** What each section, each title and each frame of the tab shown looks like. */
const look = (panel: Element) => {
  const style = (element: Element, names: string[]) => {
    const computed = getComputedStyle(element);
    return names.map((name) => computed.getPropertyValue(name)).join(' ');
  };
  const frame = [
    'border-top-width',
    'border-right-width',
    'border-bottom-width',
    'border-left-width',
    'border-top-style',
    'border-top-left-radius',
    'padding-top',
    'padding-left',
    'padding-right',
  ];
  const sections = [...panel.querySelectorAll('section, .section')].filter(
    (element) => element.getClientRects().length > 0,
  );
  // A frame of its own: four visible borders on what is not a section.
  const OWN = ['button', '.map-view', '.map-pin', '.photo-tile', '.photo-frame', 'dialog'];
  const framed = [...panel.querySelectorAll('*')].filter((element) => {
    if (element.matches('.section') || OWN.some((own) => element.matches(own)) || element.getClientRects().length === 0) {
      return false;
    }
    const computed = getComputedStyle(element);
    return ['top', 'right', 'bottom', 'left'].every(
      (side) =>
        computed.getPropertyValue(`border-${side}-style`) !== 'none' &&
        parseFloat(computed.getPropertyValue(`border-${side}-width`)) > 0,
    );
  });
  return {
    count: sections.length,
    radius: [...new Set(sections.map((element) => getComputedStyle(element).borderTopLeftRadius))],
    framed: framed.map((element) => `${element.tagName}.${element.className}`),
    // A section element is the shared one.
    unshared: sections.filter((element) => !element.matches('section.section')).map((e) => e.className),
    frames: [...new Set(sections.map((element) => style(element, frame)))],
    colours: [
      ...new Set(
        sections
          .filter((element) => !element.matches('.now-warnings'))
          .map((element) => style(element, ['border-top-color'])),
      ),
    ],
    nested: sections.filter((element) => element.parentElement!.closest('.section')).length,
    // Every small title is the title of a section, in its one style.
    titles: [
      ...new Set(
        [...panel.querySelectorAll('h3')].map((title) =>
          title.matches('.section > .section-title, .section > .section-head > .section-title')
            ? style(title, ['font-size', 'font-weight', 'line-height', 'color'])
            : `not a section title: ${title.textContent}`,
        ),
      ),
    ],
    // Divider lines are inside a section, between its rows, never its border.
    edges: sections.flatMap((element) =>
      [element.firstElementChild, element.lastElementChild]
        .filter((child): child is Element => child !== null)
        .filter((child) => {
          const computed = getComputedStyle(child);
          return (
            (child === element.firstElementChild && computed.borderTopStyle !== 'none') ||
            (child === element.lastElementChild && computed.borderBottomStyle !== 'none')
          );
        })
        .map((child) => `${element.className} > ${child.tagName}`),
    ),
  };
};

for (const state of ['photos', 'warnings', 'cleaning'] as const) {
  test(`every section of every tab has the shared frame: ${state}`, async ({ page }) => {
    const card = await openDemo(page, { view: 'panel', state });
    const tabs = card.locator('nav button');
    const found = await tabNames(card);
    if (state === 'photos') {
      expect(found).toContain('Photos');
    }
    const names = found.length === 0 ? [''] : found;
    for (const name of names) {
      if (name) {
        await tabs.filter({ hasText: name }).click();
      }
      const panel = card.locator('.panel');
      await expect(panel.locator('section').first()).toBeVisible();
      const seen = await panel.evaluate(look);
      expect(seen.count, name).toBeGreaterThan(0);
      expect(seen.unshared, name).toEqual([]);
      expect(seen.frames, name).toHaveLength(1);
      // Round as the theme's cards, also where the panel view makes the card square.
      expect(seen.radius, name).toEqual(['12px']);
      expect(seen.framed, name).toEqual([]);
      expect(seen.colours, name).toHaveLength(1);
      expect(seen.nested, name).toBe(0);
      expect(seen.titles, name).toHaveLength(1);
      expect(seen.edges, name).toEqual([]);
    }
  });
}

/**
 * What of sections, timeline nodes and tiles is too faint: text under 4.5:1 and
 * icons under 3:1 (WCAG) against what lies behind them, in the colours the
 * browser computed (the tint of a node over the section's background included).
 */
const faint = (panel: Element) => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  type Rgba = [number, number, number, number];
  const parse = (css: string): Rgba => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = '#000';
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top: Rgba, below: Rgba): Rgba => {
    const a = top[3] + below[3] * (1 - top[3]);
    const mix = (i: number) => (top[i] * top[3] + below[i] * below[3] * (1 - top[3])) / (a || 1);
    return [mix(0), mix(1), mix(2), a];
  };
  const behind = (element: Element): Rgba => {
    let result: Rgba = [0, 0, 0, 0];
    let node: Element | null = element;
    while (node && result[3] < 1) {
      result = over(result, parse(getComputedStyle(node).backgroundColor));
      node = node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null;
    }
    return result[3] < 1 ? over(result, [255, 255, 255, 1]) : result;
  };
  const luminance = ([r, g, b]: Rgba) => {
    const [x, y, z] = [r, g, b].map((value) => {
      const part = value / 255;
      return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const ratio = (one: Rgba, two: Rgba) => {
    const [high, low] = [luminance(one), luminance(two)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
  };
  const shown = (element: Element) => element.getClientRects().length > 0;
  const found: string[] = [];
  const check = (element: Element, least: number) => {
    const back = behind(element);
    const front = over(parse(getComputedStyle(element).color), back);
    const seen = ratio(front, back);
    if (seen < least) {
      const own = (node: Element) => `${node.tagName.toLowerCase()}.${[...node.classList].join('.')}`;
      const name = `${element.parentElement ? own(element.parentElement) + ' > ' : ''}${own(element)}`;
      found.push(`${name} ${seen.toFixed(2)} < ${least}: ${getComputedStyle(element).color} on ${back.map(Math.round)}`);
    }
  };
  const inside = '.section, .stat';
  for (const element of panel.querySelectorAll(
    '.section-title, .section-action, .step-label, .step-detail, .step time, .stat-label, .stat-value, .part-left',
  )) {
    if (shown(element) && element.closest(inside)) {
      check(element, 4.5);
    }
  }
  // The photo filters, the pressed one on its fill included.
  for (const element of panel.querySelectorAll('.photo-filters button')) {
    if (shown(element)) {
      check(element, 4.5);
    }
  }
  // Icons beside a button's text, or a button of its own, are not those of a
  // section's title, a node or a tile; the state of a clean in a row is one
  // that carries a meaning (the row's text does not say it).
  for (const element of panel.querySelectorAll('svg.icon')) {
    if (
      shown(element) &&
      element.closest(inside) &&
      (!element.closest('button') || element.closest('.record-state'))
    ) {
      check(element, 3);
    }
  }
  return found;
};

for (const theme of ['light', 'dark'] as const) {
  test(`sections and timeline nodes meet 4.5:1 for text and 3:1 for icons in ${theme}`, async ({
    page,
  }) => {
    /**
     * What the walk saw of the parts that matter, so that it cannot pass on
     * nothing. Number tiles (`.stat`) are not measured by this test: no tab
     * renders one yet, so `faint` only has their selectors ready. The task that
     * first renders a `.stat` counts them here and expects at least one.
     */
    const seen = { nodes: 0, warnings: 0, actions: 0, states: 0 };
    for (const state of ['photos', 'warnings', 'cleaning'] as const) {
      const card = await openDemo(page, { view: 'panel', state, theme });
      const tabs = card.locator('nav button');
      for (const name of await tabNames(card)) {
        await tabs.filter({ hasText: name }).click();
        const panel = card.locator('.panel');
        await expect(panel.locator('section').first()).toBeVisible();
        await expect(panel).not.toContainText('Loading');
        // The problems of the demo are among the earlier steps.
        const earlier = panel.locator('button.earlier[aria-expanded="false"]');
        if ((await earlier.count()) > 0) {
          await earlier.first().click();
        }
        expect(await panel.evaluate(faint), `${state} ${name}`).toEqual([]);
        seen.nodes += await panel.locator('.step .node').count();
        seen.actions += await panel.locator('.section-action').count();
        seen.states += await panel.locator('.record-state svg.icon').count();
        const warnings = panel.locator('.step.warning');
        seen.warnings += await warnings.count();
        // A problem is told by its colour and icon, with no underline.
        for (const label of await warnings.locator('.step-label').all()) {
          expect(await label.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');
          // The theme's own colour on a dark card, a darker mix of it on a light one.
          await expectWarningInk(label, theme);
        }
      }
    }
    expect(seen.nodes, 'timeline nodes seen').toBeGreaterThan(0);
    expect(seen.warnings, 'warning steps seen').toBeGreaterThan(0);
    expect(seen.actions, 'section links seen').toBeGreaterThan(0);
    expect(seen.states, 'clean states seen').toBeGreaterThan(0);
  });
}

for (const [width, height] of [
  [2400, 1250],
  [900, 700],
]) {
  test(`what scrolls on every tab is one named region, none inside another, at ${width} x ${height}`, {
    tag: '@desktop',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height });
    /** How many boxes scroll on each tab, to show that the walk saw some. */
    const scrolling: Record<string, number> = {};
    for (const state of ['photos', 'cleaning'] as const) {
      const card = await openDemo(page, { view: 'panel', state });
      await expect(card.locator('.shell')).toHaveClass(/fixed/);
      if (state === 'photos') {
        // Resting: the steps of the last clean come with its record.
        await expect(card.locator('.last-steps .step').first()).toBeVisible();
      }
      const tabs = card.locator('nav button');
      const names = await tabNames(card);
      if (state === 'photos') {
        expect(names).toContain('Photos');
      }
      for (const name of names) {
        await tabs.filter({ hasText: name }).click();
        await expect(card.locator('.panel section').first()).toBeVisible();
        const scan = () =>
          card.evaluate((host) => {
            const all = [...host.shadowRoot!.querySelectorAll('*')].filter((element) => {
              const { overflowY } = getComputedStyle(element);
              return (
                (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1
              );
            });
            return {
              boxes: all.map((element) => element.className),
              unnamed: all
                .filter((element) => element.getAttribute('role') !== 'region' || !element.getAttribute('aria-label'))
                .map((element) => element.className),
              nested: all.filter((element) => all.some((other) => other !== element && other.contains(element)))
                .length,
            };
          });
        // Once what the tab reads has come and the boxes have settled: the same
        // in two frames in a row.
        await expect(async () => {
          await expect(card.locator('.panel')).not.toContainText('Loading');
          const found = await scan();
          await drawn(page);
          expect(await scan(), `${state} ${name}: settled`).toEqual(found);
          expect({ unnamed: found.unnamed, nested: found.nested }, `${state} ${name}`).toEqual({
            unnamed: [],
            nested: 0,
          });
          scrolling[`${state} ${name}`] = found.boxes.length;
        }).toPass({ timeout: 5000 });
      }
    }
    expect(Object.values(scrolling).some((count) => count > 0), JSON.stringify(scrolling)).toBe(true);
  });
}

test('the warnings are the one section in another colour', async ({ page }) => {
  const card = await openDemo(page, { view: 'panel', state: 'warnings' });
  const warnings = card.locator('section.section.now-warnings');
  const clean = card.locator('section.section:not(.now-warnings)').first();
  await expect(warnings).toBeVisible();
  const colour = (found: typeof warnings) =>
    found.evaluate((element) => getComputedStyle(element).borderTopColor);
  const warning = await card.locator('.shell').evaluate((shell) =>
    getComputedStyle(shell).getPropertyValue('--warning-color').trim(),
  );
  expect(warning).not.toBe('');
  expect(await colour(warnings)).not.toBe(await colour(clean));
});
