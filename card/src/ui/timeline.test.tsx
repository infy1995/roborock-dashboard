import type { TimelineEvent } from '../data/types';
import { formatTime } from '../format/dates';
import type { StepGroup } from '../format/steps';
import { createTranslator } from '../i18n';
import { button, mount, settle, texts } from '../testing/fake-hass';
import { finger, guardTaps } from '../testing/finger';
import { ICONS } from './icons';
import { StepsSection, Timeline } from './timeline';

const t = createTranslator('en');
const rooms = { '16': 'Kitchen', '17': 'Living room' };

let clock = 1700000000;
function event(type: string, values: Record<string, number> = {}, rawType = 0): TimelineEvent {
  clock += 60;
  return { time: clock, type, raw_type: rawType, values };
}

const first: StepGroup = { head: null, steps: [event('mop_attach', { '7': 1 })] };
const living: StepGroup = {
  head: event('segment_clean_start', { '2': 17 }),
  steps: [event('dust_collection_start', { '541': 4 })],
};
const kitchen: StepGroup = {
  head: event('segment_clean_start', { '2': 16, '3': 3, '6': 2 }),
  steps: [
    event('parameter_set', { '211': 1, '212': 71834, '213': 65938 }),
    event('mop_wash_start', { '521': 10 }),
    event('error', { '311': 38 }),
    event('segment_skipped', { '2': 17 }),
    event('unknown', {}, 99),
  ],
};
const groups = [first, living, kitchen];

const labels = (root: ParentNode) => texts(root, '.step-label');

describe('timeline', () => {
  it('runs down in time: the oldest group and step on top, in two levels', async () => {
    const root = await mount(<Timeline groups={groups} rooms={rooms} t={t} />);
    expect(root.querySelector('ol.timeline')).not.toBeNull();
    expect(labels(root)).toEqual([
      'Mop attached',
      'Start: Living room',
      'Emptying the bin',
      'Start: Kitchen',
      'Cleaning mode changed by hand',
      'Mop wash',
      'Check the clean water tank',
      'Skipped: Living room',
      'Unknown step (99)',
    ]);
    const items = root.querySelectorAll('ol.timeline > li');
    expect(items).toHaveLength(3);
    expect(texts(items[1], ':scope > .step .step-label')).toEqual(['Start: Living room']);
    expect(texts(items[1], ':scope > ol .step-label')).toEqual(['Emptying the bin']);
    // The steps before the first big one stand alone.
    expect(items[0].querySelector(':scope > .step')).toBeNull();
    expect(button(root, 'Show earlier')).toBeUndefined();
  });

  it('gives every step its time and the line under it', async () => {
    const root = await mount(<Timeline groups={[living]} rooms={rooms} t={t} />);
    expect(texts(root, 'time')).toEqual([
      formatTime(living.head!.time),
      formatTime(living.steps[0].time),
    ]);
    expect(root.querySelector('time')?.getAttribute('datetime')).toBe(
      new Date(living.head!.time * 1000).toISOString(),
    );
    expect(texts(root, '.step-detail')).toEqual(['Max']);
  });

  it('says the settings once, and all of them again of the room in progress and of a start shown alone', async () => {
    const values = { '3': 4, '4': 25, '5': 0 };
    const clean: StepGroup[] = [
      { head: event('clean_start', values), steps: [] },
      { head: event('segment_clean_start', { '2': 16, ...values }), steps: [] },
      { head: event('segment_clean_start', { '2': 17, ...values }), steps: [] },
    ];
    const line = 'Vac & Mop, suction: max, water: low, 5, route: standard';
    const past = await mount(<Timeline groups={clean} rooms={rooms} t={t} />);
    expect(texts(past, '.step-detail')).toEqual([line]);
    const running = await mount(<Timeline groups={clean} rooms={rooms} t={t} currentRoom={17} />);
    expect(texts(running, '.step-detail')).toEqual([line, line]);
    const short = await mount(<Timeline groups={clean} rooms={rooms} t={t} recent={2} />);
    expect(texts(short, '.step-detail')).toEqual([line]);
    button(short, 'Show earlier')!.click();
    await settle();
    expect(texts(short, '.step')).toHaveLength(3);
    expect(texts(short, '.step-detail')).toEqual([line]);
  });

  it('marks problems, which keep their text', async () => {
    const root = await mount(<Timeline groups={[kitchen]} rooms={rooms} t={t} />);
    expect(texts(root, '.step.warning .step-label')).toEqual([
      'Check the clean water tank',
    ]);
  });

  it('a room start has the start icon and a finish the finish icon', async () => {
    const done: StepGroup = { head: event('task_end'), steps: [] };
    const root = await mount(<Timeline groups={[living, done]} rooms={rooms} t={t} />);
    const nodes = [...root.querySelectorAll('.step .node')];
    expect(nodes.map((node) => node.className)).toEqual([
      'node start',
      'node other',
      'node finish',
    ]);
    const drawn = (node: Element) => node.querySelector('path')!.getAttribute('d');
    expect(drawn(nodes[0])).toBe(ICONS.start);
    expect(drawn(nodes[1])).toBe(ICONS.dustEmpty);
    expect(drawn(nodes[2])).toBe(ICONS.finish);
    const svg = nodes[0].querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('16');
    // Decoration: the label beside it says what the step is.
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('a skipped room and a pause have the icons of Skip and Pause, a step without its own the dot', async () => {
    const small: StepGroup = {
      head: living.head,
      steps: [event('segment_skipped', { '2': 16 }), event('state_change', { '111': 18, '112': 10 }), event('mop_attach', { '7': 1 })],
    };
    const root = await mount(<Timeline groups={[small]} rooms={rooms} t={t} />);
    const drawn = [...root.querySelectorAll('.step .node path')].map((path) => path.getAttribute('d'));
    expect(drawn).toEqual([ICONS.start, ICONS.skip, ICONS.pause, ICONS.step]);
  });

  it('a warning step is marked by colour, not underlined', async () => {
    const root = await mount(<Timeline groups={[kitchen]} rooms={rooms} t={t} />);
    const warnings = [...root.querySelectorAll('.step.warning')];
    expect(warnings).toHaveLength(1);
    for (const step of warnings) {
      expect(step.querySelector('.node')!.className).toBe('node warning');
      expect(step.querySelector('.node path')!.getAttribute('d')).toBe(ICONS.warning);
    }
    // That no underline is drawn is checked in a browser, in e2e/look.spec.ts.
  });

  it('a low-battery step keeps the warning tint with the battery icon', async () => {
    const low: StepGroup = {
      head: event('segment_clean_start', { '2': 16 }),
      steps: [event('state_change', { '111': 5, '112': 6, '1': 12 })],
    };
    const root = await mount(<Timeline groups={[low]} rooms={rooms} t={t} />);
    const step = root.querySelector('.step.warning')!;
    expect(step.querySelector('.node')!.className).toBe('node warning');
    expect(step.querySelector('.node path')!.getAttribute('d')).toBe(ICONS.lowBattery);
  });

  it('the low-battery error has the same battery icon and the warning tint', async () => {
    const low: StepGroup = { head: null, steps: [event('error', { '311': 12 })] };
    const root = await mount(<Timeline groups={[low]} rooms={rooms} t={t} />);
    const node = root.querySelector('.step.warning .node')!;
    expect(node.className).toBe('node warning');
    expect(node.querySelector('path')!.getAttribute('d')).toBe(ICONS.lowBattery);
  });

  it('marks the latest start of the room being cleaned', async () => {
    const again: StepGroup = { head: event('segment_clean_start', { '2': 16 }), steps: [] };
    const root = await mount(
      <Timeline groups={[kitchen, living, again]} rooms={rooms} t={t} currentRoom={16} />,
    );
    expect(texts(root, '[aria-current="step"] .step-label')).toEqual(['Kitchen, in progress']);
    expect(labels(root).at(-1)).toBe('Kitchen, in progress');
    expect(labels(root)).toContain('Start: Kitchen');
  });

  it('marks nothing without a room, or for a head that is not a room start', async () => {
    const start: StepGroup = { head: event('clean_start', { '252': 1, '2': 16 }), steps: [] };
    const none = await mount(<Timeline groups={[start, living]} rooms={rooms} t={t} />);
    expect(none.querySelector('[aria-current]')).toBeNull();
    const other = await mount(
      <Timeline groups={[start, living]} rooms={rooms} t={t} currentRoom={16} />,
    );
    expect(other.querySelector('[aria-current]')).toBeNull();
  });

  it('does not take a start without a room number for the current room', async () => {
    const nameless: StepGroup = { head: event('segment_clean_start'), steps: [] };
    const root = await mount(<Timeline groups={[nameless]} rooms={rooms} t={t} />);
    expect(root.querySelector('[aria-current]')).toBeNull();
    expect(labels(root)).toEqual(['Room clean start']);
  });

  it('shows the newest steps of the current group until asked for the earlier ones', async () => {
    const root = await mount(<Timeline groups={groups} rooms={rooms} t={t} recent={4} />);
    const short = [
      'Start: Kitchen',
      'Mop wash',
      'Check the clean water tank',
      'Skipped: Living room',
      'Unknown step (99)',
    ];
    expect(labels(root)).toEqual(short);
    const items = [...root.querySelectorAll('li')];
    expect(button(root, 'Show earlier')!.getAttribute('aria-expanded')).toBe('false');
    await settle(() => button(root, 'Show earlier')!.click());
    expect(labels(root)).toHaveLength(9);
    expect(labels(root)[0]).toBe('Mop attached');
    expect(button(root, 'Show earlier')).toBeUndefined();
    expect(button(root, 'Hide earlier')!.getAttribute('aria-expanded')).toBe('true');
    await settle(() => button(root, 'Hide earlier')!.click());
    expect(labels(root)).toEqual(short);
    expect(button(root, 'Show earlier')!.getAttribute('aria-expanded')).toBe('false');
    const again = [...root.querySelectorAll('li')];
    expect(again).toHaveLength(items.length);
    items.forEach((item, index) => expect(again[index]).toBe(item));
  });

  it('keeps one button above the list, with the focus, in both directions', async () => {
    const root = await mount(<Timeline groups={groups} rooms={rooms} t={t} recent={4} />);
    const toggle = button(root, 'Show earlier')!;
    toggle.focus();
    for (const text of ['Hide earlier', 'Show earlier']) {
      await settle(() => toggle.click());
      expect(root.querySelectorAll('button')).toHaveLength(1);
      expect(button(root, text)).toBe(toggle);
      expect(toggle.nextElementSibling).toBe(root.querySelector('ol'));
      expect(document.activeElement).toBe(toggle);
    }
    expect(root.querySelector('[tabindex]')).toBeNull();
  });

  it('takes a quick second tap on its button, which hides them again', async () => {
    const { leave } = await guardTaps();
    const root = await mount(<Timeline groups={groups} rooms={rooms} t={t} recent={4} />);
    const toggle = button(root, 'Show earlier')!;
    await finger(toggle);
    expect(toggle.textContent).toBe('Hide earlier');
    await finger(toggle);
    expect(toggle.textContent).toBe('Show earlier');
    leave();
  });

  it('keeps the focus and the older items when a live step arrives', async () => {
    const before: StepGroup = { ...kitchen, steps: kitchen.steps.slice(0, -1) };
    const root = await mount(<Timeline groups={[living, before]} rooms={rooms} t={t} recent={4} />);
    const toggle = button(root, 'Show earlier')!;
    toggle.focus();
    await settle(() => toggle.click());
    const items = [...root.querySelectorAll('li')];
    // A step more under the current room, then a new room.
    const next: StepGroup = { head: event('segment_clean_start', { '2': 17 }), steps: [] };
    await mount(<Timeline groups={[living, kitchen, next]} rooms={rooms} t={t} recent={4} />, root);
    await settle();
    expect(document.activeElement).toBe(toggle);
    const after = [...root.querySelectorAll('li')];
    expect(after).toHaveLength(items.length + 2);
    items.forEach((item, index) => expect(after[index]).toBe(item));
    expect(labels(root).at(-1)).toBe('Start: Living room');
  });

  it('keeps the shown steps in place when the newest ones move on', async () => {
    const before: StepGroup = { ...kitchen, steps: kitchen.steps.slice(0, -1) };
    const root = await mount(<Timeline groups={[before]} rooms={rooms} t={t} recent={4} />);
    const shown = [...root.querySelectorAll('ol ol > li')];
    await mount(<Timeline groups={[kitchen]} rooms={rooms} t={t} recent={4} />, root);
    const after = [...root.querySelectorAll('ol ol > li')];
    expect(after).toHaveLength(4);
    expect(after[0]).toBe(shown[1]);
    expect(after[2]).toBe(shown[3]);
    expect(labels(root).at(-1)).toBe('Unknown step (99)');
  });

  it('offers earlier steps only when some are hidden', async () => {
    const one = await mount(<Timeline groups={[living]} rooms={rooms} t={t} recent={4} />);
    expect(button(one, 'Show earlier')).toBeUndefined();
    const two = await mount(<Timeline groups={[first, living]} rooms={rooms} t={t} recent={4} />);
    expect(button(two, 'Show earlier')).toBeDefined();
    const long = await mount(<Timeline groups={[kitchen]} rooms={rooms} t={t} recent={4} />);
    expect(button(long, 'Show earlier')).toBeDefined();
    const whole = await mount(<Timeline groups={groups} rooms={rooms} t={t} />);
    expect(whole.querySelector('button')).toBeNull();
  });

  it('drops the button, also after expanding, when the short view would hide nothing', async () => {
    const root = await mount(<Timeline groups={[first, living]} rooms={rooms} t={t} recent={4} />);
    await settle(() => button(root, 'Show earlier')!.click());
    await mount(<Timeline groups={[living]} rooms={rooms} t={t} recent={4} />, root);
    expect(root.querySelector('button')).toBeNull();
    // The choice holds once there is something to hide again.
    await mount(<Timeline groups={groups} rooms={rooms} t={t} recent={4} />, root);
    expect(button(root, 'Hide earlier')).toBeDefined();
    expect(labels(root)).toHaveLength(9);
  });

  it('shows an empty list without groups', async () => {
    const root = await mount(<Timeline groups={[]} rooms={rooms} t={t} recent={4} />);
    expect(root.querySelectorAll('li')).toHaveLength(0);
    expect(button(root, 'Show earlier')).toBeUndefined();
  });
});

describe('the section "Timeline"', () => {
  const path = (el: Element) => el.querySelector('path')!.getAttribute('d');

  it('holds the steps in a list with its own name below its head', async () => {
    const ref = { current: null as HTMLDivElement | null };
    const root = await mount(
      <StepsSection class="steps" note="since 08:45" listed listRef={ref} t={t}>
        <Timeline groups={groups} rooms={rooms} t={t} />
      </StepsSection>,
    );
    const section = root.querySelector('section.steps')!;
    expect(path(section.querySelector('.section-head')!)).toBe(ICONS.timeline);
    expect(texts(section, '.section-title')).toEqual(['Timeline']);
    expect(texts(section, '.section-note')).toEqual(['since 08:45']);
    const list = section.querySelector(':scope > .steps-list')!;
    expect(ref.current).toBe(list);
    expect(list.getAttribute('data-scroll-name')).toBe('Timeline');
    expect(list.querySelector('.timeline')).not.toBeNull();
  });

  it('holds a line in place of steps in no list, with no name', async () => {
    const root = await mount(
      <StepsSection class="past-steps" listed={false} t={createTranslator('pl')}>
        <p class="secondary">Brak</p>
      </StepsSection>,
    );
    const section = root.querySelector('section.past-steps')!;
    expect(texts(section, '.section-title')).toEqual(['Przebieg']);
    expect(section.querySelector('.section-note')).toBeNull();
    const empty = section.querySelector(':scope > .steps-empty')!;
    expect(empty.hasAttribute('data-scroll-name')).toBe(false);
    expect(texts(empty, 'p')).toEqual(['Brak']);
    expect(section.querySelector('.steps-list')).toBeNull();
  });
});
