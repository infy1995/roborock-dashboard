// Every section of every tab is the card's one section: the same frame, padding
// and title, no frame inside a frame; only the warnings have their own colour.
// The tabs are walked by their buttons, so that one added later is checked too.
import type { Locator } from '@playwright/test';
import type { RoborockDashboardCard } from '../src/card/element';
import {
  addFavorite,
  drawn,
  expect,
  expectWarningInk,
  openDemo,
  openTab,
  RECORDED_AT,
  resize,
  setWidth,
  tabNames,
  test,
} from './card';

/** On how many lines the text of an element is drawn. */
const lines = (element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
};

/** The words of an element that are broken over two lines. */
const brokenWords = (element: Element) => {
  const text = element.firstChild as Text;
  return [...text.data.matchAll(/\S+/g)]
    .filter((word) => {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
    })
    .map((word) => word[0]);
};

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
  // The action row of a phone (the Clean section without its frame, as its board
  // draws it) is a row of buttons there, not a section.
  // It has no frame either: a border on it would not be caught below.
  const phoneRowBorders = [...panel.querySelectorAll('.part-controls')]
    .filter((element) => getComputedStyle(element).paddingTop === '0px')
    .map((element) => getComputedStyle(element).borderTopWidth + getComputedStyle(element).borderBottomWidth);
  const sections = [...panel.querySelectorAll('section, .section')].filter(
    (element) =>
      element.getClientRects().length > 0 &&
      !(element.matches('.part-controls') && getComputedStyle(element).paddingTop === '0px'),
  );
  // A frame of its own: four visible borders on what is not a section, nor a control or a picture.
  const OWN = ['button', 'input', '.setting-switch', '.map-view', '.map-pin', '.photo-tile', '.photo-frame', 'dialog'];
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
    phoneRowBorders,
    radius: [...new Set(sections.map((element) => getComputedStyle(element).borderTopLeftRadius))],
    framed: framed.map((element) => `${element.tagName}.${element.className}`),
    // A section element is the shared one.
    unshared: sections.filter((element) => !element.matches('section.section')).map((e) => e.className),
    frames: [...new Set(sections.map((element) => style(element, frame)))],
    // The one fill of the sections (the warnings have their own), and what
    // `--rr-section` is where the panel is.
    fills: [
      ...new Set(
        sections
          .filter((element) => !element.matches('.now-warnings'))
          .map((element) => getComputedStyle(element).backgroundColor),
      ),
    ],
    section: (() => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--rr-section)';
      panel.append(probe);
      const fill = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return fill;
    })(),
    // How far the section stands from the card's colour (WCAG's ratio, as 1:1 to 21:1).
    apart: (() => {
      const channels = (variable: string) => {
        const probe = document.createElement('div');
        probe.style.background = `var(${variable})`;
        panel.append(probe);
        const colour = getComputedStyle(probe).backgroundColor;
        const rgb = colour.match(/[\d.]+/g)!.map(Number);
        probe.remove();
        // `rgb()` is 0 to 255 per channel, a mixed `color(srgb ...)` 0 to 1.
        const scale = colour.startsWith('rgb') ? 255 : 1;
        return rgb.slice(0, 3).map((value) => {
          const part = value / scale;
          return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
      };
      const light = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const [high, low] = [light(channels('--rr-card')), light(channels('--rr-section'))].sort((a, b) => b - a);
      return (high + 0.05) / (low + 0.05);
    })(),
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

for (const [state, theme] of [
  ['photos', 'light'],
  ['schedules', 'light'],
  ['warnings', 'light'],
  ['cleaning', 'light'],
  ['cleaning', 'dark'],
] as const) {
  test(`every section of every tab has the shared frame: ${state}, ${theme}`, async ({ page }) => {
    const card = await openDemo(page, { view: 'panel', state, theme });
    const found = await tabNames(card);
    if (state === 'photos') {
      expect(found).toContain('Photos');
    }
    const names = found.length === 0 ? [''] : found;
    for (const name of names) {
      if (name) {
        await openTab(card, name);
      }
      const panel = card.locator('.panel');
      await expect(panel.locator('section').first()).toBeVisible();
      if (name === 'History') {
        // The list is one section without a title; the clean beside it (on a
        // phone, opened in its place) has its facts and its timeline.
        if (!(await panel.locator('.clean-head').isVisible())) {
          await panel.locator('.record').first().click();
        }
        await expect(panel.locator('.past-steps')).toBeVisible();
      }
      const seen = await panel.evaluate(look);
      expect(seen.count, name).toBeGreaterThan(0);
      expect(seen.unshared, name).toEqual([]);
      expect(seen.frames, name).toHaveLength(1);
      // Round as the theme's cards, also where the panel view makes the card square.
      expect(seen.radius, name).toEqual(['12px']);
      // No border and 16px of padding, in every section, the warnings too.
      expect(seen.frames[0], name).toBe('0px 0px 0px 0px none 12px 16px 16px 16px');
      expect(seen.framed, name).toEqual([]);
      expect(seen.phoneRowBorders.filter((width) => width !== '0px0px'), name).toEqual([]);
      // One fill: the card's colour mixed a little towards its text.
      expect(seen.fills, name).toEqual([seen.section]);
      // ... and stands apart from the card, in light and dark: at least 1.1:1.
      expect(seen.apart, name).toBeGreaterThanOrEqual(1.1);
      expect(seen.nested, name).toBe(0);
      expect(seen.titles, name).toHaveLength(1);
      // 14px, 500, in the primary text colour (not the old secondary).
      expect(seen.titles[0], name).toMatch(/^14px 500 /);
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
  // A mark over a photo, whose colours are not known: the disc it stands on
  // composited over white and over black, the light and the dark extremes.
  const onPhoto = (element: Element, least: number) => {
    const disc = element.closest('.photo-star, .photo-caption, .viewer-step, .viewer-open, .viewer-position')!;
    for (const base of [[255, 255, 255, 1], [0, 0, 0, 1]] as Rgba[]) {
      const back = over(parse(getComputedStyle(disc).backgroundColor), base);
      const seen = ratio(over(parse(getComputedStyle(element).color), back), back);
      if (seen < least) {
        found.push(`${disc.className} ${seen.toFixed(2)} < ${least} over ${base.slice(0, 3)}`);
      }
    }
  };
  // The photo viewer, over the card: its line, the pills (the favourite's ink
  // on its tint), the kind's glyph on its colour and its round buttons; over
  // the picture, Previous, Next (not those at the ends, which do nothing) and
  // the position.
  if (panel.matches('dialog.media-viewer')) {
    for (const element of panel.querySelectorAll('.viewer-title h2, .viewer-line, .pill')) {
      if (shown(element)) {
        check(element, 4.5);
      }
    }
    for (const element of panel.querySelectorAll(
      '.pill svg.icon, .viewer-kind svg.icon, .viewer-close svg.icon, .viewer-back svg.icon',
    )) {
      if (shown(element)) {
        check(element, 3);
      }
    }
    for (const element of panel.querySelectorAll('.viewer-step:not([aria-disabled]) svg.icon')) {
      onPhoto(element, 3);
    }
    onPhoto(panel.querySelector('.viewer-position')!, 4.5);
    return found;
  }
  // The header and the tabs are outside the panel and its sections: the pill,
  // the battery, the name and each tab's label at 4.5:1, a tab's icon at 3:1.
  if (panel.matches('header, nav')) {
    for (const element of panel.querySelectorAll('.name, .state-pill, .battery, nav button, .tab-label')) {
      if (shown(element)) {
        check(element, 4.5);
      }
    }
    // The battery's icon is decoration in the raw colour at 20% and below.
    for (const element of panel.querySelectorAll('svg.icon')) {
      if (shown(element)) {
        check(element, 3);
      }
    }
    return found;
  }
  const inside = '.section, .stat';
  for (const element of panel.querySelectorAll(
    '.section-title, .section-note, .section-action, .step-label, .step-detail, .step time, .stat-label, .stat-value, .part-left, .now-warnings li, .day-label, .cleans .record time, .cleans .record-line, .entry-time, .entry-line, .next-clean-what',
  )) {
    if (shown(element) && element.closest(inside)) {
      check(element, 4.5);
    }
  }
  // Not in a section: the heading of a clean of History with its result (the
  // word at 4.5:1, its icon at 3:1), and the way back to the list.
  for (const element of panel.querySelectorAll('.clean-head .result-mark, .back')) {
    if (shown(element)) {
      check(element, 4.5);
    }
  }
  for (const element of panel.querySelectorAll('.clean-head .result-mark svg.icon, .back svg.icon')) {
    if (shown(element)) {
      check(element, 3);
    }
  }
  // The star of a starred photo on its disc.
  for (const element of panel.querySelectorAll('.photo-star svg.icon')) {
    if (shown(element)) {
      onPhoto(element, 3);
    }
  }
  // The photo filters and their counts, the pressed one on its tint included,
  // and the star of Favorites in the favourite's ink.
  for (const element of panel.querySelectorAll('.photo-filter, .photo-filter-count')) {
    if (shown(element)) {
      check(element, 4.5);
    }
  }
  for (const element of panel.querySelectorAll('.photo-filter-name svg.icon')) {
    if (shown(element)) {
      check(element, 3);
    }
  }
  // The caption of a tile on its dark band, over a photo whose colours are not known.
  for (const element of panel.querySelectorAll('.photo-caption')) {
    if (shown(element)) {
      onPhoto(element, 4.5);
    }
  }
  // The ring of the tile of the photo shown beside the grid, against the zone.
  // It is the inset shadow of a layer over the picture, so that the outline
  // stays the focus's; a tile without that shadow has no ring.
  for (const element of panel.querySelectorAll('.photo-tile[aria-current]')) {
    const back = behind(element.parentElement!);
    const shadow = getComputedStyle(element, '::after').boxShadow;
    // rgb() or, for a mixed colour, color().
    const colour = /(?:rgba?|color)\([^)]*\)/.exec(shadow)?.[0];
    if (colour === undefined || !shadow.includes('inset')) {
      found.push(`photo-tile ring missing: ${shadow}`);
      continue;
    }
    const ring = over(parse(colour), back);
    if (ratio(ring, back) < 3) {
      found.push(`photo-tile ring ${ratio(ring, back).toFixed(2)} < 3: ${colour}`);
    }
  }
  // The keyboard's focus of a tile (its outline, inside or outside it): 3:1 on
  // the zone; on a dark card also on the tile's empty frame, and told apart from
  // the ring of the shown photo, whose colour the primary colour is there. (On a
  // light card the primary colour is 2.6:1 on the empty frame: kept as it is,
  // the owner's decision.)
  for (const element of panel.querySelectorAll('.photo-tile')) {
    if (!shown(element)) {
      continue;
    }
    const zone = behind(element.parentElement!);
    const focus = over(parse(getComputedStyle(element).getPropertyValue('--rr-photo-focus')), zone);
    const frame = over(parse(getComputedStyle(element.querySelector('.photo-frame')!).backgroundColor), zone);
    const ring = over(parse(getComputedStyle(element).getPropertyValue('--rr-primary-ink')), zone);
    const dark = (element.getRootNode() as ShadowRoot).host.hasAttribute('dark');
    for (const [what, back] of dark ? ([['zone', zone], ['frame', frame]] as const) : ([['zone', zone]] as const)) {
      if (ratio(focus, back) < 3) {
        found.push(`photo-tile focus ${ratio(focus, back).toFixed(2)} < 3 on the ${what}`);
      }
    }
    if (dark && ratio(focus, ring) < 1.5) {
      found.push(`photo-tile focus like the ring: ${ratio(focus, ring).toFixed(2)}`);
    }
    break;
  }
  // The photo beside the grid, on the zone's surface: its title, line and pills
  // with their icons, and "Open full view" on its disc over the picture.
  for (const element of panel.querySelectorAll('.inline .viewer-title h2, .inline .viewer-line, .inline .pill')) {
    if (shown(element)) {
      check(element, 4.5);
    }
  }
  for (const element of panel.querySelectorAll('.inline .pill svg.icon')) {
    if (shown(element)) {
      check(element, 3);
    }
  }
  for (const element of panel.querySelectorAll('.viewer-open svg.icon')) {
    if (shown(element)) {
      onPhoto(element, 3);
    }
  }
  // Icons beside a button's text, or a button of its own, are not those of a
  // section's title, a node or a tile; the state of a clean in a row is one
  // that carries a meaning (the row's text does not say it).
  for (const element of panel.querySelectorAll('svg.icon')) {
    if (
      shown(element) &&
      element.closest(inside) &&
      (!element.closest('button') || element.closest('.record-state, .record-chevron'))
    ) {
      check(element, 3);
    }
  }
  return found;
};

// The third walk is Home Assistant's default secondary text, #727272 (about 4.8:1
// on white), on the sections and tiles that are darker than the card.
for (const [theme, secondary] of [
  ['light', null],
  ['dark', null],
  ['light', '#727272'],
] as const) {
  const named = secondary === null ? theme : `${theme} with ${secondary} as the secondary text`;
  test(`sections, nodes, the warnings and the header meet 4.5:1 for text and 3:1 for icons in ${named}`, async ({
    page,
  }, testInfo) => {
    /**
     * What the walk saw of the parts that matter, so that it cannot pass on
     * nothing, the number tiles (`.stat`) of "This clean" among them.
     */
    const seen = {
      nodes: 0,
      warnings: 0,
      actions: 0,
      states: 0,
      warningBlocks: 0,
      pills: 0,
      tabs: 0,
      stats: 0,
      // History's own: its tiles, the day labels, the shown row on its tint, the
      // heading's result (three columns), the chevrons and the way back (a phone).
      historyStats: 0,
      dayLabels: 0,
      shownRows: 0,
      results: 0,
      chevrons: 0,
      back: 0,
      // The photo viewer over the Photos tab, on a starred photo.
      viewer: 0,
      stars: 0,
      questions: 0,
      // Photos on the zones: the captions, the counts and the star of the
      // filters, and in three columns the photo beside the grid with its ring.
      captions: 0,
      counts: 0,
      filterStars: 0,
      inline: 0,
      rings: 0,
      // Schedule: the first line of the clean that is shown, on its tint, and of one that is off.
      shownEntries: 0,
      quietEntries: 0,
    };
    // `older-fails` is a made clean in progress whose steps have a problem, which
    // the recorded one has none of.
    for (const state of ['photos', 'schedules', 'warnings', 'cleaning', 'older-fails'] as const) {
      const card = await openDemo(page, { view: 'panel', state, theme });
      if (secondary !== null) {
        await page.evaluate((colour) => {
          document.documentElement.style.setProperty('--secondary-text-color', colour);
        }, secondary);
      }
      for (const name of await tabNames(card)) {
        await openTab(card, name);
        const panel = card.locator('.panel');
        await expect(panel.locator('section').first()).toBeVisible();
        await expect(panel).not.toContainText('Loading');
        // The problems of the demo are among the earlier steps (folded only on a phone).
        const earlier = panel.locator('button.earlier[aria-expanded="false"]');
        if ((await earlier.count()) > 0) {
          await earlier.first().click();
        }
        expect(await panel.evaluate(faint), `${state} ${name}`).toEqual([]);
        // The header and the tabs, outside the panel: the pill, the battery and
        // the current tab's label and icon.
        expect(await card.locator('.shell > header').evaluate(faint), `${state} ${name}: header`).toEqual([]);
        expect(await card.locator('.shell > nav').evaluate(faint), `${state} ${name}: tabs`).toEqual([]);
        seen.pills += await card.locator('.shell > header .state-pill').count();
        seen.tabs += await card.locator('.shell > nav [aria-current="page"] svg.icon').count();
        seen.warningBlocks += await panel.locator('.now-warnings li').count();
        seen.nodes += await panel.locator('.step .node').count();
        seen.stats += await panel.locator('.stat').count();
        seen.actions += await panel.locator('.section-action').count();
        seen.states += await panel.locator('.record-state svg.icon').count();
        seen.historyStats += await panel.locator('.zones-history .stat').count();
        seen.dayLabels += await panel.locator('.day-label').count();
        seen.shownEntries += await panel.locator('.entry-row.selected .entry-time').count();
        seen.quietEntries += await panel.locator('.entry-row.dim .entry-time').count();
        seen.shownRows += await panel.locator('.cleans .record[aria-current] time').count();
        seen.results += await panel.locator('.clean-head .result-mark').count();
        seen.chevrons += await panel.locator('.record-chevron svg.icon').filter({ visible: true }).count();
        if (name === 'History' && (await panel.locator('.record-chevron').first().isVisible())) {
          // On a phone: a clean opened in place of the list, with its way back.
          await panel.locator('.record').first().click();
          await expect(panel.locator('.back')).toBeVisible();
          await expect(panel.locator('.clean-head')).toBeVisible();
          expect(await panel.evaluate(faint), `${state} ${name}: a clean`).toEqual([]);
          seen.back += await panel.locator('.back').count();
          seen.results += await panel.locator('.clean-head .result-mark').count();
          seen.historyStats += await panel.locator('.zones-history .stat').count();
          await panel.locator('.back').click();
        }
        // Only the Photos tab of the state `photos` has photos to walk over.
        if (name === 'Photos' && (await panel.locator('.photo-tile').count()) > 0) {
          // The recordings have no favorite: one is made, so that there is a star.
          if ((await panel.locator('.photo-star').count()) === 0) {
            await addFavorite(card, 0);
          }
          // Only those the walk measures: a hidden one is not.
          seen.stars += await panel.locator('.photo-star svg.icon').filter({ visible: true }).count();
          seen.captions += await panel.locator('.photo-caption').filter({ visible: true }).count();
          seen.counts += await panel.locator('.photo-filter-count').filter({ visible: true }).count();
          seen.filterStars += await panel.locator('.photo-filter-name svg.icon').filter({ visible: true }).count();
          // A starred photo, so that "Remove from favorites" is in the favourite's ink.
          await panel.locator('.photo-tile', { has: page.locator('.photo-star') }).first().click();
          if ((await card.locator('.shell.full').count()) > 0) {
            // In three columns it is shown beside the grid, its tile ringed:
            // measured there, then opened over the card.
            const inline = panel.locator('.media-viewer.inline');
            await expect(inline.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();
            expect(await panel.evaluate(faint), `${state} ${name}: the photo beside the grid`).toEqual([]);
            seen.inline += await inline.locator('.viewer-line').count();
            seen.rings += await panel.locator('.photo-tile[aria-current]').count();
            await inline.getByRole('button', { name: 'Open full view' }).click();
          }
          const dialog = card.locator('dialog.media-viewer');
          await expect(dialog.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();
          await expect(dialog.locator('.viewer-picture img')).toHaveJSProperty('complete', true);
          expect(await dialog.evaluate(faint), `${state} ${name}: the viewer`).toEqual([]);
          seen.viewer += await dialog.locator('.viewer-line').filter({ visible: true }).count();
          // The question of a delete, its answer in the error's ink. From the
          // keyboard: a click right after the viewer opened is ignored.
          await dialog.getByRole('button', { name: 'Delete', exact: true }).press('Enter');
          await expect(dialog.locator('.viewer-question')).toBeVisible();
          expect(await dialog.evaluate(faint), `${state} ${name}: the question`).toEqual([]);
          seen.questions += await dialog.locator('.viewer-question .danger').filter({ visible: true }).count();
          await page.keyboard.press('Escape');
          await expect(dialog).toBeHidden();
        }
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
    expect(seen.warningBlocks, 'warning items seen').toBeGreaterThan(0);
    expect(seen.pills, 'state pills seen').toBeGreaterThan(0);
    expect(seen.tabs, 'current tab icons seen').toBeGreaterThan(0);
    expect(seen.stats, 'number tiles seen').toBeGreaterThan(0);
    // History's tiles on their own, not met by those of "Now" alone.
    expect(seen.historyStats, "History's tiles seen").toBeGreaterThan(0);
    expect(seen.dayLabels, 'day labels seen').toBeGreaterThan(0);
    expect(seen.results, "the heading's result seen").toBeGreaterThan(0);
    expect(seen.viewer, 'photo viewer seen').toBeGreaterThan(0);
    expect(seen.stars, 'stars of the photos seen').toBeGreaterThan(0);
    expect(seen.questions, 'the question of a delete seen').toBeGreaterThan(0);
    expect(seen.quietEntries, 'a clean that is off seen').toBeGreaterThan(0);
    expect(seen.captions, 'captions of the tiles seen').toBeGreaterThan(0);
    expect(seen.counts, 'counts of the filters seen').toBeGreaterThan(0);
    expect(seen.filterStars, 'the star of Favorites seen').toBeGreaterThan(0);
    if (testInfo.project.name === 'phone') {
      expect(seen.chevrons, 'chevrons of the rows seen').toBeGreaterThan(0);
      expect(seen.back, 'way back seen').toBeGreaterThan(0);
    } else {
      expect(seen.shownRows, 'shown row seen').toBeGreaterThan(0);
      expect(seen.shownEntries, 'the shown clean of the schedule seen').toBeGreaterThan(0);
      expect(seen.inline, 'the photo beside the grid seen').toBeGreaterThan(0);
      expect(seen.rings, 'the ring of its tile seen').toBeGreaterThan(0);
    }
  });
}

// The header in its two warning looks, which the demo has no state for: an error
// state (the warning pill) and a battery of 20% or less (its text in the warning ink).
for (const theme of ['light', 'dark'] as const) {
  test(`the error pill and a low battery meet 4.5:1 in ${theme}`, async ({ page }) => {
    const card = await openDemo(page, { view: 'panel', state: 'idle', theme });
    await tabNames(card);
    await card.evaluate((element: RoborockDashboardCard) => {
      const { hass } = element;
      const base = hass!.connection;
      const vacuum = hass!.states['vacuum.demo_robot']!;
      element.hass = {
        ...hass!,
        states: { ...hass!.states, 'vacuum.demo_robot': { ...vacuum, state: 'error' } },
        connection: {
          addEventListener: base.addEventListener.bind(base),
          removeEventListener: base.removeEventListener.bind(base),
          subscribeMessage: <T,>(callback: (message: T) => void, message: object, options?: { resubscribe?: boolean }) =>
            base.subscribeMessage<T>(
              (payload: T) => {
                callback('battery' in (payload as object) ? ({ ...(payload as object), battery: 15 } as T) : payload);
              },
              message,
              options,
            ),
        },
      };
    });
    await expect(card.locator('header .state-pill.chip-warning')).toBeVisible();
    await expect(card.locator('header .battery.low')).toContainText('15%');
    expect(await card.locator('.shell > header').evaluate(faint)).toEqual([]);
    await expectWarningInk(card.locator('header .battery.low'), theme);
  });
}

// The Polish tab names at the narrowest width a card gets: each stays on one line.
test('the tabs keep their names whole at 280 px, in Polish', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { lang: 'pl', state: 'photos' });
  await tabNames(card);
  await setWidth(page, 280);
  await expect(card.locator('.shell')).toHaveClass(/narrow/);
  for (const label of await card.locator('nav .tab-label').all()) {
    expect(await label.evaluate(lines), (await label.textContent()) ?? '').toBe(1);
  }
  // Nothing is wider than the row.
  expect(await card.locator('nav').evaluate((nav) => nav.scrollWidth - nav.clientWidth)).toBeLessThanOrEqual(0);
});

// All five tabs on the smallest phone, 320px less the 4px that a dashboard leaves at each side: the
// longest labels, the Polish ones, take what they need, the others share the rest.
test('five tabs keep their names whole on a phone of 320 px, in Polish', { tag: '@phone' }, async ({ page }) => {
  const card = await openDemo(page, { lang: 'pl', state: 'schedules' });
  await expect(card.locator('nav button')).toHaveCount(5);
  await resize(page, 312);
  const fit = await card.locator('nav').evaluate((nav) => {
    const row = nav.getBoundingClientRect();
    const labels = [...nav.querySelectorAll('.tab-label')].map((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const { left, right } = range.getBoundingClientRect();
      return { text: label.textContent, left: left - row.left, right: right - row.left, lines: range.getClientRects().length };
    });
    return {
      wider: nav.scrollWidth - nav.clientWidth,
      out: labels.filter(({ left, right }) => left < 0 || right > row.width),
      broken: labels.filter(({ lines }) => lines > 1),
      touching: labels.filter(({ left }, index) => index > 0 && left - labels[index - 1].right < 3),
    };
  });
  expect(fit).toEqual({ wider: 0, out: [], broken: [], touching: [] });
});

// The names of the settings on a phone of 320 px, beside a long value ("Tryb" in the form of a
// schedule): they wrap between words only.
test('the names of the settings keep their words whole on a phone of 320 px, in Polish', { tag: '@phone' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const card = await openDemo(page, { lang: 'pl', state: 'schedules' });
  await openTab(card, 'Harmonogram');
  await card.getByRole('button', { name: 'Dodaj', exact: true }).tap();
  const labels = card.locator('.schedule-what .setting-label');
  await expect(labels.filter({ hasText: 'Tryb' })).toBeVisible();
  for (const label of await labels.all()) {
    expect(await label.evaluate(brokenWords), (await label.textContent()) ?? '').toEqual([]);
  }
});

// The titles of the sections beside their notes and actions: the note gives way. In
// the rows of Settings the value does.
test('the section heads and the rows of Settings keep their words whole on a narrow card, in Polish', { tag: '@phone' }, async ({ page }) => {
  const seen = new Set<string>();
  /** Every head of the tab shown, at both widths. */
  const heads = async (card: Locator, tab: string) => {
    for (const width of [280, 375]) {
      await resize(page, width);
      // The head of the buttons is there only for assistive technology on a narrow card.
      for (const head of await card.locator(':not(.part-controls) > .section-head:visible').all()) {
        const title = head.locator('.section-title');
        const text = (await title.textContent()) ?? '';
        const what = `${tab}, ${width} px: ${text}`;
        seen.add(text);
        for (const part of await head.locator('.section-title, .section-note, .section-action').all()) {
          expect(await part.evaluate(brokenWords), `${what}: broken words`).toEqual([]);
          // At the width of a phone nothing in a head has to wrap.
          if (width === 375) {
            expect(await part.evaluate(lines), `${what}: lines of ${await part.textContent()}`).toBe(1);
          }
        }
        expect(await head.evaluate((element) => {
          const { left, right } = element.getBoundingClientRect();
          return [...element.children].filter((child) => {
            const box = child.getBoundingClientRect();
            return box.left < left - 1 || box.right > right + 1 || child.scrollWidth > child.clientWidth + 1;
          }).length;
        }), `${what}: parts that stick out`).toBe(0);
      }
    }
  };

  const live = await openDemo(page, { lang: 'pl' });
  await expect(live.locator('.steps .section-note')).toHaveText(/^od .*, wszystkie kroki$/);
  await heads(live, 'Now, cleaning');
  expect(seen).toContain('Przebieg');

  const card = await openDemo(page, { lang: 'pl', state: 'photos' });
  const [, history, photos] = await tabNames(card);
  await expect(card.locator('.last-clean .section-action')).toBeVisible();
  await heads(card, 'Now, idle');
  await openTab(card, photos);
  await expect(card.locator('.photo-tile').first()).toBeVisible();
  await heads(card, 'Photos');
  await openTab(card, history);
  await expect(card.locator('.record').first()).toBeVisible();
  await heads(card, 'History');
  await card.locator('.record').first().click();
  await expect(card.locator('.past-steps .step').first()).toBeVisible();
  await heads(card, 'a clean');

  const dock = await openDemo(page, { lang: 'pl', state: 'device-settings' });
  await openTab(dock, (await tabNames(dock))[3]!);
  await expect(dock.locator('.settings-drying')).toBeVisible();
  await heads(dock, 'Settings');
  await dock.locator('.settings-drying .setting-row').first().click();
  await dock.locator('.setting-list-option').last().click();
  // What a window of 280 px leaves the card.
  await resize(page, 248);
  const parts = dock.locator(':is(.setting-label, .setting-value, .setting-option-text, .setting-time button)');
  expect(await parts.count()).toBeGreaterThan(16);
  for (const part of await parts.all()) {
    expect(await part.evaluate(brokenWords), `Settings, 248 px: ${await part.textContent()}`).toEqual([]);
  }
  expect(await dock.locator('.setting-time button').evaluate(lines)).toBe(1);
  expect(await dock.evaluate((host) => [...host.shadowRoot!.querySelectorAll('.setting-row, .setting-time')]
    .filter((row) => row.scrollWidth > row.clientWidth + 1).length)).toBe(0);
  expect(seen.size, [...seen].join(', ')).toBeGreaterThan(4);
});

// "Niedokończone" beside the share, and the labels of the tiles of a clean.
test('This clean and the facts of a clean keep their words whole on a small phone, in Polish', { tag: '@phone' }, async ({ page }) => {
  const whole = async (texts: Locator, count: number) => {
    await expect(texts).toHaveCount(count);
    for (const text of await texts.all()) {
      expect(await text.evaluate(brokenWords), (await text.textContent()) ?? '').toEqual([]);
    }
  };
  const card = await openDemo(page, { lang: 'pl', state: 'unfinished' });
  await resize(page, 288);
  await expect(card.locator('.this-clean-room')).toHaveText('Niedokończone');
  await whole(card.locator('.this-clean-headline > span, .this-clean .stat-label'), 5);
  const past = await openDemo(page, { lang: 'pl', state: 'past-map' });
  await resize(page, 288);
  await openTab(past, (await tabNames(past))[1]!);
  await past.locator('.record').first().click();
  await whole(past.locator('.clean-facts .stat-label'), 4);
});

for (const [width, height] of [
  [2400, 1250],
  [900, 700],
  [1440, 680],
  [1440, 900],
]) {
  test(`what scrolls on every tab is one named region, none inside another, at ${width} x ${height}`, {
    tag: '@desktop',
  }, async ({ page }) => {
    // The days that head the photos, and so the height of their grid, depend on the hour.
    await page.clock.setFixedTime(RECORDED_AT);
    await page.setViewportSize({ width, height });
    /** How many boxes scroll on each tab, to show that the walk saw some. */
    const scrolling: Record<string, number> = {};
    for (const state of ['photos', 'cleaning', 'device-settings'] as const) {
      const card = await openDemo(page, { view: 'panel', state });
      await expect(card.locator('.shell')).toHaveClass(/fixed/);
      if (state === 'photos') {
        // Resting: the steps of the last clean come with its record.
        await expect(card.locator('.last-steps .step').first()).toBeVisible();
      }
      const names = await tabNames(card);
      if (state !== 'cleaning') {
        expect(names).toContain(state === 'photos' ? 'Photos' : 'Settings');
      }
      for (const name of names) {
        await openTab(card, name);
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
              // A region is a box: none without one (History's Details in three columns).
              boxless: [...host.shadowRoot!.querySelectorAll('[role="region"]')]
                .filter((element) => getComputedStyle(element).display === 'contents')
                .map((element) => element.className),
            };
          });
        // Once what the tab reads has come and the boxes have settled: the same
        // in two frames in a row.
        await expect(async () => {
          await expect(card.locator('.panel')).not.toContainText('Loading');
          const found = await scan();
          await drawn(page);
          expect(await scan(), `${state} ${name}: settled`).toEqual(found);
          expect({ unnamed: found.unnamed, nested: found.nested, boxless: found.boxless }, `${state} ${name}`).toEqual({
            unnamed: [],
            nested: 0,
            boxless: [],
          });
          scrolling[`${state} ${name}`] = found.boxes.length;
        }).toPass({ timeout: 5000 });
      }
    }
    expect(Object.values(scrolling).some((count) => count > 0), JSON.stringify(scrolling)).toBe(true);
    // The grid of Photos scrolls on its own in every fixed view.
    expect(scrolling['photos Photos'], JSON.stringify(scrolling)).toBeGreaterThan(0);
  });
}

test('the warnings are the one section in another colour', async ({ page }) => {
  const card = await openDemo(page, { view: 'panel', state: 'warnings' });
  const warnings = card.locator('section.section.now-warnings');
  const clean = card.locator('section.section:not(.now-warnings)').first();
  await expect(warnings).toBeVisible();
  const colour = (found: typeof warnings) =>
    found.evaluate((element) => getComputedStyle(element).backgroundColor);
  const warning = await card.locator('.shell').evaluate((shell) =>
    getComputedStyle(shell).getPropertyValue('--warning-color').trim(),
  );
  expect(warning).not.toBe('');
  // Its tint, not a border: the others are the one fill of the sections.
  expect(await colour(warnings)).not.toBe(await colour(clean));
  expect(await warnings.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe('0px');
});
