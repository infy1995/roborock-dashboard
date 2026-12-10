import { createRef } from 'preact';
import { mount } from '../testing/fake-hass';
import { Section } from './section';

afterEach(() => document.body.replaceChildren());

describe('the section', () => {
  it('is a section with the shared class, its own after it, and the shared title', async () => {
    const root = await mount(
      <Section class="totals" title="Totals">
        <p>All</p>
      </Section>,
    );
    const section = root.querySelector('section')!;
    expect(section.className).toBe('section totals');
    expect(section.firstElementChild!.outerHTML).toBe('<h3 class="section-title">Totals</h3>');
    // No name of its own: it is not a landmark unless it scrolls on its own.
    expect(section.getAttribute('aria-label')).toBeNull();
  });

  it('a section shows its note and gives its action a ref', async () => {
    const action = createRef<HTMLButtonElement>();
    const root = await mount(
      <Section
        class="timeline-section"
        icon="timeline"
        title="Timeline"
        note="since 18:22"
        action={{ label: 'More', onClick: () => {}, ref: action }}
      >
        <p>All</p>
      </Section>,
    );
    const head = root.querySelector('.section-head')!;
    // The note is plain text at the right of the title: not interactive, and
    // not part of the title, which names the section.
    const note = head.querySelector('.section-note')!;
    expect(note.textContent).toBe('since 18:22');
    expect(note.matches('button, a, [tabindex]')).toBe(false);
    expect(head.querySelector('.section-title')!.textContent).toBe('Timeline');
    expect(action.current).toBe(head.querySelector('button'));
    // A note alone also makes a head.
    const alone = await mount(<Section title="Totals" note="3">{null}</Section>);
    expect(alone.querySelector('.section-head > .section-note')!.textContent).toBe('3');
  });

  it('has no title without one, the warning variant, and what a box that scrolls needs', async () => {
    const ref = createRef<HTMLElement>();
    const root = await mount(
      <Section class="now-warnings" warning sectionRef={ref} tabIndex={0} role="region" aria-label="Warnings">
        <ul />
      </Section>,
    );
    const section = root.querySelector('section')!;
    expect(ref.current).toBe(section);
    expect(section.className).toBe('section section-warning now-warnings');
    expect(section.querySelector('h3')).toBeNull();
    expect(['tabindex', 'role', 'aria-label'].map((name) => section.getAttribute(name))).toEqual([
      '0',
      'region',
      'Warnings',
    ]);
  });
});
