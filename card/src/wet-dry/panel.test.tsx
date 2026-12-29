import asleep from '../../../tests/fixtures/websocket/wet_dry_asleep.json';
import basic from '../../../tests/fixtures/websocket/wet_dry_basic.json';
import cleaning from '../../../tests/fixtures/websocket/wet_dry_cleaning.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import drying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import offline from '../../../tests/fixtures/websocket/wet_dry_offline.json';
import { createTranslator } from '../i18n';
import { act } from 'preact/test-utils';
import { onTestFinished } from 'vitest';
import { fakeConnection, fakeHass, mount, settle, stubWidth, texts } from '../testing/fake-hass';
import { WetDryShell } from './panel';

const DEVICE = 'device-1';
const PHONE = 390;
const MEDIUM = 900;
const WIDE = 1440;

let debug: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
  stubWidth(PHONE);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The card once the integration sent this. */
async function shown(raw: object, width = PHONE, language = 'en'): Promise<HTMLElement> {
  stubWidth(width);
  const fake = fakeConnection();
  const hass = fakeHass({ connection: fake.connection, language, devices: { [DEVICE]: { identifiers: [], name: 'F25 Ultra' } } });
  const root = await mount(<WetDryShell hass={hass} device={DEVICE} panel={false} t={createTranslator(language)} />);
  await settle(() => fake.subscriptions[0].send(raw));
  return root;
}

const titles = (root: ParentNode) => texts(root, '.section-title');
const section = (root: ParentNode, title: string) =>
  [...root.querySelectorAll('section')].find((one) => one.querySelector('.section-title')?.textContent === title) ?? null;
/** What the drawing has: the ground, the brush at work, the air, grey. */
const drawing = (root: ParentNode) =>
  ['.wet-dry-dock', '.wet-dry-floor', '.wet-dry-brush.works', '.wet-dry-air', '.wet-dry-drawing.away'].filter((part) => root.querySelector(part));
const pill = (root: ParentNode) => {
  const chip = root.querySelector('.state-pill');
  return chip && [chip.textContent, chip.classList.contains('chip-primary') ? 'primary' : 'neutral', chip.querySelector('.chip-dot')!.classList.contains('success')];
};
/** Nothing in the card may be tapped. */
const tappable = (root: ParentNode) => [...root.querySelectorAll('button, a, input, [role="button"], [tabindex]')];

const PARTS = 'Parts';
const run = (kind: string, more: object = {}) => ({ kind, percent: null, minutes_left: null, estimate: false, at: null, drying: null, ...more });

describe('the states of a wet-dry vacuum', () => {
  it.each<[string, object, [string, string, boolean], string[], string[]]>([
    ['docked', docked, ['Docked', 'neutral', true], ['.wet-dry-dock'], ['Dock', 'Clean', 'Last clean', PARTS]],
    ['cleaning', cleaning, ['Cleaning', 'primary', false], ['.wet-dry-floor', '.wet-dry-brush.works'], [expect.stringMatching(/^This clean, since \d+:\d\d$/), 'Timeline', PARTS]],
    ['off the dock in a clean', { ...cleaning, phase: 'off_dock', code: 2 }, ['Paused', 'neutral', false], ['.wet-dry-floor'], [expect.stringMatching(/^This clean/), 'Timeline', PARTS]],
    ['off the dock without one', { ...docked, phase: 'off_dock', code: 2 }, ['Off the dock', 'neutral', false], ['.wet-dry-floor'], ['Clean', 'Last clean', PARTS]],
    ['self-cleaning', { ...drying, phase: 'self_cleaning', code: 4, run: run('self_clean') }, ['Self-cleaning', 'primary', false], ['.wet-dry-dock', '.wet-dry-brush.works'], ['Dock', 'Last clean', PARTS]],
    ['self-clean paused', { ...drying, phase: 'self_clean_paused', code: 13, run: run('self_clean') }, ['Self-clean paused', 'primary', false], ['.wet-dry-dock'], ['Dock', 'Last clean', PARTS]],
    ['drying', drying, ['Docked · drying', 'neutral', true], ['.wet-dry-dock', '.wet-dry-brush.works', '.wet-dry-air'], ['Dock', 'Last clean', PARTS]],
    ['scheduled', { ...docked, phase: 'scheduled', code: 12 }, ['Scheduled', 'neutral', false], [], ['Dock', 'Clean', 'Last clean', PARTS]],
    ['by hand', { ...docked, phase: 'handheld', code: 14 }, ['Handheld vacuuming', 'primary', false], [], ['Last clean', PARTS]],
    ['combo', { ...docked, phase: 'combo', code: 15 }, ['Combo mode', 'primary', false], [], ['Last clean', PARTS]],
    ['an unknown state', { ...docked, phase: 'unknown', code: 77 }, ['Unknown state (code 77)', 'neutral', false], [], ['Last clean', PARTS]],
  ])('%s', async (_, raw, head, parts, sections) => {
    const root = await shown(raw);
    expect(pill(root)).toEqual(head);
    expect(drawing(root)).toEqual(parts);
    expect(titles(root)).toEqual(sections);
    expect(tappable(root)).toEqual([]);
    expect(root.querySelector('.header-below')).toBeNull();
  });

  it('says how the last drying ended and what the dock does after a clean', async () => {
    const dock = section(await shown(docked), 'Dock')!;
    expect(texts(dock, 'dt, dd')).toEqual(['Dried', expect.stringMatching(/^at \d+:\d\d$/)]);
    expect(texts(dock, '.wet-dry-set-name')).toEqual(['Dock program']);
    expect(texts(dock, '.wet-dry-set-value')).toHaveLength(1);
    expect(dock.querySelector('.progress-bar')).toBeNull();
  });

  it('dries with the percent and its bar, and without the program', async () => {
    const dock = section(await shown(drying), 'Dock')!;
    expect(texts(dock, 'dt, dd')).toEqual(['Fast drying', '42%, about 3 min left']);
    expect(dock.querySelector<HTMLElement>('.progress-bar')!.style.getPropertyValue('--done')).toBe('0.42');
    expect(dock.querySelector('.wet-dry-set')).toBeNull();
  });

  it('dries without a bar where the vacuum gives no percent', async () => {
    const left = { ...drying, run: run('drying', { minutes_left: 80, drying: { kind: 'minutes', minutes: 120 } }) };
    const dock = section(await shown(left), 'Dock')!;
    expect(texts(dock, 'dt, dd')).toEqual(['Drying, 2 h', '1 h 20 min left']);
    expect(dock.querySelector('.progress-bar')).toBeNull();
  });

  it('keeps the program of the dock through a self-clean', async () => {
    const dock = section(await shown({ ...drying, phase: 'self_cleaning', code: 4, run: run('self_clean') }), 'Dock')!;
    expect(texts(dock, 'dt')).toHaveLength(1);
    expect(texts(dock, '.wet-dry-set-name')).toEqual(['Dock program']);
  });

  it('tells the mode, the time and the settings of a clean that goes on', async () => {
    const clean = section(await shown(cleaning), titles(await shown(cleaning))[0])!;
    expect(texts(clean, '.this-clean-headline > span')).toEqual(['Auto', '2 min']);
    expect(texts(clean, '.stat').map((tile) => tile.replace(/\s/g, ''))).toEqual([expect.stringMatching(/^Suction/), expect.stringMatching(/^Water/)]);
  });

  it('leaves out of it what is not known, and the settings that cannot be chosen', async () => {
    const bare = { ...cleaning, model: { ...cleaning.model, adjustable: false }, session: { ...cleaning.session, mode: null, seconds: null } };
    const root = await shown(bare);
    expect(root.querySelector('.this-clean')).not.toBeNull();
    expect(root.querySelector('.this-clean-headline, .stat')).toBeNull();
    // With no start either there is nothing to say.
    expect((await shown({ ...bare, session: { ...bare.session, start_unknown: true } })).querySelector('.this-clean')).toBeNull();
    const one = await shown({ ...cleaning, session: { ...cleaning.session, water: null } });
    expect(texts(one, '.stat')).toHaveLength(1);
  });

  it('counts the time of the clean anew as Home Assistant draws the card again', async () => {
    const fake = fakeConnection();
    const at = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const draw = () => <WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} t={createTranslator('en')} />;
    const root = await mount(draw());
    await settle(() => fake.subscriptions[0].send(cleaning));
    const before = texts(root, '.this-clean-share')[0];
    at.mockReturnValue(1000 + 5 * 60_000);
    await mount(draw(), root);
    expect([before, texts(root, '.this-clean-share')[0]]).toEqual(['2 min', '7 min']);
    expect(fake.subscriptions).toHaveLength(1);
  });
});

describe('the timeline of a clean that goes on', () => {
  const AT = cleaning.session.start;
  const open = {
    ...cleaning,
    now: AT + 195,
    last_seen: AT + 195,
    session: { ...cleaning.session, seconds: 180, lifted: AT - 60, pauses: [{ start: AT + 120, end: AT + 135 }] },
  };
  const rows = (root: ParentNode) =>
    [...section(root, 'Timeline')!.querySelectorAll('.step')].map((step) => [
      step.querySelector('time')?.getAttribute('datetime') ?? null,
      step.querySelector('.step-label')!.textContent,
      step.querySelector('.step-detail')?.textContent ?? null,
    ]);
  const at = (seconds: number) => new Date(seconds * 1000).toISOString();

  it('lists the lifting, each cleaning and each pause, without the mode that is told above', async () => {
    expect(rows(await shown(open))).toEqual([
      [at(AT - 60), 'Lifted off the dock', null],
      [at(AT), 'Cleaning, 2 min', null],
      [at(AT + 120), 'Paused, 15 s', null],
      [at(AT + 135), 'Cleaning, 1 min so far', null],
    ]);
  });

  it('is paused in the head while the vacuum is off the dock', async () => {
    const paused = {
      ...open,
      phase: 'off_dock',
      code: 2,
      session: { ...open.session, seconds: 120, lifted: null, pauses: [{ start: AT + 120, end: null }] },
    };
    const root = await shown(paused);
    expect(pill(root)).toEqual(['Paused', 'neutral', false]);
    expect(rows(root).map(([, label]) => label)).toEqual(['Cleaning, 2 min', 'Paused, 1 min so far']);
  });

  it('has one step for a clean without a pause, and none in the dock', async () => {
    const whole = { ...cleaning, session: { ...cleaning.session, lifted: null, pauses: [] } };
    expect(rows(await shown(whole))).toEqual([[at(AT), 'Cleaning, 2 min so far', null]]);
    expect(section(await shown(docked), 'Timeline')).toBeNull();
  });
});

describe('the column of the timeline', () => {
  const AT = cleaning.session.start;
  const paused = (count: number) => ({
    ...cleaning,
    session: {
      ...cleaning.session,
      pauses: Array.from({ length: count }, (_, index) => ({ start: AT + 10 * index, end: AT + 10 * index + 5 })),
    },
  });

  /** The column of the cleans scrolls on its own; the timeline ends `end()` px down its content. */
  function stubScroll(end: () => number) {
    let top = 0;
    const set = vi.fn((value: number) => {
      top = value;
    });
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get: () => top, set });
    onTestFinished(() => {
      if (descriptor) {
        Object.defineProperty(Element.prototype, 'scrollTop', descriptor);
      } else {
        delete (Element.prototype as { scrollTop?: number }).scrollTop;
      }
    });
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const bottom = this.matches('.wet-dry-timeline') ? end() - top : 0;
      return { top: 0, bottom, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 } as DOMRect;
    });
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((found, pseudo) =>
      found.matches('.zone-details') ? ({ overflowY: 'auto' } as CSSStyleDeclaration) : real.call(window, found, pseudo),
    );
    return {
      set,
      /** The user scrolls there. */
      async to(root: ParentNode, place: number) {
        top = place;
        await act(() => {
          root.querySelector('.zone-details')!.dispatchEvent(new Event('scroll'));
        });
      },
    };
  }

  it.each([MEDIUM, WIDE])('follows the newest step until the user scrolls away, at %i', async (width) => {
    let end = 600;
    const box = stubScroll(() => end);
    stubWidth(width);
    const fake = fakeConnection();
    const root = await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} t={createTranslator('en')} />);
    const send = (raw: object) => settle(() => fake.subscriptions[0].send(raw));
    await send(paused(1));
    // To the end of the timeline, not to the cleans before below it.
    expect(box.set.mock.calls).toEqual([[400]]);
    end = 700;
    await send(paused(2));
    expect(box.set.mock.calls).toEqual([[400], [500]]);
    await box.to(root, 50);
    end = 800;
    await send(paused(3));
    expect(box.set).toHaveBeenCalledTimes(2);
    await box.to(root, 600);
    end = 900;
    await send(paused(4));
    expect(box.set).toHaveBeenLastCalledWith(700);
    // The clean is over: the last clean comes without moving the column.
    box.set.mockClear();
    await send(docked);
    expect(box.set).not.toHaveBeenCalled();
  });

  it('keeps the timeline as it is between a medium and a wide card', async () => {
    const width = stubWidth(WIDE);
    const fake = fakeConnection();
    const root = await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} t={createTranslator('en')} />);
    await settle(() => fake.subscriptions[0].send(cleaning));
    const timeline = root.querySelector('.wet-dry-timeline');
    for (const next of [MEDIUM, WIDE]) {
      await width.set(next);
      expect(root.querySelector('.wet-dry-timeline')).toBe(timeline);
    }
  });
});

describe('a vacuum that sleeps in a pause of its clean', () => {
  it.each(['off_dock', null])('keeps This clean and the timeline under "No connection", with the phase %s', async (phase) => {
    const root = await shown({ ...asleep, phase });
    expect(pill(root)).toEqual(['No connection', 'neutral', false]);
    expect(root.querySelector('.header-below')!.textContent).toMatch(/^Last seen /);
    expect(titles(root)).toEqual([expect.stringMatching(/^This clean/), 'Timeline', PARTS]);
    expect(texts(section(root, 'Timeline')!, '.step-label').at(-1)).toMatch(/^Paused, .+ so far$/);
    expect(drawing(root)).toEqual(['.wet-dry-drawing.away']);
  });

  it('keeps them as it wakes, until it tells its state', async () => {
    const root = await shown({ ...asleep, connection: 'online' });
    expect(pill(root)).toBeNull();
    expect(titles(root)).toEqual([expect.stringMatching(/^This clean/), 'Timeline', PARTS]);
    expect(drawing(root)).toEqual(['.wet-dry-drawing.away']);
  });

  it('keeps every other state without a connection as it was', async () => {
    const { start } = asleep.session;
    for (const session of [null, { ...asleep.session, pauses: [{ start: start + 5, end: start + 9 }] }, { ...asleep.session, pauses: [] }]) {
      const root = await shown({ ...asleep, session });
      expect(titles(root)).toEqual(expect.arrayContaining(['Clean', PARTS]));
      expect(root.querySelector('.this-clean, .wet-dry-timeline')).toBeNull();
    }
  });
});

describe('the last clean', () => {
  it('has its pauses before the self-clean, with the mode on the first cleaning', async () => {
    const { clean, steps } = docked.last;
    const paused = { ...clean, mode: 1, lifted: clean.start - 30, pauses: [{ start: clean.start + 60, end: clean.start + 90 }] };
    const last = section(await shown({ ...docked, last: { clean: paused, steps } }), 'Last clean')!;
    expect(texts(last, '.step-label')).toEqual([
      'Lifted off the dock',
      'Cleaning, 1 min',
      'Paused, 30 s',
      expect.stringMatching(/^Cleaning, /),
      expect.stringMatching(/^Self-clean/),
      expect.stringMatching(/drying/i),
    ]);
    expect([...last.querySelectorAll('.step')].map((step) => step.querySelector('.step-detail')?.textContent ?? null).slice(0, 4)).toEqual([null, 'Auto', null, null]);
  });

  it('is paused with a time under a minute in seconds only where it has a pause or a lifting', async () => {
    const { clean } = docked.last;
    const short = { ...clean, end: clean.start + 40, seconds: 40, lifted: null, pauses: [] };
    const labels = async (changes: object) =>
      texts(section(await shown({ ...docked, last: { clean: { ...short, ...changes }, steps: [] } }), 'Last clean')!, '.step-label');
    expect(await labels({})).toEqual(['Clean, 1 min']);
    expect(await labels({ lifted: short.start - 5 })).toEqual(['Lifted off the dock', expect.stringMatching(/^Cleaning, /)]);
    expect(await labels({ pauses: [{ start: short.start + 20, end: short.start + 30 }] })).toEqual([
      'Cleaning, 20 s',
      'Paused, 10 s',
      'Cleaning, 10 s',
    ]);
  });

  it('has its steps, and leaves out the one that goes on', async () => {
    const last = section(await shown(drying), 'Last clean')!;
    expect(texts(last, '.step-label')).toEqual(['Clean, 1 min', 'Self-clean, 2 min']);
    expect(texts(section(await shown(docked), 'Last clean')!, '.step-label')).toEqual([expect.stringMatching(/^Clean/), expect.stringMatching(/^Self-clean/), expect.stringMatching(/drying/i)]);
  });

  it('gives no time to a step whose start nobody saw', async () => {
    const [first, ...others] = docked.last.steps;
    const last = section(await shown({ ...docked, last: { ...docked.last, steps: [{ ...first, start_unknown: true }, ...others] } }), 'Last clean')!;
    expect([...last.querySelectorAll('.step')].map((step) => step.querySelector('time') !== null)).toEqual([true, false, true]);
  });

  it('says that there was no self-clean only once it is sure', async () => {
    const from = docked.now + 120;
    const missing = (kind: string, now: number) => ({ ...docked, now, self_clean: { kind, from } });
    const line = async (raw: object) => texts(section(await shown(raw), 'Last clean')!, '.wet-dry-line');
    expect(await line(missing('none', from - 1))).toEqual([]);
    expect(await line(missing('none', from))).toEqual(['No self-clean']);
    expect(await line(missing('unseen', from))).toEqual([expect.stringMatching(/^Self-clean not known/)]);
  });

  it('says where the first one will be', async () => {
    const root = await shown({ ...docked, last: null, earlier: [], dry: null, self_clean: null }, WIDE);
    expect(section(root, 'Last clean')!.querySelector('.wet-dry-line')!.textContent).toBe(createTranslator('en')('wet_dry.no_clean'));
    expect(section(root, 'Earlier')).toBeNull();
  });
});

describe('a state that is not that of now', () => {
  const wrong = { ...offline, phase: 'cleaning', session: cleaning.session, run: run('drying', { percent: 42 }) };

  it.each([PHONE, WIDE])('is grey, without a clean that goes on, a counter or a bar, at %i', async (width) => {
    const root = await shown(wrong, width);
    expect(pill(root)).toEqual(['No connection', 'neutral', false]);
    expect(root.querySelector('.header-below')!.textContent).toMatch(/^Last seen .*, was off the dock$/);
    expect(drawing(root)).toEqual(['.wet-dry-drawing.away']);
    expect(root.querySelector('.this-clean, .progress-bar, .now-warnings')).toBeNull();
    expect(titles(root)).toEqual(expect.arrayContaining(['Dock', 'Clean', 'Last recorded clean', PARTS]));
    expect(root.querySelector('.header-end')!.textContent).toBe('Battery 94%');
  });

  it('has an error only as a row with its time', async () => {
    const dock = section(await shown(offline), 'Dock')!;
    expect(texts(dock, 'dt')).toEqual(['Last error']);
    expect(texts(dock, 'dd')[0]).toMatch(/\d+:\d\d/);
  });

  it('keeps the program of the dock also where the last thing told was a drying', async () => {
    const away = { ...drying, connection: 'offline', fresh: false, gap: true, run: null };
    expect(texts(section(await shown(away), 'Dock')!, '.wet-dry-set-name')).toEqual(['Dock program']);
  });

  it('has no pill after another gap, only when it was seen', async () => {
    const root = await shown({ ...docked, connection: 'online', fresh: false, gap: true });
    expect(pill(root)).toBeNull();
    expect(root.querySelector('.header-below')!.textContent).toMatch(/^Last seen/);
  });

  it('is so until the vacuum told a state', async () => {
    const root = await shown({ ...docked, phase: null, last_seen: null });
    expect(drawing(root)).toEqual(['.wet-dry-drawing.away']);
    expect(root.querySelector('.header-below')).not.toBeNull();
  });
});

describe('an error', () => {
  const wrong = { ...docked, error: { code: 20001, at: docked.now } };

  it('is a warning above the drawing, and goes with it', async () => {
    const root = await shown(wrong);
    const warning = root.querySelector('.now-warnings')!;
    expect(warning.getAttribute('aria-label')).toBe('Warnings');
    expect(warning.nextElementSibling!.className).toBe('wet-dry-drawing');
    expect(warning.textContent).toContain('Water level sensor dirty');
    expect((await shown(docked)).querySelector('.now-warnings')).toBeNull();
  });
});

describe('the parts', () => {
  const [filter, brush] = docked.parts;
  const parts = async (...list: object[]) => section(await shown({ ...docked, parts: list }), PARTS);

  it('say what is left, and what is due soon or now', async () => {
    const root = (await parts({ ...filter, left_hours: 20, percent: 20 }, { ...brush, left_hours: 0, percent: 0 }))!;
    expect([...root.querySelectorAll('li')].map((row) => row.className)).toEqual(['part soon', 'part due']);
    expect(texts(root, '.part-soon')).toEqual(['Replace soon']);
    expect(texts(root, '.part-left')).toEqual(['20%', 'Replace']);
    expect(root.textContent).toContain('20 of 100 h left');
  });

  it('are plain above that, and missing where the vacuum tells none', async () => {
    expect((await parts({ ...filter, percent: 21 }))!.querySelector('li')!.className).toBe('part');
    expect(await parts()).toBeNull();
  });
});

describe('a model that tells less', () => {
  it('leaves out what it does not tell', async () => {
    const root = await shown({ ...basic, error: null });
    expect(titles(root)).toEqual(['Dock', 'Last clean', PARTS]);
    expect(texts(root, 'dt, dd')).toEqual(['Was drying until', expect.stringMatching(/^\d+:\d\d$/)]);
    expect(root.querySelector('.wet-dry-set, .step-detail')).toBeNull();
  });

  it('has no dock without anything to say of it, nor a battery that is not known', async () => {
    const root = await shown({ ...basic, dry: null, battery: null });
    expect(section(root, 'Dock')).toBeNull();
    expect(root.querySelector('.header-end')).toBeNull();
    // The rest of the card is there.
    expect(pill(root)).toEqual(['Docked', 'neutral', true]);
    expect(titles(root)).toEqual(['Last clean', PARTS]);
  });
});

describe('the zones', () => {
  const zones = (root: ParentNode) =>
    ['.zone-list', '.zone-stage', '.zone-details'].map((zone) =>
      [...(root.querySelector(zone)?.children ?? [])].map((child) => child.querySelector('.section-title')?.textContent ?? child.className));

  it('are one column on a phone, without the cleans before', async () => {
    expect(zones(await shown(docked, PHONE)).flat()).toEqual(['wet-dry-drawing', 'Dock', 'Clean', 'Last clean', PARTS]);
  });

  it('are two on a medium card', async () => {
    expect(zones(await shown(docked, MEDIUM))).toEqual([['wet-dry-drawing', 'Dock', PARTS], [], ['Clean', 'Last clean', 'Earlier']]);
  });

  it('are three on a wide one, with the cleans before also during a clean', async () => {
    expect(zones(await shown(docked, WIDE))).toEqual([['Clean', PARTS], ['wet-dry-drawing', 'Dock'], ['Last clean', 'Earlier']]);
    expect(zones(await shown(cleaning, WIDE))).toEqual([[PARTS], ['wet-dry-drawing', expect.stringMatching(/^This clean/)], ['Timeline', 'Earlier']]);
    expect(zones(await shown(cleaning, MEDIUM))).toEqual([['wet-dry-drawing', expect.stringMatching(/^This clean/), PARTS], [], ['Timeline', 'Earlier']]);
    expect(zones(await shown(cleaning, PHONE))[0].slice(1, 3)).toEqual([expect.stringMatching(/^This clean/), 'Timeline']);
  });

  it.each([
    [PHONE, 'one column'],
    [MEDIUM, 'two columns'],
    [1100, 'three columns'],
    [WIDE, 'three columns'],
  ])('are logged as they stand at %i', async (width, words) => {
    await shown(docked, width);
    const lines = debug.mock.calls.filter(([line]: unknown[]) => String(line).includes('zones: '));
    expect(lines).toEqual([['roborock-dashboard-card: wet-dry zones: %s', words]]);
  });

  it('list the cleans before by day, how long and the mode', async () => {
    const earlier = section(await shown(cleaning, WIDE), 'Earlier')!;
    expect(earlier.querySelectorAll('li')).toHaveLength(1);
    expect(earlier.querySelector('time')!.textContent).toMatch(/^Today, \d+:\d\d$/);
    expect(texts(earlier, '.wet-dry-set-name, .wet-dry-earlier-mode')).toEqual(['1 min', 'Auto']);
    const [clean] = cleaning.earlier;
    const bare = section(await shown({ ...cleaning, earlier: [{ ...clean, clean: { ...clean.clean, seconds: null, mode: null } }] }, WIDE), 'Earlier')!;
    expect(texts(bare, '.wet-dry-set-name, .wet-dry-earlier-mode')).toEqual([]);
  });
});

it('logs the state as it changes, without a name', async () => {
  const fake = fakeConnection();
  await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} t={createTranslator('en')} />);
  for (const raw of [docked, docked, { ...docked, phase: 'unknown', code: 77 }, offline]) {
    await settle(() => fake.subscriptions[0].send(raw));
  }
  expect(debug.mock.calls.filter(([line]: unknown[]) => String(line).includes('the wet-dry vacuum: ')).map(([, value]: unknown[]) => value)).toEqual([
    'loading', 'docked', 'unknown (code 77)', 'cleaning, not of now',
  ]);
});
