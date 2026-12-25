// Puts each board of docs/design/card beside the card demo in the board's state,
// at the board's size, in the light and the dark theme, and saves each pair as
// one PNG. A tool to look at, not a test: a difference never fails it; only a
// board or a demo state that cannot be rendered does.
// Run by scripts/wsl_mockup_guard.sh in the Playwright container, from the card
// folder of the e2e build, whose node_modules has Playwright:
//   node mockup_guard.mjs --demo URL --boards DIR --out DIR [board ...]
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

// The demo dates its cleans and photos from now: with the time fixed, so are
// the dates and times it shows (an evening, as on the boards).
const NOW = new Date('2026-12-07T19:30:00Z');
// The boards ask for Roboto, which Home Assistant serves to the card itself; the
// demo page asks for it but has none, so it gets the same stylesheet.
const ROBOTO = 'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap';
// The demo's own bar: the header of Home Assistant's panel view (56 px) holding
// the switches. The panel view sizes the card below it, so it stays and is cut
// off the picture; in the card view it is hidden.
const HEADER = 56;
const PHONE = { width: 390, height: 844 };
// A card view with a width of its own (a card in a section of a dashboard on a
// desktop): the window is this high unless the shot says otherwise, and the page
// holds the card with the 16 px that the demo's body keeps around it.
const SECTION_WINDOW = 900;
const PAGE_PADDING = 16;
// What shows that a tab has its content.
const TAB_READY = { Now: '.zones', History: '.record', Photos: '.photo-tile' };
const TIMEOUT = 15_000;
// Between two clicks of a shot: past the 500 ms (QUICK of the viewer) in which a
// click right after the viewer opened is ignored.
const CLICK_GAP = 600;

/** The selectors a shot clicks, in order: its `click` is one string or a list. */
const clicksOf = (shot) => [shot.click ?? []].flat();
const THEMES = ['light', 'dark'];

function parseArgs(argv) {
  const options = { names: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['--demo', '--boards', '--out'].includes(arg)) {
      options[arg.slice(2)] = argv[(i += 1)];
    } else {
      options.names.push(basename(arg).replace(/\.html$/, ''));
    }
  }
  for (const name of ['demo', 'boards', 'out']) {
    if (!options[name]) {
      throw new Error(`--${name} is missing`);
    }
  }
  return options;
}

/** Two frames, so that the card has drawn what it was told. */
const drawn = (page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

/** Waits for the demo server, which the shell script started just before. */
async function waitForDemo(url) {
  const until = Date.now() + 120_000;
  for (;;) {
    try {
      if ((await fetch(url)).ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    if (Date.now() > until) {
      throw new Error(`the demo did not answer at ${url}`);
    }
    await new Promise((done) => setTimeout(done, 500));
  }
}

/**
 * Text on a board that is cut off or runs out of its box, and buttons or pills
 * whose label wraps: what an English label longer than the Polish one can do.
 */
function boardTextProblems(page) {
  return page.evaluate(() => {
    const found = [];
    const text = (element) =>
      [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
    for (const element of document.body.querySelectorAll('*')) {
      const own = text(element);
      if (!own) {
        continue;
      }
      const style = getComputedStyle(element);
      const label = own.length > 40 ? `${own.slice(0, 40)}…` : own;
      if (style.overflowX !== 'visible' && element.scrollWidth > element.clientWidth + 1) {
        found.push(`cut off: "${label}"`);
        continue;
      }
      const box = element.getBoundingClientRect();
      // What a box that scrolls holds beyond its edge can be scrolled to.
      for (let up = element.parentElement; up && up !== document.body; up = up.parentElement) {
        const overflow = getComputedStyle(up).overflowX;
        if (overflow === 'hidden' || overflow === 'clip') {
          const limit = up.getBoundingClientRect();
          if (box.right > limit.right + 1 || box.left < limit.left - 1) {
            found.push(`runs out of its box: "${label}"`);
          }
          break;
        }
        if (overflow !== 'visible') {
          break;
        }
      }
      const pill =
        element.tagName === 'BUTTON' ||
        parseFloat(style.borderRadius) >= Math.min(box.height / 2, 999) - 1;
      if (pill) {
        // The lines of the element's own text, not of the icons beside it.
        const tops = [];
        for (const node of element.childNodes) {
          if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
            const range = document.createRange();
            range.selectNodeContents(node);
            tops.push(...[...range.getClientRects()].map((rect) => rect.top));
          }
        }
        if (tops.length && Math.max(...tops) - Math.min(...tops) > 4) {
          found.push(`wraps in a button or pill: "${label}"`);
        }
      }
    }
    return [...new Set(found)];
  });
}

/** The board's root element at its own size: drawn dark only, so taken once. */
async function renderBoard(browser, boardsDir, board) {
  const context = await browser.newContext({
    viewport: { width: board.width, height: board.height ?? PHONE.height },
    deviceScaleFactor: 1,
  });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(boardsDir, board.file)).href, { timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const root = page.locator('body > div').first();
    const size = await root.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { width: Math.round(width), height: Math.round(height) };
    });
    const notes = await boardTextProblems(page);
    if (size.width !== board.width || (board.height && size.height !== board.height)) {
      notes.push(
        `size ${size.width}×${size.height}, boards.json says ${board.width}×${board.height ?? 'auto'}`,
      );
    }
    return { png: await root.screenshot(), size, notes };
  } finally {
    await context.close();
  }
}

/** The images of the card in view have loaded: the map, a photo. */
const imagesLoaded = () => {
  const host = document.querySelector('roborock-dashboard-card');
  if (!host?.shadowRoot) {
    return false;
  }
  const images = [];
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (element.tagName === 'IMG') {
        images.push(element);
      }
      if (element.shadowRoot) {
        walk(element.shadowRoot);
      }
    }
  };
  walk(host.shadowRoot);
  return images
    .filter((image) => {
      const box = image.getBoundingClientRect();
      return box.width > 0 && box.top < innerHeight && box.bottom > 0;
    })
    .every((image) => image.complete);
};

/** The demo in one shot's state and theme, at the given size. */
async function renderDemo(browser, demoUrl, shot, theme, width, height) {
  const cardView = shot.view === 'card';
  // A card view of a given width is a desktop window, not a phone.
  const section = cardView && shot.width !== undefined;
  const phone = cardView && !section;
  const context = await browser.newContext({
    viewport: section
      ? { width: width + 2 * PAGE_PADDING, height }
      : { width, height: phone ? height : height + HEADER },
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'UTC',
    isMobile: phone,
    hasTouch: phone,
  });
  const notes = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => notes.push(`page error: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        notes.push(`console error: ${message.text()}`);
      }
    });
    await page.clock.setFixedTime(NOW);
    const query = new URLSearchParams({
      state: shot.state,
      lang: 'en',
      theme,
      width: '100%',
      view: shot.view,
    });
    await page.goto(`${demoUrl}/?${query}`);
    await page.addStyleTag({ url: ROBOTO }).catch(() => notes.push('Roboto could not be loaded'));
    if (cardView) {
      await page.addStyleTag({ content: '.bar { display: none; }' });
    }
    // A card of its own width needs no rule for it: the demo writes the width of
    // its address (100%) into the inline style of `#stage`, which wins over any
    // style sheet, so the viewport (width + 2 * PAGE_PADDING) sets the width.
    const card = page.locator('roborock-dashboard-card');
    await card.locator(TAB_READY.Now).waitFor({ timeout: TIMEOUT });
    // The demo keeps its default for a value it does not have and writes what it
    // applied back into the address (applyLook of card/demo/main.ts): a value
    // that did not come back is a state, view or theme the demo lacks.
    const applied = new URL(page.url()).searchParams;
    for (const [name, value] of query) {
      if (applied.get(name) !== value) {
        throw new Error(`demo has no ${name} "${value}"`);
      }
    }
    if (shot.tab) {
      await card.getByRole('navigation').getByRole('button', { name: shot.tab, exact: true }).click();
      await card.locator(TAB_READY[shot.tab] ?? 'nav').first().waitFor({ timeout: TIMEOUT });
    }
    // One selector, or a list clicked in order. The viewer ignores a click that
    // comes right after it opened, so a second click waits past that.
    for (const [index, selector] of clicksOf(shot).entries()) {
      if (index > 0) {
        await page.waitForTimeout(CLICK_GAP);
      }
      await card.locator(selector).click();
    }
    if (shot.wait) {
      await card.locator(shot.wait).first().waitFor({ timeout: TIMEOUT });
    }
    await page
      .waitForFunction(imagesLoaded, null, { timeout: TIMEOUT })
      .catch(() => notes.push('an image in view did not load'));
    await page.evaluate(() => document.fonts.ready);
    await drawn(page);
    // A card of its own width is taken alone at its full height: the page around
    // it is the board's.
    const png = section
      ? await card.screenshot()
      : phone
        ? await page.screenshot({ fullPage: true })
        : await page.screenshot({ clip: { x: 0, y: HEADER, width, height } });
    return { png, notes };
  } finally {
    await context.close();
  }
}

const escape = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The pictures side by side, each under its label, in one page screenshot. */
async function compose(browser, columns, banner) {
  const gap = 32;
  const width = columns.reduce((sum, column) => sum + column.width, 0) + gap * (columns.length + 1);
  const context = await browser.newContext({ viewport: { width, height: 600 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    const html = `<!doctype html><html><head><style>
      body { margin: 0; padding: ${gap}px; background: #3a3a3a; color: #f2f2f2;
        font: 16px/1.4 system-ui, sans-serif; }
      .banner { margin: 0 0 16px; font-size: 18px; font-weight: 600; }
      .banner small { display: block; font-weight: 400; color: #ffd27a; }
      .row { display: flex; gap: ${gap}px; align-items: flex-start; }
      figure { margin: 0; }
      figcaption { margin-bottom: 8px; font-weight: 600; }
      figcaption small { display: block; font-weight: 400; color: #c8c8c8; }
      img { display: block; outline: 1px dashed #8a8a8a; }
    </style></head><body>
      <div class="banner">${banner.map(escape).join('<small>')}</div>
      <div class="row">${columns
        .map(
          (column) => `<figure style="width:${column.width}px">
            <figcaption>${escape(column.label)}<small>${escape(column.detail)}</small></figcaption>
            <img src="data:image/png;base64,${column.png.toString('base64')}" width="${column.width}">
          </figure>`,
        )
        .join('')}</div></body></html>`;
    await page.setContent(html);
    await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
    return await page.screenshot({ fullPage: true });
  } finally {
    await context.close();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const boardsDir = resolve(options.boards);
  const { boards } = JSON.parse(await readFile(join(boardsDir, 'boards.json'), 'utf8'));
  const known = new Map(boards.map((board) => [board.file.replace(/\.html$/, ''), board]));
  const unknown = options.names.filter((name) => !known.has(name));
  if (unknown.length) {
    throw new Error(`no such board: ${unknown.join(', ')} (known: ${[...known.keys()].join(', ')})`);
  }
  const chosen = options.names.length ? options.names.map((name) => known.get(name)) : boards;

  const browser = await chromium.launch();
  const failed = [];
  const report = [];
  try {
    await waitForDemo(options.demo);
    // The first visit lets Vite prepare the card's modules; a page that it
    // reloads for that would lose the steps of a shot.
    await renderDemo(browser, options.demo, { state: 'cleaning', view: 'panel' }, 'dark', 1440, 900);
    for (const board of chosen) {
      const name = board.file.replace(/\.html$/, '');
      try {
        const drawnBoard = await renderBoard(browser, boardsDir, board);
        const notes = drawnBoard.notes.map((note) => `board: ${note}`);
        const boardColumn = {
          label: `Board ${board.file}`,
          detail: `${board.title}; ${drawnBoard.size.width}×${drawnBoard.size.height}; drawn dark only`,
          width: drawnBoard.size.width,
          png: drawnBoard.png,
        };
        const banner = [`${board.title} (${name})`];
        if (board.later) {
          banner.push(`Later stage, not compared: ${board.later}`);
        }
        for (const theme of THEMES) {
          const columns = [boardColumn];
          if (!board.demo) {
            boardColumn.detail += board.stage === 'later' ? '; later stage, no demo state' : '; no demo state';
          } else {
            for (const shot of board.demo) {
              const phone = shot.view === 'card';
              const section = phone && shot.width !== undefined;
              const width = shot.width ?? (phone ? PHONE.width : board.width);
              const height = section
                ? (shot.window ?? SECTION_WINDOW)
                : phone
                  ? PHONE.height
                  : board.height;
              const demo = await renderDemo(browser, options.demo, shot, theme, width, height);
              notes.push(...demo.notes.map((note) => `demo ${theme} ${shot.state}: ${note}`));
              const steps = [shot.tab && `tab ${shot.tab}`, ...clicksOf(shot).map((click) => `click ${click}`)]
                .filter(Boolean)
                .join(', ');
              columns.push({
                label: `Demo ${shot.state}, ${shot.view} view, ${theme}`,
                detail: `${width}${phone ? ' wide, full height' : `×${height}`}${section ? `; the card alone, in a window ${height} high` : ''}${steps ? `; ${steps}` : ''}`,
                width,
                png: demo.png,
              });
            }
          }
          const png = await compose(browser, columns, banner);
          const path = join(options.out, board.demo ? `${name}-${theme}.png` : `${name}.png`);
          await writeFile(path, png);
          if (!board.demo) {
            // A board alone is the same picture in both themes.
            break;
          }
        }
        const unique = [...new Set(notes)];
        report.push(`${name}: ${board.demo ? board.demo.map((shot) => shot.state).join(' + ') : 'board alone'}`);
        report.push(...unique.map((note) => `  ${note}`));
        console.log(`rendered ${name}${unique.length ? ` (${unique.length} notes)` : ''}`);
      } catch (error) {
        failed.push(name);
        report.push(`${name}: NOT RENDERED: ${error.message.split('\n')[0]}`);
        console.log(`could not render ${name}: ${error.message.split('\n')[0]}`);
      }
    }
  } finally {
    await browser.close();
  }
  await writeFile(join(options.out, 'notes.txt'), `${report.join('\n')}\n`);
  console.log(`\n${report.join('\n')}`);
  if (failed.length) {
    console.log(`not rendered: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
}

await main();
