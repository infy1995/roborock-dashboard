// "Now" on the three zones, where only a browser can tell: what scrolls and what
// stays in a fixed view, where "Before that" stands in three columns, the
// warnings over a List that scrolls, the steps followed across widths, a
// Details that does not fit, and text that keeps to its box. Where the zones
// stand is in zones.spec.ts; what each block holds is in the unit tests.
import type { Locator, Page } from '@playwright/test';
import { drawn, expect, highSteps, keepLog, loadedMap, openDemo, setNarrow, setWidth, shot, sticking, test } from './card';

// The demo dates its cleans from now: with the date fixed, so are the times.
const NOON = new Date('2026-06-15T12:00:00Z');

const box = async (found: Locator) => (await found.boundingBox())!;

const pageScrolls = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight);
const sideways = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollWidth > innerWidth);

/** What scrolls in the card, by its class and name, and how many of those hold another. */
const scrolling = (card: Locator) =>
  card.evaluate((host) => {
    const all = [...host.shadowRoot!.querySelectorAll('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element);
      return (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    });
    return {
      names: all.map((element) => element.getAttribute('aria-label')),
      unnamed: all.filter((element) => element.getAttribute('role') !== 'region').length,
      nested: all.filter((element) => all.some((other) => other !== element && other.contains(element))).length,
    };
  });

async function open(page: Page, params: Parameters<typeof openDemo>[1] = {}) {
  await page.clock.setFixedTime(NOON);
  const card = await openDemo(page, params);
  await loadedMap(card);
  return card;
}

/** Waits until the integration answered the read of the last clean. */
const answered = (lines: () => Promise<string[]>) =>
  expect
    .poll(lines)
    .toContainEqual(expect.stringContaining('answered roborock_dashboard/record'));

test('a last clean without steps keeps its height, the cleans before it at the bottom', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 1250 });
  const lines = await keepLog(page);
  // Its steps come later than the clean itself.
  const card = await open(page, { view: 'panel', state: 'late-timeline' });
  await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
  await answered(lines);
  await expect(card.locator('.zone-details > .last-clean')).toBeVisible();
  await expect(card.locator('.last-steps')).toHaveCount(0);
  // "Before that" stays at the bottom of Details, under the last clean.
  const zone = await box(card.locator('.zone-details'));
  const earlier = await box(card.locator('.zone-details > .previous-cleans'));
  expect(earlier.y + earlier.height).toBeCloseTo(zone.y + zone.height, 0);
  expect(await pageScrolls(page)).toBe(false);
});

test('a cramped Details scrolls as a whole', { tag: '@desktop' }, async ({ page }) => {
  // Clearly inside the band of a window 650 to about 720 px high where the map of
  // 16rem and the head of the last clean leave its steps less than 10rem.
  await page.setViewportSize({ width: 1280, height: 700 });
  const card = await open(page, { view: 'panel', state: 'long-clean' });
  await expect(card.locator('.shell')).toHaveClass('shell wide fixed');
  const zone = card.locator('.zone-details');
  await expect(zone).toHaveClass(/ cramped/);
  // The zone is the one named region there; the last clean does not scroll in it.
  await expect(zone).toHaveAttribute('role', 'region');
  await expect(zone).toHaveAttribute('aria-label', 'Details of the clean');
  await expect(card.locator('.last-clean')).not.toHaveAttribute('role');
  const { names, unnamed, nested } = await scrolling(card);
  expect(names).toEqual(expect.arrayContaining(['Details of the clean']));
  expect(names).not.toContain('Last clean');
  expect([unnamed, nested]).toEqual([0, 0]);
  // The map keeps its 16rem; the whole of the last clean is in reach.
  expect((await box(card.locator('.zone-stage > .map-frame'))).height).toBeGreaterThanOrEqual(256);
  const last = card.locator('.last-steps .step').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await pageScrolls(page)).toBe(false);
  // A higher window gives the steps their room back, and the last clean scrolls again.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(zone).not.toHaveClass(/ cramped/);
  await expect(card.locator('.last-steps')).toHaveAttribute('role', 'region');
});

test('under the next clean the steps keep their floor, or Details scrolls as a whole', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const card = await open(page, { view: 'panel', state: 'schedules' });
  await expect(card.locator('.zone-details > .next-clean')).toBeVisible();
  await expect(card.locator('.last-steps .step').first()).toBeVisible();
  // The side column, then three columns with "Before that" below: down to where Details no longer fits.
  // Then three columns with a last clean without steps, which keeps its own height.
  for (const [width, from, to] of [[1280, 1000, 660], [1440, 1000, 660], [1440, 800, 660]]) {
    const seen = new Set<boolean>();
    if (from === 800) {
      await card.locator('.last-clean').evaluate((last) => last.querySelector('.last-steps')?.remove());
    }
    for (let height = from; height >= to; height -= 20) {
      await page.setViewportSize({ width, height });
      await drawn(page);
      const { cramped, steps, over } = await card.locator('.zone-details').evaluate((zone) => ({
        cramped: zone.classList.contains('cramped'),
        steps: zone.querySelector('.last-steps')?.clientHeight,
        // How far the last clean reaches below its section, or the last section below the zone.
        over: Math.max(
          zone.querySelector('.last-clean')!.lastElementChild!.getBoundingClientRect().bottom -
            zone.querySelector('.last-clean')!.getBoundingClientRect().bottom,
          zone.lastElementChild!.getBoundingClientRect().bottom - zone.getBoundingClientRect().bottom,
        ),
      }));
      seen.add(cramped);
      if (!cramped) {
        if (from === 1000) {
          expect(steps, `the steps at ${width} x ${height}`).toBeGreaterThanOrEqual(160);
        }
        expect(over, `below Details at ${width} x ${height}`).toBeLessThanOrEqual(1);
      }
    }
    expect([...seen], `not cramped, then cramped at ${width}`).toEqual([false, true]);
    expect(await pageScrolls(page)).toBe(false);
  }
});

for (const state of ['idle', 'cleaning'] as const) {
  test(`Polish at 360 px does not scroll sideways, ${state}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const card = await open(page, { lang: 'pl', state });
    await expect(card.locator(state === 'idle' ? '.zone-list .part-station h3' : '.zone-list .part-this-clean h3')).toHaveText(
      state === 'idle' ? 'Stacja' : /^To sprzątanie, od /,
    );
    expect(await sideways(page)).toBe(false);
    expect(await sticking(card)).toEqual([]);
    await shot(card, testInfo, `now-pl-360-${state}`);
  });
}

test('a long value of the Dock wraps beside its label, which stays on one line', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const card = await open(page, { lang: 'pl', state: 'warnings' });
  const row = card.locator('.station dl > div', { hasText: 'Płyn do mycia podłóg' });
  const lines = (cell: Locator) =>
    cell.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
  expect(await lines(row.locator('dt'))).toBe(1);
  expect(await lines(row.locator('dd'))).toBeGreaterThan(1);
  const label = await box(row.locator('dt'));
  const value = await box(row.locator('dd'));
  const section = await box(card.locator('.station'));
  expect(value.x).toBeGreaterThanOrEqual(label.x + label.width);
  expect(value.x + value.width).toBeLessThanOrEqual(section.x + section.width);
});

test('in a fixed view many warnings stay at the top of List and cover no focus', {
  tag: '@desktop',
}, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const card = await open(page, { view: 'panel', state: 'warnings' });
  await expect(card.locator('.shell')).toHaveClass(/ fixed$/);
  const list = card.locator('.zone-list');
  const warnings = list.locator('.now-warnings');
  await expect(warnings.locator('li')).toHaveCount(5);
  await expect(list).not.toHaveClass(/crowded/);
  // They stay at the top while List scrolls under them (by the wheel), opaque.
  const top = await box(warnings);
  const area = await box(list);
  await page.mouse.move(area.x + area.width / 2, area.y + area.height * 0.75);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  await drawn(page);
  expect((await box(warnings)).y).toBeCloseTo(top.y, 0);
  // Walked back with the keyboard from the last stop of List, nothing it reaches
  // is under them, nor outside what List shows.
  await card.evaluate((host) => {
    const stops = host.shadowRoot!.querySelectorAll<HTMLElement>(
      '.zone-list > :not(.now-warnings) :is(button, a[href], [tabindex="0"])',
    );
    stops[stops.length - 1].focus();
  });
  const covered: string[] = [];
  let walked = 0;
  for (; walked < 30; walked++) {
    const seen = await card.evaluate((host) => {
      const active = host.shadowRoot!.activeElement;
      if (!active?.closest('.zone-list > :not(.now-warnings)')) {
        return null;
      }
      const over = host.shadowRoot!.querySelector('.zone-list > .now-warnings')!.getBoundingClientRect();
      const shown = host.shadowRoot!.querySelector('.zone-list')!.getBoundingClientRect();
      const at = active.getBoundingClientRect();
      const under = at.top < over.bottom - 1 && at.bottom > over.top;
      const out = at.top < shown.top - 1 || at.bottom > shown.bottom + 1;
      return under || out ? `${active.className} at ${at.top}${under ? ', under the warnings' : ', out of view'}` : '';
    });
    if (seen === null) {
      break;
    }
    if (seen) {
      covered.push(seen);
    }
    await page.keyboard.press('Shift+Tab');
  }
  expect(walked).toBeGreaterThan(3);
  expect(covered).toEqual([]);
});

// The steps of a running clean scroll in the timeline, or in Details where that
// does not fit (cramped), or with the page on a phone. The user's last scroll
// counts whichever box it was: a box that starts to scroll after a change of
// width starts at the end if the user left the steps there, else at its top. A
// window 684 px high: three columns fit their timeline, the side column does not.
// That holds above 672 px of height, up to 696 px (the header is 40 px high with
// Find the vacuum), and 684 px is in the middle.
test('a change of width keeps where the user left the steps', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 684 });
  await highSteps(page);
  const card = await open(page, { view: 'panel', state: 'more-steps' });
  const steps = card.getByRole('region', { name: 'Timeline', exact: true });
  const details = card.getByRole('region', { name: 'Details of the clean', exact: true });
  /** How far the box is from its end, in px. */
  const below = (region: Locator) =>
    region.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
  /** The user scrolls the box to its end, or by that many px. */
  const scroll = async (region: Locator, by: 'end' | number) => {
    await region.evaluate((element, px) => {
      element.scrollTop = px === null ? element.scrollHeight : element.scrollTop + px;
    }, by === 'end' ? null : by);
    await drawn(page);
  };
  const full = async () => {
    await page.setViewportSize({ width: 1440, height: 684 });
    await expect(card.locator('.shell')).toHaveClass('shell wide full fixed');
    await drawn(page);
    await expect(steps).toHaveCount(1);
    await expect(details).toHaveCount(0);
  };
  const side = async () => {
    await page.setViewportSize({ width: 1184, height: 684 });
    await expect(card.locator('.zone-details')).toHaveClass(/ cramped/);
    await drawn(page);
    await expect(details).toHaveCount(1);
    await expect(steps).toHaveCount(0);
  };
  const top = (region: Locator) => region.evaluate((element) => element.scrollTop);
  const moved: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('the box that scrolls now starts at its top')) {
      moved.push(message.text());
    }
  });
  await full();
  expect(await below(steps)).toBeLessThan(4);
  // Left at the end, each box is at its end; the browser keeps where each was.
  await side();
  await expect.poll(() => below(details)).toBeLessThan(4);
  await full();
  await expect.poll(() => below(steps)).toBeLessThan(4);
  // Scrolled up, the other box, which the browser gives back at its end,
  // starts at its top: from three columns to the side column ...
  await scroll(steps, -200);
  await side();
  await expect.poll(() => top(details)).toBe(0);
  expect(await below(details)).toBeGreaterThan(100);
  // A box that scrolls already stays where the user put it: a few px of width,
  // and a step that arrives while the user is away from the end, move nothing.
  await scroll(details, 50);
  const at = await top(details);
  expect(at).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1180, height: 684 });
  await drawn(page);
  await drawn(page);
  expect(Math.abs((await top(details)) - at)).toBeLessThanOrEqual(1);
  const count = await card.locator('.steps .step').count();
  await page.getByRole('button', { name: 'Next update' }).click();
  await expect(card.locator('.steps .step')).toHaveCount(count + 1);
  await drawn(page);
  expect(Math.abs((await top(details)) - at)).toBeLessThanOrEqual(1);
  // ... and from the side column to three columns.
  await full();
  await expect.poll(() => top(steps)).toBe(0);
  expect(await below(steps)).toBeGreaterThan(100);
  expect(moved).toHaveLength(2);
  // On a phone the page scrolls; back at the end, the other box follows again.
  await page.setViewportSize({ width: 390, height: 684 });
  await expect(card.locator('.shell')).toHaveClass('shell narrow');
  await drawn(page);
  await page.setViewportSize({ width: 1440, height: 684 });
  await full();
  await scroll(steps, 'end');
  await side();
  await expect.poll(() => below(details)).toBeLessThan(4);
});

/** The day and time of each row on one line, which its cell holds without spilling. */
async function expectOneLine(rows: Locator) {
  const fits = await rows.evaluateAll((found) =>
    found.map((row) => {
      const time = row.querySelector('time')!;
      const text = row.querySelector('.record-text')!.getBoundingClientRect();
      const box = time.getBoundingClientRect();
      return [
        box.height < 2 * parseFloat(getComputedStyle(time).lineHeight),
        time.scrollWidth <= time.clientWidth,
        box.right <= text.left + 1,
        // What failed, in the message.
        `${time.textContent}: ${box.height}px high, ${time.scrollWidth} of ${time.clientWidth}px`,
      ];
    }),
  );
  expect(
    fits.map((f) => f.slice(0, 3)),
    fits.map((f) => f[3]).join('; '),
  ).toEqual(fits.map(() => [true, true, true]));
}

test('the cleans before the last one keep the result icon on the right of a long day', async ({
  page,
}) => {
  test.slow(); // It opens the page for every day it looks at.
  await page.setViewportSize({ width: 320, height: 700 });
  // A week of days, so that every weekday is a day of one of the rows, the widest
  // ones (Polish Sunday, English Wednesday) included.
  const seen: Record<string, string[]> = { pl: [], en: [] };
  for (const lang of ['pl', 'en'] as const) {
    // And the widest month in English, with a weekday and as a day of last year.
    const september = lang === 'en' ? ['2026-10-01', '2026-10-02', '2026-10-03', '2027-01-02'] : [];
    for (const day of [15, 16, 17, 18, 19, 20, 21].map((one) => `2026-06-${one}`).concat(september)) {
      await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
      const card = await openDemo(page, { state: 'idle', lang });
      await loadedMap(card);
      const rows = card.locator('.previous-clean');
      await expect(rows).toHaveCount(3);
      seen[lang].push(...(await rows.locator('time').allTextContents()));
      await expectOneLine(rows);
    }
  }
  expect(seen.pl.some((text) => text.startsWith('nd '))).toBe(true);
  expect(seen.en.some((text) => text.startsWith('Wed '))).toBe(true);
  expect(seen.en.some((text) => text.startsWith('Wed 30 Sept'))).toBe(true);
  expect(seen.en.some((text) => / 2026, /.test(text))).toBe(true);
  const card = await open(page, { state: 'idle', lang: 'pl' });
  const rows = card.locator('.previous-clean');
  await expect(rows).toHaveCount(3);
  await expectOneLine(rows);
  const place = await rows.evaluateAll((found) =>
    found.map((row) => {
      const when = row.querySelector('time')!.getBoundingClientRect();
      const what = row.querySelector('.record-text')!.getBoundingClientRect();
      const state = row.querySelector('.record-state')!.getBoundingClientRect();
      const time = row.querySelector('time')!;
      return [
        Math.round(state.right - row.getBoundingClientRect().right),
        what.left >= when.right - 1,
        state.left >= what.right - 1,
        // The day and time on one line that fits its cell.
        when.height < 2 * parseFloat(getComputedStyle(time).lineHeight),
        time.scrollWidth <= time.clientWidth,
      ];
    }),
  );
  // The icon at the right edge, after the day and time and the text, the time on one line.
  expect(place).toEqual(place.map(() => [0, true, true, true, true]));
  // The texts line up, whatever the width of each day.
  const lefts = await rows.locator('.record-text').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().left));
  expect(new Set(lefts.map(Math.round)).size).toBe(1);
});

test('on a phone the action buttons sit right under the map and are not covered', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await open(page, { state: 'cleaning' });
  const map = await box(card.locator('.map-frame').first());
  const row = card.locator('.control-row');
  const place = await box(row);
  // Right under the map, before "This clean", and as wide as the card.
  expect(place.y).toBeGreaterThanOrEqual(map.y + map.height);
  expect(place.y - (map.y + map.height)).toBeLessThanOrEqual(24);
  expect(place.y).toBeLessThan((await box(card.locator('.part-this-clean'))).y);
  // Each button is what a touch at its middle hits, and none is shorter than 44 px.
  // The pills of This clean are 40 px, as those of the Dock (below).
  for (const control of await card.locator('.control').all()) {
    // The pills stand below the fold: a point outside the window hits nothing.
    await control.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await box(control);
    const pill = await control.evaluate((button) => button.classList.contains('station-action'));
    expect(height).toBeGreaterThanOrEqual(pill ? 40 : 44);
    const hit = await control.evaluate(
      (button, [px, py]) => {
        const top = (button.getRootNode() as ShadowRoot).elementFromPoint(px, py);
        return top === button || button.contains(top);
      },
      [x + width / 2, y + height / 2],
    );
    expect(hit).toBe(true);
  }
  expect(await sideways(page)).toBe(false);
});

test('the station buttons are 40 px high on a phone and a wide card, uncovered, and keep the focus when one turns into Stop', async ({
  page,
}) => {
  const card = await openDemo(page, { state: 'idle' });
  const buttons = card.locator('.station-action');
  await expect(buttons).toHaveCount(3);
  for (const narrow of [false, true]) {
    if (narrow) {
      await setNarrow(page, card);
    }
    for (const control of await buttons.all()) {
      await control.scrollIntoViewIfNeeded();
      // Not the 52 px of the phone's Clean, and so on one line.
      expect((await box(control)).height).toBe(40);
      // What a touch at its middle hits is the button, once the scroll has settled.
      await expect
        .poll(() =>
          control.evaluate((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            const top = (button.getRootNode() as ShadowRoot).elementFromPoint(x + width / 2, y + height / 2);
            return top === button || button.contains(top);
          }),
        )
        .toBe(true);
    }
    expect(await sideways(page)).toBe(false);
  }
  // Drying is on in this state: Stop drying; Wash the mop turns into its Stop on a tap.
  await expect(buttons.nth(2)).toHaveText('Stop drying');
  await buttons.nth(1).click();
  await expect(buttons.nth(1)).toHaveText('Stop washing');
  await expect(buttons.nth(1)).toBeFocused();
});

test('the setting options wrap in the medium List, 40 px high and uncovered', { tag: '@desktop' }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1000 });
  const card = await openDemo(page, { state: 'settings' });
  await expect(card.locator('.shell')).toHaveClass(/\bmedium\b/);
  // Vacuum offers five suctions, more than a List of 280 px holds on one line.
  await card.locator('button.setting-row', { hasText: 'Mode' }).click();
  // The mode is only the way there: its chips are not what this measures.
  await card.locator('.setting-option', { hasText: /^Vacuum$/ }).dispatchEvent('click');
  const suction = card.locator('button.setting-row', { hasText: 'Suction' });
  await expect(suction).not.toHaveAttribute('aria-disabled', 'true');
  await suction.click();
  const chips = card.locator('.setting-choice .setting-option');
  await expect(chips).toHaveText(['Quiet', 'Balanced', 'Turbo', 'Max', 'MAX+']);
  const choice = await box(card.locator('.setting-choice'));
  const tops = new Set<number>();
  for (const chip of await chips.all()) {
    await chip.scrollIntoViewIfNeeded();
    const place = await box(chip);
    tops.add(Math.round(place.y - (await box(card.locator('.setting-choice'))).y));
    expect(place.height).toBeGreaterThanOrEqual(40);
    // Inside the choice, not cut at its side.
    expect(place.x + place.width).toBeLessThanOrEqual(choice.x + choice.width + 1);
    // What a click at its middle hits is the chip.
    const hit = await chip.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const top = (button.getRootNode() as ShadowRoot).elementFromPoint(x + width / 2, y + height / 2);
      return top === button || button.contains(top);
    });
    expect(hit).toBe(true);
  }
  // They wrap onto a second line instead of shrinking or running out of the box.
  expect(tops.size).toBeGreaterThan(1);
  // The buttons of Clean come below the open row, in List.
  const buttons = await box(card.locator('.control-row'));
  expect(buttons.y).toBeGreaterThanOrEqual(choice.y + choice.height);
  expect(await sideways(page)).toBe(false);
});

test('the find button takes a click with a long state in the header, which it does not touch', async ({ page }) => {
  const card = await open(page, { state: 'unfinished' });
  const find = card.getByRole('button', { name: 'Find the vacuum' });
  const pill = card.locator('header .state-pill');
  await expect(pill).toHaveText('Charging · clean unfinished');
  const button = await box(find);
  // What a click at its centre lands on is the button, not something over it.
  const hit = await find.evaluate(
    (node, [x, y]) => node.contains((node.getRootNode() as ShadowRoot).elementFromPoint(x, y)),
    [button.x + button.width / 2, button.y + button.height / 2],
  );
  expect(hit).toBe(true);
  const [header, state, battery] = [
    await box(card.locator('header')),
    await box(pill),
    await box(card.locator('header .battery')),
  ];
  for (const one of [button, battery]) {
    expect(one.x).toBeGreaterThanOrEqual(header.x);
    expect(one.x + one.width).toBeLessThanOrEqual(header.x + header.width);
    expect(one.y + one.height).toBeLessThanOrEqual(header.y + header.height);
    // Beside the pill, or on a phone above it.
    expect(one.x >= state.x + state.width || one.y + one.height <= state.y).toBe(true);
  }
});

// On a phone the state has a row to itself, so nothing below the header moves when it changes. One that is
// longer than the whole row is cut on the screen only.
test('the header of a phone is as high in every state, in both languages @phone', async ({ page }) => {
  test.slow(); // It opens the page for every state and language.
  const seen: string[] = [];
  for (const lang of ['en', 'pl'] as const) {
    for (const state of ['idle', 'unfinished', 'dock-work', 'error-open', 'long-room'] as const) {
      const card = await open(page, { state, lang });
      const text = card.locator('header .pill-text');
      await expect(card.locator('header .battery')).toBeVisible();
      if (state === 'unfinished') {
        // It charges: this height is that of a header whose battery has the bolt beside it.
        await expect(card.locator('header .battery-charging')).toBeVisible();
      }
      if (state === 'long-room') {
        await expect(text).toContainText('wardrobe');
        await expect(card.locator('header .state-pill')).toHaveAttribute('title', (await text.textContent())!);
      }
      for (const width of [288, 328, 358, 398]) {
        await setWidth(page, width);
        await drawn(page);
        const { height } = await box(card.locator('header'));
        const cut = await text.evaluate((element) => element.scrollWidth > element.clientWidth);
        // Beside the long room only the longest state in Polish may be cut, on the smallest phone (320px):
        // it just fits in the font of WebKit and not in that of Chromium.
        const either = lang === 'pl' && state === 'unfinished' && width === 288;
        if (height !== 60 || (!either && cut !== (state === 'long-room'))) {
          seen.push(`${lang} ${state} ${width}: ${height}px, ${cut ? 'cut' : 'whole'}`);
        }
      }
    }
  }
  expect(seen).toEqual([]);
});

// Without what the browser remembers the frame is 4:3 until the picture is there, and all
// below it moves as it comes.
test('what stands below the map keeps its place as the picture of a known map loads', { tag: '@phone' }, async ({ page }) => {
  await open(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/map-*.png*', async (route) => {
    if (route.request().resourceType() === 'image') {
      await held;
    }
    await route.continue();
  });
  const card = await openDemo(page, { state: 'map-picture' }, { wait: false });
  const image = card.locator('img.map');
  await card.locator('.map-view').scrollIntoViewIfNeeded();
  await expect(image).toBeAttached();
  /** Where the first section below the map stands under the top of the map. */
  const below = () =>
    card.evaluate((host) => {
      const root = host.shadowRoot!;
      const map = root.querySelector('.map-frame')!.getBoundingClientRect();
      const tops = [...root.querySelectorAll('section')].map((one) => one.getBoundingClientRect().top).filter((top) => top >= map.bottom);
      return { gap: Math.round(Math.min(...tops) - map.top), height: Math.round(map.height) };
    });
  const before = await below();
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(0);
  release();
  await loadedMap(card);
  expect(before.height).toBeGreaterThan(100);
  expect(await below()).toEqual(before);
});
