import asleep from '../../../tests/fixtures/websocket/wet_dry_asleep.json';
import basic from '../../../tests/fixtures/websocket/wet_dry_basic.json';
import cleaning from '../../../tests/fixtures/websocket/wet_dry_cleaning.json';
import docked from '../../../tests/fixtures/websocket/wet_dry_docked.json';
import drying from '../../../tests/fixtures/websocket/wet_dry_drying.json';
import offline from '../../../tests/fixtures/websocket/wet_dry_offline.json';
import { createTranslator } from '../i18n';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { onTestFinished } from 'vitest';
import { button, fakeConnection, fakeHass, mount, pendingWS, settle, stubWidth, texts } from '../testing/fake-hass';
import { finger, send as sendEvent } from '../testing/finger';
import { ICONS, type IconName } from '../ui/icons';
import { QUICK } from '../ui/press';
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
  const root = await mount(<WetDryShell hass={hass} device={DEVICE} panel={false} controls t={createTranslator(language)} />);
  await settle(() => fake.subscriptions[0].send(raw));
  return root;
}

/** The sentences that what waits is described by. */
const described = (root: ParentNode) =>
  [...root.querySelectorAll('[aria-describedby]')].map((one) => root.querySelector(`#${one.getAttribute('aria-describedby')}`)!.textContent);
const titles = (root: ParentNode) => texts(root, '.section-title');
const section = (root: ParentNode, title: string) =>
  [...root.querySelectorAll('section')].find((one) => one.querySelector('.section-title')?.textContent === title) ?? null;
/** What the drawing has: the ground, the brush at work, the air, grey. */
const drawing = (root: ParentNode) =>
  ['.wet-dry-base', '.wet-dry-floor', '.wet-dry-brush.works', '.wet-dry-air', '.wet-dry-drawing.away'].filter((part) => root.querySelector(part));
const pill = (root: ParentNode) => {
  const chip = root.querySelector('.state-pill');
  return chip && [chip.textContent, chip.classList.contains('chip-primary') ? 'primary' : 'neutral', chip.querySelector('.chip-dot')!.classList.contains('success')];
};
/** What of the card may be tapped. */
const tappable = (root: ParentNode) => texts(root, '.panel :is(button, a, input, [role="button"], [tabindex]):not(.part, .wet-dry-program, .setting-row)');
/** The rows that open. */
const rows = (root: ParentNode) => texts(root, 'button.wet-dry-program .wet-dry-set-name, button.part .part-name');
/** The controls with these buttons. */
const withButtons = (...actions: string[]) => ({ ...docked.controls, buttons: actions.map((action) => ({ action, blocked: null, needs: null })) });
const SELF_CLEANING = { phase: 'self_cleaning', code: 4, controls: withButtons('pause_self_clean', 'stop_self_clean') };
const PAUSED = { phase: 'self_clean_paused', code: 13, controls: withButtons('resume_self_clean', 'stop_self_clean') };

const PARTS = 'Parts';
const run = (kind: string, more: object = {}) => ({ kind, percent: null, minutes_left: null, estimate: false, at: null, drying: null, ...more });

describe('the states of a wet-dry vacuum', () => {
  it.each<[string, object, [string, string, boolean], string[], string[], string[]?]>([
    ['docked', docked, ['Docked', 'neutral', true], ['.wet-dry-base'], ['Dock', 'Clean', 'Last clean', PARTS], ['Self-clean', 'Dry']],
    ['cleaning', cleaning, ['Cleaning', 'primary', false], ['.wet-dry-floor', '.wet-dry-brush.works'], [expect.stringMatching(/^This clean, since \d+:\d\d$/), 'Timeline', PARTS]],
    ['off the dock in a clean', { ...cleaning, phase: 'off_dock', code: 2 }, ['Paused', 'neutral', false], ['.wet-dry-floor'], [expect.stringMatching(/^This clean/), 'Timeline', PARTS]],
    ['off the dock without one', { ...docked, phase: 'off_dock', code: 2 }, ['Off the dock', 'neutral', false], ['.wet-dry-floor'], ['Clean', 'Last clean', PARTS]],
    ['self-cleaning', { ...drying, ...SELF_CLEANING, run: run('self_clean') }, ['Self-cleaning', 'primary', false], ['.wet-dry-base', '.wet-dry-brush.works'], ['Dock', 'Last clean', PARTS], ['Pause', 'Stop']],
    ['self-clean paused', { ...drying, ...PAUSED, run: run('self_clean') }, ['Self-clean paused', 'primary', false], ['.wet-dry-base'], ['Dock', 'Last clean', PARTS], ['Resume', 'Stop']],
    ['drying', drying, ['Docked · drying', 'neutral', true], ['.wet-dry-base', '.wet-dry-brush.works', '.wet-dry-air'], ['Dock', 'Last clean', PARTS], ['Stop drying']],
    ['scheduled', { ...docked, phase: 'scheduled', code: 12, controls: { ...drying.controls, buttons: [] } }, ['Scheduled', 'neutral', false], [], ['Dock', 'Clean', 'Last clean', PARTS]],
    ['by hand', { ...docked, phase: 'handheld', code: 14 }, ['Handheld vacuuming', 'primary', false], [], ['Last clean', PARTS]],
    ['combo', { ...docked, phase: 'combo', code: 15 }, ['Combo mode', 'primary', false], [], ['Last clean', PARTS]],
    ['an unknown state', { ...docked, phase: 'unknown', code: 77 }, ['Unknown state (code 77)', 'neutral', false], [], ['Last clean', PARTS]],
  ])('%s', async (name, raw, head, parts, sections, buttons = []) => {
    const root = await shown(raw);
    expect(pill(root)).toEqual(head);
    expect(drawing(root)).toEqual(parts);
    expect(titles(root)).toEqual(sections);
    expect(tappable(root)).toEqual(buttons);
    // The program may be changed on the dock, not while it dries or waits for its schedule.
    expect(rows(root)).toEqual([...(['docked', 'self-cleaning', 'self-clean paused'].includes(name) ? ['Dock program'] : []), 'Filter', 'Roller']);
    expect(root.querySelector('.header-below')).toBeNull();
  });

  it('says how the last drying ended and what the dock does after a clean', async () => {
    const dock = section(await shown(docked), 'Dock')!;
    expect(texts(dock, 'dt, dd')).toEqual(['Dried', expect.stringMatching(/^at \d+:\d\d$/)]);
    expect(texts(dock, '.wet-dry-set-name')).toEqual(['Schedule from the app', 'Dock program']);
    expect(texts(dock, '.wet-dry-set-value')).toHaveLength(2);
    expect(dock.querySelector('.progress-bar')).toBeNull();
  });

  it('dries with the percent and its bar, and without the program', async () => {
    const dock = section(await shown(drying), 'Dock')!;
    expect(texts(dock, 'dt, dd')).toEqual(['Fast drying', '42%, about 3 min left']);
    expect(dock.querySelector<HTMLElement>('.progress-bar')!.style.getPropertyValue('--done')).toBe('0.42');
    expect(texts(dock, '.wet-dry-set-name')).toEqual(['Schedule from the app']);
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
    expect(texts(dock, '.wet-dry-set-name')).toEqual(['Schedule from the app', 'Dock program']);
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
    const draw = () => <WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} controls t={createTranslator('en')} />;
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
    const root = await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} controls t={createTranslator('en')} />);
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
    const root = await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} controls t={createTranslator('en')} />);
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

  it('says when the dock may still start, nothing right after that, and then that there was none', async () => {
    const planned = docked.now + 3600;
    const at = async (now: number) =>
      texts(section(await shown({ ...docked, now, self_clean: { kind: 'none', from: planned + 600, planned } }), 'Last clean')!, '.wet-dry-line');
    expect(await at(planned - 1)).toEqual(['The dock may start at 14:00.']);
    expect(await at(planned)).toEqual([]);
    expect(await at(planned + 599)).toEqual([]);
    expect(await at(planned + 600)).toEqual(['No self-clean']);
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
    expect(texts(section(await shown(away), 'Dock')!, '.wet-dry-set-name')).toEqual(['Schedule from the app', 'Dock program']);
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
    expect([...root.querySelectorAll('.part')].map((row) => row.className)).toEqual(['part soon', 'part due']);
    expect(texts(root, '.part-soon')).toEqual(['Replace soon']);
    expect(texts(root, '.part-left')).toEqual(['20%', 'Replace']);
    expect(root.textContent).toContain('20 of 100 h left');
  });

  it('are plain above that, and missing where the vacuum tells none', async () => {
    expect((await parts({ ...filter, percent: 21 }))!.querySelector('li > *')!.className).toBe('part');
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

const opened: HTMLElement[] = [];
// They listen on the page, which the tests share.
afterEach(() => act(() => opened.splice(0).forEach((root) => render(null, root))));

/** The card with its integration, whose answers the test gives. */
async function open(raw: object = docked, { controls = true, language = 'en', width = PHONE, connected = true } = {}) {
  const size = stubWidth(width);
  const fake = fakeConnection();
  const { calls, callWS } = pendingWS();
  const hass = fakeHass({ connection: fake.connection, callWS, language, connected });
  const root = await mount(<WetDryShell hass={hass} device={DEVICE} panel={false} controls={controls} t={createTranslator(language)} />);
  opened.push(root);
  const push = (next: object) => settle(() => fake.subscriptions.at(-1)!.send(next));
  await push(raw);
  const answer = (code: string, reason: string | null = null) => settle(() => calls.at(-1)!.resolve({ code, reason }));
  const sent = () => calls.map(({ message }) => message.action);
  const pills = () => texts(root, '.wet-dry-dock .station-action');
  const press = (label: string) => act(() => button(root, label)!.click());
  return { fake, hass, calls, root, push, answer, sent, pills, press, size };
}
const selfCleaning = { ...drying, ...SELF_CLEANING, run: run('self_clean') };
const paused = { ...drying, ...PAUSED, run: run('self_clean') };

describe('the schedule of the app', () => {
  const OFF = { on: false, time: null, days: null, date: null };
  const row = (root: ParentNode) => root.querySelector('.wet-dry-schedule');

  it('is a row of the dock that is never a button, also on a card without controls', async () => {
    for (const controls of [true, false]) {
      const { root } = await open(docked, { controls });
      expect(texts(row(root)!, '.wet-dry-set-name, .wet-dry-set-value')).toEqual(['Schedule from the app', 'At 14:00, every day, if you cleaned before.']);
      expect(row(root)!.querySelector('path')!.getAttribute('d')).toBe(ICONS.schedule);
      expect(row(root)!.closest('button') ?? row(root)!.querySelector('button, a, [role="button"], [tabindex]')).toBeNull();
    }
  });

  it('has no row when it is off, not known or not told', async () => {
    for (const raw of [{ ...docked, schedule: OFF }, { ...docked, schedule: null }, { ...docked, schedule: undefined }]) {
      const { root } = await open(raw);
      expect(row(root)).toBeNull();
      expect(texts(section(root, 'Dock')!, '.wet-dry-set-name')).toEqual(['Dock program']);
    }
  });

  it('keeps the dock on the card where there is nothing else to say of it', async () => {
    const root = await shown({ ...docked, dry: null, program: null, controls: null });
    expect([...section(root, 'Dock')!.children].map((part) => part.classList[0])).toEqual(['section-head', 'wet-dry-schedule']);
  });

  it('is waited for by the day of Home Assistant, not of the browser', async () => {
    // 23:30 of the 9th in Kiritimati (UTC+14), and 14:00 of the 10th.
    const [now, planned] = ['2027-07-09T09:30:00Z', '2027-07-10T00:00:00Z'].map((iso) => Date.parse(iso) / 1000);
    const fake = fakeConnection();
    const hass = fakeHass({ connection: fake.connection, config: { components: [], time_zone: 'Pacific/Kiritimati' } });
    const root = await mount(<WetDryShell hass={hass} device={DEVICE} panel={false} controls t={createTranslator('en')} />);
    const line = async (at: number) => {
      await settle(() => fake.subscriptions[0].send({ ...docked, now: at, self_clean: { kind: 'none', from: planned + 600, planned } }));
      return texts(section(root, 'Last clean')!, '.wet-dry-line');
    };
    expect(await line(now)).toEqual(['The dock may start tomorrow at 14:00.']);
    expect(await line(now + 1800)).toEqual(['The dock may start at 14:00.']);
  });
});

describe('the buttons of the dock', () => {
  it.each<[string, object, string[], string[], IconName[]]>([
    ['docked', docked, ['Samoczyszczenie', 'Suszenie'], [], ['mopWash', 'mopDry']],
    ['self-cleaning', selfCleaning, ['Wstrzymaj', 'Zatrzymaj'], ['Wstrzymaj', 'Zatrzymaj'], ['pause', 'stop']],
    ['paused', paused, ['Wznów', 'Zatrzymaj'], ['Zatrzymaj'], ['start', 'stop']],
    ['drying', drying, ['Zatrzymaj suszenie'], ['Zatrzymaj suszenie'], ['stop']],
  ])('are those of what it does, %s, with what halts marked', async (_, raw, labels, halts, icons) => {
    const { root, pills } = await open(raw, { language: 'pl' });
    expect(pills()).toEqual(labels);
    expect(texts(root, '[data-halts]')).toEqual(halts);
    // A stop has the look of a pressed chip; a pause has not.
    expect(texts(root, '.station-stop')).toEqual(halts.filter((label) => label !== 'Wstrzymaj'));
    const drawn = [...root.querySelectorAll('.station-action > .icon path')].map((path) => path.getAttribute('d'));
    expect(drawn).toEqual(icons.map((icon) => ICONS[icon]));
  });

  it('stand under what the dock does and over its program, with the notice between', async () => {
    const { root, press, answer } = await open();
    await press('Dry');
    await answer('timeout');
    expect([...section(root, 'Dock')!.children].map((block) => block.className)).toEqual([
      'section-head', 'facts', 'wet-dry-notice', 'station-actions', 'wet-dry-schedule', 'wet-dry-program-box',
    ]);
    expect(texts(root, '.wet-dry-notice [role="status"]')).toEqual(["The vacuum didn't confirm the start. It may have started anyway."]);
  });

  it('are not there where the card has none, or the integration tells none', async () => {
    for (const { root } of [await open(docked, { controls: false }), await open({ ...docked, controls: null })]) {
      expect([tappable(root), rows(root)]).toEqual([[], []]);
      expect([...section(root, 'Dock')!.children].map((block) => block.className)).toEqual([
        'section-head', 'facts', 'wet-dry-schedule', 'wet-dry-program-box',
      ]);
    }
  });

  it('keep the dock on the card where there is nothing else to say of it', async () => {
    const { root } = await open({ ...docked, dry: null, schedule: null, program: null });
    expect([...section(root, 'Dock')!.children].map((block) => block.className)).toEqual(['section-head', 'station-actions']);
  });

  it('leave out one that this card does not know, and say so once', async () => {
    const newer = { ...docked, controls: withButtons('polish_floor', 'start_drying') };
    const { pills, push } = await open(newer);
    await push(newer);
    expect(pills()).toEqual(['Dry']);
    expect(debug.mock.calls.filter((line: unknown[]) => line.includes('polish_floor'))).toHaveLength(1);
  });

  it('wait dimmed with the reason under them, one for each, and send nothing', async () => {
    const { root, press, sent } = await open({
      ...docked,
      controls: {
        ...docked.controls,
        buttons: [
          { action: 'start_self_clean', blocked: 'battery', needs: 15 },
          { action: 'start_drying', blocked: 'battery_unknown', needs: null },
        ],
      },
    });
    expect([...root.querySelectorAll('.station-action')].map((pill) => pill.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    expect(texts(root, '.control-note')).toEqual([
      'Battery too low: self-clean needs at least 15%.',
      'It is not known yet whether the battery is charged enough.',
    ]);
    await press('Self-clean');
    await press('Dry');
    expect(sent()).toEqual([]);
    expect(described(root)).toEqual(texts(root, '.control-note'));
  });

  it('say a reason that two share once, and both are described by it', async () => {
    const blocked = (action: string) => ({ action, blocked: 'battery_vacuum', needs: null });
    const { root } = await open({
      ...docked,
      controls: { ...docked.controls, buttons: [blocked('start_self_clean'), blocked('start_drying')] },
    });
    const WAIT = 'Battery too low. Wait until it has charged.';
    expect(texts(root, '.control-note')).toEqual([WAIT]);
    expect(described(root)).toEqual([WAIT, WAIT]);
    expect((await open()).root.querySelector('[aria-describedby]')).toBeNull();
  });

  it('send one request, the pressed one with the ring, and stay until the answer', async () => {
    const { root, press, sent, calls, push, pills, answer } = await open();
    await press('Self-clean');
    await press('Self-clean');
    await press('Dry');
    expect(sent()).toEqual(['start_self_clean']);
    expect(calls[0].message).toEqual({ type: 'roborock_dashboard/wet_dry_control', device_id: DEVICE, action: 'start_self_clean' });
    expect(texts(root, '[aria-busy="true"]')).toEqual(['Self-clean']);
    expect(root.querySelectorAll('.station-action[aria-disabled="true"]')).toHaveLength(2);
    await push(selfCleaning);
    expect(pills()).toEqual(['Self-clean', 'Dry']);
    await answer('ok');
    expect(pills()).toEqual(['Pause', 'Stop']);
    expect(root.querySelector('[aria-busy], [aria-disabled], .wet-dry-notice')).toBeNull();
  });

  it('send nothing by themselves after a lost connection, and say that the start is not confirmed', async () => {
    const { fake, root, press, calls, push, sent } = await open();
    await press('Self-clean');
    await settle(() => {
      calls[0].reject({ error: { code: 3 } });
      fake.lose();
    });
    await settle(() => fake.reconnect());
    await push(docked);
    expect(sent()).toEqual(['start_self_clean']);
    expect(texts(root, '.wet-dry-notice li')).toHaveLength(1);
    // The late confirmation.
    await push(selfCleaning);
    expect(root.querySelector('.wet-dry-notice')).toBeNull();
  });

  describe('that take the place of the pressed one', () => {
    let now: number;
    beforeEach(() => {
      now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      // jsdom lays nothing out: the finger finds what is the first button of the dock by then.
      document.elementFromPoint = () => document.querySelector('.wet-dry-dock button');
    });
    afterEach(() => {
      delete (document as Partial<Document>).elementFromPoint;
    });

    /** Enter as the browser takes it: a click, unless something stopped the key. */
    const enter = () =>
      act(() => {
        const on = document.activeElement as HTMLElement;
        if (on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))) {
          on.click();
        }
        on.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
      });
    const tap = (root: ParentNode) => finger(root.querySelector('.wet-dry-dock button')!);

    // What was pressed, on which state, the state it leaves, the first button then, and what the two send.
    const swaps: [string, object, object, string, string, string][] = [
      ['a start', docked, selfCleaning, 'Pause', 'start_self_clean', 'pause_self_clean'],
      ['a pause', selfCleaning, paused, 'Resume', 'pause_self_clean', 'resume_self_clean'],
      ['a resume', paused, selfCleaning, 'Pause', 'resume_self_clean', 'pause_self_clean'],
      ['the stop of a drying', drying, docked, 'Self-clean', 'stop_drying', 'start_self_clean'],
    ];

    it.each(swaps)('get the focus after %s, but no quick second Enter', async (_, before, after, label, first, second) => {
      const { root, push, answer, sent } = await open(before);
      root.querySelector<HTMLElement>('.wet-dry-dock button')!.focus();
      await enter();
      await push(after);
      await answer('ok');
      expect(document.activeElement!.textContent).toBe(label);
      now += QUICK - 100;
      await enter();
      expect(sent()).toEqual([first]);
      now += QUICK;
      await enter();
      expect(sent()).toEqual([first, second]);
    });

    it.each(swaps)('get no quick second tap after %s', async (_, before, after, _label, first, second) => {
      const { root, push, answer, sent } = await open(before);
      await tap(root);
      await push(after);
      await answer('ok');
      now += 100;
      await tap(root);
      expect(sent()).toEqual([first]);
      now += QUICK;
      await tap(root);
      expect(sent()).toEqual([first, second]);
    });

    it('get no tap that began on the one before, though what the dock does changed by itself', async () => {
      const { root, push, sent } = await open();
      const at = { bubbles: true, cancelable: true, composed: true, detail: 1, clientX: 100, clientY: 100, pointerType: 'touch' };
      sendEvent(button(root, 'Dry')!, new PointerEvent('pointerdown', { ...at, isPrimary: true }));
      await push(drying);
      now += 2 * QUICK;
      await act(() => {
        sendEvent(button(root, 'Stop drying')!, new PointerEvent('click', at));
      });
      expect(sent()).toEqual([]);
    });
  });

  it('leave the focus on the program where none takes their place', async () => {
    const { root, push } = await open();
    button(root, 'Dry')!.focus();
    await push({ ...docked, phase: 'scheduled', code: 12, controls: withButtons() });
    expect(document.activeElement).toBe(root.querySelector('.wet-dry-program'));
  });
});

/** The row of the dock program, and a tap on it. */
const programRow = (root: ParentNode) => root.querySelector<HTMLElement>('.wet-dry-program')!;
const toggle = (root: ParentNode) => act(() => programRow(root).click());
const chosen = (root: ParentNode) => texts(root, '.setting-option[aria-pressed="true"]');
const groups = (root: ParentNode) => texts(root, '.setting-group-label');
const escape = () =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
/** The controls of the example with this of the program changed. */
const programControls = (more: object) => ({ ...docked.controls, program: { ...docked.controls.program, ...more } });

describe('the dock program', () => {
  it.each([PHONE, MEDIUM, WIDE])('opens under its row with the choices and the chosen ones, at %i', async (width) => {
    const { root } = await open(docked, { width });
    expect([programRow(root).getAttribute('aria-expanded'), groups(root)]).toEqual(['false', []]);
    await toggle(root);
    expect(programRow(root).getAttribute('aria-expanded')).toBe('true');
    expect(programRow(root).nextElementSibling!.className).toBe('wet-dry-choices');
    expect(groups(root)).toEqual(['Self-clean water', 'Intensity', 'Drying']);
    expect(texts(root, '.setting-option')).toEqual(['Hot', 'Steam', 'Smart', 'Standard', 'Deep', 'Fast', 'Quiet']);
    expect(chosen(root)).toEqual(['Hot', 'Standard', 'Fast']);
    expect(texts(root, '.wet-dry-choices .control-note')).toEqual(['Also used when self-clean and drying start by themselves.']);
    await toggle(root);
    expect([programRow(root).getAttribute('aria-expanded'), groups(root)]).toEqual(['false', []]);
  });

  it('has only the settings with a choice, and marks none where the value is none of them', async () => {
    const choices = { temperature: [], intensity: [1, 2], drying: [{ kind: 'minutes', minutes: 60 }, { kind: 'minutes', minutes: 120 }] };
    const { root } = await open({
      ...docked,
      program: { ...docked.program, intensity: 3 },
      controls: programControls({ choices }),
    });
    await toggle(root);
    expect(groups(root)).toEqual(['Intensity', 'Drying']);
    expect(texts(root, '.setting-option')).toEqual(['Standard', 'Deep', '60 min', '2 h']);
    expect(chosen(root)).toEqual([]);
    expect(texts(root, '.wet-dry-program .wet-dry-set-value')).toEqual(['hot water, smart, fast drying']);
  });

  it.each<[string, { setting: string; value: unknown; seen: unknown }]>([
    ['Steam', { setting: 'temperature', value: 4, seen: 3 }],
    ['Deep', { setting: 'intensity', value: 2, seen: 1 }],
    ['Quiet', { setting: 'drying', value: { kind: 'quiet', minutes: null }, seen: { kind: 'fast', minutes: null } }],
  ])('sends %s once, with what the user saw, and stays open', async (label, request) => {
    const { root, press, calls, answer, push } = await open();
    await toggle(root);
    await press(label);
    await press(label);
    await press('Smart');
    await press('Dry');
    expect(calls.map(({ message }) => message)).toEqual([
      { type: 'roborock_dashboard/wet_dry_control', device_id: DEVICE, action: 'set_program', ...request },
    ]);
    expect(texts(root, '[aria-busy="true"]')).toEqual([label]);
    expect(root.querySelectorAll('.wet-dry-choices .setting-options[aria-disabled="true"]')).toHaveLength(3);
    await push({ ...docked, program: { ...docked.program, [request.setting]: request.value } });
    await answer('ok');
    expect(chosen(root)).toContain(label);
    expect(root.querySelector('[aria-busy], [aria-disabled], .wet-dry-notice')).toBeNull();
  });

  it('sends nothing for the one that is chosen, and null where the value was not known', async () => {
    const { root, press, calls } = await open({ ...docked, program: { ...docked.program, temperature: null } });
    await toggle(root);
    await press('Standard');
    expect(calls).toEqual([]);
    await press('Hot');
    expect(calls[0].message).toMatchObject({ setting: 'temperature', value: 3, seen: null });
  });

  it('says what came of a change right under its row, open or not', async () => {
    const { root, press, answer } = await open();
    await toggle(root);
    await press('Quiet');
    await answer('timeout');
    const said = () => texts(programRow(root).nextElementSibling!, '[role="status"]');
    expect(said()).toEqual(["The vacuum didn't confirm the change."]);
    expect(groups(root)).toHaveLength(3);
    await toggle(root);
    expect(said()).toHaveLength(1);
    expect(root.querySelectorAll('.wet-dry-notice')).toHaveLength(1);
  });

  it('says that a change is for the next self-clean while one is on', async () => {
    const { root } = await open({ ...paused, controls: { ...paused.controls, program: { ...docked.controls.program, next_time: true } } });
    await toggle(root);
    expect(texts(root, '.wet-dry-choices .control-note')).toEqual(['The change applies from the next self-clean.']);
  });

  it('dims what cannot be changed during a self-clean, with the reason once', async () => {
    const program = { ...docked.controls.program, next_time: true, editable: ['drying'] };
    const { root, press, calls } = await open({ ...selfCleaning, controls: { ...selfCleaning.controls, program } });
    await toggle(root);
    const WHY = "This can't be changed during a self-clean.";
    // The drying after this self-clean may go by the new value already, so nothing is said of it.
    expect(texts(root, '.wet-dry-choices .control-note')).toEqual([WHY]);
    expect(root.querySelectorAll('.setting-group.off')).toHaveLength(2);
    expect(described(root)).toEqual([WHY, WHY]);
    await press('Steam');
    expect(calls).toEqual([]);
    // The program of the example of a drying is quiet.
    await press('Fast');
    expect(calls).toHaveLength(1);
  });

  it('says it where one of the two of the self-clean can be changed', async () => {
    for (const setting of ['temperature', 'intensity']) {
      const program = { ...docked.controls.program, next_time: true, editable: [setting] };
      const { root } = await open({ ...selfCleaning, controls: { ...selfCleaning.controls, program } });
      await toggle(root);
      expect(texts(root, '.wet-dry-choices .control-note').at(-1)).toBe('The change applies from the next self-clean.');
    }
  });

  it('stays open as the card takes another width', async () => {
    const { root, size } = await open();
    await toggle(root);
    for (const width of [MEDIUM, WIDE, PHONE]) {
      await size.set(width);
      expect(groups(root)).toHaveLength(3);
    }
  });

  it.each<[string, object]>([
    ['the vacuum is lifted', { ...cleaning, controls: { ...cleaning.controls, program: docked.controls.program } }],
    ['it dries', { ...drying, controls: { ...drying.controls, program: docked.controls.program } }],
    ['its settings are not known', { ...docked, program: null }],
  ])('is closed again after %s', async (_, meanwhile) => {
    const { root, push } = await open();
    await toggle(root);
    await push(meanwhile);
    expect(groups(root)).toEqual([]);
    await push(docked);
    expect([programRow(root).getAttribute('aria-expanded'), groups(root)]).toEqual(['false', []]);
  });

  it('is opened once by an Enter that is held', async () => {
    const { root } = await open();
    const key = (repeat: boolean) => new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    expect([programRow(root).dispatchEvent(key(false)), programRow(root).dispatchEvent(key(true))]).toEqual([true, false]);
  });

  it('closes to plain text once it cannot be changed, with the focus on it, and stays closed', async () => {
    const { root, push } = await open();
    await toggle(root);
    button(root, 'Steam')!.focus();
    await push({ ...docked, controls: programControls({ editable: [] }) });
    expect([programRow(root).tagName, programRow(root).hasAttribute('aria-expanded'), groups(root)]).toEqual(['DIV', false, []]);
    expect(document.activeElement).toBe(programRow(root));
    await push(docked);
    expect([programRow(root).tagName, groups(root)]).toEqual(['BUTTON', []]);
    expect(document.activeElement).toBe(programRow(root));
  });

  it('keeps the notice under the plain row, and over the buttons where the row went', async () => {
    const { root, press, answer, push } = await open();
    await toggle(root);
    await press('Quiet');
    await push({ ...docked, phase: 'scheduled', code: 12, controls: { ...programControls({ editable: [] }), buttons: [] } });
    await answer('refused', 'state_changed');
    expect(programRow(root).nextElementSibling!.className).toBe('wet-dry-notice');
    const other = await open();
    await toggle(other.root);
    await other.press('Quiet');
    await other.push(drying);
    await other.answer('refused', 'state_changed');
    expect(other.root.querySelector('.wet-dry-program')).toBeNull();
    expect(other.root.querySelectorAll('.wet-dry-dock > .wet-dry-notice')).toHaveLength(1);
  });

  it('gives a focus in it to the buttons of the dock as a drying takes it away', async () => {
    const { root, push } = await open();
    await toggle(root);
    button(root, 'Quiet')!.focus();
    await push(drying);
    expect(document.activeElement).toBe(button(root, 'Stop drying'));
  });

  it('opens to the sentence for administrators where the user may not change it', async () => {
    const { root } = await open({ ...docked, controls: programControls({ locked: true }) });
    await toggle(root);
    expect(texts(root, '.wet-dry-choices')).toEqual(['Only an administrator can change the dock program.']);
  });

  it('closes by Esc, with the focus on its row', async () => {
    const { root } = await open();
    await toggle(root);
    button(root, 'Quiet')!.focus();
    await escape();
    expect([groups(root), document.activeElement]).toEqual([[], programRow(root)]);
  });
});

describe('the suction and the water', () => {
  const { cleaning: held } = docked.controls;
  const HANDLE = 'The mode is chosen with the button on the handle.';
  const FIXED = 'This mode has fixed suction and water.';
  const FINISH = 'You can change suction and water when the vacuum is paused or has finished.';
  /** The controls of the example with this of the suction and the water changed. */
  const withCleaning = (more: object | null) => ({ ...docked.controls, cleaning: more && { ...held, ...more } });
  const inMode = (mode: number, raw: object = docked) => ({ ...raw, mode: { mode, suction: null, water: null }, controls: withCleaning(null) });
  const sponge = { ...docked, mode: { mode: 3, suction: 3, water: null }, controls: withCleaning({ mode: 3, water: null, editable: ['suction'] }) };
  const inPause = {
    ...cleaning,
    phase: 'off_dock',
    code: 2,
    controls: { ...withCleaning({}), buttons: [] },
    session: { ...cleaning.session, pauses: [{ start: cleaning.session.start + 60, end: null }] },
  };
  /** The rows by their name and value, those that open with a chevron. */
  const settingRows = (root: ParentNode) =>
    [...root.querySelectorAll('.setting-row')].map((row) =>
      [...texts(row, '.setting-label, .setting-value'), ...(row.matches('button[aria-expanded]') ? ['›'] : [])].join(' '));
  const row = (root: ParentNode, name: 'suction' | 'water') => root.querySelector<HTMLElement>(`.wet-dry-${name}`)!;
  const openRow = (root: ParentNode, name: 'suction' | 'water') => act(() => row(root, name).click());
  const notes = (root: ParentNode) => texts(root, '.setting-line, .control-note');
  const options = (root: ParentNode) => texts(root, '.setting-option');
  /** A pause of a clean in one mode, with another one on by now. */
  const pausedIn = (mode: number, raw: { mode: unknown; controls: unknown }) => ({
    ...inPause,
    mode: raw.mode,
    controls: { ...(raw.controls as object), buttons: [] },
    session: { ...inPause.session, mode },
  });
  const OPEN = ['Mode Auto', 'Suction Standard ›', 'Water Medium ›'];
  const PLAIN = ['Mode Auto', 'Suction Standard', 'Water Medium'];
  const TILES = ['SuctionStandard', 'WaterMedium'];
  const tiles = (root: ParentNode) => texts(root, '.stat').map((tile) => tile.replace(/\s/g, ''));

  it.each<[string, object, string[], string[], string[]]>([
    ['docked in Auto', docked, OPEN, [HANDLE], []],
    ['docked in Sponge', sponge, ['Mode Sponge', 'Suction Standard ›', 'Water Low'], [HANDLE, 'Sponge mode has a fixed water level.'], []],
    ['docked in Max', inMode(2), ['Mode Max'], [HANDLE + FIXED], []],
    ['docked in Eco', inMode(4), ['Mode Eco'], [HANDLE + FIXED], []],
    ['docked in Hot water', inMode(5), ['Mode Hot water'], [HANDLE + FIXED], []],
    ['docked in Steam', inMode(6), ['Mode Steam'], [HANDLE + FIXED], []],
    ['in standby off the dock', { ...docked, phase: 'off_dock', code: 2 }, OPEN, [HANDLE], []],
    ['in a pause of a clean', inPause, OPEN.slice(1), [], []],
    ['in a pause in a fixed mode', pausedIn(2, inMode(2)), [], [], TILES],
    ['in a pause of Sponge with Auto on by now', pausedIn(3, docked), OPEN, [HANDLE], []],
    ['in a pause of Auto with Sponge on by now', pausedIn(1, sponge), ['Mode Sponge', 'Suction Standard ›', 'Water Low'], [HANDLE, 'Sponge mode has a fixed water level.'], []],
    ['in a pause of Auto with Steam on by now', pausedIn(1, inMode(6)), ['Mode Steam'], [HANDLE + FIXED], []],
    ['in a pause of Steam with Auto on by now', pausedIn(6, docked), OPEN, [HANDLE], []],
    ['in a pause of Auto with a mode on that the card does not know', pausedIn(1, inMode(9)), ['Mode Unknown mode (code 9)'], [HANDLE], []],
    ['in a pause with another mode on, on a model without a choice', { ...pausedIn(1, inMode(6)), model: { ...docked.model, adjustable: false } }, [], [], []],
    ['in a pause with another mode on that an old integration does not tell of', pausedIn(1, { mode: inMode(6).mode, controls: { ...withCleaning(null), settings: null } }), [], [], TILES],
    ['without a connection since a clean', { ...docked, phase: 'cleaning', connection: 'offline', fresh: false, controls: withCleaning({ editable: [] }) }, PLAIN, [HANDLE], []],
    ['cleaning', cleaning, [], [FINISH], TILES],
    ['cleaning in a fixed mode', inMode(2, cleaning), [], [], TILES],
    ['cleaning, with no clean told yet', { ...cleaning, session: null }, PLAIN, [HANDLE, FINISH], []],
    ['cleaning on a model without a choice', { ...inMode(1, cleaning), model: { ...cleaning.model, adjustable: false } }, [], [], []],
    ['self-cleaning', selfCleaning, [], [], []],
    ['drying', drying, [], [], []],
    ['asleep in a pause', asleep, [], [], TILES],
    ['without a connection', { ...docked, connection: 'offline', fresh: false, controls: withCleaning({ editable: [] }) }, PLAIN, [HANDLE], []],
  ])('stand as they can be changed, %s', async (_, raw, wanted, said, shownTiles) => {
    const { root } = await open(raw);
    expect(settingRows(root)).toEqual(wanted);
    expect(notes(root)).toEqual(said);
    expect(tiles(root)).toEqual(shownTiles);
  });

  it.each<[string, object, boolean]>([
    ['a card without controls', docked, false],
    ['a mode without a choice that is not known to be fixed', inMode(9), true],
    ['an integration that does not say', { ...inMode(2), controls: { ...withCleaning(null), settings: null } }, true],
    ['a model without a choice', { ...inMode(2), model: { ...docked.model, adjustable: false } }, true],
  ])('are the plain mode of before for %s', async (_, raw, controls) => {
    const { root } = await open(raw, { controls });
    const clean = section(root, 'Clean')!;
    expect(clean.className).toBe('section');
    expect([...clean.children].map((block) => block.className)).toEqual(['section-head', 'wet-dry-set']);
    expect(notes(root)).toEqual([]);
  });

  it('are the tiles of before in a clean of a card without controls', async () => {
    for (const raw of [cleaning, inPause]) {
      const { root } = await open(raw, { controls: false });
      expect([tiles(root), settingRows(root), notes(root)]).toEqual([TILES, [], []]);
    }
  });

  it.each<[string, object]>([['Clean', docked], ['This clean', inPause]])('open in place, one at a time, in %s', async (_, raw) => {
    const { root, calls } = await open(raw);
    await openRow(root, 'suction');
    expect([options(root), chosen(root)]).toEqual([['Eco', 'Standard', 'Turbo'], ['Standard']]);
    expect(row(root, 'suction').parentElement!.querySelector('.setting-options')!.getAttribute('aria-label')).toBe('Suction');
    await openRow(root, 'water');
    expect([options(root), chosen(root)]).toEqual([['Low', 'Medium', 'High'], ['Medium']]);
    expect([row(root, 'suction'), row(root, 'water')].map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    await openRow(root, 'water');
    expect(options(root)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('are named in Polish', async () => {
    const { root } = await open(docked, { language: 'pl' });
    expect(settingRows(root)).toEqual(['Tryb Automatyczny', 'Ssanie Standardowe ›', 'Woda Średnio ›']);
    await openRow(root, 'water');
    expect(options(root)).toEqual(['Mało', 'Średnio', 'Dużo']);
  });

  it('call the lowest suction as the model does', async () => {
    const { root } = await open({ ...docked, model: { ...docked.model, eco_suction: false } });
    await openRow(root, 'suction');
    expect(options(root)).toEqual(['Gentle', 'Standard', 'Turbo']);
  });

  it('send one request with the mode and what the user saw, and keep the value until the vacuum tells', async () => {
    const { root, press, calls, push, answer } = await open();
    await openRow(root, 'suction');
    await press('Standard');
    expect(calls).toEqual([]);
    await press('Turbo');
    await press('Turbo');
    await press('Eco');
    await openRow(root, 'water');
    await press('Dry');
    expect(calls.map(({ message }) => message)).toEqual([
      { type: 'roborock_dashboard/wet_dry_control', device_id: DEVICE, action: 'set_cleaning', setting: 'suction', value: 4, seen: 3, mode: 1 },
    ]);
    // The ring is in the choice, and everything else waits.
    expect(texts(root, '[aria-busy="true"]')).toEqual(['Turbo']);
    expect([row(root, 'suction'), row(root, 'water')].map((one) => [one.getAttribute('aria-disabled'), one.classList.contains('dim')])).toEqual([
      ['true', false],
      ['true', true],
    ]);
    expect([settingRows(root), chosen(root)]).toEqual([OPEN, ['Standard']]);
    await push({ ...docked, controls: withCleaning({ suction: { ...held.suction, value: 4 } }) });
    await answer('ok');
    expect([settingRows(root)[1], chosen(root)]).toEqual(['Suction Turbo ›', ['Turbo']]);
    expect(root.querySelector('[aria-busy], [aria-disabled], .dim, .wet-dry-notice')).toBeNull();
  });

  it.each<[string, object]>([
    ['docked', sponge],
    ['in a pause of Auto', pausedIn(1, sponge)],
  ])('send the mode that is on now, %s with Sponge', async (_, raw) => {
    const { root, press, calls } = await open(raw);
    await openRow(root, 'suction');
    await press('Turbo');
    expect(calls[0].message).toMatchObject({ action: 'set_cleaning', setting: 'suction', value: 4, seen: 3, mode: 3 });
  });

  it('show the ring in the row of one that was closed before the answer', async () => {
    const { root, press } = await open();
    await openRow(root, 'suction');
    button(root, 'Turbo')!.focus();
    await press('Turbo');
    await escape();
    expect([options(root), row(root, 'suction').getAttribute('aria-busy')]).toEqual([[], 'true']);
  });

  it('have a dash where the value is not known, to choose from where that may be tried', async () => {
    const unknown = { suction: { ...held.suction, value: null } };
    const { root, press, calls } = await open({ ...docked, controls: withCleaning(unknown) });
    expect(settingRows(root)[1]).toBe('Suction – ›');
    await openRow(root, 'suction');
    expect(chosen(root)).toEqual([]);
    await press('Standard');
    expect(calls[0].message).toMatchObject({ setting: 'suction', value: 3, seen: null, mode: 1 });
    const plain = await open({ ...docked, controls: withCleaning({ ...unknown, editable: ['water'] }) });
    expect(settingRows(plain.root)).toEqual(['Mode Auto', 'Suction –', 'Water Medium ›']);
  });

  it('say what came of a change under its row, open or not', async () => {
    const { root, press, answer } = await open();
    await openRow(root, 'water');
    await press('High');
    await answer('timeout');
    const said = () => texts(row(root, 'water').nextElementSibling!, '[role="status"]');
    expect(said()).toEqual(['The vacuum didn\'t confirm the change of "Water". Check what is set now.']);
    await openRow(root, 'water');
    expect(said()).toHaveLength(1);
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('never have the notice of the dock program, nor the dock theirs', async () => {
    const { root, press, answer } = await open();
    await toggle(root);
    await press('Quiet');
    await answer('refused', 'settings_changed');
    expect(root.querySelector('.wet-dry-clean [role="status"]')).toBeNull();
    await openRow(root, 'suction');
    await press('Turbo');
    await answer('refused', 'settings_changed');
    expect(root.querySelector('.wet-dry-dock [role="status"]')).toBeNull();
    expect(root.querySelectorAll('.wet-dry-clean [role="status"]')).toHaveLength(1);
  });

  it.each<[string, object]>([['the rows', cleaning], ['the section', selfCleaning]])('leave the notice in the warnings, once, where %s went', async (_, next) => {
    const { root, press, answer, push } = await open();
    await openRow(root, 'suction');
    await press('Turbo');
    await push(next);
    await answer('refused', 'state_changed');
    expect(texts(root, '[role="status"]')).toEqual(["The vacuum's state has changed. Nothing was sent."]);
    expect(root.querySelectorAll('.now-warnings [role="status"]')).toHaveLength(1);
  });

  it('close as the mode changes, also where the new one has the row too, and stay closed', async () => {
    const { root, push } = await open();
    await openRow(root, 'suction');
    button(root, 'Turbo')!.focus();
    await push(sponge);
    expect([options(root), document.activeElement]).toEqual([[], row(root, 'suction')]);
    await push(docked);
    expect(options(root)).toEqual([]);
    expect(debug).toHaveBeenCalledWith('roborock-dashboard-card: controls: the open %s closed (nothing to change now)', 'suction');
  });

  it('are scrolled into view as they open, not as the card takes another width', async () => {
    // jsdom has no scrolling: what is asked of the browser is all there is to see.
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { root, size } = await open();
      expect(scroll).not.toHaveBeenCalled();
      await openRow(root, 'water');
      expect(scroll.mock.contexts).toEqual([row(root, 'water').parentElement]);
      expect(scroll.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
      await size.set(MEDIUM);
      await size.set(WIDE);
      await openRow(root, 'water');
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('close by Esc, with the focus on the row', async () => {
    const { root } = await open();
    await openRow(root, 'water');
    button(root, 'High')!.focus();
    await escape();
    expect([options(root), document.activeElement]).toEqual([[], row(root, 'water')]);
  });

  it('stay open as the card takes another width', async () => {
    const { root, size } = await open();
    await openRow(root, 'water');
    for (const width of [MEDIUM, WIDE, PHONE]) {
      await size.set(width);
      expect(options(root)).toHaveLength(3);
    }
  });

  it.each<[string, object, object, string]>([
    ['its plain row', docked, { ...docked, controls: withCleaning({ editable: [] }) }, '.wet-dry-suction'],
    ['the mode, in one that is fixed', docked, inMode(2), '.wet-dry-clean .setting-row'],
    ['This clean, as the vacuum cleans', docked, cleaning, '.this-clean'],
    ['a row of This clean in a pause', docked, inPause, '.this-clean .wet-dry-suction'],
    ['This clean, as it goes on', inPause, cleaning, '.this-clean'],
    ['the panel, not a button of the dock', docked, selfCleaning, '.panel'],
  ])('give a lost focus to %s', async (_, before, after, place) => {
    const { root, push } = await open(before);
    await openRow(root, 'suction');
    button(root, 'Turbo')!.focus();
    await push(after);
    expect(options(root)).toEqual([]);
    expect(root.querySelector(place)).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector(place));
  });
});

describe('the reset of a part', () => {
  const partRow = (root: ParentNode, name: string) =>
    [...root.querySelectorAll<HTMLElement>('.part')].find((row) => row.querySelector('.part-name')!.textContent === name)!;
  const openPart = (root: ParentNode, name: string) => act(() => partRow(root, name).click());
  const question = (root: ParentNode) => texts(root, '.part-question p');

  it.each([['Filter', 'filter'], ['Roller', 'brush']])('asks first and then sends that of %s', async (name, part) => {
    const { root, press, calls, answer } = await open();
    await openPart(root, name);
    expect(partRow(root, name).getAttribute('aria-expanded')).toBe('true');
    expect(question(root)).toEqual(['Part replaced? The counter starts again, and this cannot be undone.']);
    expect(calls).toEqual([]);
    button(root, 'Reset the counter')!.focus();
    await press('Reset the counter');
    await press('Reset the counter');
    expect(calls.map(({ message }) => message)).toEqual([
      { type: 'roborock_dashboard/wet_dry_control', device_id: DEVICE, action: 'reset_part', part },
    ]);
    expect(texts(root, '[aria-busy="true"]')).toEqual(['Reset the counter']);
    await answer('ok');
    expect([question(root), document.activeElement]).toEqual([[], partRow(root, name)]);
  });

  it.each<[string, (press: (label: string) => unknown) => unknown]>([
    ['Cancel', (press) => press('Cancel')],
    ['Esc', () => escape()],
  ])('closes by %s and sends nothing', async (_, close) => {
    const { root, press, calls } = await open();
    await openPart(root, 'Filter');
    button(root, 'Cancel')!.focus();
    await close(press);
    expect([question(root), document.activeElement, calls]).toEqual([[], partRow(root, 'Filter'), []]);
  });

  it('waits while something else is asked of the dock', async () => {
    const { root, press, sent } = await open();
    await press('Dry');
    await openPart(root, 'Filter');
    await press('Reset the counter');
    expect(sent()).toEqual(['start_drying']);
    expect(button(root, 'Reset the counter')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('says why it was not sent while Home Assistant is not connected, each time', async () => {
    const { root, press, calls } = await open(docked, { connected: false });
    const said = () => texts(root, '.wet-dry-parts .part-notice');
    for (let time = 0; time < 2; time++) {
      await openPart(root, 'Roller');
      // The notice of the time before does not close it.
      expect([question(root).length, said()]).toEqual([1, []]);
      button(root, 'Reset the counter')!.focus();
      await press('Reset the counter');
      expect([question(root), said()]).toEqual([[], ['It is not known what the vacuum is doing now. Nothing was sent. Try again in a moment.']]);
      expect(document.activeElement).toBe(partRow(root, 'Roller'));
    }
    expect(calls).toEqual([]);
  });

  it('leaves the question of another part open', async () => {
    const { root, press } = await open(docked, { connected: false });
    await openPart(root, 'Filter');
    await press('Dry');
    expect(question(root)).toHaveLength(1);
  });

  it('says what came of it under its row', async () => {
    const { root, press, answer } = await open();
    await openPart(root, 'Roller');
    await press('Reset the counter');
    await answer('timeout');
    expect(partRow(root, 'Roller').nextElementSibling!.textContent).toBe(
      "The vacuum didn't confirm the reset. Check whether the value changed.",
    );
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  const noReset = { ...docked, controls: { ...docked.controls, parts: false } };

  it('has plain rows where it cannot be done, and gives them the focus of an open one', async () => {
    const { root, push } = await open();
    await openPart(root, 'Roller');
    button(root, 'Cancel')!.focus();
    await push(noReset);
    const row = partRow(root, 'Roller');
    expect([question(root), row.tagName, row.querySelectorAll('.icon').length]).toEqual([[], 'DIV', 1]);
    expect(document.activeElement).toBe(row);
    await push(docked);
    expect([question(root), document.activeElement]).toEqual([[], partRow(root, 'Roller')]);
  });

  it('keeps the question of one on its way until the answer, which then stands under the plain row', async () => {
    const { root, press, push, answer } = await open();
    await openPart(root, 'Filter');
    button(root, 'Reset the counter')!.focus();
    await press('Reset the counter');
    await push(noReset);
    expect(question(root)).toHaveLength(1);
    await answer('timeout');
    expect([question(root), partRow(root, 'Filter').tagName]).toEqual([[], 'DIV']);
    expect(partRow(root, 'Filter').nextElementSibling!.className).toContain('part-notice');
    expect(document.activeElement).toBe(partRow(root, 'Filter'));
  });
});

describe('the dock that goes with the vacuum lifted', () => {
  const lifted = { ...cleaning, controls: { ...cleaning.controls, buttons: [] } };
  const byHand = { ...docked, phase: 'handheld', code: 14, controls: withButtons() };

  it.each<[string, object, string]>([
    ['This clean', lifted, '.this-clean'],
    ['the panel where no clean is told', byHand, '.panel'],
  ])('gives the focus of a button to %s', async (_, after, place) => {
    const { root, push } = await open();
    button(root, 'Dry')!.focus();
    await push(after);
    expect(section(root, 'Dock')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector(place));
  });

  it('gives the focus of an open program there too', async () => {
    const { root, push } = await open();
    await toggle(root);
    button(root, 'Quiet')!.focus();
    await push(lifted);
    expect(document.activeElement).toBe(root.querySelector('.this-clean'));
  });

  const WARNINGS = '.now-warnings [role="status"]';
  it('leaves its notice in the warnings of the card, once and beside an error', async () => {
    const { root, press, push, answer } = await open();
    await press('Dry');
    await push({ ...lifted, error: { code: 20001, at: cleaning.now } });
    await answer('refused', 'state_changed');
    const CHANGED = "The vacuum's state has changed. Nothing was sent.";
    expect(texts(root, WARNINGS)).toEqual([CHANGED]);
    expect(root.querySelectorAll('.now-warnings li')).toHaveLength(2);
    expect(root.textContent!.split(CHANGED)).toHaveLength(2);
    // Back on the dock it does something else, so the notice is over.
    await push(docked);
    expect(root.querySelector('.now-warnings, .wet-dry-notice')).toBeNull();
  });

  it('leaves that of the program there too, and that of a part that is not told any more', async () => {
    const { root, press, push, answer } = await open();
    await toggle(root);
    await press('Quiet');
    await push(lifted);
    await answer('refused', 'state_changed');
    expect(texts(root, WARNINGS)).toHaveLength(1);
    await act(() => root.querySelector<HTMLElement>('button.part')!.click());
    await press('Reset the counter');
    await push({ ...lifted, parts: [] });
    await answer('timeout');
    expect(texts(root, WARNINGS)).toEqual(["The vacuum didn't confirm the reset. Check whether the value changed."]);
  });
});

it('logs the state as it changes, without a name', async () => {
  const fake = fakeConnection();
  await mount(<WetDryShell hass={fakeHass({ connection: fake.connection })} device={DEVICE} panel={false} controls t={createTranslator('en')} />);
  for (const raw of [docked, docked, { ...docked, phase: 'unknown', code: 77 }, offline]) {
    await settle(() => fake.subscriptions[0].send(raw));
  }
  expect(debug.mock.calls.filter(([line]: unknown[]) => String(line).includes('the wet-dry vacuum: ')).map(([, value]: unknown[]) => value)).toEqual([
    'loading', 'docked', 'unknown (code 77)', 'cleaning, not of now',
  ]);
});

describe('a quick press after something moved', () => {
  let now: number;
  beforeEach(() => {
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  /** A tap at a place of its own: that two of them are near each other is for ui/taps.ts. */
  let place = 0;
  const tapOn = (target: Element) =>
    act(() => {
      place += 100;
      const at = { bubbles: true, cancelable: true, composed: true, detail: 1, clientX: place, clientY: 100, pointerType: 'touch' };
      sendEvent(target, new PointerEvent('pointerdown', { ...at, isPrimary: true }));
      sendEvent(target, new PointerEvent('click', at));
    });
  const partRow = (root: ParentNode) => root.querySelector('.wet-dry-parts .part')!;
  const RESET = 'Reset the counter';

  it.each([['refused', 'state_changed'], ['timeout', null], ['unavailable', null]])('sends nothing as the notice of %s comes, a later one does', async (code, reason) => {
    const { root, answer, sent } = await open();
    await tapOn(button(root, 'Dry')!);
    now += 2 * QUICK;
    await answer(code, reason);
    expect(texts(root, '.wet-dry-notice')).toHaveLength(1);
    now += QUICK - 100;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual(['start_drying']);
    now += 200;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual(['start_drying', 'start_drying']);
  });

  it('sends nothing as a notice goes', async () => {
    const { root, answer, push, sent } = await open();
    await tapOn(button(root, 'Dry')!);
    await answer('refused', 'battery');
    now += 2 * QUICK;
    // The buttons stay what they are.
    await push({ ...docked, last_seen: docked.last_seen + 60 });
    expect(root.querySelector('.wet-dry-notice')).toBeNull();
    now += 100;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toHaveLength(1);
    now += QUICK;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toHaveLength(2);
  });

  it('chooses nothing as the notice of the program comes', async () => {
    const { root, answer, sent } = await open();
    await toggle(root);
    now += QUICK;
    await tapOn(button(root, 'Steam')!);
    await answer('refused', 'settings_changed');
    now += 100;
    await tapOn(button(root, 'Quiet')!);
    expect(sent()).toHaveLength(1);
    now += QUICK;
    await tapOn(button(root, 'Quiet')!);
    expect(sent()).toHaveLength(2);
  });

  it('chooses nothing as the program opens', async () => {
    const { root, sent } = await open();
    await tapOn(programRow(root));
    now += 100;
    await tapOn(button(root, 'Steam')!);
    expect(sent()).toEqual([]);
    now += QUICK;
    await tapOn(button(root, 'Steam')!);
    expect(sent()).toEqual(['set_program']);
  });

  const suctionRow = (root: ParentNode) => root.querySelector('.wet-dry-suction')!;
  const cleaningControls = (more: object) => ({ ...docked, controls: { ...docked.controls, cleaning: { ...docked.controls.cleaning, ...more } } });

  it('chooses nothing as the suction opens', async () => {
    const { root, sent } = await open();
    await tapOn(suctionRow(root));
    now += 100;
    await tapOn(button(root, 'Turbo')!);
    expect(sent()).toEqual([]);
    now += QUICK;
    await tapOn(button(root, 'Turbo')!);
    expect(sent()).toEqual(['set_cleaning']);
  });

  it.each<[string, object, object]>([
    ['a row becomes plain', docked, cleaningControls({ editable: ['water'] })],
    ['the note of Sponge comes', cleaningControls({ editable: [] }), cleaningControls({ mode: 3, water: null, editable: [] })],
    [
      'the note of a fixed mode comes',
      { ...docked, mode: { mode: 9, suction: null, water: null }, controls: { ...docked.controls, cleaning: null } },
      { ...docked, mode: { mode: 2, suction: null, water: null }, controls: { ...docked.controls, cleaning: null } },
    ],
    ['the rows go for a fixed mode', docked, { ...docked, mode: { mode: 2, suction: null, water: null }, controls: { ...docked.controls, cleaning: null } }],
  ])('sends nothing as %s', async (_, before, after) => {
    const { root, push, sent } = await open(before);
    now += QUICK;
    await push(after);
    now += 100;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual([]);
    now += QUICK;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual(['start_drying']);
  });

  it('counts where only the value of the suction changed', async () => {
    const { root, push, sent } = await open();
    await tapOn(suctionRow(root));
    now += 2 * QUICK;
    await push(cleaningControls({ suction: { value: 2, choices: [2, 3, 4] } }));
    await tapOn(button(root, 'Turbo')!);
    expect(sent()).toEqual(['set_cleaning']);
  });

  it('resets nothing as the question comes, and presses nothing as it goes', async () => {
    const { root, sent } = await open();
    await tapOn(partRow(root));
    now += 100;
    await tapOn(button(root, RESET)!);
    expect(sent()).toEqual([]);
    now += QUICK;
    await tapOn(button(root, 'Cancel')!);
    now += 100;
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual([]);
    now += QUICK;
    await tapOn(partRow(root));
    now += QUICK;
    await tapOn(button(root, RESET)!);
    expect(sent()).toEqual(['reset_part']);
  });

  it('sends nothing as an error comes over the dock, or a reason under its buttons', async () => {
    const { root, push, sent } = await open();
    const blocked = { action: 'start_self_clean', blocked: 'battery', needs: 15 };
    const free = { action: 'start_drying', blocked: null, needs: null };
    const wrong = { ...docked, error: { code: 1, at: null } };
    for (const next of [wrong, { ...wrong, controls: { ...docked.controls, buttons: [blocked, free] } }]) {
      now += QUICK;
      await push(next);
      now += 100;
      await tapOn(button(root, 'Dry')!);
      expect(sent()).toEqual([]);
    }
  });

  it.each([['the program opens or closes for a change', programControls({ editable: [] })], ['the parts do', { ...docked.controls, parts: false }]])(
    'sends nothing as %s', async (_, controls) => {
      const { root, push, sent } = await open();
      for (const next of [{ ...docked, controls }, docked]) {
        now += QUICK;
        await push(next);
        now += 100;
        await tapOn(button(root, 'Dry')!);
        expect(sent()).toEqual([]);
      }
    });

  it('opens nothing as the row of the schedule comes over the program', async () => {
    const { root, push } = await open({ ...docked, schedule: null });
    const program = () => root.querySelector('button.wet-dry-program')!;
    now += QUICK;
    await push(docked);
    now += 100;
    await tapOn(program());
    expect(program().getAttribute('aria-expanded')).toBe('false');
    now += QUICK;
    await tapOn(program());
    expect(program().getAttribute('aria-expanded')).toBe('true');
  });

  it('counts where only a figure changed', async () => {
    const { root, push, sent } = await open();
    await push({ ...docked, battery: { level: 50, at: 1 }, last_seen: docked.last_seen + 60 });
    await tapOn(button(root, 'Dry')!);
    expect(sent()).toEqual(['start_drying']);
  });
});

describe('the tabs', () => {
  const tabs = (root: ParentNode) => texts(root, 'nav button');
  const current = (root: ParentNode) => texts(root, 'nav [aria-current="page"]');
  const withSettings = (settings: object | null) => ({ ...docked, controls: { ...docked.controls, settings } });
  const inSettings = async (raw: object = docked, options = {}) => {
    const card = await open(raw, options);
    await card.press('Settings');
    return card;
  };

  it('are Now, History and Settings, with Now open', async () => {
    const { root } = await open(docked, { language: 'pl' });
    expect(tabs(root)).toEqual(['Teraz', 'Historia', 'Ustawienia']);
    expect(current(root)).toEqual(['Teraz']);
    expect([...root.querySelectorAll('nav path')].map((path) => path.getAttribute('d'))).toEqual([ICONS.wetDryVacuum, ICONS.history, ICONS.settings]);
    // Under the head, as those of a robot.
    expect(root.querySelector('header')!.nextElementSibling!.tagName).toBe('NAV');
  });

  it.each<[string, object, boolean]>([
    ['a basic model', basic, true],
    ['a card without controls', docked, false],
    ['an integration without settings', withSettings(null), true],
    ['a vacuum without a setting', withSettings({ rows: [], editable: true, locked: false }), true],
  ])('are Now and History for %s', async (_, raw, controls) => {
    const { root, press } = await open(raw, { controls });
    expect([tabs(root), current(root)]).toEqual([['Now', 'History'], ['Now']]);
    expect(titles(root)).toContain(PARTS);
    await press('History');
    expect(current(root)).toEqual(['History']);
    expect(titles(root)).not.toContain(PARTS);
  });

  it('change what is under them, and keep the head', async () => {
    const { root, press } = await open();
    const before = root.querySelector('header')!.outerHTML;
    const sections = titles(root);
    await press('Settings');
    expect(current(root)).toEqual(['Settings']);
    expect(titles(root)).not.toEqual(sections);
    expect(root.querySelector('.wet-dry-drawing')).toBeNull();
    expect(root.querySelector('header')!.outerHTML).toBe(before);
    await press('Now');
    expect(titles(root)).toEqual(sections);
  });

  it('begin at Now with each load, as nothing is stored', async () => {
    const stored = vi.spyOn(Storage.prototype, 'setItem');
    await inSettings();
    expect(current((await open()).root)).toEqual(['Now']);
    expect(stored).not.toHaveBeenCalled();
  });

  it('have an error on both', async () => {
    const { root, press } = await open({ ...docked, error: { code: 20001, at: docked.now } });
    const warning = texts(root, '.part-warnings');
    expect(warning).toHaveLength(1);
    await press('Settings');
    expect(texts(root, '.part-warnings')).toEqual(warning);
  });

  it('stay, with the open one, while the integration has no state or is away', async () => {
    const { fake, root, push } = await inSettings();
    await push({ state: 'waiting' });
    expect([tabs(root), current(root), titles(root)]).toEqual([['Now', 'History', 'Settings'], ['Settings'], []]);
    await push(docked);
    expect(current(root)).toEqual(['Settings']);
    await push(offline);
    expect(current(root)).toEqual(['Settings']);
    await settle(() => fake.lose());
    expect(current(root)).toEqual(['Settings']);
  });

  it('go to Now for good once there are no settings, with a lost focus on the panel', async () => {
    const { root, push } = await inSettings();
    root.querySelectorAll<HTMLElement>('nav button')[2].focus();
    await push(withSettings(null));
    expect(tabs(root)).toEqual(['Now', 'History']);
    expect(titles(root)).toContain(PARTS);
    expect(document.activeElement).toBe(root.querySelector('.panel'));
    await push(docked);
    expect(current(root)).toEqual(['Now']);
  });

  it.each(['Now', 'History'])('leave %s open, with its focus, as Settings goes', async (name) => {
    const { root, push, press } = await open();
    await press(name);
    button(root, name)!.focus();
    await push(withSettings(null));
    expect(current(root)).toEqual([name]);
    expect(document.activeElement).toBe(button(root, name));
  });

  it('take no focus as they go that the user has elsewhere, or that was nowhere', async () => {
    const { push } = await inSettings();
    await push(withSettings(null));
    expect(document.activeElement).toBe(document.body);
  });

  it('go to Now as the card loses its controls', async () => {
    const { root, hass } = await inSettings();
    const draw = (controls: boolean) => mount(<WetDryShell hass={hass} device={DEVICE} panel={false} controls={controls} t={createTranslator('en')} />, root);
    await draw(false);
    expect([tabs(root), current(root)]).toEqual([['Now', 'History'], ['Now']]);
    await draw(true);
    expect(current(root)).toEqual(['Now']);
  });

  it('let a request of the dock go on, whose notice is only on Now', async () => {
    const { root, press, answer, sent } = await open();
    await press('Self-clean');
    await press('Settings');
    await answer('timeout');
    expect(root.textContent).not.toContain("didn't confirm");
    await press('Now');
    expect(texts(root, '.wet-dry-notice li')).toEqual(["The vacuum didn't confirm the start. It may have started anyway."]);
    expect(sent()).toEqual(['start_self_clean']);
  });
});
