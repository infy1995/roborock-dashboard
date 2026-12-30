import type { Part } from '../data/facts';
import type { RecordSummary } from '../data/types';
import { createTranslator } from '../i18n';
import { mount, texts } from '../testing/fake-hass';
import {
  Chip,
  CleanHeadline,
  DayGroups,
  FactList,
  FigureList,
  IconButton,
  PartItem,
  PartLine,
  PartRow,
  RecordRow,
  ResultMark,
  Stat,
  StatGrid,
} from './blocks';
import { STYLES } from '../styles/styles';
import { ICONS } from './icons';
import { Section } from './section';

afterEach(() => document.body.replaceChildren());

const t = createTranslator('en');
const pl = createTranslator('pl');
const path = (el: Element) => el.querySelector('path')!.getAttribute('d');

describe('a section with an icon and an action', () => {
  it('shows both and calls the action', async () => {
    const onClick = vi.fn();
    const root = await mount(
      <Section class="totals" icon="totals" title="In total" action={{ label: 'History', onClick }}>
        <p>All</p>
      </Section>,
    );
    const head = root.querySelector('.section-head')!;
    expect(path(head.querySelector('svg')!)).toBe(ICONS.totals);
    expect(head.querySelector('h3.section-title')!.textContent).toBe('In total');
    const button = head.querySelector('button')!;
    expect(button.textContent).toBe('History');
    expect(button.hasAttribute('aria-label')).toBe(false);
    button.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    // The section's children stay after the head.
    expect(root.querySelector('section > p')!.textContent).toBe('All');
  });

  it('is only a title without either', async () => {
    const root = await mount(<Section title="Plain" />);
    expect(root.querySelector('.section-head')).toBeNull();
    expect(root.querySelector('section > h3.section-title')!.textContent).toBe('Plain');
  });

  it('keeps the head with an action alone, which may have a name of its own', async () => {
    const root = await mount(
      <Section action={{ label: 'More', name: 'More of everything', onClick: () => {} }} />,
    );
    expect(root.querySelector('.section-head h3')).toBeNull();
    expect(root.querySelector('.section-head button')!.textContent).toBe('More');
    expect(root.querySelector('.section-head button')!.getAttribute('aria-label')).toBe('More of everything');
  });
});

describe('the tiles', () => {
  it('Stat shows its icon, label and value, and StatGrid holds them', async () => {
    const root = await mount(
      <StatGrid>
        <Stat icon="area" label="Area" value="42 m²" />
        <Stat icon="time" label="Time" value="52 min" />
      </StatGrid>,
    );
    const stats = [...root.querySelectorAll('.stat-grid > .stat')];
    expect(stats.map((stat) => stat.textContent)).toEqual(['Area42 m²', 'Time52 min']);
    expect(stats.map((stat) => path(stat))).toEqual([ICONS.area, ICONS.time]);
    expect(stats[0].querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('FigureList', () => {
  it('shows a figure, small lines and an icon only where a row has them', async () => {
    const root = await mount(
      <FigureList
        rows={[
          { key: 1, label: 'Office', value: 'today', notes: ['once', 'counted since 26 November'] },
          { key: 2, label: 'Filter', icon: <i class="glyph" /> },
        ]}
      />,
    );
    const [office, filter] = [...root.querySelectorAll('.figures > li')];
    expect([...office.children].map((one) => one.textContent)).toEqual(['Office', 'today', 'once', 'counted since 26 November']);
    expect(office.classList.contains('with-icon')).toBe(false);
    expect([...filter.children].map((one) => one.className)).toEqual(['glyph', 'figure-label']);
    expect(filter.classList.contains('with-icon')).toBe(true);
  });
});

describe('FactList', () => {
  it('leaves out null rows and keeps dashes', async () => {
    const root = await mount(
      <FactList
        rows={[
          ['Area', '42 m²'],
          ['Passes', null],
          ['Error', '–'],
        ]}
      />,
    );
    expect([...root.querySelectorAll('dl > div')].map((row) => [...row.children].map((c) => c.tagName))).toEqual([
      ['DT', 'DD'],
      ['DT', 'DD'],
    ]);
    expect([...root.querySelectorAll('dt')].map((el) => el.textContent)).toEqual(['Area', 'Error']);
    expect([...root.querySelectorAll('dd')].map((el) => el.textContent)).toEqual(['42 m²', '–']);
  });
});

const part = (value: Partial<Part>): Part => ({
  key: 'filter',
  percent: 72,
  used: 42,
  life: 150,
  left: 0.72,
  hoursLeft: 108,
  text: null,
  overdue: false,
  soon: false,
  ...value,
});

describe('PartRow', () => {
  const show = (value: Partial<Part>, translate = t, tray = false) =>
    mount(
      <ul>
        <PartRow part={part(value)} t={translate} language="en" tray={tray} onToggle={() => {}} />
      </ul>,
    );

  it('shows the hours left of the life under the name, and once it is due those used and Replace with a warning icon when due', async () => {
    const ok = await show({});
    expect(ok.querySelector('.part-name')!.textContent).toBe('Filter');
    expect(ok.querySelector('.part-used')!.textContent).toBe('108 of 150 h left');
    expect(ok.querySelector('.part-left')!.textContent).toBe('72%');
    expect(path(ok.querySelector('.part')!)).toBe(ICONS.filter);
    expect(ok.querySelector('.part')!.classList.contains('due')).toBe(false);
    // Rounded up, as the share is: never 0 h beside 1%, nor more than the whole life.
    const said = async (value: Partial<Part>) => (await show(value)).querySelector('.part-used')!.textContent;
    expect(await said({ percent: 1, used: 150, left: 0.003, hoursLeft: 0.4 })).toBe('1 of 150 h left');
    expect(await said({ percent: 100, used: 0, left: 1, hoursLeft: 150.2 })).toBe('150 of 150 h left');
    expect(await said({ hoursLeft: 108.0000000001 })).toBe('108 of 150 h left');
    const due = await show({ key: 'side_brush', percent: 0, used: 210, life: 200, left: 0, overdue: true });
    expect(due.querySelector('.part-left')!.textContent).toBe('Replace');
    expect(due.querySelector('.part-left')!.classList.contains('replace')).toBe(true);
    expect(due.querySelector('.part')!.classList.contains('due')).toBe(true);
    expect(path(due.querySelector('.part')!)).toBe(ICONS.sideBrush);
    expect(due.querySelector('.part-used')!.textContent).toBe('used 210 h of 200 h');
  });

  it.each([
    ['sensor', 'Needs cleaning', 'Wyczyść'],
    ['strainer', 'Needs cleaning', 'Wyczyść'],
    ['filter', 'Replace', 'Wymień'],
    ['main_brush', 'Replace', 'Wymień'],
    ['side_brush', 'Replace', 'Wymień'],
    ['dock_brush', 'Replace', 'Wymień'],
  ] as const)('says what to do with an overdue %s: %s', async (key, english, polish) => {
    const overdue = { key, percent: 0, left: 0, overdue: true };
    expect((await show(overdue)).querySelector('.part-left')!.textContent).toBe(english);
    expect((await show(overdue, pl)).querySelector('.part-left')!.textContent).toBe(polish);
  });

  it.each([
    ['filter', 'Replace soon', 'Wymień wkrótce'],
    ['main_brush', 'Replace soon', 'Wymień wkrótce'],
    ['side_brush', 'Replace soon', 'Wymień wkrótce'],
    ['dock_brush', 'Replace soon', 'Wymień wkrótce'],
    ['sensor', 'Clean soon', 'Wyczyść wkrótce'],
    ['strainer', 'Clean soon', 'Wyczyść wkrótce'],
  ] as const)('says that a %s with little left is due soon: %s', async (key, english, polish) => {
    const soon = { key, percent: 18, left: 0.18, soon: true };
    const root = await show(soon);
    expect(root.querySelector('.part')!.className).toBe('part soon');
    // The share alone at the right, the words on a line of their own under the hours; each once.
    expect(texts(root, '.part-left')).toEqual(['18%']);
    expect(texts(root, '.part-text > span')).toEqual([expect.any(String), '108 of 150 h left', english]);
    const own = await show(soon, pl);
    expect(texts(own, '.part-left')).toEqual(['18%']);
    expect(texts(own, '.part-soon')).toEqual([polish]);
    // The dock's parts have no hours: the words follow the name.
    const uses = await show({ ...soon, used: null });
    expect(texts(uses, '.part-text > span')).toEqual([expect.any(String), english]);
  });

  it('says nothing more of a part that is not due soon', async () => {
    for (const value of [{}, { percent: 0, left: 0, overdue: true }]) {
      const root = await show(value);
      expect(root.querySelector('.part')!.classList.contains('soon')).toBe(false);
      expect(root.querySelectorAll('.part-left')).toHaveLength(1);
      expect(root.querySelector('.part-soon')).toBeNull();
    }
  });

  it('names the strainer of a dock with a cleaning tray after the tray', async () => {
    expect((await show({ key: 'strainer' })).querySelector('.part-name')!.textContent).toBe('Dock strainer');
    const tray = await show({ key: 'strainer' }, t, true);
    expect(tray.querySelector('.part-name')!.textContent).toBe('Cleaning tray');
    expect((await show({ key: 'strainer' }, pl, true)).querySelector('.part-name')!.textContent).toBe(
      'Taca do mycia mopa',
    );
    // Only the strainer is renamed.
    expect((await show({ key: 'dock_brush' }, t, true)).querySelector('.part-name')!.textContent).toBe(
      'Dock brush',
    );
  });

  it.each([
    ['filter', false, 'filter'],
    ['main_brush', false, 'mainBrush'],
    ['side_brush', false, 'sideBrush'],
    ['sensor', false, 'sensor'],
    ['dock_brush', true, 'dockBrush'],
    ['strainer', false, 'strainer'],
    ['strainer', true, 'tray'],
  ] as const)('draws %s (a dock with a tray: %s) with its own icon', async (key, tray, icon) => {
    const root = await show({ key }, t, tray);
    expect(path(root.querySelector('.part')!)).toBe(ICONS[icon]);
  });

  it('keeps the words of a part without hours, and a part of uses without them', async () => {
    const words = await show({ percent: null, used: null, left: null, text: '3 weeks' });
    expect(words.querySelector('.part-used')!.textContent).toBe('3 weeks left');
    expect(words.querySelector('.part-left')!.textContent).toBe('no data');
    expect(words.querySelector('.part-bar')).toBeNull();
    const uses = await show({ key: 'dock_brush', used: null, percent: 70, left: 0.7 });
    expect(uses.querySelector('.part-used')).toBeNull();
    expect(uses.querySelector('.part-bar')!.getAttribute('style')).toMatch(/--left: ?0\.7/);
  });

  it('speaks Polish', async () => {
    const root = await show({}, pl);
    expect(root.querySelector('.part-used')!.textContent).toBe('zostało 108 z 150 h');
  });
});

describe('PartLine', () => {
  it('has no bar without a share, and its words are marked as not known', async () => {
    const root = await mount(
      <PartLine icon="filter" name="Filter" detail={null} soon={null} due={false} share="no data" left={null}>
        <i />
      </PartLine>,
    );
    expect([...root.children].map((child) => child.getAttribute('class'))).toEqual(['icon', 'part-text', 'part-left unknown', null]);
    expect(texts(root, '.part-text > span')).toEqual(['Filter']);
    expect(root.querySelector('.part-left')!.textContent).toBe('no data');
  });

  it('has the place of a chevron only where it has one', async () => {
    const line = { look: 'part', icon: 'filter', name: 'Filter', detail: null, soon: null, due: false, share: '59%', left: 0.59 } as const;
    const root = await mount(<ul>{[false, true].map((opens) => <PartItem key={opens} {...line} opens={opens} onToggle={() => {}} />)}</ul>);
    // The rule that puts an icon into the fourth column, and that of a row without it.
    const chevron = /\n([^\n{]+) \{\n {2}grid-column: 4;/.exec(STYLES)![1];
    const plain = /\n([^\n{]+) \{\n {2}grid-template-columns: 24px minmax\(0, 1fr\) auto;/.exec(STYLES)![1];
    const [row, button] = root.querySelectorAll('.part');
    expect([...root.querySelectorAll(chevron)]).toEqual([button.querySelector('.part-left + .icon')]);
    expect([row.matches(plain), button.matches(plain)]).toEqual([true, false]);
  });
});

const record = { record_id: 7, begin: '2026-12-01T10:00:00+00:00' } as RecordSummary;
const row = (props: Partial<Parameters<typeof RecordRow>[0]> = {}) =>
  mount(
    <RecordRow
      record={record}
      t={t}
      when="10:00"
      title="11 m² in 11 min"
      source="Routine"
      state="completed"
      {...props}
    />,
  );

describe('RecordRow', () => {
  it('shows the state as a labelled icon, never a dot', async () => {
    const done = await row();
    const icon = done.querySelector('.record-state svg')!;
    expect(icon.getAttribute('role')).toBe('img');
    expect(icon.getAttribute('aria-label')).toBe('Completed');
    expect(path(icon.parentElement!)).toBe(ICONS.completed);
    const stopped = await row({ state: 'interrupted' });
    const warning = stopped.querySelector('.record-state svg')!;
    expect(warning.getAttribute('aria-label')).toBe('Interrupted');
    expect(path(warning.parentElement!)).toBe(ICONS.warning);
    // No text tick or dot beside the icon: the state is the icon alone.
    expect(stopped.querySelector('.record-state')!.textContent).toBe('');
  });

  it('keeps data-record, aria-current and the label', async () => {
    const onOpen = vi.fn();
    const root = await row({ current: true, onOpen, state: 'interrupted' });
    const button = root.querySelector('button')!;
    expect(button.dataset.record).toBe('7');
    expect(button.getAttribute('aria-current')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('10:00, 11 m² in 11 min, Routine, Interrupted');
    expect(button.querySelector('time')!.getAttribute('datetime')).toBe(record.begin);
    expect([...button.querySelectorAll('.record-line')].map((line) => line.textContent)).toEqual([
      '11 m² in 11 min',
      'Routine',
    ]);
    button.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('has a chevron after its result where asked, which is only decoration', async () => {
    const root = await row({ onOpen: () => {}, chevron: true });
    const chevron = root.querySelector('.record-chevron')!;
    expect(chevron.previousElementSibling!.className).toBe('record-state completed');
    expect(chevron.parentElement!.lastElementChild).toBe(chevron);
    expect(chevron.getAttribute('aria-hidden')).toBe('true');
    expect(path(chevron.parentElement!.querySelector('.record-chevron')!)).toBe(ICONS.next);
    // The label is the same with or without it.
    expect(root.querySelector('button')!.getAttribute('aria-label')).toBe(
      '10:00, 11 m² in 11 min, Routine, Completed',
    );
    const without = await row({ onOpen: () => {} });
    expect(without.querySelector('.record-chevron')).toBeNull();
  });

  it('is not the current one without saying so', async () => {
    const root = await row({ onOpen: () => {}, record: { ...record, begin: null } });
    expect(root.querySelector('button')!.hasAttribute('aria-current')).toBe(false);
    expect(root.querySelector('time')!.hasAttribute('datetime')).toBe(false);
  });

  it('is a plain row without onOpen, with its data-record and no label', async () => {
    const root = await row({ class: 'previous-clean' });
    expect(root.querySelector('button')).toBeNull();
    const plain = root.querySelector('.record')!;
    expect(plain.tagName).toBe('DIV');
    expect(plain.className).toBe('record previous-clean');
    expect((plain as HTMLElement).dataset.record).toBe('7');
    expect(plain.hasAttribute('aria-label')).toBe(false);
  });
});

describe('how a clean ended', () => {
  it('ResultMark is an icon in the colour of the result and its word, read once', async () => {
    const root = await mount(
      <>
        <ResultMark result="completed" t={t} />
        <ResultMark result="interrupted" t={pl} />
      </>,
    );
    const [done, stopped] = root.querySelectorAll('.result-mark');
    expect(done.className).toBe('result-mark completed');
    expect(done.textContent).toBe('Completed');
    expect(path(done)).toBe(ICONS.completed);
    expect(done.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(stopped.className).toBe('result-mark interrupted');
    expect(stopped.textContent).toBe('Przerwane');
    expect(path(stopped)).toBe(ICONS.warning);
  });

  it('CleanHeadline holds the headline it is given, then the result', async () => {
    const ref = { current: null as HTMLDivElement | null };
    const root = await mount(
      <CleanHeadline class="last-clean-headline" result="completed" t={t} headRef={ref} tabIndex={-1}>
        <span class="headline">Today, 08:45</span>
      </CleanHeadline>,
    );
    const head = root.querySelector('.clean-headline')!;
    expect(head.className).toBe('clean-headline last-clean-headline');
    expect(ref.current).toBe(head);
    expect(head.getAttribute('tabindex')).toBe('-1');
    expect([...head.children].map((part) => part.className)).toEqual([
      'headline',
      'result-mark completed',
    ]);
    const plain = await mount(
      <CleanHeadline result="interrupted" t={t}>
        <h2>–</h2>
      </CleanHeadline>,
    );
    expect(plain.querySelector('.clean-headline')!.className).toBe('clean-headline');
    expect(plain.querySelector('.clean-headline')!.hasAttribute('tabindex')).toBe(false);
  });
});

describe('the chip', () => {
  it('holds its whole text in the class of its tone, with a dot only when asked', async () => {
    const root = await mount(
      <>
        <Chip tone="primary" class="state-pill" dot>
          Cleaning, with a text that is long enough to wrap
        </Chip>
        <Chip tone="neutral">Completed</Chip>
        <Chip tone="warning" dot="success">
          Error
        </Chip>
      </>,
    );
    const [one, two, three] = [...root.querySelectorAll('.chip')];
    expect(one.className).toBe('chip chip-primary state-pill');
    expect(one.textContent).toBe('Cleaning, with a text that is long enough to wrap');
    expect(one.querySelector('.chip-dot')!.getAttribute('aria-hidden')).toBe('true');
    expect(one.querySelector('.chip-dot')!.className).toBe('chip-dot');
    expect(two.className).toBe('chip chip-neutral');
    expect(two.querySelector('.chip-dot')).toBeNull();
    // The dot may have a colour of its own, apart from the tone.
    expect(three.querySelector('.chip-dot')!.className).toBe('chip-dot success');
  });
});

describe('an icon button', () => {
  it('names itself, hides its icon and calls its action', async () => {
    const onClick = vi.fn();
    const root = await mount(<IconButton icon="close" label="Close" onClick={onClick} class="extra" />);
    const button = root.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Close');
    expect(button.className).toBe('icon-button extra');
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(path(button)).toBe(ICONS.close);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    button.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('has a ring in the place of its icon while pending, takes no press and keeps its focus', async () => {
    const onClick = vi.fn();
    const root = await mount(<IconButton icon="find" label="Find" title="Find" size={22} onClick={onClick} pending />);
    const button = root.querySelector('button')!;
    expect([button.title, button.getAttribute('aria-busy'), button.getAttribute('aria-disabled')]).toEqual(['Find', 'true', 'true']);
    expect(button.querySelector('svg')!.classList.contains('control-spinner')).toBe(true);
    expect(button.querySelector('svg')!.getAttribute('width')).toBe('22');
    button.click();
    expect(onClick).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it('stays focusable when disabled, and a press does nothing', async () => {
    const onClick = vi.fn();
    const root = await mount(<IconButton icon="next" label="Next photo" onClick={onClick} disabled />);
    const button = root.querySelector('button')!;
    expect(button.className).toBe('icon-button');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    // Still reached with Tab.
    expect(button.tabIndex).toBe(0);
    button.click();
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('the days of a list', () => {
  /** Local noon of a day of 2027, in seconds, so that the days are the same in every time zone. */
  const at = (day: number, hour = 12) => new Date(2027, 0, day, hour).getTime() / 1000;
  const items = [
    { id: 'a', seen: at(15, 13) },
    { id: 'b', seen: at(15, 9) },
    { id: 'c', seen: at(14) },
    // Beyond the dates of the browser, and none: the day "none".
    { id: 'd', seen: 9e12 },
    { id: 'e', seen: null },
  ];

  it('groups by day under a label that names the group, each item in a row of its list', async () => {
    const root = await mount(
      <>
        <DayGroups
          items={items}
          timeOf={(item) => item.seen}
          label={(first) => `day of ${first.id}`}
          itemKey={(item) => item.id}
        >
          {(item) => <span class="item">{item.id}</span>}
        </DayGroups>
        <DayGroups items={items.slice(0, 1)} timeOf={(item) => item.seen} label={() => 'again'} itemKey={(item) => item.id}>
          {(item) => item.id}
        </DayGroups>
      </>,
    );
    const days = [...root.querySelectorAll<HTMLElement>('.day')];
    expect(days.map((day) => day.getAttribute('role'))).toEqual(['group', 'group', 'group', 'group']);
    expect(days.map((day) => day.querySelector('.day-label')!.textContent)).toEqual([
      'day of a',
      'day of c',
      'day of d',
      'again',
    ]);
    // Each named by its label; the ids of another list on the page are its own.
    expect(days.map((day) => root.querySelector(`[id="${day.getAttribute('aria-labelledby')}"]`)!.textContent)).toEqual([
      'day of a',
      'day of c',
      'day of d',
      'again',
    ]);
    expect(new Set(days.map((day) => day.getAttribute('aria-labelledby'))).size).toBe(4);
    expect(days[2].getAttribute('aria-labelledby')).toMatch(/-none$/);
    expect(days.map((day) => [...day.querySelectorAll('ul > li')].map((li) => li.textContent))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d', 'e'],
      ['a'],
    ]);
    // The label is no heading.
    expect(root.querySelector('h3, h2')).toBeNull();
  });

  it('keeps one group for a day, also for items without a time apart in the list', async () => {
    // Beyond the dates of the browser at both ends, the newest first.
    const apart = [{ id: 'far', seen: 9e12 }, items[0], { id: 'old', seen: -9e12 }];
    const root = await mount(
      <DayGroups items={apart} timeOf={(item) => item.seen} label={(first) => first.id} itemKey={(item) => item.id}>
        {(item) => item.id}
      </DayGroups>,
    );
    const days = [...root.querySelectorAll<HTMLElement>('.day')];
    expect(days.map((day) => [...day.querySelectorAll('li')].map((li) => li.textContent))).toEqual([
      ['far', 'old'],
      ['a'],
    ]);
    expect(new Set(days.map((day) => day.getAttribute('aria-labelledby'))).size).toBe(2);
  });
});
